/** `  + name (path)` lines, ordered and de-duplicated. */
export function renderNameList(
  entries: readonly { name: string; path: string }[],
  sign: '+' | '-'
): string {
  const seen = new Set<string>();
  const rendered: string[] = [];
  for (const entry of entries) {
    const line = `  ${sign} ${entry.name} (${entry.path})`;
    if (seen.has(line)) continue;
    seen.add(line);
    rendered.push(line);
  }
  return rendered.join('\n');
}

/** `1→2 (delta +1)` — the shape a reviewer (and a test) can read at a glance. */
export function delta(before: number, after: number): string {
  const change = after - before;
  return `${String(before)} -> ${String(after)} (delta ${change >= 0 ? '+' : ''}${String(change)})`;
}

/**
 * The per-path file lists, rendered by NET direction.
 *
 * A set of removed paths on its own is not a removal: `git mv` produces one
 * removed path and one added path with no net change, and printing
 * "Removed test files (1)" above a verdict that says nothing was removed is the
 * exact contradiction this renderer must not create. The lists therefore follow
 * the net delta, and an offsetting pair is reported for what it is — a path
 * change, not a loss.
 */
export function renderFileList(
  label: string,
  added: readonly string[],
  removed: readonly string[],
  netDelta: number
): readonly string[] {
  const lines: string[] = [];
  if (netDelta < 0 && removed.length > 0) {
    lines.push(`Removed ${label} (${String(removed.length)}):`, ...removed.map((p) => `  - ${p}`));
  }
  if (netDelta > 0 && added.length > 0) {
    lines.push(`Added ${label} (${String(added.length)}):`, ...added.map((p) => `  + ${p}`));
  }
  if (netDelta === 0 && (added.length > 0 || removed.length > 0)) {
    lines.push(
      `${label}: ${String(removed.length)} path(s) gone / ${String(added.length)} new, with NO net change — so this is a path change (a move or a rename), not a removal.`
    );
  }
  return lines;
}
