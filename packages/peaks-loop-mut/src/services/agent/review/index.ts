/** Public surface of the OCR + ECC review composition layer. */
export {
  composeOcrEccReviewPrompt,
  composeOcrEccReviewersPrompt,
  OCR_DELEGATE_OUTPUT_CONTRACT,
  type ComposeOcrEccReviewPromptInput,
  type ComposeOcrEccReviewersPromptInput,
  type OcrEccReviewPromptResult,
  type OcrEccReviewer
} from './compose.js';
export {
  buildOcrEccReviewPrompt,
  type BuildOcrEccReviewPromptInput,
  type BuildOcrEccReviewPromptResult
} from './build.js';
export {
  DEFAULT_OCR_ECC_AGENT_CANDIDATES,
  ECC_REVIEWER_BY_LANGUAGE,
  resolveOcrEccReviewerPlan,
  reviewedLanguages,
  type OcrEccReviewerPlan,
  type OcrEccReviewerPlanAgent,
  type ResolveOcrEccReviewerPlanInput
} from './language-agents.js';
export { OcrEccReviewPromptError, type OcrEccReviewPromptErrorCode } from './errors.js';
