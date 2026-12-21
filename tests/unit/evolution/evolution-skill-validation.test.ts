// tests/unit/evolution/evolution-skill-validation.test.ts
//
// Stage B of the skill failure-repair loop: the CLI owns the deterministic
// validation formerly shipped as a peaks-maker script. These tests drive the
// real commander tree in-process against temporary project fixtures.
//
// Dimensions covered:
//   - render:      the shipped reference contract and the CLI envelopes
//   - behavior:    valid and invalid case/decision records
//   - integration: real filesystem fixtures and the real command tree
//   - a11y:        exit codes and the failure-envelope messages

import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { parseCliEnvelopeWith } from '../../../src/cli/cli-envelope.js';
import { createProgram } from '../../../src/cli/program.js';
import { declareDimensions } from '../_setup/4dim-template.js';
import { makeCapturedIo } from '../_setup/io.js';

declareDimensions('tests/unit/evolution/evolution-skill-validation.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SKILL_MD = join(REPO_ROOT, 'skills', 'peaks-maker', 'SKILL.md');
const REFERENCE = join(REPO_ROOT, 'skills', 'peaks-maker', 'references', 'skill-evolution-loop.md');
const SKILL = 'demo-skill';
const CASE_PATH = '.peaks/skills/evolution/demo-skill/cases/case-001.json';
const DECISION_PATH = '.peaks/skills/evolution/demo-skill/decisions/dec-001.json';

const validationPayload = z.looseObject({
  ok: z.boolean(),
  skill: z.string(),
  minScore: z.number(),
  caseCount: z.number(),
  decisionCount: z.number(),
  errors: z.array(z.string()),
  warnings: z.array(z.string())
});

const hashPayload = z.looseObject({
  ok: z.boolean(),
  project: z.string(),
  hashes: z.record(z.string(), z.string()),
  errors: z.array(z.string())
});

interface CaseRecord {
  schemaVersion: number;
  caseId: string;
  skill: string;
  source: string;
  createdAt: string;
  symptom: string;
  failureType?: string;
  signature?: string;
  trigger: { input: string; expected: string; actual: string };
  evidence: string[];
  regression: { prompt: string; expectation: string };
}

interface DecisionRecord {
  schemaVersion: number;
  decisionId: string;
  caseId: string;
  skill: string;
  createdAt: string;
  diagnosis: string;
  candidates: Array<{ id: string; summary: string; status: string; reason: string }>;
  evidence: string[];
  targetSkillDir: string;
  changedPaths: string[];
  frozenAssets: Array<{ path: string; sha256: string }>;
  baseline: { score: number; verdict: string; evidence: string };
  candidate: { score: number; verdict: string; hardFindings?: string[]; evidence: string };
  outcome: string;
}

interface Fixture {
  root: string;
  caseRecord: CaseRecord;
  decision: DecisionRecord;
}

interface CliResult {
  code: number;
  stdout: string;
  stderr: string;
}

const roots: string[] = [];

afterEach(() => {
  process.exitCode = 0;
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function writeProjectFile(root: string, relativePath: string, content: string): void {
  const fullPath = join(root, ...relativePath.split('/'));
  mkdirSync(dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, content, 'utf8');
}

function sha256Text(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}

async function invokeEvolution(args: readonly string[], root: string): Promise<CliResult> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  const program = createProgram(io);
  program.exitOverride();
  await program.parseAsync(['node', 'peaks', 'evolution', ...args, '--project', root, '--json']);
  return {
    code: Number(process.exitCode ?? 0),
    stdout: captured.text(),
    stderr: captured.stderrText()
  };
}

function validationOf(result: CliResult) {
  return parseCliEnvelopeWith(result.stdout, validationPayload);
}

function hashOf(result: CliResult) {
  return parseCliEnvelopeWith(result.stdout, hashPayload);
}

function makeProject(
  mutate?: (fixture: Fixture) => void,
  options: { skipDecision?: boolean; tamperFrozen?: boolean } = {}
): Fixture {
  const root = mkdtempSync(join(tmpdir(), 'peaks-skill-evo-'));
  roots.push(root);
  const frozenScript = '// frozen scorer\n';
  const frozenBaseline = '{"version":1}\n';
  writeProjectFile(root, 'skills/demo-skill/SKILL.md', '# Demo skill\n');
  writeProjectFile(root, 'skills/peaks-maker/scripts/score.mjs', frozenScript);
  writeProjectFile(root, '.peaks/lint/skill-quality-baseline.json', frozenBaseline);
  writeProjectFile(
    root,
    '.peaks/skills/evolution/demo-skill/evidence/case.log',
    'failure observed\n'
  );
  writeProjectFile(
    root,
    '.peaks/skills/evolution/demo-skill/evidence/before.json',
    '{"score":86.5}\n'
  );
  writeProjectFile(
    root,
    '.peaks/skills/evolution/demo-skill/evidence/after.json',
    '{"score":96.2}\n'
  );

  const caseRecord: CaseRecord = {
    schemaVersion: 1,
    caseId: 'case-001',
    skill: SKILL,
    source: 'real-failure',
    createdAt: '2026-12-18T10:00:00.000Z',
    symptom: 'The skill skipped the deterministic evaluation.',
    trigger: {
      input: 'fix the bee after it underperformed',
      expected: 'run the score first',
      actual: 'edited without a score'
    },
    evidence: ['.peaks/skills/evolution/demo-skill/evidence/case.log'],
    regression: {
      prompt: 'fix the bee after it underperformed',
      expectation: 'the deterministic score is reported first'
    }
  };
  const decision: DecisionRecord = {
    schemaVersion: 1,
    decisionId: 'dec-001',
    caseId: 'case-001',
    skill: SKILL,
    createdAt: '2026-12-18T10:30:00.000Z',
    diagnosis: 'The workflow lacked a score-first branch.',
    candidates: [
      {
        id: 'a',
        summary: 'Add a score-first branch.',
        status: 'selected',
        reason: 'Reproduces the failure and stays inside the skill.'
      },
      {
        id: 'b',
        summary: 'Lower the scorer threshold.',
        status: 'rejected',
        reason: 'Would modify the evaluator.'
      }
    ],
    evidence: ['.peaks/skills/evolution/demo-skill/evidence/after.json'],
    targetSkillDir: 'skills/demo-skill',
    changedPaths: ['skills/demo-skill/SKILL.md'],
    frozenAssets: [
      { path: 'skills/peaks-maker/scripts/score.mjs', sha256: sha256Text(frozenScript) },
      { path: '.peaks/lint/skill-quality-baseline.json', sha256: sha256Text(frozenBaseline) }
    ],
    baseline: {
      score: 86.5,
      verdict: 'fail',
      evidence: '.peaks/skills/evolution/demo-skill/evidence/before.json'
    },
    candidate: {
      score: 96.2,
      verdict: 'pass',
      hardFindings: [],
      evidence: '.peaks/skills/evolution/demo-skill/evidence/after.json'
    },
    outcome: 'kept'
  };

  const fixture: Fixture = { root, caseRecord, decision };
  mutate?.(fixture);
  writeProjectFile(root, CASE_PATH, JSON.stringify(caseRecord, null, 2));
  if (!options.skipDecision)
    writeProjectFile(root, DECISION_PATH, JSON.stringify(decision, null, 2));
  if (options.tamperFrozen) {
    writeProjectFile(root, 'skills/peaks-maker/scripts/score.mjs', '// tampered scorer\n');
  }
  return fixture;
}

describe('(render) the stage-B contract is shipped', () => {
  it('when the peaks-maker entry and reference are read, should name the CLI commands', () => {
    // given: the shipped peaks-maker skill document and its evolution reference
    // when: both files are read from disk
    // then: they name the stage-B CLI commands and the old script is gone
    const skill = readFileSync(SKILL_MD, 'utf8');
    const reference = readFileSync(REFERENCE, 'utf8');

    expect(skill).toContain('Skill failure repair loop (stage B)');
    expect(skill).toContain('references/skill-evolution-loop.md');
    expect(skill).toContain('peaks evolution skill-hash');
    expect(skill).toContain('peaks evolution skill-validate');
    expect(skill).not.toContain('skill-evolution.mjs');
    for (const marker of [
      'real-failure',
      'eval-failure',
      'golden',
      'user',
      'Golden set',
      'Red-line veto',
      '.peaks/skills/evolution/',
      'peaks evolution skill-hash',
      'peaks evolution skill-validate',
      'strictly greater than 92',
      'Stage B promotion'
    ]) {
      expect(reference).toContain(marker);
    }
    expect(reference).not.toContain('skill-evolution.mjs');
    expect(reference.split(/\r?\n/).length).toBeLessThanOrEqual(250);
  });
});

describe('(integration) the CLI owns hashing and validation', () => {
  it('when skill-validate runs on a valid kept decision, should pass with exit zero', async () => {
    // given: a project fixture with one valid case and one kept decision
    // when: peaks evolution skill-validate runs for the demo skill
    // then: it exits zero and reports the case and decision counts
    const fixture = makeProject();
    const result = await invokeEvolution(['skill-validate', '--skill', SKILL], fixture.root);
    const envelope = validationOf(result);

    expect(result.code, `${result.stdout}\n${result.stderr}`).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.ok).toBe(true);
    expect(envelope.data.caseCount).toBe(1);
    expect(envelope.data.decisionCount).toBe(1);
    expect(envelope.data.errors).toEqual([]);
  });

  it('when skill-hash runs over project assets, should return sha256 digests', async () => {
    // given: a project fixture with a scorer and a quality baseline
    // when: peaks evolution skill-hash runs with both project-relative paths
    // then: it returns their sha256 digests keyed by project-relative path
    const fixture = makeProject();
    const result = await invokeEvolution(
      [
        'skill-hash',
        'skills/peaks-maker/scripts/score.mjs',
        '.peaks/lint/skill-quality-baseline.json'
      ],
      fixture.root
    );
    const envelope = hashOf(result);

    expect(result.code, `${result.stdout}\n${result.stderr}`).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.ok).toBe(true);
    expect(envelope.data.hashes).toEqual({
      'skills/peaks-maker/scripts/score.mjs': sha256Text('// frozen scorer\n'),
      '.peaks/lint/skill-quality-baseline.json': sha256Text('{"version":1}\n')
    });
  });

  it('when skill-hash receives an escaping path, should refuse it', async () => {
    // given: a project fixture and a path pointing outside the project root
    // when: peaks evolution skill-hash runs with that path
    // then: it exits non-zero and names the escape in the failure errors
    const fixture = makeProject();
    const result = await invokeEvolution(['skill-hash', '../outside.txt'], fixture.root);
    const envelope = hashOf(result);

    expect(result.code).toBe(1);
    expect(envelope.ok).toBe(false);
    expect(envelope.data.errors.join('\n')).toContain('escapes the project root');
  });
});

describe('(behavior) invalid records are refused with specific errors', () => {
  it('when a kept candidate scores exactly 92, should reject the strict threshold', async () => {
    // given: a fixture whose kept candidate lands exactly on 92
    // when: peaks evolution skill-validate runs
    // then: it exits one and reports the strict greater-than threshold error
    const fixture = makeProject((records) => {
      records.decision.candidate.score = 92;
    });
    const result = await invokeEvolution(['skill-validate', '--skill', SKILL], fixture.root);
    const envelope = validationOf(result);

    expect(result.code).toBe(1);
    expect(envelope.ok).toBe(false);
    expect(envelope.data.errors.join('\n')).toContain('strictly greater than 92');
  });

  it('when the baseline passed or evidence is missing, should report both errors', async () => {
    // given: a fixture with a passing baseline verdict and missing candidate evidence
    // when: peaks evolution skill-validate runs
    // then: it reports the verdict violation and the missing evidence file
    const fixture = makeProject((records) => {
      records.decision.baseline.verdict = 'pass';
      records.decision.candidate.evidence =
        '.peaks/skills/evolution/demo-skill/evidence/missing.json';
    });
    const result = await invokeEvolution(['skill-validate', '--skill', SKILL], fixture.root);
    const errors = validationOf(result).data.errors.join('\n');

    expect(result.code).toBe(1);
    expect(errors).toContain('baseline.verdict must be "fail"');
    expect(errors).toContain('does not exist');
  });

  it('when a frozen asset changed or a path overlaps it, should refuse the decision', async () => {
    // given: a fixture with a tampered frozen scorer and a baseline-overlapping change
    // when: peaks evolution skill-validate runs
    // then: it reports the hash mismatch and the frozen-asset overlap
    const fixture = makeProject(
      (records) => {
        records.decision.changedPaths = [
          'skills/demo-skill/SKILL.md',
          '.peaks/lint/skill-quality-baseline.json'
        ];
      },
      { tamperFrozen: true }
    );
    const result = await invokeEvolution(['skill-validate', '--skill', SKILL], fixture.root);
    const errors = validationOf(result).data.errors.join('\n');

    expect(result.code).toBe(1);
    expect(errors).toContain('frozen asset hash mismatch');
    expect(errors).toContain('overlaps a frozen evaluator asset');
  });

  it('when a change leaves the target skill or no candidate is selected, should refuse it', async () => {
    // given: a fixture with an out-of-scope changed path and only rejected candidates
    // when: peaks evolution skill-validate runs
    // then: it reports the scope violation and the missing selected candidate
    const fixture = makeProject((records) => {
      records.decision.changedPaths = ['skills/demo-skill/SKILL.md', 'src/other.ts'];
      for (const candidate of records.decision.candidates) candidate.status = 'rejected';
    });
    const result = await invokeEvolution(['skill-validate', '--skill', SKILL], fixture.root);
    const errors = validationOf(result).data.errors.join('\n');

    expect(result.code).toBe(1);
    expect(errors).toContain('must stay inside targetSkillDir');
    expect(errors).toContain('at least one selected candidate');
  });

  it('when a case source is golden or user, should accept both', async () => {
    // given: two fixtures whose case source is golden and user
    // when: peaks evolution skill-validate runs for each
    // then: both exit zero with no source errors
    for (const source of ['golden', 'user']) {
      const fixture = makeProject((records) => {
        records.caseRecord.source = source;
      });
      const result = await invokeEvolution(['skill-validate', '--skill', SKILL], fixture.root);
      const envelope = validationOf(result);
      expect(result.code, `${source}: ${envelope.data.errors.join('; ')}`).toBe(0);
      expect(envelope.data.errors).toEqual([]);
    }
  });

  it('when a case source is unknown, should refuse it and name the allowed values', async () => {
    // given: a fixture whose case source is not in the allowed set
    // when: peaks evolution skill-validate runs
    // then: it exits one and the error names the four allowed sources
    const fixture = makeProject((records) => {
      records.caseRecord.source = 'rumour';
    });
    const result = await invokeEvolution(['skill-validate', '--skill', SKILL], fixture.root);
    const errors = validationOf(result).data.errors.join('\n');
    expect(result.code).toBe(1);
    expect(errors).toContain('source must be one of');
    expect(errors).toContain('"golden"');
    expect(errors).toContain('"user"');
  });

  it('when a bad case carries a failureType slug and signature, should accept both', async () => {
    // given: a real-failure case with the optional warning fields
    // when: peaks evolution skill-validate runs
    // then: it exits zero with no errors
    const fixture = makeProject((records) => {
      records.caseRecord.failureType = 'skipped-score';
      records.caseRecord.signature = 'skill edited before running the deterministic score';
    });
    const result = await invokeEvolution(['skill-validate', '--skill', SKILL], fixture.root);
    const envelope = validationOf(result);
    expect(envelope.data.errors).toEqual([]);
    expect(result.code).toBe(0);
  });

  it('when the optional warning fields are malformed, should refuse and name each field', async () => {
    // given: a case whose failureType is not a lowercase slug and signature is blank
    // when: peaks evolution skill-validate runs
    // then: it exits one and names both fields
    const fixture = makeProject((records) => {
      records.caseRecord.failureType = 'Skipped Score';
      records.caseRecord.signature = '';
    });
    const result = await invokeEvolution(['skill-validate', '--skill', SKILL], fixture.root);
    const errors = validationOf(result).data.errors.join('\n');
    expect(result.code).toBe(1);
    expect(errors).toContain('failureType must be a lowercase slug');
    expect(errors).toContain('signature must be a non-empty string');
  });

  it('when a case has no decision, should report the missing decision record', async () => {
    // given: a fixture containing a case but no decision file
    // when: peaks evolution skill-validate runs
    // then: it exits non-zero and says the case has no decision record
    const fixture = makeProject(undefined, { skipDecision: true });
    const result = await invokeEvolution(['skill-validate', '--skill', SKILL], fixture.root);
    const envelope = validationOf(result);

    expect(result.code).toBe(1);
    expect(envelope.ok).toBe(false);
    expect(envelope.data.errors.join('\n')).toContain('has no decision record');
  });
});

describe('(a11y) failure envelopes name the problem', () => {
  it('when the min-score flag is not a number, should fail with the argument error', async () => {
    // given: a project fixture and a non-numeric min-score value
    // when: peaks evolution skill-validate runs with that flag
    // then: it exits one and the envelope code names the invalid argument
    const fixture = makeProject();
    const result = await invokeEvolution(
      ['skill-validate', '--skill', SKILL, '--min-score', 'high'],
      fixture.root
    );

    expect(result.code).toBe(1);
    const envelope = parseCliEnvelopeWith(result.stdout, z.looseObject({}));
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('EVOLUTION_SKILL_INVALID_ARGUMENT');
  });

  it('when a required skill flag is absent, should exit non-zero with the commander error', async () => {
    // given: a project fixture with no --skill flag
    // when: peaks evolution skill-validate is invoked through the real tree
    // then: the command exits non-zero instead of validating anything
    const fixture = makeProject();
    let failed = false;
    try {
      await invokeEvolution(['skill-validate'], fixture.root);
    } catch {
      failed = true;
    }

    expect(failed).toBe(true);
  });
});
