// src/services/codegraph/codegraph-service.ts
//
// The public surface of the codegraph invocation / location / context
// modules. The implementation lives in three siblings:
//
//   - `codegraph-service-invocation.ts` — subcommand allow-lists, option
//     validation, and the argv upstream receives;
//   - `codegraph-service-paths.ts` — `.codegraph/` resolution, the write
//     containment refusal, and the init-status probe;
//   - `codegraph-service-context.ts` — the codegraph-context envelope
//     renderer and writer.
//
// Every name below was exported here before the split, so importers that
// name this module keep resolving without change.

export {
  createCodegraphInvocation,
  executeCodegraphInvocation
} from './codegraph-service-invocation.js';
export type {
  CodegraphExecutionResult,
  CodegraphInvocation,
  CodegraphInvocationOptions,
  CodegraphProcessRunner
} from './codegraph-service-invocation.js';

export {
  CODEGRAPH_DB_NAME,
  CODEGRAPH_DIR_NAME,
  CODEGRAPH_INIT_CONFLICT_EXIT_CODE,
  CODEGRAPH_MARKER_NAME,
  CodegraphInitConflictError,
  assertCodegraphDirContained,
  constantCodegraphInitGuard,
  defaultCodegraphInitGuard,
  isCodegraphInitialized,
  resolveCodegraphProjectRoot,
  resolveProjectRoot,
  writeCodegraphMarker
} from './codegraph-service-paths.js';
export type {
  CodegraphInitGuard,
  CodegraphInitGuardResult,
  ResolvedCodegraphLocation
} from './codegraph-service-paths.js';

export {
  renderCodegraphAffectedContext,
  writeCodegraphAffectedContext
} from './codegraph-service-context.js';
export type {
  CodegraphAffectedRow,
  WriteCodegraphAffectedContextInput,
  WriteCodegraphAffectedContextResult
} from './codegraph-service-context.js';
