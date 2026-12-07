// tests/integration/orchestration-commands-e2e.test.ts
//
// P2-B.3 orchestration e2e — the `peaks slice …` section.
//
// Split out of the single 930-line `orchestration-commands-e2e.test.ts` to
// bring every file in the suite under the 500-line raw cap for the root
// `tests/` tree. Its siblings are `orchestration-job-commands-e2e.test.ts` and
// `orchestration-memory-request-commands-e2e.test.ts`; the shared spawn helper,
// envelope type, tmp-project lifecycle and the session/request seams live in
// `_orchestration-commands-harness.ts`. No assertion was moved or removed by
// the split.

import { afterEach, describe, expect, test } from 'vitest';
import {
  FIXTURE_RID,
  cleanupProjects,
  makeProject,
  parseEnvelope,
  runCli
} from './_orchestration-commands-harness.js';

afterEach(cleanupProjects);

// ============================================================================
// peaks slice decompose / pick / plan / ls (P2-B.3 orchestration e2e)
// ============================================================================

describe('peaks slice decompose (P2-B.3 orchestration e2e)', () => {
  test('on a tmp project without a PRD body returns a structured SLICE_DECOMPOSE_FAILED envelope', () => {
    const project = makeProject('peaks-p2b3-slice-decompose-');
    const result = runCli(
      ['slice', 'decompose', FIXTURE_RID, '--project', project, '--granularity', 'auto', '--json'],
      project
    );
    // Structured error envelope is the contract — never a free-form crash.
    expect(result.stdout.length).toBeGreaterThan(0);
    const envelope = parseEnvelope(result);
    expect(envelope.command).toMatch(/^slice\.decompose/);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('SLICE_DECOMPOSE_FAILED');
    expect((envelope.data as { rid?: string }).rid).toBe(FIXTURE_RID);
  });
});

describe('peaks slice pick (P2-B.3 orchestration e2e)', () => {
  test('with no decomposition file present returns a structured SLICE_PICK_FAILED envelope', () => {
    const project = makeProject('peaks-p2b3-slice-pick-');
    const result = runCli(['slice', 'pick', FIXTURE_RID, '--project', project, '--json'], project);
    expect(result.stdout.length).toBeGreaterThan(0);
    const envelope = parseEnvelope(result);
    expect(envelope.command).toMatch(/^slice\.pick/);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('SLICE_PICK_FAILED');
    expect((envelope.data as { rid?: string }).rid).toBe(FIXTURE_RID);
  });
});

describe('peaks slice plan (P2-B.3 orchestration e2e)', () => {
  test('without a picked file returns a structured SLICE_PLAN_FAILED envelope (no apply path exercised)', () => {
    const project = makeProject('peaks-p2b3-slice-plan-');
    const result = runCli(['slice', 'plan', FIXTURE_RID, '--project', project, '--json'], project);
    expect(result.stdout.length).toBeGreaterThan(0);
    const envelope = parseEnvelope(result);
    expect(envelope.command).toMatch(/^slice\.plan/);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('SLICE_PLAN_FAILED');
    const data = envelope.data as { rid?: string; pickedPath?: string };
    expect(data.rid).toBe(FIXTURE_RID);
    expect(data.pickedPath ?? '').toContain('picked.json');
  });
});

describe('peaks slice ls (P2-B.3 orchestration e2e)', () => {
  test('on the real repo enumerates existing slice-decomposition artifacts', () => {
    const result = runCli(['slice', 'ls', '--json'], process.cwd());
    expect(result.code).toBe(0);
    const envelope = parseEnvelope(result);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('slice.ls');
    const data = envelope.data as { rids: ReadonlyArray<{ rid: string }> };
    expect(Array.isArray(data.rids)).toBe(true);
    expect(data.rids.length).toBeGreaterThan(0);
  });

  test('--rid substring filter narrows the result set', () => {
    const result = runCli(['slice', 'ls', '--rid', 'slice-decompose', '--json'], process.cwd());
    expect(result.code).toBe(0);
    const envelope = parseEnvelope(result);
    expect(envelope.ok).toBe(true);
    const data = envelope.data as { rids: ReadonlyArray<{ rid: string }> };
    expect(data.rids.length).toBeGreaterThan(0);
    for (const r of data.rids) {
      expect(r.rid.toLowerCase()).toContain('slice-decompose');
    }
  });

  test('--limit caps the result count', () => {
    const result = runCli(['slice', 'ls', '--limit', '2', '--json'], process.cwd());
    expect(result.code).toBe(0);
    const envelope = parseEnvelope(result);
    expect(envelope.ok).toBe(true);
    const data = envelope.data as { rids: ReadonlyArray<unknown> };
    expect(data.rids.length).toBeLessThanOrEqual(2);
  });
});

describe('peaks slice cleanup (P2-B.3 orchestration e2e)', () => {
  test('subcommand is NOT registered (drift pointer)', () => {
    const project = makeProject('peaks-p2b3-slice-cleanup-');
    const result = runCli(['slice', 'cleanup', '--project', project, '--json'], project);
    expect(result.code).not.toBe(0);
    const combined = result.stdout + result.stderr;
    expect(combined).toMatch(/unknown command.*cleanup/);
  });
});

describe('peaks slice review (P2-B.3 orchestration e2e)', () => {
  test('subcommand is NOT registered (drift pointer)', () => {
    const project = makeProject('peaks-p2b3-slice-review-');
    const result = runCli(['slice', 'review', '--project', project, '--json'], project);
    expect(result.code).not.toBe(0);
    const combined = result.stdout + result.stderr;
    expect(combined).toMatch(/unknown command.*review/);
  });
});
