/**
 * Markdown parsing for the knowledge base: index routing rules, stable
 * sections, input fields, and the cross-skill citation check.
 *
 * A doc cites a path relative to itself. A citation that resolves outside the
 * knowledge root is refused as a cross-skill-only citation, because a downstream
 * project would not carry that file.
 */

import { dirname, isAbsolute, relative, resolve } from 'node:path';

import { redactSensitive } from './quality-testcases-sensitivity.js';
import type {
  KnowledgeDoc,
  KnowledgeKind,
  KnowledgeRule,
  KnowledgeSection
} from './quality-knowledge-types.js';

const KIND_BY_DIR: Readonly<Record<string, KnowledgeKind>> = {
  interfaces: 'interface',
  middleware: 'middleware',
  ui: 'ui',
  standards: 'standard'
};

function arrowRule(line: string): KnowledgeRule | null {
  const match = /^\s*[-*]?\s*([A-Za-z0-9 _.,/-]+?)\s*(?:->|=>|:)\s*`?([^\s`|]+\.md)`?\s*$/i.exec(
    line
  );
  if (match?.[1] === undefined || match[2] === undefined) return null;
  const keywords = splitKeywords(match[1]);
  return keywords.length === 0 ? null : { keywords, docPath: match[2] };
}

function tableRule(line: string): KnowledgeRule | null {
  if (!line.includes('|')) return null;
  const cells = line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
  const [keywordCell, pathCell] = cells;
  if (cells.length < 2 || pathCell === undefined || !pathCell.endsWith('.md')) return null;
  if (/^-+$/.test(keywordCell ?? '')) return null;
  const keywords = splitKeywords(keywordCell ?? '');
  return keywords.length === 0 ? null : { keywords, docPath: pathCell };
}

export function parseRules(text: string): KnowledgeRule[] {
  const rules: KnowledgeRule[] = [];
  const seen = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const rule = arrowRule(line) ?? tableRule(line);
    if (rule === null || seen.has(rule.docPath)) continue;
    seen.add(rule.docPath);
    rules.push(rule);
  }
  return rules;
}

function splitKeywords(value: string): string[] {
  return value
    .split(/[,，/]/)
    .map((keyword) => keyword.trim().toLowerCase())
    .filter((keyword) => keyword.length > 1 && keyword !== 'keyword' && keyword !== '关键词');
}

export function parseSections(text: string): KnowledgeSection[] {
  const sections: KnowledgeSection[] = [];
  let heading: string | null = null;
  let body: string[] = [];
  const flush = (): void => {
    if (heading !== null) sections.push({ heading, body: body.join('\n').trim() });
  };
  for (const line of text.split(/\r?\n/)) {
    const headingMatch = /^##\s+(.+)$/.exec(line);
    if (headingMatch?.[1] !== undefined) {
      flush();
      heading = headingMatch[1].trim();
      body = [];
      continue;
    }
    if (heading !== null) body.push(line);
  }
  flush();
  return sections;
}

function kindOf(path: string, text: string): KnowledgeKind {
  const declared = /^kind:\s*(interface|middleware|ui|standard)\s*$/im.exec(text)?.[1];
  if (declared !== undefined) return declared as KnowledgeKind;
  const first = path.split('/')[0] ?? '';
  return KIND_BY_DIR[first] ?? 'standard';
}

export function parseDoc(path: string, text: string): KnowledgeDoc {
  const title =
    text
      .split(/\r?\n/)
      .map((line) => /^#\s+(.+)$/.exec(line)?.[1]?.trim())
      .find((value) => value !== undefined) ?? path;
  return {
    path,
    title,
    kind: kindOf(path, text),
    sections: parseSections(text),
    redactedText: redactSensitive(text)
  };
}

function citedPaths(text: string): string[] {
  const paths: string[] = [];
  const pattern = /`([^`\n]+)`/g;
  let match: RegExpExecArray | null = pattern.exec(text);
  while (match !== null) {
    const value = match[1] ?? '';
    if (/[\\/]/.test(value) && /\.(md|json|ts|js|yml|yaml)$/i.test(value)) paths.push(value);
    match = pattern.exec(text);
  }
  return paths;
}

/**
 * A citation must resolve inside the knowledge root. Repo-root-only spellings
 * (`skills/...`) and `..` escapes are refused.
 */
export function crossSkillCitation(input: {
  readonly docPath: string;
  readonly text: string;
  readonly root: string;
}): string | null {
  const root = resolve(input.root);
  for (const cited of citedPaths(input.text)) {
    if (isAbsolute(cited) || cited.startsWith('skills/')) return cited;
    const target = resolve(root, dirname(input.docPath), cited);
    const rel = relative(root, target);
    if (rel.startsWith('..') || isAbsolute(rel)) return cited;
  }
  return null;
}

export function sectionOf(doc: KnowledgeDoc, heading: string): string | null {
  const wanted = heading.toLowerCase();
  return doc.sections.find((section) => section.heading.toLowerCase() === wanted)?.body ?? null;
}

/** Field names declared under `## Input fields`; empty when the section is absent. */
export function inputFields(doc: KnowledgeDoc): string[] {
  const body = sectionOf(doc, 'input fields');
  if (body === null) return [];
  return body
    .split(/\r?\n/)
    .map((line) => /^\s*[-*]\s*([A-Za-z_][A-Za-z0-9_.-]*)\s*[:=]/.exec(line)?.[1])
    .filter((value): value is string => value !== undefined);
}
