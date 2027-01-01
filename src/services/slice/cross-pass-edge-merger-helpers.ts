/**
 * Regex iteration + LLM reply parsing for the cross-pass edge merger.
 *
 * Extracted from `cross-pass-edge-merger.ts` to keep that module under the
 * 300-line cap; behavior is unchanged.
 */

export function forEachMatch(
  re: RegExp,
  content: string,
  cb: (spec: string, evidence: string) => void
): void {
  re.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(content)) !== null) {
    const spec = match[1] ?? '';
    cb(spec, match[0]);
  }
}

export function parseDependsReply(
  raw: string
): { readonly depends: boolean; readonly reason: string } | null {
  // Accept either a pure JSON object or a fenced ```json { ... } ``` block.
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fence !== null ? (fence[1] ?? '') : raw;
  try {
    const obj = JSON.parse(candidate) as { depends?: unknown; reason?: unknown };
    if (typeof obj.depends !== 'boolean') return null;
    return {
      depends: obj.depends,
      reason: typeof obj.reason === 'string' ? obj.reason : ''
    };
  } catch (error: unknown) {
    // Malformed dependency reply: treat as absent.
    void error;
    return null;
  }
}
