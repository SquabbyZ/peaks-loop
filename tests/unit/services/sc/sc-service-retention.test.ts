// tests/unit/services/sc/sc-service-retention.test.ts
//
// Artifact retention validation: slice-id refusal, unconfigured-workspace
// modern-path validation, legacy artifact-set validation, resolved-session
// fallback to the modern file set, and envelope/warning rendering.
// Workspace lookup and session resolution are mocked at module seams; legacy
// artifact trees use real filesystem fixtures under os.tmpdir().
// Dimensions covered: behavior, integration, render, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';

const mocks = vi.hoisted(() => ({
  workspace: null as
    import('../../../../src/services/config/config-types.js').WorkspaceConfig | null,
  resolveArtifactSession: vi.fn()
}));

vi.mock('../../../../src/services/config/config-service.js', () => ({
  getWorkspaceConfigForPath: () => mocks.workspace,
  getWorkspaceConfig: (workspaceId: string) =>
    mocks.workspace?.workspaceId === workspaceId ? mocks.workspace : null,
  getWorkspaceConfigForCurrentPath: () => mocks.workspace
}));

vi.mock('../../../../src/services/sc/sc-service-session-resolver.js', () => ({
  resolveArtifactSession: mocks.resolveArtifactSession
}));

import { validateArtifactRetention } from '../../../../src/services/sc/sc-service-retention.js';
import type { WorkspaceConfig } from '../../../../src/services/config/config-types.js';

declareDimensions('tests/unit/services/sc/sc-service-retention.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const LEGACY_REQUIREMENTS: ReadonlyArray<readonly [string, string]> = [
  ['prd', 'refactor-goal.md'],
  ['rd', 'slice-spec.md'],
  ['rd', 'coverage-report.md'],
  ['rd', 'code-review-report.md'],
  ['rd', 'security-review-report.md'],
  ['rd', 'post-check-dry-run.md'],
  ['qa', 'validation-report.md'],
  ['sc', 'change-impact.json'],
  ['sc', 'retention-boundary.md'],
  ['txt', 'context-capsule.md']
];

const SLICE = 'slice-retention';
const roots: string[] = [];

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-sc-retention-'));
  roots.push(root);
  return root;
}

function writeFileAt(path: string, body = '# artifact\n'): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body, 'utf8');
}

function makeWorkspace(root: string): WorkspaceConfig {
  return {
    workspaceId: 'ws-retention',
    name: 'Retention workspace',
    rootPath: root,
    installedCapabilityIds: []
  };
}

function artifactRootOf(root: string): string {
  return join(root, '.peaks', 'artifacts');
}

function writeLegacySet(
  root: string,
  effectiveSliceId: string,
  entries = LEGACY_REQUIREMENTS
): void {
  const changeDir = join(artifactRootOf(root), '.peaks', effectiveSliceId);
  for (const [folder, file] of entries) {
    writeFileAt(join(changeDir, folder, file));
  }
}

function writeModernSet(projectRoot: string, sessionId: string, sliceId: string): void {
  const sessionDir = join(projectRoot, '.peaks', sessionId);
  for (const rel of [
    'rd/tech-doc.md',
    `qa/test-cases/${sliceId}.md`,
    `qa/test-reports/${sliceId}.md`,
    'txt/handoff.md'
  ]) {
    writeFileAt(join(sessionDir, rel));
  }
}

function resolved(sessionId: string | null, sources: string[] = []): void {
  mocks.resolveArtifactSession.mockReturnValue({
    resolvedSessionId: sessionId,
    candidateSources: sources
  });
}

beforeEach(() => {
  mocks.workspace = null;
  mocks.resolveArtifactSession.mockReset();
  resolved(null);
});

afterEach(() => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('behavior — invalid slice ids and workspace resolution', () => {
  it('when the slice id violates the shared slice pattern, should reject it without resolving a session', () => {
    // given: traversal, empty and dot slice ids in an unconfigured workspace
    // when: validateArtifactRetention runs for each
    // then: each returns the invalid-slice envelope and never consults the resolver
    const cwdRoot = tempRoot();
    vi.spyOn(process, 'cwd').mockReturnValue(cwdRoot);

    for (const sliceId of ['../escape', 'a/b', '', '.', '..']) {
      const result = validateArtifactRetention(sliceId);
      expect(result).toEqual({
        valid: false,
        missingArtifacts: ['Invalid slice id'],
        warnings: [
          'Slice id must stay inside .peaks/_runtime/<session-id> and only contain letters, numbers, dots, underscores, or hyphens'
        ],
        resolvedSessionId: null,
        candidateSources: []
      });
    }
    expect(mocks.resolveArtifactSession).not.toHaveBeenCalled();
  });

  it('when a workspace matches, should resolve the session from the workspace root path', () => {
    // given: a configured workspace root and a valid slice id
    // when: validateArtifactRetention runs
    // then: the resolver receives the workspace rootPath rather than cwd
    const wsRoot = tempRoot();
    const cwdRoot = tempRoot();
    vi.spyOn(process, 'cwd').mockReturnValue(cwdRoot);
    mocks.workspace = makeWorkspace(wsRoot);

    validateArtifactRetention(SLICE);

    expect(mocks.resolveArtifactSession).toHaveBeenCalledWith(wsRoot, SLICE);
  });

  it('when no workspace is configured, should resolve the session from cwd', () => {
    // given: no workspace and a temp cwd
    // when: validateArtifactRetention runs
    // then: the resolver receives cwd as the project root
    const cwdRoot = tempRoot();
    vi.spyOn(process, 'cwd').mockReturnValue(cwdRoot);

    validateArtifactRetention(SLICE);

    expect(mocks.resolveArtifactSession).toHaveBeenCalledWith(cwdRoot, SLICE);
  });
});

describe('behavior — validation without a configured workspace', () => {
  it('when no workspace exists and no session resolves, should report the unconfigured-workspace refusal', () => {
    // given: no workspace and an unresolved session
    // when: validateArtifactRetention runs
    // then: the envelope reports the missing workspace warning and resolution metadata
    vi.spyOn(process, 'cwd').mockReturnValue(tempRoot());
    mocks.resolveArtifactSession.mockReturnValue({
      resolvedSessionId: null,
      candidateSources: ['active-skill', 'session-json']
    });

    const result = validateArtifactRetention(SLICE);

    expect(result).toEqual({
      valid: false,
      missingArtifacts: ['No workspace configured'],
      warnings: ['Cannot validate without a configured workspace'],
      resolvedSessionId: null,
      candidateSources: ['active-skill', 'session-json']
    });
  });

  it('when no workspace exists but the resolved session has the full modern artifact set, should validate cleanly', () => {
    // given: a resolved session directory containing all four modern artifacts
    // when: validateArtifactRetention runs
    // then: the result is valid with no missing artifacts or warnings
    const cwdRoot = tempRoot();
    vi.spyOn(process, 'cwd').mockReturnValue(cwdRoot);
    writeModernSet(cwdRoot, 'sess-modern', SLICE);
    resolved('sess-modern', ['active-skill']);

    const result = validateArtifactRetention(SLICE);

    expect(result).toEqual({
      valid: true,
      missingArtifacts: [],
      warnings: [],
      resolvedSessionId: 'sess-modern',
      candidateSources: ['active-skill']
    });
  });

  it('when no workspace exists and one modern artifact is absent, should list the missing relative path', () => {
    // given: a resolved session directory missing only qa/test-reports/<slice>.md
    // when: validateArtifactRetention runs
    // then: the invalid envelope names exactly the missing relative path
    const cwdRoot = tempRoot();
    vi.spyOn(process, 'cwd').mockReturnValue(cwdRoot);
    const sessionDir = join(cwdRoot, '.peaks', 'sess-partial');
    for (const rel of ['rd/tech-doc.md', `qa/test-cases/${SLICE}.md`, 'txt/handoff.md']) {
      writeFileAt(join(sessionDir, rel));
    }
    resolved('sess-partial', ['session-json']);

    const result = validateArtifactRetention(SLICE);

    expect(result).toEqual({
      valid: false,
      missingArtifacts: [`qa/test-reports/${SLICE}.md`],
      warnings: ['Some required artifact files are missing'],
      resolvedSessionId: 'sess-partial',
      candidateSources: ['session-json']
    });
  });
});

describe('integration — legacy artifacts and workspace validation', () => {
  it('when all legacy artifacts exist and no session resolved, should validate cleanly', () => {
    // given: a workspace whose legacy change dir holds every required artifact
    // when: validateArtifactRetention runs
    // then: legacy presence satisfies every requirement and the envelope is valid
    const root = tempRoot();
    mocks.workspace = makeWorkspace(root);
    writeLegacySet(root, SLICE);

    const result = validateArtifactRetention(SLICE);

    expect(result).toEqual({
      valid: true,
      missingArtifacts: [],
      warnings: [],
      resolvedSessionId: null,
      candidateSources: []
    });
  });

  it('when only part of the legacy artifact set exists, should report every missing legacy path', () => {
    // given: a legacy change dir containing only prd/refactor-goal.md
    // when: validateArtifactRetention runs
    // then: the other nine legacy requirements are listed as missing
    const root = tempRoot();
    mocks.workspace = makeWorkspace(root);
    writeLegacySet(root, SLICE, [['prd', 'refactor-goal.md']]);

    const result = validateArtifactRetention(SLICE);

    expect(result.valid).toBe(false);
    expect(result.warnings).toEqual(['Some required artifact files are missing']);
    expect(result.missingArtifacts).toEqual(
      LEGACY_REQUIREMENTS.map(([folder, file]) => `${folder}/${file}`).filter(
        (rel) => rel !== 'prd/refactor-goal.md'
      )
    );
  });

  it('when a resolved session carries the full modern set and legacy artifacts are absent, should accept the modern set', () => {
    // given: a resolved session with all modern artifacts, one legacy-named file in its dir,
    //        and one legacy-named file under the effective slice dir
    // when: validateArtifactRetention runs
    // then: the modern fallback succeeds and preserves resolution metadata
    const root = tempRoot();
    mocks.workspace = makeWorkspace(root);
    resolved('sess-modern', ['find-fallback']);
    writeModernSet(root, 'sess-modern', SLICE);
    writeFileAt(join(root, '.peaks', 'sess-modern', 'rd', 'slice-spec.md'));
    writeFileAt(join(artifactRootOf(root), '.peaks', 'sess-modern', 'sc', 'change-impact.json'));

    const result = validateArtifactRetention(SLICE);

    expect(result).toEqual({
      valid: true,
      missingArtifacts: [],
      warnings: [],
      resolvedSessionId: 'sess-modern',
      candidateSources: ['find-fallback']
    });
  });

  it('when a resolved session lacks modern artifacts too, should return the legacy missing list', () => {
    // given: a resolved session directory with no modern or legacy artifacts
    // when: validateArtifactRetention runs
    // then: validation fails and reports all ten legacy requirements as missing
    const root = tempRoot();
    mocks.workspace = makeWorkspace(root);
    resolved('sess-empty', ['session-json']);

    const result = validateArtifactRetention(SLICE);

    expect(result).toEqual({
      valid: false,
      missingArtifacts: LEGACY_REQUIREMENTS.map(([folder, file]) => `${folder}/${file}`),
      warnings: ['Some required artifact files are missing'],
      resolvedSessionId: 'sess-empty',
      candidateSources: ['session-json']
    });
  });

  it('when a resolved session exists but every legacy artifact is present, should keep the legacy success path', () => {
    // given: all legacy artifacts present and a resolved session id
    // when: validateArtifactRetention runs
    // then: valid is true and the resolved session is still reported
    const root = tempRoot();
    mocks.workspace = makeWorkspace(root);
    resolved('sess-resolved', ['active-skill']);
    writeLegacySet(root, 'sess-resolved');

    const result = validateArtifactRetention(SLICE);

    expect(result).toEqual({
      valid: true,
      missingArtifacts: [],
      warnings: [],
      resolvedSessionId: 'sess-resolved',
      candidateSources: ['active-skill']
    });
  });
});

describe('render — retention envelope shape', () => {
  it('when validation returns any outcome, should expose the five documented keys', () => {
    // given: an invalid slice id outcome and an unconfigured-workspace outcome
    // when: validateArtifactRetention runs for each
    // then: both envelopes carry exactly the documented five keys
    vi.spyOn(process, 'cwd').mockReturnValue(tempRoot());

    const invalid = validateArtifactRetention('bad/id');
    const unconfigured = validateArtifactRetention(SLICE);

    expect(Object.keys(invalid).sort()).toEqual([
      'candidateSources',
      'missingArtifacts',
      'resolvedSessionId',
      'valid',
      'warnings'
    ]);
    expect(Object.keys(unconfigured).sort()).toEqual([
      'candidateSources',
      'missingArtifacts',
      'resolvedSessionId',
      'valid',
      'warnings'
    ]);
  });
});
