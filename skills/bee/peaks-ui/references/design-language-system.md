# Design language system — the four dimensions and the token layers

This is the shared token method for `peaks-ui`, `peaks-design` and `peaks-race-design`. It
condenses a widely used industry pattern (Apple HIG, Material 3, Ant Design, HarmonyOS) so a
page cannot be written with "whatever colour looks fine today". Numbers are defaults, not a
religion: a project contract overrides them and the override is recorded.

## Colour

- **Brand ≤ 3** (primary + secondary + accent). Everything else is semantic or neutral.
- **Semantic 4**: success / error / warning / info, each with a main, a tinted background and a
  text-on-tint value.
- **Neutral 8–12 steps** with a named use per step (title, body, placeholder, border, page
  background, card background).
- Every value is a **token reference**, never a raw hex in a component.
- Light and dark both get a value; text-on-background contrast ≥ 4.5:1 (3:1 for large text).

## Type

- **≤ 8 size steps**, named (caption → display), covering the whole product.
- **Four weights**: 400 / 500 / 600 / 700. No `font-black`.
- Line height is a **ratio** (1.2–1.4 headings, 1.5–1.8 body), not a fixed pixel.
- System fonts first (PingFang SC / Microsoft YaHei / Segoe UI / Roboto / system-ui); a custom
  face only when brand requires it.
- Body ≥ 14px, and no 12px body text.

## Radius

- **≤ 6 steps including full** (0 / 2 / 4 / 8 / 12 / full are a common set).
- One radius per component class: all cards share one, all inputs share one.
- Nested containers: outer radius ≥ inner radius.
- Larger components take larger radii; radius is a token, not a number typed per file.

## Elevation (shadow)

- **≤ 5 levels**, each bound to a component class (none / list & toolbar / hover & floating
  card / popover & menu / modal / full-screen overlay).
- Opacity ≤ 18%; the higher the element, the larger blur and offset.
- Dark mode cannot rely on shadow: use a 1px border or a surface-tint brightness step, and if a
  shadow remains, cut its opacity to roughly 30% of the light-mode value.

## Token layers (the part that makes it enforceable)

1. **Raw / primitive** — `blue-500`, `radius-8`, `shadow-2` (values only, component-agnostic).
2. **Semantic** — `color-primary → blue-500`, `radius-card → radius-8`, `shadow-overlay →
   shadow-2` (purpose, decoupled from components).
3. **Component** — `button-bg → color-primary`, `card-radius → radius-card`, `modal-shadow →
   shadow-overlay` (bound to a component).

A page may reference layer 2 or 3 only; layer 1 in a component is a review finding. The mapping
from a prototype becomes: prototype value → layer 1 → layer 2 → component token, and the
fidelity loop checks token coverage, not just pixels.

## Quick audit before a direction

List the values the page actually uses for colour, type, radius and shadow; group them; the
off-ladder values are the work. Do this before proposing a direction — a new direction built on
wild values just moves the mess.
