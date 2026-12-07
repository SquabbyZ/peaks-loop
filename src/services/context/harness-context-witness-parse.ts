// src/services/context/harness-context-witness-parse.ts
//
// Parses the statusline stdin payload into a witness record. Pure: no IO, no
// comparison. The model sibling owns the types and the percentage reader.

import type { StatusLineStdin } from '../skills/skill-statusline-service.js';
import {
  WITNESS_SCHEMA_VERSION,
  finiteNumber,
  resolvePercentage,
  sumUsageTokens,
  type HarnessContextWitness
} from './harness-context-witness-model.js';

/**
 * The witness's own ratio, when it can be computed from the payload. `null`
 * when either side of the division is missing or the window is not positive.
 */
function tokensPerWindowOf(usageTokens: number | null, windowTokens: number | null): number | null {
  if (usageTokens === null || windowTokens === null || windowTokens <= 0) return null;
  return usageTokens / windowTokens;
}

/** The payload's session id, or `null` when it is absent or empty. */
function outerSessionIdOf(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/**
 * Read the harness's context block out of a parsed statusline stdin payload.
 * Returns `null` only when there was no payload at all (a render on a TTY, or
 * a manual `peaks statusline`) — in which case there is nothing to record and
 * nothing to say. A payload that arrived but carried no usable percentage is
 * recorded, not dropped.
 */
export function parseHarnessWitness(input: {
  readonly stdin: StatusLineStdin | null;
  readonly nowMs: number;
}): HarnessContextWitness | null {
  if (input.stdin === null || input.stdin === undefined) return null;
  const block = input.stdin.context_window;
  // `null` AS WELL AS `undefined`: the key being present with no value is how a
  // JSON producer spells "there is no context block", and the harness — not
  // peaks-loop — decides this field's value. Guarding only `undefined` let
  // `null` through to `block.context_window_size` and threw straight out of the
  // statusline render.
  const noBlock = block === null || block === undefined;
  const modelWindowTokens = noBlock ? null : finiteNumber(block.context_window_size);
  const usageTokens = noBlock ? null : sumUsageTokens(block.current_usage);
  const percentage = resolvePercentage(
    block?.used_percentage,
    tokensPerWindowOf(usageTokens, modelWindowTokens)
  );
  return {
    schemaVersion: WITNESS_SCHEMA_VERSION,
    capturedAt: new Date(input.nowMs).toISOString(),
    usedPercentage: percentage.value,
    usedPercentageRaw: percentage.raw,
    usedPercentageUnit: percentage.unit,
    modelWindowTokens,
    usageTokens,
    outerSessionId: outerSessionIdOf(input.stdin.session_id)
  };
}
