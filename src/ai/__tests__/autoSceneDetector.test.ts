import { describe, expect, it } from 'vitest';
import {
  createAutoSceneTracker,
  detectAutoScene,
  updateAutoSceneTracker,
} from '../autoSceneDetector';
import { computeCompositionGuidance, DetectedSubject } from '../compositionEngine';
import { LightAnalysis } from '../lightAnalyzer';

const balancedLight: LightAnalysis = {
  brightestPoint: { x: 0.5, y: 0.2 },
  averageLuminance: 0.52,
  peakLuminance: 0.78,
  contrastScore: 0.35,
  hasStrongLightSource: false,
  gapScore: 0.05,
};

const strongBacklight: LightAnalysis = {
  brightestPoint: { x: 0.5, y: 0.18 },
  averageLuminance: 0.36,
  peakLuminance: 0.96,
  contrastScore: 0.76,
  hasStrongLightSource: true,
  gapScore: 0.12,
};

const canopyRayLight: LightAnalysis = {
  brightestPoint: { x: 0.76, y: 0.14 },
  averageLuminance: 0.32,
  peakLuminance: 0.95,
  contrastScore: 0.72,
  hasStrongLightSource: true,
  gapScore: 0.55,
};

describe('autoSceneDetector', () => {
  it('detects food and recommends 45deg, hero 85deg, or flatlay 90deg based on dish shape/count', () => {
    const bowl: DetectedSubject = {
      kind: 'object',
      label: 'bowl',
      score: 0.88,
      box: { x: 0.3, y: 0.35, width: 0.4, height: 0.32 },
    };
    const resBowl = detectAutoScene({ subjects: [bowl], light: balancedLight });
    expect(resBowl.kind).toBe('food');
    expect(resBowl.recommendedAngle.foodAngleMode).toBe('45deg');

    const tallCup: DetectedSubject = {
      kind: 'object',
      label: 'cup',
      score: 0.85,
      box: { x: 0.38, y: 0.25, width: 0.22, height: 0.42 },
    };
    const resCup = detectAutoScene({ subjects: [tallCup], light: balancedLight });
    expect(resCup.kind).toBe('food');
    expect(resCup.recommendedAngle.foodAngleMode).toBe('hero');
    expect(resCup.recommendedAngle.targetBeta).toBe(85);

    const spread: DetectedSubject[] = [bowl, tallCup];
    const resSpread = detectAutoScene({ subjects: spread, light: balancedLight });
    expect(resSpread.kind).toBe('food');
    expect(resSpread.recommendedAngle.foodAngleMode).toBe('flatlay');
    expect(resSpread.recommendedAngle.targetBeta).toBe(0);
  });

  it('detects silhouette with low-angle recommendation when person stands in front of strong backlight', () => {
    const person: DetectedSubject = {
      kind: 'object',
      label: 'person',
      score: 0.9,
      box: { x: 0.35, y: 0.28, width: 0.3, height: 0.55 },
    };
    const res = detectAutoScene({ subjects: [person], light: strongBacklight });
    expect(res.kind).toBe('silhouette');
    expect(res.effectiveSceneId).toBe('silhouette');
    expect(res.recommendedAngle.targetBeta).toBeGreaterThanOrEqual(96);
  });

  it('detects portrait with eye-level recommendation when face is evenly lit', () => {
    const face: DetectedSubject = {
      kind: 'face',
      label: 'Wajah',
      score: 0.94,
      box: { x: 0.36, y: 0.22, width: 0.28, height: 0.3 },
    };
    const res = detectAutoScene({ subjects: [face], light: balancedLight });
    expect(res.kind).toBe('portrait');
    expect(res.effectiveSceneId).toBe('portrait');
    expect(res.recommendedAngle.targetBeta).toBe(88);
  });

  it('detects light_rays with upward canopy angle when leaf gaps and strong contrast are visible', () => {
    const res = detectAutoScene({ subjects: [], light: canopyRayLight });
    expect(res.kind).toBe('light_rays');
    expect(res.effectiveSceneId).toBe('light_rays');
    expect(res.recommendedAngle.targetBeta).toBeGreaterThan(100);
  });

  it('falls back to scenery with horizon level recommendation on general scenes', () => {
    const res = detectAutoScene({ subjects: [], light: balancedLight });
    expect(res.kind).toBe('scenery');
    expect(res.recommendedAngle.targetBeta).toBe(90);
  });

  it('stabilizes scene transitions with hysteresis so single-frame noise does not flicker', () => {
    const tracker = createAutoSceneTracker();
    const scenery = detectAutoScene({ subjects: [], light: balancedLight });
    const canopy = detectAutoScene({ subjects: [], light: canopyRayLight });

    const s1 = updateAutoSceneTracker(tracker, scenery, 3);
    expect(s1.kind).toBe('scenery');

    // Single transient frame should stay on scenery
    const s2 = updateAutoSceneTracker(tracker, canopy, 3);
    expect(s2.kind).toBe('scenery');

    // Sustained frames should switch cleanly to light_rays
    updateAutoSceneTracker(tracker, canopy, 3);
    const s4 = updateAutoSceneTracker(tracker, canopy, 3);
    expect(s4.kind).toBe('light_rays');
  });

  it('integrates end-to-end with computeCompositionGuidance in auto mode', () => {
    const res = computeCompositionGuidance({
      subjects: [],
      sceneId: 'auto',
      light: canopyRayLight,
      currentZoom: 1,
      orientation: { beta: 105, gamma: 1, available: true },
    });
    expect(res.autoScene?.kind).toBe('light_rays');
    expect(res.effectiveSceneId).toBe('light_rays');
    expect(res.angleGuidance?.isAngleAligned).toBe(true);
    expect(res.isAligned).toBe(true);
    expect(res.score).toBeGreaterThanOrEqual(80);
  });

  it('detects Group Portrait with face count when 2+ faces are visible in Auto mode', () => {
    const f1: DetectedSubject = {
      kind: 'face',
      label: 'Wajah',
      score: 0.91,
      box: { x: 0.2, y: 0.25, width: 0.18, height: 0.22 },
    };
    const f2: DetectedSubject = {
      kind: 'face',
      label: 'Wajah',
      score: 0.89,
      box: { x: 0.62, y: 0.26, width: 0.18, height: 0.22 },
    };
    const res = detectAutoScene({ subjects: [f1, f2], light: balancedLight });
    expect(res.kind).toBe('portrait');
    expect(res.label).toContain('2 Wajah');
    expect(res.recommendedAngle.targetBeta).toBe(88);
  });
});
