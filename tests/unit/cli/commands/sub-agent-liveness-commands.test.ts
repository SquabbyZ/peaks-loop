// tests/unit/cli/commands/sub-agent-liveness-commands.test.ts
//
// `peaks sub-agent liveness` is the read-only probe the orchestrator runs before
// it narrates any stage as in progress. This file pins its envelope, the
// `--observed-agents` reconciliation, and the read-only contract (no record is
// rewritten by a probe).
//
// Dimensions covered: render (JSON envelope), behavior (verdicts + observed
// list), integration (real records + real fs), a11y (non-zero exit on bad input).
// Omitted: none.

import { Command } from 'commander';
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';
import { registerLivenessCommand } from '../../../../src/cli/commands/sub-agent-liveness-commands.js';
import {
  appendHeartbeat,
  writeInitialDispatchRecord
} from '../../../../src/services/dispatch/dispatch-record-writer.js';
import type { SubAgentToolCall } from '../../../../src/services/dispatch/sub-agent-dispatcher.js';

declareDimensions('tests/unit/cli/commands/sub-agent-liveness-commands.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

const SESSION_ID = '2026-12-13-session-liveness';
const MINUTE_MS = 60_000;
const TOOL_CALL: SubAgentToolCall = { name: 'Task', args: {} };

type LivenessEnvelope = {
  ok: boolean;
  data?: {
    dispatches: Array<{
      recordPath: string;
      role: string;
      requestId: string;
      status: string;
      liveness: string;
      ageMs: number;
      lastBeatAgoMs: number | null;
      reason: string;
    }>;
    liveCount: number;
    quietCount: number;
    neverStartedCount: number;
    unknownCount: number;
    anyLive: boolean;
    sessionId: string;
  };
  warnings?: string[];
  code?: string;
  message?: string;
};

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-liveness-cli-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  cleanupTmpWorkspace();
});

function writeRecord(requestId: string, timesAgoMs: number, withBeat: boolean): string {
  const when = (): Date => new Date(Date.now() - timesAgoMs);
  const { path } = writeInitialDispatchRecord({
    projectRoot: ws.path,
    sessionId: SESSION_ID,
    requestId,
    role: 'rd',
    prompt: `do ${requestId}`,
    toolCall: TOOL_CALL,
    batchId: 'batch-1',
    now: when
  });
  if (withBeat) {
    appendHeartbeat({ recordPath: path, status: 'running', progress: 10, now: when });
  }
  return path;
}

/** Every path under `root`, sorted — the read-only proof compares two snapshots. */
function listFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      out.push(full);
      if (entry.isDirectory()) walk(full);
    }
  };
  walk(root);
  return out.sort();
}

async function runLiveness(
  argv: readonly string[]
): Promise<{ envelope: LivenessEnvelope; stderr: string }> {
  return runLivenessRaw(['--project', ws.path, '--session-id', SESSION_ID, '--json', ...argv]);
}

async function runLivenessRaw(
  args: readonly string[]
): Promise<{ envelope: LivenessEnvelope; stderr: string }> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  registerLivenessCommand(program, io);
  await program.parseAsync(['liveness', ...args], { from: 'user' });
  await vi.waitFor(() => {
    if (captured.stdout.length === 0) throw new Error('liveness printed no envelope yet');
  });
  const text = captured.stdout.join('\n');
  const start = text.indexOf('{');
  if (start < 0) throw new Error(`no JSON envelope in stdout: ${text}`);
  return {
    envelope: JSON.parse(text.slice(start)) as LivenessEnvelope,
    stderr: captured.stderrText()
  };
}

describe('Scenario: render — the liveness envelope', () => {
  it('when a fresh running record exists, should report anyLive and list it live', async () => {
    // given: one running record with a fresh heartbeat
    // when:  the probe runs
    // then:  the envelope reports one live dispatch and anyLive true
    const recordPath = writeRecord('rid-live', 0, true);
    const { envelope } = await runLiveness([]);
    expect(envelope.ok).toBe(true);
    expect(envelope.data?.anyLive).toBe(true);
    expect(envelope.data?.liveCount).toBe(1);
    expect(envelope.data?.dispatches[0]?.recordPath).toBe(recordPath);
    expect(envelope.data?.dispatches[0]?.liveness).toBe('live');
  });

  it('when only a quiet running record exists, should report anyLive false', async () => {
    // given: one running record whose last beat was ten minutes ago
    // when:  the probe runs
    // then:  the envelope reports it quiet and anyLive false
    writeRecord('rid-quiet', 10 * MINUTE_MS, true);
    const { envelope } = await runLiveness([]);
    expect(envelope.data?.anyLive).toBe(false);
    expect(envelope.data?.quietCount).toBe(1);
    expect(envelope.data?.dispatches[0]?.liveness).toBe('quiet');
  });
});

describe('Scenario: behavior — the observed-agent reconciliation', () => {
  it('when the observed list names the request, should keep the dispatch live', async () => {
    // given: a fresh running record and an agent list whose text contains its rid
    // when:  the probe runs with --observed-agents
    // then:  the dispatch stays live
    writeRecord('rid-observed', 0, true);
    const listPath = join(ws.path, 'agents.json');
    writeFileSync(listPath, JSON.stringify([{ id: 'a1', prompt: 'working on rid-observed' }]));
    const { envelope } = await runLiveness(['--observed-agents', listPath]);
    expect(envelope.data?.anyLive).toBe(true);
    expect(envelope.data?.dispatches[0]?.liveness).toBe('live');
  });

  it('when the observed list does not name the request, should report not-observed', async () => {
    // given: a fresh running record and an agent list naming a different request
    // when:  the probe runs with --observed-agents
    // then:  the dispatch is quiet even though its record says running
    writeRecord('rid-absent', 0, true);
    const listPath = join(ws.path, 'agents.json');
    writeFileSync(listPath, JSON.stringify([{ id: 'a1', prompt: 'working on rid-other' }]));
    const { envelope } = await runLiveness(['--observed-agents', listPath]);
    expect(envelope.data?.anyLive).toBe(false);
    expect(envelope.data?.dispatches[0]?.liveness).toBe('quiet');
    expect(envelope.data?.dispatches[0]?.reason).toContain('not-observed');
  });

  it('when the observed file is not a JSON array, should fail with a clear code', async () => {
    // given: an observed-agents file holding an object instead of an array
    // when:  the probe runs
    // then:  it refuses with OBSERVED_AGENTS_INVALID and exit 1
    const listPath = join(ws.path, 'agents.json');
    writeFileSync(listPath, JSON.stringify({ id: 'a1' }));
    const { envelope } = await runLiveness(['--observed-agents', listPath]);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('OBSERVED_AGENTS_INVALID');
    expect(process.exitCode).toBe(1);
  });
});

describe('Scenario: integration — the probe is read-only', () => {
  it('when the probe runs, should not change a record file or its mtime and create no file', async () => {
    // given: a quiet record on disk and a snapshot of every file in the workspace
    // when:  the probe runs
    // then:  the bytes and mtime are unchanged and no new file appeared
    const recordPath = writeRecord('rid-untouched', 10 * MINUTE_MS, true);
    const beforeBytes = readFileSync(recordPath, 'utf8');
    const beforeMtime = statSync(recordPath).mtimeMs;
    const beforeFiles = listFiles(ws.path);
    await runLiveness([]);
    expect(readFileSync(recordPath, 'utf8')).toBe(beforeBytes);
    expect(statSync(recordPath).mtimeMs).toBe(beforeMtime);
    expect(listFiles(ws.path)).toEqual(beforeFiles);
  });
});

describe('Scenario: behavior — a traversal session id cannot escape the session dir', () => {
  it('when --session-id traverses upward, should refuse and read no escaped record', async () => {
    // given: an invalid dispatch record at the path a `..` session id would scan
    // when:  the probe runs with that session id
    // then:  it refuses with INVALID_SESSION_ID and reports no unreadable record
    const canaryDir = join(ws.path, '.peaks');
    mkdirSync(canaryDir, { recursive: true });
    writeFileSync(join(canaryDir, 'dispatch-canary.json'), '{not json');
    const { envelope } = await runLivenessRaw([
      '--project',
      ws.path,
      '--session-id',
      '..',
      '--json'
    ]);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('INVALID_SESSION_ID');
    expect(envelope.warnings ?? []).toEqual([]);
    expect(process.exitCode).toBe(1);
  });

  it('when --session-id contains a separator, should refuse', async () => {
    // given: a separator-bearing session id
    // when:  the probe runs
    // then:  it refuses with INVALID_SESSION_ID and a non-zero exit
    const { envelope } = await runLivenessRaw([
      '--project',
      ws.path,
      '--session-id',
      'a/b',
      '--json'
    ]);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('INVALID_SESSION_ID');
    expect(process.exitCode).toBe(1);
  });
});

describe('Scenario: behavior — invalid options are refused', () => {
  it('when --quiet-after-ms is zero, should refuse with INVALID_QUIET_AFTER_MS', async () => {
    // given: a zero quiet threshold
    // when:  the probe runs
    // then:  it refuses with INVALID_QUIET_AFTER_MS and exit 1
    const { envelope } = await runLiveness(['--quiet-after-ms', '0']);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('INVALID_QUIET_AFTER_MS');
    expect(process.exitCode).toBe(1);
  });

  it('when --quiet-after-ms is not a number, should refuse with INVALID_QUIET_AFTER_MS', async () => {
    // given: a non-numeric quiet threshold
    // when:  the probe runs
    // then:  it refuses with INVALID_QUIET_AFTER_MS and exit 1
    const { envelope } = await runLiveness(['--quiet-after-ms', 'abc']);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('INVALID_QUIET_AFTER_MS');
    expect(process.exitCode).toBe(1);
  });

  it('when the observed-agent file is missing, should refuse with OBSERVED_AGENTS_UNREADABLE', async () => {
    // given: an --observed-agents path that does not exist
    // when:  the probe runs
    // then:  it refuses with OBSERVED_AGENTS_UNREADABLE and exit 1
    const missing = join(ws.path, 'does-not-exist.json');
    const { envelope } = await runLiveness(['--observed-agents', missing]);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('OBSERVED_AGENTS_UNREADABLE');
    expect(process.exitCode).toBe(1);
  });
});
