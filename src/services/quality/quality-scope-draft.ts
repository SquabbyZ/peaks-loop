/**
 * Read-only release-scope draft generation.
 *
 * The draft is generated from declared sources (requirement records, bug
 * records, the base/head build manifests and `git diff`) and is never frozen
 * here. A person confirms it before `freezeScope` runs.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

import { normalizePath } from '../../shared/path-utils.js';
import { hashValue, sha256Hex } from './quality-canonical.js';
import { projectPath } from './quality-config.js';
import { loadBuildManifest } from './quality-manifest.js';
import { classifyReleaseScope } from './quality-scope-classify.js';
import { computeScopeHash } from './quality-scope-hash.js';
import { asBugTickets, asRequirementTickets, loadTickets } from './quality-tickets.js';
import {
  QualityInputError,
  QUALITY_SCHEMA_VERSION,
  type QualityConfig,
  type ReleaseScope,
  type SourceProvenance
} from './quality-types.js';

export type DraftScopeOptions = {
  readonly projectRoot: string;
  readonly config: QualityConfig;
  readonly releaseId: string;
  readonly now?: Date;
};

function gitChangedFiles(projectRoot: string, base: string, head: string): string[] {
  try {
    const output = execFileSync(
      'git',
      ['-C', projectRoot, 'diff', '--name-only', `${base}...${head}`],
      {
        encoding: 'utf8',
        windowsHide: true
      }
    );
    return output
      .split(/\r?\n/)
      .map((line) => normalizePath(line.trim()))
      .filter((line) => line.length > 0);
  } catch (error) {
    throw new QualityInputError(
      'QUALITY_GIT_DIFF_UNAVAILABLE',
      `git diff ${base}...${head} failed: ${(error as Error).message}`
    );
  }
}

function provenanceEntry(
  source: string,
  kind: string,
  relativePath: string,
  file: string
): SourceProvenance {
  return { source, kind, path: relativePath, hash: sha256Hex(readFileSync(file, 'utf8')) };
}

type DraftPaths = {
  readonly base: string;
  readonly head: string;
  readonly requirements: string;
  readonly bugs: string;
};

type DraftInputs = {
  readonly base: ReturnType<typeof loadBuildManifest>;
  readonly head: ReturnType<typeof loadBuildManifest>;
  readonly changedFiles: readonly string[];
  readonly requirements: ReturnType<typeof asRequirementTickets>;
  readonly bugs: ReturnType<typeof asBugTickets>;
};

function draftPaths(config: QualityConfig): DraftPaths {
  if (
    config.baseManifestPath === null ||
    config.requirementsPath === null ||
    config.bugsPath === null
  ) {
    throw new QualityInputError(
      'QUALITY_SCOPE_SOURCE_UNAVAILABLE',
      'config must declare baseManifestPath, requirementsPath and bugsPath'
    );
  }
  return {
    base: config.baseManifestPath,
    head: config.buildManifestPath,
    requirements: config.requirementsPath,
    bugs: config.bugsPath
  };
}

function loadDraftInputs(
  projectRoot: string,
  config: QualityConfig,
  paths: DraftPaths,
  now: Date
): DraftInputs {
  const base = loadBuildManifest(projectRoot, paths.base, 'base');
  const head = loadBuildManifest(projectRoot, paths.head, 'head');
  return {
    base,
    head,
    changedFiles: gitChangedFiles(projectRoot, base.commit, head.commit),
    requirements: asRequirementTickets(
      loadTickets({
        projectRoot,
        relativePath: paths.requirements,
        kind: 'requirement',
        maxAgeHours: config.maxTicketAgeHours,
        now
      })
    ),
    bugs: asBugTickets(
      loadTickets({
        projectRoot,
        relativePath: paths.bugs,
        kind: 'bug',
        maxAgeHours: config.maxTicketAgeHours,
        now
      })
    )
  };
}

function provenanceFor(
  projectRoot: string,
  paths: DraftPaths,
  inputs: DraftInputs
): SourceProvenance[] {
  return [
    provenanceEntry(
      'requirements',
      'ticket-source',
      paths.requirements,
      projectPath(projectRoot, paths.requirements)
    ),
    provenanceEntry('bugs', 'ticket-source', paths.bugs, projectPath(projectRoot, paths.bugs)),
    provenanceEntry(
      'base-manifest',
      'build-manifest',
      paths.base,
      projectPath(projectRoot, paths.base)
    ),
    provenanceEntry(
      'head-manifest',
      'build-manifest',
      paths.head,
      projectPath(projectRoot, paths.head)
    ),
    {
      source: 'git-diff',
      kind: 'changed-files',
      path: `${inputs.base.commit}...${inputs.head.commit}`,
      hash: hashValue(inputs.changedFiles)
    }
  ];
}

/** Generate the read-only draft. It is never frozen by this function. */
export function buildDraftScope(options: DraftScopeOptions): ReleaseScope {
  const { projectRoot, config, releaseId } = options;
  const now = options.now ?? new Date();
  const paths = draftPaths(config);
  const inputs = loadDraftInputs(projectRoot, config, paths, now);
  const classified = classifyReleaseScope({
    baseRoutes: inputs.base.routes,
    headRoutes: inputs.head.routes,
    changedFiles: inputs.changedFiles,
    requirementTickets: inputs.requirements,
    bugTickets: inputs.bugs
  });
  const draft: ReleaseScope = {
    schemaVersion: QUALITY_SCHEMA_VERSION,
    releaseId,
    baseCommit: inputs.base.commit,
    headCommit: inputs.head.commit,
    requirementTickets: inputs.requirements,
    bugTickets: inputs.bugs,
    diff: classified.diff,
    routeDecisions: classified.routeDecisions,
    sourceProvenance: provenanceFor(projectRoot, paths, inputs),
    confirmedBy: null,
    confirmedAt: null,
    frozenBy: null,
    frozenAt: null,
    scopeHash: null
  };
  return { ...draft, scopeHash: computeScopeHash(draft) };
}
