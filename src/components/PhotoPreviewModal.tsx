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
} from 'lucide-react';
import { Point2D } from '../ai/lightAnalyzer';
import { SCENE_LIST, SCENE_PRESETS, SceneId } from '../ai/scenePresets';

interface PhotoPreviewModalProps {
  originalDataUrl: string;
  editedDataUrl: string | null;
  editedBlob: Blob | null;
  sceneId: SceneId;
  intensity: number;
  compositionScore: number;
  isProcessing: boolean;
  usedSubjectMask: boolean;
  lightSource: Point2D | null;
  onChangeLightSource: (point: Point2D) => void;
  onChangeScene: (sceneId: SceneId) => void;
  onChangeIntensity: (value: number) => void;
  onRetake: () => void;
}

export const PhotoPreviewModal: React.FC<PhotoPreviewModalProps> = ({
  originalDataUrl,
  editedDataUrl,
  editedBlob,
  sceneId,
  intensity,
  compositionScore,
  isProcessing,
  usedSubjectMask,
  lightSource,
  onChangeLightSource,
  onChangeScene,
  onChangeIntensity,
  onRetake,
}) => {
  const [splitPercent, setSplitPercent] = useState(100);
  const [showCompare, setShowCompare] = useState(false);
  const [savedFeedback, setSavedFeedback] = useState(false);
  const imgRef = useRef<HTMLImageElement | null>(null);

  const preset = SCENE_PRESETS[sceneId];
  const displayEdited = editedDataUrl ?? originalDataUrl;
  const canAdjustLight = !showCompare && (sceneId === 'light_rays' || sceneId === 'silhouette');

  const handleImageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!canAdjustLight || !imgRef.current || isProcessing) return;
    const rect = imgRef.current.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;

    // Compute exact rendered image bounds inside object-contain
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
        onClick={handleImageClick}
        className={`relative flex-1 overflow-hidden bg-black ${canAdjustLight ? 'cursor-crosshair' : ''}`}
      >
        <img
          ref={imgRef}
          src={originalDataUrl}
          alt="Original"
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

        {/* Tap-to-Aim Light Source Tip */}
        {canAdjustLight && !isProcessing && (
          <div className="pointer-events-none absolute inset-x-0 top-3 flex justify-center">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-black/65 px-3 py-1 text-[11px] font-medium text-amber-200 ring-1 ring-amber-400/35 backdrop-blur-md">
              <SunMedium className="h-3.5 w-3.5 text-amber-400" />
              Tap area langit/cahaya untuk atur arah ray
              {lightSource ? ` (${Math.round(lightSource.x * 100)}%, ${Math.round(lightSource.y * 100)}%)` : ''}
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
                Menerapkan AI Edit: {preset.name}
              </p>
              <p className="mt-0.5 text-xs text-zinc-300">{preset.autoEditSummary}</p>
            </div>
          </div>
        )}
      </div>

      {/* Bottom AI Edit Controls */}
      <div className="space-y-3 border-t border-white/10 bg-zinc-950 px-4 pb-4 pt-3">
        {/* Status badge */}
        <div className="flex items-center justify-between text-xs">
          <div className="flex items-center gap-1.5 text-amber-300">
            <Sparkles className="h-3.5 w-3.5" />
            <span className="font-semibold">AI Auto-Edit: {preset.name}</span>
          </div>
          <span className="text-[11px] text-zinc-400">
            {usedSubjectMask ? 'AI Subject Mask Aktif' : 'Adaptive Tone & Light'}
          </span>
        </div>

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
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => onChangeScene(s.id)}
                className={`whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                  active
                    ? 'bg-amber-400 text-zinc-950'
                    : 'bg-zinc-900 text-zinc-300 ring-1 ring-white/10 hover:bg-zinc-800'
                }`}
              >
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
