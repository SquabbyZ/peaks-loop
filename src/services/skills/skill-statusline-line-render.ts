/**
 * Pure formatting layer for the Peaks status line: takes the read-only status
 * model and produces the single line Claude Code paints at the bottom of the
 * terminal. Kept separate from the reader so formatting can be tested without
 * touching the filesystem.
 *
 * Capability-aware rendering keeps the glyph palettes in one place; switching to
 * a concrete string is a one-table change.
 */

import { basename } from 'node:path';

import type {
  StatusLineActiveLeaf,
  StatusLineModel,
  StatusLinePresence,
  TwentyFourHourOverlay
} from './skill-statusline-service.js';
import {
  DEFAULT_CAPABILITY,
  brandRun,
  brandText,
  isAttentionGate,
  paletteFor,
  renderActiveDot,
  type StatusLineCapability,
  type StatusPalette
} from './statusline-palette.js';
import { computeRootSuffix } from './skill-statusline-sid-suffix.js';
import { formatHumanAge } from './skill-statusline-age.js';
import { renderCompact } from './skill-statusline-compact-render.js';
import { applyMarquee } from './skill-statusline-ansi.js';
import { isNoColor } from './skill-statusline-capability.js';

export interface StatusLineRenderOptions {
  readonly capability: StatusLineCapability;
}

function rootLabel(projectRoot: string | null): string {
  if (!projectRoot) return '';
  return basename(projectRoot);
}

/**
 * The active-state overlay suffix appended after the base-mode token. Returns
 * `''` when the overlay is `null`. The `[24h-...]` prefix is a deliberate marker
 * so the user can distinguish a 24h-mode substate from a base-mode token.
 */
export function format24hSuffix(
  overlay: TwentyFourHourOverlay | null,
  palette: StatusPalette,
  capability: StatusLineCapability,
  noColor: boolean
): string {
  if (!overlay) return '';
  const label = `[24h-${overlay.state.toLowerCase()}]`;
  return `${palette.inlineSeparator}${brandRun(label, noColor, capability)}`;
}

interface ActiveRenderInput {
  readonly presence: StatusLinePresence | null;
  readonly palette: StatusPalette;
  readonly nowMs: number;
  readonly capability: StatusLineCapability;
  readonly noColor: boolean;
  readonly activeLeaf: StatusLineActiveLeaf | null;
  readonly twentyFourHourState: TwentyFourHourOverlay | null;
}

/**
 * Build the "middle" of the status line for the active state. When the model
 * carries an `activeLeaf` (an in-flight bee dispatch under the orchestrator), the
 * line surfaces the leaf role alongside the orchestrator skill:
 *
 *   - activeLeaf === null            → `${skill}`
 *   - activeLeaf.pendingCount === 1  → `${leaf} | ${skill}`
 *   - activeLeaf.pendingCount > 1    → `${leaf} (+${N-1}) | ${skill}`
 */
function renderActive(input: ActiveRenderInput): string {
  const { presence, palette, nowMs, capability, noColor, activeLeaf, twentyFourHourState } = input;
  if (!presence) {
    return `${palette.idle} ${palette.idleLabel}`;
  }
  const suffix = format24hSuffix(twentyFourHourState, palette, capability, noColor);
  const attentionLabel = isAttentionGate(presence.gate);
  if (attentionLabel !== null) {
    // Attention gate — surface the warning glyph + human-readable label.
    return `${palette.warning} ${brandRun(presence.skill, noColor, capability)}${palette.inlineSeparator}${brandRun(attentionLabel, noColor, capability)}${suffix}`;
  }
  const skill = presence.skill;
  const dot = renderActiveDot(capability, nowMs, noColor);
  const modeToken =
    typeof presence.mode === 'string' && presence.mode.length > 0
      ? brandRun(` [${presence.mode}]`, noColor, capability)
      : '';
  // Dual-skill layout: leaf role (in-flight bee) + orchestrator skill.
  if (activeLeaf !== null) {
    const leaf = brandRun(activeLeaf.role, noColor, capability);
    const tail =
      activeLeaf.pendingCount > 1
        ? ` ${brandRun(`(+${activeLeaf.pendingCount - 1})`, noColor, capability)}`
        : '';
    const sep = brandRun(' | ', noColor, capability);
    return `${dot} ${leaf}${tail}${sep}${brandRun(skill, noColor, capability)}${modeToken}${suffix}`;
  }
  return `${dot} ${brandRun(skill, noColor, capability)}${modeToken}${suffix}`;
}

interface StaleRenderInput {
  readonly presence: StatusLinePresence | null;
  readonly ageMs: number | null;
  readonly palette: StatusPalette;
  readonly capability: StatusLineCapability;
  readonly noColor: boolean;
}

function renderStale(input: StaleRenderInput): string {
  const { presence, ageMs, palette, capability, noColor } = input;
  // The line still emits the recorded skill name, but uses `palette.idleStale`
  // and a neutral `(previous session · <human age>)` suffix. ASCII capability
  // replaces the `·` middle dot with `-` so the shape holds across encodings.
  const skill = presence?.skill ?? 'unknown';
  const age = formatHumanAge(ageMs);
  const sep = capability === 'ascii' ? '-' : '·';
  const label = age ? `(previous session ${sep} ${age})` : '(previous session)';
  const ageSuffix = `${palette.inlineSeparator}${brandRun(label, noColor, capability)}`;
  return `${palette.idleStale} ${brandRun(skill, noColor, capability)}${ageSuffix}`;
}

function renderInvalid(palette: StatusPalette): string {
  return `${palette.warning} ${palette.invalidMessage}`;
}

function renderIdle(palette: StatusPalette): string {
  return `${palette.idle} ${palette.idleLabel}`;
}

interface BaseStateInput {
  readonly model: StatusLineModel;
  readonly palette: StatusPalette;
  readonly nowMs: number;
  readonly capability: StatusLineCapability;
  readonly noColor: boolean;
}

function renderStateBase(input: BaseStateInput): string {
  switch (input.model.state) {
    case 'active':
      return renderActive({
        presence: input.model.presence,
        palette: input.palette,
        nowMs: input.nowMs,
        capability: input.capability,
        noColor: input.noColor,
        activeLeaf: input.model.activeLeaf,
        twentyFourHourState: input.model.twentyFourHourState
      });
    case 'stale':
      return renderStale({
        presence: input.model.presence,
        ageMs: input.model.ageMs,
        palette: input.palette,
        capability: input.capability,
        noColor: input.noColor
      });
    case 'invalid-presence':
      return renderInvalid(input.palette);
    case 'idle':
    default:
      return renderIdle(input.palette);
  }
}

/**
 * Render the status line. Pure — no I/O, no side effects.
 *
 * Compact-state precedence: when `model.compact.kind !== 'none'` the compact bar
 * replaces the active/idle/stale content, except `armed`, which is appended so
 * the active skill stays visible. The full line is wrapped by `applyMarquee`.
 * Idle suppression: the marquee is OFF when `model.state === 'idle'` and no
 * compact state is active.
 */
export function renderStatusLine(
  model: StatusLineModel,
  options?: StatusLineRenderOptions,
  env?: NodeJS.ProcessEnv
): string {
  const capability: StatusLineCapability = options?.capability ?? DEFAULT_CAPABILITY;
  const noColor = env !== undefined ? isNoColor(env) : false;
  const palette = paletteFor(capability, noColor);
  const root = rootLabel(model.projectRoot);
  const rootSuffix = computeRootSuffix(model, root, palette);
  const brand = brandText(capability, noColor);
  // A single wall-clock read at the start of render keeps the output
  // deterministic for a given invocation.
  const nowMs = Date.now();

  const compactSegment = renderCompact(model.compact, palette);

  let line: string;
  const hasCompact = compactSegment.length > 0;
  // `armed` holds for the whole band between the auto-fire ratio and the red
  // line, so it is appended to the normal line instead of REPLACING the skill
  // token. Every other (genuinely in-flight) stage keeps replacing it.
  const armedOnly = model.compact.kind === 'armed';
  if (hasCompact && !armedOnly) {
    line = `${brand} ${compactSegment}${rootSuffix}`;
  } else {
    const base = renderStateBase({ model, palette, nowMs, capability, noColor });
    const armedSuffix = armedOnly ? `${palette.inlineSeparator}${compactSegment}` : '';
    line = `${brand} ${base}${armedSuffix}${rootSuffix}`;
  }

  const shouldMarquee = !noColor && (hasCompact || model.state !== 'idle');
  return shouldMarquee ? applyMarquee(line, nowMs, capability) : line;
}
