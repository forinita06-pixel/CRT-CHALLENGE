(function (global) {
  'use strict';

  const CRT = (global.CRT = global.CRT || {});

  // Puntos de control del trazado cerrado (inspirado en Montmeló, escala arcade).
  // Sentido horario en coordenadas Canvas (+x derecha, +y abajo).
  // El índice 1 ([1650, 420]) corresponde a la línea de salida/meta en la recta principal.
  const RAW_CONTROL_POINTS = [
    [1050, 420],  // 0: Salida última curva -> recta principal
    [1650, 420],  // 1: Línea de meta y parrilla
    [2280, 420],  // 2: Final de recta principal
    [2580, 550],  // 3: Curva 1 (derecha)
    [2830, 420],  // 4: Curva 2 (izquierda)
    [3180, 560],  // 5: Curva 3 entrada (curvón largo a derechas)
    [3260, 980],  // 6: Curva 3 vértice
    [2920, 1300], // 7: Curva 3 salida
    [2560, 1480], // 8: Curva 4 entrada (derecha)
    [2440, 1780], // 9: Curva 4 vértice
    [2100, 1700], // 10: Enlace hacia horquilla
    [1900, 1320], // 11: Curva 5 (horquilla a izquierdas)
    [1560, 1460], // 12: Salida horquilla
    [1540, 1840], // 13: Chicanes enlazadas
    [1200, 1960], // 14: Curva rápida a derechas hacia recta trasera
    [740, 1860],  // 15: Recta trasera
    [380, 1640],  // 16: Horquilla izquierda zona sur-oeste
    [580, 1280],  // 17: Salida hacia estadio
    [330, 980],   // 18: Curva amplia del estadio
    [420, 620],   // 19: Penúltima curva rápida
    [720, 440]    // 20: Última curva hacia recta principal
  ];

  const TRACK_CONFIG = {
    worldWidth: 3600,
    worldHeight: 2260,
    samplesPerSegment: 25,
    startControlIndex: 1,
    asphaltHalfWidth: 92,
    kerbOuterWidth: 110,
    gravelOuterWidth: 152,
    barrierOffset: 172,
    checkpointCount: 10,
    checkpointGateHalfWidth: 162,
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
    constructor() {
      this.config = TRACK_CONFIG;
      this.samples = [];
      this.totalLength = 0;
      this.checkpoints = [];
      this.banners = [];
      this.buildSpline();
      this.buildCheckpoints();
      this.buildDecorations();
    }

    buildSpline() {
      const n = RAW_CONTROL_POINTS.length;
      const steps = TRACK_CONFIG.samplesPerSegment;
      const rawSamples = [];

      for (let i = 0; i < n; i++) {
        const p0 = RAW_CONTROL_POINTS[(i - 1 + n) % n];
        const p1 = RAW_CONTROL_POINTS[i];
        const p2 = RAW_CONTROL_POINTS[(i + 1) % n];
        const p3 = RAW_CONTROL_POINTS[(i + 2) % n];
        for (let s = 0; s < steps; s++) {
          rawSamples.push(catmullRom(p0, p1, p2, p3, s / steps));
        }
      }

      // Rotar para que s = 0 coincida exactamente con la línea de meta
      const startIdx = TRACK_CONFIG.startControlIndex * steps;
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
        // Normal apuntando a la derecha del sentido de marcha
        const nx = -ty;
        const ny = tx;

        // Curvatura discreta con signo
        const v1x = curr[0] - prev[0];
        const v1y = curr[1] - prev[1];
        const v2x = next[0] - curr[0];
        const v2y = next[1] - curr[1];
        const l1 = Math.hypot(v1x, v1y) || 1;
        const l2 = Math.hypot(v2x, v2y) || 1;
        const cross = (v1x * v2y - v1y * v2x) / (l1 * l2);
        const curvature = cross / ((l1 + l2) * 0.5);

        const isCornerKerb = Math.abs(curvature) >= TRACK_CONFIG.kerbCurvatureThreshold;
        const isGravelCorner = Math.abs(curvature) >= TRACK_CONFIG.gravelCurvatureThreshold;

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
      const count = TRACK_CONFIG.checkpointCount;
      this.checkpoints = [];
      for (let i = 0; i < count; i++) {
        // Distribuidos entre el 9% y el 91% del trazado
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
          halfWidth: TRACK_CONFIG.checkpointGateHalfWidth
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
        halfWidth: TRACK_CONFIG.checkpointGateHalfWidth
      };
    }

    buildDecorations() {
      // Pancartas y boxes exclusivamente de Córdoba Racing Team y Formula Student UCO
      const bannerSpecs = [
        { s: 0.02, side: -1, offset: 215, label: 'CÓRDOBA RACING TEAM', accent: '#109339' },
        { s: 0.06, side: 1, offset: 225, label: 'BOXES CRT · #228', accent: '#109339' },
        { s: 0.25, side: -1, offset: 215, label: 'FORMULA STUDENT UCO', accent: '#0f172a' },
        { s: 0.45, side: 1, offset: 215, label: 'CRT #228 · EPSC', accent: '#109339' },
        { s: 0.67, side: -1, offset: 215, label: 'UNIVERSIDAD DE CÓRDOBA', accent: '#0f172a' },
        { s: 0.87, side: -1, offset: 215, label: 'CRT CHALLENGE', accent: '#109339' }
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
      // Tres plazas escalonadas antes de la línea de meta
      const offsetsS = [-115, -180, -245];
      const offsetsD = [-26, 26, -26];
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
        // Búsqueda local rápida alrededor de la última muestra conocida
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

      // Si está lejos de la ventana local (p. ej. tras recolocación o primer frame), búsqueda completa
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

      // Refinamiento continuo sobre el segmento local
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
      if (absDist <= TRACK_CONFIG.asphaltHalfWidth) {
        surface = 'asphalt';
      } else if (absDist <= TRACK_CONFIG.kerbOuterWidth) {
        const onKerb = (signedDist > 0 && sp.hasOuterKerb) || (signedDist < 0 && sp.hasInnerKerb);
        surface = onKerb ? 'kerb' : 'grass';
      } else if (absDist <= TRACK_CONFIG.gravelOuterWidth) {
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
        hitBarrier: absDist > TRACK_CONFIG.barrierOffset - 14,
        offTrack: surface === 'grass' || surface === 'gravel',
        segLenSq
      };
    }

    // Comprueba si el segmento (x0,y0)->(x1,y1) cruza hacia delante una puerta de checkpoint o meta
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
  }

  CRT.TRACK_CONSTANTS = TRACK_CONFIG;
  CRT.RAW_CONTROL_POINTS = RAW_CONTROL_POINTS;
  CRT.Track = Track;
})(typeof window !== 'undefined' ? window : globalThis);
