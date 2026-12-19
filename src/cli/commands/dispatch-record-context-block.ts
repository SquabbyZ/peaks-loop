/**
 * Machine-injected dispatch-record context block for the in-process dispatch
 * prompt. It carries the absolute record path so the receiving execution side
 * can supply `PEAKS_DISPATCH_RECORD` (or the payload field) to the hook
 * refusal point instead of running without record context.
 */
const RECORD_BLOCK_HEADING = '## Dispatch record context';

export function buildDispatchRecordBlock(recordPath: string): string {
  return [
    '',
    RECORD_BLOCK_HEADING,
    '',
    `This dispatch's record: ${recordPath}`,
    `For this dispatch's tool calls, set PEAKS_DISPATCH_RECORD=${recordPath} in the environment ` +
      `or pass dispatchRecordPath=${recordPath} in the hook payload so peaks hook handle can ` +
      `enforce this dispatch's tool face and record border violations.`,
    ''
  ].join('\n');
}

export function appendDispatchRecordBlock(prompt: string, recordPath: string | undefined): string {
  return recordPath === undefined ? prompt : `${prompt}${buildDispatchRecordBlock(recordPath)}`;
}
