/**
 * Fail-closed prompt builder: reads the materialized ECC reviewer agent and
 * composes it with an OCR delegation packet.
 *
 * Never silently falls back to an empty reviewer body: missing materialized
 * agents, an unknown agent name or an empty agent file each throw a named
 * `OcrEccReviewPromptError`.
 */
import {
  hasMaterializedEccAgents,
  readMaterializedAgent,
  resolveMaterializedAgentName
} from '../ecc-materialized-readers.js';
import type { DelegatePacket } from '../ocr/ocr-18-delegate-packet.js';
import { composeOcrEccReviewPrompt, type OcrEccReviewPromptResult } from './compose.js';
import { OcrEccReviewPromptError } from './errors.js';

/** Real upstream ECC reviewer name first; legacy/forward-compat second. */
export const DEFAULT_OCR_ECC_AGENT_CANDIDATES = ['code-reviewer', 'code-review'] as const;

export interface BuildOcrEccReviewPromptInput {
  readonly packet: DelegatePacket;
  /** Explicit materialized agent name; omitted resolves the default reviewer. */
  readonly agentName?: string;
  /** Test seam mirroring `readMaterializedAgent`'s dir override. */
  readonly dirOverride?: string;
}

function resolveAgentName(input: BuildOcrEccReviewPromptInput): string {
  const explicit = input.agentName?.trim();
  if (explicit !== undefined && explicit.length > 0) return explicit;
  const resolved = resolveMaterializedAgentName(
    DEFAULT_OCR_ECC_AGENT_CANDIDATES,
    input.dirOverride
  );
  if (resolved !== null) return resolved;
  throw new OcrEccReviewPromptError(
    'ECC_AGENT_UNKNOWN',
    `no materialized ECC review agent matches ${DEFAULT_OCR_ECC_AGENT_CANDIDATES.join(' / ')}; ` +
      'run `peaks ecc install` to materialize the ECC agents'
  );
}

/** Build the OCR + ECC review prompt from a delegation packet and an ECC agent. */
export function buildOcrEccReviewPrompt(
  input: BuildOcrEccReviewPromptInput
): OcrEccReviewPromptResult {
  if (!hasMaterializedEccAgents(input.dirOverride)) {
    throw new OcrEccReviewPromptError(
      'ECC_AGENTS_NOT_MATERIALIZED',
      'ECC agents are not materialized: no ECC agent files were found; ' +
        'run `peaks ecc install` to materialize them before building the reviewer prompt'
    );
  }
  const name = resolveAgentName(input);
  const agentText = readMaterializedAgent(name, input.dirOverride);
  if (agentText === null) {
    throw new OcrEccReviewPromptError(
      'ECC_AGENT_UNKNOWN',
      `materialized ECC agent "${name}" was not found; run \`peaks ecc install\``
    );
  }
  if (agentText.trim().length === 0) {
    throw new OcrEccReviewPromptError(
      'ECC_AGENT_EMPTY',
      `materialized ECC agent "${name}" has an empty body; refusing an empty reviewer prompt`
    );
  }
  return composeOcrEccReviewPrompt({ agentText, packet: input.packet });
}
