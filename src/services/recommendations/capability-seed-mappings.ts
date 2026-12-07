import type { CapabilityLandingMapping } from './recommendation-types.js';
import { accessRepoCapabilityLandingMappings } from './capability-seed-mappings-access.js';
import { mcpServerCapabilityLandingMappingsA } from './capability-seed-mappings-mcp-a.js';
import { mcpServerCapabilityLandingMappingsB } from './capability-seed-mappings-mcp-b.js';

export const seedCapabilityLandingMappings: CapabilityLandingMapping[] = [
  ...accessRepoCapabilityLandingMappings,
  ...mcpServerCapabilityLandingMappingsA,
  ...mcpServerCapabilityLandingMappingsB
];
