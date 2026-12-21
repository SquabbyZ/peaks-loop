// tests/unit/cli/commands/dispatch-prompt-file.test.ts
//
// F4 (G30): `peaks sub-agent dispatch --prompt-file <path>` reads a multi-line
// or large prompt from disk and produces the same envelope as `--prompt`.
//   - --prompt and --prompt-file are mutually exclusive (exit 1).
//   - a missing/unreadable file exits 1 with PROMPT_FILE_NOT_FOUND.
//   - the file content is the literal prompt (no `@<path>` re-read).
//
// Dimensions covered:
//   - behavior:    the three flag states (file / conflict / missing)
//   - integration: the real registered dispatch action
//   - render:      the envelope sizes and the prompt body
//   - a11y:        the stable refusal codes and exit status

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// CLI subprocess tests: process spawn + git work under full-suite load can
// exceed the default 30s budget without a product defect.
vi.setConfig({ testTimeout: 120_000 });
import { Command } from 'commander';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import { registerSubAgentCommands } from '~/src/cli/commands/sub-agent-commands';
import { parseCliEnvelope } from '~/src/cli/cli-envelope';

declareDimensions('tests/unit/cli/commands/dispatch-prompt-file.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

const SESSION_ID = '2026-12-06-session-74bd69';
const RID = 'rid-prompt-file';
const BRIEF_MARKER = 'F4-PROMPT-FILE-MARKER';

let project: string;

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), 'dispatch-prompt-file-'));
  process.exitCode = undefined;
});

afterEach(() => {
  process.exitCode = undefined;
  try {
    rmSync(project, { recursive: true, force: true });
  } catch {
    // Windows open-handle race on the tmp dir; reapable either way.
  }
});

async function runDispatch(
  extraArgs: readonly string[]
): Promise<{ envelope: ReturnType<typeof parseCliEnvelope>; stdout: string }> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerSubAgentCommands(program, io);
  await program.parseAsync(
    [
      'sub-agent',
      'dispatch',
      'rd',
      ...extraArgs,
      '--request-id',
      RID,
      '--session-id',
      SESSION_ID,
      '--project',
      project,
      '--graph-node',
      'n1',
      '--json'
    ],
    { from: 'user' }
  );
  const stdout = captured.text();
  return { envelope: parseCliEnvelope(stdout.trim()), stdout };
}

describe('Scenario: behavior — a multi-line prompt file is dispatched', () => {
  it('when a prompt file is given, should read it and carry its full size', async () => {
    // given: a multi-line brief on disk
    // when: dispatch reads it with --prompt-file
    // then: the file content is what was dispatched, not the path's length
    const brief = join(project, 'brief.md');
    const body = `# Brief\nline one\n${BRIEF_MARKER}\nline three\n`;
    writeFileSync(brief, body, 'utf8');

    const { envelope, stdout } = await runDispatch(['--prompt-file', brief]);

    expect(envelope.ok).toBe(true);
    expect(envelope.data.originalPromptSize).toBe(body.length);
    expect(envelope.data.originalPromptSize).not.toBe(brief.length);
    expect(stdout).toContain(BRIEF_MARKER);
  });

  it('when the brief begins with @, should NOT re-read it as a file reference', async () => {
    // given: a file whose first character is @
    // when: dispatch reads it with --prompt-file
    // then: the content is literal — the @ is part of the brief
    const brief = join(project, 'at-brief.md');
    const body = '@not-a-file-ref\nsecond line\n';
    writeFileSync(brief, body, 'utf8');

    const { envelope } = await runDispatch(['--prompt-file', brief]);

    expect(envelope.ok).toBe(true);
    expect(envelope.data.originalPromptSize).toBe(body.length);
  });
});

describe('Scenario: integration — mutually exclusive flags are refused', () => {
  it('when both --prompt and --prompt-file are passed, should exit 1 by name', async () => {
    // given: both prompt sources at once
    // when: dispatch parses the argv
    // then: neither silently wins
    const brief = join(project, 'brief.md');
    writeFileSync(brief, 'inline or file\n', 'utf8');

    const { envelope } = await runDispatch(['--prompt', 'inline', '--prompt-file', brief]);

    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('PROMPT_AND_PROMPT_FILE_CONFLICT');
    expect(process.exitCode).toBe(1);
  });

  it('when the prompt file does not exist, should exit 1 with PROMPT_FILE_NOT_FOUND', async () => {
    // given: a path with no file
    // when: dispatch reads it
    // then: the missing file is named, never dispatched as an empty brief
    const missing = join(project, 'no-such-brief.md');

    const { envelope } = await runDispatch(['--prompt-file', missing]);

    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('PROMPT_FILE_NOT_FOUND');
    expect(process.exitCode).toBe(1);
  });
});

describe('Scenario: render — the refusal names the flag', () => {
  it('when the file is missing, should name --prompt-file in the message', async () => {
    // given: a missing prompt file
    // when: the refusal envelope is read
    // then: the message names the flag the caller used
    const missing = join(project, 'missing.md');

    const { envelope } = await runDispatch(['--prompt-file', missing]);

    expect(String(envelope.message)).toContain('--prompt-file');
  });
});

describe('Scenario: a11y — the codes are stable tokens', () => {
  it('when both flags conflict, should expose a SCREAMING_SNAKE code', async () => {
    // given: the conflict state
    // when: the envelope code is read
    // then: the code is the stable token a consumer filters on
    const brief = join(project, 'brief.md');
    writeFileSync(brief, 'x\n', 'utf8');

    const { envelope } = await runDispatch(['--prompt', 'inline', '--prompt-file', brief]);

    expect(envelope.code).toMatch(/^PROMPT_[A-Z_]+$/);
  });
});
