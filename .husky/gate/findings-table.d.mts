// Type declarations for `.husky/gate/findings-table.mjs`.
//
// The raw lint report imports `summarizeLintVerdicts` from the gate module
// (`scripts/lint/run-lint.mjs`), and `tests/unit/lint/lint-raw-report.test.ts`
// drives that helper directly. The `.mjs` is plain JavaScript with no
// declaration file, so this narrow declaration keeps `tsc -p tsconfig.json`
// honest for the one export a TypeScript caller uses; the gate's own `.mjs`
// callers stay untyped exactly as before.
export function summarizeLintVerdicts(
  verdicts: ReadonlyArray<{ readonly findings: number; readonly errors: number }>
): { findings: number; errors: number; warnings: number };
