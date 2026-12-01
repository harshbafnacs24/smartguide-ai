// Layer 1 — Global GPS, Nominatim Search, Reverse Street Lookup, OSRM Walking Route & OSM Mini-Map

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

function pointToSegmentMeters(lat, lon, latA, lonA, latB, lonB) {
  const cosLat = Math.cos((lat * Math.PI) / 180);
  const metersPerDegLat = 111320;
  const metersPerDegLon = 111320 * Math.max(0.2, cosLat);

  const px = (lon - lonA) * metersPerDegLon;
  const py = (lat - latA) * metersPerDegLat;
  const bx = (lonB - lonA) * metersPerDegLon;
  const by = (latB - latA) * metersPerDegLat;

  const lenSq = bx * bx + by * by;
  if (lenSq <= 1e-6) return Math.hypot(px, py);
  const t = Math.max(0, Math.min(1, (px * bx + py * by) / lenSq));
  return Math.hypot(px - t * bx, py - t * by);
}

export class GlobalNavigationManager {
  constructor({ canvas, onStatus, onRouteUpdate, onDirectionChange, onApproachingTurn, onArrived, onRerouting, onChoices, onLog }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onStatus = onStatus;
    this.onRouteUpdate = onRouteUpdate;
    this.onDirectionChange = onDirectionChange || (() => {});
    this.onApproachingTurn = onApproachingTurn || (() => {});
    this.onArrived = onArrived || (() => {});
    this.onRerouting = onRerouting || (() => {});
    this.onChoices = onChoices;
    this.onLog = onLog || (() => {});

    this.origin = null; // { lat, lon, label, accuracyMeters, isWeak, isDemo, updatedAtMs }
    this.prevGpsFix = null;
    this.userHeadingDeg = null;
    this._sinEma = null;
    this._cosEma = null;
    this.headingSource = null;
    this.compassStarted = false;
    this._lastCompassEmitMs = 0;

    this.destination = null;
    this.route = null;
    this.currentStepIndex = 0;
    this._announcedApproachingStep = -1;
    this._arrivedAnnounced = false;
    this._offRouteStreak = 0;
    this._lastRerouteMs = 0;
    this._rerouting = false;

    this.watchId = null;
    this.tileCache = new Map();

    this.drawMiniMap();
  }

  smoothHeading(rawDeg) {
    const alpha = 0.2;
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
      if (typeof e.webkitCompassHeading === 'number' && Number.isFinite(e.webkitCompassHeading)) {
        heading = e.webkitCompassHeading;
      } else if (e.absolute === true && typeof e.alpha === 'number' && Number.isFinite(e.alpha)) {
        heading = (360 - e.alpha) % 360;
      }
      if (heading !== null) {
        this.smoothHeading((heading + 360) % 360);
        this.headingSource = 'compass';
        const now = performance.now();
        if (now - this._lastCompassEmitMs >= 250) {
          this._lastCompassEmitMs = now;
          this.onDirectionChange(this.getDirectionAlignment());
          this.drawMiniMap();
        }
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
    this.origin = { lat, lon, label, accuracyMeters: null, isWeak: true, isDemo: true, updatedAtMs: Date.now() };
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
          isDemo: false,
          updatedAtMs: Date.now()
        };
        if (typeof pos.coords.heading === 'number' && Number.isFinite(pos.coords.heading) && (pos.coords.speed ?? 1) > 0.3) {
          this.smoothHeading(pos.coords.heading);
          this.headingSource = 'gps';
        } else if (this.prevGpsFix) {
          const moved = haversineMeters(this.prevGpsFix.lat, this.prevGpsFix.lon, nextFix.lat, nextFix.lon);
          if (moved >= 2.5 && !isWeak) {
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
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 10000 }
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
    const distMeters = remaining
      ? remaining.remainingMeters
      : Math.round(haversineMeters(this.origin.lat, this.origin.lon, this.destination.lat, this.destination.lon));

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

  distanceToRouteMeters() {
    if (!this.origin || !this.route?.coordinates || this.route.coordinates.length < 2) return 0;
    const coords = this.route.coordinates;
    let minD = Infinity;
    for (let i = 0; i < coords.length - 1; i++) {
      const [latA, lonA] = coords[i];
      const [latB, lonB] = coords[i + 1];
      const d = pointToSegmentMeters(this.origin.lat, this.origin.lon, latA, lonA, latB, lonB);
      if (d < minD) minD = d;
    }
    return minD;
  }

  checkAutoAdvanceTurn() {
    if (!this.route || !this.origin || !this.destination) return;

    // 1. Arrival check
    const distToDest = haversineMeters(
      this.origin.lat,
      this.origin.lon,
      this.destination.lat,
      this.destination.lon
    );
    if (distToDest <= 15 && !this._arrivedAnnounced) {
      this._arrivedAnnounced = true;
      this.currentStepIndex = Math.max(0, this.route.steps.length - 1);
      this.onArrived({ destination: this.destination, distanceMeters: Math.round(distToDest) });
      return;
    }

    // 2. Step auto-advance & approaching turn cue
    const nextIdx = this.currentStepIndex + 1;
    const nextManeuver = this.route.steps[nextIdx];
    if (nextManeuver && nextManeuver.location) {
      const dist = haversineMeters(
        this.origin.lat,
        this.origin.lon,
        nextManeuver.location.lat,
        nextManeuver.location.lon
      );

      if (dist <= 13) {
        this.nextStep();
        return;
      }
      if (dist <= 40 && this._announcedApproachingStep !== nextIdx) {
        this._announcedApproachingStep = nextIdx;
        const cleanInst = nextManeuver.instruction.charAt(0).toLowerCase() + nextManeuver.instruction.slice(1);
        this.onApproachingTurn({
          stepIndex: nextIdx,
          distanceMeters: Math.round(dist),
          instruction: nextManeuver.instruction,
          spokenPrompt: `In ${Math.round(dist)} meters, ${cleanInst}.`
        });
      }
    }

    // 3. Off-route automatic rerouting when outdoors with solid GPS
    const now = Date.now();
    if (!this.origin.isWeak && !this.origin.isDemo && !this.route.isApproximate && !this._rerouting) {
      const devMeters = this.distanceToRouteMeters();
      if (devMeters > 45) {
        this._offRouteStreak += 1;
        if (this._offRouteStreak >= 2 && now - this._lastRerouteMs > 20000) {
          this._offRouteStreak = 0;
          this._lastRerouteMs = now;
          this._rerouting = true;
          this.onRerouting({ destination: this.destination, deviationMeters: Math.round(devMeters) });
          this.routeTo(this.destination, { isReroute: true }).finally(() => {
            this._rerouting = false;
          });
        }
      } else {
        this._offRouteStreak = 0;
      }
    }
  }

  requestLiveGps() {
    if (!('geolocation' in navigator)) {
      this.onStatus('Location API unsupported in this browser.');
      return Promise.resolve({ ok: false, unsupported: true, error: 'Geolocation unsupported' });
    }

    this.onStatus('GPS: Acquiring location...');
    const applyPosition = (pos, resolve) => {
      const acc = Math.round(pos.coords.accuracy || 999);
      const isWeak = acc > 60;
      this.origin = {
        lat: pos.coords.latitude,
        lon: pos.coords.longitude,
        label: isWeak ? 'Weak GPS' : 'Live GPS',
        accuracyMeters: acc,
        isWeak,
        isDemo: false,
        updatedAtMs: Date.now()
      };
      this.prevGpsFix = this.origin;
      this.onStatus(
        `${isWeak ? 'Weak GPS' : 'GPS Fix'}: ${this.origin.lat.toFixed(5)}, ${this.origin.lon.toFixed(5)} (±${acc}m)`
      );
      this.startWatchingGps();
      this.drawMiniMap();
      resolve({ ok: true, origin: this.origin, isWeak });
    };

    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => applyPosition(pos, resolve),
        (err) => {
          if (err.code === 1) {
            this.onStatus('GPS permission denied.');
            resolve({ ok: false, permissionDenied: true, error: err.message });
            return;
          }
          // Fallback to network/Wi-Fi location when high-accuracy GPS times out (common on laptops/indoors)
          navigator.geolocation.getCurrentPosition(
            (pos) => applyPosition(pos, resolve),
            (err2) => {
              const denied2 = err2.code === 1;
              this.onStatus(denied2 ? 'GPS permission denied.' : `GPS unavailable (${err2.message}).`);
              resolve({ ok: false, permissionDenied: denied2, error: err2.message });
            },
            { enableHighAccuracy: false, timeout: 5000, maximumAge: 60000 }
          );
        },
        { enableHighAccuracy: true, timeout: 6000, maximumAge: 5000 }
      );
    });
  }

  async ensureFreshStreetGps() {
    const stale = !this.origin || (Date.now() - (this.origin.updatedAtMs || 0) > 20000);
    if (!this.origin || this.origin.isDemo || this.origin.isWeak || stale) {
      const gpsRes = await this.requestLiveGps();
      if (!gpsRes.ok && !this.origin) {
        return { ok: false, permissionDenied: gpsRes.permissionDenied };
      }
    }
    return { ok: true, origin: this.origin };
  }

  async reverseLookupCurrentLocation() {
    const gps = await this.ensureFreshStreetGps();
    if (!gps.ok || !this.origin) {
      return { ok: false, needsGps: true, permissionDenied: gps.permissionDenied };
    }
    try {
      const params = new URLSearchParams({
        lat: String(this.origin.lat),
        lon: String(this.origin.lon)
      });
      const res = await fetch(`/api/reverse?${params.toString()}`);
      if (!res.ok) return { ok: false, origin: this.origin };
      const data = await res.json();
      return { ok: true, origin: this.origin, ...data };
    } catch (_err) {
      return { ok: false, origin: this.origin };
    }
  }

  async searchCandidates(query) {
    const clean = String(query || '').trim();
    if (!clean) return { ok: false, offline: false, results: [] };

    const gps = await this.ensureFreshStreetGps();
    if (!gps.ok) {
      return { ok: false, needsGps: true, permissionDenied: gps.permissionDenied, results: [] };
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
    let remainingMeters = 0;
    const nextStep = this.route.steps[this.currentStepIndex + 1] || null;

    if (this.origin && nextStep && nextStep.location) {
      remainingMeters += haversineMeters(
        this.origin.lat,
        this.origin.lon,
        nextStep.location.lat,
        nextStep.location.lon
      );
      for (let i = this.currentStepIndex + 1; i < this.route.steps.length; i++) {
        remainingMeters += this.route.steps[i].distanceMeters || 0;
      }
    } else if (this.origin && this.destination) {
      remainingMeters = haversineMeters(
        this.origin.lat,
        this.origin.lon,
        this.destination.lat,
        this.destination.lon
      );
    } else {
      const remainingSteps = this.route.steps.slice(this.currentStepIndex);
      remainingMeters = remainingSteps.reduce((acc, s) => acc + (s.distanceMeters || 0), 0);
    }

    remainingMeters = Math.round(remainingMeters);
    const remainingMinutes = Math.max(1, Math.round(remainingMeters / 72));
    return {
      destinationName: this.destination?.shortName || 'destination',
      remainingMeters,
      remainingMinutes,
      stepsLeft: Math.max(1, this.route.steps.length - this.currentStepIndex),
      currentStep: this.getCurrentInstruction(),
      nextStep
    };
  }

  async routeTo(dest, options = {}) {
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
    this._arrivedAnnounced = false;
    this._offRouteStreak = 0;

    this.onLog(
      `Route ready (${route.provider}): ${route.distanceMeters}m, ~${Math.max(1, Math.round(route.durationSeconds / 60))} min`
    );
    this.drawMiniMap();
    this.emitStep({ isReroute: Boolean(options.isReroute) });
    return route;
  }

  clearRoute() {
    this.destination = null;
    this.route = null;
    this.currentStepIndex = 0;
    this._announcedApproachingStep = -1;
    this._arrivedAnnounced = false;
    this._offRouteStreak = 0;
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

  emitStep(meta = {}) {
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
      step,
      isReroute: Boolean(meta.isReroute)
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
      ctx.fillText('Click "Locate me" or "Demo location" to initialize map', W / 2, H / 2);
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

    ctx.fillStyle = 'rgba(11, 15, 23, 0.28)';
    ctx.fillRect(0, 0, W, H);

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

    const step = this.getCurrentInstruction();
    if (step && step.location) {
      const { px, py } = project(step.location.lat, step.location.lon);
      ctx.fillStyle = '#f59e0b';
      ctx.beginPath();
      ctx.arc(px, py, 7, 0, Math.PI * 2);
      ctx.fill();
    }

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
