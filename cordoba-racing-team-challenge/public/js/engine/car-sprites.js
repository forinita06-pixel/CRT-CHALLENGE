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

  class CarSpriteBank {
    constructor() {
      this.images = {};
      this.loaded = {};
      this.loadAll();
    }

    loadAll() {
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

    drawCar(ctx, x, y, angle, colorKey, options = {}) {
      const palette = CAR_COLORS[colorKey] || CAR_COLORS.green;
      const isGhost = Boolean(options.ghost);
      const showShadow = options.shadow !== false && !isGhost;
      const steerInput = options.steerInput || 0;
      const braking = Boolean(options.braking);
      const scale = options.scale || 0.48; // 120x72 -> ~57.6 x 34.5 px en mundo

      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);

      if (isGhost) {
        ctx.globalAlpha = 0.44;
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
      const img = this.images[colorKey];
      if (this.loaded[colorKey] && img && img.complete && img.naturalWidth > 0) {
        ctx.drawImage(img, -w * 0.5, -h * 0.5, w, h);
      } else {
        this.drawProceduralFallback(ctx, palette, scale, steerInput);
      }

      // Halo sutil en el coche fantasma para distinguirlo al instante
      if (isGhost) {
        ctx.strokeStyle = 'rgba(224, 242, 254, 0.9)';
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(-w * 0.47, -h * 0.45, w * 0.94, h * 0.9);
        ctx.setLineDash([]);
      } else if (braking) {
        // Luz trasera de lluvia/frenada Formula Student
        ctx.fillStyle = '#ff2a2a';
        ctx.fillRect(-w * 0.45, -2.5, 4, 5);
      }

      ctx.restore();
    }

    drawProceduralFallback(ctx, palette, scale, steerInput) {
      ctx.save();
      ctx.scale(scale, scale);
      ctx.translate(-60, -36);

      // Alerón trasero
      ctx.fillStyle = '#181c24';
      ctx.fillRect(4, 10, 16, 52);
      ctx.fillStyle = palette.primary;
      ctx.fillRect(4, 8, 17, 4);
      ctx.fillRect(4, 60, 17, 4);

      // Ruedas traseras
      ctx.fillStyle = '#17191d';
      ctx.fillRect(15, 4, 20, 13);
      ctx.fillRect(15, 55, 20, 13);

      // Ruedas delanteras con giro visual
      const steerRad = steerInput * 0.25;
      [11, 61].forEach((wy) => {
        ctx.save();
        ctx.translate(79, wy);
        ctx.rotate(steerRad);
        ctx.fillStyle = '#17191d';
        ctx.fillRect(-9, -6, 18, 12);
        ctx.restore();
      });

      // Chasis
      ctx.fillStyle = palette.primary;
      ctx.beginPath();
      ctx.moveTo(20, 28);
      ctx.lineTo(42, 23);
      ctx.lineTo(70, 26);
      ctx.lineTo(104, 31);
      ctx.lineTo(104, 41);
      ctx.lineTo(70, 46);
      ctx.lineTo(42, 49);
      ctx.lineTo(20, 44);
      ctx.closePath();
      ctx.fill();

      // Alerón delantero
      ctx.fillStyle = '#181c24';
      ctx.fillRect(98, 9, 15, 54);
      ctx.fillStyle = palette.primary;
      ctx.fillRect(97, 8, 17, 3);
      ctx.fillRect(97, 61, 17, 3);

      // Pushrods amarillos y cockpit
      ctx.fillStyle = '#eab308';
      ctx.fillRect(74, 29, 8, 4);
      ctx.fillRect(74, 39, 8, 4);
      ctx.fillStyle = '#111827';
      ctx.beginPath();
      ctx.ellipse(52, 36, 12, 8, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#f8fafc';
      ctx.beginPath();
      ctx.arc(52, 36, 5.2, 0, Math.PI * 2);
      ctx.fill();

      // Dorsal 228
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(82, 31, 14, 10);
      ctx.fillStyle = '#111827';
      ctx.font = 'bold 7px Arial';
      ctx.textAlign = 'center';
      ctx.fillText('228', 89, 38.5);
      ctx.restore();
    }
  }

  CRT.CAR_COLORS = CAR_COLORS;
  CRT.CarSpriteBank = CarSpriteBank;
})(typeof window !== 'undefined' ? window : globalThis);
