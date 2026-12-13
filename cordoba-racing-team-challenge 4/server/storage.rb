# frozen_string_literal: true

require 'fileutils'
require 'json'
require 'open3'
require 'time'
require_relative 'track_validator'
require_relative 'customization'

module CRT
  # Utilidades de fecha y hora en Europe/Madrid para el reinicio diario a las 00:00.
  module MadridClock
    module_function

    def current_day_key(now = Time.now)
      prev_tz = ENV['TZ']
      ENV['TZ'] = 'Europe/Madrid'
      now.localtime.strftime('%Y-%m-%d')
    ensure
      ENV['TZ'] = prev_tz if prev_tz
    end

    def current_timestamp_iso(now = Time.now)
      prev_tz = ENV['TZ']
      ENV['TZ'] = 'Europe/Madrid'
      now.localtime.strftime('%Y-%m-%d %H:%M')
    ensure
      ENV['TZ'] = prev_tz if prev_tz
    end
  end

  # Adaptador base de almacenamiento (podio diario, históricos por circuito, estadísticas y campeonatos).
  class BaseStorage
    def get_daily_podium(_day_key, _limit = 3, circuit_id: nil)
      raise NotImplementedError
    end

    def record_daily_entry(**_kwargs)
      raise NotImplementedError
    end

    def prune_old_days(_keep_day_key)
      raise NotImplementedError
    end

    def get_circuit_daily_podium(day_key, circuit_id, limit = 3)
      get_daily_podium(day_key, limit, circuit_id: circuit_id)
    end

    def get_circuit_historical_podium(_circuit_id, _limit = 3)
      raise NotImplementedError
    end

    def get_global_historical_podium(_limit = 10)
      raise NotImplementedError
    end

    def get_lap_history(circuit_id: nil, limit: 100)
      raise NotImplementedError
    end

    def record_history_entry(**_kwargs)
      raise NotImplementedError
    end

    def get_permanent_history(day_key: nil, circuit_id: nil, nickname: nil, mode: nil, limit: 500)
      raise NotImplementedError
    end

    def get_available_history_dates
      raise NotImplementedError
    end

    def record_race_completed(**_kwargs)
      raise NotImplementedError
    end

    def record_championship_completed(**_kwargs)
      raise NotImplementedError
    end

    def get_championship_history(_limit = 20)
      raise NotImplementedError
    end

    def get_global_stats(_day_key)
      raise NotImplementedError
    end
  end

  # Almacenamiento en memoria (útil para pruebas automatizadas o entornos sin disco).
  class MemoryStorage < BaseStorage
    def initialize
      @mutex = Mutex.new
      @entries = []
      @history = []
      @races = []
      @championships = []
      @next_id = 1
      @next_hist_id = 1
      @next_race_id = 1
      @next_champ_id = 1
    end

    def record_daily_entry(day_key:, nickname:, car_color:, lap_ms:, second_lap_ms:, recorded_at_ms:, room_code: nil, circuit_id: 'montmelo', mode: 'single', car_number: nil, recorded_at_iso: nil)
      raise ArgumentError, 'day_key inválido' unless day_key.to_s =~ /\A\d{4}-\d{2}-\d{2}\z/
      raise ArgumentError, 'lap_ms inválido' unless lap_ms.is_a?(Integer) && lap_ms.positive?

      cid = TrackValidator.sanitize_circuit_id(circuit_id)
      sec = second_lap_ms.is_a?(Integer) && second_lap_ms.positive? ? second_lap_ms : nil
      cnum = car_number.is_a?(Integer) && car_number.positive? ? car_number : nil
      ts_iso = recorded_at_iso && !recorded_at_iso.to_s.empty? ? recorded_at_iso.to_s : MadridClock.current_timestamp_iso
      norm_mode = mode.to_s == 'championship' ? 'championship' : 'single'

      @mutex.synchronize do
        entry = {
          id: @next_id,
          day_key: day_key,
          recorded_at_iso: ts_iso,
          circuit_id: cid,
          nickname: nickname.to_s,
          car_color: car_color.to_s,
          car_number: cnum,
          lap_ms: lap_ms,
          second_lap_ms: sec,
          recorded_at_ms: recorded_at_ms.to_i,
          room_code: room_code.to_s,
          mode: norm_mode
        }
        @next_id += 1
        @entries << entry
        prune_locked(day_key)

        hist_entry = entry.merge(id: @next_hist_id)
        @next_hist_id += 1
        @history << hist_entry
        entry[:id]
      end
    end

    def record_history_entry(day_key:, nickname:, car_color:, lap_ms:, second_lap_ms: nil, recorded_at_ms: 0, room_code: nil, circuit_id: 'montmelo', mode: 'single', car_number: nil, recorded_at_iso: nil)
      raise ArgumentError, 'day_key inválido' unless day_key.to_s =~ /\A\d{4}-\d{2}-\d{2}\z/
      raise ArgumentError, 'lap_ms inválido' unless lap_ms.is_a?(Integer) && lap_ms.positive?

      cid = TrackValidator.sanitize_circuit_id(circuit_id)
      sec = second_lap_ms.is_a?(Integer) && second_lap_ms.positive? ? second_lap_ms : nil
      cnum = car_number.is_a?(Integer) && car_number.positive? ? car_number : nil
      ts_iso = recorded_at_iso && !recorded_at_iso.to_s.empty? ? recorded_at_iso.to_s : MadridClock.current_timestamp_iso
      norm_mode = mode.to_s == 'championship' ? 'championship' : 'single'

      @mutex.synchronize do
        hist_entry = {
          id: @next_hist_id,
          day_key: day_key,
          recorded_at_iso: ts_iso,
          circuit_id: cid,
          nickname: nickname.to_s,
          car_color: car_color.to_s,
          car_number: cnum,
          lap_ms: lap_ms,
          second_lap_ms: sec,
          recorded_at_ms: recorded_at_ms.to_i,
          room_code: room_code.to_s,
          mode: norm_mode
        }
        @next_hist_id += 1
        @history << hist_entry
        hist_entry[:id]
      end
    end

    def get_daily_podium(day_key, limit = 3, circuit_id: nil)
      @mutex.synchronize do
        prune_locked(day_key)
        rows = @entries.select { |e| e[:day_key] == day_key }
        if circuit_id && !circuit_id.to_s.empty?
          cid = TrackValidator.sanitize_circuit_id(circuit_id)
          rows = rows.select { |e| e[:circuit_id] == cid }
        end
        sort_and_format_rows(rows, limit)
      end
    end

    def get_circuit_historical_podium(circuit_id, limit = 3)
      cid = TrackValidator.sanitize_circuit_id(circuit_id)
      @mutex.synchronize do
        rows = @history.select { |e| e[:circuit_id] == cid }
        sort_and_format_rows(rows, limit)
      end
    end

    def get_global_historical_podium(limit = 10)
      lim = limit.nil? ? 1000 : [[limit.to_i, 1].max, 1000].min
      @mutex.synchronize do
        sort_and_format_rows(@history, lim)
      end
    end

    def get_lap_history(circuit_id: nil, limit: 100)
      lim = [[limit.to_i, 1].max, 500].min
      @mutex.synchronize do
        rows = @history
        if circuit_id && !circuit_id.to_s.empty? && circuit_id != 'all'
          cid = TrackValidator.sanitize_circuit_id(circuit_id)
          rows = rows.select { |e| e[:circuit_id] == cid }
        end
        rows.reverse.first(lim).each_with_index.map do |row, idx|
          format_entry(row, idx + 1)
        end
      end
    end

    def get_permanent_history(day_key: nil, circuit_id: nil, nickname: nil, mode: nil, limit: 500)
      lim = [[limit.to_i, 1].max, 1000].min
      norm_nick = normalize_search(nickname)
      @mutex.synchronize do
        rows = @history.select do |e|
          ok = true
          if day_key && day_key.to_s =~ /\A\d{4}-\d{2}-\d{2}\z/
            ok &&= (e[:day_key] == day_key.to_s)
          end
          if circuit_id && !circuit_id.to_s.empty? && circuit_id != 'all'
            ok &&= (e[:circuit_id] == TrackValidator.sanitize_circuit_id(circuit_id))
          end
          if mode && %w[single championship].include?(mode.to_s)
            ok &&= (e[:mode].to_s == mode.to_s)
          end
          unless norm_nick.empty?
            ok &&= normalize_search(e[:nickname]).include?(norm_nick)
          end
          ok
        end
        sorted = rows.sort_by { |e| [e[:day_key].to_s, e[:recorded_at_iso].to_s, e[:id]] }.reverse
        sorted.first(lim).each_with_index.map { |row, idx| format_entry(row, idx + 1) }
      end
    end

    def get_available_history_dates
      @mutex.synchronize do
        @history.map { |e| e[:day_key] }.uniq.sort.reverse
      end
    end

    def record_race_completed(day_key:, circuit_id:, mode:, player_count:, winner_nickname:, winner_color:, winner_lap_ms:, room_code: '')
      cid = TrackValidator.sanitize_circuit_id(circuit_id)
      @mutex.synchronize do
        row = {
          id: @next_race_id,
          day_key: day_key.to_s,
          recorded_at_iso: MadridClock.current_timestamp_iso,
          circuit_id: cid,
          mode: mode.to_s,
          player_count: player_count.to_i,
          winner_nickname: winner_nickname.to_s,
          winner_color: winner_color.to_s,
          winner_lap_ms: winner_lap_ms.is_a?(Integer) ? winner_lap_ms : nil,
          room_code: room_code.to_s
        }
        @next_race_id += 1
        @races << row
        row[:id]
      end
    end

    def record_championship_completed(day_key:, room_code:, winner_nickname:, winner_color:, winner_points:, standings:, circuits:)
      @mutex.synchronize do
        row = {
          id: @next_champ_id,
          day_key: day_key.to_s,
          recorded_at_iso: MadridClock.current_timestamp_iso,
          room_code: room_code.to_s,
          winner_nickname: winner_nickname.to_s,
          winner_color: winner_color.to_s,
          winner_points: winner_points.to_i,
          standings: standings,
          circuits: circuits
        }
        @next_champ_id += 1
        @championships << row
        row[:id]
      end
    end

    def get_championship_history(limit = 20)
      lim = [[limit.to_i, 1].max, 50].min
      @mutex.synchronize do
        @championships.reverse.first(lim).map do |c|
          {
            id: c[:id],
            date: c[:recorded_at_iso],
            dayKey: c[:day_key],
            winnerNickname: c[:winner_nickname],
            winnerColor: c[:winner_color],
            winnerPoints: c[:winner_points],
            standings: c[:standings],
            circuits: c[:circuits]
          }
        end
      end
    end

    def get_global_stats(_day_key)
      @mutex.synchronize do
        total_races = @races.size
        total_players = @races.sum { |r| r[:player_count] }

        counts = Hash.new(0)
        @races.each { |r| counts[r[:circuit_id]] += 1 }
        most_played_id = counts.max_by { |_k, v| v }&.first
        most_played = if most_played_id
                        c = TrackValidator::CIRCUITS_BY_ID[most_played_id]
                        { id: most_played_id, name: c ? c[:name] : most_played_id, races: counts[most_played_id] }
                      end

        best_global_row = sort_rows(@history).first
        circuit_records = TrackValidator::CIRCUITS.map do |c|
          rec = sort_rows(@history.select { |e| e[:circuit_id] == c[:id] }).first
          {
            circuitId: c[:id],
            circuitName: c[:name],
            difficulty: c[:difficulty],
            record: rec ? format_entry(rec, 1) : nil
          }
        end

        {
          totalRaces: total_races,
          totalPlayers: total_players,
          mostPlayedCircuit: most_played,
          globalBestTime: best_global_row ? format_entry(best_global_row, 1) : nil,
          circuitRecords: circuit_records,
          championshipHistory: @championships.reverse.first(20).map do |ch|
            {
              id: ch[:id],
              date: ch[:recorded_at_iso],
              dayKey: ch[:day_key],
              winnerNickname: ch[:winner_nickname],
              winnerColor: ch[:winner_color],
              winnerPoints: ch[:winner_points],
              standings: ch[:standings],
              circuits: ch[:circuits]
            }
          end
        }
      end
    end

    def prune_old_days(keep_day_key)
      @mutex.synchronize { prune_locked(keep_day_key) }
    end

    private

    def prune_locked(keep_day_key)
      @entries.select! { |e| e[:day_key] == keep_day_key }
    end

    def sort_rows(rows)
      rows.sort_by do |e|
        [
          e[:lap_ms],
          e[:second_lap_ms].nil? ? 1 : 0,
          e[:second_lap_ms] || 999_999_999,
          e[:recorded_at_ms],
          e[:id]
        ]
      end
    end

    def normalize_search(str)
      str.to_s.strip.tr('ÁÉÍÓÚÜÑ', 'áéíóúüñ').downcase
    end

    def format_entry(row, position)
      c = TrackValidator::CIRCUITS_BY_ID[row[:circuit_id]]
      date_iso = row[:recorded_at_iso] || row[:day_key]
      time_part = date_iso.to_s.include?(' ') ? date_iso.to_s.split(' ', 2)[1] : ''
      mode_val = row[:mode].to_s == 'championship' ? 'championship' : 'single'
      {
        position: position,
        nickname: row[:nickname],
        car_color: row[:car_color],
        carColor: row[:car_color],
        car_number: row[:car_number],
        carNumber: row[:car_number],
        lap_ms: row[:lap_ms],
        lapMs: row[:lap_ms],
        circuit_id: row[:circuit_id],
        circuitId: row[:circuit_id],
        circuitName: c ? c[:name] : row[:circuit_id],
        date: date_iso,
        time: time_part,
        dayKey: row[:day_key],
        mode: mode_val,
        modeLabel: mode_val == 'championship' ? 'Campeonato' : 'Carrera única',
        recorded_at_ms: row[:recorded_at_ms]
      }
    end

    def sort_and_format_rows(rows, limit)
      sort_rows(rows).first(limit).each_with_index.map do |row, idx|
        format_entry(row, idx + 1)
      end
    end
  end

  # Almacenamiento persistente en SQLite3 mediante el binario estándar sqlite3.
  class SqliteStorage < BaseStorage
    def initialize(db_path)
      @db_path = db_path
      @mutex = Mutex.new
      FileUtils.mkdir_p(File.dirname(@db_path))
      init_schema
    end

    def record_daily_entry(day_key:, nickname:, car_color:, lap_ms:, second_lap_ms:, recorded_at_ms:, room_code: nil, circuit_id: 'montmelo', mode: 'single', car_number: nil, recorded_at_iso: nil)
      raise ArgumentError, 'day_key inválido' unless day_key.to_s =~ /\A\d{4}-\d{2}-\d{2}\z/
      raise ArgumentError, 'lap_ms inválido' unless lap_ms.is_a?(Integer) && lap_ms.positive?
      raise ArgumentError, 'color inválido' unless Customization.valid_storage_color?(car_color)

      cid = TrackValidator.sanitize_circuit_id(circuit_id)
      ts_iso = recorded_at_iso && !recorded_at_iso.to_s.empty? ? recorded_at_iso.to_s : MadridClock.current_timestamp_iso
      norm_mode = mode.to_s == 'championship' ? 'championship' : 'single'
      sec_sql = second_lap_ms.is_a?(Integer) && second_lap_ms.positive? ? second_lap_ms.to_s : 'NULL'
      num_sql = car_number.is_a?(Integer) && car_number.positive? ? car_number.to_s : 'NULL'
      sql = <<~SQL
        DELETE FROM daily_podium WHERE day_key != #{sql_str(day_key)};
        INSERT INTO daily_podium (day_key, circuit_id, nickname, car_color, car_number, lap_ms, second_lap_ms, recorded_at_ms, room_code, recorded_at_iso)
        VALUES (
          #{sql_str(day_key)},
          #{sql_str(cid)},
          #{sql_str(nickname.to_s)},
          #{sql_str(car_color.to_s)},
          #{num_sql},
          #{lap_ms.to_i},
          #{sec_sql},
          #{recorded_at_ms.to_i},
          #{sql_str(room_code.to_s)},
          #{sql_str(ts_iso)}
        );
        INSERT INTO lap_history (day_key, recorded_at_iso, circuit_id, nickname, car_color, car_number, lap_ms, second_lap_ms, recorded_at_ms, room_code, mode)
        VALUES (
          #{sql_str(day_key)},
          #{sql_str(ts_iso)},
          #{sql_str(cid)},
          #{sql_str(nickname.to_s)},
          #{sql_str(car_color.to_s)},
          #{num_sql},
          #{lap_ms.to_i},
          #{sec_sql},
          #{recorded_at_ms.to_i},
          #{sql_str(room_code.to_s)},
          #{sql_str(norm_mode)}
        );
        SELECT last_insert_rowid();
      SQL

      @mutex.synchronize do
        out = exec_sql(sql)
        out.strip.lines.last.to_s.strip.to_i
      end
    end

    def record_history_entry(day_key:, nickname:, car_color:, lap_ms:, second_lap_ms: nil, recorded_at_ms: 0, room_code: nil, circuit_id: 'montmelo', mode: 'single', car_number: nil, recorded_at_iso: nil)
      raise ArgumentError, 'day_key inválido' unless day_key.to_s =~ /\A\d{4}-\d{2}-\d{2}\z/
      raise ArgumentError, 'lap_ms inválido' unless lap_ms.is_a?(Integer) && lap_ms.positive?
      raise ArgumentError, 'color inválido' unless Customization.valid_storage_color?(car_color)

      cid = TrackValidator.sanitize_circuit_id(circuit_id)
      ts_iso = recorded_at_iso && !recorded_at_iso.to_s.empty? ? recorded_at_iso.to_s : MadridClock.current_timestamp_iso
      norm_mode = mode.to_s == 'championship' ? 'championship' : 'single'
      sec_sql = second_lap_ms.is_a?(Integer) && second_lap_ms.positive? ? second_lap_ms.to_s : 'NULL'
      num_sql = car_number.is_a?(Integer) && car_number.positive? ? car_number.to_s : 'NULL'
      sql = <<~SQL
        INSERT INTO lap_history (day_key, recorded_at_iso, circuit_id, nickname, car_color, car_number, lap_ms, second_lap_ms, recorded_at_ms, room_code, mode)
        VALUES (
          #{sql_str(day_key)},
          #{sql_str(ts_iso)},
          #{sql_str(cid)},
          #{sql_str(nickname.to_s)},
          #{sql_str(car_color.to_s)},
          #{num_sql},
          #{lap_ms.to_i},
          #{sec_sql},
          #{recorded_at_ms.to_i},
          #{sql_str(room_code.to_s)},
          #{sql_str(norm_mode)}
        );
        SELECT last_insert_rowid();
      SQL

      @mutex.synchronize do
        out = exec_sql(sql)
        out.strip.lines.last.to_s.strip.to_i
      end
    end

    def get_daily_podium(day_key, limit = 3, circuit_id: nil)
      raise ArgumentError, 'day_key inválido' unless day_key.to_s =~ /\A\d{4}-\d{2}-\d{2}\z/

      lim = [[limit.to_i, 1].max, 50].min
      circuit_filter = if circuit_id && !circuit_id.to_s.empty?
                         "AND circuit_id = #{sql_str(TrackValidator.sanitize_circuit_id(circuit_id))}"
                       else
                         ''
                       end

      sql = <<~SQL
        DELETE FROM daily_podium WHERE day_key != #{sql_str(day_key)};
        SELECT hex(nickname), car_color, COALESCE(car_number, ''), lap_ms, recorded_at_ms, circuit_id, COALESCE(NULLIF(recorded_at_iso, ''), day_key), day_key, 'single'
        FROM daily_podium
        WHERE day_key = #{sql_str(day_key)} #{circuit_filter}
        ORDER BY
          lap_ms ASC,
          CASE WHEN second_lap_ms IS NULL THEN 1 ELSE 0 END ASC,
          COALESCE(second_lap_ms, 999999999) ASC,
          recorded_at_ms ASC,
          id ASC
        LIMIT #{lim};
      SQL

      out = @mutex.synchronize { exec_sql(sql) }
      parse_lap_rows(out)
    end

    def get_circuit_historical_podium(circuit_id, limit = 3)
      cid = TrackValidator.sanitize_circuit_id(circuit_id)
      lim = [[limit.to_i, 1].max, 50].min
      sql = <<~SQL
        SELECT hex(nickname), car_color, COALESCE(car_number, ''), lap_ms, recorded_at_ms, circuit_id, COALESCE(NULLIF(recorded_at_iso, ''), day_key), day_key, COALESCE(NULLIF(mode, ''), 'single')
        FROM lap_history
        WHERE circuit_id = #{sql_str(cid)}
        ORDER BY
          lap_ms ASC,
          CASE WHEN second_lap_ms IS NULL THEN 1 ELSE 0 END ASC,
          COALESCE(second_lap_ms, 999999999) ASC,
          recorded_at_ms ASC,
          id ASC
        LIMIT #{lim};
      SQL

      out = @mutex.synchronize { exec_sql(sql) }
      parse_lap_rows(out)
    end

    def get_global_historical_podium(limit = 10)
      lim = limit.nil? ? 1000 : [[limit.to_i, 1].max, 1000].min
      sql = <<~SQL
        SELECT hex(nickname), car_color, COALESCE(car_number, ''), lap_ms, recorded_at_ms, circuit_id, COALESCE(NULLIF(recorded_at_iso, ''), day_key), day_key, COALESCE(NULLIF(mode, ''), 'single')
        FROM lap_history
        ORDER BY
          lap_ms ASC,
          CASE WHEN second_lap_ms IS NULL THEN 1 ELSE 0 END ASC,
          COALESCE(second_lap_ms, 999999999) ASC,
          recorded_at_ms ASC,
          id ASC
        LIMIT #{lim};
      SQL

      out = @mutex.synchronize { exec_sql(sql) }
      parse_lap_rows(out)
    end

    def get_lap_history(circuit_id: nil, limit: 100)
      lim = [[limit.to_i, 1].max, 500].min
      where_clause = if circuit_id && !circuit_id.to_s.empty? && circuit_id != 'all'
                       "WHERE circuit_id = #{sql_str(TrackValidator.sanitize_circuit_id(circuit_id))}"
                     else
                       ''
                     end
      sql = <<~SQL
        SELECT hex(nickname), car_color, COALESCE(car_number, ''), lap_ms, recorded_at_ms, circuit_id, COALESCE(NULLIF(recorded_at_iso, ''), day_key), day_key, COALESCE(NULLIF(mode, ''), 'single')
        FROM lap_history
        #{where_clause}
        ORDER BY id DESC
        LIMIT #{lim};
      SQL

      out = @mutex.synchronize { exec_sql(sql) }
      parse_lap_rows(out)
    end

    def get_permanent_history(day_key: nil, circuit_id: nil, nickname: nil, mode: nil, limit: 500)
      lim = [[limit.to_i, 1].max, 1000].min
      conds = []
      if day_key && day_key.to_s =~ /\A\d{4}-\d{2}-\d{2}\z/
        conds << "day_key = #{sql_str(day_key.to_s)}"
      end
      if circuit_id && !circuit_id.to_s.empty? && circuit_id != 'all'
        conds << "circuit_id = #{sql_str(TrackValidator.sanitize_circuit_id(circuit_id))}"
      end
      if mode && %w[single championship].include?(mode.to_s)
        conds << "COALESCE(NULLIF(mode, ''), 'single') = #{sql_str(mode.to_s)}"
      end
      where_clause = conds.empty? ? '' : "WHERE #{conds.join(' AND ')}"
      norm_nick = nickname.to_s.strip.tr('ÁÉÍÓÚÜÑ', 'áéíóúüñ').downcase
      sql_limit = norm_nick.empty? ? lim : 2000

      sql = <<~SQL
        SELECT hex(nickname), car_color, COALESCE(car_number, ''), lap_ms, recorded_at_ms, circuit_id, COALESCE(NULLIF(recorded_at_iso, ''), day_key), day_key, COALESCE(NULLIF(mode, ''), 'single')
        FROM lap_history
        #{where_clause}
        ORDER BY day_key DESC, recorded_at_iso DESC, id DESC
        LIMIT #{sql_limit};
      SQL

      out = @mutex.synchronize { exec_sql(sql) }
      rows = parse_lap_rows(out)
      unless norm_nick.empty?
        rows = rows.select { |r| r[:nickname].to_s.tr('ÁÉÍÓÚÜÑ', 'áéíóúüñ').downcase.include?(norm_nick) }
        rows = rows.first(lim)
        rows.each_with_index { |r, idx| r[:position] = idx + 1 }
      end
      rows
    end

    def get_available_history_dates
      sql = 'SELECT DISTINCT day_key FROM lap_history ORDER BY day_key DESC LIMIT 365;'
      out = @mutex.synchronize { exec_sql(sql) }
      out.each_line.map(&:strip).reject(&:empty?)
    end

    def record_race_completed(day_key:, circuit_id:, mode:, player_count:, winner_nickname:, winner_color:, winner_lap_ms:, room_code: '')
      cid = TrackValidator.sanitize_circuit_id(circuit_id)
      ts_iso = MadridClock.current_timestamp_iso
      lap_sql = winner_lap_ms.is_a?(Integer) && winner_lap_ms.positive? ? winner_lap_ms.to_s : 'NULL'
      sql = <<~SQL
        INSERT INTO race_stats (day_key, recorded_at_iso, circuit_id, mode, player_count, winner_nickname, winner_color, winner_lap_ms, room_code)
        VALUES (
          #{sql_str(day_key.to_s)},
          #{sql_str(ts_iso)},
          #{sql_str(cid)},
          #{sql_str(mode.to_s)},
          #{player_count.to_i},
          #{sql_str(winner_nickname.to_s)},
          #{sql_str(winner_color.to_s)},
          #{lap_sql},
          #{sql_str(room_code.to_s)}
        );
        SELECT last_insert_rowid();
      SQL

      @mutex.synchronize do
        out = exec_sql(sql)
        out.strip.lines.last.to_s.strip.to_i
      end
    end

    def record_championship_completed(day_key:, room_code:, winner_nickname:, winner_color:, winner_points:, standings:, circuits:)
      ts_iso = MadridClock.current_timestamp_iso
      sql = <<~SQL
        INSERT INTO championship_history (day_key, recorded_at_iso, room_code, winner_nickname, winner_color, winner_points, standings_json, circuits_json)
        VALUES (
          #{sql_str(day_key.to_s)},
          #{sql_str(ts_iso)},
          #{sql_str(room_code.to_s)},
          #{sql_str(winner_nickname.to_s)},
          #{sql_str(winner_color.to_s)},
          #{winner_points.to_i},
          #{sql_str(JSON.generate(standings))},
          #{sql_str(JSON.generate(circuits))}
        );
        SELECT last_insert_rowid();
      SQL

      @mutex.synchronize do
        out = exec_sql(sql)
        out.strip.lines.last.to_s.strip.to_i
      end
    end

    def get_championship_history(limit = 20)
      lim = [[limit.to_i, 1].max, 50].min
      sql = <<~SQL
        SELECT id, recorded_at_iso, day_key, hex(winner_nickname), winner_color, winner_points, hex(standings_json), hex(circuits_json)
        FROM championship_history
        ORDER BY id DESC
        LIMIT #{lim};
      SQL

      out = @mutex.synchronize { exec_sql(sql) }
      rows = []
      out.each_line do |line|
        parts = line.chomp.split('|')
        next unless parts.length == 8

        id_s, date_s, day_s, nick_hex, color, pts_s, standings_hex, circuits_hex = parts
        rows << {
          id: id_s.to_i,
          date: date_s,
          dayKey: day_s,
          winnerNickname: [nick_hex].pack('H*').force_encoding('UTF-8'),
          winnerColor: color,
          winnerPoints: pts_s.to_i,
          standings: JSON.parse([standings_hex].pack('H*').force_encoding('UTF-8')),
          circuits: JSON.parse([circuits_hex].pack('H*').force_encoding('UTF-8'))
        }
      end
      rows
    rescue JSON::ParserError
      rows
    end

    def get_global_stats(_day_key)
      totals_out = @mutex.synchronize do
        exec_sql('SELECT COUNT(*), COALESCE(SUM(player_count), 0) FROM race_stats;')
      end
      total_races, total_players = totals_out.strip.split('|').map(&:to_i)

      most_out = @mutex.synchronize do
        exec_sql('SELECT circuit_id, COUNT(*) AS cnt FROM race_stats GROUP BY circuit_id ORDER BY cnt DESC LIMIT 1;')
      end
      most_played = nil
      unless most_out.strip.empty?
        cid, cnt_s = most_out.strip.split('|')
        c = TrackValidator::CIRCUITS_BY_ID[cid]
        most_played = { id: cid, name: c ? c[:name] : cid, races: cnt_s.to_i }
      end

      global_best = get_global_historical_podium(1).first
      circuit_records = TrackValidator::CIRCUITS.map do |c|
        {
          circuitId: c[:id],
          circuitName: c[:name],
          difficulty: c[:difficulty],
          record: get_circuit_historical_podium(c[:id], 1).first
        }
      end

      {
        totalRaces: total_races || 0,
        totalPlayers: total_players || 0,
        mostPlayedCircuit: most_played,
        globalBestTime: global_best,
        circuitRecords: circuit_records,
        championshipHistory: get_championship_history(20)
      }
    end

    def prune_old_days(keep_day_key)
      raise ArgumentError, 'day_key inválido' unless keep_day_key.to_s =~ /\A\d{4}-\d{2}-\d{2}\z/

      @mutex.synchronize do
        exec_sql("DELETE FROM daily_podium WHERE day_key != #{sql_str(keep_day_key)};")
      end
    end

    private

    def parse_lap_rows(out)
      rows = []
      out.each_line do |line|
        parts = line.chomp.split('|')
        next unless parts.length >= 8

        nick_hex, color, num_s, lap_ms_s, rec_s, cid, date_iso, day_s = parts[0, 8]
        mode_val = (parts[8] || 'single') == 'championship' ? 'championship' : 'single'
        time_part = date_iso.to_s.include?(' ') ? date_iso.to_s.split(' ', 2)[1] : ''
        c = TrackValidator::CIRCUITS_BY_ID[cid]
        car_num = num_s.empty? ? nil : num_s.to_i
        rows << {
          position: rows.length + 1,
          nickname: [nick_hex].pack('H*').force_encoding('UTF-8'),
          car_color: color,
          carColor: color,
          car_number: car_num,
          carNumber: car_num,
          lap_ms: lap_ms_s.to_i,
          lapMs: lap_ms_s.to_i,
          circuit_id: cid,
          circuitId: cid,
          circuitName: c ? c[:name] : cid,
          date: date_iso,
          time: time_part,
          dayKey: day_s,
          mode: mode_val,
          modeLabel: mode_val == 'championship' ? 'Campeonato' : 'Carrera única',
          recorded_at_ms: rec_s.to_i
        }
      end
      rows
    end

    def init_schema
      sql = <<~SQL
        PRAGMA journal_mode=WAL;
        PRAGMA synchronous=NORMAL;
        CREATE TABLE IF NOT EXISTS daily_podium (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          day_key TEXT NOT NULL,
          circuit_id TEXT NOT NULL DEFAULT 'montmelo',
          nickname TEXT NOT NULL,
          car_color TEXT NOT NULL,
          lap_ms INTEGER NOT NULL,
          second_lap_ms INTEGER,
          recorded_at_ms INTEGER NOT NULL,
          room_code TEXT NOT NULL DEFAULT '',
          recorded_at_iso TEXT NOT NULL DEFAULT ''
        );
        CREATE INDEX IF NOT EXISTS idx_daily_podium_day_sort
          ON daily_podium (day_key, lap_ms, second_lap_ms, recorded_at_ms, id);
        CREATE TABLE IF NOT EXISTS lap_history (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          day_key TEXT NOT NULL,
          recorded_at_iso TEXT NOT NULL,
          circuit_id TEXT NOT NULL DEFAULT 'montmelo',
          nickname TEXT NOT NULL,
          car_color TEXT NOT NULL,
          lap_ms INTEGER NOT NULL,
          second_lap_ms INTEGER,
          recorded_at_ms INTEGER NOT NULL,
          room_code TEXT NOT NULL DEFAULT '',
          mode TEXT NOT NULL DEFAULT 'single'
        );
        CREATE INDEX IF NOT EXISTS idx_lap_history_circuit_sort
          ON lap_history (circuit_id, lap_ms, second_lap_ms, recorded_at_ms, id);
        CREATE TABLE IF NOT EXISTS race_stats (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          day_key TEXT NOT NULL,
          recorded_at_iso TEXT NOT NULL,
          circuit_id TEXT NOT NULL DEFAULT 'montmelo',
          mode TEXT NOT NULL DEFAULT 'single',
          player_count INTEGER NOT NULL DEFAULT 3,
          winner_nickname TEXT NOT NULL DEFAULT '',
          winner_color TEXT NOT NULL DEFAULT '',
          winner_lap_ms INTEGER,
          room_code TEXT NOT NULL DEFAULT ''
        );
        CREATE TABLE IF NOT EXISTS championship_history (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          day_key TEXT NOT NULL,
          recorded_at_iso TEXT NOT NULL,
          room_code TEXT NOT NULL DEFAULT '',
          winner_nickname TEXT NOT NULL DEFAULT '',
          winner_color TEXT NOT NULL DEFAULT '',
          winner_points INTEGER NOT NULL DEFAULT 0,
          standings_json TEXT NOT NULL DEFAULT '[]',
          circuits_json TEXT NOT NULL DEFAULT '[]'
        );
      SQL
      @mutex.synchronize do
        exec_sql(sql)
        migrate_daily_podium_locked
      end
    end

    def migrate_daily_podium_locked
      cols = exec_sql('PRAGMA table_info(daily_podium);')
      unless cols.include?('|circuit_id|')
        exec_sql("ALTER TABLE daily_podium ADD COLUMN circuit_id TEXT NOT NULL DEFAULT 'montmelo';")
      end
      unless cols.include?('|recorded_at_iso|')
        exec_sql("ALTER TABLE daily_podium ADD COLUMN recorded_at_iso TEXT NOT NULL DEFAULT '';")
      end
      unless cols.include?('|car_number|')
        exec_sql('ALTER TABLE daily_podium ADD COLUMN car_number INTEGER;')
      end
      hist_cols = exec_sql('PRAGMA table_info(lap_history);')
      unless hist_cols.include?('|car_number|')
        exec_sql('ALTER TABLE lap_history ADD COLUMN car_number INTEGER;')
      end
      exec_sql('CREATE INDEX IF NOT EXISTS idx_daily_podium_day_circuit ON daily_podium (day_key, circuit_id, lap_ms);')
      exec_sql('CREATE INDEX IF NOT EXISTS idx_lap_history_day_mode ON lap_history (day_key DESC, circuit_id, mode, id DESC);')
    end

    def sql_str(value)
      "'#{value.to_s.gsub("'", "''")}'"
    end

    def exec_sql(sql)
      stdout, stderr, status = Open3.capture3('sqlite3', '-batch', '-noheader', '-separator', '|', @db_path, stdin_data: sql)
      raise "Error SQLite (#{status.exitstatus}): #{stderr.strip}" unless status.success?

      stdout
    end
  end

  def self.create_storage(config)
    case config.storage_backend.downcase
    when 'memory'
      MemoryStorage.new
    else
      SqliteStorage.new(config.db_path)
    end
  end
end
