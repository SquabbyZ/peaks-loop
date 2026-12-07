/**
 * Tier assignment for the memory-rotation service.
 *
 * Tier assignment (first match wins):
 *   1. explicit `metadata.tier: A|B|C|D` (or top-level `tier:`) — wins.
 *   2. file already under `archived/`                        → D
 *   3. pinned in `MEMORY.md` (the policy's authoritative
 *      tier reference)                                       → B
 *   4. kind in {rule, convention, project-rule}              → A
 *   5. kind in {decision, reference, feedback, module,
 *               bug, investigation, technical-pattern}       → B
 *   6. everything else (retrospective-shaped, incl. no kind) → C
 */
import type { ProjectMemoryKind } from './project-memory-service/types.js';

export type MemoryRotationTier = 'A' | 'B' | 'C' | 'D';

/** Tier A — operational contracts. Never selected for rotation. */
const TIER_A_KINDS: ReadonlySet<ProjectMemoryKind> = new Set<ProjectMemoryKind>([
  'rule',
  'convention',
  'project-rule'
]);

/** Tier B — descriptive governance. Never selected for rotation. */
const TIER_B_KINDS: ReadonlySet<ProjectMemoryKind> = new Set<ProjectMemoryKind>([
  'decision',
  'reference',
  'feedback',
  'module',
  'bug',
  'investigation',
  'technical-pattern'
]);

const EXPLICIT_TIERS: ReadonlySet<string> = new Set(['A', 'B', 'C', 'D']);

function isTier(value: string): value is MemoryRotationTier {
  return EXPLICIT_TIERS.has(value);
}

/**
 * Read an explicit tier from raw frontmatter. Accepts nested
 * `metadata.tier:` and top-level `tier:`; first valid value wins.
 */
export function readExplicitTier(frontmatter: string): MemoryRotationTier | null {
  let inMetadata = false;
  for (const rawLine of frontmatter.split('\n')) {
    const indented = /^\s/.test(rawLine);
    const line = rawLine.trim();
    if (!indented) inMetadata = line === 'metadata:';
    if (!line.startsWith('tier:')) continue;
    if (indented && !inMetadata) continue; // nested tier must sit under `metadata:`
    const value = line.slice('tier:'.length).trim().toUpperCase();
    if (isTier(value)) return value;
  }
  return null;
}

export interface TierDecision {
  tier: MemoryRotationTier;
  reason: string;
}

export function resolveTier(input: {
  explicitTier: MemoryRotationTier | null;
  underArchived: boolean;
  pinned: boolean;
  kind: ProjectMemoryKind | null;
}): TierDecision {
  if (input.explicitTier !== null) {
    return { tier: input.explicitTier, reason: `explicit metadata.tier: ${input.explicitTier}` };
  }
  if (input.underArchived) {
    return { tier: 'D', reason: 'already under archived/' };
  }
  // Pinning is the policy's authoritative tier reference (§2), so it wins
  // over the kind heuristic. Pinned files are tier B — never selected.
  if (input.pinned) {
    return { tier: 'B', reason: 'pinned in MEMORY.md index' };
  }
  if (input.kind !== null && TIER_A_KINDS.has(input.kind)) {
    return { tier: 'A', reason: `kind '${input.kind}' is an operational contract` };
  }
  if (input.kind !== null && TIER_B_KINDS.has(input.kind)) {
    return { tier: 'B', reason: `kind '${input.kind}' is descriptive governance` };
  }
  if (input.kind !== null) {
    return { tier: 'C', reason: `kind '${input.kind}' is retrospective-shaped` };
  }
  return { tier: 'C', reason: 'no resolvable kind; treated as retrospective (C)' };
}
