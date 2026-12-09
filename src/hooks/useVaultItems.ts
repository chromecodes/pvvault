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

  useEffect(() => {
    let cancelled = false;
    // Flight-recorder: a `start` without a matching `end` in the exported log
    // is the fingerprint of the stuck-loading gray screen.
    diagSpan('gallery-load', `list ${type}`, { dataVersion, sortField, sortDir }, () =>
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
  }, [type, sortField, sortDir, dataVersion]);

  // Permanent-skeleton detector: if a load is still unresolved after 8s,
  // record it — cleanup clears the timer on resolution or re-run.
  useEffect(() => {
    if (!loading) return;
    const t = setTimeout(() => {
      diag.warn('gallery-load', 'still loading after 8s', {
        type,
        dataVersion,
        items: items.length,
      });
    }, 8000);
    return () => clearTimeout(t);
  }, [loading, dataVersion, type, items.length]);

  return { items, loading };
}
