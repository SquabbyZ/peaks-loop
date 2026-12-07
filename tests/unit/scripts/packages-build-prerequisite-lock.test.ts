// tests/unit/scripts/packages-build-prerequisite-lock.test.ts
//
// The build lock's WAIT half: a held lock is waited on and then refused, the give-up text derives
// the wait and age it measured, a run that queued re-reads the verdict inside the lock, a corpse
// is broken, the lock is released, and a lock that cannot be created surfaces in the module's own
// vocabulary. Split out of `packages-build-prerequisite.test.ts` when that file went over the
// 500-line tests cap; the arms are moved verbatim, with the BDD triple added.
//
// The lock's OWNERSHIP half (who may delete it) lives in `packages-build-lock.test.ts`.
//
// Dimensions: `render`, `behavior` and `a11y` are omitted — the operator line, the missing/stale
// classification and the refusal text are asserted in the entry file and its siblings.

import { existsSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  ensurePackagesBuilt,
  LOCK_STALE_MS,
  LOCK_WAIT_MS,
  lockPath,
  writePackageDistStamps
} from '../../../scripts/packages-build-prerequisite.mjs';
import { declareDimensions } from '../_setup/4dim-template.js';
import { fixture, recordingBuild, SOURCE_A, writeBuilt } from '../_setup/packages-build-fixture.js';

declareDimensions(
  'tests/unit/scripts/packages-build-prerequisite-lock.test.ts',
  ['integration'],
  [
    { dim: 'render', reason: 'the operator-visible build line is asserted in the entry file' },
    { dim: 'behavior', reason: 'the missing/stale classification lives in its own sibling' },
    { dim: 'a11y', reason: 'the refusal text is asserted in the entry file' }
  ]
);

describe('Scenario: integration — the build lock', () => {
  it('should wait on a held lock and then refuse rather than building alongside it', () => {
    // given: a held lock younger than the stale window
    // when: ensurePackagesBuilt runs with a short wait
    // then: it refuses naming the lock and the fix, and builds nothing

    const root = fixture({ a: SOURCE_A });
    const lock = lockPath(root);
    writeFileSync(lock, '', 'utf8');

    const calls: string[] = [];
    let thrown: Error | undefined;
    try {
      ensurePackagesBuilt(root, { runBuild: recordingBuild(calls), waitMs: 60, pollMs: 10 });
    } catch (error) {
      thrown = error as Error;
    }

    expect(thrown?.message).toContain('holds the packages build lock');
    // The refusal has to be actionable on its own: the file to look at, and the
    // sentence that says what to do about it.
    expect(thrown?.message).toContain(lock);
    expect(thrown?.message).toContain('delete that file');
    expect(calls).toEqual([]);
  });

  // The give-up text derives both numbers it prints, and a derivation nobody
  // asserts is one that can quietly become a literal: the message still reads
  // as a sentence, and is then wrong about the run it is describing. 2000 is
  // deliberately NOT a value the module itself holds, so a message printing
  // `LOCK_WAIT_MS` — the realistic regression, and the one a reader would
  // find plausible — is distinguishable from the one that waited.
  it('should report the wait it actually paid, not a constant', () => {
    // given: a held lock and a 2000 ms wait
    // when: ensurePackagesBuilt gives up
    // then: the message names the wait it paid (2s), not a module constant

    const root = fixture({ a: SOURCE_A });
    writeFileSync(lockPath(root), '', 'utf8');

    expect(() =>
      ensurePackagesBuilt(root, { runBuild: recordingBuild([]), waitMs: 2000, pollMs: 10 })
    ).toThrowError(/gave up after 2s/);
  });

  // The other half of the same sentence. The age is the last `statSync` of the
  // lock, and it is the half that tells the reader whether they are queueing
  // behind a live build or a corpse — a literal there misreports the one thing
  // the message exists to distinguish.
  it('should report the age it measured off the lock file, not a constant', () => {
    // given: a lock held for 30 s
    // when: ensurePackagesBuilt gives up with a zero wait
    // then: the message names the measured age (30s)

    const root = fixture({ a: SOURCE_A });
    const lock = lockPath(root);
    writeFileSync(lock, '', 'utf8');
    // Held for 30 s: far from every value a literal would plausibly carry, and
    // far below LOCK_STALE_MS, so this lock is contended and not breakable.
    const held = (Date.now() - 30_000) / 1000;
    utimesSync(lock, held, held);

    // `waitMs: 0` so the throw lands on the first pass of the loop: the age
    // reported is then the one read at entry, and the case is not a race.
    expect(() =>
      ensurePackagesBuilt(root, { runBuild: recordingBuild([]), waitMs: 0, pollMs: 1 })
    ).toThrowError(/age 30s/);
  });

  // This is the half that makes a second run idempotent rather than a second
  // build, and the next test is NOT this arm: that one exercises the pre-lock
  // early return. The re-read only matters when a run queues behind another's
  // build — it has already seen `missing`, and must see the finished
  // artifacts when it finally holds the lock. The wait is injected so that
  // state can be presented rather than raced for.
  it('should re-read the verdict inside the lock, so a run that queued behind a build builds nothing', () => {
    // given: a run that queued while another holder finished the build
    // when: it takes the lock and re-reads the verdict
    // then: it builds nothing and sees the artifacts as fresh

    const root = fixture({ a: SOURCE_A });
    const calls: string[] = [];

    const result = ensurePackagesBuilt(root, {
      runBuild: recordingBuild(calls),
      acquireLock: () => {
        // "The holder finished while we waited."
        writeBuilt(root, 'a');
        writePackageDistStamps(root);
      }
    });

    expect(calls).toEqual([]);
    expect(result.built).toBe(false);
    expect([...result.fresh]).toEqual(['a']);
  });

  it('should break a lock left behind by a killed process', () => {
    // given: a lock older than the stale window
    // when: ensurePackagesBuilt needs the lock
    // then: it breaks the corpse and builds

    const root = fixture({ a: SOURCE_A });
    const lock = lockPath(root);
    writeFileSync(lock, '', 'utf8');
    // Older than the module's staleness window, so it cannot be a live build.
    const longAgo = Date.now() - 60 * 60_000;
    utimesSync(lock, longAgo / 1000, longAgo / 1000);

    const calls: string[] = [];
    const result = ensurePackagesBuilt(root, { runBuild: recordingBuild(calls), waitMs: 60 });

    expect(result.built).toBe(true);
    expect(calls).toEqual([root]);
  });

  it('should release the lock, so a later run is not wedged by an earlier one', () => {
    // given: a run that took and released the lock
    // when: a later run needs the lock again
    // then: the lock file is gone and the later run builds

    const root = fixture({ a: SOURCE_A });
    expect(ensurePackagesBuilt(root, { runBuild: recordingBuild([]) }).built).toBe(true);

    // The direct observable: nothing of the lock is left on disk.
    expect(existsSync(lockPath(root))).toBe(false);

    // And the functional half — which has to be a run that NEEDS the lock. The
    // earlier shape of this test called with a fresh tree, which early-returns
    // before it ever reaches the lock, so a lock that was never released left it
    // green. Removing the artifact puts the lock back in this call's path.
    rmSync(join(root, 'packages', 'a', 'dist'), { recursive: true, force: true });
    const second = ensurePackagesBuilt(root, {
      runBuild: recordingBuild([]),
      waitMs: 0,
      pollMs: 1
    });

    expect(second.built).toBe(true);
  });

  // The only path that takes the lock is the one that NEEDS a build, so a
  // fresh container is exactly where this lands, and a raw `ENOENT` there
  // names neither the file nor the fix. The lock path is pointed at a
  // directory that does not exist rather than mocked, so this is the real
  // `writeFileSync` failing — the `wx` create that takes the lock.
  it('should fail to create the lock at all, and say so in this module’s own vocabulary', () => {
    // given: a lock path whose temp directory does not exist
    // when: ensurePackagesBuilt tries to take the lock
    // then: it throws naming the lock and the temp condition, keeping the ENOENT cause

    const root = fixture({ a: SOURCE_A });
    const previous = { TMPDIR: process.env.TMPDIR, TMP: process.env.TMP, TEMP: process.env.TEMP };
    let thrown: Error | undefined;
    try {
      const missing = join(root, 'no-such-temp-directory');
      process.env.TMPDIR = missing;
      process.env.TMP = missing;
      process.env.TEMP = missing;

      ensurePackagesBuilt(root, { runBuild: recordingBuild([]) });
    } catch (error) {
      thrown = error as Error;
    } finally {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }

    expect(thrown).toBeInstanceOf(Error);
    expect(thrown?.message).toContain('Cannot create the packages build lock');
    expect(thrown?.message).toContain('no-such-temp-directory');
    expect(thrown?.message).toMatch(/temp/i);
    // The original failure is kept, not replaced: the code is the detail that
    // says which filesystem condition it was.
    expect((thrown?.cause as NodeJS.ErrnoException)?.code).toBe('ENOENT');
  });

  // These are not the same question, and reading them off each other is how
  // the previous pair went wrong (a 5-minute block against a 10-minute break:
  // the block is what a developer feels, and it is ~100x the work it waits
  // for — `pnpm -r --filter "./packages/*" run build`, measured at 2.94 s).
  it('should bound the wait a developer pays below the age a dead lock must reach', () => {
    // given: the module's wait and stale bounds
    // when: both are read
    // then: the wait is at most 60 s and the stale age is longer

    expect(LOCK_WAIT_MS).toBeLessThanOrEqual(60_000);
    // The break must stay LONGER than the wait: a waiter refuses before it could
    // ever break the lock it was waiting on, so this bound serves the later run
    // that finds a crashed holder's lock already old — not the queued one.
    expect(LOCK_STALE_MS).toBeGreaterThan(LOCK_WAIT_MS);
  });
});
