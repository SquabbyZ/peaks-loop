/** Public surface of the single-handoff module. */
export {
  HANDOFF_SECTION_IDS,
  type HandoffDocument,
  type HandoffSection,
  type HandoffSectionId,
  type HandoffSectionStatus,
  type HandoffVerifyError,
  type HandoffVerifyErrorCode
} from './types.js';

export { parseHandoff, renderHandoff, sha256Hex, truncateUtf8 } from './codec.js';

export {
  createHandoff,
  handoffPath,
  readHandoff,
  sliceHandoff,
  summarizeHandoff,
  verifyHandoff,
  writeHandoffSection,
  DEFAULT_SLICE_MAX_BYTES,
  type CreateHandoffInput,
  type HandoffStoreInput,
  type HandoffVerifyResult,
  type VerifyHandoffOptions,
  type WriteHandoffSectionInput
} from './handoff-service.js';
