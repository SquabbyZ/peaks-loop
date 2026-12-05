// tests/unit/services/workspace/multi-project-registry.test.ts
//
// F3 (G29): a session id is project-scoped. The second project a caller opens
// gets a NAMED notice carrying the other project/session pairs, instead of a
// silent second id.
//
// Dimensions covered:
//   - behavior:    first project (silent) vs second project (named notice)
//   - integration: a real registry file under an injected home store
//   - render:      the notice names both projects and both session ids
//   - a11y:        the stable MULTI_PROJECT_SESSION code

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import {
  MULTI_PROJECT_SESSION_CODE,
  recordProjectSession
} from '../../../../src/services/workspace/multi-project-registry.js';

declareDimensions('tests/unit/services/workspace/multi-project-registry.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const CALLER_ID = 'claude-session-abc123';

describe('Scenario: behavior — the first project is silent, the second is named', () => {
  const ws = withTmpWorkspacePerTest('peaks-mp-projects-');

  it('when the caller has no other project, should return no notice', () => {
    // given: a fresh home store and one project
    // when: its session is recorded
    // then: there is nothing to report
    const home = mkdtempSync(join(tmpdir(), 'peaks-mp-home-'));
    const notice = recordProjectSession({
      projectRoot: ws().path,
      sessionId: '2026-12-06-session-aaaaaa',
      callerId: CALLER_ID,
      home
    });

    expect(notice).toBeNull();
    rmSync(home, { recursive: true, force: true });
  });

  it('when the caller already bound another project, should return the named notice', () => {
    // given: the same caller bound in one project
    // when: a second project records its session
    // then: the notice names both projects and both ids
    const home = mkdtempSync(join(tmpdir(), 'peaks-mp-home-'));
    const secondRoot = mkdtempSync(join(tmpdir(), 'peaks-mp-second-'));
    recordProjectSession({
      projectRoot: ws().path,
      sessionId: '2026-12-06-session-aaaaaa',
      callerId: CALLER_ID,
      home
    });

    const notice = recordProjectSession({
      projectRoot: secondRoot,
      sessionId: '2026-12-06-session-bbbbbb',
      callerId: CALLER_ID,
      home
    });

    expect(notice?.code).toBe(MULTI_PROJECT_SESSION_CODE);
    expect(notice?.otherProjects).toHaveLength(1);
    expect(notice?.otherProjects[0]?.projectRoot).toBe(ws().path);
    expect(notice?.message).toContain('2026-12-06-session-bbbbbb');
    rmSync(home, { recursive: true, force: true });
    rmSync(secondRoot, { recursive: true, force: true });
  });

  it('when the same project re-initializes, should not count itself as another project', () => {
    // given: a project already recorded
    // when: the same project records a new session
    // then: it is an update, not a multi-project notice
    const home = mkdtempSync(join(tmpdir(), 'peaks-mp-home-'));
    recordProjectSession({
      projectRoot: ws().path,
      sessionId: '2026-12-06-session-aaaaaa',
      callerId: CALLER_ID,
      home
    });

    const notice = recordProjectSession({
      projectRoot: ws().path,
      sessionId: '2026-12-06-session-cccccc',
      callerId: CALLER_ID,
      home
    });

    expect(notice).toBeNull();
    rmSync(home, { recursive: true, force: true });
  });
});

describe('Scenario: integration — a vanished project is pruned', () => {
  const ws = withTmpWorkspacePerTest('peaks-mp-prune-');

  it('when the other project directory is gone, should not announce it', () => {
    // given: a recorded project whose directory is then removed
    // when: a new project records its session
    // then: the stale entry is pruned and no notice is emitted
    const home = mkdtempSync(join(tmpdir(), 'peaks-mp-home-'));
    const gone = mkdtempSync(join(tmpdir(), 'peaks-mp-gone-'));
    recordProjectSession({
      projectRoot: gone,
      sessionId: '2026-12-06-session-dddddd',
      callerId: CALLER_ID,
      home
    });
    rmSync(gone, { recursive: true, force: true });

    const notice = recordProjectSession({
      projectRoot: ws().path,
      sessionId: '2026-12-06-session-eeeeee',
      callerId: CALLER_ID,
      home
    });

    expect(notice).toBeNull();
    rmSync(home, { recursive: true, force: true });
  });
});

describe('Scenario: a11y — the notice carries a stable code and names the semantics', () => {
  const ws = withTmpWorkspacePerTest('peaks-mp-a11y-');

  it('when the notice is rendered, should state that sids are project-scoped', () => {
    // given: two recorded projects
    // when: the second notice is read
    // then: the code and the project-scoped sentence are both present
    const home = mkdtempSync(join(tmpdir(), 'peaks-mp-home-'));
    const secondRoot = mkdtempSync(join(tmpdir(), 'peaks-mp-second-'));
    recordProjectSession({
      projectRoot: ws().path,
      sessionId: '2026-12-06-session-aaaaaa',
      callerId: CALLER_ID,
      home
    });

    const notice = recordProjectSession({
      projectRoot: secondRoot,
      sessionId: '2026-12-06-session-bbbbbb',
      callerId: CALLER_ID,
      home
    });

    expect(notice?.code).toBe('MULTI_PROJECT_SESSION');
    expect(notice?.message).toContain('project-scoped');
    rmSync(home, { recursive: true, force: true });
    rmSync(secondRoot, { recursive: true, force: true });
  });
});
