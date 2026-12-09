import { useEffect, useState } from 'react';
import { duplicateSummary } from '@/lib/db';
import { useVaultStore } from '@/lib/store';
import type { DuplicateSummary, MediaType } from '@/lib/types';

/** Live duplicate summary for a media type, refreshed when the vault changes. */
export function useDuplicateSummary(type: MediaType): DuplicateSummary {
  const dataVersion = useVaultStore((s) => s.dataVersion);
  const [summary, setSummary] = useState<DuplicateSummary>({ groups: 0, items: 0, bytes: 0 });

  useEffect(() => {
    let alive = true;
    duplicateSummary(type)
      .then((s) => {
        if (alive) setSummary(s);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [type, dataVersion]);

  return summary;
}
