/**
 * `src/services/fixture/fixture-capture-types.ts`
 *
 * Envelope kinds, on-disk segments, capture inputs and the captured-fixture
 * metadata shape. Split out of `fixture-capture-service.ts` in the size-debt
 * batch: no kind, path segment, extension or metadata field changed.
 */
import type { SanitizationReport } from './fixture-sanitize-service.js';

export type EnvelopeKind =
  'audit-security' | 'audit-perf' | 'karpathy-review' | 'mut-report' | 'qa-report' | 'prd-handoff';

export const ENVELOPE_KINDS: ReadonlyArray<EnvelopeKind> = [
  'audit-security',
  'audit-perf',
  'karpathy-review',
  'mut-report',
  'qa-report',
  'prd-handoff'
];

/**
 * Map envelope kind → on-disk path segment under `.peaks/_runtime/<sid>/`.
 * `qa-report` is intentionally absent — the PRD lists 5 envelope types;
 * `qa-report` is a 6th bonus to widen coverage. All 6 are accepted as
 * inputs; the replay test enforces ≥5 distinct kinds.
 */
export const ENVELOPE_ON_DISK_PATH: Record<EnvelopeKind, string> = {
  'audit-security': 'audit/security.md',
  'audit-perf': 'audit/perf.md',
  'karpathy-review': 'rd/karpathy-review.md',
  'mut-report': 'dogfood-v2132/mut/mut-report.json',
  'qa-report': 'qa/test-reports/2026-06-27-verdict-aggregator.md',
  'prd-handoff': 'prd/handoff.md'
};

export const ENVELOPE_FILE_EXTENSION: Record<EnvelopeKind, 'md' | 'json'> = {
  'audit-security': 'md',
  'audit-perf': 'md',
  'karpathy-review': 'md',
  'mut-report': 'json',
  'qa-report': 'md',
  'prd-handoff': 'md'
};

export interface HistoricalCaptureInput {
  readonly mode: 'historical';
  readonly sessionId: string;
  readonly envelopeKind: EnvelopeKind;
  readonly fixtureId: string;
  readonly outDir: string;
  /**
   * Optional absolute or relative base dir used to resolve the source
   * path `.peaks/_runtime/<sid>/...`. When omitted, defaults to
   * `process.cwd()`. The CLI passes `process.cwd()` explicitly;
   * tests that pre-populate a tmp tree pass the tmp root here.
   */
  readonly projectRoot?: string;
  /**
   * When true (default), the CLI refuses to write if the source file
   * does not exist. Set false only in tests where you want to assert
   * the error path.
   */
  readonly requireSource?: boolean;
}

export interface DerivedVariantInput {
  readonly mode: 'derived-variant';
  /** Path (absolute or relative to cwd) to a previously captured fixture body. */
  readonly parentFixturePath: string;
  readonly variant: EdgeCaseVariant;
  readonly fixtureId: string;
  readonly outDir: string;
}

export type EdgeCaseVariant =
  | 'chinese-colon'
  | 'yaml-frontmatter-variation'
  | 'double-format'
  | 'empty-body'
  | 'multi-findings'
  | 'historical-canonical';

export const EDGE_CASE_VARIANTS: ReadonlyArray<EdgeCaseVariant> = [
  'chinese-colon',
  'yaml-frontmatter-variation',
  'double-format',
  'empty-body',
  'multi-findings',
  'historical-canonical'
];

export type CaptureInput = HistoricalCaptureInput | DerivedVariantInput;

export interface CapturedFixture {
  readonly fixtureId: string;
  readonly envelopeKind: EnvelopeKind;
  readonly bodyPath: string;
  readonly metaPath: string;
  readonly meta: FixtureMeta;
}

export interface FixtureMeta {
  readonly schemaVersion: 1;
  readonly fixtureId: string;
  readonly envelopeKind: EnvelopeKind;
  readonly producer: 'peaks-fixture-capture-cli';
  readonly producerVersion: '2.14.0';
  readonly sourceOrigin: {
    readonly kind: 'historical-artifact' | 'derived-variant';
    readonly path: string;
    readonly sessionId: string | null;
    readonly parentFixtureId: string | null;
    readonly variantCommand: string | null;
  };
  readonly capturedAt: string;
  readonly sanitization: SanitizationReport;
  readonly checksum: { readonly algorithm: 'sha256'; readonly value: string };
  readonly edgeCases: ReadonlyArray<EdgeCaseVariant>;
}
