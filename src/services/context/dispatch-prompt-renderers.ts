/**
 * Per-input renderers for the sub-agent dispatch system prompt.
 *
 * Each renderer turns one optional dispatch input into its prompt block. They are
 * pure: no IO, no state. The composer (`build-dispatch-system-prompt.ts`) owns the
 * ordering and the byte-identical legacy shape.
 */

import { resolveCodegraphBlock } from './codegraph-unavailable-block.js';
import { FACT_FORCE_GATE_BLOCK } from './dispatch-prompt-blocks.js';

/** Always-on renderer for {@link FACT_FORCE_GATE_BLOCK}. */
export function renderFactForceGateBlock(): string {
  return `${FACT_FORCE_GATE_BLOCK}\n`;
}

/**
 *
 * QUALITY GUARD: the capsule is BACKGROUND only. The precedence line below
 * is part of the contract, not decoration — anything the sub-agent must
 * ACT on stays inline in the task spec. The renderer therefore always
 * emits the precedence sentence whenever it emits the pointer.
 */
export function renderCapsulePointer(
  capsule:
    { readonly batchId: string; readonly key: string; readonly bytes: number } | null | undefined
): string {
  if (capsule === null || capsule === undefined) return '';
  return `## Shared session capsule (advisory background)\nBackground facts already established by the orchestrator (${capsule.bytes} bytes): read them with \`peaks sub-agent shared-read --batch ${capsule.batchId} --key ${capsule.key}\`. This capsule is ADVISORY BACKGROUND ONLY — it is not a task. Your task spec below is authoritative and wins on any conflict; anything you must act on is stated inline there.\n\n`;
}

/**
 * Render the codegraph insertion for a dispatch prompt.
 *
 * - `undefined` → empty (the composer is byte-identical to the legacy
 *   shape for callers that did not opt into a codegraph pre-read).
 * - `null` → the fixed CODEGRAPH_UNAVAILABLE_BLOCK note.
 * - `string` → the pre-composed block from the codegraph preflight
 *   service, verbatim.
 *
 * Every non-empty variant is normalized to end on its own paragraph
 * (`\n\n`) so the following block (project memory or task body) starts
 * cleanly regardless of the caller's trailing newline habits.
 */
export function renderCodegraphBlock(codegraphBlock: string | null | undefined): string {
  if (codegraphBlock === undefined) return '';
  return `${resolveCodegraphBlock(codegraphBlock).replace(/\s+$/, '')}\n\n`;
}

/**
 * Render the project-stack insertion for a dispatch prompt.
 *
 * - `undefined` / `null` → empty (the composer is byte-identical to the
 *   legacy shape — no dangling "Project stack" heading).
 * - `string` → the pre-composed block from the dispatch site, verbatim.
 *
 * Mirrors `renderCodegraphBlock`: every non-empty variant is normalized
 * to end on its own paragraph (`\n\n`) so the following block (project
 * memory or task body) starts cleanly.
 */
export function renderProjectStackBlock(projectStackBlock: string | null | undefined): string {
  if (projectStackBlock === undefined || projectStackBlock === null) return '';
  return `${projectStackBlock.replace(/\s+$/, '')}\n\n`;
}

/**
 * Render the ECC coding-capabilities insertion for a dispatch prompt.
 *
 * - `undefined` / `null` / empty string → empty (byte-identical degradation).
 * - non-empty `string` → the composed ECC block, normalized to end on its own
 *   paragraph (`\n\n`) so the next block starts cleanly.
 */
export function renderEccCodingBlock(eccCodingBlock: string | null | undefined): string {
  if (eccCodingBlock === undefined || eccCodingBlock === null) return '';
  const trimmed = eccCodingBlock.trimEnd();
  if (trimmed.length === 0) return '';
  return `${trimmed}\n\n`;
}

/**
 * Render the fresh-context insertion for a dispatch prompt.
 *
 * - `undefined` / `null` → empty (the composer is byte-identical to the
 *   legacy shape — no dangling "Fresh context" heading).
 * - `string` → the pre-composed block from the fresh-context preflight
 *   synthesis, verbatim.
 *
 * Mirrors `renderProjectStackBlock`: every non-empty variant is normalized
 * to end on its own paragraph (`\n\n`) so the following block (project
 * memory or task body) starts cleanly.
 */
export function renderFreshContextBlock(freshContextBlock: string | null | undefined): string {
  if (freshContextBlock === undefined || freshContextBlock === null) return '';
  return `${freshContextBlock.replace(/\s+$/, '')}\n\n`;
}
