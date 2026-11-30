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

export class GlobalNavigationManager {
  constructor({ canvas, onStatus, onRouteUpdate, onChoices, onLog }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onStatus = onStatus;
    this.onRouteUpdate = onRouteUpdate;
    this.onChoices = onChoices;
    this.onLog = onLog || (() => {});

    this.origin = null; // { lat, lon, label }
    this.destination = null;
    this.route = null;
    this.currentStepIndex = 0;
    this.watchId = null;
    this.tileCache = new Map();

    this.drawMiniMap();
  }

  useDemoLocation(lat = 12.9716, lon = 77.5946, label = 'Bengaluru Demo Origin') {
    this.origin = { lat, lon, label };
    this.onStatus(`Demo GPS: ${lat.toFixed(4)}, ${lon.toFixed(4)} (${label})`);
    this.onLog(`GPS set to demo origin: ${label}`);
    this.drawMiniMap();
    return this.origin;
  }

  startWatchingGps() {
    if (!('geolocation' in navigator) || this.watchId !== null) return;
    this.watchId = navigator.geolocation.watchPosition(
      (pos) => {
        this.origin = {
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
          label: 'Live GPS'
        };
        this.onStatus(
          `GPS Fix: ${this.origin.lat.toFixed(5)}, ${this.origin.lon.toFixed(5)} (±${Math.round(pos.coords.accuracy)}m)`
        );
        this.checkAutoAdvanceTurn();
        this.drawMiniMap();
      },
      () => {},
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 }
    );
  }

  checkAutoAdvanceTurn() {
    if (!this.route || !this.origin) return;
    const step = this.getCurrentInstruction();
    if (!step || !step.location) return;
    const dist = haversineMeters(this.origin.lat, this.origin.lon, step.location.lat, step.location.lon);
    if (dist <= 22 && this.currentStepIndex < this.route.steps.length - 1) {
      this.nextStep();
    }
  }

  requestLiveGps() {
    if (!('geolocation' in navigator)) {
      this.onStatus('Geolocation not supported; using Demo GPS');
      return Promise.resolve(this.useDemoLocation());
    }

    this.onStatus('GPS: Acquiring location...');
    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          this.origin = {
            lat: pos.coords.latitude,
            lon: pos.coords.longitude,
            label: 'Live GPS'
          };
          this.onStatus(
            `GPS Fix: ${this.origin.lat.toFixed(5)}, ${this.origin.lon.toFixed(5)} (±${Math.round(pos.coords.accuracy)}m)`
          );
          this.onLog(`GPS acquired: ${this.origin.lat.toFixed(5)}, ${this.origin.lon.toFixed(5)}`);
          this.startWatchingGps();
          this.drawMiniMap();
          resolve(this.origin);
        },
        (err) => {
          this.onLog(`GPS unavailable (${err.message}); falling back to Demo GPS.`);
          resolve(this.useDemoLocation());
        },
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 15000 }
      );
    });
  }

  async searchCandidates(query) {
    const clean = String(query || '').trim();
    if (!clean) return [];

    if (!this.origin) {
      await this.requestLiveGps();
    }

    this.onLog(`Searching destination: "${clean}"...`);
    const params = new URLSearchParams({
      q: clean,
      lat: String(this.origin.lat),
      lon: String(this.origin.lon)
    });

    try {
      const res = await fetch(`/api/geocode?${params.toString()}`);
      const data = await res.json();
      if (!res.ok || !data.results || data.results.length === 0) {
        return [
          {
            shortName: clean,
            name: `${clean} (Approximate offline target)`,
            lat: this.origin.lat + 0.0022,
            lon: this.origin.lon + 0.0018
          }
        ];
      }
      return data.results.slice(0, 3);
    } catch (_err) {
      return [
        {
          shortName: clean,
          name: `${clean} (Offline target)`,
          lat: this.origin.lat + 0.0022,
          lon: this.origin.lon + 0.0018
        }
      ];
    }
  }

  async searchAndRoute(query) {
    const candidates = await this.searchCandidates(query);
    if (!candidates.length) return null;
    if (candidates.length > 1) {
      this.onChoices(candidates);
    } else {
      this.onChoices([]);
    }
    return await this.routeTo(candidates[0]);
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

    // Draw user origin pin
    const userPt = project(this.origin.lat, this.origin.lon);
    ctx.fillStyle = '#22c55e';
    ctx.beginPath();
    ctx.arc(userPt.px, userPt.py, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.stroke();
  }
}
