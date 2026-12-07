// tests/integration/orchestration-job-commands-e2e.test.ts
//
// P2-B.3 orchestration e2e — the `peaks job …` section.
//
// Split out of the single 930-line `orchestration-commands-e2e.test.ts` to
// bring every file in the suite under the 500-line raw cap for the root
// `tests/` tree. Its siblings are `orchestration-commands-e2e.test.ts`
// (`peaks slice …`) and `orchestration-memory-request-commands-e2e.test.ts`;
// the shared spawn helper, envelope type, tmp-project lifecycle and the
// session/request seams live in `_orchestration-commands-harness.ts`. No
// assertion was moved or removed by the split.

import { afterEach, describe, expect, test } from 'vitest';
import {
  FIXTURE_RID,
  FIXTURE_SESSION,
  bindSession,
  cleanupProjects,
  makeProject,
  parseEnvelope,
  runCli
} from './_orchestration-commands-harness.js';

afterEach(cleanupProjects);

// ============================================================================
// peaks job init / status / progress / checkpoint / rotate-now / block /
// continue / resume / handoff / subagent-cleanup (P2-B.3 orchestration e2e)
// ============================================================================

describe('peaks job init (P2-B.3 orchestration e2e)', () => {
  test('on a tmp project seeds a job envelope and writes a state.json artifact', () => {
    const project = makeProject('peaks-p2b3-job-init-');
    const result = runCli(
      [
        'job',
        'init',
        '--job-id',
        'p2b3-fixture-job',
        '--slice-list',
        `${FIXTURE_RID},rid-fake`,
        '--project',
        project,
        '--session-id',
        FIXTURE_SESSION,
        '--json'
      ],
      project
    );
    expect(result.code).toBe(0);
    const envelope = parseEnvelope(result);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('init');
    const data = envelope.data as { jobId: string; sliceCount: number; statePath: string };
    expect(data.jobId).toBe('p2b3-fixture-job');
    expect(data.sliceCount).toBe(2);
    expect(data.statePath).toContain('p2b3-fixture-job');
  });
});

describe('peaks job status (P2-B.3 orchestration e2e)', () => {
  test('reports the seeded job state with structured envelope', () => {
    const project = makeProject('peaks-p2b3-job-status-');
    bindSession(project);
    const init = runCli(
      [
        'job',
        'init',
        '--job-id',
        'p2b3-status-job',
        '--slice-list',
        `${FIXTURE_RID}`,
        '--project',
        project,
        '--session-id',
        FIXTURE_SESSION,
        '--json'
      ],
      project
    );
    expect(init.code).toBe(0);

    const result = runCli(
      ['job', 'status', '--job-id', 'p2b3-status-job', '--project', project, '--json'],
      project
    );
    expect(result.stdout.length).toBeGreaterThan(0);
    const envelope = parseEnvelope(result);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('status');
    const data = envelope.data as {
      total?: number;
      done?: number;
      currentSlice?: string | null;
      mainLoopStrategy?: string;
    };
    expect(data.total).toBeGreaterThan(0);
    expect(data.currentSlice).toBe(FIXTURE_RID);
    expect(data.mainLoopStrategy).toBeTruthy();
  });
});

describe('peaks job progress (P2-B.3 orchestration e2e)', () => {
  test('on a fresh job returns a structured PROGRESS_READ_FAILED verdict with jobId in data', () => {
    const project = makeProject('peaks-p2b3-job-progress-');
    bindSession(project);
    const result = runCli(
      ['job', 'progress', '--job-id', 'p2b3-progress-job', '--project', project, '--json'],
      project
    );
    expect(result.stdout.length).toBeGreaterThan(0);
    const envelope = parseEnvelope(result);
    expect(envelope.command).toBe('progress');
    // Resolved by rid 2026-09-17-exit-code-root-cause (H3). The old comment here
    // said "--allow-missing is documented in --help but does NOT currently
    // promote the response to ok:true … assert the structured error contract so
    // a future fix can promote the response." That reading was retired: the flag
    // never promised an ok:true envelope in any shipped commit, and promoting it
    // would report a corrupt progress.json as done=0. The option's real job —
    // selecting the NO_PROGRESS code over PROGRESS_READ_FAILED — is what this
    // test already asserts, and the --help text now says so. NOTE: this case
    // does not even pass --allow-missing, so it is the PROGRESS_READ_FAILED
    // contract, not the flag's.
    expect(envelope.ok).toBe(false);
    expect(['PROGRESS_READ_FAILED', 'NO_PROGRESS']).toContain(envelope.code);
    const data = envelope.data as { jobId?: string };
    expect(data.jobId).toBe('p2b3-progress-job');
  });
});

describe('peaks job checkpoint (P2-B.3 orchestration e2e)', () => {
  test('records a done checkpoint and reports structured envelope', () => {
    const project = makeProject('peaks-p2b3-job-checkpoint-');
    bindSession(project);
    const init = runCli(
      [
        'job',
        'init',
        '--job-id',
        'p2b3-checkpoint-job',
        '--slice-list',
        `${FIXTURE_RID}`,
        '--project',
        project,
        '--session-id',
        FIXTURE_SESSION,
        '--json'
      ],
      project
    );
    expect(init.code).toBe(0);

    const result = runCli(
      [
        'job',
        'checkpoint',
        '--job-id',
        'p2b3-checkpoint-job',
        '--slice-id',
        FIXTURE_RID,
        '--state',
        'done',
        '--commit-sha',
        'deadbeefcafebabe1234567890abcdef00000000',
        '--reason',
        'p2b3 orchestration e2e fixture',
        '--project',
        project,
        '--json'
      ],
      project
    );
    expect(result.stdout.length).toBeGreaterThan(0);
    const envelope = parseEnvelope(result);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('checkpoint');
    const data = envelope.data as { sliceId?: string; status?: string };
    // D7: the job was seeded with `--slice-list <FIXTURE_RID>`, so FIXTURE_RID
    // is the slice's LABEL. `--slice-id` accepts it as an alias for slice-001
    // and the envelope reports the canonical id that was actually updated.
    expect(data.sliceId).toBe('slice-001');
    expect(data.status).toBe('done');
  });
});

describe('peaks job rotate-now (P2-B.3 orchestration e2e)', () => {
  test('on a seeded job emits a structured rotation envelope', () => {
    const project = makeProject('peaks-p2b3-job-rotate-');
    bindSession(project);
    runCli(
      [
        'job',
        'init',
        '--job-id',
        'p2b3-rotate-job',
        '--slice-list',
        `${FIXTURE_RID},rid-a,rid-b`,
        '--project',
        project,
        '--session-id',
        FIXTURE_SESSION,
        '--json'
      ],
      project
    );

    const result = runCli(
      ['job', 'rotate-now', '--job-id', 'p2b3-rotate-job', '--project', project, '--json'],
      project
    );
    expect(result.stdout.length).toBeGreaterThan(0);
    const envelope = parseEnvelope(result);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('rotate-now');
    const data = envelope.data as { rotated?: boolean; reason?: string };
    expect(data.rotated).toBe(true);
    expect(typeof data.reason).toBe('string');
  });
});

describe('peaks job block (P2-B.3 orchestration e2e)', () => {
  test('records a block reason on a seeded job', () => {
    const project = makeProject('peaks-p2b3-job-block-');
    bindSession(project);
    runCli(
      [
        'job',
        'init',
        '--job-id',
        'p2b3-block-job',
        '--slice-list',
        `${FIXTURE_RID}`,
        '--project',
        project,
        '--session-id',
        FIXTURE_SESSION,
        '--json'
      ],
      project
    );

    const result = runCli(
      [
        'job',
        'block',
        '--job-id',
        'p2b3-block-job',
        '--slice-id',
        FIXTURE_RID,
        '--reason',
        'p2b3 block fixture',
        '--project',
        project,
        '--json'
      ],
      project
    );
    expect(result.stdout.length).toBeGreaterThan(0);
    const envelope = parseEnvelope(result);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('block');
    const data = envelope.data as { blocked?: string; reason?: string };
    // D7: FIXTURE_RID is the slice's LABEL (see the checkpoint case above);
    // the envelope reports the canonical sliceId that was actually blocked.
    expect(data.blocked).toBe('slice-001');
    expect(data.reason).toBe('p2b3 block fixture');
  });
});

describe('peaks job continue (P2-B.3 orchestration e2e)', () => {
  test('on a seeded job reports a structured continue envelope', () => {
    const project = makeProject('peaks-p2b3-job-continue-');
    bindSession(project);
    runCli(
      [
        'job',
        'init',
        '--job-id',
        'p2b3-continue-job',
        '--slice-list',
        `${FIXTURE_RID}`,
        '--project',
        project,
        '--session-id',
        FIXTURE_SESSION,
        '--json'
      ],
      project
    );

    const result = runCli(
      ['job', 'continue', '--job-id', 'p2b3-continue-job', '--project', project, '--json'],
      project
    );
    expect(result.stdout.length).toBeGreaterThan(0);
    const envelope = parseEnvelope(result);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('continue');
    const data = envelope.data as { remaining?: number; next?: string };
    expect(data.remaining).toBeGreaterThan(0);
    expect(data.next).toBe(FIXTURE_RID);
  });
});

describe('peaks job resume (P2-B.3 orchestration e2e)', () => {
  test('on a seeded job reports a structured resume envelope', () => {
    const project = makeProject('peaks-p2b3-job-resume-');
    bindSession(project);
    runCli(
      [
        'job',
        'init',
        '--job-id',
        'p2b3-resume-job',
        '--slice-list',
        `${FIXTURE_RID}`,
        '--project',
        project,
        '--session-id',
        FIXTURE_SESSION,
        '--json'
      ],
      project
    );

    const result = runCli(
      ['job', 'resume', '--job-id', 'p2b3-resume-job', '--project', project, '--json'],
      project
    );
    expect(result.stdout.length).toBeGreaterThan(0);
    const envelope = parseEnvelope(result);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('resume');
    const data = envelope.data as { resumed?: string; total?: number };
    expect(data.resumed).toBe('p2b3-resume-job');
    expect(data.total).toBeGreaterThan(0);
  });
});

describe('peaks job handoff (P2-B.3 orchestration e2e)', () => {
  test('on a seeded job reports a structured handoff envelope', () => {
    const project = makeProject('peaks-p2b3-job-handoff-');
    bindSession(project);
    runCli(
      [
        'job',
        'init',
        '--job-id',
        'p2b3-handoff-job',
        '--slice-list',
        `${FIXTURE_RID}`,
        '--project',
        project,
        '--session-id',
        FIXTURE_SESSION,
        '--json'
      ],
      project
    );

    const result = runCli(
      ['job', 'handoff', '--job-id', 'p2b3-handoff-job', '--project', project, '--json'],
      project
    );
    expect(result.stdout.length).toBeGreaterThan(0);
    const envelope = parseEnvelope(result);
    expect(envelope.ok).toBe(true);
    expect(envelope.command).toBe('handoff');
    const data = envelope.data as { handoffFor?: string; total?: number };
    expect(data.handoffFor).toBe('p2b3-handoff-job');
    expect(data.total).toBeGreaterThan(0);
  });
});

describe('peaks job subagent-cleanup (P2-B.3 orchestration e2e)', () => {
  test('on a seeded job whose batch is absent from the ledger, refuses instead of claiming cleaned', () => {
    const project = makeProject('peaks-p2b3-job-sa-cleanup-');
    bindSession(project);
    runCli(
      [
        'job',
        'init',
        '--job-id',
        'p2b3-sa-job',
        '--slice-list',
        `${FIXTURE_RID}`,
        '--project',
        project,
        '--session-id',
        FIXTURE_SESSION,
        '--json'
      ],
      project
    );

    const result = runCli(
      [
        'job',
        'subagent-cleanup',
        '--job-id',
        'p2b3-sa-job',
        '--batch-id',
        'batch-fixture-001',
        '--project',
        project,
        '--json'
      ],
      project
    );
    expect(result.stdout.length).toBeGreaterThan(0);
    const envelope = parseEnvelope(result);
    expect(envelope.ok).toBe(false); // §2.29: an absent batch is not "cleaned"
    expect(envelope.code).toBe('BATCH_NOT_CLEANED');
    expect((envelope.data as { cleaned?: boolean }).cleaned).toBe(false);
    expect(result.code).not.toBe(0);
  });
});

describe('peaks job rotation (P2-B.3 orchestration e2e)', () => {
  test('subcommand is NOT registered — use "rotate-now" instead (drift pointer)', () => {
    const project = makeProject('peaks-p2b3-job-rotation-');
    const result = runCli(
      ['job', 'rotation', '--job-id', 'p2b3-rotation-job', '--project', project, '--json'],
      project
    );
    expect(result.code).not.toBe(0);
    const combined = result.stdout + result.stderr;
    expect(combined).toMatch(/unknown command.*rotation/);
  });
});
