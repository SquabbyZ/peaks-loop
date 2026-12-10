/**
 * The part of `DESIGN.md` the inspection reports: the H1 title, the H2 section
 * list and the first blockquote summary. The full document is never copied into
 * a contract, so only these named pieces are extracted.
 */

export type DesignMdExtract = {
  title: string | null;
  headings: string[];
  summary: string | null;
};

const H1 = /^#\s+(.+)$/m;
const H2 = /^##\s+(.+)$/gm;
const QUOTE = /^>\s+(.+)$/m;

export function extractDesignMd(markdown: string): DesignMdExtract {
  const title = H1.exec(markdown)?.[1]?.trim() ?? null;
  const headings: string[] = [];
  for (const match of markdown.matchAll(H2)) {
    const heading = match[1]?.trim();
    if (heading !== undefined && heading !== '') headings.push(heading);
  }
  const summary = QUOTE.exec(markdown)?.[1]?.trim() ?? null;
  return { title: title === '' ? null : title, headings, summary };
}
