(function (global) {
  'use strict';

  const CRT = (global.CRT = global.CRT || {});

  const CAR_COLORS = {
    green: {
      id: 'green',
      name: 'Verde CRT',
      primary: '#109339',
      dark: '#0b5e25',
      light: '#22c55e',
      spriteUrl: 'assets/sprites/car-green.svg'
    },
    blue: {
      id: 'blue',
      name: 'Azul',
      primary: '#1d6fe8',
      dark: '#104294',
      light: '#60a5fa',
      spriteUrl: 'assets/sprites/car-blue.svg'
    },
    red: {
      id: 'red',
      name: 'Rojo',
      primary: '#dc2626',
      dark: '#881313',
      light: '#f87171',
      spriteUrl: 'assets/sprites/car-red.svg'
    }
  };

  const CUSTOMIZATION_CATALOG = {
    numberMin: 1,
    numberMax: 999,
    minColorDistance: 95,
    presetColors: [
      { hex: '#109339', name: 'Verde CRT' },
      { hex: '#1d6fe8', name: 'Azul' },
      { hex: '#dc2626', name: 'Rojo' },
      { hex: '#eab308', name: 'Amarillo' },
      { hex: '#f97316', name: 'Naranja' },
      { hex: '#9333ea', name: 'Morado' },
      { hex: '#06b6d4', name: 'Turquesa' },
      { hex: '#ec4899', name: 'Fucsia' },
      { hex: '#f8fafc', name: 'Blanco' },
      { hex: '#84cc16', name: 'Lima' },
      { hex: '#9f1239', name: 'Granate' },
      { hex: '#64748b', name: 'Titanio' }
    ],
    liveries: [
      { id: 'classic_crt', name: 'Diseño clásico CRT', desc: 'Líneas oficiales de equipo CRT' },
      { id: 'racing', name: 'Diseño competición', desc: 'Doble franja deportiva central' },
      { id: 'modern', name: 'Diseño moderno', desc: 'Cortes geométricos diagonales' },
      { id: 'carbon', name: 'Diseño carbono', desc: 'Chasis oscuro fibra de carbono' },
      { id: 'tech', name: 'Diseño tecnológico', desc: 'Trazos de telemetría luminosa' }
    ],
    helmets: [
      { id: 'white', name: 'Blanco', fill: '#f8fafc', stripe: '#cbd5e1', visor: '#0f172a' },
      { id: 'black', name: 'Negro', fill: '#111827', stripe: '#64748b', visor: '#38bdf8' },
      { id: 'crt_green', name: 'Verde CRT', fill: '#109339', stripe: '#ffffff', visor: '#0f172a' },
      { id: 'blue', name: 'Azul', fill: '#1d6fe8', stripe: '#e0f2fe', visor: '#0f172a' },
      { id: 'red', name: 'Rojo', fill: '#dc2626', stripe: '#fef2f2', visor: '#0f172a' },
      { id: 'racing', name: 'Diseño competición', fill: '#facc15', stripe: '#dc2626', visor: '#0f172a' }
    ],
    effects: [
      { id: 'none', name: 'Sin efecto' },
      { id: 'soft_glow', name: 'Resplandor suave' },
      { id: 'light_trail', name: 'Estela ligera' },
      { id: 'finish_flash', name: 'Destello al cruzar meta' }
    ]
  };

  function resolveColorHex(val) {
    if (!val) return '#109339';
    const s = String(val).trim().toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(s)) return s;
    if (CAR_COLORS[s]) return CAR_COLORS[s].primary;
    return '#109339';
  }

  function hexToRgb(hex) {
    const h = resolveColorHex(hex);
    return [
      parseInt(h.slice(1, 3), 16),
      parseInt(h.slice(3, 5), 16),
      parseInt(h.slice(5, 7), 16)
    ];
  }

  function shadeHex(hex, factor) {
    const rgb = hexToRgb(hex);
    const out = rgb.map((c) => {
      const v = factor < 0 ? c * (1 + factor) : c + (255 - c) * factor;
      return Math.max(0, Math.min(255, Math.round(v)));
    });
    return `rgb(${out[0]},${out[1]},${out[2]})`;
  }

  function colorDistance(hexA, hexB) {
    const a = hexToRgb(hexA);
    const b = hexToRgb(hexB);
    const rmean = (a[0] + b[0]) / 2;
    const dr = a[0] - b[0];
    const dg = a[1] - b[1];
    const db = a[2] - b[2];
    return Math.sqrt(((2 + rmean / 256) * dr * dr) + (4 * dg * dg) + ((2 + (255 - rmean) / 256) * db * db));
  }

  function areColorsTooSimilar(hexA, hexB) {
    return colorDistance(hexA, hexB) < CUSTOMIZATION_CATALOG.minColorDistance;
  }

  function defaultCustomization(slotIndex = 0) {
    const idx = Math.max(0, Math.min(2, slotIndex || 0));
    const defaults = [
      { bodyColor: '#109339', number: 228, livery: 'classic_crt', helmet: 'crt_green', effect: 'none' },
      { bodyColor: '#1d6fe8', number: 229, livery: 'classic_crt', helmet: 'blue', effect: 'none' },
      { bodyColor: '#dc2626', number: 230, livery: 'classic_crt', helmet: 'red', effect: 'none' }
    ];
    return Object.assign({}, defaults[idx]);
  }

  // Diseños/pegatinas extensibles: para añadir un nuevo diseño en el futuro,
  // basta registrar su entrada en CUSTOMIZATION_CATALOG.liveries y aquí.
  const LIVERY_DRAWERS = {
    classic_crt(ctx, primary, light) {
      ctx.fillStyle = light;
      ctx.globalAlpha = 0.42;
      ctx.beginPath();
      ctx.moveTo(22, 30);
      ctx.lineTo(43, 26);
      ctx.lineTo(68, 29);
      ctx.lineTo(98, 33);
      ctx.lineTo(98, 39);
      ctx.lineTo(68, 43);
      ctx.lineTo(43, 46);
      ctx.lineTo(22, 42);
      ctx.closePath();
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(36, 23.5, 22, 1.8);
      ctx.fillRect(36, 46.7, 22, 1.8);
    },
    racing(ctx, primary) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(24, 33.2, 76, 2.0);
      ctx.fillRect(24, 36.8, 76, 2.0);
      ctx.fillStyle = '#facc15';
      ctx.fillRect(98, 12, 4, 15);
      ctx.fillRect(98, 45, 4, 15);
      ctx.fillStyle = primary;
      ctx.fillRect(5, 14, 3, 44);
    },
    modern(ctx, primary, light) {
      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.moveTo(30, 26);
      ctx.lineTo(54, 24);
      ctx.lineTo(45, 36);
      ctx.lineTo(54, 48);
      ctx.lineTo(30, 46);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(45, 24);
      ctx.lineTo(66, 36);
      ctx.lineTo(45, 48);
      ctx.stroke();
      ctx.fillStyle = light;
      ctx.fillRect(68, 30, 12, 12);
    },
    carbon(ctx, primary) {
      ctx.fillStyle = '#141922';
      ctx.beginPath();
      ctx.moveTo(22, 29);
      ctx.lineTo(43, 25);
      ctx.lineTo(70, 28);
      ctx.lineTo(100, 32);
      ctx.lineTo(100, 40);
      ctx.lineTo(70, 44);
      ctx.lineTo(43, 47);
      ctx.lineTo(22, 43);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.lineWidth = 1;
      for (let x = 26; x < 96; x += 6) {
        ctx.beginPath();
        ctx.moveTo(x, 27);
        ctx.lineTo(x + 4, 45);
        ctx.stroke();
      }
      ctx.strokeStyle = primary;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(22, 29);
      ctx.lineTo(43, 25);
      ctx.lineTo(100, 32);
      ctx.moveTo(22, 43);
      ctx.lineTo(43, 47);
      ctx.lineTo(100, 40);
      ctx.stroke();
    },
    tech(ctx, primary, light) {
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(24, 31);
      ctx.lineTo(40, 31);
      ctx.lineTo(46, 26);
      ctx.lineTo(74, 26);
      ctx.moveTo(24, 41);
      ctx.lineTo(40, 41);
      ctx.lineTo(46, 46);
      ctx.lineTo(74, 46);
      ctx.stroke();
      ctx.fillStyle = light;
      ctx.beginPath();
      ctx.arc(74, 26, 2.2, 0, Math.PI * 2);
      ctx.arc(74, 46, 2.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#e0f2fe';
      ctx.fillRect(102, 13, 2, 46);
    }
  };

  class CarSpriteBank {
    constructor() {
      this.images = {};
      this.loaded = {};
      this.customCache = new Map();
      this.loadAll();
    }

    loadAll() {
      if (typeof Image === 'undefined') return;
      Object.keys(CAR_COLORS).forEach((colorKey) => {
        const img = new Image();
        img.onload = () => {
          this.loaded[colorKey] = true;
        };
        img.onerror = () => {
          this.loaded[colorKey] = false;
        };
        img.src = CAR_COLORS[colorKey].spriteUrl;
        this.images[colorKey] = img;
      });
    }

    getCachedCustomSprite(custom) {
      if (typeof document === 'undefined') return null;
      const bodyColor = resolveColorHex(custom.bodyColor || '#109339');
      const num = custom.number || 228;
      const livery = custom.livery || 'classic_crt';
      const helmet = custom.helmet || 'white';
      const key = `${bodyColor}|${num}|${livery}|${helmet}`;

      if (this.customCache.has(key)) {
        return this.customCache.get(key);
      }

      const canvas = document.createElement('canvas');
      canvas.width = 240;
      canvas.height = 144;
      const ctx = canvas.getContext('2d');
      ctx.scale(2, 2);
      this.drawDetailedMonoplaza(ctx, { bodyColor, number: num, livery, helmet }, 0);

      if (this.customCache.size >= 24) {
        const firstKey = this.customCache.keys().next().value;
        this.customCache.delete(firstKey);
      }
      this.customCache.set(key, canvas);
      return canvas;
    }

    drawCar(ctx, x, y, angle, colorKey, options = {}) {
      const custom = options.customization || null;
      const palette = CAR_COLORS[colorKey] || CAR_COLORS.green;
      const primaryHex = custom ? resolveColorHex(custom.bodyColor) : palette.primary;
      const isGhost = Boolean(options.ghost);
      const showShadow = options.shadow !== false && !isGhost;
      const braking = Boolean(options.braking);
      const qualityMode = options.qualityMode || 'high';
      const scale = options.scale || 0.48;

      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);

      if (isGhost) {
        ctx.globalAlpha = 0.44;
      }

      // Efecto visual ligero: resplandor suave bajo el monoplaza
      if (!isGhost && custom && custom.effect === 'soft_glow' && qualityMode !== 'low') {
        ctx.save();
        const grad = ctx.createRadialGradient(0, 0, 6, 0, 0, 36);
        grad.addColorStop(0, primaryHex);
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.globalAlpha = 0.34;
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.ellipse(0, 0, 38, 22, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      if (showShadow) {
        ctx.save();
        ctx.translate(-3, 4);
        ctx.fillStyle = 'rgba(0, 0, 0, 0.34)';
        ctx.beginPath();
        ctx.ellipse(0, 0, 26, 13, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      const w = 120 * scale;
      const h = 72 * scale;

      if (custom) {
        const cached = this.getCachedCustomSprite(custom);
        if (cached) {
          ctx.drawImage(cached, -w * 0.5, -h * 0.5, w, h);
        } else {
          ctx.save();
          ctx.scale(scale, scale);
          ctx.translate(-60, -36);
          this.drawDetailedMonoplaza(ctx, custom, options.steerInput || 0);
          ctx.restore();
        }
      } else {
        const img = this.images[colorKey];
        if (this.loaded[colorKey] && img && img.complete && img.naturalWidth > 0) {
          ctx.drawImage(img, -w * 0.5, -h * 0.5, w, h);
        } else {
          ctx.save();
          ctx.scale(scale, scale);
          ctx.translate(-60, -36);
          this.drawDetailedMonoplaza(ctx, {
            bodyColor: palette.primary,
            number: 228,
            livery: 'classic_crt',
            helmet: colorKey === 'blue' ? 'blue' : (colorKey === 'red' ? 'red' : 'crt_green')
          }, options.steerInput || 0);
          ctx.restore();
        }
      }

      if (isGhost) {
        ctx.strokeStyle = 'rgba(224, 242, 254, 0.9)';
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(-w * 0.47, -h * 0.45, w * 0.94, h * 0.9);
        ctx.setLineDash([]);
      } else if (braking) {
        ctx.fillStyle = '#ff2a2a';
        ctx.fillRect(-w * 0.45, -2.5, 4, 5);
      }

      ctx.restore();
    }

    drawDetailedMonoplaza(ctx, custom, steerInput = 0) {
      const primary = resolveColorHex(custom.bodyColor || '#109339');
      const dark = shadeHex(primary, -0.35);
      const light = shadeHex(primary, 0.25);
      const numberStr = String(custom.number || 228);
      const livery = custom.livery || 'classic_crt';
      const helmetObj = CUSTOMIZATION_CATALOG.helmets.find((h) => h.id === custom.helmet) || CUSTOMIZATION_CATALOG.helmets[0];

      // Alerón trasero ancho con endplates
      ctx.fillStyle = '#181c24';
      ctx.strokeStyle = '#0b0e14';
      ctx.lineWidth = 1.4;
      ctx.fillRect(4, 10, 16, 52);
      ctx.strokeRect(4, 10, 16, 52);
      ctx.fillStyle = primary;
      ctx.fillRect(4, 8, 17, 4);
      ctx.fillRect(4, 60, 17, 4);
      ctx.fillStyle = '#2c3340';
      ctx.fillRect(7, 13, 4, 46);

      // Brazos de suspensión traseros
      ctx.strokeStyle = '#4b5563';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(25, 24); ctx.lineTo(25, 10);
      ctx.moveTo(25, 48); ctx.lineTo(25, 62);
      ctx.stroke();

      // Ruedas traseras anchas
      ctx.fillStyle = '#17191d';
      ctx.fillRect(15, 4, 20, 13);
      ctx.fillRect(15, 55, 20, 13);
      ctx.fillStyle = '#374151';
      ctx.fillRect(19, 6, 12, 2);
      ctx.fillRect(19, 64, 12, 2);

      // Brazos de suspensión delanteros
      ctx.strokeStyle = '#4b5563';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(78, 29); ctx.lineTo(80, 11);
      ctx.moveTo(78, 43); ctx.lineTo(80, 61);
      ctx.stroke();

      // Ruedas delanteras
      const steerRad = steerInput * 0.22;
      [11, 61].forEach((wy) => {
        ctx.save();
        ctx.translate(79, wy);
        ctx.rotate(steerRad);
        ctx.fillStyle = '#17191d';
        ctx.fillRect(-9, -6, 18, 12);
        ctx.fillStyle = '#374151';
        ctx.fillRect(-6, -4, 11, 2);
        ctx.restore();
      });

      // Bargeboards / pontones laterales
      ctx.fillStyle = '#1e2430';
      ctx.strokeStyle = primary;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(32, 19); ctx.lineTo(58, 17); ctx.lineTo(62, 24); ctx.lineTo(32, 25);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(32, 53); ctx.lineTo(58, 55); ctx.lineTo(62, 48); ctx.lineTo(32, 47);
      ctx.closePath(); ctx.fill(); ctx.stroke();

      // Monocasco central en color elegido
      ctx.fillStyle = primary;
      ctx.strokeStyle = dark;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(20, 28);
      ctx.lineTo(42, 23);
      ctx.lineTo(70, 26);
      ctx.lineTo(104, 31);
      ctx.quadraticCurveTo(108, 36, 104, 41);
      ctx.lineTo(70, 46);
      ctx.lineTo(42, 49);
      ctx.lineTo(20, 44);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Diseño / pegatinas seleccionadas
      const drawer = LIVERY_DRAWERS[livery] || LIVERY_DRAWERS.classic_crt;
      ctx.save();
      drawer(ctx, primary, light, dark);
      ctx.restore();

      // Alerón delantero de doble plano
      ctx.fillStyle = '#181c24';
      ctx.beginPath();
      ctx.moveTo(96, 9); ctx.lineTo(113, 11); ctx.lineTo(115, 30); ctx.lineTo(101, 30); ctx.lineTo(96, 24);
      ctx.closePath(); ctx.fill();
      ctx.beginPath();
      ctx.moveTo(96, 63); ctx.lineTo(113, 61); ctx.lineTo(115, 42); ctx.lineTo(101, 42); ctx.lineTo(96, 48);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = primary;
      ctx.fillRect(97, 8, 17, 3);
      ctx.fillRect(97, 61, 17, 3);
      ctx.fillStyle = '#1f2937';
      ctx.fillRect(106, 29, 8, 14);

      // Amortiguadores pushrod amarillos CRT
      ctx.fillStyle = '#eab308';
      ctx.fillRect(74, 29, 8, 3.6);
      ctx.fillRect(74, 39.4, 8, 3.6);

      // Cockpit abierto y casco personalizable
      ctx.fillStyle = '#111827';
      ctx.strokeStyle = '#374151';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.ellipse(52, 36, 13, 8.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Casco del piloto
      ctx.fillStyle = helmetObj.fill;
      ctx.strokeStyle = primary;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.arc(52, 36, 5.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Franja de casco
      ctx.fillStyle = helmetObj.stripe;
      ctx.fillRect(47.2, 34.8, 7.6, 2.4);

      // Visera
      ctx.fillStyle = helmetObj.visor;
      ctx.beginPath();
      ctx.arc(54.2, 36, 4.0, -0.75, 0.75);
      ctx.closePath();
      ctx.fill();

      // Arco antivuelco y admisión superior
      ctx.fillStyle = '#1f2937';
      ctx.fillRect(40, 27, 3.5, 18);
      ctx.fillStyle = '#d1d5db';
      ctx.fillRect(27, 32.5, 14, 7);

      // Dorsal elegido sobre el morro
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(80, 30.5, 18, 11);
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 0.8;
      ctx.strokeRect(80, 30.5, 18, 11);
      ctx.fillStyle = '#0f172a';
      ctx.font = numberStr.length >= 3 ? '900 6.5px Arial, sans-serif' : '900 7.6px Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(numberStr, 89, 36.4);
    }

    drawGaragePreview(ctx, width, height, custom) {
      ctx.clearRect(0, 0, width, height);

      // Fondo de box/garaje 2D CRT
      const bg = ctx.createRadialGradient(width * 0.5, height * 0.5, 20, width * 0.5, height * 0.5, width * 0.65);
      bg.addColorStop(0, '#1f2937');
      bg.addColorStop(1, '#0b1117');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, width, height);

      // Cuadrícula sutil de taller
      ctx.strokeStyle = 'rgba(255,255,255,0.05)';
      ctx.lineWidth = 1;
      for (let gx = 0; gx < width; gx += 28) {
        ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, height); ctx.stroke();
      }
      for (let gy = 0; gy < height; gy += 28) {
        ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(width, gy); ctx.stroke();
      }

      // Líneas de box CRT
      ctx.strokeStyle = 'rgba(16, 147, 57, 0.55)';
      ctx.lineWidth = 2;
      ctx.strokeRect(14, 14, width - 28, height - 28);

      const primary = resolveColorHex(custom.bodyColor);
      if (custom.effect === 'light_trail') {
        const trailGrad = ctx.createLinearGradient(width * 0.1, height * 0.5, width * 0.42, height * 0.5);
        trailGrad.addColorStop(0, 'rgba(0,0,0,0)');
        trailGrad.addColorStop(1, primary);
        ctx.save();
        ctx.globalAlpha = 0.42;
        ctx.fillStyle = trailGrad;
        ctx.fillRect(width * 0.08, height * 0.5 - 24, width * 0.34, 48);
        ctx.restore();
      } else if (custom.effect === 'finish_flash') {
        ctx.save();
        ctx.strokeStyle = 'rgba(250, 204, 21, 0.55)';
        ctx.lineWidth = 3;
        ctx.setLineDash([8, 6]);
        ctx.beginPath();
        ctx.ellipse(width * 0.5, height * 0.5, width * 0.34, height * 0.34, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      const scale = Math.min(width / 155, height / 95);
      this.drawCar(ctx, width * 0.5, height * 0.5, 0, 'green', {
        customization: custom,
        shadow: true,
        scale,
        qualityMode: 'high'
      });
    }
  }

  CRT.CAR_COLORS = CAR_COLORS;
  CRT.CUSTOMIZATION_CATALOG = CUSTOMIZATION_CATALOG;
  CRT.resolveColorHex = resolveColorHex;
  CRT.colorDistance = colorDistance;
  CRT.areColorsTooSimilar = areColorsTooSimilar;
  CRT.defaultCustomization = defaultCustomization;
  CRT.CarSpriteBank = CarSpriteBank;
})(typeof window !== 'undefined' ? window : globalThis);
