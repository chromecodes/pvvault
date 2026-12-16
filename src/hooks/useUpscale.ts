import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import {
  UpscaleAbortedError,
  UpscaleTooLargeError,
  checkUpscaleCaps,
  upscaleOutputBudget,
} from '@/lib/upscale-core';
import {
  deleteUpscaledOutput,
  isUpscaleModelReady,
  upscaleImage,
  upscaledFileFor,
  UPSCALED_DIR,
  type UpscaleProgress,
} from '@/lib/upscale';
import { mediaFileFor } from '@/lib/vault';
import { diag } from '@/lib/diag-log';
import {
  acquireKeepAlive,
  isKeepAliveRunning,
  releaseKeepAlive,
} from '@/lib/background-keepalive';
import { waitForMemoryHeadroom } from '@/lib/memory-limiter';
import type { VaultItem } from '@/lib/types';
import { getImageSettings } from '@/lib/media-settings';

/**
 * Viewer Enhance controller (v1.2 phase 2).
 *
 * - Single-flight: one upscale at a time, per the whole app.
 * - Background-capable: the run holds the foreground service, so
 *   backgrounding/screen-off no longer cancels it mid-enhance; the result
 *   is preserved on disk and hydrated on return. If the service cannot
 *   start, backgrounding cancels at the next tile boundary as before.
 * - Leaving the viewer (unmount) still cancels.
 * - Fail closed: the action is hidden entirely while the model is missing
   (`modelReady === false`); run errors fall back to the original with a
 *   quiet notice. The stored original is NEVER modified.
 * - Enhanced versions are PRESERVED on disk (`pvvault/enhanced/<id>.x2.jpg`)
 *   and hydrated from there on mount, so the toggle, share and export keep
 *   working across restarts. `revert` deletes the file for good.
 */

export type EnhanceEligibility = 'ready' | 'too-large' | 'checking' | 'unavailable';

export function useUpscale() {
  const [modelReady, setModelReady] = useState<boolean | null>(null);
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [progress, setProgress] = useState<UpscaleProgress | null>(null);
  /** itemId → upscaled file URI currently displayed instead of the original. */
  const [enhanced, setEnhanced] = useState<Record<string, string>>({});
  /** itemId → scales with a finished output on disk (e.g. [2], [2, 4]). */
  const [availableScales, setAvailableScales] = useState<Record<string, number[]>>({});
  /** itemId → scale the user last picked in the enhance drawer. */
  const [displayPref, setDisplayPref] = useState<Record<string, number>>({});
  /** Scale of the in-flight run (for per-scale drawer status). */
  const [busyScale, setBusyScale] = useState<number | null>(null);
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

  // Hydrate preserved enhanced versions from disk once per mount — the file
  // layout is the source of truth, so the toggle/share/export survive
  // restarts with no extra persistence.
  useEffect(() => {
    let alive = true;
    const hydrate = async () => {
      try {
        if (!UPSCALED_DIR.exists) return;
        const foundScales: Record<string, number[]> = {};
        for (const child of UPSCALED_DIR.list()) {
          const match = /^(.+)\.x(\d+)\.jpg$/.exec(child.name);
          if (match && child.exists) {
            const list = foundScales[match[1]] ?? [];
            list.push(Number(match[2]));
            foundScales[match[1]] = list;
          }
        }
        if (alive && Object.keys(foundScales).length > 0) {
          // 1.4.0: the Image setting picks the first-shown preserved scale
          // (Highest = previous behaviour) unless the user already picked
          // one in the drawer this session.
          const pref = (await getImageSettings().catch(() => null))?.enhancedDisplay ?? 'highest';
          const pickScale = (scales: number[]): number | null => {
            if (pref === 'original') return null;
            if (pref === 'x2') return scales.includes(2) ? 2 : Math.max(...scales);
            if (pref === 'x4') return scales.includes(4) ? 4 : Math.max(...scales);
            return Math.max(...scales);
          };
          setAvailableScales((m) => ({ ...foundScales, ...m }));
          setEnhanced((m) => {
            const next = { ...m };
            for (const [id, scales] of Object.entries(foundScales)) {
              if (id in next) continue;
              const scale = pickScale(scales);
              if (scale != null) next[id] = upscaledFileFor(id, scale).uri;
            }
            return next;
          });
        }
      } catch {
        // Non-fatal: the viewer just shows originals.
      }
    };
    void hydrate();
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
    async (item: VaultItem, scale: number = 2) => {
      if (item.type !== 'image') return;
      if (busyItemId) return;
      if (modelReady === false) return;

      // Immediate UI-level cap check (dims come from the DB snapshot; the
      // pipeline re-checks authoritatively after decode).
      if (item.width && item.height) {
        const cap = checkUpscaleCaps(item.width, item.height, scale, upscaleOutputBudget(scale));
        if (!cap.ok) {
          showNotice(
            cap.kind === 'input'
              ? 'Image is too large to enhance on this device.'
              : 'Too large to enhance — output would exceed the safety budget.'
          );
          return;
        }
      }

      // Fail closed under memory pressure: a viewer enhance that OOMs takes
      // the whole app down, a skipped one just shows the original.
      const hasHeadroom = await waitForMemoryHeadroom('viewer-enhance', { maxWaitMs: 15_000 });
      if (!hasHeadroom) {
        showNotice('Device memory is low — enhancement skipped to avoid a crash. Free some memory and try again.');
        return;
      }

      abortRef.current = false;
      const myRun = ++runIdRef.current;
      setBusyItemId(item.id);
      setBusyScale(scale);
      setProgress(null);
      diag.info('upscale', 'viewer run', { id: item.id, scale });
      await acquireKeepAlive('viewer-enhance', { label: 'Enhancing image…' });
      try {
        const media = mediaFileFor(item);
        const result = await upscaleImage(media.uri, {
          id: item.id,
          scale,
          maxOutputPixels: upscaleOutputBudget(scale),
          onProgress: (p) => {
            if (runIdRef.current === myRun) setProgress(p);
          },
          shouldAbort: () => abortRef.current || runIdRef.current !== myRun,
        });
        if (runIdRef.current === myRun) {
          setAvailableScales((m) => {
            const list = m[item.id] ?? [];
            return { ...m, [item.id]: list.includes(scale) ? list : [...list, scale] };
          });
          setDisplayPref((m) => ({ ...m, [item.id]: scale }));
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
        await releaseKeepAlive('viewer-enhance').catch(() => {});
        if (runIdRef.current === myRun) {
          setBusyItemId(null);
          setBusyScale(null);
          setProgress(null);
        }
      }
    },
    [busyItemId, modelReady, showNotice]
  );

  /** Back to the original; every scale's artifact is disposed (regenerable). */
  const revert = useCallback((itemId: string) => {
    setEnhanced((m) => {
      if (!(itemId in m)) return m;
      const next = { ...m };
      delete next[itemId];
      return next;
    });
    setAvailableScales((m) => {
      if (!(itemId in m)) return m;
      const next = { ...m };
      delete next[itemId];
      return next;
    });
    setDisplayPref((m) => {
      if (!(itemId in m)) return m;
      const next = { ...m };
      delete next[itemId];
      return next;
    });
    deleteUpscaledOutput(itemId, 2);
    deleteUpscaledOutput(itemId, 4);
  }, []);

  /** Switch which saved scale the viewer displays for an item. */
  const selectScale = useCallback(
    (itemId: string, scale: number) => {
      if (!availableScales[itemId]?.includes(scale)) return;
      setDisplayPref((m) => ({ ...m, [itemId]: scale }));
      setEnhanced((m) => ({ ...m, [itemId]: upscaledFileFor(itemId, scale).uri }));
    },
    [availableScales],
  );

  // Backgrounding cancels only when the foreground service is not holding
  // the process up — with it running, the encode finishes in the background.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active' && !isKeepAliveRunning()) cancel();
    });
    return () => sub.remove();
  }, [cancel]);

  // Leaving the viewer cancels.
  useEffect(() => () => cancel(), [cancel]);
  useEffect(() => () => {
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
  }, []);

  const eligibilityFor = useCallback(
    (item: VaultItem, scale: number = 2): EnhanceEligibility => {
      if (modelReady === null) return 'checking';
      if (modelReady === false) return 'unavailable';
      if (item.type !== 'image') return 'unavailable';
      if (item.width && item.height && !checkUpscaleCaps(item.width, item.height, scale, upscaleOutputBudget(scale)).ok) {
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
    busyScale,
    progress,
    enhanced,
    notice,
    run,
    revert,
    cancel,
    eligibilityFor,
    selectScale,
    isBusy: (itemId: string) => busyItemId === itemId,
    enhancedUri: (itemId: string) => enhanced[itemId] ?? null,
    /** True when a preserved version exists on disk (hydrated on mount). */
    hasEnhanced: (itemId: string) => enhanced[itemId] !== undefined,
    /** True when the given scale already has a finished output on disk. */
    hasScale: (itemId: string, scale: number) => availableScales[itemId]?.includes(scale) ?? false,
    /** Scale currently displayed for an item (user pick, else highest saved). */
    displayedScale: (itemId: string): number | null => {
      const scales = availableScales[itemId];
      if (!scales || scales.length === 0) return enhanced[itemId] ? 2 : null;
      const pref = displayPref[itemId];
      return pref && scales.includes(pref) ? pref : Math.max(...scales);
    },
  };
}
