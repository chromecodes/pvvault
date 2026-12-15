# 1.3.0 — Minimalist Image Viewer & Settings UI (plan)

> **Status:** shipped in 1.3.0 (versionCode 20) — see [1.3.0/patch_fixed.md](./1.3.0/patch_fixed.md)  
> **Baseline:** PVVault 1.2.7, `versionCode` 18, Expo SDK 58  
> **Release target:** 1.3.0, `versionCode` 19 (re-check immediately before release in case another APK ships first)  
> **Scope discipline:** UI, interaction, accessibility, and component architecture, including migration of the screen-capture preference shipped in 1.2.7. Vault encryption, media behavior, the existing settings-persistence mechanism, backup format, queues, and update protocols remain unchanged.

## 1. Release decision

V1.3 is a **feature/minor release** centered on two connected UX improvements:

1. A minimalist, high-quality, media-first image viewer with direct Favorite/Share actions, a **hamburger menu**, and an inline **Enhance utility tray**.
2. A redesigned Settings experience with a concise overview, clear visual hierarchy, reusable controls, and focused detail screens.

This plan explicitly **supersedes the old roadmap placeholder** in `docs/v1.1/PLAN.md` that reserved 1.3.0 for device-to-device sharing. Device-to-device sharing is deferred and must receive its own future version and plan; no part of that feature is included here.

### Product principles

- **Media before chrome:** the photograph is the visual priority, not the toolbar.
- **Progressive disclosure:** frequent actions remain easy to reach without displaying every action at once.
- **Calm, consistent UI:** subtle surfaces, restrained accent use, readable type, and predictable motion.
- **No feature regressions:** redesigning presentation must not remove an existing capability or alter its data behavior.
- **Accessible by default:** safe-area-aware layout, generous hit targets, meaningful labels, legible contrast, and reduced-motion behavior.
- **Preserve native stability:** retain the viewer's gesture-handler root, pager windowing, `expo-image` decoding, and bounded overlay rendering.

## 2. Current-state findings

### Image viewer

The shared `src/components/ViewerModal.tsx` currently provides:

- full-screen `PagerView` navigation for images and videos;
- single-tap chrome toggle, double-tap zoom, pinch zoom, pan, and swipe-down dismissal;
- favorite, share, information, similar-image search, enhance, enhance queue, move, and delete actions;
- original/enhanced switching and enhancement progress;
- a detailed EXIF/metadata sheet;
- entry from Gallery, Folder, Search, and Duplicates, with different optional capabilities at each entry point.

Problems to solve:

- The bottom action bar can contain **seven labeled actions**, creating visual noise and crowding on narrow screens.
- Top and bottom bars use fixed `46`/`34` pixel offsets rather than safe-area insets.
- The persistent chrome competes with the image; the enhance chip adds another visual layer.
- `ViewerModal.tsx` also owns media pages, action layout, enhancement state, metadata formatting, and the full info sheet, making visual iteration risky.
- Viewer capabilities vary by caller. A generic menu must not show dead actions where callbacks are unavailable.

### Settings

`src/app/(tabs)/settings.tsx` is approximately **1,538 lines** and places the vault summary, three stat tiles, and twelve functional areas in one continuous scroll.

Problems to solve:

- Weak scanning hierarchy: most sections use similar cards, icons, buttons, and text weight.
- Repeated card shadows, accent outlines, and uppercase labels make the screen visually busy.
- Common controls are local to the screen and are difficult to reuse consistently.
- Operational areas such as OTA updates, standalone APK updates, indexing, background work, and diagnostics are intermixed with personal preferences.
- The screen's size increases regression risk when unrelated settings are edited.

### Connected-device audit (2026-12-15)

Wireless ADB reached the **OnePlus Nord AC2001** through Android mDNS. The installed app is **1.2.6 (`versionCode` 17)**. Its 1080×2400, 450 dpi display provides approximately **384×853 dp** at default scaling, making the current seven-action bottom bar especially vulnerable to crowding. This hardware target makes safe-area-aware chrome, 48 dp action rows, narrow-screen QA, and large-font verification release requirements rather than optional polish.

The release app correctly enabled `usePreventScreenCapture`; Android `screencap` succeeded on the launcher but returned no image while PVVault was in the foreground. UIAutomator also returned no usable hierarchy on this device. Therefore the original UI findings above came from source inspection plus real device metrics, **not from claimed screenshot review**. Screenshot protection remains the secure default. The user-controlled preference shipped in 1.2.7 now allows explicit capture authorization for future QA; V1.3 must preserve that behavior while moving the control into the redesigned Settings UI.

### Stability constraints already established

The redesign must preserve these fixes and performance decisions:

- `GestureHandlerRootView` remains the **direct child inside the viewer's native `Modal` window** (1.2.6 regression fix).
- Far pager pages remain inert plain views; media mounting stays limited to nearby pages (1.2.2 memory fix).
- Images continue through `expo-image` downsampling rather than React Native's full-resolution decoder (1.2.4 OOM fix).
- `useSheetMotion`'s native-modal exit behavior remains unchanged unless device QA proves a replacement safe.
- Enhancement remains fail-closed, cancellable, and visually subordinate to the displayed original on failure.

## 3. V1.3 experience

### 3.1 Minimal image viewer

#### Default composition

```text
┌────────────────────────────────────┐
│  (×)             12 / 248   (♡)(↗)(☰) │
│                                    │
│             FULL-BLEED IMAGE       │
│                                    │
│  (⚙)(⚙ ⚙ ⚙)                 (ⓘ)   │  utility tray opens right
└────────────────────────────────────┘
```

- Background remains pure black; the image keeps `contentFit="contain"`.
- Top-left: **Close viewer**; top-center: page position.
- Top-right: **Favorite**, **Share**, then **More options** (`menu-outline`). Favorite updates optimistically and Share uses the currently displayed original/enhanced version.
- Bottom-right: **Info**, opening the existing metadata functionality in the restyled sheet.
- Bottom-left: **Enhance utilities**. Tapping its anchor opens a compact horizontal tray **to the right**, not a bottom sheet. Feature icons are Enhance now, Add to enhance queue, and Show original/enhanced when an enhanced artifact exists.
- Hamburger actions are deliberately limited to **Find similar images** (supported image callers), **Move to folder** (supported callers), and **Delete** (always, separated as destructive).
- Utility actions remain visible with an accessibility explanation when unavailable. Queue is shown only for eligible idle images; videos omit the utility anchor and tray.
- Controls use compact translucent circular surfaces, subtle borders, white icons, safe-area insets, and no blur dependency.
- Chrome appears when the viewer opens. A single tap hides/shows it with a short opacity transition and collapses the utility tray; there is no auto-hide timer.
- Opening any menu or tray never changes the image's zoom, page, or original/enhanced selection. Android back closes the topmost overlay/tray first, then the viewer. Changing pages collapses transient UI while retaining per-item state.
- All actions preserve their existing business logic; this is not a data-layer rewrite.

#### Enhancement and transient status

- Replace the top enhance chip with a quiet **bottom-centered status pill**, safe-area aware.
- During enhancement, the pill shows concise progress and remains visible even if the main chrome is hidden.
- When enhanced output exists, the pill reads **Enhanced 2×** or **Original** and toggles versions on tap. The same command is available in the utility tray.
- Failure notices remain temporary, quiet, and fail closed to the original.
- Announce enhancement start, completion, and failure accessibly; do not announce every tile update.

#### Info sheet refinement

- Preserve File, EXIF, Metadata, sidecar/raw content, copy controls, enhanced-version removal, and Move behavior.
- Align section titles, rows, icons, spacing, and copy buttons with the new Settings primitives where practical.
- Keep raw metadata behind progressive disclosure.
- Respect top/bottom insets and large font sizes without clipping the filename or Copy all action.

### 3.2 Settings redesign

#### Overview screen

Settings becomes a concise hub, not a shorter version of the current long scroll.

```text
Settings
Vault, preferences & app controls

┌────────────────────────────────────┐
│ 🛡 Private vault          ON-DEVICE │
│ 248 items · 3.2 GB                  │
│ 236 images · 12 videos              │
└────────────────────────────────────┘

PERSONALIZE
  🎨 Appearance              Theme, density & gallery layout   ›

LIBRARY
  ✧ Library & stories        Indexes and story playback         ›
  🪄 Enhance                 Queue and processing schedule       ›

PROTECTION
  🔒 Privacy & backup        App lock, backup and vault data     ›

APP
  ⚙ System & about           Updates, background & diagnostics  ›
```

- Replace the separate hero plus three-stat-tile cluster with **one compact vault summary**.
- Use five navigation destinations. Each row has a clear title, a one-line description, and a chevron.
- Settings search, reorderable sections, and additional preference pages are not part of V1.3.

#### Detail-screen information architecture

| Destination | Existing functionality moved here |
|---|---|
| **Appearance** | Theme presets, layout density, grid columns, grid shape |
| **Library & stories** | Similar-images model/index status and rebuild, search-index rebuild, grouping threshold, reference similarity, playback speed, image fit |
| **Enhance** | Run window, night start/end, auto-queue after import, enhance-queue link and current status |
| **Privacy & backup** | App-lock switch, **Prevent screenshots & recording** switch, dynamic security assurances, encrypted export, restore, passphrase flows, delete-entire-vault danger zone |
| **System & about** | OTA updates, standalone APK updates, update-server URL, install permission, background battery/notification settings, diagnostics copy/share, app/runtime/version footer |

No preference is removed or relocated outside this inventory. A migration checklist must map every current section and control to exactly one destination.

#### Navigation shape

- Convert the Settings tab route into a nested stack:

```text
src/app/(tabs)/settings/
  _layout.tsx
  index.tsx          # overview
  appearance.tsx
  library.tsx
  enhance.tsx
  privacy.tsx
  system.tsx
```

- The existing `(tabs)/_layout.tsx` continues to target the `settings` tab.
- Detail screens remain inside the Settings tab, use `ScreenHeader` with a back action, and retain the app's tab bar for predictable navigation.
- Verify Expo Router SDK 58 behavior during implementation before moving files; preserve the `/settings` entry and typed-route checking.

#### Visual system

- **Typography:** keep the existing app font; use a 26–28 px screen title, 16 px primary row labels, 12–14 px supporting text, and tabular numerals for metrics.
- **Sections:** sentence-case headings, muted color, minimal letter spacing. Avoid using uppercase for every heading.
- **Cards:** one surface per logical group, 16 px radius, hairline separators, little or no default shadow. Reserve elevated surfaces for sheets and transient UI.
- **Rows:** minimum 48 px touch height; navigation rows normally 64–72 px with title, subtitle, and trailing chevron.
- **Icons:** simple 20 px outline icons in restrained 36 px containers. Accent color communicates selection or primary action rather than decorating every element.
- **Controls:** consistent switch, segmented options, stepper, progress track, status badge, and primary/secondary buttons across detail screens.
- **Themes:** all seven current palettes and both densities remain supported. Add an `onAccent` token if needed for readable filled controls in new/refactored UI; do not introduce new palettes in V1.3.
- **Motion:** short opacity/translation only for sheets and meaningful state changes. No staggered entrance animation for every settings row. Honor reduced-motion settings for nonessential motion.

#### Operational-state behavior

- Long-running operations keep their current state and progress data; only presentation changes.
- Inline spinners replace the relevant trailing accessory/button label, not the entire settings page.
- Index progress, update progress/messages, diagnostics messages, and background-service guidance remain visible near their owning action.
- Disable repeated taps while an operation is busy, with both visual and accessibility disabled states.
- Backup and restore keep the same passphrase modals and success/failure alerts.
- Delete entire vault remains isolated in a danger group with both existing destructive confirmations. Test it only against a disposable fixture vault.
- Advanced update-server configuration is visually secondary to Check/Download actions but remains discoverable.

### 3.3 User-controlled screen capture (`FLAG_SECURE`)

Move the **Prevent screenshots & recording** switch shipped in 1.2.7 to **Settings → Privacy & backup → Screen privacy**. Preserve the existing `expo-screen-capture` policy and tests; V1.3 changes its presentation and location, not its security behavior.

#### Behavior and copy

- **Default: ON**, including first install, missing/corrupt preference values, and new devices.
- ON subtitle: `Screenshots, screen recordings and recents previews are blocked.`
- OFF subtitle: `Vault content can appear in screenshots, recordings and recents.`
- Turning ON takes effect immediately without confirmation.
- Turning OFF requires a confirmation dialog every time:
  - Title: **Allow screenshots and recordings?**
  - Body: `Other apps and people with access to this device may capture vault media. Your recents preview will also become visible.`
  - Buttons: **Cancel** (default) and **Allow capture**.
- If the native operation fails, keep/revert the switch to ON, retain protection, and show an error. Do not persist a security state that the native side failed to apply.
- Replace the current unconditional `Screenshots and recents preview blocked` assurance with a dynamic row that truthfully reflects ON/OFF state.
- No screenshot-detection listener or media permission is needed; the feature only controls capture prevention.

#### Startup and persistence policy

- Store `preventScreenCapture` as `'1' | '0'` through the existing encrypted settings table and serialized preference write queue. No DB migration is required.
- Apply `preventScreenCaptureAsync('vault-policy')` during root startup **before asynchronous preference loading finishes**, preserving the current fail-closed boot behavior.
- After `loadPrefs()`, reconcile the stored preference with `preventScreenCaptureAsync('vault-policy')` or `allowScreenCaptureAsync('vault-policy')`. Use the same key for every call to avoid ownership conflicts.
- The switch handler awaits the native operation first, then updates Zustand and persists the preference. While an operation is pending, disable repeated toggles and show inline progress.
- Treat this as a **device-local security choice**: preserve the current device's setting across backup/restore rather than letting a restored backup silently weaken protection. Filter the key during restore; no backup-format change is needed. Re-hydrate and reapply the policy after restore.
- Remove the unconditional root `usePreventScreenCapture()` only after the keyed startup controller is proven to protect the splash, lock screen, and initial vault render without an insecure gap.

#### QA benefit

Once implemented, a user who explicitly turns the option OFF can authorize screenshot-based UI review on that device. Turning it back ON must immediately restore Android `FLAG_SECURE`, including blank recents previews. This is a user-facing privacy control, not a hidden debug backdoor.

### 3.4 Gallery fast scrollbar

The Gallery ships a custom `FastScroller` overlay on top of the `FlashList`. Field report: two scroll indicators appear at once, and the custom one is small and stutters during a drag.

#### Defects

1. **Two indicators.** `FlashList` kept its native vertical indicator, so the Android system thumb and the custom thumb were both visible on the right edge.
2. **Tiny target.** The touch strip was 32px wide with a 5px thumb and a 44px minimum thumb length — hard to acquire, and it looked like decoration rather than a control.
3. **Grab jump.** A drag mapped the touch to the thumb's *center*, so grabbing the thumb mid-body snapped it under the finger before tracking began.
4. **Stutter.** Every scroll frame triggered a `setState` (percent readout) and every drag frame issued an unthrottled `scrollToOffset`, forcing a FlashList relayout per touch event.
5. **Stolen taps.** The full-height strip captured every touch, so a tap on the rightmost grid column jumped the list instead of opening the photo.

#### Design

- Hide the native indicator (`showsVerticalScrollIndicator={false}`); the custom scroller is now the only indicator.
- 44px touch strip, always-visible 4px rail, 8px thumb that widens to 12px and takes the accent color while dragging, minimum thumb length 56px.
- Touching the thumb grabs it with its grab offset preserved, so it tracks the finger 1:1 with no snap.
- Touching the rail outside the thumb is passed to the list; a vertical drag past 4px captures the strip and jumps to the finger before tracking.
- Scroll offsets are coalesced to one `scrollToOffset` per animation frame; the percent readout re-renders at 5% steps instead of every frame.
- The month bubble still follows the drag position and is only mounted while dragging.

#### Acceptance

- [ ] Exactly one scroll indicator is visible on the Gallery.
- [ ] The thumb can be grabbed on the first try and never jumps when the drag starts.
- [ ] A long drag across a 5,000-item gallery stays smooth and lands where the finger stops.
- [ ] Tapping a photo in the rightmost column still opens it.
- [ ] `npx tsc --noEmit`, `npx expo lint`, and `npx vitest run` pass, including the grab-offset unit test.

## 4. Component and code architecture

### Viewer

Keep `ViewerModal` as the public import so callers do not need widespread import changes. Split responsibilities along UI boundaries:

```text
src/components/ViewerModal.tsx              # pager, item state, overlay coordination
src/components/ZoomableImage.tsx            # gesture/decode behavior preserved
src/components/VideoPlayer.tsx              # playback behavior preserved
src/components/viewer/ViewerChrome.tsx      # close, count, hamburger, transitions
src/components/viewer/ViewerActionSheet.tsx # presentation only
src/components/viewer/ViewerInfoSheet.tsx   # metadata presentation/formatting
src/components/viewer/ViewerMediaPage.tsx   # nearby-page image/video composition
src/lib/viewer-actions.ts                   # pure action-availability model
```

`viewer-actions.ts` should derive an ordered action list from a small context:

- media type;
- enhance eligibility, busy state, and enhanced-artifact presence;
- original/enhanced display state;
- favorite state;
- `canUseAsSource` and `canMove` capability flags.

Handlers remain in `ViewerModal`; the presentational sheet invokes action IDs rather than owning database, sharing, queue, or deletion logic.

### Settings

Extract a small, purpose-built settings kit rather than a generic app-wide design system:

```text
src/components/settings/SettingsGroup.tsx
src/components/settings/SettingsRow.tsx
src/components/settings/SettingsControls.tsx
src/components/settings/VaultSummary.tsx
src/lib/settings-navigation.ts             # typed destination inventory
```

- Keep backup, update, diagnostics, and indexing handlers in their feature detail screens or focused hooks.
- Do not create a single `useSettingsState` god hook containing every unrelated operation.
- Reuse current Zustand selectors and preference setters. The only new settings key is `preventScreenCapture`; no schema or backup-format change is required, but restore filters this device-local key.
- Add a small keyed screen-capture policy controller at the root and a focused Privacy handler that applies native state before persisting changes.
- Use `onAccent` only where contrast testing shows it is needed; extend theme tests if the palette type changes.
- No new runtime or native dependency is planned.

## 5. Implementation phases and gates

### Phase 0 — Inventory and baseline

- Record the current viewer and Settings at 360 dp width, standard width, landscape, compact density, and two contrasting themes. Use deliberate on-device inspection and measurements while capture protection is active; capture screenshots only after a user explicitly authorizes capture through the new preference or another approved QA method.
- Write the viewer action-availability matrix and the Settings migration inventory.
- Run `npx tsc --noEmit`, `npx expo lint`, and `npx vitest run`; record the baseline.
- Verify the relevant Expo SDK 58 Router and safe-area APIs against versioned docs before changing routes or native-window layout.

**Exit gate:** every existing action/preference has an owner in the new design and the baseline gates are understood.

### Phase 1 — Safe viewer decomposition

- Extract chrome, media page, action sheet, and info sheet boundaries without intentionally changing behavior.
- Introduce and unit-test the pure viewer action model.
- Keep pager windowing, the modal-local gesture root, and all callbacks intact.

**Exit gate:** existing viewer paths and actions work before visual simplification begins; action-matrix unit tests pass.

### Phase 2 — Minimal viewer UI

- Implement safe-area-aware floating chrome, hamburger sheet, enhancement status pill, and refined info sheet.
- Add short chrome transitions, overlay back priority, accessibility labels/states, and large-font layouts.
- Update gallery helper copy that currently tells users to tap a visible heart, since Favorite now lives in the menu.

**Exit gate:** viewer acceptance matrix passes on device from Gallery, Folder, Search, and Duplicates; zoom and dismissal remain intact.

### Phase 3 — Settings primitives and overview

- Build the settings row/group/control primitives and compact vault summary.
- Create the nested Settings stack and overview destinations.
- Migrate Appearance first to validate row, control, theme, density, and navigation patterns.

**Exit gate:** `/settings` opens the new overview, Android back behaves correctly, and every Appearance preference persists across restart.

### Phase 4 — Remaining Settings detail screens

- Migrate Library & stories, Enhance, Privacy & backup, and System & about without changing their existing operations.
- Move the existing screen-capture switch and dynamic assurance copy into Privacy & backup; preserve the keyed startup policy controller, persistence, and device-local restore filtering delivered in 1.2.7.
- Remove superseded code from the old monolith only after the full inventory is migrated.
- Check all loading, empty, error, progress, and disabled states.

**Exit gate:** every control in the migration inventory is present exactly once and its underlying action still works.

### Phase 5 — Device QA, polish, and release

- Complete accessibility, theme, density, rotation, and performance passes.
- Run all quality gates and the release checklist.
- Update `app.json`, `package.json`, `CHANGELOG.md`, and release documentation; build, sign, publish, and verify the APK.

**Exit gate:** definition of done below is satisfied and release evidence is recorded.

## 6. Verification plan

### Unit and static checks

New pure-logic tests:

- `viewer-actions.test.ts`
  - image with all capabilities returns the complete ordered action set;
  - video omits Similar and Enhance;
  - missing caller callbacks hide Similar/Move;
  - ineligible enhance is hidden; `too-large` is disabled with a reason;
  - busy enhancement disables duplicate runs without hiding status;
  - enhanced/original labels and favorite labels reflect current state;
  - Delete remains last and visually separated.
- `settings-navigation.test.ts`
  - destination IDs/routes are unique and typed;
  - the migration inventory assigns every legacy section exactly once.
- Extend `theme.test.ts` if `onAccent` or other tokens are introduced.
- Screen-capture preference tests:
  - missing/invalid stored values default to protected (`'1'`);
  - ON/OFF serialization uses the existing preference queue correctly;
  - native failure does not persist an unprotected state;
  - backup restore leaves the current device's `preventScreenCapture` value untouched.

Required gates:

```bash
npx tsc --noEmit
npx expo lint
npx vitest run
```

Do not add React Native snapshot tests as a substitute for device interaction testing.

### Viewer device matrix

Test from **Gallery, Folder, Search, and Duplicates**, noting intentionally unavailable actions:

- Open at first/middle/last item; horizontal swipe updates filename, count, favorite, version, and available actions.
- Single tap toggles chrome; double tap zooms without opening the menu; pinch remains focal anchored; pan works only when zoomed.
- Horizontal pager swipe still works; vertical swipe dismisses only at base zoom.
- Open/close the hamburger by tap, scrim, and Android back; repeated taps do not stack sheets.
- Favorite updates immediately and persists after viewer close/app restart.
- Share original and enhanced versions; cancel the system share sheet safely.
- Info opens, scrolls, copies one/all fields, expands raw metadata, and closes without a gray screen.
- Similar creates/uses the embedding and returns to the ranked gallery where supported.
- Enhance now shows progress, completes, switches versions, queues correctly, and fails closed. Verify too-large and model-unavailable states.
- Move opens the folder picker over the viewer and completes with existing behavior.
- Delete cancels safely and, on a fixture item, deletes only after confirmation.
- Rotate the device and test gesture navigation plus three-button navigation; no control sits under a cutout or system bar.
- Repeat viewer → menu → info → close cycles at least 25 times on a large vault. Nearby-page mounting remains bounded and memory does not grow monotonically versus the 1.2.6 baseline.
- Verify the modal still has its own `GestureHandlerRootView`; this is a stop-ship regression check.

### Settings device matrix

- Every overview row opens the correct screen; back and tab switching are predictable.
- Change every Appearance option, terminate/reopen the app, and confirm persistence and correct gallery application.
- Exercise both densities and all seven themes; check text/icon/disabled contrast, selected states, and filled-button foregrounds.
- Test at 360 dp width, landscape, and Android font scale at least 1.3×; no clipped labels, inaccessible trailing controls, or horizontal overflow.
- Build/rebuild indexes and confirm progress, busy, complete, empty, and error states.
- Change Story and Enhance controls and confirm their existing stores/DB settings update.
- Open the Enhance queue and return to the correct settings screen.
- Toggle app lock and verify launch/return behavior on a test device.
- With **Prevent screenshots & recording ON**, verify Android screenshot/screen-record attempts and ADB `screencap` are blocked and recents is blank. Turn it OFF through the confirmation, verify capture and recents become visible, then turn ON and verify protection returns immediately. Repeat after process restart.
- Export and restore an encrypted backup using a disposable fixture vault; passphrase cancel/failure paths remain intact, and restore does not change the device's screen-capture choice.
- Check OTA and APK update states using test manifests; do not install an unverified build.
- Open battery/notification/install-permission system intents and return safely.
- Copy/share diagnostics and confirm messages remain associated with the operation.
- Confirm destructive vault deletion still requires both warnings; execute only on disposable test data.

## 7. Accessibility and quality acceptance

- All icon-only controls have explicit labels such as **Close viewer** and **More options**, not raw icon names.
- All actionable controls have at least a 44×44 dp hit area; menu/settings rows target 48 dp or greater.
- Favorite, selected, busy, expanded, and disabled states use `accessibilityState` where applicable.
- Dynamic type does not hide actions behind truncation; critical labels wrap or the row grows.
- Text and essential icon contrast meets WCAG AA where applicable across all shipped themes.
- Reduced-motion users do not receive nonessential slide/stagger animations; functional state changes remain immediate and understandable.
- Enhancement progress announcements are throttled to meaningful milestones.
- No decorative icon or duplicate row text creates redundant screen-reader stops.

## 8. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Viewer gestures silently stop after layout refactoring | Keep `GestureHandlerRootView` as the native modal's direct child; perform the 1.2.6 gesture regression matrix after every structural viewer change. |
| Reintroduce viewer/popup OOM or gray screens | Preserve inert far pages and nearby-only media; avoid per-item animated styles; retain native-modal exit behavior; run repeated-cycle device QA with memory comparison. |
| Actions disappear in Folder/Search/Duplicates | Drive menu visibility from a pure capability model and test every caller's matrix. |
| Menu gestures conflict with pager/zoom | Modal sheet owns touches while open; page gestures resume only after dismissal; page changes close transient UI. |
| Settings route migration breaks tab/back behavior | Validate SDK 58 nested-stack behavior in a small Appearance-first migration before moving other sections. |
| Business logic drifts during monolith decomposition | Migrate one section at a time using the inventory; retain existing handlers/setters and test each operation before deleting old code. |
| Minimal UI becomes hard to discover | Keep chrome visible on open, use a labeled accessible hamburger action, avoid auto-hide, and retain familiar icons plus text in the sheet. |
| Visual polish fails on non-default themes/font sizes | Test all themes, both densities, narrow width, landscape, and 1.3× font scale before release. |
| Capture protection is bypassed during boot or restore | Apply keyed protection before preference loading; fail closed on errors; preserve the device-local setting across restore and test splash/lock/recents paths. |
| Users disable capture without understanding exposure | Keep ON by default, require explicit confirmation every time, show persistent OFF copy, and make the security assurance dynamic. |

## 9. Non-goals for 1.3.0

- Device-to-device sharing or any network transfer feature.
- Image editing, cropping, filters, markup, or a new zoom engine.
- A wholesale video-player redesign (only shared viewer chrome/menu integration is included).
- Additional settings beyond the requested screen-capture preference, new themes, encryption behavior, or backup formats.
- Database migrations, queue scheduler changes, update-protocol changes, or native module additions.
- Redesigning Gallery, Stories, Folders, or the tab bar beyond copy/integration required by this work.
- A broad app-wide design-system rewrite.

## 10. Definition of done

### Viewer

- [ ] Image-first layout has Close/position plus direct Favorite/Share at the top, Info at bottom right, and a horizontally expanding utility tray at bottom left; the old bottom action bar is gone.
- [ ] Every existing viewer action is available through direct chrome, the utility tray, or the hamburger as supported by the current media/caller.
- [ ] Enhancement progress/version switching and failure behavior remain functional and unobtrusive.
- [ ] Info sheet is safe-area aware and visually consistent with the new UI.
- [ ] All gestures, back behavior, caller entry points, and bounded-memory behavior pass device QA.

### Settings

- [ ] Overview contains one compact vault summary and five clear destinations.
- [ ] All existing preferences and operational controls are present exactly once in the defined detail screens.
- [ ] Shared rows/controls provide consistent spacing, typography, states, accessibility, themes, and densities.
- [ ] Backup, app lock, indexes, enhance settings, updates, background settings, diagnostics, and danger flows retain their behavior.
- [ ] **Prevent screenshots & recording** defaults ON, persists across restart, requires confirmation to disable, applies immediately, fails closed, updates assurance copy, and survives backup/restore as a device-local choice.

### Verification and release

- [ ] `npx tsc --noEmit`, `npx expo lint`, and `npx vitest run` pass.
- [ ] Device matrix passes on a physical Android device with a realistic vault; destructive cases use fixture data.
- [ ] Repeated viewer/overlay cycles show no gray screen, gesture loss, or monotonic memory growth.
- [ ] `app.json` and `package.json` target 1.3.0; `runtimeVersion` matches; `versionCode` is the next strictly increasing integer (19 from the current baseline).
- [ ] `CHANGELOG.md` documents the viewer and Settings redesign and explicitly does not claim device-to-device sharing.
- [ ] Release APK follows the normal prebuild policy, signature verification, self-hosted publication, endpoint checks, and upgrade-install verification.
