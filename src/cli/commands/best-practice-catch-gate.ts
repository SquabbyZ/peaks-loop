/**
 * The best-practice-scan catch gate (§7).
 *
 * Split out of `best-practice-scan-command.ts` (file-size cap) so the parser's
 * contract is testable without mounting the command. The load-bearing rule:
 * NO INPUT IS NOT CONSENT. An empty or whitespace-only reply leaves the gate
 * `awaiting-user-ack`; only an explicit 接受 / accept / y / Y, or a chosen
 * 接受方案 A|B|C, accepts. Treating silence as acceptance made Step 2.5 look
 * completed when the user had said nothing at all.
 */
import type { RecommendationChoice } from '../../services/best-practice/output-formatter.js';

export type CatchGateOutcome =
  | { kind: 'accept'; choice: RecommendationChoice }
  | { kind: 'alternative'; choice: RecommendationChoice; reason?: string }
  | { kind: 'reject'; reason: string }
  | { kind: 'awaiting-user-ack' };

export function parseCatchGateReply(
  raw: string,
  recommended: RecommendationChoice
): CatchGateOutcome {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { kind: 'awaiting-user-ack' };
  }
  const altMatch = /^接受方案\s*([ABC])(?:\s+(.+))?$/u.exec(trimmed);
  if (altMatch !== null) {
    const letter = altMatch[1];
    const reason = altMatch[2];
    if (letter === 'A' || letter === 'B' || letter === 'C') {
      return reason === undefined
        ? { kind: 'alternative', choice: letter }
        : { kind: 'alternative', choice: letter, reason };
    }
  }
  const rejectMatch = /^拒绝(?:\s+(.+))?$/u.exec(trimmed);
  if (rejectMatch !== null) {
    const reason = rejectMatch[1];
    return reason === undefined
      ? { kind: 'reject', reason: 'unspecified' }
      : { kind: 'reject', reason };
  }
  if (trimmed === '接受' || trimmed === 'accept' || trimmed === 'y' || trimmed === 'Y') {
    return { kind: 'accept', choice: recommended };
  }
  // Anything else is treated as a rejection-with-reason.
  return { kind: 'reject', reason: trimmed };
}
