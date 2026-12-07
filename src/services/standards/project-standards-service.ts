import { homedir as osHomedir } from 'node:os';
import { detectProjectContext } from './project-context.js';
import {
  CANONICAL_RULES_ROOT,
  createCanonicalTemplates,
  createLegacyOneXTemplates,
  LEGACY_RULES_ROOT
} from './standards-templates.js';
import {
  buildConstitutionUpdate,
  DEFAULT_CONSTITUTION,
  summarizeConstitutionUpdate
} from './standards-constitution.js';
import { hasThickOneXClaudeRules } from './standards-files.js';
import { detectProjectScripts } from './project-scripts.js';
import {
  applyUpdateWrites,
  assertSafeStandardsRoot,
  buildWrite,
  normalizeRoot
} from './project-standards-service-safety.js';
import { detectLanguageInternal, parseLanguage } from './project-standards-service-detect.js';
import type {
  ProjectStandardsInitOptions,
  ProjectStandardsInitPlan,
  ProjectStandardsInitResult,
  ProjectStandardsInitSummary,
  ProjectStandardsSource,
  ProjectStandardsUpdatePlan,
  ProjectStandardsUpdateResult,
  ProjectStandardsUpdateSummary,
  StandardsSkillPreflight,
  StandardsWrite,
  StandardsWriteStatus
} from './project-standards-service-types.js';

export { renderUiLibraryPriorityRule } from './standards-render.js';
export {
  ProjectStandardsWriteTargetError,
  type ProjectStandardsInitOptions,
  type ProjectStandardsInitPlan,
  type ProjectStandardsInitResult,
  type ProjectStandardsInitSummary,
  type ProjectStandardsSource,
  type ProjectStandardsUpdatePlan,
  type ProjectStandardsUpdateResult,
  type ProjectStandardsUpdateSummary,
  type ProjectStandardsWriteTargetReason,
  type StandardsLanguage,
  type StandardsSkillPreflight,
  type StandardsWrite,
  type StandardsWriteStatus
} from './project-standards-service-types.js';
export { detectLanguage } from './project-standards-service-detect.js';

const SOURCE: ProjectStandardsSource = {
  sourceId: 'everything-claude-code',
  url: 'https://github.com/affaan-m/everything-claude-code',
  usage: 'curated-baseline-reference'
};

const SKILL_PREFLIGHT: StandardsSkillPreflight = {
  appliesTo: ['peaks-rd', 'peaks-qa', 'peaks-code'],
  summary: 'peaks-rd、peaks-qa、peaks-code 进入代码仓工作流时自动 preflight 项目规范。'
};

export function createProjectStandardsInitPlan(
  options: ProjectStandardsInitOptions
): ProjectStandardsInitPlan {
  const projectRoot = normalizeRoot(options.projectRoot);
  assertSafeStandardsRoot(projectRoot);
  const language =
    options.language === undefined
      ? detectLanguageInternal(projectRoot)
      : parseLanguage(options.language);
  const ctx = detectProjectContext(projectRoot);
  const scripts = detectProjectScripts(projectRoot);
  const constitution = options.constitution ?? DEFAULT_CONSTITUTION;
  // Default to the 2.0 canonical layout (`.peaks/standards/`).
  // If the consumer project still carries a 1.x "thick" `.claude/rules/`
  // tree, fall back to the legacy 1.x path so the operator's existing
  // rules are never silently overwritten — the caller should follow up
  // with `peaks standards migrate --from-claude-rules` to migrate them
  // to 2.0.
  const useLegacyOneXLayout = hasThickOneXClaudeRules(projectRoot);
  const rulesRoot = useLegacyOneXLayout ? LEGACY_RULES_ROOT : CANONICAL_RULES_ROOT;
  const templates = useLegacyOneXLayout
    ? createLegacyOneXTemplates({ constitution, language, ctx, scripts })
    : createCanonicalTemplates({ constitution, language, ctx, scripts });
  const constitutionUpdate = buildConstitutionUpdate({
    projectRoot,
    constitution,
    language,
    scripts,
    rulesRoot
  });
  const plannedWrites = templates.map((template) =>
    buildWrite(projectRoot, template, constitutionUpdate)
  );

  return {
    apply: options.apply ?? false,
    projectRoot,
    language,
    source: SOURCE,
    skillPreflight: SKILL_PREFLIGHT,
    constitution,
    rulesRoot,
    constitutionUpdate,
    plannedWrites
  };
}

export function createProjectStandardsUpdatePlan(
  options: ProjectStandardsInitOptions
): ProjectStandardsUpdatePlan {
  // The init plan already carries the constitution write plan `update` applies.
  return createProjectStandardsInitPlan(options);
}

export function executeProjectStandardsInit(
  options: ProjectStandardsInitOptions
): ProjectStandardsInitResult {
  // ONE writer for both verbs. `init` and `update` differ in what they
  // REPORT, not in what they write: both plan the constitution with the same
  // four-state planner, so a downstream project that already has an AGENTS.md
  // and a CLAUDE.md receives the missing managed block and the missing
  // `@AGENTS.md` pointer from EITHER command — and the same result.
  const { writtenFiles, plannedWrites, ...plan } = executeProjectStandardsUpdate(options);
  return { ...plan, plannedWrites, writtenFiles };
}

/**
 * The planned-write statuses after the constitution files were applied.
 *
 * A constitution file takes the status the update gave it; a rules file
 * takes `written` when this run wrote it; everything else keeps its plan
 * status.
 */
function mergePlannedWriteStatuses(input: {
  readonly plannedWrites: readonly StandardsWrite[];
  readonly bodyPath: string;
  readonly bodyStatus: StandardsWriteStatus;
  readonly pointerPath: string | null;
  readonly pointerStatus: StandardsWriteStatus | null;
  readonly writtenFiles: readonly string[];
}): StandardsWrite[] {
  return input.plannedWrites.map((write) => {
    if (write.relativePath === input.bodyPath) return { ...write, status: input.bodyStatus };
    if (input.pointerPath !== null && write.relativePath === input.pointerPath) {
      return { ...write, status: input.pointerStatus ?? write.status };
    }
    if (input.writtenFiles.includes(write.relativePath)) {
      return { ...write, status: 'written' as const };
    }
    return write;
  });
}

export function executeProjectStandardsUpdate(
  options: ProjectStandardsInitOptions
): ProjectStandardsUpdateResult {
  const plan = createProjectStandardsUpdatePlan(options);
  const writtenFiles: string[] = [];
  const appendedFiles: string[] = [];
  const pointerPlan = plan.constitutionUpdate.pointer;
  const reviewSuggestions = [
    ...plan.constitutionUpdate.body.reviewSuggestions,
    ...(pointerPlan === null ? [] : pointerPlan.reviewSuggestions)
  ];
  const resolveHomedir = options.resolveHomedir ?? osHomedir;
  let bodyStatus = plan.constitutionUpdate.body.status;
  let pointerStatus = pointerPlan === null ? null : pointerPlan.status;

  if (plan.apply) {
    const applied = applyUpdateWrites({ plan, writtenFiles, appendedFiles, resolveHomedir });
    bodyStatus = applied.bodyStatus;
    pointerStatus = applied.pointerStatus;
  }

  const bodyPath = plan.constitutionUpdate.body.relativePath;
  const pointerPath = pointerPlan === null ? null : pointerPlan.relativePath;
  const plannedWrites = mergePlannedWriteStatuses({
    plannedWrites: plan.plannedWrites,
    bodyPath,
    bodyStatus,
    pointerPath,
    pointerStatus,
    writtenFiles
  });

  return {
    ...plan,
    constitutionUpdate: {
      body: { ...plan.constitutionUpdate.body, status: bodyStatus },
      pointer:
        pointerPlan === null
          ? null
          : { ...pointerPlan, status: pointerStatus ?? pointerPlan.status }
    },
    plannedWrites,
    writtenFiles,
    appendedFiles,
    reviewSuggestions
  };
}

export function summarizeProjectStandardsInitResult(
  result: ProjectStandardsInitResult
): ProjectStandardsInitSummary {
  return {
    apply: result.apply,
    projectRoot: result.projectRoot,
    language: result.language,
    source: result.source,
    skillPreflight: result.skillPreflight,
    plannedWrites: result.plannedWrites.map((write) => ({
      relativePath: write.relativePath,
      status: write.status
    })),
    writtenFiles: result.writtenFiles,
    skippedFiles: result.plannedWrites
      .filter((write) => write.status === 'existing')
      .map((write) => write.relativePath),
    reviewSuggestions: result.reviewSuggestions
  };
}

export function summarizeProjectStandardsUpdateResult(
  result: ProjectStandardsUpdateResult
): ProjectStandardsUpdateSummary {
  return {
    apply: result.apply,
    projectRoot: result.projectRoot,
    language: result.language,
    source: result.source,
    skillPreflight: result.skillPreflight,
    plannedWrites: result.plannedWrites.map((write) => ({
      relativePath: write.relativePath,
      status: write.status
    })),
    writtenFiles: result.writtenFiles,
    appendedFiles: result.appendedFiles,
    skippedFiles: result.plannedWrites
      .filter((write) => write.status === 'existing')
      .map((write) => write.relativePath),
    reviewSuggestions: result.reviewSuggestions,
    constitutionUpdate: summarizeConstitutionUpdate(result.constitutionUpdate)
  };
}
