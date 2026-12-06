import { NormalizedBox } from '../ai/compositionEngine';
import { Point2D } from '../ai/lightAnalyzer';

export interface VideoViewportMetrics {
  videoWidth: number;
  videoHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  digitalZoom: number;
  mirrored: boolean;
}

/**
 * Maps a normalized coordinate (0..1) from raw video frames into the exact
 * normalized viewport coordinate (0..1) rendered by an `object-cover` <video>
 * with optional center-origin digital zoom and horizontal mirroring.
 */
export function mapVideoPointToViewport(
  point: Point2D,
  metrics: VideoViewportMetrics | null
): Point2D {
  if (
    !metrics ||
    metrics.videoWidth <= 0 ||
    metrics.videoHeight <= 0 ||
    metrics.viewportWidth <= 0 ||
    metrics.viewportHeight <= 0
  ) {
    return point;
  }

  const { videoWidth: vw, videoHeight: vh, viewportWidth: cw, viewportHeight: ch } = metrics;
  const coverScale = Math.max(cw / vw, ch / vh);
  const dispW = vw * coverScale;
  const dispH = vh * coverScale;
  const offsetX = (cw - dispW) / 2;
  const offsetY = (ch - dispH) / 2;

  const px0 = offsetX + point.x * dispW;
  const py0 = offsetY + point.y * dispH;

  const zoom = Math.max(1, metrics.digitalZoom);
  const mirrorX = metrics.mirrored ? -1 : 1;

  const px = cw / 2 + (px0 - cw / 2) * zoom * mirrorX;
  const py = ch / 2 + (py0 - ch / 2) * zoom;

  return {
    x: px / cw,
    y: py / ch,
  };
}

/**
 * Maps a normalized bounding box (0..1) from raw video coordinates into
 * viewport-normalized coordinates.
 */
export function mapVideoBoxToViewport(
  box: NormalizedBox,
  metrics: VideoViewportMetrics | null
): NormalizedBox {
  if (!metrics) return box;

  const tl = mapVideoPointToViewport({ x: box.x, y: box.y }, metrics);
  const br = mapVideoPointToViewport(
    { x: box.x + box.width, y: box.y + box.height },
    metrics
  );

  const minX = Math.min(tl.x, br.x);
  const maxX = Math.max(tl.x, br.x);
  const minY = Math.min(tl.y, br.y);
  const maxY = Math.max(tl.y, br.y);

  return {
    x: minX,
    y: minY,
    width: Math.max(0, maxX - minX),
    height: Math.max(0, maxY - minY),
  };
}

/**
 * Exact inverse of mapVideoPointToViewport: maps a normalized viewport tap (0..1)
 * back into raw video frame normalized coordinates (0..1).
 */
export function mapViewportPointToVideo(
  viewportPoint: Point2D,
  metrics: VideoViewportMetrics | null
): Point2D {
  if (
    !metrics ||
    metrics.videoWidth <= 0 ||
    metrics.videoHeight <= 0 ||
    metrics.viewportWidth <= 0 ||
    metrics.viewportHeight <= 0
  ) {
    return {
      x: Math.min(0.98, Math.max(0.02, viewportPoint.x)),
      y: Math.min(0.98, Math.max(0.02, viewportPoint.y)),
    };
  }

  const { videoWidth: vw, videoHeight: vh, viewportWidth: cw, viewportHeight: ch } = metrics;
  const coverScale = Math.max(cw / vw, ch / vh);
  const dispW = vw * coverScale;
  const dispH = vh * coverScale;
  const offsetX = (cw - dispW) / 2;
  const offsetY = (ch - dispH) / 2;

  const zoom = Math.max(1, metrics.digitalZoom);
  const mirrorX = metrics.mirrored ? -1 : 1;

  const px = viewportPoint.x * cw;
  const py = viewportPoint.y * ch;

  const px0 = cw / 2 + (px - cw / 2) / (zoom * mirrorX);
  const py0 = ch / 2 + (py - ch / 2) / zoom;

  const vx = (px0 - offsetX) / dispW;
  const vy = (py0 - offsetY) / dispH;

  return {
    x: Math.min(0.98, Math.max(0.02, vx)),
    y: Math.min(0.98, Math.max(0.02, vy)),
  };
}

/**
 * Maps a raw video normalized coordinate (0..1) into the captured canvas coordinate space
 * (accounting for digital zoom crop and front-camera horizontal mirror done in captureFrame).
 */
export function mapVideoPointToCapturedFrame(
  videoPoint: Point2D,
  metrics: VideoViewportMetrics | null
): Point2D {
  if (!metrics) {
    return {
      x: Math.min(0.96, Math.max(0.04, videoPoint.x)),
      y: Math.min(0.96, Math.max(0.04, videoPoint.y)),
    };
  }

  const zoom = Math.max(1, metrics.digitalZoom);
  const cropStart = (1 - 1 / zoom) / 2;
  let cx = (videoPoint.x - cropStart) * zoom;
  const cy = (videoPoint.y - cropStart) * zoom;
  if (metrics.mirrored) {
    cx = 1 - cx;
  }

  return {
    x: Math.min(0.96, Math.max(0.04, cx)),
    y: Math.min(0.96, Math.max(0.04, cy)),
  };
}
