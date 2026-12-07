/**
 * The not-to-promote declaration: a bounded way for a feedback memory to say it
 * prescribes no enforcement action.
 *
 * The declaration is a closed vocabulary plus a required reason, and each code
 * binds to a predicate over the memory's own frontmatter. The gate recomputes
 * that predicate; the declaration may only RESTATE what the memory already
 * says, never introduce a new fact. A malformed declaration is a FAILURE, not a
 * skip.
 */

import { existsSync, readFileSync } from 'node:fs';

const FRONTMATTER_OPEN = '---\n';
const FRONTMATTER_CLOSE = '\n---\n';

export const NOT_TO_PROMOTE_CODES = ['non-actionable', 'closed-slice-note'] as const;

export type NotToPromoteCode = (typeof NOT_TO_PROMOTE_CODES)[number];

/**
 * What each code's predicate requires the memory to already say. The gate does
 * not and cannot verify that "prescribes no action" is TRUE; it verifies that
 * the declaration agrees with a claim the memory makes on its own.
 */
const NOT_TO_PROMOTE_CORROBORATION: Record<NotToPromoteCode, string> = {
  'non-actionable': 'frontmatter `scope:` containing `non-actionable`, or `nonActionable: true`',
  'closed-slice-note':
    'frontmatter `sourceArtifact:` or `source:` naming the slice it was derived from'
};

export type NotToPromoteRead =
  | { kind: 'none' }
  | { kind: 'valid'; code: NotToPromoteCode; reason: string }
  | { kind: 'invalid'; reason: string };

/**
 * Detect a closed feedback memory by reading its raw frontmatter and checking
 * for a non-empty `closedAt:` field. The check is intentionally narrow
 * (top-level `closedAt:` only, not `metadata.closedAt`) because that is the
 * documented convention.
 *
 * Returns `false` when the file is unreadable or has no frontmatter, so such
 * files fall through to the normal unpromoted scan.
 */
export function isClosedMemory(filePath: string): boolean {
  if (!existsSync(filePath)) return false;
  let raw: string;
  try {
    raw = readFileSync(filePath, 'utf8');
  } catch {
    return false;
  }
  const normalized = raw.replace(/\r\n/g, '\n');
  if (!normalized.startsWith(FRONTMATTER_OPEN)) return false;
  const endIndex = normalized.indexOf(FRONTMATTER_CLOSE, FRONTMATTER_OPEN.length);
  if (endIndex < 0) return false;
  const frontmatter = normalized.slice(FRONTMATTER_OPEN.length, endIndex);
  for (const rawLine of frontmatter.split('\n')) {
    const line = rawLine.trim();
    if (line.startsWith('closedAt:')) {
      const value = line.slice('closedAt:'.length).trim();
      if (value.length > 0 && value !== '""' && value !== "''") return true;
    }
  }
  return false;
}

/** Raw frontmatter text of a memory, or `null` when absent/unreadable. */
function readFrontmatter(filePath: string): string | null {
  if (!existsSync(filePath)) return null;
  let raw: string;
  try {
    raw = readFileSync(filePath, 'utf8');
  } catch {
    // TODO(g2): unreadable frontmatter is treated as absent — grace: 1 minor release (v2.14.0)
    return null;
  }
  const normalized = raw.replace(/\r\n/g, '\n');
  if (!normalized.startsWith(FRONTMATTER_OPEN)) return null;
  const endIndex = normalized.indexOf(FRONTMATTER_CLOSE, FRONTMATTER_OPEN.length);
  if (endIndex < 0) return null;
  return normalized.slice(FRONTMATTER_OPEN.length, endIndex);
}

/** Flat `key: value` lookup over frontmatter text; `null` when unset or empty. */
function frontmatterValue(frontmatter: string, key: string): string | null {
  for (const rawLine of frontmatter.split('\n')) {
    const line = rawLine.trim();
    if (!line.startsWith(`${key}:`)) continue;
    const value = line.slice(key.length + 1).trim();
    if (value.length === 0 || value === '""' || value === "''") return null;
    return value;
  }
  return null;
}

/** Does the memory's own frontmatter already say what `code` claims? */
function corroborates(code: NotToPromoteCode, frontmatter: string): boolean {
  if (code === 'non-actionable') {
    const scope = frontmatterValue(frontmatter, 'scope');
    if (scope !== null && scope.includes('non-actionable')) return true;
    return frontmatterValue(frontmatter, 'nonActionable') === 'true';
  }
  return (
    frontmatterValue(frontmatter, 'sourceArtifact') !== null ||
    frontmatterValue(frontmatter, 'source') !== null
  );
}

/**
 * Read the memory's not-to-promote declaration. `invalid` is returned rather than
 * `none` when the fields are present but unusable, so the gate fails with a
 * reason instead of quietly treating a malformed declaration as "no
 * declaration".
 */
export function readNotToPromote(filePath: string): NotToPromoteRead {
  const frontmatter = readFrontmatter(filePath);
  if (frontmatter === null) return { kind: 'none' };
  const code = frontmatterValue(frontmatter, 'notToPromote');
  const reason = frontmatterValue(frontmatter, 'notToPromoteReason');
  if (code === null && reason === null) return { kind: 'none' };
  if (code === null) {
    return {
      kind: 'invalid',
      reason: '`notToPromoteReason` is set but the `notToPromote` code is missing'
    };
  }
  if (!(NOT_TO_PROMOTE_CODES as readonly string[]).includes(code)) {
    return {
      kind: 'invalid',
      reason: `\`notToPromote: ${code}\` is not a recognised code (expected ${NOT_TO_PROMOTE_CODES.join(' | ')})`
    };
  }
  if (reason === null) {
    return {
      kind: 'invalid',
      reason: `\`notToPromote: ${code}\` has no \`notToPromoteReason\` — an exemption must state its own reason`
    };
  }
  const typedCode = code as NotToPromoteCode;
  if (!corroborates(typedCode, frontmatter)) {
    return {
      kind: 'invalid',
      reason: `\`notToPromote: ${typedCode}\` is not corroborated by the memory's own frontmatter (needs ${NOT_TO_PROMOTE_CORROBORATION[typedCode]})`
    };
  }
  return { kind: 'valid', code: typedCode, reason };
}
