import { openSqlite } from '../../sqlite/sqlite-driver.js';
import {
  CrystallizationIntegrityError,
  CrystallizationService,
  CrystallizationTaskStateSchema,
  type CrystallizationOptions
} from '../../crystallization/crystallization-service.js';
import type { GuardContext, GuardRunResult } from '../types.js';
import {
  combineProbes,
  fail,
  missingSourceFiles,
  pass,
  probe,
  requireBaselineRow
} from './_shared.js';

const NON_PASSING_GATE_STATE_COUNT = 3;

/** Test doubles: `assertReady` never reaches any of them. */
function probeService(): CrystallizationService {
  const noop = (): void => undefined;
  const opts = {
    loopReleaseSchema: { parse: (input: unknown) => input },
    loopBeeRelationSchema: {
      parse: (input: unknown) => input,
      omit: () => ({ parse: (input: unknown) => input })
    },
    insertLoopRelease: noop,
    insertLoopBeeRelation: noop
  } as unknown as CrystallizationOptions;
  return new CrystallizationService(openSqlite(':memory:'), opts);
}

interface ReadyTask {
  task_id: string;
  task_status: 'completed';
  gates_passed: true;
  evidence_collected: true;
}

interface SchemaProbes {
  acceptsReady: boolean;
  rejectsGatesFalse: boolean;
  rejectsNotCompleted: boolean;
  rejectsNoEvidence: boolean;
}

function probeSchema(ready: ReadyTask): SchemaProbes {
  return {
    acceptsReady: CrystallizationTaskStateSchema.safeParse(ready).success,
    rejectsGatesFalse: !CrystallizationTaskStateSchema.safeParse({
      ...ready,
      gates_passed: false
    }).success,
    rejectsNotCompleted: !CrystallizationTaskStateSchema.safeParse({
      ...ready,
      task_status: 'in_progress'
    }).success,
    rejectsNoEvidence: !CrystallizationTaskStateSchema.safeParse({
      ...ready,
      evidence_collected: false
    }).success
  };
}

function probeServiceAccepts(svc: CrystallizationService, ready: ReadyTask): boolean {
  try {
    return svc.assertReady(ready).task_id === 'guard-J08';
  } catch {
    return false;
  }
}

function collectServiceRefusals(
  svc: CrystallizationService,
  ready: ReadyTask
): ReadonlyArray<string> {
  const refused: string[] = [];
  const badStates: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
    ['gates_passed=false', { ...ready, gates_passed: false }],
    ['task_status=in_progress', { ...ready, task_status: 'in_progress' }],
    ['evidence_collected=false', { ...ready, evidence_collected: false }]
  ];
  for (const [label, task] of badStates) {
    try {
      svc.assertReady(task as unknown as typeof ready);
    } catch (e) {
      if (e instanceof CrystallizationIntegrityError) refused.push(label);
    }
  }
  return refused;
}

/**
 * Behavioural probe of the crystallization gate.
 *
 * Before this the contract only asserted that one of three candidate files
 * exists and mentions "crystalliz"/"sediment"/"promot" — the file it found is
 * named `crystallization-service.ts`, so the check restated its own filename.
 *
 * Here the real gate is driven with a completed and an incomplete task state:
 * a task whose `gates_passed` is false must be refused at the Zod boundary AND
 * again at the service boundary.
 */
export async function runJ08Contract(ctx: GuardContext): Promise<GuardRunResult> {
  const row = requireBaselineRow(ctx);
  const missing = missingSourceFiles(ctx, row);

  const ready: ReadyTask = {
    task_id: 'guard-J08',
    task_status: 'completed',
    gates_passed: true,
    evidence_collected: true
  };

  const schema = probeSchema(ready);
  const svc = probeService();
  const serviceAcceptsReady = probeServiceAccepts(svc, ready);
  const refused = collectServiceRefusals(svc, ready);

  const result = combineProbes([
    probe(missing.length === 0, `baseline sourceFiles present (${row.sourceFiles.length})`),
    probe(schema.acceptsReady, 'a completed, gate-passed, evidenced task passes the schema'),
    probe(schema.rejectsGatesFalse, 'gates_passed=false is refused by the schema'),
    probe(schema.rejectsNotCompleted, 'task_status!=completed is refused by the schema'),
    probe(schema.rejectsNoEvidence, 'evidence_collected=false is refused by the schema'),
    probe(serviceAcceptsReady, 'the service accepts a ready task'),
    probe(
      refused.length === NON_PASSING_GATE_STATE_COUNT,
      `the service refuses every non-passing gate state with CrystallizationIntegrityError (refused: ${refused.join(', ') || 'none'})`
    )
  ]);

  const artifact = row.sourceFiles[0] ?? 'src/services/crystallization/crystallization-service.ts';
  if (result.ok) return pass(ctx, artifact);
  return fail(ctx, artifact, {
    before: 'crystallization refuses any task whose gates are not in a passing state',
    after: result.detail,
    reason: 'J08 invariant broken: crystallization no longer enforces the pre-run gate'
  });
}
