# frozen_string_literal: true

module CRT
  # Validador autoritativo de geometría de circuito, checkpoints secuenciales
  # y tiempos mínimos físicamente posibles en servidor.
  class TrackValidator
    RAW_CONTROL_POINTS = [
      [1050, 420],
      [1650, 420],
      [2280, 420],
      [2580, 550],
      [2830, 420],
      [3180, 560],
      [3260, 980],
      [2920, 1300],
      [2560, 1480],
      [2440, 1780],
      [2100, 1700],
      [1900, 1320],
      [1560, 1460],
      [1540, 1840],
      [1200, 1960],
      [740, 1860],
      [380, 1640],
      [580, 1280],
      [330, 980],
      [420, 620],
      [720, 440]
    ].freeze

    SAMPLES_PER_SEGMENT = 25
    START_CONTROL_INDEX = 1
    CHECKPOINT_COUNT = 10
    GATE_TOLERANCE = 210.0

    # Límites físicos arcade: velocidad máxima = 520 u/s, longitud ~8629 u -> ~16.6 s ideal sin curvas.
    # Dejamos margen seguro para frenadas tardías/trazadas óptimas, bloqueando tiempos imposibles.
    MIN_PRACTICE_LAP_MS = 12_000
    MIN_OFFICIAL_LAP_MS = 13_500
    MAX_REASONABLE_LAP_MS = 600_000
    MIN_SECTOR_MS = 750

    attr_reader :total_length, :checkpoints, :finish_line

    def initialize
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
      min_ms = practice ? MIN_PRACTICE_LAP_MS : MIN_OFFICIAL_LAP_MS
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
      n = RAW_CONTROL_POINTS.length
      raw = []
      n.times do |i|
        p0 = RAW_CONTROL_POINTS[(i - 1) % n]
        p1 = RAW_CONTROL_POINTS[i]
        p2 = RAW_CONTROL_POINTS[(i + 1) % n]
        p3 = RAW_CONTROL_POINTS[(i + 2) % n]
        SAMPLES_PER_SEGMENT.times do |s|
          raw << catmull_rom(p0, p1, p2, p3, s.to_f / SAMPLES_PER_SEGMENT)
        end
      end

      start_idx = START_CONTROL_INDEX * SAMPLES_PER_SEGMENT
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
