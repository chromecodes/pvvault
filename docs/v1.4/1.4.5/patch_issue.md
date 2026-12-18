# 1.4.5 — Stories miss images: issue

Admin report on the Nord (100-image vault, grouping threshold at the
loosest 0.55, indexing 100/100): Stories showed 14 stories × 2 frames =
28 of 100 images grouped. Expected every visually related image in a
story; singles are intentionally ungrouped, but several mechanisms
silently excluded related images:

1. **Bucket-approximation misses (full build):** items were bucketed by
   most-similar pivot; cross-bucket pairs could only connect via pivots.
   A pair similar to each other but dissimilar to both pivots never
   unioned — lost members even at n=100, where exact all-pairs is trivial.
2. **Pending cap 200 + `known` semantics (incremental):** singles beyond
   the newest 200 were dropped from the persisted payload but remained in
   `known`, so no later pass ever reconsidered them — permanently
   excluded, and pairs among them never formed.
3. **Reps-only matching (incremental):** new frames joined stories only
   via ≤8 representative frames; frames similar to non-rep members were
   left unmatched. (MAX_REPS raised to 16.)
4. **No visibility:** the Stories header showed only the story count —
   no grouped/total coverage, so intentional singles looked like bugs.

Acceptance: at n ≤ 600 the full build clusters exactly (all-pairs);
pending singles are retained uncapped with delta pair-checks restricted
to pairs involving fresh/heal ids (bounded cost); legacy dropped singles
heal on the next incremental pass; header shows "N of M images grouped".
Algo version bumped (2→3) so existing installs full-rebuild once.
