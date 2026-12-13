# frozen_string_literal: true

module CRT
  # Validación autoritativa en servidor de la personalización visual del monoplaza.
  # Garantiza dorsales únicos (1..999), colores suficientemente contrastados dentro
  # de una misma sala y valores válidos de diseño, casco y efecto visual.
  module Customization
    NUMBER_MIN = 1
    NUMBER_MAX = 999
    MIN_COLOR_DISTANCE = 95.0

    DEFAULT_COLORS = ['#109339', '#1d6fe8', '#dc2626'].freeze
    DEFAULT_NUMBERS = [228, 229, 230].freeze
    DEFAULT_HELMETS = %w[crt_green blue red].freeze

    PRESET_COLORS = %w[
      #109339 #1d6fe8 #dc2626 #eab308 #f97316 #9333ea
      #06b6d4 #ec4899 #f8fafc #84cc16 #9f1239 #64748b
    ].freeze

    VALID_LIVERIES = %w[classic_crt racing modern carbon tech].freeze
    VALID_HELMETS = %w[white black crt_green blue red racing].freeze
    VALID_EFFECTS = %w[none soft_glow light_trail finish_flash].freeze

    LEGACY_COLOR_MAP = {
      'green' => '#109339',
      'blue' => '#1d6fe8',
      'red' => '#dc2626'
    }.freeze

    HEX_COLOR_REGEX = /\A#[0-9a-fA-F]{6}\z/.freeze

    module_function

    def normalize_hex(raw)
      s = raw.to_s.strip.downcase
      return LEGACY_COLOR_MAP[s] if LEGACY_COLOR_MAP.key?(s)
      return s if HEX_COLOR_REGEX.match?(s)

      nil
    end

    def valid_storage_color?(raw)
      !normalize_hex(raw).nil?
    end

    def hex_to_rgb(hex)
      norm = normalize_hex(hex) || '#109339'
      [norm[1, 2].to_i(16), norm[3, 2].to_i(16), norm[5, 2].to_i(16)]
    end

    # Distancia perceptual ponderada (redmean) en espacio sRGB (0 = idénticos, ~765 = máximo contraste)
    def color_distance(hex_a, hex_b)
      r1, g1, b1 = hex_to_rgb(hex_a)
      r2, g2, b2 = hex_to_rgb(hex_b)
      rmean = (r1 + r2) / 2.0
      dr = r1 - r2
      dg = g1 - g2
      db = b1 - b2
      Math.sqrt(((2.0 + rmean / 256.0) * dr * dr) + (4.0 * dg * dg) + ((2.0 + (255.0 - rmean) / 256.0) * db * db))
    end

    def colors_too_similar?(hex_a, hex_b)
      color_distance(hex_a, hex_b) < MIN_COLOR_DISTANCE
    end

    def default_for_slot(slot_index, existing_customizations = [])
      idx = [[slot_index.to_i, 0].max, 2].min
      base_color = DEFAULT_COLORS[idx]
      used_colors = existing_customizations.map { |c| normalize_hex(c[:body_color] || c['bodyColor']) }.compact
      chosen_color = base_color
      if used_colors.any? { |uc| colors_too_similar?(chosen_color, uc) }
        alt = PRESET_COLORS.find { |cand| used_colors.none? { |uc| colors_too_similar?(cand, uc) } }
        chosen_color = alt if alt
      end

      used_numbers = existing_customizations.map { |c| (c[:number] || c['number']).to_i }
      chosen_number = DEFAULT_NUMBERS[idx]
      while used_numbers.include?(chosen_number)
        chosen_number = (chosen_number % NUMBER_MAX) + 1
      end

      {
        body_color: chosen_color,
        number: chosen_number,
        livery: 'classic_crt',
        helmet: DEFAULT_HELMETS[idx],
        effect: 'none'
      }
    end

    def validate_and_sanitize(raw, other_customizations: [], strict_conflicts: true)
      return { ok: false, error: 'Datos de personalización no válidos.' } unless raw.is_a?(Hash)

      raw_color = raw['bodyColor'] || raw[:body_color]
      body_color = normalize_hex(raw_color)
      unless body_color
        return { ok: false, error: 'El color seleccionado no tiene un formato hexadecimal válido.' }
      end

      raw_num = raw['number'] || raw[:number]
      unless raw_num.is_a?(Integer) || (raw_num.is_a?(String) && raw_num.strip =~ /\A\d+\z/)
        return { ok: false, error: "El dorsal debe ser un número entre #{NUMBER_MIN} y #{NUMBER_MAX}." }
      end
      number = raw_num.to_i
      if number < NUMBER_MIN || number > NUMBER_MAX
        return { ok: false, error: "El dorsal debe estar comprendido entre #{NUMBER_MIN} y #{NUMBER_MAX}." }
      end

      livery = (raw['livery'] || raw[:livery] || 'classic_crt').to_s.strip
      unless VALID_LIVERIES.include?(livery)
        return { ok: false, error: 'El diseño seleccionado no es válido.' }
      end

      helmet = (raw['helmet'] || raw[:helmet] || 'white').to_s.strip
      unless VALID_HELMETS.include?(helmet)
        return { ok: false, error: 'El estilo de casco seleccionado no es válido.' }
      end

      effect = (raw['effect'] || raw[:effect] || 'none').to_s.strip
      unless VALID_EFFECTS.include?(effect)
        return { ok: false, error: 'El efecto visual seleccionado no es válido.' }
      end

      if strict_conflicts
        other_customizations.each do |other|
          other_num = (other[:number] || other['number']).to_i
          if other_num == number
            return {
              ok: false,
              code: 'duplicate_number',
              error: "El dorsal ##{number} ya está siendo utilizado por otro jugador en esta sala. Elige otro número."
            }
          end

          other_color = normalize_hex(other[:body_color] || other['bodyColor'])
          if other_color && colors_too_similar?(body_color, other_color)
            return {
              ok: false,
              code: 'similar_color',
              error: 'Ese color es demasiado parecido al de otro jugador en esta sala. Elige un tono más diferenciado.'
            }
          end
        end
      end

      {
        ok: true,
        value: {
          body_color: body_color,
          number: number,
          livery: livery,
          helmet: helmet,
          effect: effect
        }
      }
    end

    def serialize(custom)
      return nil unless custom

      {
        bodyColor: custom[:body_color],
        number: custom[:number],
        livery: custom[:livery],
        helmet: custom[:helmet],
        effect: custom[:effect]
      }
    end
  end
end
