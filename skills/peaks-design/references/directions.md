# Direction and method cards

This file holds the reusable design method behind `peaks-design`'s steps. The
SKILL.md names a step and the card IDs; the methods live here once.

## Two scenario classes

Every design request is one of two shapes, and both start from a product
requirement — never from "make it look premium":

- **A. Product composition.** Requirement → direction matrix (the person picks
  one) → page composition (layout, hierarchy, main interaction) → tokens →
  implementation → screenshot check. The deliverable is a page or a flow.
- **B. Component library.** Requirement → component inventory and state matrix
  (size, state, motion, accessibility) → token system → positive and negative
  examples → implementation and verification. The deliverable is a component
  system. A component library is not requirement-free art; it is the requirement
  narrowed into a system.

Route by deliverable: a page takes A, a component system takes B, and a page
that introduces components takes A then B for the components it adds.

## The direction matrix

Propose **six named directions** for scenario A (**three** in the fast lane),
each with a metaphor, its main interaction, and the product shape it suits. The
person picks one; the LLM never picks for them unless a project contract already
records a chosen style family (then reuse it and say so).

Vocabulary to draw from, grouped by what the style does to information:

- **Tools:** Bauhaus (geometry as category), Swiss International (grid and
  hierarchy), Modern Desktop App (toolbar / workspace / inspector), Industrial
  Dashboard (parameters, states, feedback), Blueprint (grid, coordinates,
  annotations).
- **Reading:** Editorial (headline / body / data / notes rhythm), Data
  Editorial (charts plus explanation), Japanese Minimalism (quiet, low contrast,
  line and space), Luxury Minimalism (few elements, large type).
- **Memorable:** Neo-Brutalism (thick borders, direct blocks), Memphis
  (asymmetric, playful), Constructivism (red/black, diagonals), Retro Futurism
  (terminal, dark, fluorescent), Glassmorphism (layers, blur — readability
  cost), Art Deco (symmetry, ornament, formality).

A candidate that only says what it looks like is incomplete: name the choice it
makes about information (what gets compared, what gets read in order, what gets
emphasised).

## Method cards

**A. Reference triangulation.** Collect references in three dimensions — brand
mood, product and material detail, interface layout. Keep 3–5, each with one
job: layout, colour, type hierarchy, or detail. Tell the model each reference's
job; never "copy this one".

**B. Deconstruct in seven dimensions.** Brand tone; colour system and ratio;
type family and scale; layout and grid; whitespace and rhythm; image
composition; component styling (cards, buttons, icons, navigation).

**C. Four-step handoff.** Design image → extract assets (backgrounds, product
images, illustrations; text, navigation and buttons stay in code) → build the
front end (first screen, then the rest) → check against the design image. A
package is `PROJECT.md` (brief), `STYLE.md` (rules), numbered prompts, a
`reference/` folder.

**D. Taste as a contract.** Write `DESIGN.md` rules that can be checked —
type scale, spacing, colour ratios, component states — not adjectives. `SITE.md`
records structure and page responsibilities. Both can be extracted from existing
code or a live URL when a project already exists.

**E. Typography for trust.** Ease of processing is perceived as credibility:
generous body line-height, controlled measure (60–72 characters), weight that
does not disappear on phones, sufficient contrast. Pair by contrast, not
conflict: heading weight ≥ body weight; serif heading + sans body is a reliable
pair. Inconsistency (jumping sizes, arbitrary spacing, colour changing meaning)
is itself the tell. Optical details — punctuation hanging, optical centring of
icons, alignment that looks balanced rather than measures equal — are what make
a page read as "taken care of".

**F. Incremental polish.** One axis per change: hierarchy, whitespace,
decoration, component consistency, real-use check. State what must be preserved
before editing; verify on the rendered page, never on the picture.

**G. Restraint.** Start from the real conditions (content, users, context), find
what is worth keeping, let the material (type, colour, space) determine the
form. Few precise interventions beat a full restyle.

**H. Motion parameters.** Duration 150 ms (hover), 200 ms (menus, compact
header), 300 ms (settle), 400–600 ms (entrance, scroll reveal). Enter with
ease-out; physical settle with a spring (mass 1, stiffness 300, damping 28).
Component values: hover lift 2px and darken 6%; magnetic button 80px range,
30% offset, max 12px; dropdown 120 ms open delay, 8px fade / 200 ms, 300 ms
close delay with shared hit area; tilt ±8°, perspective 1000px, 1.02 scale,
300 ms; scroll reveal rootMargin −64px, 15% threshold, 24px shift, 400 ms,
80 ms stagger, once; sticky header 80→64px over 200 ms with 12px blur; smooth
scroll ~600 ms with a 64px sticky offset; back-to-top 48px circle, 24px inset,
500 ms; custom cursor 12→48px ring, `pointer-events: none`; spotlight radius
240px, 15% centre opacity. Always: `prefers-reduced-motion`, keyboard focus and
operation, touch fallback, fixed hit area (animate the visual layer only).

**I. Slop audit as ordered passes.** Spacing → colour → icons → copy → type →
layout → details → visuals and motion. Spacing first: a wrong rhythm makes every
later pass wasted. The template test: swap the product name — if the screen
still works, it is a template, not a design. Count the tells (glows, gradient
text, every element shouting) and remove them rather than restyling.

**J. Contract governance.** Classify every contract rule as **mandatory**
(logo proportion, core identity elements, required information), **variable**
(a range: secondary colour, image ratio, number of selling points), **advisory**
(good and bad examples), or **exception** (conditions, approver, scope, expiry).
Log every exception; an unlogged exception becomes the new standard. Keep one
owner, one page of core rules, one exception register, and a version with an
effective date and a retirement date for the old one. Checklist for review:
is the hierarchy clear, are mandatory elements correct, are changes within the
allowed range, is text readable at the real size, do colours/match the standard,
is every exception recorded.

**K. Data display.** Title the measure, not the chart type; label directly
instead of a legend box; hairline gridlines; one line of context; keep marks,
labels and edges clear of each other.

**L. Gradient policy.** Gradients are allowed only when controlled: at most two
stops, low contrast, never behind body text (check contrast first), never the
default violet-to-blue hero. Paper and calm families do not use them; the poster
family may use one soft gradient in the hero.

**M. Catalog triangulation (StyleKit + Pin UI).** When the person names a style,
asks what style fits, or wants a distinctive component interaction, consult
`ui-design-catalogs.md` (reference only). StyleKit supplies ten named
style families, token/recipe seeds and page templates; Pin UI supplies tactile
component recipes and Blocx page sections. Pick at most one style family and one
tactile interaction, map their tokens into the project's `DESIGN.md` contract,
and keep the motion budget, accessibility and license notice intact. Never
install a catalog or send private code automatically.

## Sources

Methods distilled (summarised, not reproduced) from articles the maintainer
collected on 2026-12-03, including: Style Atlas (four-step handoff), Pinterest
reference triangulation, "why design specs fail" (rule classes, exceptions),
"why typography affects trust", the Wallpaper* 2026 awards ("slow craft"),
Google's stitch-skills (DESIGN.md / SITE.md), the motion-prompt series, unslop-ui
(ordered passes, template test), and "why AI interfaces look fake". Colour and
style references from the same collection informed the token families. Later
reference catalogs: StyleKit (`https://github.com/AnxForever/stylekit`, MIT) and
Pin UI (`https://github.com/shadcn-labs/Pin-UI`, MIT components), reviewed
2026-12-15 as reference-only inputs to card M.

---

## Motion vocabulary — name the move before prompting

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

## 决策类型 → 页面表达重点

Reference only — not a scoring ruler and not a gate. 只作 LLM 内部判断思路：不强制用户操作、不新增必填项或检查点；
向用户解释用大白话，模型名最多一句带过；只用于面向消费者的转化型页面（落地页、商品页、定价页、
注册/续费页），工具型界面、内部系统、B 端后台写“不适用，跳过”。

同一套口径（本技能自带一份，不做跨技能引用）：决策类型按 FCB 方格（高/低介入 × 理性/情感）；
旅程五段为 问题认知 → 搜索/评估 → 购买 → 使用体验 → 购后（忠诚/推荐/再评估）。
白名单 4 模型：AIDA（线性注意力路径）、FCB 方格（定决策类型）、EKB（五阶段旅程，高介入产品）、CDJ（购后循环闭环）。

- **高介入 × 理性**：重功能、性能、数据与对比评测证据；首屏给硬指标，评估段放对比、参数、实测和专家评测。
- **高介入 × 情感**：重品牌调性、身份认同、信任与保障；给品牌故事、第三方认证、服务承诺与售后透明。
- **低介入 × 理性**：重习惯、便利与默认选择；极简路径、一键复购、快捷入口、价格与补货清楚。
- **低介入 × 情感**：重品牌调性、情感共鸣与场景；用情绪、视觉吸引力、生活场景和口碑引发尝新。
- **五段该屏说什么**：问题认知——首屏大标题抓住注意力；搜索/评估——卖点激发兴趣、场景唤起欲望，并用证据回答
  “为什么选它”；购买——主按钮引导行动，减少价格/付款/注册阻力；使用体验——首次使用兑现承诺；
  购后（忠诚/推荐/再评估）——有社区或推荐入口时再邀复购、推荐、评价，让体验反馈到下一次决策。

Source: 《8个经典消费者行为决策模型》 LINKUX 体验设计咨询 2025-06-16 https://mp.weixin.qq.com/s/XM0rmrnM-ksdliT2Yi9iyg — 未附效果数据，仅作参考启发式、不作评分尺子。
