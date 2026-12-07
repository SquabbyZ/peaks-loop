/**
 * Pass builders for the multi-pass slice-topology orchestrator.
 *
 * Extracted from `multi-pass-orchestrator.ts` to keep that module under the
 * 300-line cap; pass construction, ordering, and slice ids are unchanged.
 */
import type { LlmRunner } from '../audit/audit-goal-service.js';
import type { DecomposeOptions, DependencyEdge, WorkUnit } from './slice-decompose-types.js';
import { decomposeSlices } from './slice-decompose-service.js';
import { shouldSubdivide } from './granularity-decider.js';
import type {
  InternalEdge,
  PassResult,
  SliceGranularity,
  SliceV2
} from './slice-topology-types.js';

export type Granularity = 'service' | 'file' | 'both' | 'auto';

export interface MultiPassOptions extends DecomposeOptions {
  /** Service-level vs file-level vs both. Defaults to `'both'`. */
  readonly granularity?: Granularity;
  /** Optional LLM runner; when present, cross-pass edges are computed via `merge`. */
  readonly llmRunner?: LlmRunner;
}

/**
 * Convert a v1 `WorkUnit` into a v2 `SliceV2`. The `granularity` is supplied
 * by the caller (per-pass) so it matches the pass's `PassResult.granularity`.
 * `id` and `parentSliceId` default to the workUnit's own id and null
 * (i.e. a Pass 1 slice). For Pass 2 children, the orchestrator supplies
 * `${parent.id}.${i + 1}` as the new id and the parent's id as parent.
 */
export function workUnitToSliceV2(
  wu: WorkUnit,
  granularity: SliceGranularity,
  overrides: { readonly id?: string; readonly parentSliceId?: string | null } = {}
): SliceV2 {
  return {
    id: overrides.id ?? wu.id,
    label: wu.label,
    granularity,
    files: wu.files,
    loc: wu.loc,
    parentSliceId: overrides.parentSliceId ?? null,
    semanticAnchor: `file:${wu.filePath}`
  };
}

/**
 * Keep only workUnits that touch at least one file in the parent's scope.
 * Used to scope Pass 2 results to their parent slice's file set, since the
 * 6-stage algorithm does not accept a `scopeFilter` option.
 */
export function filterWorkUnitsByScope(
  wus: readonly WorkUnit[],
  scope: readonly string[]
): WorkUnit[] {
  const scopeSet = new Set(scope);
  return wus.filter((wu) => wu.files.some((f) => scopeSet.has(f)));
}

/**
 * Map a v1 `DependencyEdge[]` (from the 6-stage algorithm's `dependencyDAG`)
 * to v2 `InternalEdge[]`. The two kinds unions are identical
 * (`'imports' | 'calls' | 'depends_on' | 'contains_flow' | 'flow_step'`), so
 * `kind` is a direct pass-through. `confidence` collapses `isSemantic`
 * (`true` → `'semantic'`, `false` → `'structural'`) to match the v2
 * `EdgeConfidence` union.
 */
export function v1EdgesToV2(v1Edges: readonly DependencyEdge[]): InternalEdge[] {
  return v1Edges.map((e) => ({
    from: e.from,
    to: e.to,
    kind: e.kind,
    weight: e.weight,
    evidence: e.evidence,
    confidence: e.isSemantic ? 'semantic' : 'structural'
  }));
}

type DecomposeSlicesResult = Awaited<ReturnType<typeof decomposeSlices>>;

export function servicePass(result: DecomposeSlicesResult): PassResult {
  return {
    passNumber: 1,
    granularity: 'service',
    slices: result.workUnits.map((wu) => workUnitToSliceV2(wu, 'service')),
    internalEdges: v1EdgesToV2(result.dependencyDAG.edges)
  };
}

export function filePass(result: DecomposeSlicesResult, parent: WorkUnit | null): PassResult {
  if (parent === null) {
    return {
      passNumber: 2,
      granularity: 'file',
      slices: result.workUnits.map((wu) => workUnitToSliceV2(wu, 'file')),
      internalEdges: v1EdgesToV2(result.dependencyDAG.edges)
    };
  }
  const filtered = filterWorkUnitsByScope(result.workUnits, parent.files);
  const slices: SliceV2[] = filtered.map((wu, i) =>
    workUnitToSliceV2(wu, 'file', {
      id: `${parent.id}.${i + 1}`,
      parentSliceId: parent.id
    })
  );
  return {
    passNumber: 2,
    granularity: 'file',
    slices,
    internalEdges: v1EdgesToV2(result.dependencyDAG.edges)
  };
}

type BuildFilePassesInput = {
  readonly rid: string;
  readonly prdMarkdown: string;
  readonly projectRoot: string;
  readonly opts: MultiPassOptions;
  readonly granularity: Granularity;
  readonly pass1WorkUnits: readonly WorkUnit[];
  readonly wantService: boolean;
};

export async function buildFilePasses(
  input: BuildFilePassesInput
): Promise<{ passes: PassResult[]; codegraph: DecomposeSlicesResult['codegraph'] | null }> {
  const { rid, prdMarkdown, projectRoot, opts, granularity, pass1WorkUnits, wantService } = input;
  if (pass1WorkUnits.length > 0) {
    // Per-parent subdivision. In 'auto' mode, only parents where
    // shouldSubdivide is not explicitly false qualify.
    const qualifyingParents =
      granularity === 'auto'
        ? pass1WorkUnits.filter((wu) => shouldSubdivide(wu).subdivide !== false)
        : pass1WorkUnits;

    const pass2Results = await Promise.all(
      qualifyingParents.map(async (parent) => {
        const result = await decomposeSlices(rid, prdMarkdown, projectRoot, opts);
        return filePass(result, parent);
      })
    );
    return { passes: pass2Results, codegraph: null };
  }
  if (!wantService) {
    // file-only mode: call decomposeSlices once on the full scope and
    // treat the result as Pass 2 (no parent subdivision).
    const result = await decomposeSlices(rid, prdMarkdown, projectRoot, opts);
    return { passes: [filePass(result, null)], codegraph: result.codegraph };
  }
  return { passes: [], codegraph: null };
}
