# Patch issue — Scrollbar hold must stay in fast mode (1.3.2)

**Patch:** 1.3.2 (patch on the 1.3.0 feature line)
**Baseline:** 1.3.1, versionCode 21
**Plan:** [patch_plan.md](./patch_plan.md)

## Field report (user, on device, after 1.3.1)

> "Now swiping up and down seems to be restricted, can't scroll normally.
> Holding on the scrollbar should be in fast scroll mode even anywhere I
> move fingers unless I release the hold. I should be in fast scroll mode."

## Root cause

1.3.1's centre hand-over switched a thumb hold to a 1:1 pan mode once the
pointer left the rail zone. Over an 8,632-item gallery that pan drag barely
moves the list, so up/down swipes after moving towards the centre felt
restricted — exactly the opposite of the requested behaviour. The user's
model is simpler: **hold = fast mode until release, finger anywhere.**

## Expected behaviour

- Any hold on the scrollbar (thumb or rail) fast-scrolls for the entire
  hold, proportional to finger movement, wherever the finger goes.
- Delta tracking from 1.3.1 stays: grabbing never snaps to the finger's
  absolute position or to either end.
- Normal scrolling remains available by dragging the list itself, off the
  strip.
