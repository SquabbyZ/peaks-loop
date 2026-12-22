// tests/unit/cli/commands/strat-tact-command-helpers.test.ts
//
// Direct coverage of the STRAT → TACT helper module: output and refusal
// plumbing, the one-axis session path guard, signed JSON artifact reading for
// strategy and impl documents, and --ast-context parsing. Temp files exercise
// every read, parse, digest, markdown and schema refusal branch.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import {
  CommandRefusal,
  emitOk,
  guarded,
  parseAstContext,
  readImpl,
  readStrategy,
  requireSessionAxis
} from '../../../../src/cli/commands/strat-tact-command-helpers.js';
import { canonicalSha256 } from '../../../../src/services/rd/canonical-hash.js';

declareDimensions('tests/unit/cli/commands/strat-tact-command-helpers.test.ts', [
  'render',
  'behavior',
  'integration',
  'a11y'
]);

const roots: string[] = [];
let savedExitCode: string | number | null | undefined;

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = savedExitCode;
  while (roots.length > 0) {
    const root = roots.pop();
    if (root !== undefined) rmSync(root, { recursive: true, force: true });
  }
});

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'peaks-strat-helpers-'));
  roots.push(root);
  return root;
}

function refusalOf(fn: () => unknown): CommandRefusal {
  try {
    fn();
  } catch (err) {
    if (err instanceof CommandRefusal) return err;
    throw err;
  }
  throw new Error('expected a CommandRefusal');
}

function signedStrategy(): Record<string, unknown> {
  const base = {
    version: '1.0',
    generatedAt: '2026-01-01T00:00:00.000Z',
    goal: 'ship it',
    rootCauseAnalysis: 'root cause',
    impactSurface: ['src/a.ts'],
    designRationale: 'straightforward'
  };
  return { ...base, sha256: canonicalSha256(base) };
}

function signedImpl(): Record<string, unknown> {
  const base = {
    version: '1.0',
    generatedAt: '2026-01-01T00:00:00.000Z',
    inputSig: 'a'.repeat(64),
    changedFiles: ['src/a.ts'],
    externalApiCalls: [],
    astGateResult: { passed: true, violations: [] }
  };
  return { ...base, sha256: canonicalSha256(base) };
}

function writeStrategyPair(root: string, name = 'strategy.json'): string {
  const jsonPath = join(root, name);
  const doc = signedStrategy();
  writeFileSync(jsonPath, JSON.stringify(doc, null, 2));
  const markdownPath = jsonPath.endsWith('.json') ? jsonPath.slice(0, -'.json'.length) : jsonPath;
  writeFileSync(markdownPath, `# Strategy\n\nSTRAT.sig: ${String(doc.sha256)}\n`);
  return jsonPath;
}

describe('(render) emitOk and guarded refusal plumbing', () => {
  it('when emitOk is called, should print JSON in json mode and joined lines in human mode', () => {
    // given: a payload and human lines
    // when: emitOk runs once with json true and once with json false
    // then: json mode serializes ok plus payload while human mode joins lines verbatim
    const jsonIo = makeCapturedIo();
    emitOk(jsonIo.io, true, { answer: 42 }, ['ignored']);
    expect(jsonIo.captured.text()).toBe('{"ok":true,"answer":42}');

    const humanIo = makeCapturedIo();
    emitOk(humanIo.io, false, { answer: 42 }, ['line one', 'line two']);
    expect(humanIo.captured.text()).toBe('line one\nline two');
  });

  it('when guarded body succeeds, should print nothing and keep the exit code', async () => {
    // given: a body that resolves without output
    // when: guarded runs it with json true
    // then: stdout and stderr stay empty and the exit code remains 0
    const { io, captured } = makeCapturedIo();
    let ran = false;
    await guarded(io, true, 'demo.command', async () => {
      ran = true;
    });
    expect(ran).toBe(true);
    expect(captured.text()).toBe('');
    expect(captured.stderrText()).toBe('');
    expect(process.exitCode).toBe(0);
  });

  it('when guarded catches a CommandRefusal with json, should emit the failure envelope and exit 1', async () => {
    // given: a body throwing a CommandRefusal and json true
    // when: guarded runs the body
    // then: stdout carries the failure envelope with remedy and next action
    const { io, captured } = makeCapturedIo();
    await guarded(io, true, 'demo.command', async () => {
      throw new CommandRefusal('BAD_STATE', 'fix the state', 'state is bad');
    });
    expect(process.exitCode).toBe(1);
    const envelope = JSON.parse(captured.text()) as Record<string, unknown>;
    expect(envelope).toMatchObject({
      ok: false,
      command: 'demo.command',
      code: 'BAD_STATE',
      message: 'state is bad',
      data: { remedy: 'fix the state' },
      nextActions: ['fix the state']
    });
  });

  it('when guarded catches a CommandRefusal without json, should print the stderr line and exit 1', async () => {
    // given: a body throwing a CommandRefusal and json false
    // when: guarded runs the body
    // then: stderr carries code, message and remedy while stdout stays empty
    const { io, captured } = makeCapturedIo();
    await guarded(io, false, 'demo.command', async () => {
      throw new CommandRefusal('BAD_STATE', 'fix the state', 'state is bad');
    });
    expect(process.exitCode).toBe(1);
    expect(captured.stdout).toEqual([]);
    expect(captured.stderrText()).toBe('BAD_STATE: state is bad — fix the state\n');
  });
});

describe('(behavior) guarded rethrow and ast-context parsing', () => {
  it('when guarded body throws a plain error, should rethrow it unchanged', async () => {
    // given: a body throwing an ordinary Error
    // when: guarded runs the body
    // then: the same Error escapes instead of being rendered as a refusal
    const { io, captured } = makeCapturedIo();
    const boom = new Error('plain boom');
    await expect(
      guarded(io, true, 'demo.command', async () => {
        throw boom;
      })
    ).rejects.toBe(boom);
    expect(captured.text()).toBe('');
    expect(process.exitCode).toBe(0);
  });

  it('when parseAstContext receives undefined, malformed and invalid shapes, should refuse or default', () => {
    // given: undefined, invalid JSON and a valid JSON with the wrong shape
    // when: parseAstContext parses each input
    // then: undefined yields the empty context while both bad inputs refuse INVALID_AST_CONTEXT
    expect(parseAstContext(undefined)).toEqual({ deps: {}, docSummaries: [] });
    const badJson = refusalOf(() => parseAstContext('{not-json'));
    expect(badJson.code).toBe('INVALID_AST_CONTEXT');
    expect(badJson.message).toContain('--ast-context is not valid JSON');
    const badShape = refusalOf(() => parseAstContext('{}'));
    expect(badShape.code).toBe('INVALID_AST_CONTEXT');
    expect(badShape.message).toContain('does not match AstGateContext');
  });

  it('when parseAstContext receives a valid context, should return the parsed context', () => {
    // given: a valid AstGateContext JSON payload
    // when: parseAstContext parses it
    // then: deps and docSummaries are returned as supplied
    const raw = JSON.stringify({
      deps: { ext: { version: '1.0.0', source: 'npm', resolved: 'ext@1.0.0' } },
      docSummaries: [{ dep: 'ext', version: '1.0.0', apis: ['call'] }]
    });
    expect(parseAstContext(raw)).toEqual({
      deps: { ext: { version: '1.0.0', source: 'npm', resolved: 'ext@1.0.0' } },
      docSummaries: [{ dep: 'ext', version: '1.0.0', apis: ['call'] }]
    });
  });
});

describe('(integration) requireSessionAxis path boundary', () => {
  it('when the session id is unsafe or fails the pattern, should refuse INVALID_SESSION_ID', () => {
    // given: a traversal id and a dot-prefixed id
    // when: requireSessionAxis validates each
    // then: both refuse with INVALID_SESSION_ID
    const traversal = refusalOf(() => requireSessionAxis('/proj', '../escape', 'x'));
    expect(traversal.code).toBe('INVALID_SESSION_ID');
    expect(traversal.message).toContain('invalid --session-id: ../escape');
    const dotted = refusalOf(() => requireSessionAxis('/proj', '.hidden', 'x'));
    expect(dotted.code).toBe('INVALID_SESSION_ID');
  });

  it('when --out equals or escapes the session root, should refuse ONE_AXIS_VIOLATION', () => {
    // given: an out at the session root, at its parent and in another project directory
    // when: requireSessionAxis checks each path
    // then: every one is refused on the one-axis boundary
    const sessionRoot = resolve('/proj', '.peaks', '_runtime', 'sid-1');
    const atRoot = refusalOf(() => requireSessionAxis('/proj', 'sid-1', sessionRoot));
    expect(atRoot.code).toBe('ONE_AXIS_VIOLATION');
    const parent = refusalOf(() =>
      requireSessionAxis('/proj', 'sid-1', resolve('/proj', '.peaks', '_runtime'))
    );
    expect(parent.code).toBe('ONE_AXIS_VIOLATION');
    const sibling = refusalOf(() =>
      requireSessionAxis('/proj', 'sid-1', resolve('/proj', 'other', 'file.md'))
    );
    expect(sibling.code).toBe('ONE_AXIS_VIOLATION');
  });

  it('when --out is relative or absolute inside the session root, should return the absolute path', () => {
    // given: a relative one-axis out and an absolute one-axis out
    // when: requireSessionAxis resolves each
    // then: both return absolute paths under .peaks/_runtime/<sid>
    const relative = requireSessionAxis('/proj', 'sid-1', '.peaks/_runtime/sid-1/rd/strategy.md');
    expect(relative).toBe(resolve('/proj', '.peaks/_runtime/sid-1/rd/strategy.md'));
    const absoluteOut = resolve('/proj', '.peaks', '_runtime', 'sid-1', 'rd', 'impl.json');
    expect(requireSessionAxis('/proj', 'sid-1', absoluteOut)).toBe(absoluteOut);
  });
});

describe('(a11y) readStrategy refusals and success', () => {
  it('when the strategy file is missing or not JSON, should refuse with read and parse codes', async () => {
    // given: a root with no strategy file and one with malformed JSON
    // when: readStrategy reads each path
    // then: the missing file is STRATEGY_NOT_FOUND and the malformed one INVALID_STRATEGY_JSON
    const root = makeRoot();
    const missing = await refusalOfAsync(() => readStrategy(join(root, 'missing.json')));
    expect(missing.code).toBe('STRATEGY_NOT_FOUND');

    const malformedPath = join(root, 'malformed.json');
    writeFileSync(malformedPath, '{not-json', 'utf8');
    const malformed = await refusalOfAsync(() => readStrategy(malformedPath));
    expect(malformed.code).toBe('INVALID_STRATEGY_JSON');
  });

  it('when the strategy JSON is not an object or fails its digest, should refuse with the matching code', async () => {
    // given: a null JSON document and a signed document whose sha256 was altered
    // when: readStrategy reads each path
    // then: null is INVALID_STRATEGY and the altered digest is STRAT_SIG_MISMATCH
    const root = makeRoot();
    const nullPath = join(root, 'null.json');
    writeFileSync(nullPath, 'null', 'utf8');
    expect((await refusalOfAsync(() => readStrategy(nullPath))).code).toBe('INVALID_STRATEGY');

    const tamperedPath = join(root, 'tampered.json');
    writeFileSync(
      tamperedPath,
      JSON.stringify({ ...signedStrategy(), sha256: '0'.repeat(64) }),
      'utf8'
    );
    expect((await refusalOfAsync(() => readStrategy(tamperedPath))).code).toBe(
      'STRAT_SIG_MISMATCH'
    );
  });

  it('when the digest matches but the schema does not, should refuse INVALID_STRATEGY', async () => {
    // given: an object with a matching digest but version 2.0
    // when: readStrategy validates it
    // then: the schema check refuses INVALID_STRATEGY
    const root = makeRoot();
    const base = { version: '2.0' };
    const path = join(root, 'wrong-shape.json');
    writeFileSync(path, JSON.stringify({ ...base, sha256: canonicalSha256(base) }), 'utf8');
    const refusal = await refusalOfAsync(() => readStrategy(path));
    expect(refusal.code).toBe('INVALID_STRATEGY');
    expect(refusal.message).toContain('does not match StrategyOutput');
  });

  it('when the markdown sibling is missing or carries the wrong sig, should refuse accordingly', async () => {
    // given: signed JSON with no markdown, no sig line, and a different sig
    // when: readStrategy reads each pair
    // then: missing markdown is STRATEGY_MARKDOWN_NOT_FOUND and mismatches are STRATEGY_SIG_MISMATCH
    const root = makeRoot();
    const noMdPath = join(root, 'no-md.json');
    writeFileSync(noMdPath, JSON.stringify(signedStrategy()), 'utf8');
    expect((await refusalOfAsync(() => readStrategy(noMdPath))).code).toBe(
      'STRATEGY_MARKDOWN_NOT_FOUND'
    );

    const missingSigPath = join(root, 'missing-sig.json');
    writeFileSync(missingSigPath, JSON.stringify(signedStrategy()), 'utf8');
    writeFileSync(join(root, 'missing-sig'), '# no signature here\n', 'utf8');
    const missingSig = await refusalOfAsync(() => readStrategy(missingSigPath));
    expect(missingSig.code).toBe('STRATEGY_SIG_MISMATCH');
    expect(missingSig.message).toContain('<missing>');

    const wrongSigPath = join(root, 'wrong-sig.json');
    writeFileSync(wrongSigPath, JSON.stringify(signedStrategy()), 'utf8');
    writeFileSync(join(root, 'wrong-sig'), `STRAT.sig: ${'b'.repeat(64)}\n`, 'utf8');
    const wrongSig = await refusalOfAsync(() => readStrategy(wrongSigPath));
    expect(wrongSig.code).toBe('STRATEGY_SIG_MISMATCH');
    expect(wrongSig.message).toContain('b'.repeat(64));
  });

  it('when the strategy path has no .json suffix, should look for markdown at the same path', async () => {
    // given: a signed strategy stored at a path without a .json suffix
    // when: readStrategy reads it
    // then: the markdown lookup uses the same path and refuses because no sig marker exists
    const root = makeRoot();
    const path = join(root, 'strategy-doc');
    writeFileSync(path, JSON.stringify(signedStrategy()), 'utf8');
    const refusal = await refusalOfAsync(() => readStrategy(path));
    expect(refusal.code).toBe('STRATEGY_SIG_MISMATCH');
  });

  it('when the strategy JSON and markdown sibling are valid, should return the parsed strategy', async () => {
    // given: a signed strategy JSON and a markdown sibling with the matching STRAT.sig
    // when: readStrategy reads the JSON path
    // then: the parsed strategy with its sha256 is returned
    const root = makeRoot();
    const jsonPath = writeStrategyPair(root);
    const result = await readStrategy(jsonPath);
    expect(result.goal).toBe('ship it');
    expect(result.sha256).toBe(signedStrategy()['sha256']);
  });
});

describe('(behavior) readImpl refusals and success', () => {
  it('when the impl file is missing, malformed or not an object, should refuse with the matching code', async () => {
    // given: a missing path, malformed JSON and a null document
    // when: readImpl reads each path
    // then: the codes are IMPL_NOT_FOUND, INVALID_IMPL_JSON and INVALID_IMPL
    const root = makeRoot();
    expect((await refusalOfAsync(() => readImpl(join(root, 'missing.json')))).code).toBe(
      'IMPL_NOT_FOUND'
    );
    const malformed = join(root, 'malformed.json');
    writeFileSync(malformed, '{nope', 'utf8');
    expect((await refusalOfAsync(() => readImpl(malformed))).code).toBe('INVALID_IMPL_JSON');
    const nullFile = join(root, 'null.json');
    writeFileSync(nullFile, 'null', 'utf8');
    expect((await refusalOfAsync(() => readImpl(nullFile))).code).toBe('INVALID_IMPL');
  });

  it('when the impl digest or schema fails, should refuse with the matching code', async () => {
    // given: an impl with an altered digest and one with a matching digest but bad shape
    // when: readImpl reads each path
    // then: the first is IMPL_SIG_MISMATCH and the second INVALID_IMPL
    const root = makeRoot();
    const tampered = join(root, 'tampered.json');
    writeFileSync(tampered, JSON.stringify({ ...signedImpl(), sha256: 'c'.repeat(64) }), 'utf8');
    expect((await refusalOfAsync(() => readImpl(tampered))).code).toBe('IMPL_SIG_MISMATCH');

    const badShapeBase = { version: '2.0' };
    const badShape = join(root, 'bad-shape.json');
    writeFileSync(
      badShape,
      JSON.stringify({ ...badShapeBase, sha256: canonicalSha256(badShapeBase) }),
      'utf8'
    );
    const refusal = await refusalOfAsync(() => readImpl(badShape));
    expect(refusal.code).toBe('INVALID_IMPL');
    expect(refusal.message).toContain('does not match ImplOutput');
  });

  it('when the impl artifact is valid, should return the parsed impl', async () => {
    // given: a signed impl JSON document
    // when: readImpl reads it
    // then: the parsed inputSig and changedFiles are returned
    const root = makeRoot();
    const path = join(root, 'impl.json');
    const doc = signedImpl();
    writeFileSync(path, JSON.stringify(doc), 'utf8');
    const result = await readImpl(path);
    expect(result.inputSig).toBe('a'.repeat(64));
    expect(result.changedFiles).toEqual(['src/a.ts']);
    expect(result.sha256).toBe(doc['sha256']);
  });
});

async function refusalOfAsync(fn: () => Promise<unknown>): Promise<CommandRefusal> {
  try {
    await fn();
  } catch (err) {
    if (err instanceof CommandRefusal) return err;
    throw err;
  }
  throw new Error('expected a CommandRefusal');
}
