// tests/unit/cli/statusline-render-subcommand-project.test.ts
//
// Regression: the hidden `statusline render` subcommand ignored `--project`.
// The bare `peaks statusline --project <dir>` worked, but
// `peaks statusline render --project <dir>` resolved `process.cwd()` instead.
// Under this Commander version the subcommand's first action-callback argument
// is not the parsed option bag (the parent command's action and subcommands
// share one option parser), so `--project` was never read. The fix reads
// `command.opts()`, the same accessor the parent action uses.
//
// This drives the real Commander registration in-process (no subprocess, no
// dist build) and seeds a non-git workspace so the rendered label can only
// come from `--project`.
//
// Dimensions covered: behavior, render, integration.
// Omitted: a11y — the assertion is an ASCII label, not a user-facing error.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { Command } from 'commander';
import { describe, expect, it } from 'vitest';
import { declareDimensions } from '../_setup/4dim-template.js';

import { registerStatusLineCommands } from '~/src/cli/commands/statusline-commands';

declareDimensions(
  'tests/unit/cli/statusline-render-subcommand-project.test.ts',
  ['behavior', 'render', 'integration'],
  [{ dim: 'a11y', reason: 'Asserts an ASCII statusline label; no CLI error surface.' }]
);

const SID = '2026-12-07-session-ab12cd';
const CALLER = '2a5dd5e9-2222-4222-8222-222222222222';

/**
 * A non-git workspace: no `.git`, no `package.json`, no `.peaks/config.json`.
 * It carries the session layout and a live presence lease, exactly as
 * `peaks workspace init` + `peaks skill presence:set` leave a real project.
 */
function makeWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-statusline-project-'));
  const runtimeDir = join(root, '.peaks', '_runtime');
  mkdirSync(runtimeDir, { recursive: true });
  writeFileSync(
    join(runtimeDir, 'session.json'),
    JSON.stringify({ sessionId: SID, projectRoot: root }),
    'utf8'
  );
  const sessionDir = join(runtimeDir, SID);
  mkdirSync(join(sessionDir, 'leases'), { recursive: true });
  writeFileSync(
    join(sessionDir, 'session.json'),
    JSON.stringify({ sessionId: SID, projectRoot: root }),
    'utf8'
  );
  writeFileSync(
    join(sessionDir, `presence-${CALLER}-wf-001.json`),
    JSON.stringify({ stub: true }),
    'utf8'
  );
  writeFileSync(
    join(sessionDir, 'leases', `presence-${CALLER}-wf-001.json`),
    JSON.stringify({
      callerId: CALLER,
      workflowId: 'wf-001',
      graphRef: 'graphs/wf-001.json',
      skill: 'peaks-code',
      depth: 0,
      startedAt: new Date(Date.now() - 60_000).toISOString(),
      lastHeartbeat: new Date().toISOString(),
      status: 'running',
      mode: 'full-auto',
      schemaVersion: 1
    }),
    'utf8'
  );
  return root;
}

async function runStatuslineRender(args: string[], stdinPayload: string): Promise<string> {
  const previousStdin = process.env['PEAKS_STATUSLINE_STDIN'];
  const previousAscii = process.env['PEAKS_STATUSLINE_ASCII'];
  process.env['PEAKS_STATUSLINE_STDIN'] = stdinPayload;
  process.env['PEAKS_STATUSLINE_ASCII'] = '1';
  const chunks: string[] = [];
  try {
    const program = new Command();
    program.exitOverride();
    registerStatusLineCommands(program, {
      stdout: (text) => chunks.push(text),
      stderr: () => undefined
    });
    await program.parseAsync(['node', 'peaks', ...args]);
    return chunks.join('');
  } finally {
    if (previousStdin === undefined) delete process.env['PEAKS_STATUSLINE_STDIN'];
    else process.env['PEAKS_STATUSLINE_STDIN'] = previousStdin;
    if (previousAscii === undefined) delete process.env['PEAKS_STATUSLINE_ASCII'];
    else process.env['PEAKS_STATUSLINE_ASCII'] = previousAscii;
  }
}

describe('Scenario: behavior — `statusline render --project` honors the flag', () => {
  it('when the subcommand gets --project, should render that workspace label', async () => {
    // given: a non-git workspace whose label is the basename of its temp dir
    // when: `statusline render --project <dir>` runs with no stdin cwd
    // then: the rendered line names that workspace, not the process cwd
    const root = makeWorkspace();
    try {
      const out = await runStatuslineRender(
        ['statusline', 'render', '--project', root],
        JSON.stringify({ session_id: 'outer', caller_id: CALLER })
      );
      expect(out).toContain('peaks-code');
      expect(out).toContain(basename(root));
      expect(out).not.toContain('empty');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('when the bare command gets --project, should keep rendering that workspace label', async () => {
    // given: the same non-git workspace, invoked without the `render` subcommand
    // when: `statusline --project <dir>` runs
    // then: the parent action's `command.opts()` still carries the flag
    const root = makeWorkspace();
    try {
      const out = await runStatuslineRender(
        ['statusline', '--project', root],
        JSON.stringify({ session_id: 'outer', caller_id: CALLER })
      );
      expect(out).toContain('peaks-code');
      expect(out).toContain(basename(root));
      expect(out).not.toContain('empty');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
