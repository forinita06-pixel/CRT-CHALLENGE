# frozen_string_literal: true

require 'json'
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
            activePlayers: @room_manager.active_player_count,
            timezone: @config.timezone,
            dayKey: MadridClock.current_day_key
          })
        }
      end

      @server.on_http('GET', '/api/daily-podium') do |_req, _ip|
        day_key = MadridClock.current_day_key
        entries = @storage.get_daily_podium(day_key, 3)
        {
          status: 200,
          headers: { 'Cache-Control' => 'no-store' },
          body: JSON.generate({
            dayKey: day_key,
            timezone: 'Europe/Madrid',
            entries: entries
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
  end
end

if $PROGRAM_NAME == __FILE__
  CRT::Application.new.start(background: false)
end
