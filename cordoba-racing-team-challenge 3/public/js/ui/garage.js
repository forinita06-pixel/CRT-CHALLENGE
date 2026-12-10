(function (global) {
  'use strict';

  const CRT = (global.CRT = global.CRT || {});

  // Modal visual del Garaje 2D para personalizar el monoplaza en tiempo real.
  // No persiste en localStorage ni cookies: solo dura la carrera o campeonato actual.
  class GarageModal {
    constructor(doc, spriteBank) {
      this.doc = doc;
      this.spriteBank = spriteBank;
      this.overlay = doc.getElementById('modal-garage');
      this.canvas = doc.getElementById('garage-preview-canvas');
      this.ctx = this.canvas ? this.canvas.getContext('2d') : null;
      this.titleEl = doc.getElementById('garage-title');
      this.errorEl = doc.getElementById('garage-error');
      this.presetsEl = doc.getElementById('garage-color-presets');
      this.colorInput = doc.getElementById('garage-color-picker');
      this.numberInput = doc.getElementById('garage-number-input');
      this.liveriesEl = doc.getElementById('garage-liveries');
      this.helmetsEl = doc.getElementById('garage-helmets');
      this.effectsEl = doc.getElementById('garage-effects');
      this.applyBtn = doc.getElementById('btn-garage-apply');
      this.cancelBtn = doc.getElementById('btn-garage-cancel');
      this.randomNumBtn = doc.getElementById('btn-garage-random-num');

      this.draft = CRT.defaultCustomization(0);
      this.otherCustomizations = [];
      this.onConfirm = null;

      this.bindEvents();
    }

    bindEvents() {
      if (this.colorInput) {
        this.colorInput.addEventListener('input', () => {
          this.draft.bodyColor = CRT.resolveColorHex(this.colorInput.value);
          this.updatePreviewAndControls();
        });
      }

      if (this.numberInput) {
        this.numberInput.addEventListener('input', () => {
          const val = parseInt(this.numberInput.value, 10);
          if (Number.isFinite(val)) {
            this.draft.number = Math.max(1, Math.min(999, val));
          }
          this.updatePreviewAndControls();
        });
      }

      if (this.randomNumBtn) {
        this.randomNumBtn.addEventListener('click', () => {
          const used = new Set(this.otherCustomizations.map((c) => Number(c.number)));
          let candidate = 1 + Math.floor(Math.random() * 999);
          for (let tries = 0; tries < 50 && used.has(candidate); tries++) {
            candidate = 1 + Math.floor(Math.random() * 999);
          }
          this.draft.number = candidate;
          if (this.numberInput) this.numberInput.value = String(candidate);
          this.updatePreviewAndControls();
        });
      }

      if (this.cancelBtn) {
        this.cancelBtn.addEventListener('click', () => this.close());
      }

      if (this.applyBtn) {
        this.applyBtn.addEventListener('click', () => {
          const check = this.validateLocalDraft();
          if (!check.ok) {
            this.showError(check.error);
            return;
          }
          this.clearError();
          if (this.onConfirm) {
            const stayOpen = this.onConfirm(Object.assign({}, this.draft));
            if (stayOpen !== true) {
              this.close();
            }
          } else {
            this.close();
          }
        });
      }
    }

    open(options = {}) {
      if (!this.overlay) return;
      const base = options.initial ? Object.assign({}, options.initial) : CRT.defaultCustomization(0);
      this.draft = {
        bodyColor: CRT.resolveColorHex(base.bodyColor),
        number: Number(base.number) || 228,
        livery: base.livery || 'classic_crt',
        helmet: base.helmet || 'crt_green',
        effect: base.effect || 'none'
      };
      this.otherCustomizations = Array.isArray(options.otherCustomizations) ? options.otherCustomizations : [];
      this.onConfirm = typeof options.onConfirm === 'function' ? options.onConfirm : null;

      if (this.titleEl) {
        this.titleEl.textContent = options.title || 'Garaje · Personalizar coche';
      }
      this.clearError();
      this.renderOptions();
      if (this.colorInput) this.colorInput.value = this.draft.bodyColor;
      if (this.numberInput) this.numberInput.value = String(this.draft.number);

      this.overlay.classList.remove('hidden');
      this.updatePreviewAndControls();
    }

    isOpen() {
      return Boolean(this.overlay && !this.overlay.classList.contains('hidden'));
    }

    close() {
      if (this.overlay) this.overlay.classList.add('hidden');
      this.clearError();
    }

    showError(msg) {
      if (!this.errorEl) return;
      this.errorEl.textContent = msg;
      this.errorEl.classList.remove('hidden');
    }

    clearError() {
      if (!this.errorEl) return;
      this.errorEl.textContent = '';
      this.errorEl.classList.add('hidden');
    }

    validateLocalDraft() {
      const cat = CRT.CUSTOMIZATION_CATALOG;
      const rawNum = this.numberInput ? parseInt(this.numberInput.value, 10) : this.draft.number;
      if (!Number.isFinite(rawNum) || rawNum < cat.numberMin || rawNum > cat.numberMax) {
        return { ok: false, error: `El dorsal debe ser un número entre ${cat.numberMin} y ${cat.numberMax}.` };
      }
      this.draft.number = rawNum;

      for (let i = 0; i < this.otherCustomizations.length; i++) {
        const other = this.otherCustomizations[i];
        if (!other) continue;
        if (Number(other.number) === this.draft.number) {
          return { ok: false, error: `El dorsal #${this.draft.number} ya está ocupado en esta sala. Elige otro.` };
        }
        if (other.bodyColor && CRT.areColorsTooSimilar(this.draft.bodyColor, other.bodyColor)) {
          return { ok: false, error: 'Ese color es demasiado parecido al de otro piloto en la sala. Elige otro tono.' };
        }
      }
      return { ok: true };
    }

    renderOptions() {
      const cat = CRT.CUSTOMIZATION_CATALOG;

      if (this.presetsEl) {
        this.presetsEl.innerHTML = cat.presetColors.map((c) => {
          const blocked = this.otherCustomizations.some((o) => o && o.bodyColor && CRT.areColorsTooSimilar(c.hex, o.bodyColor));
          const active = c.hex.toLowerCase() === this.draft.bodyColor.toLowerCase();
          return `
            <button type="button" class="swatch-btn ${active ? 'is-selected' : ''} ${blocked ? 'is-blocked' : ''}"
              style="background:${c.hex}" data-garage-color="${c.hex}"
              title="${c.name}${blocked ? ' (en uso o muy parecido)' : ''}" aria-label="${c.name}">
              ${blocked ? '×' : ''}
            </button>
          `;
        }).join('');

        this.presetsEl.querySelectorAll('[data-garage-color]').forEach((btn) => {
          btn.addEventListener('click', () => {
            this.draft.bodyColor = btn.getAttribute('data-garage-color');
            if (this.colorInput) this.colorInput.value = this.draft.bodyColor;
            this.updatePreviewAndControls();
          });
        });
      }

      if (this.liveriesEl) {
        this.liveriesEl.innerHTML = cat.liveries.map((l) => `
          <button type="button" class="garage-chip ${this.draft.livery === l.id ? 'is-selected' : ''}" data-garage-livery="${l.id}">
            <strong>${l.name}</strong>
          </button>
        `).join('');
        this.liveriesEl.querySelectorAll('[data-garage-livery]').forEach((btn) => {
          btn.addEventListener('click', () => {
            this.draft.livery = btn.getAttribute('data-garage-livery');
            this.updatePreviewAndControls();
          });
        });
      }

      if (this.helmetsEl) {
        this.helmetsEl.innerHTML = cat.helmets.map((h) => `
          <button type="button" class="garage-chip ${this.draft.helmet === h.id ? 'is-selected' : ''}" data-garage-helmet="${h.id}">
            <span class="st-dot" style="background:${h.fill}"></span> ${h.name}
          </button>
        `).join('');
        this.helmetsEl.querySelectorAll('[data-garage-helmet]').forEach((btn) => {
          btn.addEventListener('click', () => {
            this.draft.helmet = btn.getAttribute('data-garage-helmet');
            this.updatePreviewAndControls();
          });
        });
      }

      if (this.effectsEl) {
        this.effectsEl.innerHTML = cat.effects.map((ef) => `
          <button type="button" class="garage-chip ${this.draft.effect === ef.id ? 'is-selected' : ''}" data-garage-effect="${ef.id}">
            ${ef.name}
          </button>
        `).join('');
        this.effectsEl.querySelectorAll('[data-garage-effect]').forEach((btn) => {
          btn.addEventListener('click', () => {
            this.draft.effect = btn.getAttribute('data-garage-effect');
            this.updatePreviewAndControls();
          });
        });
      }
    }

    updatePreviewAndControls() {
      this.renderOptions();
      const check = this.validateLocalDraft();
      if (!check.ok) {
        this.showError(check.error);
      } else {
        this.clearError();
      }
      if (this.ctx && this.canvas) {
        this.spriteBank.drawGaragePreview(this.ctx, this.canvas.width, this.canvas.height, this.draft);
      }
    }
  }

  CRT.GarageModal = GarageModal;
})(typeof window !== 'undefined' ? window : globalThis);
