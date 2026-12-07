// tests/unit/cli/dispatch-applied-criteria.test.ts
//
// rid-532 (control-loop-p0 / P0-record-persist): `DispatchRecord.appliedCriteria`
// and `writeInitialDispatchRecord` already accepted the field, but no caller ever
// supplied it, so the persisted record never said which criteria were applied.
// `--applied-criteria` is that caller-side seam: the option parses, the writer
// threads it, and the record carries it only when the flag was supplied.
//
// Dimensions covered: behavior, integration.
// Dimensions omitted:
//   - render: the assertions read the dispatch record off disk, not a rendered
//     output surface.
//   - a11y:   no human-visible text or exit code beyond a clean dispatch.

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { makeCapturedIo } from '../_setup/io.js';
import { registerSubAgentCommands } from '../../../src/cli/commands/sub-agent-commands.js';

declareDimensions(
  'tests/unit/cli/dispatch-applied-criteria.test.ts',
  ['behavior', 'integration'],
  [
    {
      dim: 'render',
      reason: 'the assertions read the dispatch record off disk, not a rendered output surface'
    },
    { dim: 'a11y', reason: 'no human-visible text or exit code beyond a clean dispatch' }
  ]
);

interface DispatchEnvelope {
  readonly ok: boolean;
  readonly data: { readonly dispatchRecordPath: string };
}

const SESSION_ID = 'rid-532-applied-criteria';

/**
 * A dispatch through the real CLI does session resolution, a file lock and a
 * record write; under Stryker's sandbox that occasionally crosses vitest's 5 s
 * default. The budget is a guard on harness latency, not on the assertion.
 */
const DISPATCH_TEST_TIMEOUT_MS = 30_000;

let project: string;

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), 'rid-532-criteria-'));
});

afterEach(() => {
  try {
    rmSync(project, { recursive: true, force: true });
  } catch {
    // Windows open-handle race on the tmp dir; it is reapable either way.
  }
});

async function runDispatch(extraArgs: readonly string[]): Promise<DispatchEnvelope> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerSubAgentCommands(program, io);
  await program.parseAsync(
    [
      'sub-agent',
      'dispatch',
      'rd',
      '--prompt',
      'rid-532 probe — applied criteria',
      '--session-id',
      SESSION_ID,
      '--project',
      project,
      '--graph-node',
      'n1',
      '--json',
      ...extraArgs
    ],
    { from: 'user' }
  );
  return JSON.parse(captured.text()) as DispatchEnvelope;
}

function readAppliedCriteria(recordPath: string): unknown {
  const record = JSON.parse(readFileSync(recordPath, 'utf8')) as { appliedCriteria?: unknown };
  return record.appliedCriteria;
}

describe('Scenario: behavior — the applied criteria are stamped onto the record', () => {
  it(
    'when --applied-criteria names two ids, should persist them in order',
    async () => {
      // given: a dispatch naming two criterion ids
      // when:  the dispatch record is written
      // then:  the record carries the same two ids in the same order
      const env = await runDispatch(['--applied-criteria', 'c-1,c-2']);
      expect(readAppliedCriteria(env.data.dispatchRecordPath)).toEqual(['c-1', 'c-2']);
    },
    DISPATCH_TEST_TIMEOUT_MS
  );

  it(
    'when the flag is absent, should leave the key out of the record',
    async () => {
      // given: a dispatch that names no criteria
      // when:  the dispatch record is written
      // then:  the key is absent rather than an empty array
      const env = await runDispatch([]);
      expect(readAppliedCriteria(env.data.dispatchRecordPath)).toBeUndefined();
    },
    DISPATCH_TEST_TIMEOUT_MS
  );

  it(
    'when the ids carry spaces and an empty slot, should trim and drop the empties',
    async () => {
      // given: an id list with padding and a gap between the ids
      // when:  the option parser runs
      // then:  the record carries only the two trimmed ids
      const env = await runDispatch(['--applied-criteria', ' c-1 , , c-2 ']);
      expect(readAppliedCriteria(env.data.dispatchRecordPath)).toEqual(['c-1', 'c-2']);
    },
    DISPATCH_TEST_TIMEOUT_MS
  );

  it(
    'when the list has only separators, should not store an empty id array',
    async () => {
      // given: a value that splits into two blank ids and nothing else
      // when:  the option parser runs
      // then:  the record does not carry an array of ids (the list is normalised away)
      const env = await runDispatch(['--applied-criteria', ',']);
      expect(Array.isArray(readAppliedCriteria(env.data.dispatchRecordPath))).toBe(false);
    },
    DISPATCH_TEST_TIMEOUT_MS
  );
});

describe('Scenario: integration — the option round-trips through the real CLI', () => {
  it(
    'when the dispatch completes, should succeed with the record pointing at the stamped ids',
    async () => {
      // given: a dispatch that supplies one criterion id
      // when:  the real command action runs
      // then:  the envelope is ok and the record it names carries that id
      const env = await runDispatch(['--applied-criteria', 'c-only']);
      expect(env.ok).toBe(true);
      expect(readAppliedCriteria(env.data.dispatchRecordPath)).toEqual(['c-only']);
    },
    DISPATCH_TEST_TIMEOUT_MS
  );
});
