# PVVault

A private, on-device vault for images and videos. Nothing leaves the phone.

## What it does

- **Private media vault** — imports go into the app's private sandbox (no MediaStore, no
  cloud backup). The metadata database is SQLCipher-encrypted.
- **On-device AI grouping** — every image gets a TFLite embedding on import, so the app can
  find visually similar shots (`Sort vault by similar`) and cluster them into **Stories**.
- **Stories** — a cluster ordered into a flowing video: reference (pinned) frames anchor the
  sequence, each followed by its most-similar frames, then the remaining frames. Reorder or
  swap references, then export the result.
- **Video export** — render a story as an MP4 and save it to the device, share it, or keep it
  in the app's Videos tab.
- **Duplicates** — identical files are detected and grouped so you can keep one and delete the rest.
- **File info** — camera/EXIF (make, lens, exposure, GPS…), AI generation metadata, and any
  sidecar file that travelled with the media, all copyable per field.
- **Custom video player** — double-tap to seek, drag for brightness/volume, speed, rotate, zoom.

## Documentation

Versioned docs live in `docs/` (v1 index: [`docs/v1.0/README.md`](./docs/v1.0/README.md)):

- **v1 reference** — [Architecture](./docs/v1.0/architecture.md) · [Features](./docs/v1.0/features.md) ·
  [Stories algorithm](./docs/v1.0/stories.md) · [Data model](./docs/v1.0/data-model.md) ·
  [Security](./docs/v1.0/security.md) · [Development](./docs/v1.0/development.md)
- **Standing rules** (`rules/`, normative — kept separate from the docs above;
  AGENTS.md indexes which to read per task):
  [Docs & patch workflow](./rules/docs-workflow.md) ·
  [Expo rules](./rules/expo.md) ·
  [Deployment rule](./rules/deployment.md) · [Build rules](./rules/build-rules.md)
- **v1.1 — in-vault search**: [plan + implementation](./docs/v1.1/PLAN.md)
- **v1.2 — upscaling / Enhance**: [plan](./docs/v1.2/plan.md) ·
  [execution plan (queue)](./docs/v1.2/execution-plan-queue.md) ·
  [phase 1 notes](./docs/v1.2/phase-1-notes.md) ·
  [phase 3 notes](./docs/v1.2/phase-3-notes.md)
- **v1.2.x patches** (each folder: issue / plan / fixed; 1.2.1–1.2.4 are
  backfilled records — the patches predate the docs rule):
  [1.2.1](./docs/v1.2/1.2.1/patch_fixed.md) ·
  [1.2.2](./docs/v1.2/1.2.2/patch_fixed.md) (never published as an APK —
  folded into 1.2.3) ·
  [1.2.3](./docs/v1.2/1.2.3/patch_fixed.md) ·
  [1.2.4](./docs/v1.2/1.2.4/patch_fixed.md)
- **v1.2.5 — stories build cache (patch)**: [patch issue](./docs/v1.2/1.2.5/patch_issue.md) ·
  [patch plan](./docs/v1.2/1.2.5/patch_plan.md) · [patch fixed](./docs/v1.2/1.2.5/patch_fixed.md)
- **Logs** — [error log](./docs/v1.2/logs/error-log.md) · [build log](./docs/v1.2/logs/build-log.md)
  (earlier captures per version under `docs/v*/logs/`)
- [Changelog](./CHANGELOG.md)

## Stack

Expo SDK 58 (dev client) · React Native 0.88 · TypeScript · expo-router · Zustand ·
expo-sqlite (SQLCipher) · expo-video · react-native-gesture-handler/reanimated ·
react-native-fast-tflite · @shopify/flash-list.

## Layout

```
src/app            expo-router routes (tabs: Images / Videos / Stories / Folders / Settings)
src/components     UI (gallery, viewer, timeline, export sheet, video player, skeletons)
src/hooks          data + interaction hooks
src/lib            db, vault import, embeddings, stories, exif/metadata, crypto, theme
modules/story-encoder  native MediaCodec H.264 story encoder
plugins            config plugins (security)
```

## Develop

```bash
npx expo start                # dev server
npx expo run:android          # native dev build (required for native modules)
npx expo lint                 # eslint
npx tsc --noEmit              # typecheck
npx expo-doctor               # dependency/config health
```

Native modules added since the last build (e.g. `expo-clipboard`, `expo-screen-orientation`)
require a fresh dev build.

## Security model

- Media files live in `<app documents>/pvvault/`, invisible to other apps and excluded from
  Android auto-backup (`allowBackup=false`); they are protected by the OS app sandbox and
  device file-based encryption.
- The metadata/embedding database is SQLCipher-encrypted with a key held in the hardware
  Keystore (`expo-secure-store`).
- `FLAG_SECURE` blocks screenshots and the recents preview (`expo-screen-capture`).

## License

Licensed under the [PolyForm Noncommercial License 1.0.0](./LICENSE) — free to use, modify,
and share for personal and noncommercial purposes. Commercial use is not permitted without
separate written permission from the copyright holder.
