// tests/unit/cli/commands/code-review-ocr-ecc-prompt.test.ts
//
// `peaks code-review ocr-ecc-prompt` through the real commander program, with
// the `peaks-loop-mut` prompt builder replaced at the module boundary so no
// real ECC roster or home directory is touched. The packet files are real files
// in a temporary project root, because packet validation and the --out write
// boundary are the surface under test.
//
// Dimensions covered:
//   - render:      the JSON envelope for inline prompt and --out outcomes
//   - behavior:    flag handling, packet refusals, ECC error propagation
//   - integration: real packet files and prompt writes in a temp project root
//   - a11y:        not applicable — hidden machine-facing verb

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Command, CommanderError } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';

declareDimensions(
  'tests/unit/cli/commands/code-review-ocr-ecc-prompt.test.ts',
  ['render', 'behavior', 'integration'],
  [{ dim: 'a11y', reason: 'hidden machine-facing verb with no terminal UI' }]
);

const control = vi.hoisted(
  (): {
    calls: Array<Record<string, unknown>>;
    result: unknown;
    errorCode: string | null;
    errorMessage: string;
  } => ({
    calls: [],
    result: null,
    errorCode: null,
    errorMessage: ''
  })
);

vi.mock('peaks-loop-mut', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  class OcrEccReviewPromptError extends Error {
    readonly code: string;
    constructor(code: string, message: string) {
      super(message);
      this.name = 'OcrEccReviewPromptError';
      this.code = code;
    }
  }
  return {
    ...actual,
    OcrEccReviewPromptError,
    buildOcrEccReviewPrompt: (input: Record<string, unknown>) => {
      control.calls.push(input);
      if (control.errorCode !== null) {
        throw new OcrEccReviewPromptError(control.errorCode, control.errorMessage);
      }
      return control.result;
    }
  };
});

import { registerCodeReviewCommands } from '../../../../src/cli/commands/code-review-commands.js';

interface Envelope {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
}

function packetWith(state = 'awaiting-envelope'): Record<string, unknown> {
  return {
    schema_version: '1',
    mode: 'delegate',
    state,
    findings: null,
    rid: 'ocr-ecc-prompt-review',
    session: 'sid',
    git: { from: 'main', to: 'HEAD', commit: null },
    detection: { languages: ['typescript'], changed_file_count: 1, unsupported_files: [] },
    cost: {
      total_files: 1,
      reviewable_count: 1,
      excluded_count: 0,
      total_insertions: 3,
      total_deletions: 1
    },
    selected_files: [
      {
        path: 'src/a.ts',
        status: 'modified',
        insertions: 3,
        deletions: 1,
        language: 'typescript',
        pattern: '**/*.ts'
      }
    ],
    excluded_files: [],
    rules: [],
    warnings: [],
    raw_output: null
  };
}

const BUILT = {
  prompt: '# Code review (OCR delegation + ECC reviewers)\n\nbody',
  bytes: 48,
  agents: [{ name: 'typescript-reviewer', languages: ['typescript'] }],
  languages: ['typescript'],
  unmatchedLanguages: []
};

function applyExitOverride(
  command: Command,
  io: { stdout(text: string): void; stderr(text: string): void }
): void {
  command.exitOverride();
  command.configureOutput({
    writeOut: (text) => io.stdout(text),
    writeErr: (text) => io.stderr(text)
  });
  for (const child of command.commands) applyExitOverride(child, io);
}

async function run(args: string[]): Promise<Envelope> {
  const captured = makeCapturedIo();
  const program = new Command();
  registerCodeReviewCommands(program, captured.io);
  applyExitOverride(program, captured.io);
  await program.parseAsync(['code-review', ...args], { from: 'user' });
  return JSON.parse(captured.captured.text()) as Envelope;
}

let root = '';

function packetDir(): string {
  return join(root, '.peaks', '_runtime', 'sid', 'rd', 'ocr-delegate');
}

function writePacket(state = 'awaiting-envelope', overrides: Record<string, unknown> = {}): string {
  mkdirSync(packetDir(), { recursive: true });
  const path = join(packetDir(), 'ocr-ecc-prompt-review-packet.json');
  writeFileSync(
    path,
    `${JSON.stringify({ ...packetWith(state), ...overrides }, null, 2)}\n`,
    'utf8'
  );
  return path;
}

beforeEach(() => {
  control.calls.length = 0;
  control.result = BUILT;
  control.errorCode = null;
  control.errorMessage = '';
  root = mkdtempSync(join(tmpdir(), 'peaks-ocr-ecc-prompt-cli-'));
  process.exitCode = 0;
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  process.exitCode = 0;
});

describe('render — inline prompt envelope', () => {
  it('when the packet is reviewable, should return the composed prompt inline with its plan', async () => {
    // given: a valid awaiting-envelope packet in the project
    // when: ocr-ecc-prompt runs without --out
    // then: the envelope carries the prompt, packet path, bytes and resolved agents
    const packetPath = writePacket();
    const body = await run(['ocr-ecc-prompt', '--packet', packetPath, '--project', root, '--json']);

    expect(body.ok).toBe(true);
    expect(body.command).toBe('code-review.ocr-ecc-prompt');
    expect(body.data['packetPath']).toBe(packetPath);
    expect(body.data['prompt']).toBe(BUILT.prompt);
    expect(body.data['promptPath']).toBeUndefined();
    expect(body.data['bytes']).toBe(BUILT.bytes);
    expect(body.data['agents']).toEqual(BUILT.agents);
    expect(body.data['languages']).toEqual(BUILT.languages);
    expect(body.data['unmatchedLanguages']).toEqual(BUILT.unmatchedLanguages);
    expect(control.calls).toHaveLength(1);
    expect('agentName' in (control.calls[0] ?? {})).toBe(false);
    expect(process.exitCode).toBe(0);
  });
});

describe('integration — --out writes inside the project root', () => {
  it('when --out names a nested path, should create parents and write the prompt there', async () => {
    // given: a valid packet and a nested --out path inside the temp project
    // when: ocr-ecc-prompt runs with --out
    // then: the file holds the prompt and the envelope reports promptPath, not prompt
    const packetPath = writePacket();
    const body = await run([
      'ocr-ecc-prompt',
      '--packet',
      packetPath,
      '--out',
      'out/nested/prompt.md',
      '--project',
      root,
      '--json'
    ]);

    expect(body.ok).toBe(true);
    const promptPath = join(root, 'out', 'nested', 'prompt.md');
    expect(body.data['promptPath']).toBe(promptPath);
    expect(body.data['prompt']).toBeUndefined();
    expect(readFileSync(promptPath, 'utf8')).toBe(BUILT.prompt);
    expect(body.data['bytes']).toBe(BUILT.bytes);
  });

  it('when --out escapes the project root, should refuse before building the prompt', async () => {
    // given: a valid packet and an --out path pointing outside the project
    // when: ocr-ecc-prompt runs with --out ../
    // then: it fails with OUT_OUTSIDE_PROJECT and calls no builder
    const packetPath = writePacket();
    const body = await run([
      'ocr-ecc-prompt',
      '--packet',
      packetPath,
      '--out',
      '../escape.md',
      '--project',
      root,
      '--json'
    ]);

    expect(body.ok).toBe(false);
    expect(body.code).toBe('OUT_OUTSIDE_PROJECT');
    expect(control.calls).toEqual([]);
    expect(process.exitCode).toBe(1);
  });
});

describe('behavior — explicit agent, packet refusals and ECC errors', () => {
  it('when --agent is passed, should forward it to the builder', async () => {
    // given: a valid packet and an explicit reviewer name
    // when: ocr-ecc-prompt runs with --agent python-reviewer
    // then: the builder receives agentName and the envelope reports success
    const packetPath = writePacket();
    const body = await run([
      'ocr-ecc-prompt',
      '--packet',
      packetPath,
      '--agent',
      'python-reviewer',
      '--project',
      root,
      '--json'
    ]);

    expect(body.ok).toBe(true);
    expect(control.calls[0]?.['agentName']).toBe('python-reviewer');
  });

  it('when the packet is not awaiting an envelope, should refuse with PACKET_NOT_REVIEWABLE', async () => {
    // given: a packet whose state is no-routed-language
    // when: ocr-ecc-prompt runs
    // then: it refuses and never calls the builder
    const packetPath = writePacket('no-routed-language');
    const body = await run(['ocr-ecc-prompt', '--packet', packetPath, '--project', root, '--json']);

    expect(body.ok).toBe(false);
    expect(body.code).toBe('PACKET_NOT_REVIEWABLE');
    expect(body.message).toContain('no-routed-language');
    expect(control.calls).toEqual([]);
    expect(process.exitCode).toBe(1);
  });

  it('when the packet file does not exist, should refuse with PACKET_INVALID', async () => {
    // given: a missing packet path inside the project
    // when: ocr-ecc-prompt runs
    // then: it refuses with PACKET_INVALID and exit 1
    const body = await run([
      'ocr-ecc-prompt',
      '--packet',
      join(root, 'missing.json'),
      '--project',
      root,
      '--json'
    ]);

    expect(body.ok).toBe(false);
    expect(body.code).toBe('PACKET_INVALID');
    expect(process.exitCode).toBe(1);
  });

  it.each(['ECC_AGENTS_NOT_MATERIALIZED', 'ECC_AGENT_UNKNOWN', 'ECC_AGENT_EMPTY'])(
    'when the builder throws %s, should propagate the code and name peaks ecc install',
    async (code) => {
      // given: the builder seam throws a named ECC composition error
      // when: ocr-ecc-prompt runs
      // then: the fail envelope carries that code and an install nextAction
      const packetPath = writePacket();
      control.errorCode = code;
      control.errorMessage = `builder refused: ${code}`;
      const body = await run([
        'ocr-ecc-prompt',
        '--packet',
        packetPath,
        '--project',
        root,
        '--json'
      ]);

      expect(body.ok).toBe(false);
      expect(body.code).toBe(code);
      expect(body.message).toContain(code);
      expect(body.nextActions.join(' ')).toContain('peaks ecc install --json');
      expect(process.exitCode).toBe(1);
    }
  );

  it('when an unknown option is passed, should be refused by commander, not ignored', async () => {
    // given: a valid packet and an unknown flag
    // when: ocr-ecc-prompt parses the command line
    // then: commander rejects the unknown option before any action runs
    const packetPath = writePacket();
    let caught: unknown;
    try {
      await run(['ocr-ecc-prompt', '--packet', packetPath, '--bogus', '--project', root, '--json']);
    } catch (error: unknown) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(CommanderError);
    expect((caught as CommanderError).code).toBe('commander.unknownOption');
    expect(control.calls).toEqual([]);
  });
});
