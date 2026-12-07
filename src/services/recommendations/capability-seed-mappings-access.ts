import type { CapabilityLandingMapping } from './recommendation-types.js';
import { mapping } from './capability-seed-mappings-builder.js';

export const accessRepoCapabilityLandingMappings: CapabilityLandingMapping[] = [
  mapping({
    capabilityId: 'ruflo-access-repo.workflow-reference',
    sourceId: 'ruflo-access-repo',
    sourceGroup: 'access-repo',
    landingKind: 'catalog',
    target: 'peaks autonomous planning reference',
    guidance: 'Use as workflow orchestration inspiration only; Peaks owns execution boundaries.'
  }),
  mapping({
    capabilityId: 'context7.docs-lookup',
    sourceId: 'context7',
    sourceGroup: 'access-repo',
    landingKind: 'cli',
    target: 'peaks recommend',
    commandPreview: 'peaks recommend --workflow code-refactor --json',
    guidance: 'Use for current library/API documentation lookup through approved MCP access.'
  }),
  mapping({
    capabilityId: 'codegraph.project-indexing',
    sourceId: 'codegraph',
    sourceGroup: 'access-repo',
    landingKind: 'skill',
    target: 'peaks-rd',
    skillName: 'peaks-rd',
    guidance:
      'Dry-run reference only: if local indexing is explicitly approved, peaks-rd may use peaks codegraph index --project <path> before semantic analysis; generated .codegraph artifacts stay local unless explicitly approved.'
  }),
  mapping({
    capabilityId: 'codegraph.semantic-query',
    sourceId: 'codegraph',
    sourceGroup: 'access-repo',
    landingKind: 'skill',
    target: 'peaks-rd',
    skillName: 'peaks-rd',
    guidance:
      'Dry-run reference only: peaks-rd may use peaks codegraph query --project <path> <search> for project relationship evidence during RD planning when execution is approved; Peaks RD gates remain authoritative.'
  }),
  mapping({
    capabilityId: 'codegraph.impact-analysis',
    sourceId: 'codegraph',
    sourceGroup: 'access-repo',
    landingKind: 'skill',
    target: 'peaks-rd',
    skillName: 'peaks-rd',
    guidance:
      'Dry-run reference only: peaks-rd may use peaks codegraph affected --project <path> <files...> --json to inspect likely impact before slice planning and red-line checks when execution is approved.'
  }),
  mapping({
    capabilityId: 'codegraph.impact-analysis',
    sourceId: 'codegraph',
    sourceGroup: 'access-repo',
    landingKind: 'skill',
    target: 'peaks-qa',
    skillName: 'peaks-qa',
    guidance:
      'Use affected output as regression-surface evidence only; QA validation and test evidence remain authoritative.'
  }),
  mapping({
    capabilityId: 'codegraph.context-pack',
    sourceId: 'codegraph',
    sourceGroup: 'access-repo',
    landingKind: 'skill',
    target: 'peaks-rd',
    skillName: 'peaks-rd',
    guidance:
      'Dry-run reference only: peaks-rd may use peaks codegraph context --project <path> <task> to gather local evidence for RD analysis when execution is approved, without replacing standards dry-runs.'
  }),
  mapping({
    capabilityId: 'codegraph.context-pack',
    sourceId: 'codegraph',
    sourceGroup: 'access-repo',
    landingKind: 'skill',
    target: 'peaks-code',
    skillName: 'peaks-code',
    guidance:
      'Code may attach local context packs or affected summaries before role handoff so RD, QA, and TXT share the same project evidence.'
  }),
  mapping({
    capabilityId: 'codegraph.context-pack',
    sourceId: 'codegraph',
    sourceGroup: 'access-repo',
    landingKind: 'skill',
    target: 'peaks-txt',
    skillName: 'peaks-txt',
    guidance:
      'TXT may summarize recorded codegraph context packs into handoffs while treating them as supporting evidence only.'
  }),
  mapping({
    capabilityId: 'playwright-mcp.browser-validation',
    sourceId: 'playwright-mcp',
    sourceGroup: 'access-repo',
    landingKind: 'skill',
    target: 'peaks-qa',
    skillName: 'peaks-qa',
    guidance: 'Use for browser and E2E validation after user-approved app targets are available.'
  }),
  mapping({
    capabilityId: 'chrome-devtools-mcp.browser-debug',
    sourceId: 'chrome-devtools-mcp',
    sourceGroup: 'access-repo',
    landingKind: 'skill',
    target: 'peaks-ui',
    skillName: 'peaks-ui',
    guidance: 'Use for runtime UI, console, network, and performance inspection.'
  }),
  mapping({
    capabilityId: 'context-mode.context-management',
    sourceId: 'context-mode',
    sourceGroup: 'access-repo',
    landingKind: 'skill',
    target: 'peaks-txt',
    skillName: 'peaks-txt',
    guidance: 'Use only for explicit context management; durable memory requires user opt-in.'
  }),
  mapping({
    capabilityId: 'modelcontextprotocol-servers.collection',
    sourceId: 'modelcontextprotocol-servers',
    sourceGroup: 'access-repo',
    landingKind: 'catalog',
    target: 'future peaks mcp catalog',
    guidance: 'Treat as an unscanned MCP collection; do not auto-install unknown servers.'
  }),
  mapping({
    capabilityId: 'searchcode-mcp.code-search',
    sourceId: 'searchcode-mcp',
    sourceGroup: 'access-repo',
    landingKind: 'skill',
    target: 'peaks-rd',
    skillName: 'peaks-rd',
    guidance:
      'Use for external code discovery only after confirming queries do not expose secrets or private code.'
  }),
  mapping({
    capabilityId: 'mysql-mcp.database-inspection',
    sourceId: 'mysql-mcp-server',
    sourceGroup: 'access-repo',
    landingKind: 'catalog',
    target: 'database capability boundary',
    guidance:
      'Database access requires explicit credentials and confirmation before any write query.'
  }),
  mapping({
    capabilityId: 'figma-context-mcp.design-context',
    sourceId: 'figma-context-mcp',
    sourceGroup: 'access-repo',
    landingKind: 'skill',
    target: 'peaks-ui',
    skillName: 'peaks-ui',
    guidance: 'Use for design-to-code context only with user-authorized Figma access.'
  })
];
