import { LightAnalysis, Point2D } from './lightAnalyzer';
import { FOOD_LABELS, SCENE_PRESETS, SceneId } from './scenePresets';

export type FoodAngleMode = '45deg' | 'flatlay' | 'hero';

export interface OrientationInput {
  /** iOS beta: 90 = upright portrait, 45 = tilted 45° down at table, 0 = flat-lay straight down */
  beta: number;
  /** iOS gamma: 0 = level left/right */
  gamma: number;
  available: boolean;
}

export interface AngleGuidance {
  mode: FoodAngleMode;
  targetBeta: number;
  currentBeta: number;
  currentGamma: number;
  betaDiff: number;
  isAngleAligned: boolean;
  isRollLevel: boolean;
  angleCue: string;
}

export interface NormalizedBox {
  /** Normalized 0..1 */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DetectedSubject {
  kind: 'face' | 'object';
  label: string;
  score: number;
  box: NormalizedBox;
}

export interface ZoomSuggestion {
  action: 'zoom_in' | 'zoom_out' | 'ideal';
  recommendedZoom?: number;
  label: string;
}

export interface CompositionGuidance {
  hasSubject: boolean;
  subjectLabel: string;
  subjectAnchor: Point2D;
  targetPoint: Point2D;
  subjectBox: NormalizedBox | null;
  /** Direction vector from subjectAnchor -> targetPoint */
  dx: number;
  dy: number;
  distance: number;
  isAligned: boolean;
  score: number;
  instruction: string;
  secondaryTip?: string;
  zoomSuggestion: ZoomSuggestion;
  lightPoint?: Point2D;
  angleGuidance?: AngleGuidance;
}

export interface SmoothingState {
  anchor: Point2D | null;
  target: Point2D | null;
  alignedFrames: number;
}

export function createSmoothingState(): SmoothingState {
  return { anchor: null, target: null, alignedFrames: 0 };
}

function emaPoint(prev: Point2D | null, next: Point2D, alpha = 0.35): Point2D {
  if (!prev) return next;
  return {
    x: prev.x + (next.x - prev.x) * alpha,
    y: prev.y + (next.y - prev.y) * alpha,
  };
}

const RULE_OF_THIRDS_POINTS: Point2D[] = [
  { x: 1 / 3, y: 1 / 3 },
  { x: 2 / 3, y: 1 / 3 },
  { x: 1 / 3, y: 2 / 3 },
  { x: 2 / 3, y: 2 / 3 },
];

const PORTRAIT_TARGETS: Point2D[] = [
  { x: 0.5, y: 0.33 },
  { x: 0.34, y: 0.33 },
  { x: 0.66, y: 0.33 },
];

const FOOD_TARGETS: Point2D[] = [
  { x: 0.5, y: 0.5 },
  { x: 0.36, y: 0.45 },
  { x: 0.64, y: 0.45 },
];

function nearestPoint(from: Point2D, candidates: Point2D[]): Point2D {
  let best = candidates[0];
  let bestDist = Infinity;
  for (const c of candidates) {
    const d = Math.hypot(c.x - from.x, c.y - from.y);
    if (d < bestDist) {
      bestDist = d;
      best = c;
    }
  }
  return best;
}

/**
 * Selects the best subject based on active scene mode.
 */
export function selectPrimarySubject(
  subjects: DetectedSubject[],
  sceneId: SceneId
): DetectedSubject | null {
  if (subjects.length === 0) return null;

  if (sceneId === 'food') {
    const foodItems = subjects.filter((s) => FOOD_LABELS.has(s.label.toLowerCase()));
    const pool = foodItems.length > 0 ? foodItems : subjects.filter((s) => s.kind === 'object');
    if (pool.length === 0) return subjects[0];
    return pool.reduce((best, cur) => {
      const bestWeight = best.score * (best.box.width * best.box.height + 0.1);
      const curWeight = cur.score * (cur.box.width * cur.box.height + 0.1);
      return curWeight > bestWeight ? cur : best;
    });
  }

  if (sceneId === 'portrait') {
    const faces = subjects.filter((s) => s.kind === 'face');
    if (faces.length > 0) {
      return faces.reduce((best, cur) =>
        cur.box.width * cur.box.height > best.box.width * best.box.height ? cur : best
      );
    }
  }

  // For silhouette & light_rays: prioritize person or face, otherwise largest salient object
  const people = subjects.filter(
    (s) => s.kind === 'face' || s.label.toLowerCase() === 'person'
  );
  const pool = people.length > 0 ? people : subjects;
  return pool.reduce((best, cur) => {
    const bestArea = best.box.width * best.box.height;
    const curArea = cur.box.width * cur.box.height;
    return curArea * cur.score > bestArea * best.score ? cur : best;
  });
}

/**
 * Evaluates iPhone shooting angle for Food photography:
 * - '45deg'   : Classic 45° dining angle (beta ~ 45°, tolerance ±9°)
 * - 'flatlay' : 90° top-down flat-lay parallel to table (beta ~ 0°, gamma ~ 0°, tolerance ±8°)
 * - 'hero'    : Eye-level hero shot for tall burgers/drinks (beta ~ 85°, tolerance ±10°)
 */
export function computeFoodAngleGuidance(
  mode: FoodAngleMode,
  orientation?: OrientationInput
): AngleGuidance | undefined {
  if (!orientation || !orientation.available) return undefined;

  const targetBeta = mode === 'flatlay' ? 0 : mode === '45deg' ? 45 : 85;
  const betaTol = mode === 'flatlay' ? 8 : mode === '45deg' ? 9 : 10;
  const rollTol = mode === 'flatlay' ? 8 : 6;

  const currentBeta = Math.round(orientation.beta);
  const currentGamma = Math.round(orientation.gamma);
  const betaDiff = currentBeta - targetBeta;

  const isPitchOk = Math.abs(betaDiff) <= betaTol;
  const isRollLevel = Math.abs(currentGamma) <= rollTol;
  const isAngleAligned = isPitchOk && isRollLevel;

  let angleCue = '';
  if (mode === 'flatlay') {
    if (isAngleAligned) {
      angleCue = 'Sudut Flat-Lay 90° Pas!';
    } else if (!isPitchOk) {
      angleCue =
        betaDiff > 0
          ? `Tundukkan HP sejajar meja (${currentBeta}° → 0°)`
          : `Angkat sedikit ujung atas HP (${currentBeta}° → 0°)`;
    } else {
      angleCue =
        currentGamma > 0
          ? 'Miringkan HP sedikit ke kiri agar sejajar meja'
          : 'Miringkan HP sedikit ke kanan agar sejajar meja';
    }
  } else if (mode === '45deg') {
    if (isAngleAligned) {
      angleCue = `Sudut 45° Food Ideal! (${currentBeta}°)`;
    } else if (!isPitchOk) {
      angleCue =
        betaDiff > 0
          ? `Miringkan HP lebih ke bawah (${currentBeta}° → 45°)`
          : `Tegakkan HP sedikit (${currentBeta}° → 45°)`;
    } else {
      angleCue =
        currentGamma > 0
          ? 'Luruskan horizon (HP miring ke kanan)'
          : 'Luruskan horizon (HP miring ke kiri)';
    }
  } else {
    if (isAngleAligned) {
      angleCue = `Sudut Hero Eye-Level Pas! (${currentBeta}°)`;
    } else if (!isPitchOk) {
      angleCue =
        betaDiff < 0
          ? `Tegakkan HP sejajar hidangan (${currentBeta}° → 85°)`
          : `Miringkan sedikit ke depan (${currentBeta}° → 85°)`;
    } else {
      angleCue = 'Luruskan posisi HP agar sejajar meja';
    }
  }

  return {
    mode,
    targetBeta,
    currentBeta,
    currentGamma,
    betaDiff,
    isAngleAligned,
    isRollLevel,
    angleCue,
  };
}

/**
 * Computes scene-aware composition guidance (Rule of Thirds, Food Angle Assist,
 * Backlight Silhouette, Light Rays placement, directional cues, and zoom recommendations).
 */
export function computeCompositionGuidance(params: {
  subjects: DetectedSubject[];
  sceneId: SceneId;
  light: LightAnalysis;
  currentZoom: number;
  smoothing?: SmoothingState;
  foodAngleMode?: FoodAngleMode;
  orientation?: OrientationInput;
}): CompositionGuidance {
  const {
    subjects,
    sceneId,
    light,
    currentZoom,
    smoothing,
    foodAngleMode = '45deg',
    orientation,
  } = params;
  const preset = SCENE_PRESETS[sceneId];
  const primary = selectPrimarySubject(subjects, sceneId);

  const angleGuidance =
    sceneId === 'food' ? computeFoodAngleGuidance(foodAngleMode, orientation) : undefined;

  // No subject detected yet
  if (!primary) {
    let instruction = 'Arahkan kamera ke subjek utama';
    if (sceneId === 'food') {
      instruction = angleGuidance
        ? angleGuidance.angleCue
        : 'Arahkan ke piring atau hidangan';
    } else if (sceneId === 'silhouette') {
      instruction = light.hasStrongLightSource
        ? 'Cahaya belakang terdeteksi — masukkan subjek di depannya'
        : 'Cari latar belakang terang (jendela / langit sore)';
    } else if (sceneId === 'light_rays') {
      instruction = light.hasStrongLightSource
        ? 'Sumber cahaya kontras siap — masukkan subjek ke frame'
        : 'Arahkan ke area dengan kontras cahaya & bayangan tajam';
    }

    return {
      hasSubject: false,
      subjectLabel: '',
      subjectAnchor: { x: 0.5, y: 0.5 },
      targetPoint: { x: 0.5, y: sceneId === 'portrait' ? 0.33 : 0.5 },
      subjectBox: null,
      dx: 0,
      dy: 0,
      distance: 0,
      isAligned: false,
      score: 0,
      instruction,
      secondaryTip:
        sceneId === 'food' && angleGuidance
          ? 'Arahkan ke hidangan untuk panduan framing otomatis'
          : preset.shootingTip,
      zoomSuggestion: { action: 'ideal', label: 'Siap' },
      lightPoint:
        sceneId === 'silhouette' || sceneId === 'light_rays'
          ? light.brightestPoint
          : undefined,
      angleGuidance,
    };
  }

  // Anchor point on subject: eye line for face, center for objects/food
  const rawAnchor: Point2D =
    primary.kind === 'face'
      ? {
          x: primary.box.x + primary.box.width * 0.5,
          y: primary.box.y + primary.box.height * 0.38,
        }
      : {
          x: primary.box.x + primary.box.width * 0.5,
          y: primary.box.y + primary.box.height * 0.5,
        };

  // Compute ideal target point based on scene
  let rawTarget: Point2D;
  if (sceneId === 'portrait') {
    rawTarget = nearestPoint(rawAnchor, PORTRAIT_TARGETS);
  } else if (sceneId === 'food') {
    // In Flat-Lay mode, center framing is strongest; in 45deg/hero allow center or thirds
    rawTarget =
      foodAngleMode === 'flatlay'
        ? { x: 0.5, y: 0.5 }
        : nearestPoint(rawAnchor, FOOD_TARGETS);
  } else if (sceneId === 'silhouette') {
    if (light.hasStrongLightSource) {
      rawTarget = {
        x: Math.min(0.7, Math.max(0.3, light.brightestPoint.x)),
        y: Math.min(0.62, Math.max(0.32, light.brightestPoint.y + 0.08)),
      };
    } else {
      rawTarget = { x: 0.5, y: 0.45 };
    }
  } else {
    if (light.hasStrongLightSource) {
      const targetX = light.brightestPoint.x < 0.5 ? 0.66 : 0.34;
      const targetY = primary.kind === 'face' ? 0.36 : 0.52;
      rawTarget = { x: targetX, y: targetY };
    } else {
      rawTarget = nearestPoint(rawAnchor, RULE_OF_THIRDS_POINTS);
    }
  }

  const subjectAnchor = smoothing ? emaPoint(smoothing.anchor, rawAnchor, 0.35) : rawAnchor;
  const targetPoint = smoothing ? emaPoint(smoothing.target, rawTarget, 0.25) : rawTarget;

  if (smoothing) {
    smoothing.anchor = subjectAnchor;
    smoothing.target = targetPoint;
  }

  const dx = targetPoint.x - subjectAnchor.x;
  const dy = targetPoint.y - subjectAnchor.y;
  const distance = Math.hypot(dx, dy);

  const alignThreshold = 0.075;
  const posAligned = distance <= alignThreshold;
  const isAligned =
    sceneId === 'food' && angleGuidance
      ? posAligned && angleGuidance.isAngleAligned
      : posAligned;

  // Zoom suggestion from subject size relative to scene's ideal range
  const [minH, maxH] = preset.idealHeightRange;
  const sizeMetric =
    sceneId === 'food'
      ? Math.max(primary.box.width, primary.box.height)
      : primary.box.height;

  let zoomSuggestion: ZoomSuggestion = { action: 'ideal', label: 'Jarak Ideal' };
  if (sizeMetric < minH) {
    const needed = Math.min(
      3,
      Math.max(1.5, Math.round((minH / Math.max(sizeMetric, 0.08)) * currentZoom * 2) / 2)
    );
    if (needed > currentZoom + 0.25) {
      zoomSuggestion = {
        action: 'zoom_in',
        recommendedZoom: Math.min(3, needed),
        label: `Zoom ke ${Math.min(3, needed)}x`,
      };
    } else {
      zoomSuggestion = {
        action: 'zoom_in',
        label: 'Dekatkan kamera',
      };
    }
  } else if (sizeMetric > maxH) {
    if (currentZoom > 1.1) {
      zoomSuggestion = {
        action: 'zoom_out',
        recommendedZoom: 1,
        label: 'Zoom ke 1x',
      };
    } else {
      zoomSuggestion = {
        action: 'zoom_out',
        label: 'Mundur sedikit',
      };
    }
  }

  // Human-friendly Indonesian directional / angle cue
  let instruction = 'Komposisi Pas! Tekan Jepret';
  if (sceneId === 'food' && angleGuidance && !angleGuidance.isAngleAligned) {
    // Prioritize angle correction in Food mode so user gets true angle coaching
    instruction = angleGuidance.angleCue;
  } else if (!posAligned) {
    const absX = Math.abs(dx);
    const absY = Math.abs(dy);
    if (absX > absY * 1.25) {
      instruction = dx > 0 ? 'Geser kamera ke kiri' : 'Geser kamera ke kanan';
    } else if (absY > absX * 1.25) {
      instruction = dy > 0 ? 'Arahkan kamera ke atas' : 'Arahkan kamera ke bawah';
    } else {
      const horiz = dx > 0 ? 'kiri' : 'kanan';
      const vert = dy > 0 ? 'atas' : 'bawah';
      instruction = `Geser ke ${horiz}-${vert}`;
    }
  } else if (sceneId === 'food' && angleGuidance?.isAngleAligned) {
    instruction = 'Sudut & Komposisi Food Pas! Jepret';
  }

  // Secondary context tip
  let secondaryTip: string | undefined;
  if (sceneId === 'food' && angleGuidance) {
    secondaryTip = angleGuidance.isAngleAligned
      ? zoomSuggestion.action === 'zoom_in'
        ? 'Dekatkan agar tekstur makanan makin detail'
        : angleGuidance.angleCue
      : !posAligned
        ? 'Posisikan hidangan ke lingkaran target'
        : undefined;
  } else if (sceneId === 'silhouette' && !light.hasStrongLightSource) {
    secondaryTip = 'Tip: Cari latar lebih terang untuk siluet lebih kontras';
  } else if (sceneId === 'light_rays' && light.contrastScore < 0.35) {
    secondaryTip = 'Tip: Arahkan ke sisi cahaya miring agar ray lebih dramatis';
  } else if (sceneId === 'food' && zoomSuggestion.action === 'zoom_in') {
    secondaryTip = 'Dekatkan agar tekstur makanan makin detail';
  }

  // Composition score (0..100)
  const posScore = Math.max(0, 1 - distance / 0.45) * (angleGuidance ? 55 : 70);
  const sizeScore =
    zoomSuggestion.action === 'ideal'
      ? 20
      : Math.max(6, 20 - Math.abs(sizeMetric - (minH + maxH) / 2) * 35);
  const angleOrLightBonus =
    sceneId === 'food' && angleGuidance
      ? Math.max(0, 25 - Math.abs(angleGuidance.betaDiff) * 0.7 - Math.abs(angleGuidance.currentGamma) * 0.5)
      : sceneId === 'silhouette' || sceneId === 'light_rays'
        ? light.hasStrongLightSource
          ? 10
          : light.contrastScore * 10
        : 10;
  const score = Math.round(Math.min(100, posScore + sizeScore + angleOrLightBonus));

  return {
    hasSubject: true,
    subjectLabel: primary.kind === 'face' ? 'Wajah' : primary.label,
    subjectAnchor,
    targetPoint,
    subjectBox: primary.box,
    dx,
    dy,
    distance,
    isAligned,
    score,
    instruction,
    secondaryTip,
    zoomSuggestion,
    lightPoint:
      sceneId === 'silhouette' || sceneId === 'light_rays'
        ? light.brightestPoint
        : undefined,
    angleGuidance,
  };
}

