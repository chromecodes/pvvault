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

Full docs live in [`docs/`](./docs/README.md):

- [Architecture](./docs/architecture.md) · [Features](./docs/features.md) ·
  [Stories algorithm](./docs/stories.md) · [Data model](./docs/data-model.md) ·
  [Security](./docs/security.md) · [Development](./docs/development.md)
- [Build log](./docs/logs/build-log.md) · [Error log](./docs/logs/error-log.md) ·
  [Changelog](./CHANGELOG.md)
- [Build log](./docs/logs/build-log.md) · [Error log](./docs/logs/error-log.md) ·
  [Changelog](./CHANGELOG.md)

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
