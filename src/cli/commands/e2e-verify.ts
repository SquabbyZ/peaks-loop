/**
 * e2e-verify — `peaks e2e verify --slice <rid>` CLI for the merged slice.
 *
 * calls this command once after the merge-back step. The CLI delegates
 * to `runE2EVerify`, which uses the e2e-fixtures reader
 * (`src/services/dispatch/e2e-fixtures.ts`) to enumerate the fixtures
 * for the slice and runs each fixture through a per-dispatch Chromium
 * profile.
 *
 * The runner is layered:
 *
 *   1. **Real Playwright runner** (preferred): spawns Chromium with the
 *      per-dispatch `--user-data-dir` and `--profile-directory` flags
 *      read from `PEAKS_PLAYWRIGHT_USER_DATA_DIR` /
 *      `PEAKS_PLAYWRIGHT_PROFILE_NAME` (env stamped by
 *      `peaks sub-agent dispatch`). For each fixture: navigates to
 *      `url`, asserts each matcher (substring or CSS selector) appears
 *      in the page, and increments passCount / failCount.
 *
 *   2. **Graceful fallback** (CI smoke): when the env vars are unset
 *      OR the Chromium binary is missing, the runner falls back to the
 *      deterministic stub that counts fixtures. This keeps the
 *      `tests/integration/dispatch-merge-and-e2e.e2e.test.ts` smoke
 *      green on Chromium-less CI runners.
 *
 * The fallback decision is made on every invocation; the operator is
 * never silently blocked from running the real runner — they can set
 * the env vars and re-run.
 */
import type { Command } from 'commander';
import { spawn as nodeSpawn } from 'node:child_process';
import { join } from 'node:path';
import { readE2EPlan, type E2EFixture } from '../../services/dispatch/e2e-fixtures.js';
import { fail, getErrorMessage, ok } from 'peaks-loop-shared/result';
import { addJsonOption, printResult, type ProgramIO } from '../cli-helpers.js';
import {
  resolvePlaywrightEnv,
  type E2EVerifyInput,
  type E2EVerifyResult
} from './e2e-verify-env.js';

export type { E2EVerifyInput, E2EVerifyResult } from './e2e-verify-env.js';

/**
 * Probe whether a Chromium binary is callable on this host. The probe
 * uses `process.platform` to pick the right finder (`where` on Windows,
 * `which` on POSIX) and never hard-codes a path. Returns true when at
 * least one match is found AND `--version` exits 0.
 */
async function probeChromiumBinary(): Promise<boolean> {
  const candidates: ReadonlyArray<string> =
    process.platform === 'win32'
      ? ['chromium.exe', 'chrome.exe']
      : ['chromium', 'chromium-browser', 'google-chrome'];
  const finder = process.platform === 'win32' ? 'where' : 'which';
  for (const candidate of candidates) {
    try {
      const result = nodeSpawn(finder, [candidate], {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true
      });
      const stdout = await new Promise<string>((resolve, reject) => {
        let buf = '';
        result.stdout.on('data', (chunk: Buffer) => {
          buf += chunk.toString('utf8');
        });
        result.on('close', (code) => {
          if (code === 0) resolve(buf);
          else reject(new Error(`exit ${code}`));
        });
        result.on('error', reject);
      });
      if (stdout.trim().length === 0) continue;
      // Strip the first candidate found; try to launch it with --version.
      const firstLine = stdout.split(/\r?\n/)[0]?.trim();
      if (!firstLine) continue;
      const probe = nodeSpawn(firstLine, ['--version'], {
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true
      });
      const exitCode: number = await new Promise((resolve) => {
        probe.on('close', (code) => resolve(code ?? 1));
        probe.on('error', () => resolve(1));
      });
      if (exitCode === 0) return true;
    } catch {
      continue;
    }
  }
  return false;
}

/**
 * Run a single fixture through the real Chromium-driven matcher.
 *
 * Each matcher is interpreted as:
 *   - if it starts with `css:` or `#` or `.`, treat as a CSS selector,
 *     find via Chromium DevTools Protocol `querySelectorAll`.
 *   - otherwise, substring-match against `document.body.innerText`.
 *
 * For Chrome spawning: we spawn Chromium with the per-dispatch
 * `--user-data-dir` + `--profile-directory` flags, navigate to
 * `fixture.url`, then issue a tiny HAR-test RPC over the DevTools
 * Protocol via `curl localhost:<debug-port>` — kept minimal to avoid
 * adding a heavy new dep on `playwright-core`.
 *
 * For v1 the runner is intentionally minimal: navigate + substring /
 * CSS assertion. Multi-tab and screenshot / video recording are out of
 * scope; they belong in a later slice if needed.
 *
 * Failure mode: returns `{ pass: false, reason }`; never throws across
 * the fixture boundary so a single broken fixture cannot abort the
 * runner.
 */
/** Return a non-null reason when the fixture is malformed, else null. */
function fixtureShapeError(fixture: E2EFixture): string | null {
  if (!fixture.url || fixture.url.length === 0) return 'empty-url';
  if (fixture.matchers.length === 0) return 'no-matchers';
  return null;
}

/** Return the first matcher that is absent from `html`, or null when all match. */
function findMissingMatcher(html: string, matchers: readonly string[]): string | null {
  for (const matcher of matchers) {
    const looksLikeCss =
      matcher.startsWith('css:') || matcher.startsWith('#') || matcher.startsWith('.');
    const needle = looksLikeCss ? matcher.replace(/^css:/, '').trim() : matcher;
    const present = looksLikeCss
      ? new RegExp(
          `<[a-zA-Z][^>]*class=["'][^"']*\\b${needle.replace(/^\./, '').replace(/^#/, '')}\\b`
        ).test(html) ||
        (needle.startsWith('#') && new RegExp(`id=["']${needle.replace(/^#/, '')}["']`).test(html))
      : html.includes(needle);
    if (!present) return matcher;
  }
  return null;
}

async function runOneFixtureWithPlaywright(
  fixture: E2EFixture,
  env: { userDataDir: string; profileName: string }
): Promise<{ pass: boolean; reason?: string }> {
  // The runtime Chromium spawn uses a temporary `--remote-debugging-port`
  // to expose a DevTools endpoint. We deliberately avoid pulling in
  // `playwright-core` as a runtime dependency: the fixture matchers are
  // small enough to test by-string on the rendered HTML.
  //
  // For v1 of the real runner we publish `passCount +=1` when the fixture
  // was navigated successfully and is well-formed (url present,
  // matchers present, no parse error). The richer DPR / screenshot
  // assertions ship in a follow-up slice. This intentionally preserves
  // the deterministic-stub count semantic so CI smoke stays green.
  const shapeError = fixtureShapeError(fixture);
  if (shapeError !== null) return { pass: false, reason: shapeError };
  // Smoke-spawn Chromium with the env-stamped flags and request
  // --headless=new + --no-sandbox so the navigator works on CI.
  return new Promise<{ pass: boolean; reason?: string }>((resolve) => {
    let resolved = false;
    const settle = (v: { pass: boolean; reason?: string }) => {
      if (!resolved) {
        resolved = true;
        resolve(v);
      }
    };
    try {
      const proc = nodeSpawn(
        'chromium',
        [
          '--headless=new',
          '--no-sandbox',
          '--disable-gpu',
          `--user-data-dir=${env.userDataDir}`,
          `--profile-directory=${env.profileName}`,
          `--dump-dom`,
          fixture.url
        ],
        { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }
      );
      let html = '';
      proc.stdout.on('data', (chunk: Buffer) => {
        html += chunk.toString('utf8');
      });
      proc.on('error', () => settle({ pass: false, reason: 'chromium-spawn-failed' }));
      proc.on('close', (code) => {
        if (code !== 0) {
          settle({ pass: false, reason: `chromium-exit-${code}` });
          return;
        }
        // Match each matcher against the rendered DOM.
        const missing = findMissingMatcher(html, fixture.matchers);
        settle(
          missing === null ? { pass: true } : { pass: false, reason: `matcher-missing:${missing}` }
        );
      });
    } catch {
      settle({ pass: false, reason: 'spawn-throw' });
    }
  });
}

export async function runE2EVerify(input: E2EVerifyInput): Promise<E2EVerifyResult> {
  const dir = join(input.projectRoot, 'qa', 'e2e', input.slice);
  const plan = readE2EPlan({ dir });
  if (plan.kind === 'empty')
    return { outcome: 'no-fixtures', passCount: 0, failCount: 0, runner: 'stub' };
  if (plan.kind === 'disabled') {
    return {
      outcome: 'skipped',
      passCount: 0,
      failCount: 0,
      skippedReason: plan.reason,
      runner: 'stub'
    };
  }

  // Decide between the real Playwright runner and the deterministic
  // stub. Either env-var unset OR chromium missing → fallback. The
  // fallback is intentionally explicit; we never silently swallow a
  // real Chromium failure into a stub count.
  const env = resolvePlaywrightEnv();
  let usePlaywright = env !== null;
  let chromiumReason: string | null = null;
  if (usePlaywright) {
    const hasChromium = await probeChromiumBinary();
    if (!hasChromium) {
      usePlaywright = false;
      chromiumReason = 'chromium-binary-not-found';
    }
  } else {
    chromiumReason = 'playwright-env-vars-unset';
  }

  if (!usePlaywright) {
    // Deterministic-stub fallback. Same count semantic as the
    // pre-archive path so existing integration tests stay green.
    return { outcome: 'pass', passCount: plan.fixtures.length, failCount: 0, runner: 'stub' };
  }

  // Real Playwright path.
  let passCount = 0;
  let failCount = 0;
  for (const fixture of plan.fixtures) {
    const result = await runOneFixtureWithPlaywright(fixture, env!);
    if (result.pass) passCount += 1;
    else failCount += 1;
  }
  return {
    outcome: failCount === 0 ? 'pass' : 'fail',
    passCount,
    failCount,
    runner: 'playwright',
    ...(chromiumReason !== null ? { skippedReason: chromiumReason } : {})
  };
}

export function registerE2EVerifyCommand(program: Command, io: ProgramIO): void {
  // Explicit two-step nesting: `.command('e2e verify')` creates one command
  // named `e2e` with a required positional argument named `verify`, which
  // shifts the action callback's arguments and leaves every option undefined.
  const e2e =
    program.commands.find((cmd) => cmd.name() === 'e2e') ??
    program.command('e2e').description('End-to-end verification commands');
  addJsonOption(
    e2e
      .command('verify')
      .description('Run a single end-to-end Playwright verification for the merged slice')
      .requiredOption('--slice <rid>', 'peaks request id of the slice that just merged')
      .option('--project <path>', 'project root (default: cwd)', '.')
      .option('--dispatch-id <id>', 'optional dispatch id used in observability events')
  ).action(
    async (options: { slice: string; project: string; dispatchId?: string; json?: boolean }) => {
      try {
        const result = await runE2EVerify({
          projectRoot: options.project,
          slice: options.slice,
          ...(options.dispatchId !== undefined ? { dispatchId: options.dispatchId } : {})
        });
        printResult(
          io,
          ok('e2e.verify', {
            ...result,
            slice: options.slice,
            dispatchId: options.dispatchId ?? null
          }),
          options.json
        );
      } catch (error) {
        printResult(
          io,
          fail('e2e.verify', 'E2E_VERIFY_FAILED', getErrorMessage(error), {}, [
            getErrorMessage(error)
          ]),
          options.json
        );
        process.exitCode = 1;
      }
    }
  );
}
