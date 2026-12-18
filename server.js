const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const os = require('os');
const express = require('express');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const HTTPS_PORT = Number(process.env.HTTPS_PORT || 3443);
const USE_HTTPS = process.argv.includes('--https');

const ROOT_DIR = __dirname;
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const LOGS_DIR = path.join(ROOT_DIR, 'logs');
const LOCAL_MODEL_DIR = path.join(PUBLIC_DIR, 'models', 'lite_mobilenet_v2');
const LOCAL_SEG_DIR = path.join(PUBLIC_DIR, 'models', 'segformer_ade20k');

fs.mkdirSync(LOGS_DIR, { recursive: true });

app.use(express.json({ limit: '2mb' }));
app.use(express.static(PUBLIC_DIR, {
  setHeaders: (res, filePath) => {
    if (/\.(?:html|js|css)$/i.test(filePath)) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    }
  }
}));

// Serve browser-ready TFJS, COCO-SSD, and ONNX Runtime Web bundles from node_modules
app.use('/vendor/tfjs', express.static(path.join(ROOT_DIR, 'node_modules', '@tensorflow', 'tfjs', 'dist')));
app.use('/vendor/coco-ssd', express.static(path.join(ROOT_DIR, 'node_modules', '@tensorflow-models', 'coco-ssd', 'dist')));
app.use('/vendor/ort', express.static(path.join(ROOT_DIR, 'node_modules', 'onnxruntime-web', 'dist')));

let lastNominatimRequestMs = 0;

function haversineMeters(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function bearingDegrees(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const toDeg = (rad) => (rad * 180) / Math.PI;
  const y = Math.sin(toRad(lon2 - lon1)) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(toRad(lon2 - lon1));
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

function compassDirection(deg) {
  const dirs = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
  return dirs[Math.round(deg / 45) % 8];
}

function getLanIps() {
  const interfaces = os.networkInterfaces();
  const ips = [];
  for (const list of Object.values(interfaces)) {
    for (const iface of list || []) {
      if (iface.family === 'IPv4' && !iface.internal) {
        ips.push(iface.address);
      }
    }
  }
  return ips;
}

app.get('/api/health', (req, res) => {
  const hasLocalModel = fs.existsSync(path.join(LOCAL_MODEL_DIR, 'model.json'));
  const hasSegmentationModel = fs.existsSync(path.join(LOCAL_SEG_DIR, 'model_quantized.onnx'));
  res.json({
    ok: true,
    https: Boolean(req.secure),
    hasLocalModel,
    localModelUrl: hasLocalModel ? '/models/lite_mobilenet_v2/model.json' : null,
    hasSegmentationModel,
    segmentationModelUrl: hasSegmentationModel ? '/models/segformer_ade20k/model_quantized.onnx' : null,
    lanIps: getLanIps(),
    port: req.socket?.localPort || (req.secure ? HTTPS_PORT : PORT)
  });
});

function cleanGeocodeQuery(raw) {
  let q = String(raw || '').trim();
  q = q.replace(/\b(?:near me|nearby|around me|around here|close to me|close by|nearest|closest)\b/gi, ' ');
  q = q.replace(/^(?:a|an|the|some|any)\s+/i, '');
  return q.replace(/\s+/g, ' ').trim();
}

async function waitForNominatimSlot() {
  const now = Date.now();
  const waitMs = Math.max(0, 1050 - (now - lastNominatimRequestMs));
  if (waitMs > 0) {
    await new Promise((r) => setTimeout(r, waitMs));
  }
  lastNominatimRequestMs = Date.now();
}

// Nominatim geocoding proxy with 50 km GPS viewbox bias, distance sorting, and 1 req/s rate guard
app.get('/api/geocode', async (req, res) => {
  const rawQuery = String(req.query.q || '').trim();
  const query = cleanGeocodeQuery(rawQuery) || rawQuery;
  if (!query) {
    return res.status(400).json({ error: 'Missing query parameter q' });
  }

  await waitForNominatimSlot();

  const params = new URLSearchParams({
    q: query,
    format: 'jsonv2',
    limit: '10',
    addressdetails: '1'
  });

  const lat = Number(req.query.lat);
  const lon = Number(req.query.lon);
  const hasOrigin = Number.isFinite(lat) && Number.isFinite(lon);
  if (hasOrigin) {
    // ~50 km viewbox around user's current GPS coordinates
    const dLat = 0.45;
    const dLon = 0.45 / Math.max(0.2, Math.cos((lat * Math.PI) / 180));
    params.set('viewbox', `${(lon - dLon).toFixed(5)},${(lat + dLat).toFixed(5)},${(lon + dLon).toFixed(5)},${(lat - dLat).toFixed(5)}`);
  }

  try {
    const response = await fetch(`https://nominatim.openstreetmap.org/search?${params.toString()}`, {
      headers: {
        'User-Agent': 'SmartGuideAI-Web/1.0 (assistive-navigation-project)',
        Accept: 'application/json'
      },
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) {
      return res.status(502).json({ error: `Nominatim error ${response.status}` });
    }
    const items = await response.json();
    const mapped = items.map((item) => {
      const itemLat = Number(item.lat);
      const itemLon = Number(item.lon);
      const distanceMeters = hasOrigin ? Math.round(haversineMeters(lat, lon, itemLat, itemLon)) : null;
      const bearing = hasOrigin ? Math.round(bearingDegrees(lat, lon, itemLat, itemLon)) : null;
      return {
        name: item.display_name,
        shortName: item.name || item.display_name.split(',')[0],
        lat: itemLat,
        lon: itemLon,
        type: item.type || item.class || 'place',
        distanceMeters,
        cardinal: bearing !== null ? compassDirection(bearing) : null
      };
    });

    if (hasOrigin) {
      mapped.sort((a, b) => (a.distanceMeters ?? Infinity) - (b.distanceMeters ?? Infinity));
    }

    // Deduplicate nearly identical results at the same spot/name
    const results = [];
    for (const item of mapped) {
      const duplicate = results.some(
        (existing) =>
          existing.shortName.toLowerCase() === item.shortName.toLowerCase() &&
          haversineMeters(existing.lat, existing.lon, item.lat, item.lon) < 40
      );
      if (!duplicate) results.push(item);
      if (results.length >= 5) break;
    }

    res.json({ results });
  } catch (err) {
    res.status(502).json({ error: 'Geocoding unavailable (offline or timed out)', detail: err.message });
  }
});

// Nominatim reverse geocoding for "where am I?" street orientation
app.get('/api/reverse', async (req, res) => {
  const lat = Number(req.query.lat);
  const lon = Number(req.query.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    return res.status(400).json({ error: 'Invalid coordinates' });
  }

  await waitForNominatimSlot();

  try {
    const params = new URLSearchParams({
      lat: String(lat),
      lon: String(lon),
      format: 'jsonv2',
      addressdetails: '1'
    });
    const response = await fetch(`https://nominatim.openstreetmap.org/reverse?${params.toString()}`, {
      headers: {
        'User-Agent': 'SmartGuideAI-Web/1.0 (assistive-navigation-project)',
        Accept: 'application/json'
      },
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) {
      return res.status(502).json({ error: `Nominatim reverse error ${response.status}` });
    }
    const data = await response.json();
    const addr = data.address || {};
    const street = addr.road || addr.pedestrian || addr.footway || addr.path || addr.residential || '';
    const area = addr.neighbourhood || addr.suburb || addr.quarter || addr.city_district || addr.city || addr.town || '';
    res.json({
      street,
      area,
      displayName: data.display_name || ''
    });
  } catch (err) {
    res.status(502).json({ error: 'Reverse geocoding unavailable', detail: err.message });
  }
});

function humanizeManeuver(step) {
  const m = step.maneuver || {};
  const modifier = m.modifier ? m.modifier.replace(/\s+/g, ' ').trim() : '';
  const type = (m.type || 'continue').toLowerCase();
  const roadName = (step.name || '').trim();
  const ontoRoad = roadName ? ` onto ${roadName}` : '';
  const alongRoad = roadName ? ` along ${roadName}` : '';
  const dist = Math.round(step.distance || 0);

  if (type === 'arrive') {
    return 'You have arrived at your destination';
  }
  if (type === 'depart') {
    const dir = modifier || 'forward';
    return `Head ${dir}${ontoRoad}`.trim();
  }
  if (type === 'end of road') {
    const dir = modifier ? `turn ${modifier}` : 'turn';
    return `At the end of the road, ${dir}${ontoRoad}`.trim();
  }
  if (type === 'new name') {
    const dir = modifier || 'straight';
    const distTail = dist > 0 ? `, then walk ${dist} meters` : '';
    return `Continue ${dir}${alongRoad}${distTail}`.trim();
  }
  if (type === 'fork') {
    const dir = modifier || 'straight';
    return `At the fork, keep ${dir}${ontoRoad}`.trim();
  }
  if (type === 'roundabout' || type === 'rotary') {
    const exitPart = m.exit ? `exit ${m.exit} at ` : '';
    return `Take ${exitPart}the roundabout${ontoRoad}`.trim();
  }
  if (type === 'merge') {
    const dir = modifier ? ` ${modifier}` : '';
    return `Merge${dir}${ontoRoad}`.trim();
  }
  if (type === 'turn') {
    const dir = modifier ? ` ${modifier}` : '';
    return `Turn${dir}${ontoRoad}`.trim();
  }
  const modPart = modifier ? ` ${modifier}` : '';
  return `Continue${modPart}${ontoRoad}`.trim();
}

// OSRM foot routing proxy with automatic straight-line offline fallback
app.get('/api/route', async (req, res) => {
  const fromLat = Number(req.query.fromLat);
  const fromLon = Number(req.query.fromLon);
  const toLat = Number(req.query.toLat);
  const toLon = Number(req.query.toLon);

  if (![fromLat, fromLon, toLat, toLon].every(Number.isFinite)) {
    return res.status(400).json({ error: 'Invalid coordinates' });
  }

  const osrmUrl = `https://router.project-osrm.org/route/v1/foot/${fromLon},${fromLat};${toLon},${toLat}?overview=full&geometries=geojson&steps=true`;

  try {
    const response = await fetch(osrmUrl, {
      headers: { 'User-Agent': 'SmartGuideAI-Web/1.0' },
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) {
      throw new Error(`OSRM HTTP ${response.status}`);
    }
    const data = await response.json();
    const route = data.routes && data.routes[0];
    if (!route) {
      throw new Error('No walking route returned');
    }

    const steps = [];
    for (const leg of route.legs || []) {
      for (const step of leg.steps || []) {
        const m = step.maneuver || {};
        steps.push({
          instruction: humanizeManeuver(step),
          distanceMeters: Math.round(step.distance || 0),
          durationSeconds: Math.round(step.duration || 0),
          location: m.location ? { lon: m.location[0], lat: m.location[1] } : null
        });
      }
    }

    return res.json({
      isApproximate: false,
      provider: 'OSRM Foot',
      distanceMeters: Math.round(route.distance),
      durationSeconds: Math.round(route.duration),
      coordinates: route.geometry.coordinates.map(([lon, lat]) => [lat, lon]),
      steps
    });
  } catch (err) {
    // Straight-line approximate fallback (mirrors SmartGuide-AI fallback behavior)
    const dist = Math.round(haversineMeters(fromLat, fromLon, toLat, toLon));
    const bearing = Math.round(bearingDegrees(fromLat, fromLon, toLat, toLon));
    const dir = compassDirection(bearing);
    return res.json({
      isApproximate: true,
      provider: 'Offline Straight-Line Fallback',
      fallbackReason: err.message,
      distanceMeters: dist,
      durationSeconds: Math.round(dist / 1.2),
      coordinates: [
        [fromLat, fromLon],
        [toLat, toLon]
      ],
      steps: [
        {
          instruction: `Approximate route: walk ${dir} (${bearing} degrees) for ${dist} meters`,
          distanceMeters: dist,
          durationSeconds: Math.round(dist / 1.2),
          location: { lat: toLat, lon: toLon }
        },
        {
          instruction: 'Destination ahead',
          distanceMeters: 0,
          durationSeconds: 0,
          location: { lat: toLat, lon: toLon }
        }
      ]
    });
  }
});

app.post('/api/sos', (req, res) => {
  const entry = {
    timestamp: new Date().toISOString(),
    ...(req.body || {})
  };
  const filePath = path.join(LOGS_DIR, 'emergency_share.jsonl');
  fs.appendFileSync(filePath, JSON.stringify(entry) + '\n', 'utf8');
  res.json({ logged: true, entry });
});

function listenWithFallback(createFn, initialPort, maxAttempts = 10, onListening) {
  let attempt = 0;

  function tryPort(port) {
    const server = createFn();
    server.once('error', (err) => {
      if (err.code === 'EADDRINUSE' && attempt < maxAttempts) {
        attempt += 1;
        console.warn(`Port ${port} is busy, trying port ${port + 1}...`);
        tryPort(port + 1);
        return;
      }
      console.error(`Failed to start server on port ${port}:`, err.message);
      process.exit(1);
    });
    server.listen(port, '0.0.0.0', () => onListening(port));
  }

  tryPort(initialPort);
}

function buildSelfSignedCreds() {
  const selfsigned = require('selfsigned');
  const attrs = [{ name: 'commonName', value: 'SmartGuide-AI' }];
  const altNames = [
    { type: 2, value: 'localhost' },
    { type: 7, ip: '127.0.0.1' },
    ...getLanIps().map((ip) => ({ type: 7, ip }))
  ];
  return selfsigned.generate(attrs, {
    days: 30,
    keySize: 2048,
    algorithm: 'sha256',
    extensions: [
      { name: 'basicConstraints', cA: false },
      { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
      { name: 'subjectAltName', altNames }
    ]
  });
}

function startServer() {
  // Always start HTTPS on 3443 (unless --http-only) so phones on the same Wi-Fi/hotspot work too
  if (!process.argv.includes('--http-only')) {
    const pems = buildSelfSignedCreds();
    listenWithFallback(
      () => https.createServer({ key: pems.private, cert: pems.cert }, app),
      HTTPS_PORT,
      10,
      (boundPort) => {
        console.log(`SmartGuide AI (HTTPS for Phone):`);
        console.log(`  Local: https://localhost:${boundPort}`);
        for (const ip of getLanIps()) {
          console.log(`  Phone (same Wi-Fi/hotspot): https://${ip}:${boundPort}`);
        }
      }
    );
  }

  if (!USE_HTTPS) {
    listenWithFallback(
      () => http.createServer(app),
      PORT,
      10,
      (boundPort) => {
        console.log(`SmartGuide AI (HTTP for Laptop/Tunnel): http://localhost:${boundPort}`);
      }
    );
  }
}

startServer();
