// tests/unit/cli/commands/slice-decompose-command.test.ts
//
// `peaks slice decompose`: --granularity validation, v1/v2 dispatch, PRD
// reading, artifact writes, --benchmark metadata and the failure envelope.
//
// Dimensions covered: behavior, render, integration, a11y.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';

declareDimensions('tests/unit/cli/commands/slice-decompose-command.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

type ServiceCall = {
  rid: string;
  prd: string;
  root: string;
  opts: Record<string, unknown>;
};

const control = vi.hoisted(() => ({
  v1Calls: [] as ServiceCall[],
  v1Result: null as unknown,
  benchmarkCalls: [] as ServiceCall[],
  benchmark: null as unknown,
  v2Calls: [] as ServiceCall[],
  v2Result: null as unknown,
  throwMessage: null as string | null
}));

vi.mock('../../../../src/services/slice/slice-decompose-service.js', () => ({
  decomposeSlices: async (
    rid: string,
    prd: string,
    root: string,
    opts: Record<string, unknown> = {}
  ) => {
    control.v1Calls.push({ rid, prd, root, opts });
    if (control.throwMessage !== null) throw new Error(control.throwMessage);
    return control.v1Result;
  }
}));

vi.mock('../../../../src/services/slice/slice-benchmark-service.js', () => ({
  decomposeSlicesWithBenchmark: async (
    rid: string,
    prd: string,
    root: string,
    opts: Record<string, unknown> = {}
  ) => {
    control.benchmarkCalls.push({ rid, prd, root, opts });
    if (control.throwMessage !== null) throw new Error(control.throwMessage);
    return { result: control.v1Result, benchmark: control.benchmark };
  }
}));

vi.mock('../../../../src/services/slice/multi-pass-orchestrator.js', () => ({
  decompose: async (rid: string, prd: string, root: string, opts: Record<string, unknown> = {}) => {
    control.v2Calls.push({ rid, prd, root, opts });
    if (control.throwMessage !== null) throw new Error(control.throwMessage);
    return control.v2Result;
  }
}));

import { registerSliceDecomposeCommand } from '../../../../src/cli/commands/slice-decompose-command.js';

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

const roots: string[] = [];
let savedExitCode: string | number | null | undefined;

function makeProject(rid = 'REQ-1', body = '# PRD body\n'): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-slice-decompose-'));
  roots.push(root);
  mkdirSync(join(root, '.peaks', 'prd', 'requests'), { recursive: true });
  writeFileSync(join(root, '.peaks', 'prd', 'requests', `${rid}.md`), body, 'utf8');
  return root;
}

function makeV1Result(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { rid: 'REQ-1', generatedAt: '2026-01-01T00:00:00.000Z', workUnits: [], ...extra };
}

function makeBenchmark(): Record<string, unknown> {
  return {
    rid: 'REQ-1',
    totalMs: 42,
    codegraphQueries: 3,
    p50ConfidenceDistribution: { low: 1, mid: 2, high: 3 },
    inputApproxBytes: { prd: 10 },
    outputJsonBytes: 123,
    capturedAt: '2026-01-01T00:00:00.000Z'
  };
}

async function runDecompose(args: readonly string[]): Promise<{
  stdout: string;
  stderr: string;
  exitCode: number;
}> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  const slice = program.command('slice');
  registerSliceDecomposeCommand(slice, io);
  process.exitCode = 0;
  try {
    await program.parseAsync(['slice', 'decompose', ...args], { from: 'user' });
    const exitCode = typeof process.exitCode === 'number' ? process.exitCode : 0;
    return { stdout: captured.text(), stderr: captured.stderrText(), exitCode };
  } finally {
    process.exitCode = savedExitCode;
  }
}

function parseEnvelope(stdout: string): Envelope {
  return JSON.parse(stdout) as Envelope;
}

beforeEach(() => {
  savedExitCode = process.exitCode;
  control.v1Calls.length = 0;
  control.benchmarkCalls.length = 0;
  control.v2Calls.length = 0;
  control.v1Result = makeV1Result();
  control.v2Result = { schemaVersion: 'v2', rid: 'REQ-1', passes: [] };
  control.benchmark = makeBenchmark();
  control.throwMessage = null;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

describe('behavior — granularity validation and v1/v2 dispatch', () => {
  it('when --granularity is invalid, should fail fast with hints and no service call', async () => {
    // given: a project with a PRD and an unsupported granularity value
    // when: slice decompose runs as JSON
    // then: exit is 1, the data carries the rid/raw project and no service ran
    const root = makeProject();

    const result = await runDecompose([
      'REQ-1',
      '--project',
      root,
      '--granularity',
      'weird',
      '--json'
    ]);

    expect(result.exitCode).toBe(1);
    const envelope = parseEnvelope(result.stdout);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'slice.decompose',
      code: 'SLICE_DECOMPOSE_FAILED',
      message: "Invalid --granularity 'weird'.",
      data: { rid: 'REQ-1', projectRoot: root }
    });
    expect(envelope.nextActions).toContain(
      '--granularity accepts one of: service, file, both, auto'
    );
    expect(control.v1Calls).toHaveLength(0);
    expect(control.v2Calls).toHaveLength(0);
  });

  it('when v1 runs with the default granularity and a pickHint, should write the decomposition file', async () => {
    // given: a PRD on disk and a v1 result carrying a pickHint
    // when: slice decompose runs with --json using defaults
    // then: the file is written, the hint is appended and no refresh option is passed
    const root = makeProject();
    control.v1Result = makeV1Result({ pickHint: 'Consider splitting into 2 picks' });

    const result = await runDecompose(['REQ-1', '--project', root, '--json']);

    expect(result.exitCode).toBe(0);
    const envelope = parseEnvelope(result.stdout);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('slice.decompose');
    const outPath = join(root, '.peaks', 'sc', 'slice-decomposition', 'REQ-1.json');
    expect(envelope.data['outputPath']).toBe(outPath);
    expect(existsSync(outPath)).toBe(true);
    expect(JSON.parse(readFileSync(outPath, 'utf8'))).toEqual({
      rid: 'REQ-1',
      generatedAt: '2026-01-01T00:00:00.000Z',
      workUnits: [],
      pickHint: 'Consider splitting into 2 picks'
    });
    expect(envelope.nextActions).toContain('Consider splitting into 2 picks');
    expect(control.v1Calls).toHaveLength(1);
    expect(control.v1Calls[0]).toEqual({
      rid: 'REQ-1',
      prd: '# PRD body\n',
      root,
      opts: {}
    });
  });

  it('when v1 runs with refresh and no pickHint in human mode, should not emit the hint line', async () => {
    // given: a v1 result without pickHint
    // when: slice decompose runs with --refresh after explicitly passing both
    // then: stdout shows the data JSON and only the standard next actions
    const root = makeProject();
    control.v1Result = makeV1Result();

    const result = await runDecompose([
      'REQ-1',
      '--project',
      root,
      '--granularity',
      'both',
      '--refresh'
    ]);

    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).toContain('"outputPath"');
    expect(result.stdout).toContain('next: Decomposition written to');
    expect(result.stdout).not.toContain('Consider splitting');
    expect(control.v1Calls[0]?.opts).toEqual({ refresh: true });
  });

  it('when --benchmark is passed, should persist the benchmark and attach it', async () => {
    // given: a PRD and a benchmark envelope returned by the service
    // when: slice decompose runs with --benchmark --json (no refresh)
    // then: the benchmark artifact exists, data carries it and the next action formats metrics
    const root = makeProject();

    const result = await runDecompose(['REQ-1', '--project', root, '--benchmark', '--json']);

    expect(result.exitCode).toBe(0);
    const envelope = parseEnvelope(result.stdout);
    expect(envelope.data['benchmark']).toEqual(makeBenchmark());
    const benchmarkPath = join(root, '.peaks', '_runtime', 'benchmarks', 'REQ-1.benchmark.json');
    expect(existsSync(benchmarkPath)).toBe(true);
    expect(JSON.parse(readFileSync(benchmarkPath, 'utf8'))).toEqual(makeBenchmark());
    expect(envelope.nextActions.join('\n')).toContain(
      'Benchmark: totalMs=42 codegraphQueries=3 p50Conf={low:1,mid:2,high:3} outputJsonBytes=123.'
    );
    expect(control.benchmarkCalls).toHaveLength(1);
    expect(control.benchmarkCalls[0]?.opts).toEqual({});
  });

  it('when --benchmark and --refresh are combined, should forward refresh to the benchmark service', async () => {
    // given: a PRD and benchmark service result
    // when: slice decompose runs with --benchmark --refresh --json
    // then: refresh is forwarded as true
    const root = makeProject();

    const result = await runDecompose([
      'REQ-1',
      '--project',
      root,
      '--benchmark',
      '--refresh',
      '--json'
    ]);

    expect(result.exitCode).toBe(0);
    expect(control.benchmarkCalls[0]?.opts).toEqual({ refresh: true });
  });

  it('when granularity is service, should create the output dir and write a v2 result', async () => {
    // given: a service-granularity v2 result
    // when: slice decompose runs with --granularity service --json
    // then: the output directory is created and the v2 schema is written to disk
    const root = makeProject();

    const result = await runDecompose([
      'REQ-1',
      '--project',
      root,
      '--granularity',
      'service',
      '--json'
    ]);

    expect(result.exitCode).toBe(0);
    const envelope = parseEnvelope(result.stdout);
    expect(envelope.data['schemaVersion']).toBe('v2');
    const outPath = join(root, '.peaks', 'sc', 'slice-decomposition', 'REQ-1.json');
    expect(envelope.data['outputPath']).toBe(outPath);
    expect(existsSync(outPath)).toBe(true);
    expect(JSON.parse(readFileSync(outPath, 'utf8'))).toEqual({
      schemaVersion: 'v2',
      rid: 'REQ-1',
      passes: []
    });
    expect(control.v2Calls[0]?.opts).toEqual({ granularity: 'service' });
  });

  it('when granularity is file and the out dir exists, should reuse it and forward refresh', async () => {
    // given: an already-created slice-decomposition directory
    // when: slice decompose runs with --granularity file --refresh without --json
    // then: the file writes cleanly and refresh is forwarded
    const root = makeProject();
    mkdirSync(join(root, '.peaks', 'sc', 'slice-decomposition'), { recursive: true });

    const result = await runDecompose([
      'REQ-1',
      '--project',
      root,
      '--granularity',
      'file',
      '--refresh'
    ]);

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('"schemaVersion": "v2"');
    expect(result.stdout).toContain('next: Decomposition (v2) written to');
    expect(control.v2Calls[0]?.opts).toEqual({ refresh: true, granularity: 'file' });
  });

  it('when granularity is auto, should dispatch to the v2 orchestrator', async () => {
    // given: a PRD on disk
    // when: slice decompose runs with --granularity auto --json
    // then: the multi-pass orchestrator receives auto granularity
    const root = makeProject();

    const result = await runDecompose([
      'REQ-1',
      '--project',
      root,
      '--granularity',
      'auto',
      '--json'
    ]);

    expect(result.exitCode).toBe(0);
    expect(control.v2Calls[0]?.opts).toEqual({ granularity: 'auto' });
  });
});

describe('integration — failure envelopes', () => {
  it('when the PRD is missing, should return a structured failure envelope', async () => {
    // given: an empty project root with no PRD body
    // when: slice decompose runs with --json
    // then: the catch emits SLICE_DECOMPOSE_FAILED with hints and exit 1
    const root = mkdtempSync(join(tmpdir(), 'peaks-slice-decompose-missing-'));
    roots.push(root);

    const result = await runDecompose(['REQ-1', '--project', root, '--json']);

    expect(result.exitCode).toBe(1);
    const envelope = parseEnvelope(result.stdout);
    expect(envelope).toMatchObject({
      ok: false,
      code: 'SLICE_DECOMPOSE_FAILED',
      data: { rid: 'REQ-1', projectRoot: root }
    });
    expect(envelope.message).toContain('PRD body not found for rid=REQ-1');
    expect(envelope.nextActions).toEqual([
      'Verify codegraph is initialised (npx codegraph init && npx codegraph index), the rid is correct, and the PRD body is non-empty'
    ]);
  });
});

describe('render — human-readable error output', () => {
  it('when the service throws in human mode, should print the code and hint on stderr', async () => {
    // given: a decompose service that rejects
    // when: slice decompose runs without --json
    // then: stdout stays empty and stderr carries the failure message and hint
    const root = makeProject();
    control.throwMessage = 'decompose exploded';

    const result = await runDecompose(['REQ-1', '--project', root]);

    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('SLICE_DECOMPOSE_FAILED: decompose exploded');
    expect(result.stderr).toContain(
      '- Verify codegraph is initialised (npx codegraph init && npx codegraph index), the rid is correct, and the PRD body is non-empty'
    );
    expect(control.v1Calls).toHaveLength(1);
  });
});

describe('a11y — plain-language invalid granularity output', () => {
  it('when --granularity is invalid without --json, should print the clue on stderr', async () => {
    // given: a project and an invalid granularity value
    // when: slice decompose runs without --json
    // then: stderr names the invalid value and lists the four allowed values
    const root = makeProject();

    const result = await runDecompose(['REQ-1', '--project', root, '--granularity', 'bogus']);

    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain("SLICE_DECOMPOSE_FAILED: Invalid --granularity 'bogus'.");
    expect(result.stderr).toContain('--granularity accepts one of: service, file, both, auto');
  });
});
