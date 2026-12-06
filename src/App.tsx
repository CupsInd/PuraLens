import { useCallback, useEffect, useRef, useState } from 'react';
import {
  applyAutoSceneEdit,
  SubjectMaskData,
} from './ai/autoEditor';
import {
  createAutoSceneTracker,
  detectAutoScene,
  updateAutoSceneTracker,
} from './ai/autoSceneDetector';
import {
  CompositionGuidance,
  computeCompositionGuidance,
  createSmoothingState,
  FoodAngleMode,
} from './ai/compositionEngine';
import {
  analyzeLightFromPixels,
  initializeLightLockFromPixels,
  LockedLightTrackerState,
  Point2D,
  sampleSourcePixels,
  trackLockedLightFromPixels,
} from './ai/lightAnalyzer';
import { ConcreteSceneId, SCENE_PRESETS, SceneId } from './ai/scenePresets';
import { sharedVisionEngine, VisionEngineStatus } from './ai/visionEngine';
import { CapturedFrame, useCamera } from './camera/useCamera';
import { useDeviceOrientation } from './camera/useDeviceOrientation';
import {
  mapVideoPointToCapturedFrame,
  VideoViewportMetrics,
} from './camera/viewportMapping';
import { CameraControls } from './components/CameraControls';
import { CameraViewfinder } from './components/CameraViewfinder';
import { CompositionOverlay } from './components/CompositionOverlay';
import { PhotoPreviewModal } from './components/PhotoPreviewModal';
import { ScenePickerLanding } from './components/ScenePickerLanding';
import {
  checkForAppUpdate,
  forceHardAppUpdate,
  RemoteVersionInfo,
} from './utils/appUpdater';

type AppScreen = 'picker' | 'camera';

interface CapturedSession {
  frame: CapturedFrame;
  subjectMask: SubjectMaskData | null;
  compositionScore: number;
  editSceneId: SceneId;
  resolvedSceneId: ConcreteSceneId;
  autoDetectedSceneId: ConcreteSceneId;
  autoSceneLabel?: string;
  intensity: number;
  aiRefineEnabled: boolean;
  appliedRefinements: string[];
  lightSource: Point2D | null;
  editedDataUrl: string | null;
  editedBlob: Blob | null;
  usedSubjectMask: boolean;
  isProcessing: boolean;
}

export default function App() {
  const [screen, setScreen] = useState<AppScreen>('picker');
  const [sceneId, setSceneId] = useState<SceneId>('auto');
  const [foodAngleMode, setFoodAngleMode] = useState<FoodAngleMode>('45deg');
  const [aiEnabled, setAiEnabled] = useState(true);
  const [showGrid, setShowGrid] = useState(true);
  const [liveMoodEnabled, setLiveMoodEnabled] = useState(true);
  const [aiStatus, setAiStatus] = useState<VisionEngineStatus>('idle');
  const [guidance, setGuidance] = useState<CompositionGuidance | null>(null);
  const [videoMetrics, setVideoMetrics] = useState<VideoViewportMetrics | null>(null);
  const [isCapturing, setIsCapturing] = useState(false);
  const [availableUpdate, setAvailableUpdate] = useState<RemoteVersionInfo | null>(null);
  const [isUpdating, setIsUpdating] = useState(false);

  const [captured, setCaptured] = useState<CapturedSession | null>(null);
  const [showPreviewModal, setShowPreviewModal] = useState(false);

  const smoothingRef = useRef(createSmoothingState());
  const autoSceneTrackerRef = useRef(createAutoSceneTracker());
  const lockedLightRef = useRef<LockedLightTrackerState | null>(null);
  const pendingLightTapRef = useRef<Point2D | null>(null);
  const wasAlignedRef = useRef(false);
  const camera = useCamera();
  const orientation = useDeviceOrientation();
  const orientationRef = useRef(orientation.reading);
  orientationRef.current = orientation.reading;

  // Automatically check /version.json on load and when returning to the app tab
  useEffect(() => {
    let active = true;
    const runCheck = async () => {
      const res = await checkForAppUpdate();
      if (active && res.hasUpdate && res.remote) {
        setAvailableUpdate(res.remote);
      }
    };
    void runCheck();

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void runCheck();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  // 1-tap hard update: unregisters sticky PWA Service Worker, clears app cache, reloads newest deploy
  const handleTriggerUpdate = useCallback(async () => {
    if (isUpdating) return;
    setIsUpdating(true);
    await forceHardAppUpdate();
  }, [isUpdating]);

  // Start camera & request iOS DeviceOrientation permission directly inside user click gesture
  const handleStartCamera = useCallback(async () => {
    void orientation.requestPermission();
    setScreen('camera');
    // Wait a tick for <video> element to mount
    setTimeout(async () => {
      const ok = await camera.startCamera('environment');
      if (!ok) {
        setScreen('picker');
        return;
      }
      setAiStatus('loading');
      try {
        await sharedVisionEngine.init();
        setAiStatus('ready');
      } catch {
        setAiStatus('error');
      }
    }, 50);
  }, [camera, orientation]);

  const handleBackToPicker = useCallback(() => {
    camera.stopCamera();
    lockedLightRef.current = null;
    pendingLightTapRef.current = null;
    setGuidance(null);
    setScreen('picker');
  }, [camera]);

  // Reset smoothing, auto-scene tracker & pinned light lock when scene changes
  const handleSelectScene = useCallback((next: SceneId) => {
    setSceneId(next);
    smoothingRef.current = createSmoothingState();
    autoSceneTrackerRef.current = createAutoSceneTracker();
    lockedLightRef.current = null;
    pendingLightTapRef.current = null;
    wasAlignedRef.current = false;
  }, []);

  // User taps on live viewfinder to pin/lock a light source for AI tracking & guidance
  const handleLockLightSource = useCallback(
    (videoPoint: Point2D) => {
      pendingLightTapRef.current = videoPoint;
      const video = camera.videoRef.current;
      if (video && video.readyState >= 2 && video.videoWidth > 0) {
        const vw = video.videoWidth;
        const vh = video.videoHeight;
        const sampleScale = 72 / Math.max(vw, vh);
        const sw = Math.max(24, Math.round(vw * sampleScale));
        const sh = Math.max(24, Math.round(vh * sampleScale));
        const sample = sampleSourcePixels(video, sw, sh);
        if (sample) {
          lockedLightRef.current = initializeLightLockFromPixels(
            sample.data,
            sample.width,
            sample.height,
            videoPoint
          );
          pendingLightTapRef.current = null;
        }
      }
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(12);
      }
    },
    [camera.videoRef]
  );

  const handleUnlockLightSource = useCallback(() => {
    lockedLightRef.current = null;
    pendingLightTapRef.current = null;
  }, []);

  // Real-time AI Composition, Light & Angle Analysis Loop (~10 FPS throttled)
  useEffect(() => {
    if (screen !== 'camera' || !camera.state.isReady || !aiEnabled || showPreviewModal) {
      return;
    }

    let rafId = 0;
    let lastRun = 0;
    const intervalMs = 100; // 10 FPS for smooth battery-friendly iPhone inference

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      if (now - lastRun < intervalMs) return;
      lastRun = now;

      const video = camera.videoRef.current;
      if (!video || video.readyState < 2 || video.videoWidth === 0) return;

      // Capture exact video-to-viewport metrics for pixel-accurate object-cover overlay mapping
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      const cw = video.clientWidth;
      const ch = video.clientHeight;
      if (cw > 0 && ch > 0) {
        const nextMetrics: VideoViewportMetrics = {
          videoWidth: vw,
          videoHeight: vh,
          viewportWidth: cw,
          viewportHeight: ch,
          digitalZoom: camera.state.supportsHardwareZoom ? 1 : camera.state.zoom,
          mirrored: camera.state.facingMode === 'user',
        };
        setVideoMetrics((prev) =>
          prev &&
          prev.videoWidth === nextMetrics.videoWidth &&
          prev.videoHeight === nextMetrics.videoHeight &&
          prev.viewportWidth === nextMetrics.viewportWidth &&
          prev.viewportHeight === nextMetrics.viewportHeight &&
          prev.digitalZoom === nextMetrics.digitalZoom &&
          prev.mirrored === nextMetrics.mirrored
            ? prev
            : nextMetrics
        );
      }

      // Single aspect-matched pixel readback shared by light analysis & locked-light tracker
      const sampleScale = 72 / Math.max(vw, vh);
      const sw = Math.max(24, Math.round(vw * sampleScale));
      const sh = Math.max(24, Math.round(vh * sampleScale));
      const sample = sampleSourcePixels(video, sw, sh);
      const light = sample
        ? analyzeLightFromPixels(sample.data, sample.width, sample.height)
        : {
            brightestPoint: { x: 0.5, y: 0.2 },
            averageLuminance: 0.5,
            peakLuminance: 0.5,
            contrastScore: 0,
            hasStrongLightSource: false,
            gapScore: 0,
          };

      // Update or initialize AI visual lock on user-pinned light source
      if (sample) {
        if (pendingLightTapRef.current) {
          lockedLightRef.current = initializeLightLockFromPixels(
            sample.data,
            sample.width,
            sample.height,
            pendingLightTapRef.current
          );
          pendingLightTapRef.current = null;
        } else if (lockedLightRef.current) {
          lockedLightRef.current = trackLockedLightFromPixels(
            sample.data,
            sample.width,
            sample.height,
            lockedLightRef.current
          );
        }
      }

      const subjects =
        aiStatus === 'ready'
          ? sharedVisionEngine.detectVideoFrame(video, performance.now())
          : [];

      const stabilizedAutoScene =
        sceneId === 'auto'
          ? updateAutoSceneTracker(
              autoSceneTrackerRef.current,
              detectAutoScene({
                subjects,
                light,
                orientation: orientationRef.current,
              })
            )
          : undefined;

      const activeLockedLight = lockedLightRef.current
        ? {
            point: lockedLightRef.current.point,
            confidence: lockedLightRef.current.confidence,
          }
        : null;

      const nextGuidance = computeCompositionGuidance({
        subjects,
        sceneId,
        light,
        currentZoom: camera.state.zoom,
        smoothing: smoothingRef.current,
        foodAngleMode,
        orientation: orientationRef.current,
        autoScene: stabilizedAutoScene,
        lockedLight: activeLockedLight,
      });

      // Subtle tactile feedback when AI composition locks in
      if (nextGuidance.isAligned && !wasAlignedRef.current) {
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          navigator.vibrate(10);
        }
      }
      wasAlignedRef.current = nextGuidance.isAligned;

      setGuidance(nextGuidance);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [
    screen,
    camera.state.isReady,
    camera.state.zoom,
    camera.state.supportsHardwareZoom,
    camera.state.facingMode,
    camera.videoRef,
    aiEnabled,
    aiStatus,
    sceneId,
    foodAngleMode,
    showPreviewModal,
  ]);

  // Run Auto AI Post-Capture Edit whenever captured frame, editSceneId, intensity, lightSource, or AI Refine changes
  const runAutoEdit = useCallback(
    async (
      frame: CapturedFrame,
      targetScene: SceneId,
      resolvedScene: ConcreteSceneId,
      intensity: number,
      mask: SubjectMaskData | null,
      customLightSource?: Point2D | null,
      aiRefineEnabled = true
    ) => {
      setCaptured((prev) => (prev ? { ...prev, isProcessing: true } : prev));
      try {
        const result = await applyAutoSceneEdit({
          sourceCanvas: frame.canvas,
          sceneId: targetScene,
          resolvedSceneId: resolvedScene,
          intensityPercent: intensity,
          subjectMask: mask,
          customLightSource,
          aiRefineEnabled,
        });
        setCaptured((prev) =>
          prev
            ? {
                ...prev,
                resolvedSceneId: result.resolvedSceneId,
                appliedRefinements: result.appliedRefinements,
                lightSource: result.lightSource,
                editedDataUrl: result.editedDataUrl,
                editedBlob: result.editedBlob,
                usedSubjectMask: result.usedSubjectMask,
                isProcessing: false,
              }
            : prev
        );
      } catch (err) {
        console.error('[App] Auto AI Edit error:', err);
        setCaptured((prev) => (prev ? { ...prev, isProcessing: false } : prev));
      }
    },
    []
  );

  // Capture photo -> run AI Subject Segmentation (when needed) -> auto-apply scene edit + AI Refine Poles
  const handleCapture = useCallback(async () => {
    if (isCapturing) return;
    setIsCapturing(true);

    try {
      const frame = camera.captureFrame();
      if (!frame) return;

      const resolvedScene: ConcreteSceneId =
        sceneId === 'auto' ? (guidance?.effectiveSceneId ?? 'portrait') : sceneId;
      const defaultIntensity = SCENE_PRESETS[resolvedScene].defaultIntensity;
      const score = guidance?.score ?? 0;

      // Carry over the user's live-pinned & tracked light source into the captured photo edit
      const pinnedLightForCapture =
        lockedLightRef.current &&
        (resolvedScene === 'light_rays' || resolvedScene === 'silhouette')
          ? mapVideoPointToCapturedFrame(lockedLightRef.current.point, videoMetrics)
          : null;

      // Immediately open preview modal in "Memoles AI Edit..." state
      setCaptured({
        frame,
        subjectMask: null,
        compositionScore: score,
        editSceneId: sceneId,
        resolvedSceneId: resolvedScene,
        autoDetectedSceneId: resolvedScene,
        autoSceneLabel: guidance?.autoScene?.label,
        intensity: defaultIntensity,
        aiRefineEnabled: true,
        appliedRefinements: [],
        lightSource: pinnedLightForCapture,
        editedDataUrl: null,
        editedBlob: null,
        usedSubjectMask: false,
        isProcessing: true,
      });
      setShowPreviewModal(true);

      // Run MediaPipe ImageSegmenter only for portrait/silhouette
      const mask =
        resolvedScene === 'silhouette' || resolvedScene === 'portrait'
          ? await sharedVisionEngine.segmentSubjectMask(frame.canvas)
          : null;

      setCaptured((prev) => (prev ? { ...prev, subjectMask: mask } : prev));
      await runAutoEdit(
        frame,
        sceneId,
        resolvedScene,
        defaultIntensity,
        mask,
        pinnedLightForCapture,
        true
      );
    } finally {
      setIsCapturing(false);
    }
  }, [
    camera,
    guidance?.autoScene?.label,
    guidance?.effectiveSceneId,
    guidance?.score,
    isCapturing,
    runAutoEdit,
    sceneId,
    videoMetrics,
  ]);

  const handleChangePreviewScene = useCallback(
    async (nextScene: SceneId) => {
      if (!captured) return;
      const nextResolved: ConcreteSceneId =
        nextScene === 'auto' ? captured.autoDetectedSceneId : nextScene;
      const nextIntensity = SCENE_PRESETS[nextResolved].defaultIntensity;
      setCaptured((prev) =>
        prev
          ? {
              ...prev,
              editSceneId: nextScene,
              resolvedSceneId: nextResolved,
              intensity: nextIntensity,
              isProcessing: true,
            }
          : prev
      );

      let mask = captured.subjectMask;
      if (!mask && (nextResolved === 'silhouette' || nextResolved === 'portrait')) {
        mask = await sharedVisionEngine.segmentSubjectMask(captured.frame.canvas);
        setCaptured((prev) => (prev ? { ...prev, subjectMask: mask } : prev));
      }

      await runAutoEdit(
        captured.frame,
        nextScene,
        nextResolved,
        nextIntensity,
        mask,
        captured.lightSource,
        captured.aiRefineEnabled
      );
    },
    [captured, runAutoEdit]
  );

  const handleChangeIntensity = useCallback(
    (nextIntensity: number) => {
      if (!captured) return;
      setCaptured((prev) => (prev ? { ...prev, intensity: nextIntensity } : prev));
      void runAutoEdit(
        captured.frame,
        captured.editSceneId,
        captured.resolvedSceneId,
        nextIntensity,
        captured.subjectMask,
        captured.lightSource,
        captured.aiRefineEnabled
      );
    },
    [captured, runAutoEdit]
  );

  const handleChangeLightSource = useCallback(
    (nextPoint: Point2D) => {
      if (!captured) return;
      setCaptured((prev) => (prev ? { ...prev, lightSource: nextPoint } : prev));
      void runAutoEdit(
        captured.frame,
        captured.editSceneId,
        captured.resolvedSceneId,
        captured.intensity,
        captured.subjectMask,
        nextPoint,
        captured.aiRefineEnabled
      );
    },
    [captured, runAutoEdit]
  );

  const handleToggleAiRefine = useCallback(() => {
    if (!captured) return;
    const nextRefine = !captured.aiRefineEnabled;
    setCaptured((prev) => (prev ? { ...prev, aiRefineEnabled: nextRefine } : prev));
    void runAutoEdit(
      captured.frame,
      captured.editSceneId,
      captured.resolvedSceneId,
      captured.intensity,
      captured.subjectMask,
      captured.lightSource,
      nextRefine
    );
  }, [captured, runAutoEdit]);

  if (screen === 'picker') {
    return (
      <ScenePickerLanding
        selectedScene={sceneId}
        onSelectScene={handleSelectScene}
        onStartCamera={handleStartCamera}
        isStarting={camera.state.isStarting}
        cameraError={camera.state.error}
        availableUpdate={availableUpdate}
        isUpdating={isUpdating}
        onTriggerUpdate={() => void handleTriggerUpdate()}
      />
    );
  }

  const liveViewfinderSceneId: SceneId =
    sceneId === 'auto' ? (guidance?.effectiveSceneId ?? 'auto') : sceneId;

  return (
    <main className="relative h-full w-full overflow-hidden bg-black select-none">
      <CameraViewfinder
        videoRef={camera.videoRef}
        sceneId={liveViewfinderSceneId}
        zoom={camera.state.zoom}
        supportsHardwareZoom={camera.state.supportsHardwareZoom}
        facingMode={camera.state.facingMode}
        liveMoodEnabled={liveMoodEnabled}
      />

      <CompositionOverlay
        guidance={guidance}
        sceneId={sceneId}
        aiEnabled={aiEnabled}
        showGrid={showGrid}
        aiStatus={aiStatus}
        onApplyZoom={(z) => void camera.setZoom(z)}
        foodAngleMode={foodAngleMode}
        onChangeFoodAngleMode={setFoodAngleMode}
        orientationPermission={orientation.permission}
        onRequestOrientation={() => void orientation.requestPermission()}
        videoMetrics={videoMetrics}
        onLockLightSource={handleLockLightSource}
        onUnlockLightSource={handleUnlockLightSource}
      />

      <CameraControls
        sceneId={sceneId}
        onSelectScene={handleSelectScene}
        zoom={camera.state.zoom}
        maxZoom={camera.state.maxZoom}
        onSelectZoom={(z) => void camera.setZoom(z)}
        aiEnabled={aiEnabled}
        onToggleAi={() => setAiEnabled((v) => !v)}
        showGrid={showGrid}
        onToggleGrid={() => setShowGrid((v) => !v)}
        liveMoodEnabled={liveMoodEnabled}
        onToggleLiveMood={() => setLiveMoodEnabled((v) => !v)}
        isAligned={guidance?.isAligned ?? false}
        isCapturing={isCapturing}
        onCapture={() => void handleCapture()}
        onFlipCamera={() => {
          lockedLightRef.current = null;
          pendingLightTapRef.current = null;
          void camera.toggleFacingMode();
        }}
        onBackToPicker={handleBackToPicker}
        lastPhotoUrl={captured?.editedDataUrl ?? captured?.frame.originalDataUrl ?? null}
        onOpenLastPhoto={() => {
          if (captured) setShowPreviewModal(true);
        }}
        availableUpdate={availableUpdate}
        isUpdating={isUpdating}
        onTriggerUpdate={() => void handleTriggerUpdate()}
      />

      {showPreviewModal && captured && (
        <PhotoPreviewModal
          originalDataUrl={captured.frame.originalDataUrl}
          editedDataUrl={captured.editedDataUrl}
          editedBlob={captured.editedBlob}
          sceneId={captured.editSceneId}
          resolvedSceneId={captured.resolvedSceneId}
          autoSceneLabel={captured.autoSceneLabel}
          intensity={captured.intensity}
          aiRefineEnabled={captured.aiRefineEnabled}
          appliedRefinements={captured.appliedRefinements}
          compositionScore={captured.compositionScore}
          isProcessing={captured.isProcessing}
          usedSubjectMask={captured.usedSubjectMask}
          lightSource={captured.lightSource}
          onChangeLightSource={handleChangeLightSource}
          onChangeScene={handleChangePreviewScene}
          onChangeIntensity={handleChangeIntensity}
          onToggleAiRefine={handleToggleAiRefine}
          onRetake={() => setShowPreviewModal(false)}
        />
      )}
    </main>
  );
}
