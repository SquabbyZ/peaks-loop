/**
 * CrossPassEdgeMerger — Phase 2 of slice-topology-multipass (W2 T7).
 *
 * Produces `CrossPassEdge`s that span two adjacent decomposition passes by
 * combining fast structural detectors with the `LLMArbitrator` fallback.
 *
 * Pipeline (per adjacent pass pair `(upper, lower)`):
 *   1. Build a `path → upperSliceId` index of every file owned by `upper`.
 *   2. For each lower slice, for each file in that slice:
 *        a. type-shares      — `import type { ... } from '...'` resolves to an upper file.
 *        b. import-re-export — `export ... from '...'` resolves to an upper file.
 *        c. fixture-shares    — file is a test file AND `from '...'` resolves to an upper file.
 *      Each match emits one `CrossPassEdge` with `confidence: 'structural'` and
 *      `arbitratedBy: null`.
 *   3. If a lower slice emitted NO static edges AND `opts.llmRunner` is provided AND
 *      `llmCalls.length < opts.maxLlmCalls`, invoke `arbitrate(...)` once. On a
 *      successful `{"depends": true}` response, emit one edge with
 *      `kind: 'llm-arbitrated'`, `confidence: 'llm'`, and `arbitratedBy: <callId>`.
 *   4. The budget is `opts.maxLlmCalls ?? 2`; once exhausted the merger returns
 *      what it has accumulated and never crashes.
 *
 * Pass 3 is reserved for future use; the type allows `passNumber: 3` but v1 input
 * never contains it. Pairs are processed left-to-right so edges are deterministic.
 */

import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

import type {
  CrossPassEdge,
  LlmConfidence,
  PassNumber,
  PassResult
} from './slice-topology-types.js';
import { arbitrate } from './llm-arbitrator.js';
import type { LlmRunner } from '../audit/audit-goal-service.js';
import {
  ANY_FROM_RE,
  buildEdge,
  isTestFile,
  type LlmCallTrace,
  type MergeOptions,
  type MergeResult,
  RE_EXPORT_RE,
  resolveImport,
  TYPE_IMPORT_RE
} from './cross-pass-edge-static-scan-support.js';
import { forEachMatch, parseDependsReply } from './cross-pass-edge-merger-helpers.js';

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export type { LlmCallTrace, MergeOptions, MergeResult };

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

function indexUpperFiles(upper: PassResult): Map<string, string> {
  // Index every upper file → the slice that owns it.
  const upperFileToSlice = new Map<string, string>();
  for (const slice of upper.slices) {
    for (const file of slice.files) {
      upperFileToSlice.set(file, slice.id);
    }
  }
  return upperFileToSlice;
}

interface MergeContext {
  readonly opts: MergeOptions;
  readonly cacheDir: string;
  readonly maxLlm: number;
  readonly upperFileToSlice: ReadonlyMap<string, string>;
  readonly edges: CrossPassEdge[];
  readonly llmCalls: LlmCallTrace[];
}

async function processLowerSlice(
  context: MergeContext,
  upper: PassResult,
  lower: PassResult,
  slice: PassResult['slices'][number]
): Promise<void> {
  const { edges, llmCalls, upperFileToSlice } = context;
  const emittedBefore = edges.length;

  for (const file of slice.files) {
    detectStaticEdges({
      file,
      lowerSliceId: slice.id,
      fromPass: upper.passNumber,
      toPass: lower.passNumber,
      upperFileToSlice,
      edges
    });
  }

  const hadStaticEdge = edges.length > emittedBefore;

  // LLM fallback — only when this slice emitted nothing AND we still have budget.
  if (!hadStaticEdge && context.opts.llmRunner && llmCalls.length < context.maxLlm) {
    const llmRunner = context.opts.llmRunner;
    await runLlmFallback(upper, slice, upper.passNumber, {
      toPass: lower.passNumber,
      cacheDir: context.cacheDir,
      maxCallsPerInvocation: context.maxLlm,
      llmRunner,
      edges,
      llmCalls
    });
  }
}

export async function merge(
  passes: readonly PassResult[],
  opts: MergeOptions
): Promise<MergeResult> {
  const edges: CrossPassEdge[] = [];
  const llmCalls: LlmCallTrace[] = [];
  const maxLlm = opts.maxLlmCalls ?? 2;
  const cacheDir = opts.cacheDir ?? join(opts.projectRoot, '.peaks/cache/arbitrator');
  mkdirSync(cacheDir, { recursive: true });

  for (let i = 0; i < passes.length - 1; i++) {
    const upper = passes[i];
    const lower = passes[i + 1];
    if (upper === undefined || lower === undefined) continue;
    const upperFileToSlice = indexUpperFiles(upper);
    const context: MergeContext = { opts, cacheDir, maxLlm, upperFileToSlice, edges, llmCalls };
    for (const slice of lower.slices) {
      await processLowerSlice(context, upper, lower, slice);
    }
  }

  return { edges, llmCalls };
}

// ---------------------------------------------------------------------------
// Static detectors — append matched edges to `edges` in-place.
// ---------------------------------------------------------------------------

type StaticDetectorArgs = {
  readonly file: string;
  readonly lowerSliceId: string;
  readonly fromPass: PassNumber;
  readonly toPass: PassNumber;
  readonly upperFileToSlice: ReadonlyMap<string, string>;
  readonly edges: CrossPassEdge[];
};

function pushStructuralEdge(
  args: StaticDetectorArgs,
  kind: 'type-shares' | 'import-re-export' | 'fixture-shares',
  spec: string,
  evidence: string
): void {
  const resolved = resolveImport(args.file, spec);
  const upperSliceId = args.upperFileToSlice.get(resolved);
  if (upperSliceId === undefined) return;
  args.edges.push(
    buildEdge({
      fromPass: args.fromPass,
      toPass: args.toPass,
      fromSliceId: upperSliceId,
      toSliceId: args.lowerSliceId,
      kind,
      confidence: 'structural',
      evidence,
      arbitratedBy: null
    })
  );
}

function detectStaticEdges(args: StaticDetectorArgs): void {
  const { file } = args;
  if (!existsSync(file)) {
    return;
  }
  const content = readFileSync(file, 'utf8');

  // 1. type-shares — `import type ... from '...'`
  forEachMatch(TYPE_IMPORT_RE, content, (spec, evidence) => {
    pushStructuralEdge(args, 'type-shares', spec, evidence);
  });

  // 2. import-re-export — `export ... from '...'`
  forEachMatch(RE_EXPORT_RE, content, (spec, evidence) => {
    pushStructuralEdge(args, 'import-re-export', spec, evidence);
  });

  // 3. fixture-shares — test file imports an upper module.
  if (isTestFile(file)) {
    forEachMatch(ANY_FROM_RE, content, (spec, evidence) => {
      pushStructuralEdge(args, 'fixture-shares', spec, evidence);
    });
  }
}

// ---------------------------------------------------------------------------
// LLM fallback
// ---------------------------------------------------------------------------

function recordLlmCall(
  llmCalls: LlmCallTrace[],
  call: {
    readonly callId: string;
    readonly output: string | null;
    readonly tokens: { readonly input: number; readonly output: number } | null;
  },
  promptHash: string,
  { prompt, confidence }: { prompt: string; confidence: LlmConfidence }
): void {
  llmCalls.push({
    callId: call.callId,
    promptHash,
    input: prompt,
    output: call.output ?? '',
    confidence,
    tokens: call.tokens
  });
}

interface LlmFallbackInput {
  readonly toPass: PassNumber;
  readonly cacheDir: string;
  readonly maxCallsPerInvocation: number;
  readonly llmRunner: LlmRunner;
  readonly edges: CrossPassEdge[];
  readonly llmCalls: LlmCallTrace[];
}

async function runLlmFallback(
  upper: PassResult,
  lowerSlice: { readonly id: string },
  fromPass: PassNumber,
  { toPass, cacheDir, maxCallsPerInvocation, llmRunner, edges, llmCalls }: LlmFallbackInput
): Promise<void> {
  const upperSliceId = upper.slices[0]?.id ?? '<unknown-upper>';
  const prompt =
    `Does upper slice "${upperSliceId}" depend on lower slice "${lowerSlice.id}"? ` +
    `Reply with JSON of the shape {"depends": boolean, "reason": string}.`;

  const promptHash = createHash('sha256').update(prompt).digest('hex');
  const result = await arbitrate(prompt, {
    cacheDir,
    maxCallsPerInvocation,
    perCallTimeoutMs: 5000,
    llmRunner
  });

  const isFailurePath =
    result.callId === 'budget-exhausted' ||
    result.callId === 'timeout' ||
    result.callId === 'error';
  const confidence: LlmConfidence = isFailurePath ? 'low' : 'medium';

  recordLlmCall(llmCalls, result, promptHash, { prompt, confidence });

  if (result.output === null) {
    return;
  }

  const parsed = parseDependsReply(result.output);
  if (parsed?.depends === true) {
    edges.push(
      buildEdge({
        fromPass,
        toPass,
        fromSliceId: upperSliceId,
        toSliceId: lowerSlice.id,
        kind: 'llm-arbitrated',
        confidence: 'llm',
        evidence: `llm:${result.callId}: ${parsed.reason}`,
        arbitratedBy: result.callId
      })
    );
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
