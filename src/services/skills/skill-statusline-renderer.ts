/**
 * Pure formatting entry point for the Peaks status line.
 *
 * The implementation lives in cohesive sibling modules so each file stays under
 * the raw-line cap: age formatting in `skill-statusline-age.ts`, capability and
 * NO_COLOR resolution in `skill-statusline-capability.ts`, ANSI / marquee
 * primitives in `skill-statusline-ansi.ts`, the compact segment in
 * `skill-statusline-compact-render.ts`, and the line layout in
 * `skill-statusline-line-render.ts`. Every public name is re-exported here so
 * existing importers keep their path.
 */

import { computeRootSuffix as computeRootSuffixImpl } from './skill-statusline-sid-suffix.js';

export { formatShortSid } from './skill-statusline-sid-suffix.js';
export const computeRootSuffix = computeRootSuffixImpl;
export type { StatusLineCapability } from './statusline-palette.js';

export type { StatusLineRenderOptions } from './skill-statusline-line-render.js';
export { format24hSuffix, renderStatusLine } from './skill-statusline-line-render.js';
export { formatHumanAge } from './skill-statusline-age.js';
export { isNoColorEnv, resolveStatusLineCapability } from './skill-statusline-capability.js';
export {
  applyMarquee,
  applyMarqueeHighlight,
  tokenizeAnsi,
  visibleCharWidth
} from './skill-statusline-ansi.js';
