import { describe, expect, it } from 'vitest';
import { analyzeImageForRefine, applyAiRefinePolish } from '../aiRefiner';

describe('aiRefiner', () => {
  it('lifts underexposed portrait frames while keeping silhouette frames dark', () => {
    const w = 16;
    const h = 16;
    const dark = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      dark[i * 4] = 48;
      dark[i * 4 + 1] = 46;
      dark[i * 4 + 2] = 45;
      dark[i * 4 + 3] = 255;
    }

    const portraitPolish = applyAiRefinePolish(dark, w, h, { sceneId: 'portrait', strength: 0.9 });
    expect(portraitPolish.data[0]).toBeGreaterThan(56);
    expect(portraitPolish.appliedRefinements.some((r) => r.includes('Auto-Exposure'))).toBe(true);

    const silDiag = analyzeImageForRefine(dark, w, h, 'silhouette');
    expect(silDiag.exposureGamma).toBe(1);
  });

  it('neutralizes greenish fluorescent color cast via conservative white balance', () => {
    const w = 16;
    const h = 16;
    const greenCast = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      greenCast[i * 4] = 110;
      greenCast[i * 4 + 1] = 148;
      greenCast[i * 4 + 2] = 112;
      greenCast[i * 4 + 3] = 255;
    }

    const res = applyAiRefinePolish(greenCast, w, h, { sceneId: 'portrait', strength: 1.0 });
    const origRatio = 148 / 110;
    const newRatio = res.data[1] / Math.max(1, res.data[0]);
    expect(newRatio).toBeLessThan(origRatio);
    expect(res.appliedRefinements).toContain('White Balance Netral');
  });

  it('expands flat hazy dynamic range and sharpens crisp edges without corrupting alpha', () => {
    const w = 24;
    const h = 24;
    const hazy = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        // Left half mid-dark gray (90), right half mid-light gray (165) -> hazy flat image with sharp center edge
        const v = x < w / 2 ? 90 : 165;
        hazy[idx] = v;
        hazy[idx + 1] = v;
        hazy[idx + 2] = v;
        hazy[idx + 3] = 255;
      }
    }

    const res = applyAiRefinePolish(hazy, w, h, { sceneId: 'food', strength: 0.9 });
    const leftVal = res.data[(12 * w + 2) * 4];
    const rightVal = res.data[(12 * w + 21) * 4];
    const edgeBright = res.data[(12 * w + 12) * 4];

    // Dynamic range expanded (left darker, right brighter)
    expect(rightVal - leftVal).toBeGreaterThan(165 - 90);
    // Unsharp mask subtly accentuates the bright side of the edge
    expect(edgeBright).toBeGreaterThanOrEqual(rightVal);
    expect(res.data[3]).toBe(255);
    expect(res.appliedRefinements).toContain('Dynamic Range');
    expect(res.appliedRefinements).toContain('Detail Tajam');
  });
});
