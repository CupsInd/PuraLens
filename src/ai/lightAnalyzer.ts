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
  /** Peak luminance 0..1 (top 5% pixels) */
  peakLuminance: number;
  /** 0..1 contrast score (higher = stronger dramatic light/shadow separation) */
  contrastScore: number;
  /** Whether a strong backlight / distinct bright light source is present */
  hasStrongLightSource: boolean;
}

/**
 * Pure pixel-buffer analyzer for fast light-source & contrast detection.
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
      brightestPoint: { x: 0.5, y: 0.25 },
      averageLuminance: 0.5,
      peakLuminance: 0.5,
      contrastScore: 0,
      hasStrongLightSource: false,
    };
  }

  let lumSum = 0;
  let lumSqSum = 0;
  let maxLum = 0;

  // First pass: luminance stats & max luminance
  const lums = new Float32Array(totalPixels);
  for (let i = 0; i < totalPixels; i++) {
    const idx = i * 4;
    const lum = (0.2126 * data[idx] + 0.7152 * data[idx + 1] + 0.0722 * data[idx + 2]) / 255;
    lums[i] = lum;
    lumSum += lum;
    lumSqSum += lum * lum;
    if (lum > maxLum) maxLum = lum;
  }

  const avgLum = lumSum / totalPixels;
  const variance = Math.max(0, lumSqSum / totalPixels - avgLum * avgLum);
  const stdDev = Math.sqrt(variance);

  // Second pass: weighted centroid of brightest highlight cluster (>= 88% of maxLum)
  // Apply vertical overhead/sky prior so sunlit ground/concrete/cars in the lower frame
  // don't hijack the natural sun/sky light direction.
  const threshold = Math.max(0.55, maxLum * 0.86);
  let wx = 0;
  let wy = 0;
  let wTotal = 0;
  let brightCount = 0;

  for (let y = 0; y < height; y++) {
    const ny = y / height;
    // Upper 55% (sky/canopy/windows) gets strong priority; lower ground reflections attenuated
    const verticalPrior = ny <= 0.55 ? 1.0 : Math.max(0.12, 1.0 - (ny - 0.55) * 2.1);

    for (let x = 0; x < width; x++) {
      const lum = lums[y * width + x];
      if (lum >= threshold) {
        const lumWeight = (lum - threshold + 0.05) * (lum - threshold + 0.05);
        const weight = lumWeight * verticalPrior;
        wx += (x + 0.5) * weight;
        wy += (y + 0.5) * weight;
        wTotal += weight;
        brightCount++;
      }
    }
  }

  const brightestPoint: Point2D =
    wTotal > 0
      ? {
          x: Math.min(0.92, Math.max(0.08, wx / wTotal / width)),
          y: Math.min(0.52, Math.max(0.04, wy / wTotal / height)),
        }
      : { x: 0.5, y: 0.16 };

  // Contrast score normalized roughly to 0..1 (stdDev ~ 0.30+ is high contrast)
  const contrastScore = Math.min(1, stdDev / 0.32);
  const brightRatio = brightCount / totalPixels;
  // Strong light source: high peak brightness that isn't just a completely blown-out white frame
  const hasStrongLightSource =
    maxLum >= 0.72 && brightRatio >= 0.01 && brightRatio <= 0.65 && maxLum - avgLum >= 0.18;

  return {
    brightestPoint,
    averageLuminance: avgLum,
    peakLuminance: maxLum,
    contrastScore,
    hasStrongLightSource,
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
