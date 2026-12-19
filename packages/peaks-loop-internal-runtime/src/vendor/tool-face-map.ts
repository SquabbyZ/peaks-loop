/**
 * Vendor-side translation of canonical tool-face tokens. This module lives in
 * the adapter layer only; runtime dispatch passes canonical tokens and never
 * spells a vendor flag itself.
 */

/** Canonical token -> Claude Code tool names. */
const CANONICAL_TO_CLAUDE: Readonly<Record<string, readonly string[]>> = {
  read: ['Read'],
  write: ['Write'],
  edit: ['Edit', 'MultiEdit'],
  shell: ['Bash'],
  search: ['Glob', 'Grep'],
  web: ['WebFetch', 'WebSearch'],
  task: ['Task'],
  skill: ['Skill']
};

/** Every Claude tool name the map knows; used to derive the disallowed set. */
export const KNOWN_CLAUDE_TOOLS: readonly string[] = [
  'Read',
  'Write',
  'Edit',
  'MultiEdit',
  'Bash',
  'Glob',
  'Grep',
  'WebFetch',
  'WebSearch',
  'Task',
  'Skill'
];

function dedupe(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    if (seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}

const CANONICAL_TOKENS: ReadonlySet<string> = new Set(Object.keys(CANONICAL_TO_CLAUDE));

/** Map canonical allowed tokens to Claude's `--allowedTools` / `--disallowedTools` args. */
export function claudeToolFaceArgs(toolFace: readonly string[]): string[] {
  const allowed: string[] = [];
  for (const token of toolFace) {
    const key = token.trim().toLowerCase();
    if (!CANONICAL_TOKENS.has(key)) continue;
    const mapped = CANONICAL_TO_CLAUDE[key];
    if (mapped !== undefined) allowed.push(...mapped);
  }
  const uniqueAllowed = dedupe(allowed);
  const allowedSet = new Set(uniqueAllowed);
  const disallowed = KNOWN_CLAUDE_TOOLS.filter((tool) => !allowedSet.has(tool));
  return ['--allowedTools', uniqueAllowed.join(','), '--disallowedTools', disallowed.join(',')];
}

const WRITE_CAPABLE_TOKENS: ReadonlySet<string> = new Set(['write', 'edit', 'shell', 'task']);

/**
 * Codex CLI has no per-tool allowlist or step cap; the closest translation is
 * its sandbox mode. Fine-grained tool/step bounds remain enforced by the
 * peaks-loop lifecycle and the hook refusal point.
 */
export function codexSandboxMode(toolFace: readonly string[]): 'read-only' | 'workspace-write' {
  const hasWrite = toolFace.some((token) => WRITE_CAPABLE_TOKENS.has(token.trim().toLowerCase()));
  return hasWrite ? 'workspace-write' : 'read-only';
}
