import { useEffect, useState } from 'react';
import { listItems } from '@/lib/db';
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
    listItems(type, sortField, sortDir)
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

  return { items, loading };
}
