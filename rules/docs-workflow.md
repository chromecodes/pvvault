# Docs & patch-version workflow (mandatory)

Read this file before any code change (bug fix, feature, refactor) and
before docs/rules-only changes that ship in a patch. It defines where the
work is recorded. Release/build execution itself is in
[`deployment.md`](./deployment.md); this file owns only the patch-folder
bookkeeping. (Moved verbatim from AGENTS.md in the rules split; AGENTS.md
is now an index.)

Every change is a **patch** unless the admin explicitly instructs otherwise.
Never create a major/feature docs folder (`docs/v2.0/`, `docs/v1.3/`, …) on your
own — that requires an explicit admin instruction.

Before starting work:

1. Read `expo.version` from `app.json` to know the current minor line
   (`docs/v<major>.<minor>/`).
2. List its patch folders (`docs/v<major>.<minor>/<X.Y.Z>/`) in semver order and
   take the highest.
3. If it contains `patch_fixed.md`, that patch is **closed** — start the next
   increment: create `docs/v<major>.<minor>/<next-patch>/` (highest patch + 1)
   and do the work there. If `patch_fixed.md` is absent, that patch is **open** —
   continue in its folder; do not create a new one.
4. Use the three standard file names in every patch folder — never ad-hoc names:
   - `patch_issue.md` — the issue: expected vs actual, reproduction, root causes
     and every defect found for this patch;
   - `patch_plan.md` — the plan: scope, design, phases, tests and acceptance
     criteria;
   - `patch_fixed.md` — the fix record: written/updated only when fixes are
     applied, verified and released.
   Update the issue and plan when scope changes.
5. Write `patch_fixed.md` only after the patch is implemented, verified
   (`npx tsc --noEmit`, `npx expo lint`, `npx vitest run`, plus device QA where
   relevant) and released. It must state the version and `versionCode`, what was
   fixed, the verification evidence and the release date. Its presence closes the
   folder; the next agent starts the following patch increment.
