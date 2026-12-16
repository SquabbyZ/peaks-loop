/**
 * Validation, argv construction and evidence naming for the Clipy screen
 * evidence adapter (`peaks quality screen`).
 *
 * Every value is validated before it becomes one argv element; no shell string
 * is built. Recording ids and share URLs are passed as-is, search text and the
 * recheck URL are checked, and a local bundle path must stay inside the
 * project. Raw Clipy output is untrusted evidence written to a file, never
 * echoed back into the report.
 */

import { resolve } from 'node:path';

import { isInsidePath } from '../../shared/path-utils.js';
import { QualityInputError } from './quality-types.js';
import type { ClipyScreenAction, ToolRunOptions } from './quality-tool-types.js';

export const CLIPY_SCREEN_ACTIONS: readonly ClipyScreenAction[] = [
  'list',
  'search',
  'show',
  'context',
  'summary',
  'transcript',
  'moments',
  'diagnostics',
  'interactions',
  'recheck',
  'memory-search',
  'context-read'
];

const RECORDING_ACTIONS: readonly ClipyScreenAction[] = [
  'show',
  'context',
  'summary',
  'transcript',
  'moments',
  'diagnostics',
  'interactions',
  'recheck'
];

const SCREEN_KEYS = [
  'screenAction',
  'recording',
  'query',
  'url',
  'marksOnly',
  'errorsOnly',
  'consoleLogs',
  'networkOnly',
  'httpStatus',
  'interactionTypes',
  'plan',
  'noUpload',
  'limit',
  'bundlePath'
] as const satisfies readonly (keyof ToolRunOptions)[];

const ACTION_OPTIONS: Readonly<Record<ClipyScreenAction, readonly (keyof ToolRunOptions)[]>> = {
  list: ['limit'],
  search: ['query'],
  'memory-search': ['query'],
  'context-read': ['bundlePath'],
  show: ['recording'],
  context: ['recording'],
  summary: ['recording'],
  transcript: ['recording', 'marksOnly'],
  moments: ['recording'],
  diagnostics: ['recording', 'errorsOnly', 'consoleLogs', 'networkOnly', 'httpStatus'],
  interactions: ['recording', 'interactionTypes'],
  recheck: ['recording', 'url', 'plan', 'noUpload']
};

const RECORDING_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const SHARE_URL = /^https:\/\/[^\s]+$/i;
const HTTP_URL = /^https?:\/\/[^\s]+$/i;
const HTTP_STATUS = /^(?:[1-5]xx|[1-5]\d\d|failed)$/;
const INTERACTION_TYPES = /^[a-z][a-z-]*(?:,[a-z][a-z-]*)*$/;
const MAX_TEXT = 2048;
const MAX_QUERY_LENGTH = 500;
const MAX_TYPES_LENGTH = 200;
const MAX_LIST_LIMIT = 500;
const FIRST_PRINTABLE_CODE = 32;
const DELETE_CODE = 127;

function hasControlChars(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < FIRST_PRINTABLE_CODE || code === DELETE_CODE) return true;
  }
  return false;
}

function invalid(message: string): never {
  throw new QualityInputError('QUALITY_TOOL_OPTION_INVALID', message);
}

function unsupported(option: string, action: string): never {
  throw new QualityInputError(
    'QUALITY_TOOL_OPTION_UNSUPPORTED',
    `${option} is not supported by the clipy screen action ${action}`
  );
}

function missing(message: string): never {
  throw new QualityInputError('QUALITY_TOOL_OPTION_REQUIRED', message);
}

/** The requested Clipy screen action, or a named refusal. */
export function clipyAction(options: ToolRunOptions): ClipyScreenAction {
  const action = options.screenAction;
  if (action === undefined) missing('screenAction is required by the clipy wrapper');
  if (!CLIPY_SCREEN_ACTIONS.includes(action)) invalid(`unknown clipy screen action: ${action}`);
  return action;
}

function checkedRecording(action: ClipyScreenAction, value: string | undefined): string {
  if (value === undefined || value.length === 0) {
    missing(`the ${action} action needs a recording id or share URL as its subject`);
  }
  if (value.length > MAX_TEXT || hasControlChars(value)) invalid('recording is malformed');
  if (RECORDING_ID.test(value) || SHARE_URL.test(value)) return value;
  invalid('recording must be a bare recording id or an https share URL');
}

function checkedQuery(action: string, value: string | undefined): string {
  if (value === undefined || value.length === 0) {
    missing(`the ${action} action needs a search query as its subject`);
  }
  if (value.length > MAX_QUERY_LENGTH || hasControlChars(value) || value.startsWith('-')) {
    invalid('query must be 1-500 printable characters and must not start with "-"');
  }
  return value;
}

function checkedUrl(value: string | undefined): string {
  if (value === undefined || value.length === 0) missing('recheck needs --url <start-url>');
  if (value.length > MAX_TEXT || hasControlChars(value) || !HTTP_URL.test(value)) {
    invalid('--url must be an http(s) URL without spaces');
  }
  return value;
}

function checkedBundle(value: string | undefined): string {
  if (value === undefined || value.length === 0) {
    missing('context-read needs a local Clipy bundle path as its subject');
  }
  if (hasControlChars(value)) invalid('bundle path is malformed');
  return value;
}

function checkedStatus(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  if (!HTTP_STATUS.test(value)) invalid('--status must look like 5xx, 404 or failed');
  return value;
}

function checkedTypes(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  if (value.length > MAX_TYPES_LENGTH || !INTERACTION_TYPES.test(value)) {
    invalid('--types must be comma-separated lowercase event names such as click,typing');
  }
  return value;
}

function checkedLimit(value: number | undefined): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isInteger(value) || value < 1 || value > MAX_LIST_LIMIT) {
    invalid('--limit must be an integer between 1 and 500');
  }
  return value;
}

function assertActionValues(action: ClipyScreenAction, options: ToolRunOptions): void {
  if (action === 'list') {
    checkedLimit(options.limit);
    return;
  }
  if (action === 'search' || action === 'memory-search') {
    checkedQuery(action, options.query);
    return;
  }
  if (action === 'context-read') {
    checkedBundle(options.bundlePath);
    return;
  }
  if (!RECORDING_ACTIONS.includes(action)) invalid(`unknown clipy screen action: ${action}`);
  checkedRecording(action, options.recording);
  if (action === 'diagnostics') checkedStatus(options.httpStatus);
  if (action === 'interactions') checkedTypes(options.interactionTypes);
  if (action === 'recheck') checkedUrl(options.url);
}

/** Every option must belong to the requested action and carry a safe value. */
export function assertClipyScreenOptions(options: ToolRunOptions): void {
  const action = clipyAction(options);
  const allowed = new Set<string>([...ACTION_OPTIONS[action], 'screenAction']);
  for (const key of SCREEN_KEYS) {
    if (options[key] !== undefined && !allowed.has(key)) unsupported(key, action);
  }
  assertActionValues(action, options);
}

function listArgs(options: ToolRunOptions): string[] {
  const limit = checkedLimit(options.limit);
  return limit === undefined ? ['list', '--json'] : ['list', '-n', String(limit), '--json'];
}

function diagnosticsArgs(recording: string, options: ToolRunOptions): string[] {
  const args = ['diagnostics', recording];
  if (options.errorsOnly === true) args.push('--errors');
  if (options.consoleLogs === true) args.push('--console');
  if (options.networkOnly === true) args.push('--network');
  const status = checkedStatus(options.httpStatus);
  if (status !== undefined) args.push('--status', status);
  args.push('--json');
  return args;
}

function recheckArgs(recording: string, options: ToolRunOptions): string[] {
  const args = ['recheck', recording, '--url', checkedUrl(options.url)];
  if (options.plan === true) args.push('--plan');
  if (options.noUpload === true) args.push('--no-upload');
  args.push('--json');
  return args;
}

function recordingArgs(action: ClipyScreenAction, options: ToolRunOptions): string[] {
  if (action === 'recheck')
    return recheckArgs(checkedRecording(action, options.recording), options);
  const recording = checkedRecording(action, options.recording);
  if (action === 'context') return ['context', recording];
  if (action === 'diagnostics') return diagnosticsArgs(recording, options);
  if (action === 'transcript') {
    const args = ['transcript', recording];
    if (options.marksOnly === true) args.push('--marks-only');
    args.push('--json');
    return args;
  }
  if (action === 'interactions') {
    const types = checkedTypes(options.interactionTypes);
    return types === undefined
      ? ['interactions', recording, '--json']
      : ['interactions', recording, '--types', types, '--json'];
  }
  return [action, recording, '--json'];
}

/** Build the Clipy argv for the requested read action after validating it. */
export function buildClipyScreenArgs(projectRoot: string, options: ToolRunOptions): string[] {
  assertClipyScreenOptions(options);
  const action = clipyAction(options);
  if (action === 'list') return listArgs(options);
  if (action === 'search') return ['search', checkedQuery(action, options.query), '--json'];
  if (action === 'memory-search') {
    return ['memory', 'search', checkedQuery(action, options.query), '--json'];
  }
  if (action === 'context-read') {
    const bundle = resolve(projectRoot, checkedBundle(options.bundlePath));
    if (!isInsidePath(bundle, resolve(projectRoot))) {
      throw new QualityInputError(
        'QUALITY_TOOL_PATH_UNSAFE',
        'the bundle path must stay inside the project'
      );
    }
    return ['context', 'read', bundle];
  }
  return recordingArgs(action, options);
}
