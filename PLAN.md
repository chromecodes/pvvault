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
