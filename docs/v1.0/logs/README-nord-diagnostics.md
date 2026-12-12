# Nord Diagnostics Captures (Dec 2026)

Captured during the multi-zip import / stories / indexing investigation on the
OnePlus Nord (`com.pvvault.app`). Context: v1.0.1 → v1.0.8, collected over
WiFi-debugging `adb` sessions (USB kept disconnecting).

| File | What it holds | Why it matters |
|---|---|---|
| `nord-logcat-2026-12-12.txt` | Full `logcat -d` dump (14,866 lines) after 1.0.8 install; shows no crashes/ANRs for the current build, one Hans freeze (screen off), indexing sweeps running at ~1 image/s with zero embedding errors | Baseline health snapshot; the clean reference for "working" |
| `nord-dropbox-2026-12-12.txt` | `dumpsys dropbox --print` (system crash/ANR store) | Two ANRs + two crashes dated Dec 9–10, i.e. **pre-1.0.7** builds; contents already lost by the system. Nothing attributed to 1.0.7+ |

Earlier working captures (`/tmp/nord-*.txt` from Dec 10–11: raw sweep logs,
stalled-sweep trace, stall reproduction) were rotated out of /tmp before they
could be archived; their key findings are recorded in `CHANGELOG.md` and the
git history (fixes: embeddings `file://` resolution, setImmediate yields,
pivot-bucket clustering, progress reporting, centroid seed for ordering).

Key facts learned from these captures:

- **Root cause of "indexing does nothing" (release builds):** `fast-tflite`
  received a bare asset name from `Image.resolveAssetSource` →
  `java.net.MalformedURLException` on every image. Fixed in 1.0.4 (expo-asset →
  `file://` URL).
- **Hans freezer (ColorOS)** suspends the app process when it leaves the
  foreground, pausing JS timers — root cause of apparent mid-import/indexing
  hangs. Mitigated via `adb shell dumpsys deviceidle whitelist +com.pvvault.app`
  and `cmd appops set com.pvvault.app RUN_ANY_IN_BACKGROUND allow` plus
  setImmediate-based yields and in-app visibility of progress.
- **Storage pressure:** user data partition 96% full (10 GB free) — not an app
  defect; worth warning before further large imports.
- **No crash traffic** for the 1.0.7/1.0.8 builds.
