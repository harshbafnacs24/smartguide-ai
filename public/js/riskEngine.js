// Layer 2 — Walkable-Space RiskEngine, Multi-Frame Tracking, Relevance Filtering & Spoken Phrasing

const REAL_HEIGHT_PRIORS_M = {
  // Humans & animals
  person: 1.65,
  animal: 0.6,
  dog: 0.55,
  cat: 0.3,
  bird: 0.25,
  horse: 1.6,
  sheep: 0.85,
  cow: 1.4,
  bear: 1.5,
  elephant: 2.8,
  zebra: 1.4,
  giraffe: 4.0,

  // Vehicles & street infrastructure
  bicycle: 1.05,
  car: 1.5,
  motorcycle: 1.1,
  bus: 3.0,
  truck: 2.8,
  train: 3.6,
  airplane: 4.0,
  boat: 2.0,
  'traffic light': 0.8,
  'stop sign': 0.75,
  'fire hydrant': 0.75,
  'parking meter': 1.1,
  pole: 2.2,
  tree: 2.8,
  ashcan: 0.85,
  'trash bin': 0.85,
  booth: 2.2,
  fountain: 1.2,
  rock: 0.6,
  sculpture: 1.6,
  barrel: 0.9,

  // Structural hazards, doors & stairs
  wall: 2.1,
  door: 2.05,
  stairs: 1.2,
  escalator: 1.5,
  step: 0.25,
  fence: 1.2,
  pillar: 2.5,
  railing: 1.0,
  'glass window': 1.4,
  radiator: 0.75,
  pothole: 0.25,
  puddle: 0.2,

  // Furniture
  bench: 0.85,
  chair: 0.85,
  stool: 0.65,
  couch: 0.85,
  ottoman: 0.45,
  bed: 0.7,
  'dining table': 0.78,
  desk: 0.75,
  'coffee table': 0.48,
  counter: 0.95,
  cabinet: 1.4,
  shelf: 1.6,
  wardrobe: 1.9,
  fireplace: 1.2,
  'potted plant': 0.7,

  // Appliances & bathroom/kitchen fixtures
  refrigerator: 1.75,
  oven: 0.85,
  stove: 0.9,
  microwave: 0.35,
  toaster: 0.22,
  dishwasher: 0.85,
  washer: 0.85,
  sink: 0.85,
  toilet: 0.75,
  bathtub: 0.6,
  shower: 1.9,
  machine: 1.6,

  // Electronics & screens
  tv: 0.65,
  monitor: 0.42,
  laptop: 0.28,
  keyboard: 0.15,
  mouse: 0.05,
  remote: 0.18,
  'cell phone': 0.15,
  lamp: 0.6,
  fan: 0.5,

  // Common day-to-day items
  bottle: 0.24,
  cup: 0.12,
  'wine glass': 0.18,
  fork: 0.18,
  knife: 0.22,
  spoon: 0.18,
  bowl: 0.12,
  plate: 0.05,
  pot: 0.25,
  tray: 0.08,
  banana: 0.15,
  apple: 0.1,
  sandwich: 0.1,
  orange: 0.09,
  broccoli: 0.15,
  carrot: 0.18,
  'hot dog': 0.08,
  pizza: 0.08,
  donut: 0.09,
  cake: 0.14,
  food: 0.15,
  book: 0.25,
  box: 0.45,
  basket: 0.35,
  bag: 0.4,
  backpack: 0.5,
  handbag: 0.35,
  suitcase: 0.65,
  umbrella: 0.85,
  tie: 0.45,
  clock: 0.32,
  vase: 0.3,
  scissors: 0.18,
  'teddy bear': 0.35,
  'hair drier': 0.22,
  toothbrush: 0.18,
  frisbee: 0.25,
  skis: 1.6,
  snowboard: 1.5,
  'sports ball': 0.24,
  kite: 0.6,
  'baseball bat': 0.85,
  'baseball glove': 0.25,
  skateboard: 0.2,
  surfboard: 1.8,
  'tennis racket': 0.68,
  mirror: 0.9,
  curtain: 2.0,
  towel: 0.5,
  blanket: 0.35,
  pillow: 0.3,
  toy: 0.3,
  clothing: 0.7,
  painting: 0.6,
  poster: 0.6,
  board: 0.9
};

const FRIENDLY_NAMES = {
  'dining table': 'table',
  'coffee table': 'coffee table',
  'potted plant': 'plant',
  tv: 'screen',
  couch: 'sofa',
  motorcycle: 'motorbike',
  ashcan: 'trash bin',
  'cell phone': 'phone',
  'wine glass': 'glass',
  'sports ball': 'ball',
  'teddy bear': 'toy'
};

const VEHICLE_CLASSES = new Set(['car', 'bus', 'truck', 'motorcycle', 'bicycle', 'train']);
const STAIR_CLASSES = new Set(['stairs', 'escalator', 'step']);
const DOOR_CLASSES = new Set(['door']);

// Small tabletop, handheld, or wall-mounted items: tracked & queryable,
// but suppressed from proactive walking alerts unless directly blocking floor path at close range.
const BACKGROUND_ITEM_CLASSES = new Set([
  'bottle', 'cup', 'wine glass', 'fork', 'knife', 'spoon', 'bowl', 'plate', 'pot', 'tray',
  'banana', 'apple', 'sandwich', 'orange', 'broccoli', 'carrot', 'hot dog', 'pizza', 'donut', 'cake', 'food',
  'book', 'mouse', 'remote', 'keyboard', 'cell phone', 'clock', 'vase', 'scissors',
  'teddy bear', 'hair drier', 'toothbrush', 'tie', 'pillow', 'towel', 'blanket',
  'painting', 'poster', 'board', 'mirror', 'lamp', 'fan', 'tv', 'monitor', 'laptop',
  'toaster', 'microwave', 'curtain', 'clothing', 'frisbee', 'kite', 'baseball glove', 'tennis racket'
]);

function capitalize(str) {
  if (!str) return '';
  return str.charAt(0).toUpperCase() + str.slice(1);
}

export function friendlyObjectName(label) {
  const clean = FRIENDLY_NAMES[label] || label || 'obstacle';
  return capitalize(clean);
}

export function formatSpokenDistance(meters) {
  if (!Number.isFinite(meters)) return 'ahead';
  if (meters < 0.95) return 'less than 1 meter';
  const rounded = Math.round(meters);
  return rounded === 1 ? '1 meter' : `${rounded} meters`;
}

export class RiskEngine {
  constructor() {
    this.nextTrackId = 1;
    this.tracks = [];
    this.announcedTrackIds = new Set();
    this.lastScanAdvanceMs = 0;
    this.latestDecision = null;
    this.latestSceneContext = null;

    // Hysteresis state
    this._stableDecision = null;
    this._pendingKey = null;
    this._pendingSinceMs = 0;
    this._stairsCenterStreak = 0;
  }

  reset() {
    this.tracks = [];
    this.announcedTrackIds.clear();
    this.latestDecision = null;
    this.latestSceneContext = null;
    this._stableDecision = null;
    this._pendingKey = null;
    this._pendingSinceMs = 0;
    this._stairsCenterStreak = 0;
  }

  estimateDistance(det, frameWidth, frameHeight) {
    if (typeof det.distanceHint === 'number' && Number.isFinite(det.distanceHint)) {
      return {
        distanceMeters: Number(Math.max(0.4, Math.min(12.0, det.distanceHint)).toFixed(2)),
        distanceUncertain: det.score < 0.45
      };
    }

    const [, , w, h] = det.bbox;
    const heightRatio = Math.max(0.05, h / Math.max(1, frameHeight));
    const widthRatio = Math.max(0.03, w / Math.max(1, frameWidth));
    const priorHeight = REAL_HEIGHT_PRIORS_M[det.class] || 0.8;

    const focalScale = 1.05;
    let dist = (priorHeight * focalScale) / heightRatio;
    let distanceUncertain = det.score < 0.48;

    const areaRatio = heightRatio * widthRatio;
    if (areaRatio > 0.62) {
      dist = Math.min(dist, 0.85);
    } else if (areaRatio > 0.44) {
      dist = Math.min(dist, 1.35);
    }

    if (dist > 6.5) {
      distanceUncertain = true;
    }

    return {
      distanceMeters: Number(Math.max(0.4, Math.min(12.0, dist)).toFixed(2)),
      distanceUncertain
    };
  }

  getCorridorZone(bbox, frameWidth) {
    const [x, , w] = bbox;
    const cx = (x + w / 2) / Math.max(1, frameWidth);
    if (cx < 0.34) return 'Left';
    if (cx > 0.66) return 'Right';
    return 'Center';
  }

  isInLowerWalkingPath(bbox, frameHeight) {
    const [, y, , h] = bbox;
    const bottomNorm = (y + h) / Math.max(1, frameHeight);
    return bottomNorm >= 0.48;
  }

  isProactivelyRelevant(label, zone, distanceMeters, inLowerPath, approaching, ttcSeconds) {
    if (STAIR_CLASSES.has(label)) {
      return zone === 'Center' && distanceMeters <= 2.6;
    }
    if (VEHICLE_CLASSES.has(label)) {
      return zone === 'Center' ? distanceMeters <= 3.6 : (distanceMeters <= 2.2 || (approaching && ttcSeconds <= 3.0));
    }
    if (label === 'pothole' || label === 'puddle') {
      return zone === 'Center' && distanceMeters <= 2.4;
    }
    if (DOOR_CLASSES.has(label)) {
      return zone === 'Center' && distanceMeters <= 2.45;
    }
    if (BACKGROUND_ITEM_CLASSES.has(label)) {
      // Tabletop / desk / wall-hung items do not trigger walking alerts (tracked for scene queries & overlay)
      return false;
    }
    if (label === 'wall') {
      return zone === 'Center' && distanceMeters <= 1.8;
    }
    if (zone === 'Center') {
      return distanceMeters <= 2.1 || (approaching && ttcSeconds <= 3.0);
    }
    // Side objects: speak only if close brush risk or actively approaching
    return distanceMeters <= 0.8 || (approaching && ttcSeconds <= 2.5);
  }

  update(rawDetections, frameWidth, frameHeight, nowMs = performance.now(), sceneContext = null, options = {}) {
    this.latestSceneContext = sceneContext;
    const matchedTracks = [];
    const usedPrev = new Set();

    for (const det of rawDetections) {
      const [x, y, w, h] = det.bbox;
      const cx = x + w / 2;
      const cy = y + h / 2;
      const { distanceMeters: rawDist, distanceUncertain } = this.estimateDistance(det, frameWidth, frameHeight);
      const zone = this.getCorridorZone(det.bbox, frameWidth);
      const inLowerPath = this.isInLowerWalkingPath(det.bbox, frameHeight);

      let bestPrev = null;
      let bestDistPx = 115;
      for (const prev of this.tracks) {
        if (usedPrev.has(prev.id) || prev.label !== det.class) continue;
        const dPx = Math.hypot(cx - prev.cx, cy - prev.cy);
        if (dPx < bestDistPx) {
          bestDistPx = dPx;
          bestPrev = prev;
        }
      }

      let id = this.nextTrackId;
      let framesSeen = 1;
      let closingSpeed = 0;
      let smoothedDist = rawDist;

      if (bestPrev) {
        usedPrev.add(bestPrev.id);
        id = bestPrev.id;
        framesSeen = bestPrev.framesSeen + 1;
        const dtSec = Math.max(0.05, (nowMs - bestPrev.lastSeenMs) / 1000);
        smoothedDist = Number((bestPrev.distanceMeters * 0.68 + rawDist * 0.32).toFixed(2));
        const rawClosing = (bestPrev.distanceMeters - smoothedDist) / dtSec;
        closingSpeed = Number((bestPrev.closingSpeed * 0.65 + rawClosing * 0.35).toFixed(2));
      } else {
        this.nextTrackId += 1;
      }

      const approaching = framesSeen >= 2 && closingSpeed > 0.25;
      const ttcSeconds = approaching
        ? Number(Math.min(99, smoothedDist / closingSpeed).toFixed(1))
        : 99.0;

      const proactiveRelevant = this.isProactivelyRelevant(
        det.class,
        zone,
        smoothedDist,
        inLowerPath,
        approaching,
        ttcSeconds
      );

      const { riskLevel, riskScore } = this.scoreRisk(
        smoothedDist,
        ttcSeconds,
        zone,
        det.score,
        inLowerPath,
        det.class,
        proactiveRelevant,
        framesSeen,
        Boolean(options.skipHysteresis || options.singleFrame)
      );

      matchedTracks.push({
        id,
        label: det.class,
        friendlyLabel: friendlyObjectName(det.class),
        confidence: det.score,
        bbox: det.bbox,
        cx,
        cy,
        zone,
        inLowerPath,
        proactiveRelevant,
        framesSeen,
        distanceMeters: smoothedDist,
        distanceUncertain: distanceUncertain || (typeof det.distanceHint !== 'number' && framesSeen < 2),
        closingSpeed,
        approaching,
        ttcSeconds,
        riskLevel,
        riskScore,
        lastSeenMs: nowMs
      });
    }

    matchedTracks.sort((a, b) => b.riskScore - a.riskScore || a.distanceMeters - b.distanceMeters);
    this.tracks = matchedTracks;

    const activeIds = new Set(matchedTracks.map((t) => t.id));
    for (const id of Array.from(this.announcedTrackIds)) {
      if (!activeIds.has(id)) this.announcedTrackIds.delete(id);
    }

    const rawDecision = this.evaluateDecision(matchedTracks, nowMs, sceneContext, options);
    const stabilized = options.skipHysteresis ? rawDecision : this.stabilize(rawDecision, nowMs);
    this.latestDecision = stabilized;
    return stabilized;
  }

  scoreRisk(distanceMeters, ttcSeconds, zone, confidence, inLowerPath, label, proactiveRelevant = true, framesSeen = 2, skipTemporalGate = false) {
    // Side walls never cause CAUTION or DANGER; they only lower corridor scores
    if (label === 'wall' && zone !== 'Center') {
      return { riskLevel: 'SAFE', riskScore: 0.15 };
    }

    // Small background/tabletop items that are not on the floor path never elevate risk
    if (BACKGROUND_ITEM_CLASSES.has(label) && !proactiveRelevant) {
      return { riskLevel: 'SAFE', riskScore: 0.08 };
    }

    // Require 2-frame confirmation on live video for non-vehicle objects so 1-frame flickers stay calm
    const temporallyConfirmed = skipTemporalGate || framesSeen >= 2 || VEHICLE_CLASSES.has(label);
    if (!temporallyConfirmed) {
      return { riskLevel: 'SAFE', riskScore: 0.25 };
    }

    // Center zone DANGER: <= 0.9 m or imminent TTC <= 1.5 s
    if (zone === 'Center') {
      if (STAIR_CLASSES.has(label) && distanceMeters <= 2.6) {
        return { riskLevel: 'DANGER', riskScore: 0.96 };
      }
      if (!DOOR_CLASSES.has(label) && (distanceMeters <= 0.9 || ttcSeconds <= 1.5)) {
        return { riskLevel: 'DANGER', riskScore: 0.95 };
      }
      if (DOOR_CLASSES.has(label) && distanceMeters <= 2.45) {
        return { riskLevel: 'CAUTION', riskScore: 0.52 };
      }
      const cautionCutoff = VEHICLE_CLASSES.has(label) ? 3.2 : label === 'wall' ? 1.6 : 2.0;
      if (distanceMeters <= cautionCutoff || ttcSeconds <= 3.0) {
        const base = Math.max(0.42, Math.min(0.75, (cautionCutoff + 0.35 - distanceMeters) / 2.0));
        const adjusted = label === 'wall' ? base * 0.85 : base;
        return { riskLevel: 'CAUTION', riskScore: Number(adjusted.toFixed(2)) };
      }
      return { riskLevel: 'SAFE', riskScore: 0.1 };
    }

    // Side objects: DANGER only if <= 0.5 m and not a wall/door
    if (distanceMeters <= 0.5 && label !== 'wall' && !DOOR_CLASSES.has(label)) {
      return { riskLevel: 'DANGER', riskScore: 0.85 };
    }

    const distRisk = Math.max(0, Math.min(1, (3.0 - distanceMeters) / 2.5));
    const ttcRisk = ttcSeconds < 3.5 ? Math.max(0, Math.min(1, (3.5 - ttcSeconds) / 2.5)) : 0;
    const pathWeight = inLowerPath ? 0.78 : 0.5;
    const riskScore = Number(Math.min(0.68, (0.65 * distRisk + 0.35 * ttcRisk) * pathWeight * (0.7 + 0.3 * confidence)).toFixed(2));

    // Only mark side objects as CAUTION when they are genuinely close/approaching/vehicle
    const sideCautionDist = VEHICLE_CLASSES.has(label) ? 2.2 : 0.8;
    const riskLevel = (proactiveRelevant && (distanceMeters <= sideCautionDist || ttcSeconds <= 2.5)) ? 'CAUTION' : 'SAFE';
    return { riskLevel, riskScore };
  }

  stabilize(rawDecision, nowMs) {
    if (!this._stableDecision) {
      this._stableDecision = rawDecision;
      this._pendingKey = null;
      this._pendingSinceMs = nowMs;
      return rawDecision;
    }

    const rank = { safe: 0, caution: 1, danger: 2 };
    const prevRank = rank[this._stableDecision.severity] ?? 0;
    const nextRank = rank[rawDecision.severity] ?? 0;

    const rawKey = `${rawDecision.action}|${rawDecision.severity}`;
    const stableKey = `${this._stableDecision.action}|${this._stableDecision.severity}`;

    if (rawKey === stableKey) {
      this._pendingKey = null;
      this._pendingSinceMs = nowMs;
      // Keep live corridor numbers and tracks updated while holding stabilized action/message
      this._stableDecision = {
        ...rawDecision,
        action: this._stableDecision.action,
        severity: this._stableDecision.severity,
        messageEn: rawDecision.messageEn,
        messageKn: rawDecision.messageKn
      };
      return this._stableDecision;
    }

    // Escalation persists 280 ms; de-escalation or side-switching persists 900 ms
    const requiredMs = nextRank > prevRank ? 280 : 900;
    if (this._pendingKey !== rawKey) {
      this._pendingKey = rawKey;
      this._pendingSinceMs = nowMs;
    }

    if (nowMs - this._pendingSinceMs >= requiredMs) {
      this._stableDecision = rawDecision;
      this._pendingKey = null;
      return rawDecision;
    }

    return {
      ...rawDecision,
      action: this._stableDecision.action,
      severity: this._stableDecision.severity,
      overallRisk: this._stableDecision.overallRisk,
      messageEn: this._stableDecision.messageEn,
      messageKn: this._stableDecision.messageKn
    };
  }

  evaluateDecision(tracks, nowMs, sceneContext, options = {}) {
    const corridorPenalty = { Left: 0, Center: 0, Right: 0 };
    for (const t of tracks) {
      if (BACKGROUND_ITEM_CLASSES.has(t.label) && !t.proactiveRelevant) continue;
      const penalty = Math.max(0, Math.min(1, (2.6 - t.distanceMeters) / 2.0));
      corridorPenalty[t.zone] = Math.max(corridorPenalty[t.zone], penalty);
    }

    const seg = sceneContext && sceneContext.segmentationActive ? sceneContext : null;
    const isIndoor = seg?.sceneEnvironment === 'indoor';
    const roadZones = new Set(seg && !isIndoor ? seg.roadZones : []);
    const wallZones = new Set(seg ? seg.wallZones : []);
    const stairsZones = new Set(seg ? seg.stairsZones : []);
    const doorZones = new Set(seg ? seg.doorZones : []);

    if (seg) {
      for (const zName of ['Left', 'Center', 'Right']) {
        const zStats = seg.zones[zName];
        if (zStats.wallRatio >= 0.52 || zStats.barrierRatio >= 0.65) {
          corridorPenalty[zName] = Math.max(corridorPenalty[zName], 0.55);
        }
        if (!isIndoor && zStats.roadRatio >= 0.36) {
          corridorPenalty[zName] = Math.max(corridorPenalty[zName], 0.72);
        }
        if (zStats.stairsRatio >= 0.15) {
          corridorPenalty[zName] = Math.max(corridorPenalty[zName], 0.8);
        }
      }
    }

    const leftScore = Math.round((1 - corridorPenalty.Left) * 100);
    const centerScore = Math.round((1 - corridorPenalty.Center) * 100);
    const rightScore = Math.round((1 - corridorPenalty.Right) * 100);

    const isSideClear = (sideName, score) => {
      if (score < 60) return false;
      if (roadZones.has(sideName) || stairsZones.has(sideName) || wallZones.has(sideName)) return false;
      return true;
    };

    const leftClearEnough = isSideClear('Left', leftScore);
    const rightClearEnough = isSideClear('Right', rightScore);

    // Filter proactive tracks so background clutter doesn't hijack decision/speech
    const proactiveTracks = tracks.filter((t) => t.proactiveRelevant);

    const centerThreat =
      proactiveTracks.find((t) => t.zone === 'Center' && t.label !== 'wall' && !DOOR_CLASSES.has(t.label) && t.riskLevel !== 'SAFE') ||
      proactiveTracks.find((t) => t.zone === 'Center' && !DOOR_CLASSES.has(t.label) && t.riskLevel !== 'SAFE') ||
      null;
    const dangerTrack = proactiveTracks.find((t) => t.riskLevel === 'DANGER') || null;
    const cautionTrack =
      proactiveTracks.find((t) => t.riskLevel === 'CAUTION' && t.label !== 'wall' && !DOOR_CLASSES.has(t.label)) ||
      proactiveTracks.find((t) => t.riskLevel === 'CAUTION') ||
      null;
    const centerStairTrack = proactiveTracks.find((t) => STAIR_CLASSES.has(t.label) && t.zone === 'Center' && t.riskLevel !== 'SAFE') || null;
    const centerDoorTrack = proactiveTracks.find((t) => DOOR_CLASSES.has(t.label) && t.zone === 'Center' && t.distanceMeters <= 2.45 && t.riskLevel !== 'SAFE') || null;
    const top = proactiveTracks[0] || tracks[0] || null;
    const minDist = top ? top.distanceMeters : null;
    const minTtc = proactiveTracks.reduce((acc, t) => Math.min(acc, t.ttcSeconds), 99);

    if (stairsZones.has('Center') || centerStairTrack) {
      this._stairsCenterStreak += 1;
    } else {
      this._stairsCenterStreak = 0;
    }
    const stairsConfirmed =
      Boolean(options.skipHysteresis || options.singleFrame)
        ? (stairsZones.has('Center') || Boolean(centerStairTrack))
        : (this._stairsCenterStreak >= 2 || (centerStairTrack && centerStairTrack.framesSeen >= 2));

    let action = 'CONTINUE';
    let severity = 'safe';
    let priority = 'normal';
    let uncertain = false;
    let messageEn = 'Path clear.';
    let messageKn = 'ಮುಂದೆ ದಾರಿ ಸುರಕ್ಷಿತವಾಗಿದೆ.';

    const centerVehicle = proactiveTracks.find(
      (t) => t.zone === 'Center' && VEHICLE_CLASSES.has(t.label) && t.distanceMeters <= 3.4
    ) || null;
    const hasSpecificCenterObject = centerThreat && centerThreat.label !== 'wall' && !DOOR_CLASSES.has(centerThreat.label) && centerThreat.distanceMeters <= 2.1;

    // Priority 1: Stairs / steps / escalator ahead (multi-frame confirmed)
    if (stairsConfirmed) {
      action = 'STOP';
      severity = 'danger';
      priority = 'emergency';
      const stairWord = centerStairTrack ? centerStairTrack.friendlyLabel : 'Stairs';
      const distStr = centerStairTrack ? `, ${formatSpokenDistance(centerStairTrack.distanceMeters)}` : '';
      messageEn = `${stairWord} ahead${distStr}. Stop and check.`;
      messageKn = 'ಮುಂದೆ ಮೆಟ್ಟಿಲುಗಳಿವೆ. ದಯವಿಟ್ಟು ನಿಲ್ಲಿ.';
    }
    // Priority 2: Vehicle in center, or outdoor open road when no closer non-wall obstacle takes precedence
    else if (centerVehicle || (roadZones.has('Center') && !hasSpecificCenterObject && !dangerTrack)) {
      action = 'STOP';
      severity = 'danger';
      priority = 'emergency';
      const obj = centerVehicle ? centerVehicle.friendlyLabel : 'Road';
      const dist = centerVehicle ? formatSpokenDistance(centerVehicle.distanceMeters) : 'ahead';
      messageEn = centerVehicle
        ? `Stop. ${obj} ahead, ${dist}. Check for traffic.`
        : 'Road ahead. Stop and check.';
      messageKn = 'ಮುಂದೆ ರಸ್ತೆ ಅಥವಾ ವಾಹನ ಇದೆ. ದಯವಿಟ್ಟು ನಿಲ್ಲಿ.';
    }
    // Priority 3: Imminent Center DANGER (<= 0.9m or TTC <= 1.5s) or non-wall side DANGER (<= 0.5m)
    else if (dangerTrack || (centerThreat && !DOOR_CLASSES.has(centerThreat.label) && centerThreat.distanceMeters <= 0.9)) {
      severity = 'danger';
      priority = 'emergency';
      const blocker = (centerThreat && !DOOR_CLASSES.has(centerThreat.label) && centerThreat.distanceMeters <= 0.9)
        ? centerThreat
        : dangerTrack;
      const obj = blocker.friendlyLabel;
      const dist = formatSpokenDistance(blocker.distanceMeters);

      if (leftClearEnough && (!rightClearEnough || leftScore >= rightScore + 10)) {
        action = 'KEEP LEFT';
        messageEn = `Stop. ${obj} ahead, ${dist}. Keep left.`;
        messageKn = 'ನಿಲ್ಲಿ. ಮುಂದೆ ಅಡಚಣೆ ಇದೆ. ಎಡಕ್ಕೆ ಸರಿಯಿರಿ.';
      } else if (rightClearEnough && (!leftClearEnough || rightScore >= leftScore + 10)) {
        action = 'KEEP RIGHT';
        messageEn = `Stop. ${obj} ahead, ${dist}. Keep right.`;
        messageKn = 'ನಿಲ್ಲಿ. ಮುಂದೆ ಅಡಚಣೆ ಇದೆ. ಬಲಕ್ಕೆ ಸರಿಯಿರಿ.';
      } else {
        action = 'STOP';
        messageEn = `Stop. ${obj} ahead, ${dist}. Turn to find a way around.`;
        messageKn = 'ನಿಲ್ಲಿ. ಮುಂದೆ ಅಡಚಣೆ ಇದೆ. ದಯವಿಟ್ಟು ನಿಲ್ಲಿ.';
      }
    }
    // Priority 4: Specific Center CAUTION (obstacles & walls in front)
    else if (
      centerThreat &&
      !DOOR_CLASSES.has(centerThreat.label) &&
      centerThreat.riskLevel === 'CAUTION' &&
      (centerThreat.label !== 'wall' || !cautionTrack || cautionTrack.label === 'wall')
    ) {
      severity = 'caution';
      priority = 'high';
      const obj = centerThreat.friendlyLabel;
      const dist = formatSpokenDistance(centerThreat.distanceMeters);

      if (leftScore < 60 && rightScore < 60) {
        action = 'SLOW DOWN';
        messageEn = `${obj} ahead, ${dist}. Slow down.`;
        messageKn = 'ಮುಂದೆ ಅಡಚಣೆ ಇದೆ. ನಿಧಾನವಾಗಿ ನಡೆಯಿರಿ.';
      } else if (leftClearEnough && (!rightClearEnough || leftScore >= rightScore)) {
        action = 'KEEP LEFT';
        messageEn = `${obj} ahead, ${dist}. Keep left.`;
        messageKn = 'ಮುಂದೆ ಅಡಚಣೆ ಇದೆ. ಎಡಕ್ಕೆ ಸರಿಯಿರಿ.';
      } else if (rightClearEnough) {
        action = 'KEEP RIGHT';
        messageEn = `${obj} ahead, ${dist}. Keep right.`;
        messageKn = 'ಮುಂದೆ ಅಡಚಣೆ ಇದೆ. ಬಲಕ್ಕೆ ಸರಿಯಿರಿ.';
      } else {
        action = 'SLOW DOWN';
        messageEn = `${obj} ahead, ${dist}. Slow down.`;
        messageKn = 'ಮುಂದೆ ಅಡಚಣೆ ಇದೆ. ನಿಧಾನವಾಗಿ ನಡೆಯಿರಿ.';
      }
    }
    // Priority 5: Close doorway ahead in Center (informative guidance)
    else if (centerDoorTrack) {
      severity = 'caution';
      priority = 'normal';
      action = 'DOOR AHEAD';
      const dist = `, ${formatSpokenDistance(centerDoorTrack.distanceMeters)}`;
      messageEn = `Doorway ahead${dist}.`;
      messageKn = 'ಮುಂದೆ ಬಾಗಿಲು ಇದೆ.';
    }
    // Priority 6: Relevant side caution (only close brush <= 0.8m, approaching, or nearby vehicle)
    else if (cautionTrack && cautionTrack.label !== 'wall') {
      severity = 'caution';
      priority = 'normal';
      action = 'CAUTION';
      const side = cautionTrack.zone.toLowerCase();
      const dist = formatSpokenDistance(cautionTrack.distanceMeters);
      messageEn = `${cautionTrack.friendlyLabel} on your ${side}, ${dist}.`;
      messageKn = side === 'left' ? 'ಎಡಭಾಗದಲ್ಲಿ ಅಡಚಣೆ ಇದೆ.' : 'ಬಲಭಾಗದಲ್ಲಿ ಅಡಚಣೆ ಇದೆ.';
    }
    // Priority 7: Only flag UNCERTAIN if an unidentifiable barrier blocks nearly the entire Center path
    else if (seg && seg.lowerWalkableCenter < 0.04 && seg.zones.Center.barrierRatio >= 0.72 && !doorZones.has('Center')) {
      uncertain = true;
      severity = 'caution';
      priority = 'high';
      action = 'UNCERTAIN';
      messageEn = 'Path uncertain. Stop and check.';
      messageKn = 'ಮುಂದಿನ ದಾರಿ ಸ್ಪಷ್ಟವಾಗಿಲ್ಲ. ದಯವಿಟ್ಟು ನಿಲ್ಲಿ.';
    }

    let scanTarget = null;
    const scanPool = proactiveTracks.length > 0 ? proactiveTracks : tracks;
    if (scanPool.length > 0) {
      scanTarget = scanPool.find((t) => !this.announcedTrackIds.has(t.id)) || scanPool[0];
      if (nowMs - this.lastScanAdvanceMs > 3500 && scanTarget) {
        this.announcedTrackIds.add(scanTarget.id);
        this.lastScanAdvanceMs = nowMs;
      }
    }

    return {
      action,
      severity,
      priority,
      uncertain,
      messageEn: capitalize(messageEn),
      messageKn,
      corridors: { Left: leftScore, Center: centerScore, Right: rightScore },
      walkableClearance: { Left: leftClearEnough, Center: centerScore >= 70 && !uncertain, Right: rightClearEnough },
      sceneEnvironment: seg?.sceneEnvironment || 'mixed',
      wallZones: Array.from(wallZones),
      roadZones: Array.from(roadZones),
      stairsZones: Array.from(stairsZones),
      doorZones: Array.from(doorZones),
      tracks,
      scanTarget,
      nearestDistanceMeters: minDist,
      minTtcSeconds: minTtc < 90 ? minTtc : null,
      overallRisk: uncertain ? 'UNCERTAIN' : severity === 'danger' ? 'DANGER' : severity === 'caution' ? 'CAUTION' : 'SAFE'
    };
  }

  describeScene(sourceActive, isKannada = false) {
    if (!sourceActive) {
      return isKannada ? 'ಕ್ಯಾಮೆರಾ ಆಫ್ ಆಗಿದೆ.' : 'Camera is off.';
    }

    const d = this.latestDecision;
    const parts = [];

    if (d && d.stairsZones.length > 0) parts.push('Stairs ahead');
    if (d && d.doorZones.includes('Center')) parts.push('Doorway ahead');
    if (d && d.roadZones.length > 0) parts.push(`Road on ${d.roadZones.join(' and ').toLowerCase()}`);

    // Deduplicate by friendlyLabel + zone and include up to 4 detected objects (including everyday items)
    const seen = new Set();
    for (const t of this.tracks) {
      const key = `${t.friendlyLabel}|${t.zone}`;
      if (seen.has(key)) continue;
      if (t.label === 'stairs' && d?.stairsZones.length > 0) continue;
      if (t.label === 'door' && d?.doorZones.includes('Center') && t.zone === 'Center') continue;
      seen.add(key);
      const where = t.zone === 'Center' ? 'ahead' : `on your ${t.zone.toLowerCase()}`;
      parts.push(`${t.friendlyLabel} ${where}, ${formatSpokenDistance(t.distanceMeters)}`);
      if (parts.length >= 4) break;
    }

    if (parts.length === 0) {
      if (d && d.uncertain) {
        return 'Path uncertain. Stop and check.';
      }
      return isKannada
        ? 'ಹತ್ತಿರದಲ್ಲಿ ಯಾವುದೇ ಅಡಚಣೆ ಕಾಣಿಸುತ್ತಿಲ್ಲ.'
        : 'No obstacles detected nearby.';
    }

    return capitalize(`${parts.join('. ')}.`);
  }

  describeSide(side, sourceActive) {
    if (!sourceActive) return 'Camera is off.';
    const d = this.latestDecision;
    const items = [];
    if (d && d.wallZones.includes(side)) items.push('Wall');
    if (d && d.roadZones.includes(side)) items.push('Road');
    if (d && d.stairsZones.includes(side)) items.push('Stairs');
    if (d && d.doorZones.includes(side)) items.push('Door');

    for (const t of this.tracks) {
      if (t.zone !== side) continue;
      if (t.label === 'wall' && items.includes('Wall')) continue;
      if (t.label === 'door' && items.includes('Door')) continue;
      items.push(`${t.friendlyLabel}, ${formatSpokenDistance(t.distanceMeters)}`);
      if (items.length >= 3) break;
    }

    if (items.length === 0) {
      if (d && d.walkableClearance[side]) {
        return `No obstacle detected on your ${side.toLowerCase()}.`;
      }
      return `Cannot see your ${side.toLowerCase()} clearly.`;
    }
    return `On your ${side.toLowerCase()}: ${items.join(', ')}.`;
  }

  answerObstacleDistance(sourceActive) {
    if (!sourceActive) return 'Camera is off.';
    const target =
      this.tracks.find((t) => t.zone === 'Center' && t.proactiveRelevant) ||
      this.tracks.find((t) => t.zone === 'Center') ||
      this.tracks[0];
    if (!target) return 'No obstacle detected right now.';
    if (target.distanceUncertain) {
      return `${target.friendlyLabel} ahead. Distance is approximate, ${formatSpokenDistance(target.distanceMeters)}.`;
    }
    return `${target.friendlyLabel} ahead, ${formatSpokenDistance(target.distanceMeters)}.`;
  }

  answerYesNoQuestion(questionKind, sourceActive, isKannada = false) {
    if (!sourceActive) {
      return isKannada ? 'ಇಲ್ಲ, ಕ್ಯಾಮೆರಾ ಆಫ್ ಆಗಿದೆ.' : 'Camera is off.';
    }

    const vehicles = this.tracks.filter((t) => VEHICLE_CLASSES.has(t.label));
    const decision = this.latestDecision;

    if (questionKind === 'TRAFFIC_FREE') {
      if (vehicles.length === 0 && (!decision || decision.roadZones.length === 0)) {
        return 'No vehicles detected, but check before crossing.';
      }
      if (vehicles.length > 0) {
        const v = vehicles[0];
        return `No. ${v.friendlyLabel} ahead, ${formatSpokenDistance(v.distanceMeters)}.`;
      }
      return 'Road ahead. Stop and check for traffic.';
    }

    if (questionKind === 'ANY_TRAFFIC') {
      if (vehicles.length > 0) {
        const v = vehicles[0];
        return `Yes. ${v.friendlyLabel}, ${formatSpokenDistance(v.distanceMeters)}.`;
      }
      return 'No vehicles detected right now.';
    }

    if (questionKind === 'SIDE_CLEAR_LEFT' || questionKind === 'SIDE_CLEAR_RIGHT') {
      const side = questionKind === 'SIDE_CLEAR_LEFT' ? 'Left' : 'Right';
      if (decision && decision.walkableClearance[side]) {
        return `Yes, ${side.toLowerCase()} appears clearer.`;
      }
      const sideBlocker = this.tracks.find((t) => t.zone === side && t.distanceMeters <= 2.8);
      if (sideBlocker) {
        return `No. ${sideBlocker.friendlyLabel} on your ${side.toLowerCase()}, ${formatSpokenDistance(sideBlocker.distanceMeters)}.`;
      }
      return 'Not sure. Please stop and check.';
    }

    if (questionKind === 'PATH_CLEAR') {
      if (!decision || decision.uncertain) {
        return 'Not sure. Please stop and check.';
      }
      const centerBlocker = this.tracks.find(
        (t) => t.zone === 'Center' && t.proactiveRelevant && !DOOR_CLASSES.has(t.label) && t.distanceMeters <= 2.8
      );
      if (decision.stairsZones.includes('Center')) return 'No. Stairs ahead. Stop and check.';
      if (centerBlocker) {
        return `No. ${centerBlocker.friendlyLabel} ahead, ${formatSpokenDistance(centerBlocker.distanceMeters)}.`;
      }
      if (decision.severity === 'danger') {
        return 'No. Obstacle ahead. Stop and check.';
      }
      if (decision.doorZones.includes('Center')) {
        return 'Doorway ahead. Path looks clear beyond it, keep using your cane.';
      }
      return 'Path ahead appears clear. Keep using your cane.';
    }

    if (questionKind === 'ANY_OBSTACLE') {
      const target =
        this.tracks.find((t) => t.zone === 'Center' && t.proactiveRelevant && t.distanceMeters <= 3.5) ||
        this.tracks.find((t) => t.proactiveRelevant) ||
        this.tracks[0];
      if (!target) return 'No obstacles detected ahead.';
      const where = target.zone === 'Center' ? 'ahead' : `on your ${target.zone.toLowerCase()}`;
      return `Yes. ${target.friendlyLabel} ${where}, ${formatSpokenDistance(target.distanceMeters)}.`;
    }

    return this.describeScene(sourceActive, isKannada);
  }
}
