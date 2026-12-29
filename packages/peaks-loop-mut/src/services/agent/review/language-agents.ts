/**
 * Dynamic language -> ECC reviewer resolution.
 *
 * The OCR delegation packet names the languages of the files actually being
 * reviewed, and the materialized ECC roster names the reviewer agents that
 * exist on disk. This module joins the two deterministically: matched
 * languages pick their dedicated reviewer, and any language without one (or
 * without its reviewer materialized) is attached to the general fallback
 * reviewer instead of silently losing its files.
 */
import {
  listMaterializedAgents,
  resolveMaterializedAgentName
} from '../ecc-materialized-readers.js';
import type { DelegatePacket } from '../ocr/ocr-18-delegate-packet.js';
import type { Ocr18Language } from '../ocr/ocr-18-language-routing.js';
import { OcrEccReviewPromptError } from './errors.js';

/** The ECC reviewer agent(s) that cover each OCR-routed language. */
export const ECC_REVIEWER_BY_LANGUAGE: Readonly<Partial<Record<Ocr18Language, readonly string[]>>> =
  {
    typescript: ['typescript-reviewer'],
    javascript: ['typescript-reviewer'],
    python: ['python-reviewer'],
    go: ['go-reviewer'],
    java: ['java-reviewer'],
    kotlin: ['kotlin-reviewer'],
    rust: ['rust-reviewer'],
    cpp: ['cpp-reviewer'],
    csharp: ['csharp-reviewer'],
    fsharp: ['fsharp-reviewer'],
    php: ['php-reviewer'],
    swift: ['swift-reviewer'],
    dart: ['flutter-reviewer'],
    vue: ['vue-reviewer'],
    sql: ['database-reviewer'],
    prisma: ['database-reviewer']
  };

/** Real upstream ECC reviewer name first; legacy/forward-compat second. */
export const DEFAULT_OCR_ECC_AGENT_CANDIDATES = ['code-reviewer', 'code-review'] as const;

export interface OcrEccReviewerPlanAgent {
  readonly name: string;
  readonly languages: readonly string[];
}

export interface OcrEccReviewerPlan {
  readonly agents: readonly OcrEccReviewerPlanAgent[];
  readonly languages: readonly string[];
  readonly unmatchedLanguages: readonly string[];
}

export interface ResolveOcrEccReviewerPlanInput {
  readonly packet: DelegatePacket;
  /** Test seam mirroring `listMaterializedAgents`'s dir override. */
  readonly dirOverride?: string;
}

/**
 * The languages the review covers: the deduplicated languages of the packet's
 * selected files (first-seen order), else the detected languages when no
 * selected file carries one.
 */
export function reviewedLanguages(packet: DelegatePacket): Ocr18Language[] {
  const fromFiles: Ocr18Language[] = [];
  for (const file of packet.selected_files) {
    if (file.language !== null && !fromFiles.includes(file.language)) fromFiles.push(file.language);
  }
  if (fromFiles.length > 0) return fromFiles;
  return [...new Set(packet.detection.languages)];
}

function pickMappedAgent(language: Ocr18Language, dirOverride?: string): string | null {
  const candidates = ECC_REVIEWER_BY_LANGUAGE[language] ?? [];
  for (const candidate of candidates) {
    const resolved = resolveMaterializedAgentName([candidate], dirOverride);
    if (resolved !== null) return resolved;
  }
  return null;
}

function resolveFallbackAgent(dirOverride?: string): string | null {
  return resolveMaterializedAgentName(DEFAULT_OCR_ECC_AGENT_CANDIDATES, dirOverride);
}

function addLanguage(byAgent: Map<string, string[]>, name: string, language: string): void {
  const existing = byAgent.get(name);
  if (existing === undefined) {
    byAgent.set(name, [language]);
    return;
  }
  if (!existing.includes(language)) existing.push(language);
}

function fallbackUnknownError(unmatchedLanguages: readonly string[]): OcrEccReviewPromptError {
  const named =
    unmatchedLanguages.length > 0
      ? ` for unmatched languages: ${unmatchedLanguages.join(', ')}`
      : '';
  return new OcrEccReviewPromptError(
    'ECC_AGENT_UNKNOWN',
    `no materialized ECC review agent matches ${DEFAULT_OCR_ECC_AGENT_CANDIDATES.join(' / ')}` +
      `${named}; run \`peaks ecc install\` to materialize the ECC agents`
  );
}

/**
 * Resolve which materialized ECC reviewers review which packet languages.
 * Fail-closed: an empty roster, or unmatched languages with no fallback
 * reviewer, throws rather than composing an unassigned prompt.
 */
export function resolveOcrEccReviewerPlan(
  input: ResolveOcrEccReviewerPlanInput
): OcrEccReviewerPlan {
  if (listMaterializedAgents(input.dirOverride).length === 0) {
    throw new OcrEccReviewPromptError(
      'ECC_AGENTS_NOT_MATERIALIZED',
      'ECC agents are not materialized: no ECC agent files were found; ' +
        'run `peaks ecc install` to materialize them before building the reviewer prompt'
    );
  }
  const languages = reviewedLanguages(input.packet);
  const byAgent = new Map<string, string[]>();
  const unmatchedLanguages: string[] = [];

  for (const language of languages) {
    const agent = pickMappedAgent(language, input.dirOverride);
    if (agent === null) unmatchedLanguages.push(language);
    else addLanguage(byAgent, agent, language);
  }

  if (unmatchedLanguages.length > 0) {
    const fallback = resolveFallbackAgent(input.dirOverride);
    if (fallback === null) throw fallbackUnknownError(unmatchedLanguages);
    for (const language of unmatchedLanguages) addLanguage(byAgent, fallback, language);
  }

  if (languages.length === 0) {
    const fallback = resolveFallbackAgent(input.dirOverride);
    if (fallback === null) throw fallbackUnknownError([]);
    byAgent.set(fallback, []);
  }

  return {
    agents: [...byAgent.entries()].map(([name, agentLanguages]) => ({
      name,
      languages: agentLanguages
    })),
    languages,
    unmatchedLanguages
  };
}
