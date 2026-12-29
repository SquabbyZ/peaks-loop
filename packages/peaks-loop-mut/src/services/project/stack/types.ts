/** Shared project stack discovery types (v0.10-B consumers import these names). */

export type ProjectEcosystem =
  | 'node'
  | 'python'
  | 'rust'
  | 'go'
  | 'java'
  | 'kotlin'
  | 'csharp'
  | 'fsharp'
  | 'php'
  | 'ruby'
  | 'swift'
  | 'dart'
  | 'cpp';

export interface ProjectArea {
  /** Relative to projectRoot; '' for the root area. Forward slashes. */
  readonly path: string;
  readonly ecosystem: ProjectEcosystem;
  /** Primary language name (typescript|javascript|python|rust|go|java|kotlin|csharp|fsharp|php|ruby|swift|dart|cpp). */
  readonly language: string;
  readonly languages: readonly string[];
  /** Relative manifest paths that produced this area, e.g. ['web/package.json']. */
  readonly manifests: readonly string[];
  readonly packageManager: string | null;
  readonly frameworks: readonly string[];
}

export interface MicroFrontendInfo {
  /** Relative dir of the host/main app when identifiable (e.g. 'platform-web-main'). */
  readonly mainApp: string | null;
  /** Every direct child dir with a package.json, sorted. */
  readonly apps: readonly string[];
  /** App dirs that declare `qiankun` (package.json deps/devDeps) or contain registerMicroApps. */
  readonly qiankunApps: readonly string[];
  readonly evidence: readonly string[];
}

export interface ProjectStack {
  readonly areas: readonly ProjectArea[];
  readonly languages: readonly string[];
  /** Union of area frameworks, ordered by area order then declaration order. */
  readonly frameworks: readonly string[];
  readonly packageManagers: readonly string[];
  readonly microFrontend: MicroFrontendInfo | null;
  readonly hasRootPackageJson: boolean;
  /** Any manifest area OR any source file found in the bounded walk. */
  readonly hasSources: boolean;
  /** Source files found (bounded walk, capped at 2000). */
  readonly sourceFileCount: number;
}

export interface DiscoverProjectStackInput {
  readonly projectRoot: string;
  readonly maxDepth?: number;
}
