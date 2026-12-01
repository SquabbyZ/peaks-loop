// tests/unit/cli/commands/dispatch-from-dag-max-concurrent.test.ts
//
// `--max-concurrent` on the existing `--from-dag`: when the flag is passed the
// emitted first-level toolCalls are chunked into waves and the envelope reports
// `waves`, `maxConcurrent` and the host `system` snapshot; without it the
// envelope keeps its pre-flag bytes (no `waves` / `maxConcurrent` / `system`).
//
// Dimensions covered: behavior, render, a11y, integration (the DAG is read from
// a temp file, which is this path's only boundary).

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { makeCapturedIo } from '../../_setup/io.js';
import { declareDimensions } from '../../_setup/4dim-template.js';
import { parseCliEnvelope } from '~/src/cli/cli-envelope';
import { runDispatchFromDag } from '~/src/cli/commands/dispatch-from-dag';
import type { DispatchOptions } from '~/src/cli/commands/sub-agent-shared';

declareDimensions('tests/unit/cli/commands/dispatch-from-dag-max-concurrent.test.ts', [
  'behavior',
  'render',
  'a11y',
  'integration'
]);

const SESSION_ID = '2026-11-29-session-5c8e65';

let project: string;

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), 'from-dag-concurrency-'));
  process.exitCode = undefined;
});

afterEach(() => {
  process.exitCode = undefined;
  try {
    rmSync(project, { recursive: true, force: true });
  } catch {
    // Windows open-handle race on the tmp dir; reapable either way.
  }
});

function writeDag(nodes: readonly unknown[]): string {
  const file = join(project, 'dag.json');
  writeFileSync(file, JSON.stringify({ nodes, edges: [] }), 'utf8');
  return file;
}

async function runFromDag(extra: Partial<DispatchOptions> = {}) {
  const dag = writeDag([
    { id: 'A', role: 'rd' },
    { id: 'B', role: 'rd' },
    { id: 'C', role: 'rd' }
  ]);
  const { io, captured } = makeCapturedIo();
  const options: DispatchOptions = { fromDag: dag, project, sessionId: SESSION_ID, ...extra };
  await runDispatchFromDag('rd', options, true, io);
  return parseCliEnvelope(captured.text());
}

describe('behavior — the level is split into consecutive waves', () => {
  it('when a cap of 2 is passed for 3 toolCalls, should emit two waves 2 then 1', async () => {
    // given: a 3-node DAG and --max-concurrent 2
    // when:  the level is planned
    // then:  wave 0 holds A and B, wave 1 holds C
    const envelope = await runFromDag({ maxConcurrent: '2' });
    const waves = envelope.data.waves as Array<Record<string, unknown>>;
    expect(waves).toHaveLength(2);
    expect(waves[0]?.slices).toEqual(['A', 'B']);
    expect(waves[0]?.toolCallIndexes).toEqual([0, 1]);
    expect(waves[1]?.slices).toEqual(['C']);
    expect(waves[1]?.toolCallIndexes).toEqual([2]);
    expect(waves[1]?.waveIndex).toBe(1);
  });

  it('when a cap of 1 is passed, should serialize every toolCall', async () => {
    // given: a 3-node DAG and --max-concurrent 1
    // when:  the level is planned
    // then:  three single-slice waves in emission order
    const envelope = await runFromDag({ maxConcurrent: '1' });
    const waves = envelope.data.waves as Array<Record<string, unknown>>;
    expect(waves.map((wave) => wave.slices)).toEqual([['A'], ['B'], ['C']]);
    expect(envelope.data.maxConcurrent).toBe(1);
  });

  it('when the cap covers the whole level, should emit one wave and no split advice', async () => {
    // given: a 3-node DAG and --max-concurrent 3
    // when:  the level is planned
    // then:  one wave and no wave-0-first instruction
    const envelope = await runFromDag({ maxConcurrent: '3' });
    const waves = envelope.data.waves as Array<Record<string, unknown>>;
    expect(waves).toHaveLength(1);
    expect(waves[0]?.slices).toEqual(['A', 'B', 'C']);
    const nextActions = (envelope.data.nextActions as readonly string[]).join(' ');
    expect(nextActions).not.toContain('run wave 0 first');
  });
});

describe('render — the addendum keys and the back-compat shape', () => {
  it('when the flag is passed, should report waves, maxConcurrent and the memory assessment', async () => {
    // given: a 3-node DAG and --max-concurrent 2
    // when:  the envelope is built
    // then:  all three addendum keys are present with the documented shape
    const envelope = await runFromDag({ maxConcurrent: '2' });
    expect(envelope.data.maxConcurrent).toBe(2);
    const system = envelope.data.system as Record<string, unknown>;
    expect(Object.keys(system).sort()).toEqual([
      'cpuCount',
      'freeMemMb',
      'freeRatioPct',
      'headroomMb',
      'pressure',
      'suggestedMaxConcurrent',
      'totalMemMb'
    ]);
    expect(envelope.data.waves).toHaveLength(2);
  });

  it('when the flag is absent, should keep the pre-existing envelope without the addendum', async () => {
    // given: a 3-node DAG with no concurrency flag
    // when:  the envelope is built
    // then:  none of the addendum keys appear and warnings stay empty
    const envelope = await runFromDag({ requestId: 'rid-536-backcompat' });
    expect('waves' in envelope.data).toBe(false);
    expect('maxConcurrent' in envelope.data).toBe(false);
    expect('system' in envelope.data).toBe(false);
    expect(envelope.warnings).toEqual([]);
  });

  it('when the flag is non-numeric, should treat it as absent rather than claim a cap', async () => {
    // given: --max-concurrent with a value that parses to NaN
    // when:  the envelope is built
    // then:  the pre-flag shape is kept
    const envelope = await runFromDag({ maxConcurrent: 'many' });
    expect('waves' in envelope.data).toBe(false);
    expect('maxConcurrent' in envelope.data).toBe(false);
    expect('system' in envelope.data).toBe(false);
  });

  it('when the flag is an empty string, should treat it as absent', async () => {
    // given: --max-concurrent with no value text
    // when:  the envelope is built
    // then:  the pre-flag shape is kept
    const envelope = await runFromDag({ maxConcurrent: '' });
    expect('waves' in envelope.data).toBe(false);
    expect('maxConcurrent' in envelope.data).toBe(false);
    expect('system' in envelope.data).toBe(false);
  });

  it('when the flag carries a fractional value, should parse the leading integer', async () => {
    // given: --max-concurrent 2.9
    // when:  the level is planned
    // then:  the cap is 2, so the three toolCalls split 2 then 1
    const envelope = await runFromDag({ maxConcurrent: '2.9' });
    expect(envelope.data.maxConcurrent).toBe(2);
    const waves = envelope.data.waves as Array<Record<string, unknown>>;
    expect(waves.map((wave) => wave.slices)).toEqual([['A', 'B'], ['C']]);
  });

  it('when the memory assessment is sampled, should report plausible megabytes and a wave suggestion', async () => {
    // given: the host the command runs on
    // when:  the assessment is sampled
    // then:  memory is finite, under a terabyte in MB, free does not exceed total, and the suggestion is at least one
    const envelope = await runFromDag({ maxConcurrent: '2' });
    const system = envelope.data.system as {
      freeMemMb: number;
      totalMemMb: number;
      cpuCount: number;
      suggestedMaxConcurrent: number;
      pressure: string;
    };
    expect(system.freeMemMb).toBeGreaterThanOrEqual(0);
    expect(system.totalMemMb).toBeGreaterThan(0);
    expect(system.totalMemMb).toBeLessThan(1_000_000);
    expect(system.freeMemMb).toBeLessThanOrEqual(system.totalMemMb);
    expect(Number.isInteger(system.cpuCount)).toBe(true);
    expect(system.cpuCount).toBeGreaterThanOrEqual(1);
    expect(Number.isInteger(system.suggestedMaxConcurrent)).toBe(true);
    expect(system.suggestedMaxConcurrent).toBeGreaterThanOrEqual(1);
    expect(['ok', 'tight', 'critical']).toContain(system.pressure);
  });
});

describe('a11y — the split instruction reaches the orchestrator', () => {
  it('when the level overflows the cap, should add the run-wave-0-first next action', async () => {
    // given: 3 toolCalls and --max-concurrent 2
    // when:  the envelope is built
    // then:  the orchestrator is told to run wave 0 and re-invoke for the rest
    const envelope = await runFromDag({ maxConcurrent: '2' });
    const actions = envelope.data.nextActions as readonly string[];
    const waveAction = actions.find((action) => action.includes('run wave 0 first'));
    expect(waveAction).toBeDefined();
    expect(waveAction).toContain('--max-concurrent 2');
  });
});

describe('integration — the DAG file still dispatches end to end', () => {
  it('when a valid DAG and a cap are passed, should dispatch every node exactly once', async () => {
    // given: a 3-node DAG read from disk and --max-concurrent 2
    // when:  the command runs
    // then:  all three toolCalls are emitted across the two waves
    const envelope = await runFromDag({ maxConcurrent: '2' });
    expect(envelope.ok).toBe(true);
    expect(envelope.data.dispatchCount).toBe(3);
    expect(envelope.data.toolCalls).toHaveLength(3);
    expect(process.exitCode ?? 0).toBe(0);
  });
});
