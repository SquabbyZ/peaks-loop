/**
 * tests/unit/skills/peaks-maker-skill-quality-scorer.test.ts
 *
 * The bundled L1 scorer is a ruler, not a judge: every check is static, so
 * each arm here fixes an input and reads a deterministic verdict. The real
 * CLI is spawned with `process.execPath` (the script is `.mjs`, so no `.d.ts`
 * is involved) against temporary fixture trees.
 *
 * Dimensions:
 *   - render:      the `--json` envelope and the human report shape
 *   - behavior:    rubric signals (hygiene strip, dead reference, soft phrases)
 *   - integration: the baseline ratchet over real files and child processes
 *   - a11y:        exit codes and the human-facing failure text
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';

declareDimensions('tests/unit/skills/peaks-maker-skill-quality-scorer.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

const SCRIPT = resolve('skills/peaks-maker/scripts/score.mjs');
const MISSING_CONTRACT_FINDING =
  'd10: missing output contract — add a "## Output contract" section with "- Produces:", "- Format:", "- Validate:" (see skills/peaks-maker/references/skill-quality-rubric.md)';

const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

interface CliResult {
  status: number;
  stdout: string;
  stderr: string;
}

interface SkillResult {
  key: string;
  score: number;
  dimensions: Record<string, number>;
  findings: string[];
  hardFindings: string[];
  readinessFindings: string[];
}

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-sq-'));
  roots.push(root);
  return root;
}

function writeSkill(root: string, relative: string, content: string): void {
  const dir = join(root, relative);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'SKILL.md'), content, 'utf8');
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

function scored(result: CliResult): SkillResult[] {
  const envelope = JSON.parse(result.stdout) as { skills: SkillResult[] };
  return envelope.skills;
}

/** A skill that satisfies every L1 dimension (measured at 98.4). */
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
    '- Confirm the score with the user before you publish.',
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
    'Confirm the score with the user before you promote a release.',
    '',
    '## Examples',
    '',
    'Run `score.mjs --json` for example output; the format is `score: 12.3`.',
    'Use `--check` for a gate and `--force` only for a deliberate rewrite.',
    '',
    '## Out of scope',
    '',
    '- Never score an empty document.',
    '- Do not treat an absolute score as a keep/revert verdict.',
    '- Must not delete a baseline entry silently.',
    '',
    '## Output contract',
    '',
    '- Produces: `report.json` skill quality score envelope',
    '- Format: JSON object with required fields `score` (number), `dimensions` (object), `hardFindings` (string array)',
    '- Validate: `node skills/peaks-maker/scripts/score.mjs --all skills --check` exits 0 with no hard findings',
    ''
  ].join('\n');
}

/** No failure branch, soft phrases, and one dead resource reference. */
function weakSkill(name: string): string {
  return [
    '---',
    `name: ${name}`,
    'description: A helper for documents.',
    'metadata:',
    '  type: skill',
    '---',
    '',
    'Read `.peaks/standards/loop-engineering-guidelines.md`.',
    '',
    '## Workflow',
    '',
    '1. Look at the document.',
    '2. 建议 the user rewrite it.',
    '3. 可以考虑 a different format.',
    '',
    '## Notes',
    '',
    'See `references/missing.md` for details.',
    '灵活应用 the style guide as needed.',
    '',
    '## Summary',
    '',
    'The output should be good.',
    ''
  ].join('\n');
}

/** A shared insert full of penalised phrases; line count proves the strip. */
function hygieneBlock(paddingLines: number): string {
  const padding = Array.from(
    { length: paddingLines },
    (_, index) => `Padding line ${index}: 建议 可以考虑 视情况 灵活应用 As an AI seamlessly.`
  );
  return [
    '',
    '<!-- peaks:loop-hygiene — test block -->',
    '',
    '## Loop hygiene (every turn — MANDATORY)',
    '',
    ...padding,
    '',
    'See `references/hygiene-missing.md` for details.',
    '',
    '<!-- /peaks:loop-hygiene -->',
    ''
  ].join('\n');
}

function writeBaseline(root: string): string {
  const path = join(root, 'baseline.json');
  const result = runCli(['--all', root, '--update', '--baseline', path]);
  expect(result.status).toBe(0);
  return path;
}

describe('render - the scorer envelope', () => {
  it('when a strong skill is scored, should report a high L1-only score', () => {
    // given: a fixture that satisfies every static dimension
    // when: the scorer runs in JSON mode
    // then: the envelope is L1-only and the normalized score is high
    const root = makeRoot();
    writeSkill(root, 'strong-skill', strongSkill('strong-skill'));
    const result = runCli([join(root, 'strong-skill'), '--json']);

    expect(result.status).toBe(0);
    const envelope = JSON.parse(result.stdout) as {
      rubricVersion: string;
      effectMeasured: boolean;
      skills: SkillResult[];
    };
    expect(envelope.rubricVersion).toBe('2026-12-19');
    expect(envelope.effectMeasured).toBe(false);
    expect(envelope.skills[0]?.score).toBeGreaterThanOrEqual(90);
  });

  it('when a weak skill is scored, should report the missing signals as findings', () => {
    // given: a fixture with no failure branch, soft phrases, and a dead ref
    // when: the scorer runs in JSON mode
    // then: the findings name each defect and never contradict the score
    const root = makeRoot();
    writeSkill(root, 'weak-skill', weakSkill('weak-skill'));
    const result = runCli([join(root, 'weak-skill'), '--json']);

    expect(result.status).toBe(0);
    const skill = scored(result)[0];
    expect(skill?.score).toBeLessThan(50);
    expect(skill?.findings).toContain('d3: no explicit "if X fails -> Y" branch');
    expect(skill?.findings.some((finding) => finding.startsWith('d5: soft-phrase density'))).toBe(
      true
    );
    expect(skill?.hardFindings).toContain('dead-reference: references/missing.md (line 18)');
  });
});

describe('behavior - rubric signals decide the score', () => {
  it('when the hygiene block grows, should not change the score at all', () => {
    // given: the same skill with a small and a 400-line shared hygiene insert
    // when: both are scored
    // then: the insert is blanked and the normalized score is identical
    const root = makeRoot();
    const content = strongSkill('strong-skill');
    writeSkill(root, 'small', content.replace('name: strong-skill', 'name: small'));
    writeSkill(
      root,
      'large',
      `${content.replace('name: strong-skill', 'name: large')}${hygieneBlock(400)}`
    );

    const small = scored(runCli([join(root, 'small'), '--json']))[0];
    const large = scored(runCli([join(root, 'large'), '--json']))[0];

    expect(small?.score).toBe(large?.score);
    expect(large?.hardFindings).toEqual([]);
  });

  it('when a referenced resource does not resolve, should make it a hard finding', () => {
    // given: a skill whose `references/missing.md` is not on disk
    // when: the scorer runs
    // then: the dead reference is reported as a hard finding and costs d6
    const root = makeRoot();
    writeSkill(root, 'weak-skill', weakSkill('weak-skill'));
    const skill = scored(runCli([join(root, 'weak-skill'), '--json']))[0];

    expect(skill?.dimensions.d6).toBe(4);
    expect(skill?.hardFindings).toEqual([
      'dead-reference: references/missing.md (line 18)',
      MISSING_CONTRACT_FINDING
    ]);
  });

  it('when a weak skill is compared with a strong one, should score clearly lower', () => {
    // given: two fixtures that differ only in rubric coverage
    // when: both are scored through one `--all` walk
    // then: the strong fixture is more than 40 points ahead
    const root = makeRoot();
    writeSkill(root, 'strong-skill', strongSkill('strong-skill'));
    writeSkill(root, 'weak-skill', weakSkill('weak-skill'));
    const skills = scored(runCli(['--all', root, '--json']));
    const strong = skills.find((entry) => entry.key === 'strong-skill');
    const weak = skills.find((entry) => entry.key === 'weak-skill');

    expect(strong?.score).toBeGreaterThan((weak?.score ?? 0) + 40);
  });
});

describe('integration - the baseline ratchet', () => {
  it('when the baseline matches the measured scores, should pass --check', () => {
    // given: a baseline generated from the current tree
    // when: --check runs without any edit
    // then: every skill is ok and the exit code is zero
    const root = makeRoot();
    writeSkill(root, 'strong-skill', strongSkill('strong-skill'));
    const baseline = writeBaseline(root);

    const result = runCli(['--all', root, '--check', '--baseline', baseline]);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('All skills meet the baseline.');
  });

  it('when a score regresses, should fail --check', () => {
    // given: a blessed baseline
    // when: the skill is replaced by a weaker version
    // then: --check refuses with a score-drop failure
    const root = makeRoot();
    writeSkill(root, 'skill', strongSkill('skill'));
    const baseline = writeBaseline(root);
    writeSkill(root, 'skill', weakSkill('skill'));

    const result = runCli(['--all', root, '--check', '--baseline', baseline]);

    expect(result.status).toBe(1);
    expect(result.stdout).toContain('score dropped');
  });

  it('when a new hard finding appears, should fail --check', () => {
    // given: a baseline with no hard findings
    // when: a dead resource reference is added
    // then: --check refuses with a new-hard-finding failure
    const root = makeRoot();
    writeSkill(root, 'skill', strongSkill('skill'));
    const baseline = writeBaseline(root);
    writeSkill(
      root,
      'skill',
      `${strongSkill('skill')}\nSee \`references/ghost.md\` for details.\n`
    );

    const result = runCli(['--all', root, '--check', '--baseline', baseline]);

    expect(result.status).toBe(1);
    expect(result.stdout).toContain('new hard finding');
  });

  it('when a skill has no baseline entry, should fail --check', () => {
    // given: a baseline written before a second skill existed
    // when: that skill is added and --check runs
    // then: --check refuses the unrecorded skill
    const root = makeRoot();
    writeSkill(root, 'alpha', strongSkill('alpha'));
    const baseline = writeBaseline(root);
    writeSkill(root, 'beta', strongSkill('beta'));

    const result = runCli(['--all', root, '--check', '--baseline', baseline]);

    expect(result.status).toBe(1);
    expect(result.stdout).toContain('no baseline entry');
  });

  it('when a score would drop, should refuse --update until --force is passed', () => {
    // given: a blessed strong skill
    // when: --update runs against a weaker version, then with --force
    // then: the first write is refused and the forced write records the drop
    const root = makeRoot();
    writeSkill(root, 'skill', strongSkill('skill'));
    const baseline = writeBaseline(root);
    const before = JSON.parse(readFileSync(baseline, 'utf8')) as {
      skills: Record<string, { score: number }>;
    };
    const goodScore = before.skills.skill?.score ?? 0;
    writeSkill(root, 'skill', weakSkill('skill'));

    const refused = runCli(['--all', root, '--update', '--baseline', baseline]);
    const afterRefusal = JSON.parse(readFileSync(baseline, 'utf8')) as {
      skills: Record<string, { score: number }>;
    };
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('refusing to update');
    expect(afterRefusal.skills.skill?.score).toBe(goodScore);

    const forced = runCli(['--all', root, '--update', '--baseline', baseline, '--force']);
    const afterForce = JSON.parse(readFileSync(baseline, 'utf8')) as {
      skills: Record<string, { score: number }>;
    };
    expect(forced.status).toBe(0);
    expect(forced.stdout).toContain('WARNING');
    expect(afterForce.skills.skill?.score).toBeLessThan(goodScore);
  });

  it('when --all walks a nested tree, should score every nested skill', () => {
    // given: skills at the root and one level down
    // when: --all runs on the tree
    // then: both keys are present in stable sorted order
    const root = makeRoot();
    writeSkill(root, 'alpha', strongSkill('alpha'));
    writeSkill(root, 'nested/beta', strongSkill('beta'));

    const skills = scored(runCli(['--all', root, '--json']));

    expect(skills.map((entry) => entry.key)).toEqual(['alpha', 'nested/beta']);
  });
});

describe('a11y - exit codes and human-facing text', () => {
  it('when a single skill is scored, should print the readable report', () => {
    // given: a valid skill directory
    // when: the scorer runs without --json
    // then: the report states the L1 boundary and the score, and exits zero
    const root = makeRoot();
    writeSkill(root, 'strong-skill', strongSkill('strong-skill'));

    const result = runCli([join(root, 'strong-skill')]);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('L1 only');
    expect(result.stdout).toContain('strong-skill: ');
    expect(result.stdout).toContain('/100');
  });

  it('when --check fails, should say so per skill and exit non-zero', () => {
    // given: a baseline the current tree no longer meets
    // when: --check runs
    // then: the table marks FAIL and the failures section names the skill
    const root = makeRoot();
    writeSkill(root, 'skill', strongSkill('skill'));
    const baseline = writeBaseline(root);
    writeSkill(root, 'skill', weakSkill('skill'));

    const result = runCli(['--all', root, '--check', '--baseline', baseline]);

    expect(result.status).toBe(1);
    expect(result.stdout).toContain('FAIL');
    expect(result.stdout).toContain('Failures:');
  });

  it('when arguments are invalid, should print the usage and exit one', () => {
    // given: a run with neither a skill directory nor a walk root
    // when: the scorer parses the arguments
    // then: it explains the shape and exits with the argument-failure code
    const result = runCli(['--all']);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('expected exactly one');
    expect(result.stderr).toContain('Usage:');
  });

  it('when a directory has no SKILL.md, should name the missing file', () => {
    // given: an empty directory
    // when: the scorer is pointed at it
    // then: it reports the exact path it expected and exits one
    const root = makeRoot();
    const empty = join(root, 'empty');
    mkdirSync(empty, { recursive: true });

    const result = runCli([empty]);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('no SKILL.md at');
    expect(result.stderr).toContain(join(empty, 'SKILL.md'));
  });
});
