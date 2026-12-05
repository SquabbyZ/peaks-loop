// `src/services/standards/standards-templates.ts`
//
// The standards write plan's template set: which files a project gets and what
// each one renders to. Extracted verbatim from `project-standards-service.ts`,
// which is already over the repo's file-size cap — the three new API / database
// / backend-security templates therefore land here, not in the over-cap module.
// Behaviour is unchanged for the four pre-existing managed files.
import type { ProjectContext } from './project-context.js';
import type { StandardsLanguage } from './project-standards-service.js';
import type { ProjectScripts } from './project-scripts.js';
import type { StandardsConstitution } from './standards-constitution.js';
import {
  renderApiDesign,
  renderBackendSecurity,
  renderDatabaseDesign
} from './standards-render-api-db.js';
import { renderAgentsMd, renderClaudeMdPointer } from './standards-render-agents.js';
import {
  renderCodeReview,
  renderCommonCodingStyle,
  renderLanguageCodingStyle,
  renderSecurity
} from './standards-render.js';

/** One file the standards writer plans to create. */
export type StandardsTemplate = {
  readonly relativePath: string;
  readonly content: string;
};

/** The standards directory of the 2.0 canonical layout. */
export const CANONICAL_RULES_ROOT = '.peaks/standards';

/** The standards directory of the 1.x layout a thick `.claude/rules/` tree implies. */
export const LEGACY_RULES_ROOT = '.claude/rules';

/** The API / database / backend-security templates every project receives. */
function renderCommonApiDbTemplates(rulesRoot: string): readonly StandardsTemplate[] {
  return [
    {
      relativePath: `${rulesRoot}/common/api-design.md`,
      content: renderApiDesign()
    },
    {
      relativePath: `${rulesRoot}/common/database-design.md`,
      content: renderDatabaseDesign()
    },
    {
      relativePath: `${rulesRoot}/common/backend-security.md`,
      content: renderBackendSecurity()
    }
  ];
}

/**
 * The 2.0 canonical layout: the shared cross-tool body, the pointer that
 * imports it, and the project-local standards tree.
 */
export function createCanonicalTemplates(input: {
  readonly constitution: StandardsConstitution;
  readonly language: StandardsLanguage;
  readonly ctx: ProjectContext;
  readonly scripts: ProjectScripts;
}): StandardsTemplate[] {
  const templates: StandardsTemplate[] = [
    {
      relativePath: input.constitution.bodyFile,
      content: renderAgentsMd(input.language, input.scripts, CANONICAL_RULES_ROOT)
    }
  ];
  if (input.constitution.pointerFile !== null) {
    templates.push({
      relativePath: input.constitution.pointerFile,
      content: renderClaudeMdPointer()
    });
  }
  templates.push(
    {
      relativePath: '.peaks/standards/common/code-review.md',
      content: renderCodeReview(input.ctx)
    },
    {
      relativePath: '.peaks/standards/common/coding-style.md',
      content: renderCommonCodingStyle(input.ctx)
    },
    { relativePath: '.peaks/standards/common/security.md', content: renderSecurity(input.ctx) },
    ...renderCommonApiDbTemplates(CANONICAL_RULES_ROOT),
    {
      relativePath: `.peaks/standards/${input.language}/coding-style.md`,
      content: renderLanguageCodingStyle(input.language, input.ctx)
    }
  );
  return templates;
}

/**
 * Legacy 1.x templates — used only when the consumer project
 * still carries a thick `.claude/rules/` tree. These mirror the
 * historical 1.x install layout so the existing files are not
 * silently overwritten; the caller should follow up with
 * `peaks standards migrate --from-claude-rules` to converge to
 * the 2.0 canonical layout.
 *
 * The constitution is the SAME two files as in the 2.0 layout — the body
 * plus the pointer that imports it — so a project on either layout ends up
 * with one body and one pointer; only the directory the body points its
 * standards reads at differs.
 */
export function createLegacyOneXTemplates(input: {
  readonly constitution: StandardsConstitution;
  readonly language: StandardsLanguage;
  readonly ctx: ProjectContext;
  readonly scripts: ProjectScripts;
}): StandardsTemplate[] {
  const templates: StandardsTemplate[] = [
    {
      relativePath: input.constitution.bodyFile,
      content: renderAgentsMd(input.language, input.scripts, LEGACY_RULES_ROOT)
    }
  ];
  if (input.constitution.pointerFile !== null) {
    templates.push({
      relativePath: input.constitution.pointerFile,
      content: renderClaudeMdPointer()
    });
  }
  templates.push(
    { relativePath: '.claude/rules/common/code-review.md', content: renderCodeReview(input.ctx) },
    {
      relativePath: '.claude/rules/common/coding-style.md',
      content: renderCommonCodingStyle(input.ctx)
    },
    { relativePath: '.claude/rules/common/security.md', content: renderSecurity(input.ctx) },
    ...renderCommonApiDbTemplates(LEGACY_RULES_ROOT),
    {
      relativePath: `.claude/rules/${input.language}/coding-style.md`,
      content: renderLanguageCodingStyle(input.language, input.ctx)
    }
  );
  return templates;
}
