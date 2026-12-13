(function (global) {
  'use strict';

  const CRT = (global.CRT = global.CRT || {});

  // Motor de audio original en tiempo real con Web Audio API.
  // Sin archivos externos ni dependencias de terceros.
  class SoundEngine {
    constructor() {
      this.ctx = null;
      this.masterGain = null;
      this.sfxGain = null;
      this.musicGain = null;
      this.muted = this.loadMutePref();
      this.unlocked = false;

      // Nodos de motor / derrape / freno continuos durante carrera
      this.engineRunning = false;
      this.engineOsc1 = null;
      this.engineOsc2 = null;
      this.engineFilter = null;
      this.engineGain = null;

      this.skidNoise = null;
      this.skidFilter = null;
      this.skidGain = null;

      this.brakeNoise = null;
      this.brakeFilter = null;
      this.brakeGain = null;

      // Música suave original para inicio, sala y podio
      this.musicTimer = null;
      this.musicStep = 0;
      this.musicPlaying = false;
    }

    loadMutePref() {
      try {
        return global.localStorage && global.localStorage.getItem('crt_muted') === '1';
      } catch (_) {
        return false;
      }
    }

    saveMutePref() {
      try {
        if (global.localStorage) {
          global.localStorage.setItem('crt_muted', this.muted ? '1' : '0');
        }
      } catch (_) {
        // Ignorar en modo privado estricto
      }
    }

    unlock() {
      const AudioCtx = global.AudioContext || global.webkitAudioContext;
      if (!AudioCtx) return false;

      if (!this.ctx) {
        this.ctx = new AudioCtx();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.muted ? 0 : 0.75;
        this.masterGain.connect(this.ctx.destination);

        this.sfxGain = this.ctx.createGain();
        this.sfxGain.gain.value = 0.85;
        this.sfxGain.connect(this.masterGain);

        this.musicGain = this.ctx.createGain();
        this.musicGain.gain.value = 0.24;
        this.musicGain.connect(this.masterGain);
      }

      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      this.unlocked = true;
      return true;
    }

    isMuted() {
      return this.muted;
    }

    toggleMute() {
      this.muted = !this.muted;
      this.saveMutePref();
      if (this.masterGain && this.ctx) {
        this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.75, this.ctx.currentTime, 0.02);
      }
      return this.muted;
    }

    createNoiseBuffer(seconds = 1.5) {
      const sampleRate = this.ctx.sampleRate;
      const length = Math.floor(sampleRate * seconds);
      const buffer = this.ctx.createBuffer(1, length, sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < length; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      return buffer;
    }

    startRaceLoops() {
      if (!this.unlock() || this.engineRunning) return;
      const now = this.ctx.currentTime;

      // Motor
      this.engineOsc1 = this.ctx.createOscillator();
      this.engineOsc2 = this.ctx.createOscillator();
      this.engineFilter = this.ctx.createBiquadFilter();
      this.engineGain = this.ctx.createGain();

      this.engineOsc1.type = 'sawtooth';
      this.engineOsc2.type = 'triangle';
      this.engineOsc1.frequency.setValueAtTime(62, now);
      this.engineOsc2.frequency.setValueAtTime(124, now);

      this.engineFilter.type = 'lowpass';
      this.engineFilter.frequency.setValueAtTime(320, now);
      this.engineGain.gain.setValueAtTime(0.001, now);

      this.engineOsc1.connect(this.engineFilter);
      this.engineOsc2.connect(this.engineFilter);
      this.engineFilter.connect(this.engineGain);
      this.engineGain.connect(this.sfxGain);

      this.engineOsc1.start(now);
      this.engineOsc2.start(now);

      // Ruido compartido para derrape y frenada
      const noiseBuf = this.createNoiseBuffer(1.5);

      this.skidNoise = this.ctx.createBufferSource();
      this.skidNoise.buffer = noiseBuf;
      this.skidNoise.loop = true;
      this.skidFilter = this.ctx.createBiquadFilter();
      this.skidFilter.type = 'bandpass';
      this.skidFilter.frequency.setValueAtTime(1350, now);
      this.skidFilter.Q.setValueAtTime(2.6, now);
      this.skidGain = this.ctx.createGain();
      this.skidGain.gain.setValueAtTime(0.0, now);
      this.skidNoise.connect(this.skidFilter);
      this.skidFilter.connect(this.skidGain);
      this.skidGain.connect(this.sfxGain);
      this.skidNoise.start(now);

      this.brakeNoise = this.ctx.createBufferSource();
      this.brakeNoise.buffer = noiseBuf;
      this.brakeNoise.loop = true;
      this.brakeFilter = this.ctx.createBiquadFilter();
      this.brakeFilter.type = 'highpass';
      this.brakeFilter.frequency.setValueAtTime(2200, now);
      this.brakeGain = this.ctx.createGain();
      this.brakeGain.gain.setValueAtTime(0.0, now);
      this.brakeNoise.connect(this.brakeFilter);
      this.brakeFilter.connect(this.brakeGain);
      this.brakeGain.connect(this.sfxGain);
      this.brakeNoise.start(now);

      this.engineRunning = true;
    }

    updateRaceLoops(car) {
      if (!this.engineRunning || !this.ctx || !car) return;
      const now = this.ctx.currentTime;
      const ratio = Math.min(1, car.speed / 470);

      const baseFreq = 58 + ratio * 155 + (car.throttleInput ? 12 : 0);
      this.engineOsc1.frequency.setTargetAtTime(baseFreq, now, 0.04);
      this.engineOsc2.frequency.setTargetAtTime(baseFreq * 1.98, now, 0.04);
      this.engineFilter.frequency.setTargetAtTime(280 + ratio * 980, now, 0.05);
      this.engineGain.gain.setTargetAtTime(0.055 + ratio * 0.09, now, 0.05);

      const skidVol = car.drifting ? Math.min(0.14, 0.04 + car.driftIntensity * 0.1) : 0;
      this.skidGain.gain.setTargetAtTime(skidVol, now, 0.03);

      const brakeVol = (car.braking && car.speed > 75) ? 0.055 : 0;
      this.brakeGain.gain.setTargetAtTime(brakeVol, now, 0.03);
    }

    stopRaceLoops() {
      if (!this.engineRunning) return;
      try {
        this.engineOsc1?.stop();
        this.engineOsc2?.stop();
        this.skidNoise?.stop();
        this.brakeNoise?.stop();
      } catch (_) {
        // Ignorar si ya estaban detenidos
      }
      this.engineOsc1 = null;
      this.engineOsc2 = null;
      this.skidNoise = null;
      this.brakeNoise = null;
      this.engineRunning = false;
    }

    playTone(freq, duration, type = 'sine', volume = 0.2, delay = 0) {
      if (!this.unlock()) return;
      const now = this.ctx.currentTime + delay;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.001, volume), now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    }

    playCountdown(isGo) {
      if (isGo) {
        this.playTone(880, 0.28, 'triangle', 0.26);
        this.playTone(1174.66, 0.34, 'sine', 0.18, 0.05);
      } else {
        this.playTone(440, 0.16, 'triangle', 0.22);
      }
    }

    playLapCross() {
      this.playTone(523.25, 0.12, 'triangle', 0.2, 0);
      this.playTone(783.99, 0.22, 'sine', 0.22, 0.09);
    }

    playInvalidLap() {
      this.playTone(230, 0.18, 'sawtooth', 0.16, 0);
      this.playTone(155, 0.28, 'sawtooth', 0.16, 0.12);
    }

    playRaceFinish() {
      this.playTone(587.33, 0.14, 'triangle', 0.2, 0);
      this.playTone(739.99, 0.14, 'triangle', 0.2, 0.11);
      this.playTone(880.0, 0.28, 'sine', 0.24, 0.22);
    }

    playPodiumCelebration() {
      const notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((n, idx) => {
        this.playTone(n, 0.24, 'triangle', 0.22, idx * 0.1);
      });
      this.playTone(1046.5, 0.55, 'sine', 0.2, 0.42);
      this.playTone(783.99, 0.55, 'sine', 0.14, 0.42);
    }

    startMenuMusic() {
      if (this.musicPlaying) return;
      if (!this.unlock()) return;

      this.musicPlaying = true;
      const progression = [
        [261.63, 329.63, 392.0], // Do mayor
        [220.0, 261.63, 329.63], // La menor
        [174.61, 220.0, 261.63], // Fa mayor
        [196.0, 246.94, 293.66]  // Sol mayor
      ];

      const scheduleStep = () => {
        if (!this.musicPlaying || !this.ctx || global.document.hidden) return;
        const chord = progression[Math.floor(this.musicStep / 4) % progression.length];
        const beatInBar = this.musicStep % 4;
        const now = this.ctx.currentTime;

        if (beatInBar === 0) {
          chord.forEach((freq) => {
            const osc = this.ctx.createOscillator();
            const g = this.ctx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(freq, now);
            g.gain.setValueAtTime(0.001, now);
            g.gain.linearRampToValueAtTime(0.075, now + 0.08);
            g.gain.exponentialRampToValueAtTime(0.0005, now + 1.45);
            osc.connect(g);
            g.connect(this.musicGain);
            osc.start(now);
            osc.stop(now + 1.5);
          });
        }

        // Arpegio suave de fondo
        const arpNote = chord[beatInBar % chord.length] * 2;
        const arpOsc = this.ctx.createOscillator();
        const arpGain = this.ctx.createGain();
        arpOsc.type = 'triangle';
        arpOsc.frequency.setValueAtTime(arpNote, now);
        arpGain.gain.setValueAtTime(0.001, now);
        arpGain.gain.linearRampToValueAtTime(0.045, now + 0.02);
        arpGain.gain.exponentialRampToValueAtTime(0.0005, now + 0.34);
        arpOsc.connect(arpGain);
        arpGain.connect(this.musicGain);
        arpOsc.start(now);
        arpOsc.stop(now + 0.36);

        this.musicStep++;
      };

      scheduleStep();
      this.musicTimer = global.setInterval(scheduleStep, 420);
    }

    stopMenuMusic() {
      this.musicPlaying = false;
      if (this.musicTimer) {
        global.clearInterval(this.musicTimer);
        this.musicTimer = null;
      }
    }
  }

  CRT.SoundEngine = SoundEngine;
})(typeof window !== 'undefined' ? window : globalThis);
