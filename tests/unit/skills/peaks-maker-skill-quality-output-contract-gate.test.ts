/**
 * tests/unit/skills/peaks-maker-skill-quality-output-contract-gate.test.ts
 *
 * The output-contract gate: the real `score.mjs` CLI run over temporary
 * fixture trees. A missing, incomplete, empty, placeholder, duplicated, or
 * too-weak declaration fails --check, enters hardFindings, and its failure
 * text names the skill key, the element, its line when present, and the fix.
 *
 * Dimensions:
 *   - render:      omitted - the JSON envelope shape is asserted in the sibling test
 *   - behavior:    omitted - d10 scoring input/return arms live in the sibling test
 *   - integration: the baseline ratchet over the contract gate
 *   - a11y:        exit codes and the locatable failure text
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';

declareDimensions(
  'tests/unit/skills/peaks-maker-skill-quality-output-contract-gate.test.ts',
  ['integration', 'a11y'],
  [
    { dim: 'render', reason: 'the JSON envelope shape is asserted in the sibling test' },
    { dim: 'behavior', reason: 'd10 scoring input/return arms live in the sibling test' }
  ]
);

const SCRIPT = resolve('skills/peaks-maker/scripts/score.mjs');
const MISSING_CONTRACT_FINDING =
  'd10: missing output contract — add a "## Output contract" section with "- Produces:", "- Format:", "- Validate:" (see skills/peaks-maker/references/skill-quality-rubric.md)';
const CONTRACT_LINES = [
  '- Produces: `report.json` skill quality score envelope',
  '- Format: JSON object with required fields `score` (number), `dimensions` (object), `hardFindings` (string array)',
  '- Validate: `node skills/peaks-maker/scripts/score.mjs --all skills --check` exits 0 with no hard findings'
];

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
}

interface CheckEnvelope {
  ok: boolean;
  rubricVersion: string;
  skills: SkillResult[];
  check: { baseline: string; failures: string[] };
}

const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-sq-contract-'));
  roots.push(root);
  return root;
}

function fixture(name: string): string {
  return [
    '---',
    `name: ${name}`,
    'description: Check skill contracts. Use when the user asks for a skill quality check.',
    '---',
    '',
    '# Test skill',
    '',
    'Read `.peaks/standards/loop-engineering-guidelines.md` before acting.',
    '',
    '## Workflow',
    '',
    '1. Read the `SKILL.md` input and write `report.json`.',
    '2. Validate `report.json` and emit the score.',
    '3. Report the outcome to the caller.',
    '',
    '## Output contract',
    CONTRACT_LINES.join('\n'),
    ''
  ].join('\n');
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

function writeBaseline(root: string): string {
  const path = join(root, 'baseline.json');
  const result = runCli(['--all', root, '--update', '--baseline', path]);
  expect(result.status).toBe(0);
  return path;
}

function setContractValue(text: string, label: string, value: string): string {
  return text.replace(new RegExp(`^- ${label}:.*$`, 'm'), `- ${label}: ${value}`);
}

function withoutContract(text: string): string {
  return text.replace(/## Output contract[\s\S]*$/, '');
}

function lineOfNth(text: string, pattern: RegExp, nth: number): number {
  const lines = text.split('\n');
  let count = 0;
  for (let index = 0; index < lines.length; index += 1) {
    if (pattern.test(lines[index] ?? '')) {
      count += 1;
      if (count === nth) return index + 1;
    }
  }
  throw new Error(`pattern not found (${nth}): ${String(pattern)}`);
}

function checkJson(root: string, baseline: string): CheckEnvelope {
  return JSON.parse(
    runCli(['--all', root, '--check', '--baseline', baseline, '--json']).stdout
  ) as CheckEnvelope;
}

describe('(integration) the output contract gate', () => {
  it('when a compliant skill is checked against its baseline, should exit zero with ok true', () => {
    // given: a compliant fixture and a baseline written from it
    // when: --check runs in human and JSON modes
    // then: both succeed and no d10 finding is reported
    const root = makeRoot();
    writeSkill(root, 'strong-skill', fixture('strong-skill'));
    const baseline = writeBaseline(root);
    const human = runCli(['--all', root, '--check', '--baseline', baseline]);
    expect(human.status).toBe(0);
    expect(human.stdout).toContain('All skills meet the baseline.');
    const json = checkJson(root, baseline);
    expect(json.ok).toBe(true);
    expect(json.check.failures).toEqual([]);
    expect(json.skills[0]?.dimensions.d10).toBe(10);
  });

  it('when the output contract section is removed, should fail --check and name the skill and missing contract', () => {
    // given: a baseline written from a compliant skill, then the section removed
    // when: --check runs in human and JSON modes
    // then: both exit 1 and name the skill and the missing output contract
    const root = makeRoot();
    writeSkill(root, 'strong-skill', fixture('strong-skill'));
    const baseline = writeBaseline(root);
    writeSkill(root, 'strong-skill', withoutContract(fixture('strong-skill')));
    const human = runCli(['--all', root, '--check', '--baseline', baseline]);
    expect(human.status).toBe(1);
    expect(human.stdout).toContain('strong-skill: new hard finding: d10: missing output contract');
    expect(human.stdout).toContain('(see skills/peaks-maker/references/skill-quality-rubric.md)');
    expect(MISSING_CONTRACT_FINDING).not.toContain('(line ');
    const json = checkJson(root, baseline);
    expect(json.ok).toBe(false);
    expect(json.check.failures.join('\n')).toContain(
      'strong-skill: new hard finding: d10: missing output contract'
    );
    const skill = json.skills[0];
    expect(skill?.dimensions.d10).toBe(0);
    expect(skill?.findings).toContain(MISSING_CONTRACT_FINDING);
    expect(skill?.hardFindings).toContain(MISSING_CONTRACT_FINDING);
  });

  it('when a section is duplicated, should fail closed at the second section line', () => {
    // given: a second `## Output contract` section appended to a compliant skill
    // when: the scorer runs
    // then: d10 is 0 and the finding names the duplicate section line
    const root = makeRoot();
    const second = ['', '## Output contract', '', ...CONTRACT_LINES, ''].join('\n');
    const text = `${fixture('strong-skill')}${second}`;
    writeSkill(root, 'strong-skill', text);
    const secondLine = lineOfNth(text, /^## Output contract$/, 2);
    const result = runCli([join(root, 'strong-skill'), '--json']);
    const skill = (JSON.parse(result.stdout) as { skills: SkillResult[] }).skills[0];
    expect(skill?.dimensions.d10).toBe(0);
    expect(skill?.findings).toContain(
      `d10: duplicate output contract section (line ${secondLine}) — keep exactly one "## Output contract" section`
    );
  });

  it('when a label is duplicated, should invalidate that element and name its line', () => {
    // given: a compliant skill with a second Validate line inside the section
    // when: the scorer runs
    // then: the duplicate finding names the repeated label and line, and d10 drops
    const root = makeRoot();
    const text = `${fixture('strong-skill').trimEnd()}\n- Validate: \`node check.mjs\` exits 0\n`;
    writeSkill(root, 'strong-skill', text);
    const duplicateLine = lineOfNth(text, /^- Validate:/, 2);
    const result = runCli([join(root, 'strong-skill'), '--json']);
    const skill = (JSON.parse(result.stdout) as { skills: SkillResult[] }).skills[0];
    expect(skill?.findings).toContain(
      `d10: duplicate Validate element (line ${duplicateLine}) — keep exactly one "- Validate:" line`
    );
    expect(skill?.dimensions.d10).toBeLessThan(10);
  });

  it('when the heading is written as a level-3 heading, should fail closed as missing', () => {
    // given: a compliant section whose heading uses `###`
    // when: the scorer runs
    // then: the contract is reported missing and d10 is 0
    const root = makeRoot();
    writeSkill(
      root,
      'strong-skill',
      fixture('strong-skill').replace('## Output contract', '### Output contract')
    );
    const result = runCli([join(root, 'strong-skill'), '--json']);
    const skill = (JSON.parse(result.stdout) as { skills: SkillResult[] }).skills[0];
    expect(skill?.dimensions.d10).toBe(0);
    expect(skill?.findings).toContain(MISSING_CONTRACT_FINDING);
  });

  it('when a label sits outside the section, should not count it', () => {
    // given: a skill whose Validate line is moved before the section heading
    // when: the scorer runs
    // then: Validate is reported missing and the displaced line is ignored
    const root = makeRoot();
    const base = fixture('strong-skill');
    const validateLine = /^- Validate:.*$/m.exec(base)?.[0] ?? '';
    const moved = base
      .replace(/^- Validate:.*\n?/m, '')
      .replace('## Output contract', `${validateLine}\n\n## Output contract`);
    writeSkill(root, 'strong-skill', moved);
    const result = runCli([join(root, 'strong-skill'), '--json']);
    const skill = (JSON.parse(result.stdout) as { skills: SkillResult[] }).skills[0];
    expect(skill?.dimensions.d10).toBeLessThan(10);
    expect(
      skill?.findings.some((finding) => finding.includes('output contract missing Validate'))
    ).toBe(true);
  });

  it('when the elements are wrapped in a fenced code block, should fail closed as missing elements', () => {
    // given: a skill whose section carries the three labels inside a ``` block
    // when: the scorer runs
    // then: all three elements are reported missing and d10 is 2 (section only)
    const root = makeRoot();
    const base = fixture('strong-skill');
    const fenced = ['## Output contract', '', '```markdown', ...CONTRACT_LINES, '```', ''].join(
      '\n'
    );
    const text = `${base.slice(0, base.indexOf('## Output contract'))}${fenced}`;
    writeSkill(root, 'strong-skill', text);
    const result = runCli([join(root, 'strong-skill'), '--json']);
    const skill = (JSON.parse(result.stdout) as { skills: SkillResult[] }).skills[0];
    expect(skill?.dimensions.d10).toBe(2);
    for (const label of ['Produces', 'Format', 'Validate']) {
      expect(
        skill?.findings.some((finding) => finding.includes(`output contract missing ${label}`))
      ).toBe(true);
    }
  });

  it('when the same failing check runs twice, should return identical exit codes and output', () => {
    // given: a failing fixture (contract removed) and its baseline
    // when: the same command runs twice in human mode and twice in JSON mode
    // then: both pairs are byte-identical
    const root = makeRoot();
    writeSkill(root, 'strong-skill', fixture('strong-skill'));
    const baseline = writeBaseline(root);
    writeSkill(root, 'strong-skill', withoutContract(fixture('strong-skill')));
    const args = ['--all', root, '--check', '--baseline', baseline];
    const humanA = runCli(args);
    const humanB = runCli(args);
    expect(humanA.status).toBe(1);
    expect(humanB).toEqual(humanA);
    const jsonA = runCli([...args, '--json']);
    const jsonB = runCli([...args, '--json']);
    expect(jsonA.status).toBe(1);
    expect(jsonB).toEqual(jsonA);
  });

  it('when a contract defect is fixed after the baseline recorded it, should refuse --update until --force', () => {
    // given: a baseline that recorded the missing-contract hard finding
    // when: the skill is fixed and --update runs without and with --force
    // then: the plain update is refused and the forced update prints a WARNING
    const root = makeRoot();
    writeSkill(root, 'strong-skill', withoutContract(fixture('strong-skill')));
    const baseline = writeBaseline(root);
    writeSkill(root, 'strong-skill', fixture('strong-skill'));
    const refused = runCli(['--all', root, '--update', '--baseline', baseline]);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('refusing to update');
    expect(refused.stderr).toContain('would drop hard finding');
    expect(refused.stderr).toContain('d10: missing output contract');
    const forced = runCli(['--all', root, '--update', '--baseline', baseline, '--force']);
    expect(forced.status).toBe(0);
    expect(forced.stdout).toContain('WARNING');
  });
});

describe('(a11y) the contract failure is locatable', () => {
  it('when an element is empty, should name the key, label, line and fix hint in the human report', () => {
    // given: a fixture whose Format value is empty
    // when: --check runs in human mode
    // then: the failure text carries the key, the label, its line and the fill hint
    const root = makeRoot();
    writeSkill(root, 'strong-skill', fixture('strong-skill'));
    const baseline = writeBaseline(root);
    const edited = setContractValue(fixture('strong-skill'), 'Format', '');
    writeSkill(root, 'strong-skill', edited);
    const labelLine = lineOfNth(edited, /^- Format:/, 1);
    const result = runCli(['--all', root, '--check', '--baseline', baseline]);
    expect(result.status).toBe(1);
    expect(result.stdout).toContain(
      `strong-skill: new hard finding: d10: output contract Format is empty (line ${labelLine})`
    );
    expect(result.stdout).toContain('fill "- Format: <format name plus required fields/types>"');
  });
});
