import type {
  ArchetypeReport,
  ArchetypeSignal,
  IntegrationMode,
  ProjectArchetype
} from './scan-types.js';
import {
  detectBackendDirs,
  detectBackendFrameworks,
  detectMonorepoConfigs,
  detectNestedServiceEvidence,
  detectNextApiRoutes,
  detectNextServerActions,
  detectSwagger,
  GREENFIELD_MAX_SRC_FILES,
  GREENFIELD_MAX_LOCKFILE_DAYS,
  HIGH_CONFIDENCE_SIGNAL_COUNT,
  LEGACY_MIN_SRC_FILES,
  lockfileAgeDays,
  LOCKFILE_STALE_DAYS,
  readPackageJsonDeps
} from './archetype-detection.js';
import { countSrcFiles, probeProjectStack } from './archetype-stack.js';
import { detectFrontendEvidence, readRootBin } from './frontend-evidence.js';
import { buildArchetypeSignals } from './archetype-signals.js';

export type ArchetypeScanOptions = {
  projectRoot: string;
  nestedFrontend?: boolean;
};

/**
 * THE backend predicate — one answer, three callers.
 *
 * `decideArchetype`, `decideFrontendOnly` and `decideIntegrationMode` each
 * spelled the same triple out inline, so a signal added for one of them left
 * the other two reading a different project. The report then contradicted
 * itself, which is the failure `54ba0cc4` ("one answer for where frontendOnly
 * lives") was meant to end but did not. Anything that asks "does this repo
 * have a backend?" asks here.
 */
function hasBackendEvidence(detected: ArchetypeReport['detected']): boolean {
  return (
    detected.hasBackendFramework ||
    detected.hasNextApiRoutes ||
    detected.hasNextServerActions ||
    detected.backendDirsPresent.length > 0 ||
    detected.nestedServiceEvidence.length > 0
  );
}

interface ArchetypeDecision {
  archetype: ProjectArchetype;
  confidence: 'high' | 'medium' | 'low';
  signals: ArchetypeSignal[];
}

function decideArchetype(detected: ArchetypeReport['detected']): ArchetypeDecision {
  const hasBackend = hasBackendEvidence(detected);
  const signals = buildArchetypeSignals(detected, hasBackend);
  return classifyArchetype(detected, hasBackend, signals);
}

function high(archetype: ProjectArchetype, signals: ArchetypeSignal[]): ArchetypeDecision {
  return { archetype, confidence: 'high', signals };
}

function classifyArchetype(
  detected: ArchetypeReport['detected'],
  hasBackend: boolean,
  signals: ArchetypeSignal[]
): ArchetypeDecision {
  // Micro-frontend umbrella wins over monorepo/legacy: its qiankun host and
  // sibling apps are the architecture, and it has no root manifest.
  if ((detected.microFrontend ?? null) !== null) {
    return high('micro-frontend', signals);
  }

  // A published CLI is not a frontend. `bin` + no backend + no frontend
  // evidence used to fall through to `frontend-monorepo` (monorepo config) or
  // `legacy-frontend`, and `decideFrontendOnly` then called it frontend-only.
  if (detected.hasBin && !hasBackend && detected.frontendEvidence === null) {
    return high('cli', signals);
  }

  // Monorepo detection runs BEFORE the backend check: a monorepo with
  // a packages/server dir is a fullstack-monorepo, NOT legacy-fullstack.
  // backend sub-package fell through to `legacy-fullstack` because
  // `hasBackend` includes `backendDirsPresent.length > 0`, which the
  // L199 guard above couldn't handle. We now treat `hasMonorepoConfig`
  // as a top-level classifier: any monorepo with a backend sub-package
  // is `fullstack-monorepo`; without a backend it is `frontend-monorepo`.
  if (detected.hasMonorepoConfig) {
    return high(hasBackend ? 'fullstack-monorepo' : 'frontend-monorepo', signals);
  }

  const manifestSpecific = classifyManifestSpecific(detected, hasBackend, signals);
  if (manifestSpecific !== null) return manifestSpecific;

  if (!detected.hasPackageJson && !hasBackend && detected.frontendEvidence === null) {
    return { archetype: 'unknown', confidence: 'low', signals };
  }
  return classifyUnmanifested(detected, hasBackend, signals);
}

function classifyManifestSpecific(
  detected: ArchetypeReport['detected'],
  hasBackend: boolean,
  signals: ArchetypeSignal[]
): ArchetypeDecision | null {
  // A non-Node service with no root package.json and no frontend evidence is a
  // backend service, not `unknown` (the old `!hasPackageJson` early bail).
  if (hasBackend && !detected.hasPackageJson && detected.frontendEvidence === null) {
    return high('backend-service', signals);
  }
  if (hasBackend && detected.srcFileCount >= LEGACY_MIN_SRC_FILES) {
    return high('legacy-fullstack', signals);
  }
  // No root manifest, no backend, but frontend evidence (e.g. a `web/` app):
  // a legacy frontend, not a greenfield stub.
  if (!detected.hasPackageJson && !hasBackend && detected.frontendEvidence !== null) {
    return {
      archetype: 'legacy-frontend',
      confidence: legacyFrontendConfidence(detected),
      signals
    };
  }
  return null;
}

function legacyFrontendConfidence(detected: ArchetypeReport['detected']): 'high' | 'medium' {
  const strongSignal =
    detected.srcFileCount >= LEGACY_MIN_SRC_FILES ||
    (detected.lockfileAgeDays !== null && detected.lockfileAgeDays > LOCKFILE_STALE_DAYS);
  return strongSignal ? 'high' : 'medium';
}

function classifyUnmanifested(
  detected: ArchetypeReport['detected'],
  hasBackend: boolean,
  signals: ArchetypeSignal[]
): ArchetypeDecision {
  const greenfield = classifyGreenfield(detected, hasBackend, signals);
  if (greenfield !== null) return greenfield;

  const legacyFrontend = classifyLegacyFrontend(detected, hasBackend, signals);
  if (legacyFrontend !== null) return legacyFrontend;

  if (hasBackend) {
    return { archetype: 'legacy-fullstack', confidence: 'medium', signals };
  }

  return { archetype: 'unknown', confidence: 'low', signals };
}

function classifyGreenfield(
  detected: ArchetypeReport['detected'],
  hasBackend: boolean,
  signals: ArchetypeSignal[]
): ArchetypeDecision | null {
  const greenfieldSignals = [
    detected.srcFileCount < GREENFIELD_MAX_SRC_FILES,
    detected.lockfileAgeDays === null || detected.lockfileAgeDays <= GREENFIELD_MAX_LOCKFILE_DAYS,
    !detected.hasSwaggerOrProto
  ];
  const greenfieldSignalCount = greenfieldSignals.filter(Boolean).length;
  // Greenfield must show both a small src AND a fresh/missing lockfile — otherwise an empty-src legacy stub still looks like greenfield.
  if (!hasBackend && greenfieldSignals[0] === true && greenfieldSignals[1] === true) {
    return {
      archetype: 'greenfield',
      confidence: greenfieldSignalCount === HIGH_CONFIDENCE_SIGNAL_COUNT ? 'high' : 'medium',
      signals
    };
  }
  return null;
}

function classifyLegacyFrontend(
  detected: ArchetypeReport['detected'],
  hasBackend: boolean,
  signals: ArchetypeSignal[]
): ArchetypeDecision | null {
  const legacySignalCount = [
    !hasBackend,
    !detected.hasSwaggerOrProto,
    (detected.lockfileAgeDays !== null && detected.lockfileAgeDays > LOCKFILE_STALE_DAYS) ||
      detected.srcFileCount >= LEGACY_MIN_SRC_FILES
  ].filter(Boolean).length;

  if (!hasBackend && legacySignalCount >= 2) {
    return {
      archetype: 'legacy-frontend',
      confidence: legacySignalCount === HIGH_CONFIDENCE_SIGNAL_COUNT ? 'high' : 'medium',
      signals
    };
  }
  return null;
}

/** The report before the derived mode fields are attached to it. */
type ArchetypeFacts = Omit<
  ArchetypeReport,
  'frontendOnly' | 'frontendOnlyReason' | 'integrationMode' | 'integrationModeReason'
>;

function decideFrontendOnly(report: ArchetypeFacts): {
  frontendOnly: boolean;
  reason: string;
} {
  if (report.archetype === 'cli') {
    return { frontendOnly: false, reason: 'archetype=cli' };
  }
  const noBackend = !hasBackendEvidence(report.detected);
  if (noBackend && report.detected.hasSwaggerOrProto) {
    return { frontendOnly: false, reason: 'swagger-or-proto-present' };
  }
  if (!noBackend) {
    return { frontendOnly: false, reason: 'backend-detected' };
  }
  const evidence = report.detected.frontendEvidence;
  if (evidence === null) {
    return { frontendOnly: false, reason: 'no-frontend-evidence' };
  }
  return { frontendOnly: true, reason: `frontend-evidence=${evidence}` };
}

/**
 * Three frontend integration scenarios, from the signals `detected`
 * already holds. Backend presence is the SAME predicate `decideArchetype`
 * uses (`hasBackendEvidence`), because one report cannot be
 * `legacy-fullstack` and `prd-only` at once — a Next project with server
 * actions, or an express service under `apps/`, is a backend for both.
 */
function decideIntegrationMode(report: ArchetypeFacts): {
  integrationMode: IntegrationMode;
  reason: string;
} {
  if (hasBackendEvidence(report.detected)) {
    return { integrationMode: 'full-stack', reason: 'backend-detected' };
  }
  if (report.detected.hasSwaggerOrProto) {
    return { integrationMode: 'prd-plus-interface-doc', reason: 'interface-doc-present' };
  }
  return { integrationMode: 'prd-only', reason: 'no-backend-no-interface-doc' };
}

export async function scanArchetype(options: ArchetypeScanOptions): Promise<ArchetypeReport> {
  const { projectRoot, nestedFrontend: nested = true } = options;
  const stack = probeProjectStack(projectRoot);
  const { deps } = await readPackageJsonDeps(projectRoot);
  const hasPackageJson = stack.hasRootPackageJson;
  const hasBin = await readRootBin(projectRoot);
  const backendFrameworks = await detectBackendFrameworks(deps);
  const frontendEvidence = await detectFrontendEvidence(projectRoot, deps, { nested });
  const hasNext = Object.prototype.hasOwnProperty.call(deps, 'next');
  const hasNextApiRoutes = await detectNextApiRoutes(projectRoot, hasNext);
  const backendDirsPresent = await detectBackendDirs(projectRoot);
  const nestedServiceEvidence = await detectNestedServiceEvidence(projectRoot);
  const hasNextServerActions = hasNext ? await detectNextServerActions(projectRoot) : false;
  const swaggerPaths = await detectSwagger(projectRoot);
  const monorepoConfigs = await detectMonorepoConfigs(projectRoot);
  const srcFileCount = await countSrcFiles(projectRoot, stack);
  const ageDays = await lockfileAgeDays(projectRoot);

  const detected: ArchetypeReport['detected'] = {
    hasPackageJson,
    hasBackendFramework: backendFrameworks.length > 0,
    backendFrameworks,
    nestedServiceEvidence,
    hasNextServerActions,
    hasSwaggerOrProto: swaggerPaths.length > 0,
    swaggerPaths,
    hasMonorepoConfig: monorepoConfigs.length > 0,
    monorepoConfigs,
    hasNextApiRoutes,
    srcFileCount,
    backendDirsPresent,
    lockfileAgeDays: ageDays,
    hasBin,
    frontendEvidence,
    languages: stack.languages,
    frameworks: stack.frameworks,
    microFrontend: stack.microFrontend
  };

  const { archetype, confidence, signals } = decideArchetype(detected);
  const base: ArchetypeFacts = { archetype, confidence, signals, detected };
  const { frontendOnly, reason } = decideFrontendOnly(base);
  const { integrationMode, reason: integrationReason } = decideIntegrationMode(base);

  return {
    ...base,
    frontendOnly,
    frontendOnlyReason: reason,
    integrationMode,
    integrationModeReason: integrationReason
  };
}
