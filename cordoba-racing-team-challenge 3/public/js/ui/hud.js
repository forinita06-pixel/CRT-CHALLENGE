(function (global) {
  'use strict';

  const CRT = (global.CRT = global.CRT || {});

  const COLOR_LABELS = {
    green: 'Verde CRT',
    blue: 'Azul',
    red: 'Rojo'
  };

  const COLOR_HEX = {
    green: '#109339',
    blue: '#1d6fe8',
    red: '#dc2626'
  };

  class RaceHud {
    constructor(doc) {
      this.doc = doc;
      this.elCircuitLabel = doc.getElementById('hud-circuit-label');
      this.elLapLabel = doc.getElementById('hud-lap-label');
      this.elCurrentTime = doc.getElementById('hud-current-time');
      this.elBestTime = doc.getElementById('hud-best-time');
      this.elPosition = doc.getElementById('hud-position');
      this.elStandings = doc.getElementById('hud-standings-list');
      this.elNotice = doc.getElementById('hud-notice');
      this.elUnstable = doc.getElementById('hud-unstable');
      this.elGraceTimer = doc.getElementById('hud-grace-timer');
      this.elSpeed = doc.getElementById('hud-speed');
    }

    update(session, car, roomSnapshot, mySlotIndex, unstableConnection, nowMs) {
      if (this.elCircuitLabel && roomSnapshot) {
        const cName = roomSnapshot.circuitShortName || roomSnapshot.circuitName || 'Montmeló';
        if (roomSnapshot.mode === 'championship' && roomSnapshot.championship) {
          this.elCircuitLabel.textContent = `${cName} · ${roomSnapshot.championship.roundIndex}/${roomSnapshot.championship.totalRounds}`;
        } else {
          this.elCircuitLabel.textContent = cName;
        }
      }
      if (this.elLapLabel) {
        this.elLapLabel.textContent = session.getCurrentLapLabel();
      }
      if (this.elCurrentTime) {
        const showTime = session.phase === 'lap1' || session.phase === 'lap2' || session.phase === 'practice';
        this.elCurrentTime.textContent = showTime ? CRT.formatLapMs(session.currentLapMs) : '0:00.000';
      }
      if (this.elBestTime) {
        this.elBestTime.textContent = session.bestLapMs !== null
          ? CRT.formatLapMs(session.bestLapMs)
          : 'Sin tiempo';
      }
      if (this.elSpeed) {
        const kmh = Math.round((car.speed / 470) * 145);
        this.elSpeed.textContent = `${kmh} km/h`;
      }

      if (roomSnapshot && Array.isArray(roomSnapshot.standings)) {
        const me = roomSnapshot.standings.find((p) => p.slotIndex === mySlotIndex);
        if (this.elPosition) {
          this.elPosition.textContent = me ? `${me.position}.º` : '1.º';
        }
        this.renderStandings(roomSnapshot.standings, mySlotIndex);

        if (this.elGraceTimer) {
          if (roomSnapshot.finishGraceRemainingMs !== null && roomSnapshot.finishGraceRemainingMs !== undefined) {
            const secs = Math.ceil(roomSnapshot.finishGraceRemainingMs / 1000);
            this.elGraceTimer.textContent = `Cierre de sesión en ${secs} s`;
            this.elGraceTimer.classList.remove('hidden');
          } else {
            this.elGraceTimer.classList.add('hidden');
          }
        }
      }

      if (this.elUnstable) {
        this.elUnstable.classList.toggle('hidden', !unstableConnection);
      }

      if (this.elNotice) {
        const notice = session.getActiveNotice(nowMs);
        if (notice) {
          this.elNotice.textContent = notice.text;
          this.elNotice.className = `hud-notice is-${notice.kind}`;
        } else if (session.lapInvalid && (session.phase === 'lap1' || session.phase === 'lap2')) {
          this.elNotice.textContent = '¡Vuelta invalidada!';
          this.elNotice.className = 'hud-notice is-error';
        } else {
          this.elNotice.className = 'hud-notice hidden';
        }
      }
    }

    renderStandings(standings, mySlotIndex) {
      if (!this.elStandings) return;
      this.elStandings.innerHTML = standings.map((entry) => {
        const isMe = entry.slotIndex === mySlotIndex;
        const colorHex = CRT.resolveColorHex ? CRT.resolveColorHex(entry.bodyColor || entry.color) : (COLOR_HEX[entry.color] || '#109339');
        const dorsalHtml = entry.carNumber ? `<span class="dorsal-badge">#${entry.carNumber}</span>` : '';
        const timeText = entry.bestLapMs !== null && entry.bestLapMs !== undefined
          ? CRT.formatLapMs(entry.bestLapMs)
          : 'Sin tiempo';
        const safeName = CRT.Validation.escapeHtml(entry.nickname);
        const offlineBadge = entry.connected === false ? ' <span class="badge-offline">(desconectado)</span>' : '';
        return `
          <div class="hud-standing-row ${isMe ? 'is-me' : ''}">
            <span class="st-pos">${entry.position}.º</span>
            <span class="st-dot" style="background:${colorHex}"></span>
            <span class="st-name">${dorsalHtml}${safeName}${offlineBadge}</span>
            <span class="st-time">${timeText}</span>
          </div>
        `;
      }).join('');
    }
  }

  class ConfettiBurst {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas ? canvas.getContext('2d') : null;
      this.pieces = [];
      this.rafId = null;
      this.endTime = 0;
    }

    start(durationMs = 3600) {
      if (!this.canvas || !this.ctx) return;
      this.stop();
      this.resize();
      const colors = ['#109339', '#1d6fe8', '#dc2626', '#facc15', '#ffffff'];
      this.pieces = [];
      const w = this.canvas.width;
      for (let i = 0; i < 85; i++) {
        this.pieces.push({
          x: Math.random() * w,
          y: -20 - Math.random() * 180,
          vx: (Math.random() - 0.5) * 140,
          vy: 140 + Math.random() * 210,
          rot: Math.random() * Math.PI * 2,
          vrot: (Math.random() - 0.5) * 8,
          w: 6 + Math.random() * 6,
          h: 4 + Math.random() * 4,
          color: colors[i % colors.length]
        });
      }
      this.endTime = performance.now() + durationMs;
      let last = performance.now();
      const loop = (now) => {
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        for (let i = 0; i < this.pieces.length; i++) {
          const p = this.pieces[i];
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.rot += p.vrot * dt;
          this.ctx.save();
          this.ctx.translate(p.x, p.y);
          this.ctx.rotate(p.rot);
          this.ctx.fillStyle = p.color;
          this.ctx.fillRect(-p.w * 0.5, -p.h * 0.5, p.w, p.h);
          this.ctx.restore();
        }
        if (now < this.endTime) {
          this.rafId = global.requestAnimationFrame(loop);
        } else {
          this.stop();
        }
      };
      this.rafId = global.requestAnimationFrame(loop);
    }

    resize() {
      if (!this.canvas) return;
      this.canvas.width = global.innerWidth;
      this.canvas.height = global.innerHeight;
    }

    stop() {
      if (this.rafId) {
        global.cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      if (this.ctx && this.canvas) {
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      }
      this.pieces = [];
    }
  }

  CRT.COLOR_LABELS = COLOR_LABELS;
  CRT.COLOR_HEX = COLOR_HEX;
  CRT.RaceHud = RaceHud;
  CRT.ConfettiBurst = ConfettiBurst;
})(typeof window !== 'undefined' ? window : globalThis);
