// Lightweight Semantic Scene Segmentation (SegFormer-B0 ADE20K via ONNX Runtime Web)
// Runs locally in the browser (4.2 MB quantized model) to detect humans, walls, doors,
// stairs, sidewalks, roads, buildings, and common day-to-day indoor/outdoor objects.

const ADE_LABELS = {
  WALL: 0,
  BUILDING: 1,
  SKY: 2,
  FLOOR: 3,
  TREE: 4,
  CEILING: 5,
  ROAD: 6,
  BED: 7,
  WINDOWPANE: 8,
  GRASS: 9,
  CABINET: 10,
  SIDEWALK: 11,
  PERSON: 12,
  EARTH: 13,
  DOOR: 14,
  TABLE: 15,
  PLANT: 17,
  CURTAIN: 18,
  CHAIR: 19,
  CAR: 20,
  WATER: 21,
  PAINTING: 22,
  SOFA: 23,
  SHELF: 24,
  HOUSE: 25,
  MIRROR: 27,
  RUG: 28,
  ARMCHAIR: 30,
  SEAT: 31,
  FENCE: 32,
  DESK: 33,
  ROCK: 34,
  WARDROBE: 35,
  LAMP: 36,
  BATHTUB: 37,
  RAILING: 38,
  CUSHION: 39,
  BOX: 41,
  COLUMN: 42,
  SIGNBOARD: 43,
  CHEST_OF_DRAWERS: 44,
  COUNTER: 45,
  SAND: 46,
  SINK: 47,
  FIREPLACE: 49,
  REFRIGERATOR: 50,
  PATH: 52,
  STAIRS: 53,
  CASE: 55,
  POOL_TABLE: 56,
  PILLOW: 57,
  SCREEN_DOOR: 58,
  STAIRWAY: 59,
  BRIDGE: 61,
  BOOKCASE: 62,
  BLIND: 63,
  COFFEE_TABLE: 64,
  TOILET: 65,
  FLOWER: 66,
  BOOK: 67,
  BENCH: 69,
  COUNTERTOP: 70,
  STOVE: 71,
  PALM: 72,
  KITCHEN_ISLAND: 73,
  COMPUTER: 74,
  SWIVEL_CHAIR: 75,
  BAR: 77,
  ARCADE_MACHINE: 78,
  BUS: 80,
  TOWEL: 81,
  LIGHT: 82,
  TRUCK: 83,
  CHANDELIER: 85,
  AWNING: 86,
  STREETLIGHT: 87,
  BOOTH: 88,
  TELEVISION: 89,
  DIRT_TRACK: 91,
  APPAREL: 92,
  POLE: 93,
  LAND: 94,
  BANNISTER: 95,
  ESCALATOR: 96,
  OTTOMAN: 97,
  BOTTLE: 98,
  BUFFET: 99,
  POSTER: 100,
  STAGE: 101,
  VAN: 102,
  FOUNTAIN: 104,
  CANOPY: 106,
  WASHER: 107,
  PLAYTHING: 108,
  STOOL: 110,
  BARREL: 111,
  BASKET: 112,
  BAG: 115,
  MINIBIKE: 116,
  CRADLE: 117,
  OVEN: 118,
  BALL: 119,
  FOOD: 120,
  STEP: 121,
  MICROWAVE: 124,
  POT: 125,
  ANIMAL: 126,
  BICYCLE: 127,
  DISHWASHER: 129,
  SCREEN: 130,
  BLANKET: 131,
  SCULPTURE: 132,
  SCONCE: 134,
  VASE: 135,
  TRAFFIC_LIGHT: 136,
  TRAY: 137,
  ASHCAN: 138,
  FAN: 139,
  CRT_SCREEN: 141,
  PLATE: 142,
  MONITOR: 143,
  BULLETIN_BOARD: 144,
  SHOWER: 145,
  RADIATOR: 146,
  GLASS: 147,
  CLOCK: 148
};

const SEMANTIC_OBSTACLE_MAP = new Map([
  // Humans & animals
  [ADE_LABELS.PERSON, 'person'],
  [ADE_LABELS.ANIMAL, 'animal'],

  // Doors & vertical transitions
  [ADE_LABELS.DOOR, 'door'],
  [ADE_LABELS.SCREEN_DOOR, 'door'],
  [ADE_LABELS.STAIRS, 'stairs'],
  [ADE_LABELS.STAIRWAY, 'stairs'],
  [ADE_LABELS.STEP, 'step'],
  [ADE_LABELS.ESCALATOR, 'escalator'],

  // Structural barriers & street hazards
  [ADE_LABELS.FENCE, 'fence'],
  [ADE_LABELS.COLUMN, 'pillar'],
  [ADE_LABELS.RAILING, 'railing'],
  [ADE_LABELS.BANNISTER, 'railing'],
  [ADE_LABELS.WINDOWPANE, 'glass window'],
  [ADE_LABELS.RADIATOR, 'radiator'],

  // Vehicles & street objects
  [ADE_LABELS.CAR, 'car'],
  [ADE_LABELS.VAN, 'car'],
  [ADE_LABELS.BUS, 'bus'],
  [ADE_LABELS.TRUCK, 'truck'],
  [ADE_LABELS.MINIBIKE, 'motorcycle'],
  [ADE_LABELS.BICYCLE, 'bicycle'],
  [ADE_LABELS.TRAFFIC_LIGHT, 'traffic light'],
  [ADE_LABELS.SIGNBOARD, 'stop sign'],
  [ADE_LABELS.POLE, 'pole'],
  [ADE_LABELS.STREETLIGHT, 'pole'],
  [ADE_LABELS.TREE, 'tree'],
  [ADE_LABELS.PALM, 'tree'],
  [ADE_LABELS.ASHCAN, 'trash bin'],
  [ADE_LABELS.BOOTH, 'booth'],
  [ADE_LABELS.FOUNTAIN, 'fountain'],
  [ADE_LABELS.ROCK, 'rock'],
  [ADE_LABELS.SCULPTURE, 'sculpture'],
  [ADE_LABELS.BARREL, 'barrel'],

  // Furniture & large indoor fixtures
  [ADE_LABELS.BENCH, 'bench'],
  [ADE_LABELS.SEAT, 'bench'],
  [ADE_LABELS.CHAIR, 'chair'],
  [ADE_LABELS.ARMCHAIR, 'chair'],
  [ADE_LABELS.SWIVEL_CHAIR, 'chair'],
  [ADE_LABELS.STOOL, 'stool'],
  [ADE_LABELS.SOFA, 'couch'],
  [ADE_LABELS.OTTOMAN, 'ottoman'],
  [ADE_LABELS.TABLE, 'dining table'],
  [ADE_LABELS.DESK, 'desk'],
  [ADE_LABELS.COFFEE_TABLE, 'coffee table'],
  [ADE_LABELS.POOL_TABLE, 'dining table'],
  [ADE_LABELS.COUNTER, 'counter'],
  [ADE_LABELS.COUNTERTOP, 'counter'],
  [ADE_LABELS.KITCHEN_ISLAND, 'counter'],
  [ADE_LABELS.BAR, 'counter'],
  [ADE_LABELS.BED, 'bed'],
  [ADE_LABELS.CRADLE, 'bed'],
  [ADE_LABELS.CABINET, 'cabinet'],
  [ADE_LABELS.SHELF, 'shelf'],
  [ADE_LABELS.BOOKCASE, 'shelf'],
  [ADE_LABELS.WARDROBE, 'wardrobe'],
  [ADE_LABELS.CHEST_OF_DRAWERS, 'cabinet'],
  [ADE_LABELS.BUFFET, 'cabinet'],
  [ADE_LABELS.FIREPLACE, 'fireplace'],

  // Appliances & bathroom/kitchen fixtures
  [ADE_LABELS.REFRIGERATOR, 'refrigerator'],
  [ADE_LABELS.OVEN, 'oven'],
  [ADE_LABELS.STOVE, 'stove'],
  [ADE_LABELS.MICROWAVE, 'microwave'],
  [ADE_LABELS.DISHWASHER, 'dishwasher'],
  [ADE_LABELS.WASHER, 'washer'],
  [ADE_LABELS.SINK, 'sink'],
  [ADE_LABELS.TOILET, 'toilet'],
  [ADE_LABELS.BATHTUB, 'bathtub'],
  [ADE_LABELS.SHOWER, 'shower'],
  [ADE_LABELS.ARCADE_MACHINE, 'machine'],

  // Screens, electronics & lighting
  [ADE_LABELS.TELEVISION, 'tv'],
  [ADE_LABELS.MONITOR, 'monitor'],
  [ADE_LABELS.CRT_SCREEN, 'monitor'],
  [ADE_LABELS.SCREEN, 'tv'],
  [ADE_LABELS.COMPUTER, 'laptop'],
  [ADE_LABELS.LAMP, 'lamp'],
  [ADE_LABELS.LIGHT, 'lamp'],
  [ADE_LABELS.FAN, 'fan'],

  // Common day-to-day items & clutter
  [ADE_LABELS.BOTTLE, 'bottle'],
  [ADE_LABELS.GLASS, 'cup'],
  [ADE_LABELS.PLATE, 'plate'],
  [ADE_LABELS.POT, 'pot'],
  [ADE_LABELS.TRAY, 'tray'],
  [ADE_LABELS.FOOD, 'food'],
  [ADE_LABELS.BOOK, 'book'],
  [ADE_LABELS.BOX, 'box'],
  [ADE_LABELS.BASKET, 'basket'],
  [ADE_LABELS.BAG, 'bag'],
  [ADE_LABELS.CASE, 'suitcase'],
  [ADE_LABELS.VASE, 'vase'],
  [ADE_LABELS.CLOCK, 'clock'],
  [ADE_LABELS.MIRROR, 'mirror'],
  [ADE_LABELS.CURTAIN, 'curtain'],
  [ADE_LABELS.BLIND, 'curtain'],
  [ADE_LABELS.PLANT, 'potted plant'],
  [ADE_LABELS.FLOWER, 'potted plant'],
  [ADE_LABELS.TOWEL, 'towel'],
  [ADE_LABELS.BLANKET, 'blanket'],
  [ADE_LABELS.PILLOW, 'pillow'],
  [ADE_LABELS.BALL, 'sports ball'],
  [ADE_LABELS.PLAYTHING, 'toy'],
  [ADE_LABELS.APPAREL, 'clothing'],
  [ADE_LABELS.PAINTING, 'painting'],
  [ADE_LABELS.POSTER, 'poster'],
  [ADE_LABELS.BULLETIN_BOARD, 'board']
]);

const SMALL_ITEM_LABELS = new Set([
  'bottle', 'cup', 'plate', 'pot', 'tray', 'food', 'book', 'vase', 'clock',
  'pillow', 'towel', 'sports ball', 'toy', 'pole', 'traffic light', 'step', 'fan', 'bag'
]);

const PRIORITY_SEMANTIC_LABELS = new Set([
  'stairs', 'escalator', 'step', 'door', 'person', 'car', 'bus', 'truck',
  'motorcycle', 'bicycle', 'pillar', 'fence', 'railing', 'puddle'
]);

// Wall-hung / decorative items that should not emit walking obstacle boxes unless large & low
const DECORATIVE_WALL_LABELS = new Set([
  'painting', 'poster', 'board', 'clock', 'mirror', 'curtain', 'lamp', 'glass window'
]);

const WALKABLE_IDS = new Set([
  ADE_LABELS.FLOOR,
  ADE_LABELS.SIDEWALK,
  ADE_LABELS.PATH,
  ADE_LABELS.EARTH,
  ADE_LABELS.GRASS,
  ADE_LABELS.RUG,
  ADE_LABELS.DIRT_TRACK,
  ADE_LABELS.SAND,
  ADE_LABELS.LAND,
  ADE_LABELS.BRIDGE
]);

const BARRIER_IDS = new Set([
  ADE_LABELS.WALL,
  ADE_LABELS.BUILDING,
  ADE_LABELS.HOUSE,
  ADE_LABELS.FENCE,
  ADE_LABELS.COLUMN,
  ADE_LABELS.RAILING,
  ADE_LABELS.BANNISTER,
  ADE_LABELS.RADIATOR,
  ADE_LABELS.STAGE
]);

const DOOR_IDS = new Set([ADE_LABELS.DOOR, ADE_LABELS.SCREEN_DOOR]);
const STAIR_IDS = new Set([ADE_LABELS.STAIRS, ADE_LABELS.STAIRWAY, ADE_LABELS.STEP, ADE_LABELS.ESCALATOR]);
const OUTDOOR_IDS = new Set([ADE_LABELS.SKY, ADE_LABELS.ROAD, ADE_LABELS.SIDEWALK, ADE_LABELS.TREE, ADE_LABELS.PALM, ADE_LABELS.BUILDING, ADE_LABELS.HOUSE, ADE_LABELS.GRASS]);
const INDOOR_IDS = new Set([ADE_LABELS.FLOOR, ADE_LABELS.CEILING, ADE_LABELS.RUG, ADE_LABELS.CABINET, ADE_LABELS.BED, ADE_LABELS.SOFA, ADE_LABELS.TOILET, ADE_LABELS.REFRIGERATOR]);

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
    let outdoorCount = 0;
    let indoorCount = 0;
    let envTotal = 0;

    for (const [zName, bounds] of Object.entries(zones)) {
      let total = 0;
      let lowerTotal = 0;
      let walkable = 0;
      let lowerWalkable = 0;
      let wall = 0;
      let barrier = 0;
      let road = 0;
      let lowerRoad = 0;
      let door = 0;
      let stairs = 0;
      let lowerStairs = 0;
      let wallMinX = outW;
      let wallMaxX = 0;
      let wallMinY = outH;
      let wallMaxY = 0;
      let wallCount = 0;
      const objAccum = new Map();

      // Include doors/tall objects from top 8%, keep lower-path focus at 55%+
      const yStart = Math.floor(outH * 0.08);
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
          envTotal += 1;
          if (isLower) lowerTotal += 1;
          if (OUTDOOR_IDS.has(bestClass)) outdoorCount += 1;
          if (INDOOR_IDS.has(bestClass)) indoorCount += 1;

          if (WALKABLE_IDS.has(bestClass)) {
            walkable += 1;
            if (isLower) lowerWalkable += 1;
          } else if (bestClass === ADE_LABELS.WALL) {
            wall += 1;
            barrier += 1;
            wallCount += 1;
            if (x < wallMinX) wallMinX = x;
            if (x > wallMaxX) wallMaxX = x;
            if (y < wallMinY) wallMinY = y;
            if (y > wallMaxY) wallMaxY = y;
          } else if (BARRIER_IDS.has(bestClass)) {
            barrier += 1;
          } else if (bestClass === ADE_LABELS.ROAD) {
            road += 1;
            if (isLower) lowerRoad += 1;
          }

          if (DOOR_IDS.has(bestClass)) {
            door += 1;
          } else if (STAIR_IDS.has(bestClass)) {
            stairs += 1;
            if (y >= Math.floor(outH * 0.35)) lowerStairs += 1;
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
        lowerRoadRatio: Number((lowerRoad / lowerDenom).toFixed(2)),
        doorRatio: Number((door / denom).toFixed(2)),
        stairsRatio: Number((stairs / denom).toFixed(2)),
        lowerStairsRatio: Number((lowerStairs / Math.max(1, Math.floor((outH - Math.floor(outH * 0.35)) * (bounds.x1 - bounds.x0)))).toFixed(2)),
        wallNormBbox: wallCount > 0
          ? [
              wallMinX / outW,
              wallMinY / outH,
              Math.max(0.08, (wallMaxX - wallMinX + 1) / outW),
              Math.max(0.12, (wallMaxY - wallMinY + 1) / outH)
            ]
          : null
      };

      const zoneDetections = [];
      for (const [label, acc] of objAccum.entries()) {
        // Require coherent obstacle mass so isolated single-pixel noise is ignored
        const isStair = label === 'stairs' || label === 'escalator' || label === 'step';
        if (isStair && acc.maxY < Math.floor(outH * 0.45)) continue;
        if (DECORATIVE_WALL_LABELS.has(label) && acc.maxY < Math.floor(outH * 0.72)) continue;
        const minPixels = isStair
          ? 24
          : SMALL_ITEM_LABELS.has(label)
            ? 10
            : PRIORITY_SEMANTIC_LABELS.has(label)
              ? 18
              : 18;
        if (acc.count < minPixels) continue;
        zoneDetections.push({
          class: label,
          score: Number(Math.min(0.9, 0.56 + acc.count / 220).toFixed(2)),
          normBbox: [
            acc.minX / outW,
            acc.minY / outH,
            Math.max(0.05, (acc.maxX - acc.minX + 1) / outW),
            Math.max(0.06, (acc.maxY - acc.minY + 1) / outH)
          ],
          zone: zName,
          priorityHint: PRIORITY_SEMANTIC_LABELS.has(label) ? 1 : 0
        });
      }
      // Prioritize safety-relevant / lower-path objects first
      zoneDetections.sort((a, b) =>
        b.priorityHint - a.priorityHint ||
        (b.normBbox[1] + b.normBbox[3]) - (a.normBbox[1] + a.normBbox[3])
      );
      zoneObjects[zName] = zoneDetections.slice(0, 4);
    }

    const wallZones = Object.keys(stats).filter((z) => stats[z].wallRatio >= 0.48 || stats[z].barrierRatio >= 0.62);
    const roadZones = Object.keys(stats).filter((z) => stats[z].roadRatio >= 0.36 && stats[z].lowerRoadRatio >= 0.28);
    const stairsZones = Object.keys(stats).filter((z) => stats[z].stairsRatio >= 0.15 && stats[z].lowerStairsRatio >= 0.10);
    const doorZones = Object.keys(stats).filter((z) => stats[z].doorRatio >= 0.15);

    const outRatio = outdoorCount / Math.max(1, envTotal);
    const inRatio = indoorCount / Math.max(1, envTotal);
    const sceneEnvironment = outRatio >= 0.18 && outRatio > inRatio ? 'outdoor' : inRatio >= 0.18 ? 'indoor' : 'mixed';

    return {
      segmentationActive: true,
      sceneEnvironment,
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
