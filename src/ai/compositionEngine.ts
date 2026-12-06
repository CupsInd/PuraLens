import {
  AngleRecommendation,
  AutoSceneDetection,
  detectAutoScene,
} from './autoSceneDetector';
import { LightAnalysis, Point2D } from './lightAnalyzer';
import { ConcreteSceneId, FOOD_LABELS, SCENE_PRESETS, SceneId } from './scenePresets';

export type FoodAngleMode = '45deg' | 'flatlay' | 'hero';

export interface OrientationInput {
  /** iOS beta: 90 = upright portrait, 45 = tilted 45° down at table, 0 = flat-lay straight down */
  beta: number;
  /** iOS gamma: 0 = level left/right */
  gamma: number;
  available: boolean;
}

export interface AngleGuidance {
  mode: FoodAngleMode | 'auto_angle';
  label: string;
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

export interface TelemetryChip {
  label: string;
  value: string;
  status: 'good' | 'warn' | 'neutral';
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
  /** Ideal upper-corner target for sun/light source when framing canopy/landscape rays */
  lightTargetPoint?: Point2D;
  angleGuidance?: AngleGuidance;
  telemetry?: TelemetryChip[];
  horizonRollDeg?: number;
  /** Active auto-detected scene metadata (populated when sceneId === 'auto') */
  autoScene?: AutoSceneDetection;
  /** Effective concrete scene driving framing & mood */
  effectiveSceneId?: ConcreteSceneId;
  /** Scene-tailored shooting angle recommendation */
  recommendedAngle?: AngleRecommendation;
  /** All detected faces (sorted left-to-right) for multi-face portrait AF brackets */
  faceBoxes?: NormalizedBox[];
  /** Number of faces currently detected */
  faceCount?: number;
  /** True if any face in a multi-face portrait is dangerously close to a frame edge */
  hasEdgeClippedFace?: boolean;
  /** True when user tapped to pin/lock the light source and AI is tracking it */
  isLightLocked?: boolean;
  /** 0..1 tracking confidence for the locked light source */
  lightLockConfidence?: number;
}

export interface SmoothingState {
  anchor: Point2D | null;
  target: Point2D | null;
  lightPoint: Point2D | null;
  alignedFrames: number;
}

export function createSmoothingState(): SmoothingState {
  return { anchor: null, target: null, lightPoint: null, alignedFrames: 0 };
}

function emaPoint(prev: Point2D | null, next: Point2D, alpha = 0.35): Point2D {
  if (!prev) return next;
  return {
    x: prev.x + (next.x - prev.x) * alpha,
    y: prev.y + (next.y - prev.y) * alpha,
  };
}

function describeLightZone(pt: Point2D): string {
  const v = pt.y <= 0.36 ? 'Atas' : pt.y <= 0.6 ? 'Tengah' : 'Bawah';
  const h = pt.x <= 0.38 ? 'Kiri' : pt.x >= 0.62 ? 'Kanan' : 'Tengah';
  if (h === 'Tengah' && v === 'Tengah') return 'Tengah';
  return `${h} ${v}`;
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
    label: mode === 'flatlay' ? 'Flat-Lay 90°' : mode === '45deg' ? '45° Classic' : 'Hero 85°',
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
 * Evaluates live phone orientation against any AI-recommended shooting angle
 * (Portrait Eye-Level, Silhouette Low-Angle, Light Rays Upward, Scenery Horizon, Food 45°/Flat-Lay/Hero).
 */
export function computeRecommendedAngleGuidance(
  rec: AngleRecommendation,
  orientation?: OrientationInput
): AngleGuidance | undefined {
  if (!orientation || !orientation.available) return undefined;

  if (rec.foodAngleMode) {
    return computeFoodAngleGuidance(rec.foodAngleMode, orientation);
  }

  const currentBeta = Math.round(orientation.beta);
  const currentGamma = Math.round(orientation.gamma);
  const betaDiff = currentBeta - rec.targetBeta;

  const isPitchOk = Math.abs(betaDiff) <= rec.tolerance;
  const isRollLevel = Math.abs(currentGamma) <= rec.rollTolerance;
  const isAngleAligned = isPitchOk && isRollLevel;

  let angleCue = '';
  if (isAngleAligned) {
    angleCue = `Angle ${rec.label} Pas! (${currentBeta}°)`;
  } else if (!isPitchOk) {
    if (rec.targetBeta > 92) {
      angleCue =
        betaDiff < 0
          ? `Dongakkan HP sedikit (${currentBeta}° → ${rec.targetBeta}°)`
          : `Turunkan arah HP sedikit (${currentBeta}° → ${rec.targetBeta}°)`;
    } else {
      angleCue =
        betaDiff > 0
          ? `Miringkan HP sedikit ke bawah (${currentBeta}° → ${rec.targetBeta}°)`
          : `Tegakkan HP sedikit (${currentBeta}° → ${rec.targetBeta}°)`;
    }
  } else {
    angleCue =
      currentGamma > 0
        ? 'Luruskan horizon (HP miring ke kanan)'
        : 'Luruskan horizon (HP miring ke kiri)';
  }

  return {
    mode: 'auto_angle',
    label: rec.label,
    targetBeta: rec.targetBeta,
    currentBeta,
    currentGamma,
    betaDiff,
    isAngleAligned,
    isRollLevel,
    angleCue,
  };
}

function defaultAngleForScene(
  scene: ConcreteSceneId,
  foodAngleMode: FoodAngleMode
): AngleRecommendation {
  if (scene === 'food') {
    return foodAngleMode === 'flatlay'
      ? {
          label: 'Flat-Lay 90°',
          targetBeta: 0,
          tolerance: 8,
          rollTolerance: 8,
          foodAngleMode: 'flatlay',
          reason: 'Sejajarkan HP datar di atas meja',
        }
      : foodAngleMode === 'hero'
        ? {
            label: 'Hero 85°',
            targetBeta: 85,
            tolerance: 10,
            rollTolerance: 6,
            foodAngleMode: 'hero',
            reason: 'Ambil sejajar mata hidangan tinggi',
          }
        : {
            label: '45° Classic',
            targetBeta: 45,
            tolerance: 9,
            rollTolerance: 6,
            foodAngleMode: '45deg',
            reason: 'Miringkan 45° dari atas hidangan',
          };
  }
  if (scene === 'silhouette') {
    return {
      label: 'Low-Angle 100°',
      targetBeta: 100,
      tolerance: 12,
      rollTolerance: 6,
      reason: 'Dongak sedikit agar siluet memotong latar terang',
    };
  }
  if (scene === 'light_rays') {
    return {
      label: 'Dongak 104°',
      targetBeta: 104,
      tolerance: 14,
      rollTolerance: 8,
      reason: 'Dongakkan sedikit dengan cahaya di sudut atas',
    };
  }
  return {
    label: 'Eye-Level 88°',
    targetBeta: 88,
    tolerance: 10,
    rollTolerance: 5,
    reason: 'Sejajar mata subjek agar proporsi natural',
  };
}

/**
 * Computes scene-aware composition guidance (Auto Scene Detection, Rule of Thirds,
 * Smart Angle Assist, Backlight Silhouette, Light Rays placement, directional cues,
 * and zoom recommendations).
 */
export function computeCompositionGuidance(params: {
  subjects: DetectedSubject[];
  sceneId: SceneId;
  light: LightAnalysis;
  currentZoom: number;
  smoothing?: SmoothingState;
  foodAngleMode?: FoodAngleMode;
  orientation?: OrientationInput;
  autoScene?: AutoSceneDetection;
  lockedLight?: { point: Point2D; confidence: number } | null;
}): CompositionGuidance {
  const {
    subjects,
    sceneId,
    light,
    currentZoom,
    smoothing,
    foodAngleMode = '45deg',
    orientation,
    lockedLight,
  } = params;

  const isAutoMode = sceneId === 'auto';
  const autoScene: AutoSceneDetection | undefined = isAutoMode
    ? (params.autoScene ?? detectAutoScene({ subjects, light, orientation }))
    : undefined;

  const activeScene: ConcreteSceneId = autoScene ? autoScene.effectiveSceneId : (sceneId as ConcreteSceneId);
  const activeFoodAngleMode: FoodAngleMode =
    autoScene?.recommendedAngle.foodAngleMode ?? foodAngleMode;
  const recommendedAngle: AngleRecommendation =
    autoScene?.recommendedAngle ?? defaultAngleForScene(activeScene, activeFoodAngleMode);

  const preset = SCENE_PRESETS[activeScene];
  const primary = selectPrimarySubject(subjects, activeScene);

  const angleGuidance =
    activeScene === 'food'
      ? computeFoodAngleGuidance(activeFoodAngleMode, orientation)
      : isAutoMode
        ? computeRecommendedAngleGuidance(recommendedAngle, orientation)
        : undefined;
  const horizonRollDeg = orientation?.available ? Math.round(orientation.gamma) : undefined;

  const isLightLocked =
    Boolean(lockedLight) && (activeScene === 'light_rays' || activeScene === 'silhouette');
  const lightLockConfidence = isLightLocked ? lockedLight!.confidence : undefined;

  const smoothedLightPoint =
    activeScene === 'silhouette' || activeScene === 'light_rays'
      ? isLightLocked
        ? lockedLight!.point
        : smoothing
          ? emaPoint(smoothing.lightPoint, light.brightestPoint, 0.28)
          : light.brightestPoint
      : undefined;

  if (smoothing && smoothedLightPoint) {
    smoothing.lightPoint = smoothedLightPoint;
  }

  const effectiveHasStrongLight = isLightLocked ? true : light.hasStrongLightSource;
  const gapScore = light.gapScore ?? 0;
  const contrastPct = Math.round(light.contrastScore * 100);

  // No COCO/Face subject detected yet
  if (!primary) {
    // Dedicated AI Canopy / Landscape Light-Rays Guidance (works on trees, windows, architecture!)
    if (activeScene === 'light_rays' && smoothedLightPoint) {
      if (!effectiveHasStrongLight) {
        const lowScore = Math.round(light.contrastScore * 35);
        return {
          hasSubject: false,
          subjectLabel: '',
          subjectAnchor: { x: 0.5, y: 0.5 },
          targetPoint: { x: 0.76, y: 0.17 },
          subjectBox: null,
          dx: 0,
          dy: 0,
          distance: 0,
          isAligned: false,
          score: lowScore,
          instruction: 'Cari sumber cahaya kuat atau tap titik cahaya',
          zoomSuggestion: { action: 'ideal', label: 'Siap' },
          lightPoint: smoothedLightPoint,
          angleGuidance,
          telemetry: [
            { label: 'Kontras', value: `${contrastPct}%`, status: 'warn' },
            { label: 'Sela', value: 'Lemah', status: 'warn' },
          ],
          horizonRollDeg,
          autoScene,
          effectiveSceneId: activeScene,
          recommendedAngle,
          isLightLocked,
          lightLockConfidence,
        };
      }

      // Guide sun/sky peak (or user-locked light source) into an ideal upper diagonal corner
      const lightTarget: Point2D =
        smoothedLightPoint.x >= 0.5 ? { x: 0.76, y: 0.17 } : { x: 0.24, y: 0.17 };
      const ldx = lightTarget.x - smoothedLightPoint.x;
      const ldy = lightTarget.y - smoothedLightPoint.y;
      const ldist = Math.hypot(ldx, ldy);

      const inUpperZone = smoothedLightPoint.y <= 0.38;
      const offCenter = smoothedLightPoint.x <= 0.39 || smoothedLightPoint.x >= 0.61;
      const posOk = (inUpperZone && offCenter) || ldist <= 0.16;
      const contrastOk = isLightLocked ? light.contrastScore >= 0.22 : light.contrastScore >= 0.35;
      const isAligned = posOk && contrastOk;

      const posPts = Math.max(0, 1 - ldist / 0.48) * 45;
      const contrastPts = Math.min(1, light.contrastScore / 0.7) * 30;
      const gapPts = Math.min(1, (gapScore + (isLightLocked ? 0.2 : 0.12)) / 0.58) * 25;
      const score = Math.round(Math.min(100, posPts + contrastPts + gapPts));

      let instruction: string;
      if (isAligned) {
        instruction = isLightLocked
          ? 'Cahaya Terkunci & Sudut Sinar Pas! Jepret'
          : gapScore >= 0.28
            ? 'Sela Daun & Sudut Sinar Pas! Jepret'
            : 'Sudut Cahaya Dramatis Pas! Jepret';
      } else if (!inUpperZone) {
        instruction = 'Turunkan arah kamera — naikkan cahaya ke atas';
      } else if (!offCenter) {
        instruction =
          smoothedLightPoint.x >= 0.5
            ? 'Geser kamera ke kiri agar sinar miring'
            : 'Geser kamera ke kanan agar sinar miring';
      } else if (!contrastOk) {
        instruction = 'Cari bayangan lebih gelap agar sinar tegas';
      } else if (Math.abs(ldx) > Math.abs(ldy)) {
        instruction =
          ldx > 0 ? 'Geser kamera sedikit ke kiri' : 'Geser kamera sedikit ke kanan';
      } else {
        instruction =
          ldy < 0 ? 'Turunkan arah kamera sedikit' : 'Dongakkan kamera sedikit';
      }

      const gapLabel = gapScore >= 0.42 ? 'Tajam' : gapScore >= 0.2 ? 'Cukup' : 'Lebar';
      const telemetry: TelemetryChip[] = [];
      if (isLightLocked) {
        const trackingOk = (lightLockConfidence ?? 0) >= 0.4;
        telemetry.push({
          label: 'Pin',
          value: trackingOk ? 'Terkunci' : 'Menahan',
          status: trackingOk ? 'good' : 'warn',
        });
      } else {
        telemetry.push({
          label: 'Sela',
          value: gapLabel,
          status: gapScore >= 0.28 ? 'good' : 'neutral',
        });
      }
      telemetry.push({
        label: 'Kontras',
        value: `${contrastPct}%`,
        status: contrastOk ? 'good' : 'warn',
      });
      telemetry.push({
        label: 'Sumber',
        value: describeLightZone(smoothedLightPoint),
        status: posOk ? 'good' : 'warn',
      });

      return {
        hasSubject: false,
        subjectLabel: isLightLocked ? 'Cahaya Terkunci' : 'Sela Cahaya',
        subjectAnchor: smoothedLightPoint,
        targetPoint: lightTarget,
        subjectBox: null,
        dx: ldx,
        dy: ldy,
        distance: ldist,
        isAligned,
        score,
        instruction,
        zoomSuggestion: { action: 'ideal', label: 'Siap' },
        lightPoint: smoothedLightPoint,
        lightTargetPoint: lightTarget,
        angleGuidance,
        telemetry,
        horizonRollDeg,
        autoScene,
        effectiveSceneId: activeScene,
        recommendedAngle,
        isLightLocked,
        lightLockConfidence,
      };
    }

    // Auto Scenery / Landscape / Architecture mode (gives live angle & horizon guidance even without COCO subjects!)
    if (isAutoMode && autoScene?.kind === 'scenery') {
      const aligned = angleGuidance ? angleGuidance.isAngleAligned : false;
      const sceneryScore = angleGuidance
        ? aligned
          ? 88
          : Math.round(
              Math.max(
                42,
                84 - Math.abs(angleGuidance.betaDiff) * 1.2 - Math.abs(angleGuidance.currentGamma) * 2
              )
            )
        : 72;

      const telemetry: TelemetryChip[] = [
        {
          label: 'Angle',
          value: recommendedAngle.label,
          status: aligned ? 'good' : 'neutral',
        },
      ];
      if (angleGuidance) {
        telemetry.push({
          label: 'Pitch',
          value: `${angleGuidance.currentBeta}°`,
          status: Math.abs(angleGuidance.betaDiff) <= recommendedAngle.tolerance ? 'good' : 'warn',
        });
        telemetry.push({
          label: 'Horizon',
          value: angleGuidance.isRollLevel ? 'Lurus' : `${angleGuidance.currentGamma}°`,
          status: angleGuidance.isRollLevel ? 'good' : 'warn',
        });
      } else {
        telemetry.push({
          label: 'Kontras',
          value: `${contrastPct}%`,
          status: light.contrastScore >= 0.35 ? 'good' : 'neutral',
        });
      }

      return {
        hasSubject: false,
        subjectLabel: '',
        subjectAnchor: { x: 0.5, y: 0.5 },
        targetPoint: { x: 0.5, y: 0.5 },
        subjectBox: null,
        dx: 0,
        dy: 0,
        distance: 0,
        isAligned: aligned,
        score: sceneryScore,
        instruction: angleGuidance
          ? aligned
            ? 'Horizon & Angle Pas! Siap Jepret'
            : angleGuidance.angleCue
          : recommendedAngle.reason,
        zoomSuggestion: { action: 'ideal', label: 'Siap' },
        lightPoint: smoothedLightPoint,
        angleGuidance,
        telemetry,
        horizonRollDeg,
        autoScene,
        effectiveSceneId: activeScene,
        recommendedAngle,
      };
    }

    let instruction = 'Arahkan kamera ke subjek utama';
    const telemetry: TelemetryChip[] = [];

    if (activeScene === 'food') {
      instruction = angleGuidance ? angleGuidance.angleCue : 'Arahkan ke piring atau hidangan';
      if (angleGuidance) {
        telemetry.push({
          label: 'Sudut',
          value: `${angleGuidance.currentBeta}°`,
          status: angleGuidance.isAngleAligned ? 'good' : 'warn',
        });
      }
      telemetry.push({ label: 'Subjek', value: 'Mencari...', status: 'neutral' });
    } else if (activeScene === 'silhouette') {
      instruction = light.hasStrongLightSource
        ? 'Backlight siap — masukkan subjek di depan cahaya'
        : 'Cari latar belakang terang (jendela / langit)';
      telemetry.push({
        label: 'Backlight',
        value: light.hasStrongLightSource ? 'Kuat' : 'Lemah',
        status: light.hasStrongLightSource ? 'good' : 'warn',
      });
      telemetry.push({
        label: 'Kontras',
        value: `${contrastPct}%`,
        status: light.contrastScore >= 0.4 ? 'good' : 'neutral',
      });
    } else {
      telemetry.push({ label: 'AI Track', value: 'Mencari Wajah', status: 'neutral' });
      if (horizonRollDeg !== undefined) {
        telemetry.push({
          label: 'Level',
          value: Math.abs(horizonRollDeg) <= 4 ? 'Lurus' : `${horizonRollDeg}°`,
          status: Math.abs(horizonRollDeg) <= 4 ? 'good' : 'warn',
        });
      }
    }

    return {
      hasSubject: false,
      subjectLabel: '',
      subjectAnchor: { x: 0.5, y: 0.5 },
      targetPoint: { x: 0.5, y: activeScene === 'portrait' ? 0.33 : 0.5 },
      subjectBox: null,
      dx: 0,
      dy: 0,
      distance: 0,
      isAligned: false,
      score: activeScene === 'silhouette' && light.hasStrongLightSource ? 42 : 0,
      instruction,
      secondaryTip:
        activeScene === 'food' && angleGuidance
          ? 'Arahkan ke hidangan untuk framing otomatis'
          : undefined,
      zoomSuggestion: { action: 'ideal', label: 'Siap' },
      lightPoint: smoothedLightPoint,
      angleGuidance,
      telemetry,
      horizonRollDeg,
      autoScene,
      effectiveSceneId: activeScene,
      recommendedAngle,
    };
  }

  // Detect all faces (sorted left-to-right) for Multi-Face Portrait Assist
  const detectedFaces = subjects
    .filter((s) => s.kind === 'face')
    .sort((a, b) => a.box.x - b.box.x);
  const faceBoxes = detectedFaces.map((f) => f.box);
  const faceCount = detectedFaces.length;
  const isMultiFace = activeScene === 'portrait' && faceCount >= 2;

  // Compute group bounding box & edge-clipping check when 2+ faces are detected
  let activeSubjectBox: NormalizedBox = primary.box;
  let hasEdgeClippedFace = false;
  let clippedLeft = false;
  let clippedRight = false;
  let clippedTop = false;

  if (isMultiFace) {
    let minX = 1;
    let minY = 1;
    let maxX = 0;
    let maxY = 0;
    for (const fb of faceBoxes) {
      if (fb.x < minX) minX = fb.x;
      if (fb.y < minY) minY = fb.y;
      if (fb.x + fb.width > maxX) maxX = fb.x + fb.width;
      if (fb.y + fb.height > maxY) maxY = fb.y + fb.height;
      if (fb.x < 0.05) clippedLeft = true;
      if (fb.x + fb.width > 0.95) clippedRight = true;
      if (fb.y < 0.04) clippedTop = true;
    }
    hasEdgeClippedFace = clippedLeft || clippedRight || clippedTop;
    activeSubjectBox = {
      x: minX,
      y: minY,
      width: Math.max(0.01, maxX - minX),
      height: Math.max(0.01, maxY - minY),
    };
  }

  // Anchor point: group eye-line center for multi-face, eye-line for single face, center for objects/food
  let rawAnchor: Point2D;
  if (isMultiFace) {
    let avgEyeY = 0;
    for (const fb of faceBoxes) {
      avgEyeY += fb.y + fb.height * 0.38;
    }
    avgEyeY /= faceBoxes.length;
    rawAnchor = {
      x: activeSubjectBox.x + activeSubjectBox.width * 0.5,
      y: avgEyeY,
    };
  } else if (primary.kind === 'face') {
    rawAnchor = {
      x: primary.box.x + primary.box.width * 0.5,
      y: primary.box.y + primary.box.height * 0.38,
    };
  } else {
    rawAnchor = {
      x: primary.box.x + primary.box.width * 0.5,
      y: primary.box.y + primary.box.height * 0.5,
    };
  }

  // Compute ideal target point based on active concrete scene
  let rawTarget: Point2D;
  const activeLight = smoothedLightPoint ?? light.brightestPoint;
  if (activeScene === 'portrait') {
    // Group portraits frame best horizontally centered with group eye-line on upper third
    rawTarget = isMultiFace ? { x: 0.5, y: 0.36 } : nearestPoint(rawAnchor, PORTRAIT_TARGETS);
  } else if (activeScene === 'food') {
    rawTarget =
      activeFoodAngleMode === 'flatlay'
        ? { x: 0.5, y: 0.5 }
        : nearestPoint(rawAnchor, FOOD_TARGETS);
  } else if (activeScene === 'silhouette') {
    if (light.hasStrongLightSource) {
      rawTarget = {
        x: Math.min(0.7, Math.max(0.3, activeLight.x)),
        y: Math.min(0.62, Math.max(0.32, activeLight.y + 0.08)),
      };
    } else {
      rawTarget = { x: 0.5, y: 0.45 };
    }
  } else {
    if (light.hasStrongLightSource) {
      const targetX = activeLight.x < 0.5 ? 0.66 : 0.34;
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

  const alignThreshold = isMultiFace ? 0.085 : 0.075;
  const posAligned = distance <= alignThreshold && !hasEdgeClippedFace;
  const isAligned =
    (activeScene === 'food' || isAutoMode) && angleGuidance
      ? posAligned && angleGuidance.isAngleAligned
      : posAligned;

  // Zoom suggestion from subject size relative to scene's ideal range (or group width for multi-face)
  const [minH, maxH] = preset.idealHeightRange;
  const sizeMetric =
    activeScene === 'food'
      ? Math.max(primary.box.width, primary.box.height)
      : primary.box.height;

  let zoomSuggestion: ZoomSuggestion = { action: 'ideal', label: 'Jarak Ideal' };
  if (isMultiFace) {
    const maxFaceH = Math.max(...faceBoxes.map((b) => b.height));
    const tooWideOrClipped = activeSubjectBox.width > 0.84 || hasEdgeClippedFace;
    if (tooWideOrClipped) {
      zoomSuggestion =
        currentZoom > 1.1
          ? { action: 'zoom_out', recommendedZoom: 1, label: 'Zoom ke 1x' }
          : { action: 'zoom_out', label: 'Mundur sedikit' };
    } else if (maxFaceH < 0.14 && activeSubjectBox.width < 0.42) {
      const needed = Math.min(2, Math.max(1.5, Math.round(currentZoom * 1.5 * 2) / 2));
      zoomSuggestion =
        needed > currentZoom + 0.25
          ? { action: 'zoom_in', recommendedZoom: needed, label: `Zoom ke ${needed}x` }
          : { action: 'zoom_in', label: 'Dekatkan kamera' };
    }
  } else if (sizeMetric < minH) {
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

  // Human-friendly Indonesian directional / angle / multi-face cue
  let instruction = isMultiFace
    ? `${faceCount} Wajah Pas! Tekan Jepret`
    : 'Komposisi Pas! Tekan Jepret';

  if (isMultiFace && hasEdgeClippedFace) {
    if (clippedLeft && clippedRight) {
      instruction =
        currentZoom > 1.1
          ? 'Wajah mepet tepi — Zoom out ke 1x'
          : 'Wajah mepet tepi — mundur sedikit agar semua masuk';
    } else if (clippedLeft) {
      instruction = 'Wajah kiri mepet — geser kamera ke kiri';
    } else if (clippedRight) {
      instruction = 'Wajah kanan mepet — geser kamera ke kanan';
    } else {
      instruction = 'Wajah terlalu atas — dongakkan kamera sedikit';
    }
  } else if ((activeScene === 'food' || isAutoMode) && angleGuidance && !angleGuidance.isAngleAligned) {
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
  } else if (activeScene === 'food' && angleGuidance?.isAngleAligned) {
    instruction = 'Sudut & Komposisi Food Pas! Jepret';
  } else if (isMultiFace && isAutoMode && angleGuidance?.isAngleAligned) {
    instruction = `${faceCount} Wajah & Angle Pas! Jepret`;
  } else if (isAutoMode && angleGuidance?.isAngleAligned) {
    instruction = `Angle ${recommendedAngle.label} & Komposisi Pas! Jepret`;
  }

  // Secondary context tip (kept concise so it never clutters the viewfinder)
  let secondaryTip: string | undefined;
  if (isMultiFace && hasEdgeClippedFace) {
    secondaryTip = 'Beri ruang di kiri & kanan agar semua wajah utuh';
  } else if (activeScene === 'food' && angleGuidance) {
    secondaryTip = angleGuidance.isAngleAligned
      ? zoomSuggestion.action === 'zoom_in'
        ? 'Dekatkan agar tekstur makanan makin detail'
        : undefined
      : !posAligned
        ? 'Posisikan hidangan ke lingkaran target'
        : undefined;
  } else if (activeScene === 'silhouette' && !light.hasStrongLightSource) {
    secondaryTip = 'Cari latar lebih terang agar siluet lebih tegas';
  } else if (activeScene === 'light_rays' && light.contrastScore < 0.35) {
    secondaryTip = 'Arahkan ke sisi cahaya miring agar ray dramatis';
  } else if (activeScene === 'food' && zoomSuggestion.action === 'zoom_in') {
    secondaryTip = 'Dekatkan agar tekstur makanan makin detail';
  }

  // Composition score (0..100)
  const posScore = Math.max(0, 1 - distance / 0.45) * (angleGuidance ? 55 : 70);
  const sizeScore =
    zoomSuggestion.action === 'ideal'
      ? 20
      : Math.max(6, 20 - Math.abs(sizeMetric - (minH + maxH) / 2) * 35);
  const angleOrLightBonus =
    angleGuidance
      ? Math.max(0, 25 - Math.abs(angleGuidance.betaDiff) * 0.7 - Math.abs(angleGuidance.currentGamma) * 0.5)
      : activeScene === 'silhouette' || activeScene === 'light_rays'
        ? light.hasStrongLightSource
          ? 10
          : light.contrastScore * 10
        : 10;
  const edgePenalty = hasEdgeClippedFace ? 18 : 0;
  const score = Math.round(Math.max(0, Math.min(100, posScore + sizeScore + angleOrLightBonus - edgePenalty)));

  // Build crisp live AI telemetry chips
  const subjectLabel = isMultiFace
    ? `${faceCount} Wajah`
    : primary.kind === 'face'
      ? 'Wajah'
      : primary.label;
  const telemetry: TelemetryChip[] = [
    {
      label: activeScene === 'food' ? 'Hidangan' : isMultiFace ? 'Multi-Face' : 'Subjek',
      value: isMultiFace ? `${faceCount} Orang` : subjectLabel,
      status: posAligned ? 'good' : hasEdgeClippedFace ? 'warn' : 'neutral',
    },
  ];

  if (isMultiFace) {
    telemetry.push({
      label: 'Framing',
      value: hasEdgeClippedFace ? 'Tepi Mepet' : 'Semua Masuk',
      status: hasEdgeClippedFace ? 'warn' : 'good',
    });
  }

  if (angleGuidance) {
    telemetry.push({
      label: 'Sudut',
      value: `${angleGuidance.currentBeta}° → ${angleGuidance.targetBeta}°`,
      status: angleGuidance.isAngleAligned ? 'good' : 'warn',
    });
  } else if (isAutoMode) {
    telemetry.push({
      label: 'Angle',
      value: recommendedAngle.label,
      status: 'neutral',
    });
  }

  if (activeScene === 'light_rays') {
    if (isLightLocked) {
      const trackingOk = (lightLockConfidence ?? 0) >= 0.4;
      telemetry.push({
        label: 'Pin',
        value: trackingOk ? 'Terkunci' : 'Menahan',
        status: trackingOk ? 'good' : 'warn',
      });
    }
    telemetry.push({
      label: 'Kontras',
      value: `${contrastPct}%`,
      status: light.contrastScore >= 0.35 ? 'good' : 'warn',
    });
    if (!isLightLocked && gapScore >= 0.2) {
      telemetry.push({
        label: 'Sela',
        value: gapScore >= 0.42 ? 'Tajam' : 'Cukup',
        status: 'good',
      });
    }
  } else if (activeScene === 'silhouette') {
    telemetry.push({
      label: 'Backlight',
      value: light.hasStrongLightSource ? 'Kuat' : 'Lemah',
      status: light.hasStrongLightSource ? 'good' : 'warn',
    });
  } else if (!angleGuidance && !isMultiFace) {
    telemetry.push({
      label: 'Jarak',
      value: zoomSuggestion.action === 'ideal' ? 'Pas' : zoomSuggestion.label,
      status: zoomSuggestion.action === 'ideal' ? 'good' : 'warn',
    });
  }

  return {
    hasSubject: true,
    subjectLabel,
    subjectAnchor,
    targetPoint,
    subjectBox: activeSubjectBox,
    dx,
    dy,
    distance,
    isAligned,
    score,
    instruction,
    secondaryTip,
    zoomSuggestion,
    lightPoint: smoothedLightPoint,
    angleGuidance,
    telemetry,
    horizonRollDeg,
    autoScene,
    effectiveSceneId: activeScene,
    recommendedAngle,
    faceBoxes: faceBoxes.length > 0 ? faceBoxes : undefined,
    faceCount,
    hasEdgeClippedFace,
    isLightLocked,
    lightLockConfidence,
  };
}

