/**
 * artillery execution for the load check: a scenario file (request chains and
 * phases/arrival rates live in it) is validated and then run; the aggregate
 * latency, RPS and error rate feed the same thresholds as the autocannon path.
 * Two real report shapes are parsed: the v2 modern aggregate
 * (counters/rates/histograms) and the legacy aggregate
 * (requestsCompleted/latency/rps/codes). Only errors and non-2xx codes count as
 * failures. The Playwright engine is never used.
 */

/* eslint-disable no-magic-numbers -- ratio rounding and a short stderr slice */

import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

export const ARTILLERY_VERSION = '2.0.34';
const PROJECT_WALK_DEPTH = 8;

/**
 * artillery is optional at install time (it pulls a Playwright browser
 * download), so a missing package is a named not-run, never a thrown crash.
 */
export class ArtilleryUnavailableError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = 'ArtilleryUnavailableError';
  }
}

export const ARTILLERY_REMEDIATION =
  `artillery ${ARTILLERY_VERSION} is an optional add-on and is not installed; ` +
  'ask the person before installing it on demand: PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 pnpm add -w -E artillery@' +
  `${ARTILLERY_VERSION} (the load check forbids the Playwright engine, so no browser download is needed; ` +
  'if a download is still blocked, a browser mirror is a valid workaround).';

export type ScenarioRun = {
  readonly samples: number;
  readonly p50: number;
  readonly p95: number;
  readonly p99: number;
  readonly rps: number;
  readonly errorRate: number;
};

export type ScenarioRunner = (input: {
  readonly file: string;
  readonly baseUrlEnv: string;
}) => Promise<ScenarioRun>;

export type ScenarioDryRunner = (file: string) => boolean;

const require = createRequire(import.meta.url);

function readVerifiedArtilleryBin(packageJsonPath: string): string | null {
  if (!existsSync(packageJsonPath)) return null;
  const binPath = join(dirname(packageJsonPath), 'bin', 'run');
  if (!existsSync(binPath)) return null;
  let validName = false;
  try {
    const parsed = JSON.parse(readFileSync(packageJsonPath, 'utf8')) as { name?: unknown };
    validName = parsed.name === 'artillery';
  } catch {
    validName = false;
  }
  return validName ? binPath : null;
}

function resolveProjectArtilleryBin(projectRoot: string): string | null {
  let current = resolve(projectRoot);
  for (let depth = 0; depth < PROJECT_WALK_DEPTH; depth += 1) {
    const candidate = join(current, 'node_modules', 'artillery', 'package.json');
    const matched = readVerifiedArtilleryBin(candidate);
    if (matched !== null) return matched;
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return null;
}

export function resolveArtilleryBin(projectRoot?: string): string | null {
  // The package's exports map does not expose bin/run, but the file is present
  // next to the resolved package.json and is what the `artillery` bin executes.
  let packageJsonPath: string | undefined;
  try {
    packageJsonPath = require.resolve('artillery/package.json');
  } catch {
    packageJsonPath = undefined;
  }
  if (packageJsonPath !== undefined) {
    return join(dirname(packageJsonPath), 'bin', 'run');
  }
  if (projectRoot !== undefined && projectRoot.length > 0) {
    return resolveProjectArtilleryBin(projectRoot);
  }
  return null;
}

/** The resolved bin, or the named error a caller maps to a not-run check. */
export function requireArtilleryBin(resolve: () => string | null = resolveArtilleryBin): string {
  const bin = resolve();
  if (bin === null) throw new ArtilleryUnavailableError(ARTILLERY_REMEDIATION);
  return bin;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function numberField(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function rounded(value: number): number {
  return Math.round(value * 10) / 10;
}

function is2xx(code: string): boolean {
  return /^2\d\d$/.test(code);
}

function sumValues(record: Record<string, unknown>): number {
  return Object.values(record).reduce<number>((sum, value) => sum + numberField(value), 0);
}

/** Modern v2 aggregate: counters, rates and histograms. */
function modernCounters(aggregate: Record<string, unknown>): {
  readonly sent: number;
  readonly failed: number;
  readonly responses: number;
} {
  const counters = asRecord(aggregate['counters']);
  let failedCodes = 0;
  let responses = 0;
  let errors = 0;
  let endpointErrors = 0;
  for (const [key, value] of Object.entries(counters)) {
    const count = numberField(value);
    const code = /^http\.codes\.(\d+)$/.exec(key);
    if (code !== null) {
      responses += count;
      if (!is2xx(code[1] ?? '')) failedCodes += count;
      continue;
    }
    if (key.startsWith('errors.')) errors += count;
    if (key.includes('.errors.')) endpointErrors += count;
  }
  // A top-level error counter is authoritative; the per-endpoint counter mirrors it.
  return {
    sent: numberField(counters['http.requests']),
    failed: failedCodes + (errors > 0 ? errors : endpointErrors),
    responses
  };
}

function modernRate(aggregate: Record<string, unknown>): number {
  const value = asRecord(aggregate['rates'])['http.request_rate'];
  return typeof value === 'number' ? value : numberField(asRecord(value)['mean']);
}

function parseModern(aggregate: Record<string, unknown>): ScenarioRun {
  const counters = modernCounters(aggregate);
  const histogram = asRecord(asRecord(aggregate['histograms'])['http.response_time']);
  const histogramCount = numberField(histogram['count']);
  const samples = histogramCount > 0 ? histogramCount : counters.responses;
  return {
    samples,
    p50: rounded(numberField(histogram['p50'])),
    p95: rounded(numberField(histogram['p95'])),
    p99: rounded(numberField(histogram['p99'])),
    rps: rounded(modernRate(aggregate)),
    errorRate:
      counters.sent === 0 ? 1 : Math.round((counters.failed / counters.sent) * 10000) / 10000
  };
}

/** Legacy aggregate (ARTILLERY_USE_LEGACY_REPORT_FORMAT=1): a flat shape. */
function legacyCodes(codes: Record<string, unknown>): number {
  let failed = 0;
  for (const [code, value] of Object.entries(codes)) {
    if (!is2xx(code)) failed += numberField(value);
  }
  return failed;
}

function parseLegacy(aggregate: Record<string, unknown>): ScenarioRun {
  const latency = asRecord(aggregate['latency']);
  const rps = asRecord(aggregate['rps']);
  const completed = numberField(aggregate['requestsCompleted']);
  const errored = sumValues(asRecord(aggregate['errors']));
  const failed = legacyCodes(asRecord(aggregate['codes'])) + errored;
  const sent = completed + errored;
  return {
    samples: completed,
    p50: rounded(numberField(latency['p50'])),
    p95: rounded(numberField(latency['p95'])),
    p99: rounded(numberField(latency['p99'])),
    rps: rounded(numberField(rps['mean'])),
    errorRate: sent === 0 ? 1 : Math.round((failed / sent) * 10000) / 10000
  };
}

/** Read artillery's `--output` report into the four fields the check judges. */
export function parseArtilleryReport(raw: unknown): ScenarioRun {
  const aggregate = asRecord(asRecord(raw)['aggregate']);
  const isLegacy = 'requestsCompleted' in aggregate || 'latency' in aggregate;
  return isLegacy ? parseLegacy(aggregate) : parseModern(aggregate);
}

/**
 * Validate a scenario without sending load. artillery 2.0.34 has no
 * `run --dry-run` flag, so the check reads the script and enforces the parts
 * the runner depends on: a config block, a target, at least one scenario, and
 * a non-Playwright engine. A malformed file is refused before any traffic.
 */
export const defaultScenarioDryRunner: ScenarioDryRunner = (file) => {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    // An unreadable script is a refusal, not a thrown error from the check.
    return false;
  }
  if (text.trim().length === 0) return false;
  if (!/^\s*config\s*:/m.test(text)) return false;
  if (!/^\s*target\s*:/m.test(text)) return false;
  if (!/^\s*scenarios\s*:/m.test(text)) return false;
  if (/^\s*engine\s*:\s*playwright\s*$/m.test(text)) return false;
  return true;
};

export const defaultScenarioRunner: ScenarioRunner = async (input) => {
  const bin = requireArtilleryBin(() => resolveArtilleryBin(dirname(input.file)));
  const env = process.env;
  if (env[input.baseUrlEnv] === undefined || env[input.baseUrlEnv]?.trim() === '') {
    throw new Error(`environment variable ${input.baseUrlEnv} is not set`);
  }
  const dir = mkdtempSync(join(tmpdir(), 'peaks-artillery-'));
  const output = join(dir, 'report.json');
  try {
    const outcome = spawnSync(process.execPath, [bin, 'run', '--output', output, input.file], {
      encoding: 'utf8',
      windowsHide: true,
      env,
      timeout: 600000
    });
    if (outcome.status !== 0) {
      throw new Error(
        `artillery exited ${String(outcome.status)}: ${(outcome.stderr ?? '').slice(0, 500)}`
      );
    }
    return parseArtilleryReport(JSON.parse(readFileSync(output, 'utf8')) as unknown);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};
