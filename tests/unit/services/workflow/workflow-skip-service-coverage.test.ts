// tests/unit/services/workflow/workflow-skip-service-coverage.test.ts
//
// Workflow skip service: argument preflight, caller-kind authorization, the
// RD-artifact slice-type lookup (found, missing, throwing), the type allowlist
// and the one-time rule. Persistence/dry-run/provenance live in the sibling
// apply-coverage file.
//
// Dimensions covered: behavior, a11y (human-readable refusal reasons).
// Omitted: render — results are structured verdicts with no formatted output;
// integration: no filesystem state is written by the classifier arms.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  showRequestArtifact: vi.fn(),
  execFileSync: vi.fn(),
  userInfo: vi.fn()
}));

vi.mock('node:child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:child_process')>()),
  execFileSync: mocks.execFileSync
}));

vi.mock('node:os', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:os')>()),
  userInfo: mocks.userInfo
}));

vi.mock('../../../../src/services/artifacts/request-artifact-service.js', () => ({
  showRequestArtifact: mocks.showRequestArtifact
}));

import { declareDimensions } from '../../_setup/4dim-template.js';
import type { RequestType } from '../../../../src/services/artifacts/artifact-prerequisites.js';
import {
  _internal,
  canSkipSlice,
  detectCallerKind,
  parseGatesList
} from '../../../../src/services/workflow/workflow-skip-service.js';
import type { WorkflowSkipState } from '../../../../src/services/workflow/workflow-state-store.js';

declareDimensions(
  'tests/unit/services/workflow/workflow-skip-service-coverage.test.ts',
  ['behavior', 'a11y'],
  [
    {
      dim: 'render',
      reason: 'results are structured verdicts with no formatted output surface'
    },
    {
      dim: 'integration',
      reason: 'classifier arms use mocked/missing artifacts and write no filesystem state'
    }
  ]
);

const SESSION_ID = 'sid-skip-coverage';
const roots: string[] = [];

beforeEach(() => {
  mocks.showRequestArtifact.mockReset();
  mocks.execFileSync.mockReset().mockReturnValue('Test Author\n');
  mocks.userInfo.mockReset().mockReturnValue({ username: 'fallback-user' });
});

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-skip-cov-'));
  roots.push(root);
  return root;
}

function respondWithType(requestType: RequestType): void {
  mocks.showRequestArtifact.mockResolvedValue({ requestType });
}

function baseArgs(rid: string): {
  rid: string;
  gatesRaw: string;
  reason: string;
  dryRun?: boolean;
  iHaveReviewed?: boolean;
  callerKind?: 'human' | 'llm' | 'script';
} {
  return { rid, gatesRaw: 'QA', reason: 'documentation-only change' };
}

function stateWith(gates: string[]): WorkflowSkipState {
  return {
    rid: 'rid',
    skippedGates: gates,
    skipReason: 'existing reason',
    skipAppliedAt: '2026-01-01T00:00:00.000Z',
    skipAppliedBy: 'someone',
    callerKind: 'human'
  };
}

describe('behavior — pure helper exports', () => {
  it('when caller ids are detected, should map script ids to script and others to llm/human', () => {
    // given: absent, empty, script-listed and arbitrary caller ids
    // when: detectCallerKind runs on each
    // then: human, script and llm are returned accordingly
    expect(detectCallerKind(undefined)).toBe('human');
    expect(detectCallerKind('')).toBe('human');
    expect(detectCallerKind('ci')).toBe('script');
    expect(detectCallerKind('postinstall')).toBe('script');
    expect(detectCallerKind('cron')).toBe('script');
    expect(detectCallerKind('claude-code')).toBe('llm');
  });

  it('when gate lists are parsed, should trim and drop empty entries', () => {
    // given: comma-separated gate strings with blanks and spaces
    // when: parseGatesList runs
    // then: only trimmed non-empty names survive
    expect(parseGatesList('QA, slice-check , ,')).toEqual(['QA', 'slice-check']);
    expect(parseGatesList('')).toEqual([]);
    expect(parseGatesList(' , ')).toEqual([]);
  });

  it('when sameStringSet compares arrays, should ignore order but respect members and length', () => {
    // given: equal, reordered, longer and different gate lists
    // when: the internal sameStringSet helper runs
    // then: order-only differences match while length/member differences do not
    expect(_internal.sameStringSet(['QA', 'slice'], ['slice', 'QA'])).toBe(true);
    expect(_internal.sameStringSet(['QA'], ['QA', 'slice'])).toBe(false);
    expect(_internal.sameStringSet(['QA', 'slice'], ['QA', 'other'])).toBe(false);
  });
});

describe('behavior — preflight validation and rule 3 authorization', () => {
  it('when the reason is blank or carries a control character, should refuse', async () => {
    // given: a reason that is empty, whitespace, or multi-line
    // when: canSkipSlice runs
    // then: each is refused with the single-line reason message before any read
    for (const reason of ['', '   ', 'line one\nline two']) {
      const verdict = await canSkipSlice(
        makeRoot(),
        SESSION_ID,
        { rid: 'rid-preflight', gatesRaw: 'QA', reason },
        null
      );
      expect(verdict.allowed).toBe(false);
      if (verdict.allowed) return;
      expect(verdict.reason).toContain('single-line --reason');
    }
    expect(mocks.showRequestArtifact).not.toHaveBeenCalled();
  });

  it('when the gates list is empty or contains a control character, should refuse', async () => {
    // given: gatesRaw values that parse to nothing or contain a newline
    // when: canSkipSlice runs
    // then: each is refused with the gate-list message
    for (const gatesRaw of ['', ' , ', 'QA\nX']) {
      const verdict = await canSkipSlice(
        makeRoot(),
        SESSION_ID,
        { rid: 'rid-preflight', gatesRaw, reason: 'valid reason' },
        null
      );
      expect(verdict.allowed).toBe(false);
      if (verdict.allowed) return;
      expect(verdict.reason).toContain('--gates must list at least one');
    }
  });

  it('when a script caller omits or refuses --i-have-reviewed, should refuse', async () => {
    // given: a script caller with iHaveReviewed omitted and set false
    // when: canSkipSlice runs
    // then: both are refused with the review requirement
    for (const iHaveReviewed of [undefined, false]) {
      const verdict = await canSkipSlice(
        makeRoot(),
        SESSION_ID,
        {
          rid: 'rid-script',
          gatesRaw: 'QA',
          reason: 'valid reason',
          callerKind: 'script',
          ...(iHaveReviewed === undefined ? {} : { iHaveReviewed })
        },
        null
      );
      expect(verdict.allowed).toBe(false);
      if (verdict.allowed) return;
      expect(verdict.reason).toBe('script caller must pass --i-have-reviewed');
    }
  });

  it('when a script caller passes --i-have-reviewed, should allow and report caller kind', async () => {
    // given: a docs RD artifact and a reviewed script caller
    // when: canSkipSlice runs
    // then: the verdict allows the skip with callerKind script
    respondWithType('docs');
    const verdict = await canSkipSlice(
      makeRoot(),
      SESSION_ID,
      {
        rid: 'rid-script',
        gatesRaw: 'QA',
        reason: 'valid reason',
        callerKind: 'script',
        iHaveReviewed: true
      },
      null
    );

    expect(verdict).toEqual({
      allowed: true,
      reason: null,
      sliceType: 'docs',
      callerKind: 'script'
    });
  });

  it('when callerKind is omitted, should default to human', async () => {
    // given: a docs RD artifact and no callerKind
    // when: canSkipSlice runs
    // then: the verdict reports the human caller kind
    respondWithType('docs');
    const verdict = await canSkipSlice(makeRoot(), SESSION_ID, baseArgs('rid-human'), null);

    expect(verdict.allowed).toBe(true);
    if (!verdict.allowed) return;
    expect(verdict.callerKind).toBe('human');
  });

  it('when callerKind is llm, should allow without the review flag', async () => {
    // given: a docs RD artifact and an llm caller
    // when: canSkipSlice runs
    // then: the verdict allows and preserves the llm caller kind
    respondWithType('docs');
    const verdict = await canSkipSlice(
      makeRoot(),
      SESSION_ID,
      { ...baseArgs('rid-llm'), callerKind: 'llm' },
      null
    );

    expect(verdict.allowed).toBe(true);
    if (!verdict.allowed) return;
    expect(verdict.callerKind).toBe('llm');
  });
});

describe('behavior — RD artifact lookup and type allowlist', () => {
  it('when the RD artifact is missing, should refuse with the not-found reason', async () => {
    // given: showRequestArtifact resolving to null
    // when: canSkipSlice runs
    // then: the refusal names the rid and cannot determine slice type
    mocks.showRequestArtifact.mockResolvedValue(null);
    const verdict = await canSkipSlice(makeRoot(), SESSION_ID, baseArgs('rid-missing'), null);

    expect(verdict.allowed).toBe(false);
    if (verdict.allowed) return;
    expect(verdict.reason).toBe(
      'RD request artifact not found for rid "rid-missing"; cannot determine slice type'
    );
  });

  it('when the RD lookup throws an Error, should refuse with its message', async () => {
    // given: showRequestArtifact rejecting with an Error
    // when: canSkipSlice runs
    // then: the refusal carries the error message
    mocks.showRequestArtifact.mockRejectedValue(new Error('artifact unreadable'));
    const verdict = await canSkipSlice(makeRoot(), SESSION_ID, baseArgs('rid-err'), null);

    expect(verdict.allowed).toBe(false);
    if (verdict.allowed) return;
    expect(verdict.reason).toBe('failed to read slice type from RD artifact: artifact unreadable');
  });

  it('when the RD lookup throws a non-Error value, should refuse with unknown error', async () => {
    // given: showRequestArtifact rejecting with a plain string
    // when: canSkipSlice runs
    // then: the refusal falls back to the unknown error wording
    mocks.showRequestArtifact.mockRejectedValue('not an error');
    const verdict = await canSkipSlice(makeRoot(), SESSION_ID, baseArgs('rid-string'), null);

    expect(verdict.allowed).toBe(false);
    if (verdict.allowed) return;
    expect(verdict.reason).toBe('failed to read slice type from RD artifact: unknown error');
  });

  it('when the slice type is not QA-free, should refuse and name the allowed types', async () => {
    // given: an RD artifact with a feature request type
    // when: canSkipSlice runs
    // then: the refusal names feature and the QA-free types with sliceType echoed
    respondWithType('feature');
    const verdict = await canSkipSlice(makeRoot(), SESSION_ID, baseArgs('rid-feature'), null);

    expect(verdict).toEqual({
      allowed: false,
      reason: 'slice type "feature" cannot skip QA (QA-free types: docs, chore)',
      sliceType: 'feature'
    });
  });
});

describe('behavior — one-time rule with existing state', () => {
  it('when the existing state has the same gates in another order, should allow', async () => {
    // given: existing state with the same gate set reordered
    // when: canSkipSlice runs
    // then: the skip is treated as allowed and reason is null
    respondWithType('docs');
    const verdict = await canSkipSlice(
      makeRoot(),
      SESSION_ID,
      { ...baseArgs('rid-same'), gatesRaw: 'slice-check,QA' },
      stateWith(['QA', 'slice-check'])
    );

    expect(verdict.allowed).toBe(true);
    if (!verdict.allowed) return;
    expect(verdict.reason).toBeNull();
  });

  it('when the existing state has different gates, should refuse with both lists', async () => {
    // given: existing state skipping only QA and a request for QA plus slice-check
    // when: canSkipSlice runs
    // then: the refusal explains the existing and requested gate lists
    respondWithType('docs');
    const verdict = await canSkipSlice(
      makeRoot(),
      SESSION_ID,
      { ...baseArgs('rid-diff'), gatesRaw: 'QA,slice-check' },
      stateWith(['QA'])
    );

    expect(verdict.allowed).toBe(false);
    if (verdict.allowed) return;
    expect(verdict.reason).toContain('existing: [QA]');
    expect(verdict.reason).toContain('requested: [QA, slice-check]');
  });
});
