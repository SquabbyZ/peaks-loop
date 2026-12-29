// tests/unit/services/exec/exec-observability.test.ts
//
// `peaks exec` observability: one `exec-run` event per real run, no event on
// dry-run, and an emission failure that never changes the exec result.
// Dimensions covered: behavior, integration, render.
// a11y omitted: machine records only, no human-facing text or exit code.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { executeExecRun } from '../../../../src/services/exec/exec-service.js';
import {
  metricsDirPath,
  metricsFilePath
} from '../../../../src/services/observability/jsonl-store.js';
import {
  OBSERVABILITY_CATEGORIES,
  ObservabilityEventSchema
} from '../../../../src/services/observability/observability-schema.js';

declareDimensions(
  'tests/unit/services/exec/exec-observability.test.ts',
  ['behavior', 'integration', 'render'],
  [{ dim: 'a11y', reason: 'machine records only; no human-facing text or exit code' }]
);

const SESSION_ID = 'exec-obs-session';
const roots: string[] = [];
const baseEnv: NodeJS.ProcessEnv = { ...process.env, PEAKS_EXEC_BIN: '' };

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-exec-observability-'));
  roots.push(root);
  return root;
}

function writeManifest(root: string, tasks: unknown[], jobs?: number): string {
  const file = join(root, 'manifest.json');
  const manifest =
    jobs === undefined ? { schemaVersion: 1, tasks } : { schemaVersion: 1, jobs, tasks };
  writeFileSync(file, JSON.stringify(manifest), 'utf8');
  return file;
}

type StoredEvent = {
  category: string;
  sessionId: string;
  detail: Record<string, unknown>;
};

function readEvents(root: string): StoredEvent[] {
  const path = metricsFilePath(root, SESSION_ID);
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as StoredEvent);
}

function passingTask(id: string): unknown {
  return { id, argv: [process.execPath, '-e', 'console.log("ok")'], timeoutMs: 5000 };
}

function failingTask(id: string): unknown {
  return { id, argv: [process.execPath, '-e', 'process.exit(2)'], timeoutMs: 5000 };
}

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

describe('(behavior) a real run records one exec-run event', () => {
  it('when a node run passes, should append one exec-run event matching the report', async () => {
    // given: a one-task manifest run with the Node runner
    // when: executeExecRun completes
    // then: one exec-run event records the report runner, counts and duration
    const root = makeRoot();
    const manifest = writeManifest(root, [passingTask('ok')], 2);
    const result = await executeExecRun({
      projectRoot: root,
      manifestPath: manifest,
      runner: 'node',
      env: baseEnv,
      runId: 'obs-pass',
      sessionId: SESSION_ID
    });
    const events = readEvents(root);
    expect(events).toHaveLength(1);
    const event = events[0] as StoredEvent;
    expect(event.category).toBe('exec-run');
    expect(event.sessionId).toBe(SESSION_ID);
    expect(event.detail).toMatchObject({
      runId: 'obs-pass',
      runner: 'node',
      runnerPreference: 'node',
      fallbackReason: null,
      jobs: 2,
      total: 1,
      passed: 1,
      failed: 0,
      timedOut: 0,
      errored: 0,
      cancelled: 0,
      durationMs: result.report?.durationMs
    });
  });

  it('when auto falls back to node, should record the fallback reason on the event', async () => {
    // given: a run whose Go command is missing
    // when: executeExecRun runs in auto mode
    // then: the exec-run event names the fallback reason and the failed task count
    const root = makeRoot();
    const manifest = writeManifest(root, [failingTask('bad')]);
    const result = await executeExecRun({
      projectRoot: root,
      manifestPath: manifest,
      runner: 'auto',
      env: baseEnv,
      goCommand: 'missing-go-toolchain-xyz',
      runId: 'obs-fallback',
      sessionId: SESSION_ID
    });
    const events = readEvents(root);
    expect(events).toHaveLength(1);
    expect(events[0]?.detail).toMatchObject({
      runner: 'node',
      runnerPreference: 'auto',
      fallbackReason: result.fallbackReason,
      total: 1,
      passed: 0,
      failed: 1,
      durationMs: result.report?.durationMs
    });
  });

  it('when dry-run is requested, should append no exec-run event', async () => {
    // given: a valid manifest run with dryRun=true
    // when: executeExecRun prepares the plan
    // then: no metrics event is written for the session
    const root = makeRoot();
    const manifest = writeManifest(root, [passingTask('plan-only')]);
    await executeExecRun({
      projectRoot: root,
      manifestPath: manifest,
      runner: 'node',
      dryRun: true,
      runId: 'obs-dry',
      sessionId: SESSION_ID
    });
    expect(readEvents(root)).toEqual([]);
  });

  it('when the metrics write fails, should keep the exec result and exit semantics intact', async () => {
    // given: a regular file where the session metrics directory would be created
    // when: a real Node run finishes and the event write fails
    // then: the run still resolves with its pass report and summary on disk
    const root = makeRoot();
    const manifest = writeManifest(root, [passingTask('ok')]);
    const metricsDir = metricsDirPath(root, SESSION_ID);
    mkdirSync(dirname(metricsDir), { recursive: true });
    writeFileSync(metricsDir, 'not a directory', 'utf8');
    const result = await executeExecRun({
      projectRoot: root,
      manifestPath: manifest,
      runner: 'node',
      env: baseEnv,
      runId: 'obs-write-fail',
      sessionId: SESSION_ID
    });
    expect(result.report?.status).toBe('pass');
    expect(result.report?.summary).toMatchObject({ total: 1, passed: 1 });
    expect(existsSync(result.summaryPath ?? '')).toBe(true);
  });
});

describe('(render) the event schema accepts exec-run and keeps the append order', () => {
  it('when the emitted event is validated, should satisfy the observability schema', async () => {
    // given: a real run that writes one exec-run record
    // when: the stored line is validated against ObservabilityEventSchema
    // then: the schema accepts it and exec-run sits after every existing category
    const root = makeRoot();
    const manifest = writeManifest(root, [passingTask('ok')]);
    await executeExecRun({
      projectRoot: root,
      manifestPath: manifest,
      runner: 'node',
      env: baseEnv,
      runId: 'obs-schema',
      sessionId: SESSION_ID
    });
    const line = readEvents(root)[0] as Record<string, unknown>;
    expect(ObservabilityEventSchema.safeParse(line).success).toBe(true);
    expect(OBSERVABILITY_CATEGORIES.at(-1)).toBe('exec-run');
    expect(OBSERVABILITY_CATEGORIES).toContain('task-outcome');
  });
});
