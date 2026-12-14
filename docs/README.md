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
5. **Version bookkeeping follows the release rules** in `AGENTS.md`: patch bump
   `X.Y.Z` in `app.json` + `package.json`, increment `versionCode` (never reset),
   update `runtimeVersion`, and add the `CHANGELOG.md` entry.

## Current state

| Patch | Status | Docs |
|---|---|---|
| `1.2.5` | **closed** (`patch_fixed.md`) | [patch_issue](./v1.2/1.2.5/patch_issue.md) · [patch_plan](./v1.2/1.2.5/patch_plan.md) · [patch_fixed](./v1.2/1.2.5/patch_fixed.md) |

## History

- `docs/v1.0/` — v1 reference docs, archived
- `docs/v1.1/` — in-vault search
- `docs/v1.2/` — upscaling / Enhance (1.2.0 feature docs; patches live in
  `docs/v1.2/<X.Y.Z>/`)
