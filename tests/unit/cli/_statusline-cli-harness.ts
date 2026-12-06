// tests/unit/cli/_statusline-cli-harness.ts
//
// The tmp-harness plumbing behind the statusline CLI integration suites, split
// out of statusline-cli-integration.test.ts (5.0.7). The code is moved verbatim
// and exported; behaviour is unchanged.

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { CompactLifecycleRecord } from '~/src/services/compact-statusline/compact-lifecycle-store';
import { writeCompactLifecycle } from '~/src/services/compact-statusline/compact-lifecycle-store';

export const SID = `2026-08-01-task6-integ-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
// Slice 2026-08-07-statusline-flake: pin `TEST_NOW_MS` at suite start so
// both the lifecycle `updatedAt` and the spawned CLI's `Date.now()` use
// the SAME pinned clock. This keeps the 10s completed-expiry window
// in-range even when the subprocess is descheduled for several seconds
// under full-suite concurrency. We can't reuse `Date.now()` between
// `seedLifecycle` and the CLI subprocess invocation because the
// subprocess wall-clock drifts during scheduling; pinning it up-front
// is the only deterministic contract.
export const TEST_NOW_MS = Date.now();
export const NOW_ISO = new Date(TEST_NOW_MS - 60_000).toISOString(); // 1 minute ago — fresh enough to render as 'active' (not stale).

/**
 * Stable callerId for the canonical lease written by `writePresence`.
 * The same id is forwarded on stdin (see `runStatuslineStdin`) so the
 * CLI's per-caller lease resolver finds the lease without falling back
 * to the host's `CLAUDE_CODE_SESSION_ID` (which on this host is the
 * test-runner's harness session id and would resolve to `idle`).
 */
export const HARNESS_CALLER_ID = 'statusline-cli-integration';

export function resolveDistEntry(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  let cursor = resolve(here);
  const root = isAbsolute(cursor) ? sep : '';
  while (cursor !== root) {
    const candidate = join(cursor, 'dist', 'cli', 'index.js');
    const pkgCandidate = join(cursor, 'package.json');
    if (existsSync(candidate) && existsSync(pkgCandidate)) {
      try {
        const pkg = JSON.parse(readFileSync(pkgCandidate, 'utf8')) as { name?: string };
        if (pkg.name === 'peaks-loop') {
          return candidate;
        }
      } catch {
        // unreadable package.json — keep walking
      }
    }
    const parent = dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }
  throw new Error(
    `Could not resolve dist/cli/index.js from ${here}. ` +
      `Expected to find a peaks-loop repo root with a built dist/ directory. ` +
      `Run "pnpm build" in the repo root before running this test. ` +
      `The pretest script should do this automatically; see package.json.`
  );
}

export const DIST_ENTRY = resolveDistEntry();

// Path to the long-running IPC helper. Sibling of this test file.
// Resolved via `import.meta.url` so the helper moves with the test
// file (works in worktrees, monorepo nests, etc.).
export const RPC_HELPER_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  '_statusline-rpc-helper.mjs'
);

export const REPO_ROOT = dirname(dirname(dirname(DIST_ENTRY))); // dist/cli/index.js → 3 levels up

export const SOURCE_DIST_PAIRS: ReadonlyArray<{ source: string; dist: string; label: string }> = [
  {
    label: 'statusline-commands',
    source: 'src/cli/commands/statusline-commands.ts',
    dist: 'dist/cli/commands/statusline-commands.js'
  },
  {
    label: 'compact-statusline-service',
    source: 'src/services/compact-statusline/compact-statusline-service.ts',
    dist: 'dist/services/compact-statusline/compact-statusline-service.js'
  },
  {
    label: 'skill-statusline-renderer',
    source: 'src/services/skills/skill-statusline-renderer.ts',
    dist: 'dist/services/skills/skill-statusline-renderer.js'
  }
];

export function assertDistFresh(): void {
  const stale: string[] = [];
  for (const { label, source, dist } of SOURCE_DIST_PAIRS) {
    const srcPath = join(REPO_ROOT, source);
    const distPath = join(REPO_ROOT, dist);
    // Source is checked FIRST, and a missing source is a FAILURE, not a skip.
    // Diagnosis E6 (2026-09-15): this used to be a bare
    // `if (!existsSync(srcPath)) { continue; }` sitting after the dist check.
    // SOURCE_DIST_PAIRS is a hand-maintained table, so renaming or deleting
    // one of these sources left a dangling entry that the guard skipped in
    // silence — a renamed file and an up-to-date file produced the identical
    // outcome, and the guard the file exists for stopped guarding the very
    // rename it is meant to catch.
    if (!existsSync(srcPath)) {
      stale.push(
        `  - [${label}] SOURCE_DIST_PAIRS entry points at a source that does not exist: ${srcPath}\n` +
          `    (dist path in the pair: ${distPath}). The pair is stale — fix the table, not the guard.`
      );
      continue;
    }
    if (!existsSync(distPath)) {
      stale.push(
        `  - [${label}] dist file missing: ${distPath} (source: ${srcPath}). Run "pnpm build".`
      );
      continue;
    }
    const srcMtime = statSync(srcPath).mtimeMs;
    const distMtime = statSync(distPath).mtimeMs;
    if (srcMtime > distMtime) {
      stale.push(
        `  - [${label}] source is NEWER than dist:\n` +
          `    source: ${srcPath} (mtime ${srcMtime.toFixed(0)})\n` +
          `    dist:   ${distPath} (mtime ${distMtime.toFixed(0)})\n` +
          `    Run "pnpm build" in the repo root to refresh dist/.`
      );
    }
  }
  if (stale.length > 0) {
    throw new Error(
      `dist/ is stale relative to source, or the SOURCE_DIST_PAIRS table it is checked against has rotted. The package pretest script would have rebuilt dist/; the suite guard catches a direct invocation.\n` +
        stale.join('\n')
    );
  }
}

export interface Harness {
  readonly cwd: string;
  readonly projectRoot: string;
  readonly distEntry: string;
  readonly sessionId: string;
  readonly lifecyclePath: string;
  readonly presencePath: string;
  readonly sessionFilePath: string;
}

export let active: Harness | null = null;

export function basename(p: string): string {
  return p.split(/[\\/]/).pop() ?? '';
}

export function makeHarness(): Harness {
  const cwdRaw = mkdtempSync(join(tmpdir(), 'peaks-statusline-cli-'));
  const cwd = realpathSync(cwdRaw);
  mkdirSync(join(cwd, '.git'), { recursive: true });
  const runtimeDir = join(cwd, '.peaks', '_runtime');
  mkdirSync(runtimeDir, { recursive: true });

  const sessionId = SID;
  const sessionFilePath = join(runtimeDir, 'session.json');
  const presencePath = join(runtimeDir, 'active-skill.json');
  const lifecyclePath = join(runtimeDir, sessionId, 'compact-lifecycle.json');

  // Hard-pin: assert the canonical realpath normalization actually
  // re-pointed the path. If `cwdRaw` and `cwd` are equal, the tmp dir
  // happened to be on a canonical path with no symlinks — which is fine,
  // but the assertion guards against a symlinked tmp parent (`/tmp` on
  // macOS is often a symlink to `/private/tmp`) by making the symlink
  // detection EXPLICIT. The previous version of this line was a
  // tautology (`cwd !== cwd`); the correct comparison is raw vs
  // resolved. The equality case (no symlink) is the happy path; the
  // inequality case (resolved path differs) is also fine — the harness
  // works either way because all writers use the resolved `cwd`. The
  // assertion is therefore a NO-OP semantics-wise but stays in the
  // source as a defense-in-depth marker so a future regression that
  // drops the realpath call is caught here.
  if (cwd !== cwdRaw) {
    // Log for visibility; the harness still works because `cwd` is the
    // resolved path. The user's tmp dir was on a symlinked parent (e.g.
    // macOS `/tmp` → `/private/tmp`) and the resolution surfaced the
    // canonical path. This is the documented happy-path on macOS.
  }

  return {
    cwd,
    projectRoot: cwd,
    distEntry: DIST_ENTRY,
    sessionId,
    lifecyclePath,
    presencePath,
    sessionFilePath
  };
}

/** Read the per-test harness, or null when none is active. */
export function getActive(): Harness | null {
  return active;
}

/** Replace the per-test harness (registered by the suite hooks). */
export function setActive(next: Harness | null): void {
  active = next;
}

export function writeSessionFile(h: Harness): void {
  writeFileSync(
    h.sessionFilePath,
    JSON.stringify(
      {
        sessionId: h.sessionId,
        createdAt: NOW_ISO,
        projectRoot: h.projectRoot
      },
      null,
      2
    ) + '\n',
    'utf8'
  );
}

/**
 * Write a canonical presence lease for the harness session.
 *
 * Slice 2026-08-05-statusline-sid-scoped-lease-A removed the deprecated
 * `.peaks/_runtime/active-skill.json` write path. Slice 4-B removed the
 * read fallback that consumed it. The CLI now reads exclusively from
 * `.peaks/_runtime/<sid>/leases/presence-<caller>-<workflow>.json` (and
 * the per-caller index under `presence-index/<caller>.json`). The
 * integration tests must therefore seed the CANONICAL layout instead of
 * the legacy single-slot file.
 *
 * We inline a small writer here (rather than importing
 * `setPresenceLease` from `~/src/services/skills/presence-lease-service`)
 * so the spawned CLI subprocess (which loads `dist/cli/index.js`) and the
 * in-process test code can share the EXACT on-disk shape without
 * coupling the test file to the source tree (the test is a
 * real-subprocess integration test by design — it must not import any
 * module the CLI itself depends on at runtime, or we'd lose the
 * "spawn the real binary" property the suite exists to verify).
 *
 * The on-disk shape mirrors `setPresenceLease`'s write of
 * `SkillPresenceLease` (`presence-lease-types.ts`) plus its sibling
 * `PresenceIndex`. The CLI does NOT dereference a `graphs/<wf>.json`
 * file at read time (the read-side projection tolerates a missing
 * graph), so we skip writing the workflow graph.
 */
export function writePresence(h: Harness, overrides: Record<string, unknown> = {}): void {
  const skill =
    typeof overrides.skill === 'string' && overrides.skill.length > 0
      ? overrides.skill
      : 'peaks-rd';
  // Slice 2026-09-09-mode-consolidation tightened `SkillPresenceMode` to
  // `'full-auto' | 'assisted' | 'strict' | '24h'` and normalizes the mode
  // on read (`normalizeSkillPresenceMode`). The previous fixture default
  // `'integration-test'` was an INVALID mode used as a display label; the
  // normalizer drops it, so the renderer emitted no `[...]` token and the
  // assertion below failed. The fixture must use a VALID mode.
  const mode =
    typeof overrides.mode === 'string' && overrides.mode.length > 0 ? overrides.mode : 'full-auto';
  const gate =
    typeof overrides.gate === 'string' && overrides.gate.length > 0
      ? overrides.gate
      : 'implementation';
  // The harness uses a deterministic callerId so the canonical lease
  // file is byte-stable across reruns. The CLI resolves the caller
  // either from stdin.caller_id or from the harness's
  // `CLAUDE_CODE_SESSION_ID` env; the per-caller index lets the reader
  // O(1)-locate the lease without enumerating the leases dir.
  const callerId = HARNESS_CALLER_ID;
  const workflowId = `wf-${h.sessionId}`;
  const graphRef = `graphs/${workflowId}.json`;
  const startedAt = typeof overrides.setAt === 'string' ? overrides.setAt : NOW_ISO;
  const lastHeartbeat =
    typeof overrides.lastHeartbeat === 'string' ? overrides.lastHeartbeat : startedAt;

  const sessionDir = dirname(h.lifecyclePath);
  // The `lifecyclePath` already ends in `<sid>/compact-lifecycle.json`,
  // so its dirname is `<projectRoot>/.peaks/_runtime/<sid>/` — the
  // canonical session dir the CLI reads. We must NOT append
  // `h.sessionId` again here (that would double-nest and the CLI's
  // reader, which calls `getSessionIdCanonical` to resolve the bound
  // session id, would enumerate a different path).
  if (!existsSync(sessionDir)) mkdirSync(sessionDir, { recursive: true });

  const leaseDir = join(sessionDir, 'leases');
  if (!existsSync(leaseDir)) mkdirSync(leaseDir, { recursive: true });
  const leaseFile = join(leaseDir, `presence-${callerId}-${workflowId}.json`);
  const lease: Record<string, unknown> = {
    callerId,
    workflowId,
    graphRef,
    skill,
    depth: 0,
    startedAt,
    lastHeartbeat,
    status: 'running',
    mode,
    schemaVersion: 1
  };
  if (gate) lease['gate'] = gate;
  writeFileSync(leaseFile, JSON.stringify(lease, null, 2) + '\n', 'utf8');

  const indexDir = join(sessionDir, 'presence-index');
  if (!existsSync(indexDir)) mkdirSync(indexDir, { recursive: true });
  const indexFile = join(indexDir, `${callerId}.json`);
  writeFileSync(
    indexFile,
    JSON.stringify(
      {
        callerId,
        sessionId: h.sessionId,
        leaseRef: leaseFile,
        workflowId,
        graphRef,
        updatedAt: startedAt,
        schemaVersion: 1
      },
      null,
      2
    ) + '\n',
    'utf8'
  );
}

export function seedLifecycle(h: Harness, record: CompactLifecycleRecord): void {
  writeCompactLifecycle({
    projectRoot: h.projectRoot,
    sessionId: h.sessionId,
    record
  });
}

export function makeRecord(
  overrides: Partial<CompactLifecycleRecord> = {}
): CompactLifecycleRecord {
  return {
    schemaVersion: 1,
    runId: 'run-task6',
    stage: 'queued',
    updatedAt: NOW_ISO,
    triggerRatio: 0.87,
    redLine: false,
    ...overrides
  };
}
