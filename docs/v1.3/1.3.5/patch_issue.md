# Patch issue — Dedicated Storage settings section (1.3.5)

**Patch:** 1.3.5 (patch on the 1.3.0 feature line)
**Baseline:** 1.3.4, versionCode 24
**Plan:** [patch_plan.md](./patch_plan.md)

## Request (user)

> "Now we too add storage setting — next we already have overview, now a
> dedicated section. The datas are: free space, images, videos, story cache,
> other cache data, sizes and delete option for caches, and cache limiter,
> to control the cache of app."

## Gaps in the current app

- The Settings overview shows only a compact total (VaultSummary) — no
  per-category breakdown and no device free-space figure.
- Story-encoded MP4s (regenerable) are pruned only by a hardcoded 1 GiB
  encoder cap; there is no user control and no visibility.
- The OS app cache (image cache, transcoder temporaries) is invisible and
  unbounded from the user's perspective.
- No way to reclaim cache space on demand.
