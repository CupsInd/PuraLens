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

  it('casts crisp rays through sky leaf-gaps while preserving dark shadow lanes behind solid leaves', () => {
    const w = 40;
    const h = 40;
    const src = new Uint8ClampedArray(w * h * 4);

    // Fill with dark shaded foliage/air
    for (let i = 0; i < w * h; i++) {
      src[i * 4] = 18;
      src[i * 4 + 1] = 28;
      src[i * 4 + 2] = 16;
      src[i * 4 + 3] = 255;
    }

    // Small bright sky gap (sela daun) at (x=28..32, y=8..12) along diagonal from top-right sun (0.85, 0.12)
    for (let y = 8; y <= 12; y++) {
      for (let x = 28; x <= 32; x++) {
        const idx = (y * w + x) * 4;
        src[idx] = 240;
        src[idx + 1] = 246;
        src[idx + 2] = 255;
      }
    }

    // Backlit bright green leaf at (x=12..16, y=8..12) — should emit far less than the true sky gap
    for (let y = 8; y <= 12; y++) {
      for (let x = 12; x <= 16; x++) {
        const idx = (y * w + x) * 4;
        src[idx] = 175;
        src[idx + 1] = 235;
        src[idx + 2] = 45;
      }
    }

    const scattered = computeVolumetricScattering(src, w, h, { x: 0.85, y: 0.12 }, 1.0);
    // Downward-left along the true sky gap ray path (x=20, y=20) should glow clearly
    const inBeamR = scattered[(20 * w + 20) * 4];
    // Behind solid dark leaves far off the gap line (x=34, y=30) should remain shadowed
    const inShadowR = scattered[(30 * w + 34) * 4];
    // Below the backlit green leaf (x=6, y=18) should stay much dimmer than the real sky gap beam
    const belowGreenLeafR = scattered[(18 * w + 6) * 4];

    expect(inBeamR).toBeGreaterThan(25);
    expect(inShadowR).toBeLessThan(inBeamR * 0.25);
    expect(belowGreenLeafR).toBeLessThan(inBeamR * 0.35);
  });
});
