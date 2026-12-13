(function (global) {
  'use strict';

  const CRT = (global.CRT = global.CRT || {});

  const DEFAULT_BINDINGS = [
    {
      slot: 0,
      color: 'green',
      label: 'Jugador Verde',
      accelerate: 'KeyW',
      brake: 'KeyS',
      left: 'KeyA',
      right: 'KeyD'
    },
    {
      slot: 1,
      color: 'blue',
      label: 'Jugador Azul',
      accelerate: 'ArrowUp',
      brake: 'ArrowDown',
      left: 'ArrowLeft',
      right: 'ArrowRight'
    },
    {
      slot: 2,
      color: 'red',
      label: 'Jugador Rojo',
      accelerate: 'KeyI',
      brake: 'KeyK',
      left: 'KeyJ',
      right: 'KeyL'
    }
  ];

  const ACTION_NAMES = {
    accelerate: 'Acelerar',
    brake: 'Frenar',
    left: 'Izquierda',
    right: 'Derecha'
  };

  function formatKeyCode(code) {
    if (!code) return '—';
    if (code.startsWith('Key')) return code.slice(3);
    if (code.startsWith('Digit')) return code.slice(5);
    const map = {
      ArrowUp: '↑',
      ArrowDown: '↓',
      ArrowLeft: '←',
      ArrowRight: '→',
      Space: 'Espacio',
      ShiftLeft: 'Shift Izq',
      ShiftRight: 'Shift Der',
      Enter: 'Intro'
    };
    return map[code] || code;
  }

  class LocalModeController {
    constructor(deps) {
      this.doc = deps.doc;
      this.track = deps.track;
      this.spriteBank = deps.spriteBank;
      this.renderer = deps.renderer;
      this.input = deps.input;
      this.sound = deps.sound;
      this.confetti = deps.confetti;
      this.garage = deps.garage;
      this.onExitToHome = deps.onExitToHome;

      this.bindings = JSON.parse(JSON.stringify(DEFAULT_BINDINGS));
      this.localCustomizations = [
        CRT.defaultCustomization(0),
        CRT.defaultCustomization(1),
        CRT.defaultCustomization(2)
      ];
      this.waitingForRebind = null; // { slot, action }
      this.maxSimultaneousSeen = 0;

      this.localModeType = 'single'; // single | championship
      this.localCircuitId = 'montmelo';
      this.championshipOrder = ['montmelo', 'redbullring', 'monaco', 'spa'];
      this.championshipIndex = 0;
      this.championshipPoints = [0, 0, 0];
      this.championshipWins = [0, 0, 0];

      this.running = false;
      this.rafId = null;
      this.countdownTimer = null;
      this.countdownValue = 0;
      this.finishGraceDeadlineMs = null;
      this.players = [];
      this.lastFrameTime = 0;
      this.accumulator = 0;

      this.screenSetup = this.doc.getElementById('screen-local-setup');
      this.screenRace = this.doc.getElementById('screen-local-race');
      this.screenPodium = this.doc.getElementById('screen-local-podium');
      this.elResWarning = this.doc.getElementById('local-resolution-warning');
      this.elKeyGrid = this.doc.getElementById('local-key-tester-grid');
      this.elSimulInfo = this.doc.getElementById('local-simul-info');
      this.elRebindHint = this.doc.getElementById('local-rebind-hint');
      this.elStartBtn = this.doc.getElementById('btn-local-start-race');
      this.elCountdownOverlay = this.doc.getElementById('local-countdown-overlay');
      this.elGraceBanner = this.doc.getElementById('local-grace-banner');

      this.bindSetupEvents();
      this.unsubscribeKeys = this.input.subscribeKeys((evType, ev) => {
        this.onKeyEvent(evType, ev);
      });
    }

    bindSetupEvents() {
      const resetBtn = this.doc.getElementById('btn-local-reset-keys');
      if (resetBtn) {
        resetBtn.addEventListener('click', () => {
          this.bindings = JSON.parse(JSON.stringify(DEFAULT_BINDINGS));
          this.waitingForRebind = null;
          this.maxSimultaneousSeen = 0;
          this.renderKeyGrid();
        });
      }

      const modeSelect = this.doc.getElementById('local-mode-select');
      const circuitSelect = this.doc.getElementById('local-circuit-select');
      const circuitWrap = this.doc.getElementById('local-circuit-select-wrap');
      if (modeSelect) {
        modeSelect.addEventListener('change', () => {
          this.localModeType = modeSelect.value === 'championship' ? 'championship' : 'single';
          if (circuitWrap) {
            circuitWrap.classList.toggle('hidden', this.localModeType === 'championship');
          }
        });
      }
      if (circuitSelect) {
        circuitSelect.addEventListener('change', () => {
          this.localCircuitId = circuitSelect.value || 'montmelo';
        });
      }

      if (this.elStartBtn) {
        this.elStartBtn.addEventListener('click', () => {
          this.championshipIndex = 0;
          this.championshipPoints = [0, 0, 0];
          this.championshipWins = [0, 0, 0];
          this.startLocalMatch();
        });
      }

      const nextRaceBtn = this.doc.getElementById('btn-local-next-race');
      if (nextRaceBtn) {
        nextRaceBtn.addEventListener('click', () => {
          this.confetti.stop();
          this.sound.stopMenuMusic();
          this.championshipIndex++;
          this.startLocalMatch();
        });
      }

      const changeSetupBtn = this.doc.getElementById('btn-local-change-setup');
      if (changeSetupBtn) {
        changeSetupBtn.addEventListener('click', () => {
          this.confetti.stop();
          this.showOnlyLocalScreen(this.screenSetup);
          this.openSetup();
        });
      }

      const backBtn = this.doc.getElementById('btn-local-back-home');
      if (backBtn) {
        backBtn.addEventListener('click', () => {
          this.resetLocalCustomizations();
          this.stop();
          this.onExitToHome();
        });
      }

      const exitRaceBtn = this.doc.getElementById('btn-local-exit-race');
      if (exitRaceBtn) {
        exitRaceBtn.addEventListener('click', () => {
          this.resetLocalCustomizations();
          this.stop();
          this.onExitToHome();
        });
      }

      const rematchBtn = this.doc.getElementById('btn-local-rematch');
      if (rematchBtn) {
        rematchBtn.addEventListener('click', () => {
          this.confetti.stop();
          this.sound.stopMenuMusic();
          if (this.localModeType === 'championship' && this.championshipIndex >= this.championshipOrder.length - 1) {
            this.championshipIndex = 0;
            this.championshipPoints = [0, 0, 0];
            this.championshipWins = [0, 0, 0];
          }
          this.startLocalMatch();
        });
      }

      const podiumHomeBtn = this.doc.getElementById('btn-local-podium-home');
      if (podiumHomeBtn) {
        podiumHomeBtn.addEventListener('click', () => {
          this.resetLocalCustomizations();
          this.stop();
          this.onExitToHome();
        });
      }
    }

    resetLocalCustomizations() {
      this.localCustomizations = [
        CRT.defaultCustomization(0),
        CRT.defaultCustomization(1),
        CRT.defaultCustomization(2)
      ];
    }

    openSetup() {
      this.stop();
      this.waitingForRebind = null;
      this.maxSimultaneousSeen = 0;
      this.checkResolutionWarning();
      this.renderKeyGrid();
      this.input.setCaptureKeyboard(true);
      this.sound.startMenuMusic();
    }

    checkResolutionWarning() {
      if (!this.elResWarning) return true;
      const tooNarrow = global.innerWidth < 980 || global.innerHeight < 500;
      this.elResWarning.classList.toggle('hidden', !tooNarrow);
      if (this.elStartBtn) {
        this.elStartBtn.disabled = tooNarrow;
      }
      return !tooNarrow;
    }

    onKeyEvent(evType, ev) {
      if (!this.screenSetup || this.screenSetup.classList.contains('hidden')) {
        return;
      }

      if (evType === 'down' && this.waitingForRebind) {
        ev.preventDefault();
        const code = ev.code;
        if (code === 'Escape') {
          this.waitingForRebind = null;
          this.renderKeyGrid();
          return;
        }
        // Evitar conflicto duplicado entre los 3 jugadores
        for (const b of this.bindings) {
          ['accelerate', 'brake', 'left', 'right'].forEach((act) => {
            if (b[act] === code && !(b.slot === this.waitingForRebind.slot && act === this.waitingForRebind.action)) {
              // Intercambiar tecla con la anterior para no dejar huecos vacíos
              b[act] = this.bindings[this.waitingForRebind.slot][this.waitingForRebind.action];
            }
          });
        }
        this.bindings[this.waitingForRebind.slot][this.waitingForRebind.action] = code;
        this.waitingForRebind = null;
        this.renderKeyGrid();
        return;
      }

      this.updateLiveTesterHighlights();
    }

    renderKeyGrid() {
      if (!this.elKeyGrid) return;
      this.elKeyGrid.innerHTML = this.bindings.map((b) => {
        const custom = this.localCustomizations[b.slot] || CRT.defaultCustomization(b.slot);
        const colorHex = CRT.resolveColorHex(custom.bodyColor);
        const rows = ['accelerate', 'brake', 'left', 'right'].map((action) => {
          const isWaiting = this.waitingForRebind &&
            this.waitingForRebind.slot === b.slot &&
            this.waitingForRebind.action === action;
          const code = b[action];
          const pressed = this.input.isCodeDown(code);
          return `
            <div class="local-key-row">
              <span>${ACTION_NAMES[action]}</span>
              <span class="key-cap ${pressed ? 'is-down' : ''}" data-key-code="${code}">
                ${formatKeyCode(code)}
              </span>
              <button type="button" class="btn btn-mini ${isWaiting ? 'btn-accent' : 'btn-ghost'}"
                data-rebind-slot="${b.slot}" data-rebind-action="${action}">
                ${isWaiting ? 'Pulsa tecla...' : 'Reasignar'}
              </button>
            </div>
          `;
        }).join('');

        return `
          <div class="local-key-card" style="border-top: 4px solid ${colorHex}">
            <h3>${b.label}</h3>
            <div class="local-card-custom-row">
              <span><span class="st-dot" style="background:${colorHex}"></span> <span class="dorsal-badge">#${custom.number}</span></span>
              <button type="button" class="btn btn-mini btn-accent" data-local-customize-slot="${b.slot}">Personalizar coche</button>
            </div>
            ${rows}
          </div>
        `;
      }).join('');

      if (this.elRebindHint) {
        this.elRebindHint.textContent = this.waitingForRebind
          ? 'Pulsa ahora la nueva tecla deseada (o Esc para cancelar).'
          : 'Pulsa varias teclas de los tres jugadores a la vez para comprobar que el teclado no las bloquea.';
      }

      this.elKeyGrid.querySelectorAll('[data-rebind-slot]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const slot = Number(btn.getAttribute('data-rebind-slot'));
          const action = btn.getAttribute('data-rebind-action');
          this.waitingForRebind = { slot, action };
          this.renderKeyGrid();
        });
      });

      this.elKeyGrid.querySelectorAll('[data-local-customize-slot]').forEach((btn) => {
        btn.addEventListener('click', () => {
          if (!this.garage) return;
          const slot = Number(btn.getAttribute('data-local-customize-slot'));
          const others = this.localCustomizations.filter((_c, idx) => idx !== slot);
          this.garage.open({
            title: `Personalizar coche · ${this.bindings[slot].label}`,
            initial: this.localCustomizations[slot],
            otherCustomizations: others,
            onConfirm: (nextCustom) => {
              this.localCustomizations[slot] = nextCustom;
              this.renderKeyGrid();
            }
          });
        });
      });

      this.updateLiveTesterHighlights();
    }

    updateLiveTesterHighlights() {
      if (!this.elKeyGrid) return;
      let activeCount = 0;
      const caps = this.elKeyGrid.querySelectorAll('[data-key-code]');
      caps.forEach((cap) => {
        const code = cap.getAttribute('data-key-code');
        const down = this.input.isCodeDown(code);
        cap.classList.toggle('is-down', down);
        if (down) activeCount++;
      });

      if (activeCount > this.maxSimultaneousSeen) {
        this.maxSimultaneousSeen = activeCount;
      }

      if (this.elSimulInfo) {
        const msg = activeCount >= 6
          ? `Excelente: ${activeCount} teclas simultáneas detectadas sin bloqueo.`
          : `Teclas de juego pulsadas ahora: ${activeCount} (máximo detectado: ${this.maxSimultaneousSeen}). Prueba W + ↑ + I y giros a la vez.`;
        this.elSimulInfo.textContent = msg;
      }
    }

    showOnlyLocalScreen(target) {
      [this.screenSetup, this.screenRace, this.screenPodium].forEach((el) => {
        if (el) el.classList.add('hidden');
      });
      if (target) target.classList.remove('hidden');
    }

    startLocalMatch() {
      if (!this.checkResolutionWarning()) return;

      this.stop();
      this.sound.stopMenuMusic();
      this.showOnlyLocalScreen(this.screenRace);
      this.input.setCaptureKeyboard(true);

      const activeCircuitId = this.localModeType === 'championship'
        ? this.championshipOrder[this.championshipIndex] || 'montmelo'
        : this.localCircuitId;
      this.track = new CRT.Track(activeCircuitId);
      this.renderer.setTrack(this.track);
      this.renderer.clearDynamicEffects();

      const titleEl = this.doc.getElementById('local-race-title');
      if (titleEl) {
        titleEl.textContent = this.localModeType === 'championship'
          ? `Modo local · Campeonato (${this.championshipIndex + 1}/4 · ${this.track.circuit.shortName})`
          : `Modo local · ${this.track.circuit.name}`;
      }

      this.finishGraceDeadlineMs = null;
      if (this.elGraceBanner) this.elGraceBanner.classList.add('hidden');

      this.players = this.bindings.map((b, idx) => {
        const custom = this.localCustomizations[idx] || CRT.defaultCustomization(idx);
        const car = new CRT.CarPhysics(this.track, b.color, idx);
        car.customization = custom;
        const camera = new CRT.Camera2D();
        camera.snapTo(car);
        const session = new CRT.RaceSession(this.track, car, {
          onEvent: (ev) => this.handlePlayerEvent(idx, ev)
        });
        const canvas = this.doc.getElementById(`local-canvas-${idx}`);
        const colHead = canvas && canvas.parentElement ? canvas.parentElement.querySelector('.local-col-head') : null;
        if (colHead) {
          colHead.innerHTML = `<span class="st-dot" style="background:${CRT.resolveColorHex(custom.bodyColor)}"></span> <span class="dorsal-badge">#${custom.number}</span> ${b.label.replace('Jugador ', '')}`;
        }
        return {
          slot: idx,
          nickname: b.label,
          color: custom.bodyColor,
          carNumber: custom.number,
          customization: custom,
          binding: b,
          car,
          camera,
          session,
          canvas,
          ctx: canvas ? canvas.getContext('2d') : null,
          lapEl: this.doc.getElementById(`local-lap-${idx}`),
          timerEl: this.doc.getElementById(`local-timer-${idx}`),
          bestEl: this.doc.getElementById(`local-best-${idx}`),
          noticeEl: this.doc.getElementById(`local-notice-${idx}`),
          bestRecordedAtMs: null
        };
      });

      this.resizeCanvases();
      this.renderAllColumns(performance.now());
      this.runCountdown();
    }

    handlePlayerEvent(slotIdx, ev) {
      const p = this.players[slotIdx];
      if (!p) return;

      if (ev.type === 'finish_practice' || (ev.type === 'finish_lap' && ev.valid)) {
        this.sound.playLapCross();
        if (p.customization && p.customization.effect === 'finish_flash') {
          this.renderer.triggerFinishFlash(p.car.x, p.car.y, CRT.resolveColorHex(p.customization.bodyColor));
        }
      } else if (ev.type === 'lap_invalid') {
        this.sound.playInvalidLap();
      }

      if (ev.type === 'finish_lap' && ev.valid && p.bestRecordedAtMs === null) {
        p.bestRecordedAtMs = performance.now();
      } else if (ev.type === 'finish_lap' && ev.valid && p.session.bestLapMs === ev.lapMs) {
        p.bestRecordedAtMs = performance.now();
      }

      if (ev.type === 'finish_lap' && ev.lapNumber === 2) {
        this.sound.playRaceFinish();
        if (this.finishGraceDeadlineMs === null) {
          this.finishGraceDeadlineMs = performance.now() + 60000;
        }
        if (this.players.every((pl) => pl.session.phase === 'finished')) {
          this.finishLocalMatch();
        }
      }
    }

    runCountdown() {
      let step = 3;
      const showStep = (label, isGo) => {
        if (this.elCountdownOverlay) {
          this.elCountdownOverlay.textContent = label;
          this.elCountdownOverlay.classList.remove('hidden');
        }
        this.sound.playCountdown(isGo);
      };

      showStep('3', false);
      this.countdownTimer = global.setInterval(() => {
        step--;
        if (step > 0) {
          showStep(String(step), false);
        } else if (step === 0) {
          showStep('¡YA!', true);
          const now = performance.now();
          this.players.forEach((p) => p.session.startPractice(now));
          this.startLoop();
          global.setTimeout(() => {
            if (this.elCountdownOverlay) {
              this.elCountdownOverlay.classList.add('hidden');
            }
          }, 700);
          global.clearInterval(this.countdownTimer);
          this.countdownTimer = null;
        }
      }, 1000);
    }

    startLoop() {
      this.running = true;
      this.lastFrameTime = performance.now();
      this.accumulator = 0;

      const tick = (now) => {
        if (!this.running) return;
        if (this.doc.hidden) {
          this.lastFrameTime = now;
          this.rafId = global.requestAnimationFrame(tick);
          return;
        }

        const frameDt = Math.min(0.08, (now - this.lastFrameTime) / 1000);
        this.lastFrameTime = now;
        this.accumulator += frameDt;

        const fixedDt = CRT.PHYSICS_CONFIG.fixedDt;
        while (this.accumulator >= fixedDt) {
          this.players.forEach((p) => {
            const input = this.input.getMappedInput(p.binding);
            const allowDrive = p.session.isDrivingAllowed();
            const res = p.car.step(input, fixedDt, allowDrive);
            p.session.updateAfterPhysicsStep(res, now);
            this.renderer.addEffectsFromCar(p.car, fixedDt);
          });
          this.renderer.updateParticles(fixedDt);
          this.accumulator -= fixedDt;
        }

        this.players.forEach((p) => {
          if (p.canvas) {
            p.camera.update(p.car, p.canvas.width, p.canvas.height, frameDt);
          }
        });

        if (this.finishGraceDeadlineMs !== null) {
          const remMs = Math.max(0, this.finishGraceDeadlineMs - now);
          if (this.elGraceBanner) {
            this.elGraceBanner.textContent = `Cierre de carrera en ${Math.ceil(remMs / 1000)} s`;
            this.elGraceBanner.classList.remove('hidden');
          }
          if (remMs <= 0) {
            this.finishLocalMatch();
            return;
          }
        }

        this.renderAllColumns(now);
        this.rafId = global.requestAnimationFrame(tick);
      };

      this.rafId = global.requestAnimationFrame(tick);
    }

    resizeCanvases() {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      this.players.forEach((p) => {
        if (!p.canvas) return;
        const rect = p.canvas.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          p.canvas.width = Math.round(rect.width * dpr);
          p.canvas.height = Math.round(rect.height * dpr);
        }
      });
    }

    renderAllColumns(nowMs) {
      this.players.forEach((p) => {
        if (p.ctx && p.canvas && p.canvas.width > 0) {
          this.renderer.renderViewport(
            p.ctx,
            p.canvas.width,
            p.canvas.height,
            p.camera,
            p.car,
            p.session.getGhostPose()
          );
        }

        if (p.lapEl) p.lapEl.textContent = p.session.getCurrentLapLabel();
        if (p.timerEl) {
          p.timerEl.textContent = p.session.isDrivingAllowed()
            ? CRT.formatLapMs(p.session.currentLapMs)
            : (p.session.phase === 'finished' ? 'Meta' : '0:00.000');
        }
        if (p.bestEl) {
          p.bestEl.textContent = p.session.bestLapMs !== null
            ? CRT.formatLapMs(p.session.bestLapMs)
            : 'Sin tiempo';
        }
        if (p.noticeEl) {
          const notice = p.session.getActiveNotice(nowMs);
          if (notice) {
            p.noticeEl.textContent = notice.text;
            p.noticeEl.className = `local-col-notice is-${notice.kind}`;
          } else if (p.session.lapInvalid && (p.session.phase === 'lap1' || p.session.phase === 'lap2')) {
            p.noticeEl.textContent = '¡Vuelta invalidada!';
            p.noticeEl.className = 'local-col-notice is-error';
          } else {
            p.noticeEl.className = 'local-col-notice hidden';
          }
        }
      });
    }

    computeSortedStandings() {
      return this.players.slice().sort((a, b) => {
        const validA = [a.session.lap1Valid ? a.session.lap1Ms : null, a.session.lap2Valid ? a.session.lap2Ms : null]
          .filter((v) => v !== null).sort((x, y) => x - y);
        const validB = [b.session.lap1Valid ? b.session.lap1Ms : null, b.session.lap2Valid ? b.session.lap2Ms : null]
          .filter((v) => v !== null).sort((x, y) => x - y);

        if ((validA.length > 0) !== (validB.length > 0)) {
          return validA.length > 0 ? -1 : 1;
        }
        if (validA.length === 0 && validB.length === 0) {
          return a.slot - b.slot;
        }
        if (validA[0] !== validB[0]) return validA[0] - validB[0];
        if ((validA.length >= 2) !== (validB.length >= 2)) {
          return validA.length >= 2 ? -1 : 1;
        }
        if (validA.length >= 2 && validA[1] !== validB[1]) {
          return validA[1] - validB[1];
        }
        const tA = a.bestRecordedAtMs || 9e15;
        const tB = b.bestRecordedAtMs || 9e15;
        if (tA !== tB) return tA - tB;
        return a.slot - b.slot;
      });
    }

    finishLocalMatch() {
      this.running = false;
      if (this.rafId) {
        global.cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      this.showOnlyLocalScreen(this.screenPodium);
      this.sound.playPodiumCelebration();
      this.sound.startMenuMusic();
      this.confetti.start(3500);

      const standings = this.computeSortedStandings();
      const ptsTable = [25, 18, 15];
      const isChamp = this.localModeType === 'championship';
      const champFinished = isChamp && this.championshipIndex >= this.championshipOrder.length - 1;

      if (isChamp) {
        standings.forEach((p, idx) => {
          this.championshipPoints[p.slot] += ptsTable[idx] || 0;
          if (idx === 0) this.championshipWins[p.slot] += 1;
        });
      }

      const titleEl = this.doc.getElementById('local-podium-title');
      if (titleEl) {
        titleEl.textContent = champFinished ? 'Podio final del campeonato local' : 'Podio local';
      }
      const subEl = this.doc.getElementById('local-podium-subtitle');
      if (subEl) {
        subEl.textContent = isChamp
          ? `Carrera ${this.championshipIndex + 1}/${this.championshipOrder.length} · ${this.track.circuit.name}`
          : this.track.circuit.name;
      }

      const list = this.doc.getElementById('local-podium-list');
      if (list) {
        list.innerHTML = standings.map((p, idx) => {
          const isWinner = idx === 0 && p.session.bestLapMs !== null;
          const colorHex = CRT.resolveColorHex(p.color);
          const ptsBadge = isChamp ? `<span class="podium-pts">+${ptsTable[idx] || 0} pts</span>` : '';
          const dorsal = p.carNumber ? `<span class="dorsal-badge">#${p.carNumber}</span>` : '';
          return `
            <div class="podium-card ${isWinner ? 'is-winner' : ''}">
              <div class="podium-rank">${idx + 1}.º</div>
              <span class="st-dot" style="background:${colorHex}"></span>
              <div class="podium-name">${dorsal}${p.nickname}${ptsBadge}</div>
              <div class="podium-time">${CRT.formatLapMs(p.session.bestLapMs)}</div>
            </div>
          `;
        }).join('');
      }

      const changeSetupBtn = this.doc.getElementById('btn-local-change-setup');
      if (changeSetupBtn) {
        // Durante rondas intermedias del campeonato local se mantiene la personalización fija
        const lockedByChamp = isChamp && !champFinished;
        changeSetupBtn.classList.toggle('hidden', lockedByChamp);
      }

      const champBox = this.doc.getElementById('local-championship-box');
      const champList = this.doc.getElementById('local-championship-standings');
      const champHead = this.doc.getElementById('local-championship-heading');
      const nextBtn = this.doc.getElementById('btn-local-next-race');
      const rematchBtn = this.doc.getElementById('btn-local-rematch');

      if (champBox && champList) {
        champBox.classList.toggle('hidden', !isChamp);
        if (isChamp) {
          if (champHead) {
            champHead.textContent = champFinished
              ? 'Clasificación general final del campeonato'
              : 'Clasificación general acumulada';
          }
          const champOrder = this.bindings.map((b, idx) => {
            const cust = this.localCustomizations[idx] || CRT.defaultCustomization(idx);
            return {
              slot: idx,
              label: b.label,
              color: cust.bodyColor,
              carNumber: cust.number,
              points: this.championshipPoints[idx],
              wins: this.championshipWins[idx]
            };
          }).sort((a, b) => (b.points - a.points) || (b.wins - a.wins) || (a.slot - b.slot));

          champList.innerHTML = champOrder.map((c, idx) => `
            <div class="podium-card ${idx === 0 ? 'is-winner' : ''}">
              <div class="podium-rank">${idx + 1}.º</div>
              <span class="st-dot" style="background:${CRT.resolveColorHex(c.color)}"></span>
              <div class="podium-name"><span class="dorsal-badge">#${c.carNumber}</span>${c.label}${champFinished && idx === 0 ? ' · ¡Campeón!' : ''}</div>
              <div class="podium-time">${c.points} pts</div>
            </div>
          `).join('');
        }
      }

      if (nextBtn) {
        const hasNext = isChamp && !champFinished;
        nextBtn.classList.toggle('hidden', !hasNext);
        if (hasNext) {
          const nextId = this.championshipOrder[this.championshipIndex + 1];
          const nextInfo = CRT.CIRCUITS_BY_ID[nextId];
          nextBtn.textContent = `Siguiente circuito: ${nextInfo ? nextInfo.shortName : nextId}`;
        }
      }
      if (rematchBtn) {
        rematchBtn.textContent = champFinished ? 'Nuevo campeonato local' : 'Repetir circuito';
      }
    }

    stop() {
      this.running = false;
      if (this.rafId) {
        global.cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      if (this.countdownTimer) {
        global.clearInterval(this.countdownTimer);
        this.countdownTimer = null;
      }
      if (this.elCountdownOverlay) this.elCountdownOverlay.classList.add('hidden');
      this.confetti.stop();
    }
  }

  CRT.LocalModeController = LocalModeController;
})(typeof window !== 'undefined' ? window : globalThis);
