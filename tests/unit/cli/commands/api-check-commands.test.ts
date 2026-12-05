import { afterEach, describe, expect, it } from 'vitest';
import { Command, CommanderError } from 'commander';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { makeCapturedIo } from '../../_setup/io.js';
import { withTmpWorkspacePerTest } from '../../_setup/tmp-workspace.js';
import { registerApiCheckCommands } from '../../../../src/cli/commands/api-check-commands.js';
import { API_CHECK_RULE_IDS } from '../../../../src/services/api-check/api-check-types.js';

const FIXTURES = fileURLToPath(new URL('../../../fixtures/api-check/', import.meta.url));
const VALID = join(FIXTURES, 'valid-openapi.yaml');

type Violation = { ruleId: string; location: string; message: string; suggestion: string };
type Envelope = {
  ok: boolean;
  code?: string;
  data: {
    document: { file: string; openapi: string; operationCount: number };
    violations: Violation[];
    rulesEvaluated: string[];
    candidates?: string[];
  };
  nextActions: string[];
};

function newProgram(io: { stdout(s: string): void; stderr(s: string): void }): Command {
  const program = new Command();
  registerApiCheckCommands(program, io);
  return program;
}

/** Commander calls `process.exit` by default; tests catch the thrown error instead. */
function withExitOverride(
  program: Command,
  io: { stdout(s: string): void; stderr(s: string): void }
): void {
  program.exitOverride();
  program.configureOutput({
    writeOut: (text) => io.stdout(text),
    writeErr: (text) => io.stderr(text)
  });
  for (const child of program.commands) withExitOverride(child, io);
}

async function runJson(
  wsPath: string,
  args: string[]
): Promise<{ exitCode: number | undefined; stdout: string[]; parsed: Envelope }> {
  const { io, captured } = makeCapturedIo();
  const program = newProgram(io);
  await program.parseAsync([...args, '--project', wsPath, '--json'], { from: 'user' });
  return {
    exitCode: typeof process.exitCode === 'number' ? process.exitCode : undefined,
    stdout: captured.stdout,
    parsed: JSON.parse(captured.text()) as Envelope
  };
}

describe('peaks api check', () => {
  const ws = withTmpWorkspacePerTest('peaks-api-check-cli-');

  afterEach(() => {
    process.exitCode = undefined;
  });

  it('when the document is valid, should exit 0 and report no violations', async () => {
    // given: the valid OpenAPI 3.1 fixture
    // when: the checker runs with --json
    // then: the envelope is a clean API_CHECK_OK with all thirteen rules evaluated
    const { exitCode, stdout, parsed } = await runJson(ws().path, ['api', 'check', VALID]);

    expect(exitCode).toBe(0);
    expect(stdout).toHaveLength(1);
    expect(parsed.ok).toBe(true);
    expect(parsed.code).toBe('API_CHECK_OK');
    expect(parsed.data.violations).toEqual([]);
    expect(parsed.data.rulesEvaluated).toEqual([...API_CHECK_RULE_IDS]);
    expect(parsed.nextActions).toEqual([]);
  });

  it.each(API_CHECK_RULE_IDS)(
    'when only %s is broken, should exit 1 and report exactly that rule',
    async (ruleId) => {
      // given: a fixture that breaks exactly one rule
      // when: the checker runs against it
      // then: the violation set names exactly that rule ID
      const fixture = join(FIXTURES, `broken-${ruleId.toLowerCase()}.yaml`);
      const { exitCode, parsed } = await runJson(ws().path, ['api', 'check', fixture]);

      expect(exitCode).toBe(1);
      expect(parsed.ok).toBe(false);
      expect(parsed.code).toBe('API_CHECK_VIOLATIONS');
      expect(parsed.data.violations.length).toBeGreaterThan(0);
      expect([...new Set(parsed.data.violations.map((entry) => entry.ruleId))]).toEqual([ruleId]);
    }
  );

  it('when --json is not passed, should print the rule ID, METHOD path, and a fix suggestion', async () => {
    // given: the API001 fixture
    // when: the checker runs without --json
    // then: the human text names the rule, the document location, and the fix
    const { io, captured } = makeCapturedIo();
    await newProgram(io).parseAsync(
      ['api', 'check', join(FIXTURES, 'broken-api001.yaml'), '--project', ws().path],
      { from: 'user' }
    );

    expect(process.exitCode).toBe(1);
    const text = captured.text();
    expect(text).toContain('API001');
    expect(text).toContain('GET /v1/items');
    expect(text).toContain('fix:');
  });

  it('when the file does not exist, should exit 2 with API_CHECK_UNEVALUABLE', async () => {
    // given: a path with no document
    // when: the checker runs
    // then: it reports unevaluable, never a clean zero-violation result
    const missing = join(ws().path, 'missing-openapi.yaml');
    const { exitCode, parsed } = await runJson(ws().path, ['api', 'check', missing]);

    expect(exitCode).toBe(2);
    expect(parsed.ok).toBe(false);
    expect(parsed.code).toBe('API_CHECK_UNEVALUABLE');
    // a skipped check must not read as "0 violations"
    expect(parsed.data.violations).toBeNull();
    expect(parsed.data.rulesEvaluated).toBeNull();
  });

  it('when the document cannot be parsed, should exit 2', async () => {
    // given: a YAML file with a syntax error
    // when: the checker runs
    // then: the read failure is unevaluable
    const broken = join(ws().path, 'unparsable.yaml');
    writeFileSync(broken, 'openapi: [unterminated\n');
    const { exitCode, parsed } = await runJson(ws().path, ['api', 'check', broken]);

    expect(exitCode).toBe(2);
    expect(parsed.code).toBe('API_CHECK_UNEVALUABLE');
  });

  it('when the document is not OpenAPI 3.x, should exit 2', async () => {
    // given: a Swagger 2.0-shaped JSON object
    // when: the checker runs
    // then: the unsupported version is unevaluable
    const swagger = join(ws().path, 'not-openapi.json');
    writeFileSync(swagger, JSON.stringify({ swagger: '2.0', info: {}, paths: {} }));
    const { exitCode, parsed } = await runJson(ws().path, ['api', 'check', swagger]);

    expect(exitCode).toBe(2);
    expect(parsed.code).toBe('API_CHECK_UNEVALUABLE');
  });

  it('when paths is empty, should exit 2 rather than "0 violations"', async () => {
    // given: an OpenAPI 3.1 document with no operations
    // when: the checker runs
    // then: the empty-but-successful outcome is refused
    const empty = join(ws().path, 'empty-paths.yaml');
    writeFileSync(empty, 'openapi: 3.1.0\ninfo: {title: Empty, version: 1.0.0}\npaths: {}\n');
    const { exitCode, parsed } = await runJson(ws().path, ['api', 'check', empty]);

    expect(exitCode).toBe(2);
    expect(parsed.code).toBe('API_CHECK_UNEVALUABLE');
    expect(parsed.data.violations).toBeNull();
  });

  it('when a composed (allOf) schema hides a broken envelope, should exit 2 not report a clean pass', async () => {
    // given: a 200 response wrapping an illegal envelope (`ok`, `data`, `error`) in `allOf`
    // when: the single-document checker runs (the parser recorded this location as unreadable)
    // then: the parser's verdict is consumed — exit 2, never a zero-violation pass
    const composed = join(ws().path, 'composed-openapi.json');
    const document = {
      openapi: '3.1.0',
      info: { title: 'Composed', version: '1.0.0' },
      paths: {
        '/v1/things/{id}': {
          get: {
            parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
            responses: {
              '200': {
                description: 'OK',
                content: {
                  'application/json': {
                    schema: {
                      allOf: [
                        {
                          type: 'object',
                          additionalProperties: false,
                          properties: {
                            ok: { type: 'boolean', enum: [true] },
                            data: { type: 'object', additionalProperties: false, properties: {} },
                            error: { type: 'object', additionalProperties: false, properties: {} }
                          }
                        }
                      ]
                    }
                  }
                }
              }
            }
          }
        }
      }
    };
    writeFileSync(composed, JSON.stringify(document));

    const { exitCode, parsed } = await runJson(ws().path, ['api', 'check', composed]);

    expect(exitCode).toBe(2);
    expect(parsed.ok).toBe(false);
    expect(parsed.code).toBe('API_CHECK_UNEVALUABLE');
    expect(parsed.data.violations).toBeNull();
    expect(JSON.stringify(parsed)).toContain('allOf');
  });

  it('when two positional documents are given, should refuse the excess argument', async () => {
    // given: the mistyped diff `api check base.yaml head.yaml`
    // when: commander parses the extra positional
    // then: it is a commander excess-argument error, never a silent single-document pass
    const { io, captured } = makeCapturedIo();
    const program = newProgram(io);
    withExitOverride(program, io);

    let failure: CommanderError | undefined;
    try {
      await program.parseAsync(['api', 'check', VALID, VALID, '--project', ws().path, '--json'], {
        from: 'user'
      });
    } catch (error) {
      if (!(error instanceof CommanderError)) throw error;
      failure = error;
    }

    expect(failure?.code).toBe('commander.excessArguments');
    expect(failure?.exitCode).toBe(1);
    expect(captured.text()).not.toContain('API_CHECK_OK');
  });

  it('when several documents are discoverable without --doc, should exit 2 and list them', async () => {
    // given: a project root with two OpenAPI documents
    // when: the checker runs with no explicit path
    // then: the ambiguity is a named unevaluable code and both candidates are named
    const root = ws().path;
    mkdirSync(join(root, 'docs'), { recursive: true });
    copyFileSync(VALID, join(root, 'openapi.yaml'));
    copyFileSync(VALID, join(root, 'docs', 'openapi.yaml'));

    const { exitCode, parsed } = await runJson(root, ['api', 'check']);

    expect(exitCode).toBe(2);
    expect(parsed.code).toBe('API_CHECK_AMBIGUOUS_DOCUMENT');
    expect(parsed.data.candidates).toHaveLength(2);
  });

  it('when --help runs, should list every rule, the exit codes, and the discovery order', async () => {
    // given: a program with the api group and exitOverride applied to every command
    // when: `api check --help` runs
    // then: Commander exits 0 and the help names the fixed contract
    const { io, captured } = makeCapturedIo();
    const program = newProgram(io);
    withExitOverride(program, io);

    let helpExit: number | undefined;
    try {
      await program.parseAsync(['api', 'check', '--help'], { from: 'user' });
    } catch (error) {
      if (!(error instanceof CommanderError)) throw error;
      helpExit = error.exitCode;
    }

    expect(helpExit).toBe(0);
    const text = captured.text();
    for (const ruleId of API_CHECK_RULE_IDS) expect(text).toContain(ruleId);
    expect(text).toContain('Exit codes:');
    expect(text).toContain('Default document discovery');
  });
});
