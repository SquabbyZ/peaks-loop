/**
 * Bounded parallel leaf execution with cancel-on-first-non-done and an abort
 * signal context for sibling runners. Pure timers and promises; no I/O.
 */
import type { DagRunContext, SliceOutcome } from './dag-orchestrator-types.js';

export const DEFAULT_DAG_CANCEL_GRACE_MS = 1_000;

export interface RunCancelableLevelInput {
  readonly sliceIds: readonly string[];
  readonly run: (sliceId: string, context: DagRunContext) => Promise<SliceOutcome>;
  /** Per-leaf wait cap and post-abort grace; the grace defaults to 1_000ms. */
  readonly timeoutMs?: number;
}

export interface CancelableLevelResult {
  readonly outcomes: ReadonlyMap<string, SliceOutcome>;
  readonly triggeredBy: { readonly sliceId: string; readonly outcome: SliceOutcome } | null;
}

type LevelTrigger = { readonly sliceId: string; readonly outcome: SliceOutcome };

class LevelCoordinator {
  readonly outcomes = new Map<string, SliceOutcome>();
  triggeredBy: LevelTrigger | null = null;
  readonly context: DagRunContext;
  readonly done: Promise<CancelableLevelResult>;
  private readonly controller = new AbortController();
  private readonly ids: readonly string[];
  private readonly graceMs: number;
  private aborted = false;
  private remaining: number;
  private leafTimer: ReturnType<typeof setTimeout> | undefined;
  private graceTimer: ReturnType<typeof setTimeout> | undefined;
  private resolveDone: (value: CancelableLevelResult) => void = () => undefined;

  constructor(ids: readonly string[], graceMs: number) {
    this.ids = ids;
    this.graceMs = graceMs;
    this.remaining = ids.length;
    this.context = { signal: this.controller.signal };
    this.done = new Promise<CancelableLevelResult>((resolve) => {
      this.resolveDone = resolve;
    });
  }

  armTimeout(timeoutMs: number): void {
    this.leafTimer = setTimeout(() => {
      const pending = this.ids.find((id) => !this.outcomes.has(id));
      if (pending !== undefined) {
        this.abortAll({ sliceId: pending, outcome: { status: 'cancelled' } });
      }
    }, timeoutMs);
    this.leafTimer.unref?.();
  }

  settle(sliceId: string, raw: SliceOutcome): void {
    if (this.outcomes.has(sliceId)) return;
    if (this.aborted) {
      this.outcomes.set(sliceId, { status: 'cancelled' });
    } else {
      this.outcomes.set(sliceId, raw);
      if (raw.status !== 'done') this.abortAll({ sliceId, outcome: raw });
    }
    this.remaining -= 1;
    if (this.remaining === 0) this.finish();
  }

  private abortAll(trigger: LevelTrigger): void {
    if (this.aborted) return;
    this.aborted = true;
    if (this.triggeredBy === null) this.triggeredBy = trigger;
    this.controller.abort();
    this.graceTimer = setTimeout(() => {
      for (const id of this.ids) {
        if (!this.outcomes.has(id)) this.outcomes.set(id, { status: 'cancelled' });
      }
      this.finish();
    }, this.graceMs);
    this.graceTimer.unref?.();
  }

  private finish(): void {
    if (this.leafTimer !== undefined) clearTimeout(this.leafTimer);
    if (this.graceTimer !== undefined) clearTimeout(this.graceTimer);
    this.resolveDone({ outcomes: this.outcomes, triggeredBy: this.triggeredBy });
  }
}

type LeafRunner = (sliceId: string, context: DagRunContext) => Promise<SliceOutcome>;
type LeafSettler = (sliceId: string, raw: SliceOutcome) => void;

function startLeaf(
  sliceId: string,
  run: LeafRunner,
  context: DagRunContext,
  settle: LeafSettler
): void {
  let pending: Promise<SliceOutcome>;
  try {
    pending = Promise.resolve(run(sliceId, context));
  } catch (error) {
    pending = Promise.resolve({ status: 'failed', reason: (error as Error).message });
  }
  pending.then(
    (raw) => settle(sliceId, raw),
    (error: unknown) => settle(sliceId, { status: 'failed', reason: (error as Error).message })
  );
}

export async function runCancelableLevel(
  input: RunCancelableLevelInput
): Promise<CancelableLevelResult> {
  if (input.sliceIds.length === 0) return { outcomes: new Map(), triggeredBy: null };
  const coordinator = new LevelCoordinator(
    input.sliceIds,
    input.timeoutMs ?? DEFAULT_DAG_CANCEL_GRACE_MS
  );
  if (input.timeoutMs !== undefined) coordinator.armTimeout(input.timeoutMs);
  for (const sliceId of input.sliceIds) {
    startLeaf(sliceId, input.run, coordinator.context, (id, raw) => coordinator.settle(id, raw));
  }
  return coordinator.done;
}
