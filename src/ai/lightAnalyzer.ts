export interface Point2D {
  /** Normalized 0..1 from left to right */
  x: number;
  /** Normalized 0..1 from top to bottom */
  y: number;
}

export interface LightAnalysis {
  /** Normalized coordinate of the brightest light zone */
  brightestPoint: Point2D;
  /** Average luminance 0..1 */
  averageLuminance: number;
  /** Peak luminance 0..1 */
  peakLuminance: number;
  /** 0..1 contrast score (higher = stronger dramatic light/shadow separation) */
  contrastScore: number;
  /** Whether a strong backlight / distinct bright light source is present */
  hasStrongLightSource: boolean;
  /** 0..1 score indicating crisp bright apertures next to dark occluders (e.g. leaf gaps / window frames) */
  gapScore?: number;
}

/**
 * Computes how strongly a pixel behaves as a true light/sky aperture (sun, bright sky, window)
 * rather than a backlit green leaf.
 */
function computeApertureWeight(r: number, g: number, b: number): number {
  // Backlit sunlit foliage is strongly green-dominant with low blue
  const isGreenFoliage = g > r * 1.03 && g - b > 0.14 && b < 0.74;
  if (!isGreenFoliage) return 1.0;
  const greenExcess = Math.max(0, g - Math.max(r, b));
  return Math.max(0.08, 1.0 - (g - b - 0.14) * 3.0 - greenExcess * 2.4);
}

/**
 * Pure pixel-buffer analyzer for fast light-source, contrast & canopy-gap detection.
 * Operates on RGBA Uint8ClampedArray from a small downsampled canvas (e.g. 64x48).
 */
export function analyzeLightFromPixels(
  data: Uint8ClampedArray,
  width: number,
  height: number
): LightAnalysis {
  const totalPixels = width * height;
  if (totalPixels === 0) {
    return {
      brightestPoint: { x: 0.5, y: 0.2 },
      averageLuminance: 0.5,
      peakLuminance: 0.5,
      contrastScore: 0,
      hasStrongLightSource: false,
      gapScore: 0,
    };
  }

  let lumSum = 0;
  let lumSqSum = 0;
  let maxLum = 0;
  let maxSkyLum = 0;

  // Pass 1: luminance stats & foliage-suppressed sky luminance
  const lums = new Float32Array(totalPixels);
  const skyLums = new Float32Array(totalPixels);

  for (let y = 0; y < height; y++) {
    const ny = y / height;
    // Upper 48% gets full sky priority; lower half ramps down sharply so sunlit ground/clothes don't hijack sun origin
    const verticalPrior =
      ny <= 0.48 ? 1.0 : ny <= 0.68 ? Math.max(0.15, 1.0 - (ny - 0.48) * 4.25) : 0.08;

    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const idx = i * 4;
      const r = data[idx] / 255;
      const g = data[idx + 1] / 255;
      const b = data[idx + 2] / 255;
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;

      lums[i] = lum;
      lumSum += lum;
      lumSqSum += lum * lum;
      if (lum > maxLum) maxLum = lum;

      const apWeight = computeApertureWeight(r, g, b);
      // Slight bonus for neutral white sun core (high min RGB) or bright sky blue
      const minC = Math.min(r, g, b);
      const coreBonus = minC > 0.72 ? 1.18 : b > 0.72 && lum > 0.68 ? 1.1 : 1.0;
      const skyScore = lum * apWeight * verticalPrior * coreBonus;
      skyLums[i] = skyScore;
      if (skyScore > maxSkyLum) maxSkyLum = skyScore;
    }
  }

  const avgLum = lumSum / totalPixels;
  const variance = Math.max(0, lumSqSum / totalPixels - avgLum * avgLum);
  const stdDev = Math.sqrt(variance);

  // Pass 2: build bright aperture energy map
  const effectivePeak = maxSkyLum > 0.35 ? maxSkyLum : maxLum;
  const threshold = Math.max(0.5, effectivePeak * 0.8);
  const energy = new Float32Array(totalPixels);
  let brightCount = 0;

  for (let i = 0; i < totalPixels; i++) {
    const s = maxSkyLum > 0.35 ? skyLums[i] : lums[i];
    if (s >= threshold) {
      const diff = s - threshold + 0.05;
      energy[i] = diff * diff;
      brightCount++;
    }
  }

  // Pass 3: Localized peak-cluster search (avoids averaging two distant bright regions into dark foliage!)
  const winR = Math.max(1, Math.round(Math.min(width, height) * 0.12));
  let bestClusterScore = 0;
  let peakX = Math.floor(width * 0.5);
  let peakY = Math.floor(height * 0.18);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (energy[y * width + x] <= 0) continue;
      let sum = 0;
      const y0 = Math.max(0, y - winR);
      const y1 = Math.min(height - 1, y + winR);
      const x0 = Math.max(0, x - winR);
      const x1 = Math.min(width - 1, x + winR);
      for (let yy = y0; yy <= y1; yy++) {
        const row = yy * width;
        for (let xx = x0; xx <= x1; xx++) {
          sum += energy[row + xx];
        }
      }
      if (sum > bestClusterScore) {
        bestClusterScore = sum;
        peakX = x;
        peakY = y;
      }
    }
  }

  // Pass 4: Refine sub-pixel center ONLY within local neighborhood around peak cluster
  const refineR = Math.max(2, Math.round(Math.min(width, height) * 0.22));
  let wx = 0;
  let wy = 0;
  let wTotal = 0;

  if (bestClusterScore > 0) {
    const y0 = Math.max(0, peakY - refineR);
    const y1 = Math.min(height - 1, peakY + refineR);
    const x0 = Math.max(0, peakX - refineR);
    const x1 = Math.min(width - 1, peakX + refineR);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const w = energy[y * width + x];
        if (w > 0) {
          wx += (x + 0.5) * w;
          wy += (y + 0.5) * w;
          wTotal += w;
        }
      }
    }
  }

  const brightestPoint: Point2D =
    wTotal > 0
      ? {
          x: Math.min(0.94, Math.max(0.06, wx / wTotal / width)),
          y: Math.min(0.58, Math.max(0.04, wy / wTotal / height)),
        }
      : { x: 0.5, y: 0.16 };

  // Pass 5: Measure sharp bright-aperture-to-dark-occluder edges (sela daun / canopy gap quality)
  let gapEdges = 0;
  const maxGapY = Math.min(height - 1, Math.round(height * 0.8));
  const brightEdgeThresh = Math.max(0.44, maxLum * 0.52);
  const contrastStep = 0.24;

  for (let y = 1; y < maxGapY; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const c = lums[i];
      if (c >= brightEdgeThresh && skyLums[i] >= brightEdgeThresh * 0.35) {
        const hasSharpDrop =
          c - lums[i - 1] >= contrastStep ||
          c - lums[i + 1] >= contrastStep ||
          c - lums[i - width] >= contrastStep ||
          c - lums[i + width] >= contrastStep;
        if (hasSharpDrop) {
          gapEdges++;
        }
      }
    }
  }

  const gapScore = Math.min(1, gapEdges / Math.max(4, totalPixels * 0.04));

  // Contrast score normalized roughly to 0..1 (stdDev ~ 0.30+ is high contrast)
  const contrastScore = Math.min(1, stdDev / 0.32);
  const brightRatio = brightCount / totalPixels;
  // Strong light source: high peak brightness that isn't just a completely blown-out white frame
  const hasStrongLightSource =
    maxLum >= 0.7 && brightRatio >= 0.008 && brightRatio <= 0.68 && maxLum - avgLum >= 0.16;

  return {
    brightestPoint,
    averageLuminance: avgLum,
    peakLuminance: maxLum,
    contrastScore,
    hasStrongLightSource,
    gapScore,
  };
}

let sharedSampleCanvas: HTMLCanvasElement | null = null;
let sharedSampleCtx: CanvasRenderingContext2D | null = null;

/**
 * Downsamples a video frame or image source into a small RGBA pixel buffer once
 * so light analysis and locked-light tracking share a single canvas readback.
 */
export function sampleSourcePixels(
  source: HTMLVideoElement | HTMLCanvasElement | HTMLImageElement,
  sampleWidth = 64,
  sampleHeight = 48
): { data: Uint8ClampedArray; width: number; height: number } | null {
  if (!sharedSampleCanvas) {
    sharedSampleCanvas = document.createElement('canvas');
    sharedSampleCanvas.width = sampleWidth;
    sharedSampleCanvas.height = sampleHeight;
    sharedSampleCtx = sharedSampleCanvas.getContext('2d', { willReadFrequently: true });
  }

  if (!sharedSampleCtx || !sharedSampleCanvas) return null;

  if (sharedSampleCanvas.width !== sampleWidth || sharedSampleCanvas.height !== sampleHeight) {
    sharedSampleCanvas.width = sampleWidth;
    sharedSampleCanvas.height = sampleHeight;
  }

  sharedSampleCtx.drawImage(source, 0, 0, sampleWidth, sampleHeight);
  const imageData = sharedSampleCtx.getImageData(0, 0, sampleWidth, sampleHeight);
  return { data: imageData.data, width: sampleWidth, height: sampleHeight };
}

/**
 * Downsamples a video frame or image source to 64x48 and runs light analysis.
 */
export function analyzeLightFromSource(
  source: HTMLVideoElement | HTMLCanvasElement | HTMLImageElement,
  sampleWidth = 64,
  sampleHeight = 48
): LightAnalysis {
  const sample = sampleSourcePixels(source, sampleWidth, sampleHeight);
  if (!sample) {
    return {
      brightestPoint: { x: 0.5, y: 0.25 },
      averageLuminance: 0.5,
      peakLuminance: 0.5,
      contrastScore: 0,
      hasStrongLightSource: false,
    };
  }
  return analyzeLightFromPixels(sample.data, sample.width, sample.height);
}

export interface LockedLightTrackerState {
  /** Current tracked normalized video coordinate (0..1) */
  point: Point2D;
  /** 5x5 local luminance signature around the pinned light source */
  patch: Float32Array;
  /** Peak luminance observed at the locked light cluster */
  peakLum: number;
  /** 0..1 tracking confidence (high = actively pinned to real light feature) */
  confidence: number;
  /** Consecutive frames where tracking had low confidence */
  lostFrames: number;
}

function buildLuminanceBuffer(data: Uint8ClampedArray, width: number, height: number): Float32Array {
  const total = width * height;
  const lums = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    const idx = i * 4;
    lums[i] = (0.2126 * data[idx] + 0.7152 * data[idx + 1] + 0.0722 * data[idx + 2]) / 255;
  }
  return lums;
}

function extractPatch5x5(
  lums: Float32Array,
  width: number,
  height: number,
  cx: number,
  cy: number
): Float32Array {
  const patch = new Float32Array(25);
  let k = 0;
  for (let dy = -2; dy <= 2; dy++) {
    const yy = Math.min(height - 1, Math.max(0, cy + dy));
    const row = yy * width;
    for (let dx = -2; dx <= 2; dx++) {
      const xx = Math.min(width - 1, Math.max(0, cx + dx));
      patch[k++] = lums[row + xx];
    }
  }
  return patch;
}

/**
 * Initializes an AI-locked light source when the user taps on the live camera viewfinder.
 * Gently snaps to the strongest local bright peak within a small radius around the tap
 * and captures a 5x5 luminance signature so subsequent frames stay visually pinned.
 */
export function initializeLightLockFromPixels(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  tapPoint: Point2D
): LockedLightTrackerState {
  const clampedTap: Point2D = {
    x: Math.min(0.96, Math.max(0.04, tapPoint.x)),
    y: Math.min(0.92, Math.max(0.04, tapPoint.y)),
  };

  if (width <= 0 || height <= 0 || data.length < width * height * 4) {
    return {
      point: clampedTap,
      patch: new Float32Array(25).fill(0.8),
      peakLum: 0.8,
      confidence: 1,
      lostFrames: 0,
    };
  }

  const lums = buildLuminanceBuffer(data, width, height);
  const tapX = Math.min(width - 1, Math.max(0, Math.round(clampedTap.x * (width - 1))));
  const tapY = Math.min(height - 1, Math.max(0, Math.round(clampedTap.y * (height - 1))));

  // Snap gently within ~8% radius to the brightest aperture near user's finger
  const snapR = Math.max(2, Math.round(Math.min(width, height) * 0.08));
  let bestX = tapX;
  let bestY = tapY;
  let bestScore = -1;

  for (let dy = -snapR; dy <= snapR; dy++) {
    const y = tapY + dy;
    if (y < 0 || y >= height) continue;
    for (let dx = -snapR; dx <= snapR; dx++) {
      const x = tapX + dx;
      if (x < 0 || x >= width) continue;
      const dist = Math.hypot(dx, dy);
      if (dist > snapR) continue;

      const lum = lums[y * width + x];
      const prox = 1 - (dist / (snapR + 1)) * 0.35;
      const score = lum * prox;
      if (score > bestScore) {
        bestScore = score;
        bestX = x;
        bestY = y;
      }
    }
  }

  const patch = extractPatch5x5(lums, width, height, bestX, bestY);
  const peakLum = lums[bestY * width + bestX];

  return {
    point: {
      x: Math.min(0.96, Math.max(0.04, (bestX + 0.5) / width)),
      y: Math.min(0.92, Math.max(0.04, (bestY + 0.5) / height)),
    },
    patch,
    peakLum,
    confidence: 1,
    lostFrames: 0,
  };
}

/**
 * Tracks a user-pinned light source across consecutive camera frames using local
 * 5x5 patch matching + brightness affinity + Gaussian spatial continuity, so the
 * locked sun/gap stays visually pinned even when the user pans/tilts the phone.
 */
export function trackLockedLightFromPixels(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  prev: LockedLightTrackerState
): LockedLightTrackerState {
  if (width <= 0 || height <= 0 || data.length < width * height * 4) {
    return prev;
  }

  const lums = buildLuminanceBuffer(data, width, height);
  const prevX = Math.min(width - 1, Math.max(0, Math.round(prev.point.x * (width - 1))));
  const prevY = Math.min(height - 1, Math.max(0, Math.round(prev.point.y * (height - 1))));

  // Local search radius (~20% of max dimension) covers smooth hand panning at 10 FPS
  const searchR = Math.max(4, Math.round(Math.max(width, height) * 0.2));
  const sigma = searchR * 0.85;
  const twoSigmaSq = 2 * sigma * sigma;

  let bestX = prevX;
  let bestY = prevY;
  let bestScore = -1;
  let bestMatchQuality = 0;

  const y0 = Math.max(1, prevY - searchR);
  const y1 = Math.min(height - 2, prevY + searchR);
  const x0 = Math.max(1, prevX - searchR);
  const x1 = Math.min(width - 2, prevX + searchR);

  for (let y = y0; y <= y1; y++) {
    const dy0 = y - prevY;
    for (let x = x0; x <= x1; x++) {
      const dx0 = x - prevX;
      const distSq = dx0 * dx0 + dy0 * dy0;
      if (distSq > searchR * searchR) continue;

      const candLum = lums[y * width + x];
      // Fast reject dark pixels when tracking a bright light source
      if (prev.peakLum > 0.45 && candLum < prev.peakLum * 0.42) continue;

      // 5x5 patch L1 similarity
      let sad = 0;
      let k = 0;
      for (let py = -2; py <= 2; py++) {
        const yy = Math.min(height - 1, Math.max(0, y + py));
        const row = yy * width;
        for (let px = -2; px <= 2; px++) {
          const xx = Math.min(width - 1, Math.max(0, x + px));
          sad += Math.abs(lums[row + xx] - prev.patch[k++]);
        }
      }
      const patchSim = Math.max(0, 1 - (sad / 25) * 2.1);

      // Luminance affinity to the locked light peak
      const lumDiff = Math.abs(candLum - prev.peakLum);
      const lumAffinity = Math.max(0, 1 - lumDiff * 1.8) * 0.55 + candLum * 0.45;

      const matchQuality = patchSim * 0.56 + lumAffinity * 0.44;
      const spatialWeight = 0.55 + 0.45 * Math.exp(-distSq / twoSigmaSq);
      const totalScore = matchQuality * spatialWeight;

      if (totalScore > bestScore) {
        bestScore = totalScore;
        bestMatchQuality = matchQuality;
        bestX = x;
        bestY = y;
      }
    }
  }

  // If tracking lost the feature completely, hold last known pinned position safely
  if (bestMatchQuality < 0.34) {
    return {
      ...prev,
      confidence: Math.max(0.15, prev.confidence * 0.8),
      lostFrames: prev.lostFrames + 1,
    };
  }

  // Sub-pixel 3x3 luminance-weighted refinement around bestX, bestY
  let wx = 0;
  let wy = 0;
  let wSum = 0;
  for (let dy = -1; dy <= 1; dy++) {
    const yy = Math.min(height - 1, Math.max(0, bestY + dy));
    for (let dx = -1; dx <= 1; dx++) {
      const xx = Math.min(width - 1, Math.max(0, bestX + dx));
      const w = Math.max(0.05, lums[yy * width + xx]);
      wx += (xx + 0.5) * w;
      wy += (yy + 0.5) * w;
      wSum += w;
    }
  }

  const rawNextX = wSum > 0 ? wx / wSum / width : (bestX + 0.5) / width;
  const rawNextY = wSum > 0 ? wy / wSum / height : (bestY + 0.5) / height;

  // Snappy EMA so the marker stays tightly glued to the real light source as the phone pans
  const alpha = 0.6;
  const nextPoint: Point2D = {
    x: Math.min(0.96, Math.max(0.04, prev.point.x + (rawNextX - prev.point.x) * alpha)),
    y: Math.min(0.92, Math.max(0.04, prev.point.y + (rawNextY - prev.point.y) * alpha)),
  };

  // Gently adapt patch template & peakLum when confidence is strong
  const nextPatch = new Float32Array(25);
  const observedPatch = extractPatch5x5(lums, width, height, bestX, bestY);
  const adapt = bestMatchQuality > 0.65 ? 0.14 : 0.04;
  for (let i = 0; i < 25; i++) {
    nextPatch[i] = prev.patch[i] * (1 - adapt) + observedPatch[i] * adapt;
  }

  const nextPeakLum = prev.peakLum * (1 - adapt) + lums[bestY * width + bestX] * adapt;

  return {
    point: nextPoint,
    patch: nextPatch,
    peakLum: nextPeakLum,
    confidence: Math.min(1, bestMatchQuality),
    lostFrames: 0,
  };
}
