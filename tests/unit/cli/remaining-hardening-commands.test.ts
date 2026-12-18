// tests/unit/cli/remaining-hardening-commands.test.ts
//
// Deterministic hardening for P1/P4/P5: experience-check, reviewer units and
// benchmark-check command contracts (schema, isolation, noise rules, envelopes).
//
// Dimensions covered:
//   - behavior:    service validation branches and exit codes
//   - render:      JSON envelope shape
//   - integration: real filesystem fixtures and the real commander tree
//   - a11y:        failure messages and exit codes

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { parseCliEnvelope, parseCliEnvelopeWith } from '../../../src/cli/cli-envelope.js';
import { createProgram } from '../../../src/cli/program.js';
import { runExperienceCheck } from '../../../src/services/design/experience-check.js';
import { runBenchmarkCheck } from '../../../src/services/quality/quality-benchmark-check.js';
import { buildReviewerManifest } from '../../../src/services/reviewer/reviewer-units.js';
import { declareDimensions } from '../_setup/4dim-template.js';
import { makeCapturedIo } from '../_setup/io.js';

declareDimensions('tests/unit/cli/remaining-hardening-commands.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const roots: string[] = [];

afterEach(() => {
  process.exitCode = 0;
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

const failurePayload = z.looseObject({
  ok: z.boolean().optional(),
  errors: z.array(z.string()).optional()
});

function tempProject(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-hardening-'));
  roots.push(root);
  return root;
}

function writeFile(root: string, rel: string, content: string): string {
  const full = join(root, ...rel.split('/'));
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content, 'utf8');
  return full;
}

async function runCli(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  const program = createProgram(io);
  program.exitOverride();
  await program.parseAsync(['node', 'peaks', ...args]);
  return {
    code: Number(process.exitCode ?? 0),
    stdout: captured.text(),
    stderr: captured.stderrText()
  };
}

function experienceFixture(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: 1,
    surface: 'checkout',
    stage: 'prototype-usability',
    task: 'complete checkout with a saved card',
    proxyEvidence: true,
    highStakes: false,
    metrics: [
      {
        dimension: 'task-success',
        metric: 'completion rate',
        baseline: 'no baseline yet',
        current: 0.92,
        target: '>= 0.90',
        source: 'walkthrough'
      },
      {
        dimension: 'happiness',
        metric: 'SEQ',
        baseline: 'no baseline yet',
        current: 2.7,
        target: '<= 4',
        source: 'questionnaire'
      }
    ],
    evidence: [
      { kind: 'qualitative', summary: 'one backtrack' },
      { kind: 'expert', summary: 'no severity 3-4 issue' }
    ],
    principles: {
      alignment: 'ok',
      balance: 'ok',
      hierarchy: 'ok',
      proximity: 'ok',
      contrast: 'ok',
      repetition: 'ok',
      whitespace: 'ok',
      color: 'ok'
    },
    states: {
      empty: 'not-applicable',
      loading: 'covered',
      error: 'covered',
      disabled: 'covered',
      'hover-focus': 'covered',
      permission: 'not-applicable',
      offline: 'covered',
      'long-content': 'covered'
    },
    findings: [],
    conflicts: [],
    limitations: ['5 participants; proxy evidence'],
    verdict: 'pass',
    ...overrides
  };
}

function benchmarkFixture(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: 1,
    name: 'check',
    question: 'does --fast improve the check command?',
    verdict: 'improvement',
    thresholdPct: 10,
    environment: {
      platform: 'linux',
      arch: 'x64',
      cpu: 'test-cpu',
      memory: '16GB',
      node: '24.12.0',
      hyperfine: '1.19.0',
      commit: 'abc123',
      date: '2026-12-18T10:00:00.000Z'
    },
    commands: { before: 'node bin/peaks.js check', after: 'node bin/peaks.js check --fast' },
    runs: { warmup: 3, count: 10 },
    before: { runs: 10, mean: 100, stddev: 1, median: 100, min: 98, max: 102, exitCode: 0 },
    after: { runs: 10, mean: 60, stddev: 1, median: 60, min: 58, max: 62, exitCode: 0 },
    outliers: { before: 0, after: 0 },
    exports: {
      json: '.peaks/_runtime/s/quality/bench/check.json',
      markdown: '.peaks/_runtime/s/quality/bench/check.md'
    },
    limitations: [],
    ...overrides
  };
}

describe('(behavior) experience-check validates the HEART contract', () => {
  it('when the experience artifact is valid, should accept it as advisory evidence', () => {
    // given: a valid proxy-evidence artifact file inside a project root
    // when: the experience checker validates it
    // then: it succeeds with advisory data and proxy warning
    const root = tempProject();
    writeFile(root, 'design/experience-eval-1.json', JSON.stringify(experienceFixture()));
    const outcome = runExperienceCheck({
      projectRoot: root,
      inputPath: 'design/experience-eval-1.json'
    });

    expect(outcome.ok).toBe(true);
    expect(outcome.errors).toEqual([]);
    expect(outcome.warnings.join('\n')).toContain('proxy evidence');
    expect(outcome.data.verdict).toBe('pass');
  });

  it('when verdict conflicts with severity or triangulation, should report both errors', () => {
    // given: a pass verdict with a severity-4 finding and only one evidence kind
    // when: the experience checker validates it
    // then: both consistency and triangulation errors are reported
    const root = tempProject();
    const bad = experienceFixture({
      verdict: 'pass',
      highStakes: true,
      evidence: [{ kind: 'expert', summary: 'only expert evidence' }],
      findings: [{ severity: 4, summary: 'data loss', evidence: 'screenshot' }]
    });
    writeFile(root, 'design/experience-eval-1.json', JSON.stringify(bad));
    const outcome = runExperienceCheck({
      projectRoot: root,
      inputPath: 'design/experience-eval-1.json'
    });

    expect(outcome.ok).toBe(false);
    const errors = outcome.errors.join('\n');
    expect(errors).toContain('quantitative, qualitative and expert kinds');
    expect(errors).toContain('pass requires no findings');
    expect(errors).toContain('severity-4 finding requires verdict blocked');
  });

  it('when a baseline is missing without proxy evidence, should refuse the claim', () => {
    // given: proxyEvidence false while a metric says no baseline yet
    // when: the experience checker validates it
    // then: it names the missing baseline/proxy conflict
    const root = tempProject();
    writeFile(
      root,
      'design/experience-eval-1.json',
      JSON.stringify(experienceFixture({ proxyEvidence: false }))
    );
    const outcome = runExperienceCheck({
      projectRoot: root,
      inputPath: 'design/experience-eval-1.json'
    });

    expect(outcome.ok).toBe(false);
    expect(outcome.errors.join('\n')).toContain('proxyEvidence is not true');
  });
});

describe('(render) CLI envelopes and exit codes for the hardened commands', () => {
  it('when design experience-check receives a bad artifact, should emit a failure envelope', async () => {
    // given: a project with an invalid experience JSON
    // when: peaks design experience-check runs through the real command tree
    // then: it exits one with the invalid contract code and errors
    const root = tempProject();
    writeFile(root, 'design/experience-eval-1.json', JSON.stringify({ schemaVersion: 2 }));
    const result = await runCli([
      'design',
      'experience-check',
      '--project',
      root,
      '--input',
      'design/experience-eval-1.json',
      '--json'
    ]);
    const envelope = parseCliEnvelopeWith(result.stdout, failurePayload);

    expect(result.code).toBe(1);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('DESIGN_EXPERIENCE_INVALID');
    expect(envelope.data.errors).toContain('schemaVersion must be 1');
  });

  it('when quality benchmark-check receives valid evidence, should return relative change', async () => {
    // given: a project with valid benchmark evidence and export files
    // when: peaks quality benchmark-check runs through the command tree
    // then: it exits zero and reports the measured relative change
    const root = tempProject();
    writeFile(root, '.peaks/_runtime/s/quality/bench/check.json', '{}');
    writeFile(root, '.peaks/_runtime/s/quality/bench/check.md', '# bench');
    writeFile(root, 'bench.json', JSON.stringify(benchmarkFixture()));
    const result = await runCli([
      'quality',
      'benchmark-check',
      '--project',
      root,
      '--input',
      'bench.json',
      '--json'
    ]);
    const payload = z.looseObject({
      advisory: z.literal(true),
      verdict: z.string().nullable(),
      relativeChangePct: z.number().nullable()
    });
    const envelope = parseCliEnvelopeWith(result.stdout, payload);

    expect(result.code, `${result.stdout}\n${result.stderr}`).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.verdict).toBe('improvement');
    expect(envelope.data.relativeChangePct).toBe(-40);
  });

  it('when benchmark evidence is noisy or overlapping, should reject the claim', () => {
    // given: an improvement claim whose after stddev/mean exceeds 5%
    // when: the benchmark checker runs
    // then: it refuses the verdict and names the noise rule
    const root = tempProject();
    writeFile(root, '.peaks/_runtime/s/quality/bench/check.json', '{}');
    writeFile(root, '.peaks/_runtime/s/quality/bench/check.md', '# bench');
    writeFile(
      root,
      'bench.json',
      JSON.stringify(
        benchmarkFixture({
          before: { runs: 10, mean: 100, stddev: 1, median: 100, min: 98, max: 102, exitCode: 0 },
          after: { runs: 10, mean: 60, stddev: 10, median: 60, min: 58, max: 80, exitCode: 0 }
        })
      )
    );
    const outcome = runBenchmarkCheck({ projectRoot: root, inputPath: 'bench.json' });

    expect(outcome.ok).toBe(false);
    expect(outcome.errors.join('\n')).toContain('stddev/mean exceeds 5%');
  });

  it('when benchmark evidence is not-measured without a reason, should ask for it', () => {
    // given: a not-measured verdict without notMeasuredReason
    // when: the benchmark checker runs
    // then: it reports the missing reason and does not claim a pass
    const root = tempProject();
    writeFile(root, '.peaks/_runtime/s/quality/bench/check.json', '{}');
    writeFile(root, '.peaks/_runtime/s/quality/bench/check.md', '# bench');
    writeFile(root, 'bench.json', JSON.stringify(benchmarkFixture({ verdict: 'not-measured' })));
    const outcome = runBenchmarkCheck({ projectRoot: root, inputPath: 'bench.json' });

    expect(outcome.ok).toBe(false);
    expect(outcome.errors.join('\n')).toContain('notMeasuredReason');
  });
});

describe('(integration) reviewer units build a deterministic manifest', () => {
  it('when the working tree has mixed files, should exclude generated paths and group units', () => {
    // given: an injected git slice with source, tests and an excluded lockfile
    // when: buildReviewerManifest groups and templates the reviewable files
    // then: excluded paths are listed and units carry templates and line counts
    const root = tempProject();
    const status =
      ' M src/features/a.ts\n M src/features/b.ts\n M tests/unit/a.test.ts\n M pnpm-lock.yaml\n';
    const outcome = buildReviewerManifest(
      { projectRoot: root, rid: 'rid-1', maxFiles: 8, maxLines: 400 },
      {
        gitReader: () => ({
          changedFiles: status,
          changedFilesReason: null,
          diff: '',
          diffReason: null
        }),
        lineCounter: () =>
          new Map([
            ['src/features/a.ts', 10],
            ['src/features/b.ts', 12],
            ['tests/unit/a.test.ts', 8]
          ])
      }
    );
    const manifest = outcome.manifest;

    expect(outcome.ok).toBe(true);
    expect(manifest?.excluded).toEqual([{ path: 'pnpm-lock.yaml', reason: 'excluded-path' }]);
    expect(manifest?.reviewableCount).toBe(3);
    expect(manifest?.units.map((unit) => unit.files)).toEqual([
      ['src/features/a.ts', 'src/features/b.ts'],
      ['tests/unit/a.test.ts']
    ]);
    expect(manifest?.units[0]?.templates).toContain('typescript-logic');
    expect(manifest?.units[1]?.templates).toContain('test-file');
    expect(manifest?.units[0]?.changedLines).toBe(22);
  });

  it('when max-files is one, should split units and keep deterministic ids', () => {
    // given: three reviewable files and a maxFiles cap of one
    // when: buildReviewerManifest runs
    // then: three identifier-ordered units are returned
    const root = tempProject();
    const outcome = buildReviewerManifest(
      { projectRoot: root, rid: 'rid-1', maxFiles: 1, maxLines: 400 },
      {
        gitReader: () => ({
          changedFiles: '?? src/a.ts\n?? src/b.ts\n?? src/c.ts\n',
          changedFilesReason: null,
          diff: '',
          diffReason: null
        }),
        lineCounter: () => new Map()
      }
    );

    expect(outcome.manifest?.units.map((unit) => unit.id)).toEqual(['unit-1', 'unit-2', 'unit-3']);
  });

  it('when reviewer units runs on a real git fixture, should emit a manifest envelope', async () => {
    // given: a real temp git working tree with one untracked source file
    // when: peaks reviewer units runs through the command tree
    // then: the envelope lists one unit and template for that file
    const root = tempProject();
    writeFile(root, 'src/example.ts', 'export const x = 1;\n');
    execFileSync('git', ['init'], { cwd: root, stdio: 'ignore', windowsHide: true });
    const result = await runCli([
      'reviewer',
      'units',
      '--project',
      root,
      '--rid',
      'rid-1',
      '--json'
    ]);
    const payload = z.looseObject({
      manifest: z.looseObject({
        reviewableCount: z.number(),
        units: z.array(
          z.looseObject({
            id: z.string(),
            files: z.array(z.string()),
            templates: z.array(z.string())
          })
        )
      })
    });
    const envelope = parseCliEnvelopeWith(result.stdout, payload);

    expect(result.code, `${result.stdout}\n${result.stderr}`).toBe(0);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.manifest.reviewableCount).toBe(1);
    const [firstUnit] = envelope.data.manifest.units;
    expect(firstUnit?.files).toEqual(['src/example.ts']);
    expect(firstUnit?.templates).toContain('typescript-logic');
  });
});

describe('(a11y) failure messages name the actionable problem', () => {
  it('when experience-check input is missing, should emit input-missing code', async () => {
    // given: a project root without the named artifact
    // when: peaks design experience-check runs
    // then: it exits one with DESIGN_EXPERIENCE_INPUT_MISSING
    const root = tempProject();
    const result = await runCli([
      'design',
      'experience-check',
      '--project',
      root,
      '--input',
      'design/missing.json',
      '--json'
    ]);
    const envelope = parseCliEnvelope(result.stdout);

    expect(result.code).toBe(1);
    expect(envelope.code).toBe('DESIGN_EXPERIENCE_INPUT_MISSING');
  });

  it('when reviewer units gets a bad max-files value, should name the argument error', async () => {
    // given: a project root and --max-files zero
    // when: peaks reviewer units runs
    // then: it exits one with REVIEWER_UNITS_INVALID_ARGUMENT
    const root = tempProject();
    const result = await runCli([
      'reviewer',
      'units',
      '--project',
      root,
      '--rid',
      'rid-1',
      '--max-files',
      '0',
      '--json'
    ]);
    const envelope = parseCliEnvelope(result.stdout);

    expect(result.code).toBe(1);
    expect(envelope.code).toBe('REVIEWER_UNITS_INVALID_ARGUMENT');
  });
});
