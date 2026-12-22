// tests/unit/cli/commands/reviewer-config-commands.test.ts
//
// `peaks reviewer config` flag parsing, merge semantics, validation refusals
// and write failures. The default config path is redirected to a temp file so
// the no---`--config` branch never reads or writes the real user home.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';

const control = vi.hoisted(() => ({
  home: ''
}));

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>();
  return { ...actual, homedir: () => control.home };
});

import { registerReviewerConfigCommand } from '../../../../src/cli/commands/reviewer-config-commands.js';
import type { ReviewerConfig } from '../../../../src/services/reviewer/reviewer-config.js';

declareDimensions('tests/unit/cli/commands/reviewer-config-commands.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

type Envelope = {
  ok: boolean;
  command?: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  nextActions?: string[];
};

const ws = withTmpWorkspacePerTest('peaks-reviewer-config-');
let savedExitCode: typeof process.exitCode;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.home = join(ws().path, 'home');
});

afterEach(() => {
  process.exitCode = savedExitCode;
});

function configPath(name = 'config.json'): string {
  return join(ws().path, name);
}

function validConfig(overrides: Partial<ReviewerConfig> = {}): ReviewerConfig {
  return {
    providers: [
      { name: 'ollama', model: 'llama3.2:8b' },
      { name: 'openai', model: 'gpt-4.1-mini' }
    ],
    selection: 'random',
    rdProviderName: 'rd-ollama',
    requireDistinctModelFamily: false,
    fallbackOnError: 'error',
    schemaPath: 'existing/schema.json',
    ...overrides
  };
}

function writeConfigFile(path: string, payload: unknown): void {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, JSON.stringify(payload), 'utf8');
}

async function runConfig(args: readonly string[]): Promise<CapturedIo> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerReviewerConfigCommand(program, io);
  await program.parseAsync(['config', ...args], { from: 'user' });
  return captured;
}

function envelopeOf(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

describe('(behavior) success writes through the registered command', () => {
  it('when every flag is provided, should write the parsed section to the config path', async () => {
    // given: an absent config path and all reviewer config flags
    // when: reviewer config runs with --json
    // then: the providers and modes are written and the envelope lists the path
    const path = configPath();
    const captured = await runConfig([
      '--provider',
      'ollama:llama3.2:8b',
      '--provider',
      'anthropic:claude-haiku-4-5',
      '--selection',
      'hash',
      '--fallback-on-error',
      'error',
      '--require-distinct-model-family',
      'false',
      '--rd-provider-name',
      'rd-ollama',
      '--schema-path',
      'custom/schema.json',
      '--config',
      path,
      '--json'
    ]);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('reviewer.config');
    expect(envelope.nextActions).toEqual([
      'Run `peaks reviewer status` to confirm the section is active.'
    ]);
    expect(envelope.data).toEqual({
      path,
      reviewer: {
        providers: [
          { name: 'ollama', model: 'llama3.2:8b' },
          { name: 'anthropic', model: 'claude-haiku-4-5' }
        ],
        selection: 'hash',
        rdProviderName: 'rd-ollama',
        requireDistinctModelFamily: false,
        fallbackOnError: 'error',
        schemaPath: 'custom/schema.json'
      }
    });
    const onDisk = JSON.parse(readFileSync(path, 'utf8')) as { reviewer: ReviewerConfig };
    expect(onDisk.reviewer).toEqual((envelope.data as { reviewer: ReviewerConfig }).reviewer);
    expect(process.exitCode).toBe(0);
  });

  it('when an existing section exists and no flags are passed, should preserve it and other keys', async () => {
    // given: a valid reviewer section plus an unrelated top-level key
    // when: reviewer config runs with only --config and --json
    // then: every existing reviewer field and sibling key survives
    const path = configPath();
    writeConfigFile(path, { otherKey: { keep: true }, reviewer: validConfig() });
    const captured = await runConfig(['--config', path, '--json']);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    const data = envelope.data as { path: string; reviewer: ReviewerConfig };
    expect(data.reviewer).toEqual(validConfig());
    const onDisk = JSON.parse(readFileSync(path, 'utf8')) as {
      otherKey: { keep: boolean };
      reviewer: ReviewerConfig;
    };
    expect(onDisk.otherKey).toEqual({ keep: true });
    expect(onDisk.reviewer).toEqual(validConfig());
  });

  it('when --require-distinct-model-family is true, should override the stored value', async () => {
    // given: an existing config with requireDistinctModelFamily false
    // when: reviewer config runs with --require-distinct-model-family true
    // then: the stored section flips to true
    const path = configPath();
    writeConfigFile(path, { reviewer: validConfig({ requireDistinctModelFamily: false }) });
    const captured = await runConfig([
      '--require-distinct-model-family',
      'true',
      '--config',
      path,
      '--json'
    ]);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(
      (envelope.data as { reviewer: ReviewerConfig }).reviewer.requireDistinctModelFamily
    ).toBe(true);
  });

  it('when --config is omitted, should use the default reviewer config path', async () => {
    // given: the default config path redirected into the temp workspace
    // when: reviewer config runs twice without --config
    // then: the first writes defaults there and the second reads them back
    const first = await runConfig([
      '--provider',
      'ollama:llama3.2:8b',
      '--provider',
      'openai:gpt-4.1-mini',
      '--json'
    ]);
    const defaultPath = join(control.home, '.peaks', 'config.json');
    const firstEnvelope = envelopeOf(first);
    expect(firstEnvelope.ok).toBe(true);
    expect((firstEnvelope.data as { path: string }).path).toBe(defaultPath);
    expect(existsSync(defaultPath)).toBe(true);

    const second = await runConfig(['--json']);
    const secondEnvelope = envelopeOf(second);
    expect(secondEnvelope.ok).toBe(true);
    const reviewer = (secondEnvelope.data as { reviewer: ReviewerConfig }).reviewer;
    expect(reviewer.providers).toHaveLength(2);
    expect(reviewer.selection).toBe('round-robin');
    expect(reviewer.fallbackOnError).toBe('skip');
    expect(reviewer.requireDistinctModelFamily).toBe(true);
    expect(reviewer.rdProviderName).toBeNull();
    expect(reviewer.schemaPath).toBe('schemas/reviewer-envelope.schema.json');
  });

  it('when --json is absent, should print the success data as plain JSON to stdout', async () => {
    // given: an absent config path and two valid providers
    // when: reviewer config runs without --json
    // then: stdout carries the pretty-printed data object
    const path = configPath('plain.json');
    const captured = await runConfig([
      '--provider',
      'ollama:llama3.2:8b',
      '--provider',
      'openai:gpt-4.1-mini',
      '--config',
      path
    ]);
    const parsed = JSON.parse(captured.stdout[0] ?? '') as {
      path: string;
      reviewer: ReviewerConfig;
    };
    expect(parsed.path).toBe(path);
    expect(parsed.reviewer.providers).toHaveLength(2);
    expect(captured.stdout[1]).toContain(
      'next: Run `peaks reviewer status` to confirm the section is active.'
    );
    expect(captured.stderr).toEqual([]);
  });
});

describe('(a11y) flag and section refusals exit 2', () => {
  it('when a provider spec has no colon or empty parts, should fail INVALID_PROVIDER_SPEC', async () => {
    // given: malformed provider specs without a separator or with an empty side
    // when: reviewer config runs on each
    // then: the envelope names the spec error, the accepted providers and exit 2
    for (const spec of ['ollama', ':model', 'ollama:  ']) {
      process.exitCode = 0;
      const captured = await runConfig(['--provider', spec, '--config', configPath(), '--json']);
      const envelope = envelopeOf(captured);
      expect(envelope.ok).toBe(false);
      expect(envelope.code).toBe('INVALID_PROVIDER_SPEC');
      expect(envelope.message).toContain(`got "${spec}"`);
      expect(envelope.nextActions).toEqual(['Accepted providers: ollama, anthropic, openai']);
      expect(process.exitCode).toBe(2);
    }
  });

  it('when --selection is unknown, should fail INVALID_SELECTION with no next actions', async () => {
    // given: an invalid selection value
    // when: reviewer config runs
    // then: the failure names the accepted selections and exits 2
    const captured = await runConfig([
      '--provider',
      'ollama:a',
      '--provider',
      'openai:b',
      '--selection',
      'bogus',
      '--config',
      configPath(),
      '--json'
    ]);
    const envelope = envelopeOf(captured);
    expect(envelope.code).toBe('INVALID_SELECTION');
    expect(envelope.message).toBe('--selection must be one of round-robin, hash, random');
    expect(envelope.nextActions).toEqual([]);
    expect(process.exitCode).toBe(2);
  });

  it('when --fallback-on-error is unknown, should fail INVALID_FALLBACK', async () => {
    // given: an invalid fallback mode
    // when: reviewer config runs
    // then: the failure names the accepted fallbacks and exits 2
    const captured = await runConfig([
      '--provider',
      'ollama:a',
      '--provider',
      'openai:b',
      '--fallback-on-error',
      'panic',
      '--config',
      configPath(),
      '--json'
    ]);
    const envelope = envelopeOf(captured);
    expect(envelope.code).toBe('INVALID_FALLBACK');
    expect(envelope.message).toBe('--fallback-on-error must be one of skip, error');
    expect(process.exitCode).toBe(2);
  });

  it('when --require-distinct-model-family is not a boolean, should fail INVALID_DISTINCT_FLAG', async () => {
    // given: a non-boolean distinct-family value
    // when: reviewer config runs
    // then: the failure names the true/false requirement and exits 2
    const captured = await runConfig([
      '--provider',
      'ollama:a',
      '--provider',
      'openai:b',
      '--require-distinct-model-family',
      'maybe',
      '--config',
      configPath(),
      '--json'
    ]);
    const envelope = envelopeOf(captured);
    expect(envelope.code).toBe('INVALID_DISTINCT_FLAG');
    expect(envelope.message).toBe('--require-distinct-model-family must be true or false');
    expect(process.exitCode).toBe(2);
  });

  it('when no providers exist and none are passed, should fail REVIEWER_CONFIG_INVALID', async () => {
    // given: an absent config path and no provider flags
    // when: reviewer config runs with JSON output
    // then: the section validation names the >=2 provider gap and exits 2
    const path = configPath('missing.json');
    const captured = await runConfig(['--config', path, '--json']);
    const envelope = envelopeOf(captured);
    expect(envelope.code).toBe('REVIEWER_CONFIG_INVALID');
    expect(envelope.message).toBe('at least 2 providers are required (got 0)');
    expect(envelope.nextActions).toEqual([
      'Add providers with: peaks reviewer config --provider <name:model> --provider <name:model>'
    ]);
    expect(existsSync(path)).toBe(false);
    expect(process.exitCode).toBe(2);
  });

  it('when a provider is not dispatchable, should fail REVIEWER_CONFIG_INVALID', async () => {
    // given: two provider specs whose first name is unsupported
    // when: reviewer config runs
    // then: the refusal names the unsupported provider and accepted names
    const captured = await runConfig([
      '--provider',
      'bedrock:claude',
      '--provider',
      'ollama:llama',
      '--config',
      configPath(),
      '--json'
    ]);
    const envelope = envelopeOf(captured);
    expect(envelope.code).toBe('REVIEWER_CONFIG_INVALID');
    expect(envelope.message).toBe(
      'unsupported provider "bedrock" (accepted: ollama, anthropic, openai)'
    );
    expect(process.exitCode).toBe(2);
  });

  it('when an existing provider has a blank model, should fail REVIEWER_CONFIG_INVALID', async () => {
    // given: an existing section with a whitespace-only model id
    // when: reviewer config runs with no overrides
    // then: validation refuses the stored empty model id
    const path = configPath('blank-model.json');
    writeConfigFile(path, {
      reviewer: validConfig({
        providers: [
          { name: 'ollama', model: '   ' },
          { name: 'openai', model: 'gpt-4.1-mini' }
        ]
      })
    });
    const captured = await runConfig(['--config', path, '--json']);
    const envelope = envelopeOf(captured);
    expect(envelope.code).toBe('REVIEWER_CONFIG_INVALID');
    expect(envelope.message).toBe('provider "ollama" has an empty model id');
    expect(process.exitCode).toBe(2);
  });

  it('when a refusal runs without --json, should print the coded failure to stderr', async () => {
    // given: an invalid selection and no --json flag
    // when: reviewer config runs
    // then: stderr carries the code/message and stdout stays empty
    const captured = await runConfig(['--selection', 'nope', '--config', configPath()]);
    expect(captured.stdout).toEqual([]);
    expect(captured.stderrText()).toContain('INVALID_SELECTION:');
    expect(process.exitCode).toBe(2);
  });
});

describe('(integration) unreadable config file refusal', () => {
  it('when the config file is not valid JSON, should refuse with exit 1 and keep the bytes', async () => {
    // given: an existing config file holding malformed JSON
    // when: reviewer config runs with two valid providers
    // then: the writer refuses, exits 1, and leaves the original content untouched
    const path = configPath('broken.json');
    writeFileSync(path, '{not json', 'utf8');
    const captured = await runConfig([
      '--provider',
      'ollama:llama3.2:8b',
      '--provider',
      'openai:gpt-4.1-mini',
      '--config',
      path,
      '--json'
    ]);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('REVIEWER_CONFIG_UNREADABLE');
    expect(envelope.message).toBe(`${path} is not valid JSON; refusing to overwrite it`);
    expect(envelope.nextActions).toEqual([]);
    expect(readFileSync(path, 'utf8')).toBe('{not json');
    expect(process.exitCode).toBe(1);
  });

  it('when the config file is a JSON array, should refuse with exit 1', async () => {
    // given: an existing config file whose top-level value is an array
    // when: reviewer config runs with two valid providers
    // then: the writer refuses because the file is not an object
    const path = configPath('array.json');
    writeFileSync(path, '[]', 'utf8');
    const captured = await runConfig([
      '--provider',
      'ollama:llama3.2:8b',
      '--provider',
      'openai:gpt-4.1-mini',
      '--config',
      path,
      '--json'
    ]);
    const envelope = envelopeOf(captured);
    expect(envelope.code).toBe('REVIEWER_CONFIG_UNREADABLE');
    expect(envelope.message).toBe(
      `${path} does not contain a JSON object; refusing to overwrite it`
    );
    expect(process.exitCode).toBe(1);
  });
});
