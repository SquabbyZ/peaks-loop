// tests/unit/cli/commands/baseline-freeze-commands.test.ts
//
// `peaks baseline freeze` and `peaks baseline freeze-update` through their
// registered Commander commands: argument refusals, validation refusals,
// --confirm gating, locked-store verification, the install + history snapshot
// and both project-root defaults.
//
// Dimensions covered: behavior, render, integration, a11y.

import { Command } from 'commander';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';

declareDimensions('tests/unit/cli/commands/baseline-freeze-commands.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

import {
  registerBaselineFreezeCommand,
  registerBaselineFreezeUpdateCommand
} from '../../../../src/cli/commands/baseline-freeze-commands.js';
import { CURRENT_DIR, HISTORY_DIR } from '../../../../src/cli/commands/baseline-command-shared.js';
import {
  readBaselineFile,
  writeBaselineFile
} from '../../../../src/services/capability-baseline/store.js';
import type {
  CapabilityBaselineFile,
  CapabilityBaselineRow,
  JourneyId
} from '../../../../src/services/capability-baseline/types.js';

type Envelope = {
  ok: boolean;
  command?: string;
  code?: string;
  message?: string;
  data: Record<string, unknown>;
  warnings?: string[];
  nextActions?: string[];
};

const JOURNEYS: ReadonlyArray<JourneyId> = [
  'J01',
  'J02',
  'J03',
  'J04',
  'J05',
  'J06',
  'J07',
  'J08',
  'J09',
  'J10',
  'J11',
  'J12',
  'J13',
  'J14',
  'J15'
];

let ws: TmpWorkspace;
let savedExitCode: string | number | null | undefined;

function validRows(): CapabilityBaselineRow[] {
  return JOURNEYS.map((journeyId) => ({
    journeyId,
    intent: `intent for ${journeyId}`,
    observable: { inputs: [], outputs: [], errors: [] },
    invariants: ['invariant'],
    forbiddenChanges: ['forbidden change'],
    sourceFiles: ['src/index.ts']
  }));
}

function baselineFile(
  version: string,
  overrides: Record<string, unknown> = {}
): CapabilityBaselineFile {
  return {
    schemaVersion: '2026-08-03',
    version,
    signedBy: 'SquabbyZ',
    signedAt: '2026-01-01T00:00:00.000Z',
    rows: validRows(),
    ...overrides
  } as CapabilityBaselineFile;
}

function writeInput(name: string, file: unknown): string {
  const path = join(ws.path, name);
  writeFileSync(path, JSON.stringify(file, null, 2), 'utf8');
  return path;
}

function seedCurrent(file: CapabilityBaselineFile): void {
  writeBaselineFile({ projectRoot: ws.path, file });
}

async function runBaseline(
  verb: 'freeze' | 'freeze-update',
  args: readonly string[],
  omitProjectDefault = false
): Promise<{ captured: CapturedIo; exitCode: number; envelope: Envelope }> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  const baseline = new Command('baseline');
  baseline.exitOverride();
  if (verb === 'freeze') {
    registerBaselineFreezeCommand(baseline, io);
  } else {
    registerBaselineFreezeUpdateCommand(baseline, io);
  }
  if (omitProjectDefault) {
    const command = baseline.commands.find((entry) => entry.name() === verb);
    command?.setOptionValueWithSource('project', undefined, 'cli');
  }
  await baseline.parseAsync([verb, ...args], { from: 'user' });
  const exitCode = typeof process.exitCode === 'number' ? process.exitCode : 0;
  const envelope = JSON.parse(captured.text()) as Envelope;
  return { captured, exitCode, envelope };
}

beforeEach(() => {
  ws = useTmpWorkspace('peaks-baseline-freeze-');
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  cleanupTmpWorkspace();
});

describe('(behavior) freeze refusals', () => {
  it('when --from is missing, should fail MISSING_ARG and write nothing', async () => {
    // given: a temp workspace with no baseline input
    // when: baseline freeze runs without --from
    // then: MISSING_ARG exits 1 and no openspec tree is created
    const run = await runBaseline('freeze', ['--project', ws.path, '--json']);

    expect(run.exitCode).toBe(1);
    expect(run.envelope).toMatchObject({
      ok: false,
      command: 'baseline',
      code: 'MISSING_ARG',
      message: '--from is required',
      data: {},
      nextActions: []
    });
    expect(existsSync(join(ws.path, 'openspec'))).toBe(false);
  });

  it('when the input fails validation, should print the validator code without installing', async () => {
    // given: three invalid baseline files (bad schema, unsigned, incomplete)
    // when: freeze runs for each input
    // then: each refusal carries the validator code and leaves the tree untouched
    const cases: Array<{ name: string; file: unknown; code: string; message: string }> = [
      {
        name: 'bad-schema.json',
        file: baselineFile('v1', { schemaVersion: '1999-01-01' }),
        code: 'BASELINE_ROW_SHAPE_INVALID',
        message: 'unsupported schemaVersion 1999-01-01'
      },
      {
        name: 'unsigned.json',
        file: baselineFile('v1', { signedBy: 'Mallory' }),
        code: 'BASELINE_NOT_SIGNED',
        message: 'baseline not signed by SquabbyZ'
      },
      {
        name: 'incomplete.json',
        file: baselineFile('v1', { rows: validRows().slice(0, 1) }),
        code: 'BASELINE_INCOMPLETE',
        message: 'missing journeys: J02,J03,J04,J05,J06,J07,J08,J09,J10,J11,J12,J13,J14,J15'
      }
    ];

    for (const entry of cases) {
      const from = writeInput(entry.name, entry.file);
      const run = await runBaseline('freeze', ['--from', from, '--project', ws.path]);
      expect(run.exitCode, entry.name).toBe(1);
      expect(run.envelope).toMatchObject({
        ok: false,
        command: 'baseline',
        code: entry.code,
        message: entry.message
      });
    }
    expect(existsSync(join(ws.path, 'openspec'))).toBe(false);
  });
});

describe('(integration) freeze installs current + history snapshots', () => {
  it('when a valid input is frozen with --project, should write current and history files', async () => {
    // given: a valid v2 baseline input in the temp workspace
    // when: baseline freeze runs with --project and --json
    // then: the current baseline, lock and history snapshot exist and the envelope reports them
    const from = writeInput('v2.json', baselineFile('v2'));

    const run = await runBaseline('freeze', ['--from', from, '--project', ws.path, '--json']);

    expect(run.exitCode).toBe(0);
    const expectedPath = join(CURRENT_DIR(ws.path), 'capability-baseline.json');
    const expectedLock = join(CURRENT_DIR(ws.path), 'capability-baseline.lock');
    expect(run.envelope).toEqual({
      ok: true,
      command: 'baseline.freeze',
      data: { path: expectedPath, lockPath: expectedLock, version: 'v2' },
      warnings: [],
      nextActions: []
    });
    const current = readBaselineFile(ws.path);
    expect(current.ok && current.file.version).toBe('v2');
    expect(current.ok && current.lock.signedBy).toBe('SquabbyZ');
    expect(existsSync(join(HISTORY_DIR(ws.path, 'v2'), 'capability-baseline.json'))).toBe(true);
    expect(existsSync(join(HISTORY_DIR(ws.path, 'v2'), 'capability-baseline.lock'))).toBe(true);
    const snapshotted = JSON.parse(
      readFileSync(join(HISTORY_DIR(ws.path, 'v2'), 'capability-baseline.json'), 'utf8')
    ) as { version: string };
    expect(snapshotted.version).toBe('v2');
  });

  it('when --project is omitted, should freeze relative to the current directory', async () => {
    // given: the temp workspace is cwd and a valid input file sits inside it
    // when: baseline freeze runs with only --from
    // then: the default "." root writes the files under the workspace and reports a relative path
    const from = writeInput('v1.json', baselineFile('v1'));

    const run = await runBaseline('freeze', ['--from', from], true);

    expect(run.exitCode).toBe(0);
    expect(run.envelope).toMatchObject({
      ok: true,
      command: 'baseline.freeze',
      data: {
        path: join('.', 'openspec', 'baselines', 'current', 'capability-baseline.json'),
        version: 'v1'
      }
    });
    const current = readBaselineFile(ws.path);
    expect(current.ok && current.file.version).toBe('v1');
  });
});

describe('(behavior) freeze-update refusals', () => {
  it('when --confirm is absent, should refuse before checking --from', async () => {
    // given: no --confirm and no --from
    // when: baseline freeze-update runs
    // then: HUMAN_NL_DECISION_REQUIRED is emitted and no files are written
    const run = await runBaseline('freeze-update', ['--project', ws.path, '--json']);

    expect(run.exitCode).toBe(1);
    expect(run.envelope).toMatchObject({
      ok: false,
      command: 'baseline',
      code: 'HUMAN_NL_DECISION_REQUIRED',
      message:
        'freeze-update requires the user to approve the ratchet change via AskUserQuestion. The LLM must surface a multi-choice prompt, then re-run with --confirm.'
    });
    expect(existsSync(join(ws.path, 'openspec'))).toBe(false);
  });

  it('when --confirm is set but --from is missing, should fail MISSING_ARG', async () => {
    // given: an approved freeze-update without an input path
    // when: freeze-update runs
    // then: MISSING_ARG is emitted and nothing is written
    const run = await runBaseline('freeze-update', ['--confirm', '--project', ws.path]);

    expect(run.exitCode).toBe(1);
    expect(run.envelope).toMatchObject({
      ok: false,
      command: 'baseline',
      code: 'MISSING_ARG',
      message: '--from is required'
    });
  });

  it('when no current baseline exists, should surface BASELINE_NOT_FOUND', async () => {
    // given: a valid new input but no installed current baseline
    // when: freeze-update runs with --confirm and --from
    // then: the store error is returned and the input is not installed
    const from = writeInput('v2.json', baselineFile('v2'));

    const run = await runBaseline('freeze-update', [
      '--confirm',
      '--from',
      from,
      '--project',
      ws.path
    ]);

    expect(run.exitCode).toBe(1);
    expect(run.envelope).toMatchObject({ ok: false, code: 'BASELINE_NOT_FOUND' });
    expect(run.envelope.message).toContain('baseline missing at');
    expect(existsSync(join(CURRENT_DIR(ws.path), 'capability-baseline.json'))).toBe(false);
  });

  it('when the new input is invalid, should refuse and keep the current baseline', async () => {
    // given: a current v1 baseline and an unsigned v2 input
    // when: freeze-update runs with --confirm
    // then: BASELINE_NOT_SIGNED is emitted, current stays v1 and no v2 history appears
    seedCurrent(baselineFile('v1'));
    const from = writeInput('bad.json', baselineFile('v2', { signedBy: 'Mallory' }));

    const run = await runBaseline('freeze-update', [
      '--confirm',
      '--from',
      from,
      '--project',
      ws.path,
      '--json'
    ]);

    expect(run.exitCode).toBe(1);
    expect(run.envelope).toMatchObject({
      ok: false,
      command: 'baseline',
      code: 'BASELINE_NOT_SIGNED',
      message: 'baseline not signed by SquabbyZ'
    });
    const current = readBaselineFile(ws.path);
    expect(current.ok && current.file.version).toBe('v1');
    expect(existsSync(HISTORY_DIR(ws.path, 'v2'))).toBe(false);
  });
});

describe('(integration) freeze-update installs the next baseline', () => {
  it('when a valid input is confirmed, should snapshot v2 and report fromVersion v1', async () => {
    // given: a current v1 baseline and a valid v2 input
    // when: freeze-update runs with --confirm --from --project --json
    // then: the envelope names both versions, current becomes v2 and history/v2 is written
    seedCurrent(baselineFile('v1'));
    const from = writeInput('v2.json', baselineFile('v2'));

    const run = await runBaseline('freeze-update', [
      '--confirm',
      '--from',
      from,
      '--project',
      ws.path,
      '--json'
    ]);

    expect(run.exitCode).toBe(0);
    expect(run.envelope).toEqual({
      ok: true,
      command: 'baseline.freeze-update',
      data: {
        path: join(CURRENT_DIR(ws.path), 'capability-baseline.json'),
        lockPath: join(CURRENT_DIR(ws.path), 'capability-baseline.lock'),
        fromVersion: 'v1',
        version: 'v2'
      },
      warnings: [],
      nextActions: []
    });
    const current = readBaselineFile(ws.path);
    expect(current.ok && current.file.version).toBe('v2');
    expect(existsSync(join(HISTORY_DIR(ws.path, 'v2'), 'capability-baseline.json'))).toBe(true);
  });

  it('when --project is omitted, should update relative to the current directory', async () => {
    // given: the temp workspace is cwd, holding a current v1 baseline and a v2 input
    // when: freeze-update runs with --confirm and --from only
    // then: the default "." root updates the current baseline to v2
    seedCurrent(baselineFile('v1'));
    const from = writeInput('v2.json', baselineFile('v2'));

    const run = await runBaseline('freeze-update', ['--confirm', '--from', from], true);

    expect(run.exitCode).toBe(0);
    expect(run.envelope.data).toMatchObject({
      path: join('.', 'openspec', 'baselines', 'current', 'capability-baseline.json'),
      fromVersion: 'v1',
      version: 'v2'
    });
    const current = readBaselineFile(ws.path);
    expect(current.ok && current.file.version).toBe('v2');
  });
});

describe('(render) and (a11y) freeze envelopes and registration', () => {
  it('when the freeze commands are registered, should expose their names and option flags', () => {
    // given: a fresh baseline parent command
    // when: both freeze registrars attach their commands
    // then: freeze and freeze-update expose the documented options
    const { io } = makeCapturedIo();
    const baseline = new Command('baseline');
    registerBaselineFreezeCommand(baseline, io);
    registerBaselineFreezeUpdateCommand(baseline, io);

    expect(baseline.commands.map((command) => command.name())).toEqual(['freeze', 'freeze-update']);
    const freeze = baseline.commands[0];
    const update = baseline.commands[1];
    expect(freeze?.options.map((option) => option.long)).toEqual(['--from', '--project', '--json']);
    expect(update?.options.map((option) => option.long)).toEqual([
      '--from',
      '--confirm',
      '--project',
      '--json'
    ]);
    expect(freeze?.description()).toContain('capability baseline');
  });

  it('when freeze fails in human mode, should emit one JSON envelope and set exit 1', async () => {
    // given: a freeze request without --from
    // when: freeze runs
    // then: stdout holds the machine envelope and stderr stays empty
    const run = await runBaseline('freeze', ['--project', ws.path]);

    expect(run.exitCode).toBe(1);
    expect(run.captured.stdout).toHaveLength(1);
    expect(run.captured.stderr).toEqual([]);
    expect(run.envelope).toMatchObject({ ok: false, code: 'MISSING_ARG' });
  });
});
