/**
 * tests/unit/skills/peaks-maker-skill-quality-readiness-parity.test.ts
 *
 * The bundled scorer cannot import TypeScript, so `scripts/lib/readiness.mjs`
 * is a deliberate reimplementation of
 * `src/services/standards/loop-engineering-readiness-lint.ts`. Two copies of
 * one gate is exactly the shape that drifted in the past (the bash hook and
 * the CLI disagreed on 6 of 10 spellings while each was individually green),
 * so this file holds both implementations to the same verdict and the same
 * finding strings over the repository's real skill corpus.
 *
 * Dimensions:
 *   - render: omitted - neither implementation renders anything; the findings
 *     array is the entire output and is asserted in behavior/integration
 *   - behavior: synthetic texts that exercise each of the four rules
 *   - integration: every SKILL.md under `skills/`, through the real child process
 *   - a11y: omitted - the finding text is asserted byte-for-byte against the
 *     canonical lint, so human-facing wording has no separate surface
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { lintSkillLoopEngineeringReadiness } from '../../../src/services/standards/loop-engineering-readiness-lint.js';

declareDimensions(
  'tests/unit/skills/peaks-maker-skill-quality-readiness-parity.test.ts',
  ['behavior', 'integration'],
  [
    {
      dim: 'render',
      reason: 'neither lint renders an artifact; its findings array is the whole output'
    },
    {
      dim: 'a11y',
      reason:
        'finding text is asserted byte-for-byte against the canonical lint, so the human-facing wording has no separate surface'
    }
  ]
);

const SKILLS_ROOT = resolve('skills');
const DETECTOR = pathToFileURL(resolve('skills/peaks-maker/scripts/lib/readiness.mjs')).href;

/**
 * One child process imports the shipped detector and lints every directory and
 * every raw text passed in. Importing the `.mjs` from this TypeScript file
 * would need a hand-written `.d.ts`; spawning it keeps the test on the real
 * module without one.
 */
const PROBE = [
  'const { readFileSync } = await import("node:fs");',
  'const detector = await import(process.argv[1]);',
  'const dirs = JSON.parse(process.argv[2]);',
  'const texts = JSON.parse(process.argv[3]);',
  'const byDir = {};',
  'for (const dir of dirs) {',
  '  byDir[dir] = detector.lintReadiness(readFileSync(dir + "/SKILL.md", "utf8"));',
  '}',
  'const byText = texts.map((text) => detector.lintReadiness(text));',
  'process.stdout.write(JSON.stringify({ byDir, byText }));'
].join('\n');

interface DetectorOutput {
  byDir: Record<string, string[]>;
  byText: string[][];
}

function runDetector(dirs: string[], texts: string[]): DetectorOutput {
  const stdout = execFileSync(
    process.execPath,
    ['--input-type=module', '-e', PROBE, DETECTOR, JSON.stringify(dirs), JSON.stringify(texts)],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] as const, windowsHide: true }
  );
  return JSON.parse(stdout) as DetectorOutput;
}

/**
 * The findings that decide `ok`.
 *
 * Rule 4 is advisory in the canonical lint: `ok` stays true when plain-language
 * findings are the only ones, while the findings array still carries them. The
 * bundled mirror returns the same array, so the verdict comparison below has to
 * mirror the same exception rather than count every finding.
 */
function gatingFindings(findings: string[]): string[] {
  return findings.filter((finding) => !finding.startsWith('plain-language-at-judgment:'));
}

/** Every directory under `skills/` that carries a SKILL.md. */
function skillDirectories(): string[] {
  const found: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      const full = join(dir, entry.name);
      if (existsSync(join(full, 'SKILL.md'))) found.push(full);
      walk(full);
    }
  };
  walk(SKILLS_ROOT);
  return found.sort();
}

describe('behavior - the two lints read one text the same way', () => {
  it('when a text exercises a rule, should return byte-identical findings', () => {
    // given: texts for the verb rule, the JSON rule, both allowlists, empty
    //        input, and a hygiene block that must be stripped
    // when: both implementations lint each text
    // then: verdict and finding strings agree exactly
    const cases = [
      'Run `peaks deploy --now` to ship it.\n',
      'Run `peaks promote my-bee` after review.\n',
      'Edit the manifest to add a field.\n',
      'The manifest is written by the CLI; see manifest schema.\n',
      '',
      'See .peaks/standards/loop-engineering-guidelines.md.\n',
      'Question: which slice should we ship?\n',
      'Question: which slice (这一小步) should we ship?\n',
      [
        '| Option | What it does |',
        '|---|---|',
        '| Continue from the current gate | keep it |',
        ''
      ].join('\n'),
      [
        'See .peaks/standards/loop-engineering-guidelines.md.',
        '<!-- peaks:loop-hygiene -->',
        'Run `peaks deploy --now`',
        '<!-- /peaks:loop-hygiene -->',
        ''
      ].join('\n')
    ];
    const detected = runDetector([], cases).byText;

    cases.forEach((text, index) => {
      const canonical = lintSkillLoopEngineeringReadiness(text);
      expect(detected[index], `case ${index}`).toEqual(canonical.findings);
      expect(gatingFindings(detected[index] ?? []).length === 0, `case ${index}`).toBe(
        canonical.ok
      );
    });
  });
});

describe('integration - the repository corpus', () => {
  it('when the repository skills are linted, should agree on every verdict', () => {
    // given: every SKILL.md under skills/
    // when: the shipped detector and the canonical lint read each file
    // then: every findings array and ok verdict is identical
    const dirs = skillDirectories();
    expect(dirs.length).toBeGreaterThanOrEqual(30);
    const detected = runDetector(dirs, []).byDir;

    for (const dir of dirs) {
      const text = readFileSync(join(dir, 'SKILL.md'), 'utf8');
      const canonical = lintSkillLoopEngineeringReadiness(text);
      expect(detected[dir], dir).toEqual(canonical.findings);
      expect(gatingFindings(detected[dir] ?? []).length === 0, dir).toBe(canonical.ok);
    }
  });

  it('when the corpus is compared, should still catch a real finding', () => {
    // given: a real corpus SKILL.md with its guideline reference removed
    // when: both lints read the mutated text
    // then: both report the missing-guideline-reference finding, so round-trip
    //       agreement is not vacuous now that the shipped corpus is clean
    const dirs = skillDirectories();
    const sample = join(dirs[0] ?? '', 'SKILL.md');
    const text = readFileSync(sample, 'utf8').replace(
      '.peaks/standards/loop-engineering-guidelines.md',
      '.peaks/standards/removed-guidelines.md'
    );
    const detected = runDetector([], [text]).byText[0] ?? [];
    const canonical = lintSkillLoopEngineeringReadiness(text);

    expect(canonical.ok).toBe(false);
    expect(detected).toEqual(canonical.findings);
    expect(detected.some((finding) => finding.startsWith('missing-guideline-reference:'))).toBe(
      true
    );
  });
});
