import { describe, expect, it } from 'vitest';
import {
  computeCompositionGuidance,
  createSmoothingState,
  DetectedSubject,
  selectPrimarySubject,
} from '../compositionEngine';
import { LightAnalysis } from '../lightAnalyzer';

const neutralLight: LightAnalysis = {
  brightestPoint: { x: 0.2, y: 0.2 },
  averageLuminance: 0.45,
  peakLuminance: 0.85,
  contrastScore: 0.7,
  hasStrongLightSource: true,
};

describe('compositionEngine', () => {
  it('prioritizes food objects in food mode', () => {
    const subjects: DetectedSubject[] = [
      { kind: 'face', label: 'Wajah', score: 0.9, box: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 } },
      { kind: 'object', label: 'pizza', score: 0.85, box: { x: 0.3, y: 0.3, width: 0.4, height: 0.4 } },
    ];
    const primary = selectPrimarySubject(subjects, 'food');
    expect(primary?.label).toBe('pizza');
  });

  it('marks portrait as aligned when face eye-line is on upper Rule of Thirds', () => {
    const face: DetectedSubject = {
      kind: 'face',
      label: 'Wajah',
      score: 0.95,
      // Center x = 0.50, eye y = 0.20 + 0.35 * 0.38 = 0.333
      box: { x: 0.38, y: 0.2, width: 0.24, height: 0.35 },
    };
    const res = computeCompositionGuidance({
      subjects: [face],
      sceneId: 'portrait',
      light: neutralLight,
      currentZoom: 1,
    });
    expect(res.hasSubject).toBe(true);
    expect(res.isAligned).toBe(true);
    expect(res.score).toBeGreaterThanOrEqual(85);
    expect(res.zoomSuggestion.action).toBe('ideal');
  });

  it('suggests zooming in when food subject is too small in frame', () => {
    const smallBowl: DetectedSubject = {
      kind: 'object',
      label: 'bowl',
      score: 0.9,
      box: { x: 0.42, y: 0.42, width: 0.15, height: 0.15 },
    };
    const res = computeCompositionGuidance({
      subjects: [smallBowl],
      sceneId: 'food',
      light: neutralLight,
      currentZoom: 1,
    });
    expect(res.zoomSuggestion.action).toBe('zoom_in');
    expect(res.zoomSuggestion.recommendedZoom).toBeGreaterThan(1);
  });

  it('guides subject toward brightest backlight in silhouette mode', () => {
    const person: DetectedSubject = {
      kind: 'object',
      label: 'person',
      score: 0.9,
      box: { x: 0.65, y: 0.25, width: 0.25, height: 0.45 },
    };
    const res = computeCompositionGuidance({
      subjects: [person],
      sceneId: 'silhouette',
      light: { ...neutralLight, brightestPoint: { x: 0.35, y: 0.3 } },
      currentZoom: 1,
    });
    expect(res.isAligned).toBe(false);
    expect(res.targetPoint.x).toBeCloseTo(0.35, 1);
    expect(res.instruction).toContain('kanan');
  });

  it('places subject opposite to bright light source in light_rays mode', () => {
    const person: DetectedSubject = {
      kind: 'object',
      label: 'person',
      score: 0.9,
      box: { x: 0.1, y: 0.3, width: 0.25, height: 0.4 },
    };
    const res = computeCompositionGuidance({
      subjects: [person],
      sceneId: 'light_rays',
      light: { ...neutralLight, brightestPoint: { x: 0.15, y: 0.15 } },
      currentZoom: 1,
    });
    // Brightest light is on the left (< 0.5), so target X should be on the right (~0.66)
    expect(res.targetPoint.x).toBeGreaterThan(0.6);
  });

  it('smooths coordinates smoothly without NaN using EMA state', () => {
    const smoothing = createSmoothingState();
    const subject1: DetectedSubject = {
      kind: 'object',
      label: 'cup',
      score: 0.85,
      box: { x: 0.2, y: 0.2, width: 0.3, height: 0.3 },
    };
    const subject2: DetectedSubject = {
      kind: 'object',
      label: 'cup',
      score: 0.85,
      box: { x: 0.4, y: 0.4, width: 0.3, height: 0.3 },
    };
    const r1 = computeCompositionGuidance({
      subjects: [subject1],
      sceneId: 'food',
      light: neutralLight,
      currentZoom: 1,
      smoothing,
    });
    const r2 = computeCompositionGuidance({
      subjects: [subject2],
      sceneId: 'food',
      light: neutralLight,
      currentZoom: 1,
      smoothing,
    });
    expect(Number.isNaN(r2.subjectAnchor.x)).toBe(false);
    expect(r2.subjectAnchor.x).toBeGreaterThan(r1.subjectAnchor.x);
    expect(r2.subjectAnchor.x).toBeLessThan(0.55);
  });

  it('guides food shooting angle for 45deg classic and flatlay modes', () => {
    const bowl: DetectedSubject = {
      kind: 'object',
      label: 'bowl',
      score: 0.9,
      box: { x: 0.28, y: 0.28, width: 0.44, height: 0.44 },
    };

    // Too upright (72° instead of 45°) -> should ask to tilt down
    const tooHigh = computeCompositionGuidance({
      subjects: [bowl],
      sceneId: 'food',
      light: neutralLight,
      currentZoom: 1,
      foodAngleMode: '45deg',
      orientation: { beta: 72, gamma: 0, available: true },
    });
    expect(tooHigh.angleGuidance?.isAngleAligned).toBe(false);
    expect(tooHigh.instruction).toContain('ke bawah');

    // Ideal 45° angle & level roll -> aligned!
    const ideal45 = computeCompositionGuidance({
      subjects: [bowl],
      sceneId: 'food',
      light: neutralLight,
      currentZoom: 1,
      foodAngleMode: '45deg',
      orientation: { beta: 46, gamma: 1, available: true },
    });
    expect(ideal45.angleGuidance?.isAngleAligned).toBe(true);
    expect(ideal45.isAligned).toBe(true);

    // Flat-lay 90° (beta ~ 2°, gamma ~ -1°) -> aligned!
    const idealFlat = computeCompositionGuidance({
      subjects: [bowl],
      sceneId: 'food',
      light: neutralLight,
      currentZoom: 1,
      foodAngleMode: 'flatlay',
      orientation: { beta: 2, gamma: -1, available: true },
    });
    expect(idealFlat.angleGuidance?.isAngleAligned).toBe(true);
    expect(idealFlat.isAligned).toBe(true);
  });

  it('provides active AI canopy coaching & live score in light_rays mode without a person subject', () => {
    // Sun well positioned in upper-right corner with sharp leaf gaps
    const alignedCanopy = computeCompositionGuidance({
      subjects: [],
      sceneId: 'light_rays',
      light: {
        brightestPoint: { x: 0.78, y: 0.16 },
        averageLuminance: 0.38,
        peakLuminance: 0.96,
        contrastScore: 0.78,
        hasStrongLightSource: true,
        gapScore: 0.62,
      },
      currentZoom: 1,
    });
    expect(alignedCanopy.isAligned).toBe(true);
    expect(alignedCanopy.score).toBeGreaterThanOrEqual(80);
    expect(alignedCanopy.telemetry?.length).toBeGreaterThanOrEqual(2);

    // Sun stuck too low in center -> guides user to raise light into upper corner
    const lowSun = computeCompositionGuidance({
      subjects: [],
      sceneId: 'light_rays',
      light: {
        brightestPoint: { x: 0.5, y: 0.48 },
        averageLuminance: 0.42,
        peakLuminance: 0.94,
        contrastScore: 0.65,
        hasStrongLightSource: true,
        gapScore: 0.4,
      },
      currentZoom: 1,
    });
    expect(lowSun.isAligned).toBe(false);
    expect(lowSun.lightTargetPoint).toBeDefined();
    expect(lowSun.instruction).toContain('atas');
  });

  it('tracks multiple faces in portrait mode, frames group center, and warns when a face clips the frame edge', () => {
    const faceLeft: DetectedSubject = {
      kind: 'face',
      label: 'Wajah',
      score: 0.92,
      box: { x: 0.22, y: 0.28, width: 0.18, height: 0.22 },
    };
    const faceRight: DetectedSubject = {
      kind: 'face',
      label: 'Wajah',
      score: 0.9,
      box: { x: 0.6, y: 0.28, width: 0.18, height: 0.22 },
    };

    const alignedGroup = computeCompositionGuidance({
      subjects: [faceRight, faceLeft], // unsorted on purpose to verify left-to-right sort
      sceneId: 'portrait',
      light: neutralLight,
      currentZoom: 1,
    });
    expect(alignedGroup.faceCount).toBe(2);
    expect(alignedGroup.faceBoxes?.length).toBe(2);
    expect(alignedGroup.faceBoxes?.[0].x).toBeLessThan(alignedGroup.faceBoxes?.[1].x ?? 1);
    expect(alignedGroup.isAligned).toBe(true);
    expect(alignedGroup.instruction).toContain('2 Wajah');

    // Push right face against right edge -> should warn and suggest zoom out / step back
    const clippedRightFace: DetectedSubject = {
      kind: 'face',
      label: 'Wajah',
      score: 0.88,
      box: { x: 0.82, y: 0.28, width: 0.16, height: 0.22 },
    };
    const clippedGroup = computeCompositionGuidance({
      subjects: [faceLeft, clippedRightFace],
      sceneId: 'portrait',
      light: neutralLight,
      currentZoom: 1.5,
    });
    expect(clippedGroup.hasEdgeClippedFace).toBe(true);
    expect(clippedGroup.isAligned).toBe(false);
    expect(clippedGroup.zoomSuggestion.action).toBe('zoom_out');
    expect(clippedGroup.instruction).toContain('mepet');
  });
});
