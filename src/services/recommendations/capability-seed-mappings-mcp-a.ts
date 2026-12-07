import type { CapabilityLandingMapping } from './recommendation-types.js';
import { mapping } from './capability-seed-mappings-builder.js';

export const mcpServerCapabilityLandingMappingsA: CapabilityLandingMapping[] = [
  mapping({
    capabilityId: 'everything-claude-code.code-review-agent',
    sourceId: 'everything-claude-code',
    sourceGroup: 'mcp-server',
    landingKind: 'skill',
    target: 'peaks-rd',
    skillName: 'peaks-rd',
    guidance: 'Use as code review capability after local diff and test evidence exist.'
  }),
  mapping({
    capabilityId: 'everything-claude-code.code-review-guidance',
    sourceId: 'everything-claude-code',
    sourceGroup: 'mcp-server',
    landingKind: 'skill',
    target: 'peaks-qa',
    skillName: 'peaks-qa',
    guidance: 'Use as project-local code review standards guidance during QA preflight.'
  }),
  mapping({
    capabilityId: 'everything-claude-code.language-standards',
    sourceId: 'everything-claude-code',
    sourceGroup: 'mcp-server',
    landingKind: 'skill',
    target: 'peaks-rd',
    skillName: 'peaks-rd',
    guidance: 'Use as curated language standards source during RD standards preflight.'
  }),
  mapping({
    capabilityId: 'everything-claude-code.security-review-agent',
    sourceId: 'everything-claude-code',
    sourceGroup: 'mcp-server',
    landingKind: 'skill',
    target: 'peaks-rd',
    skillName: 'peaks-rd',
    guidance: 'Use as security review capability after local diff and test evidence exist.'
  }),
  mapping({
    capabilityId: 'everything-claude-code.security-review-guidance',
    sourceId: 'everything-claude-code',
    sourceGroup: 'mcp-server',
    landingKind: 'skill',
    target: 'peaks-qa',
    skillName: 'peaks-qa',
    guidance: 'Use as project-local security review standards guidance during QA preflight.'
  }),
  mapping({
    capabilityId: 'andrej-karpathy-skills.guidance',
    sourceId: 'andrej-karpathy-skills',
    sourceGroup: 'mcp-server',
    landingKind: 'skill',
    target: 'peaks-rd',
    skillName: 'peaks-rd',
    guidance: 'Use as engineering guidance inspiration after project-local standards are scanned.'
  }),
  mapping({
    capabilityId: 'mattpocock-skills.product-prd-methods',
    sourceId: 'mattpocock-skills',
    sourceGroup: 'mcp-server',
    landingKind: 'skill',
    target: 'peaks-prd',
    skillName: 'peaks-prd',
    guidance:
      'Use to-prd, zoom-out, and grill-with-docs as inspected product-method references; Peaks PRD artifacts remain authoritative.'
  }),
  mapping({
    capabilityId: 'mattpocock-skills.engineering-diagnosis',
    sourceId: 'mattpocock-skills',
    sourceGroup: 'mcp-server',
    landingKind: 'skill',
    target: 'peaks-rd',
    skillName: 'peaks-rd',
    guidance:
      'Use diagnose, triage, improve-codebase-architecture, and prototype as inspected engineering references; Peaks RD gates remain authoritative.'
  }),
  mapping({
    capabilityId: 'mattpocock-skills.tdd-method',
    sourceId: 'mattpocock-skills',
    sourceGroup: 'mcp-server',
    landingKind: 'skill',
    target: 'peaks-rd',
    skillName: 'peaks-rd',
    guidance:
      'Use tdd as an inspected tests-first reference during RD implementation; Peaks unit-test and review gates remain authoritative.'
  }),
  mapping({
    capabilityId: 'mattpocock-skills.tdd-method',
    sourceId: 'mattpocock-skills',
    sourceGroup: 'mcp-server',
    landingKind: 'skill',
    target: 'peaks-qa',
    skillName: 'peaks-qa',
    guidance:
      'Use tdd as an inspected reference for checking whether tests protect changed behavior; Peaks QA evidence gates remain authoritative.'
  }),
  mapping({
    capabilityId: 'mattpocock-skills.qa-triage',
    sourceId: 'mattpocock-skills',
    sourceGroup: 'mcp-server',
    landingKind: 'skill',
    target: 'peaks-qa',
    skillName: 'peaks-qa',
    guidance:
      'Use triage and grill-with-docs as inspected QA references for blockers, release risk, and acceptance evidence; Peaks QA remains the acceptance authority.'
  }),
  mapping({
    capabilityId: 'mattpocock-skills.handoff-context',
    sourceId: 'mattpocock-skills',
    sourceGroup: 'mcp-server',
    landingKind: 'skill',
    target: 'peaks-txt',
    skillName: 'peaks-txt',
    guidance:
      'Use handoff, to-issues, and write-a-skill as inspected context references; Peaks TXT local capsule and memory-authorization rules remain authoritative.'
  }),
  mapping({
    capabilityId: 'mattpocock-skills.git-guardrails',
    sourceId: 'mattpocock-skills',
    sourceGroup: 'mcp-server',
    landingKind: 'catalog',
    target: 'git guardrails reference catalog',
    guidance:
      'Catalog only; do not install hooks, mutate git configuration, or write Claude settings from this capability map.'
  }),
  mapping({
    capabilityId: 'impeccable.quality-guidance',
    sourceId: 'impeccable',
    sourceGroup: 'mcp-server',
    landingKind: 'catalog',
    target: 'quality reference catalog',
    guidance: 'Use as quality inspiration; Peaks review gates remain authoritative.'
  }),
  mapping({
    capabilityId: 'vercel-agent-skills.skill-pack',
    sourceId: 'vercel-agent-skills',
    sourceGroup: 'mcp-server',
    landingKind: 'catalog',
    target: 'external skill catalog',
    guidance: 'Catalog only until individual skills are inspected and approved.'
  }),
  mapping({
    capabilityId: 'agent-browser.browser-agent',
    sourceId: 'agent-browser',
    sourceGroup: 'mcp-server',
    landingKind: 'skill',
    target: 'peaks-qa',
    skillName: 'peaks-qa',
    guidance:
      'Use for browser validation; never submit forms or mutate authenticated state without explicit permission.'
  })
];
