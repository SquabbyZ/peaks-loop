// tests/unit/services/dispatch/dispatch-record-handoff-field.test.ts
//
// Slice v0.5: the dispatch record persists the handoff prompt metadata when the
// dispatch was built with `--from-handoff`, and legacy records without it read
// back as `null` (same upgrade posture as `auditPlan`).
//
// Dimensions covered: behavior (record fields), integration (real record file
// + CLI dispatch), render (record JSON shape). a11y: no user-facing surface.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createHandoff, writeHandoffSection } from 'peaks-loop-mut';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import { writeDispatchRecord } from '../../../../src/cli/commands/dispatch-record-write.js';
import { registerSubAgentCommands } from '../../../../src/cli/commands/sub-agent-commands.js';
import { parseCliEnvelopeWith } from '../../../../src/cli/cli-envelope.js';
import { normalizePath } from '../../../../src/shared/path-utils.js';
import {
  readRecord,
  writeInitialDispatchRecord
} from '../../../../src/services/dispatch/dispatch-record-writer.js';
import type { SubAgentToolCall } from '../../../../src/services/dispatch/sub-agent-dispatcher.js';

declareDimensions(
  'tests/unit/services/dispatch/dispatch-record-handoff-field.test.ts',
  ['behavior', 'integration', 'render'],
  [{ dim: 'a11y', reason: 'no user-visible text or exit code surface' }]
);

const SESSION_ID = '2026-12-28-session-handoff-record';
const RID = 'r1';
const NOW = '2026-12-28T00:00:00.000Z';
const HANDOFF = {
  path: '/tmp/project/.peaks/_runtime/sid/handoffs/r1.md',
  bytes: 321,
  sections: ['goal']
};
const TOOL_CALL: SubAgentToolCall = { name: 'Task', args: {} };

const dispatchSchema = z.looseObject({
  dispatchRecordPath: z.string(),
  handoff: z
    .object({ path: z.string(), bytes: z.number(), sections: z.array(z.string()) })
    .loose()
    .optional()
});

let project = '';
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), 'dispatch-handoff-record-'));
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  rmSync(project, { recursive: true, force: true });
});

function subAgentDir(sid: string): string {
  return join(project, '.peaks', '_sub_agents', sid);
}

describe('Scenario: behavior — the dispatch record carries the handoff metadata', () => {
  it('when writeDispatchRecord is given a handoff, should persist it on the record JSON', () => {
    // given: a dispatch record write with handoff metadata
    // when:  writeDispatchRecord writes the record
    // then:  the record JSON carries handoff and durationMs: null
    const warnings: string[] = [];
    const written = writeDispatchRecord({
      options: {},
      projectRoot: project,
      sid: SESSION_ID,
      rid: RID,
      role: 'rd',
      effectivePrompt: 'probe prompt',
      toolCall: TOOL_CALL,
      batchId: 'batch-1',
      isolationMode: null,
      leaseId: null,
      auditPlan: null,
      warnings,
      handoff: HANDOFF
    });

    const raw = JSON.parse(readFileSync(written.dispatchRecordPath, 'utf8')) as Record<
      string,
      unknown
    >;
    expect(raw.handoff).toEqual(HANDOFF);
    expect(raw.durationMs).toBeNull();
  });

  it('when writeDispatchRecord is given no handoff, should write handoff: null', () => {
    // given: a dispatch record write without handoff metadata
    // when:  writeDispatchRecord writes the record
    // then:  handoff is null and nothing is invented
    const written = writeDispatchRecord({
      options: {},
      projectRoot: project,
      sid: SESSION_ID,
      rid: RID,
      role: 'rd',
      effectivePrompt: 'probe prompt',
      toolCall: TOOL_CALL,
      batchId: 'batch-1',
      isolationMode: null,
      leaseId: null,
      auditPlan: null,
      warnings: []
    });

    const raw = JSON.parse(readFileSync(written.dispatchRecordPath, 'utf8')) as Record<
      string,
      unknown
    >;
    expect(raw.handoff).toBeNull();
  });

  it('when a legacy record has no handoff/durationMs fields, should read them back as null', () => {
    // given: a legacy record JSON written before the v0.5 fields existed
    // when:  readRecord upgrades it
    // then:  handoff and durationMs default to null
    const dir = subAgentDir(SESSION_ID);
    mkdirSync(dir, { recursive: true });
    const path = join(dir, 'dispatch-legacy-2026-12-28T00-00-00-000Z.json');
    const legacy = {
      version: '4.1.0',
      createdAt: NOW,
      role: 'rd',
      requestId: RID,
      sessionId: SESSION_ID,
      prompt: 'legacy prompt',
      toolCall: { name: 'Task', args: {}, toolCallVersion: '2.0.0' },
      batchId: 'batch-1',
      status: 'queued',
      outcome: 'no-execution',
      completedAt: null
    };
    writeFileSync(path, `${JSON.stringify(legacy)}\n`, 'utf8');
    // control: a fresh record also round-trips through readRecord
    const { path: freshPath } = writeInitialDispatchRecord({
      projectRoot: project,
      sessionId: SESSION_ID,
      requestId: 'r-fresh',
      role: 'rd',
      prompt: 'fresh prompt',
      toolCall: TOOL_CALL,
      batchId: 'batch-1'
    });

    expect(readRecord(path).handoff).toBeNull();
    expect(readRecord(path).durationMs).toBeNull();
    expect(readRecord(freshPath).handoff).toBeNull();
  });
});

describe('Scenario: integration — a --from-handoff dispatch threads handoff into the record', () => {
  it('when peaks sub-agent dispatch runs with --from-handoff, should write handoff into the record JSON', async () => {
    // given: a verified goal handoff for r1
    // when:  the dispatch CLI runs with --from-handoff
    // then:  the dispatch record JSON carries the same handoff metadata as the envelope
    createHandoff({ projectRoot: project, sessionId: SESSION_ID, rid: RID, now: NOW });
    writeHandoffSection({
      projectRoot: project,
      sessionId: SESSION_ID,
      rid: RID,
      id: 'goal',
      owner: 'prd',
      status: 'verified',
      body: 'GOAL-MARKER: ship the handoff record field.',
      now: NOW
    });
    const { io, captured } = makeCapturedIo();
    const program = new Command();
    program.exitOverride();
    registerSubAgentCommands(program, io);
    await program.parseAsync(
      [
        'sub-agent',
        'dispatch',
        'rd',
        '--from-handoff',
        '--request-id',
        RID,
        '--session-id',
        SESSION_ID,
        '--project',
        project,
        '--graph-node',
        'n1',
        '--json'
      ],
      { from: 'user' }
    );
    const envelope = parseCliEnvelopeWith(captured.text().trim(), dispatchSchema);

    expect(envelope.ok).toBe(true);
    const raw = JSON.parse(readFileSync(envelope.data.dispatchRecordPath, 'utf8')) as Record<
      string,
      unknown
    >;
    expect(raw.handoff).toEqual(envelope.data.handoff);
    expect(raw.handoff).toMatchObject({ bytes: expect.any(Number), sections: ['goal'] });
    expect(normalizePath((raw.handoff as { path: string }).path)).toContain(`handoff/${RID}.md`);
  });
});
