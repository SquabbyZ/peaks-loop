// tests/unit/cli/commands/memory-delegated-verbs.test.ts
//
// `peaks memory list|reindex|ingest|rotate|search` commander wiring and lazy
// delegation to `memory-commands.ts`: option forwarding, bootstrap failure
// envelopes, fzf refusal exit codes, and registered command metadata.
//
// Dimensions covered: behavior, integration, render, a11y.

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';

const control = vi.hoisted(() => ({
  failWith: null as string | null,
  calls: [] as Array<{
    runner: string;
    io: unknown;
    options: Record<string, unknown>;
  }>
}));

vi.mock('../../../../src/cli/commands/memory-commands.js', () => {
  const make =
    (runner: string) =>
    (io: unknown, options: unknown): void => {
      control.calls.push({
        runner,
        io,
        options: options as Record<string, unknown>
      });
      if (control.failWith !== null) throw new Error(control.failWith);
    };
  return {
    runMemoryList: make('runMemoryList'),
    runMemoryReindex: make('runMemoryReindex'),
    runMemoryIngest: make('runMemoryIngest'),
    runMemoryRotate: make('runMemoryRotate'),
    runMemorySearch: make('runMemorySearch')
  };
});

import { registerMemoryDelegatedVerbs } from '../../../../src/cli/commands/core/memory-delegated-verbs.js';

declareDimensions('tests/unit/cli/commands/memory-delegated-verbs.test.ts', [
  'behavior',
  'integration',
  'render',
  'a11y'
]);

type Envelope = {
  ok: boolean;
  command: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  warnings: string[];
  nextActions: string[];
};

type Captured = ReturnType<typeof makeCapturedIo>['captured'];

let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.failWith = null;
  control.calls = [];
});

afterEach(() => {
  process.exitCode = savedExitCode;
  vi.restoreAllMocks();
});

async function settle(check: () => boolean): Promise<void> {
  for (let i = 0; i < 100; i += 1) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  throw new Error('timed out waiting for delegated memory runner');
}

async function runMemory(
  args: readonly string[]
): Promise<{ captured: Captured; waitForCall: () => Promise<void> }> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  const memory = program.command('memory');
  registerMemoryDelegatedVerbs(memory, io);
  await program.parseAsync(['memory', ...args], { from: 'user' });
  return {
    captured,
    waitForCall: () => settle(() => control.calls.length > 0)
  };
}

function parseEnvelope(captured: Captured): Envelope {
  const raw = captured.stdout.join('');
  return JSON.parse(raw) as Envelope;
}

describe('(behavior) lazy delegation forwards options to each verb', () => {
  it('when memory list gets every option, should forward each value to runMemoryList', async () => {
    // given: a registered memory command tree and a captured runner
    // when: list runs with kind, pick, fzf-bin, project, summary and json
    // then: the runner receives the exact translated option object
    const { waitForCall } = await runMemory([
      'list',
      '--kind',
      'decision',
      '--pick',
      '--fzf-bin',
      '/custom/fzf',
      '--project',
      '/tmp/proj',
      '--summary',
      '--json'
    ]);
    await waitForCall();
    expect(control.calls).toHaveLength(1);
    expect(control.calls[0]?.runner).toBe('runMemoryList');
    expect(control.calls[0]?.options).toEqual({
      kind: 'decision',
      pick: true,
      fzfBin: '/custom/fzf',
      project: '/tmp/proj',
      summary: true,
      json: true
    });
  });

  it('when memory list gets no optional flags and an empty fzf-bin, should forward an empty option set', async () => {
    // given: a registered memory command tree
    // when: list runs with an explicitly empty --fzf-bin and no --json
    // then: undefined and falsy options are omitted from the runner payload
    const { waitForCall } = await runMemory(['list', '--fzf-bin', '']);
    await waitForCall();
    expect(control.calls[0]?.options).toEqual({});
  });

  it('when memory reindex gets all flags, should forward project, dry-run, apply, summary and json', async () => {
    // given: a registered memory command tree
    // when: reindex runs with every boolean flag set
    // then: runMemoryReindex receives the translated options
    const { waitForCall } = await runMemory([
      'reindex',
      '--project',
      '/tmp/proj',
      '--dry-run',
      '--apply',
      '--summary',
      '--json'
    ]);
    await waitForCall();
    expect(control.calls[0]?.runner).toBe('runMemoryReindex');
    expect(control.calls[0]?.options).toEqual({
      project: '/tmp/proj',
      dryRun: true,
      apply: true,
      summary: true,
      json: true
    });
  });

  it('when memory reindex gets no flags, should forward an empty option set', async () => {
    // given: a registered memory command tree
    // when: reindex runs with no flags
    // then: all undefined options are omitted
    const { waitForCall } = await runMemory(['reindex']);
    await waitForCall();
    expect(control.calls[0]?.options).toEqual({});
  });

  it('when memory ingest gets all flags, should forward project, source-dir, dry-run, apply and json', async () => {
    // given: a registered memory command tree
    // when: ingest runs with every flag present
    // then: runMemoryIngest receives the translated options
    const { waitForCall } = await runMemory([
      'ingest',
      '--project',
      '/tmp/proj',
      '--source-dir',
      '/tmp/ide-memory',
      '--dry-run',
      '--apply',
      '--json'
    ]);
    await waitForCall();
    expect(control.calls[0]?.runner).toBe('runMemoryIngest');
    expect(control.calls[0]?.options).toEqual({
      project: '/tmp/proj',
      sourceDir: '/tmp/ide-memory',
      dryRun: true,
      apply: true,
      json: true
    });
  });

  it('when memory ingest gets no flags, should forward an empty option set', async () => {
    // given: a registered memory command tree
    // when: ingest runs with no flags
    // then: the runner gets an empty payload
    const { waitForCall } = await runMemory(['ingest']);
    await waitForCall();
    expect(control.calls[0]?.options).toEqual({});
  });

  it('when memory rotate gets all flags, should forward project, dry-run, apply and json', async () => {
    // given: a registered memory command tree
    // when: rotate runs with every flag present
    // then: runMemoryRotate receives the translated options
    const { waitForCall } = await runMemory([
      'rotate',
      '--project',
      '/tmp/proj',
      '--dry-run',
      '--apply',
      '--json'
    ]);
    await waitForCall();
    expect(control.calls[0]?.runner).toBe('runMemoryRotate');
    expect(control.calls[0]?.options).toEqual({
      project: '/tmp/proj',
      dryRun: true,
      apply: true,
      json: true
    });
  });

  it('when memory rotate gets no flags, should forward an empty option set', async () => {
    // given: a registered memory command tree
    // when: rotate runs with no flags
    // then: the runner gets an empty payload
    const { waitForCall } = await runMemory(['rotate']);
    await waitForCall();
    expect(control.calls[0]?.options).toEqual({});
  });

  it('when memory search gets a query and all options, should parse limit and forward every field', async () => {
    // given: a registered memory command tree
    // when: search runs with kind, limit, project and json
    // then: runMemorySearch receives the query and numeric limit
    const { waitForCall } = await runMemory([
      'search',
      'needle',
      '--kind',
      'decision',
      '--limit',
      '5',
      '--project',
      '/tmp/proj',
      '--json'
    ]);
    await waitForCall();
    expect(control.calls[0]?.runner).toBe('runMemorySearch');
    expect(control.calls[0]?.options).toEqual({
      query: 'needle',
      kind: 'decision',
      limit: 5,
      project: '/tmp/proj',
      json: true
    });
  });

  it('when memory search gets only a query, should forward the query alone', async () => {
    // given: a registered memory command tree
    // when: search runs with just its required query argument
    // then: optional kind, limit, project and json are omitted
    const { waitForCall } = await runMemory(['search', 'only-query']);
    await waitForCall();
    expect(control.calls[0]?.options).toEqual({ query: 'only-query' });
  });
});

describe('(integration) bootstrap failure and fzf refusal paths', () => {
  it('when the delegated module runner throws, should emit MEMORY_REINDEX_BOOTSTRAP_FAILED and exit 1', async () => {
    // given: the lazy runner throws during reindex
    // when: memory reindex runs with --json
    // then: a bootstrap failure envelope is printed and exitCode becomes 1
    control.failWith = 'delegate exploded';
    const { captured, waitForCall } = await runMemory(['reindex', '--json']);
    await waitForCall();
    await settle(() => captured.stdout.length > 0);
    const envelope = parseEnvelope(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'memory.reindex',
      code: 'MEMORY_REINDEX_BOOTSTRAP_FAILED',
      message: 'delegate exploded'
    });
    expect(process.exitCode).toBe(1);
  });

  it('when memory list --pick reports fzf unavailable, should print FZF_UNAVAILABLE and exit 127', async () => {
    // given: the lazy list runner throws an fzf version error
    // when: memory list --pick runs with --json
    // then: the envelope uses FZF_UNAVAILABLE with the bootstrap hint and exit 127
    control.failWith = 'fzf binary is older than required';
    const { captured, waitForCall } = await runMemory(['list', '--pick', '--json']);
    await waitForCall();
    await settle(() => captured.stdout.length > 0);
    const envelope = parseEnvelope(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'memory.list',
      code: 'FZF_UNAVAILABLE'
    });
    expect(envelope.message).toContain('fzf >= 0.38');
    expect(envelope.nextActions).toEqual([
      'Install fzf or run without --pick to list entries as JSON'
    ]);
    expect(process.exitCode).toBe(127);
  });

  it('when memory list fails with a non-fzf error, should emit MEMORY_LIST_BOOTSTRAP_FAILED and exit 1', async () => {
    // given: the lazy list runner throws an unrelated error
    // when: memory list runs without --json
    // then: stderr carries the bootstrap code and the process exits 1
    control.failWith = 'unexpected import failure';
    const { captured, waitForCall } = await runMemory(['list']);
    await waitForCall();
    await settle(() => captured.stderr.length > 0);
    expect(process.exitCode).toBe(1);
    expect(captured.stderrText()).toContain(
      'MEMORY_LIST_BOOTSTRAP_FAILED: unexpected import failure'
    );
    expect(captured.stderrText()).toContain(
      '- Install fzf or run without --pick to list entries as JSON'
    );
  });
});

describe('(render) registered command metadata', () => {
  it('when delegated verbs are registered, should expose all five subcommands with their arguments', () => {
    // given: a fresh commander program
    // when: registerMemoryDelegatedVerbs attaches the verbs
    // then: list, reindex, ingest, rotate and search are all registered
    const { io } = makeCapturedIo();
    const program = new Command();
    const memory = program.command('memory');
    registerMemoryDelegatedVerbs(memory, io);
    const names = memory.commands.map((command) => command.name());
    expect(names).toEqual(['list', 'reindex', 'ingest', 'rotate', 'search']);
    const search = memory.commands.find((command) => command.name() === 'search');
    expect(search?.usage()).toBe('[options] <query>');
    const list = memory.commands.find((command) => command.name() === 'list');
    expect(list?.description()).toContain('--pick');
  });

  it('when memory list option help is rendered, should include the canonical memory kind vocabulary', () => {
    // given: a registered memory command tree
    // when: the list subcommand help is collected
    // then: its --kind option advertises comma-separated kinds
    const { io } = makeCapturedIo();
    const program = new Command();
    const memory = program.command('memory');
    registerMemoryDelegatedVerbs(memory, io);
    const list = memory.commands.find((command) => command.name() === 'list');
    const kindOption = list?.options.find((option) => option.long === '--kind');
    expect(kindOption?.description).toMatch(/one of: .+,/);
  });
});

describe('(a11y) human-readable failures and exit codes', () => {
  it('when memory search bootstrap fails without --json, should render the failure and action on stderr', async () => {
    // given: the lazy search runner throws
    // when: memory search runs without --json
    // then: stderr names MEMORY_SEARCH_BOOTSTRAP_FAILED and exitCode is 1
    control.failWith = 'search module unavailable';
    const { captured, waitForCall } = await runMemory(['search', 'abc']);
    await waitForCall();
    await settle(() => captured.stderr.length > 0);
    expect(captured.stderrText()).toContain(
      'MEMORY_SEARCH_BOOTSTRAP_FAILED: search module unavailable'
    );
    expect(process.exitCode).toBe(1);
  });

  it('when memory ingest bootstrap fails with --json, should render one parseable failure envelope', async () => {
    // given: the lazy ingest runner throws
    // when: memory ingest runs with --json
    // then: stdout holds a single JSON envelope with the ingest bootstrap code
    control.failWith = 'ingest unavailable';
    const { captured, waitForCall } = await runMemory(['ingest', '--json']);
    await waitForCall();
    await settle(() => captured.stdout.length > 0);
    const envelope = parseEnvelope(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'memory.ingest',
      code: 'MEMORY_INGEST_BOOTSTRAP_FAILED',
      message: 'ingest unavailable'
    });
    expect(envelope.nextActions).toEqual([]);
    expect(process.exitCode).toBe(1);
  });
});
