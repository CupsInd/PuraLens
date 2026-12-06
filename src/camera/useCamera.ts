import { useCallback, useEffect, useRef, useState } from 'react';

export type FacingMode = 'environment' | 'user';

export interface CameraState {
  isReady: boolean;
  isStarting: boolean;
  error: string | null;
  facingMode: FacingMode;
  zoom: number;
  supportsHardwareZoom: boolean;
  maxZoom: number;
}

export interface CapturedFrame {
  canvas: HTMLCanvasElement;
  originalDataUrl: string;
  width: number;
  height: number;
}

export function useCamera() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const trackRef = useRef<MediaStreamTrack | null>(null);

  const [state, setState] = useState<CameraState>({
    isReady: false,
    isStarting: false,
    error: null,
    facingMode: 'environment',
    zoom: 1,
    supportsHardwareZoom: false,
    maxZoom: 3,
  });

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    trackRef.current = null;
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setState((prev) => ({ ...prev, isReady: false, isStarting: false }));
  }, []);

  const startCamera = useCallback(
    async (requestedFacing?: FacingMode) => {
      const targetFacing = requestedFacing ?? state.facingMode;
      stopCamera();
      setState((prev) => ({ ...prev, isStarting: true, error: null, facingMode: targetFacing }));

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setState((prev) => ({
          ...prev,
          isStarting: false,
          error:
            'Browser ini tidak mendukung akses kamera. Pastikan dibuka lewat Safari iPhone dengan alamat HTTPS.',
        }));
        return false;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: targetFacing },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
        });

        streamRef.current = stream;
        const track = stream.getVideoTracks()[0] ?? null;
        trackRef.current = track;

        let supportsHardwareZoom = false;
        let maxZoom = 3;
        if (track && typeof track.getCapabilities === 'function') {
          const caps = track.getCapabilities() as MediaTrackCapabilities & {
            zoom?: { min: number; max: number; step: number };
          };
          if (caps.zoom && caps.zoom.max > 1) {
            supportsHardwareZoom = true;
            maxZoom = Math.min(5, caps.zoom.max);
          }
        }

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          // iOS Safari requires playsInline + muted + explicit play()
          videoRef.current.setAttribute('playsinline', 'true');
          videoRef.current.muted = true;
          await videoRef.current.play();
        }

        setState((prev) => ({
          ...prev,
          isReady: true,
          isStarting: false,
          error: null,
          facingMode: targetFacing,
          zoom: 1,
          supportsHardwareZoom,
          maxZoom,
        }));
        return true;
      } catch (err) {
        const msg =
          err instanceof DOMException && err.name === 'NotAllowedError'
            ? 'Izin kamera ditolak. Buka Pengaturan Safari → Kamera lalu izinkan akses.'
            : 'Gagal membuka kamera. Pastikan tidak sedang dipakai aplikasi lain dan halaman memakai HTTPS.';
        setState((prev) => ({ ...prev, isStarting: false, isReady: false, error: msg }));
        return false;
      }
    },
    [state.facingMode, stopCamera]
  );

  const setZoom = useCallback(
    async (nextZoom: number) => {
      const clamped = Math.min(state.maxZoom, Math.max(1, nextZoom));
      const track = trackRef.current;

      if (track && state.supportsHardwareZoom) {
        try {
          await track.applyConstraints({
            advanced: [{ zoom: clamped } as MediaTrackConstraintSet],
          });
        } catch {
          // Gracefully fall back to digital zoom transform
        }
      }

      setState((prev) => ({ ...prev, zoom: clamped }));
    },
    [state.maxZoom, state.supportsHardwareZoom]
  );

  const toggleFacingMode = useCallback(async () => {
    const next: FacingMode = state.facingMode === 'environment' ? 'user' : 'environment';
    await startCamera(next);
  }, [startCamera, state.facingMode]);

  /**
   * Captures a high-resolution frame from the live video, respecting digital zoom if hardware zoom isn't active.
   */
  const captureFrame = useCallback((): CapturedFrame | null => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) return null;

    const vw = video.videoWidth;
    const vh = video.videoHeight;

    // Limit max edge to 1600px for fast (<1s) on-device AI pixel processing on iPhone
    const maxEdge = 1600;
    const scale = Math.min(1, maxEdge / Math.max(vw, vh));
    const outW = Math.round(vw * scale);
    const outH = Math.round(vh * scale);

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    // If hardware zoom isn't active and zoom > 1, crop center digitally
    const digitalZoom = state.supportsHardwareZoom ? 1 : state.zoom;
    const cropW = vw / digitalZoom;
    const cropH = vh / digitalZoom;
    const cropX = (vw - cropW) / 2;
    const cropY = (vh - cropH) / 2;

    if (state.facingMode === 'user') {
      ctx.translate(outW, 0);
      ctx.scale(-1, 1);
    }

    ctx.drawImage(video, cropX, cropY, cropW, cropH, 0, 0, outW, outH);

    return {
      canvas,
      originalDataUrl: canvas.toDataURL('image/jpeg', 0.92),
      width: outW,
      height: outH,
    };
  }, [state.facingMode, state.supportsHardwareZoom, state.zoom]);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  return {
    videoRef,
    state,
    startCamera,
    stopCamera,
    setZoom,
    toggleFacingMode,
    captureFrame,
  };
}
