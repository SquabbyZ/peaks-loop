// Split out of `dispatch-preflight.ts` (file-size cap): every prompt-source
// resolution and its named refusals — the legacy `--prompt "@<path>"` reference
// and the F4 `--prompt-file <path>` flag. The preflight keeps the argv-order
// checks (role, missing prompt, size) and calls `resolvePromptInput` here.
import { readFileSync } from 'node:fs';

import { fail } from 'peaks-loop-shared/result';
import { printResult, type ProgramIO } from '../cli-helpers.js';
import type { DispatchOptions } from './sub-agent-shared.js';

function rejectPromptFileUnreadable(
  io: ProgramIO,
  role: string,
  prompt: string,
  asJson: boolean
): null {
  printResult(
    io,
    fail(
      'sub-agent.dispatch',
      'PROMPT_FILE_NOT_FOUND',
      `--prompt "${prompt}" is a file reference ("@<path>") but that path could not be read`,
      { role, toolCall: null, dispatchRecordPath: null } as never,
      [
        'Fix the path after "@", or pass the prompt text itself.',
        'A --prompt that does not begin with "@" is sent verbatim.'
      ]
    ),
    asJson
  );
  process.exitCode = 1;
  return null;
}

function rejectEmptyPromptFile(io: ProgramIO, role: string, prompt: string, asJson: boolean): null {
  printResult(
    io,
    fail(
      'sub-agent.dispatch',
      'MISSING_PROMPT',
      `--prompt "${prompt}" resolved to an empty file: a dispatch needs instructions`,
      { role, toolCall: null, dispatchRecordPath: null } as never,
      [
        'Write the brief into the referenced file, or pass the prompt text itself.',
        'An empty or whitespace-only file carries no brief, so the dispatch would look successful and instruct nothing.'
      ]
    ),
    asJson
  );
  process.exitCode = 1;
  return null;
}

// `--prompt "@<path>"` is a file reference, mirroring `peaks prd handoff init
// --body` (prd-commands.ts `resolveBody`). A prompt that does not begin with
// "@" is returned untouched, byte-identical. The emptiness check is repeated
// AFTER the read, and only on this branch: the pre-read check sees the token,
// never the file's contents.
function resolvePromptFileRef(
  io: ProgramIO,
  role: string,
  prompt: string,
  asJson: boolean
): { prompt: string } | null {
  if (!prompt.startsWith('@')) return { prompt };
  try {
    const content = readFileSync(prompt.slice(1), 'utf8');
    if (content.trim().length === 0) {
      return rejectEmptyPromptFile(io, role, prompt, asJson);
    }
    return { prompt: content };
  } catch {
    return rejectPromptFileUnreadable(io, role, prompt, asJson);
  }
}

function rejectPromptAndFileConflict(io: ProgramIO, role: string, asJson: boolean): null {
  printResult(
    io,
    fail(
      'sub-agent.dispatch',
      'PROMPT_AND_PROMPT_FILE_CONFLICT',
      '--prompt and --prompt-file are mutually exclusive; pass exactly one',
      { role, toolCall: null, dispatchRecordPath: null } as never,
      [
        'Pass `--prompt <text>` for an inline brief, or `--prompt-file <path>` for a file.',
        'A silent preference for either would hide a caller mistake.'
      ]
    ),
    asJson
  );
  process.exitCode = 1;
  return null;
}

function rejectPromptFileOptionUnreadable(
  io: ProgramIO,
  role: string,
  promptFile: string,
  asJson: boolean
): null {
  printResult(
    io,
    fail(
      'sub-agent.dispatch',
      'PROMPT_FILE_NOT_FOUND',
      `--prompt-file "${promptFile}" could not be read`,
      { role, toolCall: null, dispatchRecordPath: null } as never,
      [
        'Fix the path after --prompt-file, or pass the prompt text itself with --prompt.',
        'A missing prompts file is refused; an empty dispatch would look successful and instruct nothing.'
      ]
    ),
    asJson
  );
  process.exitCode = 1;
  return null;
}

function rejectEmptyPromptFileOption(
  io: ProgramIO,
  role: string,
  promptFile: string,
  asJson: boolean
): null {
  printResult(
    io,
    fail(
      'sub-agent.dispatch',
      'MISSING_PROMPT',
      `--prompt-file "${promptFile}" resolved to an empty file: a dispatch needs instructions`,
      { role, toolCall: null, dispatchRecordPath: null } as never,
      [
        'Write the brief into the referenced file, or pass the prompt text itself with --prompt.',
        'An empty or whitespace-only file carries no brief.'
      ]
    ),
    asJson
  );
  process.exitCode = 1;
  return null;
}

/** Read the `--prompt-file` content; missing/unreadable/empty are named refusals. */
function resolvePromptFileOption(
  io: ProgramIO,
  role: string,
  promptFile: string,
  asJson: boolean
): { prompt: string } | null {
  let content: string;
  try {
    content = readFileSync(promptFile, 'utf8');
  } catch {
    return rejectPromptFileOptionUnreadable(io, role, promptFile, asJson);
  }
  if (content.trim().length === 0) {
    return rejectEmptyPromptFileOption(io, role, promptFile, asJson);
  }
  return { prompt: content };
}

export type PromptInput =
  | { readonly status: 'prompt'; readonly prompt: string }
  | { readonly status: 'absent' }
  | { readonly status: 'refused' };

function promptFromFileOption(
  io: ProgramIO,
  role: string,
  options: DispatchOptions,
  asJson: boolean
): PromptInput | null {
  const promptFile = options.promptFile?.trim();
  if (promptFile === undefined || promptFile === '') return null;
  const fromFile = resolvePromptFileOption(io, role, promptFile, asJson);
  if (fromFile === null) return { status: 'refused' };
  options.prompt = fromFile.prompt;
  return { status: 'prompt', prompt: fromFile.prompt };
}

/**
 * Resolve the prompt source. `--prompt-file` (F4) reads a multi-line or large
 * brief from disk; the file content is the literal prompt and is NOT re-read as
 * an `@<path>` reference, because a brief whose first character happens to be
 * `@` is still the brief. `--prompt` and `--prompt-file` are mutually exclusive.
 */
export function resolvePromptInput(
  io: ProgramIO,
  role: string,
  options: DispatchOptions,
  asJson: boolean
): PromptInput {
  const hasInline = typeof options.prompt === 'string' && options.prompt.length > 0;
  const promptFile = options.promptFile?.trim();
  if (hasInline && promptFile !== undefined && promptFile !== '') {
    rejectPromptAndFileConflict(io, role, asJson);
    return { status: 'refused' };
  }
  const fromFile = promptFromFileOption(io, role, options, asJson);
  if (fromFile !== null) return fromFile;
  if (!hasInline) return { status: 'absent' };
  const fileRef = resolvePromptFileRef(io, role, options.prompt ?? '', asJson);
  if (fileRef === null) return { status: 'refused' };
  return { status: 'prompt', prompt: fileRef.prompt };
}
