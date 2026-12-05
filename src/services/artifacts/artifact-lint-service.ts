import { showRequestArtifact, type RequestArtifactRole } from './request-artifact-service.js';
import { isRequestType, VALID_REQUEST_TYPES } from './artifact-prerequisites.js';
import { checkPrdConsistency } from '../prd/prd-consistency-check.js';
import { allowedStatesForRole, locateArtifactState } from './request-artifact-state-helpers.js';

export type ArtifactLintSeverity = 'error' | 'warning';

export type ArtifactLintFinding = {
  line: number;
  text: string;
  reason: string;
  severity: ArtifactLintSeverity;
  /** A stable name for a finding the reader may act on by code (F13). */
  code?: string;
};

export type ArtifactLintReport = {
  ok: boolean;
  role: RequestArtifactRole;
  requestId: string;
  path: string;
  totalLines: number;
  findings: ArtifactLintFinding[];
};

export type LintArtifactOptions = {
  projectRoot: string;
  role: RequestArtifactRole;
  requestId: string;
  sessionId?: string;
};

// Patterns that indicate an unfilled placeholder. Order matters — earlier patterns win.
type Rule = {
  test: (line: string) => boolean;
  reason: string;
  severity: ArtifactLintSeverity;
};

const RULES: ReadonlyArray<Rule> = [
  {
    test: (line) => /<[A-Za-z][^>]*>/.test(line.trim()) && !/^\s*-?\s*linked-/i.test(line),
    reason: 'Contains an unfilled <placeholder> token',
    severity: 'error'
  },
  {
    test: (line) => /^\s*-\s*\.\.\.\s*$/.test(line),
    reason: 'Bullet point is only "..." — replace with real content',
    severity: 'error'
  },
  {
    test: (line) => /\bTBD\b|\bTODO\b|\bFIXME\b|\bXXX\b/.test(line),
    reason: 'Contains TBD/TODO/FIXME/XXX marker',
    severity: 'warning'
  },
  {
    test: (line) => /^\s*-\s*$/.test(line),
    reason: 'Empty bullet point — replace with real content or remove',
    severity: 'warning'
  }
];

// Lines that should never be flagged even if they match a rule (template scaffolding).
const ALLOWLIST_PATTERNS: ReadonlyArray<RegExp> = [
  /^#+\s/, // markdown headers
  /^\s*```/, // code fences
  /^\s*-\s*last update:/i, // metadata
  /^\s*-\s*created:/i,
  /^\s*-\s*type:\s*(feature|bugfix|refactor|docs|config|chore)\s*$/i,
  /^\s*-\s*session:\s*[a-z0-9-]+/i,
  /^\s*-\s*transition note/i // bypass / repair notes are not placeholders
];

function isAllowlisted(line: string): boolean {
  return ALLOWLIST_PATTERNS.some((pattern) => pattern.test(line));
}

/**
 * Remove inline code spans (`...`) before applying placeholder rules. Content
 * inside backticks is literal example text — e.g. a documented command syntax
 * `peaks sop init <id>` — not an unfilled prose placeholder. Lint checks prose,
 * not code, so a `<...>` token only counts when it appears outside code spans.
 */
function stripInlineCode(line: string): string {
  return line.replace(/`[^`]*`/g, '');
}

/**
 * The reader's own `- type:` locator: `extractMetadata` trims every line before
 * matching, and takes everything after `type:`. `- state:` is matched at column
 * 0, exactly as `locateArtifactState` does. Both are "handled" whether the value
 * is valid or not, so the placeholder rules never fire on the same line.
 */
const METADATA_TYPE_RE = /^-\s*type:\s*(.+?)\s*$/;
const METADATA_STATE_RE = /^-\s*state:\s*(.+?)\s*$/;

type MetadataCheck = { handled: false } | { handled: true; reason: string | null };

function checkMetadataLine(rawLine: string, role: RequestArtifactRole): MetadataCheck {
  const typeMatch = METADATA_TYPE_RE.exec(rawLine.trim());
  if (typeMatch?.[1] !== undefined) {
    const value = typeMatch[1];
    return {
      handled: true,
      reason: isRequestType(value)
        ? null
        : `Invalid - type: "${value}" — expected one of: ${VALID_REQUEST_TYPES.join(', ')}`
    };
  }
  const stateMatch = METADATA_STATE_RE.exec(rawLine);
  if (stateMatch?.[1] !== undefined) {
    const value = stateMatch[1];
    const allowed = allowedStatesForRole(role);
    return {
      handled: true,
      reason: (allowed as ReadonlyArray<string>).includes(value)
        ? null
        : `Invalid - state: "${value}" for role ${role} — expected one of: ${allowed.join(', ')}`
    };
  }
  return { handled: false };
}

/** The finding a metadata line produces, or `undefined` when the line is not metadata. */
function metadataFinding(
  rawLine: string,
  role: RequestArtifactRole,
  line: number
): ArtifactLintFinding | null | undefined {
  const metadata = checkMetadataLine(rawLine, role);
  if (!metadata.handled) return undefined;
  if (metadata.reason === null) return null;
  return { line, text: rawLine.trim(), reason: metadata.reason, severity: 'error' };
}

/**
 * The finding for an artifact with NO `- state:` line, or null when the reader
 * can locate one. The locator is the reader's own (`locateArtifactState`), so
 * this check agrees with the transition's fail-closed `STATE_ORDER_UNREADABLE`
 * instead of only with the per-line spelling rule in `checkMetadataLine`.
 */
function missingStateFinding(
  lines: ReadonlyArray<string>,
  role: RequestArtifactRole
): ArtifactLintFinding | null {
  if (locateArtifactState(lines).stateLineIndex !== -1) return null;
  const allowed = allowedStatesForRole(role);
  return {
    line: 1,
    text: '(no - state: line)',
    reason: `Missing - state: line for role ${role} — expected one of: ${allowed.join(', ')}`,
    severity: 'error'
  };
}

/** The first placeholder rule this line violates, or null when it violates none. */
function firstRule(rawLine: string): Rule | null {
  const testLine = stripInlineCode(rawLine);
  for (const rule of RULES) {
    if (rule.test(testLine)) return rule;
  }
  return null;
}

function scanLines(lines: ReadonlyArray<string>, role: RequestArtifactRole): ArtifactLintFinding[] {
  const findings: ArtifactLintFinding[] = [];
  let insideFence = false;
  for (const [index, rawLine] of lines.entries()) {
    // Fenced code blocks hold literal examples, not prose to fill; skip their
    // contents entirely (the fence delimiters themselves toggle the state).
    if (/^\s*```/.test(rawLine)) {
      insideFence = !insideFence;
      continue;
    }
    if (insideFence) continue;
    const metadata = metadataFinding(rawLine, role, index + 1);
    if (metadata !== undefined) {
      if (metadata !== null) findings.push(metadata);
      continue;
    }
    if (isAllowlisted(rawLine)) continue;
    const rule = firstRule(rawLine);
    if (rule !== null) {
      findings.push({
        line: index + 1,
        text: rawLine.trim(),
        reason: rule.reason,
        severity: rule.severity
      });
    }
  }
  return findings;
}

export async function lintRequestArtifact(
  options: LintArtifactOptions
): Promise<ArtifactLintReport | null> {
  const showOptions: Parameters<typeof showRequestArtifact>[0] = {
    projectRoot: options.projectRoot,
    role: options.role,
    requestId: options.requestId
  };
  if (options.sessionId !== undefined) {
    showOptions.sessionId = options.sessionId;
  }
  const artifact = await showRequestArtifact(showOptions);
  if (artifact === null) {
    return null;
  }
  const lines = artifact.content.split(/\r?\n/);
  const findings = scanLines(lines, options.role);
  // F13: a PRD is a cross-field document — its placeholders can all be filled
  // while two sections contradict each other. The consistency pass reports
  // named WARNINGS (never errors), so a false positive cannot block a handoff.
  if (options.role === 'prd') {
    for (const finding of checkPrdConsistency(artifact.content)) findings.push(finding);
  }
  const missingState = missingStateFinding(lines, options.role);
  if (missingState !== null) findings.unshift(missingState);
  const hasError = findings.some((finding) => finding.severity === 'error');
  return {
    ok: !hasError,
    role: options.role,
    requestId: options.requestId,
    path: artifact.path,
    totalLines: lines.length,
    findings
  };
}
