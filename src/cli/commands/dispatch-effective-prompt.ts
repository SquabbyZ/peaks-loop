/**
 * Assembled effective prompt for `peaks sub-agent dispatch`: the preflight
 * blocks, the scratch block, the optional dispatch-record context block, the
 * artifact-contract block, the machine-injected Karpathy block, and the
 * machine-injected concurrency block.
 */
import { ensureArtifactContractBlock } from '../../services/artifacts/artifact-contract-block.js';
import { ensureConcurrencyDispatchBlock } from '../../services/dispatch/concurrency-dispatch-block.js';
import { ensureKarpathyBlock } from '../../services/dispatch/karpathy-block.js';
import { appendDispatchRecordBlock } from './dispatch-record-context-block.js';

export interface EffectivePromptInput {
  readonly memoryAugmentedBody: string;
  readonly isolationBlock: string;
  readonly mustLsFilesBlock: string;
  readonly scratchBlock: string;
  readonly contractBlock: string;
  readonly dispatchRecordPath?: string | undefined;
}

export function buildEffectiveDispatchPrompt(input: EffectivePromptInput): string {
  const base = `${input.memoryAugmentedBody}${input.isolationBlock}${input.mustLsFilesBlock}${input.scratchBlock}`;
  const withRecord = appendDispatchRecordBlock(base, input.dispatchRecordPath);
  return ensureConcurrencyDispatchBlock(
    ensureKarpathyBlock(ensureArtifactContractBlock(withRecord, input.contractBlock))
  );
}
