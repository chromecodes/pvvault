# Patch plan — Minimalist viewer, Settings redesign & gallery fast-scroll (1.3.0)

**Patch:** 1.3.0 · **versionCode:** 20 (19 was an intermediate testing-server push; see patch_issue.md)
**Design source:** [../plan.md](../plan.md) — scope, architecture, and the full verification matrix live there; this file is the patch record summary.

## Scope

UI, interaction, accessibility, and component architecture only. Vault
encryption, media pipelines, backup format, queues, settings persistence, and
update protocols are unchanged. No new dependencies, no schema migration.

## Work delivered

1. **Viewer decomposition** (`ViewerModal` stays the public import):
   `ViewerChrome`, `ViewerActionSheet`, `ViewerInfoSheet`,
   `ViewerMediaPage`, `ViewerUtilityTray` under `src/components/viewer/`, plus
   a pure capability model in `src/lib/viewer-actions.ts` (unit-tested).
   Layout: Favorite/Share/More top-right, Info bottom-right, Enhance utility
   anchor bottom-left opening a horizontal tray to the right; hamburger keeps
   Similar / Move / Delete; safe-area-aware translucent circular controls;
   quiet bottom-centered enhancement status pill.
2. **Pager fix:** `ZoomableImage` pan activates only above 1×.
3. **Settings redesign:** nested stack under `src/app/(tabs)/settings/`
   (`index`, `appearance`, `library`, `enhance`, `privacy`, `system`) with a
   shared settings kit in `src/components/settings/` and a destination
   inventory in `src/lib/settings-navigation.ts` (unit-tested). The 1.2.7
   screen-capture control moved to Privacy & backup with behavior preserved;
   restore rehydrates other preferences immediately.
4. **Gallery fast scrollbar rewrite** (`src/lib/fast-scroll.ts` +
   `FastScroller.tsx`, unit-tested): native indicator hidden, wider touch
   strip with grab-offset preservation, rAF-coalesced scrolling, 5%-step
   percent readout, month bubble follows the thumb, accessibility
   increment/decrement. Includes the device-found bootstrap fix (track height
   seeded from the viewport layout callback) and overlay `zIndex`.
5. **Tab bar:** height/bottom padding derived from safe-area insets so labels
   are not clipped.

## Verification (as executed)

- `npx tsc --noEmit`, `npx expo lint`, `npx vitest run` — 26 files / 301 tests.
- Signer verification (`apksigner verify`, v2) and badging check.
- Physical-device QA on the Nord AC2001 with the real 8,632-item vault:
  Settings overview + tab-bar rendering; viewer chrome, utility tray, More
  sheet, Info sheet/back behavior, Favorite round-trip, chrome
  hide/show, paging both directions, zoom-pan isolation, swipe-down dismiss,
  rightmost-column tap; fast-scroll drag to bottom/top with bubble and
  settle percentages; capture-protection restore (switch ON, `screencap`
  blocked). Evidence is itemized in [patch_fixed.md](./patch_fixed.md).
- Upgrade install (`adb install -r`, versionCode 19 → 20) preserving vault
  data, followed by atomic publication to the self-hosted update server and
  live endpoint verification.

## Explicitly not exercised against the real vault

Destructive or long-running operations from the `plan.md` §6 matrix (vault
deletion, backup export/restore round-trip, index rebuilds, enhancing real
media) were not run against the user's vault; their underlying handlers were
moved without behavior change and are covered by existing unit tests. These
remain recommended fixture-vault follow-ups, not release blockers for a UI
rearrangement.
