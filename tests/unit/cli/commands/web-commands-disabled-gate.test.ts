// tests/unit/cli/commands/web-commands-disabled-gate.test.ts
//
// The AC5 half of tech-doc §9 row 8 — the `PEAKS_WEB_DISABLED=1` gate over
// every verb — and the `open --profile` option surface. Split out of
// `web-commands.test.ts` (5.0.8 file-size campaign) so each half fits the
// 500 raw-line test cap. Every case is moved verbatim; the shared stub-daemon
// fixtures live in `_web-commands-helpers.ts`.
//
// Dimensions covered:
//   - a11y:        the tier-3 fallback envelope and the exit code
//   - behavior:    per-verb degradation and the profile payload shaping
//   - integration: the loopback HTTP request the CLI does (not) send
//   - render:      the envelope shape on stdout
//
// Two properties are asserted per verb, and they are the whole of what AC5 can
// mean for a CLI (C2's reading): (a) nothing fails silently — every verb emits a
// structured, actionable envelope; (b) the Playwright browser cache is
// byte/mtime unchanged, which proves no download was triggered.
//
// The cache half is otherwise VACUOUS: on a machine with chromium already
// installed no implementation downloads anything, so the assertion would hold
// for a broken gate too. `PLAYWRIGHT_BROWSERS_PATH` is therefore pinned to an
// empty directory — a download has nowhere to hide — AND the real default cache
// is fingerprinted, in case an implementation ignores the variable. Both
// fingerprints are RECURSIVE: a download that lands inside an existing
// `chromium-<ver>/` does not move the top-level directory's mtime.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { declareDimensions } from '../../_setup/4dim-template.js';
import { makeCapturedIo } from '../../_setup/io.js';
import {
  cleanupTmpWorkspace,
  useTmpWorkspace,
  type TmpWorkspace
} from '../../_setup/tmp-workspace.js';

declareDimensions('tests/unit/cli/commands/web-commands-disabled-gate.test.ts', [
  'render',
  'behavior',
  'a11y',
  'integration'
]);

import { registerWebCommands } from '../../../../src/cli/commands/web-commands.js';
import { writeDaemonInfo } from '../../../../src/services/web/daemon-registry.js';
import { webInstallLockPath } from '../../../../src/services/web/web-artifact-paths.js';
import { PROTOCOL_VERSION } from '../../../../src/services/web/web-protocol.js';
import {
  defaultPayload,
  envelope,
  runWeb,
  SESSION_ID,
  seedWorkspace,
  shotFilePath,
  startStubDaemon,
  type StubDaemon
} from './_web-commands-helpers.js';

let workspace: TmpWorkspace;
let daemon: StubDaemon;
let responseFor: (op: string) => Record<string, unknown>;
let rawBody: string | null;

const shotFile = (): string => shotFilePath(workspace.path);

beforeEach(async () => {
  workspace = useTmpWorkspace('peaks-web-cli-');
  seedWorkspace(workspace.path);
  rawBody = null;
  responseFor = (op) => {
    if (op === 'shot') {
      return envelope({ path: shotFile(), bytes: 2048 });
    }
    return envelope(defaultPayload(op));
  };
  daemon = await startStubDaemon(
    (op) => responseFor(op),
    () => rawBody
  );
  writeDaemonInfo(workspace.path, SESSION_ID, {
    protocolVersion: PROTOCOL_VERSION,
    pid: process.pid,
    port: daemon.port,
    token: daemon.token,
    version: '4.0.36',
    projectRoot: workspace.path,
    sessionId: SESSION_ID,
    startedAt: new Date().toISOString()
  });
  process.exitCode = undefined;
});

afterEach(async () => {
  await daemon.close();
  cleanupTmpWorkspace();
  process.exitCode = undefined;
});

/** `rel|size|mtimeMs` for every entry under `root`, hashed; `MISSING` when absent. */
function cacheFingerprint(root: string): string {
  if (!existsSync(root)) {
    return 'MISSING';
  }
  const rows: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      const stat = statSync(full);
      rows.push(`${full.slice(root.length)}|${String(stat.size)}|${String(stat.mtimeMs)}`);
      if (entry.isDirectory()) {
        walk(full);
      }
    }
  };
  walk(root);
  rows.sort();
  return createHash('sha256').update(rows.join('\n')).digest('hex');
}

/**
 * `<absent>` or the lock file's bytes. The install lock is machine-global (it
 * guards Playwright's shared browser cache), so the invariant to assert is
 * "this test did not touch it", not "it does not exist on this machine".
 */
function lockSnapshot(): string {
  const path = webInstallLockPath();
  return existsSync(path) ? readFileSync(path, 'utf8') : '<absent>';
}

/** Where Playwright would download to if `PLAYWRIGHT_BROWSERS_PATH` were ignored. */
function defaultBrowsersPath(): string {
  if (process.platform === 'win32') {
    return join(process.env['LOCALAPPDATA'] ?? '', 'ms-playwright');
  }
  return join(process.env['HOME'] ?? '', '.cache', 'ms-playwright');
}

interface ParsedEnvelope {
  readonly ok: boolean;
  readonly code?: string;
  readonly data: Record<string, unknown>;
  readonly warnings: string[];
  readonly nextActions: string[];
}

function asEnvelope(captured: { text: () => string }): ParsedEnvelope {
  return JSON.parse(captured.text()) as ParsedEnvelope;
}

const GATED_VERBS: ReadonlyArray<{ argv: string[]; op: string }> = [
  { argv: ['open', 'https://example.test/'], op: 'open' },
  { argv: ['text'], op: 'text' },
  { argv: ['snap'], op: 'snap' },
  { argv: ['click', '#submit'], op: 'click' },
  { argv: ['shot'], op: 'shot' },
  { argv: ['metrics'], op: 'metrics' }
];

describe('a11y — the PEAKS_WEB_DISABLED gate', () => {
  // The env is saved and cleared AROUND each test rather than with the shared
  // `withEnv` helper: that helper registers its restore hook from inside the
  // test body, which does not take effect until the file's hooks run — so a
  // value set in one test is still readable by the next one, and a test can
  // pass on a neighbour's leak.
  const ENV_KEYS = ['PEAKS_WEB_DISABLED', 'PLAYWRIGHT_BROWSERS_PATH'] as const;
  const saved = new Map<string, string | undefined>();

  beforeEach(() => {
    for (const key of ENV_KEYS) {
      saved.set(key, process.env[key]);
      delete process.env[key];
    }
  });

  afterEach(() => {
    for (const key of ENV_KEYS) {
      const previous = saved.get(key);
      if (previous === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = previous;
      }
    }
    saved.clear();
  });

  it('when the gate is on, should degrade every browser verb and never reach the daemon', async () => {
    // given: the flag set, and a daemon that would answer if it were called
    // when:  each browser-touching verb runs with --json
    // then:  each one is a tier-3 envelope naming the fallback, and none is a silent failure
    process.env['PEAKS_WEB_DISABLED'] = '1';
    for (const verb of GATED_VERBS) {
      const parsed = asEnvelope(await runWeb([...verb.argv, '--json']));
      expect(parsed.ok).toBe(false);
      expect(parsed.code).toBe('WEB_DISABLED');
      expect(parsed.data['tier']).toBe(3);
      expect(parsed.data['mcpTool']).toBeTruthy();
      expect(String(parsed.data['installHint'])).toContain('playwright install chromium');
      expect(parsed.warnings.join('\n')).toContain('截图会落项目根目录');
      expect(parsed.nextActions.length).toBeGreaterThan(0);
      expect(process.exitCode).toBe(1);
    }
    // The gate refuses BEFORE the daemon: no spawn, no lock, no reuse probe.
    expect(daemon.requests).toHaveLength(0);
  });

  it('when the gate is on and no session is bound, should answer WEB_DISABLED rather than NO_SESSION', async () => {
    // given: a project root with no session.json — the case that hides a gate
    //        evaluated after the session lookup
    // when:  open runs
    // then:  the gate wins: WEB_DISABLED, not NO_SESSION
    rmSync(join(workspace.path, '.peaks', '_runtime', 'session.json'));
    process.env['PEAKS_WEB_DISABLED'] = '1';
    const parsed = asEnvelope(await runWeb(['open', 'https://example.test/', '--json']));
    expect(parsed.code).toBe('WEB_DISABLED');
    expect(daemon.requests).toHaveLength(0);
  });

  it('when the gate is on, should leave the browser cache byte-identical', async () => {
    // given: an empty override cache (so a download would be visible) and the real default cache
    // when:  every browser verb runs
    // then:  neither cache moved, and no install lock was ever taken
    const override = join(workspace.path, 'empty-pw-cache');
    process.env['PLAYWRIGHT_BROWSERS_PATH'] = override;
    process.env['PEAKS_WEB_DISABLED'] = '1';
    const beforeOverride = cacheFingerprint(override);
    const beforeDefault = cacheFingerprint(defaultBrowsersPath());
    const beforeLock = lockSnapshot();

    for (const verb of GATED_VERBS) {
      await runWeb(verb.argv);
    }

    expect(cacheFingerprint(override)).toBe(beforeOverride);
    expect(cacheFingerprint(defaultBrowsersPath())).toBe(beforeDefault);
    expect(readdirSync(workspace.path).includes('empty-pw-cache')).toBe(false);
    // The fingerprint assertions alone are VACUOUS: on a box with no resolvable
    // Playwright the verb fails before it could touch any cache, so they hold
    // with the gate deleted too (R12). Reachability is what makes this
    // non-vacuous — `daemon.requests` is where an ungated verb would show up,
    // because the stub daemon above is already healthy and would be reused.
    expect(daemon.requests).toHaveLength(0);
    expect(lockSnapshot()).toBe(beforeLock);
  });

  it('when the flag is 0, should not be disabled and should still reach the daemon', async () => {
    // given: the near-miss a caller could plausibly set
    // when:  status runs
    // then:  the report says not disabled, and the verb behaved normally
    process.env['PEAKS_WEB_DISABLED'] = '0';
    const parsed = asEnvelope(await runWeb(['status', '--json']));
    expect(parsed.ok).toBe(true);
    expect(parsed.data['disabled']).toBe(false);
  });

  it('when the gate is on, should still answer status and stop', async () => {
    // given: the flag set and no daemon record (nothing to stop, nothing live)
    // when:  the two non-browser verbs run
    // then:  both work, and status reports the flag — this is the diagnosis path
    rmSync(join(workspace.path, '.peaks', '_runtime', SESSION_ID, 'web', 'daemon', 'daemon.json'));
    process.env['PEAKS_WEB_DISABLED'] = '1';
    const status = asEnvelope(await runWeb(['status', '--json']));
    expect(status.ok).toBe(true);
    expect(status.data['disabled']).toBe(true);
    expect(status.data['instance']).toBeNull();
    expect(status.data['browser']).toBeDefined();

    const stop = asEnvelope(await runWeb(['stop', '--json']));
    expect(stop.ok).toBe(true);
    expect(stop.data['stopped']).toBe(0);
  });
});

describe('behavior — the open --profile option', () => {
  it('when open names a profile, should send it to the daemon with the op', async () => {
    // given: a running stub daemon and a saved profile name
    // when:  open runs with --profile
    // then:  the payload carries the profile beside this op's url
    const captured = await runWeb(['open', 'https://example.test/', '--profile', 'work', '--json']);
    expect(asEnvelope(captured).ok).toBe(true);
    expect(daemon.requests).toHaveLength(1);
    expect(daemon.requests[0]?.op).toBe('open');
    expect(daemon.requests[0]?.args['profile']).toBe('work');
    expect(daemon.requests[0]?.args['url']).toBe('https://example.test/');
  });

  it('when open names no profile, should send no profile key at all', async () => {
    // given: the same daemon
    // when:  open runs without --profile
    // then:  the payload is exactly what it was before the option existed
    await runWeb(['open', 'https://example.test/', '--json']);
    expect(Object.hasOwn(daemon.requests[0]?.args ?? {}, 'profile')).toBe(false);
  });

  it('when an upper-case profile is typed, should send the canonical name and report the fold', async () => {
    // given: a name the filesystem would store lower-cased
    // when:  open runs with --profile Work
    // then:  the daemon is asked for "work", and the fold is never silent
    const captured = await runWeb(['open', 'https://example.test/', '--profile', 'Work', '--json']);
    expect(daemon.requests[0]?.args['profile']).toBe('work');
    expect(asEnvelope(captured).warnings.join('\n')).toContain('resolved to the profile "work"');
  });

  it('when an invalid profile is typed, should refuse it before the daemon is called', async () => {
    // given: a traversing name
    // when:  open runs with it
    // then:  the CLI's own check refuses it and nothing left this process (the
    //        daemon runs the same resolver again — a name off the wire is not
    //        trusted just because the CLI claims to have checked it)
    const captured = await runWeb([
      'open',
      'https://example.test/',
      '--profile',
      '../escape',
      '--json'
    ]);
    const parsed = asEnvelope(captured);
    expect(parsed.ok).toBe(false);
    expect(parsed.code).toBe('WEB_PROFILE_NAME_INVALID');
    expect(process.exitCode).toBe(1);
    expect(daemon.requests).toHaveLength(0);
  });

  it('when the disabled gate is on, should cap the profile it echoes into the fallback envelope', async () => {
    // given: the gate set and a profile far past any sane length
    // when:  open runs with it
    // then:  the tier-3 envelope is produced, and the caller text inside it is
    //        bounded — the gate runs BEFORE the resolver, so nothing else
    //        would have capped it
    const saved = process.env['PEAKS_WEB_DISABLED'];
    process.env['PEAKS_WEB_DISABLED'] = '1';
    try {
      const captured = await runWeb([
        'open',
        'https://example.test/',
        '--profile',
        'a'.repeat(100_000),
        '--json'
      ]);
      const parsed = asEnvelope(captured);
      const echoed = String((parsed.data['args'] as Record<string, string>)['profile'] ?? '');
      expect(parsed.ok).toBe(false);
      expect(echoed.length).toBeLessThanOrEqual(65);
      expect(echoed.endsWith('…')).toBe(true);
    } finally {
      if (saved === undefined) {
        delete process.env['PEAKS_WEB_DISABLED'];
      } else {
        process.env['PEAKS_WEB_DISABLED'] = saved;
      }
    }
  });

  it('when the command tree is inspected, should declare --profile on open and no other verb', () => {
    // given: the registered web command tree
    // when:  each verb's declared options are inspected
    // then:  `open` is the only CONSUMER of a profile. `login` declares one too
    //        — it is S4's writing half, where the profile is required — and no
    //        other verb gains it: design §2 shows it on `open` alone.
    const program = new Command();
    registerWebCommands(program, makeCapturedIo().io);
    const web = program.commands.find((command) => command.name() === 'web');
    const withProfile = (web?.commands ?? [])
      .filter((command) => command.options.some((option) => option.long === '--profile'))
      .map((command) => command.name())
      .sort();
    expect(withProfile).toEqual(['login', 'open']);
  });
});
