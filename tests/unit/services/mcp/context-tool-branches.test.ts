// tests/unit/services/mcp/context-tool-branches.test.ts
//
// Branch-focused behavior coverage for `peaks_context_compress`: malformed
// envelope shapes, field formatting/truncation, nested context fields,
// parameter rejections, skipped entries, failed sources and the no-entry path.
//
// Dimensions covered: behavior, render (plain-text summary), a11y (failure and
// rejection prose), integration (tool surface loaded from the whitelist).
// Omitted: none.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import type { CliExecution } from '../../../../src/services/mcp/cli-executor.js';
import { callContextCompressTool } from '../../../../src/services/mcp/context-tool.js';
import {
  loadToolDefinitions,
  type McpToolDefinition
} from '../../../../src/services/mcp/surface.js';
import type { ReadOnlyWhitelistEntry } from '../../../../src/services/readonly-surface/readonly-whitelist.js';

declareDimensions('tests/unit/services/mcp/context-tool-branches.test.ts', [
  'behavior',
  'render',
  'a11y',
  'integration'
]);

function contextTool(): McpToolDefinition {
  const tool = loadToolDefinitions().find((t) => t.name === 'peaks_context_compress');
  if (tool === undefined) throw new Error('peaks_context_compress is not in the surface');
  return tool;
}

function entryNamed(id: string): ReadOnlyWhitelistEntry {
  const entry = contextTool().entries.find((candidate) => candidate.id === id);
  if (entry === undefined) throw new Error(`missing entry ${id}`);
  return entry;
}

function toolWith(entries: readonly ReadOnlyWhitelistEntry[]): McpToolDefinition {
  return { ...contextTool(), entries };
}

function textOf(result: { content: ReadonlyArray<{ text?: string }> }): string {
  return result.content.map((c) => c.text ?? '').join('\n');
}

function cliResult(
  argv: readonly string[],
  stdout: string,
  exitCode: number | null = 0,
  launchError?: string
): CliExecution {
  return {
    argv,
    exitCode,
    stdout,
    stderr: '',
    timedOut: false,
    ...(launchError !== undefined ? { launchError } : {})
  };
}

function stub(
  handler: (argv: readonly string[]) => CliExecution
): (argv: readonly string[]) => Promise<CliExecution> {
  return async (argv) => handler(argv);
}

function failureLine(failure: string): string {
  return `- ctx-skill-presence: unavailable (${failure.slice(0, 400)})`;
}

describe('behavior — summary fields and nested context facts', () => {
  it('when skill presence carries every fact, should include skill, gate, ratio and a non-none action', async () => {
    // given: a presence envelope with all nested context fields
    // when: the tool runs with no rid
    // then: all four fact lines appear in the summary
    const stdout = JSON.stringify({
      ok: true,
      data: {
        skill: 'peaks-code',
        gate: 'qa-handoff',
        context: { ratioPct: '42.5%', action: 'compact', mode: 'standard' }
      }
    });
    const result = await callContextCompressTool(
      toolWith([entryNamed('ctx-skill-presence')]),
      { project: '/tmp/project' },
      { cwd: '/tmp/project', execute: stub((argv) => cliResult(argv, stdout)) }
    );
    const text = textOf(result);
    expect(text).toContain('- active skill: peaks-code');
    expect(text).toContain('- gate: qa-handoff');
    expect(text).toContain('- context used: 42.5%');
    expect(text).toContain('- context action: compact');
    expect(result.isError).toBeUndefined();
  });

  it('when the presence data omits fields and the action is none, should print only the present facts', async () => {
    // given: presence data with a numeric ratio and action none, then empty data
    // when: the tool runs for each
    // then: absent fields and the none action are suppressed, and empty data yields no bullets
    const partial = JSON.stringify({
      data: { skill: 'peaks-code', context: { ratioPct: 42.5, action: 'none' } }
    });
    const partialResult = await callContextCompressTool(
      toolWith([entryNamed('ctx-skill-presence')]),
      {},
      { execute: stub((argv) => cliResult(argv, partial)) }
    );
    const partialText = textOf(partialResult);
    expect(partialText).toContain('- active skill: peaks-code');
    expect(partialText).toContain('- context used: 42.5');
    expect(partialText).not.toContain('gate:');
    expect(partialText).not.toContain('context action:');

    const emptyResult = await callContextCompressTool(
      toolWith([entryNamed('ctx-skill-presence')]),
      {},
      { execute: stub((argv) => cliResult(argv, JSON.stringify({ data: {} }))) }
    );
    expect(textOf(emptyResult)).not.toContain('\n- ');
    expect(textOf(emptyResult)).toContain('Peaks-Loop resume summary');
  });

  it('when request fields are numbers, booleans or objects, should stringify primitives and drop objects', async () => {
    // given: request data with a numeric id, boolean state and object path
    // when: the tool runs with rid, role and project
    // then: number and boolean stringify while the object path is omitted
    const stdout = JSON.stringify({ data: { requestId: 7, state: true, path: { nested: 1 } } });
    const result = await callContextCompressTool(
      toolWith([entryNamed('ctx-request-show')]),
      { rid: 'rid-1', role: 'rd', project: '/abs/project' },
      { execute: stub((argv) => cliResult(argv, stdout)) }
    );
    const text = textOf(result);
    expect(text).toContain('- request: 7');
    expect(text).toContain('- request state: true');
    expect(text).not.toContain('- request artifact');
  });

  it('when request fields are strings, should include the request id, state and artifact path', async () => {
    // given: a fully populated request envelope
    // when: the tool runs
    // then: all three request lines appear
    const stdout = JSON.stringify({
      data: { requestId: 'rid-1', state: 'qa-handoff', path: '.peaks/r/001.md' }
    });
    const result = await callContextCompressTool(
      toolWith([entryNamed('ctx-request-show')]),
      { rid: 'rid-1', role: 'rd', project: '/abs/project' },
      { execute: stub((argv) => cliResult(argv, stdout)) }
    );
    const text = textOf(result);
    expect(text).toContain('- request: rid-1');
    expect(text).toContain('- request state: qa-handoff');
    expect(text).toContain('- request artifact: .peaks/r/001.md');
  });

  it('when a string field is longer than the cap, should truncate it to 400 characters', async () => {
    // given: a skill name of 450 characters
    // when: the tool builds the summary
    // then: the field is sliced to 400 characters
    const long = 'x'.repeat(450);
    const stdout = JSON.stringify({ data: { skill: long } });
    const result = await callContextCompressTool(
      toolWith([entryNamed('ctx-skill-presence')]),
      {},
      { execute: stub((argv) => cliResult(argv, stdout)) }
    );
    const text = textOf(result);
    expect(text).toContain(`- active skill: ${'x'.repeat(400)}`);
    expect(text).not.toContain('x'.repeat(401));
  });

  it('when the request data omits every request field, should omit all request lines', async () => {
    // given: a successful request-show envelope whose data has no request keys
    // when: the tool runs with rid, role and project
    // then: the summary body is returned with no request bullets
    const result = await callContextCompressTool(
      toolWith([entryNamed('ctx-request-show')]),
      { rid: 'rid-1', role: 'rd', project: '/abs/project' },
      { execute: stub((argv) => cliResult(argv, JSON.stringify({ data: {} }))) }
    );
    const text = textOf(result);
    expect(text).toContain('Peaks-Loop resume summary');
    expect(text).not.toContain('- request:');
    expect(text).not.toContain('- request state:');
    expect(text).not.toContain('- request artifact:');
    expect(result.isError).toBeUndefined();
  });

  it('when the presence data has no top-level skill and the request data is absent, should omit request lines', async () => {
    // given: presence data missing every field and no rid supplied
    // when: the full tool runs
    // then: the request entry is skipped and the summary has no bullets
    const result = await callContextCompressTool(
      contextTool(),
      {},
      {
        execute: stub((argv) =>
          cliResult(argv, JSON.stringify({ data: { context: { action: 'none' } } }))
        )
      }
    );
    expect(textOf(result)).not.toContain('\n- ');
  });
});

describe('behavior — malformed envelopes and nested containers', () => {
  it('when the envelope is not a usable data object, should produce a body without throwing', async () => {
    // given: a range of non-envelope or non-object JSON results
    // when: the tool runs against each
    // then: every shape yields the header/footer body with no bullet lines
    const stdouts = [
      '"just-a-string"',
      'null',
      '{"data":"text"}',
      '{"data":null}',
      '{"ok":true}',
      '{"data":{"context":"not-an-object"}}',
      '{"data":{"context":null}}'
    ];
    for (const stdout of stdouts) {
      const result = await callContextCompressTool(
        toolWith([entryNamed('ctx-skill-presence')]),
        {},
        { execute: stub((argv) => cliResult(argv, stdout)) }
      );
      const text = textOf(result);
      expect(text).toContain('Peaks-Loop resume summary (facts only; no judgement).');
      expect(text).toContain('Anything it does not');
      expect(text).not.toContain('\n- ');
      expect(result.isError).toBeUndefined();
    }
  });

  it('when an entry id is not recognised by the summary builder, should contribute no lines', async () => {
    // given: a synthetic entry whose id is neither context entry id
    // when: the tool runs it successfully
    // then: the source is still runnable but adds no summary lines
    const seen: string[][] = [];
    const unknownEntry: ReadOnlyWhitelistEntry = {
      ...entryNamed('ctx-skill-presence'),
      id: 'ctx-unknown'
    };
    const result = await callContextCompressTool(
      toolWith([unknownEntry]),
      {},
      {
        execute: stub((argv) => {
          seen.push([...argv]);
          return cliResult(argv, JSON.stringify({ data: { skill: 'ignored' } }));
        })
      }
    );
    expect(seen).toHaveLength(1);
    expect(textOf(result)).not.toContain('ignored');
    expect(textOf(result)).not.toContain('\n- ');
    expect(result.isError).toBeUndefined();
  });
});

describe('behavior — parameter refusals and unrunnable calls', () => {
  it('when a supplied parameter violates its guard, should reject before executing', async () => {
    // given: calls with an invalid role, a flag-shaped rid and a relative project
    // when: each call runs
    // then: each is rejected with the entry id and the refused parameter
    const cases: Array<{ args: Record<string, unknown>; param: string }> = [
      { args: { rid: 'rid-1', role: 'bad-role', project: '/abs/project' }, param: 'role' },
      { args: { rid: '--apply', role: 'rd', project: '/abs/project' }, param: 'rid' },
      { args: { rid: 'rid-1', role: 'rd', project: 'relative/path' }, param: 'project' }
    ];
    for (const { args, param } of cases) {
      let called = false;
      const result = await callContextCompressTool(
        toolWith([entryNamed('ctx-request-show')]),
        args,
        {
          execute: stub((argv) => {
            called = true;
            return cliResult(argv, '{}');
          })
        }
      );
      expect(called).toBe(false);
      expect(result.isError).toBe(true);
      const payload = JSON.parse(textOf(result)) as { entry: string; reason: string };
      expect(payload.entry).toBe('ctx-request-show');
      expect(payload.reason).toContain(`Parameter ${param} was refused:`);
    }
  });

  it('when no entry has enough parameters to run, should report that no source was runnable', async () => {
    // given: a request-only tool with a rid but no role
    // when: the tool runs
    // then: the entry is skipped and the call is rejected as unrunnable
    let called = false;
    const result = await callContextCompressTool(
      toolWith([entryNamed('ctx-request-show')]),
      { rid: 'rid-1' },
      {
        execute: stub((argv) => {
          called = true;
          return cliResult(argv, '{}');
        })
      }
    );
    expect(called).toBe(false);
    expect(result.isError).toBe(true);
    const payload = JSON.parse(textOf(result)) as { entry: string; reason: string };
    expect(payload.entry).toBe('ctx-request-show');
    expect(payload.reason).toBe(
      'No source was runnable; supply a rid and role to include the request.'
    );
  });

  it('when the tool declares no entries, should return the no-entry error', async () => {
    // given: a tool definition with an empty entries list
    // when: the tool runs
    // then: the no-entry error text is returned
    const result = await callContextCompressTool(
      toolWith([]),
      {},
      { execute: stub((argv) => cliResult(argv, '{}')) }
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('{"reason":"no entry"}');
  });
});

describe('integration — failed sources are reported, never dropped', () => {
  it('when one source fails and the other succeeds, should report the failure line beside the facts', async () => {
    // given: a presence run that exits non-zero and a successful request run
    // when: the full tool runs with rid and role
    // then: the unavailable line appears alongside the request facts and the call is not an error
    const requestStdout = JSON.stringify({
      data: { requestId: 'rid-1', state: 'qa-handoff', path: 'p.md' }
    });
    const result = await callContextCompressTool(
      contextTool(),
      { rid: 'rid-1', role: 'rd', project: '/abs/project' },
      {
        execute: stub((argv) =>
          argv.includes('presence') ? cliResult(argv, '', 1) : cliResult(argv, requestStdout)
        )
      }
    );
    const text = textOf(result);
    expect(text).toContain(
      '- ctx-skill-presence: unavailable (The peaks CLI exited with code 1: peaks skill presence --json)'
    );
    expect(text).toContain('- request: rid-1');
    expect(text).toContain('- request state: qa-handoff');
    expect(text).toContain('- request artifact: p.md');
    expect(result.isError).toBeUndefined();
  });

  it('when a failure message exceeds the cap, should truncate it to 400 characters', async () => {
    // given: a launch error whose failure prose exceeds 400 characters
    // when: the tool runs the presence entry
    // then: the unavailable line carries only the leading 400 characters
    const launchError = 'e'.repeat(500);
    const result = await callContextCompressTool(
      toolWith([entryNamed('ctx-skill-presence')]),
      {},
      {
        execute: stub((argv) => cliResult(argv, '', null, launchError))
      }
    );
    const expectedFailure = `The peaks CLI could not be started: ${launchError}`;
    expect(textOf(result)).toContain(failureLine(expectedFailure));
    expect(textOf(result)).not.toContain(`${'e'.repeat(401)}`);
  });

  it('when every source fails, should still return the summary body with failure lines', async () => {
    // given: a request-only tool whose single entry exits non-zero
    // when: the tool runs with enough parameters
    // then: the failure line triggers the ordinary body path, not the no-source error
    const result = await callContextCompressTool(
      toolWith([entryNamed('ctx-request-show')]),
      { rid: 'rid-1', role: 'rd', project: '/abs/project' },
      { execute: stub((argv) => cliResult(argv, '', 1)) }
    );
    const text = textOf(result);
    expect(text).toContain('Peaks-Loop resume summary');
    expect(text).toContain('- ctx-request-show: unavailable (');
    expect(text).not.toContain('No source was runnable');
    expect(result.isError).toBeUndefined();
  });
});
