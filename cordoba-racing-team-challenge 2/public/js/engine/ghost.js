(function (global) {
  'use strict';

  const CRT = (global.CRT = global.CRT || {});

  function lerpAngle(a, b, t) {
    let diff = b - a;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    return a + diff * t;
  }

  class GhostRecorder {
    constructor(sampleIntervalMs = 33) {
      this.sampleIntervalMs = sampleIntervalMs;
      this.samples = [];
      this.lastSampleMs = -Infinity;
      this.active = false;
    }

    start() {
      this.samples = [];
      this.lastSampleMs = -Infinity;
      this.active = true;
    }

    record(tMs, x, y, angle) {
      if (!this.active) return;
      if (tMs - this.lastSampleMs < this.sampleIntervalMs && this.samples.length > 0) {
        return;
      }
      this.lastSampleMs = tMs;
      this.samples.push({ t: tMs, x, y, a: angle });
    }

    finish(tMs, x, y, angle) {
      if (!this.active) return [];
      this.samples.push({ t: tMs, x, y, a: angle });
      this.active = false;
      return this.samples.slice();
    }

    discard() {
      this.active = false;
      this.samples = [];
    }
  }

  class GhostPlayer {
    constructor() {
      this.samples = [];
      this.enabled = false;
      this.cursor = 0;
    }

    load(samples) {
      if (!Array.isArray(samples) || samples.length < 2) {
        this.clear();
        return;
      }
      this.samples = samples;
      this.enabled = true;
      this.cursor = 0;
    }

    clear() {
      this.samples = [];
      this.enabled = false;
      this.cursor = 0;
    }

    sampleAt(tMs) {
      if (!this.enabled || this.samples.length < 2) return null;
      const list = this.samples;
      const last = list[list.length - 1];
      if (tMs < list[0].t || tMs > last.t) return null;

      if (this.cursor >= list.length - 1 || list[this.cursor].t > tMs) {
        this.cursor = 0;
      }
      while (this.cursor < list.length - 2 && list[this.cursor + 1].t < tMs) {
        this.cursor++;
      }

      const p0 = list[this.cursor];
      const p1 = list[this.cursor + 1];
      const span = p1.t - p0.t;
      const u = span > 0 ? Math.max(0, Math.min(1, (tMs - p0.t) / span)) : 0;

      return {
        x: p0.x + (p1.x - p0.x) * u,
        y: p0.y + (p1.y - p0.y) * u,
        angle: lerpAngle(p0.a, p1.a, u)
      };
    }
  }

  CRT.GhostRecorder = GhostRecorder;
  CRT.GhostPlayer = GhostPlayer;
})(typeof window !== 'undefined' ? window : globalThis);
