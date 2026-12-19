/**
 * tests/unit/skills/peaks-maker-skill-quality-measure.test.ts
 *
 * The measured-effect dimension (d8) is evidence the caller supplies, not a
 * judge. Every arm here fixes a measurement document and reads a deterministic
 * verdict from the real CLI: d8, the composite, and the L1 ratchet staying
 * still. The scorer is spawned with `process.execPath` because it is an `.mjs`
 * script, so no declaration file is involved.
 *
 * Dimensions:
 *   - render:      the `--json` envelope fields and the human effect line
 *   - behavior:    the dry-run gate and the win/tie/loss formula
 *   - integration: the baseline round-trip and the per-skill missing file
 *   - a11y:        exit codes and the stderr text for a malformed measurement
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';

declareDimensions('tests/unit/skills/peaks-maker-skill-quality-measure.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

const SCRIPT = resolve('skills/peaks-maker/scripts/score.mjs');
const L1_WEIGHTS: Record<string, number> = {
  d1: 7,
  d2: 12,
  d3: 12,
  d4: 6,
  d5: 12,
  d6: 4,
  d7: 12,
  d9: 6,
  d10: 6
};

const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

interface CliResult {
  status: number;
  stdout: string;
  stderr: string;
}

interface SkillEntry {
  key: string;
  score: number;
  effectScore: number | null;
  effectMeasured: boolean;
  composite: number | null;
  dimensions: Record<string, number>;
}

type Verdict = 'win' | 'loss' | 'tie';

interface Prompt {
  id: string;
  verdict: Verdict;
  dryRun: boolean;
}

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-sq-measure-'));
  roots.push(root);
  return root;
}

function writeSkill(root: string, relative: string, content: string): void {
  const dir = join(root, relative);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'SKILL.md'), content, 'utf8');
}

function writeMeasurement(directory: string, key: string, prompts: Prompt[]): string {
  const file = join(directory, `${key}.json`);
  mkdirSync(resolve(file, '..'), { recursive: true });
  const document = {
    skill: key,
    rubricVersion: '2026-12-04',
    measuredAt: '2026-12-04T00:00:00.000Z',
    prompts
  };
  writeFileSync(file, `${JSON.stringify(document, null, 2)}\n`, 'utf8');
  return file;
}

/** A prompt set: scored wins/ties/losses first, then dry runs. */
function promptSet(counts: {
  wins: number;
  ties: number;
  losses: number;
  dryRuns?: number;
}): Prompt[] {
  const prompts: Prompt[] = [];
  const add = (verdict: Verdict, count: number): void => {
    for (let index = 0; index < count; index += 1) {
      prompts.push({ id: `p${prompts.length + 1}`, verdict, dryRun: false });
    }
  };
  add('win', counts.wins);
  add('tie', counts.ties);
  add('loss', counts.losses);
  for (let index = 0; index < (counts.dryRuns ?? 0); index += 1) {
    prompts.push({ id: `p${prompts.length + 1}`, verdict: 'win', dryRun: true });
  }
  return prompts;
}

/** The published composite formula, recomputed here without the module under test. */
function expectedComposite(dimensions: Record<string, number>, effect: number): number {
  let weighted = 0;
  for (const [key, weight] of Object.entries(L1_WEIGHTS)) {
    weighted += ((dimensions[key] ?? 0) / 10) * weight;
  }
  weighted += (effect / 10) * 23;
  return Math.round((weighted / 100) * 1000) / 10;
}

function runCli(args: string[]): CliResult {
  try {
    const stdout = execFileSync(process.execPath, [SCRIPT, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'] as const,
      windowsHide: true
    });
    return { status: 0, stdout, stderr: '' };
  } catch (error) {
    const failure = error as { status?: number; stdout?: string; stderr?: string };
    return {
      status: failure.status ?? 1,
      stdout: failure.stdout ?? '',
      stderr: failure.stderr ?? ''
    };
  }
}

function scored(result: CliResult): SkillEntry[] {
  const envelope = JSON.parse(result.stdout) as { skills: SkillEntry[] };
  return envelope.skills;
}

/** A skill that satisfies every L1 dimension. */
function strongSkill(name: string): string {
  return [
    '---',
    `name: ${name}`,
    'description: Score skills with a deterministic rubric. Use when the user asks for a skill quality check or a score.',
    'metadata:',
    '  type: skill',
    '---',
    '',
    '# Strong skill',
    '',
    'Read `.peaks/standards/loop-engineering-guidelines.md` before acting.',
    '',
    '## Workflow',
    '',
    'STOP and ask the user with AskUserQuestion before the workflow starts.',
    '',
    '1. Read the `SKILL.md` input and write `report.json` to the target directory.',
    '2. Validate `report.json` and emit the score to `stdout`.',
    '3. Publish `report.json` and promote the result to the baseline.',
    '',
    'The sequence is `SKILL.md` -> `report.json` -> `stdout`, one artifact per step.',
    '',
    '## Rules',
    '',
    "- Never publish without the user's confirmation.",
    '- Do not promote a release while a hard finding is open.',
    '- Must not edit the baseline without `--force`.',
    '',
    '## Failure and recovery',
    '',
    'If the `SKILL.md` is missing, then stop and report the path in `report.json`.',
    'If a reference is unavailable, the fallback is the parent directory.',
    'Validation refuses an invalid score with an error.',
    '',
    '## Checkpoints',
    '',
    'STOP before any publish action and ask the user with AskUserQuestion.',
    '',
    '## Out of scope',
    '',
    '- Never score an empty document.',
    '- Do not treat an absolute score as a keep/revert verdict.',
    '- Must not delete a baseline entry silently.',
    '## Output contract',
    '- Produces: `report.json` skill quality score envelope',
    '- Format: JSON object with required fields `score` (number), `dimensions` (object), `hardFindings` (string array)',
    '- Validate: `node skills/peaks-maker/scripts/score.mjs --all skills --check` exits 0 with no hard findings'
  ].join('\n');
}
describe('render - d8 and the composite reach the envelope', () => {
  it('when a valid measurement is supplied, should add d8 and the composite without moving L1', () => {
    // given: a strong skill and a four-prompt measurement, one prompt a dry run
    // when: the scorer runs with and without `--measurements`
    // then: d8 is 10, the composite includes it, and the L1 score is unchanged
    const root = makeRoot();
    const measurements = makeRoot();
    writeSkill(root, 'alpha', strongSkill('alpha'));
    const file = writeMeasurement(
      measurements,
      'alpha',
      promptSet({ wins: 3, ties: 0, losses: 0, dryRuns: 1 })
    );

    const measured = scored(runCli([join(root, 'alpha'), '--json', '--measurements', file]))[0];
    const plain = scored(runCli([join(root, 'alpha'), '--json']))[0];

    expect(measured?.score).toBe(plain?.score);
    expect(measured?.effectScore).toBe(10);
    expect(measured?.effectMeasured).toBe(true);
    expect(measured?.composite).toBe(expectedComposite(measured?.dimensions ?? {}, 10));
  });

  it('when the measurement path is a directory, should read the file named for the skill', () => {
    // given: a measurements directory holding `<basename>.json`
    // when: the scorer is pointed at the directory for one skill
    // then: the entry carries the measured effect
    const root = makeRoot();
    const measurements = makeRoot();
    writeSkill(root, 'beta', strongSkill('beta'));
    writeMeasurement(measurements, 'beta', promptSet({ wins: 2, ties: 0, losses: 0 }));

    const entry = scored(runCli([join(root, 'beta'), '--json', '--measurements', measurements]))[0];

    expect(entry?.effectMeasured).toBe(true);
    expect(entry?.effectScore).toBe(10);
  });

  it('when the human report is printed for a measured skill, should show an effect line', () => {
    // given: a measured skill
    // when: the scorer runs without `--json`
    // then: the report names the measured effect and the composite
    const root = makeRoot();
    const measurements = makeRoot();
    writeSkill(root, 'alpha', strongSkill('alpha'));
    const file = writeMeasurement(
      measurements,
      'alpha',
      promptSet({ wins: 3, ties: 0, losses: 0 })
    );

    const result = runCli([join(root, 'alpha'), '--measurements', file]);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Effect: measured 10/10');
    expect(result.stdout).toContain('composite');
  });
});

describe('behavior - the dry-run gate and the win/tie formula', () => {
  it('when the dry-run share is exactly 30 percent, should count the effect as measured', () => {
    // given: ten prompts, three of them dry runs (share 0.3)
    // when: the measurement is scored
    // then: d8 is measured and the composite is a number
    const root = makeRoot();
    const measurements = makeRoot();
    writeSkill(root, 'alpha', strongSkill('alpha'));
    writeMeasurement(measurements, 'alpha', promptSet({ wins: 7, ties: 0, losses: 0, dryRuns: 3 }));

    const entry = scored(runCli(['--all', root, '--json', '--measurements', measurements]))[0];

    expect(entry?.effectScore).toBe(10);
    expect(entry?.effectMeasured).toBe(true);
    expect(typeof entry?.composite).toBe('number');
  });

  it('when the dry-run share is 31 percent, should refuse to call the effect measured', () => {
    // given: one hundred prompts, thirty-one of them dry runs (share 0.31)
    // when: the measurement is scored
    // then: d8 is reported but the composite is null
    const root = makeRoot();
    const measurements = makeRoot();
    writeSkill(root, 'alpha', strongSkill('alpha'));
    writeMeasurement(
      measurements,
      'alpha',
      promptSet({ wins: 69, ties: 0, losses: 0, dryRuns: 31 })
    );

    const result = runCli(['--all', root, '--json', '--measurements', measurements]);
    const entry = scored(result)[0];
    const report = runCli([join(root, 'alpha'), '--measurements', measurements]);

    expect(result.status).toBe(0);
    expect(entry?.effectScore).toBe(10);
    expect(entry?.effectMeasured).toBe(false);
    expect(entry?.composite).toBeNull();
    expect(report.stdout).toContain('Effect: not measured (dry-run share 31% > 30%)');
  });

  it('when every prompt is a dry run, should report no effect at all', () => {
    // given: a measurement whose prompts are all dry runs
    // when: the measurement is scored
    // then: d8 and the composite are null and the run still succeeds
    const root = makeRoot();
    const measurements = makeRoot();
    writeSkill(root, 'alpha', strongSkill('alpha'));
    writeMeasurement(measurements, 'alpha', promptSet({ wins: 0, ties: 0, losses: 0, dryRuns: 3 }));

    const result = runCli(['--all', root, '--json', '--measurements', measurements]);
    const entry = scored(result)[0];

    expect(result.status).toBe(0);
    expect(entry?.effectScore).toBeNull();
    expect(entry?.effectMeasured).toBe(false);
    expect(entry?.composite).toBeNull();
  });

  it('when prompts mix wins, ties and losses, should count a tie as half a win', () => {
    // given: two wins, one tie, and one loss
    // when: the measurement is scored
    // then: d8 is (2 + 0.5) / 4 * 10, not the win rate
    const root = makeRoot();
    const measurements = makeRoot();
    writeSkill(root, 'alpha', strongSkill('alpha'));
    writeMeasurement(measurements, 'alpha', promptSet({ wins: 2, ties: 1, losses: 1 }));

    const entry = scored(runCli(['--all', root, '--json', '--measurements', measurements]))[0];

    expect(entry?.effectScore).toBe(6.25);
    expect(entry?.composite).toBe(expectedComposite(entry?.dimensions ?? {}, 6.25));
  });
});

describe('integration - the baseline and the per-skill file', () => {
  it('when a skill has no measurement file, should report a null effect and exit zero', () => {
    // given: two skills but a measurement only for alpha
    // when: `--all` walks the root with the measurements directory
    // then: beta is unmeasured, alpha is measured, and nothing fails
    const root = makeRoot();
    const measurements = makeRoot();
    writeSkill(root, 'alpha', strongSkill('alpha'));
    writeSkill(root, 'beta', strongSkill('beta'));
    writeMeasurement(measurements, 'alpha', promptSet({ wins: 3, ties: 0, losses: 0 }));

    const result = runCli(['--all', root, '--json', '--measurements', measurements]);
    const skills = scored(result);
    const alpha = skills.find((entry) => entry.key === 'alpha');
    const beta = skills.find((entry) => entry.key === 'beta');

    expect(result.status).toBe(0);
    expect(alpha?.effectMeasured).toBe(true);
    expect(beta?.effectScore).toBeNull();
    expect(beta?.composite).toBeNull();
  });

  it('when a measurement is recorded, should store effect and composite beside the score', () => {
    // given: a measured skill and a fresh baseline path
    // when: `--update` writes the baseline
    // then: the entry records the L1 score, the effect, and the composite
    const root = makeRoot();
    const measurements = makeRoot();
    const baseline = join(makeRoot(), 'baseline.json');
    writeSkill(root, 'alpha', strongSkill('alpha'));
    writeMeasurement(measurements, 'alpha', promptSet({ wins: 3, ties: 0, losses: 0 }));

    const update = runCli([
      '--all',
      root,
      '--update',
      '--baseline',
      baseline,
      '--measurements',
      measurements
    ]);
    const written = JSON.parse(readFileSync(baseline, 'utf8')) as {
      skills: Record<string, { score: number; effect: number | null; composite: number | null }>;
    };
    const measured = scored(runCli(['--all', root, '--json', '--measurements', measurements]))[0];

    expect(update.status).toBe(0);
    expect(written.skills.alpha?.score).toBe(measured?.score);
    expect(written.skills.alpha?.effect).toBe(10);
    expect(written.skills.alpha?.composite).toBe(expectedComposite(measured?.dimensions ?? {}, 10));
  });

  it('when only the recorded effect changes, should still pass `--check`', () => {
    // given: a baseline whose recorded effect is deliberately wrong
    // when: `--check` compares the tree against it
    // then: the L1 ratchet passes because effect is evidence, not a ceiling
    const root = makeRoot();
    const measurements = makeRoot();
    const baseline = join(makeRoot(), 'baseline.json');
    writeSkill(root, 'alpha', strongSkill('alpha'));
    writeMeasurement(measurements, 'alpha', promptSet({ wins: 3, ties: 0, losses: 0 }));
    runCli(['--all', root, '--update', '--baseline', baseline, '--measurements', measurements]);
    const written = JSON.parse(readFileSync(baseline, 'utf8')) as {
      skills: Record<string, { effect: number | null }>;
    };
    const alpha = written.skills.alpha;
    if (alpha === undefined) throw new Error('baseline is missing alpha');
    alpha.effect = 0;
    writeFileSync(baseline, `${JSON.stringify(written, null, 2)}\n`, 'utf8');

    const result = runCli(['--all', root, '--check', '--baseline', baseline]);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('All skills meet the baseline.');
  });
});

describe('a11y - malformed measurements fail with a readable reason', () => {
  it('when the measurement is not valid JSON, should name the file and exit one', () => {
    // given: a measurement file containing broken JSON
    // when: the scorer reads it
    // then: stderr names the file and the parse failure
    const root = makeRoot();
    writeSkill(root, 'alpha', strongSkill('alpha'));
    const file = join(makeRoot(), 'alpha.json');
    writeFileSync(file, '{ not json', 'utf8');

    const result = runCli([join(root, 'alpha'), '--measurements', file]);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('not valid JSON');
    expect(result.stderr).toContain('alpha.json');
  });

  it('when a prompt verdict is unknown, should name the prompt and the allowed values', () => {
    // given: a measurement whose first prompt says "maybe"
    // when: the scorer validates it
    // then: stderr names prompts[0] and the three verdicts
    const root = makeRoot();
    writeSkill(root, 'alpha', strongSkill('alpha'));
    const file = join(makeRoot(), 'alpha.json');
    writeFileSync(
      file,
      JSON.stringify({
        skill: 'alpha',
        rubricVersion: '2026-12-04',
        measuredAt: '2026-12-04T00:00:00.000Z',
        prompts: [{ id: 'p1', verdict: 'maybe', dryRun: false }]
      }),
      'utf8'
    );

    const result = runCli([join(root, 'alpha'), '--measurements', file]);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('prompts[0]');
    expect(result.stderr).toContain('win, loss, or tie');
  });

  it('when the measurement names another skill, should refuse it by name', () => {
    // given: a measurement filed under alpha whose `skill` field says beta
    // when: `--all` reads it for alpha
    // then: stderr names both the measurement skill and the key
    const root = makeRoot();
    const measurements = makeRoot();
    writeSkill(root, 'alpha', strongSkill('alpha'));
    const file = join(measurements, 'alpha.json');
    writeFileSync(
      file,
      JSON.stringify({
        skill: 'beta',
        rubricVersion: '2026-12-04',
        measuredAt: '2026-12-04T00:00:00.000Z',
        prompts: [{ id: 'p1', verdict: 'win', dryRun: false }]
      }),
      'utf8'
    );

    const result = runCli(['--all', root, '--measurements', measurements]);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('"beta"');
    expect(result.stderr).toContain(`"${basename(join(root, 'alpha'))}"`);
  });

  it('when the measurements directory does not exist, should fail instead of guessing', () => {
    // given: a path that is not on disk
    // when: `--all` is asked to read measurements from it
    // then: the run exits one and names the path
    const root = makeRoot();
    writeSkill(root, 'alpha', strongSkill('alpha'));
    const missing = join(makeRoot(), 'nope');

    const result = runCli(['--all', root, '--measurements', missing]);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('measurements directory not found');
    expect(result.stderr).toContain(missing);
  });
});
