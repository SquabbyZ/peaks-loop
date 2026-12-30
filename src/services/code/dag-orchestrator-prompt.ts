import type { SliceDag } from '../dispatch/slice-dag.js';
import {
  formatContractInjection,
  writeContract,
  type SliceContract
} from '../dispatch/contract-store.js';
import { ensureConcurrencyDispatchBlock } from '../dispatch/concurrency-dispatch-block.js';
import { formatTestToolDetection } from '../dispatch/test-tool-detection.js';
import {
  DagPlanError,
  type DispatchSpec,
  type PublicSurface,
  type SliceOutcome
} from './dag-orchestrator-types.js';

/** Default runner for tests / mocks. Returns `done` with an empty surface. */
export const defaultRunner: (spec: DispatchSpec) => Promise<SliceOutcome> = async () => ({
  status: 'done',
  publicSurface: { exports: [], types: [], publicSignatures: [] }
});

export const defaultWriter =
  (projectRoot: string, sessionId: string) =>
  (sliceId: string, publicSurface: PublicSurface): SliceContract => {
    const r = writeContract(projectRoot, sessionId, {
      sliceId,
      sessionId,
      exports: publicSurface.exports,
      types: publicSurface.types,
      publicSignatures: publicSurface.publicSignatures,
      ...(publicSurface.broadcastTo !== undefined ? { broadcastTo: publicSurface.broadcastTo } : {})
    });
    return r.contract;
  };

/**
 * The MVP structured fallback prompt, moved verbatim out of
 * `buildDispatchSpec` to clear its `max-lines-per-function` arm; the
 * returned text is identical to what the inline block produced.
 */
function buildMvpFallbackPrompt(
  sliceId: string,
  node: SliceDag['nodes'][number],
  contractBlock: string
): string {
  // MVP (1.2) structured fallback prompt. Slice 1.4 will land per-domain
  // prompt templates (one per role), but for the MVP dogfood we ship a
  // single structured prompt that:
  //   1. names the slice id + role + label (so the LLM knows what to do)
  //   2. states the MVP scope explicitly (avoid confusion with full prod)
  //   3. includes the ancestor contract injection (so downstream slices
  //      see their inputs)
  //   4. states the handoff protocol (write contract, re-invoke for next level)
  const labelFragment = node.label ? ` — ${node.label}` : '';
  const ancestorFragment = contractBlock ? `\n\n${contractBlock}` : '';
  return [
    formatTestToolDetection(),
    '',
    `[slice-dag-dispatcher MVP 1.2] execute slice "${sliceId}" (role=${node.role})${labelFragment}.`,
    '',
    'Scope: this is the 2.7.0 MVP dogfood of peaks-loop DAG-aware dispatch. You are one leaf in a multi-slice plan; the orchestrator has already validated the DAG, built a topological order, and injected your upstream contracts above.',
    '',
    'Handoff protocol (REQUIRED — orchestrator depends on this):',
    '  1. Execute the slice to completion.',
    `  2. Write your public contract via \`peaks contract write --project <root> --session-id <sid> --slice-id ${sliceId} --exports <...> --types <...> --signatures <...>\`. The orchestrator will pick it up on the next dispatch run.`,
    '  3. Do NOT re-invoke `peaks sub-agent dispatch --from-dag` yourself — the parent orchestrator (peaks-code) drives level advancement.',
    '',
    `After your contract is on disk, the orchestrator will auto-advance to the next topological level (if any) by re-invoking \`peaks sub-agent dispatch --from-dag\` with the same batch-id. Your slice will appear in its ancestors via \`formatContractInjection\`.${ancestorFragment}`
  ].join('\n');
}

/**
 * Build a single dispatch spec for `sliceId` given the current contract set.
 *
 * When `node.prompt` is set on the DAG node, that wins verbatim (the
 * caller controls per-slice prompt content). Otherwise we fall back to
 * `defaultPrompt`, then to a structured MVP prompt covering: the slice's
 * role + id + label, the injected ancestor-contract block (if any), the
 * MVP scope statement, and the explicit handoff protocol the LLM-side
 * runner must follow (write contract, then re-invoke for the next
 * topological level).
 */
export function buildDispatchSpec(
  dag: SliceDag,
  sliceId: string,
  contracts: readonly SliceContract[],
  defaultPrompt?: string
): DispatchSpec {
  const node = dag.nodes.find((n) => n.id === sliceId);
  if (!node) {
    throw new DagPlanError(`unknown slice id: ${sliceId}`);
  }
  const ancestors = contracts.filter((c) => c.broadcastTo?.includes(sliceId) ?? false);
  const contractBlock = formatContractInjection(ancestors);
  if (node.prompt !== undefined) {
    return {
      sliceId,
      role: node.role,
      label: node.label ?? null,
      prompt: ensureConcurrencyDispatchBlock(`${formatTestToolDetection()}\n\n${node.prompt}`),
      contractBlock
    };
  }
  if (defaultPrompt !== undefined) {
    return {
      sliceId,
      role: node.role,
      label: node.label ?? null,
      prompt: ensureConcurrencyDispatchBlock(defaultPrompt),
      contractBlock
    };
  }
  const prompt = ensureConcurrencyDispatchBlock(
    buildMvpFallbackPrompt(sliceId, node, contractBlock)
  );
  return {
    sliceId,
    role: node.role,
    label: node.label ?? null,
    prompt,
    contractBlock
  };
}
