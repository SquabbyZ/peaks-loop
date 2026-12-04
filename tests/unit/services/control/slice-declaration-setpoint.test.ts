// tests/unit/services/control/slice-declaration-setpoint.test.ts
//
// Unit tests for the upstream setpoint a slice declaration freezes: the path
// safety of the resolver, the refusal codes a malformed request surfaces, and
// the read-path compatibility that turns a pre-setpoint document into
// `{ kind: 'unset' }` instead of a throw.
//
// Dimensions covered:
//   - behavior: every request maps to its documented verdict, and a frozen
//     brief carries the bytes' sha256.
//   - integration: the resolver reads the real project tree over a throwaway
//     root, and the store reads a legacy document from disk.
// Dimensions omitted:
//   - render: the verdict IS the behavior; no serialized surface is asserted.
//   - a11y: no human-visible text or exit code at this layer.

import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  readStoredSliceDeclaration,
  writeStoredSliceDeclaration
} from '~/src/services/control/slice-declaration-store.js';
import { resolveSetpoint } from '~/src/services/control/slice-setpoint.js';
import type { SliceDeclaration } from '~/src/services/control/slice-declaration.js';

declareDimensions(
  'tests/unit/services/control/slice-declaration-setpoint.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'the verdict is the behavior; no separate output surface' },
    { dim: 'a11y', reason: 'no human-visible text or exit code at the service layer' }
  ]
);

/** A throwaway project root; the resolver and the store write under it. */
function tempRoot(): string {
  return mkdtempSync(join(tmpdir(), 'peaks-slice-setpoint-'));
}

/** Write a file under the root, creating its parents. */
function writeFile(root: string, relativePath: string, content: string): void {
  const filePath = join(root, ...relativePath.split('/'));
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, 'utf8');
}

function sha256(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}

describe('Scenario: behavior — resolveSetpoint refuses or freezes the upstream', () => {
  it('when setpoint none carries no reason, should refuse with MISSING_SETPOINT_REASON', () => {
    // given: a none request with no reason
    // when: resolveSetpoint is called
    // then: the refusal names the missing reason
    const result = resolveSetpoint(tempRoot(), { kind: 'none', reason: undefined });
    expect(result).toEqual({
      ok: false,
      code: 'MISSING_SETPOINT_REASON',
      message: 'setpoint none requires a non-blank --setpoint-reason'
    });
  });

  it('when setpoint none carries a blank reason, should refuse with MISSING_SETPOINT_REASON', () => {
    // given: a none request whose reason is whitespace only
    // when: resolveSetpoint is called
    // then: the refusal names the missing reason
    const result = resolveSetpoint(tempRoot(), { kind: 'none', reason: '   ' });
    expect(result).toMatchObject({ ok: false, code: 'MISSING_SETPOINT_REASON' });
  });

  it('when no setpoint form is supplied, should refuse with EMPTY_SETPOINT_PATH', () => {
    // given: an absent request
    // when: resolveSetpoint is called
    // then: the refusal says a setpoint must be supplied
    const result = resolveSetpoint(tempRoot(), { kind: 'absent' });
    expect(result).toMatchObject({ ok: false, code: 'EMPTY_SETPOINT_PATH' });
  });

  it('when the brief path is blank, should refuse with EMPTY_SETPOINT_PATH', () => {
    // given: a brief request whose path is whitespace only
    // when: resolveSetpoint is called
    // then: the refusal names the empty path
    const result = resolveSetpoint(tempRoot(), { kind: 'brief', path: '   ' });
    expect(result).toMatchObject({ ok: false, code: 'EMPTY_SETPOINT_PATH' });
  });

  it('when the brief path traverses upward, should refuse with SETPOINT_UNSAFE', () => {
    // given: a brief request with a parent-directory segment
    // when: resolveSetpoint is called
    // then: the traversal is refused before any file is read
    const root = tempRoot();
    writeFile(root, '../outside.md', 'outside');
    const result = resolveSetpoint(root, { kind: 'brief', path: '../outside.md' });
    expect(result).toMatchObject({ ok: false, code: 'SETPOINT_UNSAFE' });
  });

  it('when the brief path is absolute outside the project, should refuse with SETPOINT_OUTSIDE_PROJECT', () => {
    // given: an absolute path that resolves beside the project root
    // when: resolveSetpoint is called
    // then: the containment check refuses it
    const root = tempRoot();
    const outside = resolve(root, '..', 'outside-brief.md');
    const result = resolveSetpoint(root, { kind: 'brief', path: outside });
    expect(result).toMatchObject({ ok: false, code: 'SETPOINT_OUTSIDE_PROJECT' });
  });

  it('when the brief file does not exist, should refuse with SETPOINT_MISSING', () => {
    // given: a relative brief path with no file behind it
    // when: resolveSetpoint is called
    // then: the missing file is named
    const result = resolveSetpoint(tempRoot(), { kind: 'brief', path: 'docs/absent.md' });
    expect(result).toMatchObject({ ok: false, code: 'SETPOINT_MISSING' });
  });

  it('when the brief path is a directory, should refuse with SETPOINT_NOT_A_FILE', () => {
    // given: a directory inside the project
    // when: resolveSetpoint is called on it
    // then: it is not accepted as a brief
    const root = tempRoot();
    mkdirSync(join(root, 'docs'), { recursive: true });
    const result = resolveSetpoint(root, { kind: 'brief', path: 'docs' });
    expect(result).toMatchObject({ ok: false, code: 'SETPOINT_NOT_A_FILE' });
  });

  it('when a real brief is declared, should freeze its repo-relative path and sha256', () => {
    // given: a brief file under the project
    // when: resolveSetpoint is called with its relative path
    // then: the frozen ref names the path and the bytes' digest
    const root = tempRoot();
    const content = '# Idea brief\n\nShip the thing.\n';
    writeFile(root, 'docs/brief.md', content);
    const result = resolveSetpoint(root, { kind: 'brief', path: 'docs/brief.md' });
    expect(result.ok).toBe(true);
    if (!result.ok || result.value.kind !== 'brief') return;
    expect(result.value.path).toBe('docs/brief.md');
    expect(result.value.sha256).toBe(sha256(content));
    expect(result.value.declaredAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });
});

describe('Scenario: integration — a pre-setpoint declaration reads as unset', () => {
  it('when a legacy document has no setpoint key, should read kind unset without throwing', () => {
    // given: a stored declaration written before setpoints existed
    // when: the store reads it back
    // then: the setpoint is unset and the history is empty
    const root = tempRoot();
    const legacy = { rid: 'rid-1', kind: 'execution', discoveryPoint: 'tests pass' };
    writeFile(root, '.peaks/control/slices/rid-1.json', JSON.stringify(legacy));

    const stored = readStoredSliceDeclaration(root, 'rid-1');
    expect(stored?.declaration).toEqual({ ...legacy, setpoint: { kind: 'unset' } });
    expect(stored?.setpointHistory).toEqual([]);
  });

  it('when a declaration with a setpoint is written, should round-trip it', () => {
    // given: a declaration carrying a frozen brief and one history entry
    // when: the store writes and reads it back
    // then: the declaration, the setpoint and the history survive
    const root = tempRoot();
    const setpoint = {
      kind: 'brief' as const,
      path: 'docs/brief.md',
      sha256: sha256('brief'),
      declaredAt: '2026-11-29T00:00:00.000Z'
    };
    const declaration: SliceDeclaration = {
      rid: 'rid-2',
      kind: 'execution',
      discoveryPoint: 'tests pass',
      setpoint
    };
    writeStoredSliceDeclaration(root, 'rid-2', declaration, [
      { kind: 'none', reason: 'earlier', declaredAt: '2026-11-28T00:00:00.000Z' }
    ]);

    const stored = readStoredSliceDeclaration(root, 'rid-2');
    expect(stored?.declaration).toEqual(declaration);
    expect(stored?.setpointHistory).toHaveLength(1);
  });
});
