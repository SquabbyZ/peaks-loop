import type { CapabilityItem } from './recommendation-types.js';
import { foundationCapabilityItems } from './capability-seed-items-foundation.js';
import { catalogCapabilityItemsA } from './capability-seed-items-catalog-a.js';
import { catalogCapabilityItemsB } from './capability-seed-items-catalog-b.js';
import { catalogCapabilityItemsC } from './capability-seed-items-catalog-c.js';

/**
 * The seed capability catalog. The rows live in cohesive sibling modules
 * (object-literal foundation + three `capability(...)` catalog segments) and are
 * concatenated here in their original order, so every importer still reads one
 * array from this module.
 */
export const seedCapabilityItems: CapabilityItem[] = [
  ...foundationCapabilityItems,
  ...catalogCapabilityItemsA,
  ...catalogCapabilityItemsB,
  ...catalogCapabilityItemsC
];
