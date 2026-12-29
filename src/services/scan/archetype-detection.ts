/**
 * Archetype detection primitives.
 *
 * The backend / monorepo / swagger candidate lists, the archetype-detection
 * thresholds (PRD-002b slice 2), and the simple probes that answer them.
 * Service-manifest evidence and the Next.js server-action walk live in
 * `archetype-detection-manifests.ts`; `archetype-service.ts` keeps the decision
 * functions (`decideArchetype`, `decideFrontendOnly`, `decideIntegrationMode`)
 * and the public `scanArchetype` entry; the `frontendOnly` /
 * `frontendOnlyReason` output contract is unchanged.
 */

import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { isDirectory, pathExists } from 'peaks-loop-shared/fs';

import { BACKEND_DEP_NAMES } from './archetype-detection-manifests.js';

export {
  BACKEND_DEP_NAMES,
  CONDITIONAL_SERVICE_MANIFESTS,
  SERVICE_MANIFEST_MAX_DEPTH,
  SERVICE_ONLY_MANIFEST_FILES,
  detectNestedServiceEvidence,
  detectNextServerActions,
  readPackageJsonDeps
} from './archetype-detection-manifests.js';

export const BACKEND_DIR_CANDIDATES = [
  'server',
  'backend',
  'api',
  'apps/server',
  'apps/api',
  'packages/server',
  'packages/api'
];
export const MONOREPO_CONFIG_FILES = [
  'pnpm-workspace.yaml',
  'lerna.json',
  'turbo.json',
  'nx.json',
  'rush.json'
];

/**
 * PRD-002b slice 2 — extract archetype-detection thresholds. Names
 * describe the meaning; values are bytewise-identical to the original
 * literals (signaled in commit message).
 */
// eslint-disable-next-line no-magic-numbers -- canonical ms-per-day math (1000 * 60s * 60min * 24h)
export const MS_PER_DAY = 1000 * 60 * 60 * 24;
export const GREENFIELD_MAX_SRC_FILES = 20;
export const LEGACY_MIN_SRC_FILES = 20;
export const LOCKFILE_STALE_DAYS = 180;
export const GREENFIELD_MAX_LOCKFILE_DAYS = 30;
export const HIGH_CONFIDENCE_SIGNAL_COUNT = 3;
export const SWAGGER_CANDIDATE_PATHS = [
  'swagger.json',
  'swagger.yaml',
  'openapi.json',
  'openapi.yaml',
  'openapi.yml',
  'docs/swagger.json',
  'docs/openapi.json',
  'docs/openapi.yaml'
];

export async function detectBackendFrameworks(deps: Record<string, string>): Promise<string[]> {
  return BACKEND_DEP_NAMES.filter(
    (name) => name !== 'next' && Object.prototype.hasOwnProperty.call(deps, name)
  );
}

export async function detectNextApiRoutes(projectRoot: string, hasNext: boolean): Promise<boolean> {
  if (!hasNext) {
    return false;
  }
  const candidates = ['pages/api', 'src/pages/api', 'app/api', 'src/app/api'];
  for (const candidate of candidates) {
    if (await isDirectory(join(projectRoot, candidate))) {
      return true;
    }
  }
  return false;
}

export async function detectBackendDirs(projectRoot: string): Promise<string[]> {
  const found: string[] = [];
  for (const candidate of BACKEND_DIR_CANDIDATES) {
    if (await isDirectory(join(projectRoot, candidate))) {
      found.push(candidate);
    }
  }
  return found;
}

export async function detectSwagger(projectRoot: string): Promise<string[]> {
  const found: string[] = [];
  for (const candidate of SWAGGER_CANDIDATE_PATHS) {
    if (await pathExists(join(projectRoot, candidate))) {
      found.push(candidate);
    }
  }
  const protoDir = join(projectRoot, 'proto');
  if (await isDirectory(protoDir)) {
    found.push('proto/');
  }
  return found;
}

export async function detectMonorepoConfigs(projectRoot: string): Promise<string[]> {
  const found: string[] = [];
  for (const file of MONOREPO_CONFIG_FILES) {
    if (await pathExists(join(projectRoot, file))) {
      found.push(file);
    }
  }
  return found;
}

const LOCKFILE_CANDIDATES = [
  'pnpm-lock.yaml',
  'package-lock.json',
  'yarn.lock',
  'bun.lockb',
  'go.sum',
  'Cargo.lock',
  'poetry.lock',
  'uv.lock',
  'Pipfile.lock',
  'composer.lock',
  'Gemfile.lock'
];

export async function lockfileAgeDays(projectRoot: string): Promise<number | null> {
  for (const candidate of LOCKFILE_CANDIDATES) {
    const full = join(projectRoot, candidate);
    if (await pathExists(full)) {
      const stats = await stat(full);
      const ageMs = Date.now() - stats.mtimeMs;
      return Math.floor(ageMs / MS_PER_DAY);
    }
  }
  return null;
}
