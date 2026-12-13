/**
 * Parse explicit acceptance criteria and map each one to the C01–C14 tags, the
 * seven-strategy model and the check that can attest it. C08–C14 name the API,
 * performance and automation standards; a criterion that carries one of them
 * needs its own linked case, because a check record alone cannot attest it.
 */

import type { MappedCriterion, ParsedCriterion } from './quality-acceptance-types.js';

export const API_STANDARD_TAGS: readonly string[] = [
  'C08',
  'C09',
  'C10',
  'C11',
  'C12',
  'C13',
  'C14'
];

const TAG_RULES: readonly {
  readonly pattern: RegExp;
  readonly tag: string;
  readonly strategy?: string;
}[] = [
  {
    pattern: /\b(error|reject|invalid|fail|negative|wrong)\b|错误|失败|异常|拒绝/i,
    tag: 'C02',
    strategy: 'negative'
  },
  {
    pattern: /\b(boundary|limit|max|min|maximum|minimum)\b|边界|上限|下限/i,
    tag: 'C03',
    strategy: 'boundary'
  },
  { pattern: /\b(equivalence|class|partition)\b|等价/i, tag: 'C04', strategy: 'equivalence' },
  {
    pattern: /\b(state|status|role|transition)\b|状态|角色|流转/i,
    tag: 'C05',
    strategy: 'state-flow'
  },
  {
    pattern: /\b(scenario|end-to-end|e2e|workflow)\b|场景|流程/i,
    tag: 'C06',
    strategy: 'scenario'
  },
  {
    pattern: /\b(priority|type|classification)\b|优先级|类型/i,
    tag: 'C07',
    strategy: 'priority-type'
  },
  {
    pattern: /\b(decision table|combination|combination)\b|决策表|组合/i,
    tag: 'C05',
    strategy: 'decision-table'
  },
  {
    pattern:
      /\b(required field|field is required|missing field|missing required|mandatory field|required parameter)\b|必填|字段缺失|缺少字段/i,
    tag: 'C08'
  },
  {
    pattern: /\b(field type|validation|validate|invalid format|optional field)\b|类型|校验|格式/i,
    tag: 'C09'
  },
  {
    pattern: /\b(error code|business code|status code|http status)\b|错误码|业务码|状态码/i,
    tag: 'C10'
  },
  {
    pattern:
      /\b(auth|authentication|authoriz\w*|permission|unauthorized|forbidden|credential)\b|\b(?:access|bearer|session|auth|login|valid)\s+token\b|鉴权|权限|令牌|登录/i,
    tag: 'C11'
  },
  {
    pattern: /\b(idempot\w*|concurren\w*|race condition|duplicate request)\b|幂等|并发/i,
    tag: 'C12'
  },
  {
    pattern:
      /\b(latency|p95|p99|throughput|performance|response time|cpu|memory)\b|延迟|吞吐|性能|响应时间|内存/i,
    tag: 'C13'
  },
  {
    pattern:
      /\b(ci|continuous integration|pipeline|automation|automated|regression suite|subjective|reviewer|manual)\b|流水线|自动化|回归|人工|主观/i,
    tag: 'C14'
  }
];

const CHECK_RULES: readonly { readonly pattern: RegExp; readonly checkId: string }[] = [
  { pattern: /\b(contract|openapi|schema)\b|契约/i, checkId: 'contract' },
  { pattern: /\b(api|endpoint|p95|p99|latency|autocannon)\b|接口|延迟/i, checkId: 'api-latency' },
  { pattern: /\b(lighthouse|lcp|cls|tbt|web perf|performance)\b|性能/i, checkId: 'web-perf' },
  { pattern: /\b(design|pixel|layout|visual)\b|设计|像素/i, checkId: 'design' },
  { pattern: /\b(route|preview|page|build)\b|路由|页面/i, checkId: 'routes' }
];

const CRITERION_HEADER = /(criterion|acceptance|requirement|标准|验收)/;
const SEPARATOR = /^\s*\|?[\s:|-]*-[\s:|-]*\|?\s*$/;

function explicitCheck(text: string): string | null {
  return /(?:^|\s)check\s*[:=]\s*([a-z-]+)/i.exec(text)?.[1]?.toLowerCase() ?? null;
}

function explicitId(text: string): string | null {
  return /\b([A-Z]{1,4}-\d{1,3})\b/.exec(text)?.[1] ?? null;
}

function cleanText(text: string): string {
  return text
    .replace(/^\s*[-*]\s*/, '')
    .replace(/^\s*[A-Z]{1,4}-\d{1,3}\s*[:：]\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function tableLines(text: string): string[] {
  return text.split(/\r?\n/).filter((line) => line.includes('|'));
}

function isSeparator(line: string): boolean {
  return SEPARATOR.test(line) && line.includes('-');
}

/** A header line that names a criterion plus a separator row, or a pipe header. */
function looksLikeTable(text: string): boolean {
  const lines = tableLines(text);
  if (lines.length === 0) return false;
  if (CRITERION_HEADER.test(lines[0]?.toLowerCase() ?? '')) return true;
  return lines.some(isSeparator);
}

function cellsOf(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

function rowCriterion(cells: readonly string[], index: number): ParsedCriterion | null {
  if (cells.length === 0) return null;
  const first = cells[0] ?? '';
  if (first.length === 0 || /^-+$/.test(first)) return null;
  // One column: the cell is the criterion text. Two or more: the first cell is
  // the id (or a generated one) and the rest is the text.
  const textCell = cells.length === 1 ? first : cells.slice(1).join(' ').trim();
  if (textCell.length === 0) return null;
  const id = explicitId(first) ?? `AC-${String(index + 1).padStart(2, '0')}`;
  return { id, text: cleanText(textCell) };
}

function tableCriteria(text: string): ParsedCriterion[] {
  const lines = tableLines(text);
  if (lines.length < 2) return [];
  if (!CRITERION_HEADER.test(lines[0]?.toLowerCase() ?? '')) return [];
  const criteria: ParsedCriterion[] = [];
  for (const line of lines.slice(1)) {
    if (isSeparator(line)) continue;
    const criterion = rowCriterion(cellsOf(line), criteria.length);
    if (criterion !== null) criteria.push(criterion);
  }
  return criteria;
}

export function parseCriteria(text: string): ParsedCriterion[] {
  if (looksLikeTable(text)) return tableCriteria(text);
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'));
  const listLines = lines.filter((line) => /^[-*]\s+/.test(line));
  const source = listLines.length > 0 ? listLines : lines;
  return source.map((line, index) => ({
    id: explicitId(line) ?? `AC-${String(index + 1).padStart(2, '0')}`,
    text: cleanText(line)
  }));
}

export function mapCriterion(criterion: ParsedCriterion): MappedCriterion {
  const tags = new Set<string>(['C01']);
  const strategies = new Set<string>(['positive']);
  for (const rule of TAG_RULES) {
    if (!rule.pattern.test(criterion.text)) continue;
    tags.add(rule.tag);
    if (rule.strategy !== undefined) strategies.add(rule.strategy);
  }
  const checkId =
    explicitCheck(criterion.text) ??
    CHECK_RULES.find((rule) => rule.pattern.test(criterion.text))?.checkId ??
    'testcases';
  return {
    ...criterion,
    tags: [...tags].sort(),
    strategies: [...strategies],
    checkId
  };
}
