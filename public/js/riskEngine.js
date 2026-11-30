// Layer 2 — Distance Estimation, Tracking, Corridor Scoring & Navigation Decision Engine
// Modeled after SmartGuide-AI's RiskManager, SafeCorridorPlanner, and NavigationDecisionEngine.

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
  wall: 1.95
};

export class RiskEngine {
  constructor() {
    this.nextTrackId = 1;
    this.tracks = [];
    this.announcedTrackIds = new Set();
    this.lastScanAdvanceMs = 0;
    this.latestDecision = null;
  }

  reset() {
    this.tracks = [];
    this.announcedTrackIds.clear();
    this.latestDecision = null;
  }

  estimateDistanceMeters(bbox, frameWidth, frameHeight, label) {
    const [, , w, h] = bbox;
    const heightRatio = Math.max(0.05, h / Math.max(1, frameHeight));
    const widthRatio = Math.max(0.03, w / Math.max(1, frameWidth));
    const priorHeight = REAL_HEIGHT_PRIORS_M[label] || 1.0;

    // Approximate pinhole projection for typical ~55° vertical FOV mobile/laptop camera
    const focalScale = 1.05;
    let dist = (priorHeight * focalScale) / heightRatio;

    // Clamp extreme wide objects (walls/tables) using area heuristic
    const areaRatio = heightRatio * widthRatio;
    if (label === 'wall') {
      // Flat walls filling camera height are typically within 0.8m–1.6m
      dist = Math.min(dist, areaRatio > 0.22 ? 0.9 : 1.35);
    } else if (areaRatio > 0.45) {
      dist = Math.min(dist, 0.8);
    } else if (areaRatio > 0.25) {
      dist = Math.min(dist, 1.4);
    }

    return Number(Math.max(0.4, Math.min(12.0, dist)).toFixed(2));
  }

  getCorridorZone(bbox, frameWidth) {
    const [x, , w] = bbox;
    const cx = (x + w / 2) / Math.max(1, frameWidth);
    if (cx < 0.34) return 'Left';
    if (cx > 0.66) return 'Right';
    return 'Center';
  }

  update(rawDetections, frameWidth, frameHeight, nowMs = performance.now()) {
    const matchedTracks = [];
    const usedPrev = new Set();

    for (const det of rawDetections) {
      const [x, y, w, h] = det.bbox;
      const cx = x + w / 2;
      const cy = y + h / 2;
      const dist = this.estimateDistanceMeters(det.bbox, frameWidth, frameHeight, det.class);
      const zone = this.getCorridorZone(det.bbox, frameWidth);

      let bestPrev = null;
      let bestDistPx = 110;
      for (const prev of this.tracks) {
        if (usedPrev.has(prev.id) || prev.label !== det.class) continue;
        const dPx = Math.hypot(cx - prev.cx, cy - prev.cy);
        if (dPx < bestDistPx) {
          bestDistPx = dPx;
          bestPrev = prev;
        }
      }

      let id = this.nextTrackId;
      let closingSpeed = 0;
      let smoothedDist = dist;

      if (bestPrev) {
        usedPrev.add(bestPrev.id);
        id = bestPrev.id;
        const dtSec = Math.max(0.05, (nowMs - bestPrev.lastSeenMs) / 1000);
        smoothedDist = Number((bestPrev.distanceMeters * 0.55 + dist * 0.45).toFixed(2));
        const rawClosing = (bestPrev.distanceMeters - smoothedDist) / dtSec;
        closingSpeed = Number((bestPrev.closingSpeed * 0.6 + rawClosing * 0.4).toFixed(2));
      } else {
        this.nextTrackId += 1;
      }

      const ttcSeconds =
        closingSpeed > 0.15 ? Number(Math.min(99, smoothedDist / closingSpeed).toFixed(1)) : 99.0;

      const { riskLevel, riskScore } = this.scoreRisk(smoothedDist, ttcSeconds, zone, det.score);

      matchedTracks.push({
        id,
        label: det.class,
        confidence: det.score,
        bbox: det.bbox,
        cx,
        cy,
        zone,
        distanceMeters: smoothedDist,
        closingSpeed,
        ttcSeconds,
        riskLevel,
        riskScore,
        lastSeenMs: nowMs
      });
    }

    // Sort highest risk first
    matchedTracks.sort((a, b) => b.riskScore - a.riskScore || a.distanceMeters - b.distanceMeters);
    this.tracks = matchedTracks;

    // Clean stale announced IDs
    const activeIds = new Set(matchedTracks.map((t) => t.id));
    for (const id of Array.from(this.announcedTrackIds)) {
      if (!activeIds.has(id)) this.announcedTrackIds.delete(id);
    }

    return this.evaluateDecision(matchedTracks, nowMs);
  }

  scoreRisk(distanceMeters, ttcSeconds, zone, confidence) {
    const distRisk = Math.max(0, Math.min(1, (3.8 - distanceMeters) / 3.0));
    const ttcRisk = ttcSeconds < 5 ? Math.max(0, Math.min(1, (5 - ttcSeconds) / 3.8)) : 0;
    const zoneWeight = zone === 'Center' ? 1.0 : 0.72;
    const riskScore = Number(Math.min(1, (0.65 * distRisk + 0.35 * ttcRisk) * zoneWeight * (0.7 + 0.3 * confidence)).toFixed(2));

    let riskLevel = 'SAFE';
    if (distanceMeters <= 1.2 || (ttcSeconds <= 1.8 && zone === 'Center') || riskScore >= 0.72) {
      riskLevel = 'DANGER';
    } else if (distanceMeters <= 2.6 || ttcSeconds <= 3.5 || riskScore >= 0.38) {
      riskLevel = 'CAUTION';
    }
    return { riskLevel, riskScore };
  }

  formatCleanMeters(meters) {
    if (meters < 1.5) return `${meters.toFixed(1)} meters`;
    return `${Math.round(meters)} meters`;
  }

  describeSceneCalm(isKannada = false) {
    if (!this.tracks || this.tracks.length === 0) {
      return isKannada ? 'ಮುಂದೆ ದಾರಿ ಸ್ಪಷ್ಟವಾಗಿದೆ.' : 'Path ahead is clear.';
    }
    const primary = this.tracks[0];
    const dist = this.formatCleanMeters(primary.distanceMeters);
    if (isKannada) {
      return `ಮುಂದೆ ${dist} ದೂರದಲ್ಲಿ ಅಡಚಣೆ ಇದೆ.`;
    }
    const where = primary.zone === 'Center' ? 'ahead' : `on your ${primary.zone.toLowerCase()}`;
    if (this.tracks.length === 1) {
      return `${primary.label} ${dist} ${where}.`;
    }
    const second = this.tracks[1];
    const secondWhere = second.zone === 'Center' ? 'ahead' : `on your ${second.zone.toLowerCase()}`;
    return `${primary.label} ${dist} ${where}, and ${second.label} ${secondWhere}.`;
  }

  answerYesNoQuestion(questionKind, sourceActive, isKannada = false) {
    if (!sourceActive) {
      return isKannada
        ? 'ಇಲ್ಲ, ಕ್ಯಾಮೆರಾ ಆಫ್ ಆಗಿದೆ. ಸ್ಟಾರ್ಟ್ ಲೈವ್ ಕ್ಯಾಮ್ ಎಂದು ಹೇಳಿ.'
        : 'Camera is off. Say start live cam first.';
    }

    const vehicleClasses = new Set(['car', 'bus', 'truck', 'motorcycle', 'bicycle']);
    const vehicles = this.tracks.filter((t) => vehicleClasses.has(t.label));
    const decision = this.latestDecision;
    const corridors = decision ? decision.corridors : { Left: 100, Center: 100, Right: 100 };

    const whereText = (t) => (t.zone === 'Center' ? 'ahead' : `on your ${t.zone.toLowerCase()}`);

    if (questionKind === 'TRAFFIC_FREE') {
      if (vehicles.length === 0) {
        return isKannada ? 'ಹೌದು, ಟ್ರಾಫಿಕ್ ಮುಕ್ತವಾಗಿದೆ.' : 'Yes, traffic is free.';
      }
      const v = vehicles[0];
      return isKannada
        ? `ಇಲ್ಲ, ${this.formatCleanMeters(v.distanceMeters)} ದೂರದಲ್ಲಿ ವಾಹನ ಇದೆ.`
        : `No, ${v.label} ${this.formatCleanMeters(v.distanceMeters)} ${whereText(v)}.`;
    }

    if (questionKind === 'ANY_TRAFFIC') {
      if (vehicles.length > 0) {
        const v = vehicles[0];
        return isKannada
          ? `ಹೌದು, ${this.formatCleanMeters(v.distanceMeters)} ದೂರದಲ್ಲಿ ವಾಹನ ಇದೆ.`
          : `Yes, ${v.label} ${this.formatCleanMeters(v.distanceMeters)} ${whereText(v)}.`;
      }
      return isKannada ? 'ಇಲ್ಲ, ಯಾವುದೇ ವಾಹನ ಕಾಣಿಸುತ್ತಿಲ್ಲ.' : 'No, no vehicles detected.';
    }

    if (questionKind === 'SIDE_CLEAR_LEFT' || questionKind === 'SIDE_CLEAR_RIGHT') {
      const side = questionKind === 'SIDE_CLEAR_LEFT' ? 'Left' : 'Right';
      const sideBlocker = this.tracks.find((t) => t.zone === side && t.distanceMeters <= 2.8);
      if (!sideBlocker && corridors[side] >= 70) {
        return `Yes, ${side.toLowerCase()} is clear.`;
      }
      return sideBlocker
        ? `No, ${sideBlocker.label} ${this.formatCleanMeters(sideBlocker.distanceMeters)} on your ${side.toLowerCase()}.`
        : `No, ${side.toLowerCase()} is blocked.`;
    }

    if (questionKind === 'PATH_CLEAR') {
      const centerBlocker = this.tracks.find((t) => t.zone === 'Center' && t.distanceMeters <= 2.8);
      if (!centerBlocker && corridors.Center >= 70 && (!decision || decision.severity !== 'danger')) {
        return isKannada ? 'ಹೌದು, ಮುಂದೆ ದಾರಿ ಸುರಕ್ಷಿತವಾಗಿದೆ.' : 'Yes, path ahead is clear.';
      }
      const blocker = centerBlocker || this.tracks[0];
      return blocker
        ? `No, ${blocker.label} ${this.formatCleanMeters(blocker.distanceMeters)} ${whereText(blocker)}.`
        : 'No, obstacle ahead.';
    }

    if (questionKind === 'ANY_OBSTACLE') {
      if (this.tracks.length === 0) {
        return isKannada ? 'ಇಲ್ಲ, ಮುಂದೆ ಯಾವುದೇ ಅಡಚಣೆ ಇಲ್ಲ.' : 'No, nothing detected ahead.';
      }
      const top = this.tracks[0];
      return `Yes, ${top.label} ${this.formatCleanMeters(top.distanceMeters)} ${whereText(top)}.`;
    }

    return this.describeSceneCalm(isKannada);
  }

  evaluateDecision(tracks, nowMs) {
    const corridorPenalty = { Left: 0, Center: 0, Right: 0 };
    for (const t of tracks) {
      const penalty = Math.max(0, Math.min(1, (3.6 - t.distanceMeters) / 2.8));
      corridorPenalty[t.zone] = Math.max(corridorPenalty[t.zone], penalty);
    }

    const leftScore = Math.round((1 - corridorPenalty.Left) * 100);
    const centerScore = Math.round((1 - corridorPenalty.Center) * 100);
    const rightScore = Math.round((1 - corridorPenalty.Right) * 100);

    const top = tracks[0] || null;
    const centerThreat = tracks.find((t) => t.zone === 'Center') || null;
    const minDist = top ? top.distanceMeters : null;
    const minTtc = tracks.reduce((acc, t) => Math.min(acc, t.ttcSeconds), 99);

    let action = 'CONTINUE';
    let severity = 'safe';
    let messageEn = 'Path clear.';
    let messageKn = 'ಮುಂದೆ ದಾರಿ ಸುರಕ್ಷಿತವಾಗಿದೆ.';

    if (top && (top.riskLevel === 'DANGER' || (centerThreat && centerThreat.distanceMeters <= 1.2))) {
      const blocker = centerThreat || top;
      if (leftScore >= 60 && leftScore >= rightScore + 15) {
        action = 'MOVE LEFT';
        severity = 'danger';
        messageEn = `Stop. ${blocker.label} ahead. Move left.`;
        messageKn = `ನಿಲ್ಲಿ. ಮುಂದೆ ಅಡಚಣೆ ಇದೆ. ಎಡಕ್ಕೆ ಸರಿಯಿರಿ.`;
      } else if (rightScore >= 60 && rightScore >= leftScore + 15) {
        action = 'MOVE RIGHT';
        severity = 'danger';
        messageEn = `Stop. ${blocker.label} ahead. Move right.`;
        messageKn = `ನಿಲ್ಲಿ. ಮುಂದೆ ಅಡಚಣೆ ಇದೆ. ಬಲಕ್ಕೆ ಸರಿಯಿರಿ.`;
      } else {
        action = 'STOP';
        severity = 'danger';
        messageEn = `Stop. ${blocker.label} very close.`;
        messageKn = `ನಿಲ್ಲಿ. ತುಂಬಾ ಹತ್ತಿರದಲ್ಲಿ ಅಡಚಣೆ ಇದೆ.`;
      }
    } else if (centerThreat && centerThreat.distanceMeters <= 2.8) {
      severity = 'caution';
      const distStr = this.formatCleanMeters(centerThreat.distanceMeters);
      if (leftScore >= rightScore) {
        action = 'SLIGHT LEFT';
        messageEn = `${centerThreat.label} ${distStr} ahead. Keep left.`;
        messageKn = `ಮುಂದೆ ಅಡಚಣೆ ಇದೆ. ಸ್ವಲ್ಪ ಎಡಕ್ಕೆ ಸರಿಯಿರಿ.`;
      } else {
        action = 'SLIGHT RIGHT';
        messageEn = `${centerThreat.label} ${distStr} ahead. Keep right.`;
        messageKn = `ಮುಂದೆ ಅಡಚಣೆ ಇದೆ. ಸ್ವಲ್ಪ ಬಲಕ್ಕೆ ಸರಿಯಿರಿ.`;
      }
    } else if (top && top.riskLevel === 'CAUTION') {
      severity = 'caution';
      action = 'CAUTION';
      messageEn = `${top.label} on your ${top.zone.toLowerCase()}.`;
      messageKn = `${top.zone === 'Left' ? 'ಎಡಭಾಗದಲ್ಲಿ' : 'ಬಲಭಾಗದಲ್ಲಿ'} ಅಡಚಣೆ ಇದೆ.`;
    }

    // Sequential scan selection: prioritize unannounced danger/caution tracks cleanly
    let scanTarget = null;
    if (tracks.length > 0) {
      scanTarget = tracks.find((t) => !this.announcedTrackIds.has(t.id)) || tracks[0];
      if (nowMs - this.lastScanAdvanceMs > 3000 && scanTarget) {
        this.announcedTrackIds.add(scanTarget.id);
        this.lastScanAdvanceMs = nowMs;
      }
    }

    const decision = {
      action,
      severity,
      messageEn,
      messageKn,
      corridors: { Left: leftScore, Center: centerScore, Right: rightScore },
      tracks,
      scanTarget,
      nearestDistanceMeters: minDist,
      minTtcSeconds: minTtc < 90 ? minTtc : null,
      overallRisk: severity === 'danger' ? 'DANGER' : severity === 'caution' ? 'CAUTION' : 'SAFE'
    };
    this.latestDecision = decision;
    return decision;
  }
}
