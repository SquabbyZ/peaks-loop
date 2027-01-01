/**
 * Promotion of advisory feedback memories to enforcement layers.
 *
 * `.peaks/memory/<name>.md` memories with `metadata.type === 'feedback'` are
 * user-given rules. They are advisory (LLM-readable) until promoted to at least
 * one enforcement layer (peaks-sop gate / peaks-hooks PreToolUse /
 * mode-gate hardFloorCategory). This module owns the write path; the layer
 * table, the parser, the not-to-promote declaration and the scanner live in
 * sibling modules.
 *
 * Promotion tracking convention — two parts, and BOTH are required:
 *
 *   (a) A MARKER, either an HTML comment near the top of the body
 *       (`<!-- peaks-feedback-promoted: layer=<A|B|C> -->`) or a sibling
 *       `.peaks/memory/<name>.promotion.json` sidecar with
 *       `{ layer: "A" | "B" | "C", ... }`.
 *
 *   (b) The ARTIFACT that layer implies — see `promotionArtifactChecks`.
 *
 * The comment marker is the SOURCE OF TRUTH for human review; the sidecar is
 * the source of truth for the scanner. Neither is evidence on its own.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { registerSop } from '../sop/sop-registry-service.js';
import { projectRegistryPath, projectSopManifestPath } from '../sop/sop-paths.js';
import type { SopManifest } from '../sop/sop-types.js';
import {
  PROMOTION_LAYER_DETAILS,
  generatePromotionStub,
  promotionArtifactChecks,
  sopIdForFeedback,
  type PromotionLayer
} from './feedback-promotion-layer.js';
import {
  COMMENT_MARKER_RE,
  parseFeedbackMemory,
  type FeedbackMemory
} from './feedback-memory-parse.js';
import { readNotToPromote } from './feedback-not-to-promote.js';
import { missingArtifacts } from './promotion-artifact-missing.js';

const FRONTMATTER_OPEN_LENGTH = 4;

// Re-exported so callers keep importing every public name from this service.
export type { PromotionArtifactCheck, PromotionEvidence } from './promotion-artifact-evidence.js';
export { missingArtifacts } from './promotion-artifact-missing.js';
export {
  PROMOTION_LAYER_DETAILS,
  PROMOTION_LAYERS,
  generatePromotionStub,
  isPromotionLayer,
  promotionArtifactChecks,
  sopIdForFeedback
} from './feedback-promotion-layer.js';
export type { PromotionLayer, PromotionLayerDetail } from './feedback-promotion-layer.js';
export { parseFeedbackMemory } from './feedback-memory-parse.js';
export type { FeedbackMemory } from './feedback-memory-parse.js';
export { listPromotionExempt, listUnpromotedFeedback } from './feedback-promotion-scan.js';
export type { PromotionExemptEntry, UnpromotedFeedbackEntry } from './feedback-promotion-scan.js';
export { NOT_TO_PROMOTE_CODES, readNotToPromote } from './feedback-not-to-promote.js';
export type { NotToPromoteCode, NotToPromoteRead } from './feedback-not-to-promote.js';

export type FeedbackPromoteEnvelope = {
  name: string;
  feedbackPath: string;
  layer: PromotionLayer;
  layerDetail: string;
  /**
   * The paths this run actually wrote. Kept distinct from the stub's *targets*
   * so a command never prints a file it did not write as `Generated files:`.
   */
  generatedFiles: string[];
  /** The artifact(s) `layer` requires before the promotion means anything. */
  requiredArtifacts: string[];
  /** `false` when `requiredArtifacts` are not all present — the marker is then a claim without evidence. */
  effective: boolean;
  snippet: string;
  promotedAt: string;
  promotedBy: string;
};

/**
 * Materialize the layer-A artifact: the SOP manifest the engine reads, plus its
 * registry entry. Registration is not optional — the enforce service walks the
 * registry, so an unregistered manifest enforces nothing.
 *
 * Returns the paths written. `registerSop` lints the manifest first, so a
 * malformed generation throws here rather than leaving a promotion that only
 * looks real.
 */
async function generateLayerAArtifact(
  parsed: FeedbackMemory,
  projectRoot: string
): Promise<string[]> {
  const id = sopIdForFeedback(parsed.name);
  const manifestPath = projectSopManifestPath(projectRoot, id);
  const description = parsed.frontmatter.description ?? '';
  const manifest: SopManifest = {
    id,
    name: parsed.name,
    description: `Promoted from feedback memory .peaks/memory/${parsed.name}.md${description.length > 0 ? `: ${description}` : ''}`,
    phases: ['apply'],
    gates: [
      {
        id: 'rule-source-present',
        phase: 'apply',
        check: { type: 'file-exists', path: `.peaks/memory/${parsed.name}.md` }
      }
    ]
  };
  mkdirSync(dirname(manifestPath), { recursive: true });
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
  await registerSop({ id, projectRoot });
  return [manifestPath, projectRegistryPath(projectRoot)];
}

/**
 * Write the promotion marker + sidecar. Also writes the envelope under the
 * session's runtime directory for QA auditing. Returns the envelope so the CLI
 * can emit it.
 *
 * The promotion marker is embedded in the memory file (so it travels with the
 * file across git history); the sidecar is a machine-readable mirror. Both are
 * written; either alone is enough for the scanner.
 */
type PromoteFeedbackOptions = {
  feedbackPath: string;
  layer: PromotionLayer;
  promotedBy: string;
  sessionId: string;
  projectRoot: string;
  dryRun?: boolean;
};

function buildPromotionEnvelope(
  parsed: FeedbackMemory,
  opts: PromoteFeedbackOptions,
  input: {
    stub: { snippet: string };
    required: ReturnType<typeof promotionArtifactChecks>;
    now: string;
  }
): FeedbackPromoteEnvelope {
  const { stub, required, now } = input;
  return {
    name: parsed.name,
    feedbackPath: parsed.path,
    layer: opts.layer,
    layerDetail: PROMOTION_LAYER_DETAILS.find((l) => l.layer === opts.layer)?.label ?? opts.layer,
    generatedFiles: [],
    requiredArtifacts: required.map((check) => check.path),
    effective: false,
    snippet: stub.snippet,
    promotedAt: now,
    promotedBy: opts.promotedBy
  };
}

/**
 * Embed the promotion comment marker in the memory file body. Returns true when
 * the file was rewritten (false when it has no frontmatter terminator).
 */
function embedPromotionMarker(feedbackPath: string, layer: PromotionLayer): boolean {
  const raw = readFileSync(feedbackPath, 'utf8');
  const normalized = raw.replace(/\r\n/g, '\n');
  const endIndex = normalized.indexOf('\n---\n', FRONTMATTER_OPEN_LENGTH);
  if (endIndex < 0) return false;
  const body = normalized.slice(endIndex + '\n---\n'.length);
  // If a marker already exists, replace it. Otherwise insert one at the top of
  // the body.
  const marker = `<!-- peaks-feedback-promoted: layer=${layer} -->`;
  const newBody = COMMENT_MARKER_RE.test(body)
    ? body.replace(COMMENT_MARKER_RE, marker)
    : `${marker}\n${body}`;
  const newContent = normalized.slice(0, endIndex + '\n---\n'.length) + newBody;
  writeFileSync(feedbackPath, newContent, 'utf8');
  return true;
}

/** Write the machine-readable sidecar mirror; returns the path written. */
function writePromotionSidecar(
  feedbackPath: string,
  envelope: FeedbackPromoteEnvelope,
  layer: PromotionLayer
): string {
  const sidecarPath = feedbackPath.replace(/\.md$/, '.promotion.json');
  writeFileSync(
    sidecarPath,
    JSON.stringify(
      {
        name: envelope.name,
        layer,
        layerDetail: envelope.layerDetail,
        generatedFiles: envelope.generatedFiles,
        requiredArtifacts: envelope.requiredArtifacts,
        promotedAt: envelope.promotedAt,
        promotedBy: envelope.promotedBy
      },
      null,
      2
    ),
    'utf8'
  );
  return sidecarPath;
}

/**
 * Write the envelope under the session's runtime directory for QA auditing,
 * mutating `generatedFiles`/`effective` exactly as the audit record expects.
 */
function writeSessionEnvelope(
  projectRoot: string,
  sessionId: string,
  envelope: FeedbackPromoteEnvelope,
  required: ReturnType<typeof promotionArtifactChecks>
): void {
  const envelopePath = join(
    projectRoot,
    '.peaks',
    '_runtime',
    sessionId,
    'rd',
    `feedback-promote-${envelope.name}.json`
  );
  const envelopeDir = dirname(envelopePath);
  if (!existsSync(envelopeDir)) {
    mkdirSync(envelopeDir, { recursive: true });
  }
  envelope.generatedFiles.push(envelopePath);
  envelope.effective = missingArtifacts(required, projectRoot).length === 0;
  writeFileSync(envelopePath, JSON.stringify(envelope, null, 2), 'utf8');
}

export async function promoteFeedback(
  opts: PromoteFeedbackOptions
): Promise<FeedbackPromoteEnvelope> {
  const parsed = parseFeedbackMemory(opts.feedbackPath);
  if (parsed === null) {
    throw new Error(`Not a feedback memory: ${opts.feedbackPath}`);
  }
  // Refuse a contradiction the gate rejects — promoting a memory that declares
  // itself out of the gate would print `effective: true` while the gate reports
  // a contradiction.
  const declaration = readNotToPromote(opts.feedbackPath);
  if (declaration.kind === 'valid') {
    throw new Error(
      `${opts.feedbackPath} declares \`notToPromote: ${declaration.code}\` — promoting it would contradict that declaration. Remove the declaration first if the memory is a rule after all.`
    );
  }
  const stub = generatePromotionStub({
    layer: opts.layer,
    feedbackName: parsed.name,
    feedbackBody: parsed.body
  });
  const now = new Date().toISOString();
  const required = promotionArtifactChecks(parsed.name, opts.layer);
  const envelope = buildPromotionEnvelope(parsed, opts, { stub, required, now });
  if (opts.dryRun === true) {
    envelope.effective = missingArtifacts(required, opts.projectRoot).length === 0;
    return envelope;
  }
  // 1. Embed comment marker in the memory file.
  if (embedPromotionMarker(opts.feedbackPath, opts.layer)) {
    envelope.generatedFiles.push(opts.feedbackPath);
  }
  // 2. Layer A: the promotion only means something once the SOP engine can see
  // it. Generated before the sidecar so the sidecar records the full list.
  if (opts.layer === 'A') {
    envelope.generatedFiles.push(...(await generateLayerAArtifact(parsed, opts.projectRoot)));
  }
  // 3. Sidecar (machine-readable mirror).
  envelope.generatedFiles.push(writePromotionSidecar(opts.feedbackPath, envelope, opts.layer));
  // 4. Envelope under the session's runtime directory.
  writeSessionEnvelope(opts.projectRoot, opts.sessionId, envelope, required);
  return envelope;
}
