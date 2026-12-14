# Patch issue — Image pinch/double-tap zoom does nothing in the viewer

**Patch:** 1.2.6 (from 1.2.5 / `versionCode` 16)
**Type:** bug
**Status:** fixed — released as 1.2.6 (`versionCode` 17); see [patch_fixed.md](./patch_fixed.md)
**Plan:** [patch_plan.md](./patch_plan.md)

---

## 1. Expected behavior

In the full-screen viewer, over any photo:

- pinch with two fingers zooms the image in/out (1×–5×), anchored at the
  midpoint between the fingers;
- double-tap zooms in to 2.5× and double-tap again returns to 1×;
- one-finger drag pans when zoomed;
- drag down when not zoomed dismisses the viewer;
- single tap toggles the chrome (top/bottom bars).

## 2. Actual behavior

None of the image gestures work. Pinching does not change the image scale,
double-tap does nothing, drag-down does not dismiss, and tapping the image does
not hide the bars. Horizontal page swiping between images still works because
that is handled by the native `PagerView`, not by a gesture handler.

The same applies to the video player's pinch-zoom, because it is mounted inside
the same modal.

## 3. Reproduction

1. Open any photo in the full-screen viewer (from Gallery, Search, Duplicates
   or a folder).
2. Pinch with two fingers → the image does not scale.
3. Double-tap the image → no zoom.
4. (Optional) Drag down → the viewer does not follow/dismiss; tap → chrome
   stays visible.

The bug reproduces on the installed release `1.2.5` (`versionCode` 16) on the
OnePlus Nord (`AC2001`, Android 16).

## 4. Root cause

`ViewerModal` renders its content in a React Native `Modal`
(`src/components/ViewerModal.tsx:163`). On Android a `Modal` is a separate
native window (`ReactModalHostView.DialogRootViewGroup`), so it is **not** a
descendant of the app-level `GestureHandlerRootView` in `src/app/_layout.tsx`.

`react-native-gesture-handler` resolves the orchestrator by walking the native
view parents for an `RNGestureHandlerRootView`
(`RNGestureHandlerRootView.kt` → `findGestureHandlerRootView`, and
`hasGestureHandlerEnabledRootView` stops at any `RootView`). Inside the modal
that walk finds no gesture-handler root, so the handlers created by
`GestureDetector` in `ZoomableImage` / `VideoPlayer` are never attached to an
orchestrator and never receive touches. The failure is silent in release
builds.

This is the documented Android requirement for RNGH (v3 docs, Installation →
Android): *"if you want to use gestures in Modals you need to wrap Modal's
content with GestureHandlerRootView"*. The app never did this for the viewer
modal — zoom was added in 1.2.4/1.2.5 but was never functional on device.

The temporary `GestureHandlerRootViewContext` check in the JS `GestureDetector`
passes (React context crosses `Modal` boundaries), which is why there is no
warning in development; only the native hierarchy is missing.

## 5. Fix

Wrap the `Modal` content in a `GestureHandlerRootView` so the modal window has
its own gesture-handler orchestrator. The viewer's existing root `View` styles
(black background, `flex: 1`) move onto that root view.

## 6. Out of scope

- Pager page swiping and viewer chrome layout are unchanged.
- No gesture behavior changes outside modals; the gallery grid pinch-to-resize
  already works because the gallery is not inside a modal.
