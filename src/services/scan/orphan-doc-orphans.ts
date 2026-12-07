// src/services/scan/orphan-doc-orphans.ts
//
// The doc-endpoint phase: a tech-doc declares `peaks <sub>` that the codebase
// does not implement. Reported only in `all` scope or strict mode, because a
// working-tree diff cannot say whether the doc line predates the change.

import { PARENT_COMMANDS } from './orphan-scan-config.js';
import { extractTechDocEndpoints } from './orphan-symbols.js';
import type { DocEndpointOrphan, OrphanScope } from './orphan-types.js';
import type { DeclaredCommands } from './orphan-cli-orphans.js';

function endpointOrphansFor(
  endpoint: string,
  declaredCommands: DeclaredCommands,
  scope: OrphanScope,
  strict: boolean
): DocEndpointOrphan[] {
  if (!endpoint.startsWith('peaks ')) return [];
  const sub = endpoint.split(/\s+/)[1] ?? '';
  if (!sub) return [];
  if (declaredCommands.has(sub) || PARENT_COMMANDS.has(sub)) return [];
  if (scope !== 'all' && !strict) return [];
  return [{ endpoint, declaredIn: 'tech-doc' }];
}

export function findDocEndpointOrphans(input: {
  readonly files: string[];
  readonly fileContents: Map<string, string>;
  readonly declaredCommands: DeclaredCommands;
  readonly scope: OrphanScope;
  readonly strict: boolean;
}): DocEndpointOrphan[] {
  const techDocFiles = input.files.filter(
    (file) => file.startsWith('skills/') && file.endsWith('.md')
  );
  const endpoints = new Set<string>();
  for (const rel of techDocFiles) {
    const content = input.fileContents.get(rel);
    if (!content) continue;
    for (const endpoint of extractTechDocEndpoints(content)) endpoints.add(endpoint);
  }
  return [...endpoints].flatMap((endpoint) =>
    endpointOrphansFor(endpoint, input.declaredCommands, input.scope, input.strict)
  );
}
