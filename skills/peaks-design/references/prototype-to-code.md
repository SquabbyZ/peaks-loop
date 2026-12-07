# Prototype → frontend code, and the fidelity loop

This is the shared method when a prototype (an HTML page, a screenshot set, a Figma export)
must become a working frontend surface, typically React. `peaks-design` owns the direction
decision and the fidelity acceptance; `peaks-ui`/`peaks-rd` own the implementation.

## Set the expectation first: fidelity is measured, not promised as 100%

A browser-rendered HTML prototype and a React implementation do not share a rendering stack.
Component libraries, font loading, shadow rasterisation and antialiasing differ by engine and
OS. "100% pixel-identical" is therefore not an honest promise, and chasing it wastes the
fix loop. The contract this workflow targets instead:

- **structure**: the same regions, hierarchy and component boundaries (geometry anchors);
- **tokens**: every token the prototype uses exists in the project and is applied (no
  hard-coded colour/space/type values);
- **states and interactions**: empty / loading / error / no-permission / over-limit, plus the
  prototype's interactions, are implemented;
- **pixels**: a measured mismatch budget per stable section, with every above-budget hotspot
  either fixed or explicitly explained as an engine difference.

Say this to the person once, in one sentence, before touching code. It prevents "it is not
100% so it failed" from becoming the review outcome.

## Large prototypes: section, don't full-page diff

1. Split the prototype by semantic section (header, sidebar, KPI row, table, detail panel) at
   one documented viewport width. A single full-page diff of a 4000px page aligns nothing.
2. Record the viewport (width, height, deviceScaleFactor = 1) in the design contract; every
   later capture uses it.
3. Capture the prototype and the implementation at the SAME viewport. The prototype is a
   static file; serve it loopback-only (the fidelity oracle already does this) and give the
   implementation its running URL.

## Inventory before implementation

Read the prototype and write a short inventory (it becomes the implementation brief):

- tokens: colour, type scale/weights/line-height, spacing ladder, radius, shadow, motion;
- regions and component boundaries, with the repeated ones named once;
- states and interactions the prototype shows, plus the states it omits (the five above);
- data shapes the regions imply.

Then map, in a table: prototype token → project token; prototype element → component
(`<button class="primary">` → `Button variant="primary"`); repeated block → component with
props; one-off layout → page composition. Unknown mapping is a decision to surface, not a
silent invention.

## The fidelity loop (per section)

1. Implement the section through `peaks-ui`/`peaks-rd`; a design request never edits `src/**`
   from this skill.
2. Geometry first: `peaks design fidelity --prototype <file> --implementation <url>` compares
   anchors and spacing tokens at the viewport; fix structural mismatches before pixels.
3. Pixels second: `peaks design diff --expected <prototype-section.png> --actual <impl.png>`
   reports mismatch %, an 8×4 hotspot grid and the top regions.
4. Judgement third: `peaks design critique --url <impl-url> --design <prototype-section.png>`
   adds the measured pixel section to the 8-dimension critique.
5. Feed the top hotspots back into the fix step; re-measure the same section only. A hotspot
   is a direction, not a verdict — group hotspots by cause (spacing, type, colour, asset)
   before editing.
6. Accept the section when structure/tokens/states pass and the pixel mismatch is at or below
   the contract's budget, or every remaining hotspot is documented as an engine difference.

## When the request is "design a UI", not "restore one"

Use `directions.md` (six named directions in the full lane, three in the fast lane): propose
them, let the person pick, then run the same inventory → implementation → fidelity loop. The
direction step replaces the prototype inventory; everything else is unchanged.

## What the person sees

The LLM runs every command. The person speaks the request or picks a direction; the review
surface is the critique/diff HTML with expected / actual / diff and the hotspot list, not raw
CLI output.
