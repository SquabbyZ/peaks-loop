// tests/unit/cli/commands/quality-knowledge-command-branches.test.ts
//
// Branch-focused tests for `peaks quality knowledge check|match`:
// ready/not-ready reports, gap-ask vs fallback message, option forwarding,
// JSON vs text rendering, default project root and the caught-error envelope.
//
// Dimensions covered: behavior, render, integration, a11y.

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';

const control = vi.hoisted(() => ({
  loadCalls: [] as Array<{ projectRoot: string; knowledgeDir?: string | undefined }>,
  loadResult: null as unknown,
  loadThrows: null as string | null,
  matchCalls: [] as Array<{ scenario: string; report: unknown }>,
  matchResult: null as unknown,
  matchThrows: null as string | null
}));

vi.mock('../../../../src/services/quality/quality-knowledge-load.js', () => ({
  loadKnowledge: (input: { projectRoot: string; knowledgeDir?: string | undefined }) => {
    control.loadCalls.push(input);
    if (control.loadThrows !== null) throw new Error(control.loadThrows);
    return control.loadResult;
  },
  matchKnowledge: (report: unknown, scenario: string) => {
    control.matchCalls.push({ scenario, report });
    if (control.matchThrows !== null) throw new Error(control.matchThrows);
    return control.matchResult;
  }
}));

import { registerKnowledgeCommands } from '../../../../src/cli/commands/quality-knowledge-command.js';
import type {
  KnowledgeDoc,
  KnowledgeMatch,
  KnowledgeReport
} from '../../../../src/services/quality/quality-knowledge-types.js';

declareDimensions('tests/unit/cli/commands/quality-knowledge-command-branches.test.ts', [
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
  data?: Record<string, unknown>;
  warnings?: string[];
  nextActions?: string[];
};

const DOC: KnowledgeDoc = {
  path: 'interfaces/profile.md',
  title: 'Profile service',
  kind: 'interface',
  sections: [{ heading: 'Input fields', body: '- displayName: string' }],
  redactedText: '# Profile service'
};

const GAP = {
  kind: 'index-missing' as const,
  detail: 'kb/index.md is missing',
  ask: 'Tell me which service the knowledge should describe.'
};

function readyReport(): KnowledgeReport {
  return {
    status: 'ready',
    root: 'kb',
    docs: [DOC],
    rules: [{ keywords: ['profile'], docPath: DOC.path }],
    gaps: []
  };
}

function gapReport(): KnowledgeReport {
  return { status: 'not-run', root: 'kb', docs: [], rules: [], gaps: [GAP] };
}

function emptyGapReport(): KnowledgeReport {
  return { status: 'not-run', root: 'kb', docs: [], rules: [], gaps: [] };
}

function readyMatch(): KnowledgeMatch {
  return { status: 'ready', matched: [DOC], keywords: ['profile'], gaps: [] };
}

function gapMatch(): KnowledgeMatch {
  return { status: 'not-run', matched: [], keywords: [], gaps: [GAP] };
}

function emptyGapMatch(): KnowledgeMatch {
  return { status: 'not-run', matched: [], keywords: [], gaps: [] };
}

let savedExitCode: typeof process.exitCode;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  control.loadCalls.length = 0;
  control.loadResult = readyReport();
  control.loadThrows = null;
  control.matchCalls.length = 0;
  control.matchResult = readyMatch();
  control.matchThrows = null;
});

afterEach(() => {
  process.exitCode = savedExitCode;
});

async function runQuality(args: readonly string[]): Promise<{
  captured: CapturedIo;
  exitCode: number;
}> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  const quality = program.command('quality');
  registerKnowledgeCommands(quality, io);
  process.exitCode = 0;
  await program.parseAsync(['quality', 'knowledge', ...args], { from: 'user' });
  return {
    captured,
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : 0
  };
}

function parseEnvelope(captured: CapturedIo): Envelope {
  return JSON.parse(captured.text()) as Envelope;
}

describe('(behavior) quality knowledge check', () => {
  it('when the report is ready, should print the ok summary and exit 0', async () => {
    // given: a ready knowledge report from the loader
    // when: check runs with --project, --dir and --json
    // then: the envelope lists docs, forwards options and exits 0
    const { captured, exitCode } = await runQuality([
      'check',
      '--project',
      '/proj',
      '--dir',
      'kb',
      '--json'
    ]);
    expect(exitCode).toBe(0);
    const envelope = parseEnvelope(captured);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('quality.knowledge.check');
    expect(envelope.data).toEqual({
      status: 'ready',
      root: 'kb',
      docs: [{ path: DOC.path, title: DOC.title, kind: DOC.kind }],
      gaps: []
    });
    expect(control.loadCalls[0]).toEqual({ projectRoot: '/proj', knowledgeDir: 'kb' });
  });

  it('when the report is not ready, should carry the first gap ask and exit 2', async () => {
    // given: a not-ready report with one gap
    // when: check runs as JSON
    // then: the failure envelope uses QUALITY_KNOWLEDGE_NOT_RUN and the gap ask
    control.loadResult = gapReport();
    const { captured, exitCode } = await runQuality(['check', '--json']);
    expect(exitCode).toBe(2);
    const envelope = parseEnvelope(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'quality.knowledge.check',
      code: 'QUALITY_KNOWLEDGE_NOT_RUN',
      message: GAP.ask
    });
    expect(envelope.data?.status).toBe('not-run');
    expect(envelope.data?.gaps).toEqual([GAP]);
  });

  it('when the not-ready report has no gaps, should use the fallback message', async () => {
    // given: a not-ready report whose gaps array is empty
    // when: check runs as JSON
    // then: the envelope falls back to the generic not-ready message
    control.loadResult = emptyGapReport();
    const { captured, exitCode } = await runQuality(['check', '--json']);
    expect(exitCode).toBe(2);
    const envelope = parseEnvelope(captured);
    expect(envelope.code).toBe('QUALITY_KNOWLEDGE_NOT_RUN');
    expect(envelope.message).toBe('the knowledge base is not ready');
  });

  it('when the loader throws, should report QUALITY_KNOWLEDGE_ERROR and exit 2', async () => {
    // given: loadKnowledge throwing an error
    // when: check runs as JSON
    // then: the caught-error envelope carries the message and exit 2
    control.loadThrows = 'index unreadable';
    const { captured, exitCode } = await runQuality(['check', '--json']);
    expect(exitCode).toBe(2);
    const envelope = parseEnvelope(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'quality.knowledge.check',
      code: 'QUALITY_KNOWLEDGE_ERROR',
      message: 'index unreadable',
      data: { status: 'not-run' }
    });
  });
});

describe('(render) quality knowledge output modes', () => {
  it('when check succeeds without --json, should print the summary data only', async () => {
    // given: a ready report and no JSON flag
    // when: check runs
    // then: stdout is the data payload and exit stays 0
    const { captured, exitCode } = await runQuality(['check', '--dir', 'kb']);
    expect(exitCode).toBe(0);
    const payload = JSON.parse(captured.text()) as Record<string, unknown>;
    expect(payload['status']).toBe('ready');
    expect(payload['root']).toBe('kb');
    expect(control.loadCalls[0]?.projectRoot).toBe(process.cwd());
  });

  it('when check fails without --json, should print the failure line to stderr', async () => {
    // given: a not-ready report and no JSON flag
    // when: check runs
    // then: stdout stays empty and stderr names the code and ask
    control.loadResult = gapReport();
    const { captured, exitCode } = await runQuality(['check']);
    expect(exitCode).toBe(2);
    expect(captured.stdout).toEqual([]);
    expect(captured.stderrText()).toContain(`QUALITY_KNOWLEDGE_NOT_RUN: ${GAP.ask}`);
  });

  it('when check throws without --json, should print the error line to stderr', async () => {
    // given: the loader throwing and no JSON flag
    // when: check runs
    // then: stderr carries QUALITY_KNOWLEDGE_ERROR and exit is 2
    control.loadThrows = 'boom';
    const { captured, exitCode } = await runQuality(['check']);
    expect(exitCode).toBe(2);
    expect(captured.stderrText()).toContain('QUALITY_KNOWLEDGE_ERROR: boom');
  });

  it('when match succeeds without --json, should print the matched payload', async () => {
    // given: a ready match result and no JSON flag
    // when: match runs with a scenario
    // then: stdout carries the matched doc headings and keywords
    const { captured, exitCode } = await runQuality([
      'match',
      '--scenario',
      'update the profile',
      '--dir',
      'kb'
    ]);
    expect(exitCode).toBe(0);
    const payload = JSON.parse(captured.text()) as {
      status: string;
      keywords: string[];
      matched: Array<{ sections: string[] }>;
    };
    expect(payload.status).toBe('ready');
    expect(payload.keywords).toEqual(['profile']);
    expect(payload.matched[0]?.sections).toEqual(['Input fields']);
    expect(control.matchCalls[0]?.scenario).toBe('update the profile');
  });

  it('when match fails without --json, should print the failure line to stderr', async () => {
    // given: a not-ready match result and no JSON flag
    // when: match runs
    // then: stderr names the code and ask and exit is 2
    control.matchResult = gapMatch();
    const { captured, exitCode } = await runQuality(['match', '--scenario', 'nothing']);
    expect(exitCode).toBe(2);
    expect(captured.stderrText()).toContain(`QUALITY_KNOWLEDGE_NOT_RUN: ${GAP.ask}`);
  });
});

describe('(integration) quality knowledge match', () => {
  it('when a scenario matches, should return matched docs and exit 0', async () => {
    // given: a ready match with one doc and one section
    // when: match runs as JSON with a scenario and dir
    // then: the envelope maps sections to headings and forwards the scenario
    const { captured, exitCode } = await runQuality([
      'match',
      '--scenario',
      'update the profile',
      '--dir',
      'kb',
      '--json'
    ]);
    expect(exitCode).toBe(0);
    const envelope = parseEnvelope(captured);
    expect(envelope).toMatchObject({
      ok: true,
      command: 'quality.knowledge.match',
      data: {
        status: 'ready',
        keywords: ['profile'],
        matched: [
          {
            path: DOC.path,
            title: DOC.title,
            kind: DOC.kind,
            sections: ['Input fields']
          }
        ],
        gaps: []
      }
    });
    expect(control.matchCalls[0]).toMatchObject({ scenario: 'update the profile' });
  });

  it('when no knowledge matches, should report the gap ask and exit 2', async () => {
    // given: a not-ready match carrying one gap
    // when: match runs as JSON
    // then: the failure envelope has QUALITY_KNOWLEDGE_NOT_RUN and an empty matched list
    control.matchResult = gapMatch();
    const { captured, exitCode } = await runQuality([
      'match',
      '--scenario',
      'send invoice',
      '--json'
    ]);
    expect(exitCode).toBe(2);
    const envelope = parseEnvelope(captured);
    expect(envelope).toMatchObject({
      ok: false,
      command: 'quality.knowledge.match',
      code: 'QUALITY_KNOWLEDGE_NOT_RUN',
      message: GAP.ask,
      data: { status: 'not-run', keywords: [], matched: [], gaps: [GAP] }
    });
  });

  it('when the match result has no gaps, should use the fallback message', async () => {
    // given: a not-ready match whose gaps array is empty
    // when: match runs as JSON
    // then: the envelope falls back to the generic no-match message
    control.matchResult = emptyGapMatch();
    const { captured, exitCode } = await runQuality(['match', '--scenario', 'x', '--json']);
    expect(exitCode).toBe(2);
    expect(parseEnvelope(captured).message).toBe('no knowledge matches the scenario');
  });

  it('when the matcher throws, should report QUALITY_KNOWLEDGE_ERROR and exit 2', async () => {
    // given: matchKnowledge throwing
    // when: match runs as JSON
    // then: the caught-error envelope carries the message and exit 2
    control.matchThrows = 'matcher exploded';
    const { captured, exitCode } = await runQuality(['match', '--scenario', 'x', '--json']);
    expect(exitCode).toBe(2);
    expect(parseEnvelope(captured)).toMatchObject({
      ok: false,
      command: 'quality.knowledge.match',
      code: 'QUALITY_KNOWLEDGE_ERROR',
      message: 'matcher exploded',
      data: { status: 'not-run' }
    });
  });

  it('when the matcher throws without --json, should print the error line to stderr', async () => {
    // given: matchKnowledge throwing and no JSON flag
    // when: match runs with a scenario
    // then: stderr carries QUALITY_KNOWLEDGE_ERROR and exit is 2
    control.matchThrows = 'matcher exploded';
    const { captured, exitCode } = await runQuality(['match', '--scenario', 'x']);
    expect(exitCode).toBe(2);
    expect(captured.stderrText()).toContain('QUALITY_KNOWLEDGE_ERROR: matcher exploded');
  });
});

describe('(a11y) command surface and option help', () => {
  it('when the command help is requested, should describe check and match with their options', () => {
    // given: a fresh commander program with the quality knowledge commands
    // when: help text is collected for both subcommands
    // then: each exposes its description and required options
    const program = new Command();
    const quality = program.command('quality');
    const { io } = makeCapturedIo();
    registerKnowledgeCommands(quality, io);
    const knowledge = program.commands
      .find((cmd) => cmd.name() === 'quality')
      ?.commands.find((cmd) => cmd.name() === 'knowledge');
    expect(knowledge?.commands.map((cmd) => cmd.name())).toEqual(['check', 'match']);
    const check = knowledge?.commands.find((cmd) => cmd.name() === 'check');
    const match = knowledge?.commands.find((cmd) => cmd.name() === 'match');
    expect(check?.helpInformation()).toContain('--dir <path>');
    expect(check?.helpInformation()).toContain('--project <path>');
    expect(match?.helpInformation()).toContain('--scenario <text>');
    expect(match?.helpInformation()).toContain('--json');
  });
});
