import type { SopManifest } from './sop-types.js';

/**
 * Public option and result shapes for the SOP authoring substrate
 * (`initSop` / `lintSop`), split out so both the scaffold and lint modules can
 * name them without importing each other.
 */

export type SopInitOptions = {
  id: string;
  name?: string;
  apply?: boolean;
  /** When set, scaffold into the project layer (`<projectRoot>/.peaks/sops`) instead of global. */
  projectRoot?: string;
};

export type SopInitResult = {
  id: string;
  dir: string;
  manifestPath: string;
  skillPath: string;
  manifest: SopManifest;
  skillContent: string;
  applied: boolean;
};

export type SopLintSeverity = 'error' | 'warning';

export type SopLintFinding = {
  code: string;
  message: string;
  gateId?: string;
  severity: SopLintSeverity;
};

export type SopLintResult = {
  ok: boolean;
  id: string;
  manifestPath: string;
  gateCount: number;
  gateIds: string[];
  findings: SopLintFinding[];
  /**
   * Non-blocking hints surfaced alongside the lint verdict. Currently used to
   * flag gates that declared `stripMeta: true` so authors can confirm the
   * opt-in. Empty array for manifests that do not opt in to any new behavior;
   * this is a stable, machine-readable field distinct from `findings` (which
   * are errors that block lint).
   */
  warnings: string[];
};

export type SopLintOptions = {
  id: string;
  /** `command`-type gates run shell-less processes; require explicit opt-in (OQ3 security). */
  allowCommands?: boolean;
  /** When set, lint the project-layer manifest (`<projectRoot>/.peaks/sops`) instead of global. */
  projectRoot?: string;
};
