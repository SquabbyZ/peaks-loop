/**
 * Thin re-export shim — the OCR 1.x implementation now lives in
 * `packages/peaks-loop-mut/src/services/agent/ocr/` and is re-exported by the
 * `peaks-loop-mut` package root. Kept at this path so every existing import
 * resolves unchanged.
 */
export * from 'peaks-loop-mut';
