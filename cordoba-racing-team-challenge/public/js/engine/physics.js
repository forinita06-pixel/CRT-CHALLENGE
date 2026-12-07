(function (global) {
  'use strict';

  const CRT = (global.CRT = global.CRT || {});

  const PHYSICS_CONFIG = {
    fixedDt: 1 / 60,
    carRadius: 15,
    maxForwardSpeed: 470,
    maxReverseSpeed: 145,
    accelForce: 440,
    brakeForce: 820,
    reverseForce: 260,
    coastDecel: 145,
    aeroDrag: 0.00055,
    baseTurnRate: 4.55,
    highSpeedTurnFactor: 0.85,
    joystickTurnRate: 6.4,
    lateralGrip: 11.2,
    driftSlipThreshold: 76,
    offTrackRepositionSeconds: 2.8,
    stuckRepositionSeconds: 2.2,
    stuckSpeedThreshold: 38
  };

  function clamp(val, min, max) {
    return val < min ? min : (val > max ? max : val);
  }

  function normalizeAngle(a) {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }

  class CarPhysics {
    constructor(track, color = 'green', slotIndex = 0) {
      this.track = track;
      this.color = color;
      this.slotIndex = slotIndex;
      this.resetToGrid(slotIndex);
    }

    resetToGrid(slotIndex = this.slotIndex) {
      this.slotIndex = slotIndex;
      const slot = this.track.getGridSlot(slotIndex);
      this.x = slot.x;
      this.y = slot.y;
      this.angle = slot.angle;
      this.vx = 0;
      this.vy = 0;
      this.forwardSpeed = 0;
      this.lateralSpeed = 0;
      this.speed = 0;
      this.steerInput = 0;
      this.throttleInput = 0;
      this.brakeInput = 0;
      this.surface = 'asphalt';
      this.drifting = false;
      this.driftIntensity = 0;
      this.braking = false;
      this.reversing = false;
      this.hitWall = false;
      this.offTrackTimer = 0;
      this.stuckTimer = 0;
      this.lastSampleIndex = -1;
      this.lastProjection = this.track.projectPoint(this.x, this.y, -1);
      this.lastSampleIndex = this.lastProjection.sampleIndex;
      this.lastValidAnchor = {
        x: slot.x,
        y: slot.y,
        angle: slot.angle,
        checkpointIndex: -1
      };
    }

    setValidAnchor(x, y, angle, checkpointIndex) {
      this.lastValidAnchor = { x, y, angle, checkpointIndex };
    }

    repositionToAnchor() {
      const a = this.lastValidAnchor;
      this.x = a.x;
      this.y = a.y;
      this.angle = a.angle;
      this.vx = 0;
      this.vy = 0;
      this.forwardSpeed = 0;
      this.lateralSpeed = 0;
      this.speed = 0;
      this.drifting = false;
      this.driftIntensity = 0;
      this.offTrackTimer = 0;
      this.stuckTimer = 0;
      this.lastSampleIndex = -1;
      this.lastProjection = this.track.projectPoint(this.x, this.y, -1);
      this.lastSampleIndex = this.lastProjection.sampleIndex;
    }

    step(input, dt = PHYSICS_CONFIG.fixedDt, allowDrive = true) {
      const prevX = this.x;
      const prevY = this.y;

      const joy = allowDrive && input.joystick && input.joystick.active ? input.joystick : null;
      const useJoy = Boolean(joy && joy.magnitude > 0.12);

      let throttle = allowDrive && input.accelerate ? 1 : 0;
      let brake = allowDrive && input.brake ? 1 : 0;
      let steer = allowDrive ? ((input.right ? 1 : 0) - (input.left ? 1 : 0)) : 0;
      let joyAngleDiff = 0;

      if (useJoy) {
        const targetAngle = Math.atan2(joy.dy, joy.dx);
        joyAngleDiff = normalizeAngle(targetAngle - this.angle);
        steer = clamp(joyAngleDiff / 0.45, -1, 1);
        throttle = clamp(joy.magnitude * 1.15, 0.25, 1.0);
        brake = 0;
      }

      this.throttleInput = throttle;
      this.brakeInput = brake;
      this.steerInput = steer;
      this.hitWall = false;

      const projBefore = this.lastProjection || this.track.projectPoint(this.x, this.y, this.lastSampleIndex);
      const surface = projBefore.surface;
      this.surface = surface;

      let speedCapFactor = 1.0;
      let accelFactor = 1.0;
      let gripFactor = 1.0;
      let surfaceDrag = 0;

      if (surface === 'kerb') {
        speedCapFactor = 0.96;
        accelFactor = 0.95;
        gripFactor = 0.93;
      } else if (surface === 'grass') {
        speedCapFactor = 0.44;
        accelFactor = 0.55;
        gripFactor = 0.60;
        surfaceDrag = 240;
      } else if (surface === 'gravel') {
        speedCapFactor = 0.34;
        accelFactor = 0.45;
        gripFactor = 0.50;
        surfaceDrag = 340;
      }

      const cosA = Math.cos(this.angle);
      const sinA = Math.sin(this.angle);
      let vFwd = this.vx * cosA + this.vy * sinA;
      let vLat = -this.vx * sinA + this.vy * cosA;

      const maxFwd = PHYSICS_CONFIG.maxForwardSpeed * speedCapFactor;
      const maxRev = PHYSICS_CONFIG.maxReverseSpeed * Math.max(0.55, speedCapFactor);

      this.braking = false;
      this.reversing = false;

      if (useJoy && Math.abs(joyAngleDiff) > 2.05 && vFwd > 170) {
        // Giro cerrado en sentido opuesto: frena suavemente mientras gira hacia la nueva dirección
        vFwd = Math.max(0, vFwd - PHYSICS_CONFIG.brakeForce * 0.65 * dt);
        this.braking = true;
      } else if (throttle > 0) {
        // Curva progresiva: más empuje en salida, suavizado cerca de la punta
        const ratio = clamp(Math.max(0, vFwd) / maxFwd, 0, 1);
        const curveBoost = 1.15 - 0.42 * ratio;
        vFwd += PHYSICS_CONFIG.accelForce * throttle * accelFactor * curveBoost * dt;
      }

      if (brake > 0) {
        if (vFwd > 14) {
          vFwd = Math.max(0, vFwd - PHYSICS_CONFIG.brakeForce * dt);
          this.braking = true;
        } else {
          vFwd -= PHYSICS_CONFIG.reverseForce * accelFactor * dt;
          this.reversing = true;
        }
      }

      if (throttle === 0 && brake === 0) {
        if (vFwd > 0) {
          vFwd = Math.max(0, vFwd - PHYSICS_CONFIG.coastDecel * dt);
        } else if (vFwd < 0) {
          vFwd = Math.min(0, vFwd + PHYSICS_CONFIG.coastDecel * dt);
        }
      }

      // Resistencia aerodinámica y de superficie
      if (surfaceDrag > 0) {
        if (vFwd > 0) vFwd = Math.max(0, vFwd - surfaceDrag * dt);
        else if (vFwd < 0) vFwd = Math.min(0, vFwd + surfaceDrag * dt);
      }
      vFwd -= vFwd * Math.abs(vFwd) * PHYSICS_CONFIG.aeroDrag * dt;
      vFwd = clamp(vFwd, -maxRev, maxFwd);

      // Dirección sensible y predecible
      const absFwd = Math.abs(vFwd);
      if (useJoy) {
        const maxStep = PHYSICS_CONFIG.joystickTurnRate * dt;
        this.angle = normalizeAngle(this.angle + clamp(joyAngleDiff, -maxStep, maxStep));
      } else if (steer !== 0 && (absFwd > 2 || throttle > 0 || brake > 0)) {
        const speedNorm = clamp(Math.max(absFwd, 80) / 220, 0.38, 1.0);
        const highSpeedDamp = 1.0 - (1.0 - PHYSICS_CONFIG.highSpeedTurnFactor) * clamp(absFwd / PHYSICS_CONFIG.maxForwardSpeed, 0, 1);
        const reverseSign = vFwd >= -4 ? 1 : -1;
        this.angle = normalizeAngle(
          this.angle + steer * PHYSICS_CONFIG.baseTurnRate * speedNorm * highSpeedDamp * reverseSign * dt
        );
      }

      // Recalcular ejes tras girar para generar derrape moderado controlado
      const cosN = Math.cos(this.angle);
      const sinN = Math.sin(this.angle);
      // Convertir velocidad anterior a los nuevos ejes locales manteniendo parte del deslizamiento lateral
      const worldVx = vFwd * cosA - vLat * sinA;
      const worldVy = vFwd * sinA + vLat * cosA;
      let newFwd = worldVx * cosN + worldVy * sinN;
      let newLat = -worldVx * sinN + worldVy * cosN;

      // Adherencia lateral (un poco más suelta en curva rápida para derrape arcade agradable)
      const turnSlipPenalty = (Math.abs(steer) > 0 && absFwd > 260) ? 0.84 : 1.0;
      const grip = PHYSICS_CONFIG.lateralGrip * gripFactor * turnSlipPenalty;
      newLat *= Math.exp(-grip * dt);

      this.vx = newFwd * cosN - newLat * sinN;
      this.vy = newFwd * sinN + newLat * cosN;
      this.forwardSpeed = newFwd;
      this.lateralSpeed = newLat;
      this.speed = Math.hypot(this.vx, this.vy);

      const slipMag = Math.abs(newLat);
      this.drifting = slipMag > PHYSICS_CONFIG.driftSlipThreshold && this.speed > 170;
      this.driftIntensity = clamp((slipMag - PHYSICS_CONFIG.driftSlipThreshold) / 140, 0, 1);

      this.x += this.vx * dt;
      this.y += this.vy * dt;

      // Proyección y colisión suave con barreras
      let proj = this.track.projectPoint(this.x, this.y, this.lastSampleIndex);
      const maxAllowedDist = this.track.config.barrierOffset - PHYSICS_CONFIG.carRadius;
      if (proj.absDist > maxAllowedDist) {
        this.hitWall = true;
        const sign = proj.signedDist >= 0 ? 1 : -1;
        const excess = proj.absDist - maxAllowedDist;
        this.x -= proj.sample.nx * sign * excess;
        this.y -= proj.sample.ny * sign * excess;

        const vn = this.vx * proj.sample.nx + this.vy * proj.sample.ny;
        if (vn * sign > 0) {
          this.vx -= proj.sample.nx * vn * 1.12;
          this.vy -= proj.sample.ny * vn * 1.12;
          // Fricción moderada contra la barrera sin bloquear el deslizamiento
          this.vx *= 0.78;
          this.vy *= 0.78;
          this.speed = Math.hypot(this.vx, this.vy);
        }
        proj = this.track.projectPoint(this.x, this.y, proj.sampleIndex);
      }

      this.lastProjection = proj;
      this.lastSampleIndex = proj.sampleIndex;
      this.surface = proj.surface;

      // Temporizadores de salida de pista o atasco para recolocación automática
      let repositioned = false;
      if (allowDrive) {
        if (proj.offTrack) {
          this.offTrackTimer += dt;
        } else {
          this.offTrackTimer = Math.max(0, this.offTrackTimer - dt * 1.8);
        }

        const nearWallOrOff = proj.absDist > this.track.config.asphaltHalfWidth + 12;
        if (nearWallOrOff && this.speed < PHYSICS_CONFIG.stuckSpeedThreshold && (throttle > 0 || brake > 0)) {
          this.stuckTimer += dt;
        } else {
          this.stuckTimer = Math.max(0, this.stuckTimer - dt * 2.0);
        }

        if (
          this.offTrackTimer >= PHYSICS_CONFIG.offTrackRepositionSeconds ||
          this.stuckTimer >= PHYSICS_CONFIG.stuckRepositionSeconds
        ) {
          this.repositionToAnchor();
          repositioned = true;
        }
      }

      return {
        prevX,
        prevY,
        x: this.x,
        y: this.y,
        angle: this.angle,
        projection: this.lastProjection,
        repositioned,
        hitWall: this.hitWall
      };
    }
  }

  class Camera2D {
    constructor() {
      this.x = 1650;
      this.y = 420;
      this.zoom = 1.0;
      this.initialized = false;
    }

    snapTo(car) {
      this.x = car.x;
      this.y = car.y;
      this.initialized = true;
    }

    update(car, viewportWidth, viewportHeight, dt) {
      if (!this.initialized) {
        this.snapTo(car);
      }

      // Escala equilibrada para mostrar suficiente pista y anticipar curvas sin enseñar todo el circuito
      const minDim = Math.min(viewportWidth, viewportHeight);
      const maxDim = Math.max(viewportWidth, viewportHeight);
      let baseZoom = 0.88;
      if (viewportWidth < 460) {
        // Columnas del modo local o móviles muy compactos
        baseZoom = clamp(viewportWidth / 640, 0.52, 0.78);
      } else if (maxDim < 920) {
        baseZoom = clamp(minDim / 520, 0.65, 0.92);
      } else {
        baseZoom = clamp(minDim / 780, 0.80, 1.05);
      }

      // Ligero alejamiento a alta velocidad para anticipar mejor las frenadas
      const speedRatio = clamp(car.speed / PHYSICS_CONFIG.maxForwardSpeed, 0, 1);
      const targetZoom = baseZoom * (1.0 - 0.13 * speedRatio);
      this.zoom += (targetZoom - this.zoom) * Math.min(1, dt * 4.5);

      // Look-ahead en el sentido de la marcha y orientación
      const lookDist = 75 + 150 * speedRatio;
      const dirX = car.speed > 40 ? car.vx / car.speed : Math.cos(car.angle);
      const dirY = car.speed > 40 ? car.vy / car.speed : Math.sin(car.angle);
      const targetX = car.x + dirX * lookDist;
      const targetY = car.y + dirY * lookDist;

      const followAlpha = 1 - Math.exp(-7.5 * dt);
      this.x += (targetX - this.x) * followAlpha;
      this.y += (targetY - this.y) * followAlpha;
    }
  }

  CRT.PHYSICS_CONFIG = PHYSICS_CONFIG;
  CRT.CarPhysics = CarPhysics;
  CRT.Camera2D = Camera2D;
})(typeof window !== 'undefined' ? window : globalThis);
