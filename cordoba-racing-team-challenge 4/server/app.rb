# frozen_string_literal: true

require 'json'
require 'uri'
require_relative 'config'
require_relative 'storage'
require_relative 'track_validator'
require_relative 'room_manager'
require_relative 'http_ws_server'

module CRT
  # Ensamblador principal de la aplicación servidor (HTTP + WebSocket + Ticker de salas).
  class Application
    attr_reader :config, :storage, :validator, :room_manager, :server

    def initialize(config: nil, storage: nil)
      @config = config || Config.new
      @storage = storage || CRT.create_storage(@config)
      @validator = TrackValidator.new
      @room_manager = RoomManager.new(
        config: @config,
        validator: @validator,
        storage: @storage
      )
      @server = HttpWsServer.new(
        host: @config.host,
        port: @config.port,
        public_dir: @config.public_dir,
        max_ws_clients: @config.max_ws_clients,
        allowed_origin: @config.allowed_origin,
        trust_proxy: @config.trust_proxy
      )
      register_routes
    end

    def start(background: false)
      @running = true
      @server.start(background: true)
      @ticker_thread = Thread.new do
        while @running
          begin
            @room_manager.tick_all
          rescue StandardError => e
            warn "[CRT Ticker] #{e.class}: #{e.message}"
          end
          sleep 0.1
        end
      end

      return self if background

      puts "Córdoba Racing Team Challenge escuchando en http://#{@config.host}:#{@server.port}"
      trap('INT') { stop }
      trap('TERM') { stop }
      @ticker_thread.join
    end

    def stop
      @running = false
      @server.stop
      @ticker_thread&.join(2)
    end

    private

    def register_routes
      @server.on_http('GET', '/health') do |_req, _ip|
        {
          status: 200,
          body: JSON.generate({
            status: 'ok',
            activeRooms: @room_manager.active_room_count,
            maxRooms: @config.max_rooms,
            activePlayers: @room_manager.active_player_count,
            timezone: @config.timezone,
            dayKey: MadridClock.current_day_key
          })
        }
      end

      @server.on_http('GET', '/api/daily-podium') do |req, _ip|
        day_key = MadridClock.current_day_key
        params = parse_query(req[:query])
        cid = params['circuit']
        entries = @storage.get_daily_podium(day_key, 3, circuit_id: (cid && !cid.empty? ? cid : nil))
        {
          status: 200,
          headers: { 'Cache-Control' => 'no-store' },
          body: JSON.generate({
            dayKey: day_key,
            timezone: 'Europe/Madrid',
            circuitId: cid,
            entries: entries
          })
        }
      end

      @server.on_http('GET', '/api/circuits') do |_req, _ip|
        day_key = MadridClock.current_day_key
        circuits = TrackValidator.catalog_public.map do |c|
          hist = @storage.get_circuit_historical_podium(c[:id], 3)
          c.merge({
            dailyTop3: @storage.get_circuit_daily_podium(day_key, c[:id], 3),
            historicalTop3: hist,
            record: hist.first
          })
        end
        {
          status: 200,
          headers: { 'Cache-Control' => 'no-store' },
          body: JSON.generate({
            dayKey: day_key,
            championshipOrder: TrackValidator::CHAMPIONSHIP_ORDER,
            circuits: circuits
          })
        }
      end

      @server.on_http('GET', '/api/leaderboards') do |req, _ip|
        day_key = MadridClock.current_day_key
        params = parse_query(req[:query])
        filter_circuit = params['circuit']
        limit = params['limit'] ? params['limit'].to_i : 100
        by_circuit = {}
        TrackValidator::CIRCUITS.each do |c|
          hist = @storage.get_circuit_historical_podium(c[:id], 3)
          by_circuit[c[:id]] = {
            id: c[:id],
            name: c[:name],
            difficulty: c[:difficulty],
            dailyTop3: @storage.get_circuit_daily_podium(day_key, c[:id], 3),
            historicalTop3: hist,
            record: hist.first
          }
        end
        {
          status: 200,
          headers: { 'Cache-Control' => 'no-store' },
          body: JSON.generate({
            dayKey: day_key,
            timezone: 'Europe/Madrid',
            dailyGlobalTop3: @storage.get_daily_podium(day_key, 3),
            globalHistoricalTop: @storage.get_global_historical_podium(10),
            byCircuit: by_circuit,
            history: @storage.get_lap_history(circuit_id: filter_circuit, limit: limit)
          })
        }
      end

      @server.on_http('GET', '/api/stats') do |_req, _ip|
        day_key = MadridClock.current_day_key
        {
          status: 200,
          headers: { 'Cache-Control' => 'no-store' },
          body: JSON.generate(@storage.get_global_stats(day_key).merge({ dayKey: day_key }))
        }
      end

      @server.on_http('GET', '/api/match-history') do |req, _ip|
        params = parse_query(req[:query])
        filter_date = params['date']
        filter_circuit = params['circuit']
        filter_nickname = params['nickname']
        filter_mode = params['mode']
        limit = params['limit'] ? params['limit'].to_i : 500
        entries = @storage.get_permanent_history(
          day_key: filter_date,
          circuit_id: filter_circuit,
          nickname: filter_nickname,
          mode: filter_mode,
          limit: limit
        )
        full_ranking = @storage.get_global_historical_podium(1000)
        {
          status: 200,
          headers: { 'Cache-Control' => 'no-store' },
          body: JSON.generate({
            timezone: 'Europe/Madrid',
            totalCount: entries.length,
            availableDates: @storage.get_available_history_dates,
            entries: entries,
            globalHistorical: {
              top3: full_ranking.first(3),
              top10: full_ranking.first(10),
              full: full_ranking
            }
          })
        }
      end

      @server.on_ws_open do |client|
        puts "[WS] Conectado #{client.id} desde #{client.remote_ip}"
        day_key = MadridClock.current_day_key
        client.send_json({
          type: 'welcome',
          dayKey: day_key,
          dailyPodium: @storage.get_daily_podium(day_key, 3)
        })
      end

      @server.on_ws_message do |client, text|
        @room_manager.handle_message(client, text)
      end

      @server.on_ws_close do |client|
        puts "[WS] Desconectado #{client.id}"
        @room_manager.handle_disconnect(client)
      end
    end

    def parse_query(query_str)
      params = {}
      query_str.to_s.split('&').each do |pair|
        k, v = pair.split('=', 2)
        next unless k && !k.empty?

        key = URI.decode_www_form_component(k)
        val = v ? URI.decode_www_form_component(v) : ''
        params[key] = val
      rescue ArgumentError
        params[k] = v.to_s
      end
      params
    end
  end
end

if $PROGRAM_NAME == __FILE__
  CRT::Application.new.start(background: false)
end
