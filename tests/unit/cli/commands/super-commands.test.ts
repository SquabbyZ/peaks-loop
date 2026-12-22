// tests/unit/cli/commands/super-commands.test.ts
//
// Behavior, JSON envelope rendering, Commander wiring and error-message
// coverage for the `peaks make|learn|check|run|ask|share|version|status`
// routing commands registered by `registerSuperCommands`.
//
// Dimensions covered: behavior, render, integration, a11y.

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';
import { registerSuperCommands, type SuperRouteData } from '../../../../src/cli/commands/_super.js';

declareDimensions('tests/unit/cli/commands/super-commands.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

type SuccessEnvelope = {
  ok: true;
  data: SuperRouteData;
  warnings: string[];
  nextActions: string[];
};

type ErrorEnvelope = {
  ok: false;
  command: string;
  code: string;
  message: string;
  data: Record<string, never>;
  warnings: string[];
  nextActions: string[];
};

function runSuper(argv: readonly string[]): CapturedIo {
  const program = new Command();
  const { io, captured } = makeCapturedIo();
  registerSuperCommands(program, io);
  program.parse(['node', 'peaks', ...argv], { from: 'node' });
  return captured;
}

function readEnvelope<T>(captured: CapturedIo): T {
  expect(captured.stdout).toHaveLength(1);
  return JSON.parse(captured.stdout[0] as string) as T;
}

let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
});

describe('behavior — routed commands', () => {
  it('when make goals match each keyword family, should route to the matching skill', () => {
    // given: one make goal per configured route family
    // when: each goal is parsed through the registered make command
    // then: each route reports confidence 0.92 and the other routing alternatives
    const cases: Array<[string, string]> = [
      ['please implement the feature', 'peaks-code'],
      ['write a blog post', 'peaks-content'],
      ['set up ui governance', 'peaks-design'],
      ['check project health', 'peaks-doctor'],
      ['fix issues this week', 'peaks-issue-fix-orchestrator']
    ];
    for (const [goal, expected] of cases) {
      const envelope = readEnvelope<SuccessEnvelope>(runSuper(['make', goal]));
      expect(envelope.ok).toBe(true);
      expect(envelope.data.routedSkill).toBe(expected);
      expect(envelope.data.confidence).toBe(0.92);
      expect(envelope.data.alternatives).toHaveLength(4);
      expect(envelope.data.alternatives).not.toContain(expected);
      expect(envelope.data.rationale).toBe(
        `Natural-language make intent matches the ${expected} route`
      );
      expect(envelope.data.nextActions).toEqual([
        `LLM: dispatch ${expected} sub-agent with this goal`
      ]);
    }
  });

  it('when a make goal matches no keyword, should fall back to the peaks-compose front door', () => {
    // given: a make goal containing none of the configured keywords
    // when: the make command routes it
    // then: the default front door is selected with confidence 0.25 and all routes as alternatives
    const envelope = readEnvelope<SuccessEnvelope>(runSuper(['make', 'organize my notes']));
    expect(envelope.data.routedSkill).toBe('peaks-compose');
    expect(envelope.data.confidence).toBe(0.25);
    expect(envelope.data.alternatives).toEqual([
      'peaks-code',
      'peaks-content',
      'peaks-design',
      'peaks-doctor',
      'peaks-issue-fix-orchestrator'
    ]);
    expect(envelope.data.rationale).toBe(
      'No route keyword matched; the default front door is peaks-compose, which classifies the goal before any lane runs'
    );
    expect(envelope.data.nextActions).toEqual([
      'LLM: dispatch peaks-compose sub-agent with this goal'
    ]);
  });

  it('when learn goals match or miss keywords, should route to sop or sediment and default to sop', () => {
    // given: learn inputs for sop, sediment and an unmatched phrase
    // when: each is parsed through the learn command
    // then: keyword hits use confidence 0.92 and the miss picks the first candidate at 0.25
    const matched = readEnvelope<SuccessEnvelope>(runSuper(['learn', 'write a runbook']));
    expect(matched.data.routedSkill).toBe('peaks-sop');
    expect(matched.data.confidence).toBe(0.92);
    expect(matched.data.alternatives).toEqual(['peaks-solo sediment']);

    const sediment = readEnvelope<SuccessEnvelope>(runSuper(['learn', 'capture a lesson']));
    expect(sediment.data.routedSkill).toBe('peaks-solo sediment');
    expect(sediment.data.confidence).toBe(0.92);

    const unmatched = readEnvelope<SuccessEnvelope>(runSuper(['learn', 'something vague']));
    expect(unmatched.data.routedSkill).toBe('peaks-sop');
    expect(unmatched.data.confidence).toBe(0.25);
    expect(unmatched.data.alternatives).toEqual(['peaks-solo sediment']);
    expect(unmatched.data.rationale).toBe(
      'No route keyword matched; default candidate selected for LLM arbitration'
    );
  });

  it('when check goals match or miss keywords, should route audit, doctor and security with an audit default', () => {
    // given: check inputs for each route family and an unmatched phrase
    // when: each is parsed through the check command
    // then: matches use confidence 0.92 and the miss falls back to the first candidate
    expect(
      readEnvelope<SuccessEnvelope>(runSuper(['check', 'red lines review'])).data.routedSkill
    ).toBe('peaks-audit');
    expect(
      readEnvelope<SuccessEnvelope>(runSuper(['check', 'doctor health'])).data.routedSkill
    ).toBe('peaks-doctor');
    expect(
      readEnvelope<SuccessEnvelope>(runSuper(['check', 'find a vulnerability'])).data.routedSkill
    ).toBe('peaks-security-audit');
    const unmatched = readEnvelope<SuccessEnvelope>(runSuper(['check', 'something else']));
    expect(unmatched.data.routedSkill).toBe('peaks-audit');
    expect(unmatched.data.confidence).toBe(0.25);
    expect(unmatched.data.alternatives).toEqual(['peaks-doctor', 'peaks-security-audit']);
    expect(unmatched.data.rationale).toBe(
      'No route keyword matched; default candidate selected for LLM arbitration'
    );
  });

  it('when run goals match or miss keywords, should route workflow, job and dispatch with a workflow default', () => {
    // given: run inputs for each route family and an unmatched phrase
    // when: each is parsed through the run command
    // then: matches use confidence 0.92 and the miss falls back to the first candidate
    expect(
      readEnvelope<SuccessEnvelope>(runSuper(['run', 'build a workflow'])).data.routedSkill
    ).toBe('peaks-workflow');
    expect(
      readEnvelope<SuccessEnvelope>(runSuper(['run', 'start a slice batch'])).data.routedSkill
    ).toBe('peaks-job');
    expect(
      readEnvelope<SuccessEnvelope>(runSuper(['run', 'dispatch a sub-agent'])).data.routedSkill
    ).toBe('peaks-dispatch');
    const unmatched = readEnvelope<SuccessEnvelope>(runSuper(['run', 'do the thing']));
    expect(unmatched.data.routedSkill).toBe('peaks-workflow');
    expect(unmatched.data.confidence).toBe(0.25);
    expect(unmatched.data.alternatives).toEqual(['peaks-job', 'peaks-dispatch']);
  });

  it('when the goal has mixed case and surrounding whitespace, should normalize before matching', () => {
    // given: an upper-case goal padded with spaces
    // when: the make command trims and normalizes it
    // then: the keyword match still selects peaks-code with confidence 0.92
    const envelope = readEnvelope<SuccessEnvelope>(runSuper(['make', '   IMPLEMENT A FEATURE   ']));
    expect(envelope.data.routedSkill).toBe('peaks-code');
    expect(envelope.data.confidence).toBe(0.92);
  });

  it('when fixed commands are invoked, should return the fixed operator handoff with confidence 1', () => {
    // given: the share, version and status commands
    // when: each command is parsed through the registered program
    // then: each returns its fixed skill, empty alternatives and handoff rationale
    const cases: Array<[string, string]> = [
      ['share', 'peaks-sub-agent-share'],
      ['version', 'peaks-version'],
      ['status', 'peaks-status']
    ];
    for (const [command, skill] of cases) {
      const envelope = readEnvelope<SuccessEnvelope>(runSuper([command]));
      expect(envelope.data).toEqual({
        routedSkill: skill,
        confidence: 1,
        alternatives: [],
        rationale: `Fixed operator handoff for ${skill}`,
        nextActions: [`LLM: dispatch ${skill} sub-agent`]
      });
    }
  });

  it('when ask receives a non-blank question, should delegate it to peaks-solo', () => {
    // given: a free-form question argument
    // when: the ask command action runs
    // then: peaks-solo is selected with confidence 1 and a question-specific next action
    const envelope = readEnvelope<SuccessEnvelope>(
      runSuper(['ask', 'what should I work on next?'])
    );
    expect(envelope.data).toEqual({
      routedSkill: 'peaks-solo',
      confidence: 1,
      alternatives: [],
      rationale: 'Free-form question delegated to the Peaks solo dispatcher',
      nextActions: ['LLM: dispatch peaks-solo with this question']
    });
  });
});

describe('render — JSON envelope shape', () => {
  it('when a routed command succeeds, should emit one JSON line mirroring nextActions', () => {
    // given: a matching make goal
    // when: the command writes its envelope to captured stdout
    // then: the single line parses as ok/data/warnings/nextActions with no trailing newline
    const captured = runSuper(['make', 'refactor the cli']);
    expect(captured.stdout).toHaveLength(1);
    const raw = captured.stdout[0] as string;
    expect(raw).not.toContain('\n');
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual(['data', 'nextActions', 'ok', 'warnings']);
    expect(parsed.ok).toBe(true);
    expect(parsed.warnings).toEqual([]);
    const data = parsed.data as SuperRouteData;
    expect(parsed.nextActions).toEqual(data.nextActions);
    expect(Object.keys(data).sort()).toEqual([
      'alternatives',
      'confidence',
      'nextActions',
      'rationale',
      'routedSkill'
    ]);
  });

  it('when a fixed command succeeds, should emit the same envelope shape', () => {
    // given: the version fixed command
    // when: the action writes its envelope
    // then: ok is true, warnings is empty and nextActions mirrors the data nextActions
    const captured = runSuper(['version']);
    expect(captured.stdout).toHaveLength(1);
    const parsed = JSON.parse(captured.stdout[0] as string) as SuccessEnvelope;
    expect(Object.keys(parsed).sort()).toEqual(['data', 'nextActions', 'ok', 'warnings']);
    expect(parsed.ok).toBe(true);
    expect(parsed.warnings).toEqual([]);
    expect(parsed.nextActions).toEqual(parsed.data.nextActions);
  });
});

describe('integration — Commander registration', () => {
  it('when registerSuperCommands runs, should register all eight subcommands with their arguments', () => {
    // given: a fresh Commander program and captured IO
    // when: registerSuperCommands wires the subcommands
    // then: the command names and help signatures match the expected surface
    const program = new Command();
    const { io } = makeCapturedIo();
    registerSuperCommands(program, io);
    expect(program.commands.map((command) => command.name())).toEqual([
      'make',
      'learn',
      'check',
      'run',
      'share',
      'version',
      'ask',
      'status'
    ]);
    const help = program.helpInformation();
    expect(help).toContain('make <goal>');
    expect(help).toContain('learn <kind>');
    expect(help).toContain('check <target>');
    expect(help).toContain('run <workflow>');
    expect(help).toContain('ask <question>');
  });

  it('when a routed command succeeds, should leave process.exitCode untouched', () => {
    // given: an explicit zero exit code before invoking a valid command
    // when: the share command action runs
    // then: the process exit code remains zero
    process.exitCode = 0;
    runSuper(['share']);
    expect(process.exitCode).toBe(0);
  });
});

describe('a11y — missing-argument errors', () => {
  it('when routed commands receive a blank argument, should emit MISSING_ARG and set exit code 1', () => {
    // given: a whitespace-only argument for each routed command
    // when: each command action validates the trimmed input
    // then: each prints an error envelope naming its argument and exit code becomes 1
    const cases: Array<[string, string, string]> = [
      ['make', 'goal', 'super.make'],
      ['learn', 'kind', 'super.learn'],
      ['check', 'target', 'super.check'],
      ['run', 'workflow', 'super.run']
    ];
    for (const [command, argument, envelopeCommand] of cases) {
      process.exitCode = 0;
      const captured = runSuper([command, '   ']);
      const envelope = readEnvelope<ErrorEnvelope>(captured);
      expect(envelope).toEqual({
        ok: false,
        command: envelopeCommand,
        code: 'MISSING_ARG',
        message: `${argument} must not be blank`,
        data: {},
        warnings: [],
        nextActions: []
      });
      expect(process.exitCode).toBe(1);
    }
  });

  it('when ask receives a blank question, should emit MISSING_ARG with the question message', () => {
    // given: a whitespace-only question argument
    // when: the ask command action runs
    // then: a single error envelope names the question argument and exit code is 1
    process.exitCode = 0;
    const captured = runSuper(['ask', '   ']);
    const envelope = readEnvelope<ErrorEnvelope>(captured);
    expect(envelope).toEqual({
      ok: false,
      command: 'super.ask',
      code: 'MISSING_ARG',
      message: 'question must not be blank',
      data: {},
      warnings: [],
      nextActions: []
    });
    expect(process.exitCode).toBe(1);
    expect(captured.stdout[0]).toBe(JSON.stringify(envelope));
  });
});
