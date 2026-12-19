import type { SliceContract } from '../dispatch/contract-store.js';

export interface DispatchSpec {
  readonly sliceId: string;
  readonly role: string;
  readonly label: string | null;
  readonly prompt: string;
  /** Optional contract block to splice into the prompt. */
  readonly contractBlock: string;
}

/** Second argument handed to every leaf runner: the level's abort signal. */
export interface DagRunContext {
  readonly signal: AbortSignal;
}

/** A leaf runner: receives the spec and the level's cancel context. */
export type WaveRunner = (spec: DispatchSpec, context: DagRunContext) => Promise<SliceOutcome>;

export interface RunDagOptions {
  readonly projectRoot: string;
  readonly sessionId: string;
  /**
   * Per-leaf wait cap and post-abort cancel grace for a level. When omitted
   * there is no per-leaf cap (existing behavior) and the cancel grace defaults
   * to `DEFAULT_DAG_CANCEL_GRACE_MS` (1_000ms).
   */
  readonly timeoutMs?: number;
  /** Test seam: replace the runner (default: a no-op that returns `done`). */
  readonly runSlice?: WaveRunner;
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
