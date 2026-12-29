/**
 * `peaks hooks post-edit` — the PostToolUse hook handler.
 *
 * Reads the hook JSON payload from stdin (through the `PEAKS_HOOK_STDIN` test
 * seam), extracts `tool_input.file_path`, and runs the project's own Prettier
 * then ESLint on that one file. Error-severity lint findings are emitted on
 * stderr with exit code 2 (`emitPostEditFeedback`) so the host hands them back
 * to the model; every skip and clean path exits 0 with no output.
 */
import type { Command } from 'commander';
import type { ProgramIO } from '../cli-helpers.js';
import { emitPostEditFeedback } from '../../services/hooks/output.js';
import { runPostEditHook } from '../../services/hooks/post-edit-hook.js';

type PostEditCliOptions = { project?: string };

async function readHookPayload(): Promise<unknown> {
  const override = process.env.PEAKS_HOOK_STDIN;
  let raw = '';
  if (override !== undefined) {
    raw = override;
  } else if (!process.stdin.isTTY) {
    raw = await new Promise<string>((resolveStdin) => {
      let data = '';
      process.stdin.setEncoding('utf8');
      process.stdin.on('data', (chunk) => {
        data += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      });
      process.stdin.on('end', () => resolveStdin(data));
      process.stdin.on('error', () => resolveStdin(data));
    });
  }
  if (raw.trim().length === 0) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

export async function runHooksPostEdit(io: ProgramIO, options: PostEditCliOptions): Promise<void> {
  try {
    const payload = await readHookPayload();
    const projectRoot = options.project ?? process.cwd();
    const result = runPostEditHook(projectRoot, payload);
    if (result.action === 'report') {
      emitPostEditFeedback(io, result.report);
    }
  } catch (error) {
    void error;
  }
}

export function registerHooksPostEditCommand(hooks: Command, io: ProgramIO): void {
  hooks
    .command('post-edit')
    .description(
      'PostToolUse hook handler: after Edit|Write|MultiEdit, format the edited file with the ' +
        "project's own formatter and report its linter errors on stderr (exit 2). Skips silently " +
        'when the path is excluded, the project configures no tool, or postEditHook is false.'
    )
    .option('--project <path>', 'project root path (defaults to the current directory)')
    .action((options: PostEditCliOptions) => runHooksPostEdit(io, options));
}
