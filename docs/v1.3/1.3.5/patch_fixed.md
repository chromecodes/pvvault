# Patch fixed — Dedicated Storage settings section (1.3.5)

**Patch:** 1.3.5
**Released:** 2026-12-16
**Version name:** `1.3.5` · **versionCode:** `25` · **runtimeVersion:** `1.3.5`
**Implementation commit:** `319e7aa`
**Issue:** [patch_issue.md](./patch_issue.md)
**Plan:** [patch_plan.md](./patch_plan.md)
**APK:** `~/pvvault-updates/releases/PVVault-1.3.5-25.apk`
**SHA-256:** `fad4462766efbff8c966d2282a9a624a4d6909f841dda35fb6fd59c9752e542c`
**Size:** 135,631,142 bytes (`arm64-v8a`)
**Signing cert SHA-256:** `621c243870624fdfa30212fde68f21b93beb9d9a7d04fb7228b5933cbe7aa0b2`

---

## 1. What was delivered

A dedicated **Settings → Storage** screen (new destination in the App group),
built on the existing settings primitives:

- **Device space** — free/total from `Paths.availableDiskSpace` /
  `totalDiskSpace`, used-ratio bar, manual recalculate.
- **Vault data** — Images and Videos (counts + sizes from the DB stats),
  Enhanced versions and Thumbnails sizes (directory totals, informational).
- **Caches** — Story cache with its own size and a confirmed Clear action;
  Other cache with a total plus **per-entry rows** (each top-level cache
  directory labelled — Image cache, Http cache, Temporary files, Indexing /
  Settings cache when present — sized and individually clearable). Loose
  top-level files are grouped as Temporary files and respect a
  one-minute recent-write guard.
- **Cache limiter** — 256 MB / 512 MB / 1 GB / 2 GB / Unlimited (default
  2 GB) capping story videos + other cache combined, evicting oldest first
  (other cache first, then story videos keeping the just-encoded one).
  Enforced at launch, on change, and after story encodes (the encoder's old
  hardcoded 1 GiB cap now reads the same setting). Originals and enhanced
  versions are never touched by clearing or enforcement.

Display sizes use the native recursive `Directory.size` — the first
implementation walked the ~1 GB image cache file-by-file in JS and took
over a minute to measure; the shipped version reads totals natively and
only enumerates files for actual eviction/clear operations. Enforcement
also short-circuits on native totals when already under the limit, so
launch-time checks are effectively free in the common case.

## 2. Verification

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | pass |
| `npx expo lint` | pass |
| `npx vitest run` | **27 files / 318 tests passed** (incl. storage-core formatting, limit parsing, eviction planning, nav inventory) |
| APK signature | **Verified** using v2 scheme, `CN=PVVault, OU=Mobile, O=PVVault` |

Final build ran under a `MemoryMax=8G` systemd scope (incremental,
BUILD SUCCESSFUL in 58s after the label polish; earlier full build 8m 25s
with single-worker settings after an OOM-killed daemon retry).

## 3. Physical-device QA (OnePlus Nord AC2001)

Values shown by the shipped build at QA time:

- Free space **18.5 GB of 220 GB** total (201 GB used overall).
- Images **8,632 photos · 1.1 GB**; Videos **0 · 0 B**.
- Enhanced versions **6 saved · 3.8 MB**; Thumbnails **194 MB**.
- Story cache **4 encoded videos · 1.8 MB**.
- Other cache **1010 MB** total, split into entries: Temporary files
  (381 KB loose files) and Http cache, each with its own size and Clear
  button.
- **Clear-all test:** confirmed clear of Other cache dropped the managed
  total from 1011 MB to 1.8 MB (story cache only).
- **Per-entry clear test:** clearing the Temporary-files entry (381 KB)
  removed just that row (managed total 2.1 → 1.8 MB); Http cache untouched.
- **Limiter test:** switching the chip to 1 GB selected it (accessibility
  selected state), then restored to the 2 GB default.
- Capture protection was OFF for these screenshots (turned off at QA start)
  and **restored ON** at the end: switch checked, assurance “blocked”,
  `adb screencap` returns zero bytes. Device left protected.
- Upgrade install `adb install -r` over 1.3.4 succeeded; vault intact
  (8,632 items).

## 4. Build and publication

Non-clean `npx expo prebuild --platform android` (versionCode 25), then
`npm run build:release -- arm64-v8a` inside `MemoryMax=8G` scopes.
Published atomically via a `.tmp` copy + rename; `pvvault-update.service`
regenerated the manifest. Live verification:

```text
GET /pvvault/update.json
  versionCode: 25
  versionName: 1.3.5
  sha256: fad4462766efbff8c966d2282a9a624a4d6909f841dda35fb6fd59c9752e542c
  sizeBytes: 135631142

HEAD /pvvault/releases/PVVault-1.3.5-25.apk
  HTTP/2 200
  content-length: 135631142
```

## 5. Follow-ups

- None blocking. If the OS image cache regrows quickly in normal use, the
  limiter's launch-time enforcement keeps the managed total bounded without
  manual clears.
