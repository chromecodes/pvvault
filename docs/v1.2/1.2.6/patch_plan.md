# Patch plan — Viewer gestures inside the modal

**Patch:** 1.2.6 — patch (bug fix; `versionCode` 17)
**Issue:** [patch_issue.md](./patch_issue.md)
**Scope:** make the viewer's gesture handlers reachable on Android by giving the
viewer `Modal` its own `GestureHandlerRootView`.

---

## 1. Design

On Android, gestures inside a React Native `Modal` need a
`GestureHandlerRootView` **inside** the modal's native window. `ViewerModal`
currently mounts `ZoomableImage` (pinch/pan/double-tap/swipe-to-dismiss) and
`VideoPlayer` (pinch zoom) under a plain `View`, so RNGH cannot find a root
view and never attaches the handlers.

Change `src/components/ViewerModal.tsx`:

- import `GestureHandlerRootView` from `react-native-gesture-handler`;
- make it the direct child of `<Modal>` and move the current
  `style={styles.root}` (flex 1, black) onto it.

That is the whole behavioural change. The PagerView, page windowing, chrome,
info sheet and all other viewer features stay as they are; the nested
`InfoSheet` modal has no gesture handlers.

## 2. Phases

1. **Fix** — wrap `ViewerModal` content in `GestureHandlerRootView`.
2. **Docs/bookkeeping** — new patch folder, bump `1.2.6` / `versionCode` 17 /
   `runtimeVersion` 1.2.6, `package.json`, changelog entry.
3. **Quality gates** — `npx tsc --noEmit`, `npx expo lint`, `npx vitest run`.
4. **Release + device QA** — build signed arm64 release APK, publish to the
   update dir, install with `adb install -r` (vault preserved), then verify on
   the Nord:
   - pinch zoom in/out works and stays anchored between the fingers;
   - double-tap zooms to 2.5× and back;
   - pan while zoomed, swipe-down dismiss when not zoomed, tap toggles chrome;
   - video pinch-zoom works in the same viewer;
   - horizontal page swiping still changes images.

## 3. Acceptance criteria

- [ ] The viewer modal mounts a `GestureHandlerRootView` in its native window.
- [ ] Pinch changes the scale on device; double-tap zooms; pan works when zoomed.
- [ ] Swipe-down dismiss and tap-to-toggle-chrome work again.
- [ ] Page swiping between images is unchanged.
- [ ] `tsc`, lint and the existing vitest suite pass.
- [ ] Release `1.2.6` (`versionCode` 17) is built, installed and verified on the
      Nord.

## 4. Risks

- Adding a `GestureHandlerRootView` inside the modal creates a second RNGH root;
  this is the documented pattern, not a conflict. The modal root only exists
  while the viewer is open.
- If page swiping ever fights pinch (PagerView intercept), that would be a
  separate follow-up; the current issue is that no gesture reaches the detector
  at all.
