/**
 * On-disk paths and sentinels for the project-scan bootstrap flow.
 *
 * Shared by the detector and the writer so neither restates a directory name.
 */
import { join } from 'node:path';

export const PROJECT_SCAN_DIR = join('.peaks', 'project-scan');
export const PROJECT_SCAN_FILENAME = 'project-scan.md';
export const PROJECT_SCAN_PATH = join(PROJECT_SCAN_DIR, PROJECT_SCAN_FILENAME);

/** Extensions that count as source code when detecting a 0-1 project. */
export const SOURCE_FILE_EXTENSIONS = /\.(tsx?|jsx?|vue|svelte)$/;

/**
 * Monorepo layout sentinels. A project is monorepo-shaped if it carries
 * one of these config files at its root, even when `src/` is absent.
 *   `pnpm-workspace.yaml` is the most common signal; `turbo.json`
 *   (Turborepo) and `nx.json` (Nx) are the others the ecosystem
 *   reaches for. lerna.json is legacy-only and intentionally omitted
 *   here — those projects should be detected via `package.json`
 *   workspaces[] field below.
 */
export const MONOREPO_ROOT_CONFIGS = ['pnpm-workspace.yaml', 'turbo.json', 'nx.json'] as const;
