// tests/unit/services/artifacts/request-artifact-create-branches.test.ts
//
// Branch coverage for createRequestArtifact: role and request-id validation,
// unsafe and date-like session ids with and without a canonical binding,
// dry-run versus apply, numbered writes, duplicate detection by raw name and
// slug, QA marker creation, requestType and callerId projection, explicit and
// ensureSession session resolution, and the injectable clock.
//
// Dimensions covered: behavior, integration, render, a11y.
// All filesystem fixtures live under os.tmpdir().

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { createRequestArtifact } from '../../../../src/services/artifacts/request-artifact-create.js';
import type { RequestArtifactRole } from '../../../../src/services/artifacts/artifact-templates.js';
import { setCurrentSessionBinding } from '../../../../src/services/session/session-manager.js';

declareDimensions('tests/unit/services/artifacts/request-artifact-create-branches.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const SESSION = 'test-session';
const FIXED_CLOCK = '2026-12-22T01:02:03.000Z';
const roots: string[] = [];

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-req-create-'));
  roots.push(root);
  return root;
}

function requestsDir(root: string, session: string, role: string): string {
  return join(root, '.peaks', '_runtime', session, role, 'requests');
}

function sessionDir(root: string, session: string): string {
  return join(root, '.peaks', '_runtime', session);
}

function fixedClock(): string {
  return FIXED_CLOCK;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('behavior — option validation and surface refusals', () => {
  it('when the role is not in the allowed set, should reject with the expected roles list', async () => {
    // given: a valid project root and a bogus role
    // when: createRequestArtifact runs
    // then: it rejects with the role refusal and creates no runtime tree
    const root = tempRoot();
    await expect(
      createRequestArtifact({
        role: 'bogus' as RequestArtifactRole,
        requestId: 'req-1',
        projectRoot: root,
        sessionId: SESSION
      })
    ).rejects.toThrow('Invalid role: bogus (expected prd, ui, rd, qa, sc, design)');
    expect(existsSync(join(root, '.peaks'))).toBe(false);
  });

  it('when the request id is empty or malformed, should reject with the request-id rule', async () => {
    // given: request ids that fail the single-segment pattern
    // when: createRequestArtifact runs for each
    // then: every one rejects naming the invalid id
    const root = tempRoot();
    for (const requestId of ['', '../escape', '-leading-dash', 'has space']) {
      await expect(
        createRequestArtifact({
          role: 'rd',
          requestId,
          projectRoot: root,
          sessionId: SESSION
        })
      ).rejects.toThrow(
        `Invalid request id: ${requestId} (expected letters, digits, dots, underscores, or dashes)`
      );
    }
  });

  it('when the session id is unsafe, should reject before touching the filesystem', async () => {
    // given: traversal and absolute session ids
    // when: createRequestArtifact runs for each
    // then: each rejects with the single-segment refusal
    const root = tempRoot();
    for (const sessionId of ['../escape', '/abs-path']) {
      await expect(
        createRequestArtifact({
          role: 'rd',
          requestId: 'req-1',
          projectRoot: root,
          sessionId
        })
      ).rejects.toThrow('Invalid session id');
    }
    expect(existsSync(join(root, '.peaks'))).toBe(false);
  });
});

describe('a11y — date-like session id hints', () => {
  it('when a date-like session directory is missing and no canonical binding exists, should tell the user to initialize', async () => {
    // given: a missing date-like session id and no project binding
    // when: createRequestArtifact runs
    // then: the error names the missing id, <none> canonical binding and the init hint
    const root = tempRoot();
    const sid = '2026-12-22-session-missing';
    await expect(
      createRequestArtifact({ role: 'rd', requestId: 'req-1', projectRoot: root, sessionId: sid })
    ).rejects.toThrow(
      `session id '${sid}' does not exist in _runtime/. Current canonical binding is '<none>'. Run 'peaks workspace init' to create a new session.`
    );
  });

  it('when a date-like session directory is missing but a canonical binding exists, should offer its id', async () => {
    // given: a canonical project binding and a different missing date-like id
    // when: createRequestArtifact runs
    // then: the error suggests --session-id with the canonical id
    const root = tempRoot();
    const canonical = '2026-12-22-session-canonical';
    setCurrentSessionBinding(root, canonical);
    await expect(
      createRequestArtifact({
        role: 'rd',
        requestId: 'req-1',
        projectRoot: root,
        sessionId: '2026-12-22-session-other'
      })
    ).rejects.toThrow(
      `Use --session-id ${canonical} or run 'peaks workspace init' to create a new session.`
    );
  });

  it('when the date-like session directory exists, should accept the id and scope the artifact there', async () => {
    // given: an existing date-like session directory
    // when: createRequestArtifact runs in dry-run mode
    // then: the result is scoped under that session directory
    const root = tempRoot();
    const sid = '2026-12-22-session-real';
    mkdirSync(sessionDir(root, sid), { recursive: true });

    const result = await createRequestArtifact({
      role: 'rd',
      requestId: 'req-1',
      projectRoot: root,
      sessionId: sid,
      clock: fixedClock
    });

    expect(result.sessionId).toBe(sid);
    expect(result.scopeDir).toBe(sessionDir(root, sid));
    expect(result.path).toBe(join(requestsDir(root, sid, 'rd'), '001-req-1.md'));
  });
});

describe('render — dry-run result, template and projection', () => {
  it('when apply is omitted, should return a dry-run result without writing and without callerId', async () => {
    // given: a fresh project root and an explicit session scope and clock
    // when: createRequestArtifact runs without apply
    // then: the result is unapplied, carries POSIX-shaped content and leaves no files
    const root = tempRoot();
    const result = await createRequestArtifact({
      role: 'rd',
      requestId: '2026-12-22-wave-1',
      projectRoot: root,
      sessionId: SESSION,
      clock: fixedClock
    });

    expect(result).toEqual({
      role: 'rd',
      requestId: '2026-12-22-wave-1',
      sessionId: SESSION,
      path: join(requestsDir(root, SESSION, 'rd'), '001-2026-12-22-wave-1.md'),
      content: result.content,
      applied: false,
      scopeDir: sessionDir(root, SESSION)
    });
    expect('callerId' in result).toBe(false);
    expect(result.content).toContain('# RD Request 2026-12-22-wave-1');
    expect(result.content).toContain(`- created: ${FIXED_CLOCK}`);
    expect(result.content).not.toContain('- type: feature');
    expect(existsSync(result.path)).toBe(false);
    expect(existsSync(requestsDir(root, SESSION, 'rd'))).toBe(false);
  });

  it('when requestType and callerId are supplied, should render the type line and carry callerId', async () => {
    // given: a request with an explicit type and caller id
    // when: createRequestArtifact runs
    // then: the content names the type and the result exposes callerId
    const root = tempRoot();
    const result = await createRequestArtifact({
      role: 'prd',
      requestId: 'typed-req',
      projectRoot: root,
      sessionId: SESSION,
      requestType: 'bugfix',
      callerId: 'caller-42',
      clock: fixedClock
    });

    expect(result.callerId).toBe('caller-42');
    expect('callerId' in result).toBe(true);
    expect(result.content).toContain('- type: bugfix');
    expect(result.content).toContain('- created: 2026-12-22T01:02:03.000Z');
  });

  it('when no session or clock is provided, should create or bind a session and use the system clock', async () => {
    // given: a fresh project root with neither a session option nor a clock
    // when: createRequestArtifact runs
    // then: ensureSession supplies a dated id, the session dir exists and the content has an ISO timestamp
    const root = tempRoot();
    const result = await createRequestArtifact({
      role: 'rd',
      requestId: '2026-12-22-auto-session',
      projectRoot: root
    });

    expect(result.sessionId).toMatch(/^\d{4}-\d{2}-\d{2}-session-[a-z0-9]+$/);
    expect(existsSync(sessionDir(root, result.sessionId))).toBe(true);
    expect(result.applied).toBe(false);
    expect(result.content).toContain('# RD Request 2026-12-22-auto-session');
    expect(result.content).toMatch(/- created: \d{4}-\d{2}-\d{2}T/);
  });
});

describe('behavior — duplicate detection', () => {
  it('when a raw file named after the request id exists, should reject as already existing', async () => {
    // given: a requests directory containing <requestId>.md
    // when: createRequestArtifact runs for that id
    // then: it rejects and names the directory in the message
    const root = tempRoot();
    const dir = requestsDir(root, SESSION, 'rd');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'raw-id.md'), '# existing\n', 'utf8');

    await expect(
      createRequestArtifact({
        role: 'rd',
        requestId: 'raw-id',
        projectRoot: root,
        sessionId: SESSION
      })
    ).rejects.toThrow(
      `A request artifact with id "raw-id" already exists in ${dir}. Remove it before re-running peaks request init.`
    );
  });

  it('when a numbered file with the same lowercase slug exists, should reject as a duplicate', async () => {
    // given: a numbered artifact whose slug matches the mixed-case request id
    // when: createRequestArtifact runs for the mixed-case id
    // then: the slug-aware duplicate check rejects the request
    const root = tempRoot();
    const dir = requestsDir(root, SESSION, 'rd');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, '003-other-id.md'), '# existing\n', 'utf8');

    await expect(
      createRequestArtifact({
        role: 'rd',
        requestId: 'Other-Id',
        projectRoot: root,
        sessionId: SESSION
      })
    ).rejects.toThrow(/already exists/);
  });

  it('when only unrelated markdown files exist, should number the new artifact after in-family files', async () => {
    // given: requests dir with an unrelated markdown file and a numbered file for another id
    // when: createRequestArtifact runs for a fresh id
    // then: numbering ignores the unrelated file and uses max+1
    const root = tempRoot();
    const dir = requestsDir(root, SESSION, 'rd');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'other.md'), '# other\n', 'utf8');
    writeFileSync(join(dir, '002-earlier-id.md'), '# earlier\n', 'utf8');

    const result = await createRequestArtifact({
      role: 'rd',
      requestId: 'fresh-id',
      projectRoot: root,
      sessionId: SESSION,
      clock: fixedClock
    });

    expect(result.path).toBe(join(dir, '003-fresh-id.md'));
    expect(result.applied).toBe(false);
  });
});

describe('integration — apply writes and QA marker', () => {
  it('when apply is true for a non-qa role, should write the numbered file and no QA marker', async () => {
    // given: a fresh project root with an rd request
    // when: createRequestArtifact applies it
    // then: the file exists with the returned content and the qa marker stays absent
    const root = tempRoot();
    const result = await createRequestArtifact({
      role: 'rd',
      requestId: 'written-rd',
      projectRoot: root,
      sessionId: SESSION,
      apply: true,
      clock: fixedClock
    });

    expect(result.applied).toBe(true);
    expect(existsSync(result.path)).toBe(true);
    expect(readFileSync(result.path, 'utf8')).toBe(result.content);
    expect(existsSync(join(sessionDir(root, SESSION), 'qa', '.initiated'))).toBe(false);
  });

  it('when a second artifact is applied in the same scope, should number it next and keep the first', async () => {
    // given: one already-applied request in the scope
    // when: a second different request is applied
    // then: it lands with a 002 prefix and both files remain
    const root = tempRoot();
    const first = await createRequestArtifact({
      role: 'rd',
      requestId: 'first-id',
      projectRoot: root,
      sessionId: SESSION,
      apply: true,
      clock: fixedClock
    });
    const second = await createRequestArtifact({
      role: 'rd',
      requestId: 'second-id',
      projectRoot: root,
      sessionId: SESSION,
      apply: true,
      clock: fixedClock
    });

    expect(first.path.endsWith('001-first-id.md')).toBe(true);
    expect(second.path.endsWith('002-second-id.md')).toBe(true);
    expect(existsSync(first.path)).toBe(true);
    expect(existsSync(second.path)).toBe(true);
  });

  it('when apply is true for a qa role, should also create the empty qa .initiated marker idempotently', async () => {
    // given: two qa requests applied in the same session
    // when: createRequestArtifact runs for each
    // then: the marker is created empty on the first and left intact by the second
    const root = tempRoot();
    const first = await createRequestArtifact({
      role: 'qa',
      requestId: 'qa-one',
      projectRoot: root,
      sessionId: SESSION,
      apply: true,
      clock: fixedClock
    });
    const marker = join(sessionDir(root, SESSION), 'qa', '.initiated');
    expect(existsSync(marker)).toBe(true);
    expect(readFileSync(marker, 'utf8')).toBe('');
    const second = await createRequestArtifact({
      role: 'qa',
      requestId: 'qa-two',
      projectRoot: root,
      sessionId: SESSION,
      apply: true,
      clock: fixedClock
    });

    expect(first.applied).toBe(true);
    expect(second.applied).toBe(true);
    expect(existsSync(marker)).toBe(true);
    expect(second.path.endsWith('002-qa-two.md')).toBe(true);
  });
});
