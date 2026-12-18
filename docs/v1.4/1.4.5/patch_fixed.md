# 1.4.5 — Stories miss images: fixed

## Release

- Version: **1.4.5**
- `versionCode`: **34**
- Release date: **2026-12-18**
- APK: `PVVault-1.4.5-34.apk`

## Root causes (confirmed on device)

Vault: 100 images, indexed 100/100, grouping threshold at loosest (0.55).
Stories on 1.4.4: 14 stories × 2 frames = **28 of 100** grouped.

1. Bucket/pivot approximation in the full builder lost cross-bucket
   pairs (similar items whose pivots were dissimilar never unioned).
2. Pending singles were capped at 200 while `known` still marked dropped
   singles processed — permanently excluded from all later incremental
   passes (main risk on the former 8,632-image vault).
3. Incremental story matching used only ≤8 reps per story.

## Implemented

- Full build clusters with **exact all-pairs union-find for n ≤ 600**
  (bucket path retained above); algo version 2→3 forces one full rebuild.
- `PENDING_CAP` 200 → 100000 (ids only); reconcile delta pair-checks
  restricted to pairs involving a fresh frame (unmatched/stranded) or
  exactly one heal id — pending×pending and heal×heal are not rechecked
  incrementally (full rebuild rechecks), keeping cost O(pending × fresh).
- Legacy dropped singles heal on the next incremental pass
  (known − stories − pending, detected in `runIncremental`).
- `MAX_REPS` 8 → 16.
- Stories header now shows coverage: "N stories · X of M images grouped".

## Verification

- `npx tsc --noEmit`, `npx expo lint` — passed.
- `npx vitest run` — **31 files, 350 tests passed** (4 new reconcile
  tests: uncapped retention + oldest-single pairing, heal pairing,
  heal×heal and pending×pending restrictions).
- Release build — **BUILD SUCCESSFUL** in the 4 GiB scope (cold-cache
  OOM retries, incremental completion).
- `apksigner verify` — v2.
- Live manifest — vc **34**, SHA-256
  `ad39eb604a4a00560c5f4f83fa4822778931e8b20912ad73ace42862ba2adff4`,
  size **135726046**; matches local/published; HEAD 200.
- Device A/B (Nord, `adb install -r` preserves vault, same 100 images,
  same 0.55 threshold): 1.4.4 = 14 stories / 28 grouped → 1.4.5 =
  **9 stories / 50 grouped** (largest: 23-frame seascape story).
  Remaining 50 are genuine singles at this threshold.
