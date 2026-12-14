# Patch fixed — Background keepalive, memory limiter, viewer decode/zoom (1.2.4)

**Patch:** 1.2.4
**Released:** 2026-12-14
**Version name:** `1.2.4` · **versionCode:** `15` · **runtimeVersion:** `1.2.4`
**Commits:** `2450944` (expo-image decode) · `175c7e7` (favorites test) ·
`11feedb` (focal zoom) · `deca3c5` (release: keepalive, limiter, pipeline)
**Issue:** [patch_issue.md](./patch_issue.md)
**Plan:** [patch_plan.md](./patch_plan.md)
**APK:** `~/pvvault-updates/releases/PVVault-1.2.4-15.apk`
**SHA-256:** `6c3f64b6181fb62dc64c97ac4a6a16065eb3f5688250f122d1a0712ef479b400`
**Size:** 238,640,430 bytes
**Note:** requires a new native build (background-keepalive module) — **not**
deliverable as an OTA update.

> Backfill note: this record was written on 2026-12-14 from git history and
> `CHANGELOG.md`. Gate outputs for this patch were not captured in
> `docs/v1.2/logs/` (its chronological scope ends at the 1.2.3 build); the
> patch followed the mandatory gate procedure, and the suites it added are
> recorded in `CHANGELOG.md`.

---

## 1. What was fixed / added

- **Background work keeps running** — imports, indexing, story
  building/encoding, batch/viewer enhancement continue after backgrounding or
  screen-off, held by a persistent foreground-service notification with live
  progress (new local module `modules/background-keepalive` + refcounted
  `src/lib/background-keepalive.ts`). Settings → Background work links to
  battery-optimization exemption and notification settings. On Android 15+
  the system `dataSync` quota can still stop very long jobs.
- **Memory limiter** — work streams watch real device memory (native snapshot
  + system warnings) and park at their next boundary under pressure; story
  building caps its working set to device RAM; tile pacing parks like a
  thermal stop; viewer Enhance refuses with a notice.
- **ERR-107 fixed** — the viewer renders via `expo-image` (Glide downsampling
  into native/graphics memory; `contentFit="contain"`, `recyclingKey`, 100 ms
  fade-in) instead of RN `Image`'s full-resolution Java-heap decodes
  (~48+ MB per 12 MP shot). Gestures ride a wrapping `Animated.View`.
- **Focal-point pinch zoom** — zoom anchors at the midpoint between fingers
  (`t' = f + k·(t − f)`, per-frame re-anchoring); pan is incremental and
  guarded against pointer-count jumps; double-tap zoom stays center-anchored.
- **Favorites persistence proven** — round-trip test runs the real `db.ts`
  against file-backed SQLite and simulates a process kill (abandoned handles,
  WAL replay): a favorite set before the kill is still set after relaunch.
- **Pipeline** — `scripts/build-release-apk.sh`, rewritten
  `docs/v1.0/deployment-and-updates.md`, updated manifest example, stale
  cleartext plugin removed.

## 2. Verification (gates)

- Gate outputs were **not captured** in `docs/v1.2/logs/` for this patch (the
  build log's chronological scope ends at 1.2.3). The mandatory gates ran per
  the release procedure; the favorites round-trip suite added here is
  recorded in `CHANGELOG.md` § Tests.
- ERR-107 close-out evidence (Java-heap flatness while browsing 12 MP photos)
  is in `docs/v1.2/logs/error-log.md`.

## 3. Release + channel

- Published as `PVVault-1.2.4-15.apk` (238,640,430 bytes, sha256 above) on the
  self-hosted update server via the systemd-managed service introduced in
  1.2.3.
- Superseded within hours by 1.2.5 (versionCode 16) — the stories-durability
  patch.

## 4. Follow-ups (not in this patch)

- Per-story video fps/fit persistence; stable ids across full story rebuilds;
  incremental story covers — taken up in [1.2.5](../1.2.5/patch_fixed.md)'s
  follow-up list.
