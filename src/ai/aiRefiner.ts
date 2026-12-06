import { ConcreteSceneId } from './scenePresets';

export interface RefineDiagnostics {
  blackPoint: number;
  medianLum: number;
  whitePoint: number;
  wbGainR: number;
  wbGainG: number;
  wbGainB: number;
  exposureGamma: number;
  appliedExposureShift: boolean;
  appliedDynamicRange: boolean;
  appliedWhiteBalance: boolean;
}

export interface RefinePolishResult {
  data: Uint8ClampedArray;
  appliedRefinements: string[];
  diagnostics: RefineDiagnostics;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

/**
 * O(N) sliding-window separable 1D box blur on a single luminance channel.
 */
function fastBoxBlurLuminance(
  src: Float32Array,
  width: number,
  height: number,
  radius: number
): Float32Array {
  const total = width * height;
  const horiz = new Float32Array(total);
  const out = new Float32Array(total);
  const r = Math.max(1, radius);

  // Horizontal sliding window
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let sum = 0;
    let count = 0;
    const initEnd = Math.min(width - 1, r);
    for (let x = 0; x <= initEnd; x++) {
      sum += src[row + x];
      count++;
    }
    for (let x = 0; x < width; x++) {
      horiz[row + x] = sum / count;
      const addIdx = x + r + 1;
      const remIdx = x - r;
      if (addIdx < width) {
        sum += src[row + addIdx];
        count++;
      }
      if (remIdx >= 0) {
        sum -= src[row + remIdx];
        count--;
      }
    }
  }

  // Vertical sliding window
  for (let x = 0; x < width; x++) {
    let sum = 0;
    let count = 0;
    const initEnd = Math.min(height - 1, r);
    for (let y = 0; y <= initEnd; y++) {
      sum += horiz[y * width + x];
      count++;
    }
    for (let y = 0; y < height; y++) {
      out[y * width + x] = sum / count;
      const addY = y + r + 1;
      const remY = y - r;
      if (addY < height) {
        sum += horiz[addY * width + x];
        count++;
      }
      if (remY >= 0) {
        sum -= horiz[remY * width + x];
        count--;
      }
    }
  }

  return out;
}

/**
 * Analyzes an RGBA image buffer to compute adaptive exposure, dynamic range percentiles,
 * and scene-safe white balance correction gains.
 */
export function analyzeImageForRefine(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  sceneId: ConcreteSceneId
): RefineDiagnostics {
  const total = width * height;
  if (total === 0) {
    return {
      blackPoint: 0,
      medianLum: 0.5,
      whitePoint: 1,
      wbGainR: 1,
      wbGainG: 1,
      wbGainB: 1,
      exposureGamma: 1,
      appliedExposureShift: false,
      appliedDynamicRange: false,
      appliedWhiteBalance: false,
    };
  }

  // Subsample stride for very large images so histogram analysis takes <5ms
  const stride = total > 250000 ? 4 : 1;
  const hist = new Uint32Array(256);
  let sampleCount = 0;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let neutralCount = 0;

  for (let i = 0; i < total; i += stride) {
    const idx = i * 4;
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    const lumByte = Math.min(255, Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b));
    hist[lumByte]++;
    sampleCount++;

    // Gather moderately neutral midtones/highlights for white balance (avoiding deep blacks & blown white)
    if (lumByte >= 36 && lumByte <= 232) {
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      if (maxC - minC < 95) {
        sumR += r;
        sumG += g;
        sumB += b;
        neutralCount++;
      }
    }
  }

  // Compute 1st, 50th, and 99th luminance percentiles
  const p01Target = sampleCount * 0.01;
  const p50Target = sampleCount * 0.5;
  const p99Target = sampleCount * 0.99;

  let acc = 0;
  let blackPoint = 0;
  let medianLum = 0.5;
  let whitePoint = 1;
  let got01 = false;
  let got50 = false;

  for (let b = 0; b < 256; b++) {
    acc += hist[b];
    if (!got01 && acc >= p01Target) {
      blackPoint = b / 255;
      got01 = true;
    }
    if (!got50 && acc >= p50Target) {
      medianLum = b / 255;
      got50 = true;
    }
    if (acc >= p99Target) {
      whitePoint = b / 255;
      break;
    }
  }

  // Adaptive auto-exposure gamma (skip brightening silhouette so dark mood stays intact)
  let exposureGamma = 1.0;
  if (sceneId !== 'silhouette') {
    const targetLow = sceneId === 'light_rays' ? 0.3 : 0.4;
    const targetHigh = 0.68;
    if (medianLum < targetLow && medianLum > 0.06) {
      // Lift underexposed photos smoothly
      const deficit = (targetLow - medianLum) / targetLow;
      exposureGamma = Math.max(0.76, 1.0 - deficit * 0.34);
    } else if (medianLum > targetHigh) {
      // Gently tame slightly overexposed frames
      const excess = (medianLum - targetHigh) / (1 - targetHigh);
      exposureGamma = Math.min(1.14, 1.0 + excess * 0.22);
    }
  }

  // Adaptive conservative Gray-World white balance neutralization
  let wbGainR = 1;
  let wbGainG = 1;
  let wbGainB = 1;
  let appliedWhiteBalance = false;

  if (neutralCount > sampleCount * 0.08) {
    const avgR = sumR / neutralCount;
    const avgG = sumG / neutralCount;
    const avgB = sumB / neutralCount;
    const avgGray = (avgR + avgG + avgB) / 3;

    if (avgGray > 25) {
      // Blend conservatively (0.38) so intentional warm sunsets/food tones are preserved
      const wbBlend = sceneId === 'food' ? 0.32 : sceneId === 'silhouette' ? 0.22 : 0.42;
      const rawR = Math.min(1.18, Math.max(0.86, avgGray / Math.max(1, avgR)));
      const rawG = Math.min(1.12, Math.max(0.88, avgGray / Math.max(1, avgG)));
      const rawB = Math.min(1.18, Math.max(0.86, avgGray / Math.max(1, avgB)));

      wbGainR = 1 + (rawR - 1) * wbBlend;
      wbGainG = 1 + (rawG - 1) * wbBlend;
      wbGainB = 1 + (rawB - 1) * wbBlend;

      const maxShift = Math.max(
        Math.abs(wbGainR - 1),
        Math.abs(wbGainG - 1),
        Math.abs(wbGainB - 1)
      );
      appliedWhiteBalance = maxShift >= 0.025;
    }
  }

  const tonalSpan = whitePoint - blackPoint;
  const appliedDynamicRange =
    tonalSpan >= 0.18 && (blackPoint > 0.06 || whitePoint < 0.91);
  const appliedExposureShift = Math.abs(exposureGamma - 1) >= 0.04;

  return {
    blackPoint,
    medianLum,
    whitePoint,
    wbGainR,
    wbGainG,
    wbGainB,
    exposureGamma,
    appliedExposureShift,
    appliedDynamicRange,
    appliedWhiteBalance,
  };
}

/**
 * Pure on-device "AI Refine Poles" post-processing pass:
 * 1. Adaptive white balance neutralization (skin & mood safe)
 * 2. Conservative luminance-preserving percentile dynamic-range stretch (removes haze / flatness)
 * 3. Adaptive auto-exposure + highlight roll-off
 * 4. Skin-safe subtle vibrance harmony
 * 5. O(N) noise-gated luminance unsharp mask (crisp detail & micro-clarity)
 */
export function applyAiRefinePolish(
  srcData: Uint8ClampedArray,
  width: number,
  height: number,
  options: {
    sceneId: ConcreteSceneId;
    strength?: number;
  }
): RefinePolishResult {
  const { sceneId, strength = 0.85 } = options;
  const k = clamp01(strength);
  const total = width * height;
  const out = new Uint8ClampedArray(srcData.length);

  if (total === 0 || k <= 0.02) {
    out.set(srcData);
    return {
      data: out,
      appliedRefinements: [],
      diagnostics: analyzeImageForRefine(srcData, width, height, sceneId),
    };
  }

  const diag = analyzeImageForRefine(srcData, width, height, sceneId);

  // Conservative percentile stretch bounds (blended by 0.55 * k and capped so shadows never collapse)
  const stretchStrength = diag.appliedDynamicRange ? 0.55 * k : 0;
  const targetBlack = Math.min(0.16, diag.blackPoint * stretchStrength);
  const targetWhite = Math.max(0.84, 1 - (1 - diag.whitePoint) * stretchStrength);
  const rangeSpan = Math.max(0.28, targetWhite - targetBlack);

  // Blended WB gains and exposure gamma
  const wbR = 1 + (diag.wbGainR - 1) * k;
  const wbG = 1 + (diag.wbGainG - 1) * k;
  const wbB = 1 + (diag.wbGainB - 1) * k;
  const gamma = 1 + (diag.exposureGamma - 1) * k;
  const useGamma = Math.abs(gamma - 1) >= 0.015;

  // Skin-safe vibrance strength
  const baseVibrance =
    sceneId === 'food' ? 0.16 * k : sceneId === 'portrait' ? 0.11 * k : 0.13 * k;

  const workR = new Float32Array(total);
  const workG = new Float32Array(total);
  const workB = new Float32Array(total);
  const lumBuf = new Float32Array(total);

  // Pass 1: Tone, WB, Luminance-Preserving Dynamic Range, Highlight Roll-off & Skin-Safe Vibrance
  for (let i = 0; i < total; i++) {
    const idx = i * 4;
    let r = clamp01((srcData[idx] / 255) * wbR);
    let g = clamp01((srcData[idx + 1] / 255) * wbG);
    let b = clamp01((srcData[idx + 2] / 255) * wbB);

    // Gentle luminance-preserving dynamic-range expansion (preserves true color ratios!)
    if (stretchStrength > 0) {
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      if (lum > 0.002) {
        const stretchedLum = clamp01((lum - targetBlack) / rangeSpan);
        const scale = Math.min(1.65, stretchedLum / lum);
        r = clamp01(r * scale);
        g = clamp01(g * scale);
        b = clamp01(b * scale);
      }
    }

    // Smooth adaptive exposure lift / recovery
    if (useGamma) {
      r = Math.pow(r, gamma);
      g = Math.pow(g, gamma);
      b = Math.pow(b, gamma);
    }

    // Soft filmic highlight roll-off above 0.88 to keep sky/specular details rich
    if (r > 0.88) r = 0.88 + ((r - 0.88) / (1 + (r - 0.88) * 2.2)) * 0.95;
    if (g > 0.88) g = 0.88 + ((g - 0.88) / (1 + (g - 0.88) * 2.2)) * 0.95;
    if (b > 0.88) b = 0.88 + ((b - 0.88) / (1 + (b - 0.88) * 2.2)) * 0.95;

    // Skin-safe selective vibrance
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const sat = maxC - minC;
    const isSkinLike = r > g && g > b && r - b > 0.08 && r < 0.95;
    const vib = (1 - sat) * baseVibrance * (isSkinLike ? 0.45 : 1.0);
    const avg = (r + g + b) / 3;
    r = clamp01(avg + (r - avg) * (1 + vib));
    g = clamp01(avg + (g - avg) * (1 + vib));
    b = clamp01(avg + (b - avg) * (1 + vib));

    workR[i] = r;
    workG[i] = g;
    workB[i] = b;
    lumBuf[i] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  // Pass 2: Noise-gated luminance unsharp mask for crisp micro-clarity without halos
  const sharpRadius = Math.max(1, Math.min(3, Math.round(Math.max(width, height) / 550)));
  const blurredLum = fastBoxBlurLuminance(lumBuf, width, height, sharpRadius);

  const sharpAmount =
    (sceneId === 'food'
      ? 0.46
      : sceneId === 'portrait'
        ? 0.34
        : sceneId === 'light_rays'
          ? 0.3
          : 0.24) * k;
  const noiseGate = 0.014;

  for (let i = 0; i < total; i++) {
    let delta = lumBuf[i] - blurredLum[i];
    if (Math.abs(delta) <= noiseGate) {
      delta = 0;
    } else {
      // Softly subtract noise gate & clamp to prevent bright edge halos
      const sign = delta > 0 ? 1 : -1;
      delta = sign * Math.min(0.13, Math.abs(delta) - noiseGate) * sharpAmount;
    }

    const idx = i * 4;
    out[idx] = clamp255((workR[i] + delta) * 255);
    out[idx + 1] = clamp255((workG[i] + delta) * 255);
    out[idx + 2] = clamp255((workB[i] + delta) * 255);
    out[idx + 3] = srcData[idx + 3];
  }

  // Build truthful, human-readable Indonesian polish badges
  const appliedRefinements: string[] = [];
  if (diag.appliedExposureShift) {
    const pct = Math.round(Math.abs(1 - diag.exposureGamma) * 100);
    appliedRefinements.push(
      diag.exposureGamma < 1 ? `Auto-Exposure +${pct}%` : `Highlight Recovery`
    );
  }
  if (diag.appliedWhiteBalance) {
    appliedRefinements.push('White Balance Netral');
  }
  if (diag.appliedDynamicRange) {
    appliedRefinements.push('Dynamic Range');
  }
  appliedRefinements.push('Detail Tajam');
  appliedRefinements.push('Vibrance Natural');

  return {
    data: out,
    appliedRefinements,
    diagnostics: diag,
  };
}
