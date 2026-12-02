// tests/unit/dispatch/rd-dispatch-policy-block.test.ts
//
// The rd dispatch policy block: the tracked handoff contract plus a measured
// feedback line read from the latest frozen benchmark. The loader is fail-soft,
// deterministic, and never fabricates a measured number.
//
// Dimensions covered:
//   - behavior: block contents, measured line rules, determinism
//   - integration: reads the policy file and benchmark artifacts from disk
// Dimensions omitted:
//   - render: the loader returns a string, no separate render surface
//   - a11y: no human-visible exit code or structured error surface

import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../_setup/4dim-template.js';
import {
  readRecord,
  writeInitialDispatchRecord
} from '~/src/services/dispatch/dispatch-record-writer';
import {
  RD_DISPATCH_POLICY_MAX_BYTES,
  loadRdDispatchPolicy,
  loadRdDispatchPolicyForRole
} from '~/src/services/dispatch/rd-dispatch-policy-block';

declareDimensions(
  'tests/unit/dispatch/rd-dispatch-policy-block.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'the loader returns a string, no separate render surface' },
    { dim: 'a11y', reason: 'no human-visible exit code or structured error surface' }
  ]
);

const POLICY_SENTINEL = '## RD dispatch policy\n\nRequired artifacts before handoff.\n';
const roots: string[] = [];

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-rd-policy-'));
  roots.push(root);
  return root;
}

function writePolicy(root: string, text: string): void {
  mkdirSync(join(root, '.peaks', 'policy'), { recursive: true });
  writeFileSync(join(root, '.peaks', 'policy', 'rd-dispatch.md'), text, 'utf8');
}

function writeBenchmark(root: string, id: string, body: unknown): string {
  const dir = join(root, '.peaks', 'observability', 'benchmarks');
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${id}.json`);
  writeFileSync(path, typeof body === 'string' ? body : JSON.stringify(body), 'utf8');
  return path;
}

const BENCHMARK_BODY = {
  benchmarkId: 'rd-first-pass-full',
  baseline: {
    roles: [
      { role: 'qa', keys: 83, firstPass: 81, blocked: 2, firstPassRate: 0.9759 },
      { role: 'rd', keys: 49, firstPass: 34, blocked: 15, firstPassRate: 0.6939 }
    ]
  }
};

const FIRST_PASS_BODY = {
  roles: [
    {
      role: 'rd',
      keys: 49,
      firstPass: 34,
      blocked: 15,
      firstPassRate: 0.6939,
      blockedArtifacts: [
        { path: 'audit/security-rid-1.md', ownerSkill: 'peaks-security-audit', count: 5 },
        { path: 'qa/test-cases/rid-1.md', ownerSkill: 'qa-test-cases-writer', count: 3 },
        { path: 'rd/karpathy-review-rid-1.md', ownerSkill: 'karpathy-reviewer', count: 2 },
        { path: 'prd/handoff-rid-1.md', ownerSkill: 'peaks-prd', count: 1 }
      ]
    }
  ]
};

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function digest(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

const OVER_CAP_MTIME = new Date('2030-01-01T00:00:00.000Z');

describe('Scenario: behavior — the measured feedback line', () => {
  it('when the benchmark carries an rd row, should state the rate and blocked count', () => {
    // given: a policy file and a benchmark artifact with the rd role row
    // when: the block is loaded
    // then: the contract and the measured numbers are both present
    const root = makeRoot();
    writePolicy(root, POLICY_SENTINEL);
    writeBenchmark(root, 'rd-first-pass-full', BENCHMARK_BODY);
    const loaded = loadRdDispatchPolicy(root);
    expect(loaded).not.toBeNull();
    expect(loaded?.block).toContain('Required artifacts before handoff.');
    expect(loaded?.block).toContain('first-pass 69.4%');
    expect(loaded?.block).toContain('15 blocked');
  });

  it('when the first-pass artifact carries blocked artifacts, should name the top three owners', () => {
    // given: a first-pass artifact whose rd row carries four blocked artifacts
    // when: the block is loaded
    // then: the three most frequent artifacts are named with their owners
    const root = makeRoot();
    writePolicy(root, POLICY_SENTINEL);
    writeBenchmark(root, 'first-pass', FIRST_PASS_BODY);
    const loaded = loadRdDispatchPolicy(root);
    expect(loaded?.block).toContain('`audit/security-rid-1.md` (peaks-security-audit) ×5');
    expect(loaded?.block).toContain('`qa/test-cases/rid-1.md` (qa-test-cases-writer) ×3');
    expect(loaded?.block).toContain('`rd/karpathy-review-rid-1.md` (karpathy-reviewer) ×2');
    expect(loaded?.block).not.toContain('prd/handoff-rid-1.md');
  });

  it('when the benchmark artifact is malformed, should omit the measured line', () => {
    // given: a policy file and a truncated benchmark artifact
    // when: the block is loaded
    // then: the contract survives and no number is fabricated
    const root = makeRoot();
    writePolicy(root, POLICY_SENTINEL);
    writeBenchmark(root, 'broken', '{ not json');
    const loaded = loadRdDispatchPolicy(root);
    expect(loaded?.block).toContain('Required artifacts before handoff.');
    expect(loaded?.block).not.toContain('Measured feedback');
    expect(loaded?.block).not.toContain('%');
  });

  it('when the benchmark artifact has no usable rd rate, should omit the measured line', () => {
    // given: an artifact whose rd row has no numeric firstPassRate
    // when: the block is loaded
    // then: the line is omitted rather than inventing a rate
    const root = makeRoot();
    writePolicy(root, POLICY_SENTINEL);
    writeBenchmark(root, 'short', {
      baseline: { roles: [{ role: 'rd', keys: 2, blocked: 7 }] }
    });
    const loaded = loadRdDispatchPolicy(root);
    expect(loaded?.block).not.toContain('Measured feedback');
    expect(loaded?.block).not.toContain('7 blocked');
  });

  it('when the rd rate is outside 0..1, should omit the measured line', () => {
    // given: artifacts whose rd rate is outside the 0..1 ratio
    // when: each block is loaded
    // then: no out-of-range percentage is printed
    for (const rate of [2, -1]) {
      const root = makeRoot();
      writePolicy(root, POLICY_SENTINEL);
      writeBenchmark(root, 'bad-rate', {
        roles: [{ role: 'rd', firstPassRate: rate, blocked: 1 }]
      });
      const loaded = loadRdDispatchPolicy(root);
      expect(loaded?.block).not.toContain('Measured feedback');
    }
  });

  it('when the rd blocked count is malformed, should omit the measured line', () => {
    // given: artifacts whose rd row carries a valid rate and an invalid blocked count
    // when: each block is loaded
    // then: the line is omitted rather than printing the malformed value
    for (const blocked of [-1, 1.5, '7']) {
      const root = makeRoot();
      writePolicy(root, POLICY_SENTINEL);
      writeBenchmark(root, 'bad-blocked', {
        roles: [{ role: 'rd', firstPassRate: 0.5, blocked }]
      });
      const loaded = loadRdDispatchPolicy(root);
      expect(loaded?.block).not.toContain('Measured feedback');
    }
  });

  it('when two benchmark artifacts exist, should select the greatest name regardless of mtime', () => {
    // given: two artifacts whose mtimes disagree with their name order
    // when: the block is loaded without a named benchmark
    // then: the greatest name supplies the measured line
    const root = makeRoot();
    writePolicy(root, POLICY_SENTINEL);
    const alpha = writeBenchmark(root, 'alpha', {
      roles: [{ role: 'rd', firstPassRate: 0.5, blocked: 1 }]
    });
    writeBenchmark(root, 'zeta', {
      roles: [{ role: 'rd', firstPassRate: 0.9, blocked: 0 }]
    });
    utimesSync(alpha, OVER_CAP_MTIME, OVER_CAP_MTIME);
    const loaded = loadRdDispatchPolicy(root);
    expect(loaded?.block).toContain('first-pass 90.0%');
    expect(loaded?.block).not.toContain('first-pass 50.0%');
  });

  it('when loaded twice from the same inputs, should be byte-identical', () => {
    // given: a fixed policy file and benchmark artifact
    // when: the block is loaded twice
    // then: both the block and its hashes are identical
    const root = makeRoot();
    writePolicy(root, POLICY_SENTINEL);
    writeBenchmark(root, 'rd-first-pass-full', BENCHMARK_BODY);
    const first = loadRdDispatchPolicy(root);
    const second = loadRdDispatchPolicy(root);
    expect(second).toEqual(first);
    expect(second?.blockHash).toBe(first?.blockHash);
  });

  it('when the policy file is present, should report the file sha256 as the policy version', () => {
    // given: a policy file with known contents
    // when: the block is loaded
    // then: policyVersion and blockHash are the sha256 of their own inputs
    const root = makeRoot();
    writePolicy(root, POLICY_SENTINEL);
    const loaded = loadRdDispatchPolicy(root);
    expect(loaded?.policyVersion).toBe(digest(POLICY_SENTINEL));
    expect(loaded?.blockHash).toBe(digest(loaded?.block ?? ''));
  });

  it('when the role is not rd, should return no policy load', () => {
    // given: a project with a valid policy file
    // when: the policy is selected for the qa role
    // then: qa gets no block while rd does
    const root = makeRoot();
    writePolicy(root, POLICY_SENTINEL);
    const qa = loadRdDispatchPolicyForRole(root, 'qa');
    expect(qa).toBeNull();
    expect(loadRdDispatchPolicyForRole(root, 'rd')).not.toBeNull();
  });
});

describe('Scenario: integration — filesystem degradation', () => {
  it('when the policy file is missing, should return null and not block dispatch', () => {
    // given: a project root with no policy file
    // when: the block is loaded
    // then: it degrades to null
    const root = makeRoot();
    const loaded = loadRdDispatchPolicy(root);
    expect(loaded).toBeNull();
  });

  it('when the policy file exceeds the size cap, should cap the assembled block', () => {
    // given: a policy file four times the cap
    // when: the block is loaded
    // then: the block stays within the byte cap
    const root = makeRoot();
    writePolicy(root, `${POLICY_SENTINEL}${'x'.repeat(RD_DISPATCH_POLICY_MAX_BYTES * 4)}`);
    const loaded = loadRdDispatchPolicy(root);
    expect(loaded).not.toBeNull();
    expect(Buffer.byteLength(loaded?.block ?? '', 'utf8')).toBeLessThanOrEqual(
      RD_DISPATCH_POLICY_MAX_BYTES
    );
  });

  it('when the feedback suffix alone exceeds the cap, should cap the assembled block', () => {
    // given: an rd row whose three blocked paths are far longer than the cap
    // when: the block is loaded
    // then: the assembled block, suffix included, stays within the byte cap
    const root = makeRoot();
    writePolicy(root, POLICY_SENTINEL);
    const blockedArtifacts = [3, 2, 1].map((count, index) => ({
      path: `artifact/${'x'.repeat(1500)}-${index}.md`,
      count
    }));
    writeBenchmark(root, 'big-suffix', {
      roles: [{ role: 'rd', firstPassRate: 0.5, blocked: 0, blockedArtifacts }]
    });
    const loaded = loadRdDispatchPolicy(root);
    expect(loaded?.block).toContain('Measured feedback');
    expect(Buffer.byteLength(loaded?.block ?? '', 'utf8')).toBeLessThanOrEqual(
      RD_DISPATCH_POLICY_MAX_BYTES
    );
  });

  it('when no benchmark directory exists, should still return the contract', () => {
    // given: a policy file and no `.peaks/observability/benchmarks` directory
    // when: the block is loaded
    // then: the contract is present and the measured line is absent
    const root = makeRoot();
    writePolicy(root, POLICY_SENTINEL);
    const loaded = loadRdDispatchPolicy(root);
    expect(loaded?.block).toContain('Required artifacts before handoff.');
    expect(loaded?.block).not.toContain('Measured feedback');
  });

  it('when the dispatch record carries policy metadata, should round-trip both hashes', () => {
    // given: a loaded policy and a dispatch record write carrying it
    // when: the initial record is written and read back
    // then: the version and block hash survive on the record
    const root = makeRoot();
    writePolicy(root, POLICY_SENTINEL);
    const loaded = loadRdDispatchPolicy(root);
    const { path } = writeInitialDispatchRecord({
      projectRoot: root,
      sessionId: '2026-12-02-session-test',
      requestId: 'rid-1',
      role: 'rd',
      prompt: 'p',
      toolCall: { name: 'Task', args: { prompt: 'p' } } as never,
      batchId: 'b1',
      rdPolicy: loaded
    });
    const record = readRecord(path);
    expect(record.rdPolicyVersion).toBe(loaded?.policyVersion);
    expect(record.rdPolicyBlockHash).toBe(loaded?.blockHash);
  });

  it('when a non-rd dispatch passes a null policy, should keep the record fields absent', () => {
    // given: a dispatch record write with a production null rd policy
    // when: the initial record is written and read back
    // then: the legacy record shape is unchanged
    const root = makeRoot();
    const { path } = writeInitialDispatchRecord({
      projectRoot: root,
      sessionId: '2026-12-02-session-test',
      requestId: 'rid-2',
      role: 'qa',
      prompt: 'p',
      toolCall: { name: 'Task', args: { prompt: 'p' } } as never,
      batchId: 'b1',
      rdPolicy: null
    });
    const record = readRecord(path);
    expect(record.rdPolicyVersion).toBeUndefined();
    expect(record.rdPolicyBlockHash).toBeUndefined();
  });
});
