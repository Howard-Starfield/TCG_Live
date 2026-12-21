---
name: unslop
description: Use when designing, building, restyling or reviewing any TCG Live dashboard UI or a design mock of it (apps/web, mocks/), and whenever motion or animation is added or changed. Strips generated-looking "AI slop" from layout, copy and decoration, and makes every animation explain a change in tournament state. Also use when asked to "unslop", polish, de-template or animate a screen.
---

# Unslop: TCG Live UI and motion

TCG Live is a working tool for tournament organizers and judges. They glance at it between tables, under time
pressure, often in a 480 px side pane. Every pixel and every frame of motion must help them answer one of
three questions: **who needs me, what changed, what happens next.** Anything that answers none of them is slop.

Run this as a pass: audit, fix, verify. Report what you removed as well as what you added.

## 1. Audit for slop

Look at the screen (screenshot it at 480 px and at full width, light and dark) and list every hit:

**Layout and decoration**
- Identical rounded cards for things that are not the same kind of thing. Hierarchy should come from position,
  size and grouping, not from boxing everything.
- Shadows, gradients, glows or tinted washes that carry no state. Colour in this app means state:
  clay = live/accent, red = needs a judge or time up, amber = paused, green = final. Never decorative.
- Badges, pills, icons or numbers that repeat what is already on screen.
- Eyebrow labels above headings, ALL-CAPS tracked labels, "A · B · C" meta strings, `→` on links, emoji.
- Numbered markers (01/02) on things that are not a sequence.
- Empty states that only say "Nothing here". Say what will appear and what makes it appear.

**Copy**
- Labels named after the system ("node", "payload", "entity") instead of the organizer's words
  (table, match, round, judge, cut, seed).
- Vague verbs on buttons ("Submit", "OK"). A button says what happens: "Resolve dispute", "Open M2".
- Sentence case everywhere. No filler ("Easily manage…"), no apologies in errors.

**Motion**
- Fade-and-slide-up on every block at load. Staggered card entrances. Hover lifts on every card.
- Infinite pulses, shimmer, bouncing or spinning on anything that is not actively loading.
- Animation that runs when nothing changed (re-renders, polling refreshes, theme switches).
- Durations over ~450 ms for anything the user waits on; easing that overshoots on data (data never bounces).

## 2. Motion rules (what to add)

Motion is allowed for exactly four jobs. Name the job in a code comment next to every animation.

1. **Continuity: a thing moved.** When a player's rank, seed or tier changes, the same element travels from its
   old place to its new one (shared-element / FLIP). Never cross-fade two copies, never re-enter from nowhere.
   This is the most valuable motion in a ranking UI: it shows *who passed whom*.
2. **Consequence: your action did this.** Opening a match, resolving a judge call, confirming a result: the
   affected element responds within 100 ms, and the result appears where the eye already is.
3. **Arrival: something new needs attention.** A new judge call or a time-up gets ONE short attention cue
   (a ring that expands and fades once, ~700 ms), then holds a static state colour. Never loop it.
4. **Orientation: once, on first load.** At most one orchestrated reveal per screen that explains its structure
   (for example, a bracket's connectors drawing upward). Under 700 ms in total. Never on re-renders.

**Values** (match `apps/web/src/ui/motion.ts`; use those exports in apps/web, copy the numbers into mocks):

| Use | Spring / timing |
| --- | --- |
| Rank and position changes (job 1) | `springs.listItem`: stiffness 300, damping 30, mass 1. No overshoot. |
| Panes, sheets, docks | `springs.pane`: stiffness 380, damping 40 |
| Small controls, toggles | `springs.control`: stiffness 640, damping 40 |
| Exits | 100–160 ms, ease-in, opacity plus at most 4 px |
| CSS easing | `cubic-bezier(0.16, 1, 0.3, 1)` (`--ease-out-expo`) for entrances, never for exits |
| Hover and press | 120 ms colour/shadow only, no translate or scale on dense lists |

**Mechanics**
- Animate `transform` and `opacity` only. Never width, height, top/left or box-shadow size on lists.
- In React use `motion/react`: `layout` / `layoutId` inside a `LayoutGroup` for job 1, `AnimatePresence` for
  exits. A `layoutId` must be the stable domain id (player id, match id), never an array index.
- Keep list keys stable across rounds, or there is nothing to animate between.
- Numbers that change (points, clock) change in place with `font-variant-numeric: tabular-nums`; do not animate
  digits rolling.
- **Reduced motion is mandatory.** `useReducedMotionSafe()` / `useSafeTransition()` in apps/web; in mocks wrap in
  `MotionConfig reducedMotion="user"`. Layout moves become instant; attention cues become a static colour.
  The global CSS rule in `styles/app.css` already zeroes CSS animations; do not fight it.
- Motion must not move focus, scroll the page, or shift something the pointer is over.

## 3. Verify

1. Screenshot before and after at 480 px and full width, light and dark. Nothing overflows sideways.
2. Trigger each animation on purpose (change round, raise a judge call, open a match) and record what moved and
   why. If you cannot name the job (1–4) for a motion, delete it.
3. Turn on reduced motion (Playwright `reducedMotion: 'reduce'` or the browser pane's emulation) and confirm
   the screen is complete and correct with no movement.
4. Check there are no console errors and no layout jank (elements jumping before they animate).
5. In apps/web, run the relevant vitest and Playwright specs (`canvas.spec.ts`, `a11y.spec.ts` cover the Live
   preview and reduced motion).

## Output

End with three short lists: **Removed** (slop taken out), **Added** (each animation with its job number),
**Checked** (sizes, themes, reduced motion, tests run).
