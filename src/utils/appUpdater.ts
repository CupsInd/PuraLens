export interface RemoteVersionInfo {
  version: string;
  commit: string;
  buildTime?: string;
}

export interface UpdateCheckResult {
  hasUpdate: boolean;
  remote: RemoteVersionInfo | null;
}

/**
 * Fetches /version.json directly from the network (bypassing browser & SW caches)
 * and compares it against the running build's __APP_VERSION__ / __BUILD_COMMIT__.
 */
export async function checkForAppUpdate(): Promise<UpdateCheckResult> {
  try {
    const res = await fetch(`/version.json?t=${Date.now()}`, {
      cache: 'no-store',
      headers: {
        'Cache-Control': 'no-cache',
        Pragma: 'no-cache',
      },
    });
    if (!res.ok) {
      return { hasUpdate: false, remote: null };
    }
    const remote = (await res.json()) as Partial<RemoteVersionInfo>;
    if (!remote || typeof remote.version !== 'string' || typeof remote.commit !== 'string') {
      return { hasUpdate: false, remote: null };
    }

    const hasUpdate =
      remote.commit !== __BUILD_COMMIT__ || remote.version !== __APP_VERSION__;
    return {
      hasUpdate,
      remote: {
        version: remote.version,
        commit: remote.commit,
        buildTime: remote.buildTime,
      },
    };
  } catch {
    return { hasUpdate: false, remote: null };
  }
}

/**
 * Clears sticky PWA Service Workers and app-shell precaches (while preserving cached
 * MediaPipe AI models so startup stays fast), then hard-reloads into the latest deploy.
 */
export async function forceHardAppUpdate(): Promise<void> {
  try {
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
    }
  } catch {
    // Continue even if SW unregister fails
  }

  try {
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => !key.includes('mediapipe'))
          .map((key) => caches.delete(key))
      );
    }
  } catch {
    // Continue even if CacheStorage cleanup fails
  }

  const nextUrl = new URL(window.location.href);
  nextUrl.searchParams.set('v', String(Date.now()));
  window.location.replace(nextUrl.toString());
}
