/**
 * Reading stored tool evidence and deciding whether it is still current.
 *
 * Evidence records the tool id and version at run time. A later run with a
 * different version must treat the old document as stale, never as a pass.
 */

import { readFileSync } from 'node:fs';

import { projectPath } from './quality-tool-args.js';

export type StoredToolEvidence =
  | { readonly ok: true; readonly tool: { readonly id?: unknown; readonly version?: unknown } }
  | { readonly ok: false; readonly reason: string };

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Read a project-contained evidence JSON document, or a named refusal. */
export function readToolEvidence(projectRoot: string, relativePath: string): StoredToolEvidence {
  const absolute = projectPath(projectRoot, relativePath, '--reuse');
  try {
    const parsed: unknown = JSON.parse(readFileSync(absolute, 'utf8'));
    if (typeof parsed !== 'object' || parsed === null) {
      return { ok: false, reason: 'stored evidence is not a JSON object' };
    }
    const tool = (parsed as { tool?: unknown }).tool;
    if (typeof tool !== 'object' || tool === null) return { ok: true, tool: {} };
    return {
      ok: true,
      tool: {
        id: (tool as { id?: unknown }).id,
        version: (tool as { version?: unknown }).version
      }
    };
  } catch (error) {
    return { ok: false, reason: `cannot read stored evidence: ${errorMessage(error)}` };
  }
}

export function toolEvidenceFreshness(
  stored: { readonly id?: unknown; readonly version?: unknown },
  current: { readonly id: string; readonly version: string | null }
): 'fresh' | 'stale' | 'unknown' {
  if (typeof stored.id !== 'string' || typeof stored.version !== 'string') return 'unknown';
  return stored.id === current.id && stored.version === current.version ? 'fresh' : 'stale';
}
