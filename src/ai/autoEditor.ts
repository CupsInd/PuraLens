import { applyAiRefinePolish } from './aiRefiner';
import { analyzeLightFromSource, Point2D } from './lightAnalyzer';
import { ConcreteSceneId, SceneId } from './scenePresets';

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
  resolvedSceneId: ConcreteSceneId;
  appliedRefinements: string[];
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

  if (sceneId === 'portrait' || sceneId === 'auto') {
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
 * Fast separable 1D box average helper for local contrast / leaf-gap pinhole detection.
 */
function computeLocalAverage(
  src: Float32Array,
  width: number,
  height: number,
  radius: number
): Float32Array {
  const total = width * height;
  const horiz = new Float32Array(total);
  const out = new Float32Array(total);

  // Horizontal pass
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width - 1, x + radius);
      let sum = 0;
      for (let xx = x0; xx <= x1; xx++) {
        sum += src[row + xx];
      }
      horiz[row + x] = sum / (x1 - x0 + 1);
    }
  }

  // Vertical pass
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(height - 1, y + radius);
    const count = y1 - y0 + 1;
    const row = y * width;
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let yy = y0; yy <= y1; yy++) {
        sum += horiz[yy * width + x];
      }
      out[row + x] = sum / count;
    }
  }

  return out;
}

/**
 * Pure volumetric radial light-scattering kernel (crepuscular / god-ray marching).
 * Extracts true sky/sun apertures (suppressing backlit green leaves and bottom ground reflections),
 * boosts narrow leaf gaps (sela daun) against dark occluders, and marches with high-precision
 * bilinear sub-pixel sampling so rays stay razor-aligned to leaf silhouettes.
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

  // 1. Compute luminance map & foliage-suppressed peak sky luminance
  const lums = new Float32Array(total);
  let maxLum = 0;
  let maxSkyLum = 0;

  for (let y = 0; y < height; y++) {
    const ny = y / height;
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const idx = i * 4;
      const r = srcData[idx] / 255;
      const g = srcData[idx + 1] / 255;
      const b = srcData[idx + 2] / 255;
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      lums[i] = lum;
      if (lum > maxLum) maxLum = lum;

      const isGreenFoliage = g > r * 1.02 && g - b > 0.14 && b < 0.74;
      if (!isGreenFoliage && ny <= 0.72 && lum > maxSkyLum) {
        maxSkyLum = lum;
      }
    }
  }

  const effectivePeak = maxSkyLum > 0.45 ? maxSkyLum : maxLum;
  const threshold = Math.max(0.45, Math.min(0.8, effectivePeak * 0.64));

  // 2. Local luminance context so narrow bright gaps between dark leaves (sela daun) pop cleanly
  // while huge flat open sky patches don't flood the frame with milky haze
  const localRadius = Math.max(2, Math.round(Math.min(width, height) * 0.02));
  const localLum = computeLocalAverage(lums, width, height, localRadius);

  const emitR = new Float32Array(total);
  const emitG = new Float32Array(total);
  const emitB = new Float32Array(total);

  const emitCutoffY = Math.max(0.6, Math.min(0.82, lightSource.y + 0.42));

  for (let y = 0; y < height; y++) {
    const ny = y / height;
    const verticalEmitMask =
      ny <= emitCutoffY ? 1.0 : Math.max(0.0, 1.0 - (ny - emitCutoffY) * 4.0);

    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const lum = lums[i];
      if (lum <= threshold || verticalEmitMask <= 0.01) continue;

      const idx = i * 4;
      const r = srcData[idx] / 255;
      const g = srcData[idx + 1] / 255;
      const b = srcData[idx + 2] / 255;

      // Reject backlit green leaves so rays come from true sky/sun gaps, not green leaf surfaces
      const isGreenFoliage = g > r * 1.02 && g - b > 0.14 && b < 0.74;
      const greenExcess = Math.max(0, g - Math.max(r, b));
      const foliagePenalty = isGreenFoliage
        ? Math.max(0.0, 1.0 - (g - b - 0.14) * 3.4 - greenExcess * 2.5)
        : 1.0;

      if (foliagePenalty <= 0.02) continue;

      const rawAp = (lum - threshold) / Math.max(0.08, 1 - threshold);
      const baseAp = Math.pow(rawAp, 1.35) * foliagePenalty * verticalEmitMask;

      // Boost narrow bright apertures surrounded by dark occluders (sela daun / canopy pinholes)
      const loc = localLum[i];
      let gapBoost = 1.0;
      if (loc < 0.7) {
        gapBoost = 1.0 + (0.7 - loc) * 2.2;
      } else if (loc > 0.82) {
        gapBoost = Math.max(0.38, 1.0 - (loc - 0.82) * 3.0);
      }

      const energy = baseAp * gapBoost;
      // Warm golden atmospheric sunlight scattering tint (avoids muddy green cast)
      emitR[i] = Math.min(1, r * 0.48 + 0.52) * energy;
      emitG[i] = Math.min(1, g * 0.45 + 0.42) * energy;
      emitB[i] = Math.min(1, b * 0.38 + 0.24) * energy;
    }
  }

  // 3. Continuous fine-step bilinear volumetric ray-marching (step <= ~2.2px prevents dotted beads on thin leaf gaps!)
  const ox = lightSource.x * width;
  const oy = lightSource.y * height;
  const maxEdge = Math.max(width, height);
  const maxMarchDist = maxEdge * 0.52;
  const radialScale = maxEdge * 0.92;
  const numSamples = 72;
  const decay = 0.974;
  const exposure = 0.082 * intensity;

  const maxX = width - 1;
  const maxY = height - 1;

  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const p = row + x;
      const vx = x - ox;
      const vy = y - oy;
      const dist = Math.hypot(vx, vy);

      let accR = 0;
      let accG = 0;
      let accB = 0;

      if (dist < 0.75) {
        accR = emitR[p] * 4.0;
        accG = emitG[p] * 4.0;
        accB = emitB[p] * 4.0;
      } else {
        const marchDist = Math.min(dist * 0.96, maxMarchDist);
        const stepLen = marchDist / numSamples;
        const stepX = (vx / dist) * stepLen;
        const stepY = (vy / dist) * stepLen;

        // Deterministic interleaved gradient noise jitter removes step banding without blurring leaf edges
        const jitter = (x * 0.06711056 + y * 0.00583715) % 1;
        let sx = x - stepX * jitter;
        let sy = y - stepY * jitter;
        let illumDecay = 1.0;

        for (let s = 0; s < numSamples; s++) {
          if (sx >= 0 && sx < maxX && sy >= 0 && sy < maxY) {
            const x0 = sx | 0;
            const y0 = sy | 0;
            const fx = sx - x0;
            const fy = sy - y0;
            const invFx = 1 - fx;
            const invFy = 1 - fy;

            const idx00 = y0 * width + x0;
            const idx10 = idx00 + 1;
            const idx01 = idx00 + width;
            const idx11 = idx01 + 1;

            const w00 = invFx * invFy;
            const w10 = fx * invFy;
            const w01 = invFx * fy;
            const w11 = fx * fy;

            const sr =
              emitR[idx00] * w00 + emitR[idx10] * w10 + emitR[idx01] * w01 + emitR[idx11] * w11;
            const sg =
              emitG[idx00] * w00 + emitG[idx10] * w10 + emitG[idx01] * w01 + emitG[idx11] * w11;
            const sb =
              emitB[idx00] * w00 + emitB[idx10] * w10 + emitB[idx01] * w01 + emitB[idx11] * w11;

            accR += sr * illumDecay;
            accG += sg * illumDecay;
            accB += sb * illumDecay;
          }
          sx -= stepX;
          sy -= stepY;
          illumDecay *= decay;
        }
      }

      // Natural radial atmospheric falloff & open-sky highlight protection
      const radialFade = 1 / (1 + Math.pow(dist / radialScale, 1.45));
      const destLum = lums[p];
      const skyPreserve = destLum > 0.84 ? Math.max(0.22, 1.0 - (destLum - 0.84) * 4.8) : 1.0;
      const gain = exposure * radialFade * skyPreserve;

      // Soft-knee filmic halation compression so overlapping beams never look harsh or clipped
      const rr = accR * gain;
      const rg = accG * gain;
      const rb = accB * gain;

      const outIdx = p * 4;
      out[outIdx] = clamp255((rr / (1 + rr * 0.62)) * 255);
      out[outIdx + 1] = clamp255((rg / (1 + rg * 0.62)) * 255);
      out[outIdx + 2] = clamp255((rb / (1 + rb * 0.62)) * 255);
      out[outIdx + 3] = 255;
    }
  }

  return out;
}

/**
 * Renders natural volumetric light rays scattered from the real bright sky/leaf gaps of the photo.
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

  // 320px max edge + 72 continuous bilinear samples preserves fine leaf gaps with zero dotted stepping
  const maxRayEdge = 320;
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

  // Composite smoothly with screen blend and high-quality bilinear upscaling
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.globalAlpha = 0.88;
  ctx.drawImage(rayCanvas, 0, 0, width, height);
  ctx.restore();
}

/**
 * Applies full Auto AI Post-Capture Editing (scene grading + AI Refine Poles + volumetric rays)
 * to a captured canvas according to the chosen or auto-detected scene model.
 */
export async function applyAutoSceneEdit(params: {
  sourceCanvas: HTMLCanvasElement;
  sceneId: SceneId;
  resolvedSceneId?: ConcreteSceneId | null;
  intensityPercent: number;
  subjectMask: SubjectMaskData | null;
  customLightSource?: Point2D | null;
  aiRefineEnabled?: boolean;
}): Promise<AutoEditResult> {
  const {
    sourceCanvas,
    sceneId,
    resolvedSceneId,
    intensityPercent,
    subjectMask,
    customLightSource,
    aiRefineEnabled = true,
  } = params;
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

  // Detect brightest light source on the captured photo (aspect-matched sampling for precision)
  const sampleMax = 96;
  const sampleScale = sampleMax / Math.max(width, height);
  const light = analyzeLightFromSource(
    sourceCanvas,
    Math.max(32, Math.round(width * sampleScale)),
    Math.max(32, Math.round(height * sampleScale))
  );
  const effectiveLightSource = customLightSource ?? light.brightestPoint;

  // Resolve concrete scene if user is in 'auto' mode
  const activeScene: ConcreteSceneId =
    sceneId !== 'auto'
      ? sceneId
      : resolvedSceneId ??
        (light.hasStrongLightSource &&
        light.contrastScore >= 0.45 &&
        (light.gapScore ?? 0) >= 0.22
          ? 'light_rays'
          : 'portrait');

  const sceneUsesMask = activeScene === 'portrait' || activeScene === 'silhouette';
  const meaningfulMask = sceneUsesMask && isMaskMeaningful(subjectMask) ? subjectMask : null;

  const imageData = ctx.getImageData(0, 0, width, height);
  const data = imageData.data;

  // 1. Pixel-level scene grading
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
        activeScene,
        intensity,
        subjectWeight,
        vignetteFactor
      );

      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
    }
  }

  // 2. AI Refine Poles pass (adaptive exposure, dynamic range, white balance, micro-clarity sharpening)
  let appliedRefinements: string[] = [];
  if (aiRefineEnabled && intensity > 0.05) {
    const polish = applyAiRefinePolish(data, width, height, {
      sceneId: activeScene,
      strength: Math.min(1, 0.35 + intensity * 0.65),
    });
    data.set(polish.data);
    appliedRefinements = polish.appliedRefinements;
  }

  ctx.putImageData(imageData, 0, 0);

  // 3. Scene-specific natural volumetric light scattering (on top of crisp refined pixels)
  if (activeScene === 'light_rays') {
    renderVolumetricLightRays(ctx, sourceCanvas, width, height, effectiveLightSource, intensity);
  } else if (activeScene === 'silhouette' && intensity > 0.2) {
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
    resolvedSceneId: activeScene,
    appliedRefinements,
  };
}
