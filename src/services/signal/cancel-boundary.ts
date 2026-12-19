/**
 * Honest boundary reporting for cancelled in-process (non-detached) records:
 * peaks-loop holds no process handle for an external IDE runtime Task, so the
 * cancel is record-layer only. Split out of cancel-handler.ts for the line cap.
 */
import { writeLogEntry } from '../log/logger.js';

export const IN_PROCESS_BOUNDARY_NOTE =
  'In-process sub-agent tasks are hosted by the external IDE runtime; peaks-loop holds no process handle and cannot terminate their execution (record, index, lease and tool-face deny only).';

export interface UnterminatedInProcess {
  readonly count: number;
  readonly paths: readonly string[];
}

export const EMPTY_UNTERMINATED_IN_PROCESS: UnterminatedInProcess = Object.freeze({
  count: 0,
  paths: Object.freeze([] as string[])
});

/** Write one info log entry describing the in-process boundary when non-empty. */
export function logUnterminatedInProcess(input: {
  readonly sessionId: string;
  readonly paths: readonly string[];
  readonly logDir?: string;
}): void {
  if (input.paths.length === 0) return;
  writeLogEntry(
    {
      ts: new Date().toISOString(),
      level: 'info',
      command: 'sub-agent.cancel',
      msg: 'in-process-task-not-terminated',
      sessionId: input.sessionId,
      data: {
        count: input.paths.length,
        paths: [...input.paths],
        boundary: IN_PROCESS_BOUNDARY_NOTE
      }
    },
    input.logDir !== undefined ? { dirOverride: input.logDir } : {}
  );
}
