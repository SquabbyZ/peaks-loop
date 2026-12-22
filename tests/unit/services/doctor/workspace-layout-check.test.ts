// tests/unit/services/doctor/workspace-layout-check.test.ts
//
// Branch coverage for the workspace-layout doctor check: default disk scans
// for top-level session dirs, per-change-id dirs, legacy dotfiles and stale
// single-slot presence files, the injected-scanner pass-through with throw and
// non-array guards, missing .peaks / .peaks-as-file cases, optional probe
// fields, all offender categories, and the throwing-probe error envelope.
//
// Dimensions covered: behavior, integration.
// Omitted: render (the check returns structured DoctorCheck data) and a11y
// (messages are structured data checked by assertion, no terminal surface).

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  check,
  inspectWorkspaceLayout
} from '../../../../src/services/doctor/doctor-service/checks/workspace-layout.js';
import type {
  DoctorContext,
  DoctorOptions,
  WorkspaceLayoutInspection
} from '../../../../src/services/doctor/doctor-service/types.js';

declareDimensions(
  'tests/unit/services/doctor/workspace-layout-check.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'the check returns structured DoctorCheck data' },
    {
      dim: 'a11y',
      reason: 'messages are structured data checked by assertion, no terminal surface'
    }
  ]
);

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-workspace-layout-'));
  roots.push(root);
  return root;
}

function write(root: string, relativePath: string, content = 'x'): void {
  const full = join(root, relativePath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content, 'utf8');
}

function mkdir(root: string, relativePath: string): void {
  mkdirSync(join(root, relativePath), { recursive: true });
}

function context(options: DoctorOptions, resolver: () => string | null): DoctorContext {
  return { options, projectRootResolver: resolver } as unknown as DoctorContext;
}

describe('(integration) inspectWorkspaceLayout default disk scanners', () => {
  it('when .peaks is canonical, should report no offenders', () => {
    // given: a canonical workspace with runtime and unrelated top-level dirs
    // when: the layout is inspected with default scanners
    // then: every offender list is empty
    const root = tempRoot();
    mkdir(root, join('.peaks', '_runtime'));
    mkdir(root, join('.peaks', '_runtime', '2026-01-01-session-abcd'));
    mkdir(root, join('.peaks', 'memory'));
    write(root, join('.peaks', '_runtime', 'session.json'), '{}');
    const layout = inspectWorkspaceLayout({ projectRoot: root });
    expect(layout).toEqual({
      topLevelSessionDirs: [],
      legacyDotfiles: [],
      perChangeIdDirs: [],
      staleSingleSlotFiles: []
    });
  });

  it('when .peaks is absent, should report empty lists from every scanner', () => {
    // given: a project directory with no .peaks tree
    // when: the layout is inspected
    // then: all four offender lists are empty
    const root = tempRoot();
    const layout = inspectWorkspaceLayout({ projectRoot: root });
    expect(layout.topLevelSessionDirs).toEqual([]);
    expect(layout.legacyDotfiles).toEqual([]);
    expect(layout.perChangeIdDirs).toEqual([]);
    expect(layout.staleSingleSlotFiles).toEqual([]);
  });

  it('when .peaks is a regular file, should fail soft to empty lists', () => {
    // given: a .peaks path that is a file so directory reads throw
    // when: the layout is inspected
    // then: the scanners return empty lists instead of throwing
    const root = tempRoot();
    write(root, '.peaks', 'not a directory');
    const layout = inspectWorkspaceLayout({ projectRoot: root });
    expect(layout.topLevelSessionDirs).toEqual([]);
    expect(layout.perChangeIdDirs).toEqual([]);
    expect(layout.legacyDotfiles).toEqual([]);
  });

  it('when legacy offenders exist, should list directories but not matching files', () => {
    // given: a session dir, a per-change dir, matching regular files, dotfiles and stale presence files
    // when: the layout is inspected
    // then: only real directories and existing files are reported
    const root = tempRoot();
    mkdir(root, join('.peaks', '2026-01-01-session-abcd'));
    mkdir(root, join('.peaks', '123-2026-01-01-login-flow'));
    mkdir(root, join('.peaks', '1-bad-slug'));
    write(root, join('.peaks', '2026-01-02-session-beef'), 'file');
    write(root, join('.peaks', '124-2026-01-02-order-view'), 'file');
    write(root, join('.peaks', '.session.json'), '{}');
    write(root, join('.peaks', '_runtime', 'active-skill.json'), '{}');
    write(root, join('.peaks', '.active-skill.json'), '{}');
    const layout = inspectWorkspaceLayout({ projectRoot: root });
    expect(layout.topLevelSessionDirs).toEqual([join('.peaks', '2026-01-01-session-abcd') + '/']);
    expect(layout.perChangeIdDirs).toEqual([join('.peaks', '123-2026-01-01-login-flow') + '/']);
    expect(layout.legacyDotfiles).toEqual([join('.peaks', '.session.json')]);
    expect(layout.staleSingleSlotFiles).toEqual([
      join('.peaks', '_runtime', 'active-skill.json'),
      join('.peaks', '.active-skill.json')
    ]);
  });

  it('when only one stale single-slot file exists, should report just that file', () => {
    // given: a workspace with only the legacy top-level active-skill file
    // when: the layout is inspected
    // then: only the legacy path is reported
    const root = tempRoot();
    write(root, join('.peaks', '.active-skill.json'), '{}');
    const layout = inspectWorkspaceLayout({ projectRoot: root });
    expect(layout.staleSingleSlotFiles).toEqual([join('.peaks', '.active-skill.json')]);
  });
});

describe('(behavior) inspectWorkspaceLayout injected scanners', () => {
  it('when scanners are injected, should return their lists and contain failures', () => {
    // given: one throwing scanner, one non-array scanner and two normal scanners
    // when: the layout is inspected with the injected scanners
    // then: the throwing and non-array results become empty lists
    const layout = inspectWorkspaceLayout({
      projectRoot: tempRoot(),
      topLevelScanner: () => ['top offender'],
      dotfileScanner: () => {
        throw new Error('boom');
      },
      perChangeIdScanner: () => 'not-an-array' as unknown as string[],
      staleSingleSlotScanner: () => ['stale offender']
    });
    expect(layout).toEqual({
      topLevelSessionDirs: ['top offender'],
      legacyDotfiles: [],
      perChangeIdDirs: [],
      staleSingleSlotFiles: ['stale offender']
    });
  });

  it('when only some scanners are injected, should use defaults for the rest', () => {
    // given: a disk offender and an injected top-level scanner
    // when: the layout is inspected
    // then: the injected list is used and the default scanners still run
    const root = tempRoot();
    write(root, join('.peaks', '.session.json'), '{}');
    const layout = inspectWorkspaceLayout({
      projectRoot: root,
      topLevelScanner: () => ['injected']
    });
    expect(layout.topLevelSessionDirs).toEqual(['injected']);
    expect(layout.legacyDotfiles).toEqual([join('.peaks', '.session.json')]);
  });
});

describe('(behavior) the doctor check plugin', () => {
  it('when the disk layout is canonical, should pass through the default probe', async () => {
    // given: a canonical temp project and the default probe resolver
    // when: the plugin runs
    // then: the canonical check is ok and the plugin name is workspace-layout
    const root = tempRoot();
    mkdir(root, join('.peaks', '_runtime'));
    const checks = await check.run(context({}, () => root));
    expect(check.name).toBe('workspace-layout');
    expect(checks).toHaveLength(1);
    expect(checks[0]?.id).toBe('build:workspace-layout-canonical');
    expect(checks[0]?.ok).toBe(true);
    expect(checks[0]?.message).toContain('Workspace layout is canonical');
  });

  it('when the project root resolver returns null, should report a canonical layout', async () => {
    // given: a default probe with no resolved project root
    // when: the plugin runs
    // then: the empty default inspection passes
    const checks = await check.run(context({}, () => null));
    expect(checks[0]?.ok).toBe(true);
    expect(checks[0]?.message).toContain('canonical');
  });

  it('when disk offenders exist, should fail with every category and migration hint', async () => {
    // given: a temp project containing every offender category
    // when: the plugin runs through the default filesystem probe
    // then: the failure message names each category and the migration command
    const root = tempRoot();
    mkdir(root, join('.peaks', '2026-01-01-session-abcd'));
    mkdir(root, join('.peaks', '123-2026-01-01-login-flow'));
    write(root, join('.peaks', '.session.json'), '{}');
    write(root, join('.peaks', '_runtime', 'active-skill.json'), '{}');
    const checks = await check.run(context({}, () => root));
    const message = checks[0]?.message ?? '';
    expect(checks[0]?.ok).toBe(false);
    expect(message).toContain('top-level session dir:');
    expect(message).toContain('legacy dotfile:');
    expect(message).toContain('per-change-id top-level dir:');
    expect(message).toContain('stale single-slot presence:');
    expect(message).toContain('peaks workspace migrate --to-runtime');
  });

  it('when an injected probe omits optional fields, should treat them as empty', async () => {
    // given: probes that return only the legacy two-field shape
    // when: the plugin runs
    // then: the missing fields are treated as empty and the check passes
    const legacyProbe = (): WorkspaceLayoutInspection => ({
      topLevelSessionDirs: [],
      legacyDotfiles: []
    });
    const checks = await check.run(context({ workspaceLayoutProbe: legacyProbe }, () => null));
    expect(checks[0]?.ok).toBe(true);
  });

  it('when an injected probe has either optional field, should report both shapes', async () => {
    // given: one probe with only perChangeIdDirs and one with only staleSingleSlotFiles
    // when: the plugin runs for each
    // then: each non-empty optional field becomes an offender
    const perChangeOnly = await check.run(
      context(
        {
          workspaceLayoutProbe: () => ({
            topLevelSessionDirs: [],
            legacyDotfiles: [],
            perChangeIdDirs: ['.peaks/001-2026-01-01-old/']
          })
        },
        () => null
      )
    );
    expect(perChangeOnly[0]?.ok).toBe(false);
    expect(perChangeOnly[0]?.message).toContain('per-change-id top-level dir:');
    expect(perChangeOnly[0]?.message).not.toContain('stale single-slot presence:');

    const staleOnly = await check.run(
      context(
        {
          workspaceLayoutProbe: () => ({
            topLevelSessionDirs: [],
            legacyDotfiles: [],
            staleSingleSlotFiles: ['.peaks/_runtime/active-skill.json']
          })
        },
        () => null
      )
    );
    expect(staleOnly[0]?.ok).toBe(false);
    expect(staleOnly[0]?.message).toContain('stale single-slot presence:');
    expect(staleOnly[0]?.message).not.toContain('per-change-id top-level dir:');
  });

  it('when an injected probe reports all categories, should include each offender', async () => {
    // given: a probe returning all four non-empty offender arrays
    // when: the plugin runs
    // then: every entry appears in the joined message
    const checks = await check.run(
      context(
        {
          workspaceLayoutProbe: () => ({
            topLevelSessionDirs: ['.peaks/session-a/'],
            legacyDotfiles: ['.peaks/.session.json'],
            perChangeIdDirs: ['.peaks/001-2026-01-01-x/'],
            staleSingleSlotFiles: ['.peaks/_runtime/active-skill.json']
          })
        },
        () => null
      )
    );
    expect(checks[0]?.ok).toBe(false);
    expect(checks[0]?.message).toContain('top-level session dir: .peaks/session-a/');
    expect(checks[0]?.message).toContain('legacy dotfile: .peaks/.session.json');
    expect(checks[0]?.message).toContain('per-change-id top-level dir: .peaks/001-2026-01-01-x/');
    expect(checks[0]?.message).toContain(
      'stale single-slot presence: .peaks/_runtime/active-skill.json'
    );
  });

  it('when the probe throws, should report a failed check with the error message', async () => {
    // given: a probe that throws a filesystem error
    // when: the plugin runs
    // then: the catch arm returns a failed check naming the error
    const checks = await check.run(
      context(
        {
          workspaceLayoutProbe: () => {
            throw new Error('disk exploded');
          }
        },
        () => null
      )
    );
    expect(checks[0]?.ok).toBe(false);
    expect(checks[0]?.message).toBe('Workspace layout check failed: disk exploded');
  });
});
