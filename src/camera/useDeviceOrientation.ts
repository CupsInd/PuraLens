import { useCallback, useEffect, useRef, useState } from 'react';

export interface OrientationReading {
  /** Forward/backward tilt in degrees: 90 = upright portrait, 45 = 45° down at table, 0 = flat-lay straight down */
  beta: number;
  /** Left/right roll in degrees: 0 = level */
  gamma: number;
  /** True once real sensor events have been received */
  available: boolean;
}

export type OrientationPermissionState = 'prompt' | 'granted' | 'denied' | 'unsupported';

interface DeviceOrientationEventiOS extends DeviceOrientationEvent {
  requestPermission?: () => Promise<'granted' | 'denied'>;
}

export function useDeviceOrientation() {
  const [permission, setPermission] = useState<OrientationPermissionState>(() => {
    if (typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) {
      return 'unsupported';
    }
    const ctor = window.DeviceOrientationEvent as unknown as DeviceOrientationEventiOS;
    return typeof ctor.requestPermission === 'function' ? 'prompt' : 'granted';
  });

  const [reading, setReading] = useState<OrientationReading>({
    beta: 45,
    gamma: 0,
    available: false,
  });

  const smoothRef = useRef<{ beta: number; gamma: number } | null>(null);

  const requestPermission = useCallback(async (): Promise<boolean> => {
    if (typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) {
      setPermission('unsupported');
      return false;
    }

    const ctor = window.DeviceOrientationEvent as unknown as DeviceOrientationEventiOS;
    if (typeof ctor.requestPermission === 'function') {
      try {
        const res = await ctor.requestPermission();
        if (res === 'granted') {
          setPermission('granted');
          return true;
        }
        setPermission('denied');
        return false;
      } catch {
        setPermission('denied');
        return false;
      }
    }

    setPermission('granted');
    return true;
  }, []);

  useEffect(() => {
    if (permission !== 'granted') return;

    let lastUpdate = 0;
    const handleOrientation = (ev: DeviceOrientationEvent) => {
      if (ev.beta === null || ev.gamma === null) return;
      const now = performance.now();
      if (now - lastUpdate < 50) return; // ~20Hz smooth HUD updates
      lastUpdate = now;

      const prev = smoothRef.current;
      const alpha = 0.28;
      const beta = prev ? prev.beta + (ev.beta - prev.beta) * alpha : ev.beta;
      const gamma = prev ? prev.gamma + (ev.gamma - prev.gamma) * alpha : ev.gamma;
      smoothRef.current = { beta, gamma };

      setReading({
        beta: Math.round(beta * 10) / 10,
        gamma: Math.round(gamma * 10) / 10,
        available: true,
      });
    };

    window.addEventListener('deviceorientation', handleOrientation, true);
    return () => {
      window.removeEventListener('deviceorientation', handleOrientation, true);
    };
  }, [permission]);

  return {
    reading,
    permission,
    requestPermission,
  };
}
