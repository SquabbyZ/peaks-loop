// tests/unit/cli/commands/design-commands-gap.test.ts
//
// Remaining branches of `design init|status|uninit|check`: every optional
// init flag through the registered Commander surface, port parsing refusals,
// non-frontend and ambiguous init outcomes, real and mocked service failures,
// and the DesignBaselineUrlScopeError catch.
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';

const control = vi.hoisted(() => ({
  initError: null as unknown,
  statusError: null as unknown,
  uninitError: null as unknown,
  checkError: null as unknown
}));

vi.mock('../../../../src/services/design/design-init.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/design/design-init.js')>();
  return {
    ...actual,
    initDesignContract: async (input: Parameters<typeof actual.initDesignContract>[0]) => {
      if (control.initError !== null) throw control.initError;
      return actual.initDesignContract(input);
    }
  };
});

vi.mock('../../../../src/services/design/design-status.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/design/design-status.js')>();
  return {
    ...actual,
    readDesignStatus: async (input: Parameters<typeof actual.readDesignStatus>[0]) => {
      if (control.statusError !== null) throw control.statusError;
      return actual.readDesignStatus(input);
    },
    removeDesignContract: async (input: Parameters<typeof actual.removeDesignContract>[0]) => {
      if (control.uninitError !== null) throw control.uninitError;
      return actual.removeDesignContract(input);
    }
  };
});

vi.mock('../../../../src/services/design/design-check.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/design/design-check.js')>();
  return {
    ...actual,
    checkDesign: async (input: Parameters<typeof actual.checkDesign>[0]) => {
      if (control.checkError !== null) throw control.checkError;
      return actual.checkDesign(input);
    }
  };
});

import { DesignBaselineUrlScopeError } from '../../../../src/services/design/acceptance.js';
import { initDesignContract } from '../../../../src/services/design/design-init.js';
import {
  registerDesignCommands,
  runDesignCheck,
  runDesignInit,
  runDesignStatus,
  runDesignUninit
} from '../../../../src/cli/commands/design-commands.js';

declareDimensions('tests/unit/cli/commands/design-commands-gap.test.ts', [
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
  nextActions: string[];
};

const roots: string[] = [];
let savedExitCode: typeof process.exitCode;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.initError = null;
  control.statusError = null;
  control.uninitError = null;
  control.checkError = null;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  control.initError = null;
  control.statusError = null;
  control.uninitError = null;
  control.checkError = null;
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

function makeDir(prefix = 'peaks-design-gap-'): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

function makeApp(): string {
  const root = makeDir();
  mkdirSync(join(root, 'src', 'routes'), { recursive: true });
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ dependencies: { react: '19.0.0' } }),
    'utf8'
  );
  writeFileSync(join(root, 'src', 'main.tsx'), 'export {}', 'utf8');
  writeFileSync(join(root, 'src', 'routes', 'a.tsx'), 'export const A = () => <div />;\n', 'utf8');
  return root;
}

function makeAmbiguousProject(): string {
  const root = makeDir();
  for (const name of ['a', 'b']) {
    const app = join(root, 'apps', name);
    mkdirSync(join(app, 'src', 'routes'), { recursive: true });
    writeFileSync(
      join(app, 'package.json'),
      JSON.stringify({ dependencies: { react: '19.0.0' } }),
      'utf8'
    );
    writeFileSync(join(app, 'src', 'main.tsx'), 'export {}', 'utf8');
    writeFileSync(join(app, 'src', 'routes', 'a.tsx'), 'export const A = () => <div />;\n', 'utf8');
  }
  return root;
}

function envelopeOf(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

async function runDesign(args: readonly string[]): Promise<CapturedIo> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerDesignCommands(program, io);
  await program.parseAsync(['design', ...args], { from: 'user' });
  return captured;
}

async function withCwd<T>(dir: string, fn: () => Promise<T>): Promise<T> {
  const previous = process.cwd();
  process.chdir(dir);
  try {
    return await fn();
  } finally {
    process.chdir(previous);
  }
}

describe('(render) init flags through the Commander surface', () => {
  it('when every optional init flag is passed, should accept them and write the contract', async () => {
    // given: a frontend app and every optional init flag
    // when: design init runs through the registered Commander command
    // then: the envelope is ok and names engine.json among the written files
    const root = makeApp();
    const captured = await runDesign([
      'init',
      '--project',
      root,
      '--app',
      '.',
      '--start',
      'pnpm dev',
      '--port',
      '4311',
      '--pages',
      '/,/about',
      '--archetypes',
      'list,form',
      '--page-roots',
      'src/routes',
      '--exclude',
      'src/gen',
      '--url',
      'http://localhost:4311/',
      '--json'
    ]);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('design.init');
    expect(envelope.data.written).toContain(join('design', 'engine.json'));
    expect(process.exitCode).toBe(0);
  });

  it('when --port is not a positive safe integer, should reject the value', async () => {
    // given: a frontend app and invalid --port spellings
    // when: design init is parsed for each value
    // then: Commander rejects each before the action runs
    const root = makeApp();
    for (const value of ['abc', '0', '-1', '99999999999999999999']) {
      await expect(runDesign(['init', '--project', root, '--port', value])).rejects.toThrow(
        /positive integer/
      );
    }
  });
});

describe('(a11y) init refusals and failure envelopes', () => {
  it('when the project is not a frontend app, should report DESIGN_NOT_FRONTEND with exit 1', async () => {
    // given: an empty directory with no frontend evidence
    // when: design init runs with JSON output
    // then: the refusal names no candidates and exit code is 1
    const root = makeDir();
    const { io, captured } = makeCapturedIo();
    await runDesignInit({ project: root, json: true }, io);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('DESIGN_NOT_FRONTEND');
    expect(envelope.data).toEqual({ projectRoot: root });
    expect(envelope.nextActions).toHaveLength(1);
    expect(process.exitCode).toBe(1);
  });

  it('when two frontend apps are found without --app, should report candidates', async () => {
    // given: a project with two frontend apps
    // when: design init runs with JSON output
    // then: the refusal is DESIGN_APP_AMBIGUOUS and lists both candidates
    const root = makeAmbiguousProject();
    const { io, captured } = makeCapturedIo();
    await runDesignInit({ project: root, json: true }, io);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('DESIGN_APP_AMBIGUOUS');
    expect(envelope.data.candidates).toEqual(['apps/a', 'apps/b']);
    expect(process.exitCode).toBe(1);
  });

  it('when initDesignContract throws, should report DESIGN_INIT_FAILED and exit 1', async () => {
    // given: initDesignContract throwing a plain Error
    // when: design init runs in text mode
    // then: stderr carries the failure code and message, stdout stays empty
    const root = makeApp();
    control.initError = new Error('init exploded');
    const { io, captured } = makeCapturedIo();
    await runDesignInit({ project: root }, io);
    expect(captured.stderrText()).toContain('DESIGN_INIT_FAILED: init exploded');
    expect(captured.stdout).toEqual([]);
    expect(process.exitCode).toBe(1);
  });
});

describe('(behavior) status and uninit branches', () => {
  it('when a contract is adopted and --app is given, should report adopted with no next action', async () => {
    // given: a frontend app whose contract was initialized
    // when: design status runs with --app and JSON output
    // then: adopted is true and nextActions is empty
    const root = makeApp();
    await initDesignContract({ projectRoot: root });
    const { io, captured } = makeCapturedIo();
    await runDesignStatus({ project: root, app: '.', json: true }, io);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('design.status');
    expect(envelope.data.adopted).toBe(true);
    expect(envelope.nextActions).toEqual([]);
  });

  it('when --project is omitted, should resolve status against the cwd', async () => {
    // given: a frontend app as cwd with an initialized contract
    // when: design status runs without --project through Commander
    // then: the command run is ok and reports the contract adopted
    const root = makeApp();
    await initDesignContract({ projectRoot: root });
    const captured = await withCwd(root, async () => {
      const { io, captured: sink } = makeCapturedIo();
      const program = new Command();
      program.exitOverride();
      registerDesignCommands(program, io);
      await program.parseAsync(['design', 'status', '--json'], { from: 'user' });
      return sink;
    });
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('design.status');
    expect(envelope.data.adopted).toBe(true);
  });

  it('when readDesignStatus throws, should report DESIGN_STATUS_FAILED', async () => {
    // given: readDesignStatus throwing a plain Error
    // when: design status runs with JSON output
    // then: the failure envelope carries the error message and exit 1
    const root = makeApp();
    control.statusError = new Error('status exploded');
    const { io, captured } = makeCapturedIo();
    await runDesignStatus({ project: root, json: true }, io);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('DESIGN_STATUS_FAILED');
    expect(envelope.message).toBe('status exploded');
    expect(process.exitCode).toBe(1);
  });

  it('when uninit succeeds with --app, should report removed files through Commander', async () => {
    // given: an initialized frontend app
    // when: design uninit runs with --app through the registered command
    // then: the ok envelope reports removed paths and exit stays 0
    const root = makeApp();
    await initDesignContract({ projectRoot: root });
    const captured = await runDesign(['uninit', '--project', root, '--app', '.', '--json']);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('design.uninit');
    expect(Array.isArray(envelope.data.removed)).toBe(true);
    expect((envelope.data.removed as string[]).length).toBeGreaterThan(0);
  });

  it('when uninit runs on a non-frontend project, should report the removal refusal', async () => {
    // given: an empty directory with no contract root
    // when: design uninit runs with JSON output
    // then: the refusal code is DESIGN_NOT_FRONTEND and exit 1
    const root = makeDir();
    const { io, captured } = makeCapturedIo();
    await runDesignUninit({ project: root, json: true }, io);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('DESIGN_NOT_FRONTEND');
    expect(process.exitCode).toBe(1);
  });

  it('when removeDesignContract throws, should report DESIGN_UNINIT_FAILED', async () => {
    // given: removeDesignContract throwing a plain Error
    // when: design uninit runs with JSON output
    // then: the failure envelope carries the error message and exit 1
    const root = makeApp();
    control.uninitError = new Error('uninit exploded');
    const { io, captured } = makeCapturedIo();
    await runDesignUninit({ project: root, json: true }, io);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('DESIGN_UNINIT_FAILED');
    expect(envelope.message).toBe('uninit exploded');
    expect(process.exitCode).toBe(1);
  });
});

describe('(a11y) check refusals through catch branches and Commander', () => {
  it('when checkDesign throws DesignBaselineUrlScopeError, should exit 3 with its code', async () => {
    // given: checkDesign throwing the baseline-url scope refusal
    // when: design check runs without --gate
    // then: the refusal prints the scope code and actions with exit code 3
    const root = makeApp();
    control.checkError = new DesignBaselineUrlScopeError(['src/routes/a.tsx', 'src/routes/b.tsx']);
    const { io, captured } = makeCapturedIo();
    await runDesignCheck(
      { project: root, files: 'src/routes/a.tsx,src/routes/b.tsx', sessionId: 'sid-1', json: true },
      io,
      {}
    );
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('DESIGN_BASELINE_URL_SCOPE');
    expect(envelope.message).toContain('baseline-url');
    expect(envelope.nextActions).toHaveLength(1);
    expect(process.exitCode).toBe(3);
  });

  it('when checkDesign throws an unexpected error, should report DESIGN_CHECK_FAILED with exit 3', async () => {
    // given: checkDesign throwing a plain Error
    // when: design check runs with JSON output
    // then: the failure envelope exits with the usage code 3
    const root = makeApp();
    control.checkError = new Error('check exploded');
    const { io, captured } = makeCapturedIo();
    await runDesignCheck(
      { project: root, files: 'src/routes/a.tsx', sessionId: 'sid-1', json: true },
      io,
      {}
    );
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(false);
    expect(envelope.code).toBe('DESIGN_CHECK_FAILED');
    expect(envelope.message).toBe('check exploded');
    expect(process.exitCode).toBe(3);
  });

  it('when design check runs through Commander, should print a blocked envelope', async () => {
    // given: an initialized frontend app and a source-only diagnostic request
    // when: design check runs through the registered Commander command
    // then: the envelope is blocked with the source-only warning and exit code 2
    const root = makeApp();
    await initDesignContract({ projectRoot: root });
    const captured = await runDesign([
      'check',
      '--project',
      root,
      '--files',
      'src/routes/a.tsx',
      '--source-only',
      '--json'
    ]);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('design.check');
    expect(envelope.data.verdict).toBe('blocked');
    expect(process.exitCode).toBe(2);
  });
});
