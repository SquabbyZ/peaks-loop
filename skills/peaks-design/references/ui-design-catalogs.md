# UI style and interaction catalogs (reference only)

External catalogs that widen the design vocabulary: **StyleKit** (named styles, tokens,
interactions, animations, templates), **Pin UI** (tactile components and page sections),
**UI Layouts** (creative components and page blocks), **Bklit UI** (chart components) and the
CMF palette cards.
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

## UI Layouts

- Site: `https://www.ui-layouts.com` · repository: `https://github.com/ui-layouts/uilayouts`
  (MIT components and blocks; Pro blocks are paid). Checked 2026-12-16.
- Scope: 75 free open-source components in 12 categories — creative motion-led pieces such as
  Mac Genie (a macOS window sucked into the dock), liquid glass (the edge bends the background
  and the blob can be dragged), mouse image trails (seven effects), 3D globe, liquid ball,
  spotlight card, typewriter and terminal — plus 74 free page blocks in 10 categories (hero,
  features, pricing, FAQ, footer, …). React + Tailwind + Motion.
- Distribution: `npx uilayouts@latest add <component>`, a shadcn registry and an MCP server.
  Reference only: never run the installer or connect the MCP without explicit human consent;
  read the public source and adapt it to the project's tokens.
- Use it when the person asks for a distinctive creative interaction or a landing-page block.
  Pick at most one signature component or block per page; the slop audit, motion budget,
  fallback and reduced-motion rules still apply. Pro blocks are out of scope unless the
  person already has access.

## Bklit UI — chart and data-visualization components

- Site: `https://bklit.com` · repository: `https://github.com/bklit/bklit-ui.git` (MIT for all
  components; free for personal and commercial use, no paid tier or watermark). Checked
  2026-12-17 from the WeChat article 做后台的时候，图表往往是最容易返工的一步
  (`https://mp.weixin.qq.com/s/D14uR-XPFsyh3cnn5Rzt0w`).
- Form: chart components distributed through the shadcn/ui registry, so the source is copied
  into the project and edited directly instead of installed as a long-lived chart package:
  `pnpm dlx shadcn@latest add @bklit/area-chart` (reference only — never run it or connect
  its MCP/Agent Skills without explicit human consent).
- Scope: 23 chart types, including area, bar, box plot, candlestick, composed, funnel, gantt,
  gauge, heatmap, line, pie, radar, radial, ring, scatter, sankey, sparkline, sunburst and
  waterfall (the article names 19 of the 23) built from 20 composable parts (grid, axes,
  tooltip, brush, reference areas, trend line, …). Rendering uses d3 to produce SVG, animation
  uses Motion, styling uses Tailwind CSS. The gallery lists 268 examples and 54 recipes; the
  palette layer uses CSS variables with light/dark values and 6 switchable palettes.
- Also offered: a React Native Beta with the same component names and props on Skia and
  Reanimated (site marks iOS tested, Android untested), four public Agent Skills for reading
  project charts and migrating from Recharts/Chart.js, and a self-run performance comparison
  against Recharts and TanStack Charts. The site publishes no performance conclusion — treat
  speed claims as unverified until measured on the project's own data.
- Use it when the project already uses shadcn/ui, or the screen needs sankey/gantt/sunburst/
  waterfall charts and the team wants to own the chart source. It is probably too heavy for
  projects outside shadcn/ui or for one simple line chart. Pick chart types by the job
  (trend → line/area, comparison → bar, flow → sankey, schedule → gantt, distribution →
  histogram/box/scatter), keep at most one interactive emphasis per screen, and check
  keyboard/touch access, light/dark contrast, reduced motion and the project's design tokens
  before adapting the copied source. Keep the MIT notice when code is copied; do not use the
  brand name or demo assets as the project's own.

## ObsidianUI

- Repository: `https://github.com/obsidian-ui/obsidian-ui` (MIT; React + Tailwind + shadcn
  registry). Checked 2026-12-18 from the article 设计素材 | ObsidianUI.
- Scope: 13 showcase components and about 72 registry items, including Active Sessions (list
  current devices, sign out one or all, confirm/loading/failure states), Dashboard Shell
  (collapsible sidebar, filters, table, narrow-screen drawer), Analytics Dashboard, Parallax
  Slider, Draggable Marquee and a 3D gallery.
- Use it when the job is a session/device list, a dense dashboard shell or a creative display
  section. Copy the registry source into the project only with explicit human consent; map its
  tokens into `DESIGN.md`, keep the MIT notice, and check keyboard/touch, light/dark contrast,
  reduced motion and the state matrix before adapting it.

## Forever components

- Reference: `https://github.com/forever-components/forever-components` (component gallery of
  web animation and data-visualization pieces). Checked 2026-12-18 from the article.
- Scope: 65 categories and about 913 web animation components; visualization examples include
  KPI sparkline, candlestick ticker and ridgeline charts.
- Use it as an inspiration catalog only: pick one signature motion or chart idea per screen,
  translate it into the project's tokens and fallback/reduced-motion rules, never as a bulk
  install. Data-visualization pieces stay subject to the visualization lanes' performance and
  accessibility checks.

## ASCII animation references

- Repositories: `bas3line/ascii` (about 15 categories and 240 pieces; image-to-ASCII animation
  examples), `neethanwu/ascii-art` (about 9 styles, 5 animations, 5 color modes) and
  `kailashsr38/ascii-magic-art` (about 734 pieces, 24 categories, 11 styles; export to GIF,
  video or wallpaper). Checked 2026-12-18 from the articles.
- Treat them as reference-only creative assets for blog illustrations, terminal themes or a
  deliberately retro hero. Do not bundle or run external scripts; respect each repository's
  license and keep a static fallback for reduced motion and slow devices.

## CMF palette reference cards

Source: image-only article 设计素材 | CMF 配色参考 (2026-12-16):
`https://mp.weixin.qq.com/s/wzJfvnuGbE_Afc4BennCIQ`. Each card gives a name, four circular
swatches, a hex row and a gradient strip. Treat them as colour-material-finish starting
points, not token standards: translate into the project's `DESIGN.md` tokens and check
contrast in light and dark.

| Palette | Swatches (sampled from the image) | Fits |
|---|---|---|
| Cove | `#006BBB`, `#30A0E1`, `#FFC972`, `#FFE3B4` | cool blue to warm cream: calm product hero, blue data with warm highlight |
| Viola | `#741F95`, `#CB59B8`, `#FFC970`, `#FFE3B4` | violet/magenta accent with golden highlight; expressive brand |
| Marple | `#CA2851`, `#FF6766`, `#FFB173`, `#FFE3B3` | red-coral-orange warm ramp; bold call to action or editorial |
| Luigi | `#FFE3B3`, `#C2DD6C`, `#79CE67`, `#30B155` | cream-to-green ramp; natural, health, fresh |
| Sunset | `#EA6113`, `#F88F22`, `#FBB931`, `#FFE3B3` | orange-to-gold sunset; energetic hero |
| Violet Dusk | `#502D55`, `#935073`, `#F6DBC0`, `#F8F4E9` | dark plum to warm cream; moody editorial / dusk |

The source images have label errors: the Viola card's printed hex row repeats Luigi's green
codes, and Cove's last label disagrees with its cream swatch. The values above were sampled
from the swatches; when text and colour disagree, trust the swatch and re-check contrast.

## Evil Buttons

- Reference: `https://evilbuttons.com` · repository:
  `https://github.com/radiumcoders/evil-buttons` (Radium Coders' open-source shadcn/ui
  registry); checked 2026-12-19 from the article 高审美的动态 Buttons 组件库推荐
  (`https://mp.weixin.qq.com/s/3cqUqXZ8ib8emGDVK1O5GQ`).
- Scope: 29 motion-led button components in five groups — Mischief (恶作剧), Interactive
  (交互确认), Effects (视觉特效), Styles (风格) and Utility (实用). React + TypeScript +
  Tailwind CSS, Motion for most animation and Matter.js / WebGL for a few pieces.
- Distribution: one component at a time through the shadcn registry,
  `npx shadcn@latest add @evilbuttons/<name>`. Every component doc page carries a live
  demo, so try the demo before deciding. Never run the installer automatically (rule 5
  above); read the public source and adapt it to the project's tokens.
- Selection rules: one heavy motion effect per page is usually enough. Visually heavy
  Mischief and Effects pieces suit marketing pages or easter-egg spots, not product
  chrome. For Interactive and Utility buttons check that the action is understandable at
  a glance, the keyboard can complete it and motion does not hide the feedback; every
  heavy motion needs `fallback` and `reducedMotion` in `design/motion.json` (the motion
  catalog rule).
- License: check the notice in the repository before copying (MIT-style); keep the license
  notice when code is quoted or redistributed.

## ThreeUI

- Reference: ThreeUI community edition, repository `https://github.com/MengTo/threeui`, npm
  package `@designcodeio/threeui` (MIT); checked 2026-12-21 from the linked WeChat article
  夯爆了！首个 Three.js 组件库突然开源！160+ 3D 组件
  (`https://mp.weixin.qq.com/s/o-if7Vpqowf347Fh3CfkuA`). The article's counts (164 browsable
  entries from 50 parent components, 111 routes, 141 free variants and 23 standalone) and its
  sample pieces (Sylva, Globe, Liquid Form, Typography Vortex, Character Carousel, Bookshelf,
  Temple Night) are the author's and were not independently verified.
- Scope: React + TypeScript 3D and motion page sections: landing pages, heroes, backgrounds,
  buttons, text animation, blocks and UI elements. The community edition keeps the app shell,
  search, theme and live renderer; Pro / Beta components are not in the open repository, and
  some entries are Canvas2D or CSS rather than Three.js — read each entry's tech label.
- Use it for one signature 3D/motion moment (a hero or showcase section); import the single
  component from its sub-path with its `style.css` instead of pasting a whole 3D landing page
  over product chrome. Need WebGL2 (headless rendering needs SwiftShader), and Three.js adds
  bundle weight, so prefer sub-path imports. Never run an install automatically (rule 5 above);
  map colours, type and motion to the project's tokens and `design/motion.json`.
- License: MIT per the repository; keep the notice when code is copied or redistributed.

## Sources and freshness

Catalog facts were checked on 2026-12-15 from the public sites and repositories; UI Layouts
and the CMF palette cards were checked on 2026-12-16; Bklit UI was checked on 2026-12-17 from
the linked WeChat article and repository; ObsidianUI, forever components and the ASCII
repositories were checked on 2026-12-18 from their linked articles; Evil Buttons was checked
on 2026-12-19 from the linked WeChat article, site and repository; ThreeUI was checked on
2026-12-21 from the linked WeChat article and repository. Counts and component names
may change; re-check the source before citing a specific entry. These are reference links only:
no catalog dependency, MCP server or installer is bundled with peaks-loop.
