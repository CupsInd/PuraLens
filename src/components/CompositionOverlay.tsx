import React from 'react';
import {
  Sparkles,
  SunMedium,
  ZoomIn,
  ZoomOut,
  CheckCircle2,
  Compass,
} from 'lucide-react';
import { CompositionGuidance, FoodAngleMode } from '../ai/compositionEngine';
import { SCENE_PRESETS, SceneId } from '../ai/scenePresets';
import { OrientationPermissionState } from '../camera/useDeviceOrientation';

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
}

const FOOD_ANGLE_OPTIONS: { id: FoodAngleMode; label: string }[] = [
  { id: '45deg', label: '45° Classic' },
  { id: 'flatlay', label: 'Flat-Lay 90°' },
  { id: 'hero', label: 'Hero 0°' },
];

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
}) => {
  const preset = SCENE_PRESETS[sceneId];
  const angle = guidance?.angleGuidance;

  // Flat-lay dual-crosshair offset (clamped to ±12% of screen around center 50,50)
  const flatOffsetX = angle ? Math.max(-12, Math.min(12, angle.currentGamma * 0.4)) : 0;
  const flatOffsetY = angle ? Math.max(-12, Math.min(12, angle.currentBeta * 0.4)) : 0;

  // Vertical pitch meter position (0° at bottom, 90° at top)
  const pitchPercent = angle
    ? Math.max(0, Math.min(100, (angle.currentBeta / 90) * 100))
    : 50;
  const targetPitchPercent = angle
    ? Math.max(0, Math.min(100, (angle.targetBeta / 90) * 100))
    : 50;

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden">
      {/* Rule of Thirds Grid */}
      {showGrid && (
        <svg className="absolute inset-0 h-full w-full" preserveAspectRatio="none">
          <line x1="33.33%" y1="0%" x2="33.33%" y2="100%" stroke="rgba(255,255,255,0.22)" strokeWidth="1" />
          <line x1="66.66%" y1="0%" x2="66.66%" y2="100%" stroke="rgba(255,255,255,0.22)" strokeWidth="1" />
          <line x1="0%" y1="33.33%" x2="100%" y2="33.33%" stroke="rgba(255,255,255,0.22)" strokeWidth="1" />
          <line x1="0%" y1="66.66%" x2="100%" y2="66.66%" stroke="rgba(255,255,255,0.22)" strokeWidth="1" />
        </svg>
      )}

      {/* AI Composition Reticle, Arrow, Light Source & Food Angle HUD */}
      {aiEnabled && guidance && (
        <svg className="absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none">
          {/* Brightest Light Source Indicator for Silhouette & Light Rays */}
          {guidance.lightPoint && (
            <g>
              <circle
                cx={guidance.lightPoint.x * 100}
                cy={guidance.lightPoint.y * 100}
                r="4.2"
                fill="rgba(251, 191, 36, 0.14)"
                stroke="rgba(251, 191, 36, 0.75)"
                strokeWidth="0.4"
                strokeDasharray="1.2 1"
              />
              <circle
                cx={guidance.lightPoint.x * 100}
                cy={guidance.lightPoint.y * 100}
                r="1"
                fill="#fbbf24"
              />
            </g>
          )}

          {/* Food Flat-Lay Dual-Crosshair Bubble Level (Center) */}
          {sceneId === 'food' && angle && angle.mode === 'flatlay' && (
            <g>
              {/* Fixed Center Crosshair (White / Green when aligned) */}
              <line
                x1="46"
                y1="50"
                x2="54"
                y2="50"
                stroke={angle.isAngleAligned ? '#34d399' : 'rgba(255,255,255,0.85)'}
                strokeWidth="0.55"
              />
              <line
                x1="50"
                y1="46"
                x2="50"
                y2="54"
                stroke={angle.isAngleAligned ? '#34d399' : 'rgba(255,255,255,0.85)'}
                strokeWidth="0.55"
              />
              {/* Moving Bubble Crosshair */}
              {!angle.isAngleAligned && (
                <g transform={`translate(${flatOffsetX}, ${flatOffsetY})`}>
                  <line x1="46.5" y1="50" x2="53.5" y2="50" stroke="#fbbf24" strokeWidth="0.55" />
                  <line x1="50" y1="46.5" x2="50" y2="53.5" stroke="#fbbf24" strokeWidth="0.55" />
                </g>
              )}
            </g>
          )}

          {/* Food 45° / Hero Horizon Roll Bar */}
          {sceneId === 'food' && angle && angle.mode !== 'flatlay' && (
            <g transform={`rotate(${-Math.max(-25, Math.min(25, angle.currentGamma))}, 50, 50)`}>
              <line
                x1="38"
                y1="50"
                x2="62"
                y2="50"
                stroke={angle.isRollLevel ? '#34d399' : 'rgba(251, 191, 36, 0.8)'}
                strokeWidth="0.45"
                strokeDasharray={angle.isRollLevel ? undefined : '1.5 1'}
              />
            </g>
          )}

          {/* Subject Bounding Box */}
          {guidance.hasSubject && guidance.subjectBox && (
            <rect
              x={guidance.subjectBox.x * 100}
              y={guidance.subjectBox.y * 100}
              width={guidance.subjectBox.width * 100}
              height={guidance.subjectBox.height * 100}
              rx="1.2"
              fill="none"
              stroke={guidance.isAligned ? 'rgba(52, 211, 153, 0.75)' : 'rgba(255, 255, 255, 0.35)'}
              strokeWidth="0.35"
              strokeDasharray={guidance.isAligned ? undefined : '1.5 1.2'}
            />
          )}

          {/* Target Reticle */}
          {guidance.hasSubject && (
            <g>
              <circle
                cx={guidance.targetPoint.x * 100}
                cy={guidance.targetPoint.y * 100}
                r={guidance.isAligned ? '4.4' : '3.6'}
                fill={guidance.isAligned ? 'rgba(52, 211, 153, 0.18)' : 'rgba(255,255,255,0.06)'}
                stroke={guidance.isAligned ? '#34d399' : '#ffffff'}
                strokeWidth={guidance.isAligned ? '0.65' : '0.45'}
              />

              {/* Guiding Line from Subject Anchor -> Target Point */}
              {!guidance.isAligned && (
                <>
                  <line
                    x1={guidance.subjectAnchor.x * 100}
                    y1={guidance.subjectAnchor.y * 100}
                    x2={guidance.targetPoint.x * 100}
                    y2={guidance.targetPoint.y * 100}
                    stroke="#fbbf24"
                    strokeWidth="0.55"
                    strokeDasharray="1.4 1"
                  />
                  <circle
                    cx={guidance.subjectAnchor.x * 100}
                    cy={guidance.subjectAnchor.y * 100}
                    r="1.7"
                    fill="#fbbf24"
                    stroke="#09090b"
                    strokeWidth="0.35"
                  />
                </>
              )}

              {guidance.isAligned && (
                <circle
                  cx={guidance.targetPoint.x * 100}
                  cy={guidance.targetPoint.y * 100}
                  r="1.4"
                  fill="#34d399"
                />
              )}
            </g>
          )}
        </svg>
      )}

      {/* Right-Side Vertical Pitch Angle Gauge (Food 45° / Hero Mode) */}
      {aiEnabled && sceneId === 'food' && angle && angle.mode !== 'flatlay' && (
        <div className="absolute right-3 top-1/2 flex -translate-y-1/2 flex-col items-center gap-1.5">
          <span className="rounded-md bg-black/65 px-1.5 py-0.5 text-[10px] font-bold text-zinc-200 backdrop-blur-sm">
            {angle.currentBeta}°
          </span>
          <div className="relative h-36 w-2 rounded-full bg-black/55 ring-1 ring-white/20 backdrop-blur-sm">
            {/* Ideal Target Zone */}
            <div
              className="absolute inset-x-0 rounded-full bg-emerald-400/40 ring-1 ring-emerald-400/70"
              style={{
                bottom: `${Math.max(0, targetPitchPercent - 10)}%`,
                height: '20%',
              }}
            />
            {/* Current Pitch Indicator Dot */}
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

      {/* Top AI Coaching Pill & Food Angle Selector */}
      <div className="safe-top pointer-events-auto absolute inset-x-0 top-0 flex flex-col items-center gap-2 px-4 pt-14">
        {/* Food Mode Angle Selector */}
        {sceneId === 'food' && (
          <div className="flex items-center gap-1 rounded-full border border-white/15 bg-black/60 p-1 backdrop-blur-md">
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

        {/* iOS Sensor Permission Prompt Pill (if needed in Food mode) */}
        {sceneId === 'food' && orientationPermission === 'prompt' && (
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
          <div className="flex items-center gap-2 rounded-full border border-white/15 bg-black/65 px-3.5 py-1.5 text-xs font-medium text-zinc-200 backdrop-blur-md">
            <span className="h-2 w-2 animate-pulse rounded-full bg-amber-400" />
            Memuat Model AI On-Device...
          </div>
        )}

        {aiEnabled && aiStatus === 'ready' && guidance && (
          <>
            <div
              className={`flex items-center gap-2 rounded-full border px-4 py-1.5 text-xs font-semibold shadow-lg backdrop-blur-md transition-colors duration-200 ${
                guidance.isAligned
                  ? 'border-emerald-400/60 bg-emerald-500/25 text-emerald-100'
                  : 'border-white/15 bg-black/65 text-white'
              }`}
            >
              {guidance.isAligned ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-300" />
              ) : (
                <Sparkles className="h-3.5 w-3.5 shrink-0 text-amber-400" />
              )}
              <span>{guidance.instruction}</span>
              {guidance.hasSubject && (
                <span
                  className={`ml-1 rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                    guidance.isAligned
                      ? 'bg-emerald-400 text-zinc-950'
                      : 'bg-white/15 text-zinc-200'
                  }`}
                >
                  {guidance.score}
                </span>
              )}
            </div>

            {/* Secondary Tip or 1-Tap Zoom Suggestion */}
            <div className="flex flex-wrap items-center justify-center gap-2">
              {guidance.hasSubject &&
                guidance.zoomSuggestion.action !== 'ideal' &&
                guidance.zoomSuggestion.recommendedZoom && (
                  <button
                    type="button"
                    onClick={() => onApplyZoom(guidance.zoomSuggestion.recommendedZoom!)}
                    className="flex items-center gap-1.5 rounded-full border border-amber-400/50 bg-amber-400/20 px-3 py-1 text-[11px] font-semibold text-amber-200 backdrop-blur-md active:scale-95"
                  >
                    {guidance.zoomSuggestion.action === 'zoom_in' ? (
                      <ZoomIn className="h-3.5 w-3.5" />
                    ) : (
                      <ZoomOut className="h-3.5 w-3.5" />
                    )}
                    Tap: {guidance.zoomSuggestion.label}
                  </button>
                )}

              {guidance.secondaryTip && (
                <div className="flex items-center gap-1.5 rounded-full bg-black/55 px-3 py-1 text-[11px] text-zinc-200 backdrop-blur-md">
                  <SunMedium className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                  <span>{guidance.secondaryTip}</span>
                </div>
              )}
            </div>
          </>
        )}

        {!aiEnabled && (
          <div className="rounded-full bg-black/55 px-3 py-1 text-[11px] text-zinc-300 backdrop-blur-md">
            Mode {preset.shortName} • AI Assist Nonaktif
          </div>
        )}
      </div>
    </div>
  );
};
