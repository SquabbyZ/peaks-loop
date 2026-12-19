/**
 * tests/unit/skills/peaks-maker-skill-quality-output-contract-gate-negative.test.ts
 *
 * The negative half of the output-contract gate: real `score.mjs` CLI runs over
 * temporary fixture trees for a missing, empty, placeholder, or too-weak
 * contract element. Each case asserts the exit code, the failure text naming
 * the skill key, the element and its line, and the d10 score drop.
 *
 * Dimensions:
 *   - integration: the baseline ratchet and CLI runs over temporary fixtures
 *   - render:      omitted - the JSON envelope shape is asserted in the sibling test
 *   - behavior:    omitted - d10 scoring input/return arms live in the sibling test
 *   - a11y:        omitted - the locatable failure text is asserted in the sibling test
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';

declareDimensions(
  'tests/unit/skills/peaks-maker-skill-quality-output-contract-gate-negative.test.ts',
  ['integration'],
  [
    { dim: 'render', reason: 'the JSON envelope shape is asserted in the sibling test' },
    { dim: 'behavior', reason: 'd10 scoring input/return arms live in the sibling test' },
    { dim: 'a11y', reason: 'the locatable failure text is asserted in the sibling test' }
  ]
);

const SCRIPT = resolve('skills/peaks-maker/scripts/score.mjs');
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

function expectMissingElement(label: 'Produces' | 'Format' | 'Validate', lostWeight: number): void {
  const root = makeRoot();
  writeSkill(root, 'strong-skill', fixture('strong-skill'));
  const baseline = writeBaseline(root);
  const without = fixture('strong-skill').replace(new RegExp(`^- ${label}:.*\\n?`, 'm'), '');
  writeSkill(root, 'strong-skill', without);
  const headingLine = lineOfNth(without, /^## Output contract$/, 1);
  const human = runCli(['--all', root, '--check', '--baseline', baseline]);
  expect(human.status).toBe(1);
  expect(human.stdout).toContain(
    `strong-skill: new hard finding: d10: output contract missing ${label} (line ${headingLine})`
  );
  expect(human.stdout).toContain(`add "- ${label}:`);
  expect(human.stdout).toContain('(see skills/peaks-maker/references/skill-quality-rubric.md)');
  for (const other of ['Produces', 'Format', 'Validate']) {
    if (other !== label) expect(human.stdout).not.toContain(`missing ${other}`);
  }
  const json = checkJson(root, baseline);
  expect(json.check.failures.join('\n')).toContain(`missing ${label} (line ${headingLine})`);
  const skill = json.skills[0];
  expect(skill?.hardFindings.some((finding) => finding.includes(`missing ${label}`))).toBe(true);
  expect(skill?.findings.some((finding) => finding.includes(`missing ${label}`))).toBe(true);
  expect(skill?.dimensions.d10).toBe(10 - lostWeight);
}

function expectPlaceholderRejected(
  label: 'Produces' | 'Format' | 'Validate',
  value: string,
  reason: 'empty' | 'a placeholder'
): void {
  const root = makeRoot();
  writeSkill(root, 'strong-skill', fixture('strong-skill'));
  const baseline = writeBaseline(root);
  const edited = setContractValue(fixture('strong-skill'), label, value);
  writeSkill(root, 'strong-skill', edited);
  const labelLine = lineOfNth(edited, new RegExp(`^- ${label}:`), 1);
  const human = runCli(['--all', root, '--check', '--baseline', baseline]);
  expect(human.status).toBe(1);
  expect(human.stdout).toContain(`d10: output contract ${label} is ${reason} (line ${labelLine})`);
  const skill = checkJson(root, baseline).skills[0];
  expect(
    skill?.hardFindings.some(
      (finding) =>
        finding.includes(`${label} is ${reason}`) && finding.includes(`(line ${labelLine})`)
    )
  ).toBe(true);
  expect(skill?.dimensions.d10).toBeLessThan(10);
}

function expectSubstanceLacking(
  label: 'Produces' | 'Format' | 'Validate',
  value: string,
  expected: string[]
): void {
  const root = makeRoot();
  writeSkill(root, 'strong-skill', fixture('strong-skill'));
  const baseline = writeBaseline(root);
  writeSkill(root, 'strong-skill', setContractValue(fixture('strong-skill'), label, value));
  const human = runCli(['--all', root, '--check', '--baseline', baseline]);
  expect(human.status).toBe(1);
  for (const finding of expected) expect(human.stdout).toContain(finding);
  const skill = checkJson(root, baseline).skills[0];
  expect(skill?.dimensions.d10).toBeLessThan(10);
  for (const finding of expected) {
    expect(skill?.findings.some((entry) => entry.startsWith(finding))).toBe(true);
    expect(skill?.hardFindings.some((entry) => entry.startsWith(finding))).toBe(true);
  }
}

describe('(integration) the output contract gate rejects missing, placeholder, and weak elements', () => {
  it('when the Produces element is removed, should fail --check and name the missing element with its line', () => {
    // given: a compliant skill with the Produces element removed
    // when: --check runs
    // then: the failure names the skill, the missing label, the heading line and what to add
    expectMissingElement('Produces', 2);
  });

  it('when the Format element is removed, should fail --check and name the missing element with its line', () => {
    // given: a compliant skill with the Format element removed
    // when: --check runs
    // then: the failure names the skill, the missing label, the heading line and what to add
    expectMissingElement('Format', 3);
  });

  it('when the Validate element is removed, should fail --check and name the missing element with its line', () => {
    // given: a compliant skill with the Validate element removed
    // when: --check runs
    // then: the failure names the skill, the missing label, the heading line and what to add
    expectMissingElement('Validate', 3);
  });

  it('when Produces is empty, should fail --check and name the element and reason', () => {
    // given: a compliant skill whose Produces value is empty
    // when: --check runs
    // then: the finding names the label, the line and the empty reason
    expectPlaceholderRejected('Produces', '', 'empty');
  });

  it('when Validate is a placeholder (N/A), should fail --check and name the element and reason', () => {
    // given: a compliant skill whose Validate value is N/A
    // when: --check runs
    // then: the finding names the label, the line and the placeholder reason
    expectPlaceholderRejected('Validate', 'N/A', 'a placeholder');
  });

  it('when Format is a placeholder (TBD), should fail --check and name the element and reason', () => {
    // given: a compliant skill whose Format value is TBD
    // when: --check runs
    // then: the finding names the label, the line and the placeholder reason
    expectPlaceholderRejected('Format', 'TBD', 'a placeholder');
  });

  it('when Produces is a placeholder (<placeholder>), should fail --check and name the element and reason', () => {
    // given: a compliant skill whose Produces value is <placeholder>
    // when: --check runs
    // then: the finding names the label, the line and the placeholder reason
    expectPlaceholderRejected('Produces', '`<placeholder>`', 'a placeholder');
  });

  it('when Validate is a placeholder (…), should fail --check and name the element and reason', () => {
    // given: a compliant skill whose Validate value is an ellipsis
    // when: --check runs
    // then: the finding names the label, the line and the placeholder reason
    expectPlaceholderRejected('Validate', '…', 'a placeholder');
  });

  it('when Format is a placeholder (<待补>), should fail --check and name the element and reason', () => {
    // given: a compliant skill whose Format value is a Chinese placeholder
    // when: --check runs
    // then: the finding names the label, the line and the placeholder reason
    expectPlaceholderRejected('Format', '`<待补>`', 'a placeholder');
  });

  it('when Produces is a placeholder (an <artifact> here), should fail --check and name the element and reason', () => {
    // given: a compliant skill whose Produces value embeds a placeholder token
    // when: --check runs
    // then: the finding names the label, the line and the placeholder reason
    expectPlaceholderRejected('Produces', 'an <artifact> here', 'a placeholder');
  });

  it('when Produces lacks substance, should fail --check and name the missing signal', () => {
    // given: a compliant skill whose Produces value names no artifact
    // when: --check runs
    // then: the expected missing-signal finding appears in the failure and hard findings
    expectSubstanceLacking('Produces', 'a description with no artifact', [
      'd10: output contract Produces names no concrete artifact'
    ]);
  });

  it('when Format names only Markdown, should fail --check and name the missing signal', () => {
    // given: a compliant skill whose Format value names no field, type, or structure
    // when: --check runs
    // then: the expected missing-signal finding appears in the failure and hard findings
    expectSubstanceLacking('Format', 'Markdown', [
      'd10: output contract Format names no field, type, or structure'
    ]);
  });

  it('when Format has just words, should fail --check and name the missing signal', () => {
    // given: a compliant skill whose Format value names neither concrete format nor structure
    // when: --check runs
    // then: both expected missing-signal findings appear in the failure and hard findings
    expectSubstanceLacking('Format', 'just words here', [
      'd10: output contract Format names no concrete format',
      'd10: output contract Format names no field, type, or structure'
    ]);
  });

  it('when Validate gives no concrete check, should fail --check and name the missing signal', () => {
    // given: a compliant skill whose Validate value gives no concrete check
    // when: --check runs
    // then: the expected missing-signal finding appears in the failure and hard findings
    expectSubstanceLacking('Validate', 'looks good', [
      'd10: output contract Validate gives no concrete check'
    ]);
  });
});
