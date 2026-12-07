// tests/unit/cli/codegraph-status-index-integrity.test.ts
//
// 4-dimension CLI test for the INDEX-integrity gate wired into
// `peaks codegraph status` (slice-001 of
// rid-2026-09-16-codegraph-index-integrity).
//
// The defect this guards: the exclude gate runs the `include` filter FIRST
// and never reads the index, so (①) a git-tracked file the extractor
// supports but `include` does not admit is silently absent from the index,
// and (②) the index keeps rows for paths that are gone — while
// `peaks codegraph status` printed `[OK] Index is up to date`. Both are
// now reported, and NEITHER is repaired here: this slice detects only, so
// the test also has to prove the read path left the config and the index
// byte-identical.
//
// SEVERITY (user decision, option C — advisory by default, opt-in
// blocking). Every gap case below is asserted TWICE: once with the
// default (a warning that does not fail the command) and once with
// `PEAKS_CODEGRAPH_INDEX_STRICT=1` (a failure that exits 75). A single
// polarity would let either half of the policy rot silently.
//
// What is mocked and why: only the upstream binary spawn
// (`executeCodegraphInvocation`). The git tree, the SQLite index, the
// config read, the verdict and the exit code all run for real — the CLI
// action is not stubbed.
//
// Controls (this repo's standard, non-negotiable):
//   - INJECTION control: each axis is injected into a real project and the
//     command must report the gap (and exit 75 in strict mode).
//   - CLEAN control: on a defect-free real project the command must print
//     neither `[FAIL]` nor `[WARN]`, must leave upstream's `[OK]` line
//     byte-identical, and must exit 0.
//
// Dimensions covered:
//   - behavior:    include gap / stale rows / both / clean / not-initialized
//                  / unevaluable / upstream-failure precedence
//   - render:      the human gap lines and the `--peaks-json` envelope
//   - a11y:        the exit code (read from `process.exitCode`, not the text)
//   - integration: real git + real SQLite + the registered commander command
//
// Split (5.0.8 file-size campaign): the upstream-failure precedence cases,
// the `--peaks-json` render cases and the integration cases moved to
// `codegraph-status-index-integrity-render.test.ts`. Every case is preserved
// verbatim; the shared prologue lives in
// `_codegraph-status-index-integrity-helpers.ts`.
//
// Run with: pnpm vitest run tests/unit/cli/codegraph-status-index-integrity.test.ts

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { HEAVY_SUBPROCESS_TEST_TIMEOUT_MS } from '../_setup/subprocess-timeouts.js';
import {
  parseJson,
  seedProject,
  withStrictMode,
  type Fixture
} from './_codegraph-status-index-fixture.js';
import {
  registerStatusIndexLifecycle,
  runCodegraph,
  stripAnsi,
  ws
} from './_codegraph-status-index-integrity-helpers.js';
import { CODEGRAPH_INTEGRITY_EXIT_CODE } from '../../../src/services/codegraph/codegraph-exclude-integrity.js';
import {
  CODEGRAPH_INDEX_INTEGRITY_EXIT_CODE,
  CODEGRAPH_INDEX_UNEVALUABLE_EXIT_CODE,
  CODEGRAPH_REPAIR_INDEX_COMMAND
} from '../../../src/services/codegraph/codegraph-index-integrity.js';

declareDimensions('tests/unit/cli/codegraph-status-index-integrity.test.ts', [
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

// ── behavior: INJECTION control, the ONLY axis the gate still has ────
//
// DELETED (1.6.2 upgrade): the "include-axis gap" describe. Its two cases
// injected the defect axis ① used to detect — a supported tracked file the
// config's `include` globs do not admit — and that axis is model-dependent now:
// under 1.6.x's `include` semantics no config can produce this gap, so the
// fixtures could not make the gate fire and the assertions had stopped
// discriminating. The staleness axis below covers the same CLI contract
// (advisory warn / strict exit 75 / `[OK]` suppression / the repair-command
// hint), and the include axis' own model control lives in
// `codegraph-index-integrity.test.ts`.
//
// The one assertion that did NOT depend on which axis produced the gap — the
// renderer naming a repair command that actually exists — moved into the
// staleness case rather than being lost with the describe.

describe('peaks codegraph status (stale rows)', () => {
  it('when the index holds a row for a missing file, should warn without failing by default', async () => {
    const project = seedProject(ws, {
      include: ['**/*.ts', '**/*.mjs'],
      exclude: [],
      indexedPaths: ['src/ok.ts', 'src/deleted.ts']
    });

    const captured = await runCodegraph(['status', '--project', project]);
    const visible = stripAnsi(captured.stdout.join('\n'));

    // Advisory default: reported as a WARNING, and the command exits 0 so
    // upgrading peaks-loop cannot red-light a downstream project's CI.
    expect(visible).toContain('[WARN] codegraph index does not cover the repository');
    expect(visible).not.toContain('[FAIL]');
    expect(visible).toContain('stale: src/deleted.ts');
    expect(visible).not.toContain('not admitted:'); // axis ① held at zero
    expect(process.exitCode).toBe(0);

    // AC3 on the INDEX axis: upstream's unqualified `[OK] Index is up to
    // date` must not survive next to the finding. Without this assertion
    // the `|| indexGap` in the transform condition is unpinned — `[WARN]`
    // is produced by the renderer, so deleting the transform leaves every
    // other assertion in this file green.
    expect(visible).not.toContain('[OK] Index is up to date');
    expect(visible).toContain('[i] Index is up to date');
    expect(visible).toContain('(upstream: matches the last scan only');

    // Slice-002 discharged slice-001's recorded obligation to name the real
    // repair command. Pinned here so a future renderer edit cannot drop the
    // one line that tells an operator what to DO about the finding.
    //
    // The LITERAL is asserted too, not only the constant: a pin that reads
    // "the message names the constant" passes even if the constant names a
    // command that does not exist — which is the exact defect (an operator
    // following a hint into "command not found") these two lines exist to
    // prevent.
    expect(CODEGRAPH_REPAIR_INDEX_COMMAND).toBe('peaks codegraph repair-index --project <root>');
    expect(visible).toContain('peaks codegraph repair-index');
  });

  it('when the project opts in, the staleness gap should exit 75 with [FAIL]', async () => {
    const project = seedProject(ws, {
      include: ['**/*.ts', '**/*.mjs'],
      exclude: [],
      indexedPaths: ['src/ok.ts', 'src/deleted.ts']
    });

    const captured = await withStrictMode(() => runCodegraph(['status', '--project', project]));
    const visible = stripAnsi(captured.stdout.join('\n'));

    expect(visible).toContain('[FAIL] codegraph index does not cover the repository');
    expect(visible).not.toContain('advisory: this does not fail the command');
    expect(process.exitCode).toBe(CODEGRAPH_INDEX_INTEGRITY_EXIT_CODE);
  });
});

// ── behavior: CLEAN control ──────────────────────────────────────────

describe('peaks codegraph status (clean control)', () => {
  it('when the index covers the repository, should stay quiet, keep [OK], and exit 0', async () => {
    const project = seedProject(ws, {
      include: ['**/*.ts', '**/*.mjs'],
      exclude: [],
      indexedPaths: ['src/ok.ts']
    });

    const captured = await runCodegraph(['status', '--project', project]);
    const visible = stripAnsi(captured.stdout.join('\n'));

    expect(visible).not.toContain('[FAIL]');
    expect(visible).not.toContain('[WARN]');
    // Untouched: a clean run's upstream output is byte-identical.
    expect(visible).toContain('[OK] Index is up to date');
    expect(process.exitCode).toBe(0);
  });

  it('should keep the clean path byte-identical in strict mode too', async () => {
    // The switch changes severity, not the gate: a healthy project must
    // produce the identical output with and without the opt-in.
    const project = seedProject(ws, {
      include: ['**/*.ts', '**/*.mjs'],
      exclude: [],
      indexedPaths: ['src/ok.ts']
    });

    const plain = stripAnsi(
      (await runCodegraph(['status', '--project', project])).stdout.join('\n')
    );
    process.exitCode = 0;
    const strict = stripAnsi(
      (await withStrictMode(() => runCodegraph(['status', '--project', project]))).stdout.join('\n')
    );

    expect(strict).toBe(plain);
    expect(process.exitCode).toBe(0);
  });

  it(
    'when codegraph was never initialized, should stay silent instead of warning',
    { timeout: HEAVY_SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      execFileSync('git', ['-C', ws.path, 'init', '-q'], { stdio: 'ignore', windowsHide: true });
      writeFileSync(join(ws.path, 'a.ts'), 'export const a = 1;\n', 'utf8');

      const captured = await runCodegraph(['status', '--project', ws.path]);
      const visible = stripAnsi(captured.stdout.join('\n'));

      expect(visible).not.toContain('[FAIL]');
      expect(visible).not.toContain('[WARN]');
      expect(process.exitCode).toBe(0);
    }
  );
});

// ── behavior: the unevaluable axis (R1) ──────────────────────────────

describe('peaks codegraph status (index axis could not be evaluated)', () => {
  it('when the db has no files table, should fail the command naming the db path', async () => {
    const project = seedProject(ws, {
      include: ['**/*.ts'],
      exclude: [],
      indexedPaths: [],
      filesTable: false
    });

    const captured = await runCodegraph(['status', '--project', project]);
    const visible = stripAnsi(captured.stdout.join('\n'));

    // The sqlite cause is wrapped with WHICH file, like the open failure is.
    expect(visible).toContain('no such table: files');
    expect(visible).toMatch(/codegraph index .*codegraph\.db/);
    // `[FAIL]`, in every mode, because the exit code is non-zero in every
    // mode — the marker and the exit code agree.
    expect(visible).toContain('[FAIL] codegraph index integrity could not be evaluated');
    expect(visible).not.toContain('does not cover the repository');
    expect(process.exitCode).toBe(CODEGRAPH_INDEX_UNEVALUABLE_EXIT_CODE);
    expect(process.exitCode).not.toBe(0);
    expect(process.exitCode).not.toBe(CODEGRAPH_INDEX_INTEGRITY_EXIT_CODE);
  });

  it('should still exit non-zero in strict mode, and never as the gap code', async () => {
    const project = seedProject(ws, {
      include: ['**/*.ts'],
      exclude: [],
      indexedPaths: [],
      filesTable: false
    });

    await withStrictMode(() => runCodegraph(['status', '--project', project]));

    expect(process.exitCode).toBe(CODEGRAPH_INDEX_UNEVALUABLE_EXIT_CODE);
  });

  it('should carry a distinct verdict in the machine envelope', async () => {
    const project = seedProject(ws, {
      include: ['**/*.ts'],
      exclude: [],
      indexedPaths: [],
      filesTable: false
    });

    const envelope = parseJson(
      await runCodegraph(['status', '--project', project, '--peaks-json'])
    );

    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('CODEGRAPH_INDEX_NOT_EVALUATED');
    // The three-way distinction that used to be a single `null`.
    expect(envelope.data.indexIntegrity).toBeNull();
    expect(envelope.data.indexIntegrityVerdict).toBe('not-evaluated');
    expect(envelope.data.indexIntegrityWarning).toContain('no such table: files');
    expect(process.exitCode).toBe(CODEGRAPH_INDEX_UNEVALUABLE_EXIT_CODE);
  });
});

// ── behavior: initialized but the config is gone (R12-1) ─────────────

describe('peaks codegraph status (index present, config absent)', () => {
  // WHAT THIS ROUND FIXED, and what it must NOT have loosened.
  //
  // The defect was a project WITH an index and WITHOUT a config printing
  // nothing and exiting 0 — in strict mode too. The fix is NOT "an absent
  // config now passes": it is that under this upstream an absent config is a
  // DIFFERENT state from the one the old code assumed. 1.6.x reads
  // `<root>/codegraph.json`, every key of it optional, and its own parser
  // returns an empty config for an absent file — so there is no unread input
  // and the axis IS evaluable. That case is asserted separately, just below.
  //
  // `not-evaluated` (exit 76) therefore had to keep a reachable cause, and it
  // does: an index that is present but UNREADABLE. That is what these cases
  // now drive, so the "could not evaluate must never pass as verified clean"
  // contract still has a test that can fail.
  const UNEVALUABLE: Fixture = {
    include: [],
    exclude: [],
    indexedPaths: ['src/ok.ts']
  };

  /** A fixture whose `codegraph.db` exists but is not a database. */
  function seedUnreadableIndex(): string {
    const project = seedProject(ws, { ...UNEVALUABLE });
    writeFileSync(join(project, '.codegraph', 'codegraph.db'), 'not-a-database', 'utf8');

    return project;
  }

  it('should report the axis as unevaluable instead of skipping it in silence', async () => {
    const project = seedUnreadableIndex();

    const captured = await runCodegraph(['status', '--project', project]);
    const visible = stripAnsi(captured.stdout.join('\n'));

    expect(visible).toContain('[FAIL] codegraph index integrity could not be evaluated');
    expect(visible).toContain('the index was NOT measured');
    // The warning names the file that could not be read — the index, which is
    // the axis' actual input.
    expect(visible).toContain('.codegraph');
    // Not a gap claim: nothing was measured, so claiming non-coverage would
    // assert a measurement that never happened.
    expect(visible).not.toContain('does not cover the repository');
    expect(process.exitCode).toBe(CODEGRAPH_INDEX_UNEVALUABLE_EXIT_CODE);
    expect(process.exitCode).not.toBe(0);
  });

  it('should still fail the command under PEAKS_CODEGRAPH_INDEX_STRICT=1', async () => {
    // The strict-mode half, spelled out because "silent exit 0 in strict
    // mode" is the exact reproduction this round closes.
    const project = seedUnreadableIndex();

    await withStrictMode(() => runCodegraph(['status', '--project', project]));

    expect(process.exitCode).toBe(CODEGRAPH_INDEX_UNEVALUABLE_EXIT_CODE);
    expect(process.exitCode).not.toBe(0);
    expect(process.exitCode).not.toBe(CODEGRAPH_INDEX_INTEGRITY_EXIT_CODE);
  });

  it('should carry the same verdict in the machine envelope', async () => {
    const project = seedUnreadableIndex();

    const envelope = parseJson(
      await runCodegraph(['status', '--project', project, '--peaks-json'])
    );

    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('CODEGRAPH_INDEX_NOT_EVALUATED');
    expect(envelope.data.indexIntegrity).toBeNull();
    expect(envelope.data.indexIntegrityVerdict).toBe('not-evaluated');
    expect(envelope.data.indexIntegrityWarning).toContain('.codegraph');
    expect(process.exitCode).toBe(CODEGRAPH_INDEX_UNEVALUABLE_EXIT_CODE);
  });

  it('should EVALUATE a project with an index and no config — 1.6.x reads that as the default', async () => {
    // The case the defect used to swallow, asserted as its own outcome rather
    // than as an absence. A clean, MEASURED verdict is the only acceptable
    // reading here: `not-evaluated` would mean the axis could not see a config
    // this upstream never required, and silence would repeat the original
    // defect from the other side.
    const project = seedProject(ws, { ...UNEVALUABLE, config: false });

    const envelope = parseJson(
      await runCodegraph(['status', '--project', project, '--peaks-json'])
    );

    expect(envelope.ok).toBe(true);
    expect(envelope.data.indexIntegrityVerdict).toBe('clean');
    expect(envelope.data.indexIntegrityWarning).toBeNull();
    // Measured, not skipped: the report carries the counts it read.
    expect(envelope.data.indexIntegrity?.indexedFileCount).toBe(1);
    expect(envelope.data.indexIntegrity?.admissionModel).toBe('force-include');
    expect(process.exitCode).toBe(0);
  });

  it('should stay silent on a CONFIG-ONLY project — the never-initialized control', async () => {
    // The other side of the same predicate, and the reason the index axis
    // keys on the db rather than on the config: a project that has a config
    // but no index has nothing to measure, so it must not be turned into a
    // failure. Same shape as the doctor's `defaultProbe` on that project.
    const project = seedProject(ws, {
      include: ['**/*.ts', '**/*.mjs'],
      exclude: [],
      indexedPaths: [],
      database: false
    });

    const captured = await runCodegraph(['status', '--project', project]);
    const visible = stripAnsi(captured.stdout.join('\n'));

    expect(visible).not.toContain('[FAIL]');
    expect(visible).not.toContain('[WARN]');
    expect(process.exitCode).toBe(0);
  });
});

// ── behavior: precedence when both gates fire ────────────────────────

describe('peaks codegraph status (both gates)', () => {
  it('should report both gaps but keep the exclude gate as the exit code', async () => {
    // `include` drops tool.mjs AND `exclude` blocks src/ok.ts AND the index
    // holds a dead row — all three defects in one project.
    //
    // The exclude rule must name an ADMITTED file: a rule that only blocks
    // an include-dropped file is invisible to the exclude gate, because that
    // gate reconciles `exclude` against the `include` survivors only. That
    // is precisely the blindness this slice adds a second axis for.
    const project = seedProject(ws, {
      include: ['**/*.ts'],
      exclude: ['**/ok.ts'],
      indexedPaths: ['src/ok.ts', 'src/deleted.ts']
    });

    const captured = await runCodegraph(['status', '--project', project]);
    const visible = stripAnsi(captured.stdout.join('\n'));

    expect(visible).toContain('[FAIL] codegraph index is incomplete');
    expect(visible).toContain('[WARN] codegraph index does not cover the repository');
    // 74 wins: repairing the exclude rules also rebuilds the index.
    expect(process.exitCode).toBe(CODEGRAPH_INTEGRITY_EXIT_CODE);
    expect(CODEGRAPH_INTEGRITY_EXIT_CODE).not.toBe(CODEGRAPH_INDEX_INTEGRITY_EXIT_CODE);
  });

  it('should keep the exclude gate as the exit code in strict mode too', async () => {
    const project = seedProject(ws, {
      include: ['**/*.ts'],
      exclude: ['**/ok.ts'],
      indexedPaths: ['src/ok.ts', 'src/deleted.ts']
    });

    await withStrictMode(() => runCodegraph(['status', '--project', project]));

    expect(process.exitCode).toBe(CODEGRAPH_INTEGRITY_EXIT_CODE);
  });

  it('should decide the same precedence on the JSON path', async () => {
    const project = seedProject(ws, {
      include: ['**/*.ts'],
      exclude: ['**/ok.ts'],
      indexedPaths: ['src/ok.ts', 'src/deleted.ts']
    });

    const envelope = parseJson(
      await runCodegraph(['status', '--project', project, '--peaks-json'])
    );

    expect(envelope.code).toBe('CODEGRAPH_INDEX_INCOMPLETE');
    expect(envelope.data.integrity?.gap).toBe(true);
    expect(envelope.data.indexIntegrity?.gap).toBe(true);
    expect(process.exitCode).toBe(CODEGRAPH_INTEGRITY_EXIT_CODE);
  });
});
