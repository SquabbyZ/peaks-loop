import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  parseCapabilityMapping,
  resolveCoverageSummaryPath
} from '../../openspec/coverage-evidence-reader.js';
import type { GuardContext, GuardRunResult } from '../types.js';
import {
  combineProbes,
  fail,
  missingSourceFiles,
  pass,
  probe,
  requireBaselineRow,
  type Probe
} from './_shared.js';

const COVERAGE_REL = ['coverage', 'coverage-summary.json'];
const OPENSPEC_REL = ['openspec', 'coverage-summary.json'];

function writeJson(root: string, parts: ReadonlyArray<string>, body: unknown): void {
  const abs = join(root, ...parts);
  mkdirSync(join(root, ...parts.slice(0, -1)), { recursive: true });
  writeFileSync(abs, JSON.stringify(body));
}

const PROPOSAL_WITH_MAPPING = [
  '# change',
  '',
  '## Capability Mapping',
  '',
  '| capability | source | test anchor |',
  '| --- | --- | --- |',
  '| runner | src/services/capability-guard-runner/runner.ts | tests/unit/capability-guard-runner/runner.test.ts |',
  '',
  '## Next section',
  'trailing prose'
].join('\n');

type CoverageResolution = Awaited<ReturnType<typeof resolveCoverageSummaryPath>>;
type MappingParse = Awaited<ReturnType<typeof parseCapabilityMapping>>;

interface DiscoveryProbes {
  first: CoverageResolution;
  second: CoverageResolution;
  neither: CoverageResolution;
  triedPaths: ReadonlyArray<string>;
}

async function exerciseDiscovery(root: string): Promise<DiscoveryProbes> {
  const both = join(root, ...COVERAGE_REL);
  const fallback = join(root, ...OPENSPEC_REL);
  writeJson(root, COVERAGE_REL, { total: { lines: { pct: 100 } } });
  writeJson(root, OPENSPEC_REL, { total: { lines: { pct: 0 } } });

  const first = await resolveCoverageSummaryPath({ projectRoot: root });
  rmSync(both, { force: true });
  const second = await resolveCoverageSummaryPath({ projectRoot: root });
  rmSync(fallback, { force: true });
  const neither = await resolveCoverageSummaryPath({ projectRoot: root });

  const triedPaths =
    !neither.ok && neither.error.code === 'missing' ? neither.error.triedPaths : [];
  return { first, second, neither, triedPaths };
}

interface MappingProbes {
  withBlock: MappingParse;
  withoutBlock: MappingParse;
}

async function exerciseMapping(root: string): Promise<MappingProbes> {
  const proposalPath = join(root, 'proposal.md');
  writeFileSync(proposalPath, PROPOSAL_WITH_MAPPING);
  const withBlock = await parseCapabilityMapping(proposalPath);
  writeFileSync(proposalPath, '# change\n\n## Other section\n');
  const withoutBlock = await parseCapabilityMapping(proposalPath);
  return { withBlock, withoutBlock };
}

function pathEndsWith(value: string, suffix: string): boolean {
  return value.replace(/\\/g, '/').endsWith(suffix);
}

function resolvedOrCode(outcome: CoverageResolution): string {
  return outcome.ok ? outcome.value : outcome.error.code;
}

function resolvedLabel(outcome: CoverageResolution): string {
  return outcome.ok ? 'resolved' : outcome.error.code;
}

function triedPathsInOrder(paths: ReadonlyArray<string>): boolean {
  if (paths.length !== 2) return false;
  const [first, second] = paths;
  if (first === undefined || second === undefined) return false;
  return (
    pathEndsWith(first, '/coverage/coverage-summary.json') &&
    pathEndsWith(second, '/openspec/coverage-summary.json')
  );
}

function buildDiscoveryProbes(discovery: DiscoveryProbes): Probe[] {
  return [
    probe(
      discovery.first.ok && pathEndsWith(discovery.first.value, '/coverage/coverage-summary.json'),
      `with both summaries present the c8 wrapper default wins (${resolvedOrCode(discovery.first)})`
    ),
    probe(
      discovery.second.ok &&
        pathEndsWith(discovery.second.value, '/openspec/coverage-summary.json'),
      `with only the openspec summary present the override is used (${resolvedOrCode(discovery.second)})`
    ),
    probe(
      !discovery.neither.ok && discovery.neither.error.code === 'missing',
      `with neither summary present resolution fails (${resolvedLabel(discovery.neither)})`
    ),
    probe(
      triedPathsInOrder(discovery.triedPaths),
      `the tried-path list reports the fixed order (${discovery.triedPaths.join(' | ') || 'none'})`
    )
  ];
}

function buildJ15Probes(
  sourceFileCount: number,
  missingCount: number,
  discovery: DiscoveryProbes,
  mapping: MappingProbes
): Probe {
  return combineProbes([
    probe(missingCount === 0, `baseline sourceFiles present (${sourceFileCount})`),
    ...buildDiscoveryProbes(discovery),
    probe(
      mapping.withBlock.present && mapping.withBlock.rows.length === 1,
      `a ## Capability Mapping block parses to one row (present=${String(mapping.withBlock.present)} rows=${String(mapping.withBlock.rows.length)})`
    ),
    probe(
      !mapping.withoutBlock.present && mapping.withoutBlock.rows.length === 0,
      'a proposal without the block is reported as absent, not guessed'
    )
  ]);
}

/**
 * Behavioural probe of the fixed coverage-summary discovery order.
 *
 * The previous version listed three openspec files and passed if any of them
 * mentioned "Capability Mapping" AND "coverage" — the string "coverage" appears
 * in `coverage-evidence-reader.ts` from its own filename.
 *
 * Here the real resolver is driven against a tmp project where BOTH candidate
 * files exist, then only the second, then neither. Only a resolver that honours
 * the documented order can produce `coverage/` → `openspec/` → missing.
 */
export async function runJ15Contract(ctx: GuardContext): Promise<GuardRunResult> {
  const row = requireBaselineRow(ctx);
  const missing = missingSourceFiles(ctx, row);

  const root = mkdtempSync(join(tmpdir(), 'cbl-J15-'));
  try {
    const discovery = await exerciseDiscovery(root);
    const mapping = await exerciseMapping(root);
    const result = buildJ15Probes(row.sourceFiles.length, missing.length, discovery, mapping);

    const artifact = row.sourceFiles[0] ?? 'src/services/openspec/coverage-evidence-reader.ts';
    if (result.ok) return pass(ctx, artifact);
    return fail(ctx, artifact, {
      before:
        'coverage-summary discovery order is coverage/ then openspec/, and the Capability Mapping block is parsed not guessed',
      after: result.detail,
      reason:
        'J15 invariant broken: the coverage evidence discovery order or the Capability Mapping parse changed'
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
