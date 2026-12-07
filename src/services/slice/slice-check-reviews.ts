import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { SliceCheckStage } from './slice-check-types.js';

const REVIEW_FILE_MIN_BYTES = 20;

// Candidate order is canonical-first, then the back-compat tiers, mirroring
// `artifact-prerequisites.ts` (v2.12.0 moved security + perf to audit skills).
const REVIEW_FILES = [
  {
    name: 'code-review',
    paths: ['rd/code-review-<rid>.md', 'rd/code-review.md'],
    label: 'code-review'
  },
  {
    name: 'security-review',
    paths: [
      'audit/security-<rid>.md',
      'audit/security.md',
      'rd/security-review-<rid>.md',
      'rd/security-review.md'
    ],
    label: 'security-review'
  },
  {
    name: 'perf-baseline',
    paths: ['audit/perf-<rid>.md', 'audit/perf.md', 'rd/perf-baseline.md'],
    label: 'perf-baseline'
  }
] as const;

interface ReviewHit {
  readonly abs: string;
  readonly scope: string;
  readonly bytes: number;
}

/** First declared candidate path that exists at or above the minimum size. */
function findReviewHit(
  projectRoot: string,
  rid: string,
  review: (typeof REVIEW_FILES)[number]
): ReviewHit | null {
  const scopes = [rid, `retrospective/${rid}`];
  const candidates = review.paths.map((candidate) => candidate.replace('<rid>', rid));
  for (const candidate of candidates) {
    for (const scope of scopes) {
      const abs = join(projectRoot, '.peaks', scope, candidate);
      if (!existsSync(abs)) continue;
      const bytes = statSync(abs).size;
      if (bytes >= REVIEW_FILE_MIN_BYTES) return { abs, scope, bytes };
    }
  }
  return null;
}

export async function runReviewFanout(
  projectRoot: string,
  rid: string,
  refresh: boolean
): Promise<SliceCheckStage> {
  const start = Date.now();

  if (refresh) {
    // `peaks-rd` does the 3-way fan-out when the slice is in `spec-locked` or
    // `implemented` state. The actual fan-out is invoked via the `peaks-rd`
    // skill body, not via a CLI subcommand (each sub-agent is invoked with its
    // own prompt). When `--refresh-fanout` is set, emit a nextAction that tells
    // the caller to invoke `Skill(skill="peaks-rd")` (the role skill owns the 3
    // review artifact writes).
    return {
      name: 'review-fanout',
      description: '3-way review fan-out (code-review + security-review + perf baseline)',
      status: 'skipped',
      durationMs: Date.now() - start,
      detail:
        '3-way fan-out is dispatched via Skill(skill="peaks-rd"); invoke it to regenerate the review artifacts.',
      data: { refresh: true, rid }
    };
  }

  // Default: verify all 3 review files exist with non-empty content. The files
  // can live under EITHER `.peaks/_runtime/<rid>/rd/` (active change-id) or
  // `.peaks/retrospective/<rid>/rd/` (shipped). The boundary check accepts
  // either — the LLM may be at a slice that's still active (not yet archived)
  // or one that just shipped.
  const missing: string[] = [];
  const found: Array<{ name: string; path: string; bytes: number; scope: string }> = [];
  for (const review of REVIEW_FILES) {
    // Back-compat: each entry lists multiple candidate paths. First hit (in
    // declared order) wins; canonical paths come first so a current slice file
    // is also present during migration.
    const hit = findReviewHit(projectRoot, rid, review);
    if (hit === null) {
      missing.push(review.label);
      continue;
    }
    found.push({ name: review.name, path: hit.abs, bytes: hit.bytes, scope: hit.scope });
  }

  const status: SliceCheckStage['status'] = missing.length === 0 ? 'pass' : 'fail';
  return {
    name: 'review-fanout',
    description: '3-way review fan-out (code-review + security-review + perf baseline)',
    status,
    durationMs: Date.now() - start,
    detail:
      status === 'pass'
        ? `All 3 review artifacts present (${found.map((f) => f.name).join(', ')}; scope: ${found[0]?.scope}).`
        : `Missing or empty: ${missing.join(', ')}. Re-run with --refresh-fanout or invoke Skill(skill="peaks-rd") to regenerate.`,
    data: { found, missing }
  };
}
