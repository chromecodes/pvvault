import { useEffect, useState } from 'react';
import { listItems } from '@/lib/db';
import { diag, diagSpan } from '@/lib/diag-log';
import { useVaultStore } from '@/lib/store';
import type { MediaType, VaultItem } from '@/lib/types';

/** Loads items of a type, re-sorting and reloading on prefs / dataVersion changes. */
export function useVaultItems(type: MediaType): { items: VaultItem[]; loading: boolean } {
  const sortField = useVaultStore((s) => s.sortField);
  const sortDir = useVaultStore((s) => s.sortDir);
  const dataVersion = useVaultStore((s) => s.dataVersion);
  const [items, setItems] = useState<VaultItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [retryNonce, setRetryNonce] = useState(0);

  useEffect(() => {
    let cancelled = false;
    // Flight-recorder: a `start` without a matching `end` in the exported log
    // is the fingerprint of the stuck-loading gray screen.
    diagSpan('gallery-load', `list ${type}`, { dataVersion, sortField, sortDir, retryNonce }, () =>
      listItems(type, sortField, sortDir)
    )
      .then((rows) => {
        if (cancelled) return;
        setItems(rows);
        setLoading(false);
      })
      .catch((e) => {
        console.warn('listItems failed', e);
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [type, sortField, sortDir, dataVersion, retryNonce]);

  // Self-healing: if a load is unresolved after 5s (a discarded query — e.g.
  // its native callback lost during a back-gesture transition — or a lost
  // race), retry instead of showing skeletons until the app is killed.
  useEffect(() => {
    if (!loading) return;
    const t = setTimeout(() => {
      diag.warn('gallery-load', 'load unresolved after 5s — retrying', {
        type,
        dataVersion,
        items: items.length,
      });
      setRetryNonce((n) => n + 1);
    }, 5000);
    return () => clearTimeout(t);
  }, [loading, dataVersion, type, items.length]);

  return { items, loading };
}
