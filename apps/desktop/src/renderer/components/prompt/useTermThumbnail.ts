import { useEffect, useState } from "react";

const MAX_ACTIVE = 4;
const thumbnails = new Map<string, string | null>();
const inFlight = new Map<string, Promise<string | null>>();
let active = 0;
const waiting: Array<() => void> = [];

function acquire(): Promise<void> {
  if (active < MAX_ACTIVE) {
    active += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    waiting.push(() => {
      active += 1;
      resolve();
    });
  });
}

function release(): void {
  active = Math.max(0, active - 1);
  waiting.shift()?.();
}

function load(termId: string): Promise<string | null> {
  if (thumbnails.has(termId)) return Promise.resolve(thumbnails.get(termId) ?? null);
  const existing = inFlight.get(termId);
  if (existing) return existing;
  const promise = (async () => {
    await acquire();
    try {
      const api = window.api?.promptVisual;
      const value = api ? (await api.thumbnail(termId)) : null;
      const data = value?.ok === true ? value.data : null;
      thumbnails.set(termId, data);
      return data;
    } catch {
      thumbnails.set(termId, null);
      return null;
    } finally {
      release();
      inFlight.delete(termId);
    }
  })();
  inFlight.set(termId, promise);
  return promise;
}

/**
 * Resolves one term thumbnail. `undefined` means still loading, `null` means no
 * usable picture. The module cache and queue survive picker re-renders.
 */
export function useTermThumbnail(
  termId: string | null | undefined,
  enabled: boolean,
): string | null | undefined {
  const [src, setSrc] = useState<string | null | undefined>(() =>
    termId && thumbnails.has(termId) ? thumbnails.get(termId) : undefined,
  );

  useEffect(() => {
    if (!termId || !enabled) return;
    if (thumbnails.has(termId)) {
      setSrc(thumbnails.get(termId));
      return;
    }
    setSrc(undefined);
    let cancelled = false;
    void load(termId).then((value) => {
      if (!cancelled) setSrc(value);
    });
    return () => {
      cancelled = true;
    };
  }, [termId, enabled]);

  return src;
}