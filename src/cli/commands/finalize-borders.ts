/**
 * Stop-assertion precheck for `peaks sub-agent finalize`: delegates to the
 * shared dispatch precheck so finalize, heartbeat done, and ledger cleanup use
 * one implementation. An unmet assertion records a stop-assertion trace and
 * leaves the record failed; an already-stopped record also stays failed.
 */
import { precheckStopAssertionForCompletion } from '../../services/dispatch/stop-assertion.js';

export async function finalizeBorderPrecheck(input: {
  readonly recordPath: string;
  readonly projectRoot: string;
}): Promise<{ readonly blocked: boolean }> {
  const result = await precheckStopAssertionForCompletion(input);
  return { blocked: result.blocked };
}
