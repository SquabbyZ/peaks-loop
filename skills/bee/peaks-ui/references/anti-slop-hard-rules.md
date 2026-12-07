# Anti-slop hard rules — the default bans every design lane applies

Adapted from Google's open `gemini-frontend-design` skill (observed behaviour, 2026-12), merged
with this repository's slop audit. These are **hard bans by default**, not taste preferences: a
page that breaks one returns to the fix step unless the person explicitly asks for the device
and the trace records the exception.

## Content and copy

- Hero: one short headline, at most one or two supporting lines. No paragraph under the hero,
  no spec bar, no feature grid above the fold.
- No eyebrow / kicker label above a heading; no subtitle that repeats the title.
- No decorative `01 / 02 / 03` numbering.
- No botsplaining ("click the button above"), leaked design notes, or status text not tied to
  real state.
- No AI vocabulary: seamless, robust, empower, effortlessly, redefine, next-generation — say
  what the user gets, in plain words.
- No invented numbers, speeds, customers, testimonials or badges.

## Surface

- No rounded pill tag clusters; no card-inside-card; no icon square behind every icon.
- No hue-to-hue gradients, gradient text, or coloured glows.
- Banned palette defaults: black + neon purple; warm beige + terracotta. A brand that really
  owns one of them must say so in the contract.
- Spacing from the 4/8/12/16/20/24/32/40/48/64 ladder; no off-scale values.
- Type: no `font-extrabold`/`font-black`; no 12px body text; heading levels never skip.
- Motion: named properties around 150 ms; no `transition-all`, no `hover:scale-*`, no
  scroll-triggered fade-up, no count-up numbers.

## Self-verification (mandatory before "done")

When a browser is available, the lane that wrote the page opens it, screenshots **desktop and
mobile**, and checks before reporting done:

1. no text overlapping or clipped;
2. no horizontal scroll at 360px;
3. the first screen shows the product/message, not a wall of explanatory text;
4. the page uses the contract's tokens (no raw hex in components);
5. every empty / loading / error / no-permission / over-limit state that the surface needs is
   reachable and rendered.

`peaks design critique` (with `--url`) and `peaks design diff` are the measured form of this
check; a screenshot pass that finds a break returns to the fix step, never a "done".

## Where it is applied

- `peaks-design` applies the list in its slop audit and in the prototype/direction workflow, and
  dispatches `peaks-ui` for the visual artifact.
- `peaks-race-design` applies it in-window before its screenshot pass.
- `peaks-code` / `peaks-race-code` apply it when implementing a page from a design or prototype.
