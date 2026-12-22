// tests/unit/services/rd/rd-plan-target-areas.test.ts
//
// Implementation-target-area scan for the RD swarm dry-run planner:
// extraction of repo-relative paths from approved tech artifacts, plus the
// symlink / size / containment refusals around the artifact read.
//
// Dimensions covered:
//   - behavior:    guards, type-guard helper and modulo selection
//   - integration: real filesystem reads through the session architecture dir
// Omitted:
//   - render: no formatted output surface; results are plain string arrays
//   - a11y:   no human-visible text or exit codes in this module

import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  getConcreteTargetAreas,
  hasConcreteTargetAreas,
  selectConcreteTargetArea
} from '../../../../src/services/rd/rd-plan-target-areas.js';
import type { RdSwarmPlanRequest } from '../../../../src/services/rd/rd-plan-types.js';
import type { WorkspaceConfig } from '../../../../src/services/config/config-types.js';
import { getSessionDir } from '../../../../src/services/session/getSessionDir.js';

declareDimensions(
  'tests/unit/services/rd/rd-plan-target-areas.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'returns path arrays only; no formatted output surface' },
    { dim: 'a11y', reason: 'no human-visible text, exit codes, or error rendering' }
  ]
);

const SESSION_ID = '2026-12-22-session-coverage';
const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

function makeArtifactRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-rd-target-'));
  roots.push(root);
  mkdirSync(join(root, '.peaks'), { recursive: true });
  writeFileSync(join(root, '.peaks', 'config.json'), '{}', 'utf8');
  return root;
}

function makeWorkspace(rootPath: string): WorkspaceConfig {
  return { workspaceId: 'ws-1', name: 'tmp', rootPath, installedCapabilityIds: [] };
}

function makeRequest(workspace?: WorkspaceConfig): RdSwarmPlanRequest {
  return {
    skill: 'rd',
    sessionId: SESSION_ID,
    goal: 'raise coverage',
    maxWorkers: 3,
    dryRun: true,
    ...(workspace === undefined ? {} : { workspace })
  };
}

function architectureDir(root: string): string {
  return join(getSessionDir(root, SESSION_ID), 'rd', 'architecture');
}

function writeArtifact(root: string, name: string, content: string): void {
  const dir = architectureDir(root);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), content, 'utf8');
}

describe('Scenario: behavior — target-area helpers and request guards', () => {
  it('when target areas are empty, should report no concrete target areas', () => {
    // given: an empty target-area list
    // when: hasConcreteTargetAreas inspects it
    // then: the guard is false and a non-empty list is true
    expect(hasConcreteTargetAreas([])).toBe(false);
    expect(hasConcreteTargetAreas(['src/a.ts'])).toBe(true);
  });

  it('when index exceeds the list length, should wrap around modulo the length', () => {
    // given: a two-element target-area tuple
    // when: selectConcreteTargetArea is called with several indices
    // then: indices wrap modulo the tuple length
    const areas: [string, ...string[]] = ['src/a.ts', 'src/b.ts'];
    expect(selectConcreteTargetArea(areas, 0)).toBe('src/a.ts');
    expect(selectConcreteTargetArea(areas, 1)).toBe('src/b.ts');
    expect(selectConcreteTargetArea(areas, 2)).toBe('src/a.ts');
    expect(selectConcreteTargetArea(areas, 5)).toBe('src/b.ts');
  });

  it('when the artifact workspace or approval flag is missing, should return an empty list', () => {
    // given: a request with and without a valid workspace plus a missing approval flag
    // when: getConcreteTargetAreas runs on each guard path
    // then: every guard short-circuits to an empty list
    const root = makeArtifactRoot();
    const workspace = makeWorkspace(root);
    const request = makeRequest(workspace);

    expect(getConcreteTargetAreas(request, undefined, true)).toEqual([]);
    expect(getConcreteTargetAreas(request, root, false)).toEqual([]);
    expect(getConcreteTargetAreas(makeRequest(), root, true)).toEqual([]);
  });

  it('when the artifact workspace lacks a config.json, should return an empty list', () => {
    // given: a directory with no .peaks/config.json
    // when: getConcreteTargetAreas validates the planning workspace
    // then: the invalid workspace is refused without throwing
    const root = mkdtempSync(join(tmpdir(), 'peaks-rd-target-nocfg-'));
    roots.push(root);
    expect(getConcreteTargetAreas(makeRequest(makeWorkspace(root)), root, true)).toEqual([]);
    expect(existsSync(join(root, '.peaks'))).toBe(false);
  });

  it('when the session id contains a path separator, should refuse the request', () => {
    // given: a request whose session id attempts traversal
    // when: getConcreteTargetAreas resolves the session directory
    // then: the session-dir guard throws an invalid-session error
    const root = makeArtifactRoot();
    const request: RdSwarmPlanRequest = {
      ...makeRequest(makeWorkspace(root)),
      sessionId: '../escape'
    };
    expect(() => getConcreteTargetAreas(request, root, true)).toThrow(/Invalid session id/);
  });
});

describe('Scenario: integration — artifact extraction from the session tree', () => {
  it('when approved tech docs list target areas, should return normalized unique safe paths', () => {
    // given: frontend/backend/contract docs with valid, duplicate and unsafe entries
    // when: getConcreteTargetAreas scans every required artifact
    // then: only allowed safe repo-relative paths survive, deduplicated in order
    const root = makeArtifactRoot();
    const frontend = [
      '# Frontend tech',
      '',
      '## Implementation target areas',
      '',
      '- `src/alpha.ts` — add module',
      '* packages/app/index.ts (new)',
      '- tests/unit/alpha.test.ts, trailing punctuation',
      '- src/alpha.ts duplicate',
      '- docs/not-allowed.md',
      '- src/../escape.ts',
      '- /abs/path.ts',
      '- C:/win/path.ts',
      '- src/back\\slash.ts',
      '- src/./dot.ts',
      '- src/colon:name.ts',
      '-',
      '',
      '## Other heading',
      '- src/after-section.ts'
    ].join('\n');
    writeArtifact(root, 'frontend-tech-doc.md', frontend);
    writeArtifact(
      root,
      'backend-tech-doc.md',
      '## Implementation target areas\n- `src/alpha.ts`\n- src/beta.ts\n'
    );
    writeArtifact(root, 'contract-tech-doc.md', 'Implementation target areas:\n- `src/gamma.ts`\n');
    writeArtifact(
      root,
      'test-tech-doc.md',
      '### implementation target areas:\n- `tests/unit/gamma.test.ts`\n'
    );
    writeArtifact(
      root,
      'tech-approval-record.md',
      '## Implementation target areas\n- `src/approval.ts`\n'
    );
    writeArtifact(root, 'tech-review-report.md', '# Review report without a target section\n');

    const result = getConcreteTargetAreas(makeRequest(makeWorkspace(root)), root, true);

    expect(result).toEqual([
      'src/alpha.ts',
      'packages/app/index.ts',
      'tests/unit/alpha.test.ts',
      'src/beta.ts',
      'src/gamma.ts',
      'tests/unit/gamma.test.ts'
    ]);
  });

  it('when no tech artifact has a target-area section, should return an empty list', () => {
    // given: architecture docs with unrelated headings only
    // when: getConcreteTargetAreas scans the artifacts
    // then: no candidates are produced
    const root = makeArtifactRoot();
    writeArtifact(root, 'frontend-tech-doc.md', '# Frontend\n\n## Overview\n- `src/a.ts`\n');
    writeArtifact(root, 'backend-tech-doc.md', '# Backend\n');
    expect(getConcreteTargetAreas(makeRequest(makeWorkspace(root)), root, true)).toEqual([]);
  });

  it('when an artifact exceeds the size cap, should be treated as absent', () => {
    // given: an over-cap frontend doc whose section lists a path
    // when: getConcreteTargetAreas reads the artifacts
    // then: the oversized file is ignored and no paths are returned
    const root = makeArtifactRoot();
    const padding = 'x'.repeat(256_001);
    writeArtifact(
      root,
      'frontend-tech-doc.md',
      `${padding}\n## Implementation target areas\n- \`src/too-big.ts\`\n`
    );
    expect(getConcreteTargetAreas(makeRequest(makeWorkspace(root)), root, true)).toEqual([]);
  });

  it('when an artifact path is a directory instead of a file, should ignore it', () => {
    // given: backend-tech-doc.md exists as a directory on disk
    // when: getConcreteTargetAreas reads that artifact
    // then: the non-file is ignored and does not throw
    const root = makeArtifactRoot();
    const dir = architectureDir(root);
    mkdirSync(join(dir, 'backend-tech-doc.md'), { recursive: true });
    writeFileSync(
      join(dir, 'backend-tech-doc.md', 'frontend-tech-doc.md'),
      '## Implementation target areas\n- `src/nested.ts`\n',
      'utf8'
    );
    expect(getConcreteTargetAreas(makeRequest(makeWorkspace(root)), root, true)).toEqual([]);
  });

  it('when a tech artifact is a symlink, should ignore the symlinked file', () => {
    // given: frontend-tech-doc.md is a symlink to a markdown file with a target path
    // when: getConcreteTargetAreas inspects the artifact with lstat
    // then: the symlink is skipped and no paths are returned
    const root = makeArtifactRoot();
    const dir = architectureDir(root);
    mkdirSync(dir, { recursive: true });
    const target = join(root, 'outside.md');
    writeFileSync(target, '## Implementation target areas\n- `src/symlinked.ts`\n', 'utf8');
    try {
      symlinkSync(target, join(dir, 'frontend-tech-doc.md'), 'file');
    } catch {
      return;
    }
    expect(getConcreteTargetAreas(makeRequest(makeWorkspace(root)), root, true)).toEqual([]);
  });

  it('when the session rd directory is a symlink, should refuse the symlinked root', () => {
    // given: the session's rd directory is a symlink to a directory outside the workspace
    // when: getConcreteTargetAreas resolves the artifact root
    // then: the symlinked-root guard returns no paths
    const root = makeArtifactRoot();
    const sessionDir = getSessionDir(root, SESSION_ID);
    mkdirSync(sessionDir, { recursive: true });
    const actualRd = join(root, 'actual-rd');
    mkdirSync(join(actualRd, 'architecture'), { recursive: true });
    writeFileSync(
      join(actualRd, 'architecture', 'frontend-tech-doc.md'),
      '## Implementation target areas\n- `src/escaped.ts`\n',
      'utf8'
    );
    const linkType = process.platform === 'win32' ? 'junction' : 'dir';
    try {
      symlinkSync(actualRd, join(sessionDir, 'rd'), linkType);
    } catch {
      return;
    }
    expect(getConcreteTargetAreas(makeRequest(makeWorkspace(root)), root, true)).toEqual([]);
  });
});
