This is an Expo/React Native mobile application. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Rules index — read only what your task requires

Standing rules live in [`rules/`](rules/), not in this file. Read a rule
file **only when its trigger matches your current task**; do not load
unrelated rule files, and do not read release/build rules for ordinary
code work.

| Your task | Read |
|---|---|
| Bug fix, feature, refactor, or test work in `src/` | [`rules/docs-workflow.md`](rules/docs-workflow.md) — and nothing else by default |
| Touching Expo / EAS / React Native APIs, navigation, dependencies, or native modules | [`rules/expo.md`](rules/expo.md) |
| Version-bumping for a release, `prebuild`, building, signing, or publishing an APK | [`rules/deployment.md`](rules/deployment.md) **and** [`rules/build-rules.md`](rules/build-rules.md) |
| Editing docs or the rules themselves | [`rules/docs-workflow.md`](rules/docs-workflow.md) |

**Explicitly: when fixing a bug (or building a feature) there is no need
for the release/build rules.** Do not read `rules/build-rules.md` or
`rules/deployment.md` unless the task actually versions, prebuilds,
builds, signs, or publishes. Likewise, do not read `rules/expo.md`
unless you are about to use an Expo/React Native API whose current shape
you have not verified against the installed SDK version.

## Always-on obligations (the only ones that apply to every task)

- **Every change is a patch** unless the admin explicitly instructs
  otherwise — before starting code work, open/continue the current patch
  folder per [`rules/docs-workflow.md`](rules/docs-workflow.md). Never
  create a major/feature docs folder on your own.
- **Expo APIs change every SDK release** — before touching one, follow
  [`rules/expo.md`](rules/expo.md) (check the installed major version,
  fetch the versioned docs; never answer from memory).
- **Run lint and typecheck before declaring any task done**
  (`npx tsc --noEmit`, `npx expo lint`; plus `npx vitest run` for code
  changes, per `rules/docs-workflow.md`).

PVVault ships signed release APKs locally via Gradle over Tailscale HTTPS
— never via EAS/Play — but that flow binds only release work; see
[`rules/deployment.md`](rules/deployment.md) when (and only when) you are
releasing.
