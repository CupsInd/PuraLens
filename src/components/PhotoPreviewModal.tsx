import React, { useRef, useState } from 'react';
import {
  Download,
  RotateCcw,
  Share2,
  Sparkles,
  SplitSquareHorizontal,
  Loader2,
  Check,
  SunMedium,
  Wand2,
} from 'lucide-react';
import { Point2D } from '../ai/lightAnalyzer';
import { ConcreteSceneId, SCENE_LIST, SCENE_PRESETS, SceneId } from '../ai/scenePresets';

interface PhotoPreviewModalProps {
  originalDataUrl: string;
  editedDataUrl: string | null;
  editedBlob: Blob | null;
  sceneId: SceneId;
  resolvedSceneId: ConcreteSceneId;
  autoSceneLabel?: string;
  intensity: number;
  aiRefineEnabled: boolean;
  appliedRefinements: string[];
  compositionScore: number;
  isProcessing: boolean;
  usedSubjectMask: boolean;
  lightSource: Point2D | null;
  onChangeLightSource: (point: Point2D) => void;
  onChangeScene: (sceneId: SceneId) => void;
  onChangeIntensity: (value: number) => void;
  onToggleAiRefine: () => void;
  onRetake: () => void;
}

export const PhotoPreviewModal: React.FC<PhotoPreviewModalProps> = ({
  originalDataUrl,
  editedDataUrl,
  editedBlob,
  sceneId,
  resolvedSceneId,
  autoSceneLabel,
  intensity,
  aiRefineEnabled,
  appliedRefinements,
  compositionScore,
  isProcessing,
  usedSubjectMask,
  lightSource,
  onChangeLightSource,
  onChangeScene,
  onChangeIntensity,
  onToggleAiRefine,
  onRetake,
}) => {
  const [splitPercent, setSplitPercent] = useState(100);
  const [showCompare, setShowCompare] = useState(false);
  const [savedFeedback, setSavedFeedback] = useState(false);
  const [imgBounds, setImgBounds] = useState<{
    offsetX: number;
    offsetY: number;
    renderW: number;
    renderH: number;
  } | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);

  const preset = SCENE_PRESETS[sceneId];
  const resolvedPreset = SCENE_PRESETS[resolvedSceneId];
  const displayEdited = editedDataUrl ?? originalDataUrl;
  const canAdjustLight =
    !showCompare && (resolvedSceneId === 'light_rays' || resolvedSceneId === 'silhouette');

  const measureImageBounds = React.useCallback(() => {
    const img = imgRef.current;
    if (!img) return;
    const rect = img.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0 || img.naturalWidth === 0 || img.naturalHeight === 0) {
      return;
    }
    const natRatio = img.naturalWidth / img.naturalHeight;
    const boxRatio = rect.width / rect.height;
    let renderW = rect.width;
    let renderH = rect.height;
    let offsetX = 0;
    let offsetY = 0;

    if (natRatio > boxRatio) {
      renderH = rect.width / natRatio;
      offsetY = (rect.height - renderH) / 2;
    } else {
      renderW = rect.height * natRatio;
      offsetX = (rect.width - renderW) / 2;
    }
    setImgBounds({ offsetX, offsetY, renderW, renderH });
  }, []);

  React.useEffect(() => {
    measureImageBounds();
    const stage = stageRef.current;
    if (!stage || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measureImageBounds());
    ro.observe(stage);
    return () => ro.disconnect();
  }, [measureImageBounds, originalDataUrl]);

  const handleImageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!canAdjustLight || !imgRef.current || isProcessing) return;
    const rect = imgRef.current.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;

    const natRatio = imgRef.current.naturalWidth / Math.max(1, imgRef.current.naturalHeight);
    const boxRatio = rect.width / rect.height;
    let renderW = rect.width;
    let renderH = rect.height;
    let offsetX = 0;
    let offsetY = 0;

    if (natRatio > boxRatio) {
      renderH = rect.width / natRatio;
      offsetY = (rect.height - renderH) / 2;
    } else {
      renderW = rect.height * natRatio;
      offsetX = (rect.width - renderW) / 2;
    }

    const nx = (e.clientX - rect.left - offsetX) / renderW;
    const ny = (e.clientY - rect.top - offsetY) / renderH;
    if (nx < 0 || nx > 1 || ny < 0 || ny > 1) return;

    onChangeLightSource({
      x: Math.min(0.95, Math.max(0.05, nx)),
      y: Math.min(0.85, Math.max(0.03, ny)),
    });
  };

  const handleSaveOrShare = async () => {
    const filename = `puralens-${sceneId}-${Date.now()}.jpg`;
    try {
      let blob = editedBlob;
      if (!blob) {
        const res = await fetch(displayEdited);
        blob = await res.blob();
      }

      const file = new File([blob], filename, { type: 'image/jpeg' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: `PuraLens — ${preset.name}`,
        });
        setSavedFeedback(true);
        setTimeout(() => setSavedFeedback(false), 2000);
        return;
      }

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setSavedFeedback(true);
      setTimeout(() => setSavedFeedback(false), 2000);
    } catch {
      // User cancelled share sheet
    }
  };

  const modeBadgeLabel =
    resolvedSceneId === 'light_rays'
      ? 'Volumetric Sela-Cahaya'
      : resolvedSceneId === 'food'
        ? 'AI Color & Clarity'
        : usedSubjectMask
          ? 'AI Subject Mask'
          : 'Adaptive Tone & Light';

  const editTitle =
    sceneId === 'auto'
      ? `Auto → ${autoSceneLabel ?? resolvedPreset.shortName}`
      : preset.name;

  return (
    <div className="safe-top safe-bottom fixed inset-0 z-40 flex flex-col bg-zinc-950">
      {/* Top Header */}
      <div className="flex items-center justify-between px-4 py-3">
        <button
          type="button"
          onClick={onRetake}
          className="flex items-center gap-1.5 rounded-full bg-zinc-900 px-3.5 py-1.5 text-xs font-semibold text-zinc-200 ring-1 ring-white/10 active:scale-95"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Ambil Lagi
        </button>

        <div className="flex items-center gap-2">
          {compositionScore > 0 && (
            <span className="rounded-full bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 ring-1 ring-emerald-500/30">
              Skor {compositionScore}
            </span>
          )}
          <button
            type="button"
            onClick={() => {
              setShowCompare((prev) => {
                const next = !prev;
                setSplitPercent(next ? 50 : 100);
                return next;
              });
            }}
            className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition active:scale-95 ${
              showCompare
                ? 'bg-amber-400 text-zinc-950'
                : 'bg-zinc-900 text-zinc-200 ring-1 ring-white/10'
            }`}
          >
            <SplitSquareHorizontal className="h-3.5 w-3.5" />
            Before/After
          </button>
        </div>
      </div>

      {/* Main Image Area with Before/After Clip & Tap-to-Aim Light Source */}
      <div
        ref={stageRef}
        onClick={handleImageClick}
        className={`relative flex-1 overflow-hidden bg-black ${canAdjustLight ? 'cursor-crosshair' : ''}`}
      >
        <img
          ref={imgRef}
          src={originalDataUrl}
          alt="Original"
          onLoad={measureImageBounds}
          className="h-full w-full object-contain select-none"
        />

        <img
          src={displayEdited}
          alt="AI Edited"
          className="absolute inset-0 h-full w-full object-contain select-none"
          style={{
            clipPath: `inset(0 ${100 - splitPercent}% 0 0)`,
          }}
        />

        {/* Visible Sun Origin Pin on Preview Image (exact object-contain coordinates) */}
        {canAdjustLight && !isProcessing && lightSource && imgBounds && (
          <div
            className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 transition-all duration-150"
            style={{
              left: `${imgBounds.offsetX + lightSource.x * imgBounds.renderW}px`,
              top: `${imgBounds.offsetY + lightSource.y * imgBounds.renderH}px`,
            }}
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-full border-2 border-amber-300/95 bg-amber-400/20 shadow-[0_0_16px_rgba(251,191,36,0.65)] backdrop-blur-[1px]">
              <SunMedium className="h-4 w-4 text-amber-200 drop-shadow" />
            </div>
          </div>
        )}

        {/* Tap-to-Aim Light Source Tip (at bottom so iOS top banners never block it) */}
        {canAdjustLight && !isProcessing && (
          <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center px-4">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-black/70 px-3 py-1 text-[11px] font-medium text-amber-200 ring-1 ring-amber-400/40 backdrop-blur-md">
              <SunMedium className="h-3.5 w-3.5 shrink-0 text-amber-400" />
              Tap titik matahari / celah langit untuk geser arah ray
            </span>
          </div>
        )}

        {/* Split Divider Line */}
        {showCompare && (
          <>
            <div
              className="pointer-events-none absolute inset-y-0 w-0.5 bg-amber-400 shadow-[0_0_10px_rgba(251,191,36,0.9)]"
              style={{ left: `${splitPercent}%` }}
            />
            <span className="pointer-events-none absolute left-3 top-3 rounded-full bg-amber-400/90 px-2.5 py-0.5 text-[10px] font-bold text-zinc-950 uppercase">
              AI Edit
            </span>
            <span className="pointer-events-none absolute right-3 top-3 rounded-full bg-black/70 px-2.5 py-0.5 text-[10px] font-bold text-zinc-200 uppercase">
              Asli
            </span>
            <input
              type="range"
              min={0}
              max={100}
              value={splitPercent}
              onChange={(e) => setSplitPercent(Number(e.target.value))}
              aria-label="Before After Slider"
              className="absolute inset-0 h-full w-full cursor-ew-resize opacity-0"
            />
          </>
        )}

        {/* AI Processing Overlay */}
        {isProcessing && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/60 backdrop-blur-sm">
            <Loader2 className="h-8 w-8 animate-spin text-amber-400" />
            <div className="text-center">
              <p className="text-sm font-semibold text-white">
                Memoles AI Edit: {editTitle}
              </p>
              <p className="mt-0.5 text-xs text-zinc-300">
                {aiRefineEnabled
                  ? 'Auto-Exposure, White Balance, Detail Tajam & Tone Polish'
                  : resolvedPreset.autoEditSummary}
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Bottom AI Edit Controls */}
      <div className="space-y-2.5 border-t border-white/10 bg-zinc-950 px-4 pb-4 pt-3">
        {/* Status header + 1-Tap AI Refine Poles Toggle */}
        <div className="flex items-center justify-between gap-2 text-xs">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-amber-300">
              <Sparkles className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate font-semibold">{editTitle}</span>
            </div>
            <span className="text-[10px] text-zinc-400">{modeBadgeLabel}</span>
          </div>

          <button
            type="button"
            onClick={onToggleAiRefine}
            disabled={isProcessing}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-semibold transition active:scale-95 disabled:opacity-50 ${
              aiRefineEnabled
                ? 'bg-violet-500/25 text-violet-200 ring-1 ring-violet-400/60 shadow-sm shadow-violet-500/20'
                : 'bg-zinc-900 text-zinc-400 ring-1 ring-white/10'
            }`}
          >
            <Wand2 className="h-3.5 w-3.5" />
            AI Refine Poles {aiRefineEnabled ? 'ON' : 'OFF'}
          </button>
        </div>

        {/* Live AI Refine Polish Summary Chips */}
        {aiRefineEnabled && appliedRefinements.length > 0 && (
          <div className="flex flex-wrap items-center gap-1">
            {appliedRefinements.map((tag) => (
              <span
                key={tag}
                className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300 ring-1 ring-emerald-500/25"
              >
                ✓ {tag}
              </span>
            ))}
          </div>
        )}

        {/* Intensity Slider */}
        <div className="flex items-center gap-3">
          <span className="w-16 text-[11px] font-medium text-zinc-400">Intensitas</span>
          <input
            type="range"
            min={0}
            max={100}
            value={intensity}
            onChange={(e) => onChangeIntensity(Number(e.target.value))}
            className="pura-slider flex-1"
          />
          <span className="w-9 text-right text-xs font-semibold text-amber-300">
            {intensity}%
          </span>
        </div>

        {/* Re-style Scene Switcher */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {SCENE_LIST.map((s) => {
            const active = s.id === sceneId;
            const isAuto = s.id === 'auto';
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => onChangeScene(s.id)}
                className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                  active
                    ? isAuto
                      ? 'bg-gradient-to-r from-violet-400 to-amber-300 text-zinc-950'
                      : 'bg-amber-400 text-zinc-950'
                    : 'bg-zinc-900 text-zinc-300 ring-1 ring-white/10 hover:bg-zinc-800'
                }`}
              >
                {isAuto && <Sparkles className="h-3 w-3" />}
                {s.shortName}
              </button>
            );
          })}
        </div>

        {/* Save / Share CTA */}
        <button
          type="button"
          onClick={handleSaveOrShare}
          disabled={isProcessing}
          className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-amber-400 to-emerald-400 px-5 py-3.5 text-sm font-bold text-zinc-950 shadow-lg shadow-amber-500/20 transition active:scale-[0.98] disabled:opacity-50"
        >
          {savedFeedback ? (
            <>
              <Check className="h-4 w-4 stroke-[2.6]" />
              Tersimpan!
            </>
          ) : typeof navigator !== 'undefined' && 'share' in navigator ? (
            <>
              <Share2 className="h-4 w-4 stroke-[2.3]" />
              Simpan / Share ke Galeri iPhone
            </>
          ) : (
            <>
              <Download className="h-4 w-4 stroke-[2.3]" />
              Unduh Foto Hasil AI
            </>
          )}
        </button>
      </div>
    </div>
  );
};
