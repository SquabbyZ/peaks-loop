// src/services/scan/orphan-types.ts
//
// The shapes the orphan scan reads and reports. Detects four kinds of orphans
// that RD/QA should clean up before merge: an export with no in-repo importer,
// an import whose source no longer exports the symbol, a CLI subcommand that
// is declared but never wired, and a tech-doc endpoint the codebase lacks.

export type OrphanScope = 'working-tree' | 'git-diff' | 'all';

export type OrphanScanOptions = {
  projectRoot: string;
  /** Limit the walk to changed files only (default: working-tree). */
  scope?: OrphanScope;
  /** Strict mode: report exportOrphans even outside the working tree. */
  strict?: boolean;
  /**
   * Git ref to diff against (default: HEAD). When supplied,
   * `git diff --name-status <baseRef>` is used instead of the implicit
   * `git diff --name-status HEAD`. Useful for branch-vs-main scans and for
   * cross-branch orphan detection.
   */
  baseRef?: string;
};

export type ExportOrphan = {
  name: string;
  kind: 'function' | 'class' | 'const' | 'interface' | 'type' | 'enum';
  sourceFile: string;
  line: number;
};

export type ImportOrphan = {
  importedFrom: string;
  symbol: string;
  importer: string;
  line: number;
};

export type CliSubcommandOrphan = {
  name: string;
  sourceFile: string;
  reason: string;
};

export type DocEndpointOrphan = {
  endpoint: string;
  declaredIn: string;
};

export type OrphanReport = {
  projectRoot: string;
  scannedAt: string;
  scope: OrphanScope;
  strict: boolean;
  counts: { export: number; import: number; cliSubcommand: number; docEndpoint: number };
  exportOrphans: ExportOrphan[];
  importOrphans: ImportOrphan[];
  cliSubcommandOrphans: CliSubcommandOrphan[];
  docEndpointOrphans: DocEndpointOrphan[];
  warnings: string[];
};

/** A declared symbol, as the text scan found it. */
export type ExportedSymbol = {
  name: string;
  kind: ExportOrphan['kind'];
  sourceFile: string;
  line: number;
};
