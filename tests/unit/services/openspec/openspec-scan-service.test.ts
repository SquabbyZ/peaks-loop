// tests/unit/services/openspec/openspec-scan-service.test.ts
//
// Direct coverage for OpenSpec change scanning: root/change presence, change
// summaries, proposal section and bullet parsing, task checkbox progress and
// loading one change detail with its proposal.
//
// Dimensions covered: behavior, integration, render, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  loadOpenSpecChange,
  scanOpenSpec
} from '../../../../src/services/openspec/openspec-scan-service.js';

declareDimensions('tests/unit/services/openspec/openspec-scan-service.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const roots: string[] = [];

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-openspec-scan-'));
  roots.push(root);
  return root;
}

function writeFile(root: string, relativePath: string, content: string): void {
  const full = join(root, relativePath);
  mkdirSync(join(full, '..'), { recursive: true });
  writeFileSync(full, content, 'utf8');
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const PROPOSAL = [
  '# Change: alpha',
  '',
  '## Why',
  '',
  ' Because it matters ',
  '',
  '## What Changes',
  '',
  '- Add a parser',
  '-',
  '- [ ] not a bullet',
  '- [x] also not a bullet',
  '- [X] still not a bullet',
  'plain text',
  '',
  '## Out of Scope',
  '- No UI work',
  '',
  '## Dependencies',
  '- Dep A',
  '',
  '## Risks',
  '- Risk A',
  '',
  '## Acceptance Criteria',
  '- It parses',
  '',
  '## Extra',
  'ignored by proposal parser'
].join('\r\n');

const TASKS = [
  '# Tasks',
  '',
  '## Build',
  '- [ ] todo',
  '- [x] done',
  '- [X] DONE',
  '- plain',
  '',
  '## Empty',
  'no checkboxes here',
  '',
  '## Later',
  '- [ ] next'
].join('\n');

function seedProject(root: string): void {
  writeFile(root, 'openspec/changes/alpha/proposal.md', PROPOSAL);
  writeFile(root, 'openspec/changes/alpha/tasks.md', TASKS);
  writeFile(root, 'openspec/changes/alpha/design.md', '# Design\n');
  mkdirSync(join(root, 'openspec/changes/alpha/specs/cap-a'), { recursive: true });
  mkdirSync(join(root, 'openspec/changes/alpha/specs/cap-b'), { recursive: true });
  writeFile(root, 'openspec/changes/beta/proposal.md', '## Why\nBeta reason\n');
  writeFile(root, 'openspec/changes/gamma/tasks.md', '## Only\n- [x] task\n');
}

describe('behavior — scanOpenSpec reports presence and change summaries', () => {
  it('when the openspec root or changes directory is missing, should report exists accordingly', async () => {
    // given: a root without openspec and one with only the openspec directory
    // when: scanOpenSpec runs
    // then: both return no changes and the right exists flag
    const root = tempRoot();
    const missing = await scanOpenSpec({ openspecRoot: join(root, 'openspec') });
    expect(missing.exists).toBe(false);
    expect(missing.changes).toEqual([]);
    expect(missing.openspecRoot).toBe(join(root, 'openspec'));
    expect(missing.changesRoot).toBe(join(root, 'openspec', 'changes'));
    mkdirSync(join(root, 'openspec'), { recursive: true });
    const empty = await scanOpenSpec({ openspecRoot: join(root, 'openspec') });
    expect(empty.exists).toBe(true);
    expect(empty.changes).toEqual([]);
  });

  it('when changes exist, should summarize paths, specs and task progress for each change', async () => {
    // given: a project with alpha (all files), beta (proposal only) and gamma (tasks only)
    // when: scanOpenSpec runs
    // then: each summary reports the present files and parsed task progress
    const root = tempRoot();
    seedProject(root);
    const report = await scanOpenSpec({ openspecRoot: join(root, 'openspec') });
    expect(report.exists).toBe(true);
    expect(report.changes.map((change) => change.id)).toEqual(['alpha', 'beta', 'gamma']);

    const alpha = report.changes.find((change) => change.id === 'alpha');
    expect(alpha?.paths.proposal).toBe(join(root, 'openspec/changes/alpha/proposal.md'));
    expect(alpha?.paths.tasks).not.toBeNull();
    expect(alpha?.paths.design).not.toBeNull();
    expect(alpha?.specs).toEqual(['cap-a', 'cap-b']);
    expect(alpha?.taskProgress).toEqual({
      totalTodo: 4,
      doneTodo: 2,
      sections: [
        { heading: 'Build', total: 3, done: 2 },
        { heading: 'Later', total: 1, done: 0 }
      ]
    });

    const beta = report.changes.find((change) => change.id === 'beta');
    expect(beta?.paths.tasks).toBeNull();
    expect(beta?.paths.design).toBeNull();
    expect(beta?.specs).toEqual([]);
    expect(beta?.taskProgress).toBeNull();

    const gamma = report.changes.find((change) => change.id === 'gamma');
    expect(gamma?.paths.proposal).toBeNull();
    expect(gamma?.taskProgress?.totalTodo).toBe(1);
  });

  it('when scanOpenSpec is called without an options object, should default to cwd/openspec', async () => {
    // given: no explicit openspec root
    // when: scanOpenSpec runs in the repository cwd
    // then: it resolves cwd/openspec and reports whether it exists
    const report = await scanOpenSpec();
    expect(report.openspecRoot).toBe(join(process.cwd(), 'openspec'));
    expect(report.changesRoot).toBe(join(process.cwd(), 'openspec', 'changes'));
  });
});

describe('integration — loadOpenSpecChange reads one change detail', () => {
  it('when the change exists, should return the summary plus parsed proposal sections', async () => {
    // given: the alpha change with every file
    // when: loadOpenSpecChange runs
    // then: the proposal object carries every parsed list while checkboxes are excluded
    const root = tempRoot();
    seedProject(root);
    const detail = await loadOpenSpecChange('alpha', { openspecRoot: join(root, 'openspec') });
    expect(detail?.id).toBe('alpha');
    expect(detail?.proposal).toEqual({
      why: 'Because it matters',
      whatChanges: ['Add a parser'],
      outOfScope: ['No UI work'],
      dependencies: ['Dep A'],
      risks: ['Risk A'],
      acceptanceCriteria: ['It parses']
    });
    expect(detail?.taskProgress?.doneTodo).toBe(2);
  });

  it('when a change has no proposal file, should return a null proposal', async () => {
    // given: the gamma change with only tasks.md
    // when: loadOpenSpecChange runs
    // then: summary exists and proposal is null
    const root = tempRoot();
    seedProject(root);
    const detail = await loadOpenSpecChange('gamma', { openspecRoot: join(root, 'openspec') });
    expect(detail?.proposal).toBeNull();
    expect(detail?.paths.proposal).toBeNull();
  });

  it('when the change directory is missing, should return null', async () => {
    // given: a scanned project without the requested change
    // when: loadOpenSpecChange runs
    // then: it returns null rather than throwing
    const root = tempRoot();
    seedProject(root);
    expect(
      await loadOpenSpecChange('missing', { openspecRoot: join(root, 'openspec') })
    ).toBeNull();
  });

  it('when loadOpenSpecChange is called without options, should default to cwd/openspec', async () => {
    // given: no explicit openspec root
    // when: loading a missing id
    // then: the default root is used and the absent directory yields null
    expect(await loadOpenSpecChange('absent-default-root')).toBeNull();
  });
});

describe('render — summaries preserve stable shapes', () => {
  it('when proposal sections are absent, should render empty arrays and empty why', async () => {
    // given: a proposal with only a Why heading and no sections
    // when: loaded
    // then: missing sections default to empty content
    const root = tempRoot();
    writeFile(root, 'openspec/changes/minimal/proposal.md', '# Change\n\n## Why\n');
    const detail = await loadOpenSpecChange('minimal', { openspecRoot: join(root, 'openspec') });
    expect(detail?.proposal).toEqual({
      why: '',
      whatChanges: [],
      outOfScope: [],
      dependencies: [],
      risks: [],
      acceptanceCriteria: []
    });
  });

  it('when a tasks file has no checkbox sections, should report zero totals with no sections', async () => {
    // given: a tasks file whose headings hold no checkboxes
    // when: scanned
    // then: task progress totals are zero and sections stays empty
    const root = tempRoot();
    writeFile(root, 'openspec/changes/plain/tasks.md', '## Notes\ntext only\n');
    const report = await scanOpenSpec({ openspecRoot: join(root, 'openspec') });
    expect(report.changes[0]?.taskProgress).toEqual({
      totalTodo: 0,
      doneTodo: 0,
      sections: []
    });
  });
});

describe('a11y — callers get explicit empty results instead of exceptions', () => {
  it('when a change directory is absent, should return empty summaries without throwing', async () => {
    // given: an openspec root whose changes directory is empty
    // when: scanned
    // then: the report is successful with an empty list
    const root = tempRoot();
    mkdirSync(join(root, 'openspec', 'changes'), { recursive: true });
    const report = await scanOpenSpec({ openspecRoot: join(root, 'openspec') });
    expect(report).toEqual({
      openspecRoot: join(root, 'openspec'),
      changesRoot: join(root, 'openspec', 'changes'),
      exists: true,
      changes: []
    });
  });
});
