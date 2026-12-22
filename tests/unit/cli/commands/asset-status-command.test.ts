// tests/unit/cli/commands/asset-status-command.test.ts
//
// `peaks asset status` against a real temp SQLite state database: loop and bee
// lifecycle counts, crystallization events projected into the envelope,
// `--loop` created/updated deduplication, `--bee` narrowing, JSON and text
// rendering, and the outer ASSET_STATUS_FAILED envelope.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';

const control = vi.hoisted(() => ({
  serviceOverride: null as null | {
    list: (opts?: Record<string, unknown>) => unknown[];
  },
  throwOnCreate: false
}));

vi.mock('../../../../src/cli/commands/asset-command-shared.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/cli/commands/asset-command-shared.js')>();
  return {
    ...actual,
    createCrystallizationService: (
      db: Parameters<typeof actual.createCrystallizationService>[0]
    ): ReturnType<typeof actual.createCrystallizationService> => {
      if (control.throwOnCreate) throw new Error('db wiring boom');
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
  type CrystallizationEventInput
} from '../../../../src/services/crystallization/index.js';
import { openAssetDb } from '../../../../src/cli/commands/asset-command-shared.js';
import { registerAssetStatusCommand } from '../../../../src/cli/commands/asset-status-command.js';

declareDimensions('tests/unit/cli/commands/asset-status-command.test.ts', [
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

type EventShape = {
  id?: string;
  trigger?: string;
  lifecycle_status?: string;
  created_loop_release_id?: string;
  updated_loop_release_id?: string;
  created_at?: string;
};

const BRIEF = {
  what_happened: 'Ran the slice and collected evidence.',
  why_it_matters: 'The evidence supports a stable loop.',
  what_learned: 'Brief framing keeps disposal explicit.',
  what_action: 'Dispose the event after the review.'
};

const roots: string[] = [];
let savedExitCode: typeof process.exitCode;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.serviceOverride = null;
  control.throwOnCreate = false;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  control.serviceOverride = null;
  control.throwOnCreate = false;
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

function makeProject(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-asset-status-'));
  roots.push(root);
  return root;
}

function seedLoop(db: ReturnType<typeof openAssetDb>, id: string, status: string): void {
  db.prepare(
    `INSERT INTO loop_release (
       id, name, scenario, trigger_policy, success_criteria_json, interaction_policy,
       feedback_policy, evolution_policy, evaluator_policy_json, lifecycle_status,
       version, schema_version, archived_at
     ) VALUES (?, 'Loop', 'Scenario', 'Trigger', '["criterion"]', 'Human-NL-Choice-Only',
       'Feedback', 'Evolution', '["evaluator"]', ?, '0.1.0', 'peaks.loop/1',
       '2026-01-01T00:00:00.000Z')`
  ).run(id, status);
}

function seedBee(db: ReturnType<typeof openAssetDb>, name: string, version: string): void {
  db.prepare(
    `INSERT INTO bee_release (bee_name, version, source, archived_at, archived_by)
     VALUES (?, ?, 'user', '2026-01-01T00:00:00.000Z', 'user')`
  ).run(name, version);
}

function seedEvent(
  db: ReturnType<typeof openAssetDb>,
  opts: { createdLoopId?: string; updatedLoopId?: string } = {}
): void {
  const input: CrystallizationEventInput = {
    trigger: 'user_explicit',
    evidence_brief: BRIEF,
    ...(opts.createdLoopId !== undefined ? { created_loop_release_id: opts.createdLoopId } : {}),
    ...(opts.updatedLoopId !== undefined ? { updated_loop_release_id: opts.updatedLoopId } : {})
  };
  insertCrystallizationEvent(db, input);
}

function seedProject(root: string): void {
  const db = openAssetDb(root);
  try {
    seedLoop(db, 'loop-shared', 'candidate');
    seedLoop(db, 'loop-other', 'candidate');
    seedLoop(db, 'loop-stable', 'stable');
    seedLoop(db, 'loop-retired', 'retired');
    seedBee(db, 'bee-beta', '1.0.0');
    seedBee(db, 'bee-beta', '2.0.0');
    seedBee(db, 'bee-alpha', '1.0.0');
    seedEvent(db, { createdLoopId: 'loop-shared', updatedLoopId: 'loop-shared' });
    seedEvent(db, { createdLoopId: 'loop-other' });
    seedEvent(db, { createdLoopId: 'loop-shared' });
  } finally {
    db.close();
  }
}

async function runStatus(args: readonly string[]): Promise<CapturedIo> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  const asset = new Command('asset');
  registerAssetStatusCommand(asset, io);
  await asset.parseAsync(['status', ...args], { from: 'user' });
  return captured;
}

function envelopeOf(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

function eventFixture(
  id: string | undefined,
  createdLoop: string | undefined = undefined
): Record<string, unknown> {
  return {
    id,
    trigger: 'user_explicit',
    lifecycle_status: 'candidate',
    created_loop_release_id: createdLoop,
    updated_loop_release_id: undefined,
    created_bee_release_id: undefined,
    updated_bee_release_id: undefined,
    created_at: '2026-01-01T00:00:00.000Z'
  };
}

describe('(behavior) status over a seeded state database', () => {
  it('when no filters are given, should report lifecycle counts and every event', async () => {
    // given: a project with loops in three statuses, two bees and three events
    // when: asset status runs with --json and no filters
    // then: counts are grouped, events are projected and the next action suggests --loop
    const root = makeProject();
    seedProject(root);
    const captured = await runStatus(['--project', root, '--json']);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('asset.status');
    expect(envelope.data.filters).toEqual({});
    expect(envelope.data.crystallization_events).toBe(3);
    expect(envelope.data.loop_release_counts_by_lifecycle).toEqual({
      candidate: 2,
      stable: 1,
      retired: 1
    });
    expect(envelope.data.bee_release_counts_by_name).toEqual([
      { bee_name: 'bee-alpha', n: 1 },
      { bee_name: 'bee-beta', n: 2 }
    ]);
    const events = envelope.data.events as EventShape[];
    expect(events).toHaveLength(3);
    expect(events.some((event) => event.trigger === 'user_explicit')).toBe(true);
    expect(events.some((event) => event.lifecycle_status === 'candidate')).toBe(true);
    expect(events.some((event) => typeof event.created_at === 'string')).toBe(true);
    expect(envelope.data.nextActions).toEqual([
      "Pass --loop <id> to drill into a specific loop's crystallization history."
    ]);
    expect(process.exitCode).toBe(0);
  });

  it('when --loop is given, should deduplicate created and updated event hits', async () => {
    // given: a seeded project where one event references loop-shared twice
    // when: asset status runs with --loop loop-shared
    // then: its filter is echoed, the event list is deduplicated and next action names loop show
    const root = makeProject();
    seedProject(root);
    const captured = await runStatus(['--project', root, '--loop', 'loop-shared', '--json']);
    const envelope = envelopeOf(captured);
    expect(envelope.data.filters).toEqual({ loop: 'loop-shared' });
    expect(envelope.data.crystallization_events).toBe(2);
    const ids = (envelope.data.events as EventShape[]).map((event) => event.id);
    expect(new Set(ids).size).toBe(2);
    expect(ids).not.toContain(undefined);
    expect(envelope.data.nextActions).toEqual([
      'Run `peaks loop show --loop loop-shared` for the loop detail view.'
    ]);
  });

  it('when --bee is given, should narrow bee counts and echo the filter', async () => {
    // given: a seeded project with two bee names
    // when: asset status runs with --bee bee-alpha
    // then: only bee-alpha remains in the counts and the filter is echoed
    const root = makeProject();
    seedProject(root);
    const captured = await runStatus(['--project', root, '--bee', 'bee-alpha', '--json']);
    const envelope = envelopeOf(captured);
    expect(envelope.data.filters).toEqual({ bee: 'bee-alpha' });
    expect(envelope.data.bee_release_counts_by_name).toEqual([{ bee_name: 'bee-alpha', n: 1 }]);
    expect(envelope.data.crystallization_events).toBe(3);
  });

  it('when status runs without --json, should print the data block on stdout', async () => {
    // given: a seeded project
    // when: asset status runs in text mode
    // then: stdout is the data JSON with the default filter object
    const root = makeProject();
    seedProject(root);
    const captured = await runStatus(['--project', root]);
    const data = JSON.parse(captured.text()) as { filters: Record<string, unknown> };
    expect(data.filters).toEqual({});
    expect(captured.stderrText()).toBe('');
  });
});

describe('(integration) injected event lists exercise dedupe and projection edges', () => {
  it('when no loop filter is set, should project missing and undefined events without throwing', async () => {
    // given: an injected service whose list returns a valid, an id-less and an undefined event
    // when: asset status runs without filters in JSON mode
    // then: every entry is counted and the undefined ones project to empty objects
    const root = makeProject();
    control.serviceOverride = {
      list: () => [eventFixture('e1', 'loop-shared'), eventFixture(undefined), undefined as never]
    };
    const captured = await runStatus(['--project', root, '--json']);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.data.crystallization_events).toBe(3);
    const events = envelope.data.events as EventShape[];
    expect(events[0]?.id).toBe('e1');
    expect(events[0]?.created_loop_release_id).toBe('loop-shared');
    expect(events[1]?.id).toBeUndefined();
    expect(events[2]).toEqual({});
  });

  it('when a loop filter is set, should drop missing ids and duplicate ids from both lists', async () => {
    // given: an injected service returning duplicates, an empty id and an undefined event
    // when: asset status runs with --loop L
    // then: only the two uniquely identified events survive in creation order
    const root = makeProject();
    control.serviceOverride = {
      list: (opts?: Record<string, unknown>) => {
        if (opts?.created_loop_release_id === 'L') {
          return [
            eventFixture('e1', 'L'),
            eventFixture('e1', 'L'),
            eventFixture(undefined, 'L'),
            eventFixture('', 'L'),
            undefined as never,
            eventFixture('e2', 'L')
          ];
        }
        return [eventFixture('e1', 'L')];
      }
    };
    const captured = await runStatus(['--project', root, '--loop', 'L', '--json']);
    const envelope = envelopeOf(captured);
    const ids = (envelope.data.events as EventShape[]).map((event) => event.id);
    expect(envelope.data.crystallization_events).toBe(2);
    expect(ids).toEqual(['e1', 'e2']);
  });
});

describe('(a11y) failure envelope', () => {
  it('when service wiring throws, should emit ASSET_STATUS_FAILED in JSON and text modes', async () => {
    // given: a service factory that throws while opening the project's state database
    // when: asset status runs in JSON mode and then in text mode
    // then: both fail with the echoed filters, exit 1, and text renders on stderr
    const root = makeProject();
    control.throwOnCreate = true;

    const jsonRun = await runStatus(['--project', root, '--loop', 'lp', '--bee', 'b', '--json']);
    const envelope = envelopeOf(jsonRun);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'asset.status',
      code: 'ASSET_STATUS_FAILED',
      message: 'db wiring boom',
      data: { loop: 'lp', bee: 'b' }
    });
    expect(envelope.nextActions).toEqual(['Verify the loop / bee identifiers.']);
    expect(process.exitCode).toBe(1);

    const textRun = await runStatus(['--project', root, '--loop', 'lp', '--bee', 'b']);
    expect(textRun.stdout).toEqual([]);
    expect(textRun.stderrText()).toContain('ASSET_STATUS_FAILED: db wiring boom');
    expect(process.exitCode).toBe(1);
  });
});
