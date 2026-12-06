import React, { useEffect, useRef, useState } from 'react';
import {
  Sparkles,
  SunMedium,
  ZoomIn,
  ZoomOut,
  CheckCircle2,
  Compass,
  Wand2,
  Lock,
  Unlock,
} from 'lucide-react';
import { CompositionGuidance, FoodAngleMode } from '../ai/compositionEngine';
import { Point2D } from '../ai/lightAnalyzer';
import { SCENE_PRESETS, SceneId } from '../ai/scenePresets';
import { OrientationPermissionState } from '../camera/useDeviceOrientation';
import {
  mapVideoBoxToViewport,
  mapVideoPointToViewport,
  mapViewportPointToVideo,
  VideoViewportMetrics,
} from '../camera/viewportMapping';

interface CompositionOverlayProps {
  guidance: CompositionGuidance | null;
  sceneId: SceneId;
  aiEnabled: boolean;
  showGrid: boolean;
  aiStatus: 'idle' | 'loading' | 'ready' | 'error';
  onApplyZoom: (zoom: number) => void;
  foodAngleMode: FoodAngleMode;
  onChangeFoodAngleMode: (mode: FoodAngleMode) => void;
  orientationPermission: OrientationPermissionState;
  onRequestOrientation: () => void;
  videoMetrics: VideoViewportMetrics | null;
  onLockLightSource?: (videoPoint: Point2D) => void;
  onUnlockLightSource?: () => void;
}

const FOOD_ANGLE_OPTIONS: { id: FoodAngleMode; label: string }[] = [
  { id: '45deg', label: '45° Classic' },
  { id: 'flatlay', label: 'Flat-Lay 90°' },
  { id: 'hero', label: 'Hero 0°' },
];

function clamp01(v: number): number {
  return Math.max(0.02, Math.min(0.98, v));
}

export const CompositionOverlay: React.FC<CompositionOverlayProps> = ({
  guidance,
  sceneId,
  aiEnabled,
  showGrid,
  aiStatus,
  onApplyZoom,
  foodAngleMode,
  onChangeFoodAngleMode,
  orientationPermission,
  onRequestOrientation,
  videoMetrics,
  onLockLightSource,
  onUnlockLightSource,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 390, height: 844 });
  const [tapRipple, setTapRipple] = useState<{ x: number; y: number; id: number } | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setSize({ width: rect.width, height: rect.height });
      }
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const preset = SCENE_PRESETS[sceneId];
  const effectiveSceneId =
    guidance?.effectiveSceneId ?? (sceneId === 'auto' ? 'portrait' : sceneId);
  const angle = guidance?.angleGuidance;

  // Map raw video normalized coords into exact object-cover viewport coords
  const mappedLight = guidance?.lightPoint
    ? mapVideoPointToViewport(guidance.lightPoint, videoMetrics)
    : null;
  const mappedLightTarget = guidance?.lightTargetPoint
    ? mapVideoPointToViewport(guidance.lightTargetPoint, videoMetrics)
    : null;
  const mappedAnchor = guidance?.hasSubject
    ? mapVideoPointToViewport(guidance.subjectAnchor, videoMetrics)
    : null;
  const mappedTarget = guidance?.hasSubject
    ? mapVideoPointToViewport(guidance.targetPoint, videoMetrics)
    : null;
  const mappedBox = guidance?.subjectBox
    ? mapVideoBoxToViewport(guidance.subjectBox, videoMetrics)
    : null;
  const mappedFaceBoxes =
    guidance?.faceBoxes && guidance.faceBoxes.length >= 2 && effectiveSceneId === 'portrait'
      ? guidance.faceBoxes.map((fb) => ({
          raw: fb,
          mapped: mapVideoBoxToViewport(fb, videoMetrics),
          isEdgeClipped: fb.x < 0.05 || fb.x + fb.width > 0.95 || fb.y < 0.04,
        }))
      : null;

  // Real pixel positions for crisp, undistorted SVG vectors
  const w = size.width;
  const h = size.height;

  // Flat-lay dual-crosshair pixel offset (clamped to ±48px around center)
  const flatOffsetX = angle ? Math.max(-48, Math.min(48, angle.currentGamma * 1.6)) : 0;
  const flatOffsetY = angle ? Math.max(-48, Math.min(48, angle.currentBeta * 1.6)) : 0;

  // Vertical pitch meter position (0° at bottom, 120° at top to support upward Low-Angle / Canopy shots)
  const maxGaugeBeta = angle && angle.targetBeta > 90 ? 120 : 95;
  const pitchPercent = angle
    ? Math.max(0, Math.min(100, (angle.currentBeta / maxGaugeBeta) * 100))
    : 50;
  const targetPitchPercent = angle
    ? Math.max(0, Math.min(100, (angle.targetBeta / maxGaugeBeta) * 100))
    : 50;

  // Compute subtle live volumetric ray preview fan lines from detected sun lock point
  const previewRays: { x2: number; y2: number; opacity: number }[] = [];
  if (aiEnabled && effectiveSceneId === 'light_rays' && mappedLight && guidance) {
    const ox = clamp01(mappedLight.x) * w;
    const oy = clamp01(mappedLight.y) * h;
    // Direct fan toward opposite lower area (natural diagonal god-ray direction)
    const targetX = mappedLight.x >= 0.5 ? w * 0.22 : w * 0.78;
    const targetY = h * 0.78;
    const baseAngle = Math.atan2(targetY - oy, targetX - ox);
    const fanAngles = [-0.32, -0.16, 0, 0.16, 0.32];
    const len = Math.min(w, h) * 0.78;
    for (let i = 0; i < fanAngles.length; i++) {
      const a = baseAngle + fanAngles[i];
      previewRays.push({
        x2: ox + Math.cos(a) * len,
        y2: oy + Math.sin(a) * len,
        opacity: i === 2 ? 0.32 : i === 1 || i === 3 ? 0.22 : 0.13,
      });
    }
  }

  // Guiding vector endpoints (either subject->target OR canopy light->lightTarget)
  const guideFrom =
    mappedAnchor && mappedTarget && guidance && !guidance.isAligned
      ? { x: mappedAnchor.x * w, y: mappedAnchor.y * h }
      : !guidance?.hasSubject &&
          effectiveSceneId === 'light_rays' &&
          mappedLight &&
          mappedLightTarget &&
          guidance &&
          !guidance.isAligned
        ? { x: clamp01(mappedLight.x) * w, y: clamp01(mappedLight.y) * h }
        : null;

  const guideTo =
    mappedAnchor && mappedTarget && guidance && !guidance.isAligned
      ? { x: mappedTarget.x * w, y: mappedTarget.y * h }
      : !guidance?.hasSubject &&
          effectiveSceneId === 'light_rays' &&
          mappedLight &&
          mappedLightTarget &&
          guidance &&
          !guidance.isAligned
        ? { x: clamp01(mappedLightTarget.x) * w, y: clamp01(mappedLightTarget.y) * h }
        : null;

  const guideDistPx =
    guideFrom && guideTo ? Math.hypot(guideTo.x - guideFrom.x, guideTo.y - guideFrom.y) : 0;

  const scoreBadgeClass = !guidance
    ? 'bg-white/15 text-zinc-200'
    : guidance.isAligned || guidance.score >= 82
      ? 'bg-emerald-400 text-zinc-950'
      : guidance.score >= 55
        ? 'bg-amber-400 text-zinc-950'
        : 'bg-white/15 text-zinc-200';

  const canTapLockLight =
    Boolean(onLockLightSource) &&
    (effectiveSceneId === 'light_rays' || effectiveSceneId === 'silhouette');

  const handleViewfinderTap = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!canTapLockLight || !onLockLightSource || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;
    if (nx < 0 || nx > 1 || ny < 0 || ny > 1) return;

    const rippleId = Date.now();
    setTapRipple({ x: nx * 100, y: ny * 100, id: rippleId });
    setTimeout(() => {
      setTapRipple((prev) => (prev && prev.id === rippleId ? null : prev));
    }, 650);

    const videoPoint = mapViewportPointToVideo({ x: nx, y: ny }, videoMetrics);
    onLockLightSource(videoPoint);
  };

  return (
    <div ref={containerRef} className="pointer-events-none absolute inset-0 overflow-hidden">
      {/* Tap-to-Lock Light Source Layer (sits behind top/bottom controls so buttons stay unobstructed) */}
      {canTapLockLight && (
        <div
          onClick={handleViewfinderTap}
          role="button"
          tabIndex={-1}
          aria-label="Ketuk untuk mengunci sumber cahaya"
          className="pointer-events-auto absolute inset-0 z-0 cursor-crosshair"
        />
      )}

      {/* Brief Ripple Feedback at Tap Point */}
      {tapRipple && (
        <div
          key={tapRipple.id}
          className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
          style={{ left: `${tapRipple.x}%`, top: `${tapRipple.y}%` }}
        >
          <span className="block h-14 w-14 animate-ping rounded-full border-2 border-amber-300/80" />
        </div>
      )}

      {/* Subtle Emerald Viewfinder Lock Frame when AI Composition is Aligned */}
      {aiEnabled && guidance?.isAligned && (
        <div className="pointer-events-none absolute inset-2.5 rounded-3xl border border-emerald-400/45 shadow-[inset_0_0_24px_rgba(52,211,153,0.18)] transition-opacity duration-200" />
      )}

      {/* Rule of Thirds Grid */}
      {showGrid && (
        <svg className="absolute inset-0 h-full w-full" viewBox={`0 0 ${w} ${h}`}>
          <line x1={w / 3} y1={0} x2={w / 3} y2={h} stroke="rgba(255,255,255,0.18)" strokeWidth="1" />
          <line x1={(w * 2) / 3} y1={0} x2={(w * 2) / 3} y2={h} stroke="rgba(255,255,255,0.18)" strokeWidth="1" />
          <line x1={0} y1={h / 3} x2={w} y2={h / 3} stroke="rgba(255,255,255,0.18)" strokeWidth="1" />
          <line x1={0} y1={(h * 2) / 3} x2={w} y2={(h * 2) / 3} stroke="rgba(255,255,255,0.18)" strokeWidth="1" />
        </svg>
      )}

      {/* Crisp Pixel-Accurate Vector Layer (Live Ray Preview, Guiding Arrow, Subject AF Brackets, Horizon) */}
      {aiEnabled && guidance && (
        <svg className="absolute inset-0 h-full w-full" viewBox={`0 0 ${w} ${h}`}>
          <defs>
            <marker
              id="pura-arrow"
              markerWidth="8"
              markerHeight="8"
              refX="6"
              refY="4"
              orient="auto"
            >
              <path d="M1,1 L7,4 L1,7 Z" fill="#fbbf24" />
            </marker>
            {mappedLight && (
              <linearGradient
                id="pura-ray-grad"
                gradientUnits="userSpaceOnUse"
                x1={clamp01(mappedLight.x) * w}
                y1={clamp01(mappedLight.y) * h}
                x2={(mappedLight.x >= 0.5 ? 0.2 : 0.8) * w}
                y2={0.8 * h}
              >
                <stop offset="0%" stopColor="#fde68a" stopOpacity="0.85" />
                <stop offset="55%" stopColor="#fbbf24" stopOpacity="0.25" />
                <stop offset="100%" stopColor="#fbbf24" stopOpacity="0" />
              </linearGradient>
            )}
          </defs>

          {/* Subtle Live Volumetric Ray Direction Preview (Light Rays mode or Auto detected Light Rays) */}
          {effectiveSceneId === 'light_rays' && mappedLight && previewRays.length > 0 && (
            <g>
              {previewRays.map((ray, idx) => (
                <line
                  key={idx}
                  x1={clamp01(mappedLight.x) * w}
                  y1={clamp01(mappedLight.y) * h}
                  x2={ray.x2}
                  y2={ray.y2}
                  stroke="url(#pura-ray-grad)"
                  strokeWidth={idx === 2 ? 2.2 : 1.3}
                  strokeDasharray="6 6"
                  opacity={ray.opacity}
                />
              ))}
            </g>
          )}

          {/* Crisp Guiding Arrow with Arrowhead */}
          {guideFrom && guideTo && guideDistPx > 26 && (
            <line
              x1={guideFrom.x}
              y1={guideFrom.y}
              x2={guideTo.x}
              y2={guideTo.y}
              stroke="#fbbf24"
              strokeWidth="2"
              strokeDasharray="6 4"
              markerEnd="url(#pura-arrow)"
              opacity="0.9"
            />
          )}

          {/* Multi-Face Portrait AF Corner Brackets (one per face + subtle group guide) */}
          {mappedFaceBoxes ? (
            <g>
              {/* Subtle Group Framing Outline */}
              {mappedBox && mappedBox.width > 0.03 && mappedBox.height > 0.03 && (
                <rect
                  x={mappedBox.x * w}
                  y={mappedBox.y * h}
                  width={mappedBox.width * w}
                  height={mappedBox.height * h}
                  rx="10"
                  fill="none"
                  stroke={
                    guidance.hasEdgeClippedFace
                      ? 'rgba(251, 191, 36, 0.45)'
                      : guidance.isAligned
                        ? 'rgba(52, 211, 153, 0.4)'
                        : 'rgba(255, 255, 255, 0.25)'
                  }
                  strokeWidth="1.2"
                  strokeDasharray="5 5"
                />
              )}

              {/* Individual Face AF Brackets */}
              {mappedFaceBoxes.map((face, idx) => {
                const bx = face.mapped.x * w;
                const by = face.mapped.y * h;
                const bw = face.mapped.width * w;
                const bh = face.mapped.height * h;
                if (bw < 12 || bh < 12) return null;
                const corner = Math.max(8, Math.min(18, Math.min(bw, bh) * 0.26));
                const color = face.isEdgeClipped
                  ? '#fbbf24'
                  : guidance.isAligned
                    ? '#34d399'
                    : 'rgba(255,255,255,0.88)';
                return (
                  <g key={idx} stroke={color} strokeWidth="2.2" fill="none" strokeLinecap="round">
                    <path d={`M ${bx} ${by + corner} L ${bx} ${by} L ${bx + corner} ${by}`} />
                    <path d={`M ${bx + bw - corner} ${by} L ${bx + bw} ${by} L ${bx + bw} ${by + corner}`} />
                    <path d={`M ${bx} ${by + bh - corner} L ${bx} ${by + bh} L ${bx + corner} ${by + bh}`} />
                    <path d={`M ${bx + bw - corner} ${by + bh} L ${bx + bw} ${by + bh} L ${bx + bw} ${by + bh - corner}`} />
                  </g>
                );
              })}
            </g>
          ) : (
            /* Single Subject Pro Camera Corner-Bracket AF Box */
            mappedBox &&
            mappedBox.width > 0.03 &&
            mappedBox.height > 0.03 &&
            (() => {
              const bx = mappedBox.x * w;
              const by = mappedBox.y * h;
              const bw = mappedBox.width * w;
              const bh = mappedBox.height * h;
              const corner = Math.max(12, Math.min(24, Math.min(bw, bh) * 0.22));
              const color = guidance.isAligned ? '#34d399' : 'rgba(255,255,255,0.75)';
              return (
                <g stroke={color} strokeWidth="2" fill="none" strokeLinecap="round">
                  <path d={`M ${bx} ${by + corner} L ${bx} ${by} L ${bx + corner} ${by}`} />
                  <path d={`M ${bx + bw - corner} ${by} L ${bx + bw} ${by} L ${bx + bw} ${by + corner}`} />
                  <path d={`M ${bx} ${by + bh - corner} L ${bx} ${by + bh} L ${bx + corner} ${by + bh}`} />
                  <path d={`M ${bx + bw - corner} ${by + bh} L ${bx + bw} ${by + bh} L ${bx + bw} ${by + bh - corner}`} />
                </g>
              );
            })()
          )}

          {/* Flat-Lay Dual-Crosshair Bubble Level (Food or Auto Flat-Lay) */}
          {angle && angle.mode === 'flatlay' && (
            <g>
              <line
                x1={w / 2 - 18}
                y1={h / 2}
                x2={w / 2 + 18}
                y2={h / 2}
                stroke={angle.isAngleAligned ? '#34d399' : 'rgba(255,255,255,0.85)'}
                strokeWidth="2"
              />
              <line
                x1={w / 2}
                y1={h / 2 - 18}
                x2={w / 2}
                y2={h / 2 + 18}
                stroke={angle.isAngleAligned ? '#34d399' : 'rgba(255,255,255,0.85)'}
                strokeWidth="2"
              />
              {!angle.isAngleAligned && (
                <g transform={`translate(${flatOffsetX}, ${flatOffsetY})`}>
                  <line x1={w / 2 - 14} y1={h / 2} x2={w / 2 + 14} y2={h / 2} stroke="#fbbf24" strokeWidth="2" />
                  <line x1={w / 2} y1={h / 2 - 14} x2={w / 2} y2={h / 2 + 14} stroke="#fbbf24" strokeWidth="2" />
                </g>
              )}
            </g>
          )}

          {/* Horizon Roll Level Bar (Food & Auto modes) */}
          {angle && angle.mode !== 'flatlay' && (
            <g transform={`rotate(${-Math.max(-25, Math.min(25, angle.currentGamma))}, ${w / 2}, ${h / 2})`}>
              <line
                x1={w / 2 - 44}
                y1={h / 2}
                x2={w / 2 + 44}
                y2={h / 2}
                stroke={angle.isRollLevel ? 'rgba(52, 211, 153, 0.7)' : 'rgba(251, 191, 36, 0.85)'}
                strokeWidth="1.6"
                strokeDasharray={angle.isRollLevel ? undefined : '5 4'}
              />
            </g>
          )}
        </svg>
      )}

      {/* Perfectly Circular HTML Reticles (ZERO aspect-ratio oval distortion!) */}
      {aiEnabled && guidance && (
        <>
          {/* Sun / Brightest Light Source Lock Marker */}
          {mappedLight && (
            <div
              className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 transition-all duration-75 ease-out"
              style={{
                left: `${clamp01(mappedLight.x) * 100}%`,
                top: `${clamp01(mappedLight.y) * 100}%`,
              }}
            >
              <div
                className={`relative flex h-12 w-12 items-center justify-center rounded-full border-2 shadow-lg ${
                  guidance.isLightLocked
                    ? guidance.isAligned && !guidance.hasSubject
                      ? 'border-emerald-400 bg-emerald-400/20 shadow-emerald-400/40'
                      : 'border-amber-300 bg-amber-400/25 shadow-amber-400/45'
                    : guidance.isAligned && !guidance.hasSubject
                      ? 'border-emerald-400 bg-emerald-400/15 shadow-emerald-400/30'
                      : 'border-amber-400/85 bg-amber-400/15 shadow-amber-400/25'
                }`}
              >
                {!guidance.isLightLocked && (
                  <span className="absolute inset-0 animate-ping rounded-full border border-amber-300/40" />
                )}
                <SunMedium
                  className={`h-4 w-4 ${
                    guidance.isAligned && !guidance.hasSubject ? 'text-emerald-300' : 'text-amber-200'
                  }`}
                />
                {guidance.isLightLocked && (
                  <span className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-amber-400 text-zinc-950 shadow">
                    <Lock className="h-2.5 w-2.5 stroke-[2.8]" />
                  </span>
                )}
              </div>
              <span
                className={`mt-1 block text-center text-[9px] font-bold tracking-wider uppercase drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)] ${
                  guidance.isLightLocked ? 'text-amber-300' : 'text-amber-200'
                }`}
              >
                {guidance.isLightLocked ? 'Pin Lock' : 'Cahaya'}
              </span>
            </div>
          )}

          {/* Canopy Mode Ideal Sun Target Ring (Light Rays without COCO subject) */}
          {!guidance.hasSubject &&
            effectiveSceneId === 'light_rays' &&
            mappedLightTarget &&
            !guidance.isAligned && (
              <div
                className="pointer-events-none absolute flex h-10 w-10 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-dashed border-white/70 bg-white/5"
                style={{
                  left: `${clamp01(mappedLightTarget.x) * 100}%`,
                  top: `${clamp01(mappedLightTarget.y) * 100}%`,
                }}
              >
                <span className="h-1.5 w-1.5 rounded-full bg-white/80" />
              </div>
            )}

          {/* Multi-Face Floating Number Tags (#1, #2, ...) or Single Subject Tag */}
          {mappedFaceBoxes ? (
            mappedFaceBoxes.map((face, idx) => (
              <div
                key={idx}
                className="pointer-events-none absolute -translate-y-full pb-1"
                style={{
                  left: `${Math.max(2, Math.min(90, face.mapped.x * 100))}%`,
                  top: `${Math.max(16, face.mapped.y * 100)}%`,
                }}
              >
                <span
                  className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold backdrop-blur-sm ${
                    face.isEdgeClipped
                      ? 'bg-amber-400/90 text-zinc-950'
                      : guidance.isAligned
                        ? 'bg-emerald-500/85 text-zinc-950'
                        : 'bg-black/70 text-white ring-1 ring-white/20'
                  }`}
                >
                  #{idx + 1}
                </span>
              </div>
            ))
          ) : (
            mappedBox &&
            guidance.subjectLabel && (
              <div
                className="pointer-events-none absolute -translate-y-full pb-1"
                style={{
                  left: `${Math.max(2, Math.min(82, mappedBox.x * 100))}%`,
                  top: `${Math.max(18, mappedBox.y * 100)}%`,
                }}
              >
                <span
                  className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold backdrop-blur-sm ${
                    guidance.isAligned
                      ? 'bg-emerald-500/80 text-zinc-950'
                      : 'bg-black/65 text-zinc-100 ring-1 ring-white/15'
                  }`}
                >
                  {guidance.subjectLabel}
                </span>
              </div>
            )
          )}

          {/* Subject Target Reticle (Perfectly Round) */}
          {mappedTarget && (
            <div
              className={`pointer-events-none absolute flex -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 transition-all duration-150 ${
                guidance.isAligned
                  ? 'h-12 w-12 border-emerald-400 bg-emerald-400/20 shadow-[0_0_16px_rgba(52,211,153,0.5)]'
                  : 'h-10 w-10 border-white/90 bg-white/5'
              }`}
              style={{
                left: `${clamp01(mappedTarget.x) * 100}%`,
                top: `${clamp01(mappedTarget.y) * 100}%`,
              }}
            >
              <span
                className={`h-2.5 w-2.5 rounded-full ${
                  guidance.isAligned ? 'bg-emerald-400' : 'bg-white/75'
                }`}
              />
            </div>
          )}

          {/* Subject Anchor Dot (when not aligned) */}
          {mappedAnchor && !guidance.isAligned && (
            <div
              className="pointer-events-none absolute h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-zinc-950 bg-amber-400 shadow"
              style={{
                left: `${clamp01(mappedAnchor.x) * 100}%`,
                top: `${clamp01(mappedAnchor.y) * 100}%`,
              }}
            />
          )}
        </>
      )}

      {/* Right-Side Vertical Pitch Angle Gauge (Food & AI Auto Scene Angle Assist) */}
      {aiEnabled && angle && angle.mode !== 'flatlay' && (
        <div className="absolute right-3 top-1/2 flex -translate-y-1/2 flex-col items-center gap-1.5">
          <span className="rounded-md bg-black/65 px-1.5 py-0.5 text-[10px] font-bold text-zinc-200 backdrop-blur-sm">
            {angle.currentBeta}°
          </span>
          <div className="relative h-36 w-2 rounded-full bg-black/55 ring-1 ring-white/20 backdrop-blur-sm">
            <div
              className="absolute inset-x-0 rounded-full bg-emerald-400/40 ring-1 ring-emerald-400/70"
              style={{
                bottom: `${Math.max(0, Math.min(82, targetPitchPercent - 9))}%`,
                height: '18%',
              }}
            />
            <div
              className={`absolute left-1/2 h-3.5 w-3.5 -translate-x-1/2 translate-y-1/2 rounded-full border-2 border-zinc-950 shadow transition-all duration-100 ${
                angle.isAngleAligned ? 'bg-emerald-400' : 'bg-amber-400'
              }`}
              style={{ bottom: `${pitchPercent}%` }}
            />
          </div>
          <span className="text-[9px] font-semibold text-zinc-300 drop-shadow">
            {angle.targetBeta}°
          </span>
        </div>
      )}

      {/* Top AI Coaching HUD Stack — Strictly Positioned BELOW Top Bar (Zero Overlap!) */}
      <div
        className="pointer-events-auto absolute inset-x-0 z-10 flex flex-col items-center gap-2 px-4"
        style={{ top: 'calc(var(--safe-top) + 54px)' }}
      >
        {/* Auto Scene Detection + Smart Angle Recommendation Badge */}
        {aiEnabled && sceneId === 'auto' && aiStatus === 'ready' && guidance?.autoScene && (
          <div className="flex max-w-[min(94vw,380px)] items-center gap-1.5 rounded-full border border-violet-400/40 bg-zinc-950/75 px-3 py-1 text-[11px] font-semibold text-violet-100 shadow-md backdrop-blur-md">
            <Wand2 className="h-3.5 w-3.5 shrink-0 text-violet-300" />
            <span className="truncate">Auto: {guidance.autoScene.label}</span>
            <span className="text-white/30">•</span>
            <Compass className="h-3 w-3 shrink-0 text-amber-300" />
            <span className="shrink-0 text-amber-200">
              {guidance.autoScene.recommendedAngle.label}
            </span>
          </div>
        )}

        {/* Food Mode Angle Selector */}
        {sceneId === 'food' && (
          <div className="flex items-center gap-1 rounded-full border border-white/15 bg-black/65 p-1 backdrop-blur-md">
            {FOOD_ANGLE_OPTIONS.map((opt) => {
              const active = opt.id === foodAngleMode;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChangeFoodAngleMode(opt.id)}
                  className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                    active
                      ? 'bg-orange-400 text-zinc-950 shadow'
                      : 'text-zinc-200 hover:bg-white/10'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        )}

        {/* iOS Sensor Permission Prompt Pill (in Auto & Food modes) */}
        {(sceneId === 'food' || sceneId === 'auto') && orientationPermission === 'prompt' && (
          <button
            type="button"
            onClick={onRequestOrientation}
            className="flex items-center gap-1.5 rounded-full border border-amber-400/50 bg-amber-400/20 px-3 py-1 text-[11px] font-semibold text-amber-200 backdrop-blur-md active:scale-95"
          >
            <Compass className="h-3.5 w-3.5" />
            Aktifkan Sensor Sudut iPhone
          </button>
        )}

        {aiEnabled && aiStatus === 'loading' && (
          <div className="flex items-center gap-2 rounded-full border border-white/15 bg-black/70 px-3.5 py-1.5 text-xs font-medium text-zinc-200 backdrop-blur-md">
            <span className="h-2 w-2 animate-pulse rounded-full bg-amber-400" />
            Memuat Model AI On-Device...
          </div>
        )}

        {aiEnabled && aiStatus === 'ready' && guidance && (
          <>
            {/* Compact Primary AI Director Pill */}
            <div
              className={`flex max-w-[min(92vw,370px)] items-center gap-2 rounded-2xl border px-3.5 py-2 text-xs font-semibold shadow-lg backdrop-blur-md transition-colors duration-200 ${
                guidance.isAligned
                  ? 'border-emerald-400/65 bg-emerald-950/75 text-emerald-100'
                  : 'border-white/15 bg-zinc-950/75 text-white'
              }`}
            >
              {guidance.isAligned ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
              ) : (
                <Sparkles className="h-3.5 w-3.5 shrink-0 text-amber-400" />
              )}
              <span className="leading-snug">{guidance.instruction}</span>
              {guidance.score > 0 && (
                <span
                  className={`ml-auto shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold tabular-nums ${scoreBadgeClass}`}
                >
                  {guidance.score}
                </span>
              )}
            </div>

            {/* Compact Live AI Telemetry Chips + 1-Tap Zoom Suggestion */}
            <div className="flex max-w-[min(94vw,380px)] flex-wrap items-center justify-center gap-1.5">
              {guidance.hasSubject &&
                guidance.zoomSuggestion.action !== 'ideal' &&
                guidance.zoomSuggestion.recommendedZoom && (
                  <button
                    type="button"
                    onClick={() => onApplyZoom(guidance.zoomSuggestion.recommendedZoom!)}
                    className="flex items-center gap-1 rounded-full border border-amber-400/55 bg-amber-400/20 px-2.5 py-1 text-[10px] font-semibold text-amber-200 backdrop-blur-md active:scale-95"
                  >
                    {guidance.zoomSuggestion.action === 'zoom_in' ? (
                      <ZoomIn className="h-3 w-3" />
                    ) : (
                      <ZoomOut className="h-3 w-3" />
                    )}
                    {guidance.zoomSuggestion.label}
                  </button>
                )}

              {guidance.isLightLocked && onUnlockLightSource && (
                <button
                  type="button"
                  onClick={onUnlockLightSource}
                  className="inline-flex items-center gap-1 rounded-full border border-amber-400/60 bg-amber-400/20 px-2.5 py-0.5 text-[10px] font-semibold text-amber-200 backdrop-blur-md active:scale-95"
                >
                  <Unlock className="h-3 w-3" />
                  Lepas Pin
                </button>
              )}

              {guidance.telemetry?.map((chip) => (
                <span
                  key={chip.label}
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-medium backdrop-blur-md ${
                    chip.status === 'good'
                      ? 'border-emerald-400/35 bg-emerald-950/60 text-emerald-200'
                      : chip.status === 'warn'
                        ? 'border-amber-400/35 bg-amber-950/60 text-amber-200'
                        : 'border-white/10 bg-black/55 text-zinc-300'
                  }`}
                >
                  <span className="text-white/55">{chip.label}</span>
                  <span className="font-semibold">{chip.value}</span>
                </span>
              ))}
            </div>

            {/* Concise Secondary Tip (or Tap-to-Pin Hint in Light Rays mode) */}
            {guidance.secondaryTip ? (
              <div className="flex max-w-[min(90vw,340px)] items-center gap-1.5 rounded-full bg-black/55 px-3 py-1 text-[10px] text-zinc-200 backdrop-blur-md">
                <SunMedium className="h-3 w-3 shrink-0 text-amber-300" />
                <span className="truncate">{guidance.secondaryTip}</span>
              </div>
            ) : canTapLockLight && !guidance.isLightLocked ? (
              <div className="flex max-w-[min(90vw,340px)] items-center gap-1.5 rounded-full bg-black/50 px-3 py-1 text-[10px] text-amber-200/90 backdrop-blur-md">
                <Lock className="h-3 w-3 shrink-0 text-amber-300" />
                <span>Tap titik cahaya di layar untuk pin &amp; lacak otomatis</span>
              </div>
            ) : null}
          </>
        )}

        {!aiEnabled && (
          <div className="rounded-full bg-black/60 px-3 py-1 text-[11px] text-zinc-300 backdrop-blur-md">
            Mode {preset.shortName} • AI Assist Nonaktif
          </div>
        )}
      </div>
    </div>
  );
};
