// Shared fixture helper for the skill-evolution decision validation tests.

import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { validateDecisionRecord } from '../../../../src/services/evolution/skill-evolution-decision.js';
import type { DecisionValidationArgs } from '../../../../src/services/evolution/skill-evolution-decision.js';
import {
  resolveProjectRoot,
  type ProjectRoot
} from '../../../../src/services/evolution/skill-evolution-paths.js';

const roots: string[] = [];

export const FROZEN_CONTENT = 'frozen evaluator asset';
export const FROZEN_HASH = createHash('sha256').update(FROZEN_CONTENT).digest('hex');

export interface Fixture {
  readonly root: string;
  readonly project: ProjectRoot;
}

export function cleanupFixtures(): void {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
}

function writeFixtureFile(root: string, rel: string, content: string): void {
  const abs = join(root, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, 'utf8');
}

export function makeFixture(): Fixture {
  const root = mkdtempSync(join(tmpdir(), 'peaks-evo-decision-'));
  roots.push(root);
  writeFixtureFile(root, 'skills/demo/SKILL.md', '# demo skill\n');
  writeFixtureFile(root, 'skills/demo/frozen.md', FROZEN_CONTENT);
  writeFixtureFile(root, 'evidence/list.md', 'evidence list\n');
  writeFixtureFile(root, 'evidence/base.md', 'baseline evidence\n');
  writeFixtureFile(root, 'evidence/cand.md', 'candidate evidence\n');
  return { root, project: resolveProjectRoot(root) };
}

export function validRecord(frozenHash = FROZEN_HASH): Record<string, unknown> {
  return {
    schemaVersion: 1,
    decisionId: 'dec-001',
    skill: 'peaks-demo',
    createdAt: '2026-12-22T00:00:00.000Z',
    caseId: 'case-001',
    diagnosis: 'missing rule caught by eval',
    candidates: [
      { id: 'cand-a', summary: 'tighten trigger', reason: 'evidence', status: 'selected' },
      { id: 'cand-b', summary: 'reword intro', reason: 'lower value', status: 'rejected' }
    ],
    evidence: ['evidence/list.md'],
    targetSkillDir: 'skills/demo',
    frozenAssets: [{ path: 'skills/demo/frozen.md', sha256: frozenHash }],
    changedPaths: ['skills/demo/SKILL.md'],
    baseline: { score: 88, verdict: 'fail', evidence: 'evidence/base.md' },
    candidate: {
      score: 95,
      verdict: 'pass',
      evidence: 'evidence/cand.md',
      hardFindings: []
    },
    outcome: 'kept'
  };
}

export interface RunOverrides {
  readonly project?: ProjectRoot;
  readonly stem?: string;
  readonly skill?: string;
  readonly caseIds?: ReadonlyArray<string>;
  readonly minScore?: number;
}

export function runValidation(
  record: unknown,
  fixture: Fixture,
  overrides: RunOverrides = {}
): { result: string | null; errors: string[]; args: DecisionValidationArgs } {
  const errors: string[] = [];
  const args: DecisionValidationArgs = {
    record,
    fileLabel: 'decisions/dec-001.json',
    stem: overrides.stem ?? 'dec-001',
    project: overrides.project ?? fixture.project,
    skill: overrides.skill ?? 'peaks-demo',
    caseIds: new Set(overrides.caseIds ?? ['case-001']),
    minScore: overrides.minScore ?? 92,
    errors
  };
  const result = validateDecisionRecord(args);
  return { result, errors, args };
}

export function recordWith(patch: Record<string, unknown>): Record<string, unknown> {
  return { ...validRecord(), ...patch };
}
