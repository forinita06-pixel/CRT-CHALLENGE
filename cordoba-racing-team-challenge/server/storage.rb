# frozen_string_literal: true

require 'fileutils'
require 'json'
require 'open3'
require 'time'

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
  end

  # Adaptador base de almacenamiento del podio diario.
  class BaseStorage
    def get_daily_podium(_day_key, _limit = 3)
      raise NotImplementedError
    end

    def record_daily_entry(**_kwargs)
      raise NotImplementedError
    end

    def prune_old_days(_keep_day_key)
      raise NotImplementedError
    end
  end

  # Almacenamiento en memoria (útil para pruebas automatizadas o entornos sin disco).
  class MemoryStorage < BaseStorage
    def initialize
      @mutex = Mutex.new
      @entries = []
      @next_id = 1
    end

    def record_daily_entry(day_key:, nickname:, car_color:, lap_ms:, second_lap_ms:, recorded_at_ms:, room_code: nil)
      raise ArgumentError, 'day_key inválido' unless day_key.to_s =~ /\A\d{4}-\d{2}-\d{2}\z/
      raise ArgumentError, 'lap_ms inválido' unless lap_ms.is_a?(Integer) && lap_ms.positive?

      @mutex.synchronize do
        entry = {
          id: @next_id,
          day_key: day_key,
          nickname: nickname.to_s,
          car_color: car_color.to_s,
          lap_ms: lap_ms,
          second_lap_ms: second_lap_ms.is_a?(Integer) && second_lap_ms.positive? ? second_lap_ms : nil,
          recorded_at_ms: recorded_at_ms.to_i,
          room_code: room_code.to_s
        }
        @next_id += 1
        @entries << entry
        prune_locked(day_key)
        entry[:id]
      end
    end

    def get_daily_podium(day_key, limit = 3)
      @mutex.synchronize do
        prune_locked(day_key)
        rows = @entries.select { |e| e[:day_key] == day_key }
        sorted = rows.sort_by do |e|
          [
            e[:lap_ms],
            e[:second_lap_ms].nil? ? 1 : 0,
            e[:second_lap_ms] || 999_999_999,
            e[:recorded_at_ms],
            e[:id]
          ]
        end
        sorted.first(limit).each_with_index.map do |row, idx|
          {
            position: idx + 1,
            nickname: row[:nickname],
            car_color: row[:car_color],
            lap_ms: row[:lap_ms],
            recorded_at_ms: row[:recorded_at_ms]
          }
        end
      end
    end

    def prune_old_days(keep_day_key)
      @mutex.synchronize { prune_locked(keep_day_key) }
    end

    private

    def prune_locked(keep_day_key)
      @entries.select! { |e| e[:day_key] == keep_day_key }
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

    def record_daily_entry(day_key:, nickname:, car_color:, lap_ms:, second_lap_ms:, recorded_at_ms:, room_code: nil)
      raise ArgumentError, 'day_key inválido' unless day_key.to_s =~ /\A\d{4}-\d{2}-\d{2}\z/
      raise ArgumentError, 'lap_ms inválido' unless lap_ms.is_a?(Integer) && lap_ms.positive?
      raise ArgumentError, 'color inválido' unless %w[green blue red].include?(car_color.to_s)

      sec_sql = second_lap_ms.is_a?(Integer) && second_lap_ms.positive? ? second_lap_ms.to_s : 'NULL'
      sql = <<~SQL
        DELETE FROM daily_podium WHERE day_key != #{sql_str(day_key)};
        INSERT INTO daily_podium (day_key, nickname, car_color, lap_ms, second_lap_ms, recorded_at_ms, room_code)
        VALUES (
          #{sql_str(day_key)},
          #{sql_str(nickname.to_s)},
          #{sql_str(car_color.to_s)},
          #{lap_ms.to_i},
          #{sec_sql},
          #{recorded_at_ms.to_i},
          #{sql_str(room_code.to_s)}
        );
        SELECT last_insert_rowid();
      SQL

      @mutex.synchronize do
        out = exec_sql(sql)
        out.strip.lines.last.to_s.strip.to_i
      end
    end

    def get_daily_podium(day_key, limit = 3)
      raise ArgumentError, 'day_key inválido' unless day_key.to_s =~ /\A\d{4}-\d{2}-\d{2}\z/

      lim = [[limit.to_i, 1].max, 20].min
      sql = <<~SQL
        DELETE FROM daily_podium WHERE day_key != #{sql_str(day_key)};
        SELECT hex(nickname), car_color, lap_ms, recorded_at_ms
        FROM daily_podium
        WHERE day_key = #{sql_str(day_key)}
        ORDER BY
          lap_ms ASC,
          CASE WHEN second_lap_ms IS NULL THEN 1 ELSE 0 END ASC,
          COALESCE(second_lap_ms, 999999999) ASC,
          recorded_at_ms ASC,
          id ASC
        LIMIT #{lim};
      SQL

      out = @mutex.synchronize { exec_sql(sql) }
      rows = []
      out.each_line do |line|
        parts = line.chomp.split('|')
        next unless parts.length == 4

        nick_hex, color, lap_ms_s, rec_s = parts
        rows << {
          position: rows.length + 1,
          nickname: [nick_hex].pack('H*').force_encoding('UTF-8'),
          car_color: color,
          lap_ms: lap_ms_s.to_i,
          recorded_at_ms: rec_s.to_i
        }
      end
      rows
    end

    def prune_old_days(keep_day_key)
      raise ArgumentError, 'day_key inválido' unless keep_day_key.to_s =~ /\A\d{4}-\d{2}-\d{2}\z/

      @mutex.synchronize do
        exec_sql("DELETE FROM daily_podium WHERE day_key != #{sql_str(keep_day_key)};")
      end
    end

    private

    def init_schema
      sql = <<~SQL
        PRAGMA journal_mode=WAL;
        PRAGMA synchronous=NORMAL;
        CREATE TABLE IF NOT EXISTS daily_podium (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          day_key TEXT NOT NULL,
          nickname TEXT NOT NULL,
          car_color TEXT NOT NULL,
          lap_ms INTEGER NOT NULL,
          second_lap_ms INTEGER,
          recorded_at_ms INTEGER NOT NULL,
          room_code TEXT NOT NULL DEFAULT ''
        );
        CREATE INDEX IF NOT EXISTS idx_daily_podium_day_sort
          ON daily_podium (day_key, lap_ms, second_lap_ms, recorded_at_ms, id);
      SQL
      @mutex.synchronize { exec_sql(sql) }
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
