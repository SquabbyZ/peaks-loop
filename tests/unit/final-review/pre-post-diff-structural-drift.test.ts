// tests/unit/final-review/pre-post-diff-structural-drift.test.ts
//
// The structural-drift half of `pre-post-diff.test.ts`, split out when the
// original file sat over the 500-line root-`tests/` cap. These cases pin the
// producer's structural verdicts: a deleted module must be visible (F4), a
// count that went DOWN must never be reported as "nothing was removed" (F5),
// a rewrite is not a removal (F6), and a multi-line export block is not a
// removal either (F12). The producer's computable/uncomputable/no-drift arms
// and the base-resolution cases stay in the other two files.
//
// Dimensions covered:
//   - render:      the artifact bytes the producer writes
//   - behavior:    the verdict each structural change produces
//   - integration: real temp git work tree + real git subprocess
//   - a11y:        OMITTED — the artifact text is machine-read evidence, not a
//                  human/LLM surface; the actionable reasons are asserted in the
//                  original file

import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { producePrePostDiff } from '~/src/services/final-review/pre-post-diff';
import { declareDimensions } from '../_setup/4dim-template.js';
import {
  HEAVY_SUBPROCESS_TEST_TIMEOUT_MS,
  SUBPROCESS_TEST_TIMEOUT_MS
} from '../_setup/subprocess-timeouts.js';
import { SESSION_ID, git, makeRepo, write } from './_pre-post-diff-helpers.js';

declareDimensions(
  'tests/unit/final-review/pre-post-diff-structural-drift.test.ts',
  ['render', 'behavior', 'integration'],
  [
    {
      dim: 'a11y',
      reason:
        'artifact text is machine-read evidence; its actionable reasons are asserted in the original file'
    }
  ]
);

// ---------------------------------------------------------------------------
// F4 / F5 — a deleted module must be visible, and a count that went DOWN must
// never be reported as "nothing was removed".
//
// The four counts were the ONLY structural facts the artifact reported, and a
// module can be deleted without moving any of them: a `.ts` file with no
// top-level `export ` line has no exports to lose, and no `it(` to lose either,
// so the measured result was "VERDICT: NO STRUCTURAL DRIFT" for a deletion.
//
// The mirror image was as bad: deleting a module holding `export {};` moved the
// export-statement count DOWN while the removals list stayed empty, so the same
// artifact printed "delta -1" and "ADDITIONS ONLY — nothing was removed" two
// lines apart.
// ---------------------------------------------------------------------------
describe('producePrePostDiff — a deletion is visible (F4) and never contradicted (F5)', () => {
  it(
    'reports a deleted module that carried no export line and no test case (F4)',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    () => {
      // FAILS BEFORE THE CHANGE: all four counts are identical before and after,
      // so the producer wrote "VERDICT: NO STRUCTURAL DRIFT" for a deleted file.
      const root = makeRepo({
        'src/helper.ts': 'export { internal as helper };\nconst internal = 1;\n',
        'src/gone.ts': 'const privateThing = 1;\n'
      });
      rmSync(join(root, 'src', 'gone.ts'));

      const result = producePrePostDiff({
        projectRoot: root,
        sessionId: SESSION_ID,
        baseRef: 'HEAD'
      });

      expect(result.status).toBe('computed');
      if (result.status !== 'computed') return;
      const artifact = readFileSync(result.absolutePath, 'utf8');
      expect(artifact).toContain('Source files (non-test): before 2, after 1, delta -1');
      expect(artifact).toContain('Removed source files (1):');
      expect(artifact).toContain('- src/gone.ts');
      expect(artifact).toContain('1 source file(s)');
      expect(artifact).toContain('VERDICT: STRUCTURAL DRIFT DETECTED');
      expect(artifact).not.toContain('VERDICT: NO STRUCTURAL DRIFT');
      // The export surface really did not move — the deletion is caught by the
      // file list, which is the fact that does not depend on the counts.
      expect(artifact).toContain('Top-level export statements: before 1, after 1, delta +0');
      // And the blind spot the artifact used to have is stated inside it.
      expect(artifact).toContain('File DELETIONS are visible');
    }
  );

  it(
    'reports a count drop whose names cannot be resolved instead of "nothing was removed" (F5)',
    { timeout: HEAVY_SUBPROCESS_TEST_TIMEOUT_MS },
    () => {
      // FAILS BEFORE THE CHANGE: the count went 2 -> 1 while `removedExports`
      // stayed empty (`export { }` binds no name), so the verdict read
      // "ADDITIONS ONLY — nothing was removed" directly under "delta -1".
      const root = makeRepo({ 'src/a.ts': 'export { };\nexport const alpha = 1;\n' });
      write(root, 'src/a.ts', 'export const alpha = 1;\n');

      const result = producePrePostDiff({
        projectRoot: root,
        sessionId: SESSION_ID,
        baseRef: 'HEAD'
      });

      expect(result.status).toBe('computed');
      if (result.status !== 'computed') return;
      const artifact = readFileSync(result.absolutePath, 'utf8');
      expect(artifact).toContain('Top-level export statements: before 2, after 1, delta -1');
      expect(artifact).toContain('Removed exports: none');
      // The contradiction is gone: a negative delta is reported as a removal even
      // when no name could be attached to it.
      expect(artifact).toContain('1 export statement(s) (the removed names could not be resolved');
      expect(artifact).toContain('VERDICT: STRUCTURAL DRIFT DETECTED');
      expect(artifact).not.toContain('ADDITIONS ONLY');
    }
  );
});

// ---------------------------------------------------------------------------
// F6 — a structural REWRITE is not a removal.
//
// Three measured false positives: `export { a }` -> `export { a, b }` reported
// `a` as removed (the minus side of the diff was read alone); an `it(` ->
// `test.each(` rewrite reported its cases as removed (the modifier spelling was
// not counted on either side); and `git mv` of a test file reported "1 test
// file(s)" removed (per-path lists were used where the net delta is the fact).
//
// A false removal turns the gate red for a change that is not one — the same
// class of defect as a false pass, only louder. The direction chosen is to
// UNDER-report: an unresolved name is dropped, a move is not a deletion.
// ---------------------------------------------------------------------------
describe('producePrePostDiff — rewrites are not removals (F6)', () => {
  it(
    'does not report a re-export list that merely grew',
    { timeout: HEAVY_SUBPROCESS_TEST_TIMEOUT_MS },
    () => {
      const root = makeRepo({
        'src/a.ts': 'export { alpha };\nconst alpha = 1;\nconst beta = 2;\n'
      });
      write(root, 'src/a.ts', 'export { alpha, beta };\nconst alpha = 1;\nconst beta = 2;\n');

      const result = producePrePostDiff({
        projectRoot: root,
        sessionId: SESSION_ID,
        baseRef: 'HEAD'
      });

      expect(result.status).toBe('computed');
      if (result.status !== 'computed') return;
      const artifact = readFileSync(result.absolutePath, 'utf8');
      // FAILS BEFORE THE CHANGE: `-export { alpha }` alone bound `alpha`, so the
      // artifact listed `- alpha (src/a.ts)` and called it drift.
      expect(artifact).not.toContain('- alpha (src/a.ts)');
      expect(artifact).toContain('+ beta (src/a.ts)');
      expect(artifact).toContain('Removed exports: none');
      expect(artifact).not.toContain('VERDICT: STRUCTURAL DRIFT DETECTED');
    }
  );

  it(
    'does not report an `it(` -> `test.each(` rewrite as removed cases',
    { timeout: HEAVY_SUBPROCESS_TEST_TIMEOUT_MS },
    () => {
      const root = makeRepo({
        'tests/a.test.ts': "it('one', () => {});\nit('two', () => {});\n"
      });
      write(
        root,
        'tests/a.test.ts',
        "test.each([1, 2])('case %i', () => {});\ntest.each([3])('case %i', () => {});\n"
      );

      const result = producePrePostDiff({
        projectRoot: root,
        sessionId: SESSION_ID,
        baseRef: 'HEAD'
      });

      expect(result.status).toBe('computed');
      if (result.status !== 'computed') return;
      const artifact = readFileSync(result.absolutePath, 'utf8');
      // FAILS BEFORE THE CHANGE: `test.each(` did not match the case expression,
      // so the after count was 0 and the artifact reported 2 cases REMOVED.
      expect(artifact).toContain('Test cases: before 2, after 2, delta +0');
      expect(artifact).not.toContain('test case declaration line(s)');
      expect(artifact).toContain('VERDICT: NO STRUCTURAL DRIFT');
    }
  );

  it(
    'does not report a moved test file as a removed one',
    { timeout: HEAVY_SUBPROCESS_TEST_TIMEOUT_MS },
    () => {
      const root = makeRepo({ 'tests/a.test.ts': "it('one', () => {});\n" });
      git(root, ['mv', 'tests/a.test.ts', 'tests/renamed.test.ts']);

      const result = producePrePostDiff({
        projectRoot: root,
        sessionId: SESSION_ID,
        baseRef: 'HEAD'
      });

      expect(result.status).toBe('computed');
      if (result.status !== 'computed') return;
      const artifact = readFileSync(result.absolutePath, 'utf8');
      // FAILS BEFORE THE CHANGE: the old path was reported as a removed test
      // file and the new path as an addition — a rename read as a deletion.
      expect(artifact).not.toContain('Removed test files');
      expect(artifact).not.toContain('test file(s)');
      expect(artifact).toContain('VERDICT: NO STRUCTURAL DRIFT');
    }
  );
});

// ---------------------------------------------------------------------------
// F12 — a multi-line `export { … }` block is not a removal.
//
// Measured in THIS repository on 2026-10-11: a commit reformatted one line,
//     export { Alpha, type Beta, type Gamma };
// into a five-line block that ADDED a name, and the artifact reported three
// names REMOVED (`VERDICT: STRUCTURAL DRIFT DETECTED — 3 export name(s)`) — all
// three still exported, still re-exported by the barrel. `EXPORT_LIST_RE`
// anchors the closing `}` on the SAME line, so the after side bound NO name
// while the one-line form bound three on the before side, and the difference
// was read as three deletions.
//
// Each false-positive arm below is paired with a true-positive arm, because a
// detector made to answer "nothing drifted" for every input is not a fix.
// ---------------------------------------------------------------------------
describe('producePrePostDiff — a multi-line export block (F12)', () => {
  it(
    'does not report a name as removed when a one-line list export becomes a block',
    { timeout: HEAVY_SUBPROCESS_TEST_TIMEOUT_MS },
    () => {
      const root = makeRepo({
        'src/a.ts':
          'export { alpha, type Beta, type Gamma };\nconst alpha = 1;\ntype Beta = { b: 1 };\ntype Gamma = { g: 1 };\n'
      });
      write(
        root,
        'src/a.ts',
        'export {\n  alpha,\n  type Beta,\n  type Delta,\n  type Gamma\n};\nconst alpha = 1;\ntype Beta = { b: 1 };\ntype Delta = { d: 1 };\ntype Gamma = { g: 1 };\n'
      );

      const result = producePrePostDiff({
        projectRoot: root,
        sessionId: SESSION_ID,
        baseRef: 'HEAD'
      });

      expect(result.status).toBe('computed');
      if (result.status !== 'computed') return;
      const artifact = readFileSync(result.absolutePath, 'utf8');
      // FAILS BEFORE THE CHANGE: the block bound no name, so all three of
      // `alpha`, `Beta` and `Gamma` were listed as removed — `alpha` appears in
      // BOTH spellings, which is the load-bearing assertion.
      expect(artifact).toContain('Removed exports: none');
      expect(artifact).not.toContain('- alpha (src/a.ts)');
      expect(artifact).not.toContain('- Beta (src/a.ts)');
      expect(artifact).not.toContain('- Gamma (src/a.ts)');
      expect(artifact).not.toContain('VERDICT: STRUCTURAL DRIFT DETECTED');
      // ...and the block WAS parsed, not skipped: the one new name is reported
      // as an addition, and the statement count did not move.
      expect(artifact).toContain('+ Delta (src/a.ts)');
      expect(artifact).toContain('Top-level export statements: before 1, after 1, delta +0');
    }
  );

  it(
    'still reports a name deleted from a one-line list export',
    { timeout: HEAVY_SUBPROCESS_TEST_TIMEOUT_MS },
    () => {
      const root = makeRepo({
        'src/a.ts': 'export { alpha, beta };\nconst alpha = 1;\nconst beta = 1;\n'
      });
      write(root, 'src/a.ts', 'export { alpha };\nconst alpha = 1;\nconst beta = 1;\n');

      const result = producePrePostDiff({
        projectRoot: root,
        sessionId: SESSION_ID,
        baseRef: 'HEAD'
      });

      expect(result.status).toBe('computed');
      if (result.status !== 'computed') return;
      const artifact = readFileSync(result.absolutePath, 'utf8');
      expect(artifact).toContain('VERDICT: STRUCTURAL DRIFT DETECTED');
      expect(artifact).toContain('- beta (src/a.ts)');
      expect(artifact).not.toContain('- alpha (src/a.ts)');
    }
  );

  it(
    'reports the one name a rewritten block drops, and no false removal beside it',
    { timeout: HEAVY_SUBPROCESS_TEST_TIMEOUT_MS },
    () => {
      const root = makeRepo({
        'src/a.ts':
          'export { alpha, type Beta, type Gamma };\nconst alpha = 1;\ntype Beta = { b: 1 };\ntype Gamma = { g: 1 };\n'
      });
      write(
        root,
        'src/a.ts',
        'export {\n  alpha,\n  type Gamma\n};\nconst alpha = 1;\ntype Beta = { b: 1 };\ntype Gamma = { g: 1 };\n'
      );

      const result = producePrePostDiff({
        projectRoot: root,
        sessionId: SESSION_ID,
        baseRef: 'HEAD'
      });

      expect(result.status).toBe('computed');
      if (result.status !== 'computed') return;
      const artifact = readFileSync(result.absolutePath, 'utf8');
      // `Beta` really is gone from the export list...
      expect(artifact).toContain('VERDICT: STRUCTURAL DRIFT DETECTED');
      expect(artifact).toContain('- Beta (src/a.ts)');
      // ...and the two names that stayed on both sides are NOT reported. BEFORE
      // THE CHANGE this arm reported all three, which is the same false
      // positive by a different route.
      expect(artifact).not.toContain('- alpha (src/a.ts)');
      expect(artifact).not.toContain('- Gamma (src/a.ts)');
    }
  );
});
