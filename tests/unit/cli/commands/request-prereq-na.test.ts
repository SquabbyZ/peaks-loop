// tests/unit/cli/commands/request-prereq-na.test.ts
//
// `peaks request prereq-na` records a session-scoped N/A for one prerequisite.
// The commit-leg gate reads it in place of a hand-edited tracked JSON entry,
// and ONLY for a closed back-compat window whose artifact is absent.
//
// Dimensions covered:
//   - render:      the recorded JSON and the envelope
//   - behavior:    record / withdraw / absent, and the empty-reason refusal
//   - a11y:        exit codes and stable codes
//   - integration: `workflow verify-pipeline` drops the window after the record
//                  and restores it after `--withdraw`

import { Command } from 'commander';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import { registerRequestCommands } from '../../../../src/cli/commands/request-commands.js';
import { verifyPipeline } from '../../../../src/services/workflow/pipeline-verify-service.js';
import { seedVerifiablePipeline } from '../../services/artifacts/_audit-artifact-rid-fixtures.js';

declareDimensions('tests/unit/cli/commands/request-prereq-na.test.ts', [
  'render',
  'behavior',
  'a11y',
  'integration'
]);

const SID = '2026-12-05-session-prereq-na';
const RID = '2026-12-05-governance-batch-1';
const MUT = 'mut/mut-report.json';
const THIRD_PARTY = 'rd/third-party-review-<rid>.md';

let root: string;
let exitBefore: typeof process.exitCode;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'peaks-prereq-na-'));
  // The fixture session looks like a real date-prefixed id, and request
  // creation refuses one with no on-disk session directory.
  mkdirSync(join(root, '.peaks', '_runtime', SID), { recursive: true });
  exitBefore = process.exitCode;
  process.exitCode = 0;
});

afterEach(() => {
  process.exitCode = exitBefore;
  rmSync(root, { recursive: true, force: true });
});

async function runRequest(args: readonly string[]): Promise<string> {
  const { io, captured } = makeCapturedIo();
  const program = new Command();
  program.exitOverride();
  registerRequestCommands(program, io);
  await program.parseAsync(['request', 'prereq-na', ...args], { from: 'user' });
  return captured.text();
}

function storePath(): string {
  return join(root, '.peaks', '_runtime', SID, 'prereq-na', `${RID}.json`);
}

describe('render — a record lands in the session store', () => {
  it('when a reason is supplied, should write the record under .peaks/_runtime/<sid>', async () => {
    // given: an empty project and an explicit session
    // when: the N/A is recorded
    // then: the envelope is ok and the store file carries the reason
    const text = await runRequest([
      '--rid',
      RID,
      '--prereq',
      MUT,
      '--reason',
      'this slice produces no mutation report',
      '--project',
      root,
      '--session-id',
      SID,
      '--json'
    ]);

    expect(JSON.parse(text)).toMatchObject({ ok: true, data: { action: 'recorded' } });
    const stored = JSON.parse(readFileSync(storePath(), 'utf8')) as {
      entries: Array<{ prereq: string; reason: string }>;
    };
    expect(stored.entries).toEqual([
      expect.objectContaining({ prereq: MUT, reason: 'this slice produces no mutation report' })
    ]);
  });
});

describe('behavior — record, withdraw, and the required reason', () => {
  it('when the same prerequisite is recorded twice, should keep one entry', async () => {
    // given: one record already on disk
    // when: it is recorded again
    // then: the store holds one entry, with the newer reason
    const base = ['--rid', RID, '--prereq', MUT, '--project', root, '--session-id', SID, '--json'];
    await runRequest([...base, '--reason', 'first']);
    await runRequest([...base, '--reason', 'second']);

    const stored = JSON.parse(readFileSync(storePath(), 'utf8')) as {
      entries: Array<{ reason: string }>;
    };
    expect(stored.entries).toHaveLength(1);
    expect(stored.entries[0]?.reason).toBe('second');
  });

  it('when the record is withdrawn, should delete the last entry and the file', async () => {
    // given: one recorded N/A
    // when: it is withdrawn
    // then: the file is gone and the envelope reports the withdrawal
    const base = ['--rid', RID, '--prereq', MUT, '--project', root, '--session-id', SID, '--json'];
    await runRequest([...base, '--reason', 'temporary']);

    const text = await runRequest([...base, '--reason', 'withdrawn', '--withdraw']);

    expect(JSON.parse(text)).toMatchObject({ ok: true, data: { action: 'withdrawn' } });
    expect(existsSync(storePath())).toBe(false);
  });

  it('when --withdraw runs without --reason, should remove the record and exit 0', async () => {
    // given: one recorded N/A whose reason is no longer needed
    // when: it is withdrawn with no --reason at all
    // then: the file is gone and the envelope reports the withdrawal
    const base = ['--rid', RID, '--prereq', MUT, '--project', root, '--session-id', SID, '--json'];
    await runRequest([...base, '--reason', 'temporary']);

    const text = await runRequest([...base, '--withdraw']);

    expect(JSON.parse(text)).toMatchObject({ ok: true, data: { action: 'withdrawn' } });
    expect(process.exitCode).toBe(0);
    expect(existsSync(storePath())).toBe(false);
  });

  it('when a recording omits --reason entirely, should refuse and write nothing', async () => {
    // given: no store file and no reason flag
    // when: the N/A is recorded
    // then: exit 1 with the stable reason code and no file
    const text = await runRequest([
      '--rid',
      RID,
      '--prereq',
      MUT,
      '--project',
      root,
      '--session-id',
      SID,
      '--json'
    ]);

    expect(JSON.parse(text)).toMatchObject({ ok: false, code: 'PREREQ_NA_REASON_REQUIRED' });
    expect(process.exitCode).toBe(1);
    expect(existsSync(storePath())).toBe(false);
  });

  it('when --reason is empty, should refuse and write nothing', async () => {
    // given: no store file
    // when: the record is attempted with an empty reason
    // then: exit 1 and the stable reason code
    const text = await runRequest([
      '--rid',
      RID,
      '--prereq',
      MUT,
      '--reason',
      '   ',
      '--project',
      root,
      '--session-id',
      SID,
      '--json'
    ]);

    expect(JSON.parse(text)).toMatchObject({ ok: false, code: 'PREREQ_NA_REASON_REQUIRED' });
    expect(process.exitCode).toBe(1);
    expect(existsSync(storePath())).toBe(false);
  });
});

describe('a11y — the help surface exits 0', () => {
  it('when --help is requested, should exit 0', async () => {
    // given: a fresh command tree
    // when: --help is parsed
    // then: commander's help path exits 0
    const { io } = makeCapturedIo();
    const program = new Command();
    program.exitOverride();
    registerRequestCommands(program, io);

    let exitCode: number | undefined;
    try {
      await program.parseAsync(['request', 'prereq-na', '--help'], { from: 'user' });
    } catch (error: unknown) {
      exitCode = (error as { exitCode?: number }).exitCode;
    }

    expect(exitCode).toBe(0);
  });
});

describe('integration — verify-pipeline honours the record and its withdrawal', () => {
  it('when both windows are recorded N/A, should drop them; withdrawing one restores it', async () => {
    // given: a pipeline whose only remaining complaint is the two closed windows
    // when: both are recorded as N/A, then one is withdrawn
    // then: neither window is a violation until the withdrawal restores one
    await seedVerifiablePipeline(root, RID, SID);
    const before = await verifyPipeline({ projectRoot: root, rid: RID, sessionId: SID });
    expect(before.violations.join('\n')).toContain(MUT);
    expect(before.violations.join('\n')).toContain(THIRD_PARTY);

    for (const prereq of [MUT, THIRD_PARTY]) {
      await runRequest([
        '--rid',
        RID,
        '--prereq',
        prereq,
        '--reason',
        'no artifact is produced by this slice',
        '--project',
        root,
        '--session-id',
        SID,
        '--json'
      ]);
    }
    const after = await verifyPipeline({ projectRoot: root, rid: RID, sessionId: SID });

    expect(after.violations.join('\n')).not.toContain('expired back-compat window');
    expect(after.nextActions.join('\n')).toContain('prereq-na accepted expired back-compat window');

    // Withdraw one record and re-check.
    await runRequest([
      '--rid',
      RID,
      '--prereq',
      MUT,
      '--reason',
      'withdrawn',
      '--project',
      root,
      '--session-id',
      SID,
      '--withdraw',
      '--json'
    ]);
    const restored = await verifyPipeline({ projectRoot: root, rid: RID, sessionId: SID });

    expect(restored.violations.join('\n')).toContain(MUT);
    expect(restored.violations.join('\n')).not.toContain(THIRD_PARTY);
  });
});
