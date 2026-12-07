/**
 * `src/services/fixture/fixture-capture-variant-apply.ts`
 *
 * The deterministic edge-case transformations used by derived fixture capture.
 * Split out of `fixture-capture-service.ts` in the size-debt batch: every
 * transformation, regex and output string is unchanged.
 */
import type { EdgeCaseVariant } from './fixture-capture-types.js';

function applyChineseColon(raw: string): string {
  // The real v2.13.1 dogfood case: some real audit envelopes used
  // Chinese fullwidth punctuation in body content (Summary,
  // Findings descriptions). The parser still extracts the verdict
  // from the frontmatter (ASCII `:`) but the body retains
  // 中文冒号 — that is the exact shape the fixture must preserve.
  // For envelopes without a `## Summary` section (karpathy, qa,
  // prd-handoff) we apply fullwidth colon to body prose lines
  // (those that have a colon followed by text) but never to
  // frontmatter or parser-load-bearing `verdict:` / `passed:`
  // lines — those stay ASCII so the parser can still extract them.
  // Split body from frontmatter, mutate the body only.
  const fmMatch = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  const mutateBody = (body: string): string =>
    body
      .replace(
        /^## Summary\n([\s\S]*?)(?=\n## |\s*$)/m,
        (_full, summary: string) => `## Summary\n${summary.replace(/:/g, '：')}`
      )
      .replace(
        /^## Findings\n([\s\S]*?)(?=\n## |\s*$)/m,
        (_full, findings: string) => `## Findings\n${findings.replace(/:/g, '：')}`
      )
      // Body prose lines with a colon: "Authors: ..." → "Authors：..."
      // EXCLUDE parser-load-bearing lines (verdict / passed / gateAction).
      .replace(
        /^([A-Za-z][A-Za-z0-9 _-]{2,40})\s*:\s*(.+)$/gm,
        (line, label: string, rest: string) => {
          if (/^(verdict|passed|gateAction)$/i.test(label.trim())) return line;
          return `${label}：${rest}`;
        }
      );
  if (fmMatch !== null) {
    const frontmatter = fmMatch[1] ?? '';
    const body = fmMatch[2] ?? '';
    return `---\n${frontmatter}\n---\n${mutateBody(body)}`;
  }
  return mutateBody(raw);
}

function applyYamlFrontmatterVariation(raw: string): string {
  // Convert LF to CRLF in the frontmatter only. This stresses the
  // CRLF tolerance of the parser regex (line-anchored `^...$` with
  // multiline flag must treat `\r` as whitespace, not data).
  // For envelopes with no frontmatter (karpathy, qa-report) we
  // append a BOM (U+FEFF) to the body to exercise the parser's
  // tolerance of leading BOM.
  const m = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (m !== null) {
    const frontmatter = (m[1] ?? '').replace(/\n/g, '\r\n');
    const body = m[2] ?? '';
    return `---\r\n${frontmatter}\r\n---\n${body}`;
  }
  // No frontmatter — prepend a BOM and CRLF-terminate the first
  // body line so the variant is observable.
  return `\uFEFF${raw.replace(/\n/, '\r\n')}`;
}

function applyDoubleFormat(raw: string): string {
  // Embed a JSON blob inside a markdown `## Embedded JSON` block.
  // The parser must still recover the frontmatter envelope.
  const json = JSON.stringify(
    {
      verdict: 'warn',
      violations: [
        {
          dimension: 'embed',
          severity: 'HIGH',
          file: 'embed.ts',
          line: 1,
          hint: 'embedded json'
        }
      ],
      summary: 'embedded json inside markdown'
    },
    null,
    2
  );
  return `${raw}\n\n## Embedded JSON\n\n\`\`\`json\n${json}\n\`\`\`\n`;
}

function applyEmptyBody(raw: string): string {
  // For envelopes with `## Summary`/`## Findings` structure, strip
  // everything after `## Summary` — leaves a Summary-only envelope
  // with no Findings block. The parser must return
  // {verdict, violations: [], summary: ...} without crashing.
  // For envelopes without those sections, strip non-load-bearing
  // body lines while preserving parser-load-bearing lines
  // (verdict: / passed: / gateAction:) so the parser still
  // extracts a verdict.
  const idx = raw.indexOf('## Summary');
  if (idx !== -1) {
    const tail = raw.indexOf('\n## ', idx + 1);
    return tail === -1 ? raw.slice(0, idx) + '## Summary\n\n(no body)\n' : raw.slice(0, tail);
  }
  // Karpathy / qa / handoff: keep only load-bearing body lines.
  const fmMatch = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  const body = fmMatch?.[2] ?? raw;
  const kept = body
    .split('\n')
    .filter(
      (line) =>
        /^\s*(verdict|passed|gateAction|verdict\s*：)\s*[:：]/i.test(line) ||
        line.trim().length === 0
    )
    .join('\n');
  if (fmMatch === null) return kept;
  return `---\n${fmMatch[1] ?? ''}\n---\n${kept}`;
}

function applyMultiFindings(raw: string): string {
  // For envelopes with `## Findings` sections, duplicate the
  // block. For envelopes without that structure, duplicate the
  // first non-frontmatter body line so the variant is observable.
  const m = raw.match(/(## Findings[\s\S]*?)(?=\n## |\s*$)/);
  if (m !== null) {
    return `${raw}\n\n${m[1]}`;
  }
  // No Findings section — duplicate the first body line after
  // frontmatter (or after line 0 if no frontmatter).
  const fmEnd = raw.match(/^---\n[\s\S]*?\n---\n/);
  const bodyStart = fmEnd !== null ? fmEnd[0].length : 0;
  const firstNewlineAfter = raw.indexOf('\n', bodyStart);
  if (firstNewlineAfter === -1) return raw;
  const firstBodyLine = raw.slice(bodyStart, firstNewlineAfter + 1);
  return `${raw}\n${firstBodyLine}`;
}

export function applyEdgeCaseVariant(raw: string, variant: EdgeCaseVariant): string {
  switch (variant) {
    case 'chinese-colon':
      return applyChineseColon(raw);
    case 'yaml-frontmatter-variation':
      return applyYamlFrontmatterVariation(raw);
    case 'double-format':
      return applyDoubleFormat(raw);
    case 'empty-body':
      return applyEmptyBody(raw);
    case 'multi-findings':
      return applyMultiFindings(raw);
    case 'historical-canonical':
      // No transformation — the historical capture is the canonical shape.
      return raw;
    default: {
      const _exhaustive: never = variant;
      void _exhaustive;
      return raw;
    }
  }
}
