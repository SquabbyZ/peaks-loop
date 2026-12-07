/**
 * peaks-loop v3.0.0 — Slice E.1
 *
 * Spec-as-first-class CLI backing service. Reads / writes / lints
 * `.peaks/_runtime/<sid>/loop/<rid>/spec.yaml` — the project-level
 * (third-tier) spec origin per Slice A resolver (project → global →
 * bundled). Authors may also pass an explicit path to `peaks loop spec lint`.
 *
 * Spec schema (v1):
 *   - evaluators[].kind (native EvaluatorKind)
 *   - evaluators[].gate? (Gate id or built-in "Gate …" label)
 *   - evaluators[].scope? (string)
 *   - sla[].evaluator (must match an evaluator.kind above)
 *   - sla[].maxScore (0..1; the floor above which the evaluator is
 *     considered to have held its SLA)
 *   - termination.strategy ("max-cycles" | "monotonic-violation" | "manual")
 *   - termination.maxCycles? (positive integer when strategy = max-cycles)
 *
 * Karpathy §2 Simplicity First: pure data + a single hand-rolled YAML parser.
 *
 * File budget: ≤ 800 lines.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, isAbsolute } from 'node:path';
import { getSessionDir, tryGetSessionDir } from '../session/getSessionDir.js';
import { parseSpecYaml } from './spec-yaml-parser.js';
import type {
  LoopSpec,
  SpecEvaluatorEntry,
  SpecLintReport,
  SpecOrigin,
  SpecSlaEntry,
  SpecTermination,
  SpecTerminationStrategy
} from './spec-service-types.js';

// Every existing export stays resolvable from THIS module: the shapes and
// defaults live in `spec-service-types.ts`, the builder in
// `spec-service-build.ts` and the YAML parser in `spec-yaml-parser.ts`.
export { MONOTONIC_TERMINATION, DEFAULT_MAX_CYCLES } from './spec-service-types.js';
export type {
  SpecOrigin,
  SpecEvaluatorEntry,
  SpecSlaEntry,
  SpecTerminationStrategy,
  SpecTermination,
  LoopSpec,
  SpecLintReport
};
export { buildSpec } from './spec-service-build.js';
export { parseSpecYaml };

/** Resolve a `LoopSpec` from the project-level origin. Returns
 *  `{kind:'missing'}` when no file exists. The CLI layer then chooses
 *  to bootstrap a fresh spec or fail. */
export function resolveLoopSpec(
  projectRoot: string,
  sid: string,
  rid: string
): { origin: SpecOrigin; spec: LoopSpec | null } {
  const resolved = tryGetSessionDir(projectRoot, sid);
  if (!resolved.ok) return { origin: { kind: 'missing' }, spec: null };
  const path = join(resolved.dir, 'loop', rid, 'spec.yaml');
  if (!existsSync(path)) return { origin: { kind: 'missing' }, spec: null };
  const raw = readFileSync(path, 'utf8');
  const spec = parseSpecYaml(raw, rid);
  return { origin: { kind: 'project', path }, spec };
}

/** Lint a LoopSpec — returns a report with semantic errors / warnings.
 *
 *  Refactored 2026-08-07 (PRD-002b slice 3 commit A — extract-method):
 *  the original function had complexity 14. Each validation phase now lives
 *  in its own helper, dropping the orchestrator to complexity ~5.
 *  Behavior is byte-for-byte preserved: same error/warning strings, same
 *  ordering, same return shape. */
export function lintLoopSpec(spec: LoopSpec): SpecLintReport {
  const errors: string[] = [];
  const warnings: string[] = [];
  validateSpecHeader(spec, errors);
  validateEvaluators(spec.evaluators, errors, warnings);
  validateSla(spec.sla, spec.evaluators, errors);
  validateTermination(spec.termination, errors);
  return {
    ok: errors.length === 0,
    errors,
    warnings,
    normalizedSpec: spec
  };
}

function validateSpecHeader(spec: LoopSpec, errors: string[]): void {
  if (spec.schemaVersion !== 1)
    errors.push(`unsupported schemaVersion ${String(spec.schemaVersion)} (expected 1)`);
  if (!/^[a-z][a-z0-9-]*$/.test(spec.rid))
    errors.push(`rid "${spec.rid}" must match /^[a-z][a-z0-9-]*$/`);
}

function validateEvaluators(
  evaluators: readonly SpecEvaluatorEntry[],
  errors: string[],
  warnings: string[]
): void {
  const seenKinds = new Set<string>();
  for (const ev of evaluators) {
    if (typeof ev.kind !== 'string' || ev.kind.length === 0) {
      errors.push(`evaluator with empty kind`);
      continue;
    }
    if (seenKinds.has(ev.kind)) warnings.push(`evaluator kind "${ev.kind}" duplicated`);
    seenKinds.add(ev.kind);
  }
}

function validateSla(
  sla: readonly SpecSlaEntry[],
  evaluators: readonly SpecEvaluatorEntry[],
  errors: string[]
): void {
  const evalKinds = new Set(evaluators.map((e) => e.kind));
  for (const s of sla) {
    if (!evalKinds.has(s.evaluator))
      errors.push(`sla.evaluator "${s.evaluator}" is not declared in evaluators[]`);
    if (s.maxScore < 0 || s.maxScore > 1)
      errors.push(`sla.maxScore for "${s.evaluator}" must be in [0,1] (got ${s.maxScore})`);
  }
}

function validateTermination(termination: SpecTermination, errors: string[]): void {
  if (
    termination.strategy === 'max-cycles' &&
    (termination.maxCycles === undefined || termination.maxCycles < 1)
  ) {
    errors.push(`termination.strategy=max-cycles requires maxCycles ≥ 1`);
  }
}

/** Serialize a LoopSpec to a stable YAML representation. Pure. */
export function serializeSpec(spec: LoopSpec): string {
  const lines: string[] = [];
  lines.push('---');
  lines.push('schemaVersion: 1');
  lines.push(`rid: ${spec.rid}`);
  if (spec.evaluators.length === 0) {
    lines.push('evaluators: []');
  } else {
    lines.push('evaluators:');
    for (const ev of spec.evaluators) {
      const props: string[] = [`kind: ${ev.kind}`];
      if (ev.gate !== undefined) props.push(`gate: ${ev.gate}`);
      if (ev.scope !== undefined) props.push(`scope: ${ev.scope}`);
      lines.push(`  - ${props.join(', ')}`);
    }
  }
  if (spec.sla.length === 0) {
    lines.push('sla: []');
  } else {
    lines.push('sla:');
    for (const s of spec.sla) {
      lines.push(`  - evaluator: ${s.evaluator}, maxScore: ${s.maxScore}`);
    }
  }
  lines.push('termination:');
  lines.push(`  strategy: ${spec.termination.strategy}`);
  if (spec.termination.maxCycles !== undefined) {
    lines.push(`  maxCycles: ${spec.termination.maxCycles}`);
  }
  lines.push('');
  return lines.join('\n');
}

/** Persist a LoopSpec to disk at the project-level path; ensures the
 *  parent directory exists. Returns the resolved path. */
export function persistSpec(projectRoot: string, sid: string, spec: LoopSpec): string {
  const path = join(getSessionDir(projectRoot, sid), 'loop', spec.rid, 'spec.yaml');
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, serializeSpec(spec), 'utf8');
  return path;
}

/** Lint a spec file from an explicit path — used by `peaks loop spec
 *  lint <file>`. Returns the lint report plus the parsed spec. */
export function lintSpecFile(
  filePath: string,
  expectedRid?: string
): { raw: string; spec: LoopSpec | null; report: SpecLintReport } {
  if (!existsSync(filePath)) {
    return {
      raw: '',
      spec: null,
      report: { ok: false, errors: [`spec file not found: ${filePath}`], warnings: [] }
    };
  }
  const raw = readFileSync(filePath, 'utf8');
  let rid = expectedRid ?? '';
  if (rid === '') {
    // Derive rid from the parent dir name (slice dir = rid).
    const segments = filePath.split(/[\\/]/);
    const specDir = segments[segments.length - 2] ?? '';
    rid = specDir.length > 0 ? specDir : 'spec';
  }
  try {
    const spec = parseSpecYaml(raw, rid);
    const report = lintLoopSpec(spec);
    return { raw, spec, report };
  } catch (error) {
    return {
      raw,
      spec: null,
      report: {
        ok: false,
        errors: [
          `failed to parse spec yaml: ${error instanceof Error ? error.message : String(error)}`
        ],
        warnings: []
      }
    };
  }
}

export function specPath(projectRoot: string, sid: string, rid: string): string {
  return join(getSessionDir(projectRoot, sid), 'loop', rid, 'spec.yaml');
}

/** Force a path to be inside the project root — guards against the
 *  `peaks loop spec lint <file>` flag accepting arbitrary paths. The
 *  caller decides whether the resulting abs path is in-bounds. */
export function pathIsInside(child: string, parent: string): boolean {
  const abs = isAbsolute(child) ? child : join(parent, child);
  return abs.startsWith(parent);
}
