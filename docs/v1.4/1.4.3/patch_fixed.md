# 1.4.3 — Video viewer controls blocked + vault wipe leaves cache: fixed

## Release

- Version: **1.4.3**
- `versionCode`: **32**
- Release date: **2026-12-18**
- APK: `PVVault-1.4.3-32.apk`

## Implemented

- Active video page now renders directly in `ViewerModal` instead of inside
  the disabled Android `PagerView`; viewer chrome and every interactive
  `VideoPlayer` overlay carry explicit Android touch `zIndex`, so the
  full-stage gesture/native video layer can no longer win button taps.
- `wipeVault()` now empties the **entire** OS app cache (`Paths.cache`)
  instead of only `zip-import-*` / `zip-queue-src` / `stories`. Nothing
  durable lives in cache (queue archives are in documents); the image
  cache, manipulator/transcode temps, backup staging and downloaded update
  APK all regenerate or re-download. Previously a vault wipe left ~0.97 GiB
  of decrypted vault imagery in Storage's "Other cache" (admin report;
  `dumpsys diskstats` app-cache size 1,043,050,496 B on the Nord).

## Verification

- `npx tsc --noEmit` — passed.
- `npx expo lint` — passed.
- `npx vitest run` — **31 files, 346 tests passed**.
- Release build — **BUILD SUCCESSFUL in 2m 26s** inside the 4 GiB scope
  (first attempts OOM-terminated cold after prebuild cleared caches;
  standalone `expo export` + incremental retries completed at the cap).
- `apksigner verify --verbose --print-certs` — passed, v2, CN=PVVault.
- Live manifest — versionCode **32**, SHA-256
  `84d819f8ee860228e361a6be1838285d3d80a7eab3d905ba8fe668c8aaec7fc7`,
  size **135718858** bytes; both match the local/published APK. APK HEAD —
  **HTTP 200**, matching `content-length`.
- Device QA (Nord AC2001, wireless adb, `adb install -r`): video
  `1000506541.mp4` opens; surface tap shows chrome; **Adjust opens the
  adjustments panel**, **Vivid preset applies** (Contrast 1.15,
  Saturation 1.50), **Close viewer returns to the grid** — the 1.4.2
  blocked-touch repro is fixed.
- Cache fix device QA: pre-wipe app-cache size measured on the Nord
  (1,043,050,496 B). The wipe itself was **not** re-run on-device: the
  vault currently holds 8,632 images + 1 video, so the confirming wipe is
  left to the admin (delete vault → Storage "Other cache" should read 0 B).

## Logs note (admin request)

The diagnostics export (1,055 lines, copied from System → Copy log) contains
no wipe events: `vault.ts` and `privacy.tsx` emit no `diag` calls, so a wipe
leaves at most a navigation route entry. Last-wipe timing/progress is not
recoverable from logs; future wipes would need explicit diag instrumentation.
