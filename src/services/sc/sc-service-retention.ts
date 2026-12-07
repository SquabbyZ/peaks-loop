import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { getWorkspaceConfigForPath } from '../config/config-service.js';
import { getLocalArtifactPath } from '../artifacts/workspace-service.js';
import { SLICE_ID_PATTERN } from './sc-service-schema.js';
import { getRetentionChangeDir, isRetainedArtifactFile } from './sc-service-paths.js';
import { resolveArtifactSession } from './sc-service-session-resolver.js';
import type { ArtifactSessionSource, ResolvedArtifactSession } from './sc-service-types.js';

const RETENTION_REQUIREMENTS = [
  ['prd', 'refactor-goal.md'],
  ['rd', 'slice-spec.md'],
  ['rd', 'coverage-report.md'],
  ['rd', 'code-review-report.md'],
  ['rd', 'security-review-report.md'],
  ['rd', 'post-check-dry-run.md'],
  ['qa', 'validation-report.md'],
  ['sc', 'change-impact.json'],
  ['sc', 'retention-boundary.md'],
  ['txt', 'context-capsule.md']
] as const;

/**
 * "Modern" retention requirements for the current peaks-loop artifact naming
 * convention. The legacy `RETENTION_REQUIREMENTS` above assume older filenames
 * that predate the session resolver. When the resolver finds a session that
 * owns the slice, validate against the modern set: the files the current
 * workflow emits (per-slice requests, per-session tech-doc, per-slice test
 * cases / reports, per-session handoff). The legacy set is preserved for the
 * workspace-artifact path so existing repos on the old convention keep working.
 */
const MODERN_RETENTION_REQUIREMENTS: ReadonlyArray<string> = [
  'rd/tech-doc.md',
  'qa/test-cases/{sliceId}.md',
  'qa/test-reports/{sliceId}.md',
  'txt/handoff.md'
];

type Workspace = NonNullable<ReturnType<typeof getWorkspaceConfigForPath>>;

interface RetentionValidation {
  valid: boolean;
  missingArtifacts: string[];
  warnings: string[];
  resolvedSessionId: string | null;
  candidateSources: ArtifactSessionSource[];
}

interface RetentionContext {
  readonly sliceId: string;
  readonly effectiveSliceId: string;
  readonly resolution: ResolvedArtifactSession;
  readonly resolvedPeaksSessionDir: string | null;
}

function modernRequirementRelativePaths(sliceId: string): string[] {
  return MODERN_RETENTION_REQUIREMENTS.map((template) => template.replace('{sliceId}', sliceId));
}

function retentionResult(
  resolution: ResolvedArtifactSession,
  missingArtifacts: string[]
): RetentionValidation {
  return {
    valid: missingArtifacts.length === 0,
    missingArtifacts,
    warnings: missingArtifacts.length === 0 ? [] : ['Some required artifact files are missing'],
    resolvedSessionId: resolution.resolvedSessionId,
    candidateSources: resolution.candidateSources
  };
}

function invalidSliceIdResult(): RetentionValidation {
  return {
    valid: false,
    missingArtifacts: ['Invalid slice id'],
    warnings: [
      'Slice id must stay inside .peaks/_runtime/<session-id> and only contain letters, numbers, dots, underscores, or hyphens'
    ],
    resolvedSessionId: null,
    candidateSources: []
  };
}

function validateWithoutWorkspace(context: RetentionContext): RetentionValidation {
  const sessionDir = context.resolvedPeaksSessionDir;
  if (sessionDir === null) {
    return {
      valid: false,
      missingArtifacts: ['No workspace configured'],
      warnings: ['Cannot validate without a configured workspace'],
      resolvedSessionId: context.resolution.resolvedSessionId,
      candidateSources: context.resolution.candidateSources
    };
  }
  const missingArtifacts = modernRequirementRelativePaths(context.sliceId).filter(
    (rel) => !existsSync(join(sessionDir, rel))
  );
  return retentionResult(context.resolution, missingArtifacts);
}

function legacyPresentPredicate(
  workspace: Workspace,
  effectiveSliceId: string
): (folder: string, file: string) => boolean {
  return (folder: string, file: string): boolean => {
    const artifactWorkspacePath = getLocalArtifactPath(workspace);
    const { peaksPath, changeDir } = getRetentionChangeDir(artifactWorkspacePath, effectiveSliceId);
    const filePath = resolve(changeDir, folder, file);
    return isRetainedArtifactFile(filePath, artifactWorkspacePath, peaksPath, changeDir);
  };
}

function resolvedPresentPredicate(
  sessionDir: string | null
): (folder: string, file: string) => boolean {
  return (folder: string, file: string): boolean =>
    sessionDir !== null && existsSync(join(sessionDir, folder, file));
}

function validateWithWorkspace(
  workspace: Workspace,
  context: RetentionContext
): RetentionValidation {
  const legacyPresent = legacyPresentPredicate(workspace, context.effectiveSliceId);
  const resolvedPresent = resolvedPresentPredicate(context.resolvedPeaksSessionDir);
  const missingArtifacts = RETENTION_REQUIREMENTS.map(
    ([folder, file]) => `${folder}/${file}`
  ).filter((rel) => {
    const [folder, file] = rel.split('/') as [string, string];
    return !legacyPresent(folder, file) && !resolvedPresent(folder, file);
  });

  // If the legacy check is short but the resolver landed on a real session,
  // ALSO accept the modern set. The legacy set was designed for an older
  // workflow naming, and a freshly-minted session in the current flow will not
  // have the legacy names.
  if (missingArtifacts.length > 0 && context.resolvedPeaksSessionDir !== null) {
    const modernMissing = modernRequirementRelativePaths(context.sliceId).filter((rel) => {
      const [folder, file] = rel.split('/') as [string, string];
      return !resolvedPresent(folder, file);
    });
    if (modernMissing.length === 0) {
      return {
        valid: true,
        missingArtifacts: [],
        warnings: [],
        resolvedSessionId: context.resolution.resolvedSessionId,
        candidateSources: context.resolution.candidateSources
      };
    }
  }

  return retentionResult(context.resolution, missingArtifacts);
}

export function validateArtifactRetention(sliceId: string): {
  valid: boolean;
  missingArtifacts: string[];
  warnings: string[];
  resolvedSessionId: string | null;
  candidateSources: ArtifactSessionSource[];
} {
  const workspace = getWorkspaceConfigForPath(process.cwd());
  // Resolve from `process.cwd()` even when no workspace is configured, so the
  // session resolver can still find the slice's owning session.
  const projectRoot = workspace?.rootPath ?? process.cwd();

  if (!SLICE_ID_PATTERN.test(sliceId)) {
    return invalidSliceIdResult();
  }

  const resolution = resolveArtifactSession(projectRoot, sliceId);
  const effectiveSliceId = resolution.resolvedSessionId ?? sliceId;
  const resolvedPeaksSessionDir =
    resolution.resolvedSessionId !== null
      ? join(projectRoot, '.peaks', resolution.resolvedSessionId)
      : null;
  const context: RetentionContext = {
    sliceId,
    effectiveSliceId,
    resolution,
    resolvedPeaksSessionDir
  };

  if (!workspace) {
    return validateWithoutWorkspace(context);
  }
  return validateWithWorkspace(workspace, context);
}
