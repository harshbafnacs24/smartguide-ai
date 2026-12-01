// Layer 1 — Global GPS, Nominatim Search, OSRM Walking Route & OSM Mini-Map

export function haversineMeters(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function bearingDegrees(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const toDeg = (rad) => (rad * 180) / Math.PI;
  const y = Math.sin(toRad(lon2 - lon1)) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(toRad(lon2 - lon1));
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

export function compassName(deg) {
  const dirs = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
  return dirs[Math.round(deg / 45) % 8];
}

export function signedAngleDiff(targetDeg, userDeg) {
  return ((targetDeg - userDeg + 540) % 360) - 180;
}

export function clockFaceHour(deltaDeg) {
  const hour = ((Math.round(deltaDeg / 30) + 12) % 12);
  return hour === 0 ? 12 : hour;
}

export class GlobalNavigationManager {
  constructor({ canvas, onStatus, onRouteUpdate, onDirectionChange, onApproachingTurn, onChoices, onLog }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onStatus = onStatus;
    this.onRouteUpdate = onRouteUpdate;
    this.onDirectionChange = onDirectionChange || (() => {});
    this.onApproachingTurn = onApproachingTurn || (() => {});
    this.onChoices = onChoices;
    this.onLog = onLog || (() => {});

    this.origin = null; // { lat, lon, label, accuracyMeters, isWeak }
    this.prevGpsFix = null;
    this.userHeadingDeg = null;
    this._sinEma = null;
    this._cosEma = null;
    this.headingSource = null;
    this.compassStarted = false;
    this.destination = null;
    this.route = null;
    this.currentStepIndex = 0;
    this._announcedApproachingStep = -1;
    this.watchId = null;
    this.tileCache = new Map();

    this.drawMiniMap();
  }

  smoothHeading(rawDeg) {
    const alpha = 0.15;
    const rad = (rawDeg * Math.PI) / 180;
    const s = Math.sin(rad);
    const c = Math.cos(rad);
    this._sinEma = this._sinEma === null ? s : this._sinEma * (1 - alpha) + s * alpha;
    this._cosEma = this._cosEma === null ? c : this._cosEma * (1 - alpha) + c * alpha;
    this.userHeadingDeg = Math.round(((Math.atan2(this._sinEma, this._cosEma) * 180) / Math.PI + 360) % 360);
    return this.userHeadingDeg;
  }

  async startCompass() {
    if (this.compassStarted || typeof window === 'undefined') return;
    this.compassStarted = true;

    const handler = (e) => {
      let heading = null;
      if (typeof e.webkitCompassHeading === 'number') {
        heading = e.webkitCompassHeading;
      } else if (e.absolute && typeof e.alpha === 'number') {
        heading = (360 - e.alpha) % 360;
      } else if (typeof e.alpha === 'number' && this.headingSource !== 'gps') {
        heading = (360 - e.alpha) % 360;
      }
      if (heading !== null && Number.isFinite(heading)) {
        this.smoothHeading((heading + 360) % 360);
        this.headingSource = 'compass';
        this.onDirectionChange(this.getDirectionAlignment());
        this.drawMiniMap();
      }
    };

    try {
      if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
        const perm = await DeviceOrientationEvent.requestPermission();
        if (perm !== 'granted') return;
      }
      window.addEventListener('deviceorientationabsolute', handler, true);
      window.addEventListener('deviceorientation', handler, true);
    } catch (_e) {
      // Compass optional on desktop
    }
  }

  useDemoLocation(lat = 12.9716, lon = 77.5946, label = 'Demo Location (Indoor Sample)') {
    this.origin = { lat, lon, label, accuracyMeters: null, isWeak: true, isDemo: true };
    this.onStatus(`Demo GPS: ${lat.toFixed(4)}, ${lon.toFixed(4)} (${label})`);
    this.onLog(`GPS set to demo origin: ${label}`);
    this.drawMiniMap();
    return this.origin;
  }

  startWatchingGps() {
    if (!('geolocation' in navigator) || this.watchId !== null) return;
    this.watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const acc = Math.round(pos.coords.accuracy || 999);
        const isWeak = acc > 45;
        const nextFix = {
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
          label: isWeak ? 'Weak GPS' : 'Live GPS',
          accuracyMeters: acc,
          isWeak,
          isDemo: false
        };
        if (typeof pos.coords.heading === 'number' && Number.isFinite(pos.coords.heading)) {
          this.smoothHeading(pos.coords.heading);
          this.headingSource = 'gps';
        } else if (this.prevGpsFix) {
          const moved = haversineMeters(this.prevGpsFix.lat, this.prevGpsFix.lon, nextFix.lat, nextFix.lon);
          if (moved >= 3.0 && !isWeak) {
            this.smoothHeading(bearingDegrees(this.prevGpsFix.lat, this.prevGpsFix.lon, nextFix.lat, nextFix.lon));
            this.headingSource = 'gps';
            this.prevGpsFix = nextFix;
          }
        } else {
          this.prevGpsFix = nextFix;
        }
        this.origin = nextFix;
        this.onStatus(
          `${isWeak ? 'Weak GPS' : 'GPS Fix'}: ${this.origin.lat.toFixed(5)}, ${this.origin.lon.toFixed(5)} (±${acc}m)`
        );
        this.checkAutoAdvanceTurn();
        this.onDirectionChange(this.getDirectionAlignment());
        this.drawMiniMap();
      },
      () => {},
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 }
    );
  }

  getTargetPoint() {
    if (!this.route) return this.destination;
    const nextStep = this.route.steps[this.currentStepIndex + 1];
    if (nextStep && nextStep.location) return nextStep.location;
    return this.destination;
  }

  getDirectionAlignment() {
    if (!this.origin || !this.destination) return null;
    const target = this.getTargetPoint() || this.destination;
    const targetBearing = Math.round(bearingDegrees(this.origin.lat, this.origin.lon, target.lat, target.lon));
    const cardinal = compassName(targetBearing);
    const remaining = this.getRemainingSummary();
    const distMeters = remaining ? remaining.remainingMeters : Math.round(haversineMeters(this.origin.lat, this.origin.lon, this.destination.lat, this.destination.lon));

    if (this.userHeadingDeg === null) {
      return {
        status: 'CARDINAL',
        isRightDirection: null,
        targetBearing,
        userHeadingDeg: null,
        deltaDeg: null,
        distMeters,
        cardinal,
        spokenPrompt: `Head ${cardinal} toward ${this.destination.shortName}, ${distMeters} meters.`
      };
    }

    const diff = signedAngleDiff(targetBearing, this.userHeadingDeg);
    const absDiff = Math.abs(diff);
    const hour = clockFaceHour(diff);

    if (absDiff <= 25) {
      return {
        status: 'ON_TRACK',
        isRightDirection: true,
        targetBearing,
        userHeadingDeg: this.userHeadingDeg,
        deltaDeg: diff,
        distMeters,
        cardinal,
        spokenPrompt: `Keep going straight. ${distMeters} meters to ${this.destination.shortName}.`
      };
    }
    if (absDiff > 135) {
      return {
        status: 'WRONG_WAY',
        isRightDirection: false,
        targetBearing,
        userHeadingDeg: this.userHeadingDeg,
        deltaDeg: diff,
        distMeters,
        cardinal,
        spokenPrompt: 'You are facing the wrong way. Turn around slowly.'
      };
    }
    const dirWord = diff > 0 ? 'right' : 'left';
    if (absDiff <= 60) {
      return {
        status: diff > 0 ? 'BEAR_RIGHT' : 'BEAR_LEFT',
        isRightDirection: false,
        targetBearing,
        userHeadingDeg: this.userHeadingDeg,
        deltaDeg: diff,
        distMeters,
        cardinal,
        spokenPrompt: `Bear ${dirWord}, toward ${hour} o'clock.`
      };
    }
    return {
      status: diff > 0 ? 'TURN_RIGHT' : 'TURN_LEFT',
      isRightDirection: false,
      targetBearing,
      userHeadingDeg: this.userHeadingDeg,
      deltaDeg: diff,
      distMeters,
      cardinal,
      spokenPrompt: `Turn ${dirWord}, toward ${hour} o'clock.`
    };
  }

  checkAutoAdvanceTurn() {
    if (!this.route || !this.origin) return;
    const nextIdx = this.currentStepIndex + 1;
    const nextManeuver = this.route.steps[nextIdx];
    if (!nextManeuver || !nextManeuver.location) return;

    const dist = haversineMeters(
      this.origin.lat,
      this.origin.lon,
      nextManeuver.location.lat,
      nextManeuver.location.lon
    );

    if (dist <= 12) {
      this.nextStep();
    } else if (dist <= 40 && this._announcedApproachingStep !== nextIdx) {
      this._announcedApproachingStep = nextIdx;
      this.onApproachingTurn({
        distanceMeters: Math.round(dist),
        instruction: nextManeuver.instruction,
        spokenPrompt: `In ${Math.round(dist)} meters, ${nextManeuver.instruction.charAt(0).toLowerCase()}${nextManeuver.instruction.slice(1)}.`
      });
    }
  }

  requestLiveGps() {
    if (!('geolocation' in navigator)) {
      this.onStatus('Location API unsupported in this browser.');
      return Promise.resolve({ ok: false, unsupported: true, error: 'Geolocation unsupported' });
    }

    this.onStatus('GPS: Acquiring location...');
    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const acc = Math.round(pos.coords.accuracy || 999);
          const isWeak = acc > 45;
          this.origin = {
            lat: pos.coords.latitude,
            lon: pos.coords.longitude,
            label: isWeak ? 'Weak GPS' : 'Live GPS',
            accuracyMeters: acc,
            isWeak,
            isDemo: false
          };
          this.onStatus(
            `${isWeak ? 'Weak GPS' : 'GPS Fix'}: ${this.origin.lat.toFixed(5)}, ${this.origin.lon.toFixed(5)} (±${acc}m)`
          );
          this.startWatchingGps();
          this.drawMiniMap();
          resolve({ ok: true, origin: this.origin, isWeak });
        },
        (err) => {
          const denied = err.code === 1;
          this.onStatus(denied ? 'GPS permission denied.' : `GPS unavailable (${err.message}).`);
          resolve({ ok: false, permissionDenied: denied, error: err.message });
        },
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 15000 }
      );
    });
  }

  async searchCandidates(query) {
    const clean = String(query || '').trim();
    if (!clean) return { ok: false, offline: false, results: [] };

    if (!this.origin) {
      const gpsRes = await this.requestLiveGps();
      if (!gpsRes.ok && !this.origin) {
        return { ok: false, needsGps: true, permissionDenied: gpsRes.permissionDenied, results: [] };
      }
    }

    const params = new URLSearchParams({
      q: clean,
      lat: String(this.origin.lat),
      lon: String(this.origin.lon)
    });

    try {
      const res = await fetch(`/api/geocode?${params.toString()}`);
      const data = await res.json();
      if (!res.ok) {
        return { ok: false, offline: true, error: data.error || 'Geocoding unavailable', results: [] };
      }
      return { ok: true, offline: false, results: (data.results || []).slice(0, 3) };
    } catch (_err) {
      return { ok: false, offline: true, error: 'Internet connection required for destination search', results: [] };
    }
  }

  async searchAndRoute(query) {
    const res = await this.searchCandidates(query);
    if (!res.ok || !res.results.length) {
      this.onChoices([]);
      return { ok: false, ...res };
    }
    if (res.results.length > 1) {
      this.onChoices(res.results);
    } else {
      this.onChoices([]);
    }
    const route = await this.routeTo(res.results[0]);
    return { ok: true, route };
  }

  getRemainingSummary() {
    if (!this.route || !this.route.steps.length) return null;
    const remainingSteps = this.route.steps.slice(this.currentStepIndex);
    const remainingMeters = remainingSteps.reduce((acc, s) => acc + (s.distanceMeters || 0), 0);
    const remainingMinutes = Math.max(1, Math.round(remainingMeters / 72));
    return {
      destinationName: this.destination?.shortName || 'destination',
      remainingMeters,
      remainingMinutes,
      stepsLeft: remainingSteps.length,
      currentStep: this.getCurrentInstruction(),
      nextStep: this.route.steps[this.currentStepIndex + 1] || null
    };
  }

  async routeTo(dest) {
    if (!this.origin) this.useDemoLocation();
    this.destination = dest;

    const params = new URLSearchParams({
      fromLat: String(this.origin.lat),
      fromLon: String(this.origin.lon),
      toLat: String(dest.lat),
      toLon: String(dest.lon)
    });

    const res = await fetch(`/api/route?${params.toString()}`);
    const route = await res.json();
    this.route = route;
    this.currentStepIndex = 0;
    this._announcedApproachingStep = -1;

    this.onLog(
      `Route ready (${route.provider}): ${route.distanceMeters}m, ~${Math.max(1, Math.round(route.durationSeconds / 60))} min`
    );
    this.drawMiniMap();
    this.emitStep();
    return route;
  }

  clearRoute() {
    this.destination = null;
    this.route = null;
    this.currentStepIndex = 0;
    this._announcedApproachingStep = -1;
    this.onChoices([]);
    this.drawMiniMap();
    this.onRouteUpdate(null);
  }

  nextStep() {
    if (!this.route || !this.route.steps.length) return;
    if (this.currentStepIndex < this.route.steps.length - 1) {
      this.currentStepIndex += 1;
      this.emitStep();
      this.drawMiniMap();
    }
  }

  prevStep() {
    if (!this.route || !this.route.steps.length) return;
    if (this.currentStepIndex > 0) {
      this.currentStepIndex -= 1;
      this.emitStep();
      this.drawMiniMap();
    }
  }

  getCurrentInstruction() {
    if (!this.route || !this.route.steps.length) return null;
    return this.route.steps[this.currentStepIndex] || null;
  }

  emitStep() {
    if (!this.route) {
      this.onRouteUpdate(null);
      return;
    }
    const step = this.getCurrentInstruction();
    this.onRouteUpdate({
      destination: this.destination,
      route: this.route,
      stepIndex: this.currentStepIndex,
      totalSteps: this.route.steps.length,
      step
    });
  }

  // Convert lat/lon to Web Mercator fractional tile coordinates at zoom z
  latLonToTile(lat, lon, z) {
    const n = 2 ** z;
    const x = ((lon + 180) / 360) * n;
    const latRad = (lat * Math.PI) / 180;
    const y = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
    return { x, y };
  }

  getTileImage(z, x, y) {
    const key = `${z}/${x}/${y}`;
    if (this.tileCache.has(key)) return this.tileCache.get(key);

    const img = new Image();
    img.crossOrigin = 'anonymous';
    const entry = { img, loaded: false, failed: false };
    img.onload = () => {
      entry.loaded = true;
      this.drawMiniMap();
    };
    img.onerror = () => {
      entry.failed = true;
    };
    img.src = `https://tile.openstreetmap.org/${z}/${x}/${y}.png`;
    this.tileCache.set(key, entry);
    return entry;
  }

  drawMiniMap() {
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;

    ctx.fillStyle = '#0d1522';
    ctx.fillRect(0, 0, W, H);

    // Subtle grid fallback
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
    ctx.lineWidth = 1;
    for (let x = 0; x < W; x += 30) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H);
      ctx.stroke();
    }
    for (let y = 0; y < H; y += 30) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }

    if (!this.origin) {
      ctx.fillStyle = '#94a3b8';
      ctx.font = '14px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Click "Use GPS" or "Demo GPS" to initialize map', W / 2, H / 2);
      return;
    }

    const centerLat = this.destination
      ? (this.origin.lat + this.destination.lat) / 2
      : this.origin.lat;
    const centerLon = this.destination
      ? (this.origin.lon + this.destination.lon) / 2
      : this.origin.lon;

    const zoom = this.destination ? 15 : 16;
    const centerTile = this.latLonToTile(centerLat, centerLon, zoom);
    const tileSize = 256;

    const project = (lat, lon) => {
      const t = this.latLonToTile(lat, lon, zoom);
      return {
        px: W / 2 + (t.x - centerTile.x) * tileSize,
        py: H / 2 + (t.y - centerTile.y) * tileSize
      };
    };

    // Draw surrounding OSM tiles
    const baseTx = Math.floor(centerTile.x);
    const baseTy = Math.floor(centerTile.y);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const tx = baseTx + dx;
        const ty = baseTy + dy;
        const tile = this.getTileImage(zoom, tx, ty);
        if (tile.loaded) {
          const drawX = W / 2 + (tx - centerTile.x) * tileSize;
          const drawY = H / 2 + (ty - centerTile.y) * tileSize;
          ctx.drawImage(tile.img, drawX, drawY, tileSize, tileSize);
        }
      }
    }

    // Slight dark tint so route polyline stays high-contrast
    ctx.fillStyle = 'rgba(11, 15, 23, 0.28)';
    ctx.fillRect(0, 0, W, H);

    // Draw route polyline
    if (this.route && this.route.coordinates && this.route.coordinates.length > 1) {
      ctx.strokeStyle = this.route.isApproximate ? '#f59e0b' : '#38bdf8';
      ctx.lineWidth = 4;
      ctx.setLineDash(this.route.isApproximate ? [8, 6] : []);
      ctx.beginPath();
      this.route.coordinates.forEach(([lat, lon], idx) => {
        const { px, py } = project(lat, lon);
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Draw current active turn marker
    const step = this.getCurrentInstruction();
    if (step && step.location) {
      const { px, py } = project(step.location.lat, step.location.lon);
      ctx.fillStyle = '#f59e0b';
      ctx.beginPath();
      ctx.arc(px, py, 7, 0, Math.PI * 2);
      ctx.fill();
    }

    // Draw destination pin
    if (this.destination) {
      const { px, py } = project(this.destination.lat, this.destination.lon);
      ctx.fillStyle = '#ef4444';
      ctx.beginPath();
      ctx.arc(px, py, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    // Draw user origin pin & live heading arrow
    const userPt = project(this.origin.lat, this.origin.lon);
    if (this.userHeadingDeg !== null) {
      const rad = ((this.userHeadingDeg - 90) * Math.PI) / 180;
      ctx.strokeStyle = '#22c55e';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(userPt.px, userPt.py);
      ctx.lineTo(userPt.px + Math.cos(rad) * 24, userPt.py + Math.sin(rad) * 24);
      ctx.stroke();
    }
    ctx.fillStyle = '#22c55e';
    ctx.beginPath();
    ctx.arc(userPt.px, userPt.py, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.stroke();
  }
}
