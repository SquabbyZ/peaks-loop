/** Public surface of the ECC coding-capabilities selection/composition layer. */
export {
  ECC_FRAMEWORK_CAPABILITIES,
  ECC_LANGUAGE_CAPABILITIES,
  ECC_SKILLS_BY_FRAMEWORK,
  ECC_SKILLS_BY_LANGUAGE,
  frameworkCapability,
  languageCapability,
  type EccCapability
} from './capabilities.js';
export {
  detectEccCodingSelection,
  type EccCodingSelection,
  type EccCodingSelectionInput
} from './detect.js';
export {
  buildEccCodingContextBlock,
  resolveEccCodingContext,
  type EccCodingContextInput,
  type EccCodingContextResult
} from './compose.js';
export type { EccCodingSkill } from './collect.js';
