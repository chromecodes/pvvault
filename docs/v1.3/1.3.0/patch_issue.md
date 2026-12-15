# Patch issue — Minimalist viewer, Settings redesign & gallery fast-scroll (1.3.0)

**Patch:** 1.3.0 (minor feature release on the 1.3 line)
**Baseline:** 1.2.7, versionCode 18
**Design:** [../plan.md](../plan.md)
**Plan:** [patch_plan.md](./patch_plan.md)

## Expected vs actual

| Area | Expected | Actual (1.2.7 baseline) |
|---|---|---|
| Image viewer | Media-first chrome: Close/position top-left/top-center, direct Favorite + Share top-right beside the hamburger, Info bottom-right, Enhance utilities bottom-left opening a rightward tray. Safe-area aware on narrow screens. | Seven labeled actions in a persistent bottom bar that crowds a 384 dp-wide display; fixed 46/34 px offsets instead of safe-area insets; the enhance chip adds another competing layer. |
| Viewer paging | Horizontal swipe pages at base zoom; pan only activates above 1×. | The zoom-pan gesture also activated at base zoom and consumed swipes meant for `PagerView`, breaking paging. |
| Settings | Compact vault overview with five focused destinations (Appearance, Library & stories, Enhance, Privacy & backup, System & about); reusable rows/controls; ≥48 dp targets. | One ~1,538-line continuous scroll mixing personal preferences with operational screens (updates, indexing, diagnostics); repeated card chrome and weak scanning hierarchy. |
| Screen-capture toggle | The 1.2.7 **Prevent screenshots & recording** control preserved exactly, relocated to Privacy & backup. | Control lived in the old monolith's Security section. |
| Gallery fast scrollbar | Exactly one indicator; thumb easy to grab without jumping; drag maps through the full 8,632-item list and lands where the finger stops; rightmost-column taps still open photos. | Defects found in field QA (details in `plan.md` §3.4): native FlashList indicator rendered alongside the custom one, tiny 5 px thumb / 32 px strip, grab-to-center snap, per-frame `setState` + unthrottled `scrollToOffset` stutter, and the full-height strip stealing rightmost-column taps. |
| Bottom tab bar | Icon + label fully visible above the system bar. | On the Nord AC2001 the tab labels were clipped at the bottom edge (default tab-bar height too short for icon + label + padding). Found during device QA of this patch. |

## Device-found defects during this patch

1. **Dead custom scrollbar (bootstrap deadlock).** After the fast-scroll
   rewrite the custom handle never appeared: `geometry.scrollable` required a
   measured track height, but the track only rendered once `scrollable` was
   true, so its `onLayout` could never run. Only the native FlashList thumb
   was visible. Fixed by seeding the track height from the FlashList viewport
   layout callback and raising the overlay (`zIndex`/`elevation`) so it
   reliably receives touches.
2. **Clipped tab labels.** Fixed by sizing the tab bar from safe-area insets
   (`height: 62 + bottomInset`, `paddingBottom: bottomInset`).
3. **Mid-development testing build shipped from an intermediate tree.** A
   1.3.0/versionCode 19 APK was pushed to the Tailscale test server before the
   fixes above landed. The formal release therefore ships as versionCode 20
   so installed clients are offered the corrected build.

## Reproduction context

- OnePlus Nord AC2001 (1080×2400, ~384×853 dp), wireless ADB.
- Real vault: 8,632 items, 1.3 GB.
- Screenshot capture temporarily allowed on-device through the 1.2.7
  preference for UI QA, then restored to ON before release.
