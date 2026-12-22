// tests/unit/cli/commands/request-repair-status-command.test.ts
//
// `peaks request repair-status`: real RD artifact cycle counting, cap override
// parsing, session scoping, JSON/text rendering, exit code at cap, the
// not-found refusal and the outer failure envelope.
//
// Dimensions covered: behavior, render, integration, a11y.

import { Command } from 'commander';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';

declareDimensions('tests/unit/cli/commands/request-repair-status-command.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const control = vi.hoisted(() => ({
  useOverride: false,
  report: null as unknown,
  error: null as unknown,
  calls: [] as Array<Record<string, unknown>>
}));

vi.mock('../../../../src/services/artifacts/repair-cycle-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../../../src/services/artifacts/repair-cycle-service.js')
    >();
  return {
    ...actual,
    getRepairCycleStatus: async (options: Record<string, unknown>) => {
      control.calls.push(options);
      if (control.error !== null) throw control.error;
      if (control.useOverride) return control.report;
      return actual.getRepairCycleStatus(
        options as Parameters<typeof actual.getRepairCycleStatus>[0]
      );
    }
  };
});

import { registerRequestRepairStatusCommand } from '../../../../src/cli/commands/request-repair-status-command.js';

const SESSION = 'sid-repair';
const RID = 'repair-status-request';
const PROJECT_ROOT_FOR_OVERRIDE = 'C:/tmp/peaks-repair-override';
const roots: string[] = [];
let savedExitCode: string | number | null | undefined;

const CYCLED_BODY = [
  '# RD Request',
  '- session: writer-session',
  '- state: qa-handoff',
  '- transition note (2026-05-25T08:00:00.000Z): QA return-to-rd cycle 1: failing item A',
  '- transition note (2026-05-25T09:00:00.000Z): QA cycle 2: regression in module X'
].join('\n');

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.useOverride = false;
  control.report = null;
  control.error = null;
  control.calls.length = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  while (roots.length > 0) rmSync(roots.pop() as string, { recursive: true, force: true });
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-repair-status-'));
  roots.push(root);
  return root;
}

function writeRdArtifact(root: string, body: string): void {
  const dir = join(root, '.peaks', '_runtime', SESSION, 'rd', 'requests');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${RID}.md`), body, 'utf8');
}

async function runStatus(args: readonly string[]): Promise<CapturedIo> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  const request = new Command('request');
  registerRequestRepairStatusCommand(request, io);
  await request.parseAsync(['repair-status', RID, ...args], { from: 'user' });
  return captured;
}

function envelopeOf(captured: CapturedIo): Record<string, unknown> {
  return JSON.parse(captured.text()) as Record<string, unknown>;
}

describe('(behavior) cycle count, remaining cap and override parsing', () => {
  it('when the RD artifact records two cycles, should report defaults and remaining actions', async () => {
    // given: an RD artifact carrying cycles 1 and 2 under one session
    // when: repair-status runs with --json and no max-cycles or session flag
    // then: it reports two cycles against the default cap and one cycle remaining
    const root = makeRoot();
    writeRdArtifact(root, CYCLED_BODY);
    const captured = await runStatus(['--project', root, '--json']);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('request.repair-status');
    expect(envelope.data).toMatchObject({
      requestId: RID,
      sessionId: SESSION,
      cycleCount: 2,
      maxCycles: 3,
      remaining: 1,
      atCap: false,
      blocked: false
    });
    expect(envelope.nextActions).toEqual(['1 repair cycle(s) remaining before block.']);
    expect(control.calls[0]).toEqual({ projectRoot: root, requestId: RID, maxCycles: 3 });
    expect(control.calls[0]).not.toHaveProperty('sessionId');
    expect(process.exitCode).toBe(0);
  });

  it('when --max-cycles is not numeric, should fall back to the default cap of three', async () => {
    // given: an artifact with two cycles and a non-numeric max-cycles value
    // when: repair-status runs with --max-cycles three
    // then: the service receives maxCycles 3 and reports one cycle remaining
    const root = makeRoot();
    writeRdArtifact(root, CYCLED_BODY);
    const captured = await runStatus(['--project', root, '--max-cycles', 'three', '--json']);
    const envelope = envelopeOf(captured);
    expect(control.calls[0]?.maxCycles).toBe(3);
    expect(envelope.data).toMatchObject({ maxCycles: 3, remaining: 1, atCap: false });
    expect(envelope.nextActions).toEqual(['1 repair cycle(s) remaining before block.']);
  });
});

describe('(render) JSON and text output shapes', () => {
  it('when there are no repair cycles, should print the data JSON with no next action', async () => {
    // given: an RD artifact with no transition notes
    // when: repair-status runs in text mode with an explicit session
    // then: stdout is the bare data JSON and stderr stays empty
    const root = makeRoot();
    writeRdArtifact(root, '# RD Request\n- state: draft\n');
    const captured = await runStatus(['--project', root, '--session-id', SESSION]);
    const data = JSON.parse(captured.text()) as Record<string, unknown>;
    expect(data).toMatchObject({
      requestId: RID,
      sessionId: SESSION,
      cycleCount: 0,
      maxCycles: 3,
      atCap: false
    });
    expect(data.remaining).toBe(3);
    expect(captured.stderrText()).toBe('');
    expect(control.calls[0]).toMatchObject({ maxCycles: 3, sessionId: SESSION });
    expect(process.exitCode).toBe(0);
  });

  it('when the artifact is at cap, should emit the block action and exit one', async () => {
    // given: an artifact with two cycles and --max-cycles 2
    // when: repair-status runs with --json
    // then: the envelope reports atCap, carries the block next action and exits one
    const root = makeRoot();
    writeRdArtifact(root, CYCLED_BODY);
    const captured = await runStatus(['--project', root, '--max-cycles', '2', '--json']);
    const envelope = envelopeOf(captured);
    expect(envelope.data).toMatchObject({ cycleCount: 2, maxCycles: 2, atCap: true });
    expect(envelope.nextActions).toEqual([
      'Repair cap reached (2/2). Emit a blocked TXT handoff and stop the loop.'
    ]);
    expect(process.exitCode).toBe(1);
  });
});

describe('(integration) session-scoped artifact lookup through the command', () => {
  it('when --session-id is supplied, should scope the report to that session', async () => {
    // given: an RD artifact under sid-repair with a custom max-cycles override
    // when: repair-status runs with --session-id and --max-cycles 5
    // then: the service receives the session scope and the report shows the larger cap
    const root = makeRoot();
    writeRdArtifact(root, CYCLED_BODY);
    const captured = await runStatus([
      '--project',
      root,
      '--session-id',
      SESSION,
      '--max-cycles',
      '5',
      '--json'
    ]);
    const envelope = envelopeOf(captured);
    expect(control.calls[0]).toEqual({
      projectRoot: root,
      requestId: RID,
      maxCycles: 5,
      sessionId: SESSION
    });
    expect(envelope.data).toMatchObject({
      sessionId: SESSION,
      cycleCount: 2,
      maxCycles: 5,
      remaining: 3,
      atCap: false
    });
    expect(envelope.nextActions).toEqual(['3 repair cycle(s) remaining before block.']);
  });
});

describe('(a11y) missing artifact and service failure envelopes', () => {
  it('when no RD artifact exists, should emit REQUEST_NOT_FOUND in JSON and text modes', async () => {
    // given: a repair-cycle service that returns null
    // when: repair-status runs with and without --json
    // then: both modes report REQUEST_NOT_FOUND and exit one
    control.useOverride = true;
    control.report = null;
    const base = ['--project', PROJECT_ROOT_FOR_OVERRIDE, '--session-id', SESSION];
    const jsonRun = await runStatus([...base, '--json']);
    const envelope = envelopeOf(jsonRun);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'request.repair-status',
      code: 'REQUEST_NOT_FOUND',
      message: `No RD artifact found for requestId=${RID}`,
      data: { requestId: RID }
    });
    expect(envelope.nextActions).toEqual(['Verify the request id and session id']);
    expect(process.exitCode).toBe(1);

    const textRun = await runStatus(base);
    expect(textRun.stdout).toEqual([]);
    expect(textRun.stderrText()).toContain(
      `REQUEST_NOT_FOUND: No RD artifact found for requestId=${RID}`
    );
    expect(textRun.stderrText()).toContain('- Verify the request id and session id');
    expect(process.exitCode).toBe(1);
  });

  it('when the service throws, should emit REQUEST_REPAIR_STATUS_FAILED in both modes', async () => {
    // given: a repair-cycle service that throws an Error
    // when: repair-status runs once with --json and once without it
    // then: both modes report REQUEST_REPAIR_STATUS_FAILED and exit one
    control.error = new Error('read boom');
    const base = ['--project', PROJECT_ROOT_FOR_OVERRIDE];
    const jsonRun = await runStatus([...base, '--json']);
    const envelope = envelopeOf(jsonRun);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'request.repair-status',
      code: 'REQUEST_REPAIR_STATUS_FAILED',
      message: 'read boom',
      data: { requestId: RID }
    });
    expect(envelope.nextActions).toEqual(['Verify the artifact path before retrying']);
    expect(process.exitCode).toBe(1);

    const textRun = await runStatus(base);
    expect(textRun.stdout).toEqual([]);
    expect(textRun.stderrText()).toContain('REQUEST_REPAIR_STATUS_FAILED: read boom');
    expect(process.exitCode).toBe(1);
  });
});
