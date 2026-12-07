/**
 * Scan `.peaks/memory/*.md` for feedback memories that are not enforced.
 *
 * `listUnpromotedFeedback` reports memories whose promotion is absent, whose
 * declaration is malformed, or whose claimed layer artifact is missing.
 * `listPromotionExempt` reports the declarations so an exemption is never
 * invisible. Both are pure reads.
 */

import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { promotionArtifactChecks } from './feedback-promotion-layer.js';
import { parseFeedbackMemory, type FeedbackMemory } from './feedback-memory-parse.js';
import {
  isClosedMemory,
  readNotToPromote,
  type NotToPromoteCode
} from './feedback-not-to-promote.js';
import { missingArtifacts } from './promotion-artifact-missing.js';

export type UnpromotedFeedbackEntry = {
  name: string;
  path: string;
  reason: string;
};

export type PromotionExemptEntry = {
  name: string;
  path: string;
  code: NotToPromoteCode;
  reason: string;
};

/**
 * Why one parsed memory is unpromoted, or `null` when it is exempt or its
 * artifact is present.
 */
function evaluateEntry(
  filePath: string,
  parsed: FeedbackMemory,
  projectRoot: string
): UnpromotedFeedbackEntry | null {
  if (isClosedMemory(filePath)) return null;

  const declaration = readNotToPromote(filePath);
  if (declaration.kind === 'invalid') {
    return {
      name: parsed.name,
      path: parsed.path,
      reason: `not-to-promote declaration rejected: ${declaration.reason}`
    };
  }
  if (declaration.kind === 'valid') {
    if (parsed.promotion === null) return null;
    return {
      name: parsed.name,
      path: parsed.path,
      reason: `carries both a layer ${parsed.promotion.layer} promotion marker and a notToPromote: ${declaration.code} declaration — one of the two claims is false; remove one`
    };
  }
  if (parsed.promotion === null) {
    return {
      name: parsed.name,
      path: parsed.path,
      reason: 'no promotion marker (comment or sidecar) found — see `peaks feedback promote`'
    };
  }
  const missing = missingArtifacts(
    promotionArtifactChecks(parsed.name, parsed.promotion.layer),
    projectRoot
  );
  if (missing.length > 0) {
    return {
      name: parsed.name,
      path: parsed.path,
      reason: `marker claims layer ${parsed.promotion.layer} but the artifact is missing: ${missing.join('; ')}`
    };
  }
  return null;
}

/**
 * Scan `.peaks/memory/*.md` for feedback memories that are NOT promoted to any
 * enforcement layer. Pure read; the CLI command emits the warning list and
 * (with `--strict`) a non-zero exit code.
 */
export function listUnpromotedFeedback(opts: { projectRoot: string }): UnpromotedFeedbackEntry[] {
  const memoryDir = resolve(opts.projectRoot, '.peaks', 'memory');
  if (!existsSync(memoryDir)) return [];
  const out: UnpromotedFeedbackEntry[] = [];
  for (const entry of readdirSync(memoryDir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name)
  )) {
    if (!entry.isFile() || !entry.name.endsWith('.md') || entry.name.startsWith('.')) continue;
    const filePath = join(memoryDir, entry.name);
    const parsed = parseFeedbackMemory(filePath);
    if (parsed === null) continue;
    const verdict = evaluateEntry(filePath, parsed, opts.projectRoot);
    if (verdict !== null) out.push(verdict);
  }
  return out;
}

/**
 * The feedback memories that declare themselves out of the gate. Exposed so the
 * gate can REPORT them: an exemption nobody can see is a hole the declaration
 * channel exists to avoid. Never throws.
 */
export function listPromotionExempt(opts: { projectRoot: string }): PromotionExemptEntry[] {
  const memoryDir = resolve(opts.projectRoot, '.peaks', 'memory');
  if (!existsSync(memoryDir)) return [];
  const out: PromotionExemptEntry[] = [];
  for (const entry of readdirSync(memoryDir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name)
  )) {
    if (!entry.isFile() || !entry.name.endsWith('.md') || entry.name.startsWith('.')) continue;
    const filePath = join(memoryDir, entry.name);
    const parsed = parseFeedbackMemory(filePath);
    if (parsed === null) continue;
    const declaration = readNotToPromote(filePath);
    if (declaration.kind !== 'valid') continue;
    if (parsed.promotion !== null) continue; // contradiction — reported as a violation instead
    out.push({
      name: parsed.name,
      path: parsed.path,
      code: declaration.code,
      reason: declaration.reason
    });
  }
  return out;
}
