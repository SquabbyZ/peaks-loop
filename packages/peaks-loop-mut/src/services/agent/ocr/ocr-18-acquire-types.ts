/**
 * ocr-18-acquire-types — the shell/outcome shapes shared by the OCR 1.x
 * acquisition entry point, its shell resolver and its spawn runners.
 */
import type { ShellProbeRunner } from '../../../shared/shell-probe.js';

/** Which shell the acquisition runs through, in preference order. */
export type AcquireShellKind = 'bash' | 'powershell' | 'direct';

export interface AcquireShell {
  readonly kind: AcquireShellKind;
  /** Absolute path to the shell, or `null` for `direct` (nothing is spawned). */
  readonly path: string | null;
  /**
   * ALWAYS populated: which shell was chosen, and when it is not the first
   * choice, why. A caller that drops this makes the choice silent again.
   */
  readonly note: string;
}

export interface AcquireOutcome {
  readonly ok: boolean;
  /** `''` on success, else `OCR18_ACQUIRE_BUSY` | `OCR18_ACQUIRE_FAILED` | `OCR18_ACQUIRE_TIMEOUT`. */
  readonly code: string;
  readonly message: string;
  /** Which shell ran it, and whether that was the preferred one. */
  readonly shell: AcquireShell;
  readonly durationMs: number;
  /** `[ACQUIRE_NETWORK_WARNING]` whenever this call actually spawned the installer. */
  readonly warnings: readonly string[];
}

export interface ResolveAcquireShellOptions {
  /** Override `process.platform` (tests simulate a host without Git Bash). */
  readonly platform?: NodeJS.Platform;
  /** Override `process.env` (the `PEAKS_GIT_BASH` pin and `SystemRoot` live here). */
  readonly env?: NodeJS.ProcessEnv;
  /**
   * Test seam for BOTH lookups: it answers the Git Bash default paths inside
   * `probeShell` and the PowerShell path below, so one injected map can
   * simulate "Windows with no Git Bash" on a host that has it.
   */
  readonly probeFile?: (absPath: string) => boolean | Promise<boolean>;
  /** Test seam forwarded to `probeShell` for its `where bash` PATH sweep. */
  readonly runner?: ShellProbeRunner;
}

export interface AcquireOcr18Options {
  /** True when the caller prints a JSON envelope to stdout and must not be handed npm's. */
  readonly asJson?: boolean;
  /** Pre-resolved shell. Production callers omit it; tests inject one. */
  readonly shell?: AcquireShell;
}
