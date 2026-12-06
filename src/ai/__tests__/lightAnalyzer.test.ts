import { describe, expect, it } from 'vitest';
import { analyzeLightFromPixels } from '../lightAnalyzer';

describe('lightAnalyzer', () => {
  it('locates brightest highlight cluster in top-right quadrant', () => {
    const w = 16;
    const h = 12;
    const data = new Uint8ClampedArray(w * h * 4);

    // Fill dark background
    for (let i = 0; i < w * h; i++) {
      data[i * 4] = 30;
      data[i * 4 + 1] = 30;
      data[i * 4 + 2] = 35;
      data[i * 4 + 3] = 255;
    }

    // Add bright light source in top-right (x=12..15, y=0..3)
    for (let y = 0; y < 4; y++) {
      for (let x = 12; x < 16; x++) {
        const idx = (y * w + x) * 4;
        data[idx] = 255;
        data[idx + 1] = 248;
        data[idx + 2] = 230;
      }
    }

    const res = analyzeLightFromPixels(data, w, h);
    expect(res.hasStrongLightSource).toBe(true);
    expect(res.brightestPoint.x).toBeGreaterThan(0.7);
    expect(res.brightestPoint.y).toBeLessThan(0.35);
    expect(res.contrastScore).toBeGreaterThan(0.5);
  });

  it('reports no strong light source on uniform gray frame', () => {
    const w = 8;
    const h = 8;
    const data = new Uint8ClampedArray(w * h * 4).fill(128);
    const res = analyzeLightFromPixels(data, w, h);
    expect(res.hasStrongLightSource).toBe(false);
    expect(res.contrastScore).toBeLessThan(0.05);
  });
});
