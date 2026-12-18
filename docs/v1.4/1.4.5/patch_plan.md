# 1.4.5 — Stories completeness: plan

## Scope

- `stories.ts`: exact all-pairs union-find for n ≤ EXACT_PAIR_LIMIT (600)
  in the full build; bucket approximation retained above it.
- `story-cache.ts`: PENDING_CAP 200 → 100000 (ids-only payload);
  MAX_REPS 8 → 16; STORY_ALGO_VERSION 2 → 3 (one full rebuild on upgrade);
  reconcile pair-checks restricted to pairs involving a fresh frame
  (unmatched/stranded) or exactly one heal id — pending×pending and
  heal×heal are not rechecked in delta passes (full rebuild rechecks).
- `store.ts` runIncremental: legacy dropped ids (known but in neither
  stories nor pending) are detected, merged into pending candidates with
  healIds, and re-admitted in one pass.
- `stories.tsx`: header subtitle shows grouped coverage
  ("N stories · X of M images grouped") once indexing coverage is known.
- Unit tests: uncapped pending retention + oldest-single pairing,
  heal pairing, heal×heal and pending×pending restrictions.

## Verification

1. `npx tsc --noEmit`, `npx expo lint`, `npx vitest run`.
2. Scoped release build (4 GiB), `apksigner verify`, atomic publish,
   live manifest + HEAD checks.
3. Device A/B (Nord, wireless adb, `adb install -r` preserves vault):
   before = 14 stories / 28 of 100 frames at threshold 0.55 (1.4.4);
   after = open Stories once (algo bump forces full rebuild): compare
   story count and grouped coverage in the new header.
4. Write `patch_fixed.md` after verification + publication.
