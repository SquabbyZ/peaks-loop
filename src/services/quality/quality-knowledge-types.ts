/**
 * Types for the project-level test knowledge base.
 *
 * The base routes a scenario keyword through `index.md` to stable-section
 * Markdown docs. A miss is a knowledge gap with a plain-language ask; the
 * loader never fabricates a doc, a field or a step.
 */

export type KnowledgeKind = 'interface' | 'middleware' | 'ui' | 'standard';

export type KnowledgeSection = {
  readonly heading: string;
  readonly body: string;
};

export type KnowledgeDoc = {
  readonly path: string;
  readonly title: string;
  readonly kind: KnowledgeKind;
  readonly sections: readonly KnowledgeSection[];
  /** Redacted text for evidence; the source file is never copied unredacted. */
  readonly redactedText: string;
};

export type KnowledgeRule = {
  readonly keywords: readonly string[];
  readonly docPath: string;
};

export type KnowledgeGapKind =
  | 'index-missing'
  | 'doc-missing'
  | 'section-missing'
  | 'cross-skill-citation'
  | 'sensitive-content'
  | 'no-route';

export type KnowledgeGap = {
  readonly kind: KnowledgeGapKind;
  /** The plain-language question the skill asks the person. */
  readonly ask: string;
  readonly detail: string;
};

export type KnowledgeStatus = 'ready' | 'not-run';

export type KnowledgeReport = {
  readonly status: KnowledgeStatus;
  readonly root: string;
  readonly docs: readonly KnowledgeDoc[];
  readonly rules: readonly KnowledgeRule[];
  readonly gaps: readonly KnowledgeGap[];
};

export type KnowledgeMatch = {
  readonly status: KnowledgeStatus;
  readonly matched: readonly KnowledgeDoc[];
  readonly keywords: readonly string[];
  readonly gaps: readonly KnowledgeGap[];
};
