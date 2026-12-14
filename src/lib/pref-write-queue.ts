/**
 * Serialized write-behind queue for UI prefs.
 *
 * Setters update Zustand synchronously but must not interleave SQLCipher writes
 * (or lose them when a slider fires dozens of values). Writes drain strictly in
 * call order on one chain; `flush()` is awaited when the app backgrounds, so a
 * process kill cannot take the latest prefs with it.
 */

export type SettingWriter = (key: string, value: string) => Promise<void>;

export interface PrefWriteQueue {
  /** Enqueue a write; the queue drains itself. */
  queue(key: string, value: string): void;
  /** Resolves once every queued write (including ones added meanwhile) ran. */
  flush(): Promise<void>;
  /** Number of writes not yet attempted (tests/diagnostics). */
  pending(): number;
}

export function createPrefWriteQueue(write: SettingWriter): PrefWriteQueue {
  const items: { key: string; value: string }[] = [];
  let draining: Promise<void> | null = null;

  const drain = (): Promise<void> => {
    if (draining) return draining;
    draining = (async () => {
      try {
        while (items.length > 0) {
          const next = items.shift()!;
          try {
            await write(next.key, next.value);
          } catch (e) {
            // A failed pref write must not wedge every later pref.
            console.warn(`pref write failed (${next.key})`, e);
          }
        }
      } finally {
        draining = null;
        // A push can land between the last loop check and this microtask.
        if (items.length > 0) void drain();
      }
    })();
    return draining;
  };

  return {
    queue(key, value) {
      items.push({ key, value });
      void drain();
    },
    async flush() {
      // Loop because a writer may enqueue while we await the current drain.
      while (draining || items.length > 0) {
        await drain();
      }
    },
    pending: () => items.length,
  };
}
