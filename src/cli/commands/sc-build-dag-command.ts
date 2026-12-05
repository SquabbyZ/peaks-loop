/**
 * `peaks sc build-dag` — generate a validated SliceDag file from a plan.
 *
 * The fan-out path (`peaks sub-agent dispatch --from-dag`) validates its input
 * with `validateDag`, but nothing produced that input: a caller had to
 * hand-author `slice-dag.json` and discover the shape from a refusal. This
 * verb is the official entry point: read a plan JSON, validate it with the SAME
 * `validateDag` the consumer uses, then write the DAG once and atomically.
 *
 * Input (`--plan <file>`):
 *   { "nodes": [{ "id": "a", "role": "rd", "files": ["src/a.ts"],
 *                 "foundation": true }],
 *     "edges": [{ "from": "a", "to": "b" }] }
 *   `files`, `foundation`, `label`, `prompt`, `upstreamSync` and `complexity`
 *   are optional on a node; `edges` is optional and defaults to `[]`.
 *
 * Rules: duplicate ids, an edge naming an unknown node, a self-loop, an empty
 * node list, a cycle and every other `validateDag` rejection are refused with
 * exit 1 and a stable `code`. A refused run writes NO file — validation runs
 * before `--out` is opened.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Command } from 'commander';
import { fail, ok } from 'peaks-loop-shared/result';

import { addJsonOption, getErrorMessage, printResult, type ProgramIO } from '../cli-helpers.js';
import { resolveInputPath } from '../../shared/path-utils.js';
import {
  hashDag,
  InvalidSliceDagError,
  serializeDag,
  SliceDagCycleError,
  topologicalLevels,
  validateDag,
  type DependsOn,
  type SliceDag,
  type SliceNode
} from '../../services/dispatch/slice-dag.js';

type BuildDagOptions = {
  readonly plan: string;
  readonly out: string;
  readonly force?: boolean;
  readonly json?: boolean;
};

/** Stable refusal codes; a caller keys on these rather than on message text. */
const CODE_PLAN_UNREADABLE = 'SC_BUILD_DAG_PLAN_UNREADABLE';
const CODE_INVALID_PLAN = 'SC_BUILD_DAG_INVALID_PLAN';
const CODE_INVALID_DAG = 'SC_BUILD_DAG_INVALID_DAG';
const CODE_OUT_EXISTS = 'SC_BUILD_DAG_OUT_EXISTS';
const CODE_WRITE_FAILED = 'SC_BUILD_DAG_WRITE_FAILED';

class BuildDagError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly data: Record<string, unknown>
  ) {
    super(message);
    this.name = 'BuildDagError';
  }
}

function readPlan(planPath: string): unknown {
  let raw: string;
  try {
    raw = readFileSync(planPath, 'utf8');
  } catch (error: unknown) {
    throw new BuildDagError(
      CODE_PLAN_UNREADABLE,
      `cannot read --plan ${planPath}: ${getErrorMessage(error)}`,
      { plan: planPath }
    );
  }
  try {
    return JSON.parse(raw) as unknown;
  } catch (error: unknown) {
    throw new BuildDagError(
      CODE_INVALID_PLAN,
      `--plan ${planPath} is not valid JSON: ${getErrorMessage(error)}`,
      { plan: planPath }
    );
  }
}

/** Shape-check the plan; `validateDag` owns every graph rule after this. */
function toDag(plan: unknown): SliceDag {
  if (plan === null || typeof plan !== 'object' || Array.isArray(plan)) {
    throw new BuildDagError(CODE_INVALID_PLAN, '--plan must be a JSON object', {});
  }
  const record = plan as Record<string, unknown>;
  if (!Array.isArray(record['nodes'])) {
    throw new BuildDagError(CODE_INVALID_PLAN, '--plan must carry a nodes array', {});
  }
  const rawEdges = record['edges'];
  if (rawEdges !== undefined && !Array.isArray(rawEdges)) {
    throw new BuildDagError(CODE_INVALID_PLAN, '--plan edges must be an array', {});
  }
  return {
    nodes: record['nodes'] as SliceNode[],
    edges: (rawEdges ?? []) as DependsOn[]
  };
}

/** `validateDag` does NOT reject a cycle; `topologicalLevels` does. This
 *  command claims a cycle is refused, so the claim is enforced here rather
 *  than deferred to `--from-dag`. */
function assertAcyclic(dag: SliceDag, planPath: string): void {
  try {
    topologicalLevels(dag);
  } catch (error: unknown) {
    if (error instanceof SliceDagCycleError) {
      throw new BuildDagError(
        CODE_INVALID_DAG,
        `cycle detected in slice DAG: ${error.cyclePath.join(' -> ')}`,
        { plan: planPath }
      );
    }
    throw error;
  }
}

/** Read + shape-check + validate + cycle-check the plan. */
function dagContent(planPath: string): { dag: SliceDag; content: string } {
  const dag = toDag(readPlan(resolveInputPath(planPath)));
  try {
    validateDag(dag);
  } catch (error: unknown) {
    if (error instanceof InvalidSliceDagError) {
      throw new BuildDagError(CODE_INVALID_DAG, error.message, { plan: planPath });
    }
    throw error;
  }
  assertAcyclic(dag, planPath);
  // Pretty-print the deterministic shape `serializeDag` hashed, so a reviewer
  // can read the file and the hash stays reproducible.
  return { dag, content: `${JSON.stringify(JSON.parse(serializeDag(dag)), null, 2)}\n` };
}

function writeDag(outPath: string, content: string, force: boolean): void {
  if (!force && existsSync(outPath)) {
    throw new BuildDagError(CODE_OUT_EXISTS, `--out already exists: ${outPath}`, { out: outPath });
  }
  mkdirSync(dirname(outPath), { recursive: true });
  try {
    // `wx` makes "does not exist" part of the write itself, so two callers
    // cannot both pass an existsSync check and then overwrite each other.
    writeFileSync(outPath, content, force ? 'utf8' : { encoding: 'utf8', flag: 'wx' });
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new BuildDagError(CODE_OUT_EXISTS, `--out already exists: ${outPath}`, {
        out: outPath
      });
    }
    throw new BuildDagError(CODE_WRITE_FAILED, getErrorMessage(error), { out: outPath });
  }
}

type Refusal = {
  readonly io: ProgramIO;
  readonly asJson: boolean;
  readonly error: BuildDagError;
};

function refuse({ io, asJson, error }: Refusal): void {
  printResult(
    io,
    fail('sc.build-dag', error.code, error.message, error.data, [
      'Check --plan and --out, then re-run; a refused run writes no file.'
    ]),
    asJson
  );
  process.exitCode = 1;
}

function runBuildDag(options: BuildDagOptions, io: ProgramIO): void {
  const asJson = options.json === true;
  const outPath = resolveInputPath(options.out);
  try {
    const { dag, content } = dagContent(options.plan);
    writeDag(outPath, content, options.force === true);
    printResult(
      io,
      ok('sc.build-dag', {
        out: outPath,
        nodeCount: dag.nodes.length,
        edgeCount: dag.edges.length,
        hash: hashDag(dag)
      }),
      asJson
    );
  } catch (error: unknown) {
    refuse({
      io,
      asJson,
      error:
        error instanceof BuildDagError
          ? error
          : new BuildDagError(CODE_WRITE_FAILED, getErrorMessage(error), { out: outPath })
    });
  }
}

export function registerScBuildDagCommand(sc: Command, io: ProgramIO): void {
  addJsonOption(
    sc
      .command('build-dag')
      .description(
        'Build a validated slice-dag.json from a plan. --plan <file> is ' +
          '{ nodes: [{ id, role, files?, foundation? }], edges?: [{ from, to }] }. ' +
          'The result passes validateDag() and is consumable by ' +
          '`peaks sub-agent dispatch --from-dag`. --out is never overwritten ' +
          'without --force. Exit 0 on write; exit 1 on an unreadable plan, a ' +
          'duplicate id, an unknown edge endpoint, a self-loop, a cycle, empty ' +
          'nodes, or an existing --out. A refused run writes no file.'
      )
      .requiredOption('--plan <file>', 'plan JSON file to validate')
      .requiredOption('--out <file>', 'slice-dag.json path to write')
      .option('--force', 'overwrite an existing --out file')
  ).action((options: BuildDagOptions) => runBuildDag(options, io));
}
