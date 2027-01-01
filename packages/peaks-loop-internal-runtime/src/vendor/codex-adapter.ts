import type { HeadlessArgOptions, VendorAdapter } from './adapter.js';
import type { ChildStatus } from '../types.js';
import { detectBinaryInstalled } from './detect-binary.js';
import { parseProgressLine } from './progress-line.js';
import { codexSandboxMode } from './tool-face-map.js';

const MAX_PROMPT_BYTES = 5_120; // 5 KiB

export class CodexAdapter implements VendorAdapter {
  readonly id = 'codex' as const;
  readonly binary = 'codex';
  readonly maxPromptBytes = MAX_PROMPT_BYTES;

  /**
   * Codex CLI exposes no per-tool allowlist or step-cap flag. A tool face is
   * approximated by the sandbox mode only; the declared face and step budget
   * stay enforced by peaks-loop's record lifecycle and hook refusal point.
   * `maxSteps` is intentionally not translated into an invented flag.
   */
  headlessArgs(prompt: string, opts?: HeadlessArgOptions): string[] {
    const args = ['exec', '--json', prompt];
    if (opts?.toolFace !== undefined) {
      args.push('--sandbox', codexSandboxMode(opts.toolFace));
    }
    return args;
  }

  /** The line format is shared with the other two vendors — see `progress-line.ts`. */
  parseStatusLine(stdout: string): ChildStatus | null {
    return parseProgressLine(stdout, 'codex');
  }

  async detectInstalled(): Promise<boolean> {
    return detectBinaryInstalled(this.binary);
  }
}
