// tests/unit/final-review/pre-post-diff-surface-and-bases.test.ts
//
// The export-surface and base-resolution half of `pre-post-diff.test.ts`, split
// out when the original file sat over the 500-line root-`tests/` cap. These
// cases pin the approximate exported-name reader, the symmetric case count
// (F10), the two ways a baseline stops being a baseline (F7/F8), and
// idempotence (F9). The structural-drift verdicts and the producer's own
// three-state arms stay in the other two files.
//
// Dimensions covered:
//   - render:      the artifact bytes and the diff evidence item
//   - behavior:    what the name reader and the counts answer
//   - integration: real temp git work tree + real git subprocess
//   - a11y:        OMITTED — no human/LLM surface here; the actionable reasons
//                  are asserted in the original file

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  extractExportedNames,
  producePrePostDiff
} from '~/src/services/final-review/pre-post-diff';
import { prepareFinalReview } from '~/src/services/final-review/final-review-service';
import { declareDimensions } from '../_setup/4dim-template.js';
import {
  HEAVY_SUBPROCESS_TEST_TIMEOUT_MS,
  SUBPROCESS_TEST_TIMEOUT_MS
} from '../_setup/subprocess-timeouts.js';
import {
  ARTIFACT_RELATIVE,
  RID,
  SESSION_ID,
  captureRunner,
  commitMore,
  git,
  makeRepo,
  reviewJson,
  write,
  writeAuditGoal
} from './_pre-post-diff-helpers.js';

declareDimensions(
  'tests/unit/final-review/pre-post-diff-surface-and-bases.test.ts',
  ['render', 'behavior', 'integration'],
  [
    {
      dim: 'a11y',
      reason:
        'no human/LLM surface in these cases; the actionable reasons are asserted in the original file'
    }
  ]
);

describe('extractExportedNames — the approximate surface', () => {
  it('names the bindings of the declarations and re-export lists it can see', () => {
    expect(extractExportedNames('export const alpha = 1;')).toEqual(['alpha']);
    expect(extractExportedNames('export async function beta() {}')).toEqual(['beta']);
    expect(extractExportedNames('export interface Gamma {}')).toEqual(['Gamma']);
    expect(extractExportedNames('export { delta, epsilon as zeta };')).toEqual(['delta', 'zeta']);
    expect(extractExportedNames('export default function () {}')).toEqual(['default']);
    // F11 — the two TYPE-ONLY spellings must agree. FAILS BEFORE THE CHANGE:
    // `export type { T }` bound nothing while `export { type T }` bound `T`,
    // so the same construct was half-counted depending on how it was written.
    expect(extractExportedNames('export type { theta };')).toEqual(['theta']);
    expect(extractExportedNames('export { type iota, kappa };')).toEqual(['iota', 'kappa']);
    expect(extractExportedNames('export type Lambda = { a: 1 };')).toEqual(['Lambda']);
    // The boundary: an INDENTED export is not top-level, and `export *` binds
    // no name — both are deliberately invisible to the approximation.
    expect(extractExportedNames('  export const nested = 1;')).toEqual([]);
    expect(extractExportedNames("export * from './other.js';")).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// F10 — the case expression was not the same expression on both sides, and it
// missed every modifier spelling (`it.skip(`, `test.each(`) while counting
// occurrences inside comments and string literals. The fix counts the modified
// spellings on BOTH sides; what is in a comment still counts, but it counts
// identically on both sides, so it cancels out of the delta.
// ---------------------------------------------------------------------------
describe('producePrePostDiff — the case count is symmetric (F10)', () => {
  it(
    'counts modifier spellings and a commented line the same way on both sides',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    () => {
      // FAILS BEFORE THE CHANGE: `it.skip(` and `test.each(` were invisible to
      // the old expression (before 2 / after 1), so a no-op edit reported a
      // removed case that never existed.
      const root = makeRepo({
        'tests/a.test.ts':
          "it('one', () => {});\nit.skip('two', () => {});\n// it('commented', () => {});\n"
      });
      write(
        root,
        'tests/a.test.ts',
        "test.each([1])('one %i', () => {});\nit.skip('two', () => {});\n// it('commented', () => {});\n"
      );

      const result = producePrePostDiff({
        projectRoot: root,
        sessionId: SESSION_ID,
        baseRef: 'HEAD'
      });

      expect(result.status).toBe('computed');
      if (result.status !== 'computed') return;
      const artifact = readFileSync(result.absolutePath, 'utf8');
      expect(artifact).toContain('Test cases: before 3, after 3, delta +0');
      expect(artifact).toContain('MODIFIERS INCLUDED');
      expect(artifact).not.toContain('test case declaration line(s)');
    }
  );
});

// ---------------------------------------------------------------------------
// F7 / F8 — the two ways a baseline silently stops being a baseline: a base ref
// that cannot be resolved at all, and a base ref that resolves to HEAD (an
// EMPTY range, which is what a shallow clone's merge-base produces).
// ---------------------------------------------------------------------------
describe('producePrePostDiff — base resolution and empty ranges (F7 / F8)', () => {
  it(
    'resolves origin/master when the default branch is not `main` (F7)',
    { timeout: HEAVY_SUBPROCESS_TEST_TIMEOUT_MS },
    () => {
      const root = makeRepo({ 'src/a.ts': 'export const alpha = 1;\n' });
      const baseline = git(root, ['rev-parse', 'HEAD']).trim();
      // No origin/HEAD (a `clone --depth 1` writes none) and no origin/main (the
      // repository's default branch is `master`, still git's own default).
      git(root, ['update-ref', 'refs/remotes/origin/master', baseline]);
      commitMore(root, { 'src/a.ts': 'export const alpha = 1;\nexport const beta = 2;\n' });

      const result = producePrePostDiff({ projectRoot: root, sessionId: SESSION_ID });

      // FAILS BEFORE THE CHANGE: only origin/HEAD and origin/main were tried, so
      // this fell through to `HEAD~1` and the label was not the upstream branch.
      expect(result.status).toBe('computed');
      if (result.status !== 'computed') return;
      expect(result.summary).toContain('origin/master');
      expect(readFileSync(result.absolutePath, 'utf8')).toContain('# Base ref : origin/master');
    }
  );

  it(
    'reports an empty range as unavailable instead of NO STRUCTURAL DRIFT (F8)',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      // FAILS BEFORE THE CHANGE: `--base HEAD` on an unchanged tree compares the
      // tree with itself, all four counts are trivially identical, and the
      // artifact said "NO STRUCTURAL DRIFT" — the same shape a shallow clone
      // whose merge-base IS HEAD produces on its DEFAULT path.
      const root = makeRepo({ 'src/a.ts': 'export const alpha = 1;\n' });
      writeAuditGoal(root);
      write(
        root,
        `.peaks/_runtime/${SESSION_ID}/rd/tech-doc.md`,
        'MARKER-RD-TECH-DOC design intent'
      );

      const probe = producePrePostDiff({
        projectRoot: root,
        sessionId: SESSION_ID,
        baseRef: 'HEAD'
      });
      expect(probe.status).toBe('unavailable');
      if (probe.status !== 'unavailable') return;
      expect(probe.reason).toContain('no comparable range');
      expect(probe.reason).toContain('--base');
      expect(probe.inGitWorkTree).toBe(true);
      // No artifact: nothing may imply that a comparison happened.
      expect(existsSync(join(root, ...ARTIFACT_RELATIVE.split('/')))).toBe(false);

      // And the dimension cannot pass on it — the same rule as every other
      // missing baseline: not compared is not the same as no drift.
      const { runner, prompts } = captureRunner(reviewJson('pass'));
      const out = await prepareFinalReview(RID, {
        projectRoot: root,
        sessionId: SESSION_ID,
        llmRunner: runner,
        baseRef: 'HEAD'
      });
      const prompt = prompts[0] ?? '';
      expect(prompt).toContain('no comparable range');
      const dimension = out.dimensions.find((d) => d.dimension === 'existing-functionality-intact');
      expect(dimension?.verdict).toBe('inconclusive');
      expect(out.allPass).toBe(false);
      expect(out.needsAttention).toContain('existing-functionality-intact');
    }
  );
});

// ---------------------------------------------------------------------------
// F9 — idempotence. Two runs over the same base differ on exactly one line,
// the wall-clock timestamp, and the artifact says so: a reviewer comparing two
// runs must not read the timestamp line as drift.
// ---------------------------------------------------------------------------
describe('producePrePostDiff — the timestamp is not drift (F9)', () => {
  it(
    'differs between two runs on exactly the `Generated:` line, and says so',
    { timeout: HEAVY_SUBPROCESS_TEST_TIMEOUT_MS },
    () => {
      const root = makeRepo({
        'src/a.ts': 'export const alpha = 1;\n',
        'tests/a.test.ts': "it('one', () => {});\n"
      });
      // A real ancestor as the base, so the range is not empty (F8 above) while
      // the structural surfaces are identical.
      const base = commitMore(root, { 'README.md': '# fixture\n' });

      const first = producePrePostDiff({ projectRoot: root, sessionId: SESSION_ID, baseRef: base });
      const second = producePrePostDiff({
        projectRoot: root,
        sessionId: SESSION_ID,
        baseRef: base
      });
      expect(first.status).toBe('computed');
      expect(second.status).toBe('computed');
      if (first.status !== 'computed' || second.status !== 'computed') return;

      // Both runs write the SAME artifact path, so the second overwrites the
      // first — compare the returned contents, not the file after the fact.
      const a = first.content.split('\n');
      const b = second.content.split('\n');
      expect(a).toHaveLength(b.length);
      const differing = a.filter((line, index) => line !== b[index]);
      expect(differing).toHaveLength(1);
      expect(differing[0]).toMatch(/^# Generated: /);
      // The claim is in the artifact, not only in this test.
      expect(a.join('\n')).toContain('IDEMPOTENCE');
      expect(a.join('\n')).toContain('not drift');
    }
  );
});
