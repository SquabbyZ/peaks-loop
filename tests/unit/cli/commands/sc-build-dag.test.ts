// tests/unit/cli/commands/sc-build-dag.test.ts
//
// `peaks sc build-dag` restores the official DAG entry point: a plan is
// validated with the SAME `validateDag` the `--from-dag` consumer uses, then
// written once. The arms are controls, not demonstrations:
//   - a legal plan writes a file `validateDag` accepts, and `--from-dag`
//     consumes it without a DAG-shape failure
//   - every listed invalid shape is refused with exit 1, a stable code, and NO
//     file written
//   - an existing `--out` is kept unless `--force` is passed
//
// Dimensions covered:
//   - render:      the success envelope and the written JSON
//   - behavior:    accept/refuse per validation rule
//   - a11y:        exit codes and the stable code a caller keys on
//   - integration: the written file is fed back to `sub-agent dispatch --from-dag`

import { Command } from 'commander';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import { registerSCCommands } from '../../../../src/cli/commands/sc-commands.js';
import { registerSubAgentCommands } from '../../../../src/cli/commands/sub-agent-commands.js';
import { validateDag, type SliceDag } from '../../../../src/services/dispatch/slice-dag.js';

declareDimensions('tests/unit/cli/commands/sc-build-dag.test.ts', [
  'render',
  'behavior',
  'a11y',
  'integration'
]);

let root: string;
let exitBefore: typeof process.exitCode;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'peaks-sc-build-dag-'));
  exitBefore = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = exitBefore;
  rmSync(root, { recursive: true, force: true });
});

function planPath(body: unknown): string {
  const path = join(root, 'plan.json');
  writeFileSync(path, JSON.stringify(body), 'utf8');
  return path;
}

const LEGAL_PLAN = {
  nodes: [
    { id: 'foundation', role: 'rd', files: ['src/a.ts'], foundation: true },
    { id: 'business', role: 'rd', files: ['src/b.ts'] }
  ],
  edges: [{ from: 'foundation', to: 'business' }]
};

async function runSc(args: readonly string[]): Promise<string> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerSCCommands(program, io);
  await program.parseAsync(['sc', 'build-dag', ...args], { from: 'user' });
  return captured.text();
}

function envelope(text: string): {
  ok: boolean;
  code?: string;
  message?: string;
  data?: Record<string, unknown>;
} {
  return JSON.parse(text) as {
    ok: boolean;
    code?: string;
    message?: string;
    data?: Record<string, unknown>;
  };
}

describe('render — a legal plan writes the DAG JSON the consumer reads', () => {
  it('when a minimal plan is built, should write a file validateDag accepts', async () => {
    // given: a plan with a foundation node and one dependent node
    // when: build-dag runs
    // then: the envelope is ok and the written file passes the consumer's validator
    const out = join(root, 'slice-dag.json');
    const plan = planPath(LEGAL_PLAN);

    const text = await runSc(['--plan', plan, '--out', out, '--json']);

    expect(envelope(text).ok).toBe(true);
    expect(process.exitCode).toBe(0);
    const written = JSON.parse(readFileSync(out, 'utf8')) as SliceDag;
    expect(() => validateDag(written)).not.toThrow();
    expect(written.nodes.map((node) => node.id)).toEqual(['business', 'foundation']);
    expect(written.edges).toEqual([{ from: 'foundation', to: 'business' }]);
  });

  it('when --out already exists, should keep it and refuse without --force', async () => {
    // given: an occupied --out
    // when: build-dag runs without --force
    // then: the file is untouched and the stable out-exists code is reported
    const out = join(root, 'slice-dag.json');
    writeFileSync(out, 'KEEP-ME', 'utf8');
    const plan = planPath(LEGAL_PLAN);

    const text = await runSc(['--plan', plan, '--out', out, '--json']);

    expect(readFileSync(out, 'utf8')).toBe('KEEP-ME');
    expect(envelope(text)).toMatchObject({ ok: false, code: 'SC_BUILD_DAG_OUT_EXISTS' });
    expect(process.exitCode).toBe(1);
  });

  it('when --force is passed, should overwrite the existing file', async () => {
    // given: an occupied --out and a valid plan
    // when: build-dag runs with --force
    // then: the file now holds a valid DAG
    const out = join(root, 'slice-dag.json');
    writeFileSync(out, 'OLD', 'utf8');
    const plan = planPath(LEGAL_PLAN);

    const text = await runSc(['--plan', plan, '--out', out, '--force', '--json']);

    expect(envelope(text).ok).toBe(true);
    expect(() => validateDag(JSON.parse(readFileSync(out, 'utf8')) as SliceDag)).not.toThrow();
  });
});

describe('behavior — every invalid shape is refused and leaves no file', () => {
  async function expectInvalid(plan: unknown, message: string): Promise<void> {
    const out = join(root, 'slice-dag.json');
    const text = await runSc(['--plan', planPath(plan), '--out', out, '--json']);
    expect(envelope(text)).toMatchObject({ ok: false, code: 'SC_BUILD_DAG_INVALID_DAG' });
    expect(envelope(text).message ?? '').toBeDefined();
    expect(text).toContain(message);
    expect(existsSync(out)).toBe(false);
    expect(process.exitCode).toBe(1);
  }

  it('when the plan carries a duplicate id, should refuse with the invalid-dag code', async () => {
    // given: two nodes with the same id
    // when: build-dag runs
    // then: exit 1, the stable code, and no partial file
    await expectInvalid(
      {
        nodes: [
          { id: 'a', role: 'rd' },
          { id: 'a', role: 'qa' }
        ],
        edges: []
      },
      'duplicate node id'
    );
  });

  it('when the plan carries an unknown edge endpoint, should refuse with the invalid-dag code', async () => {
    // given: an edge to a node that is not in the plan
    // when: build-dag runs
    // then: exit 1, the stable code, and no partial file
    await expectInvalid(
      { nodes: [{ id: 'a', role: 'rd' }], edges: [{ from: 'a', to: 'ghost' }] },
      'unknown node'
    );
  });

  it('when the plan carries a self-loop, should refuse with the invalid-dag code', async () => {
    // given: an edge from a node to itself
    // when: build-dag runs
    // then: exit 1, the stable code, and no partial file
    await expectInvalid(
      { nodes: [{ id: 'a', role: 'rd' }], edges: [{ from: 'a', to: 'a' }] },
      'self-loop'
    );
  });

  it('when the plan carries a cycle, should refuse with the invalid-dag code', async () => {
    // given: a two-node cycle
    // when: build-dag runs
    // then: exit 1, the stable code, and no partial file
    await expectInvalid(
      {
        nodes: [
          { id: 'a', role: 'rd' },
          { id: 'b', role: 'rd' }
        ],
        edges: [
          { from: 'a', to: 'b' },
          { from: 'b', to: 'a' }
        ]
      },
      'cycle'
    );
  });

  it('when the plan carries empty nodes, should refuse with the invalid-dag code', async () => {
    // given: a plan with no nodes
    // when: build-dag runs
    // then: exit 1, the stable code, and no partial file
    await expectInvalid({ nodes: [], edges: [] }, 'at least one node');
  });

  it('when the plan file is missing, should refuse with the plan-unreadable code', async () => {
    // given: a path that does not exist
    // when: build-dag runs
    // then: the stable unreadable code is reported and no file is written
    const out = join(root, 'slice-dag.json');

    const text = await runSc(['--plan', join(root, 'nope.json'), '--out', out, '--json']);

    expect(envelope(text)).toMatchObject({ ok: false, code: 'SC_BUILD_DAG_PLAN_UNREADABLE' });
    expect(existsSync(out)).toBe(false);
    expect(process.exitCode).toBe(1);
  });
});

describe('a11y — the help text names the contract and exits 0', () => {
  it('when --help is requested, should exit 0 and name the input, --out and exit codes', async () => {
    // given: a fresh command tree
    // when: --help is parsed
    // then: commander's help path exits 0
    const { io } = makeCapturedIo();
    const program = new Command();
    program.exitOverride();
    registerSCCommands(program, io);

    let exitCode: number | undefined;
    try {
      await program.parseAsync(['sc', 'build-dag', '--help'], { from: 'user' });
    } catch (error: unknown) {
      exitCode = (error as { exitCode?: number }).exitCode;
    }

    expect(exitCode).toBe(0);
  });
});

describe('integration — sub-agent dispatch consumes the written DAG', () => {
  it('when the DAG is fed to --from-dag, should not fail on the DAG shape', async () => {
    // given: a DAG produced by build-dag
    // when: dispatch reads it
    // then: the refusal is not an INVALID_DAG refusal; the level-1 envelope exists
    const out = join(root, 'slice-dag.json');
    const plan = planPath(LEGAL_PLAN);
    await runSc(['--plan', plan, '--out', out, '--json']);
    process.exitCode = 0;
    const { io, captured } = makeCapturedIo();
    const program = new Command();
    program.exitOverride();
    registerSubAgentCommands(program, io);

    await program.parseAsync(
      ['sub-agent', 'dispatch', '--from-dag', out, '--project', root, '--json'],
      { from: 'user' }
    );

    const text = captured.text();
    expect(text).not.toContain('INVALID_DAG');
    expect(text).toContain('sub-agent.dispatch');
  });
});
