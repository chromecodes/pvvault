# PVVault — Execution Plan

Private vault app: encrypted images & videos, viewable only inside the app.
Main feature: k-NN similarity — user picks a "source point" image, everything sorts by closeness to it.

## Locked Decisions

| Decision | Choice |
|---|---|
| Framework | React Native + Expo (dev builds via expo-dev-client, not Expo Go) |
| Language | TypeScript |
| Navigation | expo-router, tabs: Images / Videos / Settings |
| Encryption | AES-256-GCM everywhere, key in hardware Keystore via expo-secure-store |
| Database | op-sqlite with SQLCipher (encrypted metadata + embeddings) |
| Embeddings | On-device TFLite (react-native-quick-tflite), computed at import |
| Similarity | k-NN: cosine distance from user-selected source point, switchable anytime |
| Video | Basic player only (expo-video). Categorization (party/pool/dinner, who appears) = later update |
| Target | Android 12+ (API 31) primary; best-effort below (test on ~Android 9/10, keep if stable) |
| Backups | No OS auto-backup (allowBackup=false) + user-initiated encrypted export bundle |

## Stack Detail

- **State**: Zustand + react-native-mmkv (encrypted) for prefs
- **Lists**: @shopify/flash-list for grid/list views
- **Crypto**: react-native-quick-crypto (JSI, fast AES-GCM, scrypt/PBKDF2)
- **Thumbnails**: expo-image-manipulator on decrypted temp files
- **Viewer**: react-native-pager-view + gesture-handler/reanimated (pinch zoom)
- **Crash/reporting**: Sentry (optional, privacy-conscious)

## Security Model

1. One random 256-bit Vault Master Key, generated on first launch, stored in
   expo-secure-store (hardware-backed Android Keystore).
2. Every vault file: AES-256-GCM, per-file random nonce, UUID filenames.
3. SQLite DB: SQLCipher-encrypted with a DB key derived from Keystore.
4. Decrypted files exist only in a private cache dir, wiped on app lock /
   background / exit. Nothing ever touches MediaStore or shared storage.
5. FLAG_SECURE: no screenshots, no app preview in recents.
6. allowBackup=false + explicit backup rules → no OS cloud backup of vault.
7. User export: passphrase → scrypt → AES-GCM encrypted bundle (files + DB),
   importable only inside the app.

## Phases

### Phase 0 — Scaffold ✅ DONE
- [x] Environment: JDK 17 + Android SDK 35/36 + adb (user-space install, no sudo)
- [x] Expo SDK 58 + TS + expo-router scaffold, expo-dev-client added
- [x] Debug APK builds successfully (app-debug.apk)
- [x] Tabs: Images / Videos / Settings
- [x] Theme (dark vault), Zustand prefs in encrypted DB
- [x] Config: allowBackup=false (plugin), FLAG_SECURE (expo-screen-capture), SQLCipher (expo-sqlite useSQLCipher)

### Phase 1 — Secure core ✅ DONE
- [x] Keystore master key bootstrap (secure-store, 256-bit, generated on first launch)
- [x] AES-256-GCM streaming encrypt/decrypt (quick-crypto, 1MiB chunks, IV|ct|tag layout)
- [x] SQLCipher DB + schema (items, settings) + PRAGMA key verification
- [x] Cache dir management + wipe on background (AppState)
- [x] Auth-tag verification on decrypt (wrong key/corruption throws)

### Phase 2 — Import pipeline ✅ DONE
- [x] Multi-select import (photo picker, no permissions needed)
- [x] Read → encrypt → vault dir → encrypted thumbnail → DB row
- [x] SHA-256 dedup (skips duplicates, unique index on hash)
- [x] Import progress UI with per-file status
- [ ] "Delete original" best-effort (deferred — needs MediaStore intent module)

### Phase 3 — Browse & viewer ✅ DONE
- [x] Images tab + Videos tab (separate pages)
- [x] FlashList grid (responsive columns) ⇄ list toggle, persisted in encrypted DB
- [x] Full-screen pager viewer, pinch-zoom + double-tap (ZoomableImage)
- [x] expo-video player (basic), pauses on page change
- [x] Multi-select (long-press), delete w/ confirm, sort menu (4 fields × 2 dirs)
- [ ] Date-range/size filters (next iteration)

### MVP build notes
- JAVA_HOME=~/.jdks/jdk-17 (Temurin), ANDROID_HOME=~/Android/Sdk, both in ~/.bashrc
- Build: `cd android && ./gradlew assembleDebug --max-workers=3` (workers cap = OOM guard)
- APK: `android/app/build/outputs/apk/debug/app-debug.apk` (~350MB debug; release ≪)
- Install: `adb install -r android/app/build/outputs/apk/debug/app-debug.apk`
- package: com.pvvault.app · DB: SQLCipher w/ master key · EXIF date_taken pending

### Phase 1 — Secure core (~1 week)
- [ ] Keystore master key bootstrap (secure-store)
- [ ] AES-256-GCM encrypt/decrypt service (quick-crypto)
- [ ] SQLCipher DB + schema: VaultItem(id, type, name, size, w, h, duration,
      dateTaken, dateAdded, contentHash, path, thumbPath, embedding BLOB)
- [ ] Cache dir management + wipe on lock/background
- [ ] Unit tests for crypto round-trip

### Phase 2 — Import pipeline (~1 week)
- [ ] Multi-select import (image picker / SAF)
- [ ] Read → encrypt → write to vault dir → thumbnail → DB row
- [ ] SHA-256 dedup detection
- [ ] "Delete original" best-effort (MediaStore delete request)
- [ ] Import progress UI, batch queue

### Phase 3 — Browse & viewer (~1-1.5 weeks)
- [ ] Images tab + Videos tab (separate pages)
- [ ] FlashList grid ⇄ list toggle, persisted
- [ ] Full-screen pager viewer, pinch-zoom
- [ ] expo-video player (basic)
- [ ] Multi-select, delete w/ confirm, details sheet

### Phase 4 — Sort, filter, k-NN similarity ⭐ ✅ CORE DONE
- [x] **Model**: MobileNetV2 feature vector, 1280-d, exported via torch+onnx2tf → fp16 TFLite
      (4.5MB, `assets/models/mobilenet_v2_fv.tflite`, validated vs PyTorch: cosine 1.000000)
- [x] Runtime: react-native-fast-tflite (Nitro) — ORT-RN rejected (Expo 54+ Android bugs)
- [x] Preprocessing: decrypt → 224×224 → jpeg-js decode → ImageNet-normalize (NHWC)
- [x] Embedding computed at import + background backfill on launch (2.5s delay, cancellable)
- [x] DB migration v2: `embedding BLOB`, L2-normalized; dot-product = cosine similarity
- [x] **k-NN source point**: viewer → "Sort vault by similar to this" → ranked gallery with
      similarity % badges; switch source anytime; banner chip to clear
- [x] Settings: index coverage card + manual "Index N remaining" builder
- [ ] EXIF date_taken extraction (still pending)
- [ ] Near-duplicate cluster view (data already supports it — distances ≈ 0)
- [ ] Filters: date range, size range

### Phase 4 build notes
- Model provenance: torchvision MobileNetV2 IMAGENET1K_V2 → ONNX (torch 2.14) → onnx2tf 1.28.8
- Conversion env: ~/onnx2tf-env (python3.10, TF 2.21, torch CPU)
- OOM guards on this 14GB machine: reactNativeArchitectures=arm64-v8a (dev builds),
  --max-workers=2, org.gradle.parallel=false, CMAKE_BUILD_PARALLEL_LEVEL=2
- Debug APK streams the .tflite asset from Metro (fast-tflite supports http asset URLs);
  release builds embed it in the APK

### Phase 5 — Hardening & release (~1 week)
- [ ] App lock: biometric + PIN, auto-lock on background
- [ ] Encrypted export/import bundle
- [ ] Large-vault perf pass (paging, embeddings in typed arrays)
- [ ] Test matrix: Android 12/13/14/15 primary, 9/10 best-effort
- [ ] Release build, signing, Play Store metadata

## Later Updates (roadmap, not v1)
- Video categorization ML (party / pool / dinner) + face recognition ("who appears")
- Semantic search (CLIP-style: "find beach photos")
- Tags/albums, trash with recovery
- Local streaming server for zero-decrypt-to-disk video playback

## Update 2 — Stories as native video shorts (built, pending device verification)
- [x] Native encoder module `modules/story-encoder` (Kotlin): MediaCodec AVC + EGL input
      surface + MediaMuxer; images composited at 1080p from ORIGINAL full-res files;
      fit (contain/cover/fill) baked at encode; progress events
- [x] Shorts UI: vertical swipe feed (FlatList paging), VideoView playback (native = fluid),
      tap to pause, lazy per-story encode w/ % progress, cached by story-order+fps+fit
- [x] Pin workflow: pause at any frame → "Set this frame as reference" → playback position
      maps to image index → story re-ordered → video re-encodes
- [x] Share/Export: expo-sharing sends the MP4 (it IS a video file now)
- [x] fps = images/second (120 fps = 120 images in 1s; encoder caps effective rate at 60)
- [x] Removed: JS flipbook, scrubber, 1080px frame backfill
- [ ] Device verification: encode speed on 292-image story, smoothness, pins
- [ ] Later: Ken Burns/zoompan, audio track, direct-to-Photos export

## Update 1 — Folders + ZIP import (done)
- [x] DB migration v3: folders (nested, parent_id) + items.folder_id
- [x] Folders tab: root list w/ counts, create, delete (long-press; contents preserved:
      items -> unfiled, subfolders -> up one level)
- [x] Folder screen (`/folder/[id]`): subfolders + grid, import picker/zip into folder,
      create subfolder, select -> move/delete
- [x] Move flow: FolderPickerModal (breadcrumb nav, inline create, self-target disabled)
      from Images/Videos/Folders select mode
- [x] ZIP import: fflate unzipSync (pure JS, no native rebuild), File.pickFileAsync,
      archive folder structure recreated via ensureFolderPath, __MACOSX/hidden skipped,
      dedup by hash, 150MB guard (whole-archive-in-memory MVP limit -> native lib later)
- [x] Images/Videos tabs remain global (all items); Folders = organization view
- [ ] Verify on device: create/move/zip flows
- [ ] Rename folders; drag & drop; folder-aware sort/filter depth

---

## v1 status (current)

Delivered since the original plan:

- **Storage model changed**: media is stored as the original bytes inside the
  app sandbox (protected by the OS app sandbox + device file-based encryption);
  the metadata/embedding DB is SQLCipher-encrypted. (The earlier per-file
  AES-256-GCM layer was retired — `migrateEncryptedFilesToPlain` migrates old
  installs. `crypto.ts` keeps AES-GCM helpers for backups.)
- **DB**: `expo-sqlite` + SQLCipher (not op-sqlite). Prefs live in the encrypted
  DB via `zustand` (not mmkv).
- **App lock**: biometrics / device credential (`expo-local-authentication`),
  re-locks on background, toggle in Settings → Security.
- **Backup**: passphrase-encrypted `.pvvault` export/restore (scrypt + AES-256-GCM
  over a zip of rows + media).
- **Stories**: NN-chain ordering with reference (pin) frames + segments, cached by
  `dataVersion|threshold|pinSimilarity`; only rebuilds when a setting or the vault
  changes.
- **Duplicates**: content-hash grouping; import no longer skips duplicates.
- **Metadata**: local EXIF reader (`exif.ts`) + sidecar (`*.info.json`, `*.txt`, …)
  extraction, detailed copyable Info sheet.
- **Video**: custom player (double-tap seek, brightness/volume drag, speed, rotate,
  pinch-zoom); Videos tab uses video cards.
- **Tests**: vitest (`pnpm test`) covering story ordering, EXIF, metadata, formatting.

Remaining before store release:

- Final app icon / adaptive icon / splash.
- Optional: vault "delete originals after import", search + date/size filters,
  large-vault streaming backup.

---

## Update 3 — 1.2.0 Image Upscaling (planned)
> Shipped sequencing: renumbered 2026-12-12 — 1.1.0 = in-vault search (Update 5),
> 1.2.0 = upscaling (Update 3), 1.3.0 = device-to-device share (Update 4).
> Updates are independent — either can slip without blocking the other.

Goal: view and export vault images larger than their original resolution —
upscale on-device, never via a cloud service. Everything stays in the vault
sandbox; upscaled outputs land in `cache/` like story renders and are wiped
with it.

Priorities (locked): **privacy** and **device safety** outrank speed. Slow is
acceptable — % progress + cancel make it usable; crashes, OOM kills, and ANRs
are not. Every design rule below serves those two goals.

### Feature shape (what the user sees)

- **Viewer "Enhance" action** — in `ViewerModal` next to Info/Similar/Move/
  Delete. Tap → progress → the upscaled image replaces the displayed bitmap
  (still pinch-zoomable, now sharper at 2–4×) with a banner chip to revert to
  the original.
- **Export upscaled** — "Save to device / Share" from the viewer writes the
  2× (and optionally 4×) JPEG/PNG. The vault's stored original is never
  modified — upscale is a derived artifact, cache-owned.
- **Batch + scheduled queue** — multi-image enhancement with a run-window
  scheduler; full design in "Scheduled batch upscaling" below (import-time
  auto-enqueue is one of its settings, off by default).

### Runtime options evaluated

| Option | Verdict |
|---|---|
| `expo-image-manipulator` resize | Free, but plain bilinear — no detail recovery. Fine as a baseline fallback, not the feature. |
| TFLite ESRGAN / Real-ESRGAN via `react-native-fast-tflite` | Chosen. Same runtime the app already ships (MobileNetV2 works today); RRDB/ESRGAN graph converts cleanly with onnx2tf; fp16 keeps a ~5 MB model small; CPU delegate is adequate for single-image interactive use. |
| ONNX Runtime RN / MNN / pytorch-mobile | Rejected — ORT-RN already rejected for Expo 54+ Android bugs (see Phase 4 notes); adding a second ML stack for one feature is not justified. |
| Cloud / server upscaling | Rejected — violates the vault privacy model. |
| LibRetro / ffmpeg-based (Lanczos) | Better than bilinear, worse than ESRGAN; no good RN binding; skip. |

### Model plan

- Start with **Real-ESRGAN x2 (compact / "realesr-animevideov3"-style RRDB
  compact)**: 2× scale, small, tolerant of photos and compressed sources.
  Convert: PyTorch → ONNX (torch 2.14) → onnx2tf 1.28.8 → fp16 `.tflite`
  (same toolchain and conversion env as MobileNetV2 — `~/onnx2tf-env`).
- Tiling is mandatory: run the model on **128×128 or 192×192 tiles** with
  8–16 px overlap and linear blend, so a 12 MP photo never allocates a
  400 MB+ float input. Tile loop in TS over typed arrays; each tile input is
  a small `ArrayBuffer`, matching fast-tflite's zero-copy interface.
- Input preprocessing mirrors `embeddings.ts`: decode with `jpeg-js` to RGBA
  → float32 CHW/NHWC per model spec → normalize (ESRGAN expects [0,1] or
  [-1,1] — pin this in conversion) → run tile → reassemble → write JPEG.
- Validate numerically on-device vs Python reference on 3–5 sample photos
  (PSNR / SSIM sanity + eyeball), like the MobileNetV2 cosine 1.000000 check.

### Device-safety design rules (locked)

- **Zero network, zero telemetry** — the model ships inside the APK (like
  MobileNetV2); enhance never fetches or calls home and reads/writes only
  inside the app sandbox.
- **Input pixel cap ≈ 8 MP** — larger sources get Enhance disabled with an
  explanation (they don't need it); the working copy is pre-downscaled to
  ≤ ~1–2 MP before decode, keeping the full-image RGBA decode at ≤ 8 MB —
  the single biggest memory decision in the feature.
- **Tile-level compute only** — every model call is 192×192 (≈ 0.4 MB float
  in, ≈ 1.8 MB float out); a full-image forward pass never exists.
- **JS thread never blocks past one tile** — async `model.run()` + a
  `setImmediate` yield between tiles (the RN 0.86 stall-immune path used by
  the embedding backfill); progress updates per tile row keep the UI honest.
- **Streaming output** — blend one tile row at a time; the final RGBA
  (≤ 16 MB for a 4 MP output) is materialized once, immediately before the
  single JPEG encode.
- **Memory-warning abort** — the diag-log already records low-memory
  warnings; the tile loop aborts back to the original image when one fires.
- **Single-flight, foreground-only** — one upscale at a time, never
  overlapping the import queue or embedding backfill (the app's "heaviest
  work never overlaps" rule); leaving the viewer or backgrounding the app
  (the same AppState hook that wipes decrypted cache) cancels the run.
- **Fail closed** — any load/inference error falls back to showing the
  original image with a quiet notice; if the model fails to load, the
  Enhance action is hidden entirely. Enhance can never take the viewer down.

### Scheduled batch upscaling (multi-image)

A persisted, scheduled queue — the `import-queue.ts` pattern applied to
enhancement (that queue already proves: DB persistence, one-at-a-time
runner, cooperative cancel, resume-on-launch, banner + status screen).
All safety rules above still apply; the batch runner is simply the single
consumer of the same guarded `upscaleImage()` core.

**Entry points**

- Viewer Enhance sheet: "Enhance now" (current behavior) or "Queue for batch".
- Gallery/folder selection mode → "Enhance…" → enqueues every eligible
  selected image (type=image, within the input cap, not already done);
  confirmation shows "N queued, M skipped (too large)".
- Setting → auto-enqueue on import: small images (< ~1 MP) enter the batch
  automatically after their embedding pass. Off by default.

**Scheduler core** (`src/lib/upscale-queue.ts` + DB v13)

- `upscale_queue` table: `id` PK, `item_id` (+ name/width/height snapshot so
  deleted items are detected and dropped), `status` (queued/running/done/
  failed/canceled), `tiles_done`, `error`, `created_at`, `updated_at` —
  mirrors `import_queue` (v10). Settings keys carry the window config.
- Zustand `useUpscaleQueueStore` mirroring `useImportQueueStore`
  (`jobs`, `active`, `live: { jobId, itemId, tilesDone, tilesTotal }`).
- Runner loop: **strictly one image at a time, one tile at a time**;
  `setImmediate` yields between tiles; cooperative cancel polled at tile
  boundaries (`UpscaleAbortedError`, like `ImportAbortedError`) — never
  mid-write. A killed app re-queues `running` jobs on next launch; finished
  outputs already in `cache/upscaled/<id>.x2.jpg` are detected and skipped.
- Resume hook: `resumeUpscaleQueue()` called beside the import queue's
  `resumeQueue()` on launch. Pending jobs are capped (200) — the UI explains
  when full.

**Run windows** (Settings → Enhance)

- Mode: **Anytime** (default) | **Night window** (hours, e.g. 02:00–06:00) |
  **Charging only** (`expo-battery`, new dependency → dev-client rebuild).
- The runner checks the window **between jobs**; outside the window it idles
  (no spin) and re-evaluates on app foreground. **Foreground-only by
  design** — no headless JS, no wake locks, no OS services: the vault never
  computes while closed. Copy sets the expectation: "Progresses while the
  app is open; the window decides when."
- Optional per-focus budget (e.g. ≤ 15 min of enhancement per focus session,
  then pause until the next foreground) as a thermal-politeness cap.

**Preemption ladder** (checked between tiles/jobs; highest wins)

1. User cancel (job or whole queue) → stop, mark canceled.
2. Memory warning (`AppState memoryWarning` — the diag-log already listens)
   → abort current image (re-queued), pause until next foreground.
3. Backgrounding (`AppState` change — same hook that wipes decrypted cache)
   → cooperative pause at the next tile boundary; resume on return if the
   window still allows.
4. Import queue active or embedding backfill running → batch waits; heavy
   phases never overlap (imports → embeddings → enhance, strictly drained
   in that order).
5. Window/charging/battery rules from Settings → pause/idle.

**UI**

- `EnhanceQueueBanner` (non-blocking, like `ImportQueueBanner`): "Enhancing
  3/12 · 45%" with tap-through.
- `/enhance-queue` screen reusing the import-queue layout: per-job status,
  live tile progress, cancel, clear finished, window summary.
- Settings section: default scale, window mode + hours, charging-only,
  auto-enqueue toggle, queue count.

**Tests** (vitest, pure logic first)

- Window math: `inWindow(now, start, end)` boundaries + wrap-past-midnight.
- Eligibility filter: pixel cap, type, dedupe of done items.
- Runner decisions as pure functions: given (window, charging, appState,
  importActive, memWarning) → run | pause | idle — the preemption ladder
  becomes a table-driven test.

### Implementation phases

1. **Model bring-up (no UI)** — convert + bundle `assets/models/real-esrgan-x2.tflite`;
   `src/lib/upscale.ts` with `upscaleImage(uri, { scale, onProgress })`:
   tile loop, overlap blending, JPEG re-encode via expo-image-manipulator,
   progress callbacks per tile. Unit-test the pure parts (tile planning,
   blend weights) in vitest. Device-safety gate (no UI ships until it
   passes): peak app RSS during a full 1 MP → 4 MP run stays under a
   ~150 MB budget (`adb shell dumpsys meminfo`); no ANR (JS thread yields
   every tile); cancel works mid-run; backgrounding aborts cleanly; an
   8+ MP source is refused by the input cap, never attempted.
2. **Viewer integration** — `useUpscale` hook: run → write `cache/upscaled/
   <id>.x2.jpg` → swap URI in the viewer → revert chip; keep the original
   fully untouched. Gate the action behind the input cap (> ~8 MP → Enhance
   disabled with an explanation). Enhance sheet gains "Queue for batch".
3. **Batch queue + scheduler** — DB v13 `upscale_queue`, `upscale-queue.ts`
   runner with windows + preemption ladder, banner, `/enhance-queue` screen,
   selection-mode "Enhance…", vitest suites for window math and the
   decision ladder. Ships with Anytime + Night window; Charging-only lands
   with `expo-battery` (native rebuild) — defer if it slips.
4. **Export** — Save/Share the upscaled file via existing SAF/share plumbing
   (`expo-sharing`); filename `<name>.2x.jpg`.
5. **Settings + polish** — Enhance toggle/quality, window settings,
   auto-enqueue toggle (off), diagnostics entries (`diag-log`) for timing
   and pause reasons, empty-state copy. Stretch: 4× model — cut from 1.2.0
   if the 2× pipeline slips.

### Risks & mitigations

- **OOM / process kill on large images** → input pixel cap (~8 MP) +
  tile-level compute keep peak RSS flat regardless of source size; gated by
  a measured `dumpsys meminfo` check in phase 1 (the 1.0.1 zip-OOM lesson,
  applied to models).
- **Batch queue overload** → the scheduled queue is single-consumer,
  foreground-only, window-gated, preemption-checked between tiles, and
  capped at 200 pending jobs — the same bounded-design discipline as the
  import queue (1.0.1/1.0.2), never N parallel model runs.
- **Thermal / battery load** → long runs are user-initiated, visible with
  % progress (1.0.7 pattern), cancellable, single-flight, and foreground-
  only — no hidden background compute, ever; night windows shift the load
  to when the user isn't interacting.
- **Model accuracy after conversion** → the proven torch→onnx2tf→fp16 path;
  numeric validation vs Python before shipping.
- **Fast-tflite release-asset bug class** (1.0.4) → same materialize-via-
  expo-asset + `file://` resolution as `resolveModelSource()`.
- **APK size** → one fp16 model ≈ 2–6 MB; acceptable next to the ~350 MB
  debug build (release is far smaller).

### Non-goals for 1.2.0

- Video frame upscaling, face-specific restoration (GFPGAN-class), cloud
  fallback, replacing stored originals, OS-scheduled background enhancement
  (headless JS / wake locks / services), parallel model runs.

---

## Update 4 — 1.3.0 Device-to-Device Share (planned)

Goal: move selected vault items between two devices running PVVault without
the plaintext ever leaving the two app sandboxes or any cloud. A PVVault →
PVVault pipe, not an export: the receiver imports into its own vault with
thumbnails, metadata, and dedup intact.

Priorities (locked, same as 1.2.0): **privacy** first — encrypted end-to-end,
no internet service, no cloud relay; **device safety** second — bounded
memory, cancellable, foreground-only; speed last.

### Threat model

- The transport (LAN Wi-Fi, hotspot, or any file channel) is **untrusted** —
  it may be observed or intercepted; payloads must already be ciphertext.
- The two devices trust each other **only after pairing** — a one-time
  session secret is exchanged out-of-band (QR / typed code) and never hits
  the transport.
- The receiver must be able to prove each file arrived intact (SHA-256)
  and reject tampered or truncated bundles (AES-GCM auth tags).
- Nothing is discoverable: no broadcast announcements with vault info; the
  sender's server answers only sessions holding the one-time token.

### What transfers

- Selected images and/or videos (multi-select from galleries/folders, or
  "share this item" from the viewer) — original bytes, never re-encoded.
- Per item: thumbnail + sidecar + EXIF metadata (`meta_json`), so the
  receiver's item is indistinguishable from a locally imported one.
- **Not** transferred: DB-wide data (folders tree, story pins/orders,
  settings, favorites) — that is backup/restore's job, unchanged.
- Receiver-side behavior: standard import — `content_hash` dedup applies
  (existing duplicates are skipped and reported), embeddings recompute
  locally (the sender's embedding is not trusted), `dataVersion` bumps.

### Container format: PVSHR1

A share bundle generalizes the backup container (`backup.ts` refactor:
shared `vault-container.ts` with parameterized magic + key source):

```
PVSHR1 bundle = zip (streamed, level 0, fflate)
  manifest.pvv.enc    AES-256-GCM( manifest.json )   ← session key
  item/<n>.bin        AES-256-GCM( media bytes )      ← streaming per-file
  thumb/<n>.bin       AES-256-GCM( thumb bytes )
  meta/<n>.bin        AES-256-GCM( sidecar bytes )
manifest.json = { version, created_at, items: [{ n, name, type, mime, ext,
                  size, width, height, duration_ms, date_taken, date_added,
                  sha256, has_thumb, has_meta }] }
```

- **Key** = a fresh random 256-bit session key (no scrypt — there is no
  user passphrase; the key travels only via the pairing code/QR).
- **Every entry is individually encrypted**, so the zip layer handles only
  ciphertext — file names inside the bundle are vault UUIDs and leak
  nothing; the manifest (real names, dates) is itself encrypted.
- Per-item encryption enables **streaming send and receive** (no whole-
  bundle-in-memory; the 600 MB backup guard does not apply) and per-item
  resume on the receive path.
- Sender keeps `sha256` of the **plaintext** in the manifest; receiver
  re-hashes after decrypt — transport corruption and tampering both fail.

### Transport A — file exchange (ships first, zero new native deps)

- Sender: selection → "Share via file" → bundle written to `cache/share/`
  → `expo-sharing` / SAF like a backup file. The user may hand it over by
  any channel (Nearby Share, USB, chat app) — the bundle is ciphertext
  end-to-end, so the channel is irrelevant.
- Pairing code: sender shows a **short one-time code** (e.g. 8 chars derived
  from the session key); receiver must type it before import — proves the
  receiver is the intended party and never leaves the two people.
- Receiver: "Receive from file" in Settings → picker → enter code → decrypt
  + verify + import with the standard progress/resume pattern.
- Session key + pending bundle state persist in the encrypted DB so a
  killed app resumes instead of re-transferring.

### Transport B — direct LAN transfer (the real UX)

Sender hosts, receiver pulls — **the sender is the server** (sender keeps
control; nothing is pushed at a device):

- **Server**: a minimal HTTP server bound to the LAN interface. Preferred:
  `react-native-tcp-socket` (maintained, server sockets, no new permissions)
  with a tiny hand-rolled HTTP/1.1 responder (~200 lines: request line,
  headers, `Content-Length` streaming from `FileHandle` chunks). Alternative:
  a small local Kotlin module (the repo already ships `story-encoder`, so a
  `ServerSocket` module is known territory) — decided at implementation.
- **Endpoints**: `GET /pvshare/v1/manifest` (encrypted manifest), 
  `GET /pvshare/v1/item/<n>` (one encrypted entry, `Content-Length` set),
  `POST /pvshare/v1/done` (sender wipes session + closes). Bearer auth =
  one-time token; one active session; idle timeout (e.g. 10 min) auto-closes.
- **Pairing**: sender shows a QR (pure-JS `qrcode` + SVG render — no native
  dep) encoding `ip:port:token:key-check`; receiver scans with `expo-camera`
  (new native dep → dev-client rebuild) or types the code manually as
  fallback. The QR carries the session key — the transport never sees it.
- **Hotspot path**: receiver connects to the sender's hotspot at the OS
  level (user does this in Android settings; we detect and show the
  address), then the same flow — works with no shared Wi-Fi at all.
- **Receiver download**: `expo-file-system` download to `cache/share/in/`,
  per-item (resumable: manifest → loop items → verify → import), reusing
  the import-queue pacing (yields between items, cancel at boundaries).
- **Lifecycle**: foreground-only — session dies on backgrounding (same
  AppState hook as cache wipe); no wake locks, no services, nothing runs
  while the app is closed. IP is shown AND encoded in QR — mDNS/NSD
  discovery is a stretch goal, not required.

### Safety rules (locked, same discipline as 1.2.0)

- **Zero internet**: server binds LAN interfaces only; no push, no relay,
  no analytics; the only network traffic is receiver → sender inside the
  LAN/hotspot, carrying ciphertext.
- **Bounded memory**: streaming zip out, streaming decrypt in, 1 MiB chunk
  pace throughout (import-queue rules); per-item processing — one item's
  plaintext exists at a time, in the receiver's sandbox only.
- **Foreground-only, single-session**: one transfer at a time; transfers
  pause on backgrounding and die with the session timeout; user cancel
  wipes the session and cached partials immediately.
- **Fail closed**: wrong pairing code → nothing decrypts (GCM auth fails);
  hash mismatch → that item is dropped and reported, other items continue;
  sender auto-wipes `cache/share/` after `done` or timeout.
- **No plaintext on the wire, ever** — even the manifest; a network
  observer learns only "two PVVault apps exchanged N opaque blobs".

### New dependencies

| Dependency | Purpose | Native? |
|---|---|---|
| `qrcode` (+ svg render) | Sender pairing QR | No |
| `expo-camera` | Receiver QR scan | Yes — dev-client rebuild |
| `react-native-tcp-socket` | Sender LAN server | Yes — dev-client rebuild |

Transport A ships with none of these. Transport B adds all three (one
rebuild). If `expo-camera` is unacceptable, manual code entry remains the
fallback path and B still ships.

### Implementation phases

1. **Container core (no UI)** — `vault-container.ts` refactor of
   `backup.ts` (parameterized magic/key), `src/lib/share.ts`: build
   selected-items bundle (streaming zip of per-item encrypted entries),
   receive-side verify+import (streaming unzip → decrypt → sha256 →
   dedup → insertItem → embedding backfill). Vitest: round-trip, tamper,
   wrong-key, truncated-tail, dedup-on-receive.
2. **Transport A (file exchange)** — share sheet send + picker receive,
   pairing code screen, Settings section, import-queue-style progress +
   resume. Device gate: receiver memory flat on a 2 GB bundle (streamed),
   cancel works, kill/resume works, wrong code rejects cleanly.
3. **Transport B (LAN)** — server module + endpoints + QR pairing +
   receiver download loop + hotspot guidance screen. Gate: transfer
   survives airplane-mode-style interruption mid-item (resume), token
   rejects strangers, session auto-expires, nothing runs in background.
4. **Polish** — share history (sent/received, encrypted DB), diagnostics
   (`diag-log`) for transfer timings/failures, Settings copy truthful to
   the security model, docs/security.md update.

### Risks & mitigations

- **HTTP server in RN** is the least-proven piece → hand-rolled responder
  over `react-native-tcp-socket` is small and testable; Kotlin fallback is
  proven territory (`story-encoder`); Transport A already ships value if
  B slips.
- **Key exposure via screenshot of QR** → FLAG_SECURE already blocks
  screenshots; session keys are one-time and expire with the session.
- **Large selections** → per-item streaming keeps memory flat; no bundle
  size cap needed beyond disk space; sender shows total size before send.
- **Wrong-device imports / accidental sends** → pairing code required
  before any decrypt; receiver previews item count/types before import;
  nothing imports without explicit user confirmation.
- **Interop drift** → manifest `version` field; receivers refuse newer
  formats with an "update PVVault" message (mirrors the update check).

### Non-goals for 1.3.0

- Internet/cloud relay, accounts, push-based transfer, iOS-specific
  transports (AirDrop-class), whole-vault migration (backup/restore
  remains the tool), video streaming between devices (roadmap item,
  separate feature), story/folder structure transfer.

## Update 5 — 1.1.0 In-vault Search

Goal: type a few characters anywhere in the app and instantly find vault
items by filename, metadata, and (later) visual/semantic content — without
weakening the privacy model one bit.

### Privacy posture (locked first, same discipline as 1.2.0/1.3.0)

- Everything searchable lives in the SQLCipher DB — filenames, metadata,
  index tables. **Nothing is sent anywhere; no new permissions; no new
  native deps required** (pending the one FTS5 probe below).
- Search text never touches plaintext file contents. We index metadata we
  already store (name, ext, dates, size, EXIF fields, folder names) — not
  decrypted media.
- `FLAG_SECURE` applies to the search screen like everything else; recent
  queries (if we keep them) go in the encrypted DB and are user-clearable.
- Fail closed: a search DB corruption degrades to "no results", never a
  crash; the FTS index is derived data and can be rebuilt from `items`.

### What we search (tiered scope)

| Tier | Fields | Source | Availability |
|---|---|---|---|
| 1 | Filename, extension | `items.name`, `items.ext` | v1 core |
| 1 | Folder name | `folders.name` | v1 core |
| 1 | Date + size | `date_taken/date_added`, `size` (queries like "june 2025", ">10mb") | v1 core |
| 2 | EXIF / sidecar metadata | `meta_json` (camera, lens, resolution) | v1.1 |
| 3 | Visual similarity | existing k-NN embeddings ("find more like this one") | v1.2 |
| 4 | Semantic/keyword | CLIP-class text embedding ("beach sunset") | later update |

Tiers 1–2 are deterministic DB work. Tier 3 exists today via the source-
point flow — search just surfaces it. Tier 4 needs a text encoder model;
it follows the 1.2.0 upscaling pattern (TFLite model, device-safety gates)
and is explicitly not in 1.1.0.

### Indexing strategy — FTS5 with a LIKE fallback

The one unknown: whether SQLCipher in our dev-client build ships with
FTS5 compiled in. expo-sqlite 58 exposes no JS-visible flag, so the
migration **probes at runtime**: create an `fts5` virtual table inside a
transaction, roll back on error, set `fts_available = 1|0` in `settings`,
and index accordingly. Both paths return identical results; FTS is just
faster at scale.

- **FTS5 path** (expected): virtual table `search_fts(item_id UNINDEXED,
  text)` + triggers on `items` INSERT/UPDATE/DELETE (name + ext + folder
  name; EXIF text joins at v1.1) or manual re-index on bump — decided at
  implementation; triggers are simpler and never drift.
- **LIKE fallback**: `WHERE name LIKE '%q%'` over a narrow projection —
  fine for thousands of rows, honestly acceptable on mid-range phones.
- Tokenizer detail (RESOLVED 2026-12-12 by probing the shipped
  `libexpo-sqlite.so` on the Nord build): **FTS5 is compiled in** with the
  `unicode61`, `porter`, and `trigram` tokenizers (no ICU). Use
  **`tokenize='trigram'`** — native case-insensitive substring matching, so
  the planned bigram-split preprocessing is dropped entirely;
  "beach" finds `IMG_20250612_beach.jpg` out of the box.
  - Trigram needs ≥ 3-char queries (`ea`, `e` return 0 rows) → the query
    builder routes 1–2-char and non-BMP-edge inputs to the LIKE path.
  - `INSERT OR REPLACE` works on FTS5 (backfill stays resumable by rowid);
    the FTS5 availability probe creates a temp virtual table and drops it.
  - Node 26 `node:sqlite` also ships FTS5+trigram → migration, triggers,
    and FTS-vs-LIKE equivalence are unit-tested in vitest without a device.
- Migration v13 = `search tables + fts probe + backfill + sort indexes
  from the optimization backlog` (one rebuild-free migration; v13 was
  already reserved).

### Search grammar (small, honest)

- Free text: substring across tier-1 fields (case-insensitive).
- Bare numbers: match size (`1048576`), width/height, year (`2025`).
- `type:image|video` — filter chips in the UI generate these; typed text
  accepts the same tokens.
- `folder:name`, `fav:true`, `before:2025-01` / `after:2025-01`,
  `>10mb` / `<1gb` size bounds.
- Unknown tokens degrade to free text — search never errors on input;
  the grammar parser is a table-driven pure function (unit-tested like
  the upscale-queue windows).

### UX shape

- Search entry: magnifier button in each gallery header (Images/Videos/
  Folders); opens a dedicated search screen (not an inline overlay) —
  keyboard up, results stream in.
- Search-as-you-type: debounce ~200 ms, query runs on the DB, results
  reuse the FlashList grid (same Thumb components, same viewer entry) so
  the result screen is the gallery, not a new surface.
- Results header: "N matches · filtered by X" + active filter chips,
  each removable.
- Recent searches (encrypted DB, max ~10, clear button) + saved filters
  (a named filter is just a stored grammar string) as a v1.1 nicety.
- Empty states: "Start typing to search your vault", "No matches for
  'x' — check spelling or clear filters".

### Device-safety rules (locked, mirroring 1.2.0)

- Query pacing: debounced input, one in-flight query (coalesce stale
  ones), yields between result pages — never a synchronous full scan on
  the UI thread.
- Backfill (v13) runs item-by-item with `yieldToUI()` between batches,
  cancelable at boundaries, resumable (status column) — the import-queue
  pattern; a 10k-item backfill must never block first paint of the app.
- Bounded result pages: 120 rows per page, append-on-scroll (same keyset
  pagination as the gallery optimization backlog — share the machinery).
- FTS index size is bounded by metadata text only (no media contents);
  expected KB-scale, verified in the phase gate.

### Implementation phases

1. **Search core (no UI)** ✅ DONE (2026-12-12) — grammar parser
   (`search-grammar.ts`), SQL builder (`search-query.ts`), v13 migration
   (FTS probe + `search_fts` trigram table + sync triggers + backfill +
   backlog name/size indexes) in `db.ts`. Gate: FTS and LIKE paths proven
   to return identical rows in vitest against real SQLite (`node:sqlite`
   has the same FTS5+trigram stack as the shipped libexpo-sqlite.so);
   88/88 tests green, tsc + eslint clean. On-device 10k-row backfill
   timing (diag-log span) still to measure at the device phase.
2. **Search screen + entry points** — debounce, filter chips, results
   grid reusing gallery components, viewer handoff, recent searches.
   Gate: search-as-you-type stays ≥ 55 fps in FlashList profiling; back
   gesture closes cleanly.
3. **Metadata tier (v1.1)** — EXIF/sidecar text into the index, camera/
   resolution facets, saved filters.
4. **Visual tier (v1.2)** — "find similar" as a search mode built on the
   existing k-NN ranking (uses the memoized-matrix optimization from the
   backlog); text-encoder semantic search stays a later update.

### Risks & mitigations

- **FTS5 missing from the SQLCipher build** → probe + LIKE fallback
  already designed in; both return identical rows; FTS is a pure speed
  upgrade, not a feature gate.
- **Trigger drift** (FTS rows out of sync with items) → every write path
  goes through `db.ts` helpers; a `rebuildSearchIndex()` maintenance
  action in Settings covers any future drift (and import/restore/share
  call it once per bulk operation).
- **Grammar creep** → fixed token set above; anything new must fit the
  table-driven parser or it doesn't ship.
- **Encrypted-DB FTS performance** → SQLCipher page cipher overhead is
  constant per page; FTS offsets it with far fewer rows scanned. Phase-1
  gate measures both paths on-device.

### Non-goals for 1.1.0

- Searching **inside** media contents (OCR, audio transcription) — never;
  privacy surface we don't want to open, and device cost is huge.
- Semantic keyword search (CLIP-class) — later update behind the same
  TFLite gates as 1.2.0.
- Cloud/global search integrations of any kind — zero internet is a
  product principle, not an implementation detail.

## Optimization backlog (audited, prioritized)

Audit of hot paths after 1.0. Ranked by the locked rule: **device safety
(no crash / no overload) and privacy outrank everything; speed is a
non-goal** — so items are ordered by how much they reduce memory, crash
risk, and battery drain, not raw milliseconds.

### P0 — Streaming backup export/restore (device safety)

- **Found**: `src/lib/backup.ts` builds the entire zip archive in memory
  (`zipSync`) guarded by `MAX_BACKUP_BYTES = 600 MB`. A vault past the
  guard becomes un-backupable; one near the guard risks an OOM kill on
  low-RAM devices — the exact failure mode 1.2.0 exists to avoid.
- **Fix**: stream the zip out (fflate `Zip` + `ZipPassThrough` entries →
  `FileHandle` chunk writes) and stream restore in (streaming unzip →
  per-entry decrypt), reusing import-queue pacing (1 MiB chunks,
  `yieldToUI()` between entries, cancel at boundaries). Peak RSS target:
  flat regardless of vault size.
- **Synergy**: the same per-entry streaming container is the core of the
  1.3.0 share refactor (`vault-container.ts`) — implement them together.

### P1 — Viewer full-res decode (memory)

- **Found**: `ZoomableImage` renders `Animated.Image source={{ uri }}` —
  the full-resolution original decodes immediately, and PagerView loads
  media on up to 3 adjacent pages (`shouldLoad <= 1`), so flipping through
  12 MP+ photos holds several full-size bitmaps at once.
- **Live evidence (Nord, 2026-12-12 03:40)**: browsing session peaked at
  **703 MB PSS** on a device with <1 GB free RAM and 3.3 GB swapped;
  gfxinfo recorded two **~4.4 s frame stalls** — the UI froze ~5 s (user
  experienced "frozen"), no ANR, process survived. Both Fresco (RN Image)
  and Glide (expo-image) decoder thread pools were active simultaneously —
  two full image pipelines in one app.
- **Fix**: two-stage load — instant 512–1024 px preview (existing thumb or
  a downscaled temp) while the full-res decodes; standardize the viewer on
  `expo-image` (one pipeline, downscaling + disk cache) instead of RN
  `Animated.Image`. Pairs with 1.2.0: the Enhance view needs a safe
  preview surface anyway.

### P1 — Incremental gallery reloads (device load + battery)

- **Found**: `useVaultItems` re-runs `listItems` for ALL rows on every
  `dataVersion` bump and every sort change — one favorite tap in the
  viewer re-queries and re-renders the entire collection.
- **Fix**: keyset pagination (LIMIT + `date_added`/`id` cursor) with
  append-on-scroll, plus patch-style updates on bumps (re-fetch only
  changed ids) instead of full reloads. Keep the 5 s self-heal fallback.

### P1 — Sort-overlay / gesture re-render churn (live repro, 2026-12-12)

- **Repro**: user-confirmed freezes when opening/closing the sort overlay
  and on grid pinch gestures — matches the 03:40 freeze window in gfxinfo.
- **Found**: `Thumb` is not `React.memo`'d and the modal lives inside
  `GalleryScreen`, so every open/close re-renders all mounted cells; the
  pinch handler and the overlay steppers mutate `columns`, re-running the
  full O(n) `masonryColumns` layout and remounting the list
  (`key={viewMode}-${gridStyle}-${columns}`).
- **Compounding**: store setters persist each change with `setSetting`
  (SQLCipher write) and `useVaultItems` re-queries all rows on sort
  change; `useDuplicateSummary` re-aggregates on every bump.
- **Fix**: memoize `Thumb`; move the overlay into a child component so
  open/close re-renders only the modal; keep `columns`/`gridStyle`
  changes out of the FlashList `key` (rely on `numColumns`/`masonry`
  updates); debounce the stepper and persist settings on close.

### P2 — Missing sort indexes (db)

- **Found**: indexes exist for type+date, folder, favorite, hash — name
  and size sorts full-scan the `items` table.
- **Fix**: `idx_items_name`, `idx_items_size` in migration v13 (already
  reserved by the 1.2.0 upscale queue — ride along, no extra version).

### P2 — k-NN embedding loads (memory + latency)

- **Found**: `rankBySimilarityTo` loads every embedding from SQL into JS
  on each invocation; large vaults pay a full table read per "Similar"
  tap.
- **Fix**: memoize a float32 matrix + id list invalidated by
  `dataVersion`; select top-k with a bounded heap instead of a full sort.
  Stays dependency-free (no native vector extension).

### P2 — Second thumbnail size (memory at dense grid)

- **Found**: a single 512 px thumb serves every density; pinch-out to
  dense grids decodes 512 px for ~100 px cells (wasted memory), and the
  viewer has no preview tier (see P1 viewer).
- **Fix**: add a ~192 px variant generated at import (backfilled lazily
  for pre-existing items), chosen by cell size.

### Watch list (no action yet)

- Stories clustering is capped (`MAX_CLUSTER_INPUT = 1000`) — keep the
  cap and confirm the clustering pass stays off the UI thread with yields
  as vaults grow.
- Import pipeline already streams with yields — no change needed.
- Cache wipe on background, FLAG_SECURE, single-flight model runs — in
  place; regressions in any of these are release blockers (diag-log
  covers memory warnings).
