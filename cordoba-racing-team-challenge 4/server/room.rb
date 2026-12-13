# frozen_string_literal: true

require_relative 'security'
require_relative 'storage'
require_relative 'track_validator'
require_relative 'customization'

module CRT
  # Representa una sala independiente de 3 jugadores con máquina de estados,
  # soporte multi-circuito, modo Carrera Única y Campeonato, validación en servidor,
  # reconexión, revancha, cambio de circuito y continuidad sin abandonar la sala.
  class Room
    COLORS = %w[green blue red].freeze
    CHAMPIONSHIP_POINTS = [25, 18, 15].freeze

    attr_reader :code, :match_id, :state, :created_at_mono, :last_activity_mono,
                :players, :mode, :circuit_id

    def initialize(code:, config:, validator:, storage:, mode: 'single', circuit_id: 'montmelo', on_room_updated: nil)
      @code = code
      @config = config
      @storage = storage
      @on_room_updated = on_room_updated
      @mutex = Mutex.new

      @mode = mode.to_s == 'championship' ? 'championship' : 'single'
      @championship_circuits = TrackValidator::CHAMPIONSHIP_ORDER.dup
      @championship_index = 0
      @championship_rounds = []
      @championship_finished = false
      @circuit_id = @mode == 'championship' ? @championship_circuits[0] : TrackValidator.sanitize_circuit_id(circuit_id)
      @validator = (@circuit_id == validator.circuit_id) ? validator : TrackValidator.for_circuit(@circuit_id)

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
      @pending_change_circuit_id = nil
      @pending_mode_restart = nil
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

    def join_player(nickname:, client:, customization: nil)
      @mutex.synchronize do
        if @state != 'waiting_players'
          return { ok: false, error: 'La partida de esta sala ya ha comenzado.' }
        end
        if @players.size >= @config.players_per_room
          return { ok: false, error: 'La sala ya está completa (máximo 3 jugadores).' }
        end

        slot_index = @players.size
        color = COLORS[slot_index]
        other_customs = @players.map { |p| p[:customization] }.compact
        chosen_custom = if customization.is_a?(Hash)
                          v = Customization.validate_and_sanitize(
                            customization,
                            other_customizations: other_customs,
                            strict_conflicts: true
                          )
                          return { ok: false, error: v[:error], code: v[:code] || 'invalid_customization' } unless v[:ok]

                          v[:value]
                        else
                          Customization.default_for_slot(slot_index, other_customs)
                        end

        token = Security.generate_token(16)
        now = mono_now

        player = {
          slot_index: slot_index,
          color: color,
          customization: chosen_custom,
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
          rematch_ready: false,
          next_race_ready: false,
          change_circuit_ready: false,
          championship_points: 0,
          championship_wins: 0,
          championship_laps_sum: 0,
          last_race_points: 0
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
          customization: Customization.serialize(chosen_custom),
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
          customization: Customization.serialize(player[:customization]),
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

    def handle_update_customization(client, msg)
      @mutex.synchronize do
        player = find_connected_player_locked(client)
        return { ok: false, error: 'No perteneces a esta sala.' } unless player

        unless can_customize_locked?
          err = if @mode == 'championship' && !@championship_finished && !@championship_rounds.empty?
                  'Durante un campeonato en curso no se puede cambiar la personalización hasta terminarlo.'
                else
                  'Solo puedes personalizar tu coche antes de la salida o al finalizar la partida.'
                end
          send_to_player_locked(player, { type: 'customization_error', code: 'customization_locked', message: err })
          return { ok: false, error: err }
        end

        other_customs = @players.reject { |p| p[:slot_index] == player[:slot_index] }.map { |p| p[:customization] }.compact
        res = Customization.validate_and_sanitize(
          msg['customization'],
          other_customizations: other_customs,
          strict_conflicts: true
        )
        unless res[:ok]
          send_to_player_locked(player, {
            type: 'customization_error',
            code: res[:code] || 'invalid_customization',
            message: res[:error]
          })
          return res
        end

        player[:customization] = res[:value]
        @last_activity_mono = mono_now
        serialized = Customization.serialize(player[:customization])
        send_to_player_locked(player, {
          type: 'customization_updated',
          customization: serialized
        })
        notify_all_locked({ type: 'room_state', room: build_snapshot_locked })
        { ok: true, customization: serialized }
      end
    end

    def handle_request_rematch(client)
      @mutex.synchronize do
        return unless @state == 'podium'

        player = find_connected_player_locked(client)
        return unless player

        @last_activity_mono = mono_now
        player[:rematch_ready] = true
        player[:next_race_ready] = false
        player[:change_circuit_ready] = false

        connected_players = @players.select { |p| p[:connected] }
        if !connected_players.empty? && connected_players.all? { |p| p[:rematch_ready] }
          if @mode == 'championship' && @championship_finished
            reset_championship_progress_locked
          elsif @mode == 'championship' && !@championship_rounds.empty?
            # Si se repite una carrera intermedia del campeonato, revertir los puntos de esta ronda para no duplicarlos
            revert_last_championship_round_locked
          end
          start_rematch_locked
        else
          notify_all_locked({ type: 'room_state', room: build_snapshot_locked })
        end
      end
    end

    def handle_request_next_championship_race(client)
      @mutex.synchronize do
        return unless @state == 'podium' && @mode == 'championship' && !@championship_finished

        player = find_connected_player_locked(client)
        return unless player

        @last_activity_mono = mono_now
        player[:next_race_ready] = true
        player[:rematch_ready] = false
        player[:change_circuit_ready] = false

        connected_players = @players.select { |p| p[:connected] }
        if !connected_players.empty? && connected_players.all? { |p| p[:next_race_ready] }
          @championship_index += 1
          @circuit_id = @championship_circuits[@championship_index]
          @validator = TrackValidator.for_circuit(@circuit_id)
          start_rematch_locked
        else
          notify_all_locked({ type: 'room_state', room: build_snapshot_locked })
        end
      end
    end

    def handle_request_change_circuit(client, msg)
      @mutex.synchronize do
        return unless @state == 'podium'

        player = find_connected_player_locked(client)
        return unless player

        cid = TrackValidator.sanitize_circuit_id(msg['circuitId'])
        new_mode = msg['mode'].to_s == 'championship' ? 'championship' : 'single'
        @last_activity_mono = mono_now

        # Si se cambia la propuesta de circuito o modo, reiniciar votos previos
        if @pending_change_circuit_id != cid || @pending_mode_restart != new_mode
          @pending_change_circuit_id = cid
          @pending_mode_restart = new_mode
          @players.each { |p| p[:change_circuit_ready] = false }
        end

        player[:change_circuit_ready] = true
        player[:rematch_ready] = false
        player[:next_race_ready] = false

        connected_players = @players.select { |p| p[:connected] }
        if !connected_players.empty? && connected_players.all? { |p| p[:change_circuit_ready] }
          @mode = @pending_mode_restart || 'single'
          if @mode == 'championship'
            reset_championship_progress_locked
          else
            @circuit_id = @pending_change_circuit_id
            @validator = TrackValidator.for_circuit(@circuit_id)
            @championship_finished = false
          end
          @pending_change_circuit_id = nil
          @pending_mode_restart = nil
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
        @mode = 'single'
        @circuit_id = TrackValidator::DEFAULT_CIRCUIT_ID
        @validator = TrackValidator.for_circuit(@circuit_id)
        @championship_index = 0
        @championship_rounds = []
        @championship_finished = false
        @players = []
        @wait_deadline_mono = nil
        @last_wait_broadcast_sec = nil
        @countdown_start_mono = nil
        @countdown_last_step = nil
        @race_start_mono = nil
        @finish_grace_deadline_mono = nil
        @last_grace_broadcast_sec = nil
        @podium_recorded = false
        @pending_change_circuit_id = nil
        @pending_mode_restart = nil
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

    def can_customize_locked?
      return true if @state == 'waiting_players'
      if @state == 'starting_wait'
        return @mode == 'single' || (@championship_index.zero? && @championship_rounds.empty?)
      end
      if @state == 'podium'
        return @mode == 'single' || @championship_finished
      end

      false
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

    def reset_championship_progress_locked
      @championship_index = 0
      @championship_rounds = []
      @championship_finished = false
      @circuit_id = @championship_circuits[0]
      @validator = TrackValidator.for_circuit(@circuit_id)
      @players.each do |p|
        p[:championship_points] = 0
        p[:championship_wins] = 0
        p[:championship_laps_sum] = 0
        p[:last_race_points] = 0
      end
    end

    def revert_last_championship_round_locked
      last_round = @championship_rounds.pop
      return unless last_round

      @players.each do |p|
        p[:championship_points] = [p[:championship_points] - p[:last_race_points], 0].max
        p[:championship_wins] = [p[:championship_wins] - 1, 0].max if p[:last_race_points] == CHAMPIONSHIP_POINTS[0]
        p[:last_race_points] = 0
      end
    end

    def start_racing_locked(now_mono)
      @state = 'racing'
      @race_start_mono = now_mono
      @finish_grace_deadline_mono = nil
      @last_grace_broadcast_sec = nil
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
        p[:next_race_ready] = false
        p[:change_circuit_ready] = false
        p[:last_race_points] = 0
      end

      notify_all_locked({
        type: 'race_go',
        label: '¡YA!',
        room: build_snapshot_locked
      })
    end

    def start_rematch_locked
      now = mono_now
      rematch_wait = [@config.room_start_wait_seconds, 3].min
      @match_id = Security.generate_token(8)
      @wait_deadline_mono = now + rematch_wait
      @last_wait_broadcast_sec = rematch_wait
      @state = 'starting_wait'
      @countdown_start_mono = nil
      @countdown_last_step = nil
      @race_start_mono = nil
      @finish_grace_deadline_mono = nil
      @last_grace_broadcast_sec = nil
      @podium_recorded = false
      @pending_change_circuit_id = nil
      @pending_mode_restart = nil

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
        p[:next_race_ready] = false
        p[:change_circuit_ready] = false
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
      record_results_and_championship_locked
      day_key = MadridClock.current_day_key
      daily = @storage.get_daily_podium(day_key, 3)
      circuit_daily = @storage.get_circuit_daily_podium(day_key, @circuit_id, 3)
      circuit_hist = @storage.get_circuit_historical_podium(@circuit_id, 3)

      notify_all_locked({
        type: 'podium_final',
        room: build_snapshot_locked,
        dailyPodium: daily,
        circuitDailyPodium: circuit_daily,
        circuitHistoricalPodium: circuit_hist,
        dayKey: day_key
      })
      @on_room_updated&.call
    end

    def record_results_and_championship_locked
      return if @podium_recorded

      @podium_recorded = true
      day_key = MadridClock.current_day_key

      @players.each do |p|
        next unless p[:best_lap_ms] && p[:valid_laps_count].positive?

        custom = p[:customization] || {}
        @storage.record_daily_entry(
          day_key: day_key,
          circuit_id: @circuit_id,
          mode: @mode,
          nickname: p[:nickname],
          car_color: custom[:body_color] || p[:color],
          car_number: custom[:number],
          lap_ms: p[:best_lap_ms],
          second_lap_ms: p[:other_valid_lap_ms],
          recorded_at_ms: p[:best_lap_recorded_mono] || (mono_now * 1000.0).round,
          room_code: @code
        )
        # Guardar también la segunda vuelta válida en el historial permanente (sin duplicar en daily_podium)
        if p[:valid_laps_count] >= 2 && p[:other_valid_lap_ms]
          @storage.record_history_entry(
            day_key: day_key,
            circuit_id: @circuit_id,
            mode: @mode,
            nickname: p[:nickname],
            car_color: custom[:body_color] || p[:color],
            car_number: custom[:number],
            lap_ms: p[:other_valid_lap_ms],
            second_lap_ms: p[:best_lap_ms],
            recorded_at_ms: (mono_now * 1000.0).round,
            room_code: @code
          )
        end
      end

      race_standings = sorted_standings_locked
      winner = race_standings.first
      @storage.record_race_completed(
        day_key: day_key,
        circuit_id: @circuit_id,
        mode: @mode,
        player_count: @players.size,
        winner_nickname: winner ? winner[:nickname] : '',
        winner_color: winner ? (winner[:bodyColor] || winner[:color]) : '',
        winner_lap_ms: winner ? winner[:bestLapMs] : nil,
        room_code: @code
      )

      return unless @mode == 'championship'

      race_standings.each_with_index do |entry, idx|
        pts = CHAMPIONSHIP_POINTS[idx] || 0
        pl = @players.find { |x| x[:slot_index] == entry[:slotIndex] }
        next unless pl

        pl[:last_race_points] = pts
        pl[:championship_points] += pts
        pl[:championship_wins] += 1 if idx.zero?
        pl[:championship_laps_sum] += pl[:best_lap_ms] if pl[:best_lap_ms]
      end

      c_info = TrackValidator::CIRCUITS_BY_ID[@circuit_id]
      @championship_rounds << {
        roundIndex: @championship_index + 1,
        circuitId: @circuit_id,
        circuitName: c_info ? c_info[:name] : @circuit_id,
        standings: sorted_standings_locked.map do |s|
          {
            position: s[:position],
            nickname: s[:nickname],
            color: s[:color],
            bestLapMs: s[:bestLapMs],
            pointsEarned: s[:lastRacePoints]
          }
        end
      }

      if @championship_index >= @championship_circuits.length - 1
        @championship_finished = true
        champ_standings = championship_standings_locked
        champ_winner = champ_standings.first
        @storage.record_championship_completed(
          day_key: day_key,
          room_code: @code,
          winner_nickname: champ_winner ? champ_winner[:nickname] : '',
          winner_color: champ_winner ? champ_winner[:color] : '',
          winner_points: champ_winner ? champ_winner[:points] : 0,
          standings: champ_standings,
          circuits: @championship_circuits
        )
      end
    end

    def sorted_standings_locked
      sorted = @players.sort_by do |p|
        has_valid = p[:valid_laps_count].positive? ? 0 : 1
        best = p[:best_lap_ms] || 999_999_999
        two_laps_bonus = p[:valid_laps_count] >= 2 ? 0 : 1
        other = p[:other_valid_lap_ms] || 999_999_999
        rec_ts = p[:best_lap_recorded_mono] || 999_999_999_999
        [has_valid, best, two_laps_bonus, other, rec_ts, p[:slot_index]]
      end

      sorted.each_with_index.map do |p, idx|
        custom = p[:customization]
        {
          position: idx + 1,
          slotIndex: p[:slot_index],
          nickname: p[:nickname],
          color: p[:color],
          bodyColor: custom ? custom[:body_color] : p[:color],
          carNumber: custom ? custom[:number] : nil,
          customization: Customization.serialize(custom),
          connected: p[:connected],
          lapPhase: p[:lap_phase],
          bestLapMs: p[:best_lap_ms],
          otherValidLapMs: p[:other_valid_lap_ms],
          validLapsCount: p[:valid_laps_count],
          rematchReady: p[:rematch_ready],
          nextRaceReady: p[:next_race_ready],
          changeCircuitReady: p[:change_circuit_ready],
          championshipPoints: p[:championship_points],
          lastRacePoints: p[:last_race_points]
        }
      end
    end

    def championship_standings_locked
      sorted = @players.sort_by do |p|
        [
          -p[:championship_points],
          -p[:championship_wins],
          p[:championship_laps_sum].positive? ? p[:championship_laps_sum] : 999_999_999,
          p[:slot_index]
        ]
      end
      sorted.each_with_index.map do |p, idx|
        custom = p[:customization]
        {
          position: idx + 1,
          slotIndex: p[:slot_index],
          nickname: p[:nickname],
          color: custom ? custom[:body_color] : p[:color],
          bodyColor: custom ? custom[:body_color] : p[:color],
          carNumber: custom ? custom[:number] : nil,
          points: p[:championship_points],
          wins: p[:championship_wins],
          lastRacePoints: p[:last_race_points]
        }
      end
    end

    def build_snapshot_locked
      now = mono_now
      wait_remaining_ms = @wait_deadline_mono ? [((@wait_deadline_mono - now) * 1000).round, 0].max : nil
      finish_remaining_ms = @finish_grace_deadline_mono ? [((@finish_grace_deadline_mono - now) * 1000).round, 0].max : nil
      c_info = TrackValidator::CIRCUITS_BY_ID[@circuit_id] || TrackValidator::CIRCUITS.first
      pending_c = @pending_change_circuit_id ? TrackValidator::CIRCUITS_BY_ID[@pending_change_circuit_id] : nil

      championship_data = if @mode == 'championship'
                            next_id = @championship_finished ? nil : @championship_circuits[@championship_index + 1]
                            next_c = next_id ? TrackValidator::CIRCUITS_BY_ID[next_id] : nil
                            {
                              roundIndex: @championship_index + 1,
                              totalRounds: @championship_circuits.length,
                              circuits: @championship_circuits,
                              finished: @championship_finished,
                              nextCircuitId: next_id,
                              nextCircuitName: next_c ? next_c[:name] : nil,
                              standings: championship_standings_locked,
                              rounds: @championship_rounds
                            }
                          end

      {
        code: @code,
        matchId: @match_id,
        state: @state,
        mode: @mode,
        canCustomize: can_customize_locked?,
        circuitId: @circuit_id,
        circuitName: c_info[:name],
        circuitShortName: c_info[:short_name],
        circuitDifficulty: c_info[:difficulty],
        playerCount: @players.size,
        maxPlayers: @config.players_per_room,
        waitRemainingMs: wait_remaining_ms,
        finishGraceRemainingMs: finish_remaining_ms,
        pendingChangeCircuitId: @pending_change_circuit_id,
        pendingChangeCircuitName: pending_c ? pending_c[:name] : nil,
        pendingModeRestart: @pending_mode_restart,
        championship: championship_data,
        standings: sorted_standings_locked
      }
    end

    def serialize_private_player_locked(p)
      {
        slotIndex: p[:slot_index],
        color: p[:color],
        customization: Customization.serialize(p[:customization]),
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
