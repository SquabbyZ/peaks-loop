// tests/unit/cli/codegraph-status-integrity-repair.test.ts
//
// The explicit repair paths — `peaks codegraph repair-exclude` and
// `peaks codegraph repair-index` — split out of
// `codegraph-status-integrity.test.ts` (5.0.8 file-size campaign) so each
// half fits the 500 raw-line test cap. Every case is moved verbatim; the
// shared prologue lives in `_codegraph-status-integrity-helpers.ts`.
//
// What is mocked and why: only the upstream binary spawn
// (`executeCodegraphInvocation`). The reconcile, the config write, the
// backup, the exit code and the envelopes all run for real against a
// real temp git work tree — the CLI action is not stubbed.
//
// Dimensions covered:
//   - behavior:    repair applies once, is idempotent, and reports its delta
//   - integration: real git + real fs + the registered commander command
//   - a11y:        the exit codes and warning text each repair leaves behind
//   - render:      the `--peaks-json` envelope each repair emits
//
// Run with:
//   pnpm vitest run tests/unit/cli/codegraph-status-integrity-repair.test.ts

import {
  existsSync,
  linkSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import { HEAVY_SUBPROCESS_TEST_TIMEOUT_MS } from '../_setup/subprocess-timeouts.js';
import {
  parseJson,
  registerStatusLifecycle,
  runCodegraph,
  seedProject,
  ws
} from './_codegraph-status-integrity-helpers.js';
import { repairCodegraphExcludeFromProject } from '../../../src/services/codegraph/codegraph-exclude-repair.js';

declareDimensions('tests/unit/cli/codegraph-status-integrity-repair.test.ts', [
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

// ── behavior + integration: the explicit repair path ─────────────────

describe('peaks codegraph repair-exclude', () => {
  it(
    'should drop the offending rule, back up the config, reindex, and close the gap',
    { timeout: HEAVY_SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      // given: a gapped project whose exclude rule hides a tracked source file
      // when: repair-exclude runs
      // then: the rule is removed, the config is backed up, and the gap closes
      const project = seedProject(ws, 'gapped');
      const configPath = join(project, 'codegraph.json');
      const before = readFileSync(configPath, 'utf8');

      const captured = await runCodegraph(['repair-exclude', '--project', project, '--peaks-json']);

      const envelope = parseJson(captured);
      expect(envelope.ok).toBe(true);
      expect(envelope.data.applied).toBe(true);
      expect(envelope.data.rulesRemoved).toEqual(['**/vendor/**']);
      expect(envelope.data.filesRecovered).toBe(1);
      expect(envelope.data.reindexed).toBe(true);
      expect(process.exitCode).toBe(0);

      // byte-exact rollback copy on disk
      expect(readFileSync(`${configPath}.bak`, 'utf8')).toBe(before);

      // the gap is actually closed — verified by re-reading, not by trust
      const after = await runCodegraph(['status', '--project', project, '--peaks-json']);
      expect(parseJson(after).data.integrity?.gap).toBe(false);
    }
  );

  it(
    'should be a no-op on a second run',
    { timeout: HEAVY_SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      // given: a gapped project that one repair-exclude run already fixed
      // when: repair-exclude runs a second time
      // then: it reports nothing applied and exits 0
      const project = seedProject(ws, 'gapped');

      await runCodegraph(['repair-exclude', '--project', project, '--peaks-json']);
      process.exitCode = 0;
      const second = await runCodegraph(['repair-exclude', '--project', project, '--peaks-json']);

      expect(parseJson(second).data.applied).toBe(false);
      expect(process.exitCode).toBe(0);
    }
  );

  it(
    'when the follow-up index fails, should report the repair but exit non-zero',
    { timeout: HEAVY_SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      // given: a gapped project whose follow-up index invocation fails
      // when: repair-exclude runs
      // then: the repair is reported, the reindex is not, and the exit is non-zero
      const project = seedProject(ws, 'gapped');
      __m.executeCodegraphInvocation.mockResolvedValue({
        exitCode: 5,
        stdout: '',
        stderr: 'boom\n'
      });

      const captured = await runCodegraph(['repair-exclude', '--project', project, '--peaks-json']);

      const envelope = parseJson(captured);
      expect(envelope.data.applied).toBe(true);
      expect(envelope.data.reindexed).toBe(false);
      expect(process.exitCode).toBe(1);
    }
  );

  it(
    'should expose exactly the report type — the envelope and the fields cannot drift',
    { timeout: HEAVY_SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      // given: a gapped project and the real repair step the CLI wraps
      // when: the report's key set is compared with the CLI envelope's
      // then: the two key sets are equal in both directions
      const project = seedProject(ws, 'gapped');
      // The report's own key set, from a real run of the step the CLI wraps. The
      // runner is injected so this needs no upstream process, and the config it
      // repairs is the one the CLI run below then finds already clean — the KEY
      // SET is what is under test, and it does not depend on the values.
      const report = await repairCodegraphExcludeFromProject(
        project,
        async () => ({ exitCode: 0, stdout: '', stderr: '' }),
        { reindex: false }
      );
      process.exitCode = 0;

      const captured = await runCodegraph(['repair-exclude', '--project', project, '--peaks-json']);

      // `repair-exclude` and `repair-index` share ONE envelope builder, so this
      // covers both. Equality rather than a subset, in both directions: a key the
      // envelope carries that the report no longer has is a residual field name
      // (a removed feature's ghost, still in every consumer's JSON), and a report
      // field the envelope omits is a fact the JSON consumer cannot see at all.
      expect(Object.keys(parseJson(captured).data).sort()).toEqual(Object.keys(report).sort());
    }
  );
});

// ── behavior + integration: `repair-index`, the remedy for exit 75 ────

describe('peaks codegraph repair-index', () => {
  it(
    'should drop the exclude rule that blocks tracked source and rebuild FORCED — the dead-row purge path',
    { timeout: HEAVY_SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      // given: a gapped project whose dead rows survive an incremental index
      // when: repair-index runs
      // then: the blocking rule goes, the rebuild is forced, and the gap closes
      const project = seedProject(ws, 'gapped');

      const captured = await runCodegraph(['repair-index', '--project', project, '--peaks-json']);

      const envelope = parseJson(captured);
      expect(envelope.ok).toBe(true);
      expect(envelope.command).toBe('codegraph.repair-index');
      expect(envelope.data.applied).toBe(true);
      // The fixture's `**/vendor/**` really does hide a tracked source file,
      // so it goes; `**/node_modules/**` does not and stays.
      expect(envelope.data.rulesRemoved).toEqual(['**/vendor/**']);
      expect(envelope.data.reindexed).toBe(true);
      expect(envelope.data.forcedRebuild).toBe(true);
      expect(process.exitCode).toBe(0);

      // The load-bearing half: the FORCE flag reached the upstream process's
      // argv. `index --force` is upstream's `clear()` + full re-index, and that
      // `clear()` is the only way rows for files deleted in an earlier commit
      // are ever dropped — an incremental index only upserts.
      const indexCalls = __m.executeCodegraphInvocation.mock.calls
        .map((call) => call[0] as { subcommand: string; args: string[]; force?: boolean })
        .filter((invocation) => invocation.subcommand === 'index');
      expect(indexCalls).toHaveLength(1);
      expect(indexCalls[0]?.args).toContain('--force');

      // …and the repair is real, not just reported: re-reading `status` shows
      // the exclude gate closed.
      const after = await runCodegraph(['status', '--project', project, '--peaks-json']);
      expect(parseJson(after).data.integrity?.gap).toBe(false);

      const config = JSON.parse(readFileSync(join(project, 'codegraph.json'), 'utf8')) as {
        exclude: string[];
      };
      expect(config.exclude).toEqual(['**/node_modules/**']);
      // The backup sits beside the file that was rewritten — the config the
      // installed upstream actually reads, not a `.codegraph/` file.
      expect(existsSync(join(project, 'codegraph.json.bak'))).toBe(true);
    }
  );

  it(
    'should write nothing on a second run, and still rebuild — the documented exemption',
    { timeout: HEAVY_SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      // given: a gapped project that one repair-index run already fixed
      // when: repair-index runs a second time
      // then: no config write happens, but the forced rebuild still runs
      const project = seedProject(ws, 'gapped');

      await runCodegraph(['repair-index', '--project', project, '--peaks-json']);
      process.exitCode = 0;
      __m.executeCodegraphInvocation.mockClear();

      const second = await runCodegraph(['repair-index', '--project', project, '--peaks-json']);

      // Nothing left to write: no config rewrite, no new backup.
      expect(parseJson(second).data.applied).toBe(false);
      expect(parseJson(second).data.rulesRemoved).toEqual([]);

      // …but the forced rebuild still runs. Asserted rather than assumed,
      // because it is a deliberate asymmetry: a clean reconciliation does NOT
      // prove the index is complete (the coverage verdict is admission-only —
      // slice-001's known limitation), and it is the only run in which rows for
      // an earlier-deleted file are dropped. `repair-exclude` (the cheap verb)
      // is the one that skips the rebuild when there is nothing to write.
      expect(parseJson(second).data.reindexed).toBe(true);
      expect(parseJson(second).data.forcedRebuild).toBe(true);
      expect(__m.executeCodegraphInvocation).toHaveBeenCalledTimes(1);
      expect(process.exitCode).toBe(0);
    }
  );

  it(
    'should leave the gap CLOSED after repair-index — the invariant this verb exists for',
    { timeout: HEAVY_SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      // given: a gapped project, with the gap confirmed open before the repair
      // when: repair-index runs
      // then: re-reading status shows the gap closed and the rule gone
      const project = seedProject(ws, 'gapped');

      // Before: the config blocks a tracked source file, and the gate says so —
      // the non-vacuity control, because a gate that reported `false` for
      // everything would satisfy the assertion below without measuring anything.
      const before = parseJson(
        await runCodegraph(['status', '--project', project, '--peaks-json'])
      );
      expect(before.data.integrity?.gap).toBe(true);

      await runCodegraph(['repair-index', '--project', project, '--peaks-json']);
      process.exitCode = 0;

      // After: the gap is CLOSED, which is the whole point of the verb (exit 75's
      // cause is gone). It is asserted by RE-READING `status` rather than by
      // trusting the repair's own envelope, and it is the assertion a
      // self-cancelling `'force'` — one that restored the pre-repair config —
      // would fail: the config would be gapped again and this would report true.
      const after = parseJson(await runCodegraph(['status', '--project', project, '--peaks-json']));
      expect(after.data.integrity?.gap).toBe(false);
      // The gate RAN and returned a real verdict, rather than being absent
      // (`null`) in a way that `?.gap` would have turned into `undefined`.
      expect(typeof after.data.integrity?.gap).toBe('boolean');

      // …and the bytes it is judged on are the ones the run wrote.
      const config = JSON.parse(readFileSync(join(project, 'codegraph.json'), 'utf8')) as {
        exclude: string[];
      };
      expect(config.exclude).not.toContain('**/vendor/**');
    }
  );

  it(
    'on the human path, should name the exclude delta it actually made',
    { timeout: HEAVY_SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      // given: a gapped project
      // when: repair-index runs on the human path
      // then: the output names the rule removed and the files recovered
      const project = seedProject(ws, 'gapped');

      const captured = await runCodegraph(['repair-index', '--project', project]);
      const printed = captured.stdout.join('\n');

      expect(printed).toContain('Removed 1 exclude rule(s)');
      expect(printed).toContain('recovering 1 tracked source file(s)');
    }
  );

  // DELETED (1.6.2 upgrade): "on the human path, should report the real
  // coverage RATIO, not 'N of N'". Its subject was the include-coverage ratio,
  // and that whole axis is gone — an `include` list that cannot withhold has no
  // coverage to report, so the sentence it asserted can no longer be produced
  // by any input. Kept green it would have asserted nothing.

  it(
    'should refuse a LINK planted at the backup path, leaving the victim and the config intact',
    { timeout: HEAVY_SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      // given: a gapped project with a link planted at `codegraph.json.bak`
      // when: repair-index runs
      // then: it refuses to write through the link, leaving both files intact
      const project = seedProject(ws, 'gapped');
      const configPath = join(project, 'codegraph.json');
      const before = readFileSync(configPath, 'utf8');
      // The exploit the security audit reproduced: a repo commits
      // `codegraph.json.bak` as a link to an arbitrary file plus a
      // config that merely OMITS an extension, and a normal repair run writes
      // the config's bytes through the link. The repair verbs are the seam an
      // operator (or the LLM, per Human-NL-Choice-Only) is explicitly told to
      // run, so the refusal has to hold here, not only in the writer.
      const victimPath = join(project, 'victim.txt');
      writeFileSync(victimPath, 'ORIGINAL VICTIM\n', 'utf8');
      linkSync(victimPath, `${configPath}.bak`);

      const captured = await runCodegraph(['repair-index', '--project', project, '--peaks-json']);
      const envelope = parseJson(captured);

      // Fails CLOSED and loudly: no repair claimed, a named reason, exit 1.
      expect(envelope.ok).toBe(true);
      expect(envelope.data.applied).toBe(false);
      expect(envelope.warnings?.join('\n')).toContain('refusing to write through');
      expect(readFileSync(victimPath, 'utf8')).toBe('ORIGINAL VICTIM\n');
      expect(readFileSync(configPath, 'utf8')).toBe(before);
      expect(process.exitCode).toBe(1);
    }
  );

  it(
    'should write and report under the CANONICAL project root when --project is an alias',
    { timeout: HEAVY_SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      // given: a gapped project reached through a directory alias
      // when: repair-index runs with the alias as --project
      // then: the reported paths are canonical, not the alias
      const project = seedProject(ws, 'gapped');
      // A directory alias for the same tree: a junction where the OS allows one
      // without elevation (Windows), a plain directory symlink otherwise.
      const aliasRoot = join(ws.path, '..', `peaks-cg-alias-${process.pid}-${Date.now()}`);
      try {
        symlinkSync(project, aliasRoot, process.platform === 'win32' ? 'junction' : 'dir');
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === 'EPERM' || code === 'EACCES' || code === 'UNKNOWN') {
          return;
        }
        throw error;
      }

      try {
        // Non-vacuity control: the alias really is a different path string for
        // the same tree, so the assertion below can fail.
        expect(realpathSync.native(aliasRoot)).not.toBe(aliasRoot);

        const captured = await runCodegraph([
          'repair-index',
          '--project',
          aliasRoot,
          '--peaks-json'
        ]);
        const envelope = parseJson(captured);

        // Before the fix this reported (and wrote through) the alias path,
        // because the repair verb hand-rolled `resolve()` and skipped the
        // canonicalizer every codegraph invocation goes through.
        expect(envelope.data.configPath).toBe(join(realpathSync.native(project), 'codegraph.json'));
        expect(envelope.data.backupPath).toBe(
          join(realpathSync.native(project), 'codegraph.json.bak')
        );
        expect(existsSync(envelope.data.backupPath ?? '')).toBe(true);
      } finally {
        rmSync(aliasRoot, { recursive: true, force: true });
      }
    }
  );
});
