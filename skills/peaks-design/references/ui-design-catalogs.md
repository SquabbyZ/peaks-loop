# UI style and interaction catalogs (reference only)

Two external catalogs that widen the design vocabulary: **StyleKit** (named styles, tokens,
interactions, animations, templates) and **Pin UI** (tactile components and page sections).
Use them as reference material, the same way the motion catalog and the slop-audit references
are used — never as an installer, a runtime dependency or a replacement for the project
contract.

## How to use a catalog (in order)

1. **Pick by job, not by mood.** Name the job first: reading page, dense tool, marketing launch,
   one signature interaction, a picker or an audio control. Choose at most one named style
   family and at most one tactile interaction for a page; the rest stays quiet.
2. **Turn references into candidates.** For a product-composition request, use a catalog entry
   as one of the three/six direction candidates: give its metaphor, its main interaction and
   the product shape it suits. For a component-library request, use a component as an
   interaction recipe in the state matrix (size, state, motion, accessibility).
3. **Translate tokens into the project.** Map catalog colours, type, spacing, radius and
   motion to the project's `DESIGN.md` / contract tokens instead of pasting arbitrary numbers.
   If a chosen interaction is heavy, declare it in `design/motion.json` with `fallback` and
   `reducedMotion`.
4. **Check the license notice.** Both catalogs license code under MIT; keep the license notice
   when code is copied or redistributed. Pin UI excludes its name, logo and demonstration
   photos/recordings from the MIT grant.
5. **Never install or execute automatically.** Do not run `npx shadcn add`, `npx skills add`,
   an MCP server or a CLI install for these catalogs without explicit human consent. Never send
   private project code to a catalog service; read public documentation or pasted references
   only.
6. **The gate still decides.** Accessibility (contrast, keyboard, touch, light/dark), the
   motion red lines, the slop audit and `peaks design check` remain authoritative over any
   catalog entry.

## StyleKit

- Site: `https://www.stylekit.top` · repository: `https://github.com/AnxForever/stylekit` (MIT).
- Scope: 149 named styles in 10 families — Modern & Tech, Brutalist, Brand-Inspired (Apple,
  Stripe, Notion, GitHub), Retro & Vintage, Artistic, Japanese & Anime, Cyberpunk & Sci-Fi,
  Layout Patterns, Cultural & Regional, Nature & Cozy. Each style ships tokens, component
  recipes, Tailwind-ready constraints, copy-ready prompts and a full-page live demo.
- Also provides 24 interactions, 84 animation entries (including adjustable loaders), 37 page
  templates, plus Tailwind presets, shadcn themes, CSS variables and Figma tokens. Public
  machine-readable files include `/llms.txt`, `/llms.md` and `/llms-full.txt`; an MCP endpoint
  exists but is not required and is never enabled by this skill.
- Use it when the person names a style, asks what style to try, or wants direction candidates
  beyond the built-in vocabulary. Record the chosen style name and its translated tokens in the
  design record.

| StyleKit family | Best fit in this repo's vocabulary | Watch out for |
|---|---|---|
| Modern & Tech | `product-calm` / Modern Desktop App | dark by default; check light theme contrast |
| Brutalist | `poster-contrast` / Neo-Brutalism | never for tables, forms or long reading pages |
| Brand-Inspired | reference triangulation (layout, colour, type, detail) | do not copy a brand's marks or assets |
| Retro & Vintage | `paper-editorial` / editorial nostalgia | keep type legible at phone size |
| Artistic | one accent direction / illustration-led page | restrict palette; avoid gradient defaults |
| Japanese & Anime | Japanese Minimalism / `paper-editorial` | avoid decorative emoji and generic icons |
| Cyberpunk & Sci-Fi | Retro Futurism / dark product surface | glow and contrast checks; no `transition-all` |
| Layout Patterns | page composition and section rhythm | adapt to the project's grid and tokens |
| Cultural & Regional | `paper-editorial` / theme variation | verify language and font coverage |
| Nature & Cozy | `paper-editorial` / calm consumer page | keep colour ratio measured, not mood-only |

## Pin UI

- Site: `https://www.pinui.xyz` · repository: `https://github.com/shadcn-labs/Pin-UI` (MIT for
  components; name/logo/demo media excluded).
- Scope: 35 components in four groups — Inputs & controls (14), Cards & widgets (14), Audio &
  media (2), Lists & pickers (5) — plus **Blocx** page sections (heroes, pricing, contact,
  footers and similar). Each component is a self-contained file + stylesheet with Motion or
  plain React/CSS, light and dark themes, and accessibility notes.
- Representative components: Cloth Select, Sling Slider, Cover Drop, Dynamic Drop Zone,
  Prompt Composer, Theme Switch, Search Card; Boarding Pass, Unfold, Presence Cards, Reader
  Card, File Box, Task Card, Magnify, Thermal Dial; Selection List, Chat Room, Liquid Tabs;
  Liquid Voice, Recorder.
- Use it for scenario B (component library) and for a single signature interaction in scenario
  A; it is not default chrome. Pick by job: picker/selection → Selection List, Cloth Select or
  Sling Slider; file/input → Dynamic Drop Zone or Prompt Composer; card flow → Boarding Pass,
  Presence Cards or Reader Card; audio → Liquid Voice or Recorder.
- Distribution is shadcn-compatible JSON (`https://pinui.xyz/r/<name>.json`) via
  `npx shadcn@latest add`, and Blocx sections preview at desktop, tablet and phone widths.
  Requesting a component copy is an explicit human decision; read and adapt the source rather
  than bulk-installing. Check the three viewports (390, 834, 1280) on any Blocx section.
- Many components are animated or tactile: keep at most one heavy interaction per screen, do
  not stack it with an existing scroll pattern, and always provide a reduced-motion state and
  keyboard/touch path.

## Sources and freshness

Catalog facts were checked on 2026-12-15 from the public sites and repositories. Counts and
component names may change; re-check the source before citing a specific entry. These are
reference links only: no catalog dependency, MCP server or installer is bundled with
peaks-loop.
