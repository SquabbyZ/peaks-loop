/**
 * Source-control / change-traceability service. The implementation lives in
 * cohesive sibling modules; this module keeps the public surface stable by
 * re-exporting every name that was importable from the pre-split file.
 */

export { SLICE_ID_PATTERN } from './sc-service-schema.js';
export type {
  ArtifactRetentionReport,
  ArtifactSessionSource,
  ChangeImpact,
  ChangeTraceabilityStatus,
  CommitBoundary,
  ResolvedArtifactSession
} from './sc-service-types.js';
export { resolveArtifactSession } from './sc-service-session-resolver.js';
export {
  createArtifactRetentionReport,
  createChangeImpact,
  getChangeTraceabilityStatus,
  recordCommitBoundary
} from './sc-service-impact.js';
export { validateArtifactRetention } from './sc-service-retention.js';

export function getScHelpText(): string[] {
  return [
    'peaks sc status                          Show change traceability status',
    'peaks sc impact --change-id <id>         Generate change impact artifact',
    'peaks sc retention --slice-id <id>        Create artifact retention report',
    'peaks sc validate --slice-id <id>         Validate artifact retention',
    'peaks sc boundary --slice-id <id>         Record retention boundary for slice',
    '',
    'Change traceability workflow integration:',
    '  1. Run peaks sc status to check current state',
    '  2. After slice completion, run peaks sc retention --slice-id <id>',
    '  3. Keep artifacts local in .peaks/_runtime/<session-id>/ by default',
    '  4. Commit or sync artifacts only after explicit authorization'
  ];
}
