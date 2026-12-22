// tests/unit/services/control/slice-setpoint-branches.test.ts
//
// Branch coverage for the slice setpoint resolver, history and derivation:
// safe vs unsafe brief paths, none/absent forms, history de-duplication,
// drift detection and the stored-shape parsers.
//
// Dimensions covered:
//   - behavior: every SetpointVerdict code, state and parser fallback.
//   - render: the frozen brief path, digest and label shapes.
//   - integration: real temp files read and hashed by the resolver.
// Dimensions omitted:
//   - a11y: no CLI text or exit-code surface at this service layer.

import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { isWindows } from '../../../../src/shared/platform.js';
import {
  appendSetpointHistory,
  deriveSetpointState,
  parseSetpointHistory,
  parseSetpointRef,
  resolveSetpoint,
  setpointLabel
} from '../../../../src/services/control/slice-setpoint.js';
import type { SetpointRef } from '../../../../src/services/control/slice-declaration.js';

declareDimensions(
  'tests/unit/services/control/slice-setpoint-branches.test.ts',
  ['behavior', 'render', 'integration'],
  [{ dim: 'a11y', reason: 'no CLI text or exit-code surface at this service layer' }]
);

const roots: string[] = [];

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-setpoint-branches-'));
  roots.push(root);
  return root;
}

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

function writeFile(root: string, relativePath: string, content: string): string {
  const path = join(root, ...relativePath.split('/'));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, 'utf8');
  return path;
}

function sha256(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}

const BRIEF_A: SetpointRef = {
  kind: 'brief',
  path: 'docs/a.md',
  sha256: sha256('a'),
  declaredAt: '2026-12-01T00:00:00.000Z'
};
const BRIEF_B: SetpointRef = {
  kind: 'brief',
  path: 'docs/b.md',
  sha256: sha256('b'),
  declaredAt: '2026-12-02T00:00:00.000Z'
};
const NONE_A: SetpointRef = {
  kind: 'none',
  reason: 'no brief',
  declaredAt: '2026-12-01T00:00:00.000Z'
};
const NONE_B: SetpointRef = {
  kind: 'none',
  reason: 'later',
  declaredAt: '2026-12-02T00:00:00.000Z'
};
const UNSET: SetpointRef = { kind: 'unset' };

describe('Scenario: behavior — resolveSetpoint handles every request form', () => {
  it('when a non-blank none reason is supplied, should accept the trimmed reason', () => {
    // given: a none request with padded reason and a fixed declaration time
    // when: resolveSetpoint resolves it
    // then: the trimmed none reference is returned with the declaredAt value
    const result = resolveSetpoint(
      makeRoot(),
      { kind: 'none', reason: '  brief not written yet  ' },
      '2026-12-01T00:00:00.000Z'
    );
    expect(result).toEqual({
      ok: true,
      value: {
        kind: 'none',
        reason: 'brief not written yet',
        declaredAt: '2026-12-01T00:00:00.000Z'
      }
    });
  });

  it('when the request path is blank, absent or a none reason is missing, should refuse with named codes', () => {
    // given: a blank brief path, an absent request and none requests without a reason
    // when: resolveSetpoint resolves each
    // then: every refusal carries its documented code
    const root = makeRoot();
    expect(resolveSetpoint(root, { kind: 'brief', path: '   ' })).toMatchObject({
      ok: false,
      code: 'EMPTY_SETPOINT_PATH'
    });
    expect(resolveSetpoint(root, { kind: 'absent' })).toMatchObject({
      ok: false,
      code: 'EMPTY_SETPOINT_PATH'
    });
    expect(resolveSetpoint(root, { kind: 'none', reason: undefined })).toMatchObject({
      ok: false,
      code: 'MISSING_SETPOINT_REASON'
    });
    expect(resolveSetpoint(root, { kind: 'none', reason: '  ' })).toMatchObject({
      ok: false,
      code: 'MISSING_SETPOINT_REASON'
    });
  });

  it('when the brief path traverses upward or names a directory, should refuse it', () => {
    // given: a parent traversal path and a directory inside the project
    // when: resolveSetpoint resolves each
    // then: traversal is unsafe and a directory is not a file
    const root = makeRoot();
    mkdirSync(join(root, 'docs'), { recursive: true });
    expect(resolveSetpoint(root, { kind: 'brief', path: '../outside.md' })).toMatchObject({
      ok: false,
      code: 'SETPOINT_UNSAFE'
    });
    expect(resolveSetpoint(root, { kind: 'brief', path: 'docs' })).toMatchObject({
      ok: false,
      code: 'SETPOINT_NOT_A_FILE'
    });
  });

  it('when the brief path contains a NUL byte, should refuse it as unsafe', () => {
    // given: a brief path with an embedded NUL character
    // when: resolveSetpoint resolves it
    // then: the unsafe input is refused before touching the filesystem
    const result = resolveSetpoint(makeRoot(), { kind: 'brief', path: 'docs/a\0.md' });
    expect(result).toMatchObject({ ok: false, code: 'SETPOINT_UNSAFE' });
  });

  it('when the brief path is an absolute path outside the project, should refuse it as outside', () => {
    // given: a POSIX-rooted absolute path that cannot be inside the temp project
    // when: resolveSetpoint resolves it
    // then: the containment check refuses it
    const result = resolveSetpoint(makeRoot(), { kind: 'brief', path: '/absolute/outside.md' });
    expect(result).toMatchObject({ ok: false, code: 'SETPOINT_OUTSIDE_PROJECT' });
  });

  it('when the brief path is a Windows absolute path, should resolve it through the platform guard', () => {
    // given: a Windows drive path and the host platform flag
    // when: resolveSetpoint resolves it
    // then: Windows refuses containment outside the project while POSIX refuses it as unsafe
    const result = resolveSetpoint(makeRoot(), { kind: 'brief', path: 'C:\\briefs\\idea.md' });
    expect(result).toMatchObject({
      ok: false,
      code: isWindows ? 'SETPOINT_OUTSIDE_PROJECT' : 'SETPOINT_UNSAFE'
    });
  });

  it('when the brief path is an absolute path inside the project, should store it repo-relative', () => {
    // given: a brief file under the project referenced by its absolute path
    // when: resolveSetpoint resolves it
    // then: the stored path is relative POSIX and the sha256 matches the bytes
    const root = makeRoot();
    const content = '# Brief\n';
    const absolute = writeFile(root, 'docs/brief.md', content);
    const result = resolveSetpoint(root, { kind: 'brief', path: absolute });
    expect(result.ok).toBe(true);
    if (!result.ok || result.value.kind !== 'brief') return;
    expect(result.value.path).toBe('docs/brief.md');
    expect(result.value.sha256).toBe(sha256(content));
  });

  it('when the project root cannot be canonicalized, should still resolve a brief under it', () => {
    // given: a project root containing a missing segment before `..`
    // when: resolveSetpoint resolves a file that exists at the canonical root
    // then: the fallback root still contains the file and the brief is frozen
    const root = makeRoot();
    writeFile(root, 'brief.md', 'cross-platform\n');
    const trickyRoot = join(root, 'missing', '..');
    const result = resolveSetpoint(trickyRoot, { kind: 'brief', path: 'brief.md' });
    expect(result.ok).toBe(true);
    if (result.ok && result.value.kind === 'brief') {
      expect(result.value.path).toBe('brief.md');
    }
  });
});

describe('Scenario: behavior — history appends only a differing, unrecorded previous ref', () => {
  it('when there is no previous ref or it is unset, should leave history untouched', () => {
    // given: an empty history and no previous ref, then an unset previous
    // when: appendSetpointHistory runs for each
    // then: the same history array is returned unchanged
    const history: readonly SetpointRef[] = [NONE_A];
    expect(appendSetpointHistory(undefined, history, BRIEF_A)).toBe(history);
    expect(appendSetpointHistory(UNSET, history, BRIEF_A)).toBe(history);
    expect(appendSetpointHistory(UNSET, [], UNSET)).toEqual([]);
  });

  it('when the previous setpoint matches the next one, should append nothing', () => {
    // given: previous brief and next brief with the same sha256, and matching none refs
    // when: appendSetpointHistory runs
    // then: neither replay counts as a change
    expect(appendSetpointHistory(BRIEF_A, [], BRIEF_A)).toEqual([]);
    expect(appendSetpointHistory(NONE_A, [], NONE_A)).toEqual([]);
  });

  it('when the previous setpoint differs from the next, should append the previous once', () => {
    // given: differing brief digests, differing none reasons and a kind change
    // when: appendSetpointHistory runs
    // then: the previous ref is appended to a new array
    expect(appendSetpointHistory(BRIEF_A, [], BRIEF_B)).toEqual([BRIEF_A]);
    expect(appendSetpointHistory(BRIEF_A, [], NONE_A)).toEqual([BRIEF_A]);
    expect(appendSetpointHistory(NONE_A, [], NONE_B)).toEqual([NONE_A]);
    expect(appendSetpointHistory(BRIEF_A, [], UNSET)).toEqual([BRIEF_A]);
  });

  it('when the previous setpoint is already recorded, should not duplicate it', () => {
    // given: a history that already contains the previous brief or none ref
    // when: appendSetpointHistory runs with a differing next ref
    // then: the history is returned unchanged
    const withBrief: readonly SetpointRef[] = [BRIEF_A];
    const withNone: readonly SetpointRef[] = [NONE_A];
    expect(appendSetpointHistory(BRIEF_A, withBrief, BRIEF_B)).toBe(withBrief);
    expect(appendSetpointHistory(NONE_A, withNone, NONE_B)).toBe(withNone);
  });
});

describe('Scenario: behavior — deriveSetpointState and setpointLabel expose the decision', () => {
  it('when the setpoint kind is unset or none, should return that state and label', () => {
    // given: unset and none setpoint refs
    // when: deriveSetpointState and setpointLabel inspect each
    // then: the state and label mirror the kind
    const root = makeRoot();
    expect(deriveSetpointState(root, UNSET)).toBe('unset');
    expect(deriveSetpointState(root, NONE_A)).toBe('none');
    expect(setpointLabel(UNSET)).toBe('unset');
    expect(setpointLabel(NONE_A)).toBe('none');
  });

  it('when the brief bytes still match, should report frozen and label the path', () => {
    // given: a brief file and its frozen reference
    // when: deriveSetpointState re-reads the file
    // then: the state is frozen and the label is the stored path
    const root = makeRoot();
    writeFile(root, 'docs/brief.md', 'frozen bytes\n');
    const resolved = resolveSetpoint(root, { kind: 'brief', path: 'docs/brief.md' });
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    expect(deriveSetpointState(root, resolved.value)).toBe('frozen');
    expect(setpointLabel(resolved.value)).toBe('docs/brief.md');
  });

  it('when the brief bytes change or disappear, should report changed', () => {
    // given: a frozen brief that is later edited, and a brief ref whose file is missing
    // when: deriveSetpointState re-reads each
    // then: both drift from the frozen digest and report changed
    const root = makeRoot();
    writeFile(root, 'docs/brief.md', 'before\n');
    const resolved = resolveSetpoint(root, { kind: 'brief', path: 'docs/brief.md' });
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    writeFile(root, 'docs/brief.md', 'after\n');
    expect(deriveSetpointState(root, resolved.value)).toBe('changed');
    expect(
      deriveSetpointState(root, {
        kind: 'brief',
        path: 'docs/missing.md',
        sha256: sha256('before'),
        declaredAt: '2026-12-01T00:00:00.000Z'
      })
    ).toBe('changed');
  });
});

describe('Scenario: behavior — parseSetpointRef and parseSetpointHistory reject bad shapes', () => {
  it('when a stored value is not a record, should parse as unset', () => {
    // given: null, undefined, primitives and arrays
    // when: parseSetpointRef inspects each
    // then: every non-record becomes unset
    for (const raw of [null, undefined, 'brief', 42, [BRIEF_A]]) {
      expect(parseSetpointRef(raw)).toEqual({ kind: 'unset' });
    }
  });

  it('when a stored brief record is valid, should parse its four fields', () => {
    // given: a complete stored brief record
    // when: parseSetpointRef parses it
    // then: every field is preserved
    expect(parseSetpointRef(BRIEF_A)).toEqual(BRIEF_A);
    expect(parseSetpointRef(NONE_A)).toEqual(NONE_A);
  });

  it('when a brief record mistypes or omits a field, should parse as unset', () => {
    // given: brief records with empty path, bad digest, missing digest and missing declaredAt
    // when: parseSetpointRef parses each
    // then: every malformed brief falls back to unset
    const bad = [
      { ...BRIEF_A, path: '' },
      { ...BRIEF_A, path: 42 },
      { ...BRIEF_A, sha256: 'short' },
      { ...BRIEF_A, sha256: 7 },
      { ...BRIEF_A, declaredAt: '' },
      { ...BRIEF_A, declaredAt: undefined }
    ];
    for (const record of bad) {
      expect(parseSetpointRef(record)).toEqual({ kind: 'unset' });
    }
  });

  it('when a none record has a blank reason or missing declaredAt, should parse as unset', () => {
    // given: none records with missing, non-string and whitespace reasons plus bad declaredAt
    // when: parseSetpointRef parses each
    // then: each malformed none record falls back to unset
    const bad = [
      { kind: 'none', reason: undefined, declaredAt: '2026-12-01T00:00:00.000Z' },
      { kind: 'none', reason: 42, declaredAt: '2026-12-01T00:00:00.000Z' },
      { kind: 'none', reason: '   ', declaredAt: '2026-12-01T00:00:00.000Z' },
      { kind: 'none', reason: 'ok', declaredAt: '' },
      { kind: 'none', reason: 'ok', declaredAt: undefined }
    ];
    for (const record of bad) {
      expect(parseSetpointRef(record)).toEqual({ kind: 'unset' });
    }
  });

  it('when a history value is not an array, should return an empty list', () => {
    // given: undefined, null, an object and a string
    // when: parseSetpointHistory inspects each
    // then: every non-array becomes an empty history
    for (const raw of [undefined, null, {}, 'history']) {
      expect(parseSetpointHistory(raw)).toEqual([]);
    }
  });

  it('when a history array mixes valid and invalid refs, should keep only valid ones', () => {
    // given: an array holding brief, none, unset objects, null and a number
    // when: parseSetpointHistory parses it
    // then: only the valid brief and none refs survive in order
    const history = parseSetpointHistory([
      BRIEF_A,
      null,
      { kind: 'unset' },
      NONE_A,
      42,
      { kind: 'none', reason: '' }
    ]);
    expect(history).toEqual([BRIEF_A, NONE_A]);
  });
});
