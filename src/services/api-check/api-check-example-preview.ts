/**
 * The bounded example preview API012 reports.
 *
 * A timestamp example is useful diagnostics, but echoing an arbitrarily long
 * (or secret-bearing) document value into stdout/JSON is not. At most 80
 * characters are echoed, and a longer value is explicitly marked as truncated.
 */

export const MAX_EXAMPLE_PREVIEW_CHARS = 80;

/** A JSON-quoted preview of `example`, capped at 80 characters plus an ellipsis. */
export function previewExample(example: string): string {
  const truncated =
    example.length > MAX_EXAMPLE_PREVIEW_CHARS
      ? `${example.slice(0, MAX_EXAMPLE_PREVIEW_CHARS)}…`
      : example;
  return JSON.stringify(truncated);
}
