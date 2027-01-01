import { spawn as childProcessSpawn } from 'node:child_process';

/**
 * lease by shelling out to `peaks worktree spawn` (avoid re-implementing
 * the lease-write + git-worktree-add sequence in this file). The CLI
 * does the lease write, the git worktree add, AND the error handling;
 * we just parse the JSON envelope and surface the leaseId + path.
 *
 * Throws on spawn failure; the caller converts the error to a
 * ISOLATION_SPAWN_FAILED envelope. Synchronous wait is acceptable: the
 * dispatch is already async, the lease is a few hundred ms of FS work,
 * and we need the leaseId before we build the dispatch record.
 */

type LeaseSpawnArgs = {
  projectRoot: string;
  sessionId: string;
  rid: string;
  role: string;
  purpose: string;
};

type WorktreeLease = { leaseId: string; path: string; branch: string; expiresAt: number };

const PARSE_ERROR_STDOUT_MAX_CHARS = 400;
const ENVELOPE_ERROR_STDOUT_MAX_CHARS = 200;

function leaseCommandArgs(subcommand: readonly string[], args: LeaseSpawnArgs): string[] {
  return [
    // The compiled CLI lives in dist/cli/peaks.js. We pass the entry
    // through node so the test suite (which also runs on the same
    // process) and the production binary share the same path. When
    // the binary is invoked as `peaks`, the package bin stub does
    // this for us; here we explicitly use process.execPath + the
    // resolved entry to avoid PATH surprises.
    process.argv[1] ?? '',
    ...subcommand,
    '--rid',
    args.rid,
    '--role',
    args.role,
    '--purpose',
    args.purpose,
    '--project',
    args.projectRoot,
    '--session',
    args.sessionId,
    '--json'
  ];
}

/**
 * Parse the CLI's JSON envelope. Returns the `lease` payload, or the
 * `Error` the caller should reject with when the envelope is unusable.
 */
function parseLeaseEnvelope(label: string, stdout: string): Record<string, unknown> | Error {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch (err) {
    return new Error(
      `peaks ${label} spawn produced unparseable JSON: ${(err as Error).message}; stdout: ${stdout.slice(0, PARSE_ERROR_STDOUT_MAX_CHARS)}`
    );
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return new Error(`peaks ${label} spawn envelope is not an object`);
  }
  const env = parsed as {
    ok?: boolean;
    data?: { lease?: Record<string, unknown> };
  };
  if (env.ok !== true || !env.data?.lease) {
    return new Error(
      `peaks ${label} spawn envelope missing lease; got: ${stdout.slice(0, ENVELOPE_ERROR_STDOUT_MAX_CHARS)}`
    );
  }
  return env.data.lease;
}

function runLeaseCommand<T>(
  label: string,
  subcommand: readonly string[],
  args: LeaseSpawnArgs,
  behavior: {
    spawnImplOverride: typeof childProcessSpawn;
    extract: (lease: Record<string, unknown>) => T;
  }
): Promise<T> {
  const { spawnImplOverride, extract } = behavior;
  // A same-file alias, not the parameter, is what the spawn guard resolves.
  const spawnImpl = spawnImplOverride ?? childProcessSpawn;
  return new Promise((resolve, reject) => {
    const child = spawnImpl(process.execPath, leaseCommandArgs(subcommand, args), {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      detached: true
    });

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d: Buffer | string) => {
      stdout += d.toString('utf8');
    });
    child.stderr.on('data', (d: Buffer | string) => {
      stderr += d.toString('utf8');
    });
    child.on('error', (err) =>
      reject(new Error(`${label} spawn subprocess failed: ${err.message}`))
    );
    child.on('close', (code) => {
      if (code !== 0) {
        reject(
          new Error(`peaks ${label} spawn exited ${code}; stderr: ${stderr.trim() || '(empty)'}`)
        );
        return;
      }
      const leaseOrError = parseLeaseEnvelope(label, stdout);
      if (leaseOrError instanceof Error) {
        reject(leaseOrError);
        return;
      }
      resolve(extract(leaseOrError));
      // Part 47: unref via setImmediate so the close handler
      // finishes first and Node's stdio 'end' events drain the
      // stdout/stderr buffers before the parent releases the
      // child handle. Without this microtask defer, the unref
      // races the buffered stdout close and the test receives
      // an empty JSON envelope.
      setImmediate(() => {
        child.unref();
      });
    });
  });
}

export function spawnWorktreeLease(
  args: LeaseSpawnArgs,
  spawnImplOverride: typeof childProcessSpawn = childProcessSpawn
): Promise<WorktreeLease> {
  return runLeaseCommand('worktree', ['worktree', 'spawn'], args, {
    spawnImplOverride,
    extract: (lease) => ({
      leaseId: lease.leaseId as string,
      path: lease.path as string,
      branch: lease.branch as string,
      expiresAt: lease.expiresAt as number
    })
  });
}

/**
 * isolation bridge. Shells out to `peaks container spawn` to
 * run `docker run` + write the container lease. Returns the
 * leaseId the dispatch record needs to persist. The shape is
 * a subset of the spawnWorktreeLease return (just leaseId);
 * we do not need the path/branch/expiresAt for the container
 * path because the envelope surfaces a different set of
 * fields (image + containerId; see container-lease.ts).
 */
export function spawnContainerLease(
  args: LeaseSpawnArgs,
  spawnImplOverride: typeof childProcessSpawn = childProcessSpawn
): Promise<{ leaseId: string }> {
  return runLeaseCommand('container', ['container', 'spawn'], args, {
    spawnImplOverride,
    extract: (lease) => ({
      leaseId: lease.leaseId as string
    })
  });
}
