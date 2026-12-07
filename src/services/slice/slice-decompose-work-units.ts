import { basename } from 'node:path';
import type { CodegraphQueryHit, CodegraphRunner, WorkUnit } from './slice-decompose-types.js';

/** Fallback LoC estimate when a codegraph hit reports none. */
const DEFAULT_LOC_ESTIMATE = 110;

export function extractAcceptanceCriteria(prd: string): string[] {
  const acs: string[] = [];
  const lines = prd.split('\n');
  let inAcSection = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^##\s+acceptance criteria/i.test(trimmed)) {
      inAcSection = true;
      continue;
    }
    if (inAcSection && /^##\s+/.test(trimmed)) {
      break;
    }
    if (inAcSection && trimmed.length > 0) {
      const cleaned = trimmed.replace(/^[-*]\s+/, '').replace(/^\d+\.\s+/, '');
      acs.push(cleaned);
    }
  }
  return acs;
}

export async function resolveWorkUnits(
  _rid: string,
  acs: readonly string[],
  cg: CodegraphRunner,
  projectRoot: string
): Promise<WorkUnit[]> {
  if (acs.length === 0) {
    return [];
  }

  const wus: WorkUnit[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < acs.length; i++) {
    const ac = acs[i];
    if (ac === undefined) continue;
    const hits = await cg.query(ac, projectRoot);
    const hit = matchAcToHit(ac, hits);
    if (hit === null) continue;
    if (seen.has(hit.filePath)) continue;
    seen.add(hit.filePath);

    wus.push({
      id: `W${i + 1}`,
      label: hit.name,
      files: [hit.filePath],
      loc: hit.loc ?? DEFAULT_LOC_ESTIMATE,
      testsAdded: 0,
      filePath: hit.filePath,
      candidates: [hit.id]
    });
  }
  return wus;
}

function matchAcToHit(ac: string, hits: readonly CodegraphQueryHit[]): CodegraphQueryHit | null {
  if (hits.length === 0) return null;
  const acLower = ac.toLowerCase();
  for (const h of hits) {
    const nameBase = basename(h.filePath, '.ts')
      .replace(/\.tsx?$/, '')
      .toLowerCase();
    if (acLower.includes(nameBase)) {
      return h;
    }
  }
  return hits[0] ?? null;
}
