export type ChangeImpact = {
  sessionId: string;
  sourceArtifacts: string[];
  affectedModules: string[];
  affectedFiles: string[];
  qaImpact: {
    coverageDelta: number | null;
    testCount: number;
    status: 'passed' | 'failed' | 'unknown';
  };
  riskImpact: {
    level: 'low' | 'medium' | 'high';
    factors: string[];
  };
  syncPointers: {
    artifactRepo: string | null;
    lastSync: string | null;
    localPath: string;
  };
};

export type ArtifactRetentionReport = {
  sliceId: string;
  prdArtifacts: string[];
  rdArtifacts: string[];
  qaArtifacts: string[];
  coverageArtifacts: string[];
  reviewArtifacts: string[];
  codeChanges: string[];
  retentionStatus: 'local-ready' | 'pending' | 'explicitly-committed' | 'rolled-back';
  commitHash: string | null;
  rollbackPoint: string | null;
};

export type ChangeTraceabilityStatus = {
  sessionId: string | null;
  hasArtifactRepo: boolean;
  artifactSyncStatus: 'synced' | 'pending' | 'out-of-sync' | 'unknown';
  localArtifactPath: string;
  requiredArtifacts: {
    name: string;
    path: string;
    exists: boolean;
  }[];
  nextActions: string[];
};

export type CommitBoundary = {
  sliceId: string;
  commitHash: string | null;
  timestamp: string;
  artifacts: string[];
  codeFiles: string[];
  syncState: 'synced' | 'pending' | 'failed';
  rollbackPoint: string | null;
};

/**
 * Resolution sources for `resolveArtifactSession`, in priority order.
 * - `active-skill`: the canonical sid-scoped lease projection for the bound
 *   session id. When at least one in-flight lease exists under the session dir,
 *   that session owns the slice's marker artifact.
 * - `session-json`: the workspace session binding points to a session dir that
 *   owns the slice's marker artifact.
 * - `find-fallback`: neither binding owned the artifact, but a walk under
 *   `.peaks/` located a session dir that does own it.
 */
export type ArtifactSessionSource = 'active-skill' | 'session-json' | 'find-fallback';

export type ResolvedArtifactSession = {
  resolvedSessionId: string | null;
  candidateSources: ArtifactSessionSource[];
};
