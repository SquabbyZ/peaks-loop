# Fast-lane design quick reference

The compact subset the fast lane uses. The full method lives in the peaks-design skill's
directions and token-families reference files; the fast lane keeps its own copy of what it
actually uses, so a standalone install still works.

## Three directions, one pick

Offer **three** named directions (not six), each with a metaphor, its main interaction and the
product shape it suits. Draw from:

- **Tool:** Swiss grid (hierarchy), Modern Desktop App (toolbar + workspace), Dashboard
  (parameters and states).
- **Reading:** Editorial (headline / body / notes), Japanese Minimalism (quiet, low contrast).
- **Memorable:** Neo-Brutalism (thick borders, blocks), Constructivism (red/black, diagonals).

The person picks one. Never pick a visual direction for them unless the project contract already
records `styleBaseline`.

## Token quick table

| Family | Use for | Light | Dark | Accent |
|---|---|---|---|---|
| paper-editorial | reading, brand narrative | bg `#F7F3EA`, text `#1E1B16` | bg `#171310`, text `#F2EBDD` | `#B42318` (dark `#FFB088`) |
| product-calm | tools, SaaS, settings | bg `#F7F8FA`, text `#111827` | bg `#0B0F17`, text `#E5E7EB` | `#2563EB` slot (dark `#60A5FA`) |
| poster-contrast | marketing, launch pages | bg `#F4F1E8`, ink `#111111` | bg `#0E0E0E`, ink `#FAFAF7` | `#FF4D00` (dark `#FF6A2A`) |

Type: paper = serif headings + sans body (56/40/28/20/17/14); calm = one sans
(32/24/18/15/13); poster = heavy display + neutral body, one oversized headline.
Space: paper 4pt scale, calm 8pt scale, poster 8/16/32/64/128. Radius: paper 2, calm 6–12,
poster 0. Never use poster-contrast for tables or long reading pages.

## Typography trust checklist

- Body line-height leaves room; measure stays 60–72 characters.
- Heading weight ≥ body weight; pair by contrast, not conflict.
- Nothing thinner than 400 at phone size; contrast checked in both themes.
- Headline, body, data and notes each have one level; no arbitrary jumps.
- Icons optically centred with text; alignment looks balanced, not just measures equal.

## Motion pattern red lines

- One heavy scroll or narrative pattern per screen; never stack parallax + zoom + mask + video
  scrub + marquee.
- High risk, usually refuse: scroll hijacking, scroll-driven video or image sequences, heavy
  WebGL/canvas, long intro animations, autoplay marquee/carousel without pause.
- Every heavy pattern needs a fallback (button, pagination, static image) and a reduced-motion
  variant; 150–250ms state changes, named properties, never `transition-all`.
- Keyboard and touch paths are part of the pattern, not a follow-up.
- Declare the page's patterns in `design/motion.json` so `peaks design check` can judge them:
  one `routes` key per page, each pattern as `{ "name", "heavy", "fallback", "reducedMotion" }`,
  with `acceptedRisk` when a red line is kept. `name` is the catalog row as a lowercase
  kebab-case slug. Fail codes: `DESIGN_MOTION_STACKING`, `DESIGN_MOTION_FALLBACK_MISSING`,
  `DESIGN_MOTION_REDUCED_MOTION_MISSING`, `DESIGN_MOTION_RED_LINE` and
  `DESIGN_MOTION_SCROLL_HIJACK` (wheel/onWheel + preventDefault, or a hijack library);
  `DESIGN_MOTION_UNKNOWN_PATTERN` warns. An absent file is not-applicable.
- The full catalog (60+ patterns, page-type selection table and audit worksheet) is in the
  peaks-design skill's motion-pattern-catalog reference.

## Style and interaction catalogs (reference only)

Read `ui-design-catalogs.md` when the person names a style or wants a distinctive
component interaction.

- **StyleKit** (`https://www.stylekit.top`, MIT): 149 named styles in 10 families (Modern &
  Tech, Brutalist, Brand-Inspired, Retro & Vintage, Artistic, Japanese & Anime, Cyberpunk &
  Sci-Fi, Layout Patterns, Cultural & Regional, Nature & Cozy), 24 interactions, 84 animations
  and 37 page templates. Use a named style as one candidate in the three-direction pick and map
  its tokens into the project contract.
- **Pin UI** (`https://www.pinui.xyz`, MIT components; name/logo/demo media excluded): 35
  tactile components in Inputs & controls, Cards & widgets, Audio & media, Lists & pickers, plus
  Blocx page sections. Use at most one signature interaction per page; declare any heavy motion
  in `design/motion.json` with fallback and reduced motion; keep keyboard, touch, light and dark.
- **Reference-only boundary:** never install an MCP server, CLI or agent skill, or run
  `shadcn add`, without explicit consent; never send private code; keep the MIT notice when code
  is copied; re-check catalog entries before citing them (observed 2026-12-15).

## Polish loop

One axis per change: hierarchy → whitespace → decoration → component consistency → real-use
check. State what must not change before editing; verify on the rendered page, not the picture.
The template test: swap the product name — if the screen still works, it is a template.
