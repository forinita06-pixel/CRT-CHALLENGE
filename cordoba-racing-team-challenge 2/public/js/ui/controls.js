(function (global) {
  'use strict';

  const CRT = (global.CRT = global.CRT || {});

  const PREVENT_SCROLL_KEYS = new Set([
    'ArrowUp',
    'ArrowDown',
    'ArrowLeft',
    'ArrowRight',
    'Space'
  ]);

  class InputManager {
    constructor() {
      this.pressedCodes = new Set();
      this.joystickState = {
        active: false,
        dx: 0,
        dy: 0,
        magnitude: 0
      };
      this.joystickPointerId = null;
      this.joystickBase = null;
      this.joystickKnob = null;
      this.boundJoystick = false;

      this.captureKeyboard = false;
      this.onAnyInteraction = null;
      this.keyListeners = [];

      this.handleKeyDown = this.handleKeyDown.bind(this);
      this.handleKeyUp = this.handleKeyUp.bind(this);
      this.handleBlur = this.handleBlur.bind(this);

      global.addEventListener('keydown', this.handleKeyDown, { passive: false });
      global.addEventListener('keyup', this.handleKeyUp);
      global.addEventListener('blur', this.handleBlur);
    }

    setCaptureKeyboard(enabled) {
      this.captureKeyboard = Boolean(enabled);
      if (!enabled) {
        this.pressedCodes.clear();
        this.resetJoystick();
      }
    }

    subscribeKeys(fn) {
      this.keyListeners.push(fn);
      return () => {
        this.keyListeners = this.keyListeners.filter((item) => item !== fn);
      };
    }

    handleKeyDown(e) {
      if (this.onAnyInteraction) this.onAnyInteraction();

      const targetTag = (e.target && e.target.tagName) ? e.target.tagName.toUpperCase() : '';
      const isFormField = targetTag === 'INPUT' || targetTag === 'TEXTAREA' || targetTag === 'SELECT';

      if (this.captureKeyboard && !isFormField && PREVENT_SCROLL_KEYS.has(e.code)) {
        e.preventDefault();
      }

      if (!isFormField) {
        this.pressedCodes.add(e.code);
      }

      for (const fn of this.keyListeners) {
        fn('down', e);
      }
    }

    handleKeyUp(e) {
      this.pressedCodes.delete(e.code);
      for (const fn of this.keyListeners) {
        fn('up', e);
      }
    }

    handleBlur() {
      this.pressedCodes.clear();
      this.resetJoystick();
    }

    isCodeDown(code) {
      return this.pressedCodes.has(code);
    }

    getSinglePlayerInput() {
      return {
        accelerate:
          this.pressedCodes.has('KeyW') ||
          this.pressedCodes.has('ArrowUp'),
        brake:
          this.pressedCodes.has('KeyS') ||
          this.pressedCodes.has('ArrowDown'),
        left:
          this.pressedCodes.has('KeyA') ||
          this.pressedCodes.has('ArrowLeft'),
        right:
          this.pressedCodes.has('KeyD') ||
          this.pressedCodes.has('ArrowRight'),
        joystick: this.joystickState.active ? {
          active: true,
          dx: this.joystickState.dx,
          dy: this.joystickState.dy,
          magnitude: this.joystickState.magnitude
        } : null
      };
    }

    getMappedInput(binding) {
      return {
        accelerate: this.pressedCodes.has(binding.accelerate),
        brake: this.pressedCodes.has(binding.brake),
        left: this.pressedCodes.has(binding.left),
        right: this.pressedCodes.has(binding.right)
      };
    }

    bindJoystick(baseEl, knobEl) {
      if (!baseEl || !knobEl || this.boundJoystick) return;
      this.boundJoystick = true;
      this.joystickBase = baseEl;
      this.joystickKnob = knobEl;

      const updateFromClientPos = (clientX, clientY) => {
        const rect = baseEl.getBoundingClientRect();
        const cx = rect.left + rect.width * 0.5;
        const cy = rect.top + rect.height * 0.5;
        const maxRadius = Math.max(24, rect.width * 0.36);

        let rx = clientX - cx;
        let ry = clientY - cy;
        const dist = Math.hypot(rx, ry);
        const clampedDist = Math.min(maxRadius, dist);

        if (dist > 0.001) {
          rx = (rx / dist) * clampedDist;
          ry = (ry / dist) * clampedDist;
        }

        const magnitude = clampedDist / maxRadius;
        this.joystickState = {
          active: true,
          dx: rx / maxRadius,
          dy: ry / maxRadius,
          magnitude
        };
        knobEl.style.transform = `translate(${rx.toFixed(1)}px, ${ry.toFixed(1)}px)`;
      };

      const onDown = (e) => {
        e.preventDefault();
        if (this.onAnyInteraction) this.onAnyInteraction();
        this.joystickPointerId = e.pointerId;
        baseEl.classList.add('is-active');
        if (baseEl.setPointerCapture && e.pointerId !== undefined) {
          try {
            baseEl.setPointerCapture(e.pointerId);
          } catch (_) {
            // Ignorar si el navegador no soporta captura en este estado
          }
        }
        updateFromClientPos(e.clientX, e.clientY);
      };

      const onMove = (e) => {
        if (!this.joystickState.active) return;
        if (this.joystickPointerId !== null && e.pointerId !== this.joystickPointerId) return;
        e.preventDefault();
        updateFromClientPos(e.clientX, e.clientY);
      };

      const onUp = (e) => {
        if (this.joystickPointerId !== null && e.pointerId !== this.joystickPointerId) return;
        this.resetJoystick();
      };

      baseEl.addEventListener('pointerdown', onDown, { passive: false });
      global.addEventListener('pointermove', onMove, { passive: false });
      global.addEventListener('pointerup', onUp);
      global.addEventListener('pointercancel', onUp);
      baseEl.addEventListener('contextmenu', (e) => e.preventDefault());
    }

    resetJoystick() {
      this.joystickPointerId = null;
      this.joystickState = { active: false, dx: 0, dy: 0, magnitude: 0 };
      if (this.joystickBase) this.joystickBase.classList.remove('is-active');
      if (this.joystickKnob) this.joystickKnob.style.transform = 'translate(0px, 0px)';
    }

    destroy() {
      global.removeEventListener('keydown', this.handleKeyDown);
      global.removeEventListener('keyup', this.handleKeyUp);
      global.removeEventListener('blur', this.handleBlur);
    }
  }

  CRT.InputManager = InputManager;
})(typeof window !== 'undefined' ? window : globalThis);
