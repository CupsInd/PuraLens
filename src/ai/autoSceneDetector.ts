import type { DetectedSubject, FoodAngleMode, OrientationInput } from './compositionEngine';
import { LightAnalysis } from './lightAnalyzer';
import { ConcreteSceneId, FOOD_LABELS } from './scenePresets';

export type AutoDetectedSceneKind =
  | 'portrait'
  | 'food'
  | 'silhouette'
  | 'light_rays'
  | 'scenery';

export interface AngleRecommendation {
  /** Short HUD badge label, e.g. "45° Classic", "Eye-Level 88°", "Low-Angle 100°" */
  label: string;
  /** Ideal phone beta pitch angle (0 = flat down, 45 = 45° down, 90 = upright, >90 = tilted upward) */
  targetBeta: number;
  /** Acceptable pitch tolerance in degrees */
  tolerance: number;
  /** Acceptable roll tolerance in degrees */
  rollTolerance: number;
  /** When food mode is active, which FoodAngleMode matches best */
  foodAngleMode?: FoodAngleMode;
  /** Actionable Indonesian reason/coaching tip */
  reason: string;
}

export interface AutoSceneDetection {
  kind: AutoDetectedSceneKind;
  /** Underlying concrete scene preset used for live mood, framing & base edit */
  effectiveSceneId: ConcreteSceneId;
  /** Short Indonesian label shown in HUD, e.g. "Food & Kuliner", "Sela Cahaya" */
  label: string;
  /** 0..1 confidence score */
  confidence: number;
  /** Concise explanation of why AI chose this scene */
  reason: string;
  /** Smart angle recommendation tailored to what is currently visible */
  recommendedAngle: AngleRecommendation;
}

export interface AutoSceneTrackerState {
  stable: AutoSceneDetection | null;
  candidateKind: AutoDetectedSceneKind | null;
  candidateFrames: number;
}

export function createAutoSceneTracker(): AutoSceneTrackerState {
  return {
    stable: null,
    candidateKind: null,
    candidateFrames: 0,
  };
}

const TALL_FOOD_LABELS = new Set(['cup', 'wine glass', 'bottle', 'cake']);

/**
 * Pure single-frame automatic scene classifier & shooting angle recommender.
 * Reads detected faces/objects, light & canopy-gap metrics, and phone orientation.
 */
export function detectAutoScene(params: {
  subjects: DetectedSubject[];
  light: LightAnalysis;
  orientation?: OrientationInput;
}): AutoSceneDetection {
  const { subjects, light, orientation } = params;
  const gapScore = light.gapScore ?? 0;

  const faces = subjects.filter((s) => s.kind === 'face' && s.score >= 0.45);
  const foodItems = subjects.filter(
    (s) => s.kind === 'object' && FOOD_LABELS.has(s.label.toLowerCase()) && s.score >= 0.35
  );
  const people = subjects.filter(
    (s) => (s.kind === 'face' || s.label.toLowerCase() === 'person') && s.score >= 0.4
  );

  // 1. Food & Culinary Detection
  if (foodItems.length > 0) {
    const primaryFood = foodItems.reduce((best, cur) =>
      cur.box.width * cur.box.height * cur.score > best.box.width * best.box.height * best.score
        ? cur
        : best
    );
    const labelLower = primaryFood.label.toLowerCase();
    const isTall =
      foodItems.length === 1 &&
      (TALL_FOOD_LABELS.has(labelLower) || primaryFood.box.height > primaryFood.box.width * 1.18);
    const isSpread =
      foodItems.length >= 2 ||
      labelLower === 'dining table' ||
      (orientation?.available && orientation.beta <= 22);

    const recommendedAngle: AngleRecommendation = isTall
      ? {
          label: 'Hero 85°',
          targetBeta: 85,
          tolerance: 10,
          rollTolerance: 6,
          foodAngleMode: 'hero',
          reason: 'Minuman/hidangan tinggi — ambil sejajar mata (~85°) agar terlihat megah',
        }
      : isSpread
        ? {
            label: 'Flat-Lay 90°',
            targetBeta: 0,
            tolerance: 9,
            rollTolerance: 8,
            foodAngleMode: 'flatlay',
            reason: 'Hidangan meja — sejajarkan HP datar (Flat-Lay) tepat dari atas',
          }
        : {
            label: '45° Classic',
            targetBeta: 45,
            tolerance: 9,
            rollTolerance: 6,
            foodAngleMode: '45deg',
            reason: 'Hidangan utama — sudut 45° dari atas paling menonjolkan tekstur',
          };

    return {
      kind: 'food',
      effectiveSceneId: 'food',
      label: 'Food & Kuliner',
      confidence: Math.min(0.98, 0.72 + primaryFood.score * 0.25),
      reason: `Terdeteksi ${primaryFood.label} — rekomendasi sudut ${recommendedAngle.label}`,
      recommendedAngle,
    };
  }

  // 2. Backlit Silhouette Detection (Person/Face in front of strong backlight)
  if (
    people.length > 0 &&
    light.hasStrongLightSource &&
    light.contrastScore >= 0.45 &&
    light.averageLuminance <= 0.56
  ) {
    const primaryPerson = people.reduce((best, cur) =>
      cur.box.width * cur.box.height > best.box.width * best.box.height ? cur : best
    );
    const lightBehindOrAbove =
      light.brightestPoint.y <= primaryPerson.box.y + primaryPerson.box.height * 0.7;

    if (lightBehindOrAbove) {
      return {
        kind: 'silhouette',
        effectiveSceneId: 'silhouette',
        label: 'Siluet Backlight',
        confidence: Math.min(0.95, 0.68 + light.contrastScore * 0.28),
        reason: 'Subjek di depan cahaya belakang kuat — cocok mode Siluet',
        recommendedAngle: {
          label: 'Low-Angle 100°',
          targetBeta: 100,
          tolerance: 12,
          rollTolerance: 6,
          reason: 'Dongak sedikit (~100°) agar siluet memotong latar terang bersih',
        },
      };
    }
  }

  // 3. Portrait / Group Portrait / Person Detection
  if (faces.length > 0 || people.length > 0) {
    const isGroup = faces.length >= 2;
    const hasCloseFace = faces.some((f) => f.box.height >= 0.18);
    const primaryPerson = (faces.length > 0 ? faces : people).reduce((best, cur) =>
      cur.box.width * cur.box.height > best.box.width * best.box.height ? cur : best
    );

    const recommendedAngle: AngleRecommendation = isGroup
      ? {
          label: 'Group Level 88°',
          targetBeta: 88,
          tolerance: 10,
          rollTolerance: 5,
          reason: `${faces.length} wajah terdeteksi — sejajar mata & horizon lurus agar semua proporsional`,
        }
      : hasCloseFace
        ? {
            label: 'Eye-Level 88°',
            targetBeta: 88,
            tolerance: 10,
            rollTolerance: 5,
            reason: 'Sejajar mata (~88°) agar proporsi wajah & garis rahang natural',
          }
        : {
            label: 'Slight Low 96°',
            targetBeta: 96,
            tolerance: 11,
            rollTolerance: 6,
            reason: 'Sedikit dari bawah (~96°) agar postur subjek terlihat lebih proporsional',
          };

    return {
      kind: 'portrait',
      effectiveSceneId: 'portrait',
      label: isGroup
        ? `Group Portrait (${faces.length} Wajah)`
        : hasCloseFace
          ? 'Portrait Wajah'
          : 'Portrait Subjek',
      confidence: Math.min(0.98, (isGroup ? 0.78 : 0.72) + primaryPerson.score * 0.22),
      reason: isGroup
        ? `${faces.length} wajah terdeteksi — framing otomatis agar semua wajah masuk & sejajar`
        : hasCloseFace
          ? 'Wajah terdeteksi — komposisi garis mata 1/3 atas'
          : 'Subjek orang terdeteksi — framing Rule of Thirds',
      recommendedAngle,
    };
  }

  // 4. Dramatic Light Rays / Canopy Gaps (Sela Daun / Cahaya Jendela)
  if (
    light.hasStrongLightSource &&
    light.contrastScore >= 0.42 &&
    (gapScore >= 0.2 || (light.contrastScore >= 0.58 && light.averageLuminance <= 0.54))
  ) {
    const isCanopy = gapScore >= 0.22 || (orientation?.available && orientation.beta >= 96);
    const recommendedAngle: AngleRecommendation = isCanopy
      ? {
          label: 'Dongak 106°',
          targetBeta: 106,
          tolerance: 14,
          rollTolerance: 8,
          reason: 'Dongak ~106° dengan cahaya di sudut atas agar ray sela daun tajam',
        }
      : {
          label: 'Diagonal 88°',
          targetBeta: 88,
          tolerance: 12,
          rollTolerance: 6,
          reason: 'Posisikan sumber cahaya di sudut atas agar sinar jatuh diagonal',
        };

    return {
      kind: 'light_rays',
      effectiveSceneId: 'light_rays',
      label: isCanopy ? 'Sela Cahaya / Rays' : 'Light Rays',
      confidence: Math.min(0.95, 0.65 + light.contrastScore * 0.2 + gapScore * 0.15),
      reason: isCanopy
        ? 'Celah cahaya & bayangan tajam terdeteksi'
        : 'Kontras cahaya dramatis terdeteksi',
      recommendedAngle,
    };
  }

  // 5. General Scenery / Architecture / Object Fallback
  const nonFoodObjects = subjects.filter((s) => s.kind === 'object' && s.score >= 0.4);
  if (nonFoodObjects.length > 0) {
    const mainObj = nonFoodObjects[0];
    const isTabletop = orientation?.available && orientation.beta <= 58;
    const recommendedAngle: AngleRecommendation = isTabletop
      ? {
          label: 'Sudut 45°',
          targetBeta: 45,
          tolerance: 12,
          rollTolerance: 6,
          reason: 'Sudut 45° dari atas memberi dimensi rapi pada objek meja',
        }
      : {
          label: '3/4 Level 84°',
          targetBeta: 84,
          tolerance: 12,
          rollTolerance: 5,
          reason: 'Ambil sudut 3/4 (~84°) dengan subjek di titik Rule of Thirds',
        };

    return {
      kind: 'scenery',
      effectiveSceneId: 'portrait',
      label: `Objek (${mainObj.label})`,
      confidence: Math.min(0.85, 0.55 + mainObj.score * 0.3),
      reason: `Objek ${mainObj.label} terdeteksi — framing otomatis & poles AI`,
      recommendedAngle,
    };
  }

  // Pure landscape / architecture / room
  return {
    kind: 'scenery',
    effectiveSceneId: 'portrait',
    label: 'Pemandangan / Umum',
    confidence: 0.65,
    reason: 'Scene umum — jaga horizon lurus & biarkan AI Refine memoles warna',
    recommendedAngle: {
      label: 'Horizon 90°',
      targetBeta: 90,
      tolerance: 12,
      rollTolerance: 4,
      reason: 'Jaga HP tegak (~90°) & horizon lurus 0° agar garis bangunan/alam rapi',
    },
  };
}

/**
 * Temporally stabilized Auto-Scene tracker (hysteresis) so the detected scene
 * never flickers rapidly between frames while panning the camera.
 */
export function updateAutoSceneTracker(
  tracker: AutoSceneTrackerState,
  next: AutoSceneDetection,
  requiredFrames = 4
): AutoSceneDetection {
  if (!tracker.stable) {
    tracker.stable = next;
    tracker.candidateKind = null;
    tracker.candidateFrames = 0;
    return next;
  }

  // Same scene kind: keep angle recommendation & confidence fresh immediately
  if (next.kind === tracker.stable.kind) {
    tracker.stable = next;
    tracker.candidateKind = null;
    tracker.candidateFrames = 0;
    return next;
  }

  // Different scene kind: require consecutive confirmations (fewer if very high confidence)
  const needed = next.confidence >= 0.88 ? Math.max(2, requiredFrames - 1) : requiredFrames;
  if (tracker.candidateKind === next.kind) {
    tracker.candidateFrames += 1;
  } else {
    tracker.candidateKind = next.kind;
    tracker.candidateFrames = 1;
  }

  if (tracker.candidateFrames >= needed) {
    tracker.stable = next;
    tracker.candidateKind = null;
    tracker.candidateFrames = 0;
    return next;
  }

  return tracker.stable;
}
