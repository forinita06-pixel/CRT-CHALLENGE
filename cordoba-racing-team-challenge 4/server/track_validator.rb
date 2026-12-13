# frozen_string_literal: true

module CRT
  # Catálogo oficial de circuitos y validador autoritativo de geometría,
  # checkpoints secuenciales y tiempos mínimos físicamente posibles en servidor.
  class TrackValidator
    CIRCUITS = [
      {
        id: 'montmelo',
        name: 'Montmeló (Barcelona-Catalunya)',
        short_name: 'Montmeló',
        country: 'España',
        difficulty: 'Media',
        description: 'Recta rápida, curvón largo a derechas y estadio técnico.',
        start_control_index: 1,
        min_practice_lap_ms: 12_000,
        min_official_lap_ms: 13_500,
        control_points: [
          [1050, 420], [1650, 420], [2280, 420], [2580, 550], [2830, 420],
          [3180, 560], [3260, 980], [2920, 1300], [2560, 1480], [2440, 1780],
          [2100, 1700], [1900, 1320], [1560, 1460], [1540, 1840], [1200, 1960],
          [740, 1860], [380, 1640], [580, 1280], [330, 980], [420, 620], [720, 440]
        ]
      },
      {
        id: 'redbullring',
        name: 'Red Bull Ring (Austria)',
        short_name: 'Red Bull Ring',
        country: 'Austria',
        difficulty: 'Fácil',
        description: 'Rectas muy veloces, frenadas fuertes y rápidas curvas alpinas.',
        start_control_index: 1,
        min_practice_lap_ms: 10_000,
        min_official_lap_ms: 11_500,
        control_points: [
          [1120, 1820], [1780, 1820], [2500, 1820], [3040, 1780], [3180, 1380],
          [2880, 900], [2620, 460], [2140, 340], [1840, 660], [1460, 1020],
          [1040, 1140], [680, 860], [340, 960], [320, 1400], [580, 1680], [840, 1810]
        ]
      },
      {
        id: 'monaco',
        name: 'Mónaco',
        short_name: 'Mónaco',
        country: 'Mónaco',
        difficulty: 'Alta',
        description: 'Trazado urbano estrecho con horquilla, túnel veloz y muros cercanos.',
        start_control_index: 1,
        min_practice_lap_ms: 11_000,
        min_official_lap_ms: 12_500,
        control_points: [
          [1150, 1840], [1720, 1840], [2280, 1840], [2660, 1760], [2780, 1420],
          [3080, 1180], [3220, 760], [2940, 420], [2520, 480], [2340, 780],
          [2020, 640], [1940, 360], [1520, 380], [1040, 460], [620, 620],
          [380, 940], [640, 1140], [400, 1440], [640, 1660], [760, 1860]
        ]
      },
      {
        id: 'spa',
        name: 'Spa-Francorchamps',
        short_name: 'Spa',
        country: 'Bélgica',
        difficulty: 'Media-Alta',
        description: 'Horquilla inicial, enlazada rápida tipo Eau Rouge y largas rectas.',
        start_control_index: 1,
        min_practice_lap_ms: 12_500,
        min_official_lap_ms: 14_000,
        control_points: [
          [960, 420], [1480, 420], [1980, 420], [2260, 620], [2120, 940],
          [2520, 1020], [2740, 700], [3100, 460], [3320, 780], [3200, 1220],
          [2840, 1360], [2940, 1740], [2500, 1920], [2080, 1660], [1700, 1900],
          [1220, 1900], [780, 1740], [420, 1460], [340, 1000], [480, 620], [700, 450]
        ]
      }
    ].freeze

    CIRCUITS_BY_ID = CIRCUITS.each_with_object({}) { |c, h| h[c[:id]] = c }.freeze
    CHAMPIONSHIP_ORDER = %w[montmelo redbullring monaco spa].freeze
    DEFAULT_CIRCUIT_ID = 'montmelo'

    RAW_CONTROL_POINTS = CIRCUITS_BY_ID[DEFAULT_CIRCUIT_ID][:control_points].freeze
    SAMPLES_PER_SEGMENT = 25
    START_CONTROL_INDEX = 1
    CHECKPOINT_COUNT = 10
    GATE_TOLERANCE = 210.0

    MIN_PRACTICE_LAP_MS = 12_000
    MIN_OFFICIAL_LAP_MS = 13_500
    MAX_REASONABLE_LAP_MS = 600_000
    MIN_SECTOR_MS = 750

    attr_reader :circuit_id, :circuit, :total_length, :checkpoints, :finish_line

    def self.valid_circuit_id?(id)
      CIRCUITS_BY_ID.key?(id.to_s)
    end

    def self.sanitize_circuit_id(id)
      s = id.to_s.strip.downcase
      CIRCUITS_BY_ID.key?(s) ? s : DEFAULT_CIRCUIT_ID
    end

    def self.catalog_public
      CIRCUITS.map do |c|
        {
          id: c[:id],
          name: c[:name],
          shortName: c[:short_name],
          country: c[:country],
          difficulty: c[:difficulty],
          description: c[:description]
        }
      end
    end

    def self.for_circuit(circuit_id)
      @cache ||= {}
      cid = sanitize_circuit_id(circuit_id)
      @cache[cid] ||= new(cid)
    end

    def initialize(circuit_id = DEFAULT_CIRCUIT_ID)
      @circuit_id = self.class.sanitize_circuit_id(circuit_id)
      @circuit = CIRCUITS_BY_ID[@circuit_id]
      build_spline
      build_checkpoints
    end

    def valid_checkpoint_position?(index, x, y)
      gate = @checkpoints[index]
      return false unless gate && x.is_a?(Numeric) && y.is_a?(Numeric)

      Math.hypot(x - gate[:x], y - gate[:y]) <= GATE_TOLERANCE
    end

    def valid_finish_position?(x, y)
      return false unless x.is_a?(Numeric) && y.is_a?(Numeric)

      Math.hypot(x - @finish_line[:x], y - @finish_line[:y]) <= GATE_TOLERANCE
    end

    def physically_plausible_lap?(lap_ms, practice: false)
      min_ms = practice ? @circuit[:min_practice_lap_ms] : @circuit[:min_official_lap_ms]
      lap_ms.is_a?(Integer) && lap_ms >= min_ms && lap_ms <= MAX_REASONABLE_LAP_MS
    end

    def min_sector_ms
      MIN_SECTOR_MS
    end

    private

    def catmull_rom(p0, p1, p2, p3, t)
      t2 = t * t
      t3 = t2 * t
      x = 0.5 * (
        2 * p1[0] +
        (-p0[0] + p2[0]) * t +
        (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 +
        (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3
      )
      y = 0.5 * (
        2 * p1[1] +
        (-p0[1] + p2[1]) * t +
        (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
        (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3
      )
      [x, y]
    end

    def build_spline
      pts = @circuit[:control_points]
      n = pts.length
      raw = []
      n.times do |i|
        p0 = pts[(i - 1) % n]
        p1 = pts[i]
        p2 = pts[(i + 1) % n]
        p3 = pts[(i + 2) % n]
        SAMPLES_PER_SEGMENT.times do |s|
          raw << catmull_rom(p0, p1, p2, p3, s.to_f / SAMPLES_PER_SEGMENT)
        end
      end

      start_idx = @circuit[:start_control_index] * SAMPLES_PER_SEGMENT
      ordered = raw[start_idx..] + raw[0...start_idx]
      @samples = []
      acc_s = 0.0
      ordered.each_with_index do |pt, i|
        prev = ordered[(i - 1) % ordered.length]
        nxt = ordered[(i + 1) % ordered.length]
        acc_s += Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) if i.positive?

        dx = nxt[0] - prev[0]
        dy = nxt[1] - prev[1]
        len = Math.hypot(dx, dy)
        len = 1.0 if len.zero?
        @samples << { x: pt[0], y: pt[1], s: acc_s, tx: dx / len, ty: dy / len }
      end

      last = ordered.last
      first = ordered.first
      @total_length = acc_s + Math.hypot(first[0] - last[0], first[1] - last[1])
    end

    def sample_at_s(target_s)
      s = target_s % @total_length
      lo = 0
      hi = @samples.length - 1
      while lo < hi
        mid = (lo + hi + 1) >> 1
        if @samples[mid][:s] <= s
          lo = mid
        else
          hi = mid - 1
        end
      end
      a = @samples[lo]
      b = @samples[(lo + 1) % @samples.length]
      seg_len = lo == @samples.length - 1 ? (@total_length - a[:s]) : (b[:s] - a[:s])
      t = seg_len.positive? ? (s - a[:s]) / seg_len : 0.0
      {
        x: a[:x] + (b[:x] - a[:x]) * t,
        y: a[:y] + (b[:y] - a[:y]) * t,
        s: s
      }
    end

    def build_checkpoints
      @checkpoints = Array.new(CHECKPOINT_COUNT) do |i|
        frac = (i + 1).to_f / (CHECKPOINT_COUNT + 1)
        pt = sample_at_s(frac * @total_length)
        { index: i, x: pt[:x], y: pt[:y], s: pt[:s] }
      end
      @finish_line = sample_at_s(0.0)
    end
  end
end
