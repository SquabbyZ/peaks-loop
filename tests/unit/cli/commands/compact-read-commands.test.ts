// tests/unit/cli/commands/compact-read-commands.test.ts
//
// The three read-only `peaks compact` lookups through their registered
// subcommands: suggest (session refusal, env signals, 200k/1M next actions,
// explicit and cwd-resolved project roots, failure), recommend (invalid
// phases, documented yes/no rows, not-in-table warning, failure), and
// survival (JSON and text rendering).
//
// Dimensions covered: behavior, render, integration, a11y.

import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, withEnv, type CapturedIo } from '../../_setup/io.js';

const control = vi.hoisted(() => ({
  throwOnRoot: false,
  throwOnRecommend: false
}));

vi.mock('../../../../src/services/config/config-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/config/config-service.js')>();
  return {
    ...actual,
    resolveCanonicalProjectRoot: (path: string) => {
      if (control.throwOnRoot) throw new Error('root boom');
      return actual.resolveCanonicalProjectRoot(path);
    }
  };
});

vi.mock('../../../../src/services/compact/suggest-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/compact/suggest-service.js')>();
  return {
    ...actual,
    buildRecommendEnvelopePure: (
      from: Parameters<typeof actual.buildRecommendEnvelopePure>[0],
      to: Parameters<typeof actual.buildRecommendEnvelopePure>[1]
    ) => {
      if (control.throwOnRecommend) throw new Error('recommend boom');
      return actual.buildRecommendEnvelopePure(from, to);
    }
  };
});

import { registerCompactReadCommands } from '../../../../src/cli/commands/compact-read-commands.js';
import { SURVIVAL_TABLE } from '../../../../src/services/compact/decision-tables.js';

declareDimensions('tests/unit/cli/commands/compact-read-commands.test.ts', [
  'behavior',
  'render',
  'integration',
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

const ENV_KEYS = [
  'COMPACT_CONTEXT_THRESHOLD',
  'COMPACT_CONTEXT_INTERVAL',
  'COMPACT_THRESHOLD',
  'PEAKS_CONTEXT_TOKENS',
  'PEAKS_TOOL_CALLS',
  'PEAKS_MODEL_KIND'
] as const;

const PHASES_LIST = 'research, planning, implementation, testing, debugging';
const PHASES_PIPE = 'research|planning|implementation|testing|debugging';

const roots: string[] = [];
let savedExitCode: typeof process.exitCode;
let previousCwd: string;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  previousCwd = process.cwd();
  control.throwOnRoot = false;
  control.throwOnRecommend = false;
  for (const key of ENV_KEYS) {
    withEnv(key, undefined);
  }
});

afterEach(() => {
  process.chdir(previousCwd);
  process.exitCode = savedExitCode;
  control.throwOnRoot = false;
  control.throwOnRecommend = false;
  while (roots.length > 0) {
    rmSync(roots.pop() as string, { recursive: true, force: true });
  }
});

function makeProject(): string {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'peaks-compact-read-')));
  roots.push(root);
  return root;
}

async function runCompact(args: readonly string[]): Promise<CapturedIo> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  const program = new Command('compact');
  program.exitOverride();
  registerCompactReadCommands(program, io);
  await program.parseAsync(args, { from: 'user' });
  return captured;
}

function envelopeOf(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

async function withCwd<T>(dir: string, fn: () => Promise<T>): Promise<T> {
  process.chdir(dir);
  try {
    return await fn();
  } finally {
    process.chdir(previousCwd);
  }
}

describe('(a11y) suggest session and error refusals', () => {
  it('when no session is bound, should refuse NO_ACTIVE_SESSION in JSON and text modes', async () => {
    // given: a temp project with no session binding and no session override
    // when: compact suggest runs in JSON mode and then in text mode
    // then: both refuse with NO_ACTIVE_SESSION and exit 1, and the hint names workspace init
    const root = makeProject();
    const projectRoot = resolve(root);
    const jsonRun = await runCompact(['suggest', '--project', root, '--json']);
    const envelope = envelopeOf(jsonRun);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'compact.suggest',
      code: 'NO_ACTIVE_SESSION',
      data: { projectRoot }
    });
    expect(envelope.message).toContain('No active session bound.');
    expect(envelope.nextActions).toEqual([`peaks workspace init --project ${projectRoot} --json`]);
    expect(process.exitCode).toBe(1);

    const textRun = await runCompact(['suggest', '--project', root]);
    expect(textRun.stdout).toEqual([]);
    expect(textRun.stderrText()).toContain('NO_ACTIVE_SESSION: No active session bound.');
    expect(process.exitCode).toBe(1);
  });

  it('when project root resolution throws, should report COMPACT_SUGGEST_FAILED and exit 1', async () => {
    // given: resolveCanonicalProjectRoot throwing a plain Error
    // when: compact suggest runs with --project in JSON mode
    // then: the failure envelope names the error and exit 1 is set
    control.throwOnRoot = true;
    const captured = await runCompact(['suggest', '--project', 'whatever', '--json']);
    const envelope = envelopeOf(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'compact.suggest',
      code: 'COMPACT_SUGGEST_FAILED',
      message: 'root boom',
      data: {}
    });
    expect(envelope.nextActions).toEqual([
      'Verify project root and session binding before retrying'
    ]);
    expect(process.exitCode).toBe(1);
  });
});

describe('(behavior) suggest signals and next actions', () => {
  it('when context is below threshold on a 200k window, should print the skip percentage', async () => {
    // given: explicit session, 1000 context tokens and no tool calls
    // when: compact suggest runs in JSON mode
    // then: the suggestion is false and the next action reports 0.5% of 200k
    withEnv('PEAKS_CONTEXT_TOKENS', '1000');
    withEnv('PEAKS_TOOL_CALLS', '0');
    const root = makeProject();
    const captured = await runCompact([
      'suggest',
      '--project',
      root,
      '--session-id',
      'sid-below',
      '--json'
    ]);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('compact.suggest');
    expect(envelope.data).toMatchObject({
      shouldSuggest: false,
      windowKind: '200k',
      tokensUsed: 1000,
      toolCalls: 0,
      source: 'env-vars'
    });
    expect(envelope.nextActions).toEqual(['Context at 0.5% (1000 of 200k); below threshold.']);
    expect(process.exitCode).toBe(0);
  });

  it('when the model is 1m and below threshold, should report the 1M window in the next action', async () => {
    // given: PEAKS_MODEL_KIND=1m with 1000 tokens and no tool calls
    // when: compact suggest runs in JSON mode
    // then: windowKind is 1m and the percentage is computed against 1M
    withEnv('PEAKS_MODEL_KIND', '1m');
    withEnv('PEAKS_CONTEXT_TOKENS', '1000');
    withEnv('PEAKS_TOOL_CALLS', '0');
    const root = makeProject();
    const captured = await runCompact([
      'suggest',
      '--project',
      root,
      '--session-id',
      'sid-1m',
      '--json'
    ]);
    const envelope = envelopeOf(captured);
    expect(envelope.data).toMatchObject({ shouldSuggest: false, windowKind: '1m' });
    expect(envelope.nextActions).toEqual(['Context at 0.1% (1000 of 1M); below threshold.']);
  });

  it('when tool calls cross the threshold, should suggest compacting and name compact force', async () => {
    // given: 50 tool calls with no context-token reading
    // when: compact suggest runs with an explicit session in JSON mode
    // then: the suggestion is true and the next action names the force command
    withEnv('PEAKS_TOOL_CALLS', '50');
    const root = makeProject();
    const captured = await runCompact([
      'suggest',
      '--project',
      root,
      '--session-id',
      'sid-suggest',
      '--json'
    ]);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.data).toMatchObject({ shouldSuggest: true, toolCalls: 50 });
    expect(envelope.nextActions).toEqual([
      'Run `peaks compact force --reason "<short note>"` to checkpoint, then /compact.'
    ]);
    expect(process.exitCode).toBe(0);
  });

  it('when --project is omitted, should resolve the cwd root with and without a marker', async () => {
    // given: a git-marked cwd and a bare cwd, each without a session binding
    // when: compact suggest runs without --project in each
    // then: the refusal reports the marker root first and the cwd fallback second
    const marked = makeProject();
    mkdirSync(join(marked, '.git'));
    const markedRun = await withCwd(marked, () => runCompact(['suggest', '--json']));
    const markedEnvelope = envelopeOf(markedRun);
    expect(markedEnvelope.code).toBe('NO_ACTIVE_SESSION');
    expect(String(markedEnvelope.data.projectRoot).toLowerCase()).toBe(
      resolve(marked).toLowerCase()
    );

    process.exitCode = 0;
    const bare = makeProject();
    const bareRun = await withCwd(bare, () => runCompact(['suggest', '--json']));
    const bareEnvelope = envelopeOf(bareRun);
    expect(bareEnvelope.code).toBe('NO_ACTIVE_SESSION');
    expect(String(bareEnvelope.data.projectRoot).toLowerCase()).toBe(resolve(bare).toLowerCase());
  });
});

describe('(a11y) recommend phase validation', () => {
  it('when --from is invalid, should refuse INVALID_PHASE naming the accepted phases', async () => {
    // given: a bogus --from phase with a valid --to phase
    // when: compact recommend runs in JSON mode
    // then: the code is INVALID_PHASE, data echoes --from, and exit 1 is set
    const captured = await runCompact([
      'recommend',
      '--from',
      'bogus',
      '--to',
      'testing',
      '--json'
    ]);
    const envelope = envelopeOf(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'compact.recommend',
      code: 'INVALID_PHASE',
      message: `--from must be one of ${PHASES_LIST} (got "bogus")`,
      data: { from: 'bogus' }
    });
    expect(envelope.nextActions).toEqual([`Use --from ${PHASES_PIPE}`]);
    expect(process.exitCode).toBe(1);
  });

  it('when --to is invalid, should refuse INVALID_PHASE on stderr in text mode', async () => {
    // given: a valid --from phase with a bogus --to phase
    // when: compact recommend runs without --json
    // then: stderr carries the --to message and help hint, stdout stays empty
    const captured = await runCompact(['recommend', '--from', 'research', '--to', 'bogus']);
    expect(captured.stdout).toEqual([]);
    expect(captured.stderrText()).toContain(
      `INVALID_PHASE: --to must be one of ${PHASES_LIST} (got "bogus")`
    );
    expect(captured.stderrText()).toContain(`- Use --to ${PHASES_PIPE}`);
    expect(process.exitCode).toBe(1);
  });
});

describe('(behavior) recommend lookups', () => {
  it('when a documented yes transition is asked, should return yes, shouldCompact and no hint', async () => {
    // given: the research-to-planning phase pair
    // when: compact recommend runs in JSON mode
    // then: it is ok with the rationale, suggested message and notInTable=false
    const captured = await runCompact([
      'recommend',
      '--from',
      'research',
      '--to',
      'planning',
      '--json'
    ]);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('compact.recommend');
    expect(envelope.data).toEqual({
      from: 'research',
      to: 'planning',
      shouldCompact: true,
      severity: 'yes',
      rationale: 'Research context is bulky; plan is the distilled output',
      suggestedMessage:
        '/compact Focus on planning: research context has been distilled into the plan / todo list.',
      notInTable: false
    });
    expect(envelope.nextActions).toEqual([]);
    expect(process.exitCode).toBe(0);
  });

  it('when a documented no row is asked, should return severity no without a not-in-table hint', async () => {
    // given: the implementation-to-implementation pair
    // when: compact recommend runs in JSON mode
    // then: shouldCompact is false, notInTable is false and the no-row rationale is used
    const captured = await runCompact([
      'recommend',
      '--from',
      'implementation',
      '--to',
      'implementation',
      '--json'
    ]);
    const envelope = envelopeOf(captured);
    expect(envelope.data).toMatchObject({
      severity: 'no',
      shouldCompact: false,
      notInTable: false,
      rationale:
        'Mid-implementation: losing variable names, file paths, and partial state is costly',
      suggestedMessage:
        '/compact Preserve context for ongoing implementation work; do not abandon in-flight state.'
    });
    expect(envelope.nextActions).toEqual([]);
  });

  it('when the phase pair is not in the table, should default to no and add the warning hint', async () => {
    // given: the testing-to-research pair, absent from both tables
    // when: compact recommend runs in JSON mode
    // then: severity is no, notInTable is true and the next action explains the default
    const captured = await runCompact([
      'recommend',
      '--from',
      'testing',
      '--to',
      'research',
      '--json'
    ]);
    const envelope = envelopeOf(captured);
    expect(envelope.data).toMatchObject({
      severity: 'no',
      shouldCompact: false,
      notInTable: true,
      rationale: 'No documented transition; preserve context',
      suggestedMessage:
        '/compact Preserve context for ongoing testing work; do not abandon in-flight state.'
    });
    expect(envelope.warnings).toEqual([
      'Transition testing → research is not in the strategic-compact table; defaulting to severity=no.'
    ]);
    expect(envelope.nextActions).toEqual([]);
  });

  it('when the recommend envelope builder throws, should report COMPACT_RECOMMEND_FAILED', async () => {
    // given: buildRecommendEnvelopePure throwing for a valid phase pair
    // when: compact recommend runs in JSON mode
    // then: the failure envelope echoes both phases and directs to the transition table
    control.throwOnRecommend = true;
    const captured = await runCompact([
      'recommend',
      '--from',
      'research',
      '--to',
      'planning',
      '--json'
    ]);
    const envelope = envelopeOf(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'compact.recommend',
      code: 'COMPACT_RECOMMEND_FAILED',
      message: 'recommend boom',
      data: { from: 'research', to: 'planning' }
    });
    expect(envelope.nextActions).toEqual([
      'Verify the phase pair against the documented transitions'
    ]);
    expect(process.exitCode).toBe(1);
  });
});

describe('(render) survival table', () => {
  it('when survival runs with --json, should return both table columns and the reminder', async () => {
    // given: no inputs beyond --json
    // when: compact survival runs in JSON mode
    // then: the envelope echoes the persists/lost table and the next action warns to persist
    const captured = await runCompact(['survival', '--json']);
    const envelope = envelopeOf(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('compact.survival');
    expect(envelope.data).toEqual({
      persists: [...SURVIVAL_TABLE.persists],
      lost: [...SURVIVAL_TABLE.lost]
    });
    expect(envelope.nextActions).toEqual([
      'Persists = guaranteed across `/compact`. Lost = not preserved; persist to disk before compacting.'
    ]);
    expect(process.exitCode).toBe(0);
  });

  it('when survival runs without --json, should print the data block and next line', async () => {
    // given: no inputs
    // when: compact survival runs in text mode
    // then: stdout carries the JSON data block followed by the next-action line
    const captured = await runCompact(['survival']);
    const data = JSON.parse(captured.stdout[0] ?? '{}') as {
      persists: string[];
      lost: string[];
    };
    expect(data.persists).toEqual([...SURVIVAL_TABLE.persists]);
    expect(data.lost).toEqual([...SURVIVAL_TABLE.lost]);
    expect(captured.text()).toContain(
      'next: Persists = guaranteed across `/compact`. Lost = not preserved; persist to disk before compacting.'
    );
    expect(captured.stderrText()).toBe('');
  });
});
