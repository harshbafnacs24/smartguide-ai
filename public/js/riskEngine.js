// Layer 2 — Walkable-Space RiskEngine, Multi-Frame Tracking, Hysteresis & Consistent Spoken Phrasing

const REAL_HEIGHT_PRIORS_M = {
  person: 1.65,
  bicycle: 1.05,
  car: 1.5,
  motorcycle: 1.1,
  bus: 3.0,
  truck: 2.8,
  'traffic light': 0.8,
  'stop sign': 0.75,
  bench: 0.85,
  chair: 0.85,
  couch: 0.85,
  'potted plant': 0.7,
  bed: 0.7,
  'dining table': 0.78,
  toilet: 0.75,
  tv: 0.65,
  laptop: 0.28,
  keyboard: 0.15,
  suitcase: 0.65,
  backpack: 0.5,
  dog: 0.55,
  cat: 0.3,
  'fire hydrant': 0.75,
  'parking meter': 1.1,
  pole: 2.2,
  tree: 2.8,
  pothole: 0.25,
  puddle: 0.2,
  wall: 1.95
};

const FRIENDLY_NAMES = {
  'dining table': 'table',
  'potted plant': 'plant',
  tv: 'screen',
  couch: 'sofa',
  motorcycle: 'motorbike'
};

const VEHICLE_CLASSES = new Set(['car', 'bus', 'truck', 'motorcycle', 'bicycle']);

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
  }

  reset() {
    this.tracks = [];
    this.announcedTrackIds.clear();
    this.latestDecision = null;
    this.latestSceneContext = null;
    this._stableDecision = null;
    this._pendingKey = null;
    this._pendingSinceMs = 0;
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
    const priorHeight = REAL_HEIGHT_PRIORS_M[det.class] || 1.0;

    const focalScale = 1.05;
    let dist = (priorHeight * focalScale) / heightRatio;
    let distanceUncertain = det.score < 0.52;

    const areaRatio = heightRatio * widthRatio;
    if (areaRatio > 0.45) {
      dist = Math.min(dist, 0.85);
    } else if (areaRatio > 0.25) {
      dist = Math.min(dist, 1.4);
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

      const { riskLevel, riskScore } = this.scoreRisk(
        smoothedDist,
        ttcSeconds,
        zone,
        det.score,
        inLowerPath,
        det.class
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

    const rawDecision = this.evaluateDecision(matchedTracks, nowMs, sceneContext);
    const stabilized = options.skipHysteresis ? rawDecision : this.stabilize(rawDecision, nowMs);
    this.latestDecision = stabilized;
    return stabilized;
  }

  scoreRisk(distanceMeters, ttcSeconds, zone, confidence, inLowerPath, label) {
    // Side walls never cause CAUTION or DANGER; they only lower corridor scores
    if (label === 'wall' && zone !== 'Center') {
      return { riskLevel: 'SAFE', riskScore: 0.15 };
    }

    // Center zone DANGER: <= 1.2 m or TTC <= 1.8 s
    if (zone === 'Center') {
      if (distanceMeters <= 1.2 || ttcSeconds <= 1.8) {
        return { riskLevel: 'DANGER', riskScore: 0.95 };
      }
      const cautionCutoff = VEHICLE_CLASSES.has(label) ? 3.5 : 2.8;
      if (distanceMeters <= cautionCutoff || ttcSeconds <= 3.5) {
        const base = Math.max(0.42, Math.min(0.75, (cautionCutoff + 0.4 - distanceMeters) / 2.2));
        const adjusted = label === 'wall' ? base * 0.85 : base;
        return { riskLevel: 'CAUTION', riskScore: Number(adjusted.toFixed(2)) };
      }
      return { riskLevel: 'SAFE', riskScore: 0.1 };
    }

    // Side objects: DANGER only if <= 0.6 m and not a wall
    if (distanceMeters <= 0.6 && label !== 'wall') {
      return { riskLevel: 'DANGER', riskScore: 0.85 };
    }

    const distRisk = Math.max(0, Math.min(1, (3.4 - distanceMeters) / 2.8));
    const ttcRisk = ttcSeconds < 4.0 ? Math.max(0, Math.min(1, (4.0 - ttcSeconds) / 3.0)) : 0;
    const pathWeight = inLowerPath ? 0.8 : 0.6;
    const riskScore = Number(Math.min(0.7, (0.65 * distRisk + 0.35 * ttcRisk) * pathWeight * (0.7 + 0.3 * confidence)).toFixed(2));

    const sideCautionDist = VEHICLE_CLASSES.has(label) ? 3.2 : 2.5;
    const riskLevel = distanceMeters <= sideCautionDist || riskScore >= 0.4 ? 'CAUTION' : 'SAFE';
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

    // Escalation persists 300 ms; de-escalation or side-switching persists 900 ms
    const requiredMs = nextRank > prevRank ? 300 : 900;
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

  evaluateDecision(tracks, nowMs, sceneContext) {
    const corridorPenalty = { Left: 0, Center: 0, Right: 0 };
    for (const t of tracks) {
      const penalty = Math.max(0, Math.min(1, (3.4 - t.distanceMeters) / 2.6));
      corridorPenalty[t.zone] = Math.max(corridorPenalty[t.zone], penalty);
    }

    const seg = sceneContext && sceneContext.segmentationActive ? sceneContext : null;
    const roadZones = new Set(seg ? seg.roadZones : []);
    const wallZones = new Set(seg ? seg.wallZones : []);
    const stairsZones = new Set(seg ? seg.stairsZones : []);
    const doorZones = new Set(seg ? seg.doorZones : []);

    if (seg) {
      for (const zName of ['Left', 'Center', 'Right']) {
        const zStats = seg.zones[zName];
        if (zStats.wallRatio >= 0.48 || zStats.barrierRatio >= 0.6) {
          corridorPenalty[zName] = Math.max(corridorPenalty[zName], 0.72);
        }
        if (zStats.roadRatio >= 0.25) {
          corridorPenalty[zName] = Math.max(corridorPenalty[zName], 0.75);
        }
        if (zStats.stairsRatio >= 0.12) {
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
      if (seg && seg.zones[sideName].walkableRatio < 0.16) return false;
      return true;
    };

    const leftClearEnough = isSideClear('Left', leftScore);
    const rightClearEnough = isSideClear('Right', rightScore);

    const centerThreat =
      tracks.find((t) => t.zone === 'Center' && t.label !== 'wall' && t.riskLevel !== 'SAFE') ||
      tracks.find((t) => t.zone === 'Center' && t.riskLevel !== 'SAFE') ||
      tracks.find((t) => t.zone === 'Center' && t.label !== 'wall') ||
      tracks.find((t) => t.zone === 'Center') ||
      null;
    const dangerTrack = tracks.find((t) => t.riskLevel === 'DANGER') || null;
    const cautionTrack =
      tracks.find((t) => t.riskLevel === 'CAUTION' && t.label !== 'wall') ||
      tracks.find((t) => t.riskLevel === 'CAUTION') ||
      null;
    const top = tracks[0] || null;
    const minDist = top ? top.distanceMeters : null;
    const minTtc = tracks.reduce((acc, t) => Math.min(acc, t.ttcSeconds), 99);

    let action = 'CONTINUE';
    let severity = 'safe';
    let priority = 'normal';
    let uncertain = false;
    let messageEn = 'Path clear.';
    let messageKn = 'ಮುಂದೆ ದಾರಿ ಸುರಕ್ಷಿತವಾಗಿದೆ.';

    const centerVehicle = tracks.find(
      (t) => t.zone === 'Center' && VEHICLE_CLASSES.has(t.label) && t.distanceMeters <= 3.5
    ) || null;
    const hasSpecificCenterObject = centerThreat && centerThreat.label !== 'wall' && centerThreat.distanceMeters <= 2.6;

    // Priority 1: Stairs ahead
    if (stairsZones.has('Center')) {
      action = 'STOP';
      severity = 'danger';
      priority = 'emergency';
      messageEn = 'Stairs ahead. Stop and check.';
      messageKn = 'ಮುಂದೆ ಮೆಟ್ಟಿಲುಗಳಿವೆ. ದಯವಿಟ್ಟು ನಿಲ್ಲಿ.';
    }
    // Priority 2: Vehicle in center, or open road when no closer non-wall obstacle takes precedence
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
    // Priority 3: Imminent Center DANGER (<= 1.2m or TTC <= 1.8s) or non-wall side DANGER (<= 0.6m)
    else if (dangerTrack || (centerThreat && centerThreat.distanceMeters <= 1.2)) {
      severity = 'danger';
      priority = 'emergency';
      const blocker = (centerThreat && centerThreat.distanceMeters <= 1.2) ? centerThreat : dangerTrack;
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
    // Priority 4: Specific Center CAUTION, or non-wall side caution before far wall caution
    else if (centerThreat && centerThreat.riskLevel === 'CAUTION' && (centerThreat.label !== 'wall' || !cautionTrack || cautionTrack.label === 'wall')) {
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
    // Priority 5: Non-wall side caution object
    else if (cautionTrack && cautionTrack.label !== 'wall') {
      severity = 'caution';
      priority = 'normal';
      action = 'CAUTION';
      const side = cautionTrack.zone.toLowerCase();
      const dist = formatSpokenDistance(cautionTrack.distanceMeters);
      messageEn = `${cautionTrack.friendlyLabel} on your ${side}, ${dist}.`;
      messageKn = side === 'left' ? 'ಎಡಭಾಗದಲ್ಲಿ ಅಡಚಣೆ ಇದೆ.' : 'ಬಲಭಾಗದಲ್ಲಿ ಅಡಚಣೆ ಇದೆ.';
    }
    // Priority 6: Segmentation shows severe lack of walkable floor in center
    else if (seg && seg.lowerWalkableCenter < 0.14 && !doorZones.has('Center')) {
      uncertain = true;
      severity = 'caution';
      priority = 'high';
      action = 'UNCERTAIN';
      messageEn = 'Path uncertain. Stop and check.';
      messageKn = 'ಮುಂದಿನ ದಾರಿ ಸ್ಪಷ್ಟವಾಗಿಲ್ಲ. ದಯವಿಟ್ಟು ನಿಲ್ಲಿ.';
    }

    let scanTarget = null;
    if (tracks.length > 0) {
      scanTarget = tracks.find((t) => !this.announcedTrackIds.has(t.id)) || tracks[0];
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

    for (const t of this.tracks.slice(0, 2)) {
      const where = t.zone === 'Center' ? 'ahead' : `on your ${t.zone.toLowerCase()}`;
      parts.push(`${t.friendlyLabel} ${where}, ${formatSpokenDistance(t.distanceMeters)}`);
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

    for (const t of this.tracks) {
      if (t.zone !== side) continue;
      if (t.label === 'wall' && items.includes('Wall')) continue;
      items.push(`${t.friendlyLabel}, ${formatSpokenDistance(t.distanceMeters)}`);
      if (items.length >= 2) break;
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
    const target = this.tracks.find((t) => t.zone === 'Center') || this.tracks[0];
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
      const centerBlocker = this.tracks.find((t) => t.zone === 'Center' && t.distanceMeters <= 2.8);
      if (decision.stairsZones.includes('Center')) return 'No. Stairs ahead. Stop and check.';
      if (centerBlocker) {
        return `No. ${centerBlocker.friendlyLabel} ahead, ${formatSpokenDistance(centerBlocker.distanceMeters)}.`;
      }
      if (decision.severity === 'danger') {
        return 'No. Obstacle ahead. Stop and check.';
      }
      return 'Path ahead appears clear. Keep using your cane.';
    }

    if (questionKind === 'ANY_OBSTACLE') {
      const target = this.tracks.find((t) => t.zone === 'Center' && t.distanceMeters <= 3.5) || this.tracks[0];
      if (!target) return 'No obstacles detected ahead.';
      return `Yes. ${target.friendlyLabel} ahead, ${formatSpokenDistance(target.distanceMeters)}.`;
    }

    return this.describeScene(sourceActive, isKannada);
  }
}
