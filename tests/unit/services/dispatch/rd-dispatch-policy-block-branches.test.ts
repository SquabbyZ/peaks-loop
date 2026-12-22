// tests/unit/services/dispatch/rd-dispatch-policy-block-branches.test.ts
//
// Edge branches of the fail-soft rd dispatch policy loader: benchmark selection,
// role-row fallbacks, malformed artifacts, blocked-artifact formatting and the
// UTF-8 byte cap.
//
// Dimensions:
//   - behavior:    block contents, hashes, truncation and role gating
//   - render:      exact feedback text and top-blocked lines
//   - integration: reads/writes temp policy and benchmark files
//   - a11y:        OMITTED — machine markdown, no exit code or prompt surface

import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  RD_DISPATCH_POLICY_MAX_BYTES,
  loadRdDispatchPolicy,
  loadRdDispatchPolicyForRole,
  selectedBenchmarkPath
} from '../../../../src/services/dispatch/rd-dispatch-policy-block.js';

declareDimensions(
  'tests/unit/services/dispatch/rd-dispatch-policy-block-branches.test.ts',
  ['behavior', 'render', 'integration'],
  [{ dim: 'a11y', reason: 'output is machine markdown with no exit code or prompt surface' }]
);

const POLICY = '## RD dispatch policy\n\nRequired artifacts before handoff.\n';
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-rd-policy-branches-'));
  roots.push(root);
  return root;
}

function writePolicy(root: string, text: string): void {
  mkdirSync(join(root, '.peaks', 'policy'), { recursive: true });
  writeFileSync(join(root, '.peaks', 'policy', 'rd-dispatch.md'), text, 'utf8');
}

function benchmarkDir(root: string): string {
  return join(root, '.peaks', 'observability', 'benchmarks');
}

function writeBenchmark(root: string, name: string, body: unknown): string {
  mkdirSync(benchmarkDir(root), { recursive: true });
  const path = join(benchmarkDir(root), name);
  writeFileSync(path, typeof body === 'string' ? body : JSON.stringify(body), 'utf8');
  return path;
}

function digest(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

describe('Scenario: behavior — selectedBenchmarkPath picks the greatest JSON name', () => {
  it('when the directory is absent, empty or lacks JSON files, should return null', () => {
    // given: a missing directory, an empty directory and a directory with only non-JSON files
    // when: selectedBenchmarkPath runs on each
    // then: every case returns null
    const root = makeRoot();
    const empty = join(root, 'empty');
    mkdirSync(empty, { recursive: true });
    mkdirSync(benchmarkDir(root), { recursive: true });
    writeFileSync(join(benchmarkDir(root), 'a.txt'), 'x', 'utf8');
    writeFileSync(join(benchmarkDir(root), 'b.JSON'), 'x', 'utf8');
    expect(selectedBenchmarkPath(join(root, 'missing'))).toBeNull();
    expect(selectedBenchmarkPath(empty)).toBeNull();
    expect(selectedBenchmarkPath(benchmarkDir(root))).toBeNull();
  });

  it('when several JSON artifacts exist, should pick the greatest filename regardless of creation order', () => {
    // given: three JSON artifacts written out of sorted order
    // when: selectedBenchmarkPath runs
    // then: the lexicographically greatest name wins
    const root = makeRoot();
    const dir = join(root, 'bench');
    mkdirSync(dir, { recursive: true });
    for (const name of ['middle.json', 'zeta.json', 'alpha.json']) {
      writeFileSync(join(dir, name), '{}', 'utf8');
    }
    expect(selectedBenchmarkPath(dir)).toBe(join(dir, 'zeta.json'));
  });
});

describe('Scenario: behavior — role rows come from roles or baseline.roles', () => {
  it('when a direct roles list holds the rd row after non-rd rows, should read its values', () => {
    // given: a first-pass artifact whose rd row follows a malformed row and a qa row
    // when: the block is loaded
    // then: the measured line reports the rate and blocked count
    const root = makeRoot();
    writePolicy(root, POLICY);
    writeBenchmark(root, 'first-pass.json', {
      roles: [
        'not-a-row',
        { role: 'qa', firstPassRate: 0.9 },
        { role: 'rd', firstPassRate: 0.5, blocked: 0 }
      ]
    });
    const loaded = loadRdDispatchPolicy(root);
    expect(loaded?.block).toContain('rd first-pass 50.0%; 0 blocked.');
  });

  it('when the artifact has no usable rd row, should omit the feedback line', () => {
    // given: artifacts with no roles, a non-record baseline, a non-array roles, a qa-only row, and null JSON
    // when: each block is loaded
    // then: none fabricates a measured line
    const bodies: unknown[] = [
      {},
      { roles: 'not-an-array', baseline: 'not-an-object' },
      { baseline: { roles: 'not-an-array' } },
      { roles: [{ role: 'qa', firstPassRate: 0.8 }] },
      'null',
      '42'
    ];
    for (const body of bodies) {
      const root = makeRoot();
      writePolicy(root, POLICY);
      writeBenchmark(root, 'bench.json', body);
      const loaded = loadRdDispatchPolicy(root);
      expect(loaded?.block).not.toContain('Measured feedback');
    }
  });

  it('when a benchmark artifact is unreadable, empty or malformed, should omit the feedback line', () => {
    // given: an empty file, a directory named like an artifact, and invalid JSON
    // when: each block is loaded
    // then: the contract survives and the measured line is absent
    const emptyRoot = makeRoot();
    writePolicy(emptyRoot, POLICY);
    writeBenchmark(emptyRoot, 'empty.json', '');
    expect(loadRdDispatchPolicy(emptyRoot)?.block).not.toContain('Measured feedback');

    const dirRoot = makeRoot();
    writePolicy(dirRoot, POLICY);
    mkdirSync(join(benchmarkDir(dirRoot), 'z.json'), { recursive: true });
    expect(loadRdDispatchPolicy(dirRoot)?.block).not.toContain('Measured feedback');

    const badRoot = makeRoot();
    writePolicy(badRoot, POLICY);
    writeBenchmark(badRoot, 'broken.json', '{ not json');
    expect(loadRdDispatchPolicy(badRoot)?.block).not.toContain('Measured feedback');
  });
});

describe('Scenario: render — blocked artifact formatting and sorting', () => {
  it('when blocked artifacts tie on count, should sort by path in both input orders', () => {
    // given: two rows with equal counts supplied in ascending and descending path order
    // when: each block is loaded
    // then: the top-blocked line always orders a.md before z.md
    for (const ordered of [
      [
        { path: 'a.md', count: 1 },
        { path: 'z.md', count: 1 }
      ],
      [
        { path: 'z.md', count: 1 },
        { path: 'a.md', count: 1 }
      ]
    ]) {
      const root = makeRoot();
      writePolicy(root, POLICY);
      writeBenchmark(root, 'bench.json', {
        roles: [{ role: 'rd', firstPassRate: 0.5, blocked: 2, blockedArtifacts: ordered }]
      });
      const loaded = loadRdDispatchPolicy(root);
      expect(loaded?.block).toContain('Top blocked artifacts: `a.md` ×1; `z.md` ×1.');
    }
  });

  it('when blocked artifacts have duplicate paths, should keep both rows', () => {
    // given: two identical blocked-artifact rows
    // when: the block is loaded
    // then: both formatted rows appear in the top-blocked line
    const root = makeRoot();
    writePolicy(root, POLICY);
    writeBenchmark(root, 'bench.json', {
      roles: [
        {
          role: 'rd',
          firstPassRate: 0.5,
          blocked: 2,
          blockedArtifacts: [
            { path: 'same.md', count: 1 },
            { path: 'same.md', count: 1 }
          ]
        }
      ]
    });
    const loaded = loadRdDispatchPolicy(root);
    expect(loaded?.block).toContain('Top blocked artifacts: `same.md` ×1; `same.md` ×1.');
  });

  it('when blocked artifacts carry malformed rows and owners, should filter and format each row', () => {
    // given: one owned row, a string count with a non-string owner, an empty owner and invalid entries
    // when: the block is loaded
    // then: invalid entries are dropped and only the top three formatted rows remain
    const rows = [
      { path: 'a.md', count: 2, ownerSkill: 'owner-a' },
      { path: 'b.md', count: '2', ownerSkill: 7 },
      { path: 'c.md', count: 0, ownerSkill: '' },
      { path: '', count: 9 },
      { count: 9 },
      'not-an-object',
      null
    ];
    const root = makeRoot();
    writePolicy(root, POLICY);
    writeBenchmark(root, 'bench.json', {
      roles: [{ role: 'rd', firstPassRate: 0.5, blocked: 0, blockedArtifacts: rows }]
    });
    const loaded = loadRdDispatchPolicy(root);
    expect(loaded?.block).toContain('Top blocked artifacts: `a.md` (owner-a) ×2; `b.md`; `c.md`.');
  });

  it('when blockedArtifacts is absent or not an array, should omit the top line', () => {
    // given: artifacts with no blockedArtifacts and with a non-array blockedArtifacts
    // when: each block is loaded
    // then: no top-blocked line is printed
    for (const blockedArtifacts of [undefined, 'nope']) {
      const root = makeRoot();
      writePolicy(root, POLICY);
      writeBenchmark(root, 'bench.json', {
        roles: [{ role: 'rd', firstPassRate: 0.5, blocked: 1, blockedArtifacts }]
      });
      const loaded = loadRdDispatchPolicy(root);
      expect(loaded?.block).not.toContain('Top blocked artifacts');
    }
  });
});

describe('Scenario: behavior — rate and blocked validation', () => {
  it('when blocked is absent or null, should print the rate alone', () => {
    // given: two rows with a valid rate and blocked omitted or null
    // when: each block is loaded
    // then: the feedback line carries no blocked count
    for (const row of [
      { role: 'rd', firstPassRate: 0.5 },
      { role: 'rd', firstPassRate: 0.5, blocked: null }
    ]) {
      const root = makeRoot();
      writePolicy(root, POLICY);
      writeBenchmark(root, 'bench.json', { roles: [row] });
      const loaded = loadRdDispatchPolicy(root);
      expect(loaded?.block).toContain(
        '## Measured feedback (frozen benchmark)\nrd first-pass 50.0%.'
      );
      expect(loaded?.block).not.toContain('blocked');
    }
  });

  it('when a rate is at the boundaries, should format 0% and 100%', () => {
    // given: rates of 0 and 1
    // when: each block is loaded
    // then: the displayed percentages are 0.0% and 100.0%
    for (const [rate, text] of [
      [0, '0.0%'],
      [1, '100.0%']
    ] as const) {
      const root = makeRoot();
      writePolicy(root, POLICY);
      writeBenchmark(root, 'bench.json', { roles: [{ role: 'rd', firstPassRate: rate }] });
      expect(loadRdDispatchPolicy(root)?.block).toContain(`first-pass ${text}`);
    }
  });

  it('when the rate or blocked value is malformed, should omit the measured line', () => {
    // given: a string rate, a negative rate, a fractional blocked count and a negative blocked count
    // when: each block is loaded
    // then: the line is omitted rather than printing a malformed number
    const rows: Array<Record<string, unknown>> = [
      { role: 'rd', firstPassRate: '0.5' },
      { role: 'rd', firstPassRate: -0.1 },
      { role: 'rd', firstPassRate: 0.5, blocked: 1.5 },
      { role: 'rd', firstPassRate: 0.5, blocked: -2 }
    ];
    for (const row of rows) {
      const root = makeRoot();
      writePolicy(root, POLICY);
      writeBenchmark(root, 'bench.json', { roles: [row] });
      expect(loadRdDispatchPolicy(root)?.block).not.toContain('Measured feedback');
    }
  });
});

describe('Scenario: integration — policy file degradation and byte cap', () => {
  it('when the policy file is missing, empty, whitespace or a directory, should return null', () => {
    // given: four project roots with each unusable policy file shape
    // when: the block is loaded from each
    // then: every shape returns null
    const missing = makeRoot();
    expect(loadRdDispatchPolicy(missing)).toBeNull();

    const empty = makeRoot();
    writePolicy(empty, '');
    expect(loadRdDispatchPolicy(empty)).toBeNull();

    const blank = makeRoot();
    writePolicy(blank, '   \n\t\n');
    expect(loadRdDispatchPolicy(blank)).toBeNull();

    const directory = makeRoot();
    mkdirSync(join(directory, '.peaks', 'policy', 'rd-dispatch.md'), { recursive: true });
    expect(loadRdDispatchPolicy(directory)).toBeNull();
  });

  it('when the policy has trailing whitespace and a suffix, should trim the body and keep the suffix', () => {
    // given: a padded policy body and a valid benchmark row
    // when: the block is loaded
    // then: the trailing whitespace is dropped before the feedback separator
    const root = makeRoot();
    const padded = '  contract body  \n\n';
    writePolicy(root, padded);
    writeBenchmark(root, 'bench.json', {
      roles: [{ role: 'rd', firstPassRate: 0.5, blocked: 2 }]
    });
    const loaded = loadRdDispatchPolicy(root);
    expect(loaded?.block.startsWith('  contract body\n\n## Measured feedback')).toBe(true);
    expect(loaded?.policyVersion).toBe(digest(padded));
    expect(loaded?.blockHash).toBe(digest(loaded?.block ?? ''));
  });

  it('when the policy exceeds the cap in multibyte characters, should truncate on a code-point boundary', () => {
    // given: a policy of 1000 three-byte characters
    // when: the block is loaded
    // then: it never exceeds the cap and contains no replacement character
    const root = makeRoot();
    const policy = '你'.repeat(1000);
    writePolicy(root, policy);
    const loaded = loadRdDispatchPolicy(root);
    const block = loaded?.block ?? '';
    expect(Buffer.byteLength(block, 'utf8')).toBeLessThanOrEqual(RD_DISPATCH_POLICY_MAX_BYTES);
    expect(block).not.toContain('\uFFFD');
    expect(block).toBe('你'.repeat(682));
    expect(loaded?.policyVersion).toBe(digest(policy));
  });

  it('when a feedback suffix leaves partial body budget, should cap the whole block within budget', () => {
    // given: a policy near the cap plus a measured feedback line
    // when: the block is loaded
    // then: the body shrinks to make room and the whole block stays within the cap
    const root = makeRoot();
    writePolicy(root, `POLICY ${'p'.repeat(1900)}`);
    writeBenchmark(root, 'bench.json', {
      roles: [{ role: 'rd', firstPassRate: 0.5, blocked: 2 }]
    });
    const loaded = loadRdDispatchPolicy(root);
    const block = loaded?.block ?? '';
    expect(block).toContain('## Measured feedback');
    expect(Buffer.byteLength(block, 'utf8')).toBeLessThanOrEqual(RD_DISPATCH_POLICY_MAX_BYTES);
    expect(block.indexOf('## Measured')).toBeGreaterThan(0);
  });

  it('when the role is not rd, should return null even with a valid policy', () => {
    // given: a project with a valid policy file
    // when: the policy is requested for three non-rd roles
    // then: each returns null
    const root = makeRoot();
    writePolicy(root, POLICY);
    expect(loadRdDispatchPolicyForRole(root, 'qa')).toBeNull();
    expect(loadRdDispatchPolicyForRole(root, 'RD')).toBeNull();
    expect(loadRdDispatchPolicyForRole(root, '')).toBeNull();
    expect(loadRdDispatchPolicyForRole(root, 'rd')).not.toBeNull();
  });
});
