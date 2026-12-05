import { existsSync } from 'node:fs';
import { join } from 'node:path';

import type { RequestType } from './artifact-prerequisites.js';
import {
  PRD_TEMPLATE_BODY,
  UI_TEMPLATE_BODY,
  RD_TEMPLATE_BODY,
  DESIGN_TEMPLATE_BODY,
  renderQaTemplateBody,
  SC_TEMPLATE_BODY
} from './artifact-template-bodies.js';

/**
 * Role discriminator for the six request-artifact templates. Lives here
 * (rather than in `request-artifact-service.ts`) so this pure-function
 * module has no dependency on the service. The service re-exports it for
 * back-compat with external callers.
 */
export type RequestArtifactRole = 'prd' | 'ui' | 'rd' | 'qa' | 'sc' | 'design';

/** What every role's render needs beyond the request's own identity. */
export type RenderTemplateContext = {
  requestType: RequestType | null;
  projectRoot: string;
};

/**
 * Handoff path helpers.
 *
 * on the session-id axis (`.peaks/_runtime/<sessionId>/<role>/...`)
 * instead of the deleted change-id axis
 * (`.peaks/_runtime/change/<sessionId>/<role>/...`). The session
 * dir is gitignored; the hard ban on `.peaks/_runtime/<id>/`
 * siblings remains in force.
 *
 * The render functions below emit markdown bodies that quote these
 * paths verbatim as write instructions — if the body contains a
 * banned top-level path, the sub-agent prompt will recreate the
 * forbidden dir on its next write.
 */

/** Canonical handoff path for a downstream role's request artifact. */
export function formatHandoffPath(sessionId: string, role: string, requestId: string): string {
  return `.peaks/_runtime/${sessionId}/${role}/requests/${requestId}.md`;
}

/** Canonical path for the SC commit-boundary handoff artifact. */
export function formatCommitBoundaryPath(sessionId: string, requestId: string): string {
  return `.peaks/_runtime/${sessionId}/sc/commit-boundaries/${requestId}.md`;
}

/** Canonical path for the txt skill-usage lessons log under a session scope. */
export function formatSkillUsageLessonsPath(sessionId: string): string {
  return `.peaks/_runtime/${sessionId}/txt/skill-usage-lessons.md`;
}

/**
 * The artifact's own record of its type, or nothing when nobody chose one.
 *
 * `null` means `--type` was not passed. Emitting the default here would stamp a
 * chosen-looking `- type: feature` onto every untyped request at the one moment
 * the distinction is still knowable, and `extractMetadata` would then report
 * every such request as declared. The absent line IS the record; the reader
 * substitutes the default and labels it.
 */
function renderTypeLine(requestType: RequestType | null): string {
  return requestType === null ? '' : `- type: ${requestType}\n`;
}

function renderPrdTemplate(
  requestId: string,
  _sessionId: string,
  sessionId: string,
  timestamp: string,
  requestType: RequestType | null
): string {
  return (
    `# PRD Request ${requestId}

- session: ${sessionId}
${renderTypeLine(requestType)}- source: <ticket, message URL, or "verbal" with a short sanitized quote>
- raw input (sanitized): <one-paragraph restatement of what the user actually asked for>

` +
    PRD_TEMPLATE_BODY +
    `## Handoff

- to peaks-rd: ${formatHandoffPath(sessionId, 'rd', requestId)}
- to peaks-qa: ${formatHandoffPath(sessionId, 'qa', requestId)}
- to peaks-ui: ${formatHandoffPath(sessionId, 'ui', requestId)}  (when UI involved)

## Status

- created: ${timestamp}
- last update: ${timestamp}
- state: draft
`
  );
}

function renderUiTemplate(
  requestId: string,
  _sessionId: string,
  sessionId: string,
  timestamp: string,
  requestType: RequestType | null
): string {
  return (
    `# UI Request ${requestId}

- session: ${sessionId}
- linked-prd: ${formatHandoffPath(sessionId, 'prd', requestId)}
${renderTypeLine(requestType)}- scope: full new surface | iteration on existing surface | regression fix | visual refresh
- design direction: editorial | bento | Swiss | luxury | retro-futurist | glass | product-system | other-explicit-name

` +
    UI_TEMPLATE_BODY +
    `## Handoff

- to peaks-rd: ${formatHandoffPath(sessionId, 'rd', requestId)}
- to peaks-qa: ${formatHandoffPath(sessionId, 'qa', requestId)}

## Status

- created: ${timestamp}
- last update: ${timestamp}
- state: draft
`
  );
}

function renderRdTemplate(
  requestId: string,
  _sessionId: string,
  sessionId: string,
  timestamp: string,
  requestType: RequestType | null
): string {
  return (
    `# RD Request ${requestId}

- session: ${sessionId}
- linked-prd: ${formatHandoffPath(sessionId, 'prd', requestId)}
- linked-ui:  ${formatHandoffPath(sessionId, 'ui', requestId)}  (when UI involved)
${renderTypeLine(requestType)}
` +
    RD_TEMPLATE_BODY +
    // The rid's OWN changed paths, one per line, machine-readable. The
    // declared-type rule judges THIS set instead of the whole working tree
    // (which blamed a docs rid for another slice's src change). The heading is
    // the declaration switch read by the changed-paths claims reader; an empty
    // section is a declaration of "nothing touched", and the anti-lie fallback
    // still refuses unclaimed product-source changes. The section is lint-clean
    // at init (F22) — the writer fills the concrete `changedPath:` rows.
    `## Changed paths

<!-- Add one line per changed file: changedPath: followed by the path -->

` +
    `## Handoff

- to peaks-qa: ${formatHandoffPath(sessionId, 'qa', requestId)}
- to peaks-sc: ${formatCommitBoundaryPath(sessionId, requestId)}

## Status

- created: ${timestamp}
- last update: ${timestamp}
- state: draft
`
  );
}

function renderQaTemplate(
  requestId: string,
  _sessionId: string,
  sessionId: string,
  timestamp: string,
  requestType: RequestType | null,
  hasOpenspecChanges: boolean
): string {
  return (
    `# QA Request ${requestId}

- session: ${sessionId}
- linked-prd: ${formatHandoffPath(sessionId, 'prd', requestId)}
- linked-rd:  ${formatHandoffPath(sessionId, 'rd', requestId)}
- linked-ui:  ${formatHandoffPath(sessionId, 'ui', requestId)}  (when UI involved)
${renderTypeLine(requestType)}
` +
    renderQaTemplateBody(hasOpenspecChanges) +
    `## Status

- created: ${timestamp}
- last update: ${timestamp}
- state: draft
`
  );
}

function renderScTemplate(
  requestId: string,
  _sessionId: string,
  sessionId: string,
  timestamp: string,
  requestType: RequestType | null
): string {
  return (
    `# SC Request ${requestId}

- session: ${sessionId}
- linked-prd: ${formatHandoffPath(sessionId, 'prd', requestId)}
- linked-rd:  ${formatHandoffPath(sessionId, 'rd', requestId)}
- linked-qa:  ${formatHandoffPath(sessionId, 'qa', requestId)}
- linked-ui:  ${formatHandoffPath(sessionId, 'ui', requestId)}  (when UI involved)
${renderTypeLine(requestType)}
` +
    SC_TEMPLATE_BODY +
    `- artifact workspace path: .peaks/_runtime/${sessionId}/
- memory sync authorized: yes | no
- artifact sync authorized: yes | no
- rationale if not authorized: keep local

## Rollback points

- commits / tags / branches that can revert each boundary

## Handoff

- to peaks-txt: ${formatSkillUsageLessonsPath(sessionId)} (when reusable lesson exists)

## Status

- created: ${timestamp}
- last update: ${timestamp}
- state: draft
`
  );
}

function renderDesignTemplate(
  requestId: string,
  sessionId: string,
  timestamp: string,
  requestType: RequestType | null
): string {
  return (
    `# Design Request ${requestId}

- session: ${sessionId}
${renderTypeLine(requestType)}
` +
    DESIGN_TEMPLATE_BODY +
    `## Status

- created: ${timestamp}
- last update: ${timestamp}
- state: draft
`
  );
}

export function renderTemplate(
  role: RequestArtifactRole,
  requestId: string,
  sessionId: string,
  changeSlug: string,
  timestamp: string,
  context: RenderTemplateContext
): string {
  const { requestType } = context;
  switch (role) {
    case 'prd':
      return renderPrdTemplate(requestId, sessionId, changeSlug, timestamp, requestType);
    case 'ui':
      return renderUiTemplate(requestId, sessionId, changeSlug, timestamp, requestType);
    case 'rd':
      return renderRdTemplate(requestId, sessionId, changeSlug, timestamp, requestType);
    case 'qa':
      return renderQaTemplate(
        requestId,
        sessionId,
        changeSlug,
        timestamp,
        requestType,
        existsSync(join(context.projectRoot, 'openspec', 'changes'))
      );
    case 'sc':
      return renderScTemplate(requestId, sessionId, changeSlug, timestamp, requestType);
    case 'design':
      return renderDesignTemplate(requestId, sessionId, timestamp, requestType);
  }
}
