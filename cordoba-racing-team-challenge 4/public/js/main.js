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
      this.garage = new CRT.GarageModal(this.doc, this.spriteBank);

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
        garage: this.garage,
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
      this.selectedCreateMode = 'single';
      this.selectedCreateCircuitId = 'montmelo';
      this.circuitsMetaCache = null;
      this.historySearchTimer = null;
      this.historyRankingScope = 'top3';
      this.historyDataCache = null;
      this.myRoomCode = null;
      this.mySlotIndex = 0;
      this.myColor = 'green';
      this.preJoinCustomization = null;
      this.myCustomization = null;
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
        this.currentView === 'leaderboards' ||
        this.currentView === 'stats' ||
        this.currentView === 'history' ||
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
        this.renderCreateCircuitGrid();
        this.fetchCircuitsMetaHttp();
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

      this.onClick('btn-open-history', () => {
        this.openMatchHistoryView();
      });

      this.onClick('btn-open-leaderboards', () => {
        this.openLeaderboardsView();
      });

      this.onClick('btn-open-stats', () => {
        this.openStatsView();
      });

      this.onClick('btn-open-local', () => {
        this.switchView('local-setup');
        this.localMode.openSetup();
      });

      // Selector de modo (Carrera única / Campeonato) al crear sala
      this.doc.querySelectorAll('[data-create-mode]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.selectedCreateMode = btn.getAttribute('data-create-mode') === 'championship' ? 'championship' : 'single';
          this.doc.querySelectorAll('[data-create-mode]').forEach((b) => {
            b.classList.toggle('is-selected', b === btn);
          });
          const circSec = this.doc.getElementById('create-circuit-section');
          const champPrev = this.doc.getElementById('create-championship-preview');
          if (circSec) circSec.classList.toggle('hidden', this.selectedCreateMode === 'championship');
          if (champPrev) champPrev.classList.toggle('hidden', this.selectedCreateMode !== 'championship');
        });
      });

      // Pestañas de Circuitos y Clasificaciones
      this.doc.querySelectorAll('[data-lb-tab]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const target = btn.getAttribute('data-lb-tab');
          this.doc.querySelectorAll('[data-lb-tab]').forEach((b) => b.classList.toggle('is-active', b === btn));
          ['circuits', 'global', 'history'].forEach((t) => {
            const p = this.doc.getElementById(`lb-tab-${t}`);
            if (p) p.classList.toggle('hidden', t !== target);
          });
        });
      });

      const historyFilter = this.doc.getElementById('lb-history-filter');
      if (historyFilter) {
        historyFilter.addEventListener('change', () => {
          this.fetchLeaderboardsHttp(historyFilter.value);
        });
      }

      // Pestañas, buscador y filtros de Historial Permanente de Partidas
      this.doc.querySelectorAll('[data-history-tab]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const target = btn.getAttribute('data-history-tab');
          this.doc.querySelectorAll('[data-history-tab]').forEach((b) => b.classList.toggle('is-active', b === btn));
          ['chronological', 'ranking'].forEach((t) => {
            const p = this.doc.getElementById(`hist-tab-${t}`);
            if (p) p.classList.toggle('hidden', t !== target);
          });
        });
      });

      this.doc.querySelectorAll('[data-global-rank-view]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.historyRankingScope = btn.getAttribute('data-global-rank-view') || 'top3';
          this.doc.querySelectorAll('[data-global-rank-view]').forEach((b) => b.classList.toggle('is-selected', b === btn));
          this.renderGlobalHistoricalRanking();
        });
      });

      const histNickInput = this.doc.getElementById('history-filter-nick');
      if (histNickInput) {
        histNickInput.addEventListener('input', () => {
          if (this.historySearchTimer) global.clearTimeout(this.historySearchTimer);
          this.historySearchTimer = global.setTimeout(() => this.fetchMatchHistoryHttp(), 220);
        });
      }
      ['history-filter-date', 'history-filter-circuit', 'history-filter-mode'].forEach((id) => {
        const el = this.doc.getElementById(id);
        if (el) el.addEventListener('change', () => this.fetchMatchHistoryHttp());
      });
      this.onClick('btn-history-clear', () => {
        const n = this.doc.getElementById('history-filter-nick');
        const d = this.doc.getElementById('history-filter-date');
        const c = this.doc.getElementById('history-filter-circuit');
        const m = this.doc.getElementById('history-filter-mode');
        if (n) n.value = '';
        if (d) d.value = '';
        if (c) c.value = 'all';
        if (m) m.value = 'all';
        this.fetchMatchHistoryHttp();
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

      // Botones "Personalizar coche" (crear sala, unirse, sala de espera y podio)
      this.onClick('btn-create-customize', () => {
        this.garage.open({
          title: 'Personalizar coche · Nueva sala',
          initial: this.preJoinCustomization || CRT.defaultCustomization(0),
          otherCustomizations: [],
          onConfirm: (custom) => {
            this.preJoinCustomization = custom;
          }
        });
      });

      this.onClick('btn-join-customize', () => {
        this.garage.open({
          title: 'Personalizar coche · Unirse a sala',
          initial: this.preJoinCustomization || CRT.defaultCustomization(1),
          otherCustomizations: [],
          onConfirm: (custom) => {
            this.preJoinCustomization = custom;
          }
        });
      });

      this.onClick('btn-lobby-customize', () => this.openRoomGarage());
      this.onClick('btn-podium-customize', () => this.openRoomGarage());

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
        this.myCustomization = null;
        this.preJoinCustomization = null;
        this.garage.close();
        this.showHome();
      });

      // Podio: Siguiente circuito, Revancha, Cambiar circuito, Iniciar campeonato y Nueva sala
      this.onClick('btn-next-championship', () => {
        this.ws.send({ type: 'request_next_championship_race' });
        const btn = this.doc.getElementById('btn-next-championship');
        if (btn) {
          btn.disabled = true;
          btn.textContent = 'Confirmado...';
        }
      });

      this.onClick('btn-rematch', () => {
        this.ws.send({ type: 'request_rematch' });
        const btn = this.doc.getElementById('btn-rematch');
        if (btn) {
          btn.disabled = true;
          btn.textContent = 'Confirmado...';
        }
      });

      this.onClick('btn-change-circuit', () => {
        const sel = this.doc.getElementById('podium-circuit-select');
        const cid = sel ? sel.value : 'montmelo';
        this.ws.send({ type: 'request_change_circuit', circuitId: cid, mode: 'single' });
      });

      this.onClick('btn-switch-championship', () => {
        this.ws.send({ type: 'request_change_circuit', circuitId: 'montmelo', mode: 'championship' });
      });

      this.onClick('btn-new-room', () => {
        this.ws.clearSession();
        this.ws.send({ type: 'request_new_room' });
      });

      this.onClick('btn-podium-home', () => {
        this.ws.clearSession();
        this.ws.send({ type: 'leave_room' });
        this.myCustomization = null;
        this.preJoinCustomization = null;
        this.garage.close();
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
        leaderboards: 'screen-leaderboards',
        stats: 'screen-stats',
        history: 'screen-history',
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
      this.garage.close();
      this.sound.stopRaceLoops();
      this.myRoomCode = null;
      this.myCustomization = null;
      this.preJoinCustomization = null;
      this.roomSnapshot = null;
      this.switchView('home');
      this.fetchDailyPodiumHttp();
      if (this.sound.unlocked) this.sound.startMenuMusic();
    }

    openRoomGarage() {
      if (!this.roomSnapshot || this.roomSnapshot.canCustomize === false) return;
      const others = (this.roomSnapshot.standings || [])
        .filter((s) => s.slotIndex !== this.mySlotIndex)
        .map((s) => s.customization || { bodyColor: s.bodyColor || s.color, number: s.carNumber });

      this.garage.open({
        title: 'Garaje · Personalizar coche',
        initial: this.myCustomization || CRT.defaultCustomization(this.mySlotIndex),
        otherCustomizations: others,
        onConfirm: (custom) => {
          this.ws.send({
            type: 'update_customization',
            customization: custom
          });
          return true; // Mantener abierto hasta que el servidor confirme o indique conflicto
        }
      });
    }

    formatDorsalBadge(num) {
      const n = Number(num);
      if (!Number.isFinite(n) || n < 1) return '';
      return `<span class="dorsal-badge">#${Math.round(n)}</span>`;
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
      const createPayload = {
        type: 'create_room',
        nickname: res.value,
        mode: this.selectedCreateMode,
        circuitId: this.selectedCreateMode === 'championship' ? 'montmelo' : this.selectedCreateCircuitId
      };
      if (this.preJoinCustomization) {
        createPayload.customization = this.preJoinCustomization;
      }
      this.ws.send(createPayload);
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
      const joinPayload = {
        type: 'join_room',
        roomCode: codeRes.value,
        nickname: nickRes.value
      };
      if (this.preJoinCustomization) {
        joinPayload.customization = this.preJoinCustomization;
      }
      this.ws.send(joinPayload);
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
          this.myCustomization = msg.customization || CRT.defaultCustomization(msg.slotIndex);
          this.preJoinCustomization = null;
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

        case 'customization_updated':
          if (msg.customization) {
            this.myCustomization = msg.customization;
            if (this.onlineCar) {
              this.onlineCar.customization = this.myCustomization;
            }
          }
          this.garage.close();
          break;

        case 'customization_error':
          if (this.garage.isOpen()) {
            this.garage.showError(msg.message || 'No se pudo aplicar la personalización.');
          }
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
          this.garage.close();
          this.roomSnapshot = msg.room;
          this.waitDeadlineClientMs = null;
          this.handleCountdown(msg.step, msg.label);
          break;

        case 'race_go':
          this.garage.close();
          this.roomSnapshot = msg.room;
          this.waitDeadlineClientMs = null;
          this.handleRaceGo();
          break;

        case 'rematch_started':
          this.garage.close();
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
          this.garage.close();
          this.sound.stopRaceLoops();
          this.confetti.stop();
          this.myRoomCode = null;
          this.myCustomization = null;
          this.preJoinCustomization = null;
          this.roomSnapshot = null;
          this.switchView('join');
          const joinCodeEl = this.doc.getElementById('input-join-code');
          if (joinCodeEl && msg.newCode) joinCodeEl.value = msg.newCode;
          this.setFormError('join-error', msg.message || 'Sala cerrada. Introduce un apodo para entrar en la nueva sala.');
          break;

        case 'session_replaced':
          this.ws.clearSession();
          this.myCustomization = null;
          this.preJoinCustomization = null;
          this.garage.close();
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

        const cBanner = this.doc.getElementById('lobby-circuit-banner');
        if (cBanner) {
          const cName = CRT.Validation.escapeHtml(this.roomSnapshot.circuitName || 'Montmeló');
          const diff = CRT.Validation.escapeHtml(this.roomSnapshot.circuitDifficulty || 'Media');
          if (this.roomSnapshot.mode === 'championship' && this.roomSnapshot.championship) {
            cBanner.innerHTML = `<strong>Campeonato · Carrera ${this.roomSnapshot.championship.roundIndex}/${this.roomSnapshot.championship.totalRounds}: ${cName}</strong><span>Dificultad: ${diff} · Puntos: 1.º 25 pts · 2.º 18 pts · 3.º 15 pts</span>`;
          } else {
            cBanner.innerHTML = `<strong>Carrera única · ${cName}</strong><span>Dificultad: ${diff}</span>`;
          }
        }

        const slotsEl = this.doc.getElementById('lobby-players-list');
        if (slotsEl) {
          const slots = [0, 1, 2].map((idx) => {
            const p = this.roomSnapshot.standings.find((s) => s.slotIndex === idx);
            const colorKey = ['green', 'blue', 'red'][idx];
            const colorName = CRT.COLOR_LABELS[colorKey];
            const defaultHex = CRT.COLOR_HEX[colorKey];
            if (!p) {
              return `
                <div class="lobby-slot is-empty">
                  <span class="st-dot" style="background:${defaultHex}"></span>
                  <span class="slot-color">${colorName}</span>
                  <span class="slot-name">Esperando participante...</span>
                </div>
              `;
            }
            const meTag = p.slotIndex === this.mySlotIndex ? ' (Tú)' : '';
            const safeName = CRT.Validation.escapeHtml(p.nickname);
            const resolvedHex = CRT.resolveColorHex(p.bodyColor || p.color || defaultHex);
            const dorsal = this.formatDorsalBadge(p.carNumber);
            return `
              <div class="lobby-slot is-filled ${p.slotIndex === this.mySlotIndex ? 'is-me' : ''}">
                <span class="st-dot" style="background:${resolvedHex}"></span>
                <span class="slot-color">${dorsal || colorName}</span>
                <span class="slot-name">${safeName}${meTag}</span>
              </div>
            `;
          });
          slotsEl.innerHTML = slots.join('');
        }

        const lobbyCustBtn = this.doc.getElementById('btn-lobby-customize');
        if (lobbyCustBtn) {
          const allowed = this.roomSnapshot.canCustomize !== false;
          lobbyCustBtn.classList.toggle('hidden', !allowed);
          lobbyCustBtn.disabled = !allowed;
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
        const list = this.doc.getElementById('final-podium-list');
        if (list) {
          const isChamp = Boolean(this.roomSnapshot.mode === 'championship' && this.roomSnapshot.championship);
          list.innerHTML = this.buildPodiumCardsHtml(this.roomSnapshot.standings, true, isChamp);
        }
        this.renderRematchCounter();
      }
    }

    ensureTrackForRoom(room) {
      const targetId = (room && room.circuitId) ? room.circuitId : 'montmelo';
      if (!this.track || this.track.circuitId !== targetId) {
        this.track = new CRT.Track(targetId);
      }
      this.renderer.setTrack(this.track);
    }

    prepareOnlineTrackView() {
      this.ensureTrackForRoom(this.roomSnapshot);
      this.onlineCar = new CRT.CarPhysics(this.track, this.myColor, this.mySlotIndex);
      this.onlineCar.customization = this.myCustomization || CRT.defaultCustomization(this.mySlotIndex);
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
        if (this.myCustomization && this.myCustomization.effect === 'finish_flash') {
          this.renderer.triggerFinishFlash(this.onlineCar.x, this.onlineCar.y, CRT.resolveColorHex(this.myCustomization.bodyColor));
        }
        this.ws.send({
          type: 'finish_practice',
          x: ev.x,
          y: ev.y
        });
      } else if (ev.type === 'finish_lap') {
        if (ev.valid) {
          this.sound.playLapCross();
          if (this.myCustomization && this.myCustomization.effect === 'finish_flash') {
            this.renderer.triggerFinishFlash(this.onlineCar.x, this.onlineCar.y, CRT.resolveColorHex(this.myCustomization.bodyColor));
          }
        }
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
      this.myCustomization = msg.customization || (msg.playerState && msg.playerState.customization) || CRT.defaultCustomization(msg.slotIndex);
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

      const room = this.roomSnapshot;
      const isChamp = Boolean(room && room.mode === 'championship' && room.championship);
      const champFinished = Boolean(isChamp && room.championship.finished);

      const titleEl = this.doc.getElementById('podium-title');
      if (titleEl) {
        titleEl.textContent = champFinished ? 'Podio final del campeonato' : 'Podio final';
      }
      const subEl = this.doc.getElementById('podium-circuit-subtitle');
      if (subEl && room) {
        subEl.textContent = isChamp
          ? `Carrera ${room.championship.roundIndex}/${room.championship.totalRounds} · ${room.circuitName}`
          : `${room.circuitName} (${room.circuitDifficulty || 'Media'})`;
      }

      const list = this.doc.getElementById('final-podium-list');
      if (list && room) {
        list.innerHTML = this.buildPodiumCardsHtml(room.standings, true, isChamp);
      }

      // Bloque de clasificación acumulada del campeonato
      const champBox = this.doc.getElementById('podium-championship-box');
      const champStandingsEl = this.doc.getElementById('podium-championship-standings');
      const champHeadEl = this.doc.getElementById('podium-championship-heading');
      const champRoundsEl = this.doc.getElementById('podium-championship-rounds');
      if (champBox && champStandingsEl) {
        champBox.classList.toggle('hidden', !isChamp);
        if (isChamp) {
          if (champHeadEl) {
            champHeadEl.textContent = champFinished
              ? 'Clasificación general final · ¡Campeón absoluto!'
              : 'Clasificación general del campeonato';
          }
          champStandingsEl.innerHTML = (room.championship.standings || []).map((c) => {
            const colorHex = CRT.resolveColorHex(c.bodyColor || c.color);
            const safeName = CRT.Validation.escapeHtml(c.nickname);
            const dorsal = this.formatDorsalBadge(c.carNumber);
            const crown = champFinished && c.position === 1 ? ' 🏆 Campeón' : '';
            return `
              <div class="podium-card ${c.position === 1 ? 'is-winner' : ''} ${c.slotIndex === this.mySlotIndex ? 'is-me' : ''}">
                <div class="podium-rank">${c.position}.º</div>
                <span class="st-dot" style="background:${colorHex}"></span>
                <div class="podium-name">${dorsal}${safeName}${crown}</div>
                <div class="podium-time">${c.points} pts</div>
              </div>
            `;
          }).join('');

          if (champRoundsEl) {
            champRoundsEl.innerHTML = (room.championship.rounds || []).map((r) => {
              const win = r.standings && r.standings[0] ? CRT.Validation.escapeHtml(r.standings[0].nickname) : '—';
              return `<span class="round-chip">R${r.roundIndex} ${CRT.Validation.escapeHtml(r.circuitName)}: ${win}</span>`;
            }).join('');
          }
        }
      }

      const nextBtn = this.doc.getElementById('btn-next-championship');
      if (nextBtn) {
        const showNext = isChamp && !champFinished && room.championship.nextCircuitName;
        nextBtn.classList.toggle('hidden', !showNext);
        nextBtn.disabled = false;
        if (showNext) {
          nextBtn.textContent = `Siguiente: ${room.championship.nextCircuitName}`;
        }
      }

      const rematchBtn = this.doc.getElementById('btn-rematch');
      if (rematchBtn) {
        rematchBtn.disabled = false;
        rematchBtn.textContent = champFinished ? 'Nuevo campeonato' : 'Repetir circuito';
      }

      const selectEl = this.doc.getElementById('podium-circuit-select');
      if (selectEl && room && room.circuitId) {
        selectEl.value = room.circuitId;
      }

      const podiumCustBtn = this.doc.getElementById('btn-podium-customize');
      const podiumLockHint = this.doc.getElementById('podium-customize-locked-hint');
      const canCustomize = Boolean(room && room.canCustomize !== false);
      if (podiumCustBtn) {
        podiumCustBtn.classList.toggle('hidden', !canCustomize);
        podiumCustBtn.disabled = !canCustomize;
      }
      if (podiumLockHint) {
        podiumLockHint.classList.toggle('hidden', !(isChamp && !champFinished));
      }

      this.renderRematchCounter();
    }

    renderRematchCounter() {
      const info = this.doc.getElementById('podium-rematch-status');
      if (!info || !this.roomSnapshot) return;
      const connected = Math.max(1, this.roomSnapshot.standings.filter((p) => p.connected).length);
      const readyRematch = this.roomSnapshot.standings.filter((p) => p.rematchReady).length;
      const readyNext = this.roomSnapshot.standings.filter((p) => p.nextRaceReady).length;
      const readyChange = this.roomSnapshot.standings.filter((p) => p.changeCircuitReady).length;

      if (readyNext > 0) {
        info.textContent = `Confirmaciones para siguiente circuito: ${readyNext}/${connected}`;
      } else if (readyChange > 0) {
        const targetLabel = this.roomSnapshot.pendingModeRestart === 'championship'
          ? 'Campeonato (4 circuitos)'
          : (this.roomSnapshot.pendingChangeCircuitName || 'otro circuito');
        info.textContent = `Propuesta de cambio a ${targetLabel}: ${readyChange}/${connected} (pulsa el botón para confirmar)`;
      } else if (readyRematch > 0) {
        info.textContent = `Confirmaciones para repetir: ${readyRematch}/${connected}`;
      } else {
        info.textContent = '';
      }
    }

    buildPodiumCardsHtml(standings, highlightWinner, showPoints = false) {
      return (standings || []).map((p) => {
        const colorHex = CRT.resolveColorHex(p.bodyColor || p.color);
        const isWinner = highlightWinner && p.position === 1 && p.bestLapMs !== null;
        const safeName = CRT.Validation.escapeHtml(p.nickname);
        const dorsal = this.formatDorsalBadge(p.carNumber);
        const timeStr = p.bestLapMs !== null && p.bestLapMs !== undefined
          ? CRT.formatLapMs(p.bestLapMs)
          : 'Sin tiempo';
        const statusHint = p.lapPhase !== 'finished' ? ' (en pista)' : '';
        const ptsBadge = showPoints && typeof p.lastRacePoints === 'number' && p.lastRacePoints > 0
          ? `<span class="podium-pts">+${p.lastRacePoints} pts</span>`
          : '';
        return `
          <div class="podium-card ${isWinner ? 'is-winner' : ''} ${p.slotIndex === this.mySlotIndex ? 'is-me' : ''}">
            <div class="podium-rank">${p.position}.º</div>
            <span class="st-dot" style="background:${colorHex}"></span>
            <div class="podium-name">${dorsal}${safeName}${statusHint}${ptsBadge}</div>
            <div class="podium-time">${timeStr}</div>
          </div>
        `;
      }).join('');
    }

    renderCreateCircuitGrid() {
      const grid = this.doc.getElementById('create-circuit-grid');
      if (!grid) return;
      const recordsById = {};
      if (Array.isArray(this.circuitsMetaCache)) {
        this.circuitsMetaCache.forEach((c) => {
          recordsById[c.id] = c.record;
        });
      }
      grid.innerHTML = CRT.CIRCUITS.map((c) => {
        const selected = c.id === this.selectedCreateCircuitId;
        const rec = recordsById[c.id];
        const recText = rec
          ? `Récord: ${CRT.formatLapMs(rec.lapMs)} (${CRT.Validation.escapeHtml(rec.nickname)})`
          : 'Sin récord todavía';
        return `
          <button type="button" class="circuit-select-card ${selected ? 'is-selected' : ''}" data-select-circuit="${c.id}">
            ${CRT.Track.renderPreviewSvg(c.id)}
            <div class="circuit-card-head">
              <strong>${CRT.Validation.escapeHtml(c.shortName)}</strong>
              <span class="difficulty-badge">${CRT.Validation.escapeHtml(c.difficulty)}</span>
            </div>
            <div class="circuit-card-meta">${recText}</div>
          </button>
        `;
      }).join('');

      grid.querySelectorAll('[data-select-circuit]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.selectedCreateCircuitId = btn.getAttribute('data-select-circuit');
          this.renderCreateCircuitGrid();
        });
      });
    }

    fetchCircuitsMetaHttp() {
      if (global.location.protocol !== 'http:' && global.location.protocol !== 'https:') return;
      global.fetch('/api/circuits', { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data && Array.isArray(data.circuits)) {
            this.circuitsMetaCache = data.circuits;
            if (this.currentView === 'create') this.renderCreateCircuitGrid();
          }
        })
        .catch(() => {});
    }

    openLeaderboardsView() {
      this.switchView('leaderboards');
      const filterEl = this.doc.getElementById('lb-history-filter');
      this.fetchLeaderboardsHttp(filterEl ? filterEl.value : 'all');
    }

    fetchLeaderboardsHttp(circuitFilter = 'all') {
      if (global.location.protocol !== 'http:' && global.location.protocol !== 'https:') {
        this.renderLeaderboardsFallback();
        return;
      }
      const q = circuitFilter && circuitFilter !== 'all' ? `?circuit=${encodeURIComponent(circuitFilter)}` : '';
      global.fetch(`/api/leaderboards${q}`, { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data) this.renderLeaderboards(data);
        })
        .catch(() => this.renderLeaderboardsFallback());
    }

    renderLeaderboardsFallback() {
      const fake = {
        dailyGlobalTop3: [],
        globalHistoricalTop: [],
        byCircuit: {},
        history: []
      };
      CRT.CIRCUITS.forEach((c) => {
        fake.byCircuit[c.id] = { id: c.id, name: c.name, difficulty: c.difficulty, dailyTop3: [], historicalTop3: [], record: null };
      });
      this.renderLeaderboards(fake);
    }

    renderLeaderboards(data) {
      const circuitsGrid = this.doc.getElementById('lb-circuits-grid');
      if (circuitsGrid) {
        circuitsGrid.innerHTML = CRT.CIRCUITS.map((c) => {
          const info = (data.byCircuit && data.byCircuit[c.id]) || { dailyTop3: [], historicalTop3: [], record: null };
          const rec = info.record;
          const recHtml = rec
            ? `<strong>Récord absoluto:</strong> ${CRT.formatLapMs(rec.lapMs)} · ${CRT.Validation.escapeHtml(rec.nickname)} (${CRT.Validation.escapeHtml(rec.date || '')})`
            : '<strong>Récord absoluto:</strong> Sin tiempo registrado aún';

          const renderMiniList = (rows) => {
            if (!rows || rows.length === 0) return '<p class="daily-empty">Sin tiempos</p>';
            return rows.map((e) => {
              const colorHex = CRT.resolveColorHex(e.carColor || e.car_color);
              const dorsal = this.formatDorsalBadge(e.carNumber || e.car_number);
              return `
                <div class="daily-row">
                  <span class="daily-pos">${e.position}.º</span>
                  <span class="st-dot" style="background:${colorHex}"></span>
                  <span class="daily-name">${dorsal}${CRT.Validation.escapeHtml(e.nickname)}</span>
                  <span class="daily-time">${CRT.formatLapMs(e.lapMs || e.lap_ms)}</span>
                </div>
              `;
            }).join('');
          };

          return `
            <article class="circuit-detail-card">
              <div class="circuit-card-head">
                <h3>${CRT.Validation.escapeHtml(c.name)}</h3>
                <span class="difficulty-badge">${CRT.Validation.escapeHtml(c.difficulty)}</span>
              </div>
              ${CRT.Track.renderPreviewSvg(c.id)}
              <div class="circuit-card-meta">${CRT.Validation.escapeHtml(c.description)}</div>
              <div class="circuit-record-pill">${recHtml}</div>
              <div class="circuit-mini-boards">
                <div class="mini-board">
                  <h4>Top 3 diario</h4>
                  ${renderMiniList(info.dailyTop3)}
                </div>
                <div class="mini-board">
                  <h4>Top 3 histórico</h4>
                  ${renderMiniList(info.historicalTop3)}
                </div>
              </div>
            </article>
          `;
        }).join('');
      }

      const dailyEl = this.doc.getElementById('lb-daily-global-list');
      if (dailyEl) {
        const rows = data.dailyGlobalTop3 || [];
        dailyEl.innerHTML = rows.length === 0
          ? '<p class="daily-empty">Aún no hay tiempos oficiales hoy.</p>'
          : this.buildTimesTableHtml(rows);
      }

      const histGlobalEl = this.doc.getElementById('lb-historical-global-list');
      if (histGlobalEl) {
        const rows = data.globalHistoricalTop || [];
        histGlobalEl.innerHTML = rows.length === 0
          ? '<p class="daily-empty">Aún no hay tiempos históricos registrados.</p>'
          : this.buildTimesTableHtml(rows);
      }

      const historyEl = this.doc.getElementById('lb-history-table');
      if (historyEl) {
        const rows = data.history || [];
        historyEl.innerHTML = rows.length === 0
          ? '<p class="daily-empty">Aún no hay tiempos en el historial.</p>'
          : this.buildTimesTableHtml(rows);
      }
    }

    buildTimesTableHtml(rows) {
      const body = rows.map((e) => {
        const colorKey = e.carColor || e.car_color || 'green';
        const colorHex = CRT.resolveColorHex(colorKey);
        const dorsal = this.formatDorsalBadge(e.carNumber || e.car_number);
        const colorLabel = CRT.COLOR_LABELS[colorKey] || colorHex.toUpperCase();
        return `
          <tr>
            <td><strong>${e.position}.º</strong></td>
            <td>${dorsal}${CRT.Validation.escapeHtml(e.nickname)}</td>
            <td>${CRT.Validation.escapeHtml(e.circuitName || e.circuitId || 'Montmeló')}</td>
            <td><strong>${CRT.formatLapMs(e.lapMs || e.lap_ms)}</strong></td>
            <td>${CRT.Validation.escapeHtml(e.date || e.dayKey || '—')}</td>
            <td><span class="st-dot" style="background:${colorHex}"></span> ${CRT.Validation.escapeHtml(colorLabel)}</td>
          </tr>
        `;
      }).join('');

      return `
        <table class="data-table">
          <thead>
            <tr>
              <th>Pos.</th>
              <th>Apodo</th>
              <th>Circuito</th>
              <th>Tiempo</th>
              <th>Fecha</th>
              <th>Coche</th>
            </tr>
          </thead>
          <tbody>${body}</tbody>
        </table>
      `;
    }

    openStatsView() {
      this.switchView('stats');
      if (global.location.protocol !== 'http:' && global.location.protocol !== 'https:') {
        this.renderStats({ totalRaces: 0, totalPlayers: 0, mostPlayedCircuit: null, globalBestTime: null, circuitRecords: [], championshipHistory: [] });
        return;
      }
      global.fetch('/api/stats', { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data) this.renderStats(data);
        })
        .catch(() => {});
    }

    renderStats(data) {
      const kpiGrid = this.doc.getElementById('stats-kpi-grid');
      if (kpiGrid) {
        const most = data.mostPlayedCircuit;
        const best = data.globalBestTime;
        kpiGrid.innerHTML = `
          <div class="stat-kpi-card">
            <span class="stat-kpi-label">Carreras disputadas</span>
            <strong class="stat-kpi-value">${data.totalRaces || 0}</strong>
          </div>
          <div class="stat-kpi-card">
            <span class="stat-kpi-label">Participaciones totales</span>
            <strong class="stat-kpi-value">${data.totalPlayers || 0}</strong>
          </div>
          <div class="stat-kpi-card">
            <span class="stat-kpi-label">Circuito más jugado</span>
            <strong class="stat-kpi-value">${most ? CRT.Validation.escapeHtml(most.name.split(' ')[0]) : '—'}</strong>
            <span class="stat-kpi-sub">${most ? `${most.races} carreras` : 'Sin datos'}</span>
          </div>
          <div class="stat-kpi-card">
            <span class="stat-kpi-label">Mejor tiempo global</span>
            <strong class="stat-kpi-value">${best ? CRT.formatLapMs(best.lapMs) : 'Sin tiempo'}</strong>
            <span class="stat-kpi-sub">${best ? `${CRT.Validation.escapeHtml(best.nickname)} · ${CRT.Validation.escapeHtml(best.circuitName || '')}` : 'Sin datos'}</span>
          </div>
        `;
      }

      const recGrid = this.doc.getElementById('stats-records-grid');
      if (recGrid) {
        const recordsMap = {};
        (data.circuitRecords || []).forEach((r) => { recordsMap[r.circuitId] = r.record; });
        recGrid.innerHTML = CRT.CIRCUITS.map((c) => {
          const rec = recordsMap[c.id];
          const colorHex = rec ? CRT.resolveColorHex(rec.carColor || rec.car_color) : '#64748b';
          const dorsal = rec ? this.formatDorsalBadge(rec.carNumber || rec.car_number) : '';
          return `
            <div class="stat-kpi-card">
              ${CRT.Track.renderPreviewSvg(c.id)}
              <strong>${CRT.Validation.escapeHtml(c.shortName)}</strong>
              <span class="stat-kpi-value">${rec ? CRT.formatLapMs(rec.lapMs) : 'Sin récord'}</span>
              <span class="stat-kpi-sub">${rec ? `<span class="st-dot" style="background:${colorHex}"></span> ${dorsal}${CRT.Validation.escapeHtml(rec.nickname)} (${CRT.Validation.escapeHtml(rec.date || '')})` : c.difficulty}</span>
            </div>
          `;
        }).join('');
      }

      const champList = this.doc.getElementById('stats-championships-list');
      if (champList) {
        const champs = data.championshipHistory || [];
        if (champs.length === 0) {
          champList.innerHTML = '<p class="daily-empty">Aún no se ha completado ningún campeonato.</p>';
        } else {
          champList.innerHTML = champs.map((ch) => {
            const colorHex = CRT.resolveColorHex(ch.winnerColor);
            const summary = (ch.standings || []).map((s) => `${s.position}.º ${s.carNumber ? '#' + s.carNumber + ' ' : ''}${CRT.Validation.escapeHtml(s.nickname)} (${s.points} pts)`).join(' · ');
            return `
              <div class="champ-history-row">
                <div>
                  <span class="st-dot" style="background:${colorHex}"></span>
                  <strong>🏆 ${CRT.Validation.escapeHtml(ch.winnerNickname)} (${ch.winnerPoints} pts)</strong>
                </div>
                <div class="circuit-card-meta">${summary}</div>
                <div class="circuit-card-meta">${CRT.Validation.escapeHtml(ch.date || ch.dayKey || '')}</div>
              </div>
            `;
          }).join('');
        }
      }
    }

    formatSpanishDate(dayKey) {
      if (!dayKey || !/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) return dayKey || 'Sin fecha';
      const months = [
        'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
        'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'
      ];
      const parts = dayKey.split('-');
      const year = parts[0];
      const monthIdx = parseInt(parts[1], 10) - 1;
      const day = parseInt(parts[2], 10);
      if (monthIdx < 0 || monthIdx > 11 || !Number.isFinite(day)) return dayKey;
      return `${day} de ${months[monthIdx]} de ${year}`;
    }

    openMatchHistoryView() {
      this.switchView('history');
      this.fetchMatchHistoryHttp();
    }

    fetchMatchHistoryHttp() {
      if (global.location.protocol !== 'http:' && global.location.protocol !== 'https:') {
        this.renderMatchHistory({ totalCount: 0, availableDates: [], entries: [], globalHistorical: { top3: [], top10: [], full: [] } });
        return;
      }
      const nickEl = this.doc.getElementById('history-filter-nick');
      const dateEl = this.doc.getElementById('history-filter-date');
      const circuitEl = this.doc.getElementById('history-filter-circuit');
      const modeEl = this.doc.getElementById('history-filter-mode');

      const params = [];
      if (nickEl && nickEl.value.trim()) params.push(`nickname=${encodeURIComponent(nickEl.value.trim())}`);
      if (dateEl && dateEl.value) params.push(`date=${encodeURIComponent(dateEl.value)}`);
      if (circuitEl && circuitEl.value && circuitEl.value !== 'all') params.push(`circuit=${encodeURIComponent(circuitEl.value)}`);
      if (modeEl && modeEl.value && modeEl.value !== 'all') params.push(`mode=${encodeURIComponent(modeEl.value)}`);

      const query = params.length > 0 ? `?${params.join('&')}` : '';
      global.fetch(`/api/match-history${query}`, { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data) this.renderMatchHistory(data);
        })
        .catch(() => {
          this.renderMatchHistory({ totalCount: 0, availableDates: [], entries: [], globalHistorical: { top3: [], top10: [], full: [] } });
        });
    }

    renderMatchHistory(data) {
      this.historyDataCache = data;

      // Actualizar selector de fechas manteniendo la fecha seleccionada actual
      const dateEl = this.doc.getElementById('history-filter-date');
      if (dateEl && Array.isArray(data.availableDates)) {
        const currentVal = dateEl.value;
        const opts = ['<option value="">Todas las fechas</option>'];
        data.availableDates.forEach((dk) => {
          const safeDk = CRT.Validation.escapeHtml(dk);
          const label = CRT.Validation.escapeHtml(this.formatSpanishDate(dk));
          opts.push(`<option value="${safeDk}"${dk === currentVal ? ' selected' : ''}>${label}</option>`);
        });
        dateEl.innerHTML = opts.join('');
        dateEl.value = currentVal;
      }

      const entries = Array.isArray(data.entries) ? data.entries : [];
      const countEl = this.doc.getElementById('history-results-count');
      if (countEl) {
        countEl.textContent = entries.length === 1
          ? '1 vuelta válida encontrada en el historial permanente.'
          : `${entries.length} vueltas válidas encontradas en el historial permanente.`;
      }

      const groupedEl = this.doc.getElementById('history-grouped-list');
      if (groupedEl) {
        if (entries.length === 0) {
          groupedEl.innerHTML = '<p class="daily-empty">No se encontraron vueltas válidas con los filtros seleccionados.</p>';
        } else {
          // Agrupar cronológicamente por fecha (dayKey)
          const groups = [];
          const byDate = {};
          entries.forEach((e) => {
            const dk = e.dayKey || (e.date ? String(e.date).slice(0, 10) : 'Sin fecha');
            if (!byDate[dk]) {
              byDate[dk] = [];
              groups.push(dk);
            }
            byDate[dk].push(e);
          });

          groupedEl.innerHTML = groups.map((dk) => {
            const items = byDate[dk];
            const dateHeading = CRT.Validation.escapeHtml(this.formatSpanishDate(dk));
            const rowsHtml = items.map((e) => {
              const colorHex = CRT.resolveColorHex(e.carColor || e.car_color);
              const dorsal = this.formatDorsalBadge(e.carNumber || e.car_number);
              const safeNick = CRT.Validation.escapeHtml(e.nickname);
              const safeCircuit = CRT.Validation.escapeHtml(e.circuitName || e.circuitId || 'Montmeló');
              const timePart = e.time || (e.date && String(e.date).includes(' ') ? String(e.date).split(' ')[1] : '—');
              const isChamp = e.mode === 'championship';
              const modeLabel = CRT.Validation.escapeHtml(e.modeLabel || (isChamp ? 'Campeonato' : 'Carrera única'));
              return `
                <div class="history-entry-row">
                  <span class="history-entry-time">${CRT.Validation.escapeHtml(timePart)}</span>
                  <span class="history-entry-player">
                    <span class="st-dot" style="background:${colorHex}"></span>
                    ${dorsal}${safeNick}
                  </span>
                  <span class="history-entry-circuit">${safeCircuit}</span>
                  <span class="history-entry-lap">${CRT.formatLapMs(e.lapMs || e.lap_ms)}</span>
                  <span class="mode-pill ${isChamp ? 'is-championship' : ''}">${modeLabel}</span>
                </div>
              `;
            }).join('');

            return `
              <section class="history-date-group">
                <header class="history-date-heading">
                  <span>${dateHeading}</span>
                  <span class="history-date-count">${items.length} ${items.length === 1 ? 'registro' : 'registros'}</span>
                </header>
                <div class="history-entry-list">${rowsHtml}</div>
              </section>
            `;
          }).join('');
        }
      }

      this.renderGlobalHistoricalRanking();
    }

    renderGlobalHistoricalRanking() {
      const wrap = this.doc.getElementById('history-global-ranking-wrap');
      if (!wrap) return;
      const gh = (this.historyDataCache && this.historyDataCache.globalHistorical) || { top3: [], top10: [], full: [] };
      const rows = gh[this.historyRankingScope] || [];

      if (rows.length === 0) {
        wrap.innerHTML = '<p class="daily-empty">Aún no hay tiempos registrados en la clasificación histórica global.</p>';
        return;
      }

      if (this.historyRankingScope === 'top3') {
        wrap.innerHTML = `
          <div class="podium-list">
            ${rows.map((e) => {
              const colorHex = CRT.resolveColorHex(e.carColor || e.car_color);
              const dorsal = this.formatDorsalBadge(e.carNumber || e.car_number);
              const dateLabel = CRT.Validation.escapeHtml(this.formatSpanishDate(e.dayKey));
              return `
                <div class="podium-card ${e.position === 1 ? 'is-winner' : ''}">
                  <div class="podium-rank">${e.position}.º</div>
                  <span class="st-dot" style="background:${colorHex}"></span>
                  <div class="podium-name">
                    ${dorsal}${CRT.Validation.escapeHtml(e.nickname)}
                    <div class="circuit-card-meta">${CRT.Validation.escapeHtml(e.circuitName || e.circuitId)} · ${dateLabel}</div>
                  </div>
                  <div class="podium-time">${CRT.formatLapMs(e.lapMs || e.lap_ms)}</div>
                </div>
              `;
            }).join('')}
          </div>
        `;
        return;
      }

      const body = rows.map((e) => {
        const colorHex = CRT.resolveColorHex(e.carColor || e.car_color);
        const dorsal = this.formatDorsalBadge(e.carNumber || e.car_number);
        const dateLabel = CRT.Validation.escapeHtml(this.formatSpanishDate(e.dayKey));
        return `
          <tr>
            <td><strong>${e.position}.º</strong></td>
            <td><span class="st-dot" style="background:${colorHex}"></span> ${dorsal}${CRT.Validation.escapeHtml(e.nickname)}</td>
            <td>${CRT.Validation.escapeHtml(e.circuitName || e.circuitId || 'Montmeló')}</td>
            <td><strong>${CRT.formatLapMs(e.lapMs || e.lap_ms)}</strong></td>
            <td>${dateLabel}</td>
          </tr>
        `;
      }).join('');

      wrap.innerHTML = `
        <table class="data-table">
          <thead>
            <tr>
              <th>Posición</th>
              <th>Apodo</th>
              <th>Circuito</th>
              <th>Tiempo</th>
              <th>Fecha</th>
            </tr>
          </thead>
          <tbody>${body}</tbody>
        </table>
      `;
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
          const colorHex = CRT.resolveColorHex(e.car_color || e.carColor);
          const dorsal = this.formatDorsalBadge(e.car_number || e.carNumber);
          return `
            <div class="daily-row">
              <span class="daily-pos">${e.position}.º</span>
              <span class="st-dot" style="background:${colorHex}"></span>
              <span class="daily-name">${dorsal}${safeName}</span>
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
