import { analyzeLightFromSource, Point2D } from './lightAnalyzer';
import { SceneId } from './scenePresets';

export interface SubjectMaskData {
  mask: Float32Array;
  width: number;
  height: number;
}

export interface AutoEditResult {
  editedDataUrl: string;
  editedBlob: Blob;
  lightSource: Point2D;
  usedSubjectMask: boolean;
}

/**
 * Pure smooth S-curve contrast helper (input & output in 0..1).
 */
export function applySCurve(value: number, strength: number): number {
  const v = Math.min(1, Math.max(0, value));
  // Smoothstep cubic curve blended by strength
  const s = v * v * (3 - 2 * v);
  return Math.min(1, Math.max(0, v + (s - v) * strength));
}

function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

/**
 * Bilinear sample of a 0..1 mask at normalized coordinates (nx, ny).
 */
function sampleMask(maskData: SubjectMaskData | null, nx: number, ny: number): number {
  if (!maskData) return 0;
  const x = Math.min(maskData.width - 1, Math.max(0, Math.round(nx * (maskData.width - 1))));
  const y = Math.min(maskData.height - 1, Math.max(0, Math.round(ny * (maskData.height - 1))));
  return maskData.mask[y * maskData.width + x] ?? 0;
}

/**
 * Checks whether the AI mask actually detected a meaningful foreground subject (2%..88% of image).
 */
export function isMaskMeaningful(maskData: SubjectMaskData | null): boolean {
  if (!maskData || maskData.mask.length === 0) return false;
  let fgCount = 0;
  for (let i = 0; i < maskData.mask.length; i += 4) {
    if (maskData.mask[i] > 0.5) fgCount++;
  }
  const ratio = fgCount / (maskData.mask.length / 4);
  return ratio >= 0.02 && ratio <= 0.88;
}

/**
 * Pure pixel grading function for unit-testable scene color/contrast transforms.
 */
export function gradePixelForScene(
  r: number,
  g: number,
  b: number,
  sceneId: SceneId,
  intensity: number,
  subjectWeight: number,
  vignetteFactor: number
): [number, number, number] {
  const k = Math.min(1, Math.max(0, intensity));
  let nr = r / 255;
  let ng = g / 255;
  let nb = b / 255;

  const lum = 0.2126 * nr + 0.7152 * ng + 0.0722 * nb;

  if (sceneId === 'portrait') {
    // Balanced S-curve + subtle warmth + gentle background separation
    nr = applySCurve(nr, 0.35 * k);
    ng = applySCurve(ng, 0.35 * k);
    nb = applySCurve(nb, 0.35 * k);
    // Warm skin-friendly lift
    nr *= 1 + 0.04 * k;
    nb *= 1 - 0.02 * k;
    // Slight background darkening if mask is present
    const bgDim = 1 - (1 - subjectWeight) * 0.12 * k * vignetteFactor;
    nr *= bgDim;
    ng *= bgDim;
    nb *= bgDim;
  } else if (sceneId === 'food') {
    // Appetizing warm golden temperature, vibrant reds/oranges, crisp contrast
    nr = applySCurve(nr, 0.48 * k);
    ng = applySCurve(ng, 0.44 * k);
    nb = applySCurve(nb, 0.38 * k);

    // Warm food tint
    nr *= 1 + 0.11 * k;
    ng *= 1 + 0.04 * k;
    nb *= 1 - 0.08 * k;

    // Vibrance boost (stronger on less-saturated pixels so reds don't clip harshly)
    const maxC = Math.max(nr, ng, nb);
    const minC = Math.min(nr, ng, nb);
    const sat = maxC - minC;
    const vibBoost = (1 - sat) * 0.38 * k;
    const avg = (nr + ng + nb) / 3;
    nr = avg + (nr - avg) * (1 + vibBoost);
    ng = avg + (ng - avg) * (1 + vibBoost);
    nb = avg + (nb - avg) * (1 + vibBoost);

    // Soft center-focus vignette
    const vig = 1 - vignetteFactor * 0.22 * k;
    nr *= vig;
    ng *= vig;
    nb *= vig;
  } else if (sceneId === 'silhouette') {
    // High-contrast cinematic silhouette:
    // If subjectWeight > 0 (AI mask), crush subject to rich matte black; otherwise crush shadows strongly
    if (subjectWeight > 0.01) {
      const crush = Math.min(1, subjectWeight * 1.15) * k;
      // Rich crushed black with subtle matte lift (0.03)
      const targetDark = 0.035;
      // Background gets dramatic sunset/cinematic contrast boost
      const bgR = applySCurve(nr, 0.72 * k) * (1 + 0.16 * k);
      const bgG = applySCurve(ng, 0.65 * k) * (1 + 0.03 * k);
      const bgB = applySCurve(nb, 0.6 * k) * (1 - 0.08 * k);

      nr = bgR * (1 - crush) + targetDark * crush;
      ng = bgG * (1 - crush) + targetDark * crush;
      nb = bgB * (1 - crush) + targetDark * crush;

      // Golden rim glow on subject edges (0.2 < subjectWeight < 0.7)
      const edgeFactor = Math.max(0, 1 - Math.abs(subjectWeight - 0.45) / 0.28);
      nr += edgeFactor * 0.14 * k;
      ng += edgeFactor * 0.07 * k;
    } else {
      // Tonal silhouette fallback when no person mask is detected
      const crushed = lum < 0.42 ? Math.pow(lum / 0.42, 2.2) * 0.22 : applySCurve(lum, 0.85);
      const ratio = lum > 0.001 ? crushed / lum : 0;
      const blend = 1 - k + k * ratio;
      nr = nr * blend * (1 + 0.12 * k);
      ng = ng * blend * (1 + 0.02 * k);
      nb = nb * blend * (1 - 0.06 * k);
    }

    const vig = 1 - vignetteFactor * 0.28 * k;
    nr *= vig;
    ng *= vig;
    nb *= vig;
  } else if (sceneId === 'light_rays') {
    // Chiaroscuro high-contrast cinematic tone: deep cool shadows + warm golden highlights
    nr = applySCurve(nr, 0.78 * k);
    ng = applySCurve(ng, 0.75 * k);
    nb = applySCurve(nb, 0.72 * k);

    // Split toning: cool teal in shadows, warm amber in highlights
    const shadowWeight = Math.max(0, 1 - lum * 2);
    const highlightWeight = Math.max(0, (lum - 0.45) * 1.8);

    nr = nr - shadowWeight * 0.05 * k + highlightWeight * 0.11 * k;
    ng = ng + shadowWeight * 0.01 * k + highlightWeight * 0.05 * k;
    nb = nb + shadowWeight * 0.08 * k - highlightWeight * 0.07 * k;

    // Dramatic dark edge vignette so light rays pop
    const vig = 1 - vignetteFactor * 0.34 * k;
    nr *= vig;
    ng *= vig;
    nb *= vig;
  }

  return [clamp255(nr * 255), clamp255(ng * 255), clamp255(nb * 255)];
}

/**
 * Pure volumetric radial light-scattering kernel (crepuscular / god-ray marching).
 * Extracts real bright highlights from the photo and scatters them smoothly along the
 * natural light direction toward the brightest zone, naturally occluded by dark objects.
 */
export function computeVolumetricScattering(
  srcData: Uint8ClampedArray,
  width: number,
  height: number,
  lightSource: Point2D,
  intensity: number
): Uint8ClampedArray {
  const total = width * height;
  const out = new Uint8ClampedArray(total * 4);
  if (total === 0 || intensity <= 0.02) return out;

  // 1. Find peak luminance to set an adaptive bright-pass threshold
  let maxLum = 0;
  for (let i = 0; i < total; i++) {
    const idx = i * 4;
    const lum = (0.2126 * srcData[idx] + 0.7152 * srcData[idx + 1] + 0.0722 * srcData[idx + 2]) / 255;
    if (lum > maxLum) maxLum = lum;
  }

  const threshold = Math.max(0.56, maxLum * 0.76);
  const brightR = new Float32Array(total);
  const brightG = new Float32Array(total);
  const brightB = new Float32Array(total);

  // 2. Build bright-pass emission map preserving real light color
  // Attenuate bright ground/floor reflections in the lower frame so rays stream naturally downward from sky/canopy
  for (let y = 0; y < height; y++) {
    const ny = y / height;
    const skyEmitWeight = ny <= 0.62 ? 1.0 : Math.max(0.08, 1.0 - (ny - 0.62) * 2.5);

    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const idx = i * 4;
      const r = srcData[idx] / 255;
      const g = srcData[idx + 1] / 255;
      const b = srcData[idx + 2] / 255;
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;

      if (lum > threshold) {
        const factor =
          Math.pow((lum - threshold) / Math.max(0.08, 1 - threshold), 1.45) * skyEmitWeight;
        brightR[i] = (r * 0.82 + 0.18) * factor;
        brightG[i] = (g * 0.84 + 0.14) * factor;
        brightB[i] = (b * 0.88 + 0.08) * factor;
      }
    }
  }

  // 3. Radial volumetric light scattering (36 samples from each pixel toward lightSource)
  const ox = lightSource.x * width;
  const oy = lightSource.y * height;
  const numSamples = 36;
  const density = 0.88;
  const decay = 0.945;
  const exposure = 0.072 * intensity;

  const rawR = new Float32Array(total);
  const rawG = new Float32Array(total);
  const rawB = new Float32Array(total);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = ((x - ox) / numSamples) * density;
      const dy = ((y - oy) / numSamples) * density;

      let sx = x;
      let sy = y;
      let illumDecay = 1.0;
      let accR = 0;
      let accG = 0;
      let accB = 0;

      for (let s = 0; s < numSamples; s++) {
        sx -= dx;
        sy -= dy;
        const ix = Math.round(sx);
        const iy = Math.round(sy);
        if (ix >= 0 && ix < width && iy >= 0 && iy < height) {
          const p = iy * width + ix;
          accR += brightR[p] * illumDecay;
          accG += brightG[p] * illumDecay;
          accB += brightB[p] * illumDecay;
        }
        illumDecay *= decay;
      }

      const p = y * width + x;
      rawR[p] = accR * exposure;
      rawG[p] = accG * exposure;
      rawB[p] = accB * exposure;
    }
  }

  // 4. Soft 3x3 atmospheric blur pass to eliminate step banding for silky natural haze
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let count = 0;
      for (let ky = -1; ky <= 1; ky++) {
        const yy = y + ky;
        if (yy < 0 || yy >= height) continue;
        for (let kx = -1; kx <= 1; kx++) {
          const xx = x + kx;
          if (xx < 0 || xx >= width) continue;
          const p = yy * width + xx;
          sr += rawR[p];
          sg += rawG[p];
          sb += rawB[p];
          count++;
        }
      }
      const outIdx = (y * width + x) * 4;
      out[outIdx] = clamp255((sr / count) * 255);
      out[outIdx + 1] = clamp255((sg / count) * 255);
      out[outIdx + 2] = clamp255((sb / count) * 255);
      out[outIdx + 3] = 255;
    }
  }

  return out;
}

/**
 * Renders natural volumetric light rays scattered from the real bright areas of the photo.
 */
function renderVolumetricLightRays(
  ctx: CanvasRenderingContext2D,
  sourceCanvas: HTMLCanvasElement,
  width: number,
  height: number,
  lightSource: Point2D,
  intensity: number
): void {
  const k = Math.min(1, Math.max(0, intensity));
  if (k <= 0.05) return;

  // Downsample to ~200px max edge for silky-smooth optical scattering in <40ms on iPhone
  const maxRayEdge = 200;
  const scale = Math.min(1, maxRayEdge / Math.max(width, height));
  const rw = Math.max(32, Math.round(width * scale));
  const rh = Math.max(32, Math.round(height * scale));

  const rayCanvas = document.createElement('canvas');
  rayCanvas.width = rw;
  rayCanvas.height = rh;
  const rayCtx = rayCanvas.getContext('2d', { willReadFrequently: true });
  if (!rayCtx) return;

  rayCtx.drawImage(sourceCanvas, 0, 0, rw, rh);
  const srcPixels = rayCtx.getImageData(0, 0, rw, rh);
  const scattered = computeVolumetricScattering(srcPixels.data, rw, rh, lightSource, k);

  const outImage = new ImageData(new Uint8ClampedArray(scattered), rw, rh);
  rayCtx.putImageData(outImage, 0, 0);

  // Composite smoothly with screen blend and high-quality bilinear upscaling (natural atmospheric softness)
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.globalAlpha = 0.82;
  ctx.drawImage(rayCanvas, 0, 0, width, height);
  ctx.restore();
}

/**
 * Applies full Auto AI Post-Capture Editing to a captured canvas according to the chosen scene model.
 */
export async function applyAutoSceneEdit(params: {
  sourceCanvas: HTMLCanvasElement;
  sceneId: SceneId;
  intensityPercent: number;
  subjectMask: SubjectMaskData | null;
  customLightSource?: Point2D | null;
}): Promise<AutoEditResult> {
  const { sourceCanvas, sceneId, intensityPercent, subjectMask, customLightSource } = params;
  const intensity = Math.min(1, Math.max(0, intensityPercent / 100));

  const width = sourceCanvas.width;
  const height = sourceCanvas.height;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = width;
  outCanvas.height = height;
  const ctx = outCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('Could not initialize 2D canvas context for AI edit');
  }

  ctx.drawImage(sourceCanvas, 0, 0, width, height);

  // Detect brightest light source on the captured photo (or use user's tapped light source)
  const light = analyzeLightFromSource(sourceCanvas, 64, 48);
  const effectiveLightSource = customLightSource ?? light.brightestPoint;
  const meaningfulMask = isMaskMeaningful(subjectMask) ? subjectMask : null;

  const imageData = ctx.getImageData(0, 0, width, height);
  const data = imageData.data;

  // Pixel-level scene grading
  for (let y = 0; y < height; y++) {
    const ny = y / height;
    const dy = (ny - 0.5) * 2;
    for (let x = 0; x < width; x++) {
      const nx = x / width;
      const dx = (nx - 0.5) * 2;
      const distSq = Math.min(1.4, dx * dx + dy * dy);
      const vignetteFactor = Math.max(0, distSq - 0.25) / 1.15;

      const idx = (y * width + x) * 4;
      const subjectWeight = meaningfulMask ? sampleMask(meaningfulMask, nx, ny) : 0;

      const [r, g, b] = gradePixelForScene(
        data[idx],
        data[idx + 1],
        data[idx + 2],
        sceneId,
        intensity,
        subjectWeight,
        vignetteFactor
      );

      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
    }
  }

  ctx.putImageData(imageData, 0, 0);

  // Scene-specific natural volumetric light scattering
  if (sceneId === 'light_rays') {
    renderVolumetricLightRays(ctx, sourceCanvas, width, height, effectiveLightSource, intensity);
  } else if (sceneId === 'silhouette' && intensity > 0.2) {
    // Subtle natural atmospheric halation behind silhouette from real highlights
    renderVolumetricLightRays(ctx, sourceCanvas, width, height, effectiveLightSource, intensity * 0.4);
  }

  const editedBlob = await new Promise<Blob>((resolve, reject) => {
    outCanvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Failed to encode edited photo'));
      },
      'image/jpeg',
      0.93
    );
  });

  const editedDataUrl = outCanvas.toDataURL('image/jpeg', 0.92);

  return {
    editedDataUrl,
    editedBlob,
    lightSource: effectiveLightSource,
    usedSubjectMask: meaningfulMask !== null,
  };
}
