/** Public surface of the OCR + ECC review composition layer. */
export {
  composeOcrEccReviewPrompt,
  OCR_DELEGATE_OUTPUT_CONTRACT,
  type ComposeOcrEccReviewPromptInput,
  type OcrEccReviewPromptResult
} from './compose.js';
export {
  buildOcrEccReviewPrompt,
  DEFAULT_OCR_ECC_AGENT_CANDIDATES,
  type BuildOcrEccReviewPromptInput
} from './build.js';
export { OcrEccReviewPromptError, type OcrEccReviewPromptErrorCode } from './errors.js';
