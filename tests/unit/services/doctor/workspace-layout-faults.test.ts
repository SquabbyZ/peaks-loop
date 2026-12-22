// tests/unit/services/doctor/workspace-layout-faults.test.ts
//
// Fault-path coverage for the workspace-layout scanners: entries that vanish
// between readdir and existsSync (the null-stat guard) and entries whose
// lstat throws (the per-entry catch arm). node:fs is partially mocked only
// for the paths listed in the hoisted control sets; every other call delegates
// to the real filesystem under os.tmpdir().
//
// Dimensions covered: behavior, integration.
// Omitted: render (no renderer) and a11y (structured data only).

import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

const fsControl = vi.hoisted(() => ({
  hide: new Set<string>(),
  throwLstat: new Set<string>()
}));

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  const matches = (target: unknown, set: Set<string>): boolean => {
    const text = String(target);
    for (const suffix of set) {
      if (text.endsWith(suffix)) return true;
    }
    return false;
  };
  return {
    ...actual,
    existsSync: ((target: Parameters<typeof actual.existsSync>[0]) => {
      if (matches(target, fsControl.hide)) return false;
      return actual.existsSync(target);
    }) as typeof actual.existsSync,
    lstatSync: ((target: Parameters<typeof actual.lstatSync>[0], options?: unknown) => {
      if (matches(target, fsControl.throwLstat)) throw new Error('lstat boom');
      return actual.lstatSync(target, options as Parameters<typeof actual.lstatSync>[1]);
    }) as typeof actual.lstatSync
  };
});

import { inspectWorkspaceLayout } from '../../../../src/services/doctor/doctor-service/checks/workspace-layout.js';

declareDimensions(
  'tests/unit/services/doctor/workspace-layout-faults.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'no renderer; the scanners return lists' },
    { dim: 'a11y', reason: 'structured data only, no user-facing surface' }
  ]
);

const roots: string[] = [];
afterEach(() => {
  fsControl.hide.clear();
  fsControl.throwLstat.clear();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('(behavior) scanner fault paths fail soft', () => {
  it('when entries vanish or lstat throws, should skip them and keep scanning', () => {
    // given: matching session and per-change dirs with one hidden and one throwing each
    // when: the layout is inspected
    // then: the faulty entries are skipped without throwing
    const root = mkdtempSync(join(tmpdir(), 'peaks-workspace-faults-'));
    roots.push(root);
    for (const name of [
      '2026-01-01-session-aaaa',
      '2026-01-01-session-bbbb',
      '222-2026-01-01-some-slug',
      '333-2026-01-01-other-slug'
    ]) {
      mkdirSync(join(root, '.peaks', name), { recursive: true });
    }
    fsControl.throwLstat = new Set(['2026-01-01-session-aaaa', '222-2026-01-01-some-slug']);
    fsControl.hide = new Set(['2026-01-01-session-bbbb', '333-2026-01-01-other-slug']);
    const layout = inspectWorkspaceLayout({ projectRoot: root });
    expect(layout.topLevelSessionDirs).toEqual([]);
    expect(layout.perChangeIdDirs).toEqual([]);
  });
});
