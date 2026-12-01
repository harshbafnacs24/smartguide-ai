// Lightweight Semantic Scene Segmentation (SegFormer-B0 ADE20K via ONNX Runtime Web)
// Runs locally in the browser (4.2 MB quantized model) to detect walls, floors,
// sidewalks, roads, buildings, doors, and stairs.

const ADE_LABELS = {
  WALL: 0,
  BUILDING: 1,
  FLOOR: 3,
  TREE: 4,
  ROAD: 6,
  GRASS: 9,
  SIDEWALK: 11,
  PERSON: 12,
  EARTH: 13,
  DOOR: 14,
  TABLE: 15,
  PLANT: 17,
  CHAIR: 19,
  CAR: 20,
  WATER: 21,
  SOFA: 23,
  ARMCHAIR: 30,
  SEAT: 31,
  FENCE: 32,
  DESK: 33,
  SIGNBOARD: 43,
  COLUMN: 42,
  PATH: 52,
  STAIRS: 53,
  STAIRWAY: 59,
  COFFEE_TABLE: 64,
  BENCH: 69,
  BUS: 80,
  TRUCK: 83,
  STREETLIGHT: 87,
  POLE: 93,
  VAN: 102,
  MINIBIKE: 116,
  STEP: 121,
  BICYCLE: 127,
  TRAFFIC_LIGHT: 136
};

const SEMANTIC_OBSTACLE_MAP = new Map([
  [ADE_LABELS.PERSON, 'person'],
  [ADE_LABELS.CAR, 'car'],
  [ADE_LABELS.VAN, 'car'],
  [ADE_LABELS.BUS, 'bus'],
  [ADE_LABELS.TRUCK, 'truck'],
  [ADE_LABELS.MINIBIKE, 'motorcycle'],
  [ADE_LABELS.BICYCLE, 'bicycle'],
  [ADE_LABELS.BENCH, 'bench'],
  [ADE_LABELS.CHAIR, 'chair'],
  [ADE_LABELS.ARMCHAIR, 'chair'],
  [ADE_LABELS.SEAT, 'bench'],
  [ADE_LABELS.SOFA, 'couch'],
  [ADE_LABELS.TABLE, 'dining table'],
  [ADE_LABELS.DESK, 'dining table'],
  [ADE_LABELS.COFFEE_TABLE, 'dining table'],
  [ADE_LABELS.TRAFFIC_LIGHT, 'traffic light'],
  [ADE_LABELS.SIGNBOARD, 'stop sign'],
  [ADE_LABELS.POLE, 'pole'],
  [ADE_LABELS.STREETLIGHT, 'pole'],
  [ADE_LABELS.TREE, 'tree']
]);

const WALKABLE_IDS = new Set([ADE_LABELS.FLOOR, ADE_LABELS.SIDEWALK, ADE_LABELS.PATH, ADE_LABELS.EARTH, ADE_LABELS.GRASS]);
const BARRIER_IDS = new Set([ADE_LABELS.WALL, ADE_LABELS.BUILDING, ADE_LABELS.FENCE, ADE_LABELS.COLUMN]);
const STAIR_IDS = new Set([ADE_LABELS.STAIRS, ADE_LABELS.STAIRWAY, ADE_LABELS.STEP]);

const IMAGENET_MEAN = [0.485, 0.456, 0.406];
const IMAGENET_STD = [0.229, 0.224, 0.225];

export class SceneSegmenter {
  constructor() {
    this.session = null;
    this.ready = false;
    this.loading = false;
    this.busy = false;
    this.error = null;
    this.inputSize = 256; // 256x256 -> 64x64 label grid (~250ms in WASM)
    this.offscreen = document.createElement('canvas');
    this.offscreen.width = this.inputSize;
    this.offscreen.height = this.inputSize;
    this.offCtx = this.offscreen.getContext('2d', { willReadFrequently: true });
    this.latestContext = null;
  }

  async load(modelUrl = '/models/segformer_ade20k/model_quantized.onnx') {
    if (this.ready || this.loading) return this.ready;
    if (typeof window === 'undefined' || !window.ort) {
      this.error = 'ONNX Runtime Web unavailable';
      return false;
    }

    this.loading = true;
    try {
      window.ort.env.wasm.wasmPaths = '/vendor/ort/';
      window.ort.env.wasm.numThreads = 1; // Single-thread WASM works without COOP/COEP headers on mobile
      this.session = await window.ort.InferenceSession.create(modelUrl, {
        executionProviders: ['wasm']
      });
      this.ready = true;
      this.error = null;
      return true;
    } catch (err) {
      this.error = err.message || 'Failed to load segmentation model';
      this.ready = false;
      return false;
    } finally {
      this.loading = false;
    }
  }

  reset() {
    this.latestContext = null;
  }

  async segment(sourceEl) {
    if (!this.ready || !this.session || this.busy || !sourceEl) {
      return this.latestContext;
    }

    this.busy = true;
    try {
      const S = this.inputSize;
      this.offCtx.drawImage(sourceEl, 0, 0, S, S);
      const rgba = this.offCtx.getImageData(0, 0, S, S).data;

      const planeSize = S * S;
      const floatData = new Float32Array(3 * planeSize);
      for (let i = 0, p = 0; i < planeSize; i += 1, p += 4) {
        const r = rgba[p] / 255;
        const g = rgba[p + 1] / 255;
        const b = rgba[p + 2] / 255;
        floatData[i] = (r - IMAGENET_MEAN[0]) / IMAGENET_STD[0];
        floatData[planeSize + i] = (g - IMAGENET_MEAN[1]) / IMAGENET_STD[1];
        floatData[2 * planeSize + i] = (b - IMAGENET_MEAN[2]) / IMAGENET_STD[2];
      }

      const inputName = this.session.inputNames[0];
      const outputName = this.session.outputNames[0];
      const tensor = new window.ort.Tensor('float32', floatData, [1, 3, S, S]);
      const outputs = await this.session.run({ [inputName]: tensor });
      const logits = outputs[outputName];

      const ctx = this.analyzeLogits(logits.data, logits.dims);
      this.latestContext = ctx;
      return ctx;
    } catch (_err) {
      return this.latestContext;
    } finally {
      this.busy = false;
    }
  }

  analyzeLogits(data, dims) {
    // dims: [1, numClasses, outH, outW] -> [1, 150, 64, 64]
    const numClasses = dims[1];
    const outH = dims[2];
    const outW = dims[3];
    const spatial = outH * outW;

    const zones = {
      Left: { x0: 0, x1: Math.floor(outW * 0.34) },
      Center: { x0: Math.floor(outW * 0.34), x1: Math.floor(outW * 0.66) },
      Right: { x0: Math.floor(outW * 0.66), x1: outW }
    };

    const stats = {};
    const zoneObjects = {};
    for (const [zName, bounds] of Object.entries(zones)) {
      let total = 0;
      let lowerTotal = 0;
      let walkable = 0;
      let lowerWalkable = 0;
      let wall = 0;
      let barrier = 0;
      let road = 0;
      let door = 0;
      let stairs = 0;
      const objAccum = new Map();

      // Focus forward path rows (skip top 15% ceiling/sky)
      const yStart = Math.floor(outH * 0.15);
      const lowerYStart = Math.floor(outH * 0.55);

      for (let y = yStart; y < outH; y++) {
        const isLower = y >= lowerYStart;
        for (let x = bounds.x0; x < bounds.x1; x++) {
          const pix = y * outW + x;
          let bestClass = 0;
          let bestVal = -Infinity;
          for (let c = 0; c < numClasses; c++) {
            const v = data[c * spatial + pix];
            if (v > bestVal) {
              bestVal = v;
              bestClass = c;
            }
          }

          total += 1;
          if (isLower) lowerTotal += 1;

          if (WALKABLE_IDS.has(bestClass)) {
            walkable += 1;
            if (isLower) lowerWalkable += 1;
          } else if (bestClass === ADE_LABELS.WALL) {
            wall += 1;
            barrier += 1;
          } else if (BARRIER_IDS.has(bestClass)) {
            barrier += 1;
          } else if (bestClass === ADE_LABELS.ROAD) {
            road += 1;
          } else if (bestClass === ADE_LABELS.DOOR) {
            door += 1;
          } else if (STAIR_IDS.has(bestClass)) {
            stairs += 1;
          }

          const mappedClass = SEMANTIC_OBSTACLE_MAP.get(bestClass) ||
            (bestClass === ADE_LABELS.WATER && y >= lowerYStart ? 'puddle' : null);
          if (mappedClass) {
            let acc = objAccum.get(mappedClass);
            if (!acc) {
              acc = { count: 0, minX: x, maxX: x, minY: y, maxY: y };
              objAccum.set(mappedClass, acc);
            }
            acc.count += 1;
            if (x < acc.minX) acc.minX = x;
            if (x > acc.maxX) acc.maxX = x;
            if (y < acc.minY) acc.minY = y;
            if (y > acc.maxY) acc.maxY = y;
          }
        }
      }

      const denom = Math.max(1, total);
      const lowerDenom = Math.max(1, lowerTotal);
      stats[zName] = {
        walkableRatio: Number((walkable / denom).toFixed(2)),
        lowerWalkableRatio: Number((lowerWalkable / lowerDenom).toFixed(2)),
        wallRatio: Number((wall / denom).toFixed(2)),
        barrierRatio: Number((barrier / denom).toFixed(2)),
        roadRatio: Number((road / denom).toFixed(2)),
        doorRatio: Number((door / denom).toFixed(2)),
        stairsRatio: Number((stairs / denom).toFixed(2))
      };

      const zoneDetections = [];
      for (const [label, acc] of objAccum.entries()) {
        // Require coherent obstacle mass so isolated single-pixel noise is ignored
        const minPixels = label === 'pole' || label === 'traffic light' ? 14 : 22;
        if (acc.count < minPixels) continue;
        zoneDetections.push({
          class: label,
          score: Number(Math.min(0.88, 0.55 + acc.count / 240).toFixed(2)),
          normBbox: [
            acc.minX / outW,
            acc.minY / outH,
            Math.max(0.06, (acc.maxX - acc.minX + 1) / outW),
            Math.max(0.08, (acc.maxY - acc.minY + 1) / outH)
          ],
          zone: zName
        });
      }
      zoneDetections.sort((a, b) => (b.normBbox[1] + b.normBbox[3]) - (a.normBbox[1] + a.normBbox[3]));
      zoneObjects[zName] = zoneDetections.slice(0, 2);
    }

    const wallZones = Object.keys(stats).filter((z) => stats[z].wallRatio >= 0.42 || stats[z].barrierRatio >= 0.55);
    const roadZones = Object.keys(stats).filter((z) => stats[z].roadRatio >= 0.35);
    const stairsZones = Object.keys(stats).filter((z) => stats[z].stairsRatio >= 0.12);
    const doorZones = Object.keys(stats).filter((z) => stats[z].doorRatio >= 0.14);

    return {
      segmentationActive: true,
      zones: stats,
      wallZones,
      roadZones,
      stairsZones,
      doorZones,
      zoneObjects,
      lowerWalkableCenter: stats.Center.lowerWalkableRatio,
      timestampMs: performance.now()
    };
  }
}
