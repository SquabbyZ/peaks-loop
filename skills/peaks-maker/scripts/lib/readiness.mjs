/**
 * A dependency-free mirror of the repo's loop-engineering-readiness lint.
 *
 * The scorer ships with a skill, so it cannot import TypeScript from `src/`.
 * The three rules below are therefore a deliberate reimplementation of
 * `src/services/standards/loop-engineering-readiness-lint.ts`, and
 * `tests/unit/skills/peaks-maker-skill-quality-scorer.test.ts` holds the two
 * implementations to the same verdict over every skill in the repo. Finding
 * strings are byte-identical on purpose: a parity test that normalises text
 * can hide the drift it exists to catch.
 */

import { stripHygieneBlock } from './markdown.mjs';

/** The shared guideline file every Loop-Engineering-participating skill cites. */
export const LOOP_ENGINEERING_GUIDELINE_PATHS = ['.peaks/standards/loop-engineering-guidelines.md'];

/**
 * Verbs a SKILL.md may legitimately tell the LLM to invoke on the user's
 * behalf. Everything else in a `Run \`peaks <verb>\`` line is a zero-basis
 * regression: the user speaks or picks, the LLM runs the CLI.
 */
export const ALLOWED_CLI_VERBS = new Set([
  'add-segment',
  'add-bee',
  'refine-bee',
  'clone-bee',
  'promote',
  'retire',
  'dispose',
  'releases',
  'release-show',
  'release-diff',
  'export',
  'import',
  'gc-blobs',
  'list',
  'show',
  'search',
  'recent',
  'rebuild-index',
  'loop',
  'crystallize',
  'evolution',
  'propose',
  'evaluate',
  'revert',
  'mark-keep',
  'asset',
  'status',
  'adapter',
  'lint',
  'standards',
  'skill',
  'ready'
]);

/** Phrases that ask the user to hand-author a JSON / manifest surface. */
export const JSON_HAND_AUTHORING_PHRASES = [
  'edit the manifest',
  'edit your manifest',
  'edit the json',
  'edit the .json file',
  'write the json',
  'write the json manifest',
  'write the manifest json',
  'fill the json',
  'fill in the json',
  'fill in the manifest',
  'fill in the manifest.json',
  'hand-author the manifest',
  'hand-author the json',
  'open the manifest and',
  'open the manifest.json and',
  'manually edit the manifest',
  'manually edit the json'
];

/** Legitimate references to the JSON surface: the CLI writes it, or it is a schema. */
export const JSON_REFERENCE_ALLOWLIST = [
  'the cli writes',
  'written by the cli',
  'written by peaks',
  'manifest schema',
  'see the manifest schema',
  'see manifest schema',
  'schema_version',
  'peaks.bundle/1',
  'peaks.loop/1',
  'peaks.bee/1'
];

/** Rule 1: the skill references the shared guideline file. */
function checkGuidelineReference(text, findings) {
  if (LOOP_ENGINEERING_GUIDELINE_PATHS.some((ref) => text.includes(ref))) return;
  findings.push(
    `missing-guideline-reference: SKILL.md must reference ${LOOP_ENGINEERING_GUIDELINE_PATHS[0]} (spec §7.5 / §8.4 / RL-8)`
  );
}

/** Rule 2: no `Run \`peaks <verb>\`` line asks the USER to type a CLI verb. */
function checkCliVerbBypass(text, findings) {
  const lineRegex = /^\s*[-*]?\s*(?:Run|Use|Type|Execute)\s+`peaks\s+([a-z][a-z0-9-]*)[^`]*`/gim;
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    lineRegex.lastIndex = 0;
    let match = lineRegex.exec(line);
    while (match !== null) {
      const verb = match[1] ?? '';
      if (!ALLOWED_CLI_VERBS.has(verb)) {
        const excerpt = line.trim().slice(0, 120);
        findings.push(
          `cli-verb-bypass: line ${index + 1} introduces CLI verb \`peaks ${verb}\` to be typed by the user (${excerpt}) — only LLM-coordinated verbs from the sediment/asset/evolution surface are allowed (RL-1)`
        );
      }
      match = lineRegex.exec(line);
    }
  }
}

/** Rule 3: no line asks the user to hand-author JSON / a manifest. */
function checkJsonHandAuthoring(text, findings) {
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    const lowered = line.toLowerCase();
    const matched = JSON_HAND_AUTHORING_PHRASES.find((phrase) => lowered.includes(phrase));
    if (matched === undefined) continue;
    if (JSON_REFERENCE_ALLOWLIST.some((phrase) => lowered.includes(phrase))) continue;
    const excerpt = line.trim().slice(0, 120);
    findings.push(
      `json-hand-authoring: line ${index + 1} introduces JSON / manifest hand-authoring surface ("${matched}") — ${excerpt} (RL-1: user only picks or describes in NL)`
    );
  }
}

/**
 * Rule 4: a judgment question or option label carries no bare internal term.
 *
 * Scope, gloss, and matching are the mirror of
 * `src/services/standards/plain-language-judgment-check.ts`; the parity test
 * holds the two to byte-identical findings. Line numbers are the only
 * difference between two identical findings, and the baseline never keys on
 * them.
 */
/** The prefix rule 4 findings carry; the scorer keeps them advisory. */
export const PLAIN_LANGUAGE_FINDING_PREFIX = 'plain-language-at-judgment:';

export const PLAIN_LANGUAGE_TERMS = [
  { term: 'slice', plain: '这一小步', explanation: '一次可以独立完成、独立验收的小块工作。' },
  {
    term: 'bee',
    plain: '一个可复用的做法',
    explanation: '一个分工角色，或一段可以重复使用的工作方法。'
  },
  { term: 'rid', plain: '这次需求的编号', explanation: '用来把同一次需求的产物串起来的编号。' },
  { term: 'gate', plain: '检查点', explanation: '继续之前必须通过的一道确认。' },
  { term: 'benchmark key', plain: '衡量指标', explanation: '用来比较前后效果的一个数。' },
  { term: 'manifest', plain: '配置文件', explanation: '描述一个包或技能内容的文件。' },
  { term: 'schema', plain: '数据格式', explanation: '一个文件或消息里每个字段的含义和类型。' },
  {
    term: 'setpoint',
    plain: '已确认的验收线',
    explanation: '人已经确认、之后不再悄悄改动的验收条件。'
  },
  { term: 'MVU', plain: '最小可用单元', explanation: '能独立交付、单独就有价值的最小一块。' },
  { term: 'sub-agent', plain: '派给子任务', explanation: '把一段工作交给另一个专门的角色去做。' },
  { term: 'dispatch', plain: '派给子任务', explanation: '把一段工作交给另一个专门的角色去做。' },
  { term: 'envelope', plain: '结果包', explanation: '命令返回的结构化结果。' },
  { term: 'artifact', plain: '产物', explanation: '一次工作留下的文件。' },
  { term: 'PRD', plain: '需求说明', explanation: '写清楚要做什么、不做什么的文档。' },
  { term: 'RD', plain: '实现', explanation: '写代码的那一步。' },
  { term: 'QA', plain: '验证', explanation: '独立检查做对了没有的那一步。' },
  { term: 'JSON', plain: '数据文件', explanation: '一种机器可读的文本格式。' },
  { term: 'CLI', plain: '命令行', explanation: '在终端里运行的程序接口。' },
  { term: 'loop', plain: '流程', explanation: '可以重复使用的一套工作步骤。' },
  { term: 'contract', plain: '约定', explanation: '双方确认后不再随意改的规则。' },
  { term: 'SLO', plain: '服务目标', explanation: '对服务可用程度给出的一个承诺值。' },
  { term: 'ICP', plain: '理想客户画像', explanation: '最想服务、最像典型用户的那一类人。' },
  { term: 'PMF', plain: '产品市场匹配', explanation: '做出来的东西正好是市场需要的。' },
  { term: 'one-way door', plain: '难回头的决定', explanation: '一旦做了就很难改回来的选择。' },
  { term: '0→1', plain: '从无到有', explanation: '把还没有的东西第一次做出来。' },
  { term: 'deferred', plain: '已暂缓', explanation: '先放下、以后再做，不是取消。' },
  { term: 'allPass', plain: '全部通过', explanation: '每一项检查都通过了。' },
  { term: 'needsAttention', plain: '需要注意的项', explanation: '需要人来决定的那几项。' },
  {
    term: 'create_new_loop',
    plain: '存成新的流程',
    explanation: '把这次的做法存成一个新的、可复用的流程。'
  },
  {
    term: 'update_existing_loop',
    plain: '并进已有的流程',
    explanation: '把这次的做法补进一个已经存在的流程。'
  },
  { term: 'trace_only', plain: '只留记录', explanation: '只保存这次的记录，不生成可复用的流程。' },
  {
    term: 'no-sediment outcome',
    plain: '不写长期记忆的结论',
    explanation: '这次往不往长期记忆里写东西的决定。'
  },
  { term: 'spec §6.6', plain: '规范第 6.6 节', explanation: '设计规范里讲那三个选择的那一节。' },
  { term: 'toC', plain: '面向普通消费者', explanation: '给个人用户使用的产品。' },
  { term: 'toB', plain: '面向企业', explanation: '给公司或团队使用的产品。' },
  { term: 'toG', plain: '面向政府', explanation: '给政府机构使用的产品。' },
  { term: 'route', plain: '走哪条路', explanation: '接下来交给哪个流程或角色。' },
  { term: 'crystallization_event', plain: '沉淀事件', explanation: '一次把做法固化成流程的记录。' }
];

const TERM_MATCHERS = PLAIN_LANGUAGE_TERMS.map((entry) => ({
  ...entry,
  pattern: new RegExp(
    `\\b${entry.term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')}\\b`,
    'i'
  )
}));

const GLOSS_LEAD_INS = ['即', '也就是', '意思是', 'means', '用大白话说', '简单说'];
const CJK = /[\u3400-\u9fff]/;
const BACKTICKED_PATH = /`[^`\n]*\/[^`\n]*`/g;
const EXCERPT_LIMIT = 100;
const INTRO_LOOKBACK = 12;
const QUESTION_END = /[?？][\s*_`"'”’」』)）]*$/;
const FIELD_LINE = /^\s*-?\s*(?:question|label|header)\s*:\s*(.*)$/i;
const DESCRIPTION_FIELD = /^\s*-?\s*description\s*:/i;
const OPTION_TABLE_HEADER = /^\s*\|\s*(?:option|choice|选项)\s*\|/i;
const TABLE_ROW = /^\s*\|/;
const LIST_ITEM = /^\s*(?:[-*]|\d+[.)])\s+/;
const CONTINUATION = /^\s{2,}\S/;
const OPTION_INTRO = /AskUserQuestion|选项/i;
const FENCE = /^\s*```/;
const HEADING = /^\s*#{1,6}\s/;

function isExplanatory(content, plain) {
  if (content.includes(plain)) return true;
  if (CJK.test(content)) return true;
  return content.trim().split(/\s+/).length > 1;
}

function isGlossed(text, match, plain) {
  const after = text.slice(match.index + match[0].length).replace(/^[`\s:：]*/, '');
  const open = after[0];
  if (open === '(' || open === '（') {
    const close = open === '(' ? ')' : '）';
    const end = after.indexOf(close);
    if (end > 0 && isExplanatory(after.slice(1, end), plain)) return true;
  }
  const lowered = text.toLowerCase();
  return GLOSS_LEAD_INS.some((lead) => lowered.includes(lead.toLowerCase()));
}

function isOptionTableRow(lines, index) {
  if (!TABLE_ROW.test(lines[index] ?? '')) return false;
  let top = index;
  while (top > 0 && TABLE_ROW.test(lines[top - 1] ?? '')) top -= 1;
  return top !== index && OPTION_TABLE_HEADER.test(lines[top] ?? '');
}

function endsParagraph(line) {
  return (
    line.trim().length === 0 || HEADING.test(line) || LIST_ITEM.test(line) || TABLE_ROW.test(line)
  );
}

function introducingText(lines, index) {
  const at = (cursor) => lines[cursor] ?? '';
  let cursor = index - 1;
  while (
    cursor >= 0 &&
    (LIST_ITEM.test(at(cursor)) || CONTINUATION.test(at(cursor)) || at(cursor).trim().length === 0)
  ) {
    cursor -= 1;
  }
  const block = [];
  while (cursor >= 0 && block.length < INTRO_LOOKBACK && !endsParagraph(at(cursor))) {
    block.push(at(cursor));
    cursor -= 1;
  }
  return block.reverse().join(' ');
}

function isSelfCheck(lines, index) {
  let start = index;
  while (start > 0) {
    const above = lines[start - 1] ?? '';
    if (above.trim().length === 0 || HEADING.test(above) || LIST_ITEM.test(above)) break;
    start -= 1;
  }
  return /^\s*(?:\*\*)?Self-check\b/i.test(lines[start] ?? '');
}

function withoutBacktickedPaths(text) {
  return text.replace(BACKTICKED_PATH, (span) => ' '.repeat(span.length));
}

function askFenceLines(lines) {
  const ask = lines.map(() => false);
  let open = -1;
  for (let index = 0; index < lines.length; index += 1) {
    if (!FENCE.test(lines[index] ?? '')) continue;
    if (open < 0) {
      open = index;
      continue;
    }
    const block = lines.slice(open, index + 1).join('\n');
    const isAsk = block.includes('AskUserQuestion');
    for (let cursor = open; cursor <= index; cursor += 1) ask[cursor] = isAsk;
    open = -1;
  }
  return ask;
}

function judgmentMomentOf(lines, index, inFence, inAskFence) {
  const line = lines[index] ?? '';
  if (inFence && !inAskFence) return null;
  const field = FIELD_LINE.exec(line);
  if (field !== null) return { text: field[1] ?? '', moment: 'question' };
  if (inFence || DESCRIPTION_FIELD.test(line)) return null;
  if (!LIST_ITEM.test(line) && !isSelfCheck(lines, index) && QUESTION_END.test(line)) {
    return { text: line, moment: 'question' };
  }
  if (isOptionTableRow(lines, index)) {
    const firstCell = /^[^|]*\|([^|]*)/.exec(line)?.[1] ?? '';
    return { text: firstCell.trim(), moment: 'option-label' };
  }
  const intro = LIST_ITEM.test(line) ? introducingText(lines, index) : '';
  if (/[:：]\s*$/.test(intro) && OPTION_INTRO.test(intro)) {
    return { text: line, moment: 'option-label' };
  }
  return null;
}

function checkPlainLanguageAtJudgment(text, findings) {
  const lines = text.split(/\r?\n/);
  const askFences = askFenceLines(lines);
  let inFence = false;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    if (FENCE.test(line)) {
      inFence = !inFence;
      continue;
    }
    const judged = judgmentMomentOf(lines, index, inFence, askFences[index] === true);
    if (judged === null) continue;
    const excerpt = line.trim().slice(0, EXCERPT_LIMIT);
    const subject = withoutBacktickedPaths(judged.text);
    for (const matcher of TERM_MATCHERS) {
      const match = matcher.pattern.exec(subject);
      if (match === null || isGlossed(subject, match, matcher.plain)) continue;
      const moment = judged.moment === 'question' ? 'question' : 'option';
      findings.push(
        `${PLAIN_LANGUAGE_FINDING_PREFIX} line ${index + 1} ${matcher.term} [${moment}] — ${excerpt}`
      );
    }
  }
}

/**
 * Run the four readiness rules. Same strip, same order, same messages as the
 * canonical lint — the parity test insists on it.
 */
export function lintReadiness(rawText) {
  if (typeof rawText !== 'string' || rawText.trim().length === 0) {
    return ['skill-md-empty: SKILL.md text is empty or missing'];
  }
  const findings = [];
  const checked = stripHygieneBlock(rawText);
  checkGuidelineReference(checked, findings);
  checkCliVerbBypass(checked, findings);
  checkJsonHandAuthoring(checked, findings);
  checkPlainLanguageAtJudgment(checked, findings);
  return findings;
}
