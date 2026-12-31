// src/cli/lazy-routes.ts
//
// The single source of truth for the CLI fast path: each top-level command maps
// to the dynamic import(s) that register the exact command tree the full
// program would build. Entries that attach nested subcommands to a shared parent
// list every contributing module in registration order so `<cmd> --help` is
// byte-identical to the full program.
//
// Anything not listed here falls back to the full program in `program.ts`.

import { repoRoot } from 'peaks-loop-shared/paths';

import {
  capabilityGroup,
  coreSession,
  coreSkill,
  loadSequence,
  loopEval,
  one,
  playwrightGroup,
  stratTactGroup,
  superCommands,
  userTouchpoints,
  workflowGroup,
  type CommandRegistrar,
  type LazyRouteLoader
} from './lazy-loader.js';

export type { CommandRegistrar, LazyRouteLoader } from './lazy-loader.js';

export const LAZY_COMMAND_ROUTES: Readonly<Record<string, LazyRouteLoader>> = {
  adapter: one(() => import('./commands/adapter-commands-s2a.js'), 'registerAdapterS2ACommands'),
  api: one(() => import('./commands/api-check-commands.js'), 'registerApiCheckCommands'),
  artifacts: one(() => import('./commands/core/artifacts-command.js'), 'registerArtifactsCommand'),
  ask: superCommands,
  asset: one(() => import('./commands/asset-commands.js'), 'registerAssetCommands'),
  audit: one(() => import('./commands/audit-commands.js'), 'registerAuditCommands'),
  autonomous: workflowGroup,
  'autonomous-resume': workflowGroup,
  'autonomous-swarm': workflowGroup,
  baseline: one(() => import('./commands/baseline-commands.js'), 'registerBaselineCommands'),
  batch: one(() => import('./commands/batch-commands.js'), 'registerBatchCommands'),
  bee: one(() => import('./commands/bee-commands.js'), 'registerBeeCommands'),
  'best-practice-scan': one(
    () => import('./commands/best-practice-scan-command.js'),
    'registerBestPracticeScanCommand'
  ),
  binding: one(() => import('./commands/core/binding-commands.js'), 'registerBindingCommands'),
  browser: playwrightGroup,
  capabilities: capabilityGroup,
  capability: capabilityGroup,
  changeset: one(() => import('./commands/changeset-commands.js'), 'registerChangesetCommands'),
  check: superCommands,
  classify: one(
    () => import('./commands/governance-classify-contract-commands.js'),
    'registerClassifyCommands'
  ),
  code: one(() => import('./commands/code-commands.js'), 'registerCodeCommands'),
  'code-gate': one(() => import('./commands/code-gate-command.js'), 'registerCodeGateCommand'),
  'code-review': one(
    () => import('./commands/code-review-commands.js'),
    'registerCodeReviewCommands'
  ),
  codegraph: one(() => import('./commands/codegraph-commands.js'), 'registerCodegraphCommands'),
  comments: one(() => import('./commands/comments-commands.js'), 'registerCommentsCommands'),
  'commit-boundary-actions': userTouchpoints,
  compact: one(() => import('./commands/compact-command.js'), 'registerCompactCommands'),
  'complexity-estimate': one(
    () => import('./commands/complexity-commands.js'),
    'registerComplexityCommands'
  ),
  config: capabilityGroup,
  container: one(() => import('./commands/container-commands.js'), 'registerContainerCommand'),
  context: one(() => import('./commands/context-commands.js'), 'registerContextCommands'),
  contract: one(
    () => import('./commands/governance-classify-contract-commands.js'),
    'registerContractCommands'
  ),
  cron: one(() => import('./commands/cron-commands.js'), 'registerCronCommand'),
  'cron-scheduler': one(
    () => import('./commands/cron-scheduler-commands.js'),
    'registerCronSchedulerCommand'
  ),
  dashboard: one(() => import('./commands/dashboard-commands.js'), 'registerDashboardCommands'),
  db: one(() => import('./commands/db-check-commands.js'), 'registerDbCheckCommands'),
  design: loadSequence(
    one(() => import('./commands/design-commands.js'), 'registerDesignCommands'),
    one(
      () => import('./commands/design-capabilities-command.js'),
      'registerDesignCapabilitiesCommand'
    ),
    one(() => import('./commands/design-fidelity-command.js'), 'registerDesignFidelityCommand'),
    one(() => import('./commands/design-prototype-command.js'), 'registerDesignPrototypeCommand'),
    one(() => import('./commands/design-system-command.js'), 'registerDesignSystemCommand'),
    one(() => import('./commands/design-template-command.js'), 'registerDesignTemplateCommand')
  ),
  doc: one(() => import('./commands/doc-commands.js'), 'registerDocCommands'),
  doctor: one(() => import('./commands/core/doctor-command.js'), 'registerDoctorCommand'),
  e2e: one(() => import('./commands/e2e-verify.js'), 'registerE2EVerifyCommand'),
  ecc: one(() => import('./commands/ecc-commands.js'), 'registerEccCommands'),
  evaluate: one(() => import('./commands/evaluate-command.js'), 'registerEvaluationCommand'),
  evidence: one(() => import('./commands/evidence-commands.js'), 'registerEvidenceCommands'),
  evolution: one(() => import('./commands/evolution-commands.js'), 'registerEvolutionCommands'),
  exec: one(() => import('./commands/exec-commands.js'), 'registerExecCommands'),
  feedback: one(() => import('./commands/feedback-commands.js'), 'registerFeedbackCommands'),
  feishu: one(() => import('./commands/feishu-commands.js'), 'registerFeishuCommands'),
  fixture: one(() => import('./commands/fixture-commands.js'), 'registerFixtureCommands'),
  fork: one(() => import('./commands/fork-commands.js'), 'registerForkCommands'),
  'fresh-context': one(
    () => import('./commands/fresh-context-commands.js'),
    'registerFreshContextCommands'
  ),
  gate: one(() => import('./commands/gate-commands.js'), 'registerGateCommands'),
  'gate-classify': userTouchpoints,
  goal: one(() => import('./commands/loop-commands.js'), 'registerLoopCommands'),
  handoff: one(() => import('./commands/handoff-commands.js'), 'registerHandoffCommands'),
  heartbeat: one(() => import('./commands/heartbeat-commands.js'), 'registerHeartbeatCommand'),
  hook: one(() => import('./commands/hook-handle.js'), 'registerHookHandleCommand'),
  hooks: one(() => import('./commands/hooks-commands.js'), 'registerHooksCommands'),
  ide: one(() => import('./commands/ide-commands.js'), 'registerIdeCommands'),
  impact: one(() => import('./commands/impact-commands.js'), 'registerImpactCommands'),
  job: loadSequence(
    one(() => import('./commands/job-commands.js'), 'registerJobCommands'),
    one(() => import('./commands/job-add-slice-command.js'), 'registerJobAddSliceCommand')
  ),
  learn: superCommands,
  'lease-metrics': one(
    () => import('./commands/lease-metrics-commands.js'),
    'registerLeaseMetricsCommand'
  ),
  'lease-stats': one(
    () => import('./commands/lease-stats-commands.js'),
    'registerLeaseStatsCommand'
  ),
  'legacy-detect': one(() => import('./commands/legacy-commands.js'), 'registerLegacyCommands'),
  lint: one(() => import('./commands/lint-commands.js'), 'registerLintCommands'),
  log: one(() => import('./commands/log-commands.js'), 'registerLogCommands'),
  loop: loadSequence(
    one(() => import('./commands/loop-commands.js'), 'registerLoopCommands'),
    loopEval
  ),
  make: superCommands,
  mcp: one(() => import('./commands/mcp-commands.js'), 'registerMcpCommands'),
  memory: one(() => import('./commands/core/memory-command.js'), 'registerMemoryCommand'),
  mut: one(() => import('./commands/mut-commands.js'), 'registerMutCommands'),
  observability: one(
    () => import('./commands/observability-commands.js'),
    'registerObservabilityCommands'
  ),
  openspec: one(() => import('./commands/openspec-commands.js'), 'registerOpenSpecCommands'),
  'outer-cache': one(
    () => import('./commands/outer-cache-commands.js'),
    'registerOuterCacheCommands'
  ),
  perf: one(() => import('./commands/perf-commands.js'), 'registerPerfCommands'),
  'perf-audit': one(() => import('./commands/perf-audit-commands.js'), 'registerPerfAuditCommands'),
  playwright: playwrightGroup,
  polyrepo: one(() => import('./commands/polyrepo-commands.js'), 'registerPolyrepoCommands'),
  prd: loadSequence(
    one(() => import('./commands/prd-commands.js'), 'registerPrdCommands'),
    one(() => import('./commands/prd-blocks-commands.js'), 'registerPrdBlocksCommands')
  ),
  preferences: one(
    () => import('./commands/preferences-commands.js'),
    'registerPreferencesCommands'
  ),
  'prepare-final-review': one(
    () => import('./commands/final-review-commands.js'),
    'registerFinalReviewCommands'
  ),
  profile: one(() => import('./commands/core/profile-command.js'), 'registerProfileCommand'),
  project: one(() => import('./commands/project-commands.js'), 'registerProjectCommands'),
  proxy: one(() => import('./commands/core/proxy-command.js'), 'registerProxyCommand'),
  qa: one(() => import('./commands/qa-commands.js'), 'registerQaCommands'),
  quality: one(() => import('./commands/quality-commands.js'), 'registerQualityCommands'),
  race: one(() => import('./commands/race-commands.js'), 'registerRaceCommands'),
  recommend: workflowGroup,
  refactor: workflowGroup,
  release: one(() => import('./commands/release-commands.js'), 'registerReleaseCommands'),
  request: one(() => import('./commands/request-commands.js'), 'registerRequestCommands'),
  retrospective: one(
    () => import('./commands/retrospective-commands.js'),
    'registerRetrospectiveCommands'
  ),
  reviewer: one(() => import('./commands/reviewer-commands.js'), 'registerReviewerCommands'),
  role: one(() => import('./commands/role-commands.js'), 'registerRoleCommands'),
  route: workflowGroup,
  run: superCommands,
  runtime: one(() => import('./commands/runtime-commands.js'), 'registerRuntimeCommands'),
  sc: capabilityGroup,
  scan: loadSequence(
    one(() => import('./commands/scan-commands.js'), 'registerScanCommands'),
    one(() => import('./commands/api-diff-commands.js'), 'registerApiDiffCommands')
  ),
  'security-audit': one(
    () => import('./commands/security-audit-commands.js'),
    'registerSecurityAuditCommands'
  ),
  session: loadSequence(
    coreSession,
    one(() => import('./commands/primer-command.js'), 'registerPrimerCommand'),
    one(() => import('./commands/reinject-command.js'), 'registerReinjectCommand')
  ),
  shadcn: one(() => import('./commands/shadcn-commands.js'), 'registerShadcnCommands'),
  share: superCommands,
  skill: loadSequence(
    coreSkill,
    one(
      () => import('./commands/skill-loop-engineering-readiness-commands.js'),
      'registerSkillLoopEngineeringReadinessCommands'
    ),
    one(() => import('./commands/sediment-commands.js'), 'registerSedimentCommands'),
    one(() => import('./commands/adapter-commands.js'), 'registerAdapterCommands')
  ),
  'skill:visibility': async () => {
    const { registerSkillVisibilityCommand } = await import('./commands/skill-visibility.js');
    return [(program) => registerSkillVisibilityCommand(program, repoRoot)];
  },
  'skills:audit-conformance': one(
    () => import('./commands/skill-conformance-commands.js'),
    'registerSkillConformanceCommands'
  ),
  slice: one(() => import('./commands/slice-commands.js'), 'registerSliceCommands'),
  'slice-integrate': one(
    () => import('./commands/slice-integrate-commands.js'),
    'registerSliceIntegrateCommands'
  ),
  smoke: one(() => import('./commands/smoke-commands.js'), 'registerSmokeCommands'),
  sop: one(() => import('./commands/sop-commands.js'), 'registerSopCommands'),
  'spill-demo': one(() => import('./commands/spill-demo-command.js'), 'registerSpillDemoCommand'),
  standards: one(() => import('./commands/core/standards-command.js'), 'registerStandardsCommand'),
  status: superCommands,
  statusline: one(() => import('./commands/statusline-commands.js'), 'registerStatusLineCommands'),
  strat: stratTactGroup,
  'sub-agent': loadSequence(
    one(() => import('./commands/sub-agent-commands.js'), 'registerSubAgentCommands'),
    one(
      () => import('./commands/sub-agent-shutdown-commands.js'),
      'registerSubAgentShutdownCommands'
    )
  ),
  'sub-agent-dispatch-guard': one(
    () => import('./commands/sub-agent-dispatch-guard.js'),
    'registerSubAgentDispatchGuard'
  ),
  swarm: workflowGroup,
  'swarm-plan': workflowGroup,
  tact: stratTactGroup,
  tech: workflowGroup,
  'tech-plan': workflowGroup,
  'tech-status': workflowGroup,
  terminal: one(() => import('./commands/terminal-commands.js'), 'registerTerminalCommands'),
  test: one(() => import('./commands/test-commands.js'), 'registerTestCommands'),
  'user-touchpoints': userTouchpoints,
  'vendor-detect': one(() => import('./commands/vendor-detect.js'), 'registerVendorDetectCommand'),
  verdict: one(
    () => import('./commands/verdict-aggregate-command.js'),
    'registerVerdictAggregateCommands'
  ),
  version: superCommands,
  web: one(() => import('./commands/web-commands.js'), 'registerWebCommands'),
  workflow: loadSequence(
    workflowGroup,
    one(() => import('./commands/workflow-plan-commands.js'), 'registerWorkflowPlanCommands'),
    loopEval
  ),
  workspace: one(() => import('./commands/workspace-commands.js'), 'registerWorkspaceCommands'),
  worktree: one(() => import('./commands/worktree-auth-commands.js'), 'registerWorktreeAuthCommand')
};

export function isLazyRoutableCommand(name: string): boolean {
  return Object.prototype.hasOwnProperty.call(LAZY_COMMAND_ROUTES, name);
}

/** Resolve a routed command to its registrar list (empty when not routable). */
export async function loadCommandRegistrars(name: string): Promise<readonly CommandRegistrar[]> {
  const loader = LAZY_COMMAND_ROUTES[name];
  return loader === undefined ? [] : loader();
}
