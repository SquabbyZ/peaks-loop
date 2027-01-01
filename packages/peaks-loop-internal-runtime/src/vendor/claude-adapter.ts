import type { HeadlessArgOptions, VendorAdapter } from './adapter.js';
import type { ChildStatus } from '../types.js';
import { detectBinaryInstalled } from './detect-binary.js';
import { parseProgressLine } from './progress-line.js';
import { claudeToolFaceArgs } from './tool-face-map.js';

const MAX_PROMPT_BYTES = 8_192; // 8 KiB

export class ClaudeAdapter implements VendorAdapter {
  readonly id = 'claude' as const;
  readonly binary = 'claude';
  readonly maxPromptBytes = MAX_PROMPT_BYTES;

  headlessArgs(prompt: string, opts?: HeadlessArgOptions): string[] {
    const injected = opts?.autoCompactMarker ? `${opts.autoCompactMarker}\n\n${prompt}` : prompt;
    const args = ['-p', injected, '--output-format', 'json', '--include-partial-messages'];
    if (opts?.toolFace !== undefined) {
      args.push(...claudeToolFaceArgs(opts.toolFace));
    }
    if (opts?.maxSteps !== undefined && Number.isSafeInteger(opts.maxSteps) && opts.maxSteps >= 1) {
      args.push('--max-turns', String(opts.maxSteps));
    }
    return args;
  }

  /** The line format is shared with the other two vendors — see `progress-line.ts`. */
  parseStatusLine(stdout: string): ChildStatus | null {
    return parseProgressLine(stdout, 'claude');
  }

  async detectInstalled(): Promise<boolean> {
    return detectBinaryInstalled(this.binary);
  }
}
