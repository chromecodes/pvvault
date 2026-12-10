# Changelog

All notable changes to PVVault. Format follows [Keep a Changelog](https://keepachangelog.com/);
versioning is [SemVer](https://semver.org/).

## [1.0.1] - 2026-12-10

### Added
- **Background multi-zip import** — pick many `.zip` archives at once (Folders tab
  or inside a folder); they import strictly one at a time in the background while
  the vault stays usable, driven by a non-blocking progress banner and a new
  **Import queue** screen (per-archive status, live progress, cancel, clear
  finished).
- **Resumable imports** — the queue and per-entry progress persist in the
  encrypted database (schema v10); if the app is killed mid-import, unfinished
  archives resume on the next launch without re-importing completed files.
- **Device-safe pacing** — streaming extraction with event-loop yields between
  chunks/files; TFLite embeddings are deferred to a low-priority backfill pass
  after each archive, so the heaviest CPU work never overlaps extraction.
- **Update channel baked in** — `extra.updateManifestUrl` now points at the
  self-hosted Tailscale update server, enabling in-app patch updates.

## [Unreleased]

### Added
- **Favorites** — star images with a heart in the viewer (shared by every
  gallery and folder screen); a heart filter in the Images/Videos header shows
  only favorites, and favorited items carry a small heart badge on their grid
  thumbnails. Stored in the encrypted DB (schema v12) and included in backups.
- **Fast scroll extender** — a finger-friendly drag handle on the right edge of
  the Images/Videos/folder galleries (appears from 30 items); dragging jumps
  proportionally through the list with a live month bubble (e.g. "Mar 2024").
- **On-device diagnostics flight recorder** — Settings → Diagnostics: a rolling
  activity log (screen navigation, gallery/folder/story load timings, import
  queue transitions, app lifecycle, low-memory warnings, JS-timer heartbeat
  gaps, and crash traces) persisted in the encrypted DB (schema v11) and
  exportable via Copy or Share. Built to trace the intermittent gray screen.
- **Stuck-loading detection + self-healing** — gallery and folder loads log
  start/end/fail with durations, warn when unresolved past 5s, and then retry
  automatically instead of showing permanent skeletons; the Stories screen
  logs its focus rAF scheduling with a timer fallback, exposing and surviving
  stalled JS-timer callbacks.
- **Update prompt on open** — the launch update check now fires earlier and
  re-checks on every return to the foreground; when a newer standalone APK is
  available, a slide-up sheet shows the release notes (changelog) with a
  **Download update** action (live progress, SHA-256 verified) and **Not now**
  (remembers the dismissed version — a newer build re-prompts).

### Changed
- **Indexing held until the whole import queue drains** — TFLite embeddings no
  longer run after every archive; one low-priority indexing pass covers all
  imported archives (plus anything left un-embedded by a crash) once the last
  zip finishes.

### Added
- **OTA app updates** — added `expo-updates` and **Settings → App updates** to
  check the configured EAS Update channel, download an available bundle, and
  restart into it. Includes `app.json` runtime/channel config and `eas.json`
  development/preview/production profiles.
- **Standalone APK updates** — **Settings → Standalone APK** checks an HTTPS
  `update.json`, downloads a signed APK with progress, and launches Android's
  installer via `expo-intent-launcher`. Added `expo-application`,
  `REQUEST_INSTALL_PACKAGES`, APK build types in `eas.json`, and
  `docs/update-manifest.example.json`.
- **APK update hardening** — manifests now require a 64-hex `sha256`; downloads
  are verified (size + digest via `sha256File`) before the installer opens, and
  mismatched APKs are deleted. Plain HTTP is allowed only for private/LAN hosts;
  stale cached APKs are cleaned up. Updates are offered whenever
  `versionCode` is newer (a `minSupportedVersionCode` check no longer hides
  them). Added `scripts/serve-update.mjs` (zero-dependency publisher/server), a
  launch-time update check, a runtime-editable update-server URL, and an
  "Install unknown apps" settings shortcut. Vitest coverage for the updater.

### Fixed
- **Release APK build** — set `web.output` to `static`; the `"server"` SSR export
  pulled native-only modules into the server bundle and failed
  `:app:createBundleReleaseJsAndAssets` with `getEnforcing` of undefined.

### Fixed
- **Theme icons update immediately** — appearance changes now notify screens via
  `appearanceVersion` without incrementing `dataVersion`, so icons repaint
  without an app restart and without re-clustering stories.
- **Story navigation lag** — story rebuilding is deferred until after the
  navigation frame, and appearance changes no longer trigger unnecessary rebuilds.
- **Drag-select hitboxes** now account for FlashList item coordinates excluding
  the list header, so dragging selects the cell actually under the finger.
- **File info sheet** uses 92% of screen height with a flexing scroll area.

### Added
- **Appearance customization** — Settings now includes seven theme presets
  (Violet/Slate grey/Dim black/Ocean/Emerald/Sunset/Rose), Cozy/Compact layout density, and default
  gallery column/shape controls. Themes apply live via `themeId`/`density` in the
  encrypted preferences store; `createThemedStyles` remaps styles and inline
  accents, and navigation/tab palettes follow the selected theme.
- **Motion system** — shared, GPU-driven UI motion (`components/motion.tsx`):
  capped staggered list entrances, slide/fade bottom sheets (with animated
  dismiss), scale-in dialogs, and spring press feedback. Screen headers animate
  in, story cards/pages fade in, and root/tabs use slide/fade transitions.
- **Merge stories** — a git-merge action in the story player opens a sheet listing
  the other stories; picking one folds it into the current story: member sets
  union (A's frames first), references from both are kept (A's first), and the
  combined sequence is re-grouped around them. The merge persists in a new
  `story_merges` table (DB v9), so clustering keeps the combined story together
  across rebuilds and grouping-threshold changes. Source stories' pin/order rows
  are cleaned up. (`src/lib/story-merge.ts`, `src/components/MergeSheet.tsx`.)

## [1.0.0] — 2026-11-13

The v1 feature build: private media vault, on-device similarity + Stories, a
custom video player, duplicates, metadata, app lock, and an encrypted backup.

### Added

- **Stories (reworked model)** — reference frames now *group* the sequence instead
  of filtering it. Order is `[ref₁ …its matches] [ref₂ …its matches] … [remaining]`;
  a frame shared by several references joins the **closest** one, and nothing is
  dropped. Pure logic in `src/lib/story-order.ts` (`orderClusterWithGroups`,
  `chainOrder`, `reorderWithinGroups`).
- **Reference swap** — a Swap mode in the timeline ribbon to exchange two
  reference positions (children follow their reference).
- **Stories build cache** — `rebuild(threshold, pin, dataVersion, force?)` keyed
  by `dataVersion|threshold|pin`; the Stories tab rebuilds **only on focus when a
  setting or the vault changed**, coalesces bursts, and reuses the cache otherwise.
- **Staged story export** — reorder/pin/swap no longer re-encode; the video is
  rendered on first open or when **Rebuild** is pressed.
- **Export sheet** — Save to **Videos** (in-app), Save to device (Android SAF), or
  Share. `src/components/ExportSheet.tsx`, `src/lib/story-export.ts`.
- **Duplicates** — content-hash grouping; a badge on the Images header opens a
  Duplicates screen where you keep one copy and delete the rest (per group or all).
  `src/app/duplicates.tsx`, `useDuplicateSummary`.
- **Metadata & file info** — dependency-free EXIF reader (`src/lib/exif.ts`) and
  sidecar extraction (`src/lib/metadata.ts`). Sidecar files (`*.info.json`,
  `*.txt`, …) are parsed, flattened, and **saved with the item**; the Info sheet
  lists File / EXIF / Metadata sections with **per-field copy** and **Copy all**.
- **Custom video player** (`src/components/VideoPlayer.tsx`) — tap-to-toggle
  chrome, double-tap sides to seek ±10 s, drag-left brightness / drag-right
  volume, pinch-zoom, speed cycle, mute, rotate (landscape), draggable seek bar.
- **Dedicated Videos tab UI** — single-column 16:9 video cards instead of the image grid.
- **App lock** — `src/components/AppLock.tsx` with `expo-local-authentication`;
  re-locks on background; toggle in Settings → Security.
- **Encrypted backup** — passphrase → scrypt → AES-256-GCM over a zip of rows +
  media (`src/lib/backup.ts`); Settings → Backup export/restore.
- **Skeleton loaders** — `src/components/Skeleton.tsx` used by the Stories grid,
  media grids, folders, and the story player.
- **Error boundary** — root `ErrorBoundary` in `src/app/_layout.tsx`.
- **Tests** — vitest suite (`src/lib/__tests__/`) covering story ordering, EXIF,
  metadata, and formatting (19 tests).
- **Docs** — `docs/` (architecture, features, stories, data model, security,
  development) plus this changelog and the build/error logs.
- **Placeholder branding** — parabolic-V icon, adaptive foreground/background/
  monochrome, splash, favicon.
- **Safe back navigation** — `src/lib/nav.ts` `goBack(fallback)`.

### Changed

- **Storage model documented & corrected** — media is stored as original bytes in
  the app sandbox; the DB is SQLCipher-encrypted. Settings/import copy updated to
  match (previously claimed per-file AES-256-GCM, which was no longer true).
- **Import no longer de-duplicates** — duplicates are kept and surfaced by the
  Duplicates feature (`content_hash` index made non-unique, DB v8).
- **Story settings** are continuous **sliders** (grouping threshold, reference
  similarity) instead of preset chips.
- **Viewer performance** — only pages within ±2 of the current page mount media.
- **Story player performance** — `ShortPage` memoized; stable callbacks so the
  300 ms playback poll doesn't re-render every page.
- **Settings page** revamped (hero, stat tiles, sectioned cards, progress bar,
  backup, danger zone).
- **Shared UI** — `ScreenHeader` across tabs; `Skeleton`; theme tokens
  (`radius`, `shadow`, palette).
- **Dependencies** — aligned to SDK 58 via `expo install --fix`; added
  `expo-clipboard`, `expo-screen-orientation`, `expo-local-authentication`, `exifr`
  (then removed), `vitest`.

### Fixed

- **Crash adding a reference frame** — `resetPlayhead` mutated an already-released
  `expo-video` player. All imperative player access is now guarded
  (`safeSetCurrentTime`, `safeSetLoop`, `safePlayer`); `playersRef` cleans up on unmount.
- **Children didn't follow a swapped reference** — `applyPins` re-applied the old
  non-reference order on top of the fresh grouping; it now uses the algorithm
  output directly.
- **Reference frame not first** — stale saved orders could override the algorithm;
  grouping is now authoritative and manual order only reorders *within* groups.
- **Slider thrash / dropped final value** — removed per-tick rebuilds; coalescing
  + focus-only + cache.
- **`buildStories` O(n²)** — vector assembly used `rows.find` per item; now a `Map`.
- **Drag-select** — replaced the unwired RNGH/overlay attempts with a responder
  capture on the list container + FlashList `getLayout` hit-testing (works for
  grids, lists and masonry).
- **`GO_BACK was not handled`** dev warning — guarded with `router.canGoBack()`.
- **`expo-doctor` failures** — version alignment + RN-Directory exclusions.

### Removed

- `exifr` (Hermes-incompatible UMD) — replaced by the local EXIF reader.
- Unused deps: `@expo/ui`, `expo-glass-effect`, `expo-symbols`, `expo-web-browser`.
- Dead exports: `getItem`, `findByHash`.

## [0.1.0] — (initial MVP, pre-v1)

Encrypted-core scaffold and the first working app: Keystore master key +
SQLCipher, import pipeline with thumbnails and SHA-256 dedup, Images/Videos tabs
with grid/list, full-screen pager viewer with pinch-zoom, basic expo-video
playback, TFLite MobileNetV2 embeddings + k-NN "similar" sort, story clustering
with pins, and a timeline ribbon. (See the earlier git history — commits
`0c23bfa` … `99c5e0c`.)

### [1.0.1] — 2026-11-15

#### Changed
- **Removed the zip import size limit** (was 150 MB). Archives of any size can be
  imported.

#### Fixed
- **`OutOfMemoryError` importing a large zip** — removing the limit exposed that
  the whole archive was loaded into memory (`bytes()` + `unzipSync`). Import now
  **streams** the archive entry-by-entry to a staging directory (fflate `Unzip` +
  `FileHandle` writes), so peak memory is one 1 MiB chunk regardless of archive
  or entry size; sidecar parsing and folder mapping are unchanged.
