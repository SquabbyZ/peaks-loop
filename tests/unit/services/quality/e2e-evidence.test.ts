// tests/unit/services/quality/e2e-evidence.test.ts
//
// MVU 6: the argv the e2e check builds, the real runner's failure arm, and the
// evidence it writes. The evidence is repeatable, bounded (no full model
// transcript, no secret) and confined to the project.
//
// Dimensions covered:
//   - integration: the exact argv and the real default runner's failure arm
//   - render:      the evidence document is repeatable and bounded
//   - behavior:    omitted — e2e-check.test.ts owns the verdict arms
//   - a11y:        omitted — the CLI envelope test asserts exit codes and messages

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import {
  REPLAY,
  fixedRunner,
  healedStep,
  reportDocument,
  selfStep,
  testResult
} from '../../_setup/e2e-report.js';
import { loadQualityConfig } from '~/src/services/quality/quality-config.js';
import { runE2eCheck } from '~/src/services/quality/quality-e2e.js';
import {
  buildE2eCheckArgs,
  childEnv,
  defaultE2eSuiteRunner
} from '~/src/services/quality/quality-e2e-run.js';
import type { E2eSuiteRunner } from '~/src/services/quality/quality-e2e-types.js';
import type { QualityCheckReport, QualityConfig } from '~/src/services/quality/quality-types.js';

declareDimensions(
  'tests/unit/services/quality/e2e-evidence.test.ts',
  ['integration', 'render'],
  [
    { dim: 'behavior', reason: 'e2e-check.test.ts owns the verdict arms' },
    { dim: 'a11y', reason: 'the CLI envelope test asserts exit codes and messages' }
  ]
);

const NOW = new Date('2026-12-13T06:00:00.000Z');
const ws = withTmpWorkspacePerTest('peaks-e2e-evidence-');

function root(): string {
  return ws().path;
}

function write(rootDir: string, rel: string, content: string): void {
  const file = join(rootDir, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, 'utf8');
}

function config(e2e: unknown): QualityConfig {
  write(root(), '.peaks/quality/config.json', `${JSON.stringify({ e2e }, null, 2)}\n`);
  return loadQualityConfig(root());
}

function run(input: { e2e: unknown; runner: E2eSuiteRunner }): Promise<QualityCheckReport> {
  return runE2eCheck({
    projectRoot: root(),
    config: config(input.e2e),
    releaseId: 'rel-1',
    stage: 'pre-release',
    now: NOW,
    runner: input.runner
  });
}

describe('(integration) the argv is exact and the real runner fails closed', () => {
  it('when replay, should pass --strict-cache and never --no-cache', () => {
    // given: a replay suite
    // when: the argv is built
    // then: it asks for a strict replay and no model trace
    const projectRoot = root();
    const args = buildE2eCheckArgs({
      projectRoot,
      file: join(projectRoot, 'e2e/smoke.e2e.ts'),
      mode: 'replay',
      timeoutMs: 1234,
      outputDir: '/tmp/peaks-out'
    });
    expect(args.slice(0, 2)).toEqual(['run', resolve(projectRoot, 'e2e/smoke.e2e.ts')]);
    expect(args).toContain('--strict-cache');
    expect(args).not.toContain('--no-cache');
    expect(args).not.toContain('--ai-trace');
    expect(args).toEqual(
      expect.arrayContaining([
        '--reporter',
        'json',
        '--output',
        '/tmp/peaks-out',
        '--action-timeout',
        '1234'
      ])
    );
  });

  it('when live, should pass --no-cache and never --strict-cache', () => {
    // given: a live suite
    // when: the argv is built
    // then: it asks to exercise the model without a strict replay
    const projectRoot = root();
    const args = buildE2eCheckArgs({
      projectRoot,
      file: join(projectRoot, 'e2e/checkout.e2e.ts'),
      mode: 'live',
      timeoutMs: 2000,
      outputDir: '/tmp/peaks-out'
    });
    expect(args).toContain('--no-cache');
    expect(args).not.toContain('--strict-cache');
  });

  it('when the bin is missing, the real runner should fail closed without throwing', async () => {
    // given: a bin path that does not exist
    // when: the real default runner is invoked
    // then: it returns no report and an error, never a pass
    const report = await defaultE2eSuiteRunner({
      projectRoot: root(),
      binPath: join(root(), 'missing-e2e-bin.js'),
      file: join(root(), 'e2e/smoke.e2e.ts'),
      mode: 'replay',
      timeoutMs: 1000
    });
    expect(report.reportFound).toBe(false);
    expect(report.report).toBeNull();
    expect(report.error).toBeTruthy();
    expect(report.exitCode === null || report.exitCode !== 0).toBe(true);
  });

  it('when replay, should strip the provider keys from the child env', () => {
    // given: an environment holding provider keys
    // when: the child env is built for replay
    // then: the keys are gone and unrelated variables stay
    const env = childEnv('replay', { OPENAI_API_KEY: 'x', ANTHROPIC_API_KEY: 'y', PATH: '/bin' });
    expect(env['OPENAI_API_KEY']).toBeUndefined();
    expect(env['ANTHROPIC_API_KEY']).toBeUndefined();
    expect(env['PATH']).toBe('/bin');
  });

  it('when live, should keep the provider keys in the child env', () => {
    // given: an environment holding a provider key
    // when: the child env is built for live
    // then: the key survives
    const env = childEnv('live', { OPENAI_API_KEY: 'x' });
    expect(env['OPENAI_API_KEY']).toBe('x');
  });
});

describe('(render) the e2e evidence is repeatable, bounded and path-confined', () => {
  it('when the same report runs twice, should produce the same result hash', async () => {
    // given: the same injected report on two runs
    // when: both reports are built
    // then: the result hash is identical and the Markdown names the suite
    const { runner } = fixedRunner(
      reportDocument([
        testResult('clean', [selfStep('a')]),
        testResult('healed', [selfStep('b'), healedStep('c')])
      ])
    );
    const first = await run({ e2e: { suites: REPLAY }, runner });
    const second = await run({ e2e: { suites: REPLAY }, runner });
    expect(first.resultHash).toBe(second.resultHash);
    expect(first.evidencePath).toMatch(/^\.peaks\//);
    expect(first.evidencePath?.includes('..')).toBe(false);
    const markdown = readFileSync(
      join(root(), (first.evidencePath ?? '').replace(/\.json$/, '.md')),
      'utf8'
    );
    expect(markdown).toContain('smoke (replay)');
    expect(markdown).toContain('agent-concluded');
  });

  it('when the report carries a transcript, should not store it in the evidence', async () => {
    // given: a report with a model transcript and a secret-looking token
    // when: the evidence is written
    // then: only bounded fields survive; the transcript and secret do not
    const document = reportDocument([testResult('clean', [selfStep('a')])]);
    const run0 = document['run'] as Record<string, unknown>;
    const results = run0['results'] as Array<Record<string, unknown>>;
    const attempts = results[0]?.['attempts'] as Array<Record<string, unknown>>;
    const steps = attempts[0]?.['steps'] as Array<Record<string, unknown>>;
    steps[0] = { ...steps[0], turns: [{ text: 'SECRET-TRANSCRIPT' }] };
    run0['usage'] = { transcript: 'sk-live-SECRET', modelTokens: 999 };
    const report = await run({ e2e: { suites: REPLAY }, runner: fixedRunner(document).runner });
    const json = readFileSync(join(root(), report.evidencePath ?? ''), 'utf8');
    const markdown = readFileSync(
      join(root(), (report.evidencePath ?? '').replace(/\.json$/, '.md')),
      'utf8'
    );
    expect(json).not.toContain('SECRET-TRANSCRIPT');
    expect(json).not.toContain('sk-live-SECRET');
    expect(json).not.toMatch(/"turns"/);
    expect(json).not.toMatch(/"usage"/);
    expect(markdown).not.toContain('SECRET-TRANSCRIPT');
  });

  it('when a runner leaks a secret in its error, should redact it before storing', async () => {
    // given: an injected runner whose error carries bearer and token secrets
    // when: the evidence is written
    // then: the persisted warning is redacted, never the raw secret
    const runner: E2eSuiteRunner = async () => ({
      exitCode: 1,
      report: null,
      reportFound: false,
      error: 'bearer sk-live-SECRET token=SECRET2'
    });
    const report = await run({ e2e: { suites: REPLAY }, runner });
    expect(report.status).toBe('not-run');
    const json = readFileSync(join(root(), report.evidencePath ?? ''), 'utf8');
    expect(json).not.toContain('sk-live-SECRET');
    expect(json).not.toContain('SECRET2');
    expect(json).toContain('[redacted]');
  });
});
