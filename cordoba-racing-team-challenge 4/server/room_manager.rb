# frozen_string_literal: true

require_relative 'room'
require_relative 'security'

module CRT
  # Gestor global de salas (hasta 30 salas simultáneas / 90 jugadores),
  # enrutado de mensajes WebSocket, límites de frecuencia y limpieza automática.
  class RoomManager
    def initialize(config:, validator:, storage:)
      @config = config
      @validator = validator
      @storage = storage
      @mutex = Mutex.new
      @rooms = {} # code => Room
      @client_rooms = {} # client_id => Room

      @create_limiter = RateLimiter.new(window_seconds: @config.rate_limit_window_seconds)
      @join_limiter = RateLimiter.new(window_seconds: @config.rate_limit_window_seconds)
      @nick_limiter = RateLimiter.new(window_seconds: @config.rate_limit_window_seconds)
    end

    def active_room_count
      @mutex.synchronize { @rooms.size }
    end

    def active_player_count
      @mutex.synchronize { @rooms.values.sum(&:player_count) }
    end

    def handle_message(client, raw_text)
      msg = JSON.parse(raw_text)
      return send_error(client, 'Formato de mensaje inválido.') unless msg.is_a?(Hash)

      type = msg['type'].to_s
      case type
      when 'ping'
        client.send_json({ type: 'pong', clientTime: msg['clientTime'] })
      when 'get_daily_podium'
        day_key = MadridClock.current_day_key
        client.send_json({
          type: 'daily_podium',
          dayKey: day_key,
          entries: @storage.get_daily_podium(day_key, 3)
        })
      when 'create_room'
        handle_create_room(client, msg)
      when 'join_room'
        handle_join_room(client, msg)
      when 'reconnect'
        handle_reconnect(client, msg)
      when 'cp'
        with_client_room(client) { |room| room.handle_checkpoint(client, msg) }
      when 'lap_invalid'
        with_client_room(client) { |room| room.handle_lap_invalid(client, msg) }
      when 'finish_practice'
        with_client_room(client) { |room| room.handle_finish_practice(client, msg) }
      when 'finish_lap'
        with_client_room(client) { |room| room.handle_finish_lap(client, msg) }
      when 'update_customization'
        with_client_room(client) { |room| room.handle_update_customization(client, msg) }
      when 'request_rematch'
        with_client_room(client) { |room| room.handle_request_rematch(client) }
      when 'request_next_championship_race'
        with_client_room(client) { |room| room.handle_request_next_championship_race(client) }
      when 'request_change_circuit'
        with_client_room(client) { |room| room.handle_request_change_circuit(client, msg) }
      when 'request_new_room'
        handle_request_new_room(client)
      when 'leave_room'
        handle_disconnect(client)
      else
        send_error(client, 'Acción no reconocida.')
      end
    rescue JSON::ParserError
      send_error(client, 'Mensaje JSON mal formado.')
    end

    def handle_disconnect(client)
      room = @mutex.synchronize { @client_rooms.delete(client.id) }
      room&.detach_client(client)
    end

    def tick_all
      rooms_snapshot = @mutex.synchronize do
        now = Process.clock_gettime(Process::CLOCK_MONOTONIC)
        @rooms.delete_if do |_code, room|
          if room.expired?(now)
            @client_rooms.delete_if { |_cid, r| r.equal?(room) }
            true
          else
            false
          end
        end
        @rooms.values.dup
      end

      rooms_snapshot.each(&:tick)
    end

    private

    def with_client_room(client)
      room = @mutex.synchronize { @client_rooms[client.id] }
      yield room if room
    end

    def handle_create_room(client, msg)
      ip_key = "ip:#{client.remote_ip}"
      unless @create_limiter.allow?(ip_key, @config.rate_limit_create_max)
        return send_error(client, 'Has creado demasiadas salas seguidas. Espera unos segundos.', code: 'rate_limited')
      end

      nick_check = check_nickname_with_limit(client, msg['nickname'])
      return unless nick_check

      room = nil
      @mutex.synchronize do
        prune_expired_locked
        if @rooms.size >= @config.max_rooms
          return send_error(client, "Todas las salas están ocupadas en este momento (máximo #{@config.max_rooms} salas simultáneas).", code: 'server_full')
        end

        code = Security.generate_room_code(@rooms.keys)
        mode = msg['mode'].to_s == 'championship' ? 'championship' : 'single'
        circuit_id = TrackValidator.sanitize_circuit_id(msg['circuitId'])
        room = Room.new(
          code: code,
          config: @config,
          validator: @validator,
          storage: @storage,
          mode: mode,
          circuit_id: circuit_id
        )
        @rooms[code] = room
      end

      join_res = room.join_player(
        nickname: nick_check,
        client: client,
        customization: msg['customization'].is_a?(Hash) ? msg['customization'] : nil
      )
      unless join_res[:ok]
        @mutex.synchronize { @rooms.delete(room.code) if room.player_count.zero? }
        return send_error(client, join_res[:error], code: join_res[:code] || 'join_failed')
      end

      @mutex.synchronize { @client_rooms[client.id] = room }
      client.send_json({
        type: 'joined_room',
        created: true,
        roomCode: room.code,
        playerToken: join_res[:player_token],
        slotIndex: join_res[:slot_index],
        color: join_res[:color],
        customization: join_res[:customization],
        matchId: join_res[:match_id],
        room: join_res[:room]
      })
    end

    def handle_join_room(client, msg)
      ip_key = "ip:#{client.remote_ip}"
      unless @join_limiter.allow?(ip_key, @config.rate_limit_join_max)
        return send_error(client, 'Demasiados intentos de acceso. Espera un momento.', code: 'rate_limited')
      end

      code_res = Security.validate_room_code(msg['roomCode'])
      return send_error(client, code_res[:error], code: 'invalid_code') unless code_res[:ok]

      nick_check = check_nickname_with_limit(client, msg['nickname'])
      return unless nick_check

      room = @mutex.synchronize { @rooms[code_res[:value]] }
      return send_error(client, 'No existe ninguna sala activa con ese código.', code: 'room_not_found') unless room

      join_res = room.join_player(
        nickname: nick_check,
        client: client,
        customization: msg['customization'].is_a?(Hash) ? msg['customization'] : nil
      )
      return send_error(client, join_res[:error], code: join_res[:code] || 'join_failed') unless join_res[:ok]

      @mutex.synchronize { @client_rooms[client.id] = room }
      client.send_json({
        type: 'joined_room',
        created: false,
        roomCode: room.code,
        playerToken: join_res[:player_token],
        slotIndex: join_res[:slot_index],
        color: join_res[:color],
        customization: join_res[:customization],
        matchId: join_res[:match_id],
        room: join_res[:room]
      })
    end

    def handle_reconnect(client, msg)
      code_res = Security.validate_room_code(msg['roomCode'])
      token = msg['playerToken'].to_s
      if !code_res[:ok] || token.empty? || token.length > 64
        return send_error(client, 'Sesión de reconexión no válida.', code: 'reconnect_failed')
      end

      room = @mutex.synchronize { @rooms[code_res[:value]] }
      return send_error(client, 'La sala ya no está disponible.', code: 'room_not_found') unless room

      res = room.reconnect_player(token: token, client: client)
      return send_error(client, res[:error], code: 'reconnect_failed') unless res[:ok]

      @mutex.synchronize { @client_rooms[client.id] = room }
      client.send_json({
        type: 'reconnected',
        roomCode: room.code,
        slotIndex: res[:slot_index],
        color: res[:color],
        customization: res[:customization],
        matchId: res[:match_id],
        playerState: res[:player_state],
        room: res[:room]
      })
    end

    def handle_request_new_room(client)
      room = @mutex.synchronize { @client_rooms[client.id] }
      return unless room

      old_code = room.code
      new_code = nil
      @mutex.synchronize do
        new_code = Security.generate_room_code(@rooms.keys)
      end

      if room.handle_request_new_room(client, new_code)
        @mutex.synchronize do
          @rooms.delete(old_code)
          @rooms[new_code] = room
          @client_rooms.delete_if { |_cid, r| r.equal?(room) }
        end
      end
    end

    def check_nickname_with_limit(client, raw_nickname)
      ip_key = "nick_ip:#{client.remote_ip}"
      sock_key = "nick_sock:#{client.id}"
      unless @nick_limiter.allow?(ip_key, @config.rate_limit_nickname_max) && @nick_limiter.allow?(sock_key, 10)
        send_error(client, 'Has realizado demasiados intentos de apodo. Espera unos segundos.', code: 'rate_limited')
        return nil
      end

      res = Security.validate_nickname(raw_nickname)
      unless res[:ok]
        send_error(client, res[:error], code: 'invalid_nickname')
        return nil
      end

      res[:value]
    end

    def prune_expired_locked
      now = Process.clock_gettime(Process::CLOCK_MONOTONIC)
      @rooms.delete_if do |_code, room|
        if room.expired?(now)
          @client_rooms.delete_if { |_cid, r| r.equal?(room) }
          true
        else
          false
        end
      end
    end

    def send_error(client, message, code: 'error')
      client.send_json({ type: 'error', code: code, message: message })
    end
  end
end
