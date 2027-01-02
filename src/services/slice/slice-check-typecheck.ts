import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { SliceCheckStage } from './slice-check-types.js';
import {
  resolveLocalBinary,
  runCommandAsync,
  tailLines,
  type RunResult,
  unresolvedBinaryStage
} from './slice-check-runner.js';

const TYPECHECK_TIMEOUT_MS = 180_000;
const TYPECHECK_TAIL_LINES = 10;

/**
 * `tsconfig.build.json` is the type contract the package actually ships
 * (`src/**` only) and it is clean, so the typecheck stage GATES on it. The
 * wider `tsconfig.json` adds `tests/**`, which still carries errors this slice
 * did not cause — 142 as measured on 2026-09-10. That count is therefore a
 * baseline, not a gate: the stage fails only when it GROWS, which is the
 * question "did this slice add a type error anywhere?". Re-measure and update
 * this constant when the residue is paid down.
 */
export const TYPECHECK_PREEXISTING_BASELINE = 142;

interface TypecheckOutcome {
  readonly gate: RunResult;
  readonly wide: RunResult;
  readonly wideErrors: number;
  readonly wideLabel: string;
  readonly regressed: boolean;
  readonly hasBuildConfig: boolean;
  readonly buildConfig: string;
}

/**
 * Run the gating typecheck and the wider baseline-count typecheck. Returns
 * `null` when the project-local `tsc` entry is missing.
 */
async function measureTypecheck(projectRoot: string): Promise<TypecheckOutcome | null> {
  // Prefer the project-local tsc; it is installed by pnpm at
  // workspace-install time and avoids the npx PATH-lookup issue. That local
  // binary is the package's JS entry run through `process.execPath`, not the
  // `.bin` shim.
  const tsc = resolveLocalBinary(projectRoot, 'tsc');
  if (tsc === null) return null;

  // The gate is the build tsconfig, which covers exactly what ships. A bare
  // `tsc --noEmit` would pick up the default tsconfig.json and its 142
  // pre-existing test-side errors, leaving the stage permanently red.
  const buildConfig = 'tsconfig.build.json';
  const hasBuildConfig = existsSync(join(projectRoot, buildConfig));
  const buildArgs = [...tsc.args, '-p', hasBuildConfig ? buildConfig : 'tsconfig.json', '--noEmit'];
  // Both checks are `--noEmit` readers of the same sources, so overlap them
  // instead of paying one after the other.
  const gate = runCommandAsync(tsc.command, buildArgs, projectRoot, TYPECHECK_TIMEOUT_MS);

  // Measure the wider count so the residue is surfaced rather than hidden.
  const wide = hasBuildConfig
    ? runCommandAsync(
        tsc.command,
        [...tsc.args, '-p', 'tsconfig.json', '--noEmit'],
        projectRoot,
        TYPECHECK_TIMEOUT_MS
      )
    : gate;
  const [gateResult, wideResult] = await Promise.all([gate, wide]);
  const wideErrors = (wideResult.stdout + wideResult.stderr).match(/error TS\d+/g)?.length ?? 0;
  const wideLabel = hasBuildConfig ? 'tsconfig.json (src/** + tests/**)' : 'tsconfig.json';
  const regressed =
    hasBuildConfig && gateResult.status === 'pass' && wideErrors > TYPECHECK_PREEXISTING_BASELINE;
  return {
    gate: gateResult,
    wide: wideResult,
    wideErrors,
    wideLabel,
    regressed,
    hasBuildConfig,
    buildConfig
  };
}

function typecheckReason(outcome: TypecheckOutcome): string {
  const { gate, hasBuildConfig, buildConfig, regressed, wideErrors } = outcome;
  if (gate.status !== 'pass') {
    return `tsc -p ${hasBuildConfig ? buildConfig : 'tsconfig.json'} --noEmit exited ${gate.exitCode}`;
  }
  if (regressed) {
    return `typecheck errors grew to ${wideErrors} (pre-existing baseline ${TYPECHECK_PREEXISTING_BASELINE})`;
  }
  return '';
}

export async function runTypecheck(projectRoot: string): Promise<SliceCheckStage> {
  const start = Date.now();
  const outcome = await measureTypecheck(projectRoot);
  if (outcome === null) {
    return unresolvedBinaryStage('typecheck', 'tsc', projectRoot, Date.now() - start);
  }
  const { gate, wide, wideErrors, wideLabel, hasBuildConfig, buildConfig } = outcome;
  const reason = typecheckReason(outcome);

  return {
    name: 'typecheck',
    description: hasBuildConfig
      ? `tsc -p ${buildConfig} --noEmit (gate) + -p tsconfig.json (baseline report)`
      : `tsc --noEmit (no JS emit, type-only check)`,
    status: reason.length === 0 ? 'pass' : 'fail',
    durationMs: Date.now() - start,
    detail:
      reason.length === 0
        ? `${hasBuildConfig ? `${buildConfig} (src/**) clean; ` : ''}${wideLabel}: ${wideErrors} pre-existing error(s), baseline ${TYPECHECK_PREEXISTING_BASELINE} — reported, not hidden.`
        : `${reason}. ${tailLines(gate.status !== 'pass' ? gate.stdout + gate.stderr : wide.stdout + wide.stderr, TYPECHECK_TAIL_LINES)}`,
    data: {
      exitCode: gate.exitCode,
      wideTsconfigErrors: wideErrors,
      preExistingBaseline: hasBuildConfig ? TYPECHECK_PREEXISTING_BASELINE : null,
      ...(outcome.regressed ? { regression: wideErrors - TYPECHECK_PREEXISTING_BASELINE } : {})
    }
  };
}
