# Motion and interaction pattern catalog

Curated 2026-12-06 from a shared DeepSeek conversation (AI-generated; verify against the
product): `https://chat.deepseek.com/share/439h8huhhqqctrkfwx`. It is a **checklist, not a
gate** — the deterministic gate remains `peaks design check`. Use it to name a pattern, judge
its risk, and decide the fallback before writing code.

## How to use it

1. **Inventory.** List every scroll, motion, navigation and loading pattern the page actually
   uses or is proposed to use. Name the pattern; "make it smooth" is not a pattern.
2. **Look up.** For each row read Goal / Use when / Risk / Must. Difficulty and risk are
   relative to a content page; a tool page raises both.
3. **Cut or bound.** One heavy scroll or narrative pattern per screen. Every heavy pattern
   needs a fallback (button, pagination, static image, plain scroll) and a
   `prefers-reduced-motion` variant. A pattern with no fallback is a redesign, not a polish.
4. **Fit the page type.** Read the page-type table before proposing a direction. A brand page
   and a tool page do not share a pattern budget.
5. **Write the audit.** Emit a table: `Pattern | Where | Risk | Fallback | Reduced motion |
   Keyboard/touch | Status`. The audit is evidence; "it feels premium" is not.

## Declaring motion in `design/motion.json`

`peaks design check` reads an optional `design/motion.json` so the checklist below becomes a
deterministic G1 rule instead of a review note. The file declares, per route, which catalog
patterns the page uses:

```json
{
  "schemaVersion": 1,
  "routes": {
    "/": [
      {
        "name": "parallax-scrolling",
        "heavy": true,
        "fallback": "static hero image with plain scroll",
        "reducedMotion": "static hero, no parallax",
        "acceptedRisk": "only for a catalog red line: why the risk is accepted"
      }
    ]
  }
}
```

- `name` is the catalog row as a lowercase kebab-case slug: drop the parenthetical Chinese
  label, so `Parallax scrolling (视差滚动)` is `parallax-scrolling` and
  `Carousel/slider (轮播)` is `carousel-slider`.
- `heavy`, `fallback` and `reducedMotion` are required on every entry; `acceptedRisk` is
  optional and only satisfies a red-line pattern.
- The file follows the same contract rules as `design/tokens.json`: a file over 2 MiB is
  refused by name, and an unreadable file blocks the check. An absent file means the motion
  rules are **not-applicable**; a project without `design/` stays not-applicable.
- Unknown fields are ignored with a warning, and an unknown pattern name warns rather than
  fails, so a new catalog row does not break an existing project.

| Code | Severity | Fires when |
|---|---|---|
| `DESIGN_MOTION_STACKING` | fail | One route declares more than one `heavy` pattern. |
| `DESIGN_MOTION_FALLBACK_MISSING` | fail | A `heavy` pattern declares an empty `fallback`. |
| `DESIGN_MOTION_REDUCED_MOTION_MISSING` | fail | A `heavy` pattern declares an empty `reducedMotion`. |
| `DESIGN_MOTION_RED_LINE` | fail | A red-line pattern (scroll hijacking, video/image-sequence scrubbing, marquee, carousel) lacks `acceptedRisk` or a `fallback`. |
| `DESIGN_MOTION_SCROLL_HIJACK` | fail | The page source pairs a `wheel`/`onWheel` listener with `preventDefault`, or imports a known hijack library; the finding names `file:line`. A plain wheel listener never reports. |
| `DESIGN_MOTION_UNKNOWN_PATTERN` | warn | A declared `name` is not in this catalog. |

The audit worksheet below maps onto the schema: one route key per page, one entry per pattern,
`fallback` and `reducedMotion` filled from its checklist columns, and `acceptedRisk` for every
red-line row that is kept.

## Motion constants

- State changes 150–250 ms; entrances 400–500 ms; menus 200 ms; settle 300 ms.
- Animate named properties only (`transform`, `opacity`); never `transition-all`.
- `prefers-reduced-motion: reduce` disables non-essential motion and replaces it with a static
  state — required, not optional.
- Every interactive motion must be reachable by keyboard and usable by touch.

## 1. Scroll and narrative

| Pattern | Goal | Use when | Effort | Risk | Must |
|---|---|---|---|---|---|
| Parallax scrolling (视差滚动) | Depth between layers | Brand/launch first screen | Medium | Medium | Small speed gap; mobile/reduced-motion simplification |
| Scroll reveal (滚动渐显) | Introduce modules in sequence | Content sections, card lists | Low | Low | First screen readable immediately; no layout shift |
| Scrollytelling (滚动叙事) | Scroll drives chapters/data | Data stories, annual reports | Med-high | Medium | Clear chapters; linear reading fallback; no hijack |
| Scroll progress (滚动进度) | Show reading position | Long reads, reports | Low | Low | Accurate; does not cover content |
| Scroll-triggered animation | Trigger at a position | Product explanation | Medium | Medium | Reversible; no layout jitter |
| Sticky element (粘性元素) | Keep key content visible | Sidebars, CTA, filters | Low | Low-med | No overlap; mobile height control |
| Sticky chapter title | Current section stays visible | Docs, tutorials | Low | Low | Correct heading offset |
| Sticky card stack (卡片堆叠) | Cards stack as you scroll | Steps, feature tours | Medium | Medium | Progress perceivable; skippable |
| Full-page scroll (全屏滚动) | One screen per section | Brand showcases | Medium | Med-high | Offer ordinary scrolling; never trap |
| Scroll snap (滚动吸附) | Align cards/screens | Horizontal galleries, mobile | Low-med | Low-med | Do not snap long reading content |
| Scroll hijacking (滚动劫持) | Take over the wheel | Experimental/creative only | Med-high | **High** | Usually refuse; if used, must be closable |
| Direction-aware nav | Hide going down, show going up | Mobile long reads | Medium | Medium | No flicker; focus remains usable |
| Scroll zoom (滚动缩放) | Zoom media on scroll | Product close-ups | Medium | Medium | Performance and motion sickness |
| Video scrubbing (滚动控视频) | Scroll controls video time | Brand stories | High | **High** | Large files; static fallback; mobile downgrade |
| Image-sequence scrubbing | Scroll plays frames | 3D product spins | High | **High** | Strict preload budget; static fallback |
| Split-screen scroll (分屏滚动) | Two panes compare/link | Comparisons, narrative | Medium | Medium | Mobile becomes stacked |
| Horizontal scroll (横向滚动) | Browse sideways | Portfolios, timelines, galleries | Medium | Medium | Natural wheel mapping; buttons/pagination |
| Mask reveal (遮罩展开) | Clip-path reveals content | First screen, image reveals | Medium | Medium | Content never stays hidden; performance |
| Scroll lock (滚动锁定) | Freeze background under a layer | Modal, drawer, menu | Medium | Medium | Restore position on close |
| Anchor TOC (锚点目录) | Jump and highlight sections | Docs, help centers | Low | Low | Offset handled; keyboard reachable |
| Back to top | Return to the top | Long pages, feeds | Low | Low | Appears at a sensible threshold |
| Stagger (交错动画) | Sequence list items | Cards, menus, icon sets | Low | Low | Total duration bounded |
| Entrance/exit transitions | Modules appear/disappear | Pages, layers | Low-med | Low | Never blocks interaction |
| Mouse parallax | Subtle depth on pointer move | Brand first screens | Medium | Medium | Desktop enhancement only; touch fallback |

## 2. Navigation and menus

| Pattern | Goal | Use when | Effort | Risk | Must |
|---|---|---|---|---|---|
| Sticky nav (吸顶导航) | Navigation stays available | Long pages, e-commerce detail | Low | Low-med | Does not cover content; mobile height |
| Hover menu (悬停菜单) | Reveal a submenu on hover | Desktop nav, card actions | Low-med | Medium | Touch has no hover; focus and click support |
| Mega menu (巨型菜单) | Show many entries in groups | Complex sites, e-commerce | Medium | Medium | Clear grouping; keyboard reachable |
| Command palette (命令面板) | Search and execute actions | Tools, admin | Medium | Medium | Shortcut hint; empty-result state |
| Hamburger menu | Collapse navigation on mobile | Mobile/responsive sites | Low | Low | Focus management after opening |
| Full-screen overlay menu | Immersive navigation | Brand/mobile sites | Medium | Medium | Obvious close; scroll lock |
| Sidebar (侧边栏) | Persistent or collapsible nav | Admin, docs, tools | Low-med | Low | Responsive collapse |
| Drawer (抽屉) | Side panel for details/filters | E-commerce filters, admin detail | Low-med | Low | Clear close; focus management |
| Bottom sheet (底部弹层) | Mobile actions/details | Apps, mobile web | Low-med | Low | Gesture and close logic |
| Dropdown (下拉菜单) | Secondary actions | Forms, cards, toolbars | Low | Low | Click-outside; keyboard |
| Context menu (右键菜单) | Actions on an object | Editors, file managers | Medium | Medium | Touch alternative; discoverability |
| Breadcrumbs (面包屑) | Show hierarchy and path back | E-commerce, docs, admin | Low | Low | Accurate hierarchy |
| Tabs (标签页) | Switch peer views | Detail/settings pages | Low | Low | Preserve state; mobile horizontal scroll |
| Segmented control | Switch a few exclusive views | Mobile, filtered views | Low | Low | Keep options few |
| Stepper (步骤条) | Show process progress | Forms, checkout, wizards | Low-med | Low | Can go back; current step clear |
| Pagination (分页) | Browse large result sets | Lists, search | Low | Low | Page and total clear |
| Hide/show nav | Reclaim space while reading | Mobile reading | Medium | Medium | No flicker |

## 3. Loading, transition and feedback

| Pattern | Goal | Use when | Effort | Risk | Must |
|---|---|---|---|---|---|
| Intro animation (开场动画) | First brand impression | Brand/launch pages | Medium | Medium | Skippable; never blocks content |
| Skeleton screen (骨架屏) | Reduce waiting anxiety | Lists, detail, admin | Low | Low | Structure matches real content |
| Lazy loading (懒加载) | Defer below-the-fold assets | Images, long lists | Low | Low | Stable placeholder dimensions |
| Infinite scroll (无限滚动) | Auto-load more content | Feeds, image communities | Medium | Medium | Position memory; back-to-top; SEO |
| Load more button | User-controlled loading | Lists, search | Low | Low | More controllable than infinite scroll |
| Prefetch/preload | Prepare the next step | Detail navigation, wizards | Medium | Medium | Do not steal first-screen bandwidth |
| Progressive image (渐进图) | Blur-to-sharp | Image-heavy pages | Low | Low | Placeholder and final dimensions agree |
| Page transition (页面转场) | Continuity between routes | SPAs, brand sites | Medium | Medium | Never delays navigation; interruptible |
| Shared-element transition | Spatial continuity | Card → detail, image viewer | Med-high | Medium | Stable element matching; fallback |
| Modal (模态框) | Focus on one task | Forms, confirmations, detail | Low-med | Medium | Focus trap; obvious close |
| Lightbox (灯箱) | View media large | Galleries, portfolios | Low | Low | Keyboard switching; close |
| Toast (轻提示) | Lightweight result feedback | Save, copy, submit | Low | Low | Never carries a critical decision |
| Snackbar | Short feedback with an action | Undo, retry | Low | Low | Sensible auto-dismiss |
| Banner (通知条) | Global notice/promotion | Site top, launch pages | Low | Low-med | Closable; does not cover key actions |
| Empty state | Explain no content and next step | Lists, search, favorites | Low | Low | Has an action |
| Error state | Explain and recover | Forms, network, payment | Low | Low | Cause and retry are clear |
| Success state | Confirm completion | Submit, pay, upload | Low | Low | Does not over-interrupt |
| Progress bar/ring | Show completion | Upload, learning, flows | Low | Low | Progress is real |
| Onboarding tour (引导巡览) | Teach key features | New users, complex tools | Medium | Medium | Skippable; replayable |
| Coach mark | Local feature hint | Tool products | Medium | Medium | Does not cover the action |
| Tooltip | Explain an icon/abbreviation | Toolbars, forms | Low-med | Low-med | Touch alternative; no long text |
| Popover | Lightweight detail/action layer | Cards, settings | Low-med | Low-med | Positioning and close logic |
| Pull to refresh (下拉刷新) | Manual refresh on mobile | Apps, mobile web | Low-med | Low | Clear gesture feedback |
| Scroll pagination (上拉加载) | Continue loading on mobile | Feeds, lists | Low | Low | End state shown |

## 4. Content, layout and data

| Pattern | Goal | Use when | Effort | Risk | Must |
|---|---|---|---|---|---|
| Marquee (跑马灯) | Loop text/logos | Announcements, brand slogans | Low | Med-high | Pausable; never the only path to key info |
| Carousel/slider (轮播) | Rotate multiple items | First screens, recommendations | Low-med | Medium | Gesture, pagination, pause; not too fast |
| Masonry (瀑布流) | Uneven card layout | Image communities | Medium | Medium | Reading order and load stability |
| Card grid (卡片网格) | Structured same-kind content | Products, articles, features | Low | Low | Consistent hierarchy |
| Sticky sidebar | Keep a sidebar visible | Docs TOC, filters, cart summary | Low | Low | Mobile becomes drawer/bottom bar |
| Count-up (数字滚动) | Emphasize a metric | Marketing, reports, dashboards | Low | Low | Final value readable; static under reduced motion |
| Typewriter (打字机) | Pace and tone | Titles, brand copy | Low-med | Medium | Not for long text; skippable |
| Lottie/SVG animation | Light illustration/icon motion | Empty/loading/onboarding | Medium | Medium | File size and frame rate |
| 3D card tilt | Playful showcase | Portfolios, product cards | Medium | Medium | Desktop enhancement; touch fallback |
| Cursor follow | Personalized pointer feedback | Brand/creative pages | Medium | Medium | Does not obscure; performance |
| Glassmorphism (玻璃拟态) | Modern translucent layers | Nav, overlays, cards | Low-med | Low-med | Contrast and performance |
| Hover preview (悬停预览) | Preview image/detail | Cards, links, products | Low-med | Medium | Touch alternative; sensible delay |
| Hover zoom | Subtle image feedback | Product cards, galleries | Low | Low | Container clipping; not excessive |
| Hover reveal | Show actions/description | Cards, portfolios | Low | Low-med | Key actions never hover-only |
| Magnifier (放大镜) | Inspect image detail | E-commerce, maps, galleries | Low-med | Low | Mobile alternative |
| Image crop | Adjust composition before upload | Avatars, covers, product images | Medium | Medium | Gesture and ratio |
| Comparison (内容比较) | Compare objects | Products, plans, versions | Medium | Medium | Mobile comparison stays usable |
| Favorite/share/like | Social and retention actions | Content, products, articles | Low | Low | Clear state feedback |
| Notification badge | Signal new items | Nav, messages, tabs | Low | Low | Cap and clear logic |
| Virtual list (虚拟列表) | Render large lists efficiently | Admin, messages, tables | Med-high | Med-high | Scroll position and accessibility |
| Sort/filter drawer | Tame complex filters | E-commerce, search, admin | Medium | Medium | Selected filters visible; mobile friendly |
| Autocomplete (自动完成) | Reduce typing | Search, command palette | Medium | Medium | Keyboard; empty results |
| Form validation | Correct input immediately | Sign-up, checkout, settings | Low-med | Low-med | Error near field; not colour-only |
| Drag sort (拖拽排序) | Reorder directly | Kanban, lists, uploads | Med-high | Medium | Keyboard alternative; touch |
| Drag upload (拖拽上传) | Direct file upload | Admin, design tools | Medium | Medium | Click-to-upload alternative; progress |

## 5. Mobile, gestures and interaction

| Pattern | Goal | Use when | Effort | Risk | Must |
|---|---|---|---|---|---|
| Swipe (手势滑动) | Switch/close content | Mobile cards, drawers | Low-med | Low-med | Button alternative |
| Long press | Open contextual actions | Mobile lists, messages | Low-med | Medium | Poor discoverability; another entry |
| Double tap | Quick like/zoom | Social, images | Low | Low-med | Mis-touch prevention |
| Pinch zoom | Inspect image/map | Galleries, maps | Medium | Medium | Bounds and reset |
| Pull to close | Dismiss a layer | Mobile drawers, image viewers | Low | Low | Clear threshold |
| Bottom action bar | Keep key actions reachable | E-commerce detail, apps | Low | Low | Does not cover content; safe area |
| Safe-area adaptation | Fit notches/gesture zones | Mobile web/app | Low | Low | `env(safe-area-inset-*)` |
| Touch target sizing | Improve tap accuracy | All mobile | Low | Low | Minimum target size |
| Hover alternative | Replace hover on touch | Card actions, menus | Low | Low | Tap, long-press, or always-visible button |

## 6. Accessibility, performance and engineering

| Pattern/strategy | Goal | Use when | Effort | Risk | Must |
|---|---|---|---|---|---|
| Reduced motion (减少动效) | Respect the OS setting | Every motion page | Low | Low | `prefers-reduced-motion` |
| Focus management | Keyboard-usable layers | Modal, drawer, menu | Low-med | Low | Trap and restore focus |
| Keyboard navigation | Full keyboard operation | Nav, forms, menus | Low-med | Low | Tab order and visible focus |
| ARIA | Help assistive technology | Complex components | Low-med | Low | Semantics first; do not overuse |
| Contrast | Readable text and controls | Glass, masks | Low | Low | WCAG contrast |
| Pause animation | User control over auto motion | Marquee, carousel, video | Low | Low | Pause/disable control |
| Performance layering | Bound animation layers | Parallax, masks, 3D | Medium | Medium | Prefer transform/opacity; frame budget |
| Transform/opacity animation | Cheap motion | Reveal, move, scale | Low | Low | Avoid layout-triggering properties |
| IntersectionObserver | Efficient viewport detection | Lazy load, reveal, exposure | Low | Low | Prefer to scroll listeners |
| Debounce/throttle | Bound high-frequency events | Scroll, resize, input | Low | Low | Do not trade responsiveness |
| Responsive downgrade | Simplify heavy motion on mobile | Parallax, horizontal, 3D | Low-med | Low | Mobile-first simplification |
| Content first | Motion never blocks content | Intro, scrollytelling | Low | Low | First screen readable quickly |
| Alternative path | Make motion content reachable | Horizontal, video story | Low-med | Low | Buttons, pagination, static image |
| Anchor offset | Sticky nav does not cover headings | Docs, long pages | Low | Low | `scroll-margin-top` |
| Scrollbar styling | Consistent visuals | Horizontal scroll, lists | Low | Low | Do not hide necessary affordance |
| RTL/internationalization | Right-to-left layouts | Multi-language products | Medium | Medium | Mirror motion direction |
| Print styles | Long pages printable | Reports, docs | Low | Low | Hide nav and motion |
| SEO indexability | Crawlable content | Marketing/content sites | Medium | Medium | Key content not only after JS motion |
| Analytics | Measure pattern effect | Landing pages, onboarding | Low | Low | No sensitive data |
| Design-system motion spec | One motion standard | Multi-page products | Medium | Low | Durations, easing, downgrade rules |

## Page-type recommendations

| Page type | Recommended combination | Avoid / use with care |
|---|---|---|
| Brand / launch | Intro, parallax, mask reveal, scrollytelling, scroll reveal, hover preview | Long intro, scroll hijacking, excessive marquee |
| Long landing | Sticky nav, scroll reveal, scroll progress, sticky CTA, count-up, anchor TOC | Full-page scroll, too much parallax |
| Data story / report | Scrollytelling, chapter indicator, sticky chart, scroll trigger, count-up, split screen | Scroll hijacking, heavy video scrubbing |
| Product detail / e-commerce | Sticky add-to-cart, carousel, magnifier, filter drawer, hover preview, bottom action bar | Auto-fast carousel, hover-only actions |
| Admin / tool | Sidebar, command palette, tabs, stepper, skeleton, virtual list, toast | Heavy narrative motion, marquee |
| Mobile app / mobile web | Bottom sheet, drawer, pull-to-refresh, load more, swipe, safe area | Hover dependency, heavy parallax, long-press-only entry |
| Portfolio / gallery | Horizontal scroll, masonry, lightbox, hover reveal, shared-element transition, scroll reveal | Infinite scroll without position memory, excessive 3D |
| Docs / help center | Sticky nav, anchor TOC highlight, sticky sidebar, accordion, search suggestions | Full-page scroll, autoplay video |

## Risk red lines

- **High risk, usually refuse:** scroll hijacking, scroll-driven video scrubbing, image-sequence
  scrubbing, heavy WebGL/canvas, long intro animation, autoplay marquee/carousel with no pause.
- **Must provide an alternative:** horizontal scroll needs buttons/pagination; hover menus need
  click and keyboard; video storytelling needs static text/images; animated content must be
  directly readable.
- **Must downgrade:** mobile simplifies parallax/3D/masks; `prefers-reduced-motion` disables
  non-essential motion; low-power devices get fewer animated layers.
- **Must stay accessible:** keyboard focus, contrast, pause controls, touch targets, errors not
  by colour alone, layer focus management.
- **Never stack heavy patterns:** parallax + scroll zoom + mask + video scrub + marquee on one
  screen is a performance and usability failure, not a premium effect.

## Audit worksheet (copy into the design artifact)

- [ ] Pattern inventory with locations and whether each is proposed or already shipped.
- [ ] Risk level per pattern; the high-risk list is empty or justified.
- [ ] One heavy scroll/narrative pattern per screen at most.
- [ ] Fallback named for every heavy pattern.
- [ ] Reduced-motion variant named for every motion.
- [ ] Keyboard and touch path named for every interactive pattern.
- [ ] No pattern stacking; the page reads linearly without motion.
- [ ] Page-type fit checked against the table above.
