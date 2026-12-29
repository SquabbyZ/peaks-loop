/**
 * Archetype detection signals — the ordered signal list and its per-signal
 * builders. Split out of `archetype-service.ts` to keep that module under the
 * raw-line cap; the decision logic stays in the parent.
 */

import type { ArchetypeReport, ArchetypeSignal } from './scan-types.js';
import { GREENFIELD_MAX_SRC_FILES, LOCKFILE_STALE_DAYS } from './archetype-detection.js';
import { frontendSignals } from './frontend-evidence.js';

export function buildArchetypeSignals(
  detected: ArchetypeReport['detected'],
  hasBackend: boolean
): ArchetypeSignal[] {
  return [
    backendPresenceSignal(detected, hasBackend),
    swaggerSignal(detected),
    monorepoSignal(detected),
    microFrontendSignal(detected),
    srcSizeSignal(detected),
    lockfileAgeSignal(detected),
    ...frontendSignals(detected.hasBin, detected.frontendEvidence)
  ];
}

function backendPresenceSignal(
  detected: ArchetypeReport['detected'],
  hasBackend: boolean
): ArchetypeSignal {
  return {
    name: 'backend-presence',
    matched: hasBackend,
    detail: hasBackend
      ? [
          detected.backendFrameworks.length > 0
            ? `framework: ${detected.backendFrameworks.join(', ')}`
            : null,
          detected.hasNextApiRoutes ? 'next-api-routes' : null,
          detected.hasNextServerActions ? 'next-server-actions' : null,
          detected.backendDirsPresent.length > 0
            ? `dirs: ${detected.backendDirsPresent.join(', ')}`
            : null,
          detected.nestedServiceEvidence.length > 0
            ? `nested: ${detected.nestedServiceEvidence.join(', ')}`
            : null
        ]
          .filter(Boolean)
          .join('; ')
      : 'no backend framework, no next API routes, no backend dirs'
  };
}

function swaggerSignal(detected: ArchetypeReport['detected']): ArchetypeSignal {
  return {
    name: 'swagger-or-proto',
    matched: detected.hasSwaggerOrProto,
    detail: detected.hasSwaggerOrProto
      ? detected.swaggerPaths.join(', ')
      : 'no swagger/openapi/proto'
  };
}

function monorepoSignal(detected: ArchetypeReport['detected']): ArchetypeSignal {
  return {
    name: 'monorepo-config',
    matched: detected.hasMonorepoConfig,
    detail: detected.hasMonorepoConfig ? detected.monorepoConfigs.join(', ') : 'no monorepo config'
  };
}

function microFrontendSignal(detected: ArchetypeReport['detected']): ArchetypeSignal {
  const info = detected.microFrontend ?? null;
  if (info === null) {
    return {
      name: 'micro-frontend',
      matched: false,
      detail: 'no qiankun host or sibling app umbrella'
    };
  }
  const main = info.mainApp ?? 'unknown';
  return {
    name: 'micro-frontend',
    matched: true,
    detail: `main: ${main}; apps: ${info.apps.join(', ')}; qiankun: ${info.qiankunApps.join(', ')}`
  };
}

function srcSizeSignal(detected: ArchetypeReport['detected']): ArchetypeSignal {
  return {
    name: 'src-size',
    matched: detected.srcFileCount >= GREENFIELD_MAX_SRC_FILES,
    detail: `${detected.srcFileCount} source files in src/`
  };
}

function lockfileAgeSignal(detected: ArchetypeReport['detected']): ArchetypeSignal {
  return {
    name: 'lockfile-age',
    matched: detected.lockfileAgeDays !== null && detected.lockfileAgeDays > LOCKFILE_STALE_DAYS,
    detail: detected.lockfileAgeDays === null ? 'no lockfile' : `${detected.lockfileAgeDays} days`
  };
}
