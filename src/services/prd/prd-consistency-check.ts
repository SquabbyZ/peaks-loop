/**
 * F13 — cross-field consistency for a PRD artifact.
 *
 * `request lint` only finds unfilled placeholders, and `check-blocks` only asks
 * whether four headings exist. Neither reads the PRD as a whole, so a PRD that
 * says "local single-machine, no login" in one section and requires
 * "cannot delete another salesperson's endpoint / permission-denied state" in
 * acceptance gets through, and RD inherits an undefined role model (the
 * peaks-modelbank A2 blocker, 2026-12-05).
 *
 * The check reports a NAMED warning, never an error. A false positive on a PRD
 * that discusses both deployment shapes as alternatives must not block the
 * handoff; it must give the reader a code it can act on.
 */

export type PrdConsistencyFinding = {
  readonly code: string;
  readonly line: number;
  readonly text: string;
  readonly reason: string;
  readonly severity: 'warning';
};

/** A deployment that claims to run for one operator on one machine. */
const LOCAL_SINGLE_MACHINE =
  /本地单机|单机部署|单机运行|本地部署|local[- ]only|single[- ]machine|standalone (?:desktop|local)/i;
/** A deployment that claims more than one tenant shares the service. */
const MULTI_TENANT_SAAS = /多租户|multi[- ]tenant|saas\b/i;
/** An explicit "there is no login" declaration. */
const NO_LOGIN = /无登录|无需登录|无登录态|不登录|no[- ]login|login[- ]free|without login/i;
/**
 * A role/authorization requirement that needs a source of identity. These are
 * stronger than the bare word "role" on purpose: a PRD may discuss roles
 * generically without requiring a permission model.
 */
const ROLE_REQUIREMENT =
  /无权限态|权限态|不可删除他人|不能删除他人|不可删除其他|越权|role[- ]based access control|\bRBAC\b|权限申请|申请权限|申请路径|他人登记的/i;

/**
 * A clause that OPENS with a denial declares the opposite of the token it
 * contains: "不做多租户 SaaS" is a non-goal, not a deployment form. Splitting
 * on clause punctuation keeps "无登录、提供多租户 SaaS" affirmative for the
 * second clause while dropping the first.
 */
const CLAUSE_SPLIT = /[；;。！？，,、]/;
const NEGATION_LEAD =
  /^[\s\-*•]*(?:无|非|不|没有|未|without|no|not|non)(?:做|提供|支持|采用|使用|要|需要|include|support|use)?/i;

/** A denial immediately before the token inside an affirming clause. */
const NEGATION_TAIL =
  /(?:无|非|不|没有|未|without|no|not|non)[\s-]*(?:做|提供|支持|采用|使用|要|需要|include|support|use)?[\s-]*$/i;

function clauseDenies(clause: string): boolean {
  return NEGATION_LEAD.test(clause);
}

/** True when `line` carries at least one non-negated match of `pattern`. */
function hasAffirmativeToken(line: string, pattern: RegExp): boolean {
  const global = new RegExp(pattern.source, `${pattern.flags.replace('g', '')}g`);
  for (const clause of line.split(CLAUSE_SPLIT)) {
    if (clauseDenies(clause)) continue;
    global.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = global.exec(clause)) !== null) {
      const before = clause.slice(0, match.index);
      if (!NEGATION_TAIL.test(before)) return true;
      if (match[0].length === 0) global.lastIndex += 1;
    }
  }
  return false;
}

/** How much of the contradicting acceptance line the reason quotes. */
const REASON_QUOTE_CHARS = 80;

type LineHit = { readonly line: number; readonly text: string };

function firstHit(content: string, pattern: RegExp): LineHit | null {
  const lines = content.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (pattern.test(line)) return { line: i + 1, text: line.trim() };
  }
  return null;
}

function firstAffirmativeHit(content: string, pattern: RegExp): LineHit | null {
  const lines = content.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (hasAffirmativeToken(line, pattern)) return { line: i + 1, text: line.trim() };
  }
  return null;
}

function warning(code: string, hit: LineHit, reason: string): PrdConsistencyFinding {
  return { code, line: hit.line, text: hit.text, reason, severity: 'warning' };
}

/**
 * Scan a PRD body for two named cross-field contradictions. Pure: the same
 * bytes and the same result every run.
 */
export function checkPrdConsistency(content: string): PrdConsistencyFinding[] {
  const findings: PrdConsistencyFinding[] = [];

  const local = firstAffirmativeHit(content, LOCAL_SINGLE_MACHINE);
  const saas = firstAffirmativeHit(content, MULTI_TENANT_SAAS);
  if (local !== null && saas !== null) {
    findings.push(
      warning(
        'PRD_CONSISTENCY_LOCAL_VS_SAAS',
        saas.line >= local.line ? saas : local,
        'The PRD declares BOTH a local single-machine deployment and a multi-tenant SaaS ' +
          'deployment. Pick one deployment form, or label the other as an explicit future ' +
          'option in ## Non-goals.'
      )
    );
  }

  const noLogin = firstHit(content, NO_LOGIN);
  const roleRequirement = firstHit(content, ROLE_REQUIREMENT);
  if ((local !== null || noLogin !== null) && roleRequirement !== null) {
    findings.push(
      warning(
        'PRD_CONSISTENCY_LOCAL_OR_NO_LOGIN_VS_ROLE',
        roleRequirement,
        `The PRD declares ${local !== null ? 'a local single-machine deployment' : 'no login'} ` +
          '(so there is no identity source) yet requires role/permission behavior ' +
          `("${roleRequirement.text.slice(0, REASON_QUOTE_CHARS)}"). Mark that acceptance criterion N/A, ` +
          'or name a non-UI source of the acting user/role.'
      )
    );
  }

  return findings;
}
