import React from 'react';
import { SCENE_PRESETS, SceneId } from '../ai/scenePresets';
import { FacingMode } from '../camera/useCamera';

interface CameraViewfinderProps {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  sceneId: SceneId;
  zoom: number;
  supportsHardwareZoom: boolean;
  facingMode: FacingMode;
  liveMoodEnabled: boolean;
}

export const CameraViewfinder: React.FC<CameraViewfinderProps> = ({
  videoRef,
  sceneId,
  zoom,
  supportsHardwareZoom,
  facingMode,
  liveMoodEnabled,
}) => {
  const preset = SCENE_PRESETS[sceneId];
  const digitalScale = supportsHardwareZoom ? 1 : zoom;
  const mirrorX = facingMode === 'user' ? -1 : 1;

  return (
    <div className="relative h-full w-full overflow-hidden bg-black">
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted
        className="h-full w-full object-cover transition-transform duration-150 ease-out"
        style={{
          transform: `scale(${digitalScale * mirrorX}, ${digitalScale})`,
          filter: liveMoodEnabled ? preset.liveCssFilter : 'none',
        }}
      />
    </div>
  );
};
