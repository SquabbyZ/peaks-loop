/**
 * `src/services/autonomous-swarm/autonomous-swarm-capability.ts`
 *
 * Reads the workspace's access-repo and MCP-server docs (Markdown bullet lists)
 * into metadata-only capability entries. Split out of
 * `autonomous-swarm-service.ts` in the size-debt batch: the 50-entry cap, the
 * source order, the `TRUNCATED` warning and every entry field are unchanged.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { CapabilityEntry, CapabilityReuseResult } from './autonomous-swarm-types.js';

const MAX_CAPABILITY_ENTRIES = 50;

type CapabilityDocSource = {
  source: string;
  trustLevel: CapabilityEntry['trustLevel'];
};

const CAPABILITY_DOC_SOURCES: ReadonlyArray<CapabilityDocSource> = [
  { source: 'accessRepo.md', trustLevel: 'internal' },
  { source: 'mcpServer.md', trustLevel: 'external' }
];

function parseCapabilityLine(line: string, file: CapabilityDocSource): CapabilityEntry | null {
  const match = line.match(/^\s*[-*]\s+([A-Za-z0-9._-]+)\s*:\s*(.+?)\s*$/);
  if (!match) return null;
  const name = match[1];
  const purpose = match[2];
  if (!name || !purpose) return null;
  return {
    source: file.source,
    purpose,
    trustLevel: file.trustLevel,
    activation: `metadata-only — read from ${file.source}, never invoked`,
    risk: file.source === 'mcpServer.md' ? 'external' : 'internal'
  };
}

type DocRead = { readonly ok: true; readonly raw: string } | { readonly ok: false };

function readCapabilityDoc(docsDir: string, file: CapabilityDocSource): DocRead {
  const fullPath = join(docsDir, file.source);
  if (!existsSync(fullPath)) return { ok: false };
  try {
    return { ok: true, raw: readFileSync(fullPath, 'utf8') };
  } catch {
    // A read failure is treated as an absent doc, matching the prior
    // `continue` on the file loop.
    return { ok: false };
  }
}

function collectCapabilityEntries(
  entries: CapabilityEntry[],
  raw: string,
  file: CapabilityDocSource
): void {
  // Match markdown bullets of the form `- name: purpose` or `* name: purpose`.
  for (const line of raw.split(/\r?\n/)) {
    if (entries.length >= MAX_CAPABILITY_ENTRIES) return;
    const entry = parseCapabilityLine(line, file);
    if (entry !== null) entries.push(entry);
  }
}

export function planCapabilityReuse(input: { workspaceRoot: string }): CapabilityReuseResult {
  const docsDir = join(input.workspaceRoot, 'docs');
  const warnings: string[] = [];
  const entries: CapabilityEntry[] = [];

  if (!existsSync(docsDir)) {
    return { entries, truncated: false, warnings };
  }

  for (const file of CAPABILITY_DOC_SOURCES) {
    const doc = readCapabilityDoc(docsDir, file);
    if (!doc.ok) continue;
    collectCapabilityEntries(entries, doc.raw, file);
  }

  const truncated = entries.length >= MAX_CAPABILITY_ENTRIES;
  if (truncated) {
    warnings.push('TRUNCATED');
  }

  return { entries, truncated, warnings };
}
