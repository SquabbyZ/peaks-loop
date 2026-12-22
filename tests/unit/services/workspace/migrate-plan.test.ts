// tests/unit/services/workspace/migrate-plan.test.ts
//
// Per-session migration planning for `peaks workspace migrate`: walks a
// legacy session directory, maps each role subdirectory to a move plan,
// skips transient/system files, routes cross-cutting artifacts to their
// dedicated top-level dir, and falls back to the session change-id.
//
// Dimensions covered:
//   - behavior:    plan classification (skip reason, target, source tier)
//   - integration: real session trees read from disk, nested dirs, contents
// Omitted:
//   - render: no formatted output surface; results are structured objects
//   - a11y:   no human-visible text or exit codes in this module

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { planSession } from '../../../../src/services/workspace/migrate-plan.js';

declareDimensions(
  'tests/unit/services/workspace/migrate-plan.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'no formatted output; results are plain structured objects' },
    { dim: 'a11y', reason: 'no human-visible text or exit codes in this module' }
  ]
);

const SESSION_ID = '2026-06-04-session-89f7cb';

describe('Scenario: behavior — per-file plan classification', () => {
  let root: string;
  let sessionPath: string;
  let peaksRoot: string;

  const writeRel = (rel: string, content = 'text'): void => {
    const abs = join(sessionPath, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf8');
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'peaks-migrate-plan-'));
    sessionPath = join(root, SESSION_ID);
    peaksRoot = join(root, '.peaks');
    mkdirSync(sessionPath, { recursive: true });
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('when a role file has a numbered filename, should plan a retrospective move', async () => {
    // given: a numbered markdown file under the rd role directory
    // when: planSession plans the session
    // then: the file is routed to retrospective/<change-id> via filename-regex
    writeRel('rd/001-alpha.md', 'alpha body');

    const plan = await planSession(SESSION_ID, sessionPath, peaksRoot);

    expect(plan.sessionId).toBe(SESSION_ID);
    expect(plan.path).toBe(sessionPath);
    expect(plan.fallbackChangeId).toBeNull();
    expect(plan.empty).toBe(false);
    expect(plan.files).toEqual([
      {
        from: join(sessionPath, 'rd', '001-alpha.md'),
        to: join(peaksRoot, 'retrospective', 'alpha', 'rd/001-alpha.md'),
        sessionId: SESSION_ID,
        targetSessionId: 'alpha',
        role: 'rd',
        relativePath: 'rd/001-alpha.md',
        source: 'filename-regex'
      }
    ]);
  });

  it('when a file carries no change-id tiers, should skip it as no-change-id', async () => {
    // given: a plain markdown file with no id shape and no requests dir
    // when: planSession plans the session
    // then: the file is skipped in place with reason no-change-id and empty is true
    writeRel('rd/plain.md', 'just text without metadata');

    const plan = await planSession(SESSION_ID, sessionPath, peaksRoot);

    expect(plan.empty).toBe(true);
    expect(plan.files).toHaveLength(1);
    expect(plan.files[0]).toEqual({
      from: join(sessionPath, 'rd', 'plain.md'),
      to: join(sessionPath, 'rd', 'plain.md'),
      sessionId: SESSION_ID,
      targetSessionId: '',
      role: 'rd',
      relativePath: 'rd/plain.md',
      source: null,
      skipped: true,
      skipReason: 'no-change-id'
    });
  });

  it('when a session contains only system files, should skip them as transient-runtime', async () => {
    // given: a system subdirectory holding runtime state files
    // when: planSession plans the session
    // then: each system file is skipped with transient-runtime and session is empty
    writeRel('system/session.json', '{}');
    writeRel('system/progress-spawn.json', '{}');

    const plan = await planSession(SESSION_ID, sessionPath, peaksRoot);

    expect(plan.empty).toBe(true);
    expect(plan.files).toHaveLength(2);
    for (const file of plan.files) {
      expect(file.role).toBe('system');
      expect(file.skipped).toBe(true);
      expect(file.skipReason).toBe('transient-runtime');
      expect(file.source).toBeNull();
      expect(file.to).toBe(file.from);
    }
  });

  it('when a role directory name is unknown, should ignore its files entirely', async () => {
    // given: a directory that is not one of the recognized role dirs
    // when: planSession plans the session
    // then: no plan entry is produced and the session reads as empty
    writeRel('misc/001-orphan.md', 'orphan');

    const plan = await planSession(SESSION_ID, sessionPath, peaksRoot);

    expect(plan.files).toEqual([]);
    expect(plan.empty).toBe(true);
  });

  it('when loose files sit at the session root, should ignore non-directory entries', async () => {
    // given: top-level files directly under the session directory
    // when: planSession plans the session
    // then: only role directories are recursed so no files are planned
    writeFileSync(join(sessionPath, 'session.json'), '{}', 'utf8');
    writeFileSync(join(sessionPath, 'README.md'), 'readme', 'utf8');

    const plan = await planSession(SESSION_ID, sessionPath, peaksRoot);

    expect(plan.files).toEqual([]);
    expect(plan.empty).toBe(true);
  });

  it('when a role file has an H1 change-id, should route by content-h1', async () => {
    // given: an unnumbered file whose first line is a role H1
    // when: planSession plans the session
    // then: the H1 change-id decides the target directory
    writeRel('qa/report.md', '# QA Request: h1-slice\n');

    const plan = await planSession(SESSION_ID, sessionPath, peaksRoot);

    expect(plan.files[0]).toMatchObject({
      to: join(peaksRoot, 'retrospective', 'h1-slice', 'qa/report.md'),
      targetSessionId: 'h1-slice',
      role: 'qa',
      source: 'content-h1'
    });
  });

  it('when a role file has a frontmatter rid, should route by content-frontmatter', async () => {
    // given: an unnumbered file whose body carries a rid metadata line
    // when: planSession plans the session
    // then: the frontmatter rid decides the target directory
    writeRel('prd/req.md', '# Request\n\n- rid: fm-slice\n');

    const plan = await planSession(SESSION_ID, sessionPath, peaksRoot);

    expect(plan.files[0]).toMatchObject({
      to: join(peaksRoot, 'retrospective', 'fm-slice', 'prd/req.md'),
      targetSessionId: 'fm-slice',
      role: 'prd',
      source: 'content-frontmatter'
    });
  });

  it('when per-file tiers fail but requests exist, should route with session fallback', async () => {
    // given: two numbered requests and an unnumbered qa note with plain content
    // when: planSession plans the session
    // then: the newest request supplies the fallback change-id for the qa note
    writeRel('rd/requests/001-old.md', 'old');
    writeRel('rd/requests/002-new.md', 'new');
    writeRel('qa/notes.md', 'plain note');

    const plan = await planSession(SESSION_ID, sessionPath, peaksRoot);
    const qaNote = plan.files.find((f) => f.relativePath === 'qa/notes.md');

    expect(plan.fallbackChangeId).toBe('new');
    expect(qaNote).toMatchObject({
      to: join(peaksRoot, 'retrospective', 'new', 'qa/notes.md'),
      targetSessionId: 'new',
      source: 'session-fallback'
    });
    expect(qaNote?.skipped).toBeUndefined();
  });

  it('when cross-cutting files exist, should route each to its dedicated top-level dir', async () => {
    // given: the three cross-cutting rd filenames inside one session
    // when: planSession plans the session
    // then: each plan targets .peaks/<dedicated-dir>/<relativePath> as cross-cutting
    writeRel('rd/project-scan.md', '# Project Scan: proj\n');
    writeRel('rd/perf-baseline.md', '# Performance Baseline\n');
    writeRel('rd/perf baseline.md', '# Performance Baseline\n');

    const plan = await planSession(SESSION_ID, sessionPath, peaksRoot);
    const byPath = new Map(plan.files.map((f) => [f.relativePath, f]));

    expect(plan.empty).toBe(false);
    expect(byPath.get('rd/project-scan.md')).toMatchObject({
      to: join(peaksRoot, 'project-scan', 'rd/project-scan.md'),
      targetSessionId: 'project-scan',
      role: 'rd',
      source: 'cross-cutting'
    });
    expect(byPath.get('rd/perf-baseline.md')).toMatchObject({
      to: join(peaksRoot, 'perf-baseline', 'rd/perf-baseline.md'),
      targetSessionId: 'perf-baseline',
      role: 'rd',
      source: 'cross-cutting'
    });
    expect(byPath.get('rd/perf baseline.md')).toMatchObject({
      to: join(peaksRoot, 'perf-baseline', 'rd/perf baseline.md'),
      targetSessionId: 'perf-baseline',
      role: 'rd',
      source: 'cross-cutting'
    });
    for (const file of plan.files) {
      expect(file.skipped).toBeUndefined();
    }
  });

  it('when a nested file merely shares a cross-cutting name, should not treat it as cross-cutting', async () => {
    // given: rd/sub/project-scan.md whose relative path is not the cross-cutting one
    // when: planSession plans the session
    // then: it falls through to the normal change-id path and is skipped
    writeRel('rd/sub/project-scan.md', 'plain text');

    const plan = await planSession(SESSION_ID, sessionPath, peaksRoot);

    expect(plan.files[0]).toMatchObject({
      relativePath: 'rd/sub/project-scan.md',
      role: 'rd',
      source: null,
      skipped: true,
      skipReason: 'no-change-id'
    });
  });

  it('when the session directory is empty, should return no files and mark it empty', async () => {
    // given: an empty session directory with no role subdirectories
    // when: planSession plans the session
    // then: the plan has no files and fallback is null
    const plan = await planSession(SESSION_ID, sessionPath, peaksRoot);

    expect(plan.files).toEqual([]);
    expect(plan.empty).toBe(true);
    expect(plan.fallbackChangeId).toBeNull();
  });
});

describe('Scenario: integration — real recursive session tree layout', () => {
  let root: string;
  let sessionPath: string;
  let peaksRoot: string;

  const writeRel = (rel: string, content = 'text'): void => {
    const abs = join(sessionPath, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf8');
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'peaks-migrate-plan-tree-'));
    sessionPath = join(root, SESSION_ID);
    peaksRoot = join(root, '.peaks');
    mkdirSync(sessionPath, { recursive: true });
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('when a mixed legacy tree is planned, should map roles, nested paths, and contents', async () => {
    // given: a session with all five reviewable roles, nested subdirs, system, and unknown dirs
    // when: planSession walks the tree
    // then: every reviewable file is planned with its role and relative path
    writeRel('prd/req.md', '- rid: fm-slice\n');
    writeRel('ui/001-ui.md', 'ui body');
    writeRel('rd/001-rd.md', 'rd body');
    writeRel('qa/001-qa.md', 'qa body');
    writeRel('sc/001-sc.md', 'sc body');
    writeRel('qa/sub/002-nested.md', 'nested body');
    writeRel('system/session.json', '{}');
    writeRel('misc/001-orphan.md', 'orphan');

    const plan = await planSession(SESSION_ID, sessionPath, peaksRoot);
    const sorted = [...plan.files].sort((a, b) => a.relativePath.localeCompare(b.relativePath));
    const roles = new Map(sorted.map((f) => [f.relativePath, f.role]));

    expect(sorted.map((f) => f.relativePath)).toEqual([
      'prd/req.md',
      'qa/001-qa.md',
      'qa/sub/002-nested.md',
      'rd/001-rd.md',
      'sc/001-sc.md',
      'system/session.json',
      'ui/001-ui.md'
    ]);
    expect(roles.get('prd/req.md')).toBe('prd');
    expect(roles.get('ui/001-ui.md')).toBe('ui');
    expect(roles.get('rd/001-rd.md')).toBe('rd');
    expect(roles.get('qa/001-qa.md')).toBe('qa');
    expect(roles.get('qa/sub/002-nested.md')).toBe('qa');
    expect(roles.get('sc/001-sc.md')).toBe('sc');
    expect(roles.get('system/session.json')).toBe('system');
    expect(roles.has('misc/001-orphan.md')).toBe(false);
    for (const file of sorted) {
      expect(file.sessionId).toBe(SESSION_ID);
      expect(file.from).toBe(join(sessionPath, ...file.relativePath.split('/')));
    }
  });

  it('when a mixed tree contains cross-cutting, H1, and fallback files, should resolve each tier', async () => {
    // given: root noise plus requests, a plain note, a cross-cutting file, and an H1 file
    // when: planSession plans the session
    // then: each file lands on the tier its content or path selects
    writeFileSync(join(sessionPath, 'session.json'), '{}', 'utf8');
    writeRel('rd/requests/001-fb.md', 'request body');
    writeRel('qa/notes.md', 'plain note');
    writeRel('rd/project-scan.md', '# Project Scan: proj\n');
    writeRel('system/session.json', '{}');
    writeRel('prd/req.md', '- rid: fm-slice\n');

    const plan = await planSession(SESSION_ID, sessionPath, peaksRoot);
    const byPath = new Map(plan.files.map((f) => [f.relativePath, f]));

    expect(plan.files).toHaveLength(5);
    expect(plan.fallbackChangeId).toBe('fb');
    expect(plan.empty).toBe(false);
    expect(byPath.get('rd/requests/001-fb.md')?.source).toBe('filename-regex');
    expect(byPath.get('qa/notes.md')?.source).toBe('session-fallback');
    expect(byPath.get('qa/notes.md')?.targetSessionId).toBe('fb');
    expect(byPath.get('rd/project-scan.md')?.source).toBe('cross-cutting');
    expect(byPath.get('prd/req.md')?.source).toBe('content-frontmatter');
    expect(byPath.get('system/session.json')?.skipReason).toBe('transient-runtime');
  });
});
