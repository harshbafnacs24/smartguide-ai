// Lightweight Pixel-Based Wall & Flat Barrier Detector
// Supplements COCO-SSD (which has no 'wall' or 'door' class) by detecting
// low-texture, vertically continuous surfaces blocking Left / Center / Right corridors.

export class WallDetector {
  constructor() {
    this.sampleW = 64;
    this.sampleH = 48;
    this.offscreen = document.createElement('canvas');
    this.offscreen.width = this.sampleW;
    this.offscreen.height = this.sampleH;
    this.offCtx = this.offscreen.getContext('2d', { willReadFrequently: true });
    this.zoneStreak = { Left: 0, Center: 0, Right: 0 };
  }

  reset() {
    this.zoneStreak = { Left: 0, Center: 0, Right: 0 };
  }

  detect(sourceEl, frameWidth, frameHeight, existingDetections = []) {
    if (!sourceEl || !frameWidth || !frameHeight) return [];

    this.offCtx.drawImage(sourceEl, 0, 0, this.sampleW, this.sampleH);
    const data = this.offCtx.getImageData(0, 0, this.sampleW, this.sampleH).data;
    const W = this.sampleW;
    const H = this.sampleH;

    // Precompute luminance grid
    const lum = new Float32Array(W * H);
    for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
      lum[p] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    }

    const zones = [
      { name: 'Left', x0: 2, x1: 20, bbox: [0, frameHeight * 0.12, frameWidth * 0.33, frameHeight * 0.76] },
      { name: 'Center', x0: 21, x1: 42, bbox: [frameWidth * 0.33, frameHeight * 0.12, frameWidth * 0.34, frameHeight * 0.76] },
      { name: 'Right', x0: 43, x1: 61, bbox: [frameWidth * 0.67, frameHeight * 0.12, frameWidth * 0.33, frameHeight * 0.76] }
    ];

    const walls = [];
    for (const z of zones) {
      // Skip if COCO-SSD already detected an object occupying this zone
      const hasCocoInZone = existingDetections.some((d) => {
        const cx = (d.bbox[0] + d.bbox[2] / 2) / Math.max(1, frameWidth);
        if (z.name === 'Left') return cx < 0.34;
        if (z.name === 'Right') return cx > 0.66;
        return cx >= 0.34 && cx <= 0.66;
      });
      if (hasCocoInZone) {
        this.zoneStreak[z.name] = 0;
        continue;
      }

      const stats = this.analyzeZone(lum, W, z.x0, z.x1, 7, 40);
      const isOccludedDark = stats.meanLum < 16 && stats.meanEdge < 4.5;
      const isFlatWall =
        stats.meanEdge < 9.5 &&
        stats.stdDev < 24 &&
        stats.bandDiff < 20;

      if (isOccludedDark || isFlatWall) {
        this.zoneStreak[z.name] += 1;
      } else {
        this.zoneStreak[z.name] = Math.max(0, this.zoneStreak[z.name] - 1);
      }

      // Require 2 consecutive frames (or instant for single-image) via streak >= 1
      if (this.zoneStreak[z.name] >= 2) {
        const flatness = Math.max(0, Math.min(1, 1 - stats.meanEdge / 12));
        const conf = Number((0.68 + flatness * 0.25).toFixed(2));
        walls.push({
          class: 'wall',
          score: conf,
          bbox: z.bbox
        });
      }
    }

    return walls;
  }

  detectSingleImage(sourceEl, frameWidth, frameHeight, existingDetections = []) {
    // Allow immediate single-frame wall detection for uploaded photos
    const res = this.detect(sourceEl, frameWidth, frameHeight, existingDetections);
    if (res.length > 0) return res;
    return this.detect(sourceEl, frameWidth, frameHeight, existingDetections);
  }

  analyzeZone(lum, W, x0, x1, y0, y1) {
    let sum = 0;
    let sumSq = 0;
    let edgeSum = 0;
    let count = 0;
    let upperSum = 0;
    let upperCount = 0;
    let lowerSum = 0;
    let lowerCount = 0;

    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const idx = y * W + x;
        const v = lum[idx];
        sum += v;
        sumSq += v * v;
        count += 1;

        const gx = Math.abs(v - lum[idx + 1]);
        const gy = Math.abs(v - lum[idx + W]);
        edgeSum += (gx + gy) * 0.5;

        if (y <= y0 + 10) {
          upperSum += v;
          upperCount += 1;
        } else if (y >= y1 - 10) {
          lowerSum += v;
          lowerCount += 1;
        }
      }
    }

    const meanLum = sum / Math.max(1, count);
    const variance = Math.max(0, sumSq / Math.max(1, count) - meanLum * meanLum);
    const stdDev = Math.sqrt(variance);
    const meanEdge = edgeSum / Math.max(1, count);
    const upperMean = upperSum / Math.max(1, upperCount);
    const lowerMean = lowerSum / Math.max(1, lowerCount);
    const bandDiff = Math.abs(upperMean - lowerMean);

    return { meanLum, stdDev, meanEdge, bandDiff };
  }
}
