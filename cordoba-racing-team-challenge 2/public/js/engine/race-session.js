(function (global) {
  'use strict';

  const CRT = (global.CRT = global.CRT || {});

  class RaceSession {
    constructor(track, car, options = {}) {
      this.track = track;
      this.car = car;
      this.onEvent = typeof options.onEvent === 'function' ? options.onEvent : function () {};

      this.ghostRecorder = new CRT.GhostRecorder(33);
      this.ghostPlayer = new CRT.GhostPlayer();
      this.reset();
    }

    reset() {
      this.phase = 'waiting'; // waiting | countdown | practice | lap1 | lap2 | finished
      this.nextCheckpoint = 0;
      this.checkpointsPassedInLap = 0;
      this.lapInvalid = false;
      this.lapInvalidMessage = '';
      this.lapStartTimeMs = 0;
      this.currentLapMs = 0;
      this.practiceCompleted = false;
      this.lap1Ms = null;
      this.lap1Valid = false;
      this.lap2Ms = null;
      this.lap2Valid = false;
      this.bestLapMs = null;
      this.offTrackCutAccumS = 0;
      this.lastSampleS = this.car.lastProjection ? this.car.lastProjection.s : 0;
      this.bannerNotice = null; // { text, kind, expiresAtMs }
      this.ghostRecorder.discard();
      this.ghostPlayer.clear();
    }

    startPractice(nowMs) {
      this.phase = 'practice';
      this.nextCheckpoint = 0;
      this.checkpointsPassedInLap = 0;
      this.lapInvalid = false;
      this.lapInvalidMessage = '';
      this.lapStartTimeMs = nowMs;
      this.currentLapMs = 0;
      this.offTrackCutAccumS = 0;
      this.lastSampleS = this.car.lastProjection ? this.car.lastProjection.s : 0;
      this.showNotice('Vuelta de práctica en marcha', 'info', nowMs, 2400);
    }

    showNotice(text, kind, nowMs, durationMs = 2600) {
      this.bannerNotice = {
        text,
        kind,
        expiresAtMs: nowMs + durationMs
      };
    }

    getActiveNotice(nowMs) {
      if (!this.bannerNotice) return null;
      if (nowMs > this.bannerNotice.expiresAtMs) {
        this.bannerNotice = null;
        return null;
      }
      return this.bannerNotice;
    }

    isDrivingAllowed() {
      return this.phase === 'practice' || this.phase === 'lap1' || this.phase === 'lap2';
    }

    getCurrentLapLabel() {
      if (this.phase === 'practice') return 'Vuelta de práctica';
      if (this.phase === 'lap1') return 'Vuelta 1/2';
      if (this.phase === 'lap2') return 'Vuelta 2/2';
      if (this.phase === 'finished') return 'Finalizado';
      return 'Preparado';
    }

    updateAfterPhysicsStep(stepResult, nowMs) {
      if (!this.isDrivingAllowed()) return;

      this.currentLapMs = Math.max(0, nowMs - this.lapStartTimeMs);

      if (stepResult.repositioned) {
        this.showNotice('Recolocado en el último punto de control', 'warning', nowMs, 2400);
        this.offTrackCutAccumS = 0;
        this.lastSampleS = this.car.lastProjection.s;
        this.onEvent({
          type: 'reposition',
          phase: this.phase,
          x: this.car.x,
          y: this.car.y
        });
        return;
      }

      const prevX = stepResult.prevX;
      const prevY = stepResult.prevY;
      const x = stepResult.x;
      const y = stepResult.y;
      const proj = stepResult.projection;

      // Detección de recorte relevante por fuera de pista
      const deltaS = this.track.wrapDeltaS(proj.s - this.lastSampleS);
      this.lastSampleS = proj.s;
      if (proj.absDist > this.track.config.asphaltHalfWidth + 46 && deltaS > 0) {
        this.offTrackCutAccumS += deltaS;
        if (this.offTrackCutAccumS > 290 && (this.phase === 'lap1' || this.phase === 'lap2') && !this.lapInvalid) {
          this.invalidateLap('Vuelta invalidada: recorte fuera de pista', nowMs);
        }
      } else if (!proj.offTrack) {
        this.offTrackCutAccumS = Math.max(0, this.offTrackCutAccumS - 18);
      }

      // Comprobación de puntos de control secuenciales
      const cps = this.track.checkpoints;
      if (this.nextCheckpoint < cps.length) {
        const expectedGate = cps[this.nextCheckpoint];
        if (this.track.crossedGateForward(prevX, prevY, x, y, expectedGate)) {
          this.checkpointsPassedInLap++;
          this.nextCheckpoint++;
          this.car.setValidAnchor(expectedGate.x, expectedGate.y, expectedGate.angle, expectedGate.index);
          this.onEvent({
            type: 'checkpoint',
            phase: this.phase,
            checkpointIndex: expectedGate.index,
            x: expectedGate.x,
            y: expectedGate.y,
            lapElapsedMs: Math.round(this.currentLapMs)
          });
        } else {
          // ¿Se ha saltado puntos de control?
          for (let j = this.nextCheckpoint + 1; j < cps.length; j++) {
            if (this.track.crossedGateForward(prevX, prevY, x, y, cps[j])) {
              if (this.phase === 'lap1' || this.phase === 'lap2') {
                this.invalidateLap('Vuelta invalidada: punto de control omitido', nowMs);
              }
              this.nextCheckpoint = j + 1;
              this.car.setValidAnchor(cps[j].x, cps[j].y, cps[j].angle, cps[j].index);
              break;
            }
          }
        }
      }

      // Grabación del fantasma durante la primera vuelta oficial
      if (this.phase === 'lap1') {
        this.ghostRecorder.record(this.currentLapMs, x, y, stepResult.angle);
      }

      // Cruce de meta hacia delante
      if (this.track.crossedGateForward(prevX, prevY, x, y, this.track.finishLine)) {
        this.handleFinishLineCross(nowMs, x, y, stepResult.angle);
      }
    }

    invalidateLap(reason, nowMs) {
      if (this.lapInvalid) return;
      this.lapInvalid = true;
      this.lapInvalidMessage = reason;
      this.showNotice('¡Vuelta invalidada!', 'error', nowMs, 3000);
      this.onEvent({
        type: 'lap_invalid',
        phase: this.phase,
        reason
      });
    }

    handleFinishLineCross(nowMs, x, y, angle) {
      const totalCps = this.track.checkpoints.length;
      // Evita disparos falsos al cruzar la meta nada más salir desde la parrilla
      const reachedFinalSector = this.nextCheckpoint >= totalCps - 4 && this.checkpointsPassedInLap >= 4;
      if (!reachedFinalSector) {
        return;
      }

      const lapTimeMs = Math.round(nowMs - this.lapStartTimeMs);
      const allSequential = !this.lapInvalid &&
        this.checkpointsPassedInLap === totalCps &&
        this.nextCheckpoint === totalCps;

      if (this.phase === 'practice') {
        this.practiceCompleted = true;
        this.phase = 'lap1';
        this.resetLapCounters(nowMs);
        this.car.setValidAnchor(this.track.finishLine.x, this.track.finishLine.y, this.track.finishLine.angle, -1);
        this.ghostRecorder.start();
        this.showNotice('¡Comienza la vuelta 1/2 oficial!', 'success', nowMs, 2200);
        this.onEvent({
          type: 'finish_practice',
          lapMs: lapTimeMs,
          x: this.track.finishLine.x,
          y: this.track.finishLine.y
        });
        return;
      }

      if (this.phase === 'lap1') {
        if (allSequential) {
          this.lap1Valid = true;
          this.lap1Ms = lapTimeMs;
          this.bestLapMs = lapTimeMs;
          const samples = this.ghostRecorder.finish(lapTimeMs, x, y, angle);
          this.ghostPlayer.load(samples);
          this.showNotice(`Vuelta 1: ${CRT.formatLapMs(lapTimeMs)} · ¡Fantasma activado!`, 'success', nowMs, 2600);
        } else {
          this.lap1Valid = false;
          this.lap1Ms = null;
          this.ghostRecorder.discard();
          this.ghostPlayer.clear();
          this.showNotice('Vuelta 1 invalidada · Sin fantasma en vuelta 2', 'error', nowMs, 2800);
        }

        this.onEvent({
          type: 'finish_lap',
          lapNumber: 1,
          valid: allSequential,
          lapMs: allSequential ? lapTimeMs : null,
          x: this.track.finishLine.x,
          y: this.track.finishLine.y
        });

        this.phase = 'lap2';
        this.resetLapCounters(nowMs);
        this.car.setValidAnchor(this.track.finishLine.x, this.track.finishLine.y, this.track.finishLine.angle, -1);
        return;
      }

      if (this.phase === 'lap2') {
        if (allSequential) {
          this.lap2Valid = true;
          this.lap2Ms = lapTimeMs;
          if (this.bestLapMs === null || lapTimeMs < this.bestLapMs) {
            this.bestLapMs = lapTimeMs;
          }
          this.showNotice(`Meta · Vuelta 2: ${CRT.formatLapMs(lapTimeMs)}`, 'success', nowMs, 2800);
        } else {
          this.lap2Valid = false;
          this.lap2Ms = null;
          this.showNotice('Vuelta 2 invalidada', 'error', nowMs, 2800);
        }

        this.phase = 'finished';
        this.currentLapMs = allSequential ? lapTimeMs : 0;
        this.onEvent({
          type: 'finish_lap',
          lapNumber: 2,
          valid: allSequential,
          lapMs: allSequential ? lapTimeMs : null,
          x: this.track.finishLine.x,
          y: this.track.finishLine.y
        });
      }
    }

    resetLapCounters(nowMs) {
      this.nextCheckpoint = 0;
      this.checkpointsPassedInLap = 0;
      this.lapInvalid = false;
      this.lapInvalidMessage = '';
      this.lapStartTimeMs = nowMs;
      this.currentLapMs = 0;
      this.offTrackCutAccumS = 0;
    }

    getGhostPose() {
      if (this.phase !== 'lap2' || !this.ghostPlayer.enabled) return null;
      return this.ghostPlayer.sampleAt(this.currentLapMs);
    }
  }

  CRT.formatLapMs = function formatLapMs(ms) {
    if (ms === null || ms === undefined || !Number.isFinite(ms)) return 'Sin tiempo';
    const clamped = Math.max(0, Math.round(ms));
    const minutes = Math.floor(clamped / 60000);
    const seconds = Math.floor((clamped % 60000) / 1000);
    const millis = clamped % 1000;
    const secStr = seconds < 10 ? `0${seconds}` : String(seconds);
    const msStr = millis < 10 ? `00${millis}` : (millis < 100 ? `0${millis}` : String(millis));
    return `${minutes}:${secStr}.${msStr}`;
  };

  CRT.RaceSession = RaceSession;
})(typeof window !== 'undefined' ? window : globalThis);
