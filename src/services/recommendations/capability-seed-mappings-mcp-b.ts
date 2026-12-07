import type { CapabilityLandingMapping } from './recommendation-types.js';
import { mapping } from './capability-seed-mappings-builder.js';

export const mcpServerCapabilityLandingMappingsB: CapabilityLandingMapping[] = [
  mapping({
    capabilityId: 'claude-mem.memory-persistence',
    sourceId: 'claude-mem',
    sourceGroup: 'mcp-server',
    landingKind: 'skill',
    target: 'peaks-txt',
    skillName: 'peaks-txt',
    guidance: 'Use only with explicit durable-memory consent and never store secrets.'
  }),
  mapping({
    capabilityId: 'darwin-skill.external-skill',
    sourceId: 'darwin-skill',
    sourceGroup: 'mcp-server',
    landingKind: 'catalog',
    target: 'external skill catalog',
    guidance: 'Catalog only until inspected for project fit and safety.'
  }),
  mapping({
    capabilityId: 'claude-code-best-practice.workflow-guidance',
    sourceId: 'claude-code-best-practice',
    sourceGroup: 'mcp-server',
    landingKind: 'skill',
    target: 'peaks-rd',
    skillName: 'peaks-rd',
    guidance: 'Use as Claude Code workflow reference while preserving Peaks gates.'
  }),
  mapping({
    capabilityId: 'openspec.spec-workflow',
    sourceId: 'openspec',
    sourceGroup: 'mcp-server',
    landingKind: 'skill',
    target: 'peaks-prd',
    skillName: 'peaks-prd',
    guidance: 'Use for spec-first product and engineering artifact structure.'
  }),
  mapping({
    capabilityId: 'gitnexus.repo-intelligence',
    sourceId: 'gitnexus',
    sourceGroup: 'mcp-server',
    landingKind: 'fallback',
    target: 'future peaks mcp gitnexus proxy',
    guidance: 'Do not install globally; future use should be proxied through Peaks.'
  }),
  mapping({
    capabilityId: 'taste-skill.design-critique',
    sourceId: 'taste-skill',
    sourceGroup: 'mcp-server',
    landingKind: 'skill',
    target: 'peaks-ui',
    skillName: 'peaks-ui',
    guidance: 'Use as design critique inspiration, with Peaks UI constraints staying authoritative.'
  }),
  mapping({
    capabilityId: 'ui-ux-pro-max-skill.design-guidance',
    sourceId: 'ui-ux-pro-max-skill',
    sourceGroup: 'mcp-server',
    landingKind: 'skill',
    target: 'peaks-ui',
    skillName: 'peaks-ui',
    guidance: 'Use as UI/UX guidance after product goals and accessibility constraints are clear.'
  }),
  mapping({
    capabilityId: 'ruflo-mcp-server.workflow-reference',
    sourceId: 'ruflo-mcp-server',
    sourceGroup: 'mcp-server',
    landingKind: 'catalog',
    target: 'peaks autonomous planning reference',
    guidance: 'Use as orchestration inspiration only; Peaks owns execution boundaries.'
  }),
  mapping({
    capabilityId: 'superpowers.workflow-methodology',
    sourceId: 'superpowers',
    sourceGroup: 'mcp-server',
    landingKind: 'skill',
    target: 'peaks-prd',
    skillName: 'peaks-prd',
    guidance: 'Use as workflow methodology reference for artifact sequencing.'
  }),
  mapping({
    capabilityId: 'penpot.design-source',
    sourceId: 'penpot',
    sourceGroup: 'mcp-server',
    landingKind: 'skill',
    target: 'peaks-ui',
    skillName: 'peaks-ui',
    guidance: 'Use as design-source context only with user-authorized project access.'
  }),
  mapping({
    capabilityId: 'gstack.product-stack-guidance',
    sourceId: 'gstack',
    sourceGroup: 'mcp-server',
    landingKind: 'skill',
    target: 'peaks-prd',
    skillName: 'peaks-prd',
    guidance: 'Use as product-stack guidance, not as a substitute for user goals.'
  }),
  mapping({
    capabilityId: 'awesome-design-md.design-reference',
    sourceId: 'awesome-design-md',
    sourceGroup: 'mcp-server',
    landingKind: 'skill',
    target: 'peaks-ui',
    skillName: 'peaks-ui',
    guidance: 'Use as visual/reference material while preserving product-specific design direction.'
  }),
  mapping({
    capabilityId: 'anthropic-skills.skill-pack',
    sourceId: 'anthropic-skills',
    sourceGroup: 'mcp-server',
    landingKind: 'catalog',
    target: 'external skill catalog',
    guidance: 'Catalog only until individual skills are inspected and approved.'
  }),
  mapping({
    capabilityId: 'vercel-skills.skill-pack',
    sourceId: 'vercel-skills',
    sourceGroup: 'mcp-server',
    landingKind: 'catalog',
    target: 'external skill catalog',
    guidance: 'Catalog only until individual skills are inspected and approved.'
  }),
  mapping({
    capabilityId: 'reactbits.ui-reference',
    sourceId: 'reactbits',
    sourceGroup: 'mcp-server',
    landingKind: 'skill',
    target: 'peaks-ui',
    skillName: 'peaks-ui',
    guidance:
      'Use as UI and motion inspiration after checking license, accessibility, and performance.'
  }),
  mapping({
    capabilityId: 'azure-skills.cloud-skill-pack',
    sourceId: 'azure-skills',
    sourceGroup: 'mcp-server',
    landingKind: 'catalog',
    target: 'cloud capability catalog',
    guidance:
      'Cloud actions can affect cost and infrastructure; require explicit confirmation and credentials.'
  })
];
