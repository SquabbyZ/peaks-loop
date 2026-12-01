// tests/unit/cli/commands/dispatch-from-dag-memory-pressure.test.ts
//
// rid-538: the `--from-dag` envelope offers a user decision when the host is
// under memory pressure. `node:os` is mocked so the assessment is deterministic:
//   - a passed `--max-concurrent` above `suggestedMaxConcurrent` draws a line
//     telling the orchestrator to ask the user whether to free memory and
//     re-run with a higher cap, or accept the requested cap;
//   - a tight or critical host with no flag draws a line naming the suggested
//     cap;
//   - an ok host, or a cap that already respects the suggestion, draws nothing.
// The advice is never a refusal and never auto-reduces the cap.
//
// Dimensions covered: behavior, render, a11y (the advice is human text),
// integration (a real DAG file is read from disk).

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { makeCapturedIo } from '../../_setup/io.js';
import { declareDimensions } from '../../_setup/4dim-template.js';
import { parseCliEnvelope } from '~/src/cli/cli-envelope';
import { runDispatchFromDag } from '~/src/cli/commands/dispatch-from-dag';
import type { DispatchOptions } from '~/src/cli/commands/sub-agent-shared';

declareDimensions('tests/unit/cli/commands/dispatch-from-dag-memory-pressure.test.ts', [
  'behavior',
  'render',
  'a11y',
  'integration'
]);

// The host sample is mocked so every assertion below is a boundary, not a
// reading of the machine the suite happens to run on. Mutable hoisted state
// (not a mock factory argument) keeps the values per-test; `tmpdir` and the
// rest of `node:os` stay real.
const __host = vi.hoisted(() => ({ freeMb: 32768, totalMb: 65536, cpuCount: 16 }));
vi.mock('node:os', async () => {
  const actual = await vi.importActual<typeof import('node:os')>('node:os');
  return {
    ...actual,
    freemem: () => __host.freeMb * 1_000_000,
    totalmem: () => __host.totalMb * 1_000_000,
    cpus: () => Array.from({ length: __host.cpuCount }, () => ({}))
  };
});

const SESSION_ID = '2026-11-29-session-5c8e65';

let project: string;

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), 'from-dag-memory-'));
  __host.freeMb = 32768;
  __host.totalMb = 65536;
  __host.cpuCount = 16;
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

function actions(envelope: ReturnType<typeof parseCliEnvelope>): string {
  return (envelope.data.nextActions as readonly string[]).join('\n');
}

describe('behavior — the requested cap against the suggested cap', () => {
  it('when the requested cap exceeds the suggestion, should tell the orchestrator to ask the user', async () => {
    // given: a tight 64 GB host (8 GB free) that suggests a wave of 6, and --max-concurrent 8
    // when:  the envelope is built
    // then:  one line asks the user to free memory or accept the requested cap
    __host.freeMb = 8192;
    __host.totalMb = 65536;
    const text = actions(await runFromDag({ maxConcurrent: '8' }));
    expect(text).toContain('exceeds the 6');
    expect(text).toContain('ask the user whether to free memory');
    expect(text).toContain('accept 8');
  });

  it('when the cap already respects the suggestion, should add no memory line', async () => {
    // given: the same tight host with --max-concurrent 1, below the suggestion of 6
    // when:  the envelope is built
    // then:  no memory advice is appended (the wave-0 split line may still be)
    __host.freeMb = 8192;
    __host.totalMb = 65536;
    const text = actions(await runFromDag({ maxConcurrent: '1' }));
    expect(text).toContain('run wave 0 first');
    expect(text).not.toContain('free memory');
  });

  it('when the host is ok but the cap is higher than its cores suggest, should still ask the user', async () => {
    // given: an ok 4-core host (suggestion 4) and --max-concurrent 8
    // when:  the envelope is built
    // then:  the cap-against-suggestion rule fires even without pressure
    __host.cpuCount = 4;
    __host.freeMb = 32768;
    __host.totalMb = 65536;
    const text = actions(await runFromDag({ maxConcurrent: '8' }));
    expect(text).toContain('exceeds the 4');
    expect(text).toContain('ask the user whether to free memory');
  });
});

describe('behavior — the no-flag pressure advice', () => {
  it('when pressure is tight and no flag was passed, should name the suggested cap', async () => {
    // given: a tight 64 GB host with no --max-concurrent
    // when:  the envelope is built
    // then:  one line names the pressure and the suggested wave size
    __host.freeMb = 8192;
    __host.totalMb = 65536;
    const text = actions(await runFromDag());
    expect(text).toContain('Memory pressure is tight');
    expect(text).toContain('--max-concurrent 6');
    expect(text).toContain('keep this wave size');
  });

  it('when pressure is critical and no flag was passed, should name the suggested cap of one', async () => {
    // given: a critical host (1 GB free) with no --max-concurrent
    // when:  the envelope is built
    // then:  one line names critical pressure and the suggestion of 1
    __host.freeMb = 1024;
    __host.totalMb = 65536;
    const text = actions(await runFromDag());
    expect(text).toContain('Memory pressure is critical');
    expect(text).toContain('--max-concurrent 1');
  });

  it('when the host is ok and no flag was passed, should add no memory line', async () => {
    // given: an ok host (50% free) with no --max-concurrent
    // when:  the envelope is built
    // then:  the pre-flag next actions are untouched by memory advice
    const text = actions(await runFromDag());
    expect(text).not.toContain('Memory pressure');
    expect(text).not.toContain('free memory');
  });
});

describe('render — the advice never claims a cap or a host key without the flag', () => {
  it('when no flag is passed, should keep the addendum keys absent even under pressure', async () => {
    // given: a critical host with no --max-concurrent
    // when:  the envelope is built
    // then:  no waves / maxConcurrent / system key appears, and warnings stay empty
    __host.freeMb = 1024;
    const envelope = await runFromDag();
    expect('waves' in envelope.data).toBe(false);
    expect('maxConcurrent' in envelope.data).toBe(false);
    expect('system' in envelope.data).toBe(false);
    expect(envelope.warnings).toEqual([]);
  });

  it('when a flag is passed, should report the assessed suggestion and pressure', async () => {
    // given: a tight host and --max-concurrent 8
    // when:  the envelope is built
    // then:  the system block is the assessment the advice was derived from
    __host.freeMb = 8192;
    __host.totalMb = 65536;
    const envelope = await runFromDag({ maxConcurrent: '8' });
    const system = envelope.data.system as Record<string, unknown>;
    expect(system.suggestedMaxConcurrent).toBe(6);
    expect(system.pressure).toBe('tight');
    expect(system.headroomMb).toBe(6144);
  });
});
