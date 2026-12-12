/**
 * Load and match the project-level knowledge base.
 *
 * A routing rule resolves a scenario keyword to a doc under the knowledge
 * root. A missing index, missing doc, broken section, cross-skill citation or
 * sensitive content becomes a gap with a plain-language ask; the matcher never
 * fabricates a doc, a field or a step.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

import { isInsidePath } from '../../shared/path-utils.js';
import {
  crossSkillCitation,
  inputFields,
  parseDoc,
  parseRules,
  sectionOf
} from './quality-knowledge-parse.js';
import type {
  KnowledgeDoc,
  KnowledgeGap,
  KnowledgeMatch,
  KnowledgeReport,
  KnowledgeRule,
  KnowledgeStatus
} from './quality-knowledge-types.js';
import { redactSensitive } from './quality-testcases-sensitivity.js';

export const DEFAULT_KNOWLEDGE_DIR = '.peaks/quality/knowledge';
export const KNOWLEDGE_INDEX = 'index.md';

function askFor(detail: string): string {
  return `I don't have that knowledge yet. Tell me the missing service, database, page or standard in plain language, or add a doc under the knowledge directory. (${detail})`;
}

function gap(kind: KnowledgeGap['kind'], detail: string): KnowledgeGap {
  return { kind, detail, ask: askFor(detail) };
}

type DocRead =
  | { readonly ok: true; readonly doc: KnowledgeDoc; readonly gap: KnowledgeGap | null }
  | { readonly ok: false; readonly gap: KnowledgeGap };

function readDoc(root: string, rule: KnowledgeRule): DocRead {
  const docAbs = resolve(root, rule.docPath);
  if (!isInsidePath(docAbs, root)) {
    return {
      ok: false,
      gap: gap('cross-skill-citation', `${rule.docPath} leaves the knowledge root`)
    };
  }
  if (!existsSync(docAbs)) {
    return {
      ok: false,
      gap: gap('doc-missing', `index routes to ${rule.docPath}, which is missing`)
    };
  }
  const original = readFileSync(docAbs, 'utf8');
  const redacted = redactSensitive(original);
  const crossSkill = crossSkillCitation({ docPath: rule.docPath, text: redacted, root });
  if (crossSkill !== null) {
    return {
      ok: false,
      gap: gap(
        'cross-skill-citation',
        `${rule.docPath} cites ${crossSkill}, outside the knowledge root`
      )
    };
  }
  const doc = parseDoc(rule.docPath, redacted);
  if (doc.kind === 'interface' && inputFields(doc).length === 0) {
    return {
      ok: false,
      gap: gap('section-missing', `${rule.docPath} has no ## Input fields section`)
    };
  }
  if (doc.kind === 'middleware' && sectionOf(doc, 'Query keywords') === null) {
    return {
      ok: false,
      gap: gap('section-missing', `${rule.docPath} has no ## Query keywords section`)
    };
  }
  const sensitive = redacted !== original;
  return {
    ok: true,
    doc,
    gap: sensitive
      ? gap('sensitive-content', `${rule.docPath} carries a secret or PII; it was redacted`)
      : null
  };
}

function failure(rootRel: string, knowledgeGap: KnowledgeGap): KnowledgeReport {
  return {
    status: 'not-run',
    root: rootRel,
    docs: [],
    rules: [],
    gaps: [knowledgeGap]
  };
}

function readDocs(
  root: string,
  rules: readonly KnowledgeRule[]
): { readonly docs: KnowledgeDoc[]; readonly gaps: KnowledgeGap[] } {
  const docs: KnowledgeDoc[] = [];
  const gaps: KnowledgeGap[] = [];
  for (const rule of rules) {
    const read = readDoc(root, rule);
    if (!read.ok) {
      gaps.push(read.gap);
      continue;
    }
    docs.push(read.doc);
    if (read.gap !== null) gaps.push(read.gap);
  }
  return { docs, gaps };
}

export function loadKnowledge(input: {
  readonly projectRoot: string;
  readonly knowledgeDir?: string | undefined;
}): KnowledgeReport {
  const projectRoot = resolve(input.projectRoot);
  const root = resolve(projectRoot, input.knowledgeDir ?? DEFAULT_KNOWLEDGE_DIR);
  const rootRel = relative(projectRoot, root);
  if (!isInsidePath(root, projectRoot)) {
    return failure(rootRel, gap('index-missing', 'the knowledge directory leaves the project'));
  }
  const indexFile = join(root, KNOWLEDGE_INDEX);
  if (!existsSync(indexFile)) {
    return failure(rootRel, gap('index-missing', `${relative(projectRoot, indexFile)} is missing`));
  }
  const rules = parseRules(readFileSync(indexFile, 'utf8'));
  if (rules.length === 0) {
    return failure(rootRel, gap('no-route', 'index.md has no routing rule'));
  }
  const { docs, gaps } = readDocs(root, rules);
  return {
    status: gaps.length === 0 ? 'ready' : 'not-run',
    root: rootRel,
    docs,
    rules,
    gaps
  };
}

export function matchKnowledge(report: KnowledgeReport, scenarioText: string): KnowledgeMatch {
  if (report.status !== 'ready') {
    return { status: 'not-run', matched: [], keywords: [], gaps: report.gaps };
  }
  const scenario = scenarioText.toLowerCase();
  const matched: KnowledgeDoc[] = [];
  const keywords = new Set<string>();
  for (const rule of report.rules) {
    const hits = rule.keywords.filter((keyword) => scenario.includes(keyword));
    if (hits.length === 0) continue;
    hits.forEach((keyword) => keywords.add(keyword));
    const doc = report.docs.find((value) => value.path === rule.docPath);
    if (doc !== undefined) matched.push(doc);
  }
  if (matched.length === 0) {
    return {
      status: 'not-run',
      matched: [],
      keywords: [],
      gaps: [gap('no-route', `no index keyword matches the scenario`)]
    };
  }
  return { status: 'ready', matched, keywords: [...keywords], gaps: [] };
}

export function knowledgeStatusOf(status: KnowledgeStatus): 'pass' | 'not-run' {
  return status === 'ready' ? 'pass' : 'not-run';
}
