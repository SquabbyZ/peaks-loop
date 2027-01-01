import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PLUGINS } from '../../doctor/doctor-service/plugin-registry.js';
import { proposeFromDoctor } from '../../openspec/openspec-propose-from-doctor-service.js';
import type { GuardContext, GuardRunResult } from '../types.js';
import {
  combineProbes,
  fail,
  missingSourceFiles,
  pass,
  probe,
  requireBaselineRow
} from './_shared.js';

const CHECKS_DIR = ['src', 'services', 'doctor', 'doctor-service', 'checks'];
const LEGACY_SHIM = ['src', 'services', 'doctor', 'doctor-service.ts'];
const FROZEN_CLOCK = (): string => '2020-01-01T00:00:00.000Z';
const MAX_REPORTED_SHIM_LOGIC = 3;

/** Strip block + line comments so only executable lines remain. */
function executableLines(source: string): ReadonlyArray<string> {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((line) => line.replace(/\/\/.*$/, '').trim())
    .filter((line) => line.length > 0);
}

/**
 * Constructs a re-export-only shim must not contain. `export * from` /
 * `export { a, b } from` / `export type { ... }` are the only allowed forms;
 * anything below means logic moved back into the legacy path.
 */
const FORBIDDEN_SHIM_PATTERNS: ReadonlyArray<RegExp> = [
  /\bfunction\b/,
  /\breturn\b/,
  /\bif\s*\(/,
  /\bfor\s*\(/,
  /\bwhile\s*\(/,
  /\bconst\s+\w+\s*=/,
  /=>\s*\{/
];

interface DoctorTreeProbes {
  checkCount: number;
  pluginCount: number;
  uniquePluginCount: number;
  shimIsReexportOnly: boolean;
  shimLineCount: number;
  shimLogic: ReadonlyArray<string>;
}

function inspectDoctorTree(projectRoot: string): DoctorTreeProbes {
  const checksDirAbs = join(projectRoot, ...CHECKS_DIR);
  const checkFiles = existsSync(checksDirAbs)
    ? readdirSync(checksDirAbs).filter((f) => f.endsWith('.ts'))
    : [];
  const pluginIds = PLUGINS.map((p) => p.name);
  const uniquePluginIds = new Set(pluginIds);

  const shimAbs = join(projectRoot, ...LEGACY_SHIM);
  const shimSource = existsSync(shimAbs) ? readFileSync(shimAbs, 'utf8') : '';
  const shimLines = executableLines(shimSource);
  const shimLogic = shimLines.filter((line) => FORBIDDEN_SHIM_PATTERNS.some((re) => re.test(line)));
  const shimReexports = /export\s+(\*|\{[\s\S]*?\}|type\s*\{[\s\S]*?\})\s*from\s*'/.test(
    shimSource
  );
  const shimIsReexportOnly = shimLines.length > 0 && shimLogic.length === 0 && shimReexports;

  return {
    checkCount: checkFiles.length,
    pluginCount: PLUGINS.length,
    uniquePluginCount: uniquePluginIds.size,
    shimIsReexportOnly,
    shimLineCount: shimLines.length,
    shimLogic
  };
}

interface ProposalProbes {
  firstChangeId: string;
  firstCreated: boolean;
  proposalMentionsFinding: boolean;
  secondCreated: boolean;
}

function exerciseProposals(root: string): ProposalProbes {
  const finding = {
    id: 'L3:l3-memory-health',
    rule: 'r',
    detail: 'd',
    severity: 'fail' as const
  };
  const first = proposeFromDoctor({ projectRoot: root, finding, clock: FROZEN_CLOCK });
  const second = proposeFromDoctor({ projectRoot: root, finding, clock: FROZEN_CLOCK });
  const proposalMentionsFinding = existsSync(first.proposalPath)
    ? readFileSync(first.proposalPath, 'utf8').includes(finding.id)
    : false;
  return {
    firstChangeId: first.changeId,
    firstCreated: first.created === true,
    proposalMentionsFinding,
    secondCreated: second.created === false
  };
}

/**
 * Behavioural probe of "doctor checks live under a code-driven fixed-registry
 * tree, and each openspec change is generated from a real doctor finding".
 *
 * The previous version listed doctor/audit/openspec files and passed if any of
 * them mentioned "doctor", "audit", "openspec" or "health" — `doctor-service.ts`
 * satisfies that from its own filename.
 *
 * The `checks/` directory is counted, not merely read: it must contain ONLY
 * check modules, because `PLUGINS.length === <its file count>` is the
 * invariant — a helper placed there reads as a check with no registered
 * plugin, which is how a pure hoist silently broke this gate.
 */
export async function runJ11Contract(ctx: GuardContext): Promise<GuardRunResult> {
  const row = requireBaselineRow(ctx);
  const missing = missingSourceFiles(ctx, row);

  const tree = inspectDoctorTree(ctx.projectRoot);

  const root = mkdtempSync(join(tmpdir(), 'cbl-J11-'));
  try {
    const proposals = exerciseProposals(root);

    const result = combineProbes([
      probe(missing.length === 0, `baseline sourceFiles present (${row.sourceFiles.length})`),
      probe(
        tree.checkCount > 0 && tree.pluginCount === tree.checkCount,
        `the plugin registry enumerates every check module (${String(tree.pluginCount)} plugins / ${String(tree.checkCount)} checks)`
      ),
      probe(
        tree.uniquePluginCount === tree.pluginCount,
        `plugin ids are unique (${String(tree.uniquePluginCount)}/${String(tree.pluginCount)})`
      ),
      probe(
        tree.shimIsReexportOnly,
        `the legacy doctor-service.ts shim holds no logic (${String(tree.shimLineCount)} executable lines, ${String(tree.shimLogic.length)} with logic${tree.shimLogic.length > 0 ? `: ${tree.shimLogic.slice(0, MAX_REPORTED_SHIM_LOGIC).join(' | ')}` : ''})`
      ),
      probe(
        proposals.firstChangeId === '2020-01-01-fix-l3-l3-memory-health',
        `the change id is derived from the doctor finding (${proposals.firstChangeId})`
      ),
      probe(proposals.firstCreated, 'the first proposal is created'),
      probe(proposals.proposalMentionsFinding, 'the proposal names the originating finding id'),
      probe(
        proposals.secondCreated,
        'regenerating from the same finding is idempotent (created=false)'
      )
    ]);

    const artifact = row.sourceFiles[0] ?? 'src/services/doctor/doctor-service/index.ts';
    if (result.ok) return pass(ctx, artifact);
    return fail(ctx, artifact, {
      before:
        'doctor checks are a code-driven fixed-registry tree and openspec changes come from real findings',
      after: result.detail,
      reason:
        'J11 invariant broken: the doctor check registry or the finding-to-change conversion no longer holds'
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
