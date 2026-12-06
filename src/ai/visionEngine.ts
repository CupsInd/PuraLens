import {
  FaceDetector,
  FilesetResolver,
  ImageSegmenter,
  ObjectDetector,
} from '@mediapipe/tasks-vision';
import { DetectedSubject } from './compositionEngine';

const WASM_CDN =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.22-rc.20250304/wasm';

const FACE_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite';

const OBJECT_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/float16/1/efficientdet_lite0.tflite';

const SEGMENTER_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite';

export type VisionEngineStatus = 'idle' | 'loading' | 'ready' | 'error';

export class VisionEngine {
  private faceDetector: FaceDetector | null = null;
  private objectDetector: ObjectDetector | null = null;
  private imageSegmenter: ImageSegmenter | null = null;
  private visionFileset: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>> | null = null;
  private initPromise: Promise<void> | null = null;
  private segmenterPromise: Promise<ImageSegmenter | null> | null = null;

  status: VisionEngineStatus = 'idle';

  async init(): Promise<void> {
    if (this.status === 'ready') return;
    if (this.initPromise) return this.initPromise;

    this.status = 'loading';
    this.initPromise = (async () => {
      try {
        const vision = await FilesetResolver.forVisionTasks(WASM_CDN);
        this.visionFileset = vision;

        // Try GPU first (WebGL on iPhone), gracefully fall back to CPU if WebGL delegate fails
        const createFace = async (delegate: 'GPU' | 'CPU') =>
          FaceDetector.createFromOptions(vision, {
            baseOptions: { modelAssetPath: FACE_MODEL_URL, delegate },
            runningMode: 'VIDEO',
            minDetectionConfidence: 0.4,
          });

        const createObject = async (delegate: 'GPU' | 'CPU') =>
          ObjectDetector.createFromOptions(vision, {
            baseOptions: { modelAssetPath: OBJECT_MODEL_URL, delegate },
            runningMode: 'VIDEO',
            scoreThreshold: 0.35,
            maxResults: 5,
          });

        try {
          const [face, obj] = await Promise.all([createFace('GPU'), createObject('GPU')]);
          this.faceDetector = face;
          this.objectDetector = obj;
        } catch {
          const [face, obj] = await Promise.all([createFace('CPU'), createObject('CPU')]);
          this.faceDetector = face;
          this.objectDetector = obj;
        }

        this.status = 'ready';
      } catch (err) {
        this.status = 'error';
        console.error('[VisionEngine] Failed to initialize MediaPipe:', err);
        throw err;
      }
    })();

    return this.initPromise;
  }

  /**
   * Runs face + object detection on the current video frame.
   * Coordinates are normalized to 0..1.
   */
  detectVideoFrame(video: HTMLVideoElement, timestampMs: number): DetectedSubject[] {
    if (
      this.status !== 'ready' ||
      video.readyState < 2 ||
      video.videoWidth === 0 ||
      video.videoHeight === 0
    ) {
      return [];
    }

    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const results: DetectedSubject[] = [];

    if (this.faceDetector) {
      try {
        const faceRes = this.faceDetector.detectForVideo(video, timestampMs);
        const faces: DetectedSubject[] = [];
        for (const det of faceRes.detections) {
          if (!det.boundingBox) continue;
          const b = det.boundingBox;
          faces.push({
            kind: 'face',
            label: 'Wajah',
            score: det.categories[0]?.score ?? 0.85,
            box: {
              x: Math.max(0, b.originX / vw),
              y: Math.max(0, b.originY / vh),
              width: Math.min(1, b.width / vw),
              height: Math.min(1, b.height / vh),
            },
          });
        }
        // Sort left-to-right for stable multi-face numbering (#1, #2, ...)
        faces.sort((a, b) => a.box.x - b.box.x);
        results.push(...faces);
      } catch {
        // Ignore transient frame errors during camera switch
      }
    }

    if (this.objectDetector) {
      try {
        const objRes = this.objectDetector.detectForVideo(video, timestampMs);
        for (const det of objRes.detections) {
          if (!det.boundingBox) continue;
          const b = det.boundingBox;
          const cat = det.categories[0];
          results.push({
            kind: 'object',
            label: cat?.categoryName ?? 'object',
            score: cat?.score ?? 0.5,
            box: {
              x: Math.max(0, b.originX / vw),
              y: Math.max(0, b.originY / vh),
              width: Math.min(1, b.width / vw),
              height: Math.min(1, b.height / vh),
            },
          });
        }
      } catch {
        // Ignore transient frame errors
      }
    }

    return results;
  }

  /**
   * Lazily initializes MediaPipe ImageSegmenter (IMAGE mode) for post-capture AI subject masking.
   */
  async getSegmenter(): Promise<ImageSegmenter | null> {
    if (this.imageSegmenter) return this.imageSegmenter;
    if (this.segmenterPromise) return this.segmenterPromise;

    this.segmenterPromise = (async () => {
      try {
        const vision =
          this.visionFileset ?? (await FilesetResolver.forVisionTasks(WASM_CDN));
        this.visionFileset = vision;

        const createSeg = async (delegate: 'GPU' | 'CPU') =>
          ImageSegmenter.createFromOptions(vision, {
            baseOptions: { modelAssetPath: SEGMENTER_MODEL_URL, delegate },
            runningMode: 'IMAGE',
            outputConfidenceMasks: true,
            outputCategoryMask: false,
          });

        try {
          this.imageSegmenter = await createSeg('GPU');
        } catch {
          this.imageSegmenter = await createSeg('CPU');
        }
        return this.imageSegmenter;
      } catch (err) {
        console.warn('[VisionEngine] Segmenter unavailable, using tonal fallback:', err);
        return null;
      }
    })();

    return this.segmenterPromise;
  }

  /**
   * Generates a 0..1 foreground confidence mask aligned to the canvas dimensions.
   */
  async segmentSubjectMask(
    sourceCanvas: HTMLCanvasElement
  ): Promise<{ mask: Float32Array; width: number; height: number } | null> {
    const seg = await this.getSegmenter();
    if (!seg) return null;

    try {
      const result = seg.segment(sourceCanvas);
      const confidenceMasks = result.confidenceMasks;
      if (!confidenceMasks || confidenceMasks.length === 0) {
        result.close();
        return null;
      }

      // Selfie segmenter outputs a single foreground probability mask (0..1)
      const firstMask = confidenceMasks[0];
      const raw = firstMask.getAsFloat32Array();
      const width = firstMask.width;
      const height = firstMask.height;
      const copy = new Float32Array(raw.length);
      copy.set(raw);

      result.close();
      return { mask: copy, width, height };
    } catch (err) {
      console.warn('[VisionEngine] Segmentation failed:', err);
      return null;
    }
  }

  dispose(): void {
    this.faceDetector?.close();
    this.objectDetector?.close();
    this.imageSegmenter?.close();
    this.faceDetector = null;
    this.objectDetector = null;
    this.imageSegmenter = null;
    this.status = 'idle';
    this.initPromise = null;
    this.segmenterPromise = null;
  }
}

export const sharedVisionEngine = new VisionEngine();
