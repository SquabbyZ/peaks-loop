/**
 * red-lines-service-findings-skills — enforcer findings derived from
 * `skills/` lint-style checks and from the audit framework's own catalog
 * integrity checks. Each collector preserves the ordering, messages and
 * best-effort catch behavior the orchestrator used inline.
 */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { EnforcerFinding, ScanWarning } from './types.js';
import {
  lintFrontmatterShape,
  lintReferenceLoadStrategy,
  lintSectionOrder,
  lintSectionShape,
  readSkillFiles,
  type SkillFile
} from './enforcers/lint-style.js';
import {
  lintNoBrokenMkdir,
  lintNoPwdSymlinkJumps,
  lintNoRelativeArchivePaths,
  lintRefPathResolves
} from './enforcers/lint-reference-integrity.js';
import {
  lintCliBackMandatorText,
  lintCliBackNoOrphanBlocking,
  lintCliBackNoOrphanMustNot
} from './enforcers/lint-cli-back.js';
import { lintNoClosingPrompt, lintNoFluff } from './enforcers/lint-output-style.js';
import { lintPeaksDoctorAcknowledged } from './enforcers/lint-workflow-shape.js';
import {
  lintRdCoverageDiscipline,
  lintRdHandoffContract
} from './enforcers/lint-rd-handoff-coverage.js';
import {
  lintCodeBlockLanguage,
  lintH1TitleRequired,
  lintH2CountLe12,
  lintApplicableTaskLevels,
  lintCrossRefResolves,
  lintLineCountLe800,
  lintLoadStrategyAlwaysCacheable,
  lintLoadStrategyMatchesSize,
  lintLoadStrategyOnDemandFallback,
  lintNoAbsolutePaths,
  lintNoBashHeredoc,
  lintNoChmod777,
  lintNoCurlPipeBash,
  lintNoFakePrompt,
  lintNoMagicNumbers,
  lintNoOrphanLink,
  lintNoSelfReference,
  lintNoSudo,
  lintOverviewNearTop,
  lintSeeAlsoSection,
  lintSkillCitesEveryReference,
  readReferenceFiles,
  type ReferenceFile
} from './enforcers/lint-reference-shape.js';
import {
  lintCatalogStability,
  lintNoOrphanCatalog,
  lintNoOrphanEnforcer,
  lintRuntimeBudget,
  readCatalogHistory
} from './enforcers/lint-audit-regression.js';
import { lintCatalogProseOnlyRatio, lintCatalogSize } from './enforcers/lint-catalog-governance.js';

interface CatalogHit {
  readonly catalogId: string;
  readonly rule: string;
  readonly file: string;
  readonly line: number;
  readonly matchedText: string;
}

function toWarnFinding(hit: CatalogHit): EnforcerFinding {
  return {
    enforcerId: hit.catalogId,
    rule: hit.rule,
    severity: 'warn',
    file: hit.file,
    detail: `line ${hit.line}: ${hit.matchedText}`
  };
}

function discoverSkillNames(skillsRoot: string, warnings: ScanWarning[]): string[] {
  const skillNames: string[] = [];
  const skippedRoots: string[] = [];
  for (const entry of readdirSync(skillsRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (entry.name.startsWith('.')) continue;
    if (!existsSync(join(skillsRoot, entry.name, 'SKILL.md'))) {
      skippedRoots.push(entry.name);
      continue;
    }
    skillNames.push(entry.name);
  }
  // A11 scope limit, declared rather than left implicit: only skills
  // with a top-level `SKILL.md` are linted. Nested roots such as
  // `skills/bee/` hold real skills (`peaks-perf-audit`, `peaks-rd`, …)
  // that the classifier DOES see (their markers appear as
  // `rl-discovered-skills-bee-*` rows) but that every Theme A–G
  // lint-style enforcer skips. A clean Theme A result therefore means
  // "clean among the linted skills", not "clean everywhere".
  for (const root of skippedRoots) {
    warnings.push({
      file: `skills/${root}`,
      message:
        'no top-level SKILL.md — this directory and every skill nested under it are skipped by all lint-style enforcers (including rl-section-hard-contracts-001); their red-line rows are unverified'
    });
  }
  return skillNames;
}

interface SkillFileFindingsInput {
  readonly skill: SkillFile;
  readonly skillsRoot: string;
  readonly refsDir: string;
  readonly refs: readonly string[];
  readonly projectRoot: string;
}

function collectSkillFileFindings(input: SkillFileFindingsInput): EnforcerFinding[] {
  const { skill, skillsRoot, refsDir, refs, projectRoot } = input;
  const lintHits = [
    ...lintSectionShape(skill),
    ...lintSectionOrder(skill),
    ...lintFrontmatterShape(skill),
    ...lintRefPathResolves(skillsRoot, skill.name, refs),
    ...lintNoBrokenMkdir(skill),
    ...lintNoPwdSymlinkJumps(skill),
    ...lintNoRelativeArchivePaths(skill),
    ...lintReferenceLoadStrategy(refsDir, refs),
    ...lintCliBackMandatorText(skill),
    ...lintCliBackNoOrphanBlocking(skill),
    ...lintCliBackNoOrphanMustNot(skill),
    ...lintNoFluff(skill),
    ...lintNoClosingPrompt(skill),
    ...lintPeaksDoctorAcknowledged(skill),
    // A10: the RD handoff gate reads the artifact, not the SKILL.md
    // sentence that promises one. See lint-rd-handoff-coverage.ts.
    ...lintRdHandoffContract(skill, projectRoot),
    ...lintRdCoverageDiscipline(skill)
  ];
  return lintHits.map(toWarnFinding);
}

function collectReferenceFileFindings(
  ref: ReferenceFile,
  refsDir: string,
  refs: readonly string[],
  skill: SkillFile
): EnforcerFinding[] {
  const refHits = [
    ...lintH1TitleRequired(ref),
    ...lintApplicableTaskLevels(ref),
    ...lintSeeAlsoSection(ref),
    ...lintCrossRefResolves(ref, refsDir, refs),
    ...lintNoSelfReference(ref),
    ...lintNoOrphanLink(ref),
    ...lintLineCountLe800(ref),
    ...lintH2CountLe12(ref),
    ...lintOverviewNearTop(ref),
    ...lintLoadStrategyOnDemandFallback(ref),
    ...lintLoadStrategyAlwaysCacheable(ref),
    ...lintNoBashHeredoc(ref),
    ...lintNoSudo(ref),
    ...lintNoCurlPipeBash(ref),
    ...lintCodeBlockLanguage(ref),
    ...lintNoFakePrompt(ref),
    ...lintNoAbsolutePaths(ref),
    ...lintNoChmod777(ref),
    ...lintNoMagicNumbers(ref),
    ...lintSkillCitesEveryReference(ref, skill),
    ...lintLoadStrategyMatchesSize(ref)
  ];
  return refHits.map(toWarnFinding);
}

function collectPerSkillFindings(
  skill: SkillFile,
  skillsRoot: string,
  projectRoot: string
): EnforcerFinding[] {
  const refsDir = join(skillsRoot, skill.name, 'references');
  const refs: string[] = existsSync(refsDir)
    ? readdirSync(refsDir).filter((f) => f.endsWith('.md'))
    : [];
  const findings = collectSkillFileFindings({
    skill,
    skillsRoot,
    refsDir,
    refs,
    projectRoot
  });
  // 7. P2-b enforcers (Slice #7 L2.4) — references/*.md
  //    shape enforcers (Themes H-K, M-P). Each enforcer
  //    walks the reference files of this skill and reports
  //    per-file hits.
  try {
    const refFiles = readReferenceFiles(skillsRoot, skill.name, refs);
    for (const ref of refFiles) {
      findings.push(...collectReferenceFileFindings(ref, refsDir, refs, skill));
    }
  } catch {
    // TODO(g2): legacy silent catch — grace: 1 minor release (v2.14.0)
    // skip — P2-b enforcers are best-effort per reference file
  }
  return findings;
}

export function collectSkillLintFindings(
  projectRoot: string,
  warnings: ScanWarning[]
): EnforcerFinding[] {
  const findings: EnforcerFinding[] = [];
  // 6. P2-a enforcers (Slice #6 L2.3) — 18 lint-style enforcers
  //    across Themes A (section), B (frontmatter), C (output
  //    style), D (CLI-back gaps), E (reference integrity),
  //    F (workflow shape), G (catalog governance). Each enforcer
  //    is a pure pattern scan; we walk `skills/` + `references/`,
  //    call the helpers, and convert LintHit[] into
  //    EnforcerFinding[]. Failures here are WARN, not FAIL —
  //    P2-a is the lint layer, not the structural gate layer.
  try {
    const skillsRoot = join(projectRoot, 'skills');
    if (!existsSync(skillsRoot)) return findings;
    const skillNames = discoverSkillNames(skillsRoot, warnings);
    const skillFiles = readSkillFiles(skillsRoot, skillNames);
    for (const skill of skillFiles) {
      findings.push(...collectPerSkillFindings(skill, skillsRoot, projectRoot));
    }
  } catch {
    // TODO(g2): legacy silent catch — grace: 1 minor release (v2.14.0)
    // skip — P2-a enforcers are best-effort; a failure here must
    // not break the audit pipeline
  }
  return findings;
}

export function collectAuditRegressionFindings(
  projectRoot: string,
  catalogSize: number,
  observedMs: number
): EnforcerFinding[] {
  // 8. P2-b Theme L — audit regression enforcers. These check
  //    the audit framework's own integrity (catalog stability,
  //    no orphan enforcers, no orphan catalog entries, runtime
  //    budget). They are the gating layer that `peaks slice check`
  //    asserts in its 5th stage.
  try {
    const auditRegressionHits = [
      ...lintCatalogStability({
        currentSize: catalogSize,
        sizeNinetyDaysAgo: readCatalogHistory(projectRoot)
      }),
      ...lintNoOrphanEnforcer(projectRoot),
      ...lintNoOrphanCatalog(),
      ...lintRuntimeBudget(projectRoot, observedMs)
    ];
    return auditRegressionHits.map(toWarnFinding);
  } catch {
    // TODO(g2): legacy silent catch — grace: 1 minor release (v2.14.0)
    // skip — audit-regression enforcers are best-effort
    return [];
  }
}

export function collectCatalogGovernanceFindings(
  catalogSize: number,
  proseOnlyCount: number
): EnforcerFinding[] {
  // P2-a Theme G: catalog governance. Two checks: catalog size and
  // prose-only ratio. Both are static checks on the catalog itself,
  // not on the project.
  try {
    const catalogSizeHits = lintCatalogSize(catalogSize);
    const ratioHits = lintCatalogProseOnlyRatio(catalogSize, proseOnlyCount);
    return [...catalogSizeHits, ...ratioHits].map(toWarnFinding);
  } catch {
    // TODO(g2): legacy silent catch — grace: 1 minor release (v2.14.0)
    // skip
    return [];
  }
}
