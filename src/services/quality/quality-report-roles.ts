/**
 * Role-aware plain-language rendering of one quality report.
 *
 * The renderer follows the `peaks-eli5` style: outcome first, one idea per
 * sentence, a one-line explanation for a term the first time it appears. It only
 * explains the rule-computed numbers; it never changes a score or a verdict.
 */

/* eslint-disable no-magic-numbers -- display limits are presentation constants */

import type { AggregateCheck, ReportRole, RoleSummaries } from './quality-report-types.js';
import type { GateStatus, QualityFinding } from './quality-types.js';

export const REPORT_ROLES: readonly ReportRole[] = ['developer', 'tester', 'product', 'designer'];

export type RoleRenderInput = {
  readonly status: GateStatus;
  readonly total: number;
  readonly checks: readonly AggregateCheck[];
  readonly findings: readonly QualityFinding[];
};

const STATUS_TEXT: Record<GateStatus, string> = {
  pass: '这次发布的质量门通过了。',
  fail: '这次发布没有通过质量门。',
  blocked: '这次发布被拦住了，有检查没跑或缺少记录。'
};

const TERM_EXPLANATIONS: readonly { readonly term: string; readonly text: string }[] = [
  { term: 'p95', text: 'p95 是 100 个请求里 95 个都比它快的那个时间。' },
  { term: 'p99', text: 'p99 是 100 个请求里 99 个都比它快的那个时间。' },
  { term: 'LCP', text: 'LCP 是页面最大内容出现需要的时间。' },
  { term: 'CLS', text: 'CLS 是页面内容跳动的程度。' },
  { term: 'TBT', text: 'TBT 是页面卡住的总时间。' },
  { term: 'token', text: 'token 是设计变量的名字，例如一个颜色或一段间距。' },
  { term: 'not-run', text: 'not-run 是“没跑”，按失败算，不是通过。' }
];

function checkFor(checks: readonly AggregateCheck[], checkId: string): AggregateCheck | null {
  return checks.find((check) => check.checkId === checkId) ?? null;
}

function badChecks(checks: readonly AggregateCheck[]): AggregateCheck[] {
  return checks.filter(
    (check) => check.status === 'fail' || check.status === 'blocked' || check.status === 'missing'
  );
}

function dimensionText(check: AggregateCheck | null): string {
  if (check === null) return '';
  const dimensions = check.dimensions
    .map((dimension) => `${dimension.dimension} ${dimension.score}/100`)
    .join('，');
  return dimensions.length > 0 ? `（${dimensions}）` : '';
}

function findingLines(
  findings: readonly QualityFinding[],
  prefix: string,
  limit: number
): string[] {
  return findings
    .filter((finding) => finding.ruleId.startsWith(prefix))
    .slice(0, limit)
    .map(
      (finding) =>
        `- ${finding.message} 发生了什么：${finding.plainLanguage.what} 为什么重要：${finding.plainLanguage.why} 怎么改：${finding.plainLanguage.how}`
    );
}

function developerText(input: RoleRenderInput): string {
  const lines = [
    STATUS_TEXT[input.status],
    `规则算出的总分是 ${input.total}/100，这段说明不会改分。`
  ];
  const bad = badChecks(input.checks);
  if (bad.length > 0) {
    lines.push('需要先处理的检查：');
    for (const check of bad) lines.push(`- ${check.checkId}：${check.message}`);
  }
  const findings = input.findings.slice(0, 3);
  if (findings.length > 0) {
    lines.push('最需要先看的发现：');
    for (const finding of findings) {
      lines.push(
        `- ${finding.message} 发生了什么：${finding.plainLanguage.what} 为什么重要：${finding.plainLanguage.why} 怎么改：${finding.plainLanguage.how}`
      );
    }
  }
  lines.push(
    '下一步：让助手重新运行失败的检查；需要改代码时，完整修复转 peaks-code，快速修复转 peaks-race-code。'
  );
  return lines.join('\n');
}

function testerText(input: RoleRenderInput): string {
  const cases = checkFor(input.checks, 'testcases');
  const lines = [
    STATUS_TEXT[input.status],
    `规则算出的总分是 ${input.total}/100，这段说明不会改分。`
  ];
  if (cases === null) {
    lines.push('测试用例评分没有记录，按未运行算，不能当作通过。');
  } else {
    lines.push(
      `用例评分是 ${cases.total ?? '—'}/100${dimensionText(cases)}；断言质量是“每一步有没有明确期望值”，覆盖完整性是“正向和异常场景够不够”。`
    );
    if (cases.status !== 'pass') lines.push(`用例检查当前是 ${cases.status}：${cases.message}`);
  }
  lines.push(
    '下一步：补齐正向和异常场景、补明确断言，再让助手重新评分；评分由规则计算，不会因为解释而变高。'
  );
  return lines.join('\n');
}

function productRisks(input: RoleRenderInput): string[] {
  const risks: string[] = [];
  const routes = checkFor(input.checks, 'routes');
  if (routes !== null && routes.status !== 'pass') {
    risks.push('有页面还在测试，或者页面没有需求/单号依据。');
  }
  const design = checkFor(input.checks, 'design');
  if (design !== null && design.status === 'fail') {
    risks.push('页面和设计稿看起来不一致。');
  }
  const web = checkFor(input.checks, 'web-perf');
  if (web !== null && web.status === 'fail') {
    risks.push('页面加载或流畅度没有达到项目预算。');
  }
  const contract = checkFor(input.checks, 'contract');
  if (contract !== null && contract.status === 'fail') {
    risks.push('接口改动会让已有调用方出错。');
  }
  return risks;
}

function productText(input: RoleRenderInput): string {
  const canRelease = input.status === 'pass' ? '现在可以继续上线流程。' : '现在还不能上线。';
  const lines = [
    STATUS_TEXT[input.status],
    canRelease,
    `质量分是 ${input.total}/100（规则算出来的）。`
  ];
  const risks = productRisks(input);
  if (risks.length > 0) {
    lines.push('用户可能遇到的问题：');
    for (const risk of risks) lines.push(`- ${risk}`);
  } else {
    lines.push('这次没有看到会直接影响用户的问题。');
  }
  lines.push('下一步：让研发修完问题，或者给出有负责人和过期时间的书面豁免，再重新检查。');
  return lines.join('\n');
}

function designerText(input: RoleRenderInput): string {
  const design = checkFor(input.checks, 'design');
  const style = checkFor(input.checks, 'style');
  const lines = [STATUS_TEXT[input.status], `质量分是 ${input.total}/100（规则算出来的）。`];
  if (design === null) {
    lines.push('设计比对没有记录，按未运行算。');
  } else if (design.status === 'pass') {
    lines.push('设计稿和实际页面的差异在项目阈值内。');
  } else if (design.status === 'fail') {
    lines.push(
      `设计稿和实际页面的差异超出了阈值${dimensionText(design)}；热点网格会指出差异最大的区域。`
    );
  } else {
    lines.push('设计比对没有完成（缺少设计稿、截图或阈值），按未运行算。');
  }
  if (style !== null) {
    const styleFindings = findingLines(input.findings, 'STYLE_', 2);
    if (styleFindings.length > 0) {
      lines.push('样式问题：');
      lines.push(...styleFindings);
    }
  }
  lines.push(
    '下一步：把设计稿、实际截图、差异图和热点网格交给研发；非研发把它登记成样式问题，让研发修。'
  );
  return lines.join('\n');
}

function withTermExplanations(text: string): string {
  const missing = TERM_EXPLANATIONS.filter(
    (entry) => text.includes(entry.term) && !text.includes(entry.text)
  );
  if (missing.length === 0) return text;
  return `${text}\n名词解释：${missing.map((entry) => entry.text).join(' ')}`;
}

/** Render the same report for one audience, without changing any score. */
export function renderRoleSummary(input: RoleRenderInput, role: ReportRole): string {
  const text =
    role === 'developer'
      ? developerText(input)
      : role === 'tester'
        ? testerText(input)
        : role === 'product'
          ? productText(input)
          : designerText(input);
  return withTermExplanations(text);
}

/** Render all four audiences from the same rule-computed report. */
export function renderRoleSummaries(input: RoleRenderInput): RoleSummaries {
  return {
    developer: renderRoleSummary(input, 'developer'),
    tester: renderRoleSummary(input, 'tester'),
    product: renderRoleSummary(input, 'product'),
    designer: renderRoleSummary(input, 'designer')
  };
}
