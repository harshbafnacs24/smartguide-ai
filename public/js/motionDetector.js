// MotionDetector: Determines whether the user is walking/moving vs stationary
// Combines tilt-invariant phone accelerometer step energy with contrast-normalized background visual motion fallback.

export class MotionDetector {
  constructor(options = {}) {
    this.holdMs = options.holdMs ?? 2000;
    this.windowMs = options.windowMs ?? 1800;

    // Accelerometer state
    this.started = false;
    this.hasAccelEvents = false;
    this.lastAccelAt = 0;
    this._gravMag = null;
    this._samples = []; // [{ t, mag }]
    this.accelRms = 0;
    this.lastMovingAt = 0;
    this.lastMotionSource = 'stationary';

    // Visual background-motion fallback (32x24 luma grid)
    this.visW = 32;
    this.visH = 24;
    this.offscreen = typeof document !== 'undefined' ? document.createElement('canvas') : null;
    if (this.offscreen) {
      this.offscreen.width = this.visW;
      this.offscreen.height = this.visH;
      this.offCtx = this.offscreen.getContext('2d', { willReadFrequently: true });
    } else {
      this.offCtx = null;
    }
    this._prevLuma = null;
    this._prevMean = 0;
    this._lastVisualSampleAt = 0;
    this._visualStreak = 0;
    this.backgroundMad = 0;

    // GPS speed state
    this.gpsSpeedMps = 0;
    this.lastGpsSpeedAt = 0;

    this._onMotion = this._handleDeviceMotion.bind(this);
  }

  reset() {
    this._gravMag = null;
    this._samples = [];
    this.accelRms = 0;
    this.lastMovingAt = 0;
    this.lastMotionSource = 'stationary';
    this._prevLuma = null;
    this._prevMean = 0;
    this._lastVisualSampleAt = 0;
    this._visualStreak = 0;
    this.backgroundMad = 0;
  }

  async requestPermission() {
    if (typeof window === 'undefined' || typeof DeviceMotionEvent === 'undefined') {
      return 'unavailable';
    }
    try {
      if (typeof DeviceMotionEvent.requestPermission === 'function') {
        const perm = await DeviceMotionEvent.requestPermission();
        if (perm === 'granted') {
          this.start();
        }
        return perm;
      }
      this.start();
      return 'granted';
    } catch (_err) {
      return 'denied';
    }
  }

  start() {
    if (this.started || typeof window === 'undefined' || typeof DeviceMotionEvent === 'undefined') {
      return;
    }
    this.started = true;
    window.addEventListener('devicemotion', this._onMotion, true);
  }

  stop() {
    if (!this.started || typeof window === 'undefined') return;
    this.started = false;
    window.removeEventListener('devicemotion', this._onMotion, true);
  }

  _handleDeviceMotion(e) {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let stepMag = null;

    if (
      e.acceleration &&
      Number.isFinite(e.acceleration.x) &&
      Number.isFinite(e.acceleration.y) &&
      Number.isFinite(e.acceleration.z)
    ) {
      const mag = Math.hypot(e.acceleration.x, e.acceleration.y, e.acceleration.z);
      // Small deadband filters out stationary sensor jitter (~0.15 m/s^2)
      stepMag = Math.max(0, mag - 0.15);
    } else if (
      e.accelerationIncludingGravity &&
      Number.isFinite(e.accelerationIncludingGravity.x) &&
      Number.isFinite(e.accelerationIncludingGravity.y) &&
      Number.isFinite(e.accelerationIncludingGravity.z)
    ) {
      // Scalar magnitude is invariant to phone rotation/tilting while stationary
      const totalMag = Math.hypot(
        e.accelerationIncludingGravity.x,
        e.accelerationIncludingGravity.y,
        e.accelerationIncludingGravity.z
      );
      if (this._gravMag === null) {
        this._gravMag = totalMag;
      } else {
        this._gravMag = this._gravMag * 0.92 + totalMag * 0.08;
      }
      stepMag = Math.max(0, Math.abs(totalMag - this._gravMag) - 0.15);
    }

    if (stepMag === null) return;
    this.hasAccelEvents = true;
    this.lastAccelAt = now;

    this._samples.push({ t: now, mag: stepMag });
    const cutoff = now - this.windowMs;
    while (this._samples.length > 0 && this._samples[0].t < cutoff) {
      this._samples.shift();
    }

    if (this._samples.length < 8) return;

    let sumSq = 0;
    let peakCount = 0;
    let lastPeakT = -Infinity;
    for (const s of this._samples) {
      sumSq += s.mag * s.mag;
      if (s.mag >= 1.25 && s.t - lastPeakT >= 220) {
        peakCount += 1;
        lastPeakT = s.t;
      }
    }
    this.accelRms = Number(Math.sqrt(sumSq / this._samples.length).toFixed(2));

    // Require genuine walking cadence (>= 3 step peaks in 1.8s) or strong sustained RMS >= 0.90 m/s^2
    if (this.accelRms >= 0.90 || peakCount >= 3) {
      this.lastMovingAt = now;
      this.lastMotionSource = 'accelerometer';
    }
  }

  updateGpsSpeed(speedMps, nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now()) {
    if (!Number.isFinite(speedMps)) return;
    this.gpsSpeedMps = speedMps;
    this.lastGpsSpeedAt = nowMs;
    if (speedMps >= 0.65) {
      this.lastMovingAt = nowMs;
      this.lastMotionSource = 'gps';
    }
  }

  /**
   * Computes contrast-normalized background visual motion (excluding foreground dynamic object boxes)
   * so auto-exposure flicker or an approaching person does not trick a stationary phone into thinking the user is moving.
   */
  updateVisualMotion(sourceEl, frameW, frameH, nowMs, excludeBoxes = []) {
    if (!this.offCtx || !sourceEl || !frameW || !frameH) return;
    if (nowMs - this._lastVisualSampleAt < 180) return;
    this._lastVisualSampleAt = nowMs;

    const W = this.visW;
    const H = this.visH;
    this.offCtx.drawImage(sourceEl, 0, 0, W, H);
    const rgba = this.offCtx.getImageData(0, 0, W, H).data;
    const luma = new Float32Array(W * H);

    // Build normalized exclusion boxes for foreground dynamic objects
    const normExcludes = (excludeBoxes || []).map((b) => [
      Math.max(0, (b[0] / frameW) - 0.05) * W,
      Math.max(0, (b[1] / frameH) - 0.05) * H,
      Math.min(1, ((b[0] + b[2]) / frameW) + 0.05) * W,
      Math.min(1, ((b[1] + b[3]) / frameH) + 0.05) * H
    ]);

    let bgSum = 0;
    let bgCount = 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const idx = y * W + x;
        const p = idx * 4;
        const v = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
        luma[idx] = v;
        if (x >= 1 && x < W - 1 && y >= 1 && y < H - 1) {
          let excluded = false;
          for (const eb of normExcludes) {
            if (x >= eb[0] && x <= eb[2] && y >= eb[1] && y <= eb[3]) {
              excluded = true;
              break;
            }
          }
          if (!excluded) {
            bgSum += v;
            bgCount += 1;
          }
        }
      }
    }

    const currMean = bgCount > 0 ? bgSum / bgCount : 0;
    if (!this._prevLuma) {
      this._prevLuma = luma;
      this._prevMean = currMean;
      return;
    }

    let diffSum = 0;
    let count = 0;
    for (let y = 1; y < H - 1; y++) {
      for (let x = 1; x < W - 1; x++) {
        let excluded = false;
        for (const eb of normExcludes) {
          if (x >= eb[0] && x <= eb[2] && y >= eb[1] && y <= eb[3]) {
            excluded = true;
            break;
          }
        }
        if (excluded) continue;
        const idx = y * W + x;
        // Mean-centered difference ignores exposure/lighting shifts
        const cNow = luma[idx] - currMean;
        const cPrev = this._prevLuma[idx] - this._prevMean;
        diffSum += Math.abs(cNow - cPrev);
        count += 1;
      }
    }

    this._prevLuma = luma;
    this._prevMean = currMean;
    this.backgroundMad = count > 24 ? Number((diffSum / count).toFixed(2)) : 0;

    // Only use visual fallback when accelerometer has not reported recently
    const accelActive = this.hasAccelEvents && (nowMs - this.lastAccelAt) < 3000;
    if (!accelActive) {
      if (this.backgroundMad >= 13.0) {
        this._visualStreak += 1;
        if (this._visualStreak >= 3) {
          this.lastMovingAt = nowMs;
          this.lastMotionSource = 'visual';
        }
      } else {
        this._visualStreak = 0;
      }
    }
  }

  getState(nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now(), { forceMoving = false } = {}) {
    if (forceMoving) {
      return {
        isMoving: true,
        source: 'sim',
        accelRms: this.accelRms,
        backgroundMad: this.backgroundMad
      };
    }

    const isMoving = this.lastMovingAt > 0 && (nowMs - this.lastMovingAt) <= this.holdMs;
    return {
      isMoving,
      source: isMoving ? this.lastMotionSource : 'stationary',
      accelRms: this.accelRms,
      backgroundMad: this.backgroundMad
    };
  }
}
