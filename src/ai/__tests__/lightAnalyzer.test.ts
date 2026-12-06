import { describe, expect, it } from 'vitest';
import {
  analyzeLightFromPixels,
  initializeLightLockFromPixels,
  trackLockedLightFromPixels,
} from '../lightAnalyzer';
import {
  mapVideoPointToViewport,
  mapViewportPointToVideo,
  VideoViewportMetrics,
} from '../../camera/viewportMapping';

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
    expect(res.gapScore ?? 0).toBe(0);
  });

  it('locks onto top-right sky peak instead of averaging across backlit green leaves and bottom clutter', () => {
    const w = 32;
    const h = 48;
    const data = new Uint8ClampedArray(w * h * 4);

    // Dark foliage canopy background
    for (let i = 0; i < w * h; i++) {
      data[i * 4] = 20;
      data[i * 4 + 1] = 35;
      data[i * 4 + 2] = 18;
      data[i * 4 + 3] = 255;
    }

    // Bright sunlit sky cluster in top-right (x=22..31, y=1..10)
    for (let y = 1; y <= 10; y++) {
      for (let x = 22; x < 32; x++) {
        const idx = (y * w + x) * 4;
        data[idx] = 225;
        data[idx + 1] = 238;
        data[idx + 2] = 255;
      }
    }

    // Bright backlit green leaves in center-left (high G, low B) — should NOT pull sun into middle
    for (let y = 18; y <= 28; y++) {
      for (let x = 4; x <= 14; x++) {
        const idx = (y * w + x) * 4;
        data[idx] = 175;
        data[idx + 1] = 235;
        data[idx + 2] = 50;
      }
    }

    // Bright white laundry at bottom (y=36..46) — should NOT pull sun downward
    for (let y = 36; y <= 46; y++) {
      for (let x = 14; x <= 22; x++) {
        const idx = (y * w + x) * 4;
        data[idx] = 245;
        data[idx + 1] = 245;
        data[idx + 2] = 245;
      }
    }

    const res = analyzeLightFromPixels(data, w, h);
    expect(res.hasStrongLightSource).toBe(true);
    expect(res.brightestPoint.x).toBeGreaterThan(0.68);
    expect(res.brightestPoint.y).toBeLessThan(0.28);
    expect(res.gapScore ?? 0).toBeGreaterThan(0.15);
  });

  it('pins a user-tapped light source and tracks it smoothly when the camera pans', () => {
    const w = 48;
    const h = 48;

    const makeFrame = (spotX: number, spotY: number) => {
      const data = new Uint8ClampedArray(w * h * 4);
      for (let i = 0; i < w * h; i++) {
        data[i * 4] = 20;
        data[i * 4 + 1] = 24;
        data[i * 4 + 2] = 20;
        data[i * 4 + 3] = 255;
      }
      // Draw bright light cluster around (spotX, spotY)
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const x = spotX + dx;
          const y = spotY + dy;
          if (x < 0 || x >= w || y < 0 || y >= h) continue;
          const idx = (y * w + x) * 4;
          const falloff = Math.max(0.5, 1 - Math.hypot(dx, dy) * 0.2);
          data[idx] = Math.round(255 * falloff);
          data[idx + 1] = Math.round(248 * falloff);
          data[idx + 2] = Math.round(230 * falloff);
        }
      }
      return data;
    };

    // User taps near (16, 14) on frame 1 (slightly off by 1px)
    const frame1 = makeFrame(16, 14);
    let state = initializeLightLockFromPixels(frame1, w, h, { x: 17 / w, y: 15 / h });
    expect(state.point.x).toBeCloseTo(16.5 / w, 1);
    expect(state.point.y).toBeCloseTo(14.5 / h, 1);
    expect(state.confidence).toBe(1);

    // Camera pans so the pinned light shifts to (20, 17) over 2 frames
    const frame2 = makeFrame(18, 16);
    state = trackLockedLightFromPixels(frame2, w, h, state);
    const frame3 = makeFrame(20, 17);
    state = trackLockedLightFromPixels(frame3, w, h, state);

    expect(state.confidence).toBeGreaterThan(0.5);
    expect(state.point.x).toBeGreaterThan(17.5 / w);
    expect(state.point.y).toBeGreaterThan(15.2 / h);
  });

  it('round-trips viewport tap coordinates accurately under object-cover and digital zoom', () => {
    const metrics: VideoViewportMetrics = {
      videoWidth: 1920,
      videoHeight: 1080,
      viewportWidth: 390,
      viewportHeight: 844,
      digitalZoom: 1.5,
      mirrored: false,
    };
    const tap = { x: 0.72, y: 0.24 };
    const vid = mapViewportPointToVideo(tap, metrics);
    const back = mapVideoPointToViewport(vid, metrics);
    expect(back.x).toBeCloseTo(tap.x, 4);
    expect(back.y).toBeCloseTo(tap.y, 4);
  });
});
