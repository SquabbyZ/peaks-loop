/** The `best-practice-scan` run pipeline, called by the command module. */

import { getErrorMessage, printResult, type ProgramIO } from '../cli-helpers.js';
import { fail, ok } from 'peaks-loop-shared/result';
import { detectLanguage } from '../../services/best-practice/language-detector.js';
import {
  scanBestPractice,
  type ScanResult
} from '../../services/best-practice/scan-orchestrator.js';
import {
  findForbiddenTokens,
  formatOutputTable,
  type RecommendationChoice
} from '../../services/best-practice/output-formatter.js';
import {
  CATCH_GATE_PROMPT,
  emitNoFragmentsRefusal,
  INTENT_REQUIRED_MESSAGE,
  readUserInput,
  renderSyntheticRefusal,
  SYNTHETIC_SOURCE_MESSAGE,
  writeRefusal,
  writeRenderedArtifact
} from './best-practice-scan-helpers.js';
import {
  detectSlugCollision,
  emitSlugCollisionRefusal,
  scanArtifactPath
} from './best-practice-scan-collision.js';
import {
  readLookupResultsOrFail,
  type InjectedLookups
} from './best-practice-scan-lookup-results.js';
import { parseCatchGateReply } from './best-practice-catch-gate.js';

export type BestPracticeScanOptions = {
  readonly intent?: string;
  readonly project: string;
  readonly lang?: string;
  readonly commit?: boolean;
  readonly lookupResults?: string;
  readonly json?: boolean;
};

type ScanInputs = {
  readonly intent: string;
  readonly language: string;
  readonly injection: InjectedLookups;
};

type CatchGateOutcome = ReturnType<typeof parseCatchGateReply>;

export async function runBestPracticeScan(
  io: ProgramIO,
  opts: BestPracticeScanOptions
): Promise<void> {
  try {
    const inputs = resolveScanInputs(io, opts);
    if (inputs === null) return;
    const scan = await runScanWithGuards(io, opts, inputs);
    if (scan === null) return;
    await renderAndRecordScan(io, opts, inputs, scan);
  } catch (err) {
    // The caller asked for a scan, not a diagnosis, so no `data.stack` is sent.
    printResult(
      io,
      fail(
        'best-practice.scan',
        'BEST_PRACTICE_SCAN_FAILED',
        getErrorMessage(err),
        { project: opts.project, intent: opts.intent ?? null },
        ['Rerun with --json for machine-readable envelope']
      ),
      opts.json === true
    );
    process.exitCode = 1;
  }
}

function resolveScanInputs(io: ProgramIO, opts: BestPracticeScanOptions): ScanInputs | null {
  const intent = (opts.intent ?? '').trim();
  if (intent.length === 0) {
    printResult(
      io,
      fail(
        'best-practice.scan',
        'BEST_PRACTICE_SCAN_INTENT_REQUIRED',
        INTENT_REQUIRED_MESSAGE,
        { project: opts.project },
        ['Rerun with --intent "<business goal>" — the goal from the PRD artifact']
      ),
      opts.json === true
    );
    process.exitCode = 1;
    return null;
  }

  const injection =
    opts.lookupResults === undefined
      ? {}
      : readLookupResultsOrFail(opts.lookupResults, intent, io, opts.json === true);
  if (injection === null) {
    process.exitCode = 1;
    return null;
  }

  const detection = opts.lang === undefined ? detectLanguage(opts.project) : null;
  const language = opts.lang ?? detection?.language ?? 'unknown';
  if (opts.lang === undefined && language === 'unknown') {
    printResult(
      io,
      fail(
        'best-practice.scan',
        'BEST_PRACTICE_SCAN_LANGUAGE_UNKNOWN',
        'Cannot determine the project language and no --lang was supplied; refusing to render an empty language-specific table.',
        { project: opts.project, intent, language, step25: 'skipped-language-unknown' },
        ['Re-run with --lang <typescript|javascript|python|go|java>']
      ),
      opts.json === true
    );
    process.exitCode = 1;
    return null;
  }
  io.stdout(`[best-practice-scan] project=${opts.project} intent=${intent} language=${language}`);
  return { intent, language, injection };
}

async function runScanWithGuards(
  io: ProgramIO,
  opts: BestPracticeScanOptions,
  inputs: ScanInputs
): Promise<ScanResult | null> {
  const scan = await scanBestPractice({
    intent: inputs.intent,
    language: inputs.language,
    projectRoot: opts.project,
    io,
    ...inputs.injection
  });

  if (scan.synthetic) {
    refuseSyntheticScan(io, opts, inputs, scan);
    return null;
  }

  if (scan.results.length === 0) {
    emitNoFragmentsRefusal(io, opts.json === true, {
      project: opts.project,
      intent: inputs.intent,
      language: inputs.language,
      source: scan.source
    });
    process.exitCode = 1;
    return null;
  }

  const collision = detectSlugCollision(opts.project, inputs.intent, inputs.language);
  if (collision !== null) {
    emitSlugCollisionRefusal(io, opts.json === true, collision);
    process.exitCode = 1;
    return null;
  }
  return scan;
}

function refuseSyntheticScan(
  io: ProgramIO,
  opts: BestPracticeScanOptions,
  inputs: ScanInputs,
  scan: ScanResult
): void {
  const refusal = renderSyntheticRefusal({
    intent: inputs.intent,
    language: inputs.language,
    source: scan.source
  });
  io.stdout(refusal);
  const refusedPath = writeRefusal(opts.project, inputs.intent, refusal);
  printResult(
    io,
    fail(
      'best-practice.scan',
      'BEST_PRACTICE_SCAN_SYNTHETIC_LOOKUP',
      SYNTHETIC_SOURCE_MESSAGE,
      {
        project: opts.project,
        intent: inputs.intent,
        language: inputs.language,
        scanSource: scan.source,
        synthetic: true,
        step25: 'skipped-synthetic-lookup',
        artifactPath: refusedPath
      },
      [
        'Re-run with --lookup-results <file> carrying the Context7 / WebSearch results you fetched',
        `Skip record written to ${refusedPath}`
      ]
    ),
    opts.json === true
  );
  process.exitCode = 1;
}

async function renderAndRecordScan(
  io: ProgramIO,
  opts: BestPracticeScanOptions,
  inputs: ScanInputs,
  scan: ScanResult
): Promise<void> {
  const recommendation: RecommendationChoice = scan.results.length > 0 ? 'A' : 'B';
  const table = formatOutputTable({
    intent: inputs.intent,
    language: inputs.language,
    fragments: scan.results,
    recommendation,
    reasoning: buildReasoning(inputs.language, scan, recommendation)
  });

  io.stdout(table);

  const forbiddenHits = findForbiddenTokens(table);
  if (forbiddenHits.length > 0) {
    io.stderr(
      `[best-practice-scan] WARNING: forbidden tokens detected: ${forbiddenHits.join(', ')}`
    );
  }

  const outcome = await runCatchGate(io, recommendation);
  const artifactPath = scanArtifactPath(opts.project, inputs.intent);
  const payload = buildScanPayload(opts, inputs, scan, {
    recommendation,
    outcome,
    artifactPath,
    forbiddenHits
  });
  writeRenderedArtifact(artifactPath, table, payload, inputs.intent);

  printResult(
    io,
    ok(
      'best-practice.scan',
      payload,
      forbiddenHits.length > 0 ? [`forbidden tokens present: ${forbiddenHits.join(', ')}`] : [],
      [`Artifact written to ${artifactPath}`, `catch-gate outcome: ${outcome.kind}`]
    ),
    opts.json === true
  );
}

function buildReasoning(
  language: string,
  scan: ScanResult,
  recommendation: RecommendationChoice
): string {
  return (
    `基于调用方提供的 ${scan.fragments.length} 个 ${scan.source} 文档片段` +
    `(URL 由调用方构造,Context7 响应不含 URL);` +
    `语言=${language};LLM 推断方案 ${recommendation} 与项目阶段最匹配。`
  );
}

async function runCatchGate(
  io: ProgramIO,
  recommendation: RecommendationChoice
): Promise<CatchGateOutcome> {
  io.stdout('');
  io.stdout(CATCH_GATE_PROMPT);
  const userInput = await readUserInput();
  return parseCatchGateReply(userInput, recommendation);
}

function buildScanPayload(
  opts: BestPracticeScanOptions,
  inputs: ScanInputs,
  scan: ScanResult,
  rest: {
    recommendation: RecommendationChoice;
    outcome: CatchGateOutcome;
    artifactPath: string;
    forbiddenHits: readonly string[];
  }
): Record<string, unknown> {
  return {
    project: opts.project,
    intent: inputs.intent,
    language: inputs.language,
    scanSource: scan.source,
    fragments: scan.results,
    recommendation: rest.recommendation,
    catchGate: rest.outcome,
    step25: rest.outcome.kind === 'awaiting-user-ack' ? 'awaiting-user-ack' : 'completed',
    artifactPath: rest.artifactPath,
    commitFlag: opts.commit === true,
    forbiddenHits: rest.forbiddenHits
  };
}
