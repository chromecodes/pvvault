import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import {
  UpscaleAbortedError,
  UpscaleTooLargeError,
  checkUpscaleCaps,
} from '@/lib/upscale-core';
import {
  deleteUpscaledOutput,
  isUpscaleModelReady,
  upscaleImage,
  type UpscaleProgress,
} from '@/lib/upscale';
import { mediaFileFor } from '@/lib/vault';
import { diag } from '@/lib/diag-log';
import type { VaultItem } from '@/lib/types';

/**
 * Viewer Enhance controller (v1.2 phase 2).
 *
 * - Single-flight: one upscale at a time, per the whole app.
 * - Foreground-only: backgrounding cancels at the next tile boundary
 *   (UpscaleAbortedError) — the vault never computes while closed.
 * - Leaving the viewer (unmount) cancels too.
 * - Fail closed: the action is hidden entirely while the model is missing
   (`modelReady === false`); run errors fall back to the original with a
 *   quiet notice. The stored original is NEVER modified.
 * - The swapped URI lives only in component state; the file itself is a
 *   disposable cache artifact (`cache/upscaled/<id>.x2.jpg`).
 */

export type EnhanceEligibility = 'ready' | 'too-large' | 'checking' | 'unavailable';

export function useUpscale() {
  const [modelReady, setModelReady] = useState<boolean | null>(null);
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [progress, setProgress] = useState<UpscaleProgress | null>(null);
  /** itemId → upscaled file URI currently displayed instead of the original. */
  const [enhanced, setEnhanced] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const runIdRef = useRef(0);
  const abortRef = useRef(false);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let alive = true;
    isUpscaleModelReady()
      .then((ok) => {
        if (alive) setModelReady(ok);
      })
      .catch(() => {
        if (alive) setModelReady(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const showNotice = useCallback((msg: string) => {
    setNotice(msg);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(null), 4000);
  }, []);

  const cancel = useCallback(() => {
    abortRef.current = true;
  }, []);

  const run = useCallback(
    async (item: VaultItem) => {
      if (item.type !== 'image') return;
      if (busyItemId) return;
      if (modelReady === false) return;

      // Immediate UI-level cap check (dims come from the DB snapshot; the
      // pipeline re-checks authoritatively after decode).
      if (item.width && item.height) {
        const cap = checkUpscaleCaps(item.width, item.height, 2);
        if (!cap.ok) {
          showNotice(
            cap.kind === 'input'
              ? 'Image is too large to enhance on this device.'
              : 'Too large to enhance — output would exceed the safety budget.'
          );
          return;
        }
      }

      abortRef.current = false;
      const myRun = ++runIdRef.current;
      setBusyItemId(item.id);
      setProgress(null);
      diag.info('upscale', 'viewer run', { id: item.id });
      try {
        const media = mediaFileFor(item);
        const result = await upscaleImage(media.uri, {
          id: item.id,
          onProgress: (p) => {
            if (runIdRef.current === myRun) setProgress(p);
          },
          shouldAbort: () => abortRef.current || runIdRef.current !== myRun,
        });
        if (runIdRef.current === myRun) {
          setEnhanced((m) => ({ ...m, [item.id]: result.uri }));
        }
      } catch (e) {
        if (runIdRef.current !== myRun) return;
        if (e instanceof UpscaleAbortedError) {
          diag.info('upscale', 'viewer run canceled', { id: item.id });
        } else if (e instanceof UpscaleTooLargeError) {
          showNotice(e.message);
        } else {
          diag.error('upscale', 'viewer run failed', {
            id: item.id,
            error: e instanceof Error ? e.message : String(e),
          });
          showNotice('Enhance failed — showing the original.');
        }
      } finally {
        if (runIdRef.current === myRun) {
          setBusyItemId(null);
          setProgress(null);
        }
      }
    },
    [busyItemId, modelReady, showNotice]
  );

  /** Back to the original; the cache artifact is disposed (regenerable). */
  const revert = useCallback((itemId: string) => {
    setEnhanced((m) => {
      if (!(itemId in m)) return m;
      const next = { ...m };
      delete next[itemId];
      return next;
    });
    deleteUpscaledOutput(itemId);
  }, []);

  // Foreground-only: any non-active AppState cancels at the next boundary.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') cancel();
    });
    return () => sub.remove();
  }, [cancel]);

  // Leaving the viewer cancels.
  useEffect(() => () => cancel(), [cancel]);
  useEffect(() => () => {
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
  }, []);

  const eligibilityFor = useCallback(
    (item: VaultItem): EnhanceEligibility => {
      if (modelReady === null) return 'checking';
      if (modelReady === false) return 'unavailable';
      if (item.type !== 'image') return 'unavailable';
      if (item.width && item.height && !checkUpscaleCaps(item.width, item.height, 2).ok) {
        return 'too-large';
      }
      return 'ready';
    },
    [modelReady]
  );

  return {
    /** null while the availability check runs (action hidden — fail closed). */
    modelReady,
    busyItemId,
    progress,
    enhanced,
    notice,
    run,
    revert,
    cancel,
    eligibilityFor,
    isBusy: (itemId: string) => busyItemId === itemId,
    enhancedUri: (itemId: string) => enhanced[itemId] ?? null,
  };
}
