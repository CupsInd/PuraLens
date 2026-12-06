import React from 'react';
import {
  Camera,
  Sparkles,
  SunMedium,
  Utensils,
  UserRound,
  Contrast,
  Smartphone,
  ShieldCheck,
  Wand2,
  RefreshCw,
} from 'lucide-react';
import { SCENE_LIST, SceneId } from '../ai/scenePresets';
import { RemoteVersionInfo } from '../utils/appUpdater';

interface ScenePickerLandingProps {
  selectedScene: SceneId;
  onSelectScene: (id: SceneId) => void;
  onStartCamera: () => void;
  isStarting: boolean;
  cameraError: string | null;
  availableUpdate?: RemoteVersionInfo | null;
  isUpdating?: boolean;
  onTriggerUpdate?: () => void;
}

const SCENE_ICONS: Record<SceneId, React.ReactNode> = {
  auto: <Wand2 className="h-5 w-5" />,
  portrait: <UserRound className="h-5 w-5" />,
  food: <Utensils className="h-5 w-5" />,
  silhouette: <Contrast className="h-5 w-5" />,
  light_rays: <SunMedium className="h-5 w-5" />,
};

export const ScenePickerLanding: React.FC<ScenePickerLandingProps> = ({
  selectedScene,
  onSelectScene,
  onStartCamera,
  isStarting,
  cameraError,
  availableUpdate,
  isUpdating = false,
  onTriggerUpdate,
}) => {
  const activePreset = SCENE_LIST.find((s) => s.id === selectedScene) ?? SCENE_LIST[0];

  return (
    <div className="flex h-full w-full flex-col bg-zinc-950">
      {/* Scrollable Header & Scene Cards */}
      <div className="safe-top flex-1 overflow-y-auto px-5 pb-4 pt-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-amber-400 to-emerald-400 text-zinc-950 shadow-lg shadow-amber-500/20">
              <Camera className="h-5 w-5 stroke-[2.3]" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-1.5">
                <h1 className="text-lg font-semibold tracking-tight text-white">PuraLens</h1>
                <button
                  type="button"
                  onClick={onTriggerUpdate}
                  disabled={isUpdating}
                  title={`Build ${__BUILD_TIME__} — Tap untuk cek & update versi terbaru`}
                  className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-mono text-[10px] font-semibold transition active:scale-95 disabled:opacity-60 ${
                    availableUpdate
                      ? 'bg-emerald-400 text-zinc-950 shadow-sm shadow-emerald-400/40'
                      : 'bg-white/10 text-amber-300 ring-1 ring-white/15 hover:bg-white/15'
                  }`}
                >
                  <RefreshCw className={`h-2.5 w-2.5 ${isUpdating ? 'animate-spin' : ''}`} />
                  {isUpdating
                    ? 'Updating...'
                    : availableUpdate
                      ? `Update v${availableUpdate.version}`
                      : `v${__APP_VERSION__} • ${__BUILD_COMMIT__}`}
                </button>
              </div>
              <p className="text-[11px] font-medium tracking-wide text-zinc-400 uppercase">
                AI Assist Camera • On-Device
              </p>
            </div>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300">
            <ShieldCheck className="h-3.5 w-3.5" />
            100% Lokal
          </span>
        </div>

        {/* 1-Tap Update Banner when a newer Netlify deploy is live */}
        {availableUpdate && onTriggerUpdate && (
          <button
            type="button"
            onClick={onTriggerUpdate}
            disabled={isUpdating}
            className="mt-3 flex w-full items-center justify-between gap-2 rounded-2xl border border-emerald-400/50 bg-emerald-500/15 px-3.5 py-2.5 text-left text-xs text-emerald-100 shadow-md transition active:scale-[0.98]"
          >
            <div className="flex items-center gap-2">
              <RefreshCw className={`h-4 w-4 shrink-0 text-emerald-300 ${isUpdating ? 'animate-spin' : ''}`} />
              <span>
                Versi baru <strong className="font-mono text-emerald-300">v{availableUpdate.version} • {availableUpdate.commit}</strong> tersedia!
              </span>
            </div>
            <span className="shrink-0 rounded-full bg-emerald-400 px-2.5 py-0.5 text-[11px] font-bold text-zinc-950">
              {isUpdating ? 'Memuat...' : 'Update'}
            </span>
          </button>
        )}

        <div className="mt-5">
          <h2 className="text-2xl font-bold tracking-tight text-white">
            Mau bikin foto seperti apa?
          </h2>
          <p className="mt-1.5 text-sm leading-relaxed text-zinc-400">
            Pilih <span className="font-medium text-violet-300">AI Auto Scene</span> agar AI membaca
            scene &amp; angle otomatis, atau pilih preset khusus — lalu{' '}
            <span className="font-medium text-amber-300">AI Refine memoles foto</span> setelah jepret.
          </p>
        </div>

        {/* Scene Cards Grid */}
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          {SCENE_LIST.map((scene) => {
            const isSelected = scene.id === selectedScene;
            const isAutoCard = scene.id === 'auto';
            return (
              <button
                key={scene.id}
                type="button"
                onClick={() => onSelectScene(scene.id)}
                className={`group relative overflow-hidden rounded-2xl border p-4 text-left transition-all duration-200 ${
                  isAutoCard ? 'sm:col-span-2' : ''
                } ${
                  isSelected
                    ? 'border-amber-400/80 bg-gradient-to-br shadow-lg shadow-amber-500/10 ring-1 ring-amber-400/50 ' +
                      scene.cardGradient
                    : 'border-zinc-800/90 bg-zinc-900/70 hover:border-zinc-700 hover:bg-zinc-900'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div
                    className={`flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br ${scene.badgeGradient} text-zinc-950 shadow-md`}
                  >
                    {SCENE_ICONS[scene.id]}
                  </div>
                  <div className="flex items-center gap-1.5">
                    {isAutoCard && !isSelected && (
                      <span className="rounded-full bg-violet-500/20 px-2.5 py-0.5 text-[10px] font-semibold text-violet-200 ring-1 ring-violet-400/30">
                        Rekomendasi
                      </span>
                    )}
                    {isSelected && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-400/20 px-2.5 py-0.5 text-[11px] font-semibold text-amber-300">
                        <Sparkles className="h-3 w-3" />
                        Dipilih
                      </span>
                    )}
                  </div>
                </div>

                <div className="mt-3">
                  <h3 className="text-base font-semibold text-white">{scene.name}</h3>
                  <p className="text-xs font-medium text-amber-300/90">{scene.tagline}</p>
                  <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
                    {scene.description}
                  </p>
                </div>

                <div className="mt-3 flex items-start gap-1.5 border-t border-white/10 pt-2.5 text-[11px] leading-snug text-zinc-300">
                  <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                  <span className="line-clamp-2">Auto-Edit: {scene.autoEditSummary}</span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Sticky Bottom CTA & iPhone PWA Tip */}
      <div className="safe-bottom shrink-0 space-y-2.5 border-t border-white/10 bg-zinc-950/95 px-5 pb-4 pt-3 backdrop-blur-md">
        {cameraError && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
            {cameraError}
          </div>
        )}

        <button
          type="button"
          onClick={onStartCamera}
          disabled={isStarting}
          className="flex w-full items-center justify-center gap-2.5 rounded-2xl bg-gradient-to-r from-amber-400 via-amber-300 to-emerald-400 px-5 py-3.5 text-base font-bold text-zinc-950 shadow-xl shadow-amber-500/20 transition active:scale-[0.98] disabled:opacity-60"
        >
          <Camera className="h-5 w-5 stroke-[2.4]" />
          {isStarting ? 'Membuka Kamera...' : `Mulai Kamera — ${activePreset.shortName}`}
        </button>

        <div className="flex items-center justify-center gap-2 text-center text-[11px] text-zinc-500">
          <Smartphone className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
          <span>
            Di iPhone Safari, ketuk <strong className="text-zinc-300">Share → Add to Home Screen</strong>{' '}
            untuk mode layar penuh.
          </span>
        </div>
      </div>
    </div>
  );
};
