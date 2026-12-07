// tests/unit/cli/codegraph-status-index-integrity-render.test.ts
//
// The upstream-failure precedence cases, the `--peaks-json` render cases and
// the two integration cases split out of
// `codegraph-status-index-integrity.test.ts` (5.0.8 file-size campaign) so
// each half fits the 500 raw-line test cap. Every case is moved verbatim;
// the shared prologue lives in `_codegraph-status-index-integrity-helpers.ts`.
//
// Dimensions covered:
//   - behavior:    upstream failure outranks every gate (both axes)
//   - render:      the `--peaks-json` envelope
//   - a11y:        the exit code the precedence decision leaves behind
//   - integration: real git + real SQLite, read-only, one `git ls-files`
//
// Run with:
//   pnpm vitest run tests/unit/cli/codegraph-status-index-integrity-render.test.ts

import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { HEAVY_SUBPROCESS_TEST_TIMEOUT_MS } from '../_setup/subprocess-timeouts.js';
import { parseJson, seedProject, withStrictMode } from './_codegraph-status-index-fixture.js';
import {
  registerStatusIndexLifecycle,
  runCodegraph,
  stripAnsi,
  ws
} from './_codegraph-status-index-integrity-helpers.js';
import { CODEGRAPH_INTEGRITY_EXIT_CODE } from '../../../src/services/codegraph/codegraph-exclude-integrity.js';
import { CODEGRAPH_INDEX_INTEGRITY_EXIT_CODE } from '../../../src/services/codegraph/codegraph-index-integrity.js';

declareDimensions('tests/unit/cli/codegraph-status-index-integrity-render.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

const __m = vi.hoisted(() => ({
  executeCodegraphInvocation: vi.fn()
}));

vi.mock('../../../src/services/codegraph/codegraph-service.js', async () => {
  const actual = await vi.importActual<
    typeof import('../../../src/services/codegraph/codegraph-service.js')
  >('../../../src/services/codegraph/codegraph-service.js');
  return { ...actual, executeCodegraphInvocation: __m.executeCodegraphInvocation };
});

registerStatusIndexLifecycle(__m.executeCodegraphInvocation);

// ── behavior: upstream failure outranks both gates (R8) ──────────────

describe('peaks codegraph status (upstream failure precedence)', () => {
  it('when upstream fails and the index has a gap, should report the command failure', async () => {
    // given: a project whose index holds a dead row
    // when: upstream itself fails
    // then: the command failure is reported, not the gate's advisory verdict
    const project = seedProject(ws, {
      include: ['**/*.ts'],
      exclude: [],
      // A dead row, so the index axis really has a gap to rank below the
      // upstream failure.
      indexedPaths: ['src/ok.ts', 'src/deleted.ts']
    });
    // The precedence decision, pinned: an upstream failure is the more
    // fundamental precondition, and under the advisory default a
    // gate-first order would exit 0 here — the gate MASKING a real
    // command failure. The gap verdict is still carried in `data`.
    __m.executeCodegraphInvocation.mockResolvedValue({
      exitCode: 5,
      stdout: '',
      stderr: 'upstream exploded\n'
    });

    const envelope = parseJson(
      await runCodegraph(['status', '--project', project, '--peaks-json'])
    );

    expect(envelope.code).toBe('CODEGRAPH_COMMAND_FAILED');
    expect(envelope.data.indexIntegrity?.gap).toBe(true);
    expect(process.exitCode).toBe(5);
  });

  it('when upstream fails and the exclude gate has a gap, should report the command failure', async () => {
    // given: a project whose exclude rules block a tracked source file
    // when: upstream itself fails
    // then: the command failure is reported, not the exclude gate's verdict
    const project = seedProject(ws, {
      include: ['**/*.ts'],
      exclude: ['**/ok.ts'],
      indexedPaths: ['src/ok.ts']
    });
    // Same precedence on the OTHER axis — the decision is symmetric, not
    // a change to one branch only.
    __m.executeCodegraphInvocation.mockResolvedValue({
      exitCode: 5,
      stdout: '',
      stderr: 'upstream exploded\n'
    });

    const envelope = parseJson(
      await runCodegraph(['status', '--project', project, '--peaks-json'])
    );

    expect(envelope.code).toBe('CODEGRAPH_COMMAND_FAILED');
    expect(envelope.data.integrity?.gap).toBe(true);
    expect(process.exitCode).toBe(5);
  });

  it('should apply the same precedence on the human path, in strict mode too', async () => {
    // given: a project whose index holds a dead row, and strict mode on
    // when: upstream itself fails
    // then: the exit code stays upstream's 5, never the index gate's 75
    const project = seedProject(ws, {
      include: ['**/*.ts'],
      exclude: [],
      // A dead row, so the index axis really has a gap to rank below the
      // upstream failure.
      indexedPaths: ['src/ok.ts', 'src/deleted.ts']
    });
    // Strict mode is what makes this assertion load-bearing: in advisory
    // mode the index tail contributes no exit code, so a broken
    // precedence is invisible (the run exits 5 either way). Under the
    // opt-in, an unusurped tail would overwrite 5 with 75 — which is
    // precisely the misattribution R8 named.
    __m.executeCodegraphInvocation.mockResolvedValue({
      exitCode: 5,
      stdout: '',
      stderr: 'upstream exploded\n'
    });

    await withStrictMode(() => runCodegraph(['status', '--project', project]));

    expect(process.exitCode).toBe(5);
    expect(process.exitCode).not.toBe(CODEGRAPH_INDEX_INTEGRITY_EXIT_CODE);
  });

  it('should let upstream failure outrank the exclude gate on the human path', async () => {
    // given: a project whose exclude rules block a tracked source file
    // when: upstream itself fails
    // then: the exit code is upstream's 5, not the exclude gate's 74
    const project = seedProject(ws, {
      include: ['**/*.ts'],
      exclude: ['**/ok.ts'],
      indexedPaths: ['src/ok.ts']
    });
    __m.executeCodegraphInvocation.mockResolvedValue({
      exitCode: 5,
      stdout: '',
      stderr: 'upstream exploded\n'
    });

    await runCodegraph(['status', '--project', project]);

    expect(process.exitCode).toBe(5);
    expect(process.exitCode).not.toBe(CODEGRAPH_INTEGRITY_EXIT_CODE);
  });
});

// ── render: the machine envelope ─────────────────────────────────────

describe('peaks codegraph status --peaks-json (index integrity)', () => {
  it('should carry the index verdict as machine-readable data', async () => {
    // given: a healthy project whose index holds one dead row
    // when: status runs with --peaks-json
    // then: the envelope reports the gap and names the admission model it used
    const project = seedProject(ws, {
      include: ['**/*.ts'],
      exclude: [],
      indexedPaths: ['src/ok.ts', 'src/deleted.ts']
    });

    const captured = await runCodegraph(['status', '--project', project, '--peaks-json']);
    const envelope = parseJson(captured);

    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('CODEGRAPH_INDEX_GAP');
    expect(envelope.data.indexIntegrity?.gap).toBe(true);
    // The gap is the STALENESS axis. The include axis reports an empty gap on
    // purpose and NAMES the model it was evaluated under, so an empty list
    // cannot be read as "measured, nothing withheld" when the truth is "this
    // upstream's include list cannot withhold anything" — see
    // `codegraph-project-config.ts` and `includeAxisGap`.
    expect(envelope.data.indexIntegrity?.admissionModel).toBe('force-include');
    expect(envelope.data.indexIntegrity?.includeGap).toEqual([]);
    expect(envelope.data.indexIntegrity?.deadRows).toEqual(['src/deleted.ts']);
    expect(envelope.data.indexIntegrity?.trackedSourceCount).toBe(2);
    expect(envelope.data.indexIntegrity?.admittedTrackedCount).toBe(2);
    expect(envelope.data.indexIntegrity?.indexedFileCount).toBe(2);
    // The exclude axis is still reported independently and is clean here.
    expect(envelope.data.integrity?.gap).toBe(false);
    // Advisory: the finding IS reported, the exit code is not escalated.
    expect(envelope.data.indexIntegrityVerdict).toBe('gap');
    expect(envelope.data.indexIntegritySeverity).toBe('warning');
    expect(process.exitCode).toBe(0);
  });

  it('should escalate the machine envelope in strict mode', async () => {
    // given: a project whose index holds one dead row, and strict mode on
    // when: status runs with --peaks-json
    // then: the same gap is carried with error severity and exit 75
    const project = seedProject(ws, {
      include: ['**/*.ts'],
      exclude: [],
      indexedPaths: ['src/ok.ts', 'src/deleted.ts']
    });

    const envelope = parseJson(
      await withStrictMode(() => runCodegraph(['status', '--project', project, '--peaks-json']))
    );

    expect(envelope.code).toBe('CODEGRAPH_INDEX_GAP');
    expect(envelope.data.indexIntegritySeverity).toBe('error');
    expect(process.exitCode).toBe(CODEGRAPH_INDEX_INTEGRITY_EXIT_CODE);
  });

  it('should report a clean verdict on a healthy project, distinguishable from not-applicable', async () => {
    // given: a healthy project whose index covers every tracked source file
    // when: status runs with --peaks-json
    // then: the verdict is clean and no severity is attached
    const project = seedProject(ws, {
      include: ['**/*.ts', '**/*.mjs'],
      exclude: [],
      indexedPaths: ['src/ok.ts']
    });

    const envelope = parseJson(
      await runCodegraph(['status', '--project', project, '--peaks-json'])
    );

    expect(envelope.ok).toBe(true);
    expect(envelope.data.indexIntegrityVerdict).toBe('clean');
    expect(envelope.data.indexIntegritySeverity).toBeNull();
    expect(process.exitCode).toBe(0);
  });

  it(
    'should report a not-applicable verdict when there is no index to inspect',
    { timeout: HEAVY_SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      // given: a git project that never ran codegraph init
      // when: status runs with --peaks-json
      // then: the verdict is not-applicable, with no finding and no severity
      execFileSync('git', ['-C', ws.path, 'init', '-q'], { stdio: 'ignore', windowsHide: true });

      const captured = await runCodegraph(['status', '--project', ws.path, '--peaks-json']);
      const envelope = parseJson(captured);

      expect(envelope.ok).toBe(true);
      expect(envelope.data.indexIntegrity).toBeNull();
      // "There is nothing to inspect" — NOT "I could not inspect it".
      expect(envelope.data.indexIntegrityVerdict).toBe('not-applicable');
      // No finding, so no severity — `'warning'` here would read as
      // "something was wrong but advisory".
      expect(envelope.data.indexIntegritySeverity).toBeNull();
      expect(process.exitCode).toBe(0);
    }
  );
});

// ── integration: detection only — nothing is repaired ────────────────

describe('peaks codegraph status (read-only contract)', () => {
  // Everything the fixture creates, plus the two SQLite sidecars a
  // read-only open of a WAL database is allowed to create/update. A file
  // outside this set means the gate wrote something it should not have.
  const ALLOWED_CODEGRAPH_ENTRIES = new Set([
    'codegraph.db',
    'codegraph.db-shm',
    'codegraph.db-wal'
  ]);

  it('should not modify the config or the index, and add no unexpected file', async () => {
    // given: a real project whose status read has a staleness gap to report
    // when: status runs
    // then: the config and index bytes are unchanged and no extra file appears
    const project = seedProject(ws, {
      include: ['**/*.ts'],
      exclude: [],
      indexedPaths: ['src/ok.ts', 'src/deleted.ts']
    });
    // The config the gate must leave alone lives at the project root, which is
    // where the installed upstream reads it from — not inside `.codegraph/`.
    const configPath = 'codegraph.json';
    const dbPath = join('.codegraph', 'codegraph.db');
    const configBefore = readFileSync(join(project, configPath), 'utf8');
    const dbBefore = readFileSync(join(project, dbPath));

    await runCodegraph(['status', '--project', project]);

    expect(readFileSync(join(project, configPath), 'utf8')).toBe(configBefore);
    expect(readFileSync(join(project, dbPath)).equals(dbBefore)).toBe(true);

    // Same claim one level up: the DIRECTORY listing, not just the db
    // bytes. A WAL-fixture db is the production condition, so the
    // `-shm`/`-wal` sidecars are expected; anything else is not.
    const extra = readdirSync(join(project, '.codegraph')).filter(
      (entry) => !ALLOWED_CODEGRAPH_ENTRIES.has(entry)
    );
    expect(extra).toEqual([]);
  });
});

// ── integration: the shared read (perf audit F1 / R4) ────────────────

describe('peaks codegraph status (shared read)', () => {
  it('should spawn git ls-files once per command, not once per axis', async () => {
    // given: a healthy project and a GIT_TRACE destination
    // when: status runs
    // then: the trace shows exactly one git ls-files spawn for both axes
    const project = seedProject(ws, {
      include: ['**/*.ts', '**/*.mjs'],
      exclude: [],
      indexedPaths: ['src/ok.ts']
    });
    // Both axes need the same tracked-file list. Before the deps seam
    // existed each inspector read it for itself, so `GIT_TRACE` showed two
    // `git ls-files` spawns per command (verified: 2 before, 1 after).

    const tracePath = join(
      tmpdir(),
      `peaks-cg-trace-${String(Date.now())}-${String(process.pid)}.log`
    );
    const previousTrace = process.env.GIT_TRACE;
    process.env.GIT_TRACE = tracePath;
    try {
      await runCodegraph(['status', '--project', project]);
    } finally {
      if (previousTrace === undefined) {
        delete process.env.GIT_TRACE;
      } else {
        process.env.GIT_TRACE = previousTrace;
      }
    }

    const trace = readFileSync(tracePath, 'utf8');
    rmSync(tracePath, { force: true });
    const spawns = trace.split('\n').filter((line) => line.includes('git ls-files')).length;

    expect(spawns).toBe(1);
  });
});
