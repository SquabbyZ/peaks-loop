import type { Command } from 'commander';
import type { ProgramIO } from '../cli-helpers.js';

import { registerAdapterCommands } from './adapter-commands.js';
import { registerAdapterS2ACommands } from './adapter-commands-s2a.js';
import { registerAssetCommands } from './asset-commands.js';
import { registerAuditCommands } from './audit-commands.js';
import { registerBatchCommands } from './batch-commands.js';
import { registerBaselineCommands } from './baseline-commands.js';
import { registerBeeCommands } from './bee-commands.js';
import { registerBestPracticeScanCommand } from './best-practice-scan-command.js';
import { registerCapabilityWorkerConfigAndSCCommands } from './capability-worker-config-sc-commands.js';
import { registerCodeCommands } from './code-commands.js';
import { registerCodeGateCommand } from './code-gate-command.js';
import { registerDashboardCommands } from './dashboard-commands.js';
import { registerDesignCapabilitiesCommand } from './design-capabilities-command.js';
import { registerDesignCommands } from './design-commands.js';
import { registerDesignFidelityCommand } from './design-fidelity-command.js';
import { registerDesignPrototypeCommand } from './design-prototype-command.js';
import { registerDesignSystemCommand } from './design-system-command.js';
import { registerDesignTemplateCommand } from './design-template-command.js';
import { registerEvaluationCommand } from './evaluate-command.js';
import { registerCodeReviewCommands } from './code-review-commands.js';
import { registerCommentsCommands } from './comments-commands.js';
import { registerCodegraphCommands } from './codegraph-commands.js';
import { registerCompactCommands } from './compact-command.js';
import { registerComplexityCommands } from './complexity-commands.js';
import { registerContextCommands } from './context-commands.js';
import { registerCoreAndArtifactCommands } from './core-artifact-commands.js';
import { registerDocCommands } from './doc-commands.js';
import { registerE2EVerifyCommand } from './e2e-verify.js';
import { registerEccCommands } from './ecc-commands.js';
import { registerEvolutionCommands } from './evolution-commands.js';
import { registerEvidenceCommands } from './evidence-commands.js';
import { registerFeedbackCommands } from './feedback-commands.js';
import { registerFeishuCommands } from './feishu-commands.js';
import { registerFinalReviewCommands } from './final-review-commands.js';
import { registerFixtureCommands } from './fixture-commands.js';
import { registerForkCommands } from './fork-commands.js';
import { registerFreshContextCommands } from './fresh-context-commands.js';
import { registerGateCommands } from './gate-commands.js';
import {
  registerClassifyCommands,
  registerContractCommands
} from './governance-classify-contract-commands.js';
import { registerHookHandleCommand } from './hook-handle.js';
import { registerHeartbeatCommand as registerHeartbeatCommands } from './heartbeat-commands.js';
import { registerHooksCommands } from './hooks-commands.js';
import { registerIdeCommands } from './ide-commands.js';
import { registerImpactCommands } from './impact-commands.js';
import { registerJobCommands } from './job-commands.js';
import { registerJobAddSliceCommand } from './job-add-slice-command.js';
import { registerLegacyCommands } from './legacy-commands.js';
import { registerLintCommands } from './lint-commands.js';
import { registerLogCommands } from './log-commands.js';
import { registerLoopCommands } from './loop-commands.js';
import { registerWorkflowEvalCommands } from './loop-eval-commands.js';
import { registerMutCommands } from './mut-commands.js';
import { registerObservabilityCommands } from './observability-commands.js';
import { registerOpenSpecCommands } from './openspec-commands.js';
import { registerOuterCacheCommands } from './outer-cache-commands.js';
import { registerPerfAuditCommands } from './perf-audit-commands.js';
import { registerPerfCommands } from './perf-commands.js';
import { registerQualityCommands } from './quality-commands.js';
import { registerPlaywrightCommands } from './playwright-commands.js';
import { registerTerminalCommands } from './terminal-commands.js';
import { registerPolyrepoCommands } from './polyrepo-commands.js';
import { registerPrdBlocksCommands } from './prd-blocks-commands.js';
import { registerPrdCommands } from './prd-commands.js';
import { registerPreferencesCommands } from './preferences-commands.js';
import { registerProjectCommands } from './project-commands.js';
import { registerChangesetCommands } from './changeset-commands.js';
import { registerQaBusinessReviewCommands } from './qa-business-review-commands.js';
import { registerQaCommands } from './qa-commands.js';
import { registerRaceCommands } from './race-commands.js';
import { registerReleaseCommands } from './release-commands.js';
import { registerRequestCommands } from './request-commands.js';
import { registerRetrospectiveCommands } from './retrospective-commands.js';
import { registerReviewerCommands } from './reviewer-commands.js';
import { registerRoleCommands } from './role-commands.js';
import { registerRuntimeCommands } from './runtime-commands.js';
import { registerScanCommands } from './scan-commands.js';
import { registerApiDiffCommands } from './api-diff-commands.js';
import { registerApiCheckCommands } from './api-check-commands.js';
import { registerDbCheckCommands } from './db-check-commands.js';
import { registerShadcnCommands } from './shadcn-commands.js';
import { registerSecurityAuditCommands } from './security-audit-commands.js';
import { registerSedimentCommands } from './sediment-commands.js';
import { registerSkillConformanceCommands } from './skill-conformance-commands.js';
import { registerSkillLoopEngineeringReadinessCommands } from './skill-loop-engineering-readiness-commands.js';
import { registerSliceCommands } from './slice-commands.js';
import { registerSliceIntegrateCommands } from './slice-integrate-commands.js';
import { registerSliceReviewCommands } from './slice-review-commands.js';
import { registerSmokeCommands } from './smoke-commands.js';
import { registerSopCommands } from './sop-commands.js';
import { registerStatusLineCommands } from './statusline-commands.js';
import { registerStratTactCommands } from './strat-tact-commands.js';
import { registerSpillDemoCommand } from './spill-demo-command.js';
import { registerSubAgentCommands } from './sub-agent-commands.js';
import { registerSubAgentShutdownCommands } from './sub-agent-shutdown-commands.js';
import { registerSubAgentDispatchGuard } from './sub-agent-dispatch-guard.js';
import { registerTestCommands } from './test-commands.js';
import { registerVendorDetectCommand } from './vendor-detect.js';
import { registerUserTouchpointCommands } from './user-touchpoint-commands.js';
import { registerVerdictAggregateCommands } from './verdict-aggregate-command.js';
import { registerWebCommands } from './web-commands.js';
import { registerWorkflowCommands } from './workflow-commands.js';
import { registerWorkflowPlanCommands } from './workflow-plan-commands.js';
import { registerWorktreeAuthCommand } from './worktree-auth-commands.js';
import { registerWorkspaceCommands } from './workspace-commands.js';

// Bivariant alias so stronger-typed register functions remain assignable
// without forcing `(...args: unknown[])` parameterization on every call.
type RegisterFn = ((program: Command) => void) | ((program: Command, io: ProgramIO) => void);
type Registration = readonly [moduleName: string, register: RegisterFn];

const NON_AUTO: ReadonlySet<string> = new Set([
  'core-artifact-commands',
  'capability-worker-config-sc-commands',
  'sub-agent-commands',
  'workspace-commands',
  'workflow-commands',
  'sop-commands',
  'skill-visibility'
]);

const REGISTRATIONS: readonly Registration[] = [
  ['core-artifact-commands', registerCoreAndArtifactCommands],
  ['workflow-commands', registerWorkflowCommands],
  ['capability-worker-config-sc-commands', registerCapabilityWorkerConfigAndSCCommands],
  ['codegraph-commands', registerCodegraphCommands],
  ['openspec-commands', registerOpenSpecCommands],
  ['perf-commands', registerPerfCommands],
  ['quality-commands', registerQualityCommands],
  ['preferences-commands', registerPreferencesCommands],
  ['project-commands', registerProjectCommands],
  ['prd-commands', registerPrdCommands],
  ['request-commands', registerRequestCommands],
  ['retrospective-commands', registerRetrospectiveCommands],
  ['scan-commands', registerScanCommands],
  ['shadcn-commands', registerShadcnCommands],
  // Registered after `scan-commands` on purpose: it attaches `scan api-diff`
  // to the existing parent instead of creating a second `scan` command.
  ['api-diff-commands', registerApiDiffCommands],
  // New top-level `api` group; `scan api-diff` above is intentionally untouched.
  ['api-check-commands', registerApiCheckCommands],
  // New top-level `db` group for the migration checker.
  ['db-check-commands', registerDbCheckCommands],
  ['slice-commands', registerSliceCommands],
  ['sop-commands', registerSopCommands],
  ['feedback-commands', registerFeedbackCommands],
  ['feishu-commands', registerFeishuCommands],
  ['fork-commands', registerForkCommands],
  ['impact-commands', registerImpactCommands],
  ['smoke-commands', registerSmokeCommands],
  ['release-commands', registerReleaseCommands],
  ['changeset-commands', registerChangesetCommands],
  ['prd-blocks-commands', registerPrdBlocksCommands],
  ['user-touchpoint-commands', registerUserTouchpointCommands],
  ['slice-review-commands', registerSliceReviewCommands],
  ['qa-business-review-commands', registerQaBusinessReviewCommands],
  ['slice-integrate-commands', registerSliceIntegrateCommands],
  ['doc-commands', registerDocCommands],
  ['legacy-commands', registerLegacyCommands],
  ['lint-commands', registerLintCommands],
  ['role-commands', registerRoleCommands],
  ['complexity-commands', registerComplexityCommands],
  ['sub-agent-commands', registerSubAgentCommands],
  ['sub-agent-shutdown-commands', registerSubAgentShutdownCommands],
  ['e2e-verify', registerE2EVerifyCommand],
  ['governance-classify-contract-commands', registerContractCommands],
  ['sub-agent-dispatch-guard', registerSubAgentDispatchGuard],
  ['gate-commands', registerGateCommands],
  ['hook-handle', registerHookHandleCommand],
  ['hooks-commands', registerHooksCommands],
  ['heartbeat-commands', registerHeartbeatCommands],
  ['statusline-commands', registerStatusLineCommands],
  ['workspace-commands', registerWorkspaceCommands],
  ['workflow-plan-commands', registerWorkflowPlanCommands],
  ['audit-commands', registerAuditCommands],
  ['final-review-commands', registerFinalReviewCommands],
  ['governance-classify-contract-commands', registerClassifyCommands],
  ['context-commands', registerContextCommands],
  ['skill-conformance-commands', registerSkillConformanceCommands],
  ['skill-loop-engineering-readiness-commands', registerSkillLoopEngineeringReadinessCommands],
  ['loop-commands', registerLoopCommands],
  ['loop-eval-commands', registerWorkflowEvalCommands],
  ['evolution-commands', registerEvolutionCommands],
  ['asset-commands', registerAssetCommands],
  ['batch-commands', registerBatchCommands],
  ['evidence-commands', registerEvidenceCommands],
  ['fresh-context-commands', registerFreshContextCommands],
  ['bee-commands', registerBeeCommands],
  ['ecc-commands', registerEccCommands],
  ['baseline-commands', registerBaselineCommands],
  ['code-review-commands', registerCodeReviewCommands],
  ['comments-commands', registerCommentsCommands],
  ['security-audit-commands', registerSecurityAuditCommands],
  ['perf-audit-commands', registerPerfAuditCommands],
  ['verdict-aggregate-command', registerVerdictAggregateCommands],
  ['log-commands', registerLogCommands],
  ['qa-commands', registerQaCommands],
  ['race-commands', registerRaceCommands],
  ['test-commands', registerTestCommands],
  ['playwright-commands', registerPlaywrightCommands],
  ['terminal-commands', registerTerminalCommands],
  ['code-commands', registerCodeCommands],
  ['code-gate-command', registerCodeGateCommand],
  ['dashboard-commands', registerDashboardCommands],
  ['design-commands', registerDesignCommands],
  // Registered right after `design-commands` on purpose: it attaches
  // `design capabilities` to the existing `design` parent (same rule as
  // `job-add-slice-command` below).
  ['design-capabilities-command', registerDesignCapabilitiesCommand],
  // Registered after `design-commands` on purpose: it attaches
  // `design fidelity` to the existing `design` parent (same rule as above).
  ['design-fidelity-command', registerDesignFidelityCommand],
  // Registered after `design-fidelity-command` on purpose: it attaches
  // `design prototype capture` to the existing `design` parent.
  ['design-prototype-command', registerDesignPrototypeCommand],
  // Registered after the prototype command: it attaches `design system inspect`
  // to the same existing `design` parent.
  ['design-system-command', registerDesignSystemCommand],
  // Registered right after the system command: it attaches `design template
  // catalog|fetch` to the same existing `design` parent.
  ['design-template-command', registerDesignTemplateCommand],
  ['evaluate-command', registerEvaluationCommand],
  ['best-practice-scan-command', registerBestPracticeScanCommand],
  ['mut-commands', registerMutCommands],
  ['strat-tact-commands', registerStratTactCommands],
  ['fixture-commands', registerFixtureCommands],
  ['reviewer-commands', registerReviewerCommands],
  ['ide-commands', registerIdeCommands],
  ['observability-commands', registerObservabilityCommands],
  ['compact-command', registerCompactCommands],
  ['job-commands', registerJobCommands],
  // Registered right after `job-commands` on purpose: it attaches
  // `job add-slice` to the existing `job` parent instead of creating a
  // second `job` group (same rule as `api-diff-commands` above).
  ['job-add-slice-command', registerJobAddSliceCommand],
  ['sediment-commands', registerSedimentCommands],
  ['adapter-commands', registerAdapterCommands],
  ['runtime-commands', registerRuntimeCommands],
  ['adapter-commands-s2a', registerAdapterS2ACommands],
  ['polyrepo-commands', registerPolyrepoCommands],
  ['worktree-auth-commands', registerWorktreeAuthCommand],
  ['session-spill-demo', registerSpillDemoCommand],
  ['outer-cache-commands', registerOuterCacheCommands],
  ['vendor-detect', registerVendorDetectCommand],
  ['web-commands', registerWebCommands]
];

function dispatchRegister(register: RegisterFn, program: Command, io: ProgramIO): void {
  if (register.length <= 1) {
    (register as (program: Command) => void)(program);
  } else {
    register(program, io);
  }
}

export function autoRegisterAllCommands(program: Command, io: ProgramIO): void {
  for (const [moduleName, register] of REGISTRATIONS) {
    if (!NON_AUTO.has(moduleName)) dispatchRegister(register, program, io);
  }
}
