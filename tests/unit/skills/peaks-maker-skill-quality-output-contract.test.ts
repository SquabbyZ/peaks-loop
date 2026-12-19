/**
 * tests/unit/skills/peaks-maker-skill-quality-output-contract.test.ts
 *
 * The output-contract dimension (d10) surface: a skill declares `Produces`,
 * `Format`, and `Validate` in one `## Output contract` section, and the scorer
 * reports d10 in its JSON envelope and human report under rubric 2026-12-19.
 *
 * Dimensions:
 *   - render:      the human report and the documented rubric text
 *   - behavior:    d10 scoring and the weighted normalization
 *   - integration: omitted - the CLI fixture arms live in the gate sibling test
 *   - a11y:        omitted - the failure text is asserted in the gate sibling test
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';

declareDimensions(
  'tests/unit/skills/peaks-maker-skill-quality-output-contract.test.ts',
  ['render', 'behavior'],
  [
    { dim: 'integration', reason: 'the CLI fixture arms live in the gate sibling test' },
    { dim: 'a11y', reason: 'the failure text is asserted in the gate sibling test' }
  ]
);

const SCRIPT = resolve('skills/peaks-maker/scripts/score.mjs');
const DIMENSIONS_MODULE = resolve('skills/peaks-maker/scripts/lib/dimensions.mjs');
const RUBRIC_DOC = resolve('skills/peaks-maker/references/skill-quality-rubric.md');
const MAKER_SKILL = resolve('skills/peaks-maker/SKILL.md');
const REPORT_MODULE = resolve('skills/peaks-maker/scripts/lib/report.mjs');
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

interface DimensionProbe {
  version: string;
  weights: Record<string, number>;
  names: Record<string, string>;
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

function scored(result: CliResult): SkillResult[] {
  return (JSON.parse(result.stdout) as { skills: SkillResult[] }).skills;
}

function probeDimensions(): DimensionProbe {
  const probe = [
    `const m = await import(${JSON.stringify(pathToFileURL(DIMENSIONS_MODULE).href)});`,
    'process.stdout.write(JSON.stringify({ version: m.RUBRIC_VERSION, weights: m.WEIGHTS, names: m.DIMENSION_NAMES }));'
  ].join('\n');
  const stdout = execFileSync(process.execPath, ['--input-type=module', '-e', probe], {
    encoding: 'utf8',
    windowsHide: true
  });
  return JSON.parse(stdout) as DimensionProbe;
}

function assertWeightedNormalization(skill: SkillResult): void {
  let weighted = 0;
  let total = 0;
  for (const [key, weight] of Object.entries(L1_WEIGHTS)) {
    weighted += ((skill.dimensions[key] ?? 0) / 10) * weight;
    total += weight;
  }
  expect(total).toBe(77);
  expect(skill.score).toBe(Math.round((weighted / total) * 1000) / 10);
}

describe('(behavior) d10 scoring and the documented rubric', () => {
  it('when a skill carries a valid output contract, should score d10 ten and match the weighted normalization', () => {
    // given: a fixture with the three output-contract elements
    // when: the scorer runs in JSON mode
    // then: d10 is 10, no d10 finding exists, and score matches the weight table
    const root = makeRoot();
    writeSkill(root, 'strong-skill', fixture('strong-skill'));
    const skill = scored(runCli([join(root, 'strong-skill'), '--json']))[0];
    if (skill === undefined) throw new Error('no skill scored');

    expect(skill.dimensions.d10).toBe(10);
    expect(skill.findings.filter((finding) => finding.startsWith('d10:'))).toEqual([]);
    expect(skill.hardFindings).toEqual([]);
    assertWeightedNormalization(skill);
  });

  it('when the scorer metadata is probed, should expose rubric 2026-12-19, d10 weight 6 and d5 weight 12', () => {
    // given: the shipped dimensions module
    // when: its exported constants are read
    // then: the new dimension key, name, weights and total are the recorded ones
    const probe = probeDimensions();
    expect(probe.version).toBe('2026-12-19');
    expect(probe.version).not.toBe('2026-12-03');
    expect(probe.names.d10).toContain('output contract');
    expect(Object.keys(probe.names)).not.toContain('d8');
    expect(probe.weights.d10).toBe(6);
    expect(probe.weights.d5).toBe(12);
    expect(Object.values(probe.weights).reduce((sum, weight) => sum + weight, 0)).toBe(77);
    expect(Object.keys(probe.weights)).toEqual(Object.keys(probe.names));
  });
});

describe('(render) the report and documented rubric surfaces', () => {
  it('when a skill is rendered for a person, should show the new rubric version, d10 row and weight 6', () => {
    // given: a compliant fixture
    // when: the human-readable report runs for one skill and for the tree
    // then: both headers carry the current rubric and the dimension row is present
    const root = makeRoot();
    writeSkill(root, 'strong-skill', fixture('strong-skill'));

    const single = runCli([join(root, 'strong-skill')]);
    expect(single.status).toBe(0);
    expect(single.stdout).toContain('rubric 2026-12-19');
    expect(single.stdout).toContain('d10 output contract');
    expect(single.stdout).toContain('weight 6');
    expect(single.stdout).toContain('77 points');

    const all = runCli(['--all', root]);
    expect(all.status).toBe(0);
    expect(all.stdout).toContain('rubric 2026-12-19');
  });

  it('when the rubric, peaks-maker skill and report source are read, should match the shipped version and format spec', () => {
    // given: the documented rubric, peaks-maker SKILL.md and report source
    // when: their version and dimension signals are checked
    // then: the rubric is <=250 lines, documents the three labels and carries no old version
    const rubric = readFileSync(RUBRIC_DOC, 'utf8');
    expect(rubric.replace(/\r?\n$/, '').split(/\r?\n/).length).toBeLessThanOrEqual(250);
    expect(rubric).toContain('2026-12-19');
    expect(rubric).not.toContain('2026-12-03');
    for (const marker of ['Output contract', 'Produces', 'Format', 'Validate', '/ 77']) {
      expect(rubric).toContain(marker);
    }
    const maker = readFileSync(MAKER_SKILL, 'utf8');
    expect(maker).toContain('2026-12-19');
    expect(maker).not.toContain('2026-12-03');
    expect(maker).toContain('Output contract');
    const report = readFileSync(REPORT_MODULE, 'utf8');
    expect(report).toContain('RUBRIC_VERSION');
    expect(report).toContain('L1_TOTAL_WEIGHT');
    expect(report).not.toContain('2026-12-03');
  });
});
