/**
 * `src/services/code-review/ecc-bridge-prompt.ts`
 *
 * The output contract and dispatch prompt for the plugin-free (cache-backed)
 * ECC review sub-agent. Split out of `ecc-bridge.ts` in the size-debt batch:
 * the contract text and the composed prompt are unchanged.
 */
import { DEFAULT_NATIVE_ECC_AGENT_ID } from './ecc-bridge-types.js';

/**
 * The exact JSON shape the generic (cache-backed) sub-agent MUST return.
 * Kept as a const so the RD reference docs and the prompt builder cannot
 * drift: `isEccEnvelope` is the authoritative validator.
 */
export const ECC_OUTPUT_CONTRACT = [
  'Return ONLY a single JSON object (no prose, no markdown fence) with this exact shape:',
  '{',
  '  "passed": boolean,',
  '  "violations": [{ "kind": string, "line": number, "snippet": string, "hint": string }],',
  '  "gateAction": "pass" | "warn" | "block"',
  '}',
  '`kind` is one of: correctness, type-safety, error-handling, mutation, file-size, naming, dead-code, regression, contract-drift, other.',
  '`gateAction: "block"` requires at least one violation; `pass` requires an empty violations array.'
].join('\n');

/**
 * Compose the plugin-free dispatch prompt for sub-agent 1.
 *
 * `instructions` is the body of the materialized review agent
 * (`~/.peaks/agents/ecc/code-reviewer.md` — resolve the real name with
 * `resolveMaterializedAgentName`, never hardcode `code-review.md`);
 * `diff` is the slice diff. The
 * composed prompt is handed to a GENERIC sub-agent (no ECC plugin needed)
 * and its reply is validated with `isEccEnvelope`, then rendered by
 * `adaptEccEnvelopeToRdCodeReview` — the same bridge the native path uses.
 */
export function buildCacheBackedEccPrompt(input: {
  readonly rid: string;
  readonly instructions: string;
  readonly diff: string;
}): string {
  return [
    '# Code review (ECC cache-backed generic agent)',
    '',
    `Request: ${input.rid}`,
    '',
    `## Agent instructions (materialized from ${DEFAULT_NATIVE_ECC_AGENT_ID})`,
    '',
    input.instructions.trim(),
    '',
    '## Diff under review',
    '',
    '```diff',
    input.diff.trim(),
    '```',
    '',
    '## Required output',
    '',
    ECC_OUTPUT_CONTRACT
  ].join('\n');
}
