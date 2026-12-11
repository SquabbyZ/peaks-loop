// tests/unit/services/dispatch/code-gate-dispatch-window.test.ts
//
// The one filesystem read behind the code-gate's dispatch window. It answers
// `true` only for an `rd` / `qa` / `ui` entry in `queued`, `running` or
// `finalizing` in the canonical session's active-dispatches index. A missing,
// corrupt or unreadable index, a terminal status, a non-implementer role and an
// absent session are all `false` — the window is closed.
//
// Dimensions covered:
//   - behavior:    the role / status / index-state matrix
//   - integration: a real index file under a temp project root
//   - render:      omitted — the function returns one boolean
//   - a11y:        omitted — there is no human-facing text at this layer

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { activeDispatchIndexPath } from '~/src/services/dispatch/active-dispatch-index.js';
import { isDispatchWindowOpen } from '~/src/services/dispatch/code-gate-dispatch-window.js';

declareDimensions(
  'tests/unit/services/dispatch/code-gate-dispatch-window.test.ts',
  ['behavior', 'integration'],
  [
    { dim: 'render', reason: 'the function returns one boolean' },
    { dim: 'a11y', reason: 'there is no human-facing text at this layer' }
  ]
);

const SESSION = '2026-12-11-session-window-unit';
const roots: string[] = [];

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

function project(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-dispatch-window-'));
  roots.push(root);
  return root;
}

function writeEntries(
  root: string,
  entries: ReadonlyArray<{ role: string; status: string }>
): void {
  const indexPath = activeDispatchIndexPath(root, SESSION);
  mkdirSync(dirname(indexPath), { recursive: true });
  const index: Record<string, unknown> = {};
  entries.forEach((entry, i) => {
    const recordPath = join(dirname(indexPath), `dispatch-${i}.json`);
    index[recordPath] = {
      recordPath,
      requestId: `rid-${i}`,
      role: entry.role,
      batchId: 'batch-unit',
      createdAt: '2026-12-11T00:00:00.000Z',
      status: entry.status
    };
  });
  writeFileSync(indexPath, JSON.stringify(index));
}

describe('isDispatchWindowOpen — the role and status matrix', () => {
  it('when an rd, qa or ui dispatch is queued, running or finalizing, should open', () => {
    // given: one implementer dispatch per open status
    // when: the window is computed
    // then: every combination is open
    for (const role of ['rd', 'qa', 'ui']) {
      for (const status of ['queued', 'running', 'finalizing']) {
        const root = project();
        writeEntries(root, [{ role, status }]);
        expect(isDispatchWindowOpen(root, SESSION)).toBe(true);
      }
    }
  });

  it('when only a non-implementer dispatch is active, should stay closed', () => {
    // given: one prd, txt or sc entry in an open status
    // when: the window is computed
    // then: the role limit keeps it closed
    for (const role of ['prd', 'txt', 'sc']) {
      const root = project();
      writeEntries(root, [{ role, status: 'running' }]);
      expect(isDispatchWindowOpen(root, SESSION)).toBe(false);
    }
  });

  it('when only a terminal dispatch remains, should stay closed', () => {
    // given: one terminal status, including the reaper's stale marker
    // when: the window is computed
    // then: a finished dispatch opens nothing
    for (const status of ['done', 'failed', 'cancelled', 'stale', 'no-execution']) {
      const root = project();
      writeEntries(root, [{ role: 'rd', status }]);
      expect(isDispatchWindowOpen(root, SESSION)).toBe(false);
    }
  });

  it('when one of several entries is an open implementer dispatch, should open', () => {
    // given: terminal and non-implementer rows beside one open qa row
    // when: the window is computed
    // then: one matching row is enough
    const root = project();
    writeEntries(root, [
      { role: 'rd', status: 'done' },
      { role: 'prd', status: 'running' },
      { role: 'qa', status: 'finalizing' }
    ]);
    expect(isDispatchWindowOpen(root, SESSION)).toBe(true);
  });
});

describe('isDispatchWindowOpen — index and session failures', () => {
  it('when the index is missing, should stay closed without throwing', () => {
    // given: a project with no .peaks/_sub_agents index
    // when: the window is computed
    // then: the answer is false
    expect(isDispatchWindowOpen(project(), SESSION)).toBe(false);
  });

  it('when the index is corrupt, should stay closed without throwing', () => {
    // given: an active-dispatches file that is not JSON
    // when: the window is computed
    // then: the parse failure is a closed window, never a throw
    const root = project();
    const indexPath = activeDispatchIndexPath(root, SESSION);
    mkdirSync(dirname(indexPath), { recursive: true });
    writeFileSync(indexPath, '{ not json');
    expect(isDispatchWindowOpen(root, SESSION)).toBe(false);
  });

  it('when the session id is absent, should stay closed without reading the index', () => {
    // given: no canonical session id
    // when: the window is computed against a project with an open rd entry
    // then: no session means no window
    const root = project();
    writeEntries(root, [{ role: 'rd', status: 'running' }]);
    expect(isDispatchWindowOpen(root, null)).toBe(false);
    expect(isDispatchWindowOpen(root, '')).toBe(false);
  });

  it('when the entry belongs to another session, should stay closed', () => {
    // given: an open rd entry under a different session id
    // when: the canonical session's window is computed
    // then: the window is keyed to the canonical session
    const root = project();
    const otherPath = activeDispatchIndexPath(root, '2026-12-11-session-other');
    mkdirSync(dirname(otherPath), { recursive: true });
    writeFileSync(
      otherPath,
      JSON.stringify({
        [otherPath]: {
          recordPath: otherPath,
          requestId: 'rid-other',
          role: 'rd',
          batchId: 'batch-unit',
          createdAt: '2026-12-11T00:00:00.000Z',
          status: 'running'
        }
      })
    );
    expect(isDispatchWindowOpen(root, SESSION)).toBe(false);
  });
});
