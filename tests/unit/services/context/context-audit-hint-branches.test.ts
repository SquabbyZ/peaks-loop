// tests/unit/services/context/context-audit-hint-branches.test.ts
//
// Branch coverage for the Step 0.8 context-audit hint beyond the main suite:
// the default ratio probe (env-var path and probe throw), malformed ratio
// overrides, cache payload defaults and rejection arms, cache write failure
// fail-soft, and session-id sanitisation edges.
//
// Dimensions covered: behavior, integration, render.
// Omitted:
//   a11y — the hint line's wording is asserted; it has no exit code surface.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  buildContextAuditHint,
  contextHintCachePath,
  CONTEXT_HINT_CACHE_FILE_NAME,
  formatContextHintLine,
  type ContextHintCacheEntry
} from '../../../../src/services/context/context-audit-hint.js';
import type { ContextAuditResult } from '../../../../src/services/context/context-audit.js';

declareDimensions(
  'tests/unit/services/context/context-audit-hint-branches.test.ts',
  ['behavior', 'integration', 'render'],
  [
    {
      dim: 'a11y',
      reason: 'the single hint line is asserted as text and has no exit-code surface'
    }
  ]
);

const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-hint-branches-'));
  roots.push(root);
  return root;
}

function auditResult(overrides: Partial<ContextAuditResult> = {}): ContextAuditResult {
  return {
    available: true,
    reason: null,
    transcriptPath: '/tmp/transcript.jsonl',
    totalBytes: 1000,
    entryCount: 5,
    groupCount: 2,
    topN: 1,
    entries: [
      { tool: 'Bash', key: 'peaks memory reindex --json', bytes: 412, pctOfTotal: 41.2, count: 4 }
    ],
    ...overrides
  };
}

function cache(overrides: Partial<ContextHintCacheEntry> = {}): ContextHintCacheEntry {
  return {
    cachedAt: 1_000_000,
    available: true,
    ratio: 0.72,
    tool: 'Bash',
    key: 'peaks memory reindex --json',
    bytes: 412,
    pctOfTotal: 41.2,
    count: 4,
    ...overrides
  };
}

describe('(behavior) default ratio probe branches', () => {
  it('when the env var carries a high ratio, should probe it and emit a hint', () => {
    // given: a temp project and env selecting claude-code with a 0.75 usage percent
    // when: the hint is built without a probeRatio override
    // then: the probe feeds the threshold gate and one audit scan runs
    const root = makeRoot();
    const cachePath = join(root, 'cache.json');
    const runAudit = vi.fn((_input: unknown) => auditResult());

    const line = buildContextAuditHint({
      projectRoot: root,
      sessionId: 'sid-1',
      outerSessionId: null,
      env: { CLAUDE_CODE_ENTRYPOINT: 'cli', CLAUDE_CONTEXT_USAGE_PERCENT: '0.75' },
      nowMs: 2_000_000,
      cachePath,
      runAudit
    });

    expect(runAudit).toHaveBeenCalledTimes(1);
    expect(runAudit.mock.calls[0]?.[0]).toEqual({ outerSessionId: null, topN: 1 });
    expect(line).toContain('Context 75.0% used');
    expect(line).toContain('top consumer: Bash');
  });

  it('when the env var reports a low ratio, should return null without scanning', () => {
    // given: a temp project and env carrying a 0.20 usage percent
    // when: the hint is built
    // then: the below-threshold ratio produces no hint or scan
    const root = makeRoot();
    const runAudit = vi.fn(() => auditResult());

    const line = buildContextAuditHint({
      projectRoot: root,
      sessionId: 'sid-1',
      env: { CLAUDE_CODE_ENTRYPOINT: 'cli', CLAUDE_CONTEXT_USAGE_PERCENT: '0.2' },
      cachePath: join(root, 'cache.json'),
      runAudit
    });

    expect(line).toBeNull();
    expect(runAudit).not.toHaveBeenCalled();
  });

  it('when reading the default probe throws, should fail soft to null', () => {
    // given: an env whose property access throws during IDE detection
    // when: the hint is built with that env
    // then: the thrown probe error is swallowed into no hint
    const root = makeRoot();
    const throwingEnv = {};
    Object.defineProperty(throwingEnv, 'CLAUDE_CODE_ENTRYPOINT', {
      get() {
        throw new Error('env exploded');
      }
    });

    const line = buildContextAuditHint({
      projectRoot: root,
      sessionId: 'sid-1',
      env: throwingEnv as NodeJS.ProcessEnv,
      cachePath: join(root, 'cache.json'),
      probeRatio: undefined,
      runAudit: () => auditResult()
    });

    expect(line).toBeNull();
  });

  it('when probeRatio returns a non-finite or non-number value, should treat it as unknown', () => {
    // given: probe overrides returning Infinity, NaN and a string cast
    // when: each probe feeds the hint builder
    // then: every malformed ratio yields no hint and no scan
    const root = makeRoot();
    const runAudit = vi.fn(() => auditResult());
    const probes: Array<() => number | null> = [
      () => Number.POSITIVE_INFINITY,
      () => Number.NaN,
      () => '0.9' as unknown as number
    ];

    const lines = probes.map((probe) =>
      buildContextAuditHint({
        projectRoot: root,
        sessionId: 'sid-1',
        cachePath: join(root, 'cache.json'),
        probeRatio: probe,
        runAudit
      })
    );

    expect(lines).toEqual([null, null, null]);
    expect(runAudit).not.toHaveBeenCalled();
  });
});

describe('(behavior) cache payload parsing and fail-soft write', () => {
  it('when a fresh cache carries valid anchors but junk payload, should default fields and render', () => {
    // given: a fresh cache entry with string tool/key/number fields replaced by junk
    // when: the hint is built within the TTL window
    // then: non-finite payload fields default to zero without rescanning
    const root = makeRoot();
    const cachePath = join(root, 'cache.json');
    writeFileSync(
      cachePath,
      JSON.stringify({
        cachedAt: 1000,
        available: true,
        ratio: 'bad',
        tool: 'Bash',
        key: 'ls',
        bytes: 'bad',
        pctOfTotal: 'bad',
        count: 'bad'
      }),
      'utf8'
    );
    const runAudit = vi.fn(() => auditResult());

    const line = buildContextAuditHint({
      projectRoot: root,
      sessionId: 'sid-1',
      nowMs: 2000,
      cachePath,
      probeRatio: () => 0.8,
      runAudit
    });

    expect(runAudit).not.toHaveBeenCalled();
    expect(line).toContain('Context 0.0% used');
    expect(line).toContain('(0.0% of tool-result bytes, 0 calls)');
  });

  it('when cache anchors are invalid, should treat each as a miss and rescan', () => {
    // given: cache payloads with invalid cachedAt and invalid available values
    // when: each payload is presented as a fresh cache file
    // then: malformed cache metadata is ignored and the audit rescans
    const root = makeRoot();
    const bodies = [
      JSON.stringify({ cachedAt: 'soon', available: true, tool: 'Bash' }),
      JSON.stringify({ cachedAt: Number.POSITIVE_INFINITY, available: true, tool: 'Bash' }),
      JSON.stringify({ cachedAt: 1000, available: 'yes', tool: 'Bash' })
    ];

    for (const body of bodies) {
      const cachePath = join(root, `cache-${Math.random()}.json`);
      writeFileSync(cachePath, body, 'utf8');
      const runAudit = vi.fn(() => auditResult());
      buildContextAuditHint({
        projectRoot: root,
        sessionId: 'sid-1',
        nowMs: 1500,
        cachePath,
        probeRatio: () => 0.8,
        runAudit
      });

      expect(runAudit).toHaveBeenCalledTimes(1);
    }
  });

  it('when a fresh cache is unavailable or has no tool, should emit nothing without scanning', () => {
    // given: one fresh entry marked available=false and one with tool=null
    // when: each entry is served as a fresh cache
    // then: unavailable or unnamed consumers suppress the line and scan
    const root = makeRoot();
    const cases: Array<Partial<ContextHintCacheEntry>> = [{ available: false }, { tool: null }];

    for (const overrides of cases) {
      const cachePath = join(root, `cache-${Math.random()}.json`);
      writeFileSync(cachePath, JSON.stringify(cache(overrides)), 'utf8');
      const runAudit = vi.fn(() => auditResult());
      const line = buildContextAuditHint({
        projectRoot: root,
        sessionId: 'sid-1',
        nowMs: 1_000_000 + 1000,
        cachePath,
        probeRatio: () => 0.8,
        runAudit
      });

      expect(line).toBeNull();
      expect(runAudit).not.toHaveBeenCalled();
    }
  });

  it('when the cache path is a directory, should fail soft on read and write and still return the hint', () => {
    // given: a directory occupying the cache path so read and rename both fail
    // when: the hint is built against that unwritable path
    // then: the scan still runs and the current turn's hint is preserved
    const root = makeRoot();
    const cachePath = join(root, 'cache-dir');
    mkdirSync(cachePath, { recursive: true });
    const runAudit = vi.fn(() => auditResult());

    const line = buildContextAuditHint({
      projectRoot: root,
      sessionId: 'sid-1',
      nowMs: 2_000_000,
      cachePath,
      probeRatio: () => 0.8,
      runAudit
    });

    expect(runAudit).toHaveBeenCalledTimes(1);
    expect(line).toContain('top consumer: Bash');
  });

  it('when the cachePath lookup throws, should swallow the error and return null', () => {
    // given: a cachePath override absent and a null sessionId cast to string
    // when: the default cache path computation throws inside the hint builder
    // then: the fail-soft outer catch returns null
    const root = makeRoot();

    const line = buildContextAuditHint({
      projectRoot: root,
      sessionId: null as unknown as string,
      probeRatio: () => 0.8,
      runAudit: () => auditResult()
    });

    expect(line).toBeNull();
  });
});

describe('(render) cache path sanitisation and line wording', () => {
  it('when session ids need sanitising, should rewrite or fall back to unknown', () => {
    // given: session ids with traversal, slashes, dots only and a normal id
    // when: each cache path is computed
    // then: unsafe characters become underscores and an empty id becomes unknown
    const root = '/proj';

    const traversal = contextHintCachePath(root, '../evil');
    const slashed = contextHintCachePath(root, 'a/b c');
    const dots = contextHintCachePath(root, '...');
    const normal = contextHintCachePath(root, 'sid-1');

    expect(traversal).toContain(join('_runtime', '_evil', 'context'));
    expect(slashed).toContain(join('_runtime', 'a_b_c', 'context'));
    expect(dots).toContain(join('_runtime', 'unknown', 'context'));
    expect(normal).toContain(join('_runtime', 'sid-1', 'context', CONTEXT_HINT_CACHE_FILE_NAME));
  });

  it('when the cached entry has zero calls, should render plural calls in the hint line', () => {
    // given: a cache entry with count 0 and fractional percentages
    // when: the hint line is formatted
    // then: ratio and share round to one decimal and calls stays plural
    const entry = cache({ count: 0, ratio: 0.705, pctOfTotal: 12.34 });

    const line = formatContextHintLine(entry);

    expect(line).toContain('Context 70.5% used');
    expect(line).toContain('12.3% of tool-result bytes, 0 calls');
    expect(line).toContain('peaks code context-audit');
  });
});
