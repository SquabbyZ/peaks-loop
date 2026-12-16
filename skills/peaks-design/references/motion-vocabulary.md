# Motion vocabulary — name the move before prompting

Reference only: the project's design contract, slop audit, `design/motion.json` and
`peaks design check` remain authoritative. This reference helps the direction say what kind
of motion is meant before writing any code.

## Why names

"Make it smooth" or "add some animation" gets a default fade or an over-bouncy result: a
masked reveal is not a fade, and a camera push is not a zoom. Name the motion first, then
state its duration, easing, distance and path.

## External dictionaries (reference only — never installed automatically)

- **AI motion prompt handbook:** `openfabrica.github.io/pstack-guide/motion-terms/` — 24
  common front-end motions as playable cards, each pairing a plain phrase with a precise
  English prompt and CSS; grouped into five families, with duration starting points and
  anti-jank constraint words.
- **Motion Prompt dictionary:** `github.com/showheyohtaki/motion-prompt` — 240 visual terms
  in 10 packs (motion, camera, UI and web effects, photography style, image style, chart
  names, …). Each entry carries a name, plain explanation, visual sample, precise spec
  (order, duration, easing, offset, stop time), use case and a copyable prompt. The catalog
  and the entry files are split so an agent loads only the entries it picks; a zero-dependency
  script searches or fetches by id.

## A dictionary worth building for a domain

- Pick one domain; 12 or 24 common names per pack; an id is never renamed or reordered once
  published.
- Every entry has six things: name, plain explanation, visual sample, precise spec, use
  case, copyable prompt.
- Split the catalog (search and browse) from per-entry files (load on demand) so the whole
  dictionary never fills the context.
- Keep one source of truth; generate language lists and API files from it; run a checker
  that samples several time points to catch blank frames, errors and loop seams.

## Migration contract: what may change, what must stay

When bringing a reference motion into the project, state both sides explicitly:

- **Replaceable:** text, colours, images, brand assets.
- **Preserve:** duration, easing, delay, offset and path — the motion identity the person
  chose.

Example: "may replace title text, primary colour and product screenshot; must keep the 0.6 s
duration, the bottom-up mask, the 0.08 s stagger between two lines and the original easing
curve." If an agent changes the motion parameters, the reference id loses its meaning.

## Budget

Use at most two or three effects per screen; motion serves the content. Record heavy
interactions in `design/motion.json` with a fallback and a reduced-motion variant, per the
motion pattern catalog and the slop audit.

## Sources

Maintainer's collected articles (2026-12-16): 别再跟 AI 说「加点动画」了, and Motion Prompt：240 个视觉词条，
先帮你把动作叫对名字.
