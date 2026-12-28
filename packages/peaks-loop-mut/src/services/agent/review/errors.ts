/** Refusal codes for the OCR + ECC review prompt composition layer. */
export type OcrEccReviewPromptErrorCode =
  'ECC_AGENTS_NOT_MATERIALIZED' | 'ECC_AGENT_UNKNOWN' | 'ECC_AGENT_EMPTY' | 'EMPTY_AGENT_TEXT';

export class OcrEccReviewPromptError extends Error {
  readonly code: OcrEccReviewPromptErrorCode;

  constructor(code: OcrEccReviewPromptErrorCode, message: string) {
    super(message);
    this.name = 'OcrEccReviewPromptError';
    this.code = code;
  }
}
