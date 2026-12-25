# Changelog

All notable changes to PVVault. Format follows [Keep a Changelog](https://keepachangelog.com/);
versioning is [SemVer](https://semver.org/).

## [Unreleased]

## [1.4.6] - 2026-12-25

### Changed
- **Public HTTPS update channel** — replaced the private Tailscale update
  manifest URL with GitHub Releases
  (`https://github.com/chromecodes/pvvault/releases/latest/download/update.json`)
  and removed the cleartext HTTP host exception so production builds are
  strictly HTTPS-only. Automatic update checks continue to run on app launch
  and foreground resume.

## [1.4.5] - 2026-12-18

### Fixed
- **Stories now include related images they used to miss** — small
  libraries (≤600 indexed images) cluster with exact all-pairs matching
  instead of the bucket approximation that could lose pairs; singles are
  no longer dropped after 200, so older ungrouped images can pair with
  later imports; the Stories header now shows how many of your images are
  grouped ("N of M images grouped").

## [1.4.4] - 2026-12-18

### Added
- **Readable diagnostics log pathway** — System settings gains "Save log on
  device", writing a timestamped diagnostics export to a folder you pick
  (e.g. Downloads — pull it with `adb pull`, no root or debuggable build
  needed).

### Fixed
- **Vault wipe no longer hangs** — deleting ~9k items used to spin forever
  in the search-index delete trigger (an unindexed full scan per item);
  the wipe now empties the index wholesale, clears rows in one
  transaction, cancels background queues first, and empties the gallery
  immediately. The transcode queue is also cleared on wipe now.

## [1.4.3] - 2026-12-17

### Fixed
- **Video viewer controls respond to touches again** — the active video page no
  longer sits inside the disabled Android pager, and interactive overlays now
  have explicit touch z-order above the native video/gesture surface.
- **Deleting the vault now clears its cache too** — "Delete entire vault"
  empties the whole OS app cache (image cache, transcode/manipulator temps,
  import staging) instead of leaving ~1 GB of decrypted vault imagery behind
  in Storage's "Other cache".

## [1.4.2] - 2026-12-17

### Added
- **Durable video export jobs** — adjusted and codec-compatible transcodes now
  run through a persistent single-worker queue that resumes unfinished jobs
  after process restart and restores progress when the player reopens.
- **Trim export controls** — set start/end positions from the player or export
  the full video; derived MP4s can be played or shared while the original
  remains untouched.

### Fixed
- Full-length exports no longer pass an accidental zero-millisecond end bound.
- Transcoding respects container rotation metadata and uses the correct
  external-video texture sampler.

## [1.4.1] - 2026-12-17

### Fixed
- **Adjusted videos no longer open black** — the native adjustment renderer now
  creates its shaders and decoder texture only after the GL context is ready,
  uses the correct external-video sampler, and delivers frames on the GL thread.

## [1.4.0] - 2026-12-16

### Added
- **Video & Image settings** — dedicated settings sections replacing the
  player's hardcoded constants: default speed, autoplay, loop, resume,
  controls auto-hide, double-tap seek step, swipe-seek sensitivity,
  forward buffer (10/20/40s), default aspect; image fit, pinch-zoom cap,
  chrome auto-hide, neighbour preload and enhanced-display preference.
- **Per-video adjustments & effects** — brightness, contrast, saturation,
  warmth, rotation/flip and aspect overrides per video, with presets
  (None, Vivid, Warm, Cool, Mono, Cinema), rendered in real time by a new
  native GL playback path (Media3 decode → GLES shader) and persisted
  per video across restarts. Videos resume where you left off.
- **Aspect control** — contain/cover/stretch plus fixed ratios
  (1:1, 4:3, 16:9, 21:9) for video and images, global default with
  per-video override.
- **Transcode / adjusted copies** — export a compatible H.264 copy with
  adjustments baked in (up to 4K), convert unsupported codecs, or trim a
  clip; originals are never modified, and unplayable files now show an
  actionable error (reason + Retry / Transcode / Delete) instead of a
  black frame.

## [1.3.8] - 2026-12-16

### Fixed
- **App-lock indicator now follows the toggle** — in Settings → Privacy &
  backup, the Vault-security row now shows a warning indicator and
  "App lock off" copy (and the toggle row shows an open lock) when
  "Require unlock on launch & return" is off, instead of always showing
  the green checkmark. The lock icon/indicator update immediately with
  the switch.

## [1.3.7] - 2026-12-16

### Added
- **Swipe to seek in videos** — a horizontal swipe on a playing video now
  scrubs forward/backward (½ duration per full-width swipe) with a HUD
  readout, committing on release. Pager swiping is disabled while a video is
  active so the gesture can't page away mid-scrub; double-tap ±10s and the
  seek bar are unchanged.

### Fixed
- **Viewer overlay now auto-hides during video playback** — the share /
  favorite / close / menu / Info chrome (and the player's own controls,
  now driven by the same visibility state) fade out after 3s idle during
  videos and return on any tap. Previously the modal chrome never hid for
  videos because the player never forwarded taps to it. Image viewing keeps
  its tap-to-toggle behaviour.

## [1.3.6] - 2026-12-16

### Fixed
- **Video controls overlapped by the Info button** — the viewer's bottom-right
  Info button sat on top of the video player's own bottom control bar (seek
  row + transport controls, ~102dp tall), covering the Rotate control. The
  bottom chrome row now lifts clear of the video controls when the current
  item is a video; image layout is unchanged.

## [1.3.5] - 2026-12-16

### Added
- **Storage settings section** — Settings now has a dedicated Storage screen
  showing device free space, image and video sizes, enhanced-version and
  thumbnail sizes, story cache and other cache sizes. Story and other caches
  can be cleared from the screen (with confirmation), and a managed cache
  limit (256 MB – 2 GB or unlimited) caps story videos + other cache combined,
  enforced oldest-first at launch, after story encodes, and when changed.
  Originals and enhanced versions are never touched by cache clearing or the
  limiter.

## [1.3.4] - 2026-12-16

### Added
- **Enhance scale drawer (×2 / ×4)** — tapping the Enhance icon in the viewer
  utility tray now opens an inline drawer upward listing ×2 and ×4. ×4 is a
  native Real-ESRGAN x4plus pass (new bundled fp16 TFLite model, converted
  from the official v0.1.0 weights) with a 16 MP output budget, so a
  512×768 source produces a 2048×3072 enhanced version. Saved scales can be
  re-selected from the drawer to switch which version is displayed; the
  status pill and version toggle now report the actual scale.

## [1.3.3] - 2026-12-16

### Added
- **Viewer preloads neighbouring images** — the previous and next images are
  prefetched into the image cache (respecting each neighbour's
  original/enhanced choice) so paging shows them already decoded instead of
  flashing blank.

### Fixed
- **Normal gallery scrolling was damped to about half speed** (a slow
  full-screen swipe moved the list far less than the finger). The fast
  scroller echoed a frame-old `scrollToOffset` back to the list on every
  native scroll event, fighting the user's scroll and its momentum. It now
  writes offsets only while the scrollbar itself is being held; thumb
  tracking during normal scrolling is unchanged.

## [1.3.2] - 2026-12-16

### Fixed
- **Fast scrollbar stays in fast mode for the whole hold** — 1.3.1 switched
  to a slow 1:1 pan mode when the dragging finger moved towards the centre
  of the screen, which felt restricted. The rebuild's centre hand-over is
  removed: holding anywhere on the scrollbar fast-scrolls proportionally to
  the finger's movement wherever it goes, until release. Delta tracking (no
  snap-to-end) and the horizontal month bubble are unchanged.

## [1.3.1] - 2026-12-16

### Fixed
- **Gallery fast scrollbar rebuilt** — the previous component captured any
  vertical drag near the right edge and mapped the finger's absolute position,
  so drifting off the rail snapped the list to the end and centre-of-screen
  swipes after grabbing the thumb did not scroll naturally. The new scroller
  captures only direct thumb grabs, tracks the finger's delta (never its
  absolute position), hands over to natural 1:1 pan scrolling when the pointer
  moves from the rail towards the centre, and leaves every other touch to the
  list. The month bubble is now a horizontal pill beside the thumb instead of
  vertically squeezed text.

## [1.3.0] - 2026-12-15

### Added
- **Minimalist media viewer** — Favorite and Share sit beside the hamburger at
  the top right, Info floats at the bottom right, and a bottom-left utility
  anchor opens a compact horizontal tray of Enhance actions. The hamburger keeps
  Similar, Move, and Delete. Controls are safe-area aware over full-bleed media;
  enhancement progress and original/enhanced switching use a quiet status pill,
  and the metadata sheet has larger accessible controls and spacing.
- **Redesigned Settings** — a compact vault overview leads to Appearance,
  Library & stories, Enhance, Privacy & backup, and System & about screens.
  Shared rows and controls provide consistent spacing, accessibility states,
  larger touch targets, and readable accent-button foregrounds across themes.

### Changed
- The 1.2.7 **Prevent screenshots & recording** control moved into Settings →
  Privacy & backup without changing its secure startup, persistence, or
  device-local backup/restore behavior. Backup restore now also rehydrates the
  other restored preferences immediately.

### Fixed
- Horizontal image paging works at base zoom: the zoom-pan gesture now activates
  only above 1× instead of consuming swipes intended for `PagerView`.
- The gallery fast scrollbar now updates its thumb size and travel from actual
  list/content layouts, maps drags through the full list, keeps its date bubble
  with the thumb, and supports accessibility increment/decrement actions.

## [1.2.7] - 2026-12-15

### Added

- **Prevent screenshots & recording** is now a user-controlled setting in
  Settings → Security (beside the app-lock control). It defaults to ON on
  first install, on missing or corrupt preferences, and on new devices. ON
  blocks screenshots, screen recordings, and the recents preview
  (`FLAG_SECURE`); turning it ON applies immediately, and turning it OFF asks
  for confirmation every time. While the native call is pending the toggle is
  disabled. The Security list row now shows the truthful capture state instead
  of a static claim.
- Capture protection is **device-local**: restoring a backup keeps this
  device's choice — a backup can no longer silently weaken capture protection.

### Changed

- Startup applies capture protection before preferences load (fail closed:
  splash, lock screen and the first vault render are never capturable), then
  reconciles with the stored choice once preferences load.

## [1.2.6] - 2026-12-14

### Fixed
- **Image pinch-zoom, double-tap zoom, pan and tap-to-toggle-chrome did nothing
  in the full-screen viewer** — the viewer renders inside a React Native `Modal`,
  which on Android is a separate native window outside the app-level
  `GestureHandlerRootView`, so `react-native-gesture-handler` never attached the
  viewer's gesture handlers (pinch, double-tap, pan, swipe-down-dismiss, tap).
  The modal content is now wrapped in its own `GestureHandlerRootView`, the
  documented requirement for gestures inside modals. Video pinch-zoom in the same
  viewer is fixed by the same change. Horizontal page swiping is unaffected
  (native `PagerView`).

## [1.2.5] - 2026-12-14

### Fixed
- **Stories rebuild from scratch after every app restart** — the story build was
  only in memory, so a process restart re-clustered the whole library even when
  nothing changed. The build (story ids, displayed order, group boundaries, pins,
  titles, pending singles, built-video keys) is now persisted in the encrypted DB
  as an ids-only cache (`story_build_cache`, v15) and rehydrated at boot, so the
  Stories tab opens instantly after a relaunch.
- **Importing a few images re-clustered the whole library** — the cache signature
  no longer uses the volatile in-session `dataVersion`; it compares the story
  algorithm/model, the grouping settings, and a SHA-1 digest of the embedded-image
  ids. A small import now assigns only the new frames to their nearest story
  (appended at the end of the matching reference group) and clusters new singles
  among themselves. A full rebuild happens only when the threshold/pin setting,
  algorithm or embedding model changed, the refresh button is tapped, the cache is
  missing/corrupt, or the delta is too large (>500 images or >25% of the cache).
- Story ids stay stable across incremental updates, merges keep the first story's
  id, pins/manual order/titles survive restarts, and full rebuilds re-key recovered
  pins/orders before pruning orphaned rows.
- **Queued import archives were in the OS cache dir** — a system cache clear made
  the queued archive disappear ("Archive missing from cache"). Archives now live in
  the durable vault dir (`queue-src`) and are migrated once at launch; "On disk"
  includes them.
- **Canceling a running import/upscale job did not survive a process kill** — both
  queue tables now persist `cancel_requested`, so a relaunch marks the job canceled
  instead of silently resuming it.
- **Encoded story videos and the staged "Rebuild" badge were cache/session-only** —
  story MP4s now live in the durable vault dir (`story-videos`) with size-capped
  pruning, and the last built video key per story is persisted in the build cache.
- **Fire-and-forget writes could be lost on force-stop** — story order/pin changes
  are committed to the cache payload and their pin/order rows in one transaction
  before the UI publishes them, and preference writes are serialized in a
  write-behind queue flushed when the app backgrounds.
- The launch embedding sweep only bumps `dataVersion` when it actually embedded
  images, and a vault restore/wipe clears the persisted *and* in-memory story build
  so the next open does exactly one full build.

### Tests
- Pure reconcile/cache tests (classification, delta guard, reps, group insertion,
  deletions, stable ids, payload parsing/pruning) plus DB v15 round-trip,
  v14→v15 migration, queue cancel-intent and preference write-queue tests.

## [1.2.4] - 2026-12-14

### Added
- **Background work keeps running** — imports, image indexing (embeddings + search),
  story building/encoding, and batch/viewer enhancement now continue after the app is
  backgrounded or the screen goes off, held up by a persistent foreground-service
  notification with live progress (new local `background-keepalive` module; a small
  refcounted coordinator in `src/lib/background-keepalive.ts` starts it when the first
  queue acquires it and stops it when the last one drains). Settings → Background work
  links to the system battery-optimization exemption and notification settings for
  manufacturers that kill it anyway. Requires a new native build (not an OTA update);
  on Android 15+ the system `dataSync` quota can still stop very long jobs.
- **Memory limiter for background work** — imports, indexing (embeddings), story
  building and batch/viewer enhancement now watch real device memory (native
  snapshot + system memory warnings) and park at their next boundary while the
  device is pressured instead of risking an OOM/LMK crash; story building caps
  its working set to device RAM (bounded SQL load), tile pacing parks like a
  thermal stop, and viewer Enhance refuses with a notice under pressure.
- **Focal-point pinch zoom in the viewer** — zooming anchors at the midpoint between
  your fingers instead of the view center: pinch into a corner and that corner follows
  your fingers (per-frame re-anchoring `t' = f + k·(t − f)` against the pinch focal
  point). One-finger panning while zoomed is unchanged in feel, now applied as
  incremental deltas and guarded against pointer-count jumps so a finger landing or
  lifting mid-gesture can't teleport the image. Double-tap zoom remains center-anchored.

### Fixed
- **Viewer OOM from full-resolution decodes** — React Native's `Image` decoded the
  entire photo into a software bitmap on the Java heap (~48+ MB per 12 MP shot,
  independent of display size), OOM-crashing the viewer on real vaults (ERR-107).
  The viewer now renders via `expo-image` (Glide), which downsamples to the view size
  and decodes into native/graphics memory. Zoom/pan/dismiss gestures ride a wrapping
  animated view, so behavior is unchanged.

### Tests
- **Favorites persistence round-trip** — runs the real `db.ts` against file-backed
  SQLite and simulates a process kill (handles abandoned without `close()`, WAL
  replayed on the next open) to prove a favorite set before a kill is still set after
  relaunch — and that un-favoriting persists too.

## [1.2.3] - 2026-12-14

### Added
- **Preserved enhanced versions** — a finished 2× Enhance output is now kept as an
  extended version of the item, stored in the vault dir (`pvvault/enhanced/<id>.x2.jpg`,
  was a disposable cache artifact). It survives restarts: the viewer hydrates the list
  from disk, so no extra persistence is needed.
- **Original ⇄ Enhanced toggle in the viewer** — the old "tap to revert" chip became a
  version toggle: enhanced shows by default, one tap swaps to the original and back.
- **Share** — new action in the viewer shares the currently displayed version (enhanced
  or original) via the system share sheet.
- **Backups include enhanced versions** — `exportVaultBackup` adds `enhanced/` entries
  (and counts their size in the 600 MB guard); restore writes them back.

### Fixed
- `deleteItemFiles` now removes the item's enhanced version too (it previously leaked
  in cache until the next queue sweep).
- The upscale queue's orphan sweep had an inverted `instanceof File` check that made it
  a silent no-op; it now deletes only outputs whose vault item no longer exists.

## [1.2.2] - 2026-12-13

### Fixed
- **OOM crash when closing popups (info / sort / overlay)** — the image viewer mounted
  one `Animated.View` per vault item (thousands on a real vault), each registering a
  Reanimated style updater and all re-diffed on every swipe and close. Live profiling on
  the Nord showed ~90 MB of Java-heap garbage per viewer/popup cycle; rapid cycles piled
  up to the 402 MB heap limit and crashed inside the close-time Fabric mount batch.
  Far pager pages are now inert plain `View`s — only the active window (±2 pages) is
  animated, cutting per-cycle mount work by ~99.9%.
- **Gray screen after closing overlay sheets** (Android 15 / ColorOS) — the custom
  reanimated exit animation raced the native `Modal` dismissal, leaving the dim scrim
  stuck over the whole screen. Modal-mounted sheets (sort menu, folder picker, enhance
  sheet, merge, export, text input) now dismiss immediately and let the native
  `animationType="fade"` own the transition; non-modal animations are unchanged.

## [1.2.1] - 2026-12-13

### Fixed
- **In-app updates on tailnet IPs** — the update-fetch path rejected plain-HTTP URLs
  because the Android build forbade all cleartext traffic, so `http://100.x.x.x` update
  servers (explicitly allowed by the app's URL policy) never worked. A config plugin now
  permits cleartext **only** to the configured Tailscale node IP(s); everything else
  stays HTTPS-only. SHA-256 + size verification of downloaded APKs is unchanged.

## [1.2.0] - 2026-12-13

### Added
- **Image upscaling (Enhance)** — on-device 2× Real-ESRGAN (RRDBNet x2plus, fp16 TFLite,
  ~34 MB bundled) in the image viewer: tap Enhance, watch per-tile progress, revert to the
  original any time. 192×192 tiled inference with seam blending, EXIF-orientation aware,
  CPU-only (XNNPACK), fail-closed — the stored original is never modified, outputs live in
  the wiped-with-cache dir.
- **Scheduled batch upscaling** — queue enhancement for many images from the viewer or
  gallery selection mode (DB v14 `upscale_queue`, 200-job cap, resume-on-launch,
  killed-app re-queue, dedupe). Run-window scheduler (Anytime / Night window) with a
  preemption ladder: cancel > memory warning > backgrounding > imports/embeddings >
  thermal > window. Progress is per-tile, cancellable, foreground-only.
- **Thermal pacing** — new local native module reads thermal headroom + battery
  temperature and stretches the inter-tile gap (0/250/1000 ms bands, park + 30 s recheck
  below 0.3 headroom or > 42 °C battery) so long runs stay warm, never hot.
- Optional auto-enqueue of small images (< ~1 MP) into the batch after their embedding
  pass (Settings → Enhance, off by default).

### Safety
- Input pixel cap ~8 MP with pre-downscale to ≤ 1–2 MP; > 8 MP sources refuse Enhance.
- Zero network: model ships in the APK, inference is fully on-device.
- Enhance never overlaps imports or embedding sweeps; single-flight, foreground-only.

## [1.1.0] - 2026-12-12

### Added
- **In-vault search** — a magnifier in the Images/Videos galleries and folder
  screens opens a dedicated search screen. Search-as-you-type (debounced,
  cancels stale queries) over filename, extension, folder name, dates and
  size, backed by an FTS5 trigram index (migration v13) with an automatic
  LIKE fallback when FTS5 is unavailable; both paths return identical rows.
  Query grammar: free text plus `type:`, `folder:`, `fav:`, `before:`/`after:`,
  and `>10mb` / `<1gb` size bounds — unknown tokens degrade to free text, so
  search never errors on input.
- Filter chips for active tokens (each removable), recent searches (stored in
  the encrypted DB, max 10, clearable), keyset-paginated results (120/page)
  reusing the gallery grid and viewer.
- Names/date/size indexes (`idx_items_name`, `idx_items_size`) from the
  optimization backlog ride along in migration v13.

### Changed
- Gallery and folder headers gain a search action; PLAN.md renumbered —
  1.1.0 = in-vault search (this release), 1.2.0 = upscaling, 1.3.0 = share.

## [1.0.8] - 2026-12-12

### Fixed
- **Build "stuck at 55%"** — the final Ordering phase seeded each cluster with a
  most-central pick that was O(n²) over all-pairs similarity (~41B operations
  for 8000 images, fully synchronous). Replaced with a centroid-based seed
  (O(n·d), sampling no pairs); the anchor sort itself was already near-linear.
- **Build progress stuck at 0%** — the first two steps (loading the library
  rows with their 40MB+ of embedding blobs from SQLCipher, then copying them
  into the vector store) ran before any progress callback. Now a single
  combined query halves the I/O, vector preparation is chunked with yields,
  and both phases report ("Loading library…", "Preparing vectors… N%")
  before grouping begins.

## [1.0.7] - 2026-12-11

### Added
- **Percentage progress for story building** — the Stories page now shows a
  live "Grouping images / Ordering stories … N%" with a progress bar (driven
  by real work-unit accounting in the clustering pipeline), and the header
  subtitle carries the percent. The indexing empty state shows a percentage
  too. Long builds no longer look frozen.

## [1.0.6] - 2026-12-11

### Fixed
- **Stories page froze a few seconds after opening with large libraries** —
  three synchronous O(n²) paths now scale:
  - story ordering switches to an O(n log n) anchor-similarity sort for
    clusters above 600 frames (the greedy narrative chain remains for smaller
    clusters, where its walk quality is worth the cost);
  - the clustering's within-bucket pair scan is time-sliced (yields every
    8192 pairs), so a visually-tight set that funnels into one bucket can no
    longer block the UI thread;
  - oversized buckets are split recursively with local sub-pivots, keeping
    total pair work near-linear for skewed libraries.
- The greedy chain itself now yields mid-scan, and story rebuilds/merges await
  the async ordering throughout.

## [1.0.5] - 2026-12-11

### Fixed
- **Stories now cover the whole library** — clustering previously capped at the
  1000 most recent images (pairwise O(n²) guard). Replaced with a scalable
  pivot-bucketed union-find (assign to nearest pivot → union within buckets →
  bridge via pivot comparisons): near-linear cost, same threshold semantics,
  all indexed images participate.
- **Indexing loop no longer wedges mid-pass** — the per-image yield used
  setTimeout, which hangs while the Android activity is paused (RN 0.86 stall
  bug); it now yields via setImmediate, immune to the stall.

## [1.0.4] - 2026-12-11

### Fixed
- **Embeddings (and therefore Stories, Similarity, duplicate-vision) failed in
  every release build** — fast-tflite rejected the bare resource name that
  Metro's asset resolver returns in release (`java.net.MalformedURLException:
  no protocol`), so every image's embedding silently failed. The bundled
  MobileNetV2 model is now materialized to a real `file://` path via
  expo-asset and passed to fast-tflite explicitly. Requires the app to index
  its library once after updating (Settings → Indexed N/total).

## [1.0.3] - 2026-12-10

### Added
- **Stories indexing visibility** — the Stories empty state shows
  "Indexing images… N/M" while the TFLite pass runs (with guidance to keep the
  app open), and the launch warm-up now runs through the visible sweep so the
  banner shows progress. Documents that stories cluster the 1000 most recent
  images.

## [1.0.2] - 2026-12-10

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
- **Update prompt on open** — the launch update check fires early and re-checks
  on every return to the foreground; when a newer standalone APK is available,
  a slide-up sheet shows the release notes (changelog) with a **Download
  update** action (live progress, SHA-256 verified) and **Not now** (remembers
  the dismissed version — a newer build re-prompts).

### Fixed
- **Gray screen after back gesture from the image viewer** — screens now
  self-heal: gallery and folder loads that stay unresolved past 5s retry
  automatically instead of showing permanent skeletons; the Stories rebuild
  gets a timer fallback when its focus rAF callback stalls; the viewer consumes
  the hardware/gesture back press so the edge swipe can't pop the screen
  underneath an open modal.

### Changed
- **Indexing held until the whole import queue drains** — TFLite embeddings no
  longer run after every archive; one low-priority indexing pass covers all
  imported archives (plus anything left un-embedded by a crash) once the last
  zip finishes.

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
