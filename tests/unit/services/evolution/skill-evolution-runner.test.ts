// tests/unit/services/evolution/skill-evolution-runner.test.ts
//
// Validation of the stage-B skill failure-repair record set: project root and
// skill guards, directory containment, JSON parsing, case/decision cross-links
// and the missing-decision rule.
//
// Dimensions covered: behavior, integration, a11y (error strings).
// Omitted: render — the validator returns a structured result object, not a
// rendered page or CLI stdout.

import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { validateSkillEvolution } from '../../../../src/services/evolution/skill-evolution-runner.js';

declareDimensions(
  'tests/unit/services/evolution/skill-evolution-runner.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'returns a structured result object, no rendered output' }]
);

const roots: string[] = [];
const FROZEN_CONTENT = 'frozen evaluator asset';
const FROZEN_HASH = createHash('sha256').update(FROZEN_CONTENT).digest('hex');

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function makeProject(prefix = 'peaks-evo-runner-'): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

function writeAt(root: string, rel: string, content: string): void {
  const abs = join(root, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, 'utf8');
}

function linkDir(root: string, rel: string, target: string): void {
  const abs = join(root, rel);
  mkdirSync(dirname(abs), { recursive: true });
  symlinkSync(target, abs, process.platform === 'win32' ? 'junction' : 'dir');
}

function validCase(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: 1,
    caseId: 'case-001',
    skill: 'demo',
    source: 'real-failure',
    createdAt: '2026-12-22T00:00:00.000Z',
    symptom: 'the skill missed a required marker',
    trigger: { input: 'in', expected: 'exp', actual: 'act' },
    regression: { prompt: 'p', expectation: 'e' },
    evidence: ['evidence/case.md'],
    ...overrides
  };
}

function validDecision(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: 1,
    decisionId: 'dec-001',
    skill: 'demo',
    createdAt: '2026-12-22T00:00:00.000Z',
    caseId: 'case-001',
    diagnosis: 'missing rule caught by eval',
    candidates: [{ id: 'cand-a', summary: 'tighten', reason: 'evidence', status: 'selected' }],
    evidence: ['evidence/decision.md'],
    targetSkillDir: 'skills/demo',
    frozenAssets: [{ path: 'skills/demo/frozen.md', sha256: FROZEN_HASH }],
    changedPaths: ['skills/demo/SKILL.md'],
    baseline: { score: 80, verdict: 'fail', evidence: 'evidence/base.md' },
    candidate: { score: 95, verdict: 'pass', evidence: 'evidence/cand.md', hardFindings: [] },
    outcome: 'kept',
    ...overrides
  };
}

function seedCaseAndDecision(root: string): void {
  writeAt(root, 'evidence/case.md', 'case evidence\n');
  writeAt(root, 'evidence/decision.md', 'decision evidence\n');
  writeAt(root, 'evidence/base.md', 'baseline evidence\n');
  writeAt(root, 'evidence/cand.md', 'candidate evidence\n');
  writeAt(root, 'skills/demo/SKILL.md', '# demo skill\n');
  writeAt(root, 'skills/demo/frozen.md', FROZEN_CONTENT);
  writeAt(root, '.peaks/skills/evolution/demo/cases/case-001.json', JSON.stringify(validCase()));
  writeAt(
    root,
    '.peaks/skills/evolution/demo/decisions/dec-001.json',
    JSON.stringify(validDecision())
  );
}

function evolutionDir(root: string, skill = 'demo'): string {
  return join(root, '.peaks', 'skills', 'evolution', skill);
}

describe('(behavior) skill and project-root guards', () => {
  it('when the skill name fails the pattern, should refuse before reading any record', () => {
    // given: a project root and an invalid skill name
    // when: validation runs with that skill
    // then: the pattern error is returned and no counts are reported
    const root = makeProject();
    const result = validateSkillEvolution({ projectRoot: root, skill: 'Bad_Skill', minScore: 92 });

    expect(result.ok).toBe(false);
    expect(result.project).toBe(root);
    expect(result.skill).toBe('Bad_Skill');
    expect(result.caseCount).toBe(0);
    expect(result.decisionCount).toBe(0);
    expect(result.errors).toEqual(['--skill must match /^[a-z0-9][a-z0-9-]{0,79}$/']);
    expect(result.warnings).toEqual([]);
  });

  it('when the project root is missing or is a file, should report it is not a directory', () => {
    // given: one missing path and one file path
    // when: validation runs against each root
    // then: both are refused with the same path error
    const root = makeProject();
    const filePath = join(root, 'not-a-dir.txt');
    writeAt(root, 'not-a-dir.txt', 'x');
    for (const projectRoot of [join(root, 'missing'), filePath]) {
      const result = validateSkillEvolution({ projectRoot, skill: 'demo', minScore: 92 });
      expect(result.ok).toBe(false);
      expect(result.errors[0]).toContain('project root is not a directory:');
    }
  });

  it('when the evolution directory is missing, should report the missing path', () => {
    // given: a directory that is not an evolution workspace
    // when: validation runs for the skill
    // then: the missing evolution directory is named
    const root = makeProject();
    const result = validateSkillEvolution({ projectRoot: root, skill: 'demo', minScore: 92 });

    expect(result.ok).toBe(false);
    expect(result.errors).toEqual(['evolution directory is missing: .peaks/skills/evolution/demo']);
  });

  it('when the evolution path is a file rather than a directory, should report it missing', () => {
    // given: a file placed where the skill evolution directory belongs
    // when: validation runs for the skill
    // then: the directory check rejects it
    const root = makeProject();
    writeAt(root, '.peaks/skills/evolution/demo', 'not a directory');

    const result = validateSkillEvolution({ projectRoot: root, skill: 'demo', minScore: 92 });

    expect(result.ok).toBe(false);
    expect(result.errors).toEqual(['evolution directory is missing: .peaks/skills/evolution/demo']);
  });

  it('when the evolution directory resolves outside the project, should refuse it', () => {
    // given: an evolution directory that is a link to an external directory
    // when: validation runs for the skill
    // then: the containment guard refuses the path
    const root = makeProject();
    const outside = makeProject('peaks-evo-outside-');
    writeAt(outside, 'outside.txt', 'outside');
    linkDir(root, '.peaks/skills/evolution/demo', outside);

    const result = validateSkillEvolution({ projectRoot: root, skill: 'demo', minScore: 92 });

    expect(result.ok).toBe(false);
    expect(result.errors).toEqual([
      'evolution directory resolves outside the project root: .peaks/skills/evolution/demo'
    ]);
  });
});

describe('(integration) record directories and JSON parsing', () => {
  it('when a valid case and decision are on disk, should succeed with their counts', () => {
    // given: a project with a valid case record, a valid decision and an ignored text file
    // when: validation runs for the skill
    // then: it reports success, counts and no errors
    const root = makeProject();
    seedCaseAndDecision(root);
    writeAt(root, '.peaks/skills/evolution/demo/cases/notes.txt', 'ignored');

    const result = validateSkillEvolution({ projectRoot: root, skill: 'demo', minScore: 92 });

    expect(result.ok).toBe(true);
    expect(result.caseCount).toBe(1);
    expect(result.decisionCount).toBe(1);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
  });

  it('when the cases directory is missing, should report it and still validate decisions', () => {
    // given: an evolution directory with decisions but no cases directory
    // when: validation runs
    // then: the missing cases directory and the unlinked decision are reported
    const root = makeProject();
    seedCaseAndDecision(root);
    rmSync(join(evolutionDir(root), 'cases'), { recursive: true, force: true });

    const result = validateSkillEvolution({ projectRoot: root, skill: 'demo', minScore: 92 });

    expect(result.ok).toBe(false);
    expect(result.caseCount).toBe(0);
    expect(result.decisionCount).toBe(1);
    expect(result.errors).toContain(
      'case directory is missing: .peaks/skills/evolution/demo/cases'
    );
    expect(result.errors).toContain(
      '.peaks/skills/evolution/demo/decisions/dec-001.json: caseId "case-001" has no matching case record'
    );
  });

  it('when the cases path is a file, should report the case directory missing', () => {
    // given: a file placed where the cases directory belongs
    // when: validation runs
    // then: the directory check reports it missing
    const root = makeProject();
    seedCaseAndDecision(root);
    rmSync(join(evolutionDir(root), 'cases'), { recursive: true, force: true });
    writeAt(root, '.peaks/skills/evolution/demo/cases', 'file');

    const result = validateSkillEvolution({ projectRoot: root, skill: 'demo', minScore: 92 });

    expect(result.errors).toContain(
      'case directory is missing: .peaks/skills/evolution/demo/cases'
    );
  });

  it('when the decisions directory is missing, should report both the directory and the orphan case', () => {
    // given: an evolution directory with a case but no decisions directory
    // when: validation runs
    // then: the missing decisions directory and the case with no decision are reported
    const root = makeProject();
    seedCaseAndDecision(root);
    rmSync(join(evolutionDir(root), 'decisions'), { recursive: true, force: true });

    const result = validateSkillEvolution({ projectRoot: root, skill: 'demo', minScore: 92 });

    expect(result.ok).toBe(false);
    expect(result.caseCount).toBe(1);
    expect(result.decisionCount).toBe(0);
    expect(result.errors).toContain(
      'decision directory is missing: .peaks/skills/evolution/demo/decisions'
    );
    expect(result.errors).toContain(
      'case "case-001" has no decision record under .peaks/skills/evolution/demo/decisions'
    );
  });

  it('when a record directory holds no JSON files, should report no records found', () => {
    // given: cases and decisions directories holding only non-JSON files
    // when: validation runs
    // then: both directories report that no records were found
    const root = makeProject();
    writeAt(root, '.peaks/skills/evolution/demo/cases/readme.txt', 'not json');
    writeAt(root, '.peaks/skills/evolution/demo/decisions/readme.txt', 'not json');

    const result = validateSkillEvolution({ projectRoot: root, skill: 'demo', minScore: 92 });

    expect(result.ok).toBe(false);
    expect(result.errors).toContain(
      'no case records found under .peaks/skills/evolution/demo/cases'
    );
    expect(result.errors).toContain(
      'no decision records found under .peaks/skills/evolution/demo/decisions'
    );
  });

  it('when a cases directory resolves outside the project, should refuse that directory only', () => {
    // given: a cases directory linked outside the project root
    // when: validation runs
    // then: the containment error is reported and the valid decision is still checked
    const root = makeProject();
    seedCaseAndDecision(root);
    const outside = makeProject('peaks-evo-cases-out-');
    writeAt(outside, 'case-001.json', JSON.stringify(validCase()));
    rmSync(join(evolutionDir(root), 'cases'), { recursive: true, force: true });
    linkDir(root, '.peaks/skills/evolution/demo/cases', outside);

    const result = validateSkillEvolution({ projectRoot: root, skill: 'demo', minScore: 92 });

    expect(result.ok).toBe(false);
    expect(result.caseCount).toBe(0);
    expect(result.errors).toContain(
      'case directory resolves outside the project root: .peaks/skills/evolution/demo/cases'
    );
  });

  it('when a JSON record is malformed, should report it and keep validating the rest', () => {
    // given: a malformed JSON file beside a valid case record
    // when: validation runs
    // then: the malformed file is named and the valid case is still counted
    const root = makeProject();
    seedCaseAndDecision(root);
    writeAt(root, '.peaks/skills/evolution/demo/cases/bad.json', '{ not json');

    const result = validateSkillEvolution({ projectRoot: root, skill: 'demo', minScore: 92 });

    expect(result.ok).toBe(false);
    expect(result.caseCount).toBe(1);
    expect(result.errors.some((error) => error.includes('bad.json: not valid JSON ('))).toBe(true);
  });

  it('when JSON parsing throws a non-Error value, should stringify it in the error', () => {
    // given: a valid workspace whose JSON.parse throws a plain string
    // when: validation parses the records
    // then: the stringified failure is reported
    const root = makeProject();
    seedCaseAndDecision(root);
    const spy = vi.spyOn(JSON, 'parse').mockImplementation(() => {
      throw 'plain-parse-failure';
    });
    try {
      const result = validateSkillEvolution({ projectRoot: root, skill: 'demo', minScore: 92 });
      expect(result.ok).toBe(false);
      expect(result.errors).toContain(
        '.peaks/skills/evolution/demo/cases/case-001.json: not valid JSON (plain-parse-failure)'
      );
    } finally {
      spy.mockRestore();
    }
  });
});

describe('(behavior) case and decision record rejection', () => {
  it('when a case record is invalid or not an object, should keep its count but return no case id', () => {
    // given: a null case and a case whose caseId is not a string
    // when: validation runs with a decision referencing case-001
    // then: the case errors are reported and no orphan-decision error fires for a missing case id
    const root = makeProject();
    seedCaseAndDecision(root);
    rmSync(join(evolutionDir(root), 'cases'), { recursive: true, force: true });
    writeAt(root, '.peaks/skills/evolution/demo/cases/null.json', 'null');
    writeAt(
      root,
      '.peaks/skills/evolution/demo/cases/weird.json',
      JSON.stringify(validCase({ caseId: 123 }))
    );

    const result = validateSkillEvolution({ projectRoot: root, skill: 'demo', minScore: 92 });

    expect(result.ok).toBe(false);
    expect(result.caseCount).toBe(2);
    expect(result.errors).toContain(
      '.peaks/skills/evolution/demo/cases/null.json: case must be a JSON object'
    );
    expect(result.errors).toContain(
      '.peaks/skills/evolution/demo/cases/weird.json: caseId must match the filename stem "weird"'
    );
  });

  it('when a decision is not an object, should keep its count and report the orphan case', () => {
    // given: a decision file holding a JSON array instead of an object
    // when: validation runs
    // then: the decision is rejected and the case has no decision record
    const root = makeProject();
    seedCaseAndDecision(root);
    rmSync(join(evolutionDir(root), 'decisions'), { recursive: true, force: true });
    writeAt(root, '.peaks/skills/evolution/demo/decisions/dec-001.json', '[]');

    const result = validateSkillEvolution({ projectRoot: root, skill: 'demo', minScore: 92 });

    expect(result.ok).toBe(false);
    expect(result.decisionCount).toBe(1);
    expect(result.errors).toContain(
      '.peaks/skills/evolution/demo/decisions/dec-001.json: decision must be a JSON object'
    );
    expect(result.errors).toContain(
      'case "case-001" has no decision record under .peaks/skills/evolution/demo/decisions'
    );
  });

  it('when a decision record has a non-string caseId, should reject it and skip its link', () => {
    // given: a decision object whose caseId is a number
    // when: validation runs
    // then: the caseId error and the missing decision for the case are both reported
    const root = makeProject();
    seedCaseAndDecision(root);
    writeAt(
      root,
      '.peaks/skills/evolution/demo/decisions/dec-001.json',
      JSON.stringify(validDecision({ caseId: 42 }))
    );

    const result = validateSkillEvolution({ projectRoot: root, skill: 'demo', minScore: 92 });

    expect(result.ok).toBe(false);
    expect(result.decisionCount).toBe(1);
    expect(result.errors).toContain(
      '.peaks/skills/evolution/demo/decisions/dec-001.json: caseId must be a non-empty string'
    );
    expect(result.errors).toContain(
      'case "case-001" has no decision record under .peaks/skills/evolution/demo/decisions'
    );
  });
});

describe('(a11y) operator-facing error messages', () => {
  it('when the decisions directory is missing, should name the offending path in every error', () => {
    // given: a valid case and no decisions directory
    // when: validation reports the failures
    // then: the messages name the skill path so an operator can locate the record root
    const root = makeProject();
    seedCaseAndDecision(root);
    rmSync(join(evolutionDir(root), 'decisions'), { recursive: true, force: true });

    const result = validateSkillEvolution({ projectRoot: root, skill: 'demo', minScore: 92 });

    expect(result.errors.length).toBeGreaterThanOrEqual(2);
    for (const error of result.errors) {
      expect(error).toContain('.peaks/skills/evolution/demo');
    }
  });
});
