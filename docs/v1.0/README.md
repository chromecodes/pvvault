# PVVault — Documentation

Private, on-device vault for images and videos, with on-device AI grouping
(similarity search + "Stories") and a native video encoder.

| Doc | What's inside |
|---|---|
| [architecture.md](./architecture.md) | Layers, directory map, data flows, state, native modules |
| [features.md](./features.md) | Every feature, screen by screen, and how it works |
| [stories.md](./stories.md) | The story ordering algorithm (references, segments, caching) |
| [data-model.md](./data-model.md) | SQLite schema, migrations, TypeScript types |
| [security.md](./security.md) | Threat model, storage, app lock, encrypted backup format |
| [development.md](./development.md) | Setup, commands, native builds, tests, conventions, release |
| [logs/build-log.md](./logs/build-log.md) | Verification/build history: checks, exports, dependency ops, assets |
| [logs/error-log.md](./logs/error-log.md) | Every bug/crash/warning hit while building v1, with root cause + fix |
| [`../CHANGELOG.md`](../CHANGELOG.md) | Versioned changelog (v1.0.0 + initial MVP) |
| [logs/build-log.md](./logs/build-log.md) | Build / verification history |
| [logs/error-log.md](./logs/error-log.md) | Bugs hit during development + root causes + fixes |
| [../CHANGELOG.md](../CHANGELOG.md) | Release notes |

## 30-second overview

```
Import ──▶ vault files (app sandbox)  +  SQLCipher DB row  +  TFLite embedding
                                       │
              ┌────────────────────────┼─────────────────────────┐
              ▼                        ▼                         ▼
        Browse (grid/list)      Similarity sort            Stories (clusters)
              │                        │                         │
        Viewer / player          k-NN reorder            NN-chain + references
        metadata, zoom                                       │
                                                       native H.264 encode
                                                             │
                                               export / save to Videos
```

- **Stack**: Expo SDK 58 (dev client), React Native 0.88, TypeScript,
  expo-router, Zustand, expo-sqlite (SQLCipher), expo-video, gesture-handler +
  reanimated, `react-native-fast-tflite`, `@shopify/flash-list`.
- **Packages**: `src/app` routes, `src/components` UI, `src/hooks` data/interaction,
  `src/lib` logic, `modules/story-encoder` native encoder, `plugins` config plugins.
- **Version**: 1.0.0 · Android (`com.pvvault.app`).

## Quick start

```bash
npx expo run:android     # build + install the dev client (required: native modules)
npx expo start           # dev server only (if the client is already installed)
```

Health checks:

```bash
npx tsc --noEmit && npx expo lint && npx vitest run && npx expo-doctor
```
