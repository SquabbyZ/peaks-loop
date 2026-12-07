// tests/unit/final-review/pre-post-diff.test.ts
//
// The `pre-post-diff` producer — the evidence source that lets the 4th review
// dimension (`existing-functionality-intact`) be assessed at all.
//
// Before this slice, nothing in peaks-loop produced a pre/post baseline diff:
// the dimension was fed `rd/tech-doc.md` (design intent) and `prd/handoff.md`
// (approved scope), so `allPass === true` was unreachable by construction and
// the gate was permanently red. These tests pin the three states the producer
// can be in, and — the one that matters most — that "I could not compute a
// baseline" is NEVER answered with a fabricated empty diff or a `pass`.
//
// Every test here FAILS against the pre-change service: there was no producer,
// no `final-review/api-diff.txt`, no producer status block, and a model-supplied
// `pass` on that dimension survived untouched (see the inline notes).

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { producePrePostDiff } from '~/src/services/final-review/pre-post-diff';
import { prepareFinalReview } from '~/src/services/final-review/final-review-service';
import { SUBPROCESS_TEST_TIMEOUT_MS } from '../_setup/subprocess-timeouts.js';
import {
  ARTIFACT_RELATIVE,
  RID,
  SESSION_ID,
  captureRunner,
  commitMore,
  makePlainProject,
  makeRepo,
  reviewJson,
  write,
  writeAuditGoal
} from './_pre-post-diff-helpers.js';

describe('producePrePostDiff — a computable baseline', () => {
  it(
    'writes the artifact with before/after counts, deltas, and the added/removed export names',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    () => {
      // FAILS BEFORE THE CHANGE: nothing in peaks-loop produced this file.
      const root = makeRepo({
        'src/a.ts': 'export const alpha = 1;\nexport const gamma = 2;\n',
        'tests/a.test.ts': "it('keep-one', () => {});\nit('keep-two', () => {});\n"
      });

      // The slice: one export removed, one added, one new test file with one case.
      write(root, 'src/a.ts', 'export const beta = 1;\nexport const gamma = 2;\n');
      write(root, 'tests/b.test.ts', "it('three', () => {});\n");

      const result = producePrePostDiff({
        projectRoot: root,
        sessionId: SESSION_ID,
        baseRef: 'HEAD'
      });

      expect(result.status).toBe('computed');
      if (result.status !== 'computed') return;

      expect(result.relativePath).toBe(ARTIFACT_RELATIVE);
      expect(existsSync(join(root, ...ARTIFACT_RELATIVE.split('/')))).toBe(true);

      const artifact = readFileSync(result.absolutePath, 'utf8');
      // Before/after counts AND the delta, for both surfaces.
      expect(artifact).toContain('Test files: before 1, after 2, delta +1');
      expect(artifact).toContain('Test cases: before 2, after 3, delta +1');
      expect(artifact).toContain('Top-level export statements: before 2, after 2, delta +0');
      expect(artifact).toContain('+ tests/b.test.ts');
      // The name sets, so a reviewer sees WHICH symbol moved, not just a count.
      expect(artifact).toContain('+ beta (src/a.ts)');
      expect(artifact).toContain('- alpha (src/a.ts)');
      expect(artifact).toMatch(/VERDICT: STRUCTURAL DRIFT DETECTED/);
      expect(artifact).toContain('alpha (src/a.ts)');
      // The honesty boundary is part of the artifact, not only of the code.
      expect(artifact).toContain('APPROXIMATE');
      expect(artifact).toContain('CANNOT detect a changed signature');
    }
  );

  it(
    'feeds the dimension a real pre-post-diff evidence item so it can actually pass',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      // FAILS BEFORE THE CHANGE: the dimension could not reach `pass`, so
      // `allPass` was false even with every artifact on disk and a 4/4 pass.
      const root = makeRepo({
        'src/a.ts': 'export const alpha = 1;\n',
        'tests/a.test.ts': "it('keep-one', () => {});\n"
      });
      writeAuditGoal(root);
      // The nine pre-existing sources, so every dimension has evidence on disk.
      const markers: Readonly<Record<string, string>> = {
        [`qa/test-reports/${RID}.md`]: 'MARKER-QA-TEST-REPORT 1 file / 1 test passed',
        [`qa/test-cases/${RID}.md`]: 'MARKER-QA-TEST-CASES AC1 -> tests/a.test.ts',
        [`qa/security-findings-${RID}.md`]: 'MARKER-QA-SECURITY 0 findings',
        [`qa/performance-findings-${RID}.md`]: 'MARKER-QA-PERFORMANCE no regression',
        'rd/code-review.md': 'MARKER-RD-CODE-REVIEW 0 blockers',
        'rd/security-review.md': 'MARKER-RD-SECURITY-REVIEW 0 findings',
        'rd/tech-doc.md': 'MARKER-RD-TECH-DOC no public API change',
        'rd/bug-analysis.md': 'MARKER-RD-BUG-ANALYSIS original repro',
        'prd/handoff.md': 'MARKER-PRD-HANDOFF scope + non-goals'
      };
      for (const [relativePath, content] of Object.entries(markers)) {
        write(root, `.peaks/_runtime/${SESSION_ID}/${relativePath}`, content);
      }
      // A real working-tree change, so the diff is not a trivial "no drift".
      write(root, 'src/a.ts', 'export const alpha = 1;\nexport const beta = 2;\n');

      const { runner, prompts } = captureRunner(reviewJson('pass'));
      const out = await prepareFinalReview(RID, {
        projectRoot: root,
        sessionId: SESSION_ID,
        llmRunner: runner,
        baseRef: 'HEAD'
      });

      const prompt = prompts[0] ?? '';
      expect(prompt).toContain('STATUS: COMPUTED');
      expect(prompt).toContain('final-review-pre-post-diff');
      expect(prompt).toContain('+ beta (src/a.ts)');

      const dimension = out.dimensions.find((d) => d.dimension === 'existing-functionality-intact');
      const diffEvidence = (dimension?.evidence ?? []).filter(
        (item) => item.kind === 'pre-post-diff'
      );
      expect(diffEvidence).toHaveLength(1);
      expect(diffEvidence[0]?.artifact).toBe(ARTIFACT_RELATIVE);
      expect(diffEvidence[0]?.description).toContain('test files 1 -> 1');
      // The whole point: with a real baseline behind it, the dimension is no
      // longer structurally barred from `pass`.
      expect(dimension?.verdict).toBe('pass');
      expect(out.allPass).toBe(true);
    }
  );
});

describe('producePrePostDiff — an uncomputable baseline', () => {
  it(
    'reports why, writes no artifact, and keeps the dimension inconclusive in a real git work tree',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    async () => {
      // FAILS BEFORE THE CHANGE in the assertion that matters: `rd/tech-doc.md`
      // is a FOUND source for this dimension, so the pre-change service had
      // nothing that could stop a model-supplied `pass` from surviving.
      const root = makeRepo({ 'src/a.ts': 'export const alpha = 1;\n' });
      writeAuditGoal(root);
      // The ONLY other source backing this dimension — deliberately present, so
      // the downgrade can only be attributed to the pre/post-diff gate.
      write(
        root,
        `.peaks/_runtime/${SESSION_ID}/rd/tech-doc.md`,
        'MARKER-RD-TECH-DOC design intent, not a regression assessment'
      );

      // A single-commit repo with no upstream: origin/HEAD, origin/main and HEAD~1
      // all fail to resolve.
      const probe = producePrePostDiff({ projectRoot: root, sessionId: SESSION_ID });
      expect(probe.status).toBe('unavailable');
      if (probe.status !== 'unavailable') return;
      expect(probe.reason).toContain('no usable base ref');
      // F7 — the dead end names the way out instead of leaving the operator with
      // a permanently unavailable dimension and no stated remedy.
      expect(probe.reason).toContain('--base');
      expect(probe.inGitWorkTree).toBe(true);
      expect(existsSync(join(root, ...ARTIFACT_RELATIVE.split('/')))).toBe(false);

      const { runner, prompts } = captureRunner(reviewJson('pass'));
      const out = await prepareFinalReview(RID, {
        projectRoot: root,
        sessionId: SESSION_ID,
        llmRunner: runner
      });

      const prompt = prompts[0] ?? '';
      expect(prompt).toContain('STATUS: UNAVAILABLE');
      expect(prompt).toContain('no usable base ref');
      expect(prompt).toContain('Do NOT report "pass"');

      const dimension = out.dimensions.find((d) => d.dimension === 'existing-functionality-intact');
      expect(dimension?.verdict).toBe('inconclusive');
      expect(dimension?.verdict).not.toBe('pass');
      expect(dimension?.summary).toContain('pre-post-diff-gate');
      expect(dimension?.summary).toContain('no usable base ref');
      // No fabricated evidence to make it look assessed.
      expect(
        (dimension?.evidence ?? []).filter((item) => item.kind === 'pre-post-diff')
      ).toHaveLength(0);
      expect(out.allPass).toBe(false);
      expect(out.needsAttention).toContain('existing-functionality-intact');
    }
  );

  it(
    'does not fabricate a diff for an unusable --base, and clears any stale artifact',
    () => {
      // FAILS BEFORE THE CHANGE: there was no `--base` handling and no artifact
      // lifecycle at all, so a stale file from an earlier run could be read as
      // this run's evidence.
      const root = makeRepo({ 'src/a.ts': 'export const alpha = 1;\n' });
      const stale = write(root, ARTIFACT_RELATIVE, 'VERDICT: NO STRUCTURAL DRIFT\n');

      const result = producePrePostDiff({
        projectRoot: root,
        sessionId: SESSION_ID,
        baseRef: 'no-such-ref-anywhere'
      });

      expect(result.status).toBe('unavailable');
      if (result.status !== 'unavailable') return;
      expect(result.reason).toContain('no-such-ref-anywhere');
      expect(result.reason).toContain('does not resolve to a commit');
      expect(existsSync(stale)).toBe(false);
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );

  it(
    'reports a non-git project as unavailable without pretending otherwise',
    () => {
      const root = makePlainProject('peaks-pre-post-diff-plain-');

      const result = producePrePostDiff({ projectRoot: root, sessionId: SESSION_ID });

      expect(result.status).toBe('unavailable');
      if (result.status !== 'unavailable') return;
      expect(result.inGitWorkTree).toBe(false);
      expect(result.reason).toContain('not inside a git work tree');
    },
    SUBPROCESS_TEST_TIMEOUT_MS
  );
});

describe('producePrePostDiff — no drift', () => {
  it(
    'says so explicitly instead of writing an empty file or a silent pass',
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS },
    () => {
      // FAILS BEFORE THE CHANGE: the file did not exist.
      const root = makeRepo({
        'src/a.ts': 'export const alpha = 1;\nexport const gamma = 2;\n',
        'tests/a.test.ts': "it('keep-one', () => {});\n"
      });
      // A second commit that changes nothing structural, so the base is a real
      // ANCESTOR (a real range to compare) rather than `HEAD` — the latter being
      // the empty-range case, which is reported as unavailable (F8 below).
      const base = commitMore(root, { 'README.md': '# fixture\n' });

      const result = producePrePostDiff({
        projectRoot: root,
        sessionId: SESSION_ID,
        baseRef: base
      });

      expect(result.status).toBe('computed');
      if (result.status !== 'computed') return;
      const artifact = readFileSync(result.absolutePath, 'utf8');
      expect(artifact).toContain('VERDICT: NO STRUCTURAL DRIFT');
      expect(artifact).toContain('Test files: before 1, after 1, delta +0');
      expect(artifact).toContain('Test cases: before 1, after 1, delta +0');
      expect(artifact).toContain('Top-level export statements: before 2, after 2, delta +0');
      expect(artifact).toContain('Added exports: none');
      expect(artifact).toContain('Removed exports: none');
      // A "no drift" report has to be a report — not a zero-byte file that a
      // reader (or a model) can mistake for "nothing was checked".
      expect(artifact.length).toBeGreaterThan(500);
      expect(result.summary).toContain('No structural removal detected');
    }
  );
});
