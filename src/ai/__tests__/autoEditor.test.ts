import { describe, expect, it } from 'vitest';
import {
  applySCurve,
  computeVolumetricScattering,
  gradePixelForScene,
  isMaskMeaningful,
} from '../autoEditor';

describe('autoEditor', () => {
  it('applySCurve darkens shadows and brightens highlights', () => {
    expect(applySCurve(0.2, 0.8)).toBeLessThan(0.2);
    expect(applySCurve(0.8, 0.8)).toBeGreaterThan(0.8);
    expect(applySCurve(0.5, 0.8)).toBeCloseTo(0.5, 5);
  });

  it('food grading warms up neutral gray pixels (R > B)', () => {
    const [r, , b] = gradePixelForScene(140, 140, 140, 'food', 0.9, 0, 0);
    expect(r).toBeGreaterThan(b);
  });

  it('silhouette grading crushes masked subject pixels to deep black', () => {
    const [r, g, b] = gradePixelForScene(180, 160, 150, 'silhouette', 1.0, 1.0, 0);
    expect(r).toBeLessThan(25);
    expect(g).toBeLessThan(25);
    expect(b).toBeLessThan(25);
  });

  it('light_rays grading applies cool shadows and warm highlights', () => {
    const [sr, , sb] = gradePixelForScene(40, 40, 40, 'light_rays', 0.9, 0, 0);
    expect(sb).toBeGreaterThan(sr);

    const [hr, , hb] = gradePixelForScene(210, 210, 210, 'light_rays', 0.9, 0, 0);
    expect(hr).toBeGreaterThan(hb);
  });

  it('isMaskMeaningful rejects empty or full-frame masks and accepts normal subjects', () => {
    const empty = new Float32Array(100).fill(0);
    expect(isMaskMeaningful({ mask: empty, width: 10, height: 10 })).toBe(false);

    const full = new Float32Array(100).fill(1);
    expect(isMaskMeaningful({ mask: full, width: 10, height: 10 })).toBe(false);

    const normal = new Float32Array(100).fill(0);
    for (let i = 0; i < 35; i++) normal[i] = 0.9;
    expect(isMaskMeaningful({ mask: normal, width: 10, height: 10 })).toBe(true);
  });

  it('computeVolumetricScattering scatters light from real bright highlights toward dark areas', () => {
    const w = 16;
    const h = 16;
    const src = new Uint8ClampedArray(w * h * 4);
    // Dark background
    for (let i = 0; i < w * h; i++) {
      src[i * 4] = 15;
      src[i * 4 + 1] = 15;
      src[i * 4 + 2] = 20;
      src[i * 4 + 3] = 255;
    }
    // Bright window at top-left (x=1..4, y=1..4)
    for (let y = 1; y <= 4; y++) {
      for (let x = 1; x <= 4; x++) {
        const idx = (y * w + x) * 4;
        src[idx] = 255;
        src[idx + 1] = 250;
        src[idx + 2] = 235;
      }
    }

    const scattered = computeVolumetricScattering(src, w, h, { x: 0.15, y: 0.15 }, 1.0);
    // Pixel along ray path (x=7, y=7) should receive scattered light (> 0)
    const rayPixelR = scattered[(7 * w + 7) * 4];
    expect(rayPixelR).toBeGreaterThan(0);
  });
});
