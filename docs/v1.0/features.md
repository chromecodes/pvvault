# Features

Route map: `/` Images · `/videos` · `/stories` · `/folders` · `/settings` ·
`/folder/[id]` · `/story/[key]` · `/duplicates`.

## App lock
- On cold start and whenever the app returns from the background, `AppLock`
  (`src/components/AppLock.tsx`) requests biometrics or the device passcode via
  `expo-local-authentication` (`disableDeviceFallback: false`).
- If the device has no enrolled credential — or the module isn't linked — it
  unlocks rather than trapping the user.
- Toggle: **Settings → Security → Require unlock on launch & return** (`appLock`).

## Browse (Images / Videos)
`GalleryScreen.tsx`, shared by both tabs:
- **View modes**: grid (masonry / square / portrait / landscape), list; columns 2–6.
- **Sort**: date added / date taken / name / size, asc/desc; persisted.
- **Month highlights**: circular covers filter the grid to a month.
- **Similarity sort**: pick a source image ("Similar") → the vault reorders by
  cosine distance and shows a `%` similarity badge.
- **Selection**: long-press enters select mode; **hold-and-drag** range-selects
  (deselect when starting on a selected cell); Move-to-folder / Delete.
- **Import**: photo picker (images + videos). Duplicates are **kept**.
- **Videos tab** uses dedicated single-column 16:9 cards (play button, duration,
  resolution/size).

## Viewer
`ViewerModal.tsx`:
- Swipeable pager; images support pinch-zoom, double-tap zoom, swipe-down to dismiss.
- **Info sheet** (see [Metadata](#metadata--file-info)) with per-field copy.
- Actions: Info · Similar · Move · Delete.

## Custom video player
`VideoPlayer.tsx`:
- Tap toggles chrome · **double-tap left/right** seeks ∓/±10 s · tap centre = play/pause.
- **Vertical drag**: left half = brightness (dim overlay), right half = volume.
- **Pinch-to-zoom** (1–4×), **speed** cycle (0.5/1/1.5/2×), **mute**, **rotate**
  (landscape via `expo-screen-orientation`), draggable seek bar.

## Stories
Clusters of visually similar images ordered into a flowing video. Full algorithm
in [stories.md](./stories.md).
- Grid of story cards (cover, frame count, reference count); long-press/button → export.
- Player: paged shorts; **timeline ribbon** to drag-reorder, pin frames as
  references, **swap** references, and **Rebuild** (staged — no re-encode on reorder).
- **Merge** (header, git-merge icon): fold another story into the current one —
  members union, references from both are kept (A's first), and the result is
  re-grouped around them. The merge persists in `story_merges`, so the combined
  story survives rebuilds and grouping-threshold changes. The two source stories'
  pin/order rows are cleaned up.
- The video re-encodes only when you press **Rebuild**.

## Duplicates
`src/app/duplicates.tsx`, reached from the **Images header badge** (shows the
number of extra copies):
- Groups identical files by `content_hash`.
- Per group: **tap** a copy to keep it (green check), **hold** to inspect;
  **Delete N duplicates** (keep one) or **Delete all**.
- Header action: keep one per group and delete the rest everywhere.

## Metadata & file info
`src/lib/exif.ts` + `src/lib/metadata.ts`, shown in the viewer's Info sheet:
- **EXIF** (dependency-free reader): Make/Model, lens, software, exposure,
  aperture, ISO, focal length, orientation, GPS, date taken — decoded from JPEG
  `Exif\0\0`, PNG `eXIf`, WebP/HEIC TIFF blocks.
- **Sidecars**: files sharing the media base name (`photo.info.json`, `.txt`,
  `.xmp`, …) are parsed and flattened, and the file is **saved with the item**
  (`<id>.meta.<ext>`).
- Every field is **selectable** and has a **copy** button; **Copy all** copies the
  whole record. `date_taken` is taken from EXIF (or the sidecar's `meta.date`).

## Folders
Nested folders (`/folders`, `/folder/[id]`); media can be moved between them via
the viewer or selection toolbar. Deleting a folder unfiles its items and lifts
its subfolders.

## Settings
`src/app/(tabs)/settings.tsx`:
- **Hero + stat tiles** (images, videos, on-disk).
- **Appearance**: seven theme presets (Violet, Slate grey, Dim black, Ocean,
  Emerald, Sunset, Rose), Cozy/Compact density, default gallery columns and grid
  shape. Changes apply live.
- **Similar images index**: coverage + progress, build remaining.
- **Stories**: grouping-threshold and reference-similarity **sliders**, playback
  speed and image-fit options.
- **Security**: app-lock toggle + facts.
- **Backup**: export / restore (see [security.md](./security.md)).
- **App updates**: check the configured EAS Update channel, download an OTA
  bundle, and restart into it. See [development.md](./development.md#shipping-updates-ota).
- **Standalone APK**: check an HTTPS update manifest, download a signed APK with
  progress, and open Android's installer. See
  [development.md](./development.md#standalone-apk-updates).
- **Danger**: delete entire vault.
