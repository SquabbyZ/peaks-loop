// tests/unit/cli/commands/standards-init-command.test.ts
//
// `peaks standards init|update` through the registered Commander commands
// against temp project directories. Verifies flag refusals, IDE validation,
// preview/apply writes, review-required responses, and failure envelopes.
//
// Dimensions covered: behavior, render, integration, a11y.

import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';

const sandbox = vi.hoisted(() => ({ home: '' }));

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>();
  return { ...actual, homedir: () => sandbox.home };
});

import { registerStandardsInitCommands } from '../../../../src/cli/commands/core/standards-init-command.js';

declareDimensions('tests/unit/cli/commands/standards-init-command.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

let ws: TmpWorkspace;
let project: string;
let savedExitCode: number | string | null | undefined;

beforeEach(() => {
  ws = useTmpWorkspace('peaks-standards-cmd-');
  sandbox.home = join(ws.path, 'home');
  mkdirSync(sandbox.home, { recursive: true });
  project = join(ws.path, 'project');
  mkdirSync(project, { recursive: true });
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  cleanupTmpWorkspace();
});

async function run(args: readonly string[]): Promise<{
  stdout: string[];
  stderr: string[];
  exitCode: number;
  envelope: Record<string, unknown>;
}> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  const standards = program.command('standards');
  registerStandardsInitCommands(standards, io);
  await program.parseAsync(['node', 'peaks', 'standards', ...args], { from: 'node' });
  const last = captured.stdout[captured.stdout.length - 1] ?? '{}';
  let envelope: Record<string, unknown> = {};
  try {
    envelope = JSON.parse(last) as Record<string, unknown>;
  } catch {
    envelope = {};
  }
  return {
    stdout: captured.stdout,
    stderr: captured.stderr,
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0,
    envelope
  };
}

describe('(behavior) standards init and update flags', () => {
  it('when init gets both --dry-run and --apply, should refuse with INVALID_STANDARDS_INIT_FLAGS', async () => {
    // given: a temp project and both conflicting flags on standards init
    // when: standards init runs with --json
    // then: it exits 1 with the flag-conflict code and writes nothing
    const res = await run(['init', '--project', project, '--dry-run', '--apply', '--json']);
    expect(res.exitCode).toBe(1);
    expect(res.envelope).toMatchObject({
      ok: false,
      command: 'standards.init',
      code: 'INVALID_STANDARDS_INIT_FLAGS'
    });
    expect(existsSync(join(project, 'AGENTS.md'))).toBe(false);
  });

  it('when update gets both --dry-run and --apply, should refuse with INVALID_STANDARDS_UPDATE_FLAGS', async () => {
    // given: a temp project and both conflicting flags on standards update
    // when: standards update runs with --json
    // then: it exits 1 with the update-specific flag-conflict code
    const res = await run(['update', '--project', project, '--dry-run', '--apply', '--json']);
    expect(res.exitCode).toBe(1);
    expect(res.envelope).toMatchObject({
      ok: false,
      command: 'standards.update',
      code: 'INVALID_STANDARDS_UPDATE_FLAGS'
    });
  });

  it('when init gets an unknown --ide, should refuse with UNKNOWN_IDE listing the registry', async () => {
    // given: an IDE id that is not registered
    // when: standards init runs with --ide not-a-real-ide
    // then: it exits 1 before any service call and offers the supported ids
    const res = await run(['init', '--project', project, '--ide', 'not-a-real-ide', '--json']);
    expect(res.exitCode).toBe(1);
    expect(res.envelope).toMatchObject({
      ok: false,
      command: 'standards.init',
      code: 'UNKNOWN_IDE',
      data: { ide: 'not-a-real-ide' }
    });
    expect((res.envelope['data'] as Record<string, unknown>)['supportedIdeIds']).toContain(
      'claude-code'
    );
  });

  it('when update gets an unknown --ide, should refuse with UNKNOWN_IDE', async () => {
    // given: an IDE id that is not registered
    // when: standards update runs with --ide nope
    // then: it exits 1 with UNKNOWN_IDE and the update command name
    const res = await run(['update', '--project', project, '--ide', 'nope', '--json']);
    expect(res.exitCode).toBe(1);
    expect(res.envelope).toMatchObject({
      ok: false,
      command: 'standards.update',
      code: 'UNKNOWN_IDE'
    });
  });
});

describe('(integration) standards init and update writes', () => {
  it('when init runs without --ide in a fresh project, should preview the planned writes', async () => {
    // given: a temp project with no IDE hint and a stderr sink to silence warnings
    // when: standards init runs without --apply
    // then: it succeeds with apply false and leaves files unwritten
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      const res = await run(['init', '--project', project, '--dry-run', '--json']);
      expect(res.exitCode).toBe(0);
      expect(res.envelope).toMatchObject({
        ok: true,
        command: 'standards.init',
        data: { apply: false }
      });
      expect(existsSync(join(project, 'AGENTS.md'))).toBe(false);
    } finally {
      stderrSpy.mockRestore();
    }
  });

  it('when init runs with --apply --language typescript --ide claude-code, should write the constitution files', async () => {
    // given: a fresh project and an explicit registered IDE plus language
    // when: standards init applies the standards
    // then: AGENTS.md and CLAUDE.md exist and the envelope reports the language
    const res = await run([
      'init',
      '--project',
      project,
      '--language',
      'typescript',
      '--ide',
      'claude-code',
      '--apply',
      '--json'
    ]);
    expect(res.exitCode).toBe(0);
    expect(res.envelope).toMatchObject({
      ok: true,
      command: 'standards.init',
      data: { apply: true, language: 'typescript' }
    });
    expect(existsSync(join(project, 'AGENTS.md'))).toBe(true);
    expect(existsSync(join(project, 'CLAUDE.md'))).toBe(true);
  });

  it('when update runs on a fresh project, should return an ok summary without review suggestions', async () => {
    // given: a fresh project with no conflicting AGENTS.md
    // when: standards update runs with --apply and a registered IDE
    // then: it exits 0 with an ok standards.update envelope
    const res = await run([
      'update',
      '--project',
      project,
      '--ide',
      'claude-code',
      '--apply',
      '--json'
    ]);
    expect(res.exitCode).toBe(0);
    expect(res.envelope).toMatchObject({ ok: true, command: 'standards.update' });
    const data = res.envelope['data'] as Record<string, unknown>;
    expect(data['reviewSuggestions']).toEqual([]);
  });

  it('when AGENTS.md carries a differing managed block, should fail update with STANDARDS_UPDATE_REVIEW_REQUIRED', async () => {
    // given: an AGENTS.md whose managed block differs from the generated one
    // when: standards update runs
    // then: it exits 1 with the review-required code and the suggestions
    writeFileSync(
      join(project, 'AGENTS.md'),
      '# Custom\n\n<!-- peaks-standards:index:start -->\n\nHand-edited block.\n',
      'utf8'
    );
    const res = await run(['update', '--project', project, '--ide', 'claude-code', '--json']);
    expect(res.exitCode).toBe(1);
    expect(res.envelope).toMatchObject({
      ok: false,
      command: 'standards.update',
      code: 'STANDARDS_UPDATE_REVIEW_REQUIRED'
    });
    const data = res.envelope['data'] as Record<string, unknown>;
    expect((data['reviewSuggestions'] as string[]).length).toBeGreaterThan(0);
  });
});

describe('(a11y) standards failure envelopes', () => {
  it('when init targets a missing project path, should fail with STANDARDS_INIT_FAILED', async () => {
    // given: a project path that does not exist
    // when: standards init runs
    // then: it exits 1 with STANDARDS_INIT_FAILED and recovery guidance
    const missing = join(ws.path, 'does-not-exist');
    const res = await run(['init', '--project', missing, '--json']);
    expect(res.exitCode).toBe(1);
    expect(res.envelope).toMatchObject({
      ok: false,
      command: 'standards.init',
      code: 'STANDARDS_INIT_FAILED'
    });
    const actions = res.envelope['nextActions'] as string[];
    expect(actions[0]).toContain('Check the project path');
  });

  it('when update targets a missing project path, should fail with STANDARDS_UPDATE_FAILED', async () => {
    // given: a project path that does not exist
    // when: standards update runs
    // then: it exits 1 with STANDARDS_UPDATE_FAILED and recovery guidance
    const missing = join(ws.path, 'does-not-exist');
    const res = await run(['update', '--project', missing, '--json']);
    expect(res.exitCode).toBe(1);
    expect(res.envelope).toMatchObject({
      ok: false,
      command: 'standards.update',
      code: 'STANDARDS_UPDATE_FAILED'
    });
    const actions = res.envelope['nextActions'] as string[];
    expect(actions[0]).toContain('Check the project path');
  });
});
