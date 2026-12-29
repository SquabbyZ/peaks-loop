/**
 * Fail-closed prompt builder: reads the materialized ECC reviewer agents and
 * composes them with an OCR delegation packet.
 *
 * By default the reviewers are the ECC language agents matching the packet's
 * reviewed languages (plus the general fallback for unmatched languages); an
 * explicit `agentName` selects one named agent. Never silently falls back to an
 * empty reviewer body: missing materialized agents, an unknown agent name or an
 * empty agent file each throw a named `OcrEccReviewPromptError`.
 */
import { hasMaterializedEccAgents, readMaterializedAgent } from '../ecc-materialized-readers.js';
import type { DelegatePacket } from '../ocr/ocr-18-delegate-packet.js';
import {
  composeOcrEccReviewPrompt,
  composeOcrEccReviewersPrompt,
  type OcrEccReviewPromptResult
} from './compose.js';
import { OcrEccReviewPromptError } from './errors.js';
import {
  DEFAULT_OCR_ECC_AGENT_CANDIDATES,
  resolveOcrEccReviewerPlan,
  reviewedLanguages,
  type OcrEccReviewerPlanAgent
} from './language-agents.js';

export { DEFAULT_OCR_ECC_AGENT_CANDIDATES };

export interface BuildOcrEccReviewPromptInput {
  readonly packet: DelegatePacket;
  /** Explicit materialized agent name; omitted resolves the dynamic language plan. */
  readonly agentName?: string;
  /** Test seam mirroring `readMaterializedAgent`'s dir override. */
  readonly dirOverride?: string;
}

export interface BuildOcrEccReviewPromptResult extends OcrEccReviewPromptResult {
  readonly agents: readonly OcrEccReviewerPlanAgent[];
  readonly languages: readonly string[];
  readonly unmatchedLanguages: readonly string[];
}

function readAgentBody(name: string, dirOverride?: string): string {
  const agentText = readMaterializedAgent(name, dirOverride);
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
  return agentText;
}

/** Build the OCR + ECC review prompt from a delegation packet and the ECC reviewers. */
export function buildOcrEccReviewPrompt(
  input: BuildOcrEccReviewPromptInput
): BuildOcrEccReviewPromptResult {
  if (!hasMaterializedEccAgents(input.dirOverride)) {
    throw new OcrEccReviewPromptError(
      'ECC_AGENTS_NOT_MATERIALIZED',
      'ECC agents are not materialized: no ECC agent files were found; ' +
        'run `peaks ecc install` to materialize them before building the reviewer prompt'
    );
  }
  const explicit = input.agentName?.trim();
  if (explicit !== undefined && explicit.length > 0) {
    const agentText = readAgentBody(explicit, input.dirOverride);
    const composed = composeOcrEccReviewPrompt({ agentText, packet: input.packet });
    const languages = reviewedLanguages(input.packet);
    return {
      ...composed,
      agents: [{ name: explicit, languages }],
      languages,
      unmatchedLanguages: []
    };
  }
  const plan = resolveOcrEccReviewerPlan({
    packet: input.packet,
    ...(input.dirOverride !== undefined ? { dirOverride: input.dirOverride } : {})
  });
  const reviewers = plan.agents.map((agent) => ({
    name: agent.name,
    agentText: readAgentBody(agent.name, input.dirOverride),
    languages: agent.languages
  }));
  const composed = composeOcrEccReviewersPrompt({ reviewers, packet: input.packet });
  return {
    ...composed,
    agents: plan.agents,
    languages: plan.languages,
    unmatchedLanguages: plan.unmatchedLanguages
  };
}
