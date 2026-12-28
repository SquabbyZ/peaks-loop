// tests/unit/cli/commands/finalize-observability-fields.test.ts
//
// Slice v0.5 dispatch observability: `peaks sub-agent finalize` stamps the
// derived `durationMs` on the completed record, and its new
// `--prompt-tokens/--completion-tokens` flags write `tokenUsage` onto an
// in-process record while preserving a recorded `totalCostUsd`.
//
// Dimensions covered: behavior (record fields), render (finalize envelope),
// integration (real records + real fs), a11y (INVALID_TOKEN_USAGE exit code).

import { Command } from 'commander';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';
import { registerFinalizeCommand } from '../../../../src/cli/commands/share-commands.js';
import { readRecord } from '../../../../src/services/dispatch/dispatch-record-writer.js';
import { writeInitialDispatchRecord } from '../../../../src/services/dispatch/dispatch-record-writer.js';
import type { SubAgentToolCall } from '../../../../src/services/dispatch/sub-agent-dispatcher.js';

declareDimensions('tests/unit/cli/commands/finalize-observability-fields.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const SESSION_ID = '2026-12-28-session-finalize-obs';
const TARGET_RID = 'rid-observability';
const BATCH_ID = 'batch-11111111-2222-3333-4444-555555555555';
const CREATED_AT = '2026-12-28T10:00:00.000Z';
const FIXED_NOW = (): Date => new Date(CREATED_AT);
const TOOL_CALL: SubAgentToolCall = { name: 'Task', args: {} };

type FinalizeEnvelope = {
  ok: boolean;
  code?: string;
  message?: string;
  data?: {
    finalized: Array<{
      recordPath: string;
      requestId: string;
      status: string;
      tokenUsage?: { promptTokens: number; completionTokens: number };
    }>;
    skipped: Array<{ recordPath: string; reason: string }>;
    errors: Array<{ recordPath: string; error: string }>;
  };
};

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-finalize-obs-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  cleanupTmpWorkspace();
});

function subAgentDir(): string {
  return join(ws.path, '.peaks', '_sub_agents', SESSION_ID);
}

function seedRecord(requestId: string = TARGET_RID): string {
  const { path } = writeInitialDispatchRecord({
    projectRoot: ws.path,
    sessionId: SESSION_ID,
    requestId,
    role: 'rd',
    prompt: `do ${requestId}`,
    toolCall: TOOL_CALL,
    batchId: BATCH_ID,
    now: FIXED_NOW
  });
  return path;
}

function seedLegacyRecord(requestId: string = TARGET_RID): string {
  const dir = subAgentDir();
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `dispatch-${requestId}-2026-12-28T10-00-00-000Z.json`);
  const legacy = {
    version: '4.1.0',
    createdAt: CREATED_AT,
    role: 'rd',
    requestId,
    sessionId: SESSION_ID,
    prompt: 'legacy record without observability fields',
    toolCall: { name: 'Task', args: {}, toolCallVersion: '2.0.0' },
    batchId: BATCH_ID,
    status: 'queued',
    outcome: 'no-execution',
    completedAt: null
  };
  writeFileSync(path, `${JSON.stringify(legacy, null, 2)}\n`, 'utf8');
  return path;
}

async function runFinalize(argv: readonly string[]): Promise<FinalizeEnvelope> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  registerFinalizeCommand(program, io);
  await program.parseAsync(
    ['finalize', '--project', ws.path, '--session-id', SESSION_ID, '--json', ...argv],
    { from: 'user' }
  );
  await vi.waitFor(() => {
    if (captured.stdout.length === 0) throw new Error('finalize printed no envelope yet');
  });
  const text = captured.stdout.join('\n');
  const start = text.indexOf('{');
  if (start < 0) throw new Error(`no JSON envelope in stdout: ${text}`);
  return JSON.parse(text.slice(start)) as FinalizeEnvelope;
}

describe('Scenario: behavior — finalize derives durationMs from the record timestamps', () => {
  it('when finalize done runs on a queued record, should stamp completedAt, outcome and durationMs', async () => {
    // given: a queued record created at a fixed timestamp
    // when:  finalize --request-id runs with the default done outcome
    // then:  completedAt/outcome are set and durationMs equals completed − created
    const recordPath = seedRecord();

    const envelope = await runFinalize(['--request-id', TARGET_RID]);
    expect(envelope.ok).toBe(true);

    const raw = JSON.parse(readFileSync(recordPath, 'utf8')) as {
      status: string;
      outcome: string;
      completedAt: string;
      createdAt: string;
      durationMs: number;
    };
    expect(raw.status).toBe('done');
    expect(raw.outcome).toBe('success');
    expect(raw.completedAt).toBeTruthy();
    expect(raw.durationMs).toBe(Date.parse(raw.completedAt) - Date.parse(raw.createdAt));
    expect(raw.durationMs).toBeGreaterThanOrEqual(0);
    expect(readRecord(recordPath).durationMs).toBe(raw.durationMs);
  });
});

describe('Scenario: behavior — finalize --prompt-tokens/--completion-tokens writes tokenUsage', () => {
  it('when token flags are passed, should write tokenUsage on a record whose tokenUsage was null', async () => {
    // given: a queued in-process record with tokenUsage: null
    // when:  finalize runs with --prompt-tokens 120 --completion-tokens 30
    // then:  the record and the finalized[] entry carry the observed counts
    const recordPath = seedRecord();
    expect(readRecord(recordPath).tokenUsage).toBeNull();

    const envelope = await runFinalize([
      '--request-id',
      TARGET_RID,
      '--prompt-tokens',
      '120',
      '--completion-tokens',
      '30'
    ]);

    expect(envelope.ok).toBe(true);
    expect(readRecord(recordPath).tokenUsage).toEqual({
      promptTokens: 120,
      completionTokens: 30
    });
    expect(envelope.data?.finalized[0]?.tokenUsage).toEqual({
      promptTokens: 120,
      completionTokens: 30
    });
  });

  it('when the record already carries totalCostUsd, should preserve it while writing the token counts', async () => {
    // given: a queued record with heartbeat-recorded totalCostUsd
    // when:  finalize runs with token flags
    // then:  the cost survives alongside the observed token counts
    const recordPath = seedRecord();
    const raw = JSON.parse(readFileSync(recordPath, 'utf8')) as Record<string, unknown>;
    raw.tokenUsage = { promptTokens: 0, completionTokens: 0, totalCostUsd: 0.42 };
    writeFileSync(recordPath, `${JSON.stringify(raw, null, 2)}\n`, 'utf8');

    const envelope = await runFinalize([
      '--request-id',
      TARGET_RID,
      '--prompt-tokens',
      '120',
      '--completion-tokens',
      '30'
    ]);

    expect(envelope.ok).toBe(true);
    expect(readRecord(recordPath).tokenUsage).toEqual({
      promptTokens: 120,
      completionTokens: 30,
      totalCostUsd: 0.42
    });
  });

  it('when the token flags are negative, non-integer or unpaired, should refuse INVALID_TOKEN_USAGE without touching the record', async () => {
    // given: a queued record
    // when:  finalize runs with -1, abc and a lone flag
    // then:  each refuses with INVALID_TOKEN_USAGE, exit 1 and an untouched record
    const recordPath = seedRecord();
    const before = readFileSync(recordPath, 'utf8');
    const badArgvs: readonly (readonly string[])[] = [
      ['--prompt-tokens=-1', '--completion-tokens=30'],
      ['--prompt-tokens', 'abc', '--completion-tokens', '30'],
      ['--prompt-tokens', '120']
    ];
    for (const argv of badArgvs) {
      process.exitCode = 0;
      const envelope = await runFinalize(['--request-id', TARGET_RID, ...argv]);
      expect(envelope.ok).toBe(false);
      expect(envelope.code).toBe('INVALID_TOKEN_USAGE');
      expect(process.exitCode).toBe(1);
    }
    expect(readFileSync(recordPath, 'utf8')).toBe(before);
  });
});

describe('Scenario: behavior — legacy records still read and finalize', () => {
  it('when a record predates handoff/durationMs, should read them as null and finalize normally', async () => {
    // given: a legacy record JSON without the observability fields
    // when:  it is read and then finalized
    // then:  read returns null defaults and finalize stamps durationMs
    const recordPath = seedLegacyRecord();
    const before = readRecord(recordPath);
    expect(before.handoff).toBeNull();
    expect(before.durationMs).toBeNull();

    const envelope = await runFinalize(['--request-id', TARGET_RID]);

    expect(envelope.ok).toBe(true);
    const after = readRecord(recordPath);
    expect(after.status).toBe('done');
    expect(typeof after.durationMs).toBe('number');
    expect(after.durationMs).toBeGreaterThanOrEqual(0);
    expect(after.tokenUsage).toBeNull();
  });
});
