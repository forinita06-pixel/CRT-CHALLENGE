(function (global) {
  'use strict';

  const CRT = (global.CRT = global.CRT || {});

  class TrackRenderer {
    constructor(track, spriteBank) {
      this.track = track;
      this.spriteBank = spriteBank;
      this.skidMarks = [];
      this.particles = [];
      this.lightTrails = [];
      this.finishFlashes = [];
      this.maxSkidMarks = 240;
      this.maxParticles = 90;
      this.qualityMode = 'high'; // high | medium | low
      this.cacheScale = 0.65; // 3600*0.65 = 2340x1469 (~13 MB), muy fluido en móviles
      this.trackCache = null;
      this.buildTrackCache();
    }

    setTrack(newTrack) {
      if (!newTrack) return;
      if (this.track && this.track.circuitId === newTrack.circuitId && this.trackCache) {
        this.track = newTrack;
        this.clearDynamicEffects();
        return;
      }
      this.track = newTrack;
      this.clearDynamicEffects();
      this.buildTrackCache();
    }

    setQualityMode(mode) {
      this.qualityMode = mode;
      if (mode === 'low') {
        this.maxSkidMarks = 70;
        this.maxParticles = 0;
        this.particles.length = 0;
      } else if (mode === 'medium') {
        this.maxSkidMarks = 140;
        this.maxParticles = 40;
      } else {
        this.maxSkidMarks = 240;
        this.maxParticles = 90;
      }
      if (this.skidMarks.length > this.maxSkidMarks) {
        this.skidMarks.splice(0, this.skidMarks.length - this.maxSkidMarks);
      }
    }

    clearDynamicEffects() {
      this.skidMarks.length = 0;
      this.particles.length = 0;
      this.lightTrails.length = 0;
      this.finishFlashes.length = 0;
    }

    triggerFinishFlash(x, y, colorHex) {
      if (this.qualityMode === 'low') return;
      this.finishFlashes.push({
        x,
        y,
        color: colorHex || '#facc15',
        life: 0.45,
        maxLife: 0.45
      });
    }

    addEffectsFromCar(car, dt) {
      if (this.qualityMode === 'low') return;

      const rearX = car.x - Math.cos(car.angle) * 16;
      const rearY = car.y - Math.sin(car.angle) * 16;
      const sideX = -Math.sin(car.angle) * 8;
      const sideY = Math.cos(car.angle) * 8;

      if (car.customization && car.customization.effect === 'light_trail' && car.speed > 120) {
        this.lightTrails.push({
          x: rearX,
          y: rearY,
          color: CRT.resolveColorHex(car.customization.bodyColor),
          life: 0.28,
          maxLife: 0.28
        });
        if (this.lightTrails.length > 20) {
          this.lightTrails.shift();
        }
      }

      if (car.drifting || (car.braking && car.speed > 200)) {
        const alpha = car.surface === 'asphalt' ? 0.32 : 0.22;
        const color = car.surface === 'gravel'
          ? `rgba(146, 114, 62, ${alpha})`
          : `rgba(15, 23, 42, ${alpha})`;
        this.pushSkid(rearX + sideX, rearY + sideY, color);
        this.pushSkid(rearX - sideX, rearY - sideY, color);
      }

      if (this.maxParticles > 0 && car.speed > 95) {
        if ((car.surface === 'gravel' || car.surface === 'grass') && Math.random() < dt * 28) {
          this.particles.push({
            x: rearX + (Math.random() - 0.5) * 14,
            y: rearY + (Math.random() - 0.5) * 14,
            vx: -car.vx * 0.25 + (Math.random() - 0.5) * 45,
            vy: -car.vy * 0.25 + (Math.random() - 0.5) * 45,
            life: 0.42,
            maxLife: 0.42,
            size: car.surface === 'gravel' ? 5 : 4,
            color: car.surface === 'gravel' ? '#d4b483' : '#7ea850'
          });
        } else if (car.drifting && Math.random() < dt * 20) {
          this.particles.push({
            x: rearX + (Math.random() - 0.5) * 12,
            y: rearY + (Math.random() - 0.5) * 12,
            vx: (Math.random() - 0.5) * 24,
            vy: (Math.random() - 0.5) * 24,
            life: 0.35,
            maxLife: 0.35,
            size: 4.5,
            color: '#e2e8f0'
          });
        }
        if (this.particles.length > this.maxParticles) {
          this.particles.splice(0, this.particles.length - this.maxParticles);
        }
      }
    }

    pushSkid(x, y, color) {
      this.skidMarks.push({ x, y, color });
      if (this.skidMarks.length > this.maxSkidMarks) {
        this.skidMarks.shift();
      }
    }

    updateParticles(dt) {
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.life -= dt;
        if (p.life <= 0) {
          this.particles.splice(i, 1);
        }
      }
      for (let i = this.lightTrails.length - 1; i >= 0; i--) {
        this.lightTrails[i].life -= dt;
        if (this.lightTrails[i].life <= 0) {
          this.lightTrails.splice(i, 1);
        }
      }
      for (let i = this.finishFlashes.length - 1; i >= 0; i--) {
        this.finishFlashes[i].life -= dt;
        if (this.finishFlashes[i].life <= 0) {
          this.finishFlashes.splice(i, 1);
        }
      }
    }

    buildTrackCache() {
      const cfg = this.track.config;
      const theme = this.track.theme || {};
      const scale = this.cacheScale;
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(cfg.worldWidth * scale);
      canvas.height = Math.round(cfg.worldHeight * scale);
      const ctx = canvas.getContext('2d');
      ctx.scale(scale, scale);

      // Fondo ambiental según circuito (contrastado con el verde corporativo #109339 del coche)
      ctx.fillStyle = theme.grassBg || '#5f7d43';
      ctx.fillRect(0, 0, cfg.worldWidth, cfg.worldHeight);

      // Franjas sutiles para sensación de escala y velocidad
      ctx.fillStyle = 'rgba(255, 255, 255, 0.035)';
      for (let gx = 0; gx < cfg.worldWidth; gx += 120) {
        ctx.fillRect(gx, 0, 60, cfg.worldHeight);
      }

      const samples = this.track.samples;
      const traceCenterline = () => {
        ctx.beginPath();
        samples.forEach((p, idx) => {
          if (idx === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        });
        ctx.closePath();
      };

      // 1. Corredor exterior e interior (barreras)
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      traceCenterline();
      ctx.strokeStyle = theme.grassBand || '#4c6635';
      ctx.lineWidth = cfg.barrierOffset * 2 + 24;
      ctx.stroke();

      // 2. Escapatorias de grava en curvas pronunciadas
      this.drawGravelTraps(ctx);

      // 3. Zona interior dentro de barreras
      traceCenterline();
      ctx.strokeStyle = theme.grassInner || '#6c8d4d';
      ctx.lineWidth = cfg.barrierOffset * 2 - 12;
      ctx.stroke();

      // Re-dibujar grava encima de la franja exterior de curva
      this.drawGravelTraps(ctx);

      // 4. Pianos (bordillos rojo/blanco) en curvas
      this.drawKerbs(ctx);

      // 5. Asfalto principal con borde blanco de pista
      traceCenterline();
      ctx.strokeStyle = '#e5e7eb';
      ctx.lineWidth = cfg.asphaltHalfWidth * 2 + 6;
      ctx.stroke();

      traceCenterline();
      ctx.strokeStyle = theme.asphalt || '#2d333d';
      ctx.lineWidth = cfg.asphaltHalfWidth * 2;
      ctx.stroke();

      // Trazada sutil de goma en centro de pista
      traceCenterline();
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.25)';
      ctx.lineWidth = cfg.asphaltHalfWidth * 0.95;
      ctx.stroke();

      // 6. Barreras de protección alternas CRT/blancas
      this.drawBarriers(ctx);

      // 7. Parrilla de salida, línea de meta y boxes CRT
      this.drawStartFinishAndPits(ctx);

      // 8. Cartelería CRT alrededor del circuito
      this.drawBanners(ctx);

      this.trackCache = canvas;
    }

    drawGravelTraps(ctx) {
      const cfg = this.track.config;
      const samples = this.track.samples;
      const m = samples.length;
      for (let i = 0; i < m; i++) {
        const sp = samples[i];
        if (!sp.hasOuterGravel) continue;
        const nxt = samples[(i + 1) % m];
        const side = sp.gravelSide;
        const innerR = cfg.kerbOuterWidth - 2;
        const outerR = cfg.gravelOuterWidth;

        ctx.fillStyle = (i % 2 === 0)
          ? ((this.track.theme && this.track.theme.gravelA) || '#c9a66b')
          : ((this.track.theme && this.track.theme.gravelB) || '#bfa065');
        ctx.beginPath();
        ctx.moveTo(sp.x + sp.nx * side * innerR, sp.y + sp.ny * side * innerR);
        ctx.lineTo(sp.x + sp.nx * side * outerR, sp.y + sp.ny * side * outerR);
        ctx.lineTo(nxt.x + nxt.nx * side * outerR, nxt.y + nxt.ny * side * outerR);
        ctx.lineTo(nxt.x + nxt.nx * side * innerR, nxt.y + nxt.ny * side * innerR);
        ctx.closePath();
        ctx.fill();
      }
    }

    drawKerbs(ctx) {
      const cfg = this.track.config;
      const samples = this.track.samples;
      const m = samples.length;
      for (let i = 0; i < m; i++) {
        const sp = samples[i];
        const nxt = samples[(i + 1) % m];
        [-1, 1].forEach((side) => {
          const active = (side === 1 && sp.hasOuterKerb) || (side === -1 && sp.hasInnerKerb);
          if (!active) return;
          const r1 = cfg.asphaltHalfWidth;
          const r2 = cfg.kerbOuterWidth;
          ctx.fillStyle = (i % 2 === 0) ? '#dc2626' : '#f8fafc';
          ctx.beginPath();
          ctx.moveTo(sp.x + sp.nx * side * r1, sp.y + sp.ny * side * r1);
          ctx.lineTo(sp.x + sp.nx * side * r2, sp.y + sp.ny * side * r2);
          ctx.lineTo(nxt.x + nxt.nx * side * r2, nxt.y + nxt.ny * side * r2);
          ctx.lineTo(nxt.x + nxt.nx * side * r1, nxt.y + nxt.ny * side * r1);
          ctx.closePath();
          ctx.fill();
        });
      }
    }

    drawBarriers(ctx) {
      const cfg = this.track.config;
      const samples = this.track.samples;
      const m = samples.length;
      const r = cfg.barrierOffset;

      [-1, 1].forEach((side) => {
        for (let i = 0; i < m; i++) {
          const a = samples[i];
          const b = samples[(i + 1) % m];
          ctx.strokeStyle = (Math.floor(i / 2) % 2 === 0)
            ? '#f8fafc'
            : ((this.track.theme && this.track.theme.barrierAlt) || '#109339');
          ctx.lineWidth = 10;
          ctx.beginPath();
          ctx.moveTo(a.x + a.nx * side * r, a.y + a.ny * side * r);
          ctx.lineTo(b.x + b.nx * side * r, b.y + b.ny * side * r);
          ctx.stroke();

          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(a.x + a.nx * side * (r + 5), a.y + a.ny * side * (r + 5));
          ctx.lineTo(b.x + b.nx * side * (r + 5), b.y + b.ny * side * (r + 5));
          ctx.stroke();
        }
      });
    }

    drawStartFinishAndPits(ctx) {
      const fl = this.track.finishLine;
      const halfW = this.track.config.asphaltHalfWidth;

      // Línea de meta ajedrezada
      ctx.save();
      ctx.translate(fl.x, fl.y);
      ctx.rotate(fl.angle);
      const rows = 2;
      const cols = 12;
      const cellW = 10;
      const cellH = (halfW * 2) / cols;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          ctx.fillStyle = (r + c) % 2 === 0 ? '#ffffff' : '#0f172a';
          ctx.fillRect(-rows * cellW * 0.5 + r * cellW, -halfW + c * cellH, cellW, cellH);
        }
      }

      // Pórtico aéreo CRT sobre la meta
      ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
      ctx.fillRect(-16, -halfW - 18, 32, halfW * 2 + 36);
      ctx.fillStyle = '#109339';
      ctx.fillRect(-16, -halfW - 18, 5, halfW * 2 + 36);
      ctx.fillRect(11, -halfW - 18, 5, halfW * 2 + 36);

      ctx.save();
      ctx.rotate(-Math.PI / 2);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 14px Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('CÓRDOBA RACING TEAM · META', 0, 0);
      ctx.restore();
      ctx.restore();

      // Marcas de parrilla para las 3 posiciones
      [0, 1, 2].forEach((slotIdx) => {
        const slot = this.track.getGridSlot(slotIdx);
        ctx.save();
        ctx.translate(slot.x, slot.y);
        ctx.rotate(slot.angle);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.78)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(22, -16);
        ctx.lineTo(30, -16);
        ctx.lineTo(30, 16);
        ctx.lineTo(22, 16);
        ctx.stroke();
        ctx.restore();
      });

      // Zona visual de boxes CRT fuera de pista junto a la recta principal
      const pitPt = this.track.sampleAtS(this.track.totalLength * 0.03);
      ctx.save();
      ctx.translate(pitPt.x + pitPt.nx * -230, pitPt.y + pitPt.ny * -230);
      ctx.rotate(pitPt.angle);
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(-180, -35, 360, 70);
      ctx.fillStyle = '#109339';
      ctx.fillRect(-180, 26, 360, 9);
      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 18px Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('BOXES CÓRDOBA RACING TEAM · FORMULA STUDENT UCO', 0, 4);
      ctx.restore();
    }

    drawBanners(ctx) {
      this.track.banners.forEach((b) => {
        ctx.save();
        ctx.translate(b.x, b.y);
        ctx.rotate(b.angle);
        ctx.fillStyle = b.accent;
        ctx.fillRect(-105, -14, 210, 28);
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.strokeRect(-105, -14, 210, 28);
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 13px Arial, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(b.label, 0, 0);
        ctx.restore();
      });
    }

    renderViewport(ctx, viewW, viewH, camera, car, ghostPose) {
      ctx.save();
      ctx.fillStyle = (this.track.theme && this.track.theme.grassBand) || '#4c6635';
      ctx.fillRect(0, 0, viewW, viewH);

      ctx.translate(viewW * 0.5, viewH * 0.5);
      ctx.scale(camera.zoom, camera.zoom);
      ctx.translate(-camera.x, -camera.y);

      // Circuito pre-renderizado
      if (this.trackCache) {
        ctx.drawImage(
          this.trackCache,
          0,
          0,
          this.track.config.worldWidth,
          this.track.config.worldHeight
        );
      }

      // Marcas de neumático
      if (this.skidMarks.length > 0) {
        for (let i = 0; i < this.skidMarks.length; i++) {
          const sk = this.skidMarks[i];
          ctx.fillStyle = sk.color;
          ctx.fillRect(sk.x - 2, sk.y - 2, 4, 4);
        }
      }

      // Partículas ligeras
      if (this.particles.length > 0) {
        for (let i = 0; i < this.particles.length; i++) {
          const p = this.particles[i];
          ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      }

      // Estela ligera (efecto visual opcional)
      if (this.lightTrails.length > 0 && this.qualityMode !== 'low') {
        for (let i = 0; i < this.lightTrails.length; i++) {
          const tr = this.lightTrails[i];
          const alpha = Math.max(0, tr.life / tr.maxLife);
          ctx.globalAlpha = alpha * 0.42;
          ctx.fillStyle = tr.color;
          ctx.beginPath();
          ctx.arc(tr.x, tr.y, 4 + alpha * 5, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      }

      // Destello breve al cruzar meta (efecto visual opcional)
      if (this.finishFlashes.length > 0 && this.qualityMode !== 'low') {
        for (let i = 0; i < this.finishFlashes.length; i++) {
          const fl = this.finishFlashes[i];
          const prog = 1 - Math.max(0, fl.life / fl.maxLife);
          ctx.globalAlpha = (1 - prog) * 0.65;
          ctx.strokeStyle = fl.color;
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.arc(fl.x, fl.y, 24 + prog * 68, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }

      // Fantasma personal en la segunda vuelta oficial
      if (ghostPose) {
        this.spriteBank.drawCar(ctx, ghostPose.x, ghostPose.y, ghostPose.angle, car.color, {
          customization: car.customization || null,
          ghost: true,
          shadow: false,
          qualityMode: this.qualityMode
        });
      }

      // Monoplaza del jugador
      this.spriteBank.drawCar(ctx, car.x, car.y, car.angle, car.color, {
        customization: car.customization || null,
        ghost: false,
        shadow: this.qualityMode !== 'low',
        steerInput: car.steerInput,
        braking: car.braking,
        qualityMode: this.qualityMode
      });

      ctx.restore();

      // Líneas sutiles de sensación de velocidad en alta velocidad
      if (this.qualityMode !== 'low' && car.speed > 360) {
        const intensity = Math.min(1, (car.speed - 360) / 160);
        ctx.save();
        ctx.strokeStyle = `rgba(255, 255, 255, ${0.14 * intensity})`;
        ctx.lineWidth = 1.5;
        const count = this.qualityMode === 'medium' ? 4 : 8;
        const t = (performance.now() * 0.008) % 1;
        for (let i = 0; i < count; i++) {
          const angle = (i / count) * Math.PI * 2 + 0.35;
          const r1 = Math.min(viewW, viewH) * (0.34 + 0.14 * ((t + i * 0.17) % 1));
          const r2 = r1 + 26 * intensity;
          ctx.beginPath();
          ctx.moveTo(viewW * 0.5 + Math.cos(angle) * r1, viewH * 0.5 + Math.sin(angle) * r1);
          ctx.lineTo(viewW * 0.5 + Math.cos(angle) * r2, viewH * 0.5 + Math.sin(angle) * r2);
          ctx.stroke();
        }
        ctx.restore();
      }
    }
  }

  CRT.TrackRenderer = TrackRenderer;
})(typeof window !== 'undefined' ? window : globalThis);
