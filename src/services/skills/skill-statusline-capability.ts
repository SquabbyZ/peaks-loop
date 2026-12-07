/**
 * Capability-tier resolution and the NO_COLOR signal for the status line.
 *
 * Resolution order (highest priority first):
 *   1. `forced` argument (test seam only)
 *   2. `PEAKS_STATUSLINE_ASCII` set → `ascii` (adapter-internal override)
 *   3. `isTTY === true` → `ansi-unicode`
 *   4. otherwise → `unicode`
 *
 * `PEAKS_STATUSLINE_ASCII` is an adapter-internal env var, not a user-facing CLI
 * flag: it exists so an adapter can drop to the ASCII palette when its consumer
 * cannot render UTF-8.
 */

import type { StatusLineCapability } from './statusline-palette.js';

export function resolveStatusLineCapability(input: {
  readonly env: NodeJS.ProcessEnv;
  readonly isTTY: boolean;
  readonly forced?: StatusLineCapability;
}): StatusLineCapability {
  if (input.forced !== undefined) {
    return input.forced;
  }
  const asciiFlag = input.env['PEAKS_STATUSLINE_ASCII'];
  if (
    typeof asciiFlag === 'string' &&
    (asciiFlag === '1' || asciiFlag === 'true' || asciiFlag === 'yes')
  ) {
    return 'ascii';
  }
  // NO_COLOR is honoured at render time; capability stays unicode so the UTF-8
  // glyphs survive — only the brand SGR is suppressed.
  return input.isTTY ? 'ansi-unicode' : 'unicode';
}

/**
 * NO_COLOR is the cross-industry signal that no ANSI escape sequences should be
 * emitted. The unicode tiers honour it by stripping every brand SGR while keeping
 * the UTF-8 glyphs.
 */
export function isNoColor(env: NodeJS.ProcessEnv): boolean {
  const v = env['NO_COLOR'];
  return typeof v === 'string' && v.length > 0 && v !== '0' && v.toLowerCase() !== 'false';
}

export function isNoColorEnv(env: NodeJS.ProcessEnv): boolean {
  return isNoColor(env);
}
