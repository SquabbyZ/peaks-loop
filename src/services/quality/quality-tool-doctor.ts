/**
 * `peaks quality doctor`: READY or NOT-RUN, one row per tool.
 *
 * A required tool that is absent makes the doctor NOT-RUN; an optional tool or
 * an external recipe never does. The doctor only reports and prints a
 * remediation — it never installs.
 */

import { CONSENT, QUALITY_TOOL_DEFINITIONS } from './quality-tool-registry.js';
import { defaultToolProbeDependencies, resolveToolVersion } from './quality-tool-probe.js';
import {
  QUALITY_TOOL_DOCTOR_SCHEMA,
  type QualityToolDefinition,
  type ToolDoctorReport,
  type ToolDoctorRow,
  type ToolProbeDependencies,
  type ToolProbeResult,
  type ToolRowStatus
} from './quality-tool-types.js';

function statusFor(definition: QualityToolDefinition, ready: boolean): ToolRowStatus {
  if (definition.kind === 'recipe') return 'not-run';
  if (ready) return 'ready';
  return definition.kind === 'required' ? 'blocked' : 'not-run';
}

/** An installed version that differs from the pin is a reported mismatch. */
function matchesPin(definition: QualityToolDefinition, version: string): boolean {
  return definition.installVersion === undefined || definition.installVersion === version;
}

function mismatchReason(definition: QualityToolDefinition, version: string): string {
  return `installed ${version}; pinned ${definition.installVersion ?? 'unknown'}`;
}

function remediationFor(definition: QualityToolDefinition, reason: string | null): string {
  if (definition.kind === 'recipe') return definition.remediation;
  if (reason === null) return 'available';
  return `${definition.remediation} (${reason})`;
}

/** The Lighthouse remediation, split by what is missing: the package, its pin, Chrome, or nothing. */
function lighthouseRemediation(input: {
  readonly definition: QualityToolDefinition;
  readonly packageUsable: boolean;
  readonly chrome: ToolProbeResult;
  readonly reason: string | null;
  readonly currentPlatform: NodeJS.Platform;
  readonly mismatch: boolean;
}): string {
  if (!input.packageUsable) {
    if (input.mismatch) {
      return `Lighthouse is installed but not at the pinned version (${input.reason}); ${CONSENT}: pnpm add -w -E lighthouse@${input.definition.installVersion ?? 'unknown'}`;
    }
    return remediationFor(input.definition, input.reason);
  }
  if (input.chrome.ok) return 'available';
  const hint =
    input.currentPlatform === 'darwin'
      ? 'install Chrome into /Applications (or ~/Applications), or set CHROME_PATH'
      : 'install Chrome or set CHROME_PATH';
  return `Lighthouse is installed but Chrome/Chromium was not found; ${hint} (${input.chrome.reason})`;
}

function lighthouseRow(
  definition: QualityToolDefinition,
  dependencies: ToolProbeDependencies,
  currentPlatform: NodeJS.Platform
): ToolDoctorRow {
  const lighthouse = dependencies.packageVersion('lighthouse');
  const chrome = dependencies.chromeVersion();
  const pinned = lighthouse.ok && matchesPin(definition, lighthouse.version);
  const ready = pinned && chrome.ok;
  const reason = !lighthouse.ok
    ? lighthouse.reason
    : !pinned && lighthouse.ok
      ? mismatchReason(definition, lighthouse.version)
      : chrome.ok
        ? null
        : chrome.reason;
  const version = lighthouse.ok
    ? `${lighthouse.version}${chrome.ok ? ` (Chrome ${chrome.version})` : ''}`
    : null;
  const remediation = lighthouseRemediation({
    definition,
    // `pinned` already implies the package resolved, so it is the usable flag.
    packageUsable: pinned,
    chrome,
    reason,
    currentPlatform,
    mismatch: lighthouse.ok && !pinned
  });
  return {
    id: definition.id,
    label: definition.label,
    kind: definition.kind,
    external: definition.external,
    status: statusFor(definition, ready),
    version,
    remediation
  };
}

function rowFor(
  definition: QualityToolDefinition,
  dependencies: ToolProbeDependencies,
  currentPlatform: NodeJS.Platform
): ToolDoctorRow {
  if (definition.kind === 'recipe') {
    return {
      id: definition.id,
      label: definition.label,
      kind: definition.kind,
      external: definition.external,
      status: 'not-run',
      version: null,
      remediation: definition.remediation
    };
  }
  if (definition.id === 'lighthouse') {
    return lighthouseRow(definition, dependencies, currentPlatform);
  }
  const probe = resolveToolVersion(definition, dependencies);
  const pinned = probe.ok && matchesPin(definition, probe.version);
  const reason = probe.ok
    ? pinned
      ? null
      : mismatchReason(definition, probe.version)
    : probe.reason;
  return {
    id: definition.id,
    label: definition.label,
    kind: definition.kind,
    external: definition.external,
    status: statusFor(definition, pinned),
    version: probe.ok ? probe.version : null,
    remediation: remediationFor(definition, reason)
  };
}

function summarize(rows: readonly ToolDoctorRow[]): string {
  const required = rows.filter((row) => row.kind === 'required');
  const blocked = required.filter((row) => row.status !== 'ready');
  if (blocked.length > 0) {
    const names = blocked.map((row) => row.id).join(', ');
    return `NOT-RUN: required tool(s) unavailable: ${names}`;
  }
  return `READY: ${required.length}/${required.length} required tools available`;
}

export function runToolDoctor(
  input: {
    readonly projectRoot?: string;
    readonly dependencies?: ToolProbeDependencies;
    /** Overrides the host platform so the darwin remediation is testable off-darwin. */
    readonly currentPlatform?: NodeJS.Platform;
  } = {}
): ToolDoctorReport {
  const dependencies = input.dependencies ?? defaultToolProbeDependencies(input.projectRoot);
  const currentPlatform = input.currentPlatform ?? process.platform;
  const rows = QUALITY_TOOL_DEFINITIONS.map((definition) =>
    rowFor(definition, dependencies, currentPlatform)
  );
  const requiredBlocked = rows.some((row) => row.kind === 'required' && row.status !== 'ready');
  return {
    schemaVersion: QUALITY_TOOL_DOCTOR_SCHEMA,
    status: requiredBlocked ? 'not-run' : 'ready',
    summary: summarize(rows),
    rows,
    checkedAt: dependencies.now()
  };
}

/** One human line per row: `READY|BLOCKED|OPTIONAL <id> <version?> <remediation>`. */
export function formatDoctorLine(row: ToolDoctorRow): string {
  const state =
    row.status === 'ready' ? 'READY' : row.status === 'blocked' ? 'BLOCKED' : 'OPTIONAL';
  const version = row.version === null ? '' : ` ${row.version}`;
  return `${state} ${row.id}${version} — ${row.remediation}`;
}
