(function (global) {
  'use strict';

  const CRT = (global.CRT = global.CRT || {});

  const CIRCUIT_CATALOG = [
    {
      id: 'montmelo',
      name: 'Montmeló (Barcelona-Catalunya)',
      shortName: 'Montmeló',
      country: 'España',
      difficulty: 'Media',
      description: 'Recta rápida, curvón largo a derechas y estadio técnico.',
      worldWidth: 3600,
      worldHeight: 2260,
      startControlIndex: 1,
      asphaltHalfWidth: 92,
      kerbOuterWidth: 110,
      gravelOuterWidth: 152,
      barrierOffset: 172,
      checkpointGateHalfWidth: 162,
      theme: {
        grassBg: '#5f7d43',
        grassBand: '#4c6635',
        grassInner: '#6c8d4d',
        gravelA: '#c9a66b',
        gravelB: '#bfa065',
        asphalt: '#2d333d',
        barrierAlt: '#109339',
        bannerMain: 'CÓRDOBA RACING TEAM · MONTMELÓ'
      },
      controlPoints: [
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
      ]
    },
    {
      id: 'redbullring',
      name: 'Red Bull Ring (Austria)',
      shortName: 'Red Bull Ring',
      country: 'Austria',
      difficulty: 'Fácil',
      description: 'Rectas muy veloces, frenadas fuertes y rápidas curvas alpinas.',
      worldWidth: 3600,
      worldHeight: 2260,
      startControlIndex: 1,
      asphaltHalfWidth: 96,
      kerbOuterWidth: 114,
      gravelOuterWidth: 154,
      barrierOffset: 172,
      checkpointGateHalfWidth: 164,
      theme: {
        grassBg: '#4f7a38',
        grassBand: '#3f652c',
        grassInner: '#5f8f44',
        gravelA: '#d1b37c',
        gravelB: '#c4a670',
        asphalt: '#2b303a',
        barrierAlt: '#dc2626',
        bannerMain: 'CRT CHALLENGE · AUSTRIA'
      },
      controlPoints: [
        [1120, 1820],
        [1780, 1820],
        [2500, 1820],
        [3040, 1780],
        [3180, 1380],
        [2880, 900],
        [2620, 460],
        [2140, 340],
        [1840, 660],
        [1460, 1020],
        [1040, 1140],
        [680, 860],
        [340, 960],
        [320, 1400],
        [580, 1680],
        [840, 1810]
      ]
    },
    {
      id: 'monaco',
      name: 'Mónaco',
      shortName: 'Mónaco',
      country: 'Mónaco',
      difficulty: 'Alta',
      description: 'Trazado urbano estrecho con horquilla, túnel veloz y muros cercanos.',
      worldWidth: 3600,
      worldHeight: 2260,
      startControlIndex: 1,
      asphaltHalfWidth: 80,
      kerbOuterWidth: 96,
      gravelOuterWidth: 122,
      barrierOffset: 138,
      checkpointGateHalfWidth: 134,
      theme: {
        grassBg: '#1e4e6e',
        grassBand: '#334155',
        grassInner: '#475569',
        gravelA: '#64748b',
        gravelB: '#526072',
        asphalt: '#252a33',
        barrierAlt: '#e11d48',
        bannerMain: 'CRT CHALLENGE · MÓNACO'
      },
      controlPoints: [
        [1150, 1840],
        [1720, 1840],
        [2280, 1840],
        [2660, 1760],
        [2780, 1420],
        [3080, 1180],
        [3220, 760],
        [2940, 420],
        [2520, 480],
        [2340, 780],
        [2020, 640],
        [1940, 360],
        [1520, 380],
        [1040, 460],
        [620, 620],
        [380, 940],
        [640, 1140],
        [400, 1440],
        [640, 1660],
        [760, 1860]
      ]
    },
    {
      id: 'spa',
      name: 'Spa-Francorchamps',
      shortName: 'Spa',
      country: 'Bélgica',
      difficulty: 'Media-Alta',
      description: 'Horquilla inicial, enlazada rápida tipo Eau Rouge y largas rectas.',
      worldWidth: 3600,
      worldHeight: 2260,
      startControlIndex: 1,
      asphaltHalfWidth: 92,
      kerbOuterWidth: 110,
      gravelOuterWidth: 152,
      barrierOffset: 172,
      checkpointGateHalfWidth: 162,
      theme: {
        grassBg: '#3c5e35',
        grassBand: '#2f4c29',
        grassInner: '#4a7040',
        gravelA: '#bda273',
        gravelB: '#b09566',
        asphalt: '#282e38',
        barrierAlt: '#eab308',
        bannerMain: 'CRT CHALLENGE · SPA'
      },
      controlPoints: [
        [960, 420],
        [1480, 420],
        [1980, 420],
        [2260, 620],
        [2120, 940],
        [2520, 1020],
        [2740, 700],
        [3100, 460],
        [3320, 780],
        [3200, 1220],
        [2840, 1360],
        [2940, 1740],
        [2500, 1920],
        [2080, 1660],
        [1700, 1900],
        [1220, 1900],
        [780, 1740],
        [420, 1460],
        [340, 1000],
        [480, 620],
        [700, 450]
      ]
    }
  ];

  const CIRCUITS_BY_ID = {};
  CIRCUIT_CATALOG.forEach((c) => {
    CIRCUITS_BY_ID[c.id] = c;
  });

  const DEFAULT_CIRCUIT = CIRCUITS_BY_ID.montmelo;

  const TRACK_CONFIG = {
    worldWidth: DEFAULT_CIRCUIT.worldWidth,
    worldHeight: DEFAULT_CIRCUIT.worldHeight,
    samplesPerSegment: 25,
    startControlIndex: DEFAULT_CIRCUIT.startControlIndex,
    asphaltHalfWidth: DEFAULT_CIRCUIT.asphaltHalfWidth,
    kerbOuterWidth: DEFAULT_CIRCUIT.kerbOuterWidth,
    gravelOuterWidth: DEFAULT_CIRCUIT.gravelOuterWidth,
    barrierOffset: DEFAULT_CIRCUIT.barrierOffset,
    checkpointCount: 10,
    checkpointGateHalfWidth: DEFAULT_CIRCUIT.checkpointGateHalfWidth,
    kerbCurvatureThreshold: 0.00145,
    gravelCurvatureThreshold: 0.0020
  };

  function catmullRom(p0, p1, p2, p3, t) {
    const t2 = t * t;
    const t3 = t2 * t;
    return [
      0.5 * (
        2 * p1[0] +
        (-p0[0] + p2[0]) * t +
        (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 +
        (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3
      ),
      0.5 * (
        2 * p1[1] +
        (-p0[1] + p2[1]) * t +
        (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
        (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3
      )
    ];
  }

  function wrapDeltaS(delta, totalLength) {
    let d = delta;
    const half = totalLength * 0.5;
    while (d > half) d -= totalLength;
    while (d < -half) d += totalLength;
    return d;
  }

  class Track {
    constructor(circuitId = 'montmelo') {
      this.circuit = CIRCUITS_BY_ID[circuitId] || DEFAULT_CIRCUIT;
      this.circuitId = this.circuit.id;
      this.config = Object.assign({}, TRACK_CONFIG, {
        worldWidth: this.circuit.worldWidth,
        worldHeight: this.circuit.worldHeight,
        startControlIndex: this.circuit.startControlIndex,
        asphaltHalfWidth: this.circuit.asphaltHalfWidth,
        kerbOuterWidth: this.circuit.kerbOuterWidth,
        gravelOuterWidth: this.circuit.gravelOuterWidth,
        barrierOffset: this.circuit.barrierOffset,
        checkpointGateHalfWidth: this.circuit.checkpointGateHalfWidth
      });
      this.theme = this.circuit.theme;
      this.samples = [];
      this.totalLength = 0;
      this.checkpoints = [];
      this.banners = [];
      this.buildSpline();
      this.buildCheckpoints();
      this.buildDecorations();
    }

    buildSpline() {
      const pts = this.circuit.controlPoints;
      const n = pts.length;
      const steps = this.config.samplesPerSegment;
      const rawSamples = [];

      for (let i = 0; i < n; i++) {
        const p0 = pts[(i - 1 + n) % n];
        const p1 = pts[i];
        const p2 = pts[(i + 1) % n];
        const p3 = pts[(i + 2) % n];
        for (let s = 0; s < steps; s++) {
          rawSamples.push(catmullRom(p0, p1, p2, p3, s / steps));
        }
      }

      const startIdx = this.config.startControlIndex * steps;
      const ordered = rawSamples.slice(startIdx).concat(rawSamples.slice(0, startIdx));
      const m = ordered.length;

      let accS = 0;
      for (let i = 0; i < m; i++) {
        const curr = ordered[i];
        const prev = ordered[(i - 1 + m) % m];
        const next = ordered[(i + 1) % m];

        if (i > 0) {
          accS += Math.hypot(curr[0] - prev[0], curr[1] - prev[1]);
        }

        const dx = next[0] - prev[0];
        const dy = next[1] - prev[1];
        const len = Math.hypot(dx, dy) || 1;
        const tx = dx / len;
        const ty = dy / len;
        const nx = -ty;
        const ny = tx;

        const v1x = curr[0] - prev[0];
        const v1y = curr[1] - prev[1];
        const v2x = next[0] - curr[0];
        const v2y = next[1] - curr[1];
        const l1 = Math.hypot(v1x, v1y) || 1;
        const l2 = Math.hypot(v2x, v2y) || 1;
        const cross = (v1x * v2y - v1y * v2x) / (l1 * l2);
        const curvature = cross / ((l1 + l2) * 0.5);

        const isCornerKerb = Math.abs(curvature) >= this.config.kerbCurvatureThreshold;
        const isGravelCorner = Math.abs(curvature) >= this.config.gravelCurvatureThreshold;

        this.samples.push({
          index: i,
          x: curr[0],
          y: curr[1],
          tx,
          ty,
          nx,
          ny,
          angle: Math.atan2(ty, tx),
          s: accS,
          curvature,
          hasInnerKerb: isCornerKerb && curvature < 0,
          hasOuterKerb: isCornerKerb && curvature > 0,
          hasOuterGravel: isGravelCorner,
          gravelSide: curvature >= 0 ? -1 : 1
        });
      }

      const last = ordered[m - 1];
      const first = ordered[0];
      this.totalLength = accS + Math.hypot(first[0] - last[0], first[1] - last[1]);
    }

    sampleAtS(targetS) {
      let s = targetS % this.totalLength;
      if (s < 0) s += this.totalLength;

      const samples = this.samples;
      let lo = 0;
      let hi = samples.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (samples[mid].s <= s) {
          lo = mid;
        } else {
          hi = mid - 1;
        }
      }
      const a = samples[lo];
      const b = samples[(lo + 1) % samples.length];
      const segLen = lo === samples.length - 1
        ? this.totalLength - a.s
        : b.s - a.s;
      const t = segLen > 0 ? (s - a.s) / segLen : 0;
      const x = a.x + (b.x - a.x) * t;
      const y = a.y + (b.y - a.y) * t;
      const tx = a.tx + (b.tx - a.tx) * t;
      const ty = a.ty + (b.ty - a.ty) * t;
      const tLen = Math.hypot(tx, ty) || 1;
      const utx = tx / tLen;
      const uty = ty / tLen;

      return {
        x,
        y,
        tx: utx,
        ty: uty,
        nx: -uty,
        ny: utx,
        angle: Math.atan2(uty, utx),
        s,
        sampleIndex: lo
      };
    }

    buildCheckpoints() {
      const count = this.config.checkpointCount;
      this.checkpoints = [];
      for (let i = 0; i < count; i++) {
        const frac = (i + 1) / (count + 1);
        const s = frac * this.totalLength;
        const pt = this.sampleAtS(s);
        this.checkpoints.push({
          index: i,
          s,
          x: pt.x,
          y: pt.y,
          tx: pt.tx,
          ty: pt.ty,
          nx: pt.nx,
          ny: pt.ny,
          angle: pt.angle,
          halfWidth: this.config.checkpointGateHalfWidth
        });
      }
      const startPt = this.sampleAtS(0);
      this.finishLine = {
        s: 0,
        x: startPt.x,
        y: startPt.y,
        tx: startPt.tx,
        ty: startPt.ty,
        nx: startPt.nx,
        ny: startPt.ny,
        angle: startPt.angle,
        halfWidth: this.config.checkpointGateHalfWidth
      };
    }

    buildDecorations() {
      const offsetBase = this.config.barrierOffset + 42;
      const bannerSpecs = [
        { s: 0.02, side: -1, offset: offsetBase, label: this.theme.bannerMain || 'CÓRDOBA RACING TEAM', accent: '#109339' },
        { s: 0.06, side: 1, offset: offsetBase + 8, label: 'BOXES CRT · #228', accent: '#109339' },
        { s: 0.25, side: -1, offset: offsetBase, label: 'FORMULA STUDENT UCO', accent: '#0f172a' },
        { s: 0.45, side: 1, offset: offsetBase, label: 'CRT #228 · EPSC', accent: '#109339' },
        { s: 0.67, side: -1, offset: offsetBase, label: 'UNIVERSIDAD DE CÓRDOBA', accent: '#0f172a' },
        { s: 0.87, side: -1, offset: offsetBase, label: 'CRT CHALLENGE', accent: '#109339' }
      ];

      this.banners = bannerSpecs.map((spec) => {
        const pt = this.sampleAtS(spec.s * this.totalLength);
        return {
          x: pt.x + pt.nx * spec.side * spec.offset,
          y: pt.y + pt.ny * spec.side * spec.offset,
          angle: pt.angle,
          label: spec.label,
          accent: spec.accent
        };
      });
    }

    getGridSlot(slotIndex) {
      const offsetsS = [-115, -180, -245];
      const offsetsD = [-24, 24, -24];
      const idx = Math.max(0, Math.min(2, slotIndex || 0));
      const pt = this.sampleAtS(this.totalLength + offsetsS[idx]);
      return {
        x: pt.x + pt.nx * offsetsD[idx],
        y: pt.y + pt.ny * offsetsD[idx],
        angle: pt.angle,
        s: pt.s
      };
    }

    projectPoint(x, y, hintIndex = -1) {
      const samples = this.samples;
      const m = samples.length;
      let bestIdx = 0;
      let bestDistSq = Infinity;

      if (hintIndex >= 0 && hintIndex < m) {
        const windowRadius = 32;
        for (let offset = -windowRadius; offset <= windowRadius; offset++) {
          const idx = (hintIndex + offset + m) % m;
          const sp = samples[idx];
          const dx = x - sp.x;
          const dy = y - sp.y;
          const d2 = dx * dx + dy * dy;
          if (d2 < bestDistSq) {
            bestDistSq = d2;
            bestIdx = idx;
          }
        }
      }

      if (bestDistSq > 260 * 260) {
        bestDistSq = Infinity;
        for (let i = 0; i < m; i++) {
          const sp = samples[i];
          const dx = x - sp.x;
          const dy = y - sp.y;
          const d2 = dx * dx + dy * dy;
          if (d2 < bestDistSq) {
            bestDistSq = d2;
            bestIdx = i;
          }
        }
      }

      const sp = samples[bestIdx];
      const next = samples[(bestIdx + 1) % m];
      const prev = samples[(bestIdx - 1 + m) % m];

      const segDx = next.x - prev.x;
      const segDy = next.y - prev.y;
      const segLenSq = segDx * segDx + segDy * segDy || 1;
      const along = ((x - sp.x) * sp.tx + (y - sp.y) * sp.ty);
      let s = sp.s + along;
      if (s < 0) s += this.totalLength;
      if (s >= this.totalLength) s -= this.totalLength;

      const signedDist = (x - sp.x) * sp.nx + (y - sp.y) * sp.ny;
      const absDist = Math.abs(signedDist);

      let surface = 'grass';
      if (absDist <= this.config.asphaltHalfWidth) {
        surface = 'asphalt';
      } else if (absDist <= this.config.kerbOuterWidth) {
        const onKerb = (signedDist > 0 && sp.hasOuterKerb) || (signedDist < 0 && sp.hasInnerKerb);
        surface = onKerb ? 'kerb' : 'grass';
      } else if (absDist <= this.config.gravelOuterWidth) {
        const onGravel = sp.hasOuterGravel && (signedDist * sp.gravelSide > 0);
        surface = onGravel ? 'gravel' : 'grass';
      }

      return {
        sampleIndex: bestIdx,
        sample: sp,
        s,
        signedDist,
        absDist,
        surface,
        hitBarrier: absDist > this.config.barrierOffset - 14,
        offTrack: surface === 'grass' || surface === 'gravel',
        segLenSq
      };
    }

    crossedGateForward(x0, y0, x1, y1, gate) {
      const d0 = (x0 - gate.x) * gate.tx + (y0 - gate.y) * gate.ty;
      const d1 = (x1 - gate.x) * gate.tx + (y1 - gate.y) * gate.ty;
      if (!(d0 <= 0 && d1 > 0)) return false;

      const denom = d1 - d0;
      const t = denom > 1e-6 ? (-d0 / denom) : 0;
      const cx = x0 + (x1 - x0) * t;
      const cy = y0 + (y1 - y0) * t;
      const lateral = Math.abs((cx - gate.x) * gate.nx + (cy - gate.y) * gate.ny);
      return lateral <= gate.halfWidth;
    }

    wrapDeltaS(delta) {
      return wrapDeltaS(delta, this.totalLength);
    }

    static renderPreviewSvg(circuitId) {
      const circuit = CIRCUITS_BY_ID[circuitId] || DEFAULT_CIRCUIT;
      const pts = circuit.controlPoints;
      const n = pts.length;
      const sampled = [];
      for (let i = 0; i < n; i++) {
        const p0 = pts[(i - 1 + n) % n];
        const p1 = pts[i];
        const p2 = pts[(i + 1) % n];
        const p3 = pts[(i + 2) % n];
        for (let s = 0; s < 6; s++) {
          sampled.push(catmullRom(p0, p1, p2, p3, s / 6));
        }
      }
      const d = sampled.map((p, idx) => `${idx === 0 ? 'M' : 'L'}${(p[0] / 20).toFixed(1)},${(p[1] / 20).toFixed(1)}`).join(' ') + ' Z';
      const startPt = pts[circuit.startControlIndex];
      const sx = (startPt[0] / 20).toFixed(1);
      const sy = (startPt[1] / 20).toFixed(1);
      const accent = circuit.theme.barrierAlt || '#109339';
      return `<svg class="circuit-preview-svg" viewBox="0 0 180 113" aria-hidden="true">` +
        `<rect width="180" height="113" rx="8" fill="rgba(15,23,42,0.75)"/>` +
        `<path d="${d}" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="8" stroke-linejoin="round" stroke-linecap="round"/>` +
        `<path d="${d}" fill="none" stroke="${accent}" stroke-width="3.6" stroke-linejoin="round" stroke-linecap="round"/>` +
        `<circle cx="${sx}" cy="${sy}" r="4.5" fill="#ffffff" stroke="#0f172a" stroke-width="1.5"/>` +
        `</svg>`;
    }
  }

  CRT.CIRCUITS = CIRCUIT_CATALOG;
  CRT.CIRCUITS_BY_ID = CIRCUITS_BY_ID;
  CRT.TRACK_CONSTANTS = TRACK_CONFIG;
  CRT.RAW_CONTROL_POINTS = DEFAULT_CIRCUIT.controlPoints;
  CRT.Track = Track;
})(typeof window !== 'undefined' ? window : globalThis);
