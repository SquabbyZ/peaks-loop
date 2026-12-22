// tests/unit/cli/commands/skill-search-commands.test.ts
//
// `peaks skill search` through its registered Commander command: option
// coercion into the Zod schema, validation diagnostics on stderr, JSON-array
// stdout on match and no-match, service-error exit code 2 and parent wiring.
//
// Dimensions covered: behavior, render, integration, a11y.

import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo, type CapturedIo } from '../../_setup/io.js';

declareDimensions('tests/unit/cli/commands/skill-search-commands.test.ts', [
  'behavior',
  'render',
  'integration',
  'a11y'
]);

const searchControl = vi.hoisted(() => ({
  calls: [] as unknown[],
  results: [] as unknown[],
  fail: false
}));

vi.mock('../../../../src/services/skill/skill-search-service.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../src/services/skill/skill-search-service.js')>();
  return {
    ...actual,
    searchSkills: (async (input: Parameters<typeof actual.searchSkills>[0]) => {
      searchControl.calls.push(input);
      if (searchControl.fail) throw new Error('pool unreachable');
      return searchControl.results as Awaited<ReturnType<typeof actual.searchSkills>>;
    }) as typeof actual.searchSkills
  };
});

import { registerSkillSearchCommand } from '../../../../src/cli/commands/skill-search-commands.js';

type RunResult = {
  captured: CapturedIo;
  exitCode: number;
};

let savedExitCode: string | number | null | undefined;

async function runSkillSearch(args: readonly string[]): Promise<RunResult> {
  process.exitCode = 0;
  const { io, captured } = makeCapturedIo();
  const program = new Command('peaks');
  program.exitOverride();
  program.command('skill');
  registerSkillSearchCommand(program, io);
  await program.parseAsync(['skill', 'search', ...args], { from: 'user' });
  const exitCode = typeof process.exitCode === 'number' ? process.exitCode : 0;
  return { captured, exitCode };
}

function skillCommandRegistration(): Command {
  const { io } = makeCapturedIo();
  const program = new Command('peaks');
  program.command('skill');
  registerSkillSearchCommand(program, io);
  const skill = program.commands.find((command) => command.name() === 'skill');
  const search = skill?.commands.find((command) => command.name() === 'search');
  if (search === undefined) throw new Error('skill search command was not registered');
  return search;
}

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
  searchControl.calls.length = 0;
  searchControl.results = [];
  searchControl.fail = false;
});

afterEach(() => {
  process.exitCode = savedExitCode;
});

describe('(behavior) skill search registration and validation', () => {
  it('when the parent skill command is missing, should throw a visible wiring error', () => {
    // given: a program with no `skill` parent command
    // when: registerSkillSearchCommand is called
    // then: it explains that the parent must be registered first
    const { io } = makeCapturedIo();
    expect(() => registerSkillSearchCommand(new Command('peaks'), io)).toThrow(
      /parent `skill` command not found/
    );
  });

  it('when the parent skill command exists, should register search with all flags', () => {
    // given: a program whose `skill` parent exists
    // when: registerSkillSearchCommand attaches the search subcommand
    // then: the documented options and description are exposed
    const search = skillCommandRegistration();
    expect(search.options.map((option) => option.long)).toEqual([
      '--query',
      '--tag',
      '--domain',
      '--limit',
      '--include-internal'
    ]);
    expect(search.description()).toContain('Search the in-tree skill pool');
  });

  it('when no filter flag is passed, should reject with the root validation issue and exit 1', async () => {
    // given: an invocation carrying no query, tag or domain
    // when: skill search runs
    // then: the root schema issue is written to stderr, nothing reaches stdout and exit is 1
    const run = await runSkillSearch([]);
    expect(run.exitCode).toBe(1);
    expect(run.captured.stdout).toEqual([]);
    expect(run.captured.stderrText()).toContain(
      '<root>: At least one of --query / --tag / --domain is required'
    );
    expect(searchControl.calls).toEqual([]);
  });

  it('when domain and limit are invalid, should print path-prefixed issues and exit 1', async () => {
    // given: an unknown domain and an out-of-range limit
    // when: skill search runs
    // then: each issue is prefixed by its field path and the service is not called
    const run = await runSkillSearch(['--domain', 'bogus', '--limit', '0']);
    expect(run.exitCode).toBe(1);
    expect(run.captured.stdout).toEqual([]);
    expect(run.captured.stderrText()).toContain('domain:');
    expect(run.captured.stderrText()).toContain('limit:');
    expect(searchControl.calls).toEqual([]);
  });
});

describe('(render) and (integration) skill search service delegation', () => {
  it('when every filter is supplied, should pass coerced options and emit the JSON array', async () => {
    // given: a service result and all five options set
    // when: skill search runs with the full option set
    // then: the parsed input reaches the service and stdout holds the JSON array
    const result = {
      name: 'peaks-code',
      description: 'Code workflow',
      triggers: ['peaks-code'],
      tags: ['orchestrator'],
      domain: 'code',
      matchScore: 1
    };
    searchControl.results = [result];
    const run = await runSkillSearch([
      '--query',
      'code',
      '--tag',
      'orchestrator',
      '--domain',
      'code',
      '--limit',
      '2',
      '--include-internal'
    ]);
    expect(run.exitCode).toBe(0);
    expect(run.captured.stderr).toEqual([]);
    expect(JSON.parse(run.captured.text())).toEqual([result]);
    expect(searchControl.calls[0]).toEqual({
      query: 'code',
      tag: 'orchestrator',
      domain: 'code',
      limit: 2,
      includeInternal: true
    });
  });

  it('when only tag is supplied, should apply schema defaults and emit an empty array', async () => {
    // given: no matching skills for a tag search
    // when: skill search runs with --tag only
    // then: defaults fill limit/includeInternal and stdout is exactly []
    const run = await runSkillSearch(['--tag', 'triage']);
    expect(run.exitCode).toBe(0);
    expect(run.captured.stderr).toEqual([]);
    expect(run.captured.text()).toBe('[]');
    expect(searchControl.calls[0]).toEqual({
      tag: 'triage',
      limit: 20,
      includeInternal: false
    });
  });

  it('when only query is supplied, should map query and default the remaining fields', async () => {
    // given: a query-only search with no service results
    // when: skill search runs
    // then: the query reaches the service and the stdout array is empty
    const run = await runSkillSearch(['--query', 'peaks']);
    expect(run.exitCode).toBe(0);
    expect(run.captured.text()).toBe('[]');
    expect(searchControl.calls[0]).toEqual({
      query: 'peaks',
      limit: 20,
      includeInternal: false
    });
  });

  it('when the search service throws, should write the failure to stderr and exit 2', async () => {
    // given: a service that rejects with a pool read failure
    // when: skill search runs with a valid query
    // then: stdout stays empty, stderr names the failure and the exit code is 2
    searchControl.fail = true;
    const run = await runSkillSearch(['--query', 'code']);
    expect(run.exitCode).toBe(2);
    expect(run.captured.stdout).toEqual([]);
    expect(run.captured.stderrText()).toContain('skill.search failed: pool unreachable');
  });
});
