/**
 * Evidence naming and failure classification for the Clipy screen adapter.
 *
 * Each screen action gets its own evidence stem and raw-output file so two
 * actions against the same recording never overwrite each other. The local
 * bundle read is the only action that needs no external consent.
 */

import { basename } from 'node:path';

import { safeFileStem } from './quality-evidence.js';
import type {
  ScreenRunMeta,
  ToolAdapterId,
  ToolProcessResult,
  ToolRunOptions
} from './quality-tool-types.js';

/** True only for the local bundle read, which reaches no service and needs no consent. */
export function clipyRunIsLocal(id: ToolAdapterId, options: ToolRunOptions): boolean {
  return id === 'clipy' && options.screenAction === 'context-read';
}

function subjectText(options: ToolRunOptions): string | null {
  const action = options.screenAction;
  if (action === 'search' || action === 'memory-search') return options.query ?? null;
  if (action === 'context-read') {
    return options.bundlePath === undefined ? null : basename(options.bundlePath);
  }
  if (action === 'list' || action === undefined) return null;
  return options.recording ?? null;
}

const SUBJECT_MAX_CHARS = 80;

function safeSubject(value: string): string {
  const stem = safeFileStem(value).slice(0, SUBJECT_MAX_CHARS);
  return stem.length > 0 ? stem : 'item';
}

/** Per-run evidence stem so two screen actions never overwrite each other. */
export function clipyScreenStem(options: ToolRunOptions): string {
  const action = options.screenAction ?? 'screen';
  const subject = subjectText(options);
  return subject === null ? action : `${action}-${safeSubject(subject)}`;
}

/** Evidence document stem used by the shared tool-run writer. */
export function clipyEvidenceStem(options: ToolRunOptions): string {
  return `tool-clipy-${clipyScreenStem(options)}`;
}

/** Project-relative file names for a tool run's captured stdout and stderr. */
export function toolOutputFileNames(
  id: ToolAdapterId,
  options: ToolRunOptions
): { readonly stdout: string; readonly stderr: string } {
  if (id === 'clipy') {
    const base = `clipy/${clipyScreenStem(options)}`;
    return { stdout: `${base}.txt`, stderr: `${base}.stderr.txt` };
  }
  return { stdout: `tool-${id}-stdout.txt`, stderr: `tool-${id}-stderr.txt` };
}

/** The screen metadata stored in the Clipy evidence document. */
export function clipyScreenMeta(options: ToolRunOptions): ScreenRunMeta {
  return { action: options.screenAction ?? 'screen', subject: subjectText(options) };
}

/** A missing key or unauthenticated run gets its own stable reason code. */
export function toolFailureReasonCode(id: ToolAdapterId, result: ToolProcessResult): string {
  if (id !== 'clipy') return 'QUALITY_TOOL_RUN_FAILED';
  const text = `${result.stdout}\n${result.stderr}`;
  if (/no api key|authentication_required|not logged in|clipy_api_key/i.test(text)) {
    return 'QUALITY_SCREEN_AUTH_REQUIRED';
  }
  return 'QUALITY_TOOL_RUN_FAILED';
}
