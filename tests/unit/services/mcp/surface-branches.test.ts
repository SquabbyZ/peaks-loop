// tests/unit/services/mcp/surface-branches.test.ts
//
// Branch coverage for the derived MCP tool surface: parameter schema shapes,
// description fallbacks, template rendering, whitelist coherence refusals and
// startup surface validation refusals.
//
// Dimensions covered: behavior, render, a11y.
// Omitted: integration — every input is an in-memory whitelist/surface value;
// real artifact loading is covered by the sibling mcp-server/mcp-tools suites.

import { describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import {
  McpSurfaceError,
  argvTemplateOf,
  buildToolDefinitions,
  validateSurface,
  validateWhitelist,
  type McpToolDefinition
} from '../../../../src/services/mcp/surface.js';
import type {
  PlaceholderSpec,
  ReadOnlyWhitelist,
  ReadOnlyWhitelistEntry
} from '../../../../src/services/readonly-surface/readonly-whitelist.js';

declareDimensions(
  'tests/unit/services/mcp/surface-branches.test.ts',
  ['behavior', 'render', 'a11y'],
  [
    {
      dim: 'integration',
      reason: 'all inputs are in-memory values; artifact loading is covered by sibling suites'
    }
  ]
);

type Segment = ReadOnlyWhitelistEntry['argv'][number];

function literal(value: string): Segment {
  return { kind: 'literal', value };
}

function param(name: string): Segment {
  return { kind: 'param', name };
}

function spec(
  type: PlaceholderSpec['type'],
  overrides: Partial<Omit<PlaceholderSpec, 'type'>> = {}
): PlaceholderSpec {
  return {
    type,
    binding: { kind: 'positional', token: 'value', required: false },
    constraintSource: 'handwritten',
    ...overrides
  };
}

function makeEntry(input: {
  id: string;
  tool: string;
  commandPath: string[];
  argv: Segment[];
  params: Record<string, PlaceholderSpec>;
}): ReadOnlyWhitelistEntry {
  return {
    id: input.id,
    tool: input.tool,
    commandPath: input.commandPath,
    argv: input.argv,
    params: input.params,
    introspection: { optionTokens: [], positionalCount: 0 }
  };
}

function makeWhitelist(entries: ReadOnlyWhitelistEntry[]): ReadOnlyWhitelist {
  return {
    schemaVersion: 1,
    source: 'test',
    readOnlyDefinition: 'test definition',
    entries
  };
}

function makeTool(
  name: string,
  description: string,
  entries: ReadOnlyWhitelistEntry[]
): McpToolDefinition {
  return {
    name,
    description,
    inputSchema: { type: 'object', properties: {}, required: [], additionalProperties: false },
    entries
  };
}

function validEntry(): ReadOnlyWhitelistEntry {
  return makeEntry({
    id: 'status-rid',
    tool: 'peaks_status',
    commandPath: ['peaks', 'status'],
    argv: [literal('peaks'), literal('status'), literal('--rid'), param('rid')],
    params: { rid: spec('slug') }
  });
}

describe('Scenario: render — parameter schemas and descriptions', () => {
  it('when slug params carry or omit a pattern, should shape each property and fall back to an empty description', () => {
    // given: one tool with plain and patterned slug params under an unknown tool name
    // when: the tool definitions are built
    // then: entries group under one tool, fallback description is empty, and patterns appear only when given
    const entries = [
      makeEntry({
        id: 'slash-plain',
        tool: 'profile_tool',
        commandPath: ['peaks'],
        argv: [literal('peaks'), param('slug_plain')],
        params: { slug_plain: spec('slug') }
      }),
      makeEntry({
        id: 'slash-pattern',
        tool: 'profile_tool',
        commandPath: ['peaks'],
        argv: [literal('peaks'), param('slug_pattern')],
        params: { slug_pattern: spec('slug', { pattern: '^[a-z]+$' }) }
      })
    ];
    const tools = buildToolDefinitions(makeWhitelist(entries));
    expect(tools).toHaveLength(1);
    const tool = tools[0];
    expect(tool?.name).toBe('profile_tool');
    expect(tool?.description).toBe('');
    expect(tool?.entries.map((entry) => entry.id)).toEqual(['slash-plain', 'slash-pattern']);
    expect(tool?.inputSchema.properties.slug_plain).toEqual({ type: 'string' });
    expect(tool?.inputSchema.properties.slug_pattern).toEqual({
      type: 'string',
      pattern: '^[a-z]+$'
    });
  });

  it('when enum, integer, token and path params are shaped, should apply defaults and known descriptions', () => {
    // given: one tool covering enum values/no values, integer bounds/default, and plain types
    // when: the tool definitions are built
    // then: each schema property carries the expected constraints and only known names describe themselves
    const names = ['rid', 'role', 'bare_enum', 'limit', 'bounded', 'token_param', 'path_param'];
    const params: Record<string, PlaceholderSpec> = {
      rid: spec('slug'),
      role: spec('enum', { values: ['rd', 'qa'] }),
      bare_enum: spec('enum'),
      limit: spec('integer'),
      bounded: spec('integer', { min: 1, max: 9, default: 3 }),
      token_param: spec('token'),
      path_param: spec('path')
    };
    const argv: Segment[] = [literal('peaks'), literal('shape')];
    for (const name of names) {
      argv.push(literal(`--${name}`), param(name));
    }
    const entry = makeEntry({
      id: 'shape-all',
      tool: 'shape_tool',
      commandPath: ['peaks', 'shape'],
      argv,
      params
    });
    const tool = buildToolDefinitions(makeWhitelist([entry]))[0];
    expect(tool?.inputSchema.required).toEqual([]);
    expect(tool?.inputSchema.additionalProperties).toBe(false);
    expect(tool?.inputSchema.properties.rid).toEqual({
      type: 'string',
      description: 'The id of the request to read.'
    });
    expect(tool?.inputSchema.properties.role).toEqual({
      type: 'string',
      enum: ['rd', 'qa'],
      description: 'Role whose artifact to read. One of the declared enum values.'
    });
    expect(tool?.inputSchema.properties.bare_enum).toEqual({ type: 'string', enum: [] });
    expect(tool?.inputSchema.properties.limit).toEqual({
      type: 'integer',
      minimum: 0,
      maximum: Number.MAX_SAFE_INTEGER,
      description: 'Maximum number of matching notes to return.'
    });
    expect(tool?.inputSchema.properties.bounded).toEqual({
      type: 'integer',
      minimum: 1,
      maximum: 9,
      default: 3
    });
    expect(tool?.inputSchema.properties.token_param).toEqual({ type: 'string' });
    expect(tool?.inputSchema.properties.path_param).toEqual({ type: 'string' });
  });

  it('when a tool name is known, should attach its LLM-facing description', () => {
    // given: a peaks_status entry
    // when: the tool definitions are built
    // then: the registered description is used
    const tools = buildToolDefinitions(makeWhitelist([validEntry()]));
    expect(tools).toHaveLength(1);
    expect(tools[0]?.description).toContain('Where a Peaks-Loop workflow currently is');
  });

  it('when an argv mixes literals and params, should render a template key', () => {
    // given: one mixed argv and one literal-only argv
    // when: templates are derived
    // then: placeholders become brace names and literals stay literal
    const mixed = makeEntry({
      id: 'mixed',
      tool: 'peaks_status',
      commandPath: ['peaks', 'status'],
      argv: [literal('peaks'), literal('status'), param('rid')],
      params: { rid: spec('slug') }
    });
    const plain = makeEntry({
      id: 'plain',
      tool: 'peaks_status',
      commandPath: ['peaks', 'status'],
      argv: [literal('peaks'), literal('status')],
      params: {}
    });
    expect(argvTemplateOf(mixed)).toBe('peaks status {rid}');
    expect(argvTemplateOf(plain)).toBe('peaks status');
  });
});

describe('Scenario: behavior — whitelist coherence refusals', () => {
  it('when a valid entry is checked, should accept the whitelist', () => {
    // given: a coherent single-entry whitelist
    // when: validateWhitelist runs
    // then: it returns without throwing
    expect(() => validateWhitelist(makeWhitelist([validEntry()]))).not.toThrow();
  });

  it('when an entry id is declared twice, should throw McpSurfaceError naming the id', () => {
    // given: a whitelist with two entries sharing an id
    // when: validateWhitelist runs
    // then: the duplicate is refused with the named error class
    let caught: unknown;
    try {
      validateWhitelist(makeWhitelist([validEntry(), validEntry()]));
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(McpSurfaceError);
    expect((caught as Error).name).toBe('McpSurfaceError');
    expect((caught as Error).message).toContain("'status-rid' is declared twice");
  });

  it('when argv does not start with commandPath, should refuse it', () => {
    // given: an entry whose commandPath disagrees with its literal argv prefix
    // when: validateWhitelist runs
    // then: the prefix mismatch is named
    const entry = makeEntry({
      id: 'wrong-prefix',
      tool: 'peaks_status',
      commandPath: ['peaks', 'status'],
      argv: [literal('peaks'), literal('other')],
      params: {}
    });
    expect(() => validateWhitelist(makeWhitelist([entry]))).toThrow(/declares commandPath/);
  });

  it('when a placeholder is undeclared, duplicated or unused, should refuse each shape', () => {
    // given: three entries with an undeclared param, a repeated param and an unused declaration
    // when: validateWhitelist runs on each
    // then: each defect has its own refusal message
    const undeclared = makeEntry({
      id: 'undeclared',
      tool: 'peaks_status',
      commandPath: ['peaks', 'status'],
      argv: [literal('peaks'), literal('status'), param('ghost')],
      params: {}
    });
    const repeated = makeEntry({
      id: 'repeated',
      tool: 'peaks_status',
      commandPath: ['peaks', 'status'],
      argv: [literal('peaks'), literal('status'), param('rid'), param('rid')],
      params: { rid: spec('slug') }
    });
    const unused = makeEntry({
      id: 'unused',
      tool: 'peaks_status',
      commandPath: ['peaks', 'status'],
      argv: [literal('peaks'), literal('status')],
      params: { rid: spec('slug') }
    });
    expect(() => validateWhitelist(makeWhitelist([undeclared]))).toThrow(
      /uses placeholder 'ghost' that it does not declare/
    );
    expect(() => validateWhitelist(makeWhitelist([repeated]))).toThrow(
      /uses placeholder 'rid' more than once/
    );
    expect(() => validateWhitelist(makeWhitelist([unused]))).toThrow(
      /declares parameter 'rid' that its argv never uses/
    );
  });
});

describe('Scenario: a11y — surface validation refusals name the cause', () => {
  it('when the whitelist itself is invalid, should refuse it before checking tools', () => {
    // given: a duplicate-id whitelist and no tools
    // when: validateSurface runs
    // then: the whitelist error wins over the no-tools error
    expect(() => validateSurface(makeWhitelist([validEntry(), validEntry()]), [])).toThrow(
      /declared twice/
    );
  });

  it('when no tools are declared, should refuse the empty surface', () => {
    // given: a valid whitelist and an empty tool list
    // when: validateSurface runs
    // then: the empty surface is refused
    expect(() => validateSurface(makeWhitelist([validEntry()]), [])).toThrow(
      'MCP surface declares no tools; refusing to start.'
    );
  });

  it('when a tool has a blank description, should refuse it', () => {
    // given: one tool whose description is whitespace
    // when: validateSurface runs
    // then: the description rule is named
    const whitelist = makeWhitelist([validEntry()]);
    const tools = [makeTool('peaks_status', '   ', whitelist.entries)];
    expect(() => validateSurface(whitelist, tools)).toThrow(/has no description/);
  });

  it('when a tool carries an unproven argv, should refuse it', () => {
    // given: a valid whitelist and a tool carrying an extra argv template
    // when: validateSurface runs
    // then: the unproven template is named
    const whitelist = makeWhitelist([validEntry()]);
    const extra = makeEntry({
      id: 'extra',
      tool: 'peaks_status',
      commandPath: ['peaks', 'status'],
      argv: [literal('peaks'), literal('status'), literal('--other')],
      params: {}
    });
    const tools = [makeTool('peaks_status', 'Known description.', [extra])];
    expect(() => validateSurface(whitelist, tools)).toThrow(
      /carries argv 'peaks status --other' that is not in the read-only whitelist/
    );
  });

  it('when a whitelist entry is served by no tool, should refuse it', () => {
    // given: a whitelist with two valid entries and a tool covering only the first
    // when: validateSurface runs
    // then: the unreachable template and entry id are named
    const first = makeEntry({
      id: 'status-only',
      tool: 'peaks_status',
      commandPath: ['peaks', 'status'],
      argv: [literal('peaks'), literal('status')],
      params: {}
    });
    const second = makeEntry({
      id: 'memory-only',
      tool: 'peaks_memory_search',
      commandPath: ['peaks', 'memory'],
      argv: [literal('peaks'), literal('memory')],
      params: {}
    });
    const whitelist = makeWhitelist([first, second]);
    const tools = [makeTool('peaks_status', 'Known description.', [first])];
    expect(() => validateSurface(whitelist, tools)).toThrow(
      /Whitelist entry 'memory-only' \('peaks memory'\) is reachable from no MCP tool/
    );
  });

  it('when a valid whitelist is derived into tools, should accept the matching surface', () => {
    // given: a coherent peaks_status whitelist
    // when: the surface is derived and validated
    // then: validation succeeds
    const whitelist = makeWhitelist([validEntry()]);
    const tools = buildToolDefinitions(whitelist);
    expect(() => validateSurface(whitelist, tools)).not.toThrow();
  });
});
