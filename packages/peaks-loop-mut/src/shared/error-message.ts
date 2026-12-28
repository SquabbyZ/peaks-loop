/**
 * Tiny local copy of `peaks-loop-shared/result#getErrorMessage`, kept here so
 * the package does not need a workspace dependency for one function.
 */
export function getErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  if (typeof error === 'string') {
    return error;
  }
  return 'Unexpected error';
}
