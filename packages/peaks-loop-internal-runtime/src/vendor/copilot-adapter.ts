import type { HeadlessArgOptions, VendorAdapter } from './adapter.js';
import type { ChildStatus } from '../types.js';
import { detectBinaryInstalled } from './detect-binary.js';
import { parseProgressLine } from './progress-line.js';

const MAX_PROMPT_BYTES = 6_144; // 6 KiB

export class CopilotAdapter implements VendorAdapter {
  readonly id = 'copilot' as const;
  readonly binary = 'copilot';
  readonly maxPromptBytes = MAX_PROMPT_BYTES;

  /**
   * The current Copilot CLI adapter layer does not translate per-tool or
   * step-cap parameters; its args stay unchanged. The declared tool face and
   * step budget are carried by the dispatch record/envelope and enforced by
   * the peaks-loop refusal point and lifecycle, so out-of-face use is still
   * denied rather than silently allowed.
   */
  headlessArgs(prompt: string, opts?: HeadlessArgOptions): string[] {
    void opts;
    return ['-p', prompt, '--output-format', 'json'];
  }

  /** The line format is shared with the other two vendors — see `progress-line.ts`. */
  parseStatusLine(stdout: string): ChildStatus | null {
    return parseProgressLine(stdout, 'copilot');
  }

  async detectInstalled(): Promise<boolean> {
    return detectBinaryInstalled(this.binary);
  }
}
