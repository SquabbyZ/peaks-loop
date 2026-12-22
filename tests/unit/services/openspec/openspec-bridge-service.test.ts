// tests/unit/services/openspec/openspec-bridge-service.test.ts
//
// Projection of an openspec change onto the RD input shape: proposal section
// fallbacks, missing change/change-files, and commit-boundary extraction from
// tasks.md (section headings, checked/unchecked items, skipped empty sections).
//
// Dimensions covered: behavior, integration, render.
// Omitted: a11y (returns structured projection data only; no user-facing text,
// terminal output, or UI surface).

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { projectOpenSpecToRdInput } from '../../../../src/services/openspec/openspec-bridge-service.js';

declareDimensions(
  'tests/unit/services/openspec/openspec-bridge-service.test.ts',
  ['behavior', 'integration', 'render'],
  [
    {
      dim: 'a11y',
      reason:
        'returns structured projection data only; no terminal, UI, or user-facing text surface'
    }
  ]
);

const roots: string[] = [];

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-openspec-bridge-'));
  roots.push(root);
  return root;
}

function writeChangeFile(root: string, changeId: string, name: string, body: string): void {
  const changeRoot = join(root, 'openspec', 'changes', changeId);
  mkdirSync(changeRoot, { recursive: true });
  writeFileSync(join(changeRoot, name), body, 'utf8');
}

function openspecRootOf(root: string): string {
  return join(root, 'openspec');
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('behavior — missing change and change files', () => {
  it('when the change directory is missing, should return null', async () => {
    // given: a project whose openspec root has no matching change directory
    // when: the bridge projects the change id
    // then: it reports no projection
    const root = makeRoot();
    const result = await projectOpenSpecToRdInput('missing-change', {
      openspecRoot: openspecRootOf(root)
    });
    expect(result).toBeNull();
  });

  it('when proposal.md is absent, should return empty proposal fields and keep task boundaries', async () => {
    // given: a change directory with tasks.md but no proposal.md
    // when: the bridge projects the change
    // then: every proposal field falls back to an empty list and tasks still project
    const root = makeRoot();
    writeChangeFile(
      root,
      'tasks-only',
      'tasks.md',
      ['## Setup', '- [ ] install deps', '- [x] prepare workspace'].join('\n')
    );
    const result = await projectOpenSpecToRdInput('tasks-only', {
      openspecRoot: openspecRootOf(root)
    });
    expect(result).toEqual({
      changeId: 'tasks-only',
      acceptance: [],
      whatChanges: [],
      dependencies: [],
      risks: [],
      outOfScope: [],
      commitBoundaries: [
        { heading: 'Setup', todos: ['install deps'], doneItems: ['prepare workspace'] }
      ]
    });
  });

  it('when tasks.md is absent, should return no commit boundaries', async () => {
    // given: a change with a proposal but no tasks.md
    // when: the bridge projects the change
    // then: commit boundaries are an empty list and proposal sections project
    const root = makeRoot();
    writeChangeFile(
      root,
      'proposal-only',
      'proposal.md',
      [
        '# Change',
        '',
        '## Why',
        'Needed for coverage.',
        '',
        '## What Changes',
        '- Add projection',
        '- Trim empty bullets',
        '',
        '## Out of Scope',
        '- Rendering'
      ].join('\n')
    );
    const result = await projectOpenSpecToRdInput('proposal-only', {
      openspecRoot: openspecRootOf(root)
    });
    expect(result).not.toBeNull();
    expect(result?.whatChanges).toEqual(['Add projection', 'Trim empty bullets']);
    expect(result?.outOfScope).toEqual(['Rendering']);
    expect(result?.dependencies).toEqual([]);
    expect(result?.risks).toEqual([]);
    expect(result?.acceptance).toEqual([]);
    expect(result?.commitBoundaries).toEqual([]);
  });

  it('when tasks.md contains only prose and empty sections, should skip them all', async () => {
    // given: a tasks.md with no headings, then one with headings that hold no checkboxes
    // when: the bridge projects both
    // then: neither produces any commit boundary
    const root = makeRoot();
    writeChangeFile(
      root,
      'prose-tasks',
      'tasks.md',
      '- [ ] outside any section\n## Empty\nprose only\n'
    );
    const first = await projectOpenSpecToRdInput('prose-tasks', {
      openspecRoot: openspecRootOf(root)
    });
    writeChangeFile(root, 'prose-only', 'tasks.md', 'just prose without headings\n');
    const second = await projectOpenSpecToRdInput('prose-only', {
      openspecRoot: openspecRootOf(root)
    });
    expect(first?.commitBoundaries).toEqual([]);
    expect(second?.commitBoundaries).toEqual([]);
  });
});

describe('render — full projection shape', () => {
  it('when a complete change has proposal sections and checkbox tasks, should project every field', async () => {
    // given: a proposal with all supported sections and CRLF tasks with mixed checkbox states
    // when: the bridge projects the change
    // then: sections map verbatim and commit boundaries keep order and trimmed headings
    const root = makeRoot();
    writeChangeFile(
      root,
      'full-change',
      'proposal.md',
      [
        '# Full change',
        '',
        '## Why',
        'Project the change for RD input.',
        '',
        '## What Changes',
        '- Project proposal sections',
        '- Extract task boundaries',
        '-',
        '',
        '## Out of Scope',
        '- UI changes',
        '',
        '## Dependencies',
        '- openspec-scan-service',
        '',
        '## Risks',
        '- Markdown parsing edge cases',
        '',
        '## Acceptance Criteria',
        '- All sections projected',
        '- Commit boundaries extracted'
      ].join('\n')
    );
    writeChangeFile(
      root,
      'full-change',
      'tasks.md',
      [
        'intro before any heading',
        '## Setup',
        '- [ ] first task',
        '- [x] finished lower',
        '- [X] finished upper',
        '- plain bullet',
        '##   Spaced heading   ',
        '- [ ] spaced task',
        '## Empty',
        'only prose here',
        '## Done only',
        '- [x] done without todos'
      ].join('\r\n')
    );

    const result = await projectOpenSpecToRdInput('full-change', {
      openspecRoot: openspecRootOf(root)
    });

    expect(result).toEqual({
      changeId: 'full-change',
      acceptance: ['All sections projected', 'Commit boundaries extracted'],
      whatChanges: ['Project proposal sections', 'Extract task boundaries'],
      dependencies: ['openspec-scan-service'],
      risks: ['Markdown parsing edge cases'],
      outOfScope: ['UI changes'],
      commitBoundaries: [
        {
          heading: 'Setup',
          todos: ['first task'],
          doneItems: ['finished lower', 'finished upper']
        },
        { heading: 'Spaced heading', todos: ['spaced task'], doneItems: [] },
        { heading: 'Done only', todos: [], doneItems: ['done without todos'] }
      ]
    });
  });

  it('when a task section has only checked items, should retain the boundary', async () => {
    // given: a tasks.md with a single completed item under one heading
    // when: the bridge projects the change
    // then: the boundary survives with an empty todos list
    const root = makeRoot();
    writeChangeFile(root, 'done-only', 'tasks.md', '## Finished\n- [x] shipped\n');
    const result = await projectOpenSpecToRdInput('done-only', {
      openspecRoot: openspecRootOf(root)
    });
    expect(result?.commitBoundaries).toEqual([
      { heading: 'Finished', todos: [], doneItems: ['shipped'] }
    ]);
  });

  it('when proposal sections contain non-bullet lines and empty bullets, should ignore them', async () => {
    // given: a proposal whose What Changes section mixes bullets with prose and empty bullets
    // when: the bridge projects the change
    // then: only non-empty bullet entries survive
    const root = makeRoot();
    writeChangeFile(
      root,
      'bullets',
      'proposal.md',
      [
        '## What Changes',
        '- kept bullet',
        'not a bullet',
        '- ',
        '-',
        '  - nested bullet with spaces',
        '## Acceptance Criteria',
        '- accepted'
      ].join('\n')
    );
    const result = await projectOpenSpecToRdInput('bullets', {
      openspecRoot: openspecRootOf(root)
    });
    expect(result?.whatChanges).toEqual(['kept bullet', 'nested bullet with spaces']);
    expect(result?.acceptance).toEqual(['accepted']);
  });
});
