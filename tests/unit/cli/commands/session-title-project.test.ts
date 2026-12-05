// tests/unit/cli/commands/session-title-project.test.ts
//
// F7: `peaks session title` only worked from the target project's cwd, so an
// orchestrator had to switch cwd to title another repo's session. `--project`
// names the root explicitly; without it the command keeps its pre-F7 behavior
// (git root or cwd).
//
// Dimensions covered:
//   - behavior:    --project targets another root; omitted keeps cwd
//   - integration: the real registered command writes session.json on disk
//   - render:      the envelope carries the title
//   - a11y:        OMITTED (the envelope is the machine surface)

import { Command } from 'commander';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { registerSessionTitleCommand } from '../../../../src/cli/commands/core/session-verb-commands.js';

declareDimensions(
  'tests/unit/cli/commands/session-title-project.test.ts',
  ['behavior', 'integration', 'render'],
  [{ dim: 'a11y', reason: 'the CLI envelope is the machine surface; no separate human surface' }]
);

const SID = '2026-12-06-session-f7';
const TITLE = 'batch 5 session';
const otherRoots: string[] = [];
const ws = withTmpWorkspacePerTest('peaks-session-title-');

beforeEach(() => {
  process.exitCode = undefined;
});

afterEach(() => {
  process.exitCode = undefined;
  while (otherRoots.length > 0) {
    const root = otherRoots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

function makeOtherRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-session-title-other-'));
  otherRoots.push(root);
  return root;
}

async function runTitle(extra: readonly string[]): Promise<string> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  const session = program.command('session');
  registerSessionTitleCommand(session, io);
  await program.parseAsync(['session', 'title', SID, TITLE, ...extra, '--json'], {
    from: 'user'
  });
  return captured.text();
}

function sessionJson(root: string): { title?: string } {
  return JSON.parse(
    readFileSync(join(root, '.peaks', '_runtime', SID, 'session.json'), 'utf8')
  ) as { title?: string };
}

describe('Scenario: behavior — --project chooses the target root', () => {
  it("when --project names another root, should write that root's session title", async () => {
    // given: an explicit project root that is not the cwd
    // when: `session title` runs with --project
    // then: the other root's session.json carries the title
    const other = makeOtherRoot();

    const text = await runTitle(['--project', other]);

    expect(JSON.parse(text)).toMatchObject({ ok: true, data: { sessionId: SID, title: TITLE } });
    expect(sessionJson(other).title).toBe(TITLE);
  });

  it('when --project is omitted, should keep the cwd behavior', async () => {
    // given: no project flag and a cwd that is a project root
    // when: `session title` runs
    // then: the title lands under the cwd's .peaks tree
    const text = await runTitle([]);

    expect(JSON.parse(text)).toMatchObject({ ok: true, data: { title: TITLE } });
    expect(sessionJson(ws().path).title).toBe(TITLE);
  });

  it('when --project points at the cwd, should be equivalent to omitting it', async () => {
    // given: the cwd passed explicitly
    // when: `session title` runs
    // then: the same file is written once with the same title
    const text = await runTitle(['--project', ws().path]);

    expect(JSON.parse(text)).toMatchObject({ ok: true, data: { title: TITLE } });
    expect(sessionJson(ws().path).title).toBe(TITLE);
  });
});
