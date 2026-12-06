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
 * Downsamples a video frame or image source to 64x48 and runs light analysis.
 */
export function analyzeLightFromSource(
  source: HTMLVideoElement | HTMLCanvasElement | HTMLImageElement,
  sampleWidth = 64,
  sampleHeight = 48
): LightAnalysis {
  if (!sharedSampleCanvas) {
    sharedSampleCanvas = document.createElement('canvas');
    sharedSampleCanvas.width = sampleWidth;
    sharedSampleCanvas.height = sampleHeight;
    sharedSampleCtx = sharedSampleCanvas.getContext('2d', { willReadFrequently: true });
  }

  if (!sharedSampleCtx || !sharedSampleCanvas) {
    return {
      brightestPoint: { x: 0.5, y: 0.25 },
      averageLuminance: 0.5,
      peakLuminance: 0.5,
      contrastScore: 0,
      hasStrongLightSource: false,
    };
  }

  if (sharedSampleCanvas.width !== sampleWidth || sharedSampleCanvas.height !== sampleHeight) {
    sharedSampleCanvas.width = sampleWidth;
    sharedSampleCanvas.height = sampleHeight;
  }

  sharedSampleCtx.drawImage(source, 0, 0, sampleWidth, sampleHeight);
  const imageData = sharedSampleCtx.getImageData(0, 0, sampleWidth, sampleHeight);
  return analyzeLightFromPixels(imageData.data, sampleWidth, sampleHeight);
}
