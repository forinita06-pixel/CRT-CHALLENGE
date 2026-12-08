# frozen_string_literal: true

module CRT
  # Filtro automático de expresiones ofensivas o inapropiadas en español (España)
  # pensado para apodos temporales en entorno educativo.
  module ProfanityEs
    EXACT_AND_TOKEN_TERMS = %w[
      puta puto putas putos puton putilla putita
      cabron cabrona cabrones cabronazo
      gilipollas gilipolla
      subnormal subnormales
      maricon maricona maricones marica
      bollera bolleras
      zorra zorras zorron
      hdp hijoputa hijaputa hijosputa hijodeputa hijadeputa
      mierda mierdas
      cojones cojon cojonudo
      cono conazo
      polla pollas pollon
      cipote cipotes
      nabo rabazo
      verga vergas
      picha pichas
      chocho chochos
      follar folla follo follan follando
      cagar cago cagas cagan cagada
      joder jode jodes jodan jodete
      mamada mamadas mamon mamona mamones
      chupapollas chupapijas
      imbecil imbeciles
      idiota idiotas
      retrasado retrasada retrasados
      mongolo mongola mongolico
      nazi nazis hitler franco fascismofascista
      terrorista eta yihad
      racista xenofobo homofobo
      pedofilo pederasta violador violacion
      suicidio suicida matate
      pajillero pajillera paja
      tetas teta tetona culo culazo ojete ano
      bastardo bastarda
      malparido malparida
      perra perraca
      capullo capulla
      carajo
      ostia hostia
      desgraciado
      pruebas_bloqueo_test
    ].freeze

    SUBSTRING_TERMS = %w[
      hijodeputa hijadeputa hijoputa hijaputa
      gilipollas subnormal maricon cabron
      chupapollas pederasta pedofilo violador
      follar puticlub prostituta
      nazi hitler
    ].freeze

    ACCENT_MAP = {
      'á' => 'a', 'à' => 'a', 'ä' => 'a', 'â' => 'a',
      'é' => 'e', 'è' => 'e', 'ë' => 'e', 'ê' => 'e',
      'í' => 'i', 'ì' => 'i', 'ï' => 'i', 'î' => 'i',
      'ó' => 'o', 'ò' => 'o', 'ö' => 'o', 'ô' => 'o',
      'ú' => 'u', 'ù' => 'u', 'ü' => 'u', 'û' => 'u',
      'ñ' => 'n', 'ç' => 'c'
    }.freeze

    LEET_MAP = {
      '0' => 'o',
      '1' => 'i',
      '3' => 'e',
      '4' => 'a',
      '5' => 's',
      '7' => 't',
      '@' => 'a',
      '$' => 's'
    }.freeze

    module_function

    def normalize(text)
      s = text.to_s.downcase
      ACCENT_MAP.each { |k, v| s = s.gsub(k, v) }
      s
    end

    def normalize_leet(text)
      s = normalize(text)
      LEET_MAP.each { |k, v| s = s.gsub(k, v) }
      s
    end

    def squeeze_repeats(word)
      word.gsub(/(.)\1{2,}/, '\1\1').gsub(/(.)\1+/, '\1')
    end

    def offensive?(raw_text)
      return false if raw_text.nil? || raw_text.empty?

      variants = [normalize(raw_text), normalize_leet(raw_text)]
      variants.each do |variant|
        tokens = variant.split(/[^a-z0-9]+/).reject(&:empty?)
        tokens.each do |tok|
          return true if EXACT_AND_TOKEN_TERMS.include?(tok)
          return true if EXACT_AND_TOKEN_TERMS.include?(squeeze_repeats(tok))
        end

        compact = variant.gsub(/[^a-z]/, '')
        compact_squeezed = squeeze_repeats(compact)
        SUBSTRING_TERMS.each do |term|
          return true if compact.include?(term) || compact_squeezed.include?(term)
        end
      end

      false
    end
  end
end
