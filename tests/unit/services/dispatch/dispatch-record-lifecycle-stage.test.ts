// tests/unit/services/dispatch/dispatch-record-lifecycle-stage.test.ts
//
// Branch coverage for the non-completion dispatch lifecycle transitions:
// markDisposed and setStage, including cancelled-record guards, border-stop
// refusal and the bounded stage-label validation error.
//
// Dimensions covered: behavior, integration, a11y.
// Dimensions omitted:
//   - render: transitions return structured records, not rendered output

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  appendHeartbeat,
  readRecord,
  writeInitialDispatchRecord
} from '../../../../src/services/dispatch/dispatch-record-writer.js';
import {
  markDisposed,
  setStage
} from '../../../../src/services/dispatch/dispatch-record-lifecycle.js';
import type { SubAgentToolCall } from '../../../../src/services/dispatch/sub-agent-dispatcher.js';
import { makeBorders } from './_borders-fixtures.js';

declareDimensions(
  'tests/unit/services/dispatch/dispatch-record-lifecycle-stage.test.ts',
  ['behavior', 'integration', 'a11y'],
  [{ dim: 'render', reason: 'transitions return structured records, not rendered output' }]
);

const SID = 'sid-lifecycle-stage';
const TOOL_CALL: SubAgentToolCall = { name: 'Task', args: {} };
const T0 = (): Date => new Date('2026-12-22T11:00:00.000Z');
const T1 = (): Date => new Date('2026-12-22T11:05:00.000Z');
const T2 = (): Date => new Date('2026-12-22T11:10:00.000Z');

let root = '';

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'peaks-dispatch-stage-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function writeRecord(
  requestId: string,
  borders?: ReturnType<typeof makeBorders>
): { path: string } {
  const written = writeInitialDispatchRecord({
    projectRoot: root,
    sessionId: SID,
    requestId,
    role: 'rd',
    prompt: 'stage work',
    toolCall: TOOL_CALL,
    batchId: 'batch-stage',
    now: T0,
    ...(borders !== undefined ? { borders } : {})
  });
  return { path: written.path };
}

function cancelRecord(path: string): void {
  const raw = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  writeFileSync(
    path,
    `${JSON.stringify(
      {
        ...raw,
        status: 'cancelled',
        outcome: 'cancelled',
        completedAt: T1().toISOString()
      },
      null,
      2
    )}\n`,
    'utf8'
  );
}

describe('behavior — markDisposed and setStage', () => {
  it('when markDisposed runs without a clock, should stamp a valid ISO time', () => {
    // given: a queued record
    // when: when markDisposed runs without a clock
    // then: the result should stamp a valid ISO time
    const { path } = writeRecord('rid-dispose-default');

    const result = markDisposed(path);

    expect(result.record.disposed).toBe(true);
    expect(result.record.disposedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(readRecord(path).disposed).toBe(true);
  });

  it('when markDisposed receives a clock, should use that timestamp', () => {
    // given: a queued record and a fixed clock
    // when: when markDisposed receives a clock
    // then: the result should use that timestamp
    const { path } = writeRecord('rid-dispose-clock');

    const result = markDisposed(path, T1);

    expect(result.record.disposedAt).toBe(T1().toISOString());
  });

  it('when markDisposed runs on a cancelled record, should return it unchanged', () => {
    // given: a cancelled record
    // when: when markDisposed runs on a cancelled record
    // then: the result should return it unchanged
    const { path } = writeRecord('rid-dispose-cancelled');
    cancelRecord(path);
    const before = readRecord(path);

    const result = markDisposed(path, T2);

    expect(result.record).toEqual(before);
  });

  it('when setStage receives valid labels and null, should persist and clear the stage', () => {
    // given: a queued record
    // when: when setStage receives valid labels and null
    // then: the result should persist and clear the stage
    const { path } = writeRecord('rid-stage-valid');

    const staged = setStage({ recordPath: path, stage: 'writing', now: T1 });
    expect(staged.record.stage).toBe('writing');
    expect(readRecord(path).stage).toBe('writing');
    const cleared = setStage({ recordPath: path, stage: null, now: T2 });
    expect(cleared.record.stage).toBeNull();
    expect(readRecord(path).stage).toBeNull();
  });

  it('when setStage receives an unknown stage, should throw INVALID_STAGE', () => {
    // given: a queued record and an out-of-enum stage
    // when: when setStage receives an unknown stage
    // then: the result should throw INVALID_STAGE
    const { path } = writeRecord('rid-stage-invalid');

    let code: string | undefined;
    try {
      setStage({ recordPath: path, stage: 'bogus' as never, now: T1 });
    } catch (error: unknown) {
      code = (error as { code?: string }).code;
    }

    expect(code).toBe('INVALID_STAGE');
  });

  it('when setStage runs on a cancelled record, should return it unchanged', () => {
    // given: a cancelled record
    // when: when setStage runs on a cancelled record
    // then: the result should return it unchanged
    const { path } = writeRecord('rid-stage-cancelled');
    cancelRecord(path);
    const before = readRecord(path);

    const result = setStage({ recordPath: path, stage: 'writing', now: T2 });

    expect(result.record).toEqual(before);
  });

  it('when setStage runs on a border-stopped record, should throw BORDER_STOPPED', () => {
    // given: a record stopped by exceeding its one-step border
    // when: when setStage runs on a border-stopped record
    // then: the result should throw BORDER_STOPPED
    const { path } = writeRecord('rid-stage-stopped', makeBorders({ maxSteps: 1 }));
    appendHeartbeat({ recordPath: path, status: 'running', progress: 10, steps: 2, now: T1 });

    let code: string | undefined;
    try {
      setStage({ recordPath: path, stage: 'writing', now: T2 });
    } catch (error: unknown) {
      code = (error as { code?: string }).code;
    }

    expect(code).toBe('BORDER_STOPPED');
  });
});

describe('a11y — lifecycle error messages', () => {
  it('when setStage rejects a stage, should name the bounded enum contract', () => {
    // given: a queued record and an unknown stage string
    // when: when setStage rejects a stage
    // then: the result should name the bounded enum contract
    const { path } = writeRecord('rid-stage-message');

    expect(() => setStage({ recordPath: path, stage: 'bogus' as never })).toThrow(
      'stage must be one of the bounded stage labels (got: "bogus")'
    );
  });
});
