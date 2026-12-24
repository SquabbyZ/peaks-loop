// tests/unit/cli/commands/perf-vitals-commands.test.ts
//
// `peaks perf vitals script|summary`: reporter generation, safe project-root
// output, idempotent overwrite rules, JSON/JSONL p75 summary and error envelopes.
// Dimensions covered: behavior, integration, render, a11y.

import { Command } from 'commander';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import { registerPerfCommands } from '../../../../src/cli/commands/perf-commands.js';

declareDimensions('tests/unit/cli/commands/perf-vitals-commands.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data?: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

const roots: string[] = [];
let savedExitCode: string | number | null | undefined;

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-vitals-cmds-'));
  roots.push(root);
  return root;
}

async function runVitals(
  args: readonly string[],
  json = true
): Promise<{ captured: CapturedIo; exitCode: number }> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  registerPerfCommands(program, io);
  await program.parseAsync(['perf', 'vitals', ...args, ...(json ? ['--json'] : [])], {
    from: 'user'
  });
  return {
    captured,
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

function parseJson(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

describe('(behavior) script generation and overwrite rules', () => {
  it('when no --out is passed, should return the generated module script in the envelope', async () => {
    // given: a temp project root and a relative endpoint
    // when: perf vitals script runs with --json
    // then: the envelope carries the script, version and byte count without an output path
    const root = makeRoot();
    const { captured, exitCode } = await runVitals([
      'script',
      '--project',
      root,
      '--endpoint',
      '/api/vitals'
    ]);
    expect(exitCode).toBe(0);
    const envelope = parseJson(captured);
    expect(envelope).toMatchObject({
      ok: true,
      command: 'perf.vitals.script',
      data: { format: 'module', endpoint: '/api/vitals', outPath: null, written: false }
    });
    expect(String(envelope.data?.['script'])).toContain("from 'web-vitals'");
    expect(String(envelope.data?.['script'])).toContain('onLCP(report);');
    expect(Number(envelope.data?.['bytes'])).toBeGreaterThan(0);
  });

  it('when --out is passed twice, should write once and refuse an unforced content change', async () => {
    // given: a temp project root and a reporter path inside it
    // when: script writes, repeats, then the file is edited and written again with and without force
    // then: the second run is unchanged and only --force replaces different content
    const root = makeRoot();
    const base = [
      'script',
      '--project',
      root,
      '--endpoint',
      'https://example.test/vitals',
      '--format',
      'iife',
      '--out',
      'src/vitals-reporter.js'
    ];
    const first = await runVitals(base);
    expect(first.exitCode).toBe(0);
    const firstEnvelope = parseJson(first.captured);
    expect(firstEnvelope.data?.['written']).toBe(true);
    expect(firstEnvelope.data?.['changed']).toBe(true);
    const target = join(root, 'src', 'vitals-reporter.js');
    expect(existsSync(target)).toBe(true);

    const second = await runVitals(base);
    const secondEnvelope = parseJson(second.captured);
    expect(second.exitCode).toBe(0);
    expect(secondEnvelope.data).toMatchObject({ written: false, changed: false });

    writeFileSync(target, 'custom content', 'utf8');
    const refused = await runVitals(base);
    expect(refused.exitCode).toBe(1);
    expect(parseJson(refused.captured).code).toBe('VITALS_OUT_EXISTS');
    const forced = await runVitals([...base, '--force']);
    expect(forced.exitCode).toBe(0);
    expect(readFileSync(target, 'utf8')).toContain('var webVitals=');
  });
});

describe('(integration) project-root containment and summary input', () => {
  it('when --out escapes the project root, should refuse without writing outside it', async () => {
    // given: a temp project root and a traversing output path
    // when: perf vitals script runs with --out ../escape.js
    // then: it exits 1 with VITALS_OUT_PATH_ESCAPE and writes nothing
    const root = makeRoot();
    const { captured, exitCode } = await runVitals([
      'script',
      '--project',
      root,
      '--endpoint',
      '/api/vitals',
      '--out',
      '../escape.js'
    ]);
    expect(exitCode).toBe(1);
    expect(parseJson(captured).code).toBe('VITALS_OUT_PATH_ESCAPE');
    expect(existsSync(join(root, '..', 'escape.js'))).toBe(false);
  });

  it('when a JSONL field file is summarized, should report p75 and ratings in the envelope', async () => {
    // given: a JSONL file with two LCP records and one CLS record inside the root
    // when: perf vitals summary runs with --json
    // then: the p75 values, ratings and missing metrics are returned
    const root = makeRoot();
    writeFileSync(
      join(root, 'vitals.jsonl'),
      [
        '{"name":"LCP","value":2000}',
        '{"name":"LCP","value":5000}',
        '{"name":"CLS","value":0.08}'
      ].join('\n'),
      'utf8'
    );
    const { captured, exitCode } = await runVitals([
      'summary',
      '--project',
      root,
      '--input',
      'vitals.jsonl'
    ]);
    expect(exitCode).toBe(0);
    const envelope = parseJson(captured);
    expect(envelope).toMatchObject({ ok: true, command: 'perf.vitals.summary' });
    expect(envelope.data).toMatchObject({
      totalRecords: 3,
      missingMetrics: ['INP', 'FCP', 'TTFB']
    });
    const metrics = envelope.data?.['metrics'] as Array<Record<string, unknown>>;
    expect(metrics.find((metric) => metric['name'] === 'LCP')).toMatchObject({
      p75: 5000,
      rating: 'poor'
    });
    expect(metrics.find((metric) => metric['name'] === 'CLS')).toMatchObject({
      p75: 0.08,
      rating: 'good'
    });
  });
});

describe('(render) human output', () => {
  it('when --json is absent, should print the data object without an envelope wrapper', async () => {
    // given: a temp root and a single metric JSON file
    // when: perf vitals summary runs without --json
    // then: stdout is pretty JSON data and stderr stays empty
    const root = makeRoot();
    writeFileSync(join(root, 'vitals.json'), '[{"name":"INP","value":120}]', 'utf8');
    const { captured, exitCode } = await runVitals(
      ['summary', '--project', root, '--input', 'vitals.json'],
      false
    );
    expect(exitCode).toBe(0);
    expect(captured.stderrText()).toBe('');
    const parsed = JSON.parse(captured.text().split('\nnext:')[0] as string) as Envelope['data'];
    expect(parsed).toMatchObject({
      totalRecords: 1,
      missingMetrics: ['LCP', 'CLS', 'FCP', 'TTFB']
    });
  });
});

describe('(a11y) refused inputs and exit codes', () => {
  it('when format, sample rate or endpoint is invalid, should fail with the matching code', async () => {
    // given: three invalid option combinations
    // when: perf vitals script runs for each
    // then: each exits 1 with a stable error code and nextActions stays an array
    const root = makeRoot();
    const cases: ReadonlyArray<{ args: string[]; code: string }> = [
      { args: ['--endpoint', '/api/v', '--format', 'umd'], code: 'VITALS_FORMAT_INVALID' },
      {
        args: ['--endpoint', '/api/v', '--sample-rate', '101'],
        code: 'VITALS_SAMPLE_RATE_INVALID'
      },
      { args: ['--endpoint', 'javascript:alert(1)'], code: 'VITALS_ENDPOINT_INVALID' }
    ];
    for (const entry of cases) {
      const { captured, exitCode } = await runVitals(['script', '--project', root, ...entry.args]);
      expect(exitCode).toBe(1);
      const envelope = parseJson(captured);
      expect(envelope.ok).toBe(false);
      expect(envelope.code).toBe(entry.code);
      expect(Array.isArray(envelope.nextActions)).toBe(true);
    }
  });

  it('when summary input is missing or malformed, should exit 1 without claiming a pass', async () => {
    // given: a missing input path and a malformed JSON file
    // when: perf vitals summary runs for each
    // then: each returns ok false and a non-zero exit code
    const root = makeRoot();
    const missing = await runVitals(['summary', '--project', root, '--input', 'missing.json']);
    expect(missing.exitCode).toBe(1);
    expect(parseJson(missing.captured).ok).toBe(false);

    writeFileSync(join(root, 'bad.jsonl'), '{oops', 'utf8');
    const malformed = await runVitals(['summary', '--project', root, '--input', 'bad.jsonl']);
    expect(malformed.exitCode).toBe(1);
    const envelope = parseJson(malformed.captured);
    expect(envelope.code).toBe('VITALS_SUMMARY_INVALID_JSON');
    expect(envelope.nextActions.length).toBeGreaterThan(0);
  });
});
