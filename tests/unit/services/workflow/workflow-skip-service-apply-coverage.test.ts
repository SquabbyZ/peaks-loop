// tests/unit/services/workflow/workflow-skip-service-apply-coverage.test.ts
//
// Workflow skip service apply half: persistence, dry-run preview, idempotent
// re-apply, rejection envelopes, and the skipAppliedBy provenance resolution
// chain (git config -> OS user -> unknown).
//
// Dimensions covered: behavior, integration (real temp state files),
// a11y (human-readable rejection reasons and provenance byline).
// Omitted: render — results are structured envelopes with no formatted output.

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
import { applySkip } from '../../../../src/services/workflow/workflow-skip-service.js';
import { readSkipState } from '../../../../src/services/workflow/workflow-state-store.js';

declareDimensions(
  'tests/unit/services/workflow/workflow-skip-service-apply-coverage.test.ts',
  ['behavior', 'integration', 'a11y'],
  [
    {
      dim: 'render',
      reason: 'results are structured envelopes with no formatted output surface'
    }
  ]
);

const SESSION_ID = 'sid-skip-apply';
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
  const root = mkdtempSync(join(tmpdir(), 'peaks-skip-apply-'));
  roots.push(root);
  return root;
}

function respondWithType(requestType: RequestType): void {
  mocks.showRequestArtifact.mockResolvedValue({ requestType });
}

function normPath(p: string): string {
  return p.replace(/\\/g, '/');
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

describe('integration — applySkip persistence, dry-run and idempotence', () => {
  it('when a skip is allowed, should persist state and return the written path', async () => {
    // given: a docs RD artifact and a git config author
    // when: applySkip runs without dryRun
    // then: the state file is written with parsed gates and trimmed reason
    const root = makeRoot();
    respondWithType('docs');
    const result = await applySkip(root, SESSION_ID, {
      rid: 'rid-write',
      gatesRaw: 'QA, slice-check',
      reason: '  docs only  '
    });

    expect(result.applied).toBe(true);
    expect(result.idempotent).toBe(false);
    if (!result.applied) return;
    expect(result.skippedGates).toEqual(['QA', 'slice-check']);
    expect(result.sliceType).toBe('docs');
    expect(normPath(result.persistedTo)).toContain(
      `/.peaks/_runtime/${SESSION_ID}/workflow-state/rid-write.json`
    );
    const state = readSkipState(root, SESSION_ID, 'rid-write');
    expect(state).not.toBeNull();
    expect(state?.skipReason).toBe('docs only');
    expect(state?.skipAppliedBy).toBe('Test Author');
    expect(state?.callerKind).toBe('human');
  });

  it('when the same skip is applied twice, should return an idempotent no-op path', async () => {
    // given: a state written by the first applySkip call
    // when: the identical skip is applied again
    // then: the second result is idempotent and reports the existing state path
    const root = makeRoot();
    respondWithType('docs');
    const args = baseArgs('rid-idem');
    const first = await applySkip(root, SESSION_ID, args);
    const second = await applySkip(root, SESSION_ID, args);

    expect(first.applied).toBe(true);
    expect(second.applied).toBe(false);
    expect(second.idempotent).toBe(true);
    expect(second.skippedGates).toEqual(['QA']);
    expect(second.sliceType).toBe('docs');
    expect(second.persistedTo).not.toBeNull();
    if (second.persistedTo === null) return;
    expect(normPath(second.persistedTo)).toContain(
      `/.peaks/_runtime/${SESSION_ID}/workflow-state/rid-idem.json`
    );
  });

  it('when dryRun is true, should report the preview and write no state', async () => {
    // given: an allowed docs skip with dryRun enabled
    // when: applySkip runs
    // then: it reports dry-run with no persisted path and leaves no file
    const root = makeRoot();
    respondWithType('docs');
    const result = await applySkip(root, SESSION_ID, {
      ...baseArgs('rid-dry'),
      dryRun: true
    });

    expect(result).toEqual({
      applied: false,
      idempotent: false,
      skippedGates: ['QA'],
      rid: 'rid-dry',
      persistedTo: null,
      sliceType: 'docs',
      reason: 'dry-run: no state written'
    });
    expect(readSkipState(root, SESSION_ID, 'rid-dry')).toBeNull();
    expect(mocks.execFileSync).not.toHaveBeenCalled();
  });

  it('when the verdict is rejected, should return the rejection envelope without writing', async () => {
    // given: a rejected preflight (blank reason) and a non-QA-free feature type
    // when: applySkip runs for each
    // then: both return applied false with the parsed gates and rejection reason
    const root = makeRoot();
    const blankReason = await applySkip(root, SESSION_ID, {
      rid: 'rid-reject',
      gatesRaw: 'QA,slice-check',
      reason: '   '
    });
    expect(blankReason).toMatchObject({
      applied: false,
      idempotent: false,
      skippedGates: ['QA', 'slice-check'],
      rid: 'rid-reject',
      persistedTo: null
    });
    if (blankReason.applied || blankReason.idempotent) return;
    expect(blankReason.reason).toContain('single-line --reason');

    respondWithType('feature');
    const featureReject = await applySkip(root, SESSION_ID, baseArgs('rid-feature-apply'));
    expect(featureReject).toMatchObject({
      applied: false,
      idempotent: false,
      rid: 'rid-feature-apply',
      persistedTo: null
    });
    if (featureReject.applied || featureReject.idempotent) return;
    expect(featureReject.reason).toContain('cannot skip QA');
    expect(readSkipState(root, SESSION_ID, 'rid-feature-apply')).toBeNull();
  });
});

describe('a11y — skipAppliedBy provenance resolution', () => {
  it('when git returns a control-character name, should write unknown without consulting userInfo', async () => {
    // given: git config returning a multi-line author name
    // when: applySkip persists a skip
    // then: the byline is unknown and the OS user fallback is not consulted
    const root = makeRoot();
    respondWithType('docs');
    mocks.execFileSync.mockReturnValue('Bad\nName\n');

    await applySkip(root, SESSION_ID, baseArgs('rid-ctrl-git'));

    expect(readSkipState(root, SESSION_ID, 'rid-ctrl-git')?.skipAppliedBy).toBe('unknown');
    expect(mocks.userInfo).not.toHaveBeenCalled();
  });

  it('when git returns an empty name, should fall back to the OS username', async () => {
    // given: git config returning whitespace only
    // when: applySkip persists a skip
    // then: the OS username is used as the byline
    const root = makeRoot();
    respondWithType('docs');
    mocks.execFileSync.mockReturnValue('   \n');
    mocks.userInfo.mockReturnValue({ username: 'os-user' });

    await applySkip(root, SESSION_ID, baseArgs('rid-empty-git'));

    expect(readSkipState(root, SESSION_ID, 'rid-empty-git')?.skipAppliedBy).toBe('os-user');
  });

  it('when git is unavailable, should fall back to the OS username', async () => {
    // given: execFileSync throwing and userInfo returning a normal username
    // when: applySkip persists a skip
    // then: the OS username is used as the byline
    const root = makeRoot();
    respondWithType('docs');
    mocks.execFileSync.mockImplementation(() => {
      throw new Error('git missing');
    });
    mocks.userInfo.mockReturnValue({ username: 'os-user' });

    await applySkip(root, SESSION_ID, baseArgs('rid-git-throw'));

    expect(readSkipState(root, SESSION_ID, 'rid-git-throw')?.skipAppliedBy).toBe('os-user');
  });

  it('when both git and userInfo throw, should write unknown', async () => {
    // given: execFileSync and userInfo both throwing
    // when: applySkip persists a skip
    // then: the byline falls back to unknown
    const root = makeRoot();
    respondWithType('docs');
    mocks.execFileSync.mockImplementation(() => {
      throw new Error('git missing');
    });
    mocks.userInfo.mockImplementation(() => {
      throw new Error('no os user');
    });

    await applySkip(root, SESSION_ID, baseArgs('rid-both-throw'));

    expect(readSkipState(root, SESSION_ID, 'rid-both-throw')?.skipAppliedBy).toBe('unknown');
  });

  it('when the OS username carries a control character, should write unknown', async () => {
    // given: git unavailable and a username containing a tab
    // when: applySkip persists a skip
    // then: the byline falls back to unknown
    const root = makeRoot();
    respondWithType('docs');
    mocks.execFileSync.mockImplementation(() => {
      throw new Error('git missing');
    });
    mocks.userInfo.mockReturnValue({ username: 'bad\tname' });

    await applySkip(root, SESSION_ID, baseArgs('rid-ctrl-os'));

    expect(readSkipState(root, SESSION_ID, 'rid-ctrl-os')?.skipAppliedBy).toBe('unknown');
  });
});
