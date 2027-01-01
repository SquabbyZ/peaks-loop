/**
 * Evidence input parsing and the PRD handoff body/frontmatter builder.
 * Re-exported by `evidence-generator.ts` for the two public parsers.
 */

import { serializeHandoffFrontmatter } from '../prd/handoff-frontmatter.js';
import { handoffRelativePath, sha256OfBody } from '../prd/handoff-service.js';
import type { GateEvidence, HandoffFrontmatter } from '../prd/handoff-types.js';
import { filesMd, lineCountsMd } from './evidence-body-builders.js';

/** Comma/space tolerant `--files` splitter. */
export function parseFiles(raw: string): string[] {
  return raw
    .split(',')
    .map((f) => f.trim())
    .filter((f) => f.length > 0);
}

/**
 * Parse `--line-counts "f=n;g=m"`. Accepts both `;` and `,` separators so
 * the reference prototype's comma form and the task's semicolon form both
 * work. `key=value` pairs without `=` are ignored (mirrors the prototype).
 */
export function parseLineCounts(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of raw.split(/[;,]/)) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (key.length > 0) out[key] = value;
  }
  return out;
}

/**
 * Build the `prd/handoff-<rid>.md` frontmatter + body. The frontmatter comes
 * from the one canonical serializer and `handoffHash === sha256(body)`, the
 * same pairing the other handoff producers use.
 */
export function buildHandoff(
  rid: string,
  sid: string,
  input: {
    title: string;
    files: string[];
    lineCounts: Record<string, string>;
    gateEvidence: GateEvidence | undefined;
  }
): { content: string; hash: string } {
  const { title, files, lineCounts, gateEvidence } = input;
  const body = `# PRD Handoff — ${rid}

${title}. Mechanical verbatim module split; behavior-preserving.

Changed files:
${filesMd(files)}

Line counts:
${lineCountsMd(lineCounts)}
`;
  const handoffHash = sha256OfBody(body);
  const frontmatter: HandoffFrontmatter = {
    requestId: rid,
    sessionId: sid,
    schemaVersion: '2',
    handoffHash,
    writtenAt: new Date().toISOString(),
    goals: [],
    acceptanceCriteria: [],
    preservedBehavior: [],
    handoffPath: handoffRelativePath(sid, rid),
    ...(gateEvidence === undefined ? {} : { gateEvidence })
  };
  return { content: `${serializeHandoffFrontmatter(frontmatter)}${body}`, hash: handoffHash };
}
