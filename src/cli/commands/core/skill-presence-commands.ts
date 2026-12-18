// Split out of `core/skill-command.ts`:
// `skill presence` and `skill presence:set`. The envelope builders are
// separate functions so each one stays inside the 50-code-line function cap.
// `skill presence:set` lives in the sibling `skill-presence-set-command.ts`.
import type { Command } from 'commander';
import {
  getSkillPresence,
  checkStalePresence,
  type SkillPresence
} from '../../../services/skills/skill-presence-service.js';
import { refreshActivePresenceHeartbeat } from '../../../services/skills/presence-heartbeat.js';
import {
  diagnosePresence,
  resolveProjectRoot
} from '../../../services/skills/presence-lease-resolver.js';
import type { PresenceInactiveDiagnostic } from '../../../services/skills/presence-lease-selection.js';
import { findProjectRoot } from '../../../services/config/config-safety.js';
import { probePresenceAfterWindow } from '../../../services/observability/after-window-probe.js';
import { isEngaged } from '../../../services/24h-mode/driver.js';
import { read24hState, stateFileExists } from '../../../services/24h-mode/store.js';
import { ok } from 'peaks-loop-shared/result';

import { addJsonOption, printResult, type ProgramIO } from '../../cli-helpers.js';
import {
  canonicalizeProjectOption,
  generatedConfigNotice
} from './skill-generated-config-notice.js';
import { contextVerdict } from './skill-context-verdict.js';
import { registerSkillPresenceSetCommand } from './skill-presence-set-command.js';

const PRESENCE_DESCRIPTION = 'Show the currently active Peaks skill (alias: presence:get)';
const PRESENCE_CHECK_STALE_HELP =
  'slice 002 (v2.15.0): also report whether the recorded outer session id still matches the current one. Default false (back-compat).';
const PRESENCE_PROJECT_HELP = 'project root (default: cwd)';
const PRESENCE_ANCHOR_COMMAND = 'peaks skill presence:set <skill>';

type GeneratedConfig = ReturnType<typeof generatedConfigNotice>;
type ContextVerdict = ReturnType<typeof contextVerdict>;

type PresenceParts = { verdict: ContextVerdict; generatedConfig: GeneratedConfig };
type PresenceOptions = { json?: boolean; checkStale?: boolean; project?: string };

function presenceActiveData(
  presence: Record<string, unknown>,
  parts: PresenceParts
): Record<string, unknown> {
  return {
    active: true,
    ...presence,
    gate: readGateField(presence.gate),
    ...(parts.verdict.context !== null ? { context: parts.verdict.context } : {}),
    ...parts.generatedConfig.field
  };
}

/**
 * The gate cell of the status header. `null` when the active lease records
 * no gate (a lease written before the gate was persisted).
 */
function readGateField(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function presenceStaleData(
  presence: Record<string, unknown>,
  staleness: ReturnType<typeof checkStalePresence>,
  parts: PresenceParts
): Record<string, unknown> {
  return {
    active: true,
    ...presence,
    gate: readGateField(presence.gate),
    stale: staleness.stale,
    staleReason: staleness.reason,
    currentOuterSessionId: staleness.currentOuterSessionId,
    recordedOuterSessionId: staleness.recordedOuterSessionId,
    ...(parts.verdict.context !== null ? { context: parts.verdict.context } : {}),
    ...parts.generatedConfig.field
  };
}

/**
 * The anchor signal carried by an INACTIVE read. `active: false` alone leaves
 * a skill with no loop-hygiene verdict — no ratio, no action — so the
 * `anchorRequired` / `anchorCommand` pair names the one call that fixes it.
 * This is a diagnostic, not a fake active state: the context is attached only
 * when the verdict is genuinely computable, never invented.
 */
function presenceAnchorData(projectRoot: string): Record<string, unknown> {
  const verdict = contextVerdict(projectRoot);
  return {
    anchorRequired: true,
    anchorCommand: PRESENCE_ANCHOR_COMMAND,
    ...(verdict.context !== null
      ? { context: { ...verdict.context, action: 'anchor-required' } }
      : {})
  };
}

/**
 * The INACTIVE diagnostic. Without `--check-stale` the stale counts are
 * omitted — no optimistic default is allowed. With it, the caller asked "why
 * is nothing active?", so the counts are attached.
 */
function presenceInactiveData(
  generatedConfig: GeneratedConfig,
  diagnostic: PresenceInactiveDiagnostic
): Record<string, unknown> {
  return {
    active: false,
    stale: true,
    staleReason: 'no-presence',
    presenceInactive: {
      reason: diagnostic.reason,
      leaseCount: diagnostic.leaseCount,
      terminalCount: diagnostic.terminalCount,
      staleCount: diagnostic.staleCount,
      eligibleCount: diagnostic.eligibleCount
    },
    ...generatedConfig.field
  };
}

/**
 * The optional after-window readiness field, on the ACTIVE envelope only. Any
 * probe failure omits it, so the per-turn read can never fail because a
 * benchmark is unreadable or git is unavailable.
 */
function afterWindowField(projectRoot: string): Record<string, unknown> {
  try {
    const afterWindow = probePresenceAfterWindow(projectRoot);
    return afterWindow === null ? {} : { evolution: { afterWindow } };
  } catch {
    return {};
  }
}

/**
 * The shared 24h state, REPORTED on the ACTIVE envelope and never written.
 * `stateFileExists` keeps "no run yet" distinguishable from an IDLE snapshot;
 * any read failure omits the field, so the per-turn read cannot fail because
 * the state file is missing or corrupt.
 */
function session24hField(projectRoot: string, sessionId: unknown): Record<string, unknown> {
  try {
    if (typeof sessionId !== 'string' || sessionId.length === 0) return {};
    if (!stateFileExists(projectRoot, sessionId)) return {};
    const snapshot = read24hState(projectRoot, sessionId);
    return {
      session24h: {
        state: snapshot.state,
        active: isEngaged(snapshot),
        driver: snapshot.driver,
        driverSince: snapshot.driverSince
      }
    };
  } catch {
    return {};
  }
}

/**
 * Refresh the selected lease's heartbeat before serving the active read. The
 * per-turn probe is the liveness signal that keeps a live lease inside the 1h
 * window. A failed write must not fail the probe: the read falls back to the
 * stored presence as-is.
 */
function refreshPresenceBestEffort(projectOption: string | undefined): SkillPresence | null {
  try {
    return refreshActivePresenceHeartbeat(projectOption);
  } catch (err) {
    void err;
    return null;
  }
}

function runSkillPresence(options: PresenceOptions, io: ProgramIO): void {
  const projectOption = canonicalizeProjectOption(options.project);
  const verdictRoot = projectOption ?? process.cwd();
  const projectRoot = projectOption ?? findProjectRoot(process.cwd()) ?? process.cwd();
  const generatedConfig = generatedConfigNotice(projectRoot);
  const presence = refreshPresenceBestEffort(projectOption) ?? getSkillPresence(projectOption);
  if (presence === null) {
    // Inactive is a diagnostic, not an optimistic default: the anchor fields
    // always ride the envelope, and the context rides it only when computable.
    const anchor = presenceAnchorData(verdictRoot);
    const diagnostics =
      options.checkStale === true
        ? presenceInactiveData(generatedConfig, diagnosePresence(resolveProjectRoot(projectOption)))
        : { active: false, ...generatedConfig.field };
    printResult(
      io,
      ok('skill.presence', { ...diagnostics, ...anchor }, generatedConfig.warnings),
      options.json
    );
    return;
  }
  // Loop-hygiene verdict: attached to every ACTIVE read, so the
  // zero-pause contract travels with the one call every skill makes.
  const verdict = contextVerdict(verdictRoot);
  const parts = { verdict, generatedConfig };
  // `--check-stale` gives both pieces of info in one invocation; the
  // presence itself is returned UNCHANGED — it is a read-only flag.
  const data = {
    ...(options.checkStale === true
      ? presenceStaleData(
          presence,
          checkStalePresence({ projectRootOverride: projectOption }),
          parts
        )
      : presenceActiveData(presence, parts)),
    ...afterWindowField(projectRoot),
    ...session24hField(projectRoot, presence.sessionId)
  };
  printResult(
    io,
    ok('skill.presence', data, generatedConfig.warnings, verdict.nextActions),
    options.json
  );
}

export function registerSkillPresenceCommands(skill: Command, io: ProgramIO): void {
  addJsonOption(
    skill
      .command('presence')
      .description(PRESENCE_DESCRIPTION)
      .option('--check-stale', PRESENCE_CHECK_STALE_HELP)
      .option('--project <path>', PRESENCE_PROJECT_HELP)
  ).action((options: PresenceOptions) => runSkillPresence(options, io));

  registerSkillPresenceSetCommand(skill, io);
}
