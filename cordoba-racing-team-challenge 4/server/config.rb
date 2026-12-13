# frozen_string_literal: true

module CRT
  # Configuración centralizada cargada desde variables de entorno y archivo .env opcional.
  class Config
    attr_reader :port, :host, :timezone, :storage_backend, :db_path,
                :max_rooms, :players_per_room, :max_ws_clients,
                :room_start_wait_seconds, :finish_grace_seconds,
                :reconnect_grace_seconds, :room_idle_ttl_seconds,
                :abandoned_room_ttl_seconds, :rate_limit_window_seconds,
                :rate_limit_create_max, :rate_limit_join_max,
                :rate_limit_nickname_max, :allowed_origin, :trust_proxy, :public_dir

    def initialize(root_dir: File.expand_path('..', __dir__), env_file: nil)
      load_env_file(env_file || File.join(root_dir, '.env'))

      @timezone = env_str('TZ', 'Europe/Madrid')
      ENV['TZ'] = @timezone

      @port = env_int('PORT', 3000, min: 0, max: 65_535)
      @host = env_str('HOST', '0.0.0.0')
      @storage_backend = env_str('STORAGE_BACKEND', 'sqlite')
      raw_db = env_str('DB_PATH', File.join(root_dir, 'data', 'crt_challenge.db'))
      @db_path = File.absolute_path(raw_db, root_dir)
      @public_dir = File.join(root_dir, 'public')

      @max_rooms = env_int('MAX_ROOMS', 30, min: 1, max: 50)
      @players_per_room = env_int('PLAYERS_PER_ROOM', 3, min: 3, max: 3)
      @max_ws_clients = env_int('MAX_WS_CLIENTS', 150, min: 15, max: 500)

      @room_start_wait_seconds = env_int('ROOM_START_WAIT_SECONDS', 10, min: 1, max: 60)
      @finish_grace_seconds = env_int('FINISH_GRACE_SECONDS', 60, min: 5, max: 300)
      @reconnect_grace_seconds = env_int('RECONNECT_GRACE_SECONDS', 90, min: 10, max: 600)
      @room_idle_ttl_seconds = env_int('ROOM_IDLE_TTL_SECONDS', 600, min: 30, max: 7200)
      @abandoned_room_ttl_seconds = env_int('ABANDONED_ROOM_TTL_SECONDS', 90, min: 10, max: 1800)

      @rate_limit_window_seconds = env_int('RATE_LIMIT_WINDOW_SECONDS', 60, min: 5, max: 3600)
      @rate_limit_create_max = env_int('RATE_LIMIT_CREATE_MAX', 40, min: 1, max: 200)
      @rate_limit_join_max = env_int('RATE_LIMIT_JOIN_MAX', 120, min: 1, max: 500)
      @rate_limit_nickname_max = env_int('RATE_LIMIT_NICKNAME_MAX', 120, min: 1, max: 500)
      @allowed_origin = env_str('ALLOWED_ORIGIN', '*')
      @trust_proxy = ENV['TRUST_PROXY'].to_s.strip.downcase == 'true'
      freeze
    end

    private

    def load_env_file(path)
      return unless File.file?(path)

      File.readlines(path, encoding: 'UTF-8').each do |line|
        stripped = line.strip
        next if stripped.empty? || stripped.start_with?('#')

        key, val = stripped.split('=', 2)
        next unless key && val

        key = key.strip
        val = val.strip.sub(/\A["'](.*)["']\z/, '\1')
        ENV[key] = val unless ENV.key?(key)
      end
    end

    def env_str(key, default)
      val = ENV[key]
      val && !val.strip.empty? ? val.strip : default
    end

    def env_int(key, default, min:, max:)
      raw = ENV[key]
      return default unless raw && raw.strip =~ /\A-?\d+\z/

      val = raw.strip.to_i
      val = min if val < min
      val = max if val > max
      val
    end
  end
end
