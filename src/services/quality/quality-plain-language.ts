/**
 * Plain-language explanations for the quality findings.
 *
 * The deterministic message stays in `message`; this layer only explains it in
 * everyday words (what happened, why it matters, how to fix or decide) and never
 * changes a verdict or a score.
 */

import { QUALITY_ROUTE_CHECK_ID, type ControlLoop, type QualityFinding } from './quality-types.js';

export const ROUTE_CONTROL_LOOP: ControlLoop = {
  feedbackSource:
    'The check record and its evidence file; the gate reads those files, not a model opinion.',
  stability:
    'The same frozen scope, build manifest and preview route list produce the same verdict; only timestamps and the evidence hash change.',
  observability:
    'Each finding names the route, sourceFile:line, rule id, ticket id/status, and the evidence path is in the ledger.',
  controllability:
    'A person can accept the requirement, verify the bug, remove the route, or add a valid waiver; the next run can reach pass.'
};

export const GATE_CONTROL_LOOP: ControlLoop = {
  feedbackSource: 'The hash-chained ledger records written by the required checks.',
  stability:
    'A missing, stale, wrong-commit, tampered or not-run record blocks; re-running the check at the same commit restores a pass.',
  observability:
    'Each check status, record hash, evidence path and waiver is listed in gate-<release-id>.json and its Markdown summary.',
  controllability:
    'Run the missing check, fix the finding, or add a waiver with an owner, approver and an expiry inside 7 days.'
};

export const STYLE_CONTROL_LOOP: ControlLoop = {
  feedbackSource:
    'The CSS/SCSS/LESS and component ASTs, plus the allowlist file; no model and no regex decide a verdict.',
  stability:
    'The same files and allowlist produce the same findings; a parse failure is not-run, never a regex pass.',
  observability:
    'Each finding names the file, 1-based line and column, rule id, hit value and a suggested token or allowlist entry.',
  controllability:
    'Replace the literal with a token, remove !important, or add an exact allowlist entry with an owner and an expiry inside 7 days.'
};

export const TESTCASE_CONTROL_LOOP: ControlLoop = {
  feedbackSource:
    'The parsed Markdown case table and the five rule-computed dimensions; no model opinion changes a score or a verdict.',
  stability:
    'The same case table and configuration produce the same scores and verdict; an unreadable table or missing required column is not-run.',
  observability:
    'Each deduction names the case id, the dimension and the reason; the scorecard and evidence path are in the report.',
  controllability:
    'Add the missing positive/exception case, assertion layer, precondition, test data, cleanup, owner or priority, then re-run the score.'
};

const TESTCASE_DIMENSION_LABEL: Record<string, string> = {
  coverage_completeness: '覆盖完整性',
  assertion_quality: '断言质量',
  exception_flow_coverage: '异常流覆盖',
  executability: '可执行性',
  maintainability: '可维护性'
};

export function testCaseDeductionFinding(input: {
  readonly caseId: string;
  readonly dimension: string;
  readonly reason: string;
}): QualityFinding {
  const label = TESTCASE_DIMENSION_LABEL[input.dimension] ?? input.dimension;
  return {
    checkId: 'testcases',
    ruleId: 'QUALITY_TESTCASE_DEDUCTION',
    severity: 'warning',
    route: null,
    sourceFile: null,
    line: null,
    column: null,
    ticketId: null,
    ticketStatus: input.caseId,
    hitValue: null,
    suggestion: null,
    message: `用例 ${input.caseId} 在「${label}」维度扣分：${input.reason}`,
    plainLanguage: {
      what: `用例 ${input.caseId} 在「${label}（${input.dimension}）」维度扣分：${input.reason}`,
      why: '用例不够完整或不够明确，提测时会漏掉场景或无法判断是否真的通过。',
      how: '按扣分原因补齐用例，再重新运行评分；门槛和维度最低分都不会因为解释而降低。'
    }
  };
}

const SENSITIVE_LABEL: Record<string, string> = {
  'private-key': '私钥',
  'aws-access-key': '云访问密钥',
  'github-token': '代码托管令牌',
  'api-key': '接口密钥',
  'authorization-header': '授权头',
  cookie: 'Cookie',
  'personal-id': '身份证号',
  phone: '手机号',
  email: '邮箱',
  credential: '账号或令牌'
};

export function testCaseSensitiveFinding(caseId: string, kind: string): QualityFinding {
  const label = SENSITIVE_LABEL[kind] ?? '敏感值';
  return {
    checkId: 'testcases',
    ruleId: 'QUALITY_TESTCASE_SENSITIVE_DATA',
    severity: 'error',
    route: null,
    sourceFile: null,
    line: null,
    column: null,
    ticketId: null,
    ticketStatus: caseId,
    hitValue: null,
    suggestion: 'Replace the value with a placeholder or an environment-variable reference.',
    message: `用例 ${caseId} 含疑似${label}，请脱敏。`,
    plainLanguage: {
      what: `用例 ${caseId} 里有疑似${label}。`,
      why: '真实密钥、Cookie 或个人信息会泄露到测试记录和报告里。',
      how: '把这些值换成占位符或环境变量引用，再重新运行；证据里不会保存原始值。'
    }
  };
}

export const DESIGN_CONTROL_LOOP: ControlLoop = {
  feedbackSource:
    'The measured pixel diff from the existing peaks design diff comparison; peaks design critique is advisory only and never the blocking basis.',
  stability:
    'The same two PNGs, grid, pixel threshold and diff threshold produce the same percentage and hotspots; a missing input or unjudgeable noise is not-run.',
  observability:
    'The evidence records the diff percentage, threshold, hotspots, viewport/DPR/device, image paths and environment hash.',
  controllability:
    'Fix the page, recapture the screenshot, and re-run; no model opinion or critique score may turn an over-threshold diff into a pass.'
};

export const DESIGN_NEXT_STEPS = {
  developer:
    'Hand this finding to peaks-code for a full fix, or peaks-race-code for a quick fix; the quality check itself edits no code.',
  nonDeveloper:
    'Register a style issue for the developer and attach the evidence paths (design, screenshot, diff image and hotspot grid); the Feishu write arrives in a later slice.'
} as const;

export function designFinding(input: {
  readonly ruleId: 'QUALITY_DESIGN_DIFF_OVER_THRESHOLD';
  readonly message: string;
}): QualityFinding {
  return {
    checkId: 'design',
    ruleId: input.ruleId,
    severity: 'error',
    route: null,
    sourceFile: null,
    line: null,
    column: null,
    ticketId: null,
    ticketStatus: null,
    hitValue: null,
    suggestion:
      'Fix the layout or styling difference, or raise the project threshold with a recorded human confirmation.',
    message: input.message,
    plainLanguage: {
      what: `设计稿和实际页面的差异超出了项目阈值。${input.message}`,
      why: '用户看到的页面和设计稿不一致，说明样式或布局没有按设计还原。',
      how: '先看热点网格定位差异区域，修复后重新截图再比对。研发可以转 peaks-code 或 peaks-race-code；非研发把证据登记为样式问题交给研发。不要用 critique 的建议分数代替像素比对。'
    }
  };
}

function routePlainLanguage(ruleId: string, route: string): QualityFinding['plainLanguage'] {
  switch (ruleId) {
    case 'QUALITY_ROUTE_IN_TEST':
      return {
        what: `页面 ${route} 所属的需求还没验收，或 bug 还没验证通过。`,
        why: '它可能还在改，上线后用户会看到未完成的页面。',
        how: '把需求验收或 bug 验证通过，或者把这个页面从这次发布里拿掉。'
      };
    case 'QUALITY_ROUTE_NO_TICKET_BASIS':
      return {
        what: `新页面 ${route} 没有对应的需求或 bug 单号。`,
        why: '没有依据就无法判断它是否已完成，所以默认当作还在测试。',
        how: '给页面补一个需求或 bug 单号并确认状态，或者不要把它放进生产构建。'
      };
    case 'QUALITY_ROUTE_EXTRA':
      return {
        what: `构建里出现了发布范围之外的页面 ${route}。`,
        why: '它没有被这次发布确认，可能是误发布。',
        how: '把页面移出构建，或先把它的需求/单号加入发布范围并确认。'
      };
    case 'QUALITY_ROUTE_PREVIEW_EXTRA':
      return {
        what: `预发环境里出现了发布范围之外的页面 ${route}。`,
        why: '上线后用户会看到这个页面。',
        how: '把页面从预发移除，或补上需求/单号依据并重新冻结发布范围。'
      };
    default:
      return {
        what: `页面 ${route} 改过，但没有需求或 bug 单号依据。`,
        why: '无法确认这次改动是否完成。',
        how: '补上需求/单号并确认状态，或移除这次改动。'
      };
  }
}

export function routeFinding(input: {
  ruleId: string;
  route: string;
  sourceFile: string | null;
  line: number | null;
  ticketId: string | null;
  ticketStatus: string | null;
  message: string;
}): QualityFinding {
  return {
    checkId: QUALITY_ROUTE_CHECK_ID,
    ruleId: input.ruleId,
    severity: 'error',
    route: input.route,
    sourceFile: input.sourceFile,
    line: input.line,
    column: null,
    ticketId: input.ticketId,
    ticketStatus: input.ticketStatus,
    hitValue: null,
    suggestion: null,
    message: input.message,
    plainLanguage: routePlainLanguage(input.ruleId, input.route)
  };
}

export function gateFinding(message: string, ruleId = 'QUALITY_GATE_CHECK_FAILED'): QualityFinding {
  const tampered = ruleId === 'QUALITY_LEDGER_TAMPERED';
  return {
    checkId: 'gate',
    ruleId,
    severity: 'error',
    route: null,
    sourceFile: null,
    line: null,
    column: null,
    ticketId: null,
    ticketStatus: null,
    hitValue: null,
    suggestion: null,
    message,
    plainLanguage: {
      what: message,
      why: tampered
        ? '发布门无法确认这项检查的结果是否被改过，所以不能放行。'
        : '这项检查是发布必须项，没通过或没跑就不能上线。',
      how: tampered
        ? '恢复账本和证据文件，或重新运行这项检查生成新的记录。'
        : '按检查报告修复，或添加有负责人、批准人和过期时间的豁免。'
    }
  };
}
