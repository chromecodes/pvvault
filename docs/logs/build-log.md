# Build log

Chronological record of build / verification runs. Environment: Node 26,
pnpm, Expo SDK 58, Hermes, dev client target Android.

Legend: ✅ pass · ⚠️ warning · ❌ fail

> See also: [Changelog](../../CHANGELOG.md) · [Error log](./error-log.md) · [Docs index](../README.md)

---

## 2026-11-13 → 2026-11-14 — v1.0.0 hardening

### Quality gates (final)
| Run | Command | Result |
|---|---|---|
| Typecheck | `npx tsc --noEmit` | ✅ exit 0 |
| Lint | `npx expo lint` | ✅ 0 problems |
| Unit tests | `npx vitest run` | ✅ 4 files · 19 tests |
| Health | `npx expo-doctor` | ✅ 20/20 checks |
| Production bundle | `npx expo export -p android` | ✅ exit 0 · Hermes `.hbc` ~6 MB |

### Bundle checks (dev, during development)
Metro was queried repeatedly to confirm the app still transforms/compiles after
each change:

```
curl .../node_modules/expo-router/entry.bundle?platform=android&dev=true... → HTTP 200
```

Notable bundles (bytes) as the app grew:

| Stage | Bundle size |
|---|---|
| Story ordering + drag-select rework | 12,334,047 |
| Reference-group model | 12,386,961 |
| Duplicates + metadata | 12,467,203 |
| Video player + Videos tab | 12,510,253 |
| App lock + backup + docs | (production `.hbc` 6 MB) |

### Dependency changes
- **Added**: `exifr` (later removed), `expo-clipboard`, `expo-screen-orientation`,
  `expo-local-authentication`, `vitest` (dev).
- **Removed**: `@expo/ui`, `expo-glass-effect`, `expo-symbols`, `expo-web-browser`,
  `exifr`.
- **Aligned** (`npx expo install --fix`): all Expo packages to SDK-58 patch
  versions + `react-native-safe-area-context` ~5.11.1. `--fix` also registered the
  `expo-font`, `expo-sharing`, `expo-status-bar`, `expo-video` config plugins in
  `app.json`.

### `expo-doctor`
- First run: ❌ 2 checks failed — unused-package warnings + version mismatches.
- After cleanup + `expo install --fix` + excluding `story-encoder` (local) and
  `react-native-fast-tflite`: ✅ **20/20**.

### Branding
- Generated placeholder icon (parabolic "V") with PIL at 4× supersampling:
  `icon.png` (1024²), `android-icon-{foreground,background}.png` (512²),
  `android-icon-monochrome.png` (432²), `splash-icon.png` (512²), `favicon.png` (48²).
  Verified via a composite preview (first pass had a stray highlight bar →
  regenerated with per-arm highlight).

### Dev server
```
tmux new -s expo 'npx expo start --dev-client --port 8081'
curl http://localhost:8081/ -H 'expo-platform: android' → manifest JSON (ok)
```

### Pending
- **Native dev build required** — `expo-clipboard`, `expo-screen-orientation`,
  `expo-local-authentication` are native modules not in the last installed client:
  `npx expo run:android` (or an EAS dev build) before on-device testing.
- `eas.json` profiles + store build not yet created.
