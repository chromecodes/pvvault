# Error log — 1.2.x (Upscale · Popup-close OOM · Preserved versions)

Errors and incidents from the 1.2.0 → 1.2.3 line. Status: ✅ fixed · 🟡 mitigated · ❌ open.

> Scope: `7f4252c` (1.2.0-11) → `a1c6497` (1.2.1-12) → `189b457` (1.2.2-13) → `bd5e3a7`
> (1.2.3-14) → post-1.2.3 viewer fixes (`2450944` expo-image, `11feedb` focal zoom).
> See [v1.2 plan](../plan.md) · [Build log](./build-log.md)

---

### ERR-101 — Popup-close OOM crashes (the critical one) ✅
**Symptom:** 4 fatal `java.lang.OutOfMemoryError` crashes on the Nord (12-13, 01:30–02:04,
~1–2 min apart), each with the 402 MB Java heap exhausted, dying inside React Native
Fabric mount/frame paths. User trigger: **closing popups** — Info, sort menu, overlays.
**Cause:** `ViewerModal` mounted one `Animated.View` per vault item (the real vault holds
~8.7k), all sharing the parent's `pageStyle` worklet — thousands of Reanimated
registrations updated on every dismiss-drag frame, and every swipe/open/close pushed a
Fabric mount storm over the full item count. On-device GC capture during a live
repro session measured **~90 MB of Java-heap garbage per viewer/popup cycle**
(explicit GCs freed 89 MB / 93 MB at popup open; idle heap is only 12 MB). Rapid cycles
filled the heap; the close-time mount batch was where it tipped over.
**Fix:** far pager pages are inert plain `View`s — only the active window (±2 pages) is
animated, cutting per-cycle mount work by ~99.9%. Commit `189b457` (1.2.2) shipped the
modal-dismiss change; the pager fix ships in 1.2.3-14.

### ERR-102 — Gray screen (stuck dim scrim) after closing sheets ✅
**Symptom:** dismissing a modal sheet sometimes left a full-screen gray scrim over the app.
**Cause:** the custom Reanimated exit animation raced the native `Modal` window dismissal
on Android 15 / ColorOS.
**Fix:** `useSheetMotion` dismisses immediately for modal-mounted sheets
(`nativeModalExit = true`) and the Modal's own `animationType="fade"` owns the close
transition. Commit `189b457`.

### ERR-103 — Crash/ANR diagnostics unrecoverable 🟡
**Symptom:** every `data_app_crash` / `data_app_anr` dropbox entry for 12-13 read
"contents lost" — including the ANR that followed the 1.2.1 install (04:46).
**Cause:** device storage 95% full (11 GB free of 220 GB); Android trimmed dropbox
bodies under pressure.
**Mitigation:** crash stacks recovered via `logcat -d -b crash`; the in-app diag DB
(`diag-log`) recorded route + events but its bodies were also dropped. **Device-side
storage cleanup is still pending (user action)** — until then, crash reports on this
device remain unreliable.

### ERR-104 — `deleteItemFiles` leaked enhanced artifacts ✅ *(found during 1.2.3)*
**Symptom:** deleting a vault item removed media, thumbnail, and sidecar files but left
its enhanced 2× output behind.
**Cause:** the enhanced-file path was only known to the upscale queue's sweeper.
**Fix:** `deleteItemFiles` now deletes `enhanced/<itemId>.x2.jpg` with the rest.

### ERR-105 — Upscale queue orphan sweep was a silent no-op ✅
**Symptom:** enhanced outputs for deleted items were never cleaned up.
**Cause:** inverted guard in `cleanupOrphans` — `if (child instanceof File) continue;`
skipped every file and only processed directories.
**Fix:** condition corrected to `if (!(child instanceof File)) continue;`. With preserved
versions (1.2.3) the keep-set is now `SELECT id FROM items` — an output is an orphan
only when its item no longer exists.

### ERR-106 — Update server returned 502 after host reboot ✅
**Symptom:** in-app update check failed with HTTP 502 from
`https://<node>.<tailnet>.ts.net/pvvault/update.json`.
**Cause:** `scripts/serve-update.mjs` was a hand-started terminal process; it died when
the host rebooted (~16 h earlier) while the `tailscale serve` route (HTTPS :443 →
`127.0.0.1:8787`) stayed configured — every request hit a dead upstream → 502.
**Fix:** the server now runs as a **linger-enabled systemd user service**
(`~/.config/systemd/user/pvvault-update.service`, `Restart=on-failure`,
`loginctl enable-linger`), so reboots and logouts can't take it down. 1.2.3-14
re-published; manifest sha256 verified against the APK bytes.

### ERR-107 — Viewer OOM from full-resolution decodes ✅ *(post-1.2.3)*
**Symptom:** the image viewer could exhaust the Java heap while browsing 12 MP
photos — a separate OOM source from ERR-101's mount storm (that fix shrank the
per-cycle garbage; this one removes the largest single allocations).
**Cause:** React Native's `Image` (`Animated.Image` in `ZoomableImage`) decoded the
FULL-resolution photo into a software bitmap on the Java heap — 48+ MB per 12 MP
shot — regardless of the size it is displayed at.
**Fix:** the viewer renders via `expo-image` (Glide), which downsamples to the view
size and decodes into native/graphics memory instead of the Java heap
(`contentFit="contain"`, `recyclingKey` per uri, 100 ms fade-in). The zoom/pan
transform moved to a wrapping `Animated.View`, so gesture behavior is unchanged.
Commit `2450944`.

---

## Diagnostics playbook (what worked on the Nord)

- `FLAG_SECURE` blanks `uiautomator dump` — UI cannot be driven or inspected remotely;
  reproduction must be manual (user drives, agent samples).
- Dropbox bodies are lost at low storage — `logcat -d -b crash` is the reliable path.
- GC logs in the main buffer (`Explicit concurrent copying GC freed …`) quantify
  per-interaction heap churn — decisive evidence when static analysis can't size a storm.
- `logcat -b events` (`am_kill`, `am_crash`, `am_proc_died`) distinguishes user task
  removals from crashes.
