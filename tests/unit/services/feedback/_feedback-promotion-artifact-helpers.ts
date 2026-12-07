// tests/unit/services/feedback/_feedback-promotion-artifact-helpers.ts
//
// Shared fixtures for the feedback-promotion-artifact unit tests, split out of
// feedback-promotion-artifact.test.ts (5.0.8). Every fixture is moved verbatim.

import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sopIdForFeedback } from '~/src/services/feedback/feedback-promotion-service';

export const MEMORY_DIR = join('.peaks', 'memory');

export function project(prefix: string): string {
  return mkdtempSync(join(tmpdir(), `peaks-${prefix}-`));
}

/** A feedback memory whose body claims `layer` via the HTML comment marker. */
export function writeMemory(root: string, name: string, layer?: 'A' | 'B' | 'C'): string {
  mkdirSync(join(root, MEMORY_DIR), { recursive: true });
  const marker = layer === undefined ? '' : `<!-- peaks-feedback-promoted: layer=${layer} -->\n\n`;
  const path = join(root, MEMORY_DIR, `${name}.md`);
  writeFileSync(
    path,
    `---\nname: ${name}\ndescription: fixture rule\nmetadata:\n  type: feedback\n---\n${marker}Rule body.\n`,
    'utf8'
  );
  return path;
}

/** The layer-A artifact, written by hand — used to isolate "artifact present". */
export function writeLayerAArtifact(root: string, name: string): void {
  const id = sopIdForFeedback(name);
  const dir = join(root, '.peaks', 'sops', id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'sop.json'),
    JSON.stringify({ id, name, phases: ['apply'], gates: [] }, null, 2),
    'utf8'
  );
  writeFileSync(
    join(root, '.peaks', 'sops', 'registry.json'),
    JSON.stringify(
      { version: 1, sops: [{ id, path: `sops/${id}/sop.json`, gates: [] }], gateCount: 0 },
      null,
      2
    ),
    'utf8'
  );
}

/**
 * A memory with arbitrary extra frontmatter and/or a not-to-promote declaration.
 * `extraFrontmatter` lines are emitted verbatim so a case can choose the indent
 * (top-level vs under `metadata:`).
 */
export function writeDeclaredMemory(
  root: string,
  name: string,
  opts: {
    extraFrontmatter?: string[];
    declaration?: { code: string; reason?: string | null };
    layer?: 'A' | 'B' | 'C';
  } = {}
): string {
  mkdirSync(join(root, MEMORY_DIR), { recursive: true });
  const marker =
    opts.layer === undefined ? '' : `<!-- peaks-feedback-promoted: layer=${opts.layer} -->\n\n`;
  const lines = [
    '---',
    `name: ${name}`,
    'description: fixture rule',
    'metadata:',
    '  type: feedback',
    ...(opts.extraFrontmatter ?? []),
    ...(opts.declaration === undefined
      ? []
      : [
          `notToPromote: ${opts.declaration.code}`,
          ...(opts.declaration.reason === null || opts.declaration.reason === undefined
            ? []
            : [`notToPromoteReason: "${opts.declaration.reason}"`])
        ]),
    '---'
  ];
  const path = join(root, MEMORY_DIR, `${name}.md`);
  writeFileSync(path, `${lines.join('\n')}\n${marker}Rule body.\n`, 'utf8');
  return path;
}
