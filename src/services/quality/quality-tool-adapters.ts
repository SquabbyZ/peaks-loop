/**
 * The public surface of the quality tool adapters.
 *
 * The implementation lives in two siblings: `quality-tool-args.ts` validates
 * the allow-listed options and builds the argument array, and
 * `quality-tool-run.ts` resolves the version, applies consent and the evidence
 * version rule, spawns the tool, and writes the evidence document.
 */

export { buildToolArgs } from './quality-tool-args.js';
export { toolEvidenceFreshness } from './quality-tool-evidence.js';
export { runQualityTool, type ToolRunDependencies } from './quality-tool-run.js';
