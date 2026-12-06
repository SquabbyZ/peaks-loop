/**
 * Character index -> 1-based line, shared by the G1 rules.
 *
 * Line starts are computed once per file and searched per match, so a file
 * with many findings costs one pass over the source, not one per finding.
 */

export function lineStarts(source: string): number[] {
  const starts = [0];
  for (let index = 0; index < source.length; index += 1) {
    if (source[index] === '\n') starts.push(index + 1);
  }
  return starts;
}

/** Binary search over the precomputed line starts — never a rescan per finding. */
export function lineAt(starts: readonly number[], index: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if ((starts[mid] ?? 0) <= index) low = mid;
    else high = mid - 1;
  }
  return low + 1;
}
