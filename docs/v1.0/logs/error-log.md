# Error log

Errors hit during development, with root cause and resolution. Log excerpts are
from the Metro/dev console.

Status: ✅ fixed · 🟡 mitigated · ⚪ informational

> See also: [Changelog](../../CHANGELOG.md) · [Build log](./build-log.md) · [Docs index](../README.md)

---

### ERR-001 — Pinned frame not at index 0 ✅
**Symptom:** after pinning a reference, the story re-ordered but the pin wasn't first.
**Cause:** `applySavedOrder`/`reorderAroundReferences` replayed a saved/manual order
on top of the algorithm output, pulling the pin (and its matches) back to old slots.
**Fix:** reference grouping is authoritative; saved orders may only reorder
**within** groups (`reorderWithinGroups`), and pin/swap use the algorithm output
directly (`applyPins`). See `src/lib/story-order.ts`.

### ERR-002 — `story_pins` transaction / UNIQUE errors ✅ *(historic)*
**Symptom:**
```
ERROR Error: cannot start a transaction within a transaction
ERROR Error: cannot commit - no transaction is active
ERROR Error code 19: UNIQUE constraint failed: story_pins.key, story_pins.item_id
```
**Cause:** `setStoryPins` opened a nested transaction and inserted without conflict
handling.
**Fix:** removed the nested transaction; delete-then-`INSERT OR REPLACE`
(`src/lib/db.ts`). Commit `e97ad2d`.

### ERR-003 — Native `NullPointerException` + `[Worklets] JavaScript context is not available` 🟡
**Symptom:**
```
Android ERROR Your app just crashed.
java.lang.NullPointerException
  ...CxxInspectorPackagerConnection$WebSocketDelegate.didReceiveMessage
Android ERROR [Worklets] JavaScript context is not available yet.
```
**Cause:** a storm of unhandled promise rejections (ERR-004) tripped React Native's
dev inspector.
**Fix:** eliminated the underlying rejections (ERR-004); failures are now
try/caught and logged once.

### ERR-004 — `Cannot use shared object that was already released` (video player) ✅
**Symptom:**
```
ERROR Uncaught (in promise) Error: The 1st argument cannot be cast to type VideoPlayer (received Integer)
→ Cannot use shared object that was already released
  resetPlayhead (src/app/story/[key].tsx)
```
**Cause:** after a reorder, `storyVideoKey` changed → the video re-encoded →
`useVideoPlayer` released the old native player, but `resetPlayhead()` then set
`player.currentTime = 0` on the stale handle in `playersRef`.
**Fix:** `safeSetCurrentTime`/`safeSetLoop`/`safePlayer` guard every imperative
player call; `onPlayerCreated` unregisters on cleanup; `handlePinToggle` is
try/catch/finally with a busy ref.

### ERR-005 — Swapped reference's children didn't follow ✅
**Symptom:** swapping references moved the reference frame but not its similar frames.
**Cause:** `applyPins` overlaid the *previous* non-reference order on the new
algorithm output, pulling children back.
**Fix:** `applyPins` uses the `orderClusterWithGroups` output directly, so each
segment is `[ref, …its children]`.

### ERR-006 — Drag-select did nothing ✅
**Symptom:** long-press + drag didn't select ranges in the gallery/folder grids.
**Cause (layered):**
1. Handlers were on a **sibling** full-screen overlay — RN's responder system only
   negotiates along the touched view's ancestor chain.
2. The folder screen never set the overlay active.
3. The RNGH `GestureDetector` wrapper View was **collapsable** on Android (no native
   view to attach to), and the pan couldn't coordinate with the native scroll view.
**Fix:** move handlers onto the list **container** (ancestor) with
`onMoveShouldSetResponderCapture` + `onTouch*` fallback, `collapsable={false}`, and
hit-test against real item layouts via `flashRef.getLayout(i)` (masonry-safe).
`endUnlessCaptured()` on the cell's `onPressOut` cleans up a long-press without a drag.

### ERR-007 — `sample.zip` import failed (exifr on Hermes) ✅
**Symptom:**
```
Android Bundled ... exifr/dist/full.umd.js (1 module)
WARN exif parse failed [TypeError: undefined is not a function]
ERROR [TypeError: Cannot read property 'includes' of undefined]
ERROR [SyntaxError: 19:18:Invalid expression encountered]   (later run)
```
**Cause:** `exifr`'s UMD build reads `navigator.userAgent` at **module init** —
removed in React Native → `userAgent.includes` throws; the module then failed to
parse under Hermes.
**Fix:** replaced `exifr` with a dependency-free EXIF/TIFF reader
(`src/lib/exif.ts`, follows IFD0 → Exif → GPS, JPEG/PNG/WebP/HEIC). Validated
against a real EXIF JPEG. Removed the `navigator.userAgent` polyfill and the
`exifr` dependency.

### ERR-008 — `GO_BACK was not handled by any navigator` ✅
**Symptom:**
```
ERROR The action 'GO_BACK' was not handled by any navigator.
```
**Cause:** `router.back()` called when the screen was the root of the stack
(deep link / restored state).
**Fix:** `goBack(fallback)` (`src/lib/nav.ts`) — `router.canGoBack() ? back : replace(fallback)`;
used in story player, folder, duplicates.

### ERR-009 — Slider rebuild thrash / dropped final value ✅
**Symptom:** dragging the similarity slider triggered slow rebuilds and the final
value was sometimes ignored.
**Cause:** the Stories effect depended on the slider values; `rebuild` returned
early while building, dropping requests.
**Fix:** history — debounce (300 ms) → coalescing store with latest-wins → final
model: rebuild only on focus, skip when `builtKey` unchanged (`dataVersion|threshold|pin`).

### ERR-010 — `expo-doctor` failures ✅
**Symptom:**
```
✖ Validate packages against React Native Directory package metadata
✖ Check that packages match versions required by installed Expo SDK  (15 outdated)
2 checks failed
```
**Fix:** removed unused deps; `npx expo install --fix` to align versions; excluded
`story-encoder` (local) and `react-native-fast-tflite` (intentional) via
`expo.doctor.reactNativeDirectoryCheck.exclude`. Result: **20/20**.

### ERR-011 — React Compiler lint errors ✅
**Symptom (examples):**
```
error  Cannot access refs during render            (react-hooks/refs)
error  Cannot access variable before it is declared
error  This value cannot be modified               (react-hooks/immutability)
error  Calling setState synchronously within an effect  (react-hooks/set-state-in-effect)
```
**Cause:** the strict React Compiler rules flag imperative APIs (expo-video
player, reanimated shared values, gesture refs) and ref access in render.
**Fix:** narrowed file-level disables for `react-hooks/refs, react-hooks/immutability`
in the imperative components; moved `setOrientation` above its use; deferred
auto-auth / duplicate loads with `setTimeout(0)`; removed dead effects.

### ERR-012 — `buildStories` O(n²) vector assembly ✅
**Symptom:** slow story builds on large vaults.
**Cause:** `rows.find(r => r.id === used[i].id)` inside a loop over `used`.
**Fix:** build a `Map` of rows once (`src/lib/stories.ts`).

### ERR-013 — Security copy mismatch ⚪→✅
**Symptom (correctness):** Settings claimed files were "AES-256-GCM encrypted" and
"cache wiped on background", but media is stored plaintext in the sandbox and there
was no `AppState` handler.
**Fix:** corrected the copy (sandbox + SQLCipher + FLAG_SECURE + app lock) and
implemented the app lock. Media encryption remains a deliberate non-goal for v1
(see `docs/security.md`).

### ERR-014 — RN 0.88 typings ✅
**Symptom:**
```
error TS2551: Property 'absoluteFillObject' does not exist ... Did you mean 'absoluteFill'?
```
**Fix:** replaced `{ ...StyleSheet.absoluteFillObject }` with an explicit
`{ position:'absolute', top:0, left:0, right:0, bottom:0 }`.

### ERR-015 — Compile errors during refactors ✅
**Symptom:** `Cannot find name 'router'`, `Cannot find name 'formatDuration'`,
`Module has no exported member 'useDragSelection'`, `Parameter 'dy' implicitly has an 'any' type`.
**Fix:** added the missing imports, renamed the hook export (`useGridDragSelect`),
and re-typed the callback params. Caught by `tsc` before shipping.

---

## Reading the dev console

The Expo/Metro process was run in a tmux session named `expo`:

```bash
tmux capture-pane -t expo -p -S -400      # scrollback
```

Filtered to real errors (ignoring `commitLayoutEffectOnFiber` / `Reanimated` noise):
```bash
tmux capture-pane -t expo -p -S -4000 \
  | grep -E "ERROR|TypeError|Exception" \
  | grep -viE "GO_BACK|commitLayout|recursively|ReactFabric"
```
