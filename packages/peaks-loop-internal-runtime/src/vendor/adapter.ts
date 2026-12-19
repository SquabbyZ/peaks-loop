import type { ChildStatus } from '../types.js';

/** Optional headless-arg knobs; absent keys leave the base args unchanged. */
export interface HeadlessArgOptions {
  autoCompactMarker?: string;
  /** Canonical tool-face tokens allowed for the bounded subtask. */
  toolFace?: readonly string[];
  /** Maximum steps/turns declared by the step-budget border. */
  maxSteps?: number;
}

export interface VendorAdapter {
  readonly id: 'claude' | 'codex' | 'copilot';
  readonly binary: string;
  readonly maxPromptBytes: number;
  headlessArgs(prompt: string, opts?: HeadlessArgOptions): string[];
  parseStatusLine(stdout: string): ChildStatus | null;
  detectInstalled(): Promise<boolean>;
}
