// tests/unit/cli/commands/lease-metrics-commands-reader-edge.test.ts
//
// The reader boundary edges of `peaks lease-metrics`: an event whose detail is
// absent (only reachable through the reader seam, since the on-disk schema
// requires detail) and a non-Error thrown by the reader.
//
// Dimensions covered: behavior, render, integration, a11y.

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';
import { registerLeaseMetricsCommand } from '../../../../src/cli/commands/lease-metrics-commands.js';

declareDimensions('tests/unit/cli/commands/lease-metrics-commands-reader-edge.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const readerState = vi.hoisted(() => ({
  mode: 'missing-detail' as 'missing-detail' | 'throw-string'
}));

type ObservabilityModule =
  typeof import('../../../../src/services/observability/observability-service.js');

vi.mock(
  '../../../../src/services/observability/observability-service.js',
  async (importOriginal) => {
    const actual = await importOriginal<ObservabilityModule>();
    return {
      ...actual,
      readObservabilityEvents: (projectRoot: string, sessionId: string) => {
        if (readerState.mode === 'throw-string') throw 'raw-string-error';
        return [
          {
            schemaVersion: 1,
            ts: '2026-12-20T10:00:00.000Z',
            sessionId,
            category: 'lease'
          } as unknown as import('../../../../src/services/observability/observability-service.js').ObservabilityEvent
        ];
      }
    };
  }
);

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-lease-metrics-reader-edge-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  readerState.mode = 'missing-detail';
});

afterEach(() => {
  process.exitCode = savedExitCode;
  cleanupTmpWorkspace();
});

async function runCli(argv: readonly string[]): Promise<Envelope> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerLeaseMetricsCommand(program, io);
  await program.parseAsync(['lease-metrics', ...argv, '--project', ws.path, '--json'], {
    from: 'user'
  });
  return JSON.parse(captured.text()) as Envelope;
}

describe('(behavior) event without detail from the reader seam', () => {
  it('when a lease event has no detail key, should report it with unknown defaults', async () => {
    // given: a reader returning a lease event whose detail is absent
    // when:  the CLI runs with --rate
    // then:  the aggregation tolerates the missing record and reports unknown
    const envelope = await runCli(['--session', 'sid-edge', '--rate']);
    const data = envelope.data as {
      leaseEvents: number;
      tail: Array<{ kind: string; leaseId: string; rid: string | null; reason: string | null }>;
      rate: { completedLifetimes: number };
    };
    expect(envelope.ok).toBe(true);
    expect(data.leaseEvents).toBe(1);
    expect(data.tail[0]).toMatchObject({ kind: 'unknown', leaseId: '', rid: null, reason: null });
    expect(data.rate.completedLifetimes).toBe(0);
  });
});

describe('(a11y) non-Error failure from the reader', () => {
  it('when the reader throws a plain string, should render it as METRICS_READ_FAILED', async () => {
    // given: a reader that throws a string rather than an Error
    // when:  the CLI runs
    // then:  the failure message is the string value and exit code is 1
    readerState.mode = 'throw-string';
    const envelope = await runCli(['--session', 'sid-edge']);
    expect(envelope.ok).toBe(false);
    expect(envelope.command).toBe('lease.metrics');
    expect(envelope.code).toBe('METRICS_READ_FAILED');
    expect(envelope.message).toBe('raw-string-error');
    expect(process.exitCode).toBe(1);
    expect(envelope.nextActions).toHaveLength(2);
  });
});

describe('(render) missing-detail envelope', () => {
  it('when the missing-detail aggregation is printed, should keep the single-session shape', async () => {
    // given: the missing-detail reader seam
    // when:  the CLI runs with --json
    // then:  the envelope names the single-session mode and empty counts for unknown kinds
    const envelope = await runCli(['--session', 'sid-edge']);
    const data = envelope.data as { mode: string; counts: Record<string, number> };
    expect(data.mode).toBe('single-session');
    expect(data.counts).toMatchObject({ spawn: 0, release: 0 });
  });
});

describe('(integration) reader seam against a temp project', () => {
  it('when the mocked reader is used, should not require any metrics file on disk', async () => {
    // given: a fresh temp workspace with no .peaks directory
    // when:  the CLI runs
    // then:  the command still succeeds using the reader result
    const envelope = await runCli(['--all-sessions']);
    expect(envelope.ok).toBe(true);
    expect(envelope.data).toMatchObject({ mode: 'all-sessions' });
  });
});
