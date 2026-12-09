# Architecture

## Directory map

```
src/
  app/                     expo-router routes (file = screen)
    _layout.tsx            root: vault init, app lock, error boundary, theme
    (tabs)/
      _layout.tsx          bottom tab bar
      index.tsx            Images        → <GalleryScreen type="image">
      videos.tsx           Videos        → <GalleryScreen type="video">
      stories.tsx          Stories grid + export
      folders.tsx          Folder overview
      settings.tsx         Preferences, index, security, backup
    folder/[id].tsx        One folder: subfolders + media grid
    story/[key].tsx        Story player (paged MP4 shorts) + timeline ribbon
    duplicates.tsx         Duplicate groups: keep one / delete rest
  components/              Reusable UI (see below)
  hooks/                   Data + interaction hooks
  lib/                     Pure logic + platform glue
modules/
  story-encoder/           Native Android MediaCodec H.264 encoder
plugins/
  with-vault-security.js   Config plugin: android:allowBackup=false
```

### Components

| Component | Role |
|---|---|
| `GalleryScreen` | Shared image/video browser (grid, masonry, list), selection, drag-select, sort, viewer/import wiring |
| `ViewerModal` | Full-screen pager viewer; image zoom; custom video player; **Info sheet** (metadata + copy) |
| `MergeSheet` | Pick another story to merge into the current one |
| `VideoPlayer` | Custom player: double-tap seek, brightness/volume drag, speed, rotate, pinch-zoom |
| `TimelineRibbon` | Story timeline: drag reorder, pin/ref modes, swap references, group dividers |
| `ExportSheet` | Render a story → save to Videos / device (SAF) / share |
| `Thumb` | Vault thumbnail (expo-image) + duration badge |
| `ScreenHeader` | Shared header (title, subtitle, round action buttons) |
| `AppLock` | Biometric / device-credential gate |
| `Skeleton` | Shimmer placeholders (stories, grids, player) |
| `motion.tsx` | Shared motion: staggered entrances, sheet/dialog transitions, spring press feedback |
| `ImportProgressOverlay`, `FolderPickerModal`, `TextInputModal`, `ZoomableImage` | Import progress, move-to-folder, input, image zoom |

### Hooks

| Hook | Role |
|---|---|
| `useVaultItems` | List media of a type, reload on sort/pref/`dataVersion` change (`{ items, loading }`) |
| `useDragSelection` | Hold-and-drag multi-select for grids (layout-agnostic via `resolveIndex`) |
| `useDuplicates` | Live duplicate summary for the badge |

### Lib

| Module | Role |
|---|---|
| `db.ts` | SQLCipher DB, schema/migrations, all queries (items, folders, pins, orders, duplicates, backup rows) |
| `vault.ts` | Import pipeline (picker + zip), storage paths, delete/wipe, legacy migration |
| `crypto.ts` | Master key (Keystore), AES-256-GCM helpers, SHA-256 streaming, scrypt |
| `embeddings.ts` | TFLite MobileNetV2 embeddings, k-NN ranking, backfill |
| `stories.ts` | Clustering (union-find) + `buildStories`; merges user merge-groups into clusters |
| `story-merge.ts` | Merges two stories: plan, re-order, persist merge group + pins/order |
| `story-order.ts` | Pure ordering: NN chain, reference groups, reorder, saved-order overlay |
| `exif.ts` | Dependency-free EXIF/TIFF reader |
| `metadata.ts` | EXIF + sidecar extraction, `parseFileMeta` |
| `encoder.ts` | Wraps the native encoder, cache key, in-flight dedupe |
| `story-export.ts` | Build + save/share a story MP4 |
| `backup.ts` | Passphrase-encrypted vault export/restore |
| `store.ts` | Zustand stores (vault prefs, stories) + prefs load |
| `theme.ts` | Theme presets, live palette, density-aware `createThemedStyles`, spacing, radius, shadow |
| `format.ts` / `imageDims.ts` / `nav.ts` / `polyfills.ts` | Formatting, header-only image dims, safe `goBack`, runtime polyfills |

## State

Two Zustand stores (`src/lib/store.ts`):

- **`useVaultStore`** — UI prefs mirrored from the encrypted DB
  (`viewMode`, `sortField/Dir`, `gridStyle`, `columns`, `monthFilter`,
  similarity source, `appLock`, story settings) plus `dataVersion` (bumped when
  vault contents change) and `bump()`.
- **`useStoriesStore`** — `stories`, `building`, `builtKey`, and `rebuild()`
  (coalescing + cache-aware; see [stories.md](./stories.md)).

Prefs are persisted through `setSetting`/`getSetting` (SQLCipher `settings`
table); `loadPrefs()` hydrates the store at launch.

## Data flows

### Import (picker)
```
ImagePicker → ImportFile[] → importFiles()
  ├─ sha256File()                 → content hash (duplicate grouping)
  ├─ copy original bytes          → vault/files/<id>.<ext>
  ├─ thumbnail (manipulator/video)→ vault/thumbs/<id>.th.jpg
  ├─ EXIF + sidecar parse         → items.meta_json (+ vault/files/<id>.meta.*)
  ├─ insertItem()                 → SQLCipher row
  └─ computeAndStoreEmbedding()   → items.embedding (images)
→ bump() → galleries reload
```

### Import (zip)
`importZip()` **streams** the archive entry-by-entry to a staging directory
(fflate `Unzip`, bounded memory — no whole-archive load), preserves folder
structure (`ensureFolderPath`), associates `<name>.info.json`/`.txt` sidecars
with their media, and runs each staged file through `importFiles()`.

### Similarity sort
`rankBySimilarityTo(source)` loads all embeddings, computes cosine (dot) against
the source vector, returns `rankedIds` + similarity map. `GalleryScreen` reorders
its display list and shows a `%` badge per item.

### Opinionated details
- Motion is centralized in `components/motion.tsx`: ~240 ms ease-out entrances,
  capped list stagger, slide/fade sheets, scale-in dialogs and spring presses.
  Root navigation slides/fades via React Navigation `animation` options.
- Appearance is centralized in `lib/theme.ts`: `themeId` + `density` are persisted
  in the store; `createThemedStyles` remaps authored color tokens and tightens
  spacing in compact mode. Navigation/tab palettes follow `useThemePalette`.
- Media is **not** re-encrypted per file; it lives in the app sandbox and the
  metadata DB is SQLCipher-encrypted. See [security.md](./security.md).
- `dataVersion` is the single invalidation signal for all lists.
- Long, potentially janky work (clustering, encoding, import) yields to the loop
  or runs natively.

## Native modules

| Module | Purpose |
|---|---|
| `expo-sqlite` (SQLCipher) | Encrypted metadata/embeddings DB |
| `expo-secure-store` | Master key in the hardware Keystore |
| `react-native-quick-crypto` | AES-GCM, SHA-256, scrypt |
| `react-native-fast-tflite` | On-device MobileNetV2 embeddings |
| `react-native-quick-base64`, `react-native-nitro-modules` | Peers of quick-crypto |
| `expo-video` / `expo-video-thumbnails` | Playback + thumbnails |
| `expo-image-manipulator` / `expo-image` | Thumbnails + rendering |
| `expo-local-authentication` | App lock |
| `expo-clipboard` / `expo-screen-orientation` / `expo-screen-capture` | Copy, rotate, FLAG_SECURE |
| `expo-file-system` / `expo-sharing` | Files, SAF, share sheet |
| `story-encoder` (local) | MediaCodec H.264 + EGL composition |

> Native modules can't be added at runtime — after adding one, rebuild the dev
> client (`npx expo run:android`).
