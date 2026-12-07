import type { SliceContract } from '../dispatch/contract-store.js';

export interface DispatchSpec {
  readonly sliceId: string;
  readonly role: string;
  readonly label: string | null;
  readonly prompt: string;
  /** Optional contract block to splice into the prompt. */
  readonly contractBlock: string;
}

export interface RunDagOptions {
  readonly projectRoot: string;
  readonly sessionId: string;
  /**
   * Reserved for slice 1.3 — when the per-IDE `awaitBatch` join barrier
   * moves into the orchestrator, this will cap how long `runDag` waits
   * for a single leaf before issuing `cancel`. Unused in 1.2 MVP
   * (per-IDE await is delegated to the LLM-side runner); declared here
   * so the public surface stays stable across the 1.2 → 1.3 transition.
   */
  readonly timeoutMs?: number;
  /** Test seam: replace the runner (default: a no-op that returns `done`). */
  readonly runSlice?: (spec: DispatchSpec) => Promise<SliceOutcome>;
  /** Test seam: replace the contract writer (default: `writeContract`). */
  readonly writeContractFn?: (sliceId: string, publicSurface: PublicSurface) => SliceContract;
  /**
   * Pre-existing contracts from upstream slices (e.g. already completed in
   * a prior `peaks sub-agent dispatch --from-dag` invocation). The
   * orchestrator splices these into downstream dispatch prompts via
   * dispatch prompt 自动注入 A 契约".
   */
  readonly existingContracts?: readonly SliceContract[];
}

export type SliceOutcome =
  | { readonly status: 'done'; readonly publicSurface: PublicSurface }
  | { readonly status: 'failed'; readonly reason: string }
  | { readonly status: 'cancelled' };

export interface PublicSurface {
  readonly exports: readonly string[];
  readonly types: readonly string[];
  readonly publicSignatures: readonly string[];
  readonly broadcastTo?: readonly string[];
}

export interface DagRunResult {
  readonly dagHash: string;
  readonly completed: readonly string[];
  readonly failed: readonly { sliceId: string; reason: string }[];
  readonly cancelled: readonly string[];
  readonly contracts: readonly SliceContract[];
}

/** Thrown when the DAG has no feasible plan (validation error). */
export class DagPlanError extends Error {
  readonly code = 'DAG_PLAN_ERROR' as const;
  constructor(message: string) {
    super(message);
    this.name = 'DagPlanError';
  }
}
