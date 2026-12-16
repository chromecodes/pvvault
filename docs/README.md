# Docs layout & patch workflow

```
docs/
  v<major>.<minor>/          # one folder per minor release line
    plan.md                 # feature/minor-release docs (admin-created folder)
    <patch>/                # one folder per patch release, e.g. 1.2.5/
      patch_issue.md        # the report: expected vs actual + every found defect
      patch_plan.md         # the plan: scope, design, phases, tests
      patch_fixed.md        # closure marker — written only after release + verification
    logs/
```

## Rules

1. **Default is a patch.** Do not create a new minor/major folder
   (`docs/v1.3/`, `docs/v2.0/`) unless the admin explicitly instructs it.
2. **Find the open patch.** Read `expo.version` from `app.json`, open the matching
   `docs/v<major>.<minor>/`, and take the highest patch folder.
   - No `patch_fixed.md` → that patch is **open**: continue in it.
   - `patch_fixed.md` present → the patch is **closed**: start the next
     increment (`highest patch + 1`) and create its folder.
3. **One folder per patch.** Keep `patch_issue.md`, `patch_plan.md` and
   `patch_fixed.md` there. Don't scatter patch docs at the minor root and don't
   invent other file names.
4. **Close only when done.** `patch_fixed.md` is written after implementation,
   quality gates, device QA (when relevant) and release. Include:
   - version + `versionCode`;
   - what was fixed;
   - verification evidence (`tsc`, lint, vitest, device checks);
   - release date.
   While work is in progress the marker must be absent.
5. **Version bookkeeping follows the release rules** in
   [`rules/deployment.md`](../rules/deployment.md): patch bump
   `X.Y.Z` in `app.json` + `package.json`, increment `versionCode` (never reset),
   update `runtimeVersion`, and add the `CHANGELOG.md` entry.

## Current state

| Patch | Status | Docs |
|---|---|---|
| `1.2.1` | closed — released 2026-12-13 (code 12) † | [issue](./v1.2/1.2.1/patch_issue.md) · [plan](./v1.2/1.2.1/patch_plan.md) · [fixed](./v1.2/1.2.1/patch_fixed.md) |
| `1.2.2` | closed — **never published as an APK** (folded into 1.2.3) † | [issue](./v1.2/1.2.2/patch_issue.md) · [plan](./v1.2/1.2.2/patch_plan.md) · [fixed](./v1.2/1.2.2/patch_fixed.md) |
| `1.2.3` | closed — released 2026-12-14 (code 14) † | [issue](./v1.2/1.2.3/patch_issue.md) · [plan](./v1.2/1.2.3/patch_plan.md) · [fixed](./v1.2/1.2.3/patch_fixed.md) |
| `1.2.4` | closed — released 2026-12-14 (code 15) † | [issue](./v1.2/1.2.4/patch_issue.md) · [plan](./v1.2/1.2.4/patch_plan.md) · [fixed](./v1.2/1.2.4/patch_fixed.md) |
| `1.2.5` | closed — released 2026-12-14 (code 16) | [patch_issue](./v1.2/1.2.5/patch_issue.md) · [patch_plan](./v1.2/1.2.5/patch_plan.md) · [patch_fixed](./v1.2/1.2.5/patch_fixed.md) |
| `1.2.6` | closed — released 2026-12-14 (code 17) | [issue](./v1.2/1.2.6/patch_issue.md) · [plan](./v1.2/1.2.6/patch_plan.md) · [fixed](./v1.2/1.2.6/patch_fixed.md) |
| `1.2.7` | closed — released 2026-12-15 (code 18) | [issue](./v1.2/1.2.7/patch_issue.md) · [plan](./v1.2/1.2.7/patch_plan.md) · [fixed](./v1.2/1.2.7/patch_fixed.md) |

† Backfilled on 2026-12-14: these patches predate the patch-version docs
rule, so their folders were reconstructed from git history, `CHANGELOG.md`
and the `docs/v1.2/logs/` records. The 1.2.6 folder was opened by the next
patch's own work per the rule (highest closed patch + 1).

## History

- `docs/v1.0/` — v1 reference docs, archived (predates the rule; not
  backfilled into patch folders)
- `docs/v1.1/` — in-vault search (predates the rule; no 1.1.x patches were
  released, so nothing to backfill)
- `docs/v1.2/` — upscaling / Enhance. The **1.2.0 feature release** keeps its
  docs at the minor root — `plan.md` (locked design),
  `execution-plan-queue.md` and `phase-1/3-notes.md` (feature execution
  artifacts, written before the rule) — these are feature docs, not patch
  docs, and stay put. Patch releases live in `docs/v1.2/<X.Y.Z>/`.
- `docs/v1.3/` — minimalist image viewer with hamburger action sheet and the
  Settings UI redesign. The **1.3.0 feature plan** is `plan.md`; it supersedes
  the old tentative device-to-device-share version assignment.
- `docs/v1.4/` — video player & media settings. The **1.4.0 feature plan** is
  `plan.md` (decoder/encoder paths, per-video adjustments & effects, aspect
  ratios, Video and Image settings sections); phase patch records land in
  `docs/v1.4/<X.Y.Z>/` as work ships.
- `rules/` — standing rules, kept separate from development/deployment docs.
  AGENTS.md is only an index telling agents which file to read for which
  task (read on demand, not all of them): `docs-workflow.md` (patch
  folders), `expo.md` (Expo/RN APIs, routing, commands — only when touching
  those APIs), `build-rules.md` (4 GiB build scope, heap budget, signing —
  releases only), `deployment.md` (version rules, prebuild policy, atomic
  Tailscale publish — releases only).
