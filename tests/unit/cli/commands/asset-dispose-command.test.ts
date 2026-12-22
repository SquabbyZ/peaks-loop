// tests/unit/cli/commands/asset-dispose-command.test.ts
//
// `peaks asset dispose`: invalid-mode refusal, missing-event refusal, retain
// no-op, trace_only retirement, destroy retirement of linked loop releases and
// the outer failure envelope. Real SQLite state is seeded under temp project
// roots; a conditional service override drives the update-failure branches.
//
// Dimensions covered: behavior, render, integration, a11y.

import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';

const control = vi.hoisted(() => ({
  serviceOverride: null as null | {
    read: (id: string) => unknown;
    updateStatus: (id: string, next: string) => unknown;
  }
}));

vi.mock('../../../../src/cli/commands/asset-command-shared.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/cli/commands/asset-command-shared.js')>();
  return {
    ...actual,
    createCrystallizationService: (
      db: Parameters<typeof actual.createCrystallizationService>[0]
    ): ReturnType<typeof actual.createCrystallizationService> => {
      if (control.serviceOverride !== null) {
        return control.serviceOverride as unknown as ReturnType<
          typeof actual.createCrystallizationService
        >;
      }
      return actual.createCrystallizationService(db);
    }
  };
});

import {
  insertCrystallizationEvent,
  type CrystallizationEvent,
  type CrystallizationEventInput
} from '../../../../src/services/crystallization/index.js';
import { openAssetDb } from '../../../../src/cli/commands/asset-command-shared.js';
import { registerAssetDisposeCommand } from '../../../../src/cli/commands/asset-dispose-command.js';

declareDimensions('tests/unit/cli/commands/asset-dispose-command.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

const BRIEF = {
  what_happened: 'Ran the slice and collected evidence.',
  why_it_matters: 'The evidence supports a stable loop.',
  what_learned: 'Brief framing keeps disposal explicit.',
  what_action: 'Dispose the event after the review.'
};

const roots: string[] = [];
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.serviceOverride = null;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  control.serviceOverride = null;
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

function makeProject(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-asset-dispose-'));
  roots.push(root);
  return root;
}

function seedLoop(db: ReturnType<typeof openAssetDb>, id: string): void {
  db.prepare(
    `INSERT INTO loop_release (
       id, name, scenario, trigger_policy, success_criteria_json, interaction_policy,
       feedback_policy, evolution_policy, evaluator_policy_json, lifecycle_status,
       version, schema_version, archived_at
     ) VALUES (?, 'Loop', 'Scenario', 'Trigger', '["criterion"]', 'Human-NL-Choice-Only',
       'Feedback', 'Evolution', '["evaluator"]', 'candidate', '0.1.0', 'peaks.loop/1',
       '2026-01-01T00:00:00.000Z')`
  ).run(id);
}

function seedEvent(
  root: string,
  opts: { createdLoopId?: string; updatedLoopId?: string } = {}
): CrystallizationEvent {
  const db = openAssetDb(root);
  try {
    const loopIds = new Set<string>();
    if (opts.createdLoopId !== undefined) loopIds.add(opts.createdLoopId);
    if (opts.updatedLoopId !== undefined) loopIds.add(opts.updatedLoopId);
    for (const loopId of loopIds) seedLoop(db, loopId);
    const input: CrystallizationEventInput = {
      trigger: 'user_explicit',
      evidence_brief: BRIEF,
      ...(opts.createdLoopId !== undefined ? { created_loop_release_id: opts.createdLoopId } : {}),
      ...(opts.updatedLoopId !== undefined ? { updated_loop_release_id: opts.updatedLoopId } : {})
    };
    return insertCrystallizationEvent(db, input);
  } finally {
    db.close();
  }
}

function eventStatus(root: string, id: string): string | undefined {
  const db = openAssetDb(root);
  try {
    const row = db
      .prepare('SELECT lifecycle_status FROM crystallization_event WHERE id = ?')
      .get(id) as { lifecycle_status: string } | undefined;
    return row?.lifecycle_status;
  } finally {
    db.close();
  }
}

function loopStatus(root: string, id: string): string | undefined {
  const db = openAssetDb(root);
  try {
    const row = db.prepare('SELECT lifecycle_status FROM loop_release WHERE id = ?').get(id) as
      { lifecycle_status: string } | undefined;
    return row?.lifecycle_status;
  } finally {
    db.close();
  }
}

async function runDispose(args: readonly string[]): Promise<{
  captured: ReturnType<typeof makeCapturedIo>['captured'];
  exitCode: number;
}> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  const asset = new Command('asset');
  registerAssetDisposeCommand(asset, io);
  await asset.parseAsync(['dispose', ...args], { from: 'user' });
  return { captured, exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0 };
}

function envelopeOf(captured: ReturnType<typeof makeCapturedIo>['captured']): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

describe('(behavior) dispose refusals before touching events', () => {
  it('when --mode is invalid, should refuse in JSON and human modes without creating state', async () => {
    // given: a temp project and an unsupported mode value
    // when: dispose runs with JSON output and then without it
    // then: ASSET_INVALID_MODE exits 1 and no .peaks tree is created
    const root = makeProject();

    const jsonRun = await runDispose([
      '--crystallization-event',
      'crys-111111111111',
      '--mode',
      'bogus',
      '--project',
      root,
      '--json'
    ]);
    const envelope = envelopeOf(jsonRun.captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'asset.dispose',
      code: 'ASSET_INVALID_MODE',
      data: { mode: 'bogus' }
    });
    expect(envelope.message).toContain('trace_only|retain|destroy');
    expect(envelope.nextActions).toEqual(['Pass --mode trace_only / retain / destroy.']);
    expect(jsonRun.exitCode).toBe(1);
    expect(existsSync(join(root, '.peaks'))).toBe(false);

    const humanRun = await runDispose([
      '--crystallization-event',
      'crys-111111111111',
      '--mode',
      'bogus',
      '--project',
      root
    ]);
    expect(humanRun.exitCode).toBe(1);
    expect(humanRun.captured.stdout).toEqual([]);
    expect(humanRun.captured.stderrText()).toContain('ASSET_INVALID_MODE: --mode must be one of');
  });

  it('when the crystallization event does not exist, should report ASSET_EVENT_NOT_FOUND', async () => {
    // given: a temp project with no seeded event
    // when: dispose runs with a valid mode and unknown event id
    // then: the failure envelope echoes the id and exits 1
    const root = makeProject();

    const run = await runDispose([
      '--crystallization-event',
      'crys-missing',
      '--mode',
      'trace_only',
      '--project',
      root,
      '--json'
    ]);

    expect(run.exitCode).toBe(1);
    expect(envelopeOf(run.captured)).toMatchObject({
      ok: false,
      command: 'asset.dispose',
      code: 'ASSET_EVENT_NOT_FOUND',
      data: { eventId: 'crys-missing' }
    });
    expect(envelopeOf(run.captured).message).toContain(
      "crystallization event 'crys-missing' not found"
    );
    expect(envelopeOf(run.captured).nextActions).toEqual(['Verify the event id.']);
  });
});

describe('(behavior) dispose mode transitions', () => {
  it('when mode is retain, should leave the event and linked loops untouched', async () => {
    // given: an event linked to a created loop
    // when: dispose runs with --mode retain
    // then: the event stays candidate and the envelope declares no DB change
    const root = makeProject();
    const event = seedEvent(root, { createdLoopId: 'loop-created' });

    const run = await runDispose([
      '--crystallization-event',
      event.id,
      '--mode',
      'retain',
      '--project',
      root,
      '--json'
    ]);

    expect(run.exitCode).toBe(0);
    const envelope = envelopeOf(run.captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.data).toEqual({
      crystallization_event_id: event.id,
      mode: 'retain',
      lifecycle_status: 'candidate',
      note: 'no DB change; event retained as-is'
    });
    expect(envelope.nextActions).toEqual([
      'Run `peaks asset status --loop <id>` to inspect the lifecycle state of the linked assets.'
    ]);
    expect(eventStatus(root, event.id)).toBe('candidate');
    expect(loopStatus(root, 'loop-created')).toBe('candidate');
  });

  it('when --mode is omitted, should default to trace_only and retire only the event', async () => {
    // given: an event with a created loop and no explicit --mode flag
    // when: dispose runs through the registered command
    // then: the default trace_only retires the event, keeps the loop candidate and sets exit 0
    const root = makeProject();
    const event = seedEvent(root, { createdLoopId: 'loop-trace' });

    const run = await runDispose([
      '--crystallization-event',
      event.id,
      '--project',
      root,
      '--json'
    ]);

    expect(run.exitCode).toBe(0);
    const envelope = envelopeOf(run.captured);
    expect(envelope.data).toMatchObject({
      crystallization_event_id: event.id,
      mode: 'trace_only',
      lifecycle_status: 'retired',
      retired_assets: 'none',
      nextActions: ['Run `peaks asset status` to confirm the lifecycle transition.']
    });
    expect(envelope.nextActions).toEqual([]);
    expect(eventStatus(root, event.id)).toBe('retired');
    expect(loopStatus(root, 'loop-trace')).toBe('candidate');
  });

  it('when mode is destroy with created and updated loops, should retire both loops and the event', async () => {
    // given: an event linked to two loop_release rows
    // when: dispose runs with --mode destroy
    // then: both loop rows and the event become retired without deleting rows
    const root = makeProject();
    const event = seedEvent(root, {
      createdLoopId: 'loop-created',
      updatedLoopId: 'loop-updated'
    });

    const run = await runDispose([
      '--crystallization-event',
      event.id,
      '--mode',
      'destroy',
      '--project',
      root,
      '--json'
    ]);

    expect(run.exitCode).toBe(0);
    expect(envelopeOf(run.captured).data).toMatchObject({
      crystallization_event_id: event.id,
      mode: 'destroy',
      lifecycle_status: 'retired',
      retired_assets: 'loop_release retired (no rows deleted)'
    });
    expect(eventStatus(root, event.id)).toBe('retired');
    expect(loopStatus(root, 'loop-created')).toBe('retired');
    expect(loopStatus(root, 'loop-updated')).toBe('retired');
  });

  it('when mode is destroy with a single linked loop, should retire just that loop', async () => {
    // given: an event linked only through updated_loop_release_id
    // when: dispose runs with --mode destroy
    // then: the updated loop is retired and no error is raised for the missing created id
    const root = makeProject();
    const event = seedEvent(root, { updatedLoopId: 'loop-only-updated' });

    const run = await runDispose([
      '--crystallization-event',
      event.id,
      '--mode',
      'destroy',
      '--project',
      root,
      '--json'
    ]);

    expect(run.exitCode).toBe(0);
    expect(eventStatus(root, event.id)).toBe('retired');
    expect(loopStatus(root, 'loop-only-updated')).toBe('retired');
  });

  it('when mode is destroy and the event has no linked loops, should retire only the event', async () => {
    // given: an event with no created or updated loop pointers
    // when: dispose runs with --mode destroy
    // then: retirement succeeds with no loop updates
    const root = makeProject();
    const event = seedEvent(root);

    const run = await runDispose([
      '--crystallization-event',
      event.id,
      '--mode',
      'destroy',
      '--project',
      root,
      '--json'
    ]);

    expect(run.exitCode).toBe(0);
    expect(envelopeOf(run.captured).data.lifecycle_status).toBe('retired');
    expect(eventStatus(root, event.id)).toBe('retired');
  });

  it('when updateStatus yields no row, should fall back to retired in the envelope', async () => {
    // given: a service override whose read returns an event but updateStatus returns undefined
    // when: dispose runs in trace_only and destroy modes
    // then: both envelopes report lifecycle_status retired and exit 0
    const root = makeProject();
    control.serviceOverride = {
      read: (id: string) => ({ id, lifecycle_status: 'candidate' }),
      updateStatus: () => undefined
    };

    for (const mode of ['trace_only', 'destroy'] as const) {
      const run = await runDispose([
        '--crystallization-event',
        'crys-deadbeef00',
        '--mode',
        mode,
        '--project',
        root,
        '--json'
      ]);
      expect(run.exitCode).toBe(0);
      expect(envelopeOf(run.captured).data).toMatchObject({
        crystallization_event_id: 'crys-deadbeef00',
        mode,
        lifecycle_status: 'retired'
      });
    }
  });
});

describe('(integration) dispose failure envelope', () => {
  it('when the project path cannot host .peaks, should emit ASSET_DISPOSE_FAILED', async () => {
    // given: a regular file passed where the project root directory should be
    // when: dispose runs with JSON output
    // then: the thrown fs error becomes a failure envelope with exit 1
    const root = makeProject();
    const blocker = join(root, 'not-a-directory');
    writeFileSync(blocker, 'blocker', 'utf8');

    const run = await runDispose([
      '--crystallization-event',
      'crys-deadbeef00',
      '--mode',
      'trace_only',
      '--project',
      blocker,
      '--json'
    ]);

    expect(run.exitCode).toBe(1);
    const envelope = envelopeOf(run.captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'asset.dispose',
      code: 'ASSET_DISPOSE_FAILED',
      data: { eventId: 'crys-deadbeef00' }
    });
    expect(envelope.message ?? '').not.toBe('');
    expect(envelope.nextActions).toEqual(['Verify the event id and --mode flag.']);
  });
});

describe('(render) and (a11y) dispose envelopes', () => {
  it('when dispose succeeds without --json, should print the data block and next line', async () => {
    // given: a seeded event and human output mode
    // when: dispose runs with --mode retain and no --json
    // then: stdout carries the pretty data JSON and the next: action line
    const root = makeProject();
    const event = seedEvent(root);

    const run = await runDispose([
      '--crystallization-event',
      event.id,
      '--mode',
      'retain',
      '--project',
      root
    ]);

    expect(run.exitCode).toBe(0);
    expect(run.captured.stderr).toEqual([]);
    expect(run.captured.text()).toContain(`"crystallization_event_id": "${event.id}"`);
    expect(run.captured.text()).toContain(
      'next: Run `peaks asset status --loop <id>` to inspect the lifecycle state of the linked assets.'
    );
  });

  it('when the event is missing without --json, should print the failure code and hint on stderr', async () => {
    // given: a temp project with no matching event
    // when: dispose runs without --json
    // then: stderr carries the code, message and next action with empty stdout
    const root = makeProject();

    const run = await runDispose([
      '--crystallization-event',
      'crys-absent',
      '--mode',
      'trace_only',
      '--project',
      root
    ]);

    expect(run.exitCode).toBe(1);
    expect(run.captured.stdout).toEqual([]);
    expect(run.captured.stderrText()).toContain(
      "ASSET_EVENT_NOT_FOUND: crystallization event 'crys-absent' not found"
    );
    expect(run.captured.stderrText()).toContain('- Verify the event id.');
  });
});
