(function (global) {
  'use strict';

  const CRT = (global.CRT = global.CRT || {});

  class AppController {
    constructor() {
      this.doc = global.document;
      this.track = new CRT.Track();
      this.spriteBank = new CRT.CarSpriteBank();
      this.renderer = new CRT.TrackRenderer(this.track, this.spriteBank);
      this.sound = new CRT.SoundEngine();
      this.input = new CRT.InputManager();
      this.hud = new CRT.RaceHud(this.doc);
      this.confetti = new CRT.ConfettiBurst(this.doc.getElementById('confetti-canvas'));

      this.input.onAnyInteraction = () => {
        this.sound.unlock();
        if (this.shouldPlayMenuMusic()) {
          this.sound.startMenuMusic();
        }
      };

      this.localMode = new CRT.LocalModeController({
        doc: this.doc,
        track: this.track,
        spriteBank: this.spriteBank,
        renderer: this.renderer,
        input: this.input,
        sound: this.sound,
        confetti: this.confetti,
        onExitToHome: () => this.showHome()
      });

      this.ws = new CRT.WsClient({
        onOpen: () => this.onWsOpen(),
        onMessage: (msg) => this.onWsMessage(msg),
        onClose: () => this.onWsClose(),
        onConnectionQualityChange: (unstable) => {
          this.unstableConnection = unstable;
        }
      });

      this.currentView = 'home';
      this.myRoomCode = null;
      this.mySlotIndex = 0;
      this.myColor = 'green';
      this.myMatchId = null;
      this.roomSnapshot = null;
      this.unstableConnection = false;

      this.onlineCar = new CRT.CarPhysics(this.track, 'green', 0);
      this.onlineCamera = new CRT.Camera2D();
      this.onlineSession = null;
      this.onlineCanvas = this.doc.getElementById('race-canvas');
      this.onlineCtx = this.onlineCanvas ? this.onlineCanvas.getContext('2d') : null;
      this.raceLoopRunning = false;
      this.raceRafId = null;
      this.lobbyWaitTimer = null;
      this.pendingFormTimer = null;
      this.countdownHideTimer = null;
      this.waitDeadlineClientMs = null;
      this.graceDeadlineClientMs = null;
      this.uiCountdownInterval = global.setInterval(() => this.tickUiCountdowns(), 200);
      this.lastFrameTime = 0;
      this.accumulator = 0;
      this.slowFramesCount = 0;
      this.qualityLevel = 'high';
      this.isTouchDevice = this.detectTouchDevice();

      this.bindDom();
      this.registerServiceWorker();
      this.syncMuteButtons();
      this.enforceOrientation();
      this.fetchDailyPodiumHttp();

      if (global.location.protocol === 'http:' || global.location.protocol === 'https:') {
        this.ws.connect();
      }
    }

    detectTouchDevice() {
      return Boolean(
        (global.matchMedia && global.matchMedia('(pointer: coarse)').matches) ||
        ('ontouchstart' in global) ||
        (global.navigator && global.navigator.maxTouchPoints > 0)
      );
    }

    shouldPlayMenuMusic() {
      return this.currentView === 'home' ||
        this.currentView === 'create' ||
        this.currentView === 'join' ||
        this.currentView === 'lobby' ||
        this.currentView === 'podium' ||
        this.currentView === 'local-setup';
    }

    bindDom() {
      // Botones globales de sonido
      this.doc.querySelectorAll('[data-sound-toggle]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.sound.unlock();
          this.sound.toggleMute();
          this.syncMuteButtons();
        });
      });

      // Pantalla inicial
      this.onClick('btn-open-create', () => {
        this.clearFormError('create-error');
        this.switchView('create');
        const input = this.doc.getElementById('input-create-nick');
        if (input) input.focus();
      });

      this.onClick('btn-open-join', () => {
        this.clearFormError('join-error');
        this.switchView('join');
        const input = this.doc.getElementById('input-join-code');
        if (input) input.focus();
      });

      this.onClick('btn-open-local', () => {
        this.switchView('local-setup');
        this.localMode.openSetup();
      });

      // Volver desde crear / unirse
      this.doc.querySelectorAll('[data-back-home]').forEach((btn) => {
        btn.addEventListener('click', () => this.showHome());
      });

      // Formulario Crear sala (submit + click explícito para máxima compatibilidad iOS/iPadOS)
      const createForm = this.doc.getElementById('form-create-room');
      if (createForm) {
        createForm.addEventListener('submit', (e) => {
          e.preventDefault();
          this.submitCreateRoom();
        });
      }
      this.onClick('btn-submit-create', (e) => {
        e.preventDefault();
        this.submitCreateRoom();
      });

      // Formulario Unirse a sala (submit + click explícito para máxima compatibilidad iOS/iPadOS)
      const joinForm = this.doc.getElementById('form-join-room');
      if (joinForm) {
        joinForm.addEventListener('submit', (e) => {
          e.preventDefault();
          this.submitJoinRoom();
        });
      }
      this.onClick('btn-submit-join', (e) => {
        e.preventDefault();
        this.submitJoinRoom();
      });

      // Copiar código de sala
      this.onClick('btn-copy-code', () => {
        if (!this.myRoomCode || !global.navigator.clipboard) return;
        global.navigator.clipboard.writeText(this.myRoomCode).then(() => {
          const btn = this.doc.getElementById('btn-copy-code');
          if (btn) {
            btn.textContent = '¡Copiado!';
            global.setTimeout(() => { btn.textContent = 'Copiar código'; }, 1600);
          }
        }).catch(() => {});
      });

      this.onClick('btn-leave-lobby', () => {
        this.ws.clearSession();
        this.ws.send({ type: 'leave_room' });
        this.showHome();
      });

      // Podio: Revancha y Nueva sala
      this.onClick('btn-rematch', () => {
        this.ws.send({ type: 'request_rematch' });
        const btn = this.doc.getElementById('btn-rematch');
        if (btn) {
          btn.disabled = true;
          btn.textContent = 'Revancha solicitada...';
        }
      });

      this.onClick('btn-new-room', () => {
        this.ws.clearSession();
        this.ws.send({ type: 'request_new_room' });
      });

      this.onClick('btn-podium-home', () => {
        this.ws.clearSession();
        this.ws.send({ type: 'leave_room' });
        this.showHome();
      });

      // Ruletita / joystick direccional 360° (funciona con táctil, ratón y trackpad)
      const joyBase = this.doc.getElementById('joystick-base');
      const joyKnob = this.doc.getElementById('joystick-knob');
      this.input.bindJoystick(joyBase, joyKnob);

      // Cambio de tamaño / orientación / visibilidad
      global.addEventListener('resize', () => {
        this.enforceOrientation();
        this.resizeOnlineCanvas();
        if (this.currentView === 'local-setup') {
          this.localMode.checkResolutionWarning();
        } else if (this.currentView === 'local-race') {
          this.localMode.resizeCanvases();
        }
        this.confetti.resize();
      });

      global.addEventListener('orientationchange', () => {
        global.setTimeout(() => {
          this.enforceOrientation();
          this.resizeOnlineCanvas();
        }, 120);
      });

      this.doc.addEventListener('visibilitychange', () => {
        if (this.doc.hidden) {
          this.sound.stopMenuMusic();
        } else if (this.shouldPlayMenuMusic() && !this.sound.isMuted()) {
          this.sound.startMenuMusic();
        }
      });
    }

    onClick(id, handler) {
      const el = this.doc.getElementById(id);
      if (el) el.addEventListener('click', handler);
    }

    syncMuteButtons() {
      const muted = this.sound.isMuted();
      this.doc.querySelectorAll('[data-sound-toggle]').forEach((btn) => {
        btn.textContent = muted ? 'Sonido: Silenciado' : 'Sonido: Activado';
        btn.setAttribute('aria-pressed', muted ? 'true' : 'false');
      });
    }

    enforceOrientation() {
      const overlay = this.doc.getElementById('orientation-lock-overlay');
      if (!overlay) return;
      const isPortrait = global.innerHeight > global.innerWidth;
      const smallOrTouch = this.isTouchDevice || Math.min(global.innerWidth, global.innerHeight) < 820;
      const mustRotate = isPortrait && smallOrTouch && (
        this.currentView === 'race' ||
        this.currentView === 'lobby' ||
        this.currentView === 'provisional-podium'
      );
      overlay.classList.toggle('hidden', !mustRotate);
    }

    switchView(viewName) {
      this.currentView = viewName;
      const map = {
        home: 'screen-home',
        create: 'screen-create',
        join: 'screen-join',
        lobby: 'screen-lobby',
        race: 'screen-race',
        'provisional-podium': 'screen-provisional-podium',
        podium: 'screen-podium',
        'local-setup': 'screen-local-setup',
        'local-race': 'screen-local-race',
        'local-podium': 'screen-local-podium'
      };

      Object.values(map).forEach((id) => {
        const el = this.doc.getElementById(id);
        if (el) el.classList.add('hidden');
      });

      const targetId = map[viewName];
      if (targetId) {
        const el = this.doc.getElementById(targetId);
        if (el) el.classList.remove('hidden');
      }

      const joystickWrap = this.doc.getElementById('virtual-joystick');
      if (joystickWrap) {
        joystickWrap.classList.toggle('hidden', viewName !== 'race');
      }

      this.input.setCaptureKeyboard(viewName === 'race' || viewName === 'local-setup' || viewName === 'local-race');
      this.enforceOrientation();
    }

    showHome() {
      this.stopOnlineRace();
      this.localMode.stop();
      this.confetti.stop();
      this.sound.stopRaceLoops();
      this.myRoomCode = null;
      this.roomSnapshot = null;
      this.switchView('home');
      this.fetchDailyPodiumHttp();
      if (this.sound.unlocked) this.sound.startMenuMusic();
    }

    setFormError(id, msg) {
      const el = this.doc.getElementById(id);
      if (!el) return;
      el.textContent = msg;
      el.classList.remove('hidden');
    }

    clearFormError(id) {
      const el = this.doc.getElementById(id);
      if (!el) return;
      el.textContent = '';
      el.classList.add('hidden');
    }

    clearPendingFormState() {
      if (this.pendingFormTimer) {
        global.clearTimeout(this.pendingFormTimer);
        this.pendingFormTimer = null;
      }
      const createBtn = this.doc.getElementById('btn-submit-create');
      if (createBtn) {
        createBtn.disabled = false;
        createBtn.textContent = 'Generar sala y entrar';
      }
      const joinBtn = this.doc.getElementById('btn-submit-join');
      if (joinBtn) {
        joinBtn.disabled = false;
        joinBtn.textContent = 'Entrar en la sala';
      }
    }

    submitCreateRoom() {
      if (this.pendingFormTimer) return;
      if (global.location.protocol !== 'http:' && global.location.protocol !== 'https:') {
        return this.setFormError('create-error', 'Las salas en línea requieren abrir el juego desde su URL web. Usa el modo local sin conexión si no hay red.');
      }
      const nickInput = this.doc.getElementById('input-create-nick');
      if (nickInput) nickInput.blur();
      const res = CRT.Validation.validateNicknameClient(nickInput ? nickInput.value : '');
      if (!res.ok) {
        return this.setFormError('create-error', res.error);
      }
      this.clearFormError('create-error');
      const createBtn = this.doc.getElementById('btn-submit-create');
      if (createBtn) {
        createBtn.disabled = true;
        createBtn.textContent = 'Conectando...';
      }
      if (this.pendingFormTimer) global.clearTimeout(this.pendingFormTimer);
      this.pendingFormTimer = global.setTimeout(() => {
        this.clearPendingFormState();
        this.setFormError('create-error', 'No se pudo conectar con el servidor. Comprueba la Wi-Fi o recarga la página.');
      }, 4500);
      this.ws.connect();
      this.ws.send({ type: 'create_room', nickname: res.value });
    }

    submitJoinRoom() {
      if (this.pendingFormTimer) return;
      if (global.location.protocol !== 'http:' && global.location.protocol !== 'https:') {
        return this.setFormError('join-error', 'Las salas en línea requieren abrir el juego desde su URL web. Usa el modo local sin conexión si no hay red.');
      }
      const codeInput = this.doc.getElementById('input-join-code');
      const nickInput = this.doc.getElementById('input-join-nick');
      if (codeInput) codeInput.blur();
      if (nickInput) nickInput.blur();
      const codeRes = CRT.Validation.validateRoomCodeClient(codeInput ? codeInput.value : '');
      if (!codeRes.ok) {
        return this.setFormError('join-error', codeRes.error);
      }
      const nickRes = CRT.Validation.validateNicknameClient(nickInput ? nickInput.value : '');
      if (!nickRes.ok) {
        return this.setFormError('join-error', nickRes.error);
      }
      this.clearFormError('join-error');
      const joinBtn = this.doc.getElementById('btn-submit-join');
      if (joinBtn) {
        joinBtn.disabled = true;
        joinBtn.textContent = 'Conectando...';
      }
      if (this.pendingFormTimer) global.clearTimeout(this.pendingFormTimer);
      this.pendingFormTimer = global.setTimeout(() => {
        this.clearPendingFormState();
        this.setFormError('join-error', 'No se pudo conectar con el servidor. Comprueba la Wi-Fi o recarga la página.');
      }, 4500);
      this.ws.connect();
      this.ws.send({
        type: 'join_room',
        roomCode: codeRes.value,
        nickname: nickRes.value
      });
    }

    onWsOpen() {
      const saved = this.ws.loadSession();
      if (saved && saved.roomCode && saved.playerToken && (this.myRoomCode || this.currentView === 'home')) {
        // Intentar recuperar plaza activa si ya estábamos en una sala
        if (this.myRoomCode === saved.roomCode) {
          this.ws.send({
            type: 'reconnect',
            roomCode: saved.roomCode,
            playerToken: saved.playerToken
          });
        }
      }
    }

    onWsClose() {
      if (this.currentView === 'race' || this.currentView === 'lobby') {
        this.unstableConnection = true;
      }
    }

    onWsMessage(msg) {
      switch (msg.type) {
        case 'welcome':
        case 'daily_podium':
          if (Array.isArray(msg.dailyPodium || msg.entries)) {
            this.renderDailyPodium(msg.dailyPodium || msg.entries, msg.dayKey);
          }
          break;

        case 'error':
          this.clearPendingFormState();
          this.handleServerError(msg);
          break;

        case 'joined_room':
          this.clearPendingFormState();
          this.myRoomCode = msg.roomCode;
          this.mySlotIndex = msg.slotIndex;
          this.myColor = msg.color;
          this.myMatchId = msg.matchId;
          this.roomSnapshot = msg.room;
          this.ws.saveSession({
            roomCode: msg.roomCode,
            playerToken: msg.playerToken,
            matchId: msg.matchId,
            slotIndex: msg.slotIndex,
            color: msg.color
          });
          this.enterLobby();
          break;

        case 'reconnected':
          this.handleReconnected(msg);
          break;

        case 'room_state':
          this.roomSnapshot = msg.room;
          this.syncCountdownDeadlines(msg.room);
          this.updateRoomViews();
          break;

        case 'countdown':
          this.roomSnapshot = msg.room;
          this.waitDeadlineClientMs = null;
          this.handleCountdown(msg.step, msg.label);
          break;

        case 'race_go':
          this.roomSnapshot = msg.room;
          this.waitDeadlineClientMs = null;
          this.handleRaceGo();
          break;

        case 'rematch_started':
          this.roomSnapshot = msg.room;
          this.myMatchId = msg.room.matchId;
          this.graceDeadlineClientMs = null;
          this.syncCountdownDeadlines(msg.room);
          this.confetti.stop();
          this.enterLobby();
          break;

        case 'lap_confirmed':
          this.handleLapConfirmed(msg);
          break;

        case 'server_lap_invalid':
          if (this.onlineSession && !this.onlineSession.lapInvalid) {
            this.onlineSession.invalidateLap(msg.reason || 'Vuelta invalidada', performance.now());
            this.sound.playInvalidLap();
          }
          break;

        case 'podium_final':
          this.roomSnapshot = msg.room;
          if (Array.isArray(msg.dailyPodium)) {
            this.renderDailyPodium(msg.dailyPodium, msg.dayKey);
          }
          this.showFinalPodium();
          break;

        case 'new_room_created':
          this.ws.clearSession();
          this.stopOnlineRace();
          this.sound.stopRaceLoops();
          this.confetti.stop();
          this.myRoomCode = null;
          this.roomSnapshot = null;
          this.switchView('join');
          const joinCodeEl = this.doc.getElementById('input-join-code');
          if (joinCodeEl && msg.newCode) joinCodeEl.value = msg.newCode;
          this.setFormError('join-error', msg.message || 'Sala cerrada. Introduce un apodo para entrar en la nueva sala.');
          break;

        case 'session_replaced':
          this.ws.clearSession();
          this.showHome();
          break;
      }
    }

    handleServerError(msg) {
      const text = msg.message || 'Ha ocurrido un error.';
      if (this.currentView === 'create') {
        this.setFormError('create-error', text);
      } else if (this.currentView === 'join') {
        this.setFormError('join-error', text);
      } else if (msg.code === 'reconnect_failed' || msg.code === 'room_not_found') {
        this.ws.clearSession();
        this.showHome();
      }
    }

    syncCountdownDeadlines(room) {
      if (!room) return;
      const now = performance.now();
      if (room.state === 'starting_wait' && typeof room.waitRemainingMs === 'number') {
        this.waitDeadlineClientMs = now + room.waitRemainingMs;
      } else {
        this.waitDeadlineClientMs = null;
      }
      if (room.state === 'racing' && typeof room.finishGraceRemainingMs === 'number') {
        this.graceDeadlineClientMs = now + room.finishGraceRemainingMs;
      } else {
        this.graceDeadlineClientMs = null;
      }
    }

    tickUiCountdowns() {
      if (!this.roomSnapshot) return;
      const now = performance.now();
      if (this.currentView === 'lobby' && this.roomSnapshot.state === 'starting_wait' && this.waitDeadlineClientMs !== null) {
        const secs = Math.max(1, Math.ceil((this.waitDeadlineClientMs - now) / 1000));
        const statusEl = this.doc.getElementById('lobby-status-text');
        if (statusEl) {
          statusEl.textContent = `¡Sala completa! La carrera empieza en ${secs} s...`;
        }
      } else if (this.currentView === 'provisional-podium' && this.graceDeadlineClientMs !== null) {
        const secs = Math.max(0, Math.ceil((this.graceDeadlineClientMs - now) / 1000));
        const timerEl = this.doc.getElementById('provisional-timer');
        if (timerEl) {
          timerEl.textContent = `Esperando al resto de participantes (${secs} s)`;
        }
      }
    }

    enterLobby() {
      this.stopOnlineRace();
      this.sound.stopRaceLoops();
      this.sound.startMenuMusic();
      this.switchView('lobby');
      this.syncCountdownDeadlines(this.roomSnapshot);
      this.updateRoomViews();
    }

    updateRoomViews() {
      if (!this.roomSnapshot) return;

      if (this.currentView === 'lobby') {
        const codeEl = this.doc.getElementById('lobby-room-code');
        if (codeEl) codeEl.textContent = this.roomSnapshot.code;

        const slotsEl = this.doc.getElementById('lobby-players-list');
        if (slotsEl) {
          const slots = [0, 1, 2].map((idx) => {
            const p = this.roomSnapshot.standings.find((s) => s.slotIndex === idx);
            const colorKey = ['green', 'blue', 'red'][idx];
            const colorName = CRT.COLOR_LABELS[colorKey];
            const colorHex = CRT.COLOR_HEX[colorKey];
            if (!p) {
              return `
                <div class="lobby-slot is-empty">
                  <span class="st-dot" style="background:${colorHex}"></span>
                  <span class="slot-color">${colorName}</span>
                  <span class="slot-name">Esperando participante...</span>
                </div>
              `;
            }
            const meTag = p.slotIndex === this.mySlotIndex ? ' (Tú)' : '';
            const safeName = CRT.Validation.escapeHtml(p.nickname);
            return `
              <div class="lobby-slot is-filled ${p.slotIndex === this.mySlotIndex ? 'is-me' : ''}">
                <span class="st-dot" style="background:${colorHex}"></span>
                <span class="slot-color">${colorName}</span>
                <span class="slot-name">${safeName}${meTag}</span>
              </div>
            `;
          });
          slotsEl.innerHTML = slots.join('');
        }

        const statusEl = this.doc.getElementById('lobby-status-text');
        if (statusEl) {
          if (this.roomSnapshot.state === 'waiting_players') {
            statusEl.textContent = `Esperando jugadores (${this.roomSnapshot.playerCount}/3). La cuenta atrás comenzará automáticamente al entrar el tercero.`;
          } else if (this.roomSnapshot.state === 'starting_wait') {
            const secs = Math.max(1, Math.ceil((this.roomSnapshot.waitRemainingMs || 0) / 1000));
            statusEl.textContent = `¡Sala completa! La carrera empieza en ${secs} s...`;
          }
        }
      } else if (this.currentView === 'provisional-podium') {
        this.renderProvisionalPodium();
      } else if (this.currentView === 'podium') {
        this.renderRematchCounter();
      }
    }

    prepareOnlineTrackView() {
      this.onlineCar = new CRT.CarPhysics(this.track, this.myColor, this.mySlotIndex);
      this.onlineCamera = new CRT.Camera2D();
      this.onlineCamera.snapTo(this.onlineCar);
      this.renderer.clearDynamicEffects();
      this.onlineSession = new CRT.RaceSession(this.track, this.onlineCar, {
        onEvent: (ev) => this.handleOnlineSessionEvent(ev)
      });
      this.switchView('race');
      this.resizeOnlineCanvas();
      this.renderOnlineFrame(performance.now());
    }

    handleCountdown(step, label) {
      if (this.countdownHideTimer) {
        global.clearTimeout(this.countdownHideTimer);
        this.countdownHideTimer = null;
      }
      if (this.currentView !== 'race') {
        this.sound.stopMenuMusic();
        this.prepareOnlineTrackView();
      }
      const overlay = this.doc.getElementById('race-countdown-overlay');
      if (overlay) {
        overlay.textContent = label || String(step);
        overlay.classList.remove('hidden');
      }
      this.sound.playCountdown(false);
    }

    handleRaceGo() {
      if (this.countdownHideTimer) {
        global.clearTimeout(this.countdownHideTimer);
        this.countdownHideTimer = null;
      }
      if (this.currentView !== 'race') {
        this.sound.stopMenuMusic();
        this.prepareOnlineTrackView();
      }
      const overlay = this.doc.getElementById('race-countdown-overlay');
      if (overlay) {
        overlay.textContent = '¡YA!';
        overlay.classList.remove('hidden');
        this.countdownHideTimer = global.setTimeout(() => {
          overlay.classList.add('hidden');
          this.countdownHideTimer = null;
        }, 700);
      }
      this.sound.playCountdown(true);
      this.onlineSession.startPractice(performance.now());
      this.startOnlineRaceLoop();
    }

    handleOnlineSessionEvent(ev) {
      if (ev.type === 'checkpoint') {
        this.ws.send({
          type: 'cp',
          checkpointIndex: ev.checkpointIndex,
          lapPhase: ev.phase,
          x: ev.x,
          y: ev.y
        });
      } else if (ev.type === 'lap_invalid') {
        this.sound.playInvalidLap();
        this.ws.send({
          type: 'lap_invalid',
          lapPhase: ev.phase
        });
      } else if (ev.type === 'finish_practice') {
        this.sound.playLapCross();
        this.ws.send({
          type: 'finish_practice',
          x: ev.x,
          y: ev.y
        });
      } else if (ev.type === 'finish_lap') {
        if (ev.valid) this.sound.playLapCross();
        this.ws.send({
          type: 'finish_lap',
          lapNumber: ev.lapNumber,
          valid: ev.valid,
          x: ev.x,
          y: ev.y
        });
        if (ev.lapNumber === 2) {
          this.sound.playRaceFinish();
          this.sound.stopRaceLoops();
          if (this.roomSnapshot && this.roomSnapshot.state === 'racing') {
            this.switchView('provisional-podium');
            this.renderProvisionalPodium();
          }
        }
      }
    }

    handleLapConfirmed(msg) {
      if (!this.onlineSession) return;
      if (typeof msg.bestLapMs === 'number') {
        this.onlineSession.bestLapMs = msg.bestLapMs;
      }
      if (msg.lap1Valid && typeof msg.lap1Ms === 'number') {
        this.onlineSession.lap1Ms = msg.lap1Ms;
        this.onlineSession.lap1Valid = true;
      }
      if (msg.lap2Valid && typeof msg.lap2Ms === 'number') {
        this.onlineSession.lap2Ms = msg.lap2Ms;
        this.onlineSession.lap2Valid = true;
      }
    }

    handleReconnected(msg) {
      this.myRoomCode = msg.roomCode;
      this.mySlotIndex = msg.slotIndex;
      this.myColor = msg.color;
      this.myMatchId = msg.matchId;
      this.roomSnapshot = msg.room;
      this.unstableConnection = false;

      const state = msg.room.state;
      if (state === 'waiting_players' || state === 'starting_wait') {
        this.enterLobby();
        return;
      }
      if (state === 'podium') {
        this.showFinalPodium();
        return;
      }

      const ps = msg.playerState;
      this.sound.stopMenuMusic();
      this.prepareOnlineTrackView();

      if (ps && ps.lapPhase === 'finished') {
        this.onlineSession.phase = 'finished';
        this.onlineSession.bestLapMs = ps.bestLapMs;
        this.switchView('provisional-podium');
        this.renderProvisionalPodium();
        return;
      }

      if (ps) {
        // Recuperar coche en el último punto de control válido
        if (ps.lastValidCheckpoint >= 0 && this.track.checkpoints[ps.lastValidCheckpoint]) {
          const cp = this.track.checkpoints[ps.lastValidCheckpoint];
          this.onlineCar.x = cp.x;
          this.onlineCar.y = cp.y;
          this.onlineCar.angle = cp.angle;
          this.onlineCar.setValidAnchor(cp.x, cp.y, cp.angle, cp.index);
        }
        this.onlineCar.lastSampleIndex = -1;
        this.onlineCar.lastProjection = this.track.projectPoint(this.onlineCar.x, this.onlineCar.y, -1);
        this.onlineCamera.snapTo(this.onlineCar);

        this.onlineSession.phase = ps.lapPhase === 'waiting' ? 'practice' : ps.lapPhase;
        this.onlineSession.nextCheckpoint = ps.nextCheckpoint || 0;
        this.onlineSession.checkpointsPassedInLap = ps.checkpointsPassed || 0;
        this.onlineSession.lapInvalid = Boolean(ps.lapInvalid);
        this.onlineSession.lap1Ms = ps.lap1Ms;
        this.onlineSession.lap1Valid = Boolean(ps.lap1Valid);
        this.onlineSession.lap2Ms = ps.lap2Ms;
        this.onlineSession.lap2Valid = Boolean(ps.lap2Valid);
        this.onlineSession.bestLapMs = ps.bestLapMs;
        this.onlineSession.lapStartTimeMs = performance.now() - (ps.lapElapsedMs || 0);
        this.onlineSession.showNotice('Conexión recuperada', 'info', performance.now(), 2600);
      }

      if (state === 'racing') {
        this.startOnlineRaceLoop();
      }
    }

    startOnlineRaceLoop() {
      this.stopOnlineRace();
      this.raceLoopRunning = true;
      this.lastFrameTime = performance.now();
      this.accumulator = 0;
      this.slowFramesCount = 0;
      this.sound.startRaceLoops();

      const tick = (now) => {
        if (!this.raceLoopRunning) return;
        if (this.doc.hidden) {
          this.lastFrameTime = now;
          this.raceRafId = global.requestAnimationFrame(tick);
          return;
        }

        const rawDeltaMs = now - this.lastFrameTime;
        const frameDt = Math.min(0.08, rawDeltaMs / 1000);
        this.lastFrameTime = now;

        // Degradación adaptativa de efectos visuales si baja el rendimiento
        if (rawDeltaMs > 26 && rawDeltaMs < 250) {
          this.slowFramesCount++;
          if (this.slowFramesCount > 90) {
            this.stepDownVisualQuality();
            this.slowFramesCount = 0;
          }
        } else {
          this.slowFramesCount = Math.max(0, this.slowFramesCount - 1);
        }

        this.accumulator += frameDt;
        const fixedDt = CRT.PHYSICS_CONFIG.fixedDt;
        while (this.accumulator >= fixedDt) {
          const input = this.input.getSinglePlayerInput();
          const allowDrive = this.onlineSession.isDrivingAllowed();
          const res = this.onlineCar.step(input, fixedDt, allowDrive);
          this.onlineSession.updateAfterPhysicsStep(res, now);
          this.renderer.addEffectsFromCar(this.onlineCar, fixedDt);
          this.renderer.updateParticles(fixedDt);
          this.accumulator -= fixedDt;
        }

        if (this.onlineCanvas) {
          this.onlineCamera.update(this.onlineCar, this.onlineCanvas.width, this.onlineCanvas.height, frameDt);
        }

        this.sound.updateRaceLoops(this.onlineCar);
        this.renderOnlineFrame(now);
        this.raceRafId = global.requestAnimationFrame(tick);
      };

      this.raceRafId = global.requestAnimationFrame(tick);
    }

    stepDownVisualQuality() {
      if (this.qualityLevel === 'high') {
        this.qualityLevel = 'medium';
        this.renderer.setQualityMode('medium');
      } else if (this.qualityLevel === 'medium') {
        this.qualityLevel = 'low';
        this.renderer.setQualityMode('low');
      }
    }

    resizeOnlineCanvas() {
      if (!this.onlineCanvas) return;
      const dpr = Math.min(global.devicePixelRatio || 1, this.qualityLevel === 'low' ? 1 : 1.5);
      const rect = this.onlineCanvas.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        this.onlineCanvas.width = Math.round(rect.width * dpr);
        this.onlineCanvas.height = Math.round(rect.height * dpr);
      }
    }

    renderOnlineFrame(nowMs) {
      if (this.onlineCtx && this.onlineCanvas && this.onlineCanvas.width > 0 && this.onlineSession) {
        this.renderer.renderViewport(
          this.onlineCtx,
          this.onlineCanvas.width,
          this.onlineCanvas.height,
          this.onlineCamera,
          this.onlineCar,
          this.onlineSession.getGhostPose()
        );
        const liveSnapshot = this.roomSnapshot;
        if (liveSnapshot && this.graceDeadlineClientMs !== null) {
          liveSnapshot.finishGraceRemainingMs = Math.max(0, this.graceDeadlineClientMs - nowMs);
        }
        this.hud.update(
          this.onlineSession,
          this.onlineCar,
          liveSnapshot,
          this.mySlotIndex,
          this.unstableConnection,
          nowMs
        );
      }
    }

    stopOnlineRace() {
      this.raceLoopRunning = false;
      if (this.raceRafId) {
        global.cancelAnimationFrame(this.raceRafId);
        this.raceRafId = null;
      }
      if (this.countdownHideTimer) {
        global.clearTimeout(this.countdownHideTimer);
        this.countdownHideTimer = null;
      }
      this.sound.stopRaceLoops();
      const overlay = this.doc.getElementById('race-countdown-overlay');
      if (overlay) overlay.classList.add('hidden');
    }

    renderProvisionalPodium() {
      if (!this.roomSnapshot) return;
      const timerEl = this.doc.getElementById('provisional-timer');
      if (timerEl) {
        const ms = this.roomSnapshot.finishGraceRemainingMs;
        timerEl.textContent = ms !== null && ms !== undefined
          ? `Esperando al resto de participantes (${Math.ceil(ms / 1000)} s)`
          : 'Esperando al resto de participantes...';
      }
      const list = this.doc.getElementById('provisional-podium-list');
      if (list) {
        list.innerHTML = this.buildPodiumCardsHtml(this.roomSnapshot.standings, false);
      }
    }

    showFinalPodium() {
      this.stopOnlineRace();
      this.switchView('podium');
      this.sound.playPodiumCelebration();
      this.sound.startMenuMusic();
      this.confetti.start(3600);

      const list = this.doc.getElementById('final-podium-list');
      if (list && this.roomSnapshot) {
        list.innerHTML = this.buildPodiumCardsHtml(this.roomSnapshot.standings, true);
      }

      const rematchBtn = this.doc.getElementById('btn-rematch');
      if (rematchBtn) {
        rematchBtn.disabled = false;
        rematchBtn.textContent = 'Revancha';
      }
      this.renderRematchCounter();
    }

    renderRematchCounter() {
      const info = this.doc.getElementById('podium-rematch-status');
      if (!info || !this.roomSnapshot) return;
      const ready = this.roomSnapshot.standings.filter((p) => p.rematchReady).length;
      const connected = this.roomSnapshot.standings.filter((p) => p.connected).length;
      info.textContent = ready > 0
        ? `Confirmaciones de revancha: ${ready}/${Math.max(1, connected)}`
        : '';
    }

    buildPodiumCardsHtml(standings, highlightWinner) {
      return (standings || []).map((p) => {
        const colorHex = CRT.COLOR_HEX[p.color] || '#109339';
        const isWinner = highlightWinner && p.position === 1 && p.bestLapMs !== null;
        const safeName = CRT.Validation.escapeHtml(p.nickname);
        const timeStr = p.bestLapMs !== null && p.bestLapMs !== undefined
          ? CRT.formatLapMs(p.bestLapMs)
          : 'Sin tiempo';
        const statusHint = p.lapPhase !== 'finished' ? ' (en pista)' : '';
        return `
          <div class="podium-card ${isWinner ? 'is-winner' : ''} ${p.slotIndex === this.mySlotIndex ? 'is-me' : ''}">
            <div class="podium-rank">${p.position}.º</div>
            <span class="st-dot" style="background:${colorHex}"></span>
            <div class="podium-name">${safeName}${statusHint}</div>
            <div class="podium-time">${timeStr}</div>
          </div>
        `;
      }).join('');
    }

    fetchDailyPodiumHttp() {
      if (global.location.protocol !== 'http:' && global.location.protocol !== 'https:') {
        return;
      }
      global.fetch('/api/daily-podium', { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data && Array.isArray(data.entries)) {
            this.renderDailyPodium(data.entries, data.dayKey);
          }
        })
        .catch(() => {});
    }

    renderDailyPodium(entries, dayKey) {
      const containers = [
        this.doc.getElementById('home-daily-podium-list'),
        this.doc.getElementById('podium-daily-list')
      ];

      const html = (!entries || entries.length === 0)
        ? '<p class="daily-empty">Aún no hay tiempos oficiales hoy. ¡Sé el primero en marcar récord!</p>'
        : entries.map((e) => {
          const safeName = CRT.Validation.escapeHtml(e.nickname);
          const colorHex = CRT.COLOR_HEX[e.car_color || e.carColor] || '#109339';
          return `
            <div class="daily-row">
              <span class="daily-pos">${e.position}.º</span>
              <span class="st-dot" style="background:${colorHex}"></span>
              <span class="daily-name">${safeName}</span>
              <span class="daily-time">${CRT.formatLapMs(e.lap_ms || e.lapMs)}</span>
            </div>
          `;
        }).join('');

      containers.forEach((el) => {
        if (el) el.innerHTML = html;
      });

      const dayEl = this.doc.getElementById('daily-podium-date');
      if (dayEl && dayKey) {
        dayEl.textContent = `Hoy (${dayKey} · Europe/Madrid)`;
      }
    }

    registerServiceWorker() {
      if (
        'serviceWorker' in global.navigator &&
        (global.location.protocol === 'http:' || global.location.protocol === 'https:')
      ) {
        global.navigator.serviceWorker.register('/sw.js').catch(() => {});
      }
    }
  }

  global.addEventListener('DOMContentLoaded', () => {
    CRT.app = new AppController();
  });
})(typeof window !== 'undefined' ? window : globalThis);
