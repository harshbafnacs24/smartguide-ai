// Horizon-Based Wall & Floor-Line Distance Detector
// Finds flat low-texture bands above the horizon (48% of height), scans downward
// for the floor boundary (baseRow), and estimates distance via pinhole projection.

export class WallDetector {
  constructor() {
    this.sampleW = 64;
    this.sampleH = 48;
    this.offscreen = document.createElement('canvas');
    this.offscreen.width = this.sampleW;
    this.offscreen.height = this.sampleH;
    this.offCtx = this.offscreen.getContext('2d', { willReadFrequently: true });
    this.zoneStreak = { Left: 0, Center: 0, Right: 0 };
    this.smoothedDist = { Left: null, Center: null, Right: null };
    this.potholeStreak = { Left: 0, Center: 0, Right: 0 };
    this.potholeDist = { Left: null, Center: null, Right: null };
    this.darkFrameStreak = 0;
    this.viewBlocked = false;
  }

  reset() {
    this.zoneStreak = { Left: 0, Center: 0, Right: 0 };
    this.smoothedDist = { Left: null, Center: null, Right: null };
    this.potholeStreak = { Left: 0, Center: 0, Right: 0 };
    this.potholeDist = { Left: null, Center: null, Right: null };
    this.darkFrameStreak = 0;
    this.viewBlocked = false;
  }

  detect(sourceEl, frameWidth, frameHeight, existingDetections = [], options = {}) {
    if (!sourceEl || !frameWidth || !frameHeight) return [];
    const requiredStreak = options.singleFrame ? 1 : 5;

    this.offCtx.drawImage(sourceEl, 0, 0, this.sampleW, this.sampleH);
    const data = this.offCtx.getImageData(0, 0, this.sampleW, this.sampleH).data;
    const W = this.sampleW;
    const H = this.sampleH;

    // Precompute luminance grid and whole-frame mean luminance
    const lum = new Float32Array(W * H);
    let totalLum = 0;
    for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
      const v = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      lum[p] = v;
      totalLum += v;
    }

    const frameMeanLum = totalLum / (W * H);
    if (frameMeanLum < 18) {
      this.darkFrameStreak += 1;
      if (this.darkFrameStreak >= 6) {
        this.viewBlocked = true;
        this.zoneStreak = { Left: 0, Center: 0, Right: 0 };
        return [];
      }
    } else {
      this.darkFrameStreak = 0;
      this.viewBlocked = false;
    }

    const zones = [
      { name: 'Left', x0: 2, x1: 20, xMinNorm: 0.0, xMaxNorm: 0.34, bbox: [0, frameHeight * 0.12, frameWidth * 0.33, frameHeight * 0.76] },
      { name: 'Center', x0: 21, x1: 42, xMinNorm: 0.34, xMaxNorm: 0.66, bbox: [frameWidth * 0.33, frameHeight * 0.12, frameWidth * 0.34, frameHeight * 0.76] },
      { name: 'Right', x0: 43, x1: 61, xMinNorm: 0.66, xMaxNorm: 1.0, bbox: [frameWidth * 0.67, frameHeight * 0.12, frameWidth * 0.33, frameHeight * 0.76] }
    ];

    const seg = options.segCtx && options.segCtx.segmentationActive ? options.segCtx : null;
    const hazards = [];

    for (const z of zones) {
      const zoneW = z.xMaxNorm - z.xMinNorm;
      const WALL_MOUNTED_OR_SMALL = new Set([
        'clock', 'painting', 'poster', 'board', 'lamp', 'fan', 'mirror',
        'bottle', 'cup', 'wine glass', 'fork', 'knife', 'spoon', 'bowl',
        'plate', 'book', 'cell phone', 'mouse', 'remote', 'keyboard', 'vase'
      ]);
      const hasObjectOverlap = existingDetections.some((d) => {
        if (d.class === 'wall' || d.class === 'pothole' || WALL_MOUNTED_OR_SMALL.has(d.class)) return false;
        const dx0 = d.bbox[0] / Math.max(1, frameWidth);
        const dx1 = (d.bbox[0] + d.bbox[2]) / Math.max(1, frameWidth);
        const overlap = Math.max(0, Math.min(dx1, z.xMaxNorm) - Math.max(dx0, z.xMinNorm));
        return overlap / Math.max(0.01, zoneW) >= 0.28;
      });

      const zSeg = seg && seg.zones ? seg.zones[z.name] : null;
      const segSaysOpenSurface = zSeg && zSeg.wallRatio < 0.18 && zSeg.barrierRatio < 0.25 &&
        (zSeg.walkableRatio >= 0.22 || zSeg.doorRatio >= 0.12 || zSeg.roadRatio >= 0.2);
      const segConfirmsWall = zSeg && (zSeg.wallRatio >= 0.48 || zSeg.barrierRatio >= 0.62);

      // 1. Wall detection (suppressed if real obstacle overlaps or segmentation confirms open surface)
      if (hasObjectOverlap || segSaysOpenSurface) {
        this.zoneStreak[z.name] = 0;
        this.smoothedDist[z.name] = null;
      } else {
        const res = this.analyzeZone(lum, W, H, z.x0, z.x1);
        const segConfirmedFallback = !res.isWall && segConfirmsWall;
        if (!res.isWall && !segConfirmedFallback) {
          this.zoneStreak[z.name] = Math.max(0, this.zoneStreak[z.name] - 1);
          if (this.zoneStreak[z.name] === 0) {
            this.smoothedDist[z.name] = null;
          }
        } else {
          let rawDist = res.rawDistanceMeters;
          let wallBbox = z.bbox;
          let score = res.confidence;

          if (segConfirmedFallback) {
            // Textured/patterned wall confirmed by SegFormer: estimate distance from bottom of wall mask
            const nb = zSeg.wallNormBbox;
            const baseRatio = nb ? Math.min(0.98, nb[1] + nb[3]) : 0.72;
            rawDist = baseRatio >= 0.92
              ? 1.1
              : Number(Math.max(0.6, Math.min(8.0, (1.3 * 0.96) / Math.max(0.06, baseRatio - 0.48))).toFixed(2));
            if (nb) {
              wallBbox = [nb[0] * frameWidth, nb[1] * frameHeight, nb[2] * frameWidth, nb[3] * frameHeight];
            }
            score = Number(Math.min(0.9, 0.58 + (zSeg.wallRatio || zSeg.barrierRatio) * 0.35).toFixed(2));
          }

          if (rawDist > 2.6) {
            // Far background walls are not immediate walking hazards
            this.zoneStreak[z.name] = Math.max(0, this.zoneStreak[z.name] - 1);
          } else {
            this.zoneStreak[z.name] += 1;
            const prev = this.smoothedDist[z.name];
            const emaDist = prev === null
              ? rawDist
              : Number((0.7 * prev + 0.3 * rawDist).toFixed(2));
            this.smoothedDist[z.name] = emaDist;

            if (this.zoneStreak[z.name] >= requiredStreak && emaDist <= 2.4) {
              hazards.push({
                class: 'wall',
                score,
                bbox: wallBbox,
                distanceHint: emaDist
              });
            }
          }
        }
      }

      // 2. Ground pothole / depression detection in lower walking path (outdoors/mixed only)
      const isIndoorScene = seg && seg.sceneEnvironment === 'indoor';
      const potRes = (!hasObjectOverlap && !isIndoorScene)
        ? this.detectPotholeInZone(lum, W, H, z.x0, z.x1, frameWidth, frameHeight)
        : null;
      if (!potRes || potRes.rawDistanceMeters > 2.8) {
        this.potholeStreak[z.name] = Math.max(0, (this.potholeStreak[z.name] || 0) - 1);
        if (this.potholeStreak[z.name] === 0) {
          this.potholeDist[z.name] = null;
        }
      } else {
        this.potholeStreak[z.name] = (this.potholeStreak[z.name] || 0) + 1;
        const prevPot = this.potholeDist[z.name];
        const potDist = prevPot === null
          ? potRes.rawDistanceMeters
          : Number((0.7 * prevPot + 0.3 * potRes.rawDistanceMeters).toFixed(2));
        this.potholeDist[z.name] = potDist;

        if (this.potholeStreak[z.name] >= requiredStreak) {
          hazards.push({
            class: 'pothole',
            score: potRes.confidence,
            bbox: potRes.bbox,
            distanceHint: potDist
          });
        }
      }
    }

    return hazards;
  }

  detectSingleImage(sourceEl, frameWidth, frameHeight, existingDetections = [], options = {}) {
    return this.detect(sourceEl, frameWidth, frameHeight, existingDetections, { ...options, singleFrame: true });
  }

  analyzeZone(lum, W, H, x0, x1) {
    const horizonRow = Math.round(H * 0.48);
    const upperStart = Math.round(H * 0.14);
    const topEnd = Math.round(H * 0.2);

    // Check flat, low-texture wall band above horizon (upperStart .. horizonRow)
    const upperStats = this.computeBandStats(lum, W, x0, x1, upperStart, horizonRow);
    if (upperStats.meanEdge > 9.5 || upperStats.stdDev > 24 || upperStats.meanLum > 220) {
      return { isWall: false, rawDistanceMeters: 99, confidence: 0, baseRatio: 0.48 };
    }

    // Check top rows flatness for close-wall confirmation
    const topStats = this.computeBandStats(lum, W, x0, x1, 2, topEnd);
    const topIsFlat =
      topStats.meanEdge <= 9.5 &&
      topStats.stdDev <= 24 &&
      Math.abs(topStats.meanLum - upperStats.meanLum) <= 22;

    // 2. Scan downward from horizonRow to find the baseRow (floor line where brightness or texture shifts)
    let baseRow = H;
    let consecutiveChanged = 0;

    for (let y = horizonRow + 1; y < H; y++) {
      const rowStats = this.computeBandStats(lum, W, x0, x1, y, y);
      const lumDiff = Math.abs(rowStats.meanLum - upperStats.meanLum);
      const hasFloorLine = lumDiff > 16 || rowStats.meanEdge > 11.0;

      if (hasFloorLine) {
        consecutiveChanged += 1;
        if (consecutiveChanged >= 2 || y >= H - 1) {
          baseRow = y - (consecutiveChanged - 1);
          break;
        }
      } else {
        consecutiveChanged = 0;
      }
    }

    // 3. Distance estimation
    let rawDistanceMeters;
    const baseRatio = baseRow / H;
    if (baseRow >= H - 1) {
      // Flat area reaches bottom of frame
      rawDistanceMeters = topIsFlat ? 1.0 : 1.8;
    } else {
      const denom = Math.max(0.04, baseRatio - 0.48);
      rawDistanceMeters = (1.3 * 0.96) / denom;
    }

    rawDistanceMeters = Number(Math.max(0.5, Math.min(12.0, rawDistanceMeters)).toFixed(2));
    const flatness = Math.max(0, Math.min(1, 1 - upperStats.meanEdge / 12));
    const confidence = Number((0.68 + flatness * 0.25).toFixed(2));

    return {
      isWall: true,
      rawDistanceMeters,
      confidence,
      baseRow,
      baseRatio: Number(baseRatio.toFixed(2)),
      topIsFlat
    };
  }

  computeBandStats(lum, W, x0, x1, y0, y1) {
    let sum = 0;
    let sumSq = 0;
    let edgeSum = 0;
    let count = 0;

    const maxY = Math.min(this.sampleH - 2, y1);
    const maxX = Math.min(W - 2, x1);
    for (let y = Math.max(0, y0); y <= maxY; y++) {
      for (let x = Math.max(0, x0); x <= maxX; x++) {
        const idx = y * W + x;
        const v = lum[idx];
        sum += v;
        sumSq += v * v;
        count += 1;

        const gx = Math.abs(v - lum[idx + 1]);
        const gy = Math.abs(v - lum[idx + W]);
        edgeSum += (gx + gy) * 0.5;
      }
    }

    const meanLum = sum / Math.max(1, count);
    const variance = Math.max(0, sumSq / Math.max(1, count) - meanLum * meanLum);
    return {
      meanLum,
      stdDev: Math.sqrt(variance),
      meanEdge: edgeSum / Math.max(1, count)
    };
  }

  detectPotholeInZone(lum, W, H, x0, x1, frameWidth, frameHeight) {
    const yMin = Math.round(H * 0.56);
    const yMax = Math.round(H * 0.90);
    const candidates = [
      { pw: 6, ph: 3 },
      { pw: 9, ph: 4 }
    ];

    let best = null;
    for (const { pw, ph } of candidates) {
      for (let py = yMin; py + ph + 2 <= yMax; py += 2) {
        for (let px = x0 + 2; px + pw + 2 <= x1; px += 2) {
          const inner = this.computeBandStats(lum, W, px, px + pw - 1, py, py + ph - 1);
          const topRing = this.computeBandStats(lum, W, px, px + pw - 1, py - 2, py - 1);
          const botRing = this.computeBandStats(lum, W, px, px + pw - 1, py + ph, py + ph + 1);
          const leftRing = this.computeBandStats(lum, W, px - 2, px - 1, py, py + ph - 1);
          const rightRing = this.computeBandStats(lum, W, px + pw, px + pw + 1, py, py + ph - 1);

          const cTop = topRing.meanLum - inner.meanLum;
          const cBot = botRing.meanLum - inner.meanLum;
          const cLeft = leftRing.meanLum - inner.meanLum;
          const cRight = rightRing.meanLum - inner.meanLum;
          const avgRing = (topRing.meanLum + botRing.meanLum + leftRing.meanLum + rightRing.meanLum) / 4;
          const contrast = avgRing - inner.meanLum;

          if (cTop < 22 || cBot < 20 || cLeft < 18 || cRight < 18 || contrast < 26) continue;
          if (inner.meanEdge < 4.5 && topRing.meanEdge < 4.0) continue; // Ignore completely noiseless flat UI/box graphics

          const score = contrast + inner.meanEdge * 0.6;
          if (!best || score > best.score) {
            best = { px, py, pw, ph, score, contrast };
          }
        }
      }
    }

    if (!best) return null;
    const baseRatio = (best.py + best.ph) / H;
    const rawDistanceMeters = Number(
      Math.max(0.6, Math.min(5.0, 0.55 / Math.max(0.08, baseRatio - 0.44))).toFixed(2)
    );
    const confidence = Number(Math.min(0.88, 0.56 + best.contrast / 120).toFixed(2));
    return {
      bbox: [
        (best.px / W) * frameWidth,
        (best.py / H) * frameHeight,
        (best.pw / W) * frameWidth,
        (best.ph / H) * frameHeight
      ],
      rawDistanceMeters,
      confidence
    };
  }
}
