// tests/unit/cli/commands/prd-handoff-verify-project.test.ts
//
// F18: `peaks prd handoff verify` required an absolute path (or a cwd inside
// the target project), unlike its siblings. `--project` resolves a relative
// `--path` against the named root; without it the pre-F18 behavior is kept.
//
// Dimensions covered:
//   - behavior:    relative path + --project, absolute path unchanged
//   - integration: a real handoff written then re-verified through the CLI
//   - a11y:        the refusal code a caller keys on
//   - render:      the envelope carries the resolved path

import { Command } from 'commander';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { registerPrdCommands } from '../../../../src/cli/commands/prd-commands.js';
import { resolveHandoffReadPath } from '../../../../src/cli/commands/prd-handoff-version-input.js';

declareDimensions('tests/unit/cli/commands/prd-handoff-verify-project.test.ts', [
  'behavior',
  'integration',
  'a11y',
  'render'
]);

const SID = '2026-12-06-session-f18';
const RID = '2026-12-06-handoff-verify-project';
const BODY = '# Handoff\n\n- confirmed body\n';

const roots: string[] = [];
const ws = withTmpWorkspacePerTest('peaks-handoff-verify-');
let argvBefore: string[];

beforeEach(() => {
  argvBefore = [...process.argv];
  process.exitCode = undefined;
});

afterEach(() => {
  process.argv = argvBefore;
  process.exitCode = undefined;
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-handoff-verify-root-'));
  roots.push(root);
  return root;
}

function mountProgram(): ReturnType<typeof makeCapturedIo> & { program: Command } {
  const captured = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerPrdCommands(program, captured.io);
  return { ...captured, program };
}

async function run(args: readonly string[]): Promise<string> {
  const { program, captured } = mountProgram();
  process.argv = ['node', 'peaks', ...args];
  await program.parseAsync(args, { from: 'user' });
  return captured.text();
}

function relativeHandoffPath(): string {
  return join('.peaks', '_runtime', SID, 'prd', `handoff-${RID}.md`);
}

async function initHandoff(root: string): Promise<string> {
  const text = await run([
    'prd',
    'handoff',
    'init',
    '--rid',
    RID,
    '--sid',
    SID,
    '--body',
    BODY,
    '--project',
    root,
    '--apply',
    '--json'
  ]);
  const envelope = JSON.parse(text) as { data?: { path?: string } };
  return envelope.data?.path ?? '';
}

describe('Scenario: behavior — --project resolves a relative --path', () => {
  it('when --project is given with a relative path, should verify the handoff', async () => {
    // given: a handoff written under an explicit root
    // when: verify is called with the SAME root and a relative --path
    // then: the hash verifies and the envelope names the resolved absolute path
    const root = makeRoot();
    const absolute = await initHandoff(root);

    const text = await run([
      'prd',
      'handoff',
      'verify',
      '--path',
      relativeHandoffPath(),
      '--project',
      root,
      '--json'
    ]);

    expect(JSON.parse(text)).toMatchObject({ ok: true, data: { ok: true, path: absolute } });
  });

  it('when --project is omitted but --path is absolute, should keep the old behavior', async () => {
    // given: an absolute path and no project flag (the pre-F18 shape)
    // when: verify runs
    // then: it verifies exactly as before
    const root = makeRoot();
    const absolute = await initHandoff(root);

    const text = await run(['prd', 'handoff', 'verify', '--path', absolute, '--json']);

    expect(JSON.parse(text)).toMatchObject({ ok: true, data: { ok: true } });
  });

  it('when --project is omitted with a relative path, should refuse rather than guess', async () => {
    // given: a relative path whose target is not under the cwd
    // when: verify runs without --project
    // then: the stable refusal code is reported and the exit code is 1
    const root = makeRoot();
    await initHandoff(root);

    const text = await run(['prd', 'handoff', 'verify', '--path', relativeHandoffPath(), '--json']);

    expect(JSON.parse(text)).toMatchObject({
      ok: false,
      code: 'HANDOFF_VERIFY_FAILED'
    });
    expect(process.exitCode).toBe(1);
  });
});

describe('Scenario: integration — the path resolver is the one rule', () => {
  it('when the path is relative and a project is given, should join them', () => {
    // given: a relative handoff path and a project root
    // when: the resolver runs
    // then: the result is the project-relative absolute path
    const project = join(tmpdir(), 'peaks-resolver-project');

    expect(resolveHandoffReadPath(join('.peaks', 'x.md'), project)).toBe(
      join(project, '.peaks', 'x.md')
    );
  });

  it('when the path is absolute, should leave it untouched', () => {
    // given: an absolute path and a different project root
    // when: the resolver runs
    // then: the absolute path wins
    const absolute = join(tmpdir(), 'peaks-resolver-absolute', 'handoff.md');

    expect(resolveHandoffReadPath(absolute, join(tmpdir(), 'other-project'))).toBe(absolute);
  });

  it('when no project is given, should return the path unchanged', () => {
    // given: a relative path and no project root
    // when: the resolver runs
    // then: the pre-F18 value comes back
    expect(resolveHandoffReadPath('.peaks/x.md')).toBe('.peaks/x.md');
  });
});
