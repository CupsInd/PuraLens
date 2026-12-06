import React from 'react';
import {
  Grid3x3,
  RefreshCw,
  Sparkles,
  SlidersHorizontal,
  ChevronLeft,
  Eye,
} from 'lucide-react';
import { SCENE_LIST, SceneId } from '../ai/scenePresets';
import { RemoteVersionInfo } from '../utils/appUpdater';

interface CameraControlsProps {
  sceneId: SceneId;
  onSelectScene: (id: SceneId) => void;
  zoom: number;
  maxZoom: number;
  onSelectZoom: (zoom: number) => void;
  aiEnabled: boolean;
  onToggleAi: () => void;
  showGrid: boolean;
  onToggleGrid: () => void;
  liveMoodEnabled: boolean;
  onToggleLiveMood: () => void;
  isAligned: boolean;
  isCapturing: boolean;
  onCapture: () => void;
  onFlipCamera: () => void;
  onBackToPicker: () => void;
  lastPhotoUrl: string | null;
  onOpenLastPhoto: () => void;
  availableUpdate?: RemoteVersionInfo | null;
  isUpdating?: boolean;
  onTriggerUpdate?: () => void;
}

const ZOOM_STEPS = [1, 1.5, 2, 3];

export const CameraControls: React.FC<CameraControlsProps> = ({
  sceneId,
  onSelectScene,
  zoom,
  maxZoom,
  onSelectZoom,
  aiEnabled,
  onToggleAi,
  showGrid,
  onToggleGrid,
  liveMoodEnabled,
  onToggleLiveMood,
  isAligned,
  isCapturing,
  onCapture,
  onFlipCamera,
  onBackToPicker,
  lastPhotoUrl,
  onOpenLastPhoto,
  availableUpdate,
  isUpdating = false,
  onTriggerUpdate,
}) => {
  return (
    <>
      {/* Top Bar */}
      <div
        className="absolute inset-x-0 top-0 z-20 flex items-center justify-between bg-gradient-to-b from-black/65 via-black/30 to-transparent px-4 pb-3"
        style={{ paddingTop: 'var(--safe-top)' }}
      >
        <button
          type="button"
          onClick={onBackToPicker}
          className="flex h-9 items-center gap-1 rounded-full bg-black/55 px-3 text-xs font-medium text-white ring-1 ring-white/10 backdrop-blur-md active:scale-95"
        >
          <ChevronLeft className="h-4 w-4" />
          Scene
        </button>

        <button
          type="button"
          onClick={onTriggerUpdate}
          disabled={isUpdating}
          title={`Build ${__BUILD_TIME__} — Tap untuk update versi terbaru`}
          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-mono text-[10px] font-semibold backdrop-blur-md transition active:scale-95 disabled:opacity-60 ${
            availableUpdate
              ? 'bg-emerald-400 text-zinc-950 shadow-md shadow-emerald-400/40'
              : 'bg-black/50 text-zinc-200 ring-1 ring-white/15'
          }`}
        >
          <RefreshCw className={`h-2.5 w-2.5 ${isUpdating ? 'animate-spin' : ''}`} />
          {isUpdating
            ? 'Updating'
            : availableUpdate
              ? `Update v${availableUpdate.version}`
              : `v${__APP_VERSION__}`}
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onToggleLiveMood}
            title="Live Mood Preview"
            className={`flex h-9 w-9 items-center justify-center rounded-full backdrop-blur-md transition active:scale-95 ${
              liveMoodEnabled
                ? 'bg-amber-400/25 text-amber-300 ring-1 ring-amber-400/50'
                : 'bg-black/50 text-zinc-400'
            }`}
          >
            <Eye className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onToggleGrid}
            title="Grid Rule of Thirds"
            className={`flex h-9 w-9 items-center justify-center rounded-full backdrop-blur-md transition active:scale-95 ${
              showGrid
                ? 'bg-white/20 text-white ring-1 ring-white/40'
                : 'bg-black/50 text-zinc-400'
            }`}
          >
            <Grid3x3 className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onToggleAi}
            title="Toggle AI Assist"
            className={`flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-semibold backdrop-blur-md transition active:scale-95 ${
              aiEnabled
                ? 'bg-amber-400 text-zinc-950 shadow-md shadow-amber-400/30'
                : 'bg-black/50 text-zinc-300 ring-1 ring-white/15'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            AI
          </button>
        </div>
      </div>

      {/* Bottom Dock */}
      <div className="safe-bottom absolute inset-x-0 bottom-0 z-20 flex flex-col gap-3 bg-gradient-to-t from-black/90 via-black/65 to-transparent px-4 pb-5 pt-8">
        {/* Zoom Pills */}
        <div className="flex items-center justify-center gap-2">
          {ZOOM_STEPS.filter((z) => z <= maxZoom + 0.01).map((z) => {
            const active = Math.abs(zoom - z) < 0.2;
            return (
              <button
                key={z}
                type="button"
                onClick={() => onSelectZoom(z)}
                className={`flex h-8 min-w-[38px] items-center justify-center rounded-full px-2.5 text-xs font-semibold transition active:scale-95 ${
                  active
                    ? 'bg-amber-400 text-zinc-950 shadow-md'
                    : 'bg-black/55 text-zinc-200 ring-1 ring-white/15 backdrop-blur-md'
                }`}
              >
                {z}x
              </button>
            );
          })}
        </div>

        {/* Scene Switcher Strip */}
        <div className="flex items-center justify-center gap-1.5 overflow-x-auto py-0.5">
          {SCENE_LIST.map((scene) => {
            const active = scene.id === sceneId;
            const isAuto = scene.id === 'auto';
            return (
              <button
                key={scene.id}
                type="button"
                onClick={() => onSelectScene(scene.id)}
                className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-3 py-1 text-xs font-semibold tracking-wide transition ${
                  active
                    ? isAuto
                      ? 'bg-gradient-to-r from-violet-400 to-amber-300 text-zinc-950 shadow'
                      : 'bg-white text-zinc-950 shadow'
                    : 'bg-white/10 text-zinc-300 hover:bg-white/15'
                }`}
              >
                {isAuto && <Sparkles className="h-3 w-3" />}
                {scene.shortName}
              </button>
            );
          })}
        </div>

        {/* Main Shutter Row */}
        <div className="mt-1 flex items-center justify-between px-4">
          {/* Last Photo Thumbnail */}
          <button
            type="button"
            onClick={onOpenLastPhoto}
            disabled={!lastPhotoUrl}
            className="flex h-12 w-12 items-center justify-center overflow-hidden rounded-xl border border-white/25 bg-zinc-900/80 transition active:scale-95 disabled:opacity-40"
          >
            {lastPhotoUrl ? (
              <img src={lastPhotoUrl} alt="Foto terakhir" className="h-full w-full object-cover" />
            ) : (
              <SlidersHorizontal className="h-5 w-5 text-zinc-500" />
            )}
          </button>

          {/* Shutter Button */}
          <button
            type="button"
            onClick={onCapture}
            disabled={isCapturing}
            aria-label="Jepret Foto"
            className={`relative flex h-20 w-20 items-center justify-center rounded-full border-4 transition-all duration-200 active:scale-90 ${
              isAligned && aiEnabled
                ? 'border-emerald-400 shadow-[0_0_24px_rgba(52,211,153,0.6)]'
                : 'border-white/90'
            }`}
          >
            <span
              className={`h-16 w-16 rounded-full transition-all duration-200 ${
                isCapturing
                  ? 'scale-75 bg-amber-400'
                  : isAligned && aiEnabled
                    ? 'bg-emerald-300'
                    : 'bg-white'
              }`}
            />
          </button>

          {/* Flip Camera */}
          <button
            type="button"
            onClick={onFlipCamera}
            aria-label="Balik Kamera"
            className="flex h-12 w-12 items-center justify-center rounded-full bg-white/15 text-white backdrop-blur-md transition active:scale-95"
          >
            <RefreshCw className="h-5 w-5" />
          </button>
        </div>
      </div>
    </>
  );
};
