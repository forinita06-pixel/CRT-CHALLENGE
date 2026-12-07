# frozen_string_literal: true

require_relative 'security'
require_relative 'storage'

module CRT
  # Representa una sala independiente de 3 jugadores con máquina de estados,
  # validación de vueltas en servidor, reconexión y revancha.
  class Room
    COLORS = %w[green blue red].freeze

    attr_reader :code, :match_id, :state, :created_at_mono, :last_activity_mono, :players

    def initialize(code:, config:, validator:, storage:, on_room_updated: nil)
      @code = code
      @config = config
      @validator = validator
      @storage = storage
      @on_room_updated = on_room_updated
      @mutex = Mutex.new

      @match_id = Security.generate_token(8)
      @state = 'waiting_players' # waiting_players | starting_wait | countdown | racing | podium
      @players = []
      @created_at_mono = mono_now
      @last_activity_mono = @created_at_mono

      @wait_deadline_mono = nil
      @last_wait_broadcast_sec = nil
      @countdown_start_mono = nil
      @countdown_last_step = nil
      @race_start_mono = nil
      @finish_grace_deadline_mono = nil
      @last_grace_broadcast_sec = nil
      @podium_recorded = false
    end

    def player_count
      @mutex.synchronize { @players.size }
    end

    def connected_count
      @mutex.synchronize { @players.count { |p| p[:connected] } }
    end

    def full?
      @mutex.synchronize { @players.size >= @config.players_per_room }
    end

    def has_token?(token)
      @mutex.synchronize { @players.any? { |p| p[:token] == token } }
    end

    def expired?(now_mono = mono_now)
      @mutex.synchronize do
        if @players.empty?
          return (now_mono - @last_activity_mono) > @config.abandoned_room_ttl_seconds
        end

        all_disconnected = @players.none? { |p| p[:connected] }
        if all_disconnected
          last_disc = @players.map { |p| p[:disconnected_at_mono] || @last_activity_mono }.max
          return (now_mono - last_disc) > @config.abandoned_room_ttl_seconds
        end

        (now_mono - @last_activity_mono) > @config.room_idle_ttl_seconds
      end
    end

    def join_player(nickname:, client:)
      @mutex.synchronize do
        if @state != 'waiting_players'
          return { ok: false, error: 'La partida de esta sala ya ha comenzado.' }
        end
        if @players.size >= @config.players_per_room
          return { ok: false, error: 'La sala ya está completa (máximo 3 jugadores).' }
        end

        slot_index = @players.size
        color = COLORS[slot_index]
        token = Security.generate_token(16)
        now = mono_now

        player = {
          slot_index: slot_index,
          color: color,
          nickname: nickname,
          token: token,
          client: client,
          connected: true,
          disconnected_at_mono: nil,
          lap_phase: 'waiting', # waiting | practice | lap1 | lap2 | finished
          lap_start_mono: nil,
          last_cp_mono: nil,
          next_cp: 0,
          cps_passed: 0,
          lap_invalid: false,
          lap1_ms: nil,
          lap1_valid: false,
          lap2_ms: nil,
          lap2_valid: false,
          best_lap_ms: nil,
          other_valid_lap_ms: nil,
          valid_laps_count: 0,
          best_lap_recorded_mono: nil,
          last_valid_cp: -1,
          rematch_ready: false
        }

        @players << player
        @last_activity_mono = now

        if @players.size == @config.players_per_room
          @state = 'starting_wait'
          @wait_deadline_mono = now + @config.room_start_wait_seconds
          @last_wait_broadcast_sec = @config.room_start_wait_seconds
        end

        snapshot = build_snapshot_locked
        notify_all_locked({ type: 'room_state', room: snapshot })

        {
          ok: true,
          player_token: token,
          slot_index: slot_index,
          color: color,
          match_id: @match_id,
          room: snapshot
        }
      end
    end

    def reconnect_player(token:, client:)
      @mutex.synchronize do
        player = @players.find { |p| p[:token] == token }
        return { ok: false, error: 'No se encontró tu plaza en esta sala.' } unless player

        old_client = player[:client]
        if old_client && old_client.id != client.id && !old_client.closed?
          old_client.send_json({ type: 'session_replaced', message: 'Tu sesión se ha reabierto en otro dispositivo o pestaña.' })
          old_client.close(1000, 'Reemplazada por reconexión')
        end

        player[:client] = client
        player[:connected] = true
        player[:disconnected_at_mono] = nil
        @last_activity_mono = mono_now

        snapshot = build_snapshot_locked
        notify_others_locked(client.id, { type: 'room_state', room: snapshot })

        {
          ok: true,
          slot_index: player[:slot_index],
          color: player[:color],
          match_id: @match_id,
          player_state: serialize_private_player_locked(player),
          room: snapshot
        }
      end
    end

    def detach_client(client)
      @mutex.synchronize do
        player = @players.find { |p| p[:client] && p[:client].id == client.id }
        return false unless player

        player[:connected] = false
        player[:client] = nil
        player[:disconnected_at_mono] = mono_now

        # Si aún no ha empezado y el jugador se va en sala de espera, se mantiene brevemente su plaza
        # para tolerar recargas accidentales sin bloquear la partida iniciada.
        notify_all_locked({ type: 'room_state', room: build_snapshot_locked })
        true
      end
    end

    def handle_checkpoint(client, msg)
      @mutex.synchronize do
        return unless @state == 'racing'

        player = find_connected_player_locked(client)
        return unless player
        return unless %w[practice lap1 lap2].include?(player[:lap_phase])

        cp_index = msg['checkpointIndex']
        x = msg['x']
        y = msg['y']
        return unless cp_index.is_a?(Integer) && cp_index >= 0 && cp_index < TrackValidator::CHECKPOINT_COUNT

        now = mono_now
        @last_activity_mono = now

        unless @validator.valid_checkpoint_position?(cp_index, x, y)
          mark_player_lap_invalid_locked(player, 'Posición de punto de control no válida')
          return
        end

        if player[:last_cp_mono] && (now - player[:last_cp_mono]) * 1000.0 < @validator.min_sector_ms
          if player[:lap_phase] != 'practice'
            mark_player_lap_invalid_locked(player, 'Paso por sector más rápido de lo físicamente posible')
          end
          return
        end

        if cp_index == player[:next_cp]
          player[:next_cp] += 1
          player[:cps_passed] += 1
          player[:last_valid_cp] = cp_index
          player[:last_cp_mono] = now
        elsif cp_index > player[:next_cp]
          if player[:lap_phase] != 'practice'
            mark_player_lap_invalid_locked(player, 'Punto de control omitido')
          end
          player[:next_cp] = cp_index + 1
          player[:last_valid_cp] = cp_index
          player[:last_cp_mono] = now
        end
      end
    end

    def handle_lap_invalid(client, _msg)
      @mutex.synchronize do
        return unless @state == 'racing'

        player = find_connected_player_locked(client)
        return unless player
        return unless %w[lap1 lap2].include?(player[:lap_phase])

        @last_activity_mono = mono_now
        mark_player_lap_invalid_locked(player, 'Vuelta invalidada en pista')
      end
    end

    def handle_finish_practice(client, msg)
      @mutex.synchronize do
        return unless @state == 'racing'

        player = find_connected_player_locked(client)
        return unless player && player[:lap_phase] == 'practice'

        now = mono_now
        @last_activity_mono = now
        elapsed_ms = ((now - (player[:lap_start_mono] || @race_start_mono)) * 1000.0).round

        return unless @validator.valid_finish_position?(msg['x'], msg['y'])
        return unless player[:next_cp] >= TrackValidator::CHECKPOINT_COUNT - 4 && player[:cps_passed] >= 4
        return unless @validator.physically_plausible_lap?(elapsed_ms, practice: true)

        player[:lap_phase] = 'lap1'
        reset_player_lap_counters_locked(player, now)
        notify_all_locked({ type: 'room_state', room: build_snapshot_locked })
      end
    end

    def handle_finish_lap(client, msg)
      @mutex.synchronize do
        return unless @state == 'racing'

        player = find_connected_player_locked(client)
        return unless player && %w[lap1 lap2].include?(player[:lap_phase])

        now = mono_now
        @last_activity_mono = now

        return unless @validator.valid_finish_position?(msg['x'], msg['y'])
        return unless player[:next_cp] >= TrackValidator::CHECKPOINT_COUNT - 4 && player[:cps_passed] >= 4

        # El servidor calcula el tiempo real transcurrido; ignora cualquier lapMs enviado por el cliente
        server_lap_ms = ((now - (player[:lap_start_mono] || now)) * 1000.0).round
        client_valid = msg['valid'] != false
        all_cps = !player[:lap_invalid] &&
                  player[:cps_passed] == TrackValidator::CHECKPOINT_COUNT &&
                  player[:next_cp] == TrackValidator::CHECKPOINT_COUNT
        plausible = @validator.physically_plausible_lap?(server_lap_ms, practice: false)
        is_valid = client_valid && all_cps && plausible

        if player[:lap_phase] == 'lap1'
          if is_valid
            player[:lap1_valid] = true
            player[:lap1_ms] = server_lap_ms
            recompute_player_best_locked(player, now)
          else
            player[:lap1_valid] = false
            player[:lap1_ms] = nil
          end
          player[:lap_phase] = 'lap2'
          reset_player_lap_counters_locked(player, now)
        elsif player[:lap_phase] == 'lap2'
          if is_valid
            player[:lap2_valid] = true
            player[:lap2_ms] = server_lap_ms
            recompute_player_best_locked(player, now)
          else
            player[:lap2_valid] = false
            player[:lap2_ms] = nil
          end
          player[:lap_phase] = 'finished'

          # Al terminar el primer jugador sus 2 vueltas oficiales, inicia el temporizador de 60 s
          if @finish_grace_deadline_mono.nil?
            @finish_grace_deadline_mono = now + @config.finish_grace_seconds
            @last_grace_broadcast_sec = @config.finish_grace_seconds
          end
        end

        send_to_player_locked(player, {
          type: 'lap_confirmed',
          lap1Ms: player[:lap1_ms],
          lap1Valid: player[:lap1_valid],
          lap2Ms: player[:lap2_ms],
          lap2Valid: player[:lap2_valid],
          bestLapMs: player[:best_lap_ms],
          lapPhase: player[:lap_phase]
        })

        check_race_completion_locked(now)
        notify_all_locked({ type: 'room_state', room: build_snapshot_locked })
      end
    end

    def handle_request_rematch(client)
      @mutex.synchronize do
        return unless @state == 'podium'

        player = find_connected_player_locked(client)
        return unless player

        @last_activity_mono = mono_now
        player[:rematch_ready] = true

        connected_players = @players.select { |p| p[:connected] }
        if !connected_players.empty? && connected_players.all? { |p| p[:rematch_ready] }
          start_rematch_locked
        else
          notify_all_locked({ type: 'room_state', room: build_snapshot_locked })
        end
      end
    end

    def handle_request_new_room(client, new_code)
      @mutex.synchronize do
        return false unless @state == 'podium'
        return false unless find_connected_player_locked(client)

        old_players = @players.dup
        @code = new_code
        @match_id = Security.generate_token(8)
        @state = 'waiting_players'
        @players = []
        @wait_deadline_mono = nil
        @countdown_start_mono = nil
        @countdown_last_step = nil
        @race_start_mono = nil
        @finish_grace_deadline_mono = nil
        @podium_recorded = false
        @last_activity_mono = mono_now

        old_players.each do |p|
          next unless p[:client] && !p[:client].closed?

          p[:client].send_json({
            type: 'new_room_created',
            newCode: new_code,
            message: "Se ha cerrado la partida anterior. Nuevo código disponible: #{new_code}"
          })
        end
        true
      end
    end

    def tick(now_mono = mono_now)
      @mutex.synchronize do
        case @state
        when 'starting_wait'
          if now_mono >= @wait_deadline_mono
            @state = 'countdown'
            @countdown_start_mono = now_mono
            @countdown_last_step = 3
            @last_wait_broadcast_sec = nil
            notify_all_locked({
              type: 'countdown',
              step: 3,
              label: '3',
              room: build_snapshot_locked
            })
          else
            rem_sec = (@wait_deadline_mono - now_mono).ceil
            if rem_sec != @last_wait_broadcast_sec
              @last_wait_broadcast_sec = rem_sec
              notify_all_locked({ type: 'room_state', room: build_snapshot_locked })
            end
          end
        when 'countdown'
          elapsed = now_mono - @countdown_start_mono
          step = if elapsed < 1.0
                   3
                 elsif elapsed < 2.0
                   2
                 elsif elapsed < 3.0
                   1
                 else
                   0
                 end

          if step != @countdown_last_step
            @countdown_last_step = step
            if step.positive?
              notify_all_locked({
                type: 'countdown',
                step: step,
                label: step.to_s,
                room: build_snapshot_locked
              })
            else
              start_racing_locked(now_mono)
            end
          end
        when 'racing'
          check_race_completion_locked(now_mono)
          if @state == 'racing' && @finish_grace_deadline_mono
            rem_sec = [(@finish_grace_deadline_mono - now_mono).ceil, 0].max
            if rem_sec != @last_grace_broadcast_sec
              @last_grace_broadcast_sec = rem_sec
              notify_all_locked({ type: 'room_state', room: build_snapshot_locked })
            end
          end
        end
      end
    end

    def snapshot
      @mutex.synchronize { build_snapshot_locked }
    end

    private

    def mono_now
      Process.clock_gettime(Process::CLOCK_MONOTONIC)
    end

    def find_connected_player_locked(client)
      @players.find { |p| p[:client] && p[:client].id == client.id }
    end

    def mark_player_lap_invalid_locked(player, reason)
      return if player[:lap_invalid]

      player[:lap_invalid] = true
      send_to_player_locked(player, { type: 'server_lap_invalid', reason: reason })
    end

    def reset_player_lap_counters_locked(player, now)
      player[:lap_start_mono] = now
      player[:last_cp_mono] = nil
      player[:next_cp] = 0
      player[:cps_passed] = 0
      player[:lap_invalid] = false
      player[:last_valid_cp] = -1
    end

    def recompute_player_best_locked(player, now)
      valid_times = []
      valid_times << player[:lap1_ms] if player[:lap1_valid] && player[:lap1_ms]
      valid_times << player[:lap2_ms] if player[:lap2_valid] && player[:lap2_ms]

      player[:valid_laps_count] = valid_times.size
      return if valid_times.empty?

      sorted = valid_times.sort
      new_best = sorted[0]
      if player[:best_lap_ms].nil? || new_best < player[:best_lap_ms]
        player[:best_lap_recorded_mono] = (now * 1000.0).round
      end
      player[:best_lap_ms] = new_best
      player[:other_valid_lap_ms] = sorted[1]
    end

    def start_racing_locked(now_mono)
      @state = 'racing'
      @race_start_mono = now_mono
      @finish_grace_deadline_mono = nil
      @podium_recorded = false
      @players.each do |p|
        p[:lap_phase] = 'practice'
        reset_player_lap_counters_locked(p, now_mono)
        p[:lap1_ms] = nil
        p[:lap1_valid] = false
        p[:lap2_ms] = nil
        p[:lap2_valid] = false
        p[:best_lap_ms] = nil
        p[:other_valid_lap_ms] = nil
        p[:valid_laps_count] = 0
        p[:best_lap_recorded_mono] = nil
        p[:rematch_ready] = false
      end

      notify_all_locked({
        type: 'race_go',
        label: '¡YA!',
        room: build_snapshot_locked
      })
    end

    def start_rematch_locked
      now = mono_now
      @match_id = Security.generate_token(8)
      @wait_deadline_mono = now + 3.0 # Espera breve antes de la nueva cuenta atrás
      @state = 'starting_wait'
      @countdown_start_mono = nil
      @countdown_last_step = nil
      @race_start_mono = nil
      @finish_grace_deadline_mono = nil
      @podium_recorded = false

      @players.each do |p|
        p[:lap_phase] = 'waiting'
        reset_player_lap_counters_locked(p, now)
        p[:lap1_ms] = nil
        p[:lap1_valid] = false
        p[:lap2_ms] = nil
        p[:lap2_valid] = false
        p[:best_lap_ms] = nil
        p[:other_valid_lap_ms] = nil
        p[:valid_laps_count] = 0
        p[:best_lap_recorded_mono] = nil
        p[:rematch_ready] = false
      end

      notify_all_locked({
        type: 'rematch_started',
        room: build_snapshot_locked
      })
    end

    def check_race_completion_locked(now_mono)
      return unless @state == 'racing'

      all_finished = !@players.empty? && @players.all? { |p| p[:lap_phase] == 'finished' }
      grace_expired = @finish_grace_deadline_mono && now_mono >= @finish_grace_deadline_mono
      return unless all_finished || grace_expired

      @state = 'podium'
      @players.each { |p| p[:lap_phase] = 'finished' if p[:lap_phase] != 'finished' }
      record_daily_podium_locked
      day_key = MadridClock.current_day_key
      daily = @storage.get_daily_podium(day_key, 3)

      notify_all_locked({
        type: 'podium_final',
        room: build_snapshot_locked,
        dailyPodium: daily,
        dayKey: day_key
      })
      @on_room_updated&.call
    end

    def record_daily_podium_locked
      return if @podium_recorded

      @podium_recorded = true
      day_key = MadridClock.current_day_key
      @players.each do |p|
        next unless p[:best_lap_ms] && p[:valid_laps_count].positive?

        @storage.record_daily_entry(
          day_key: day_key,
          nickname: p[:nickname],
          car_color: p[:color],
          lap_ms: p[:best_lap_ms],
          second_lap_ms: p[:other_valid_lap_ms],
          recorded_at_ms: p[:best_lap_recorded_mono] || (mono_now * 1000.0).round,
          room_code: @code
        )
      end
    end

    def sorted_standings_locked
      sorted = @players.sort_by do |p|
        has_valid = p[:valid_laps_count].positive? ? 0 : 1
        best = p[:best_lap_ms] || 999_999_999
        # Más vueltas válidas (2 antes que 1) y segunda vuelta válida más rápida en desempate
        two_laps_bonus = p[:valid_laps_count] >= 2 ? 0 : 1
        other = p[:other_valid_lap_ms] || 999_999_999
        rec_ts = p[:best_lap_recorded_mono] || 999_999_999_999
        [has_valid, best, two_laps_bonus, other, rec_ts, p[:slot_index]]
      end

      sorted.each_with_index.map do |p, idx|
        {
          position: idx + 1,
          slotIndex: p[:slot_index],
          nickname: p[:nickname],
          color: p[:color],
          connected: p[:connected],
          lapPhase: p[:lap_phase],
          bestLapMs: p[:best_lap_ms],
          otherValidLapMs: p[:other_valid_lap_ms],
          validLapsCount: p[:valid_laps_count],
          rematchReady: p[:rematch_ready]
        }
      end
    end

    def build_snapshot_locked
      now = mono_now
      wait_remaining_ms = @wait_deadline_mono ? [((@wait_deadline_mono - now) * 1000).round, 0].max : nil
      finish_remaining_ms = @finish_grace_deadline_mono ? [((@finish_grace_deadline_mono - now) * 1000).round, 0].max : nil

      {
        code: @code,
        matchId: @match_id,
        state: @state,
        playerCount: @players.size,
        maxPlayers: @config.players_per_room,
        waitRemainingMs: wait_remaining_ms,
        finishGraceRemainingMs: finish_remaining_ms,
        standings: sorted_standings_locked
      }
    end

    def serialize_private_player_locked(p)
      {
        slotIndex: p[:slot_index],
        color: p[:color],
        nickname: p[:nickname],
        lapPhase: p[:lap_phase],
        nextCheckpoint: p[:next_cp],
        checkpointsPassed: p[:cps_passed],
        lastValidCheckpoint: p[:last_valid_cp],
        lapInvalid: p[:lap_invalid],
        lap1Ms: p[:lap1_ms],
        lap1Valid: p[:lap1_valid],
        lap2Ms: p[:lap2_ms],
        lap2Valid: p[:lap2_valid],
        bestLapMs: p[:best_lap_ms],
        lapElapsedMs: p[:lap_start_mono] ? ((mono_now - p[:lap_start_mono]) * 1000.0).round : 0
      }
    end

    def send_to_player_locked(player, payload)
      c = player[:client]
      return unless c && !c.closed?

      c.send_json(payload)
    end

    def notify_all_locked(payload)
      @players.each { |p| send_to_player_locked(p, payload) }
    end

    def notify_others_locked(except_client_id, payload)
      @players.each do |p|
        next if p[:client] && p[:client].id == except_client_id

        send_to_player_locked(p, payload)
      end
    end
  end
end
