// tests/unit/cli/codegraph-status-integrity.test.ts
//
// 4-dimension CLI test for the exclude-integrity gate wired into
// `peaks codegraph status` and the explicit repair path
// `peaks codegraph repair-exclude` (slice S2 of
// rid-2026-09-12-codegraph-exclude-integrity).
//
// The defect this guards: upstream's default `exclude` template blocks
// real source directories, so the index silently omits git-tracked
// files while `peaks codegraph status` still printed
// `[OK] Index is up to date`. The gate must make that state visible AND
// non-zero-exiting, so CI can block on it.
//
// What is mocked and why: only the upstream binary spawn
// (`executeCodegraphInvocation`). The reconcile, the config write, the
// backup, the exit code and the envelopes all run for real against a
// real temp git work tree — the CLI action is not stubbed.
//
// Dimensions covered:
//   - a11y:        the exit code (read from `process.exitCode`, not from
//                  the printed text) and the human-readable gap detail
//   - render:      the `--peaks-json` envelope shape a CI job parses
//   - behavior:    clean vs gapped status, and repair-then-clean
//   - integration: real git + real fs + the registered commander command
//
// Split (5.0.8 file-size campaign): the `repair-exclude` and `repair-index`
// cases moved to `codegraph-status-integrity-repair.test.ts`. Every case is
// moved verbatim; the shared prologue lives in
// `_codegraph-status-integrity-helpers.ts`.
//
// Run with: pnpm vitest run tests/unit/cli/codegraph-status-integrity.test.ts

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { HEAVY_SUBPROCESS_TEST_TIMEOUT_MS } from '../_setup/subprocess-timeouts.js';
import {
  parseJson,
  registerStatusLifecycle,
  runCodegraph,
  seedProject,
  stripAnsi,
  UPSTREAM_CLEAN_STDOUT,
  ws
} from './_codegraph-status-integrity-helpers.js';
import { attributeUpstreamUpToDateLine } from '../../../src/cli/commands/codegraph-commands.js';
import { CODEGRAPH_INTEGRITY_EXIT_CODE } from '../../../src/services/codegraph/codegraph-exclude-integrity.js';

declareDimensions('tests/unit/cli/codegraph-status-integrity.test.ts', [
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

registerStatusLifecycle(__m.executeCodegraphInvocation);

// ── a11y: the gate actually blocks ───────────────────────────────────

describe('peaks codegraph status (integrity gate)', () => {
  it(
    'when a tracked source file is excluded, should print the gap and exit non-zero',
    { timeout: HEAVY_SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      const project = seedProject(ws, 'gapped');

      const captured = await runCodegraph(['status', '--project', project]);

      const out = captured.stdout.join('\n');
      expect(out).toContain('Index is up to date'); // upstream text still proxied
      expect(out).toContain('[FAIL] codegraph index is incomplete');
      expect(out).toContain('vendor/lib.ts');
      expect(out).toContain('**/vendor/**');
      // The exit code is the contract — read the real one, not the text.
      expect(process.exitCode).toBe(CODEGRAPH_INTEGRITY_EXIT_CODE);
      expect(CODEGRAPH_INTEGRITY_EXIT_CODE).not.toBe(0);
    }
  );

  it(
    'when the config carries an empty rule, should still gate the real gap with exit 74',
    { timeout: HEAVY_SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      // Regression from the picomatch delegation: `picomatch('')` throws,
      // the throw was caught as an integrity warning, and this returned
      // exit 0 with `[WARN] … not evaluated` printed over a real gap. A
      // junk rule must never buy the gap a clean exit code.
      const project = seedProject(ws, 'gapped-empty-rule');

      const captured = await runCodegraph(['status', '--project', project]);
      const out = captured.stdout.join('\n');

      expect(out).not.toContain('[WARN]');
      expect(out).toContain('[FAIL] codegraph index is incomplete');
      expect(out).toContain('vendor/lib.ts');
      expect(process.exitCode).toBe(CODEGRAPH_INTEGRITY_EXIT_CODE);
    }
  );

  it(
    'when nothing is excluded, should leave the exit code alone and stay quiet',
    { timeout: HEAVY_SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      const project = seedProject(ws, 'clean');

      const captured = await runCodegraph(['status', '--project', project]);

      expect(captured.stdout.join('\n')).not.toContain('[FAIL]');
      expect(process.exitCode).toBe(0);
    }
  );

  it(
    'when codegraph was never initialized, should stay silent instead of warning',
    { timeout: HEAVY_SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      const project = seedProject(ws, 'uninitialized');

      const captured = await runCodegraph(['status', '--project', project]);

      const out = captured.stdout.join('\n');
      expect(out).not.toContain('[FAIL]');
      expect(out).not.toContain('[WARN]');
      expect(process.exitCode).toBe(0);
    }
  );

  it(
    'should not write to the config on the read path',
    { timeout: HEAVY_SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      const project = seedProject(ws, 'gapped');
      const configPath = join(project, 'codegraph.json');
      const before = readFileSync(configPath, 'utf8');

      await runCodegraph(['status', '--project', project]);

      expect(readFileSync(configPath, 'utf8')).toBe(before);
      expect(existsSync(`${configPath}.bak`)).toBe(false);
    }
  );
});

// ── render: the OK line may not contradict the FAIL line ─────────────

describe('peaks codegraph status (no unqualified OK next to a gap)', () => {
  it(
    'when a gap exists, should not print an unqualified [OK] Index is up to date',
    { timeout: HEAVY_SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      const project = seedProject(ws, 'gapped');

      const captured = await runCodegraph(['status', '--project', project]);
      const visible = stripAnsi(captured.stdout.join('\n'));

      // Two correct verdicts about two different questions were printed as
      // one contradiction, and the green OK is the line the eye lands on
      // first. It must not survive as a bare, unqualified claim.
      expect(visible).not.toContain('[OK] Index is up to date');
      // Attributed, not deleted: upstream's wording stays recognizable and
      // the statistics block around it is untouched, so nothing upstream
      // actually said is lost.
      expect(visible).toContain('[i] Index is up to date');
      expect(visible).toContain('Files:     1,133');
      expect(visible).toContain('[FAIL] codegraph index is incomplete');
      expect(visible).toContain('vendor/lib.ts');
      // The contract is still the exit code, not the prose.
      expect(process.exitCode).toBe(CODEGRAPH_INTEGRITY_EXIT_CODE);
    }
  );

  it(
    'when nothing is excluded, should proxy the upstream output byte-for-byte',
    { timeout: HEAVY_SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      const project = seedProject(ws, 'clean');

      const captured = await runCodegraph(['status', '--project', project]);
      const out = captured.stdout.join('\n');

      // Regression guard for the other half of the fix: a clean run is
      // untouched down to the byte, ANSI sequences included.
      expect(out).toBe(UPSTREAM_CLEAN_STDOUT.trimEnd());
      expect(stripAnsi(out)).toContain('[OK] Index is up to date');
      expect(process.exitCode).toBe(0);
    }
  );

  it('when the marker is on another up-to-date line, should not attribute it to the index', () => {
    // FAILS BEFORE THE CHANGE: the rewrite keyed on `includes('up to date')`,
    // which is content-blind — this language-server line was rewritten into
    // `[i] Index is up to date (...)`, a claim about the INDEX that upstream
    // never made. A misattribution introduced by the change whose whole purpose
    // was to stop misleading output is the same defect, mirrored.
    const stdout = [
      '\x1b[32m[OK]\x1b[0m Language servers are up to date',
      '\x1b[32m[OK]\x1b[0m Index is up to date',
      '[OK] Something else is up to date (built 3m ago)'
    ].join('\n');

    const rewritten = stripAnsi(attributeUpstreamUpToDateLine(stdout)).split('\n');

    expect(rewritten[0]).toBe('[OK] Language servers are up to date');
    expect(rewritten[2]).toBe('[OK] Something else is up to date (built 3m ago)');
    // Only the index line is downgraded — and its own tail note is kept.
    expect(rewritten[1]).toContain('[i] Index is up to date');
    expect(rewritten[1]).not.toContain('[OK]');
  });

  it('when the index line carries a tail note, should downgrade the marker without dropping it', () => {
    // FAILS BEFORE THE CHANGE: the whole line was replaced by a canned string,
    // so anything upstream printed after the phrase was silently discarded —
    // in a change whose stated contract is "nothing upstream actually said is
    // lost".
    const stdout = '[OK] Index is up to date (last scan 2026-09-12, 3 files ahead)';

    const rewritten = stripAnsi(attributeUpstreamUpToDateLine(stdout));

    expect(rewritten).toContain('Index is up to date (last scan 2026-09-12, 3 files ahead)');
    expect(rewritten).toContain('(upstream: matches the last scan only');
    expect(rewritten.startsWith('[i] ')).toBe(true);
  });
});

// ── render: the CI-parseable report ──────────────────────────────────

describe('peaks codegraph status --peaks-json (machine report)', () => {
  it(
    'when gapped, should emit a failed envelope naming the rules and block on exit code',
    { timeout: HEAVY_SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      const project = seedProject(ws, 'gapped');

      const captured = await runCodegraph(['status', '--project', project, '--peaks-json']);

      const envelope = parseJson(captured);
      expect(envelope.ok).toBe(false);
      expect(envelope.code).toBe('CODEGRAPH_INDEX_INCOMPLETE');
      expect(envelope.data.integrity?.gap).toBe(true);
      expect(envelope.data.integrity?.rulesToRemove).toEqual(['**/vendor/**']);
      expect(envelope.data.integrity?.excludedTrackedCount).toBe(1);
      expect(envelope.data.upstream?.exitCode).toBe(0);
      expect(process.exitCode).toBe(CODEGRAPH_INTEGRITY_EXIT_CODE);
    }
  );

  it(
    'when the config carries an empty rule, should still fail the envelope on the real gap',
    { timeout: HEAVY_SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      const project = seedProject(ws, 'gapped-empty-rule');

      const captured = await runCodegraph(['status', '--project', project, '--peaks-json']);

      const envelope = parseJson(captured);
      expect(envelope.ok).toBe(false);
      expect(envelope.code).toBe('CODEGRAPH_INDEX_INCOMPLETE');
      expect(envelope.data.integrity?.gap).toBe(true);
      expect(envelope.data.integrity?.rulesToRemove).toEqual(['**/vendor/**']);
      expect(envelope.data.integrity?.excludedTrackedCount).toBe(1);
      expect(process.exitCode).toBe(CODEGRAPH_INTEGRITY_EXIT_CODE);
    }
  );

  it(
    'when clean, should emit an ok envelope carrying the upstream result',
    { timeout: HEAVY_SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      const project = seedProject(ws, 'clean');

      const captured = await runCodegraph(['status', '--project', project, '--peaks-json']);

      const envelope = parseJson(captured);
      expect(envelope.ok).toBe(true);
      expect(envelope.data.integrity?.gap).toBe(false);
      expect(envelope.data.upstream?.exitCode).toBe(0);
      expect(process.exitCode).toBe(0);
    }
  );
});
