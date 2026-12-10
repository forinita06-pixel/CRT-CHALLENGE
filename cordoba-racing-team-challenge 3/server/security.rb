# frozen_string_literal: true

require 'securerandom'
require_relative 'profanity_es'

module CRT
  # Utilidades de validación, saneamiento, códigos de sala y control de frecuencia.
  module Security
    ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789' # Sin 0, O, 1, I, L
    ROOM_CODE_LENGTH = 6
    NICKNAME_MIN_LEN = 2
    NICKNAME_MAX_LEN = 16
    NICKNAME_REGEX = /\A[A-Za-z0-9ÁÉÍÓÚÜÑáéíóúüñ ._-]+\z/u.freeze
    SUSPICIOUS_PATTERN = /(<|>|script|javascript:|onerror|onload|onclick|eval\(|document\.|window\.)/i.freeze

    module_function

    def escape_html(value)
      value.to_s
           .gsub('&', '&amp;')
           .gsub('<', '&lt;')
           .gsub('>', '&gt;')
           .gsub('"', '&quot;')
           .gsub("'", '&#39;')
    end

    def validate_nickname(raw)
      return { ok: false, error: 'Introduce un apodo válido.' } unless raw.is_a?(String)

      cleaned = raw.strip.gsub(/\s+/, ' ')
      if cleaned.length < NICKNAME_MIN_LEN
        return { ok: false, error: "El apodo debe tener al menos #{NICKNAME_MIN_LEN} caracteres." }
      end
      if cleaned.length > NICKNAME_MAX_LEN
        return { ok: false, error: "El apodo no puede superar los #{NICKNAME_MAX_LEN} caracteres." }
      end
      if SUSPICIOUS_PATTERN.match?(raw) || !NICKNAME_REGEX.match?(cleaned)
        return {
          ok: false,
          error: 'El apodo solo puede incluir letras, números, espacios, guiones o puntos.'
        }
      end
      if ProfanityEs.offensive?(cleaned)
        return {
          ok: false,
          error: 'Ese apodo no es apropiado. Por favor, elige otro apodo distinto.'
        }
      end

      { ok: true, value: cleaned }
    end

    def validate_room_code(raw)
      return { ok: false, error: 'Introduce un código de sala.' } unless raw.is_a?(String)

      code = raw.strip.upcase.gsub(/\s+/, '')
      if code.length != ROOM_CODE_LENGTH || !code.chars.all? { |c| ROOM_CODE_ALPHABET.include?(c) }
        return { ok: false, error: 'El código de sala no es válido.' }
      end

      { ok: true, value: code }
    end

    def generate_room_code(existing_codes = [])
      len = ROOM_CODE_ALPHABET.length
      100.times do
        code = Array.new(ROOM_CODE_LENGTH) { ROOM_CODE_ALPHABET[SecureRandom.random_number(len)] }.join
        return code unless existing_codes.include?(code)
      end
      raise 'No se pudo generar un código de sala único'
    end

    def generate_token(bytes = 24)
      SecureRandom.hex(bytes)
    end
  end

  # Limitador de frecuencia en ventana deslizante en memoria, seguro para hilos.
  class RateLimiter
    def initialize(window_seconds:)
      @window_seconds = window_seconds.to_f
      @buckets = {}
      @mutex = Mutex.new
      @last_prune = monotonic_now
    end

    def allow?(key, max_requests)
      now = monotonic_now
      @mutex.synchronize do
        prune_if_needed(now)
        timestamps = (@buckets[key] ||= [])
        cutoff = now - @window_seconds
        timestamps.reject! { |t| t < cutoff }
        return false if timestamps.length >= max_requests

        timestamps << now
        true
      end
    end

    def remaining(key, max_requests)
      now = monotonic_now
      @mutex.synchronize do
        timestamps = @buckets[key]
        return max_requests unless timestamps

        cutoff = now - @window_seconds
        active = timestamps.count { |t| t >= cutoff }
        [max_requests - active, 0].max
      end
    end

    private

    def monotonic_now
      Process.clock_gettime(Process::CLOCK_MONOTONIC)
    end

    def prune_if_needed(now)
      return if (now - @last_prune) < (@window_seconds * 2)

      cutoff = now - @window_seconds
      @buckets.delete_if do |_, arr|
        arr.reject! { |t| t < cutoff }
        arr.empty?
      end
      @last_prune = now
    end
  end
end
