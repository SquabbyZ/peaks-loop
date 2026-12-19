/**
 * The deterministic L1 dimensions of the skill-quality rubric.
 *
 * Dimensions 1-7, 9 and 10 are static checks. Dimension 8 (measured effect) is
 * L2-only and is excluded here; the score is normalised over the available 77
 * points so it still reads 0-100.
 *
 * Every predicate is deliberately literal: the scorer is a ruler, not a judge.
 * When a signal is ambiguous the check is conservative and the finding names
 * what was missing, so a person can decide whether the rubric or the skill is
 * wrong.
 */

import { basename } from 'node:path';

import {
  countLines,
  headings,
  inlineCodeSpans,
  multiLineParagraphs,
  parseFrontmatter,
  removeHygieneBlock,
  splitFrontmatter,
  stripHygieneBlock
} from './markdown.mjs';
import { checkOutputContract } from './output-contract.mjs';
import { lintReadiness, PLAIN_LANGUAGE_FINDING_PREFIX } from './readiness.mjs';
import { deadResourceReferences, missingPeaksNames } from './resources.mjs';

export const RUBRIC_VERSION = '2026-12-19';

export const WEIGHTS = Object.freeze({
  d1: 7,
  d2: 12,
  d3: 12,
  d4: 6,
  d5: 12,
  d6: 4,
  d7: 12,
  d9: 6,
  d10: 6
});

export const DIMENSION_NAMES = Object.freeze({
  d1: 'frontmatter',
  d2: 'workflow clarity',
  d3: 'failure modes',
  d4: 'checkpoints',
  d5: 'actionable specificity',
  d6: 'resource integration',
  d7: 'architecture',
  d9: 'counter-examples',
  d10: 'output contract'
});

const EMPTY_TAILS = ['灵活应用', '根据情况判断', '视情况而定'];
const ACTION_VERBS =
  /\b(?:use[sd]?|help[s]?|run[s]?|orchestrat\w*|coordinat\w*|author\w*|sediment\w*|scor\w*|manag\w*|guid\w*|build\w*|generat\w*|review\w*|audit\w*|dispatch\w*|handle[sd]?|provid\w*|captur\w*|turn[s]?|driv\w*|plan[s]?|execut\w*|detect\w*|scan[s]?|evaluat\w*|analys\w*|analy[sz]\w*|check[s]?|install\w*|creat\w*|writ\w*|read[s]?|find[s]?|fix\w*|transform\w*)\b|(?:用于|负责|执行|生成|评分|管理|协调|审计|沉淀|编排|提供|检测|捕获|驱动|计划|维护|分析|检查|创建|编写)/i;
const TRIGGER_SIGNALS =
  /\btrigger\w*\b|触发|\buse when\b|\bwhen the user\b|\bwhen a user\b|\buse for\b|["“][^"”]{3,}["”]/i;
const SOFT_PHRASES = /建议|可以考虑|视情况|灵活|根据情况|maybe|perhaps|consider|if appropriate/gi;
const MARKERS = /AskUserQuestion|\bSTOP\b|🔴|确认|\bgate\b/gi;
const RISK_ACTIONS =
  /\bgit\s+push\b|\bpush\b|\bdeploy\w*\b|\bpublish\w*\b|\bdelete[sd]?\b|\bremove[sd]?\b|\bpromote[sd]?\b|\bretain(?:s|ed)?\b|\bdispose[sd]?\b|\bcommit(?:s|ted)?\b|\bmerge[sd]?\b|\brelease[sd]?\b|npm\s+publish|删除|发布|推送|提交|合并|保留|处置|覆盖/gi;
const SILENT_DROP =
  /silently\s+(?:skip|drop|ignore)|ignore\s+(?:the\s+)?(?:error|failure)s?|skip\s+silently|without\s+reporting|swallow\w*\s+(?:the\s+)?(?:error|failure)|discard\s+silently|静默忽略|静默跳过|直接忽略/i;

function countMatches(text, pattern) {
  return [...text.matchAll(pattern)].length;
}

function unique(values) {
  return [...new Set(values)];
}

// ---------------------------------------------------------------------------
// Dimension 1 - frontmatter
// ---------------------------------------------------------------------------

function statesWhatItDoes(description) {
  return ACTION_VERBS.test(description);
}

function statesTriggers(description) {
  return TRIGGER_SIGNALS.test(description);
}

function hasEmptyTail(description) {
  const tail = description.trim().replace(/[.。!！;；,，\s]+$/, '');
  return EMPTY_TAILS.some((phrase) => tail.endsWith(phrase));
}

function visibilityAndMetadataValid(frontmatter) {
  if (
    frontmatter.visibility.length > 0 &&
    !/^(public|internal|private)$/i.test(frontmatter.visibility)
  ) {
    return false;
  }
  return frontmatter.metadataValid;
}

function scoreFrontmatter(ctx) {
  const { frontmatter: fm, dirName } = ctx;
  const findings = [];
  let score = 0;
  if (fm.name === dirName) score += 2;
  else findings.push(`d1: frontmatter name "${fm.name}" != directory "${dirName}"`);
  if (fm.description.trim().length > 0 && fm.description.length <= 1024) score += 2;
  else findings.push('d1: description is empty or longer than 1024 characters');
  if (statesWhatItDoes(fm.description)) score += 2;
  else findings.push('d1: description does not state what the skill does');
  if (statesTriggers(fm.description)) score += 2;
  else findings.push('d1: description states no trigger (use-when / 触发 / quoted phrase)');
  if (!hasEmptyTail(fm.description)) score += 1;
  else findings.push('d1: description ends in an empty tail phrase');
  if (visibilityAndMetadataValid(fm)) score += 1;
  else findings.push('d1: metadata or visibility is invalid');
  return { score, findings };
}

// ---------------------------------------------------------------------------
// Dimension 2 - workflow clarity
// ---------------------------------------------------------------------------

/** Classify one body line: new step, continuation, flush, or ignore. */
function stepLineState(line, current, indent) {
  const numbered = /^(\s*)\d+[.)]\s+(.*)$/.exec(line);
  if (numbered !== null) {
    return { kind: 'new', indent: (numbered[1] ?? '').length, text: numbered[2] ?? '' };
  }
  if (current === null) return { kind: 'ignore' };
  if (/^#{1,6}\s/.test(line)) return { kind: 'flush' };
  if (line.trim().length === 0) return { kind: 'ignore' };
  const lineIndent = (line.match(/^\s*/) ?? [''])[0].length;
  if (lineIndent > indent) return { kind: 'continuation', text: line.trim() };
  return { kind: 'flush' };
}

function numberedStepBlocks(body) {
  const blocks = [];
  let current = null;
  let indent = 0;
  for (const line of body.split(/\r?\n/)) {
    const state = stepLineState(line, current, indent);
    if (state.kind === 'new') {
      if (current !== null) blocks.push(current);
      indent = state.indent;
      current = [state.text];
    } else if (state.kind === 'continuation') {
      current.push(state.text);
    } else if (state.kind === 'flush' && current !== null) {
      blocks.push(current);
      current = null;
    }
  }
  if (current !== null) blocks.push(current);
  return blocks;
}

function stepNamesArtifact(block) {
  const text = block.join(' ');
  return (
    /\b(?:input|inputs|output|outputs|artifact|artifacts|produce[sd]?|emit[s]?|write[s]?|read[s]?|return[s]?|creates?|saves?|records?|lands?|path|file|directory)\b/i.test(
      text
    ) || /`[^`]+`|(?:->|→)|(?:输入|输出|产物|文件|路径|写入|读取|生成|保存|记录|返回)/i.test(text)
  );
}

function orderAndCrossReferences(body, stepCount) {
  const orderWords =
    /\b(?:first|then|next|finally|afterwards|before|after)\b|首先|然后|接着|最后|先|再/gi;
  const crossRef = /→\s*see|\bsee\s+`|references\/|§\d|\bGate\s+[A-Z0-9]/i;
  const ordered = stepCount >= 3 || countMatches(body, orderWords) >= 2;
  const cross = crossRef.test(body);
  if (ordered && cross) return 2;
  if (ordered || cross) return 1;
  return 0;
}

function hasSequence(body) {
  if (/```mermaid/i.test(body)) return true;
  return countMatches(body, /(?:->|→|⇒|⟶|↓)/g) >= 2;
}

function scoreWorkflow(ctx) {
  const body = ctx.text;
  const blocks = numberedStepBlocks(body);
  const stepHeadings = headings(body).filter((heading) => /(?:step|步骤)/i.test(heading.text));
  const steps = blocks.length >= 3 ? blocks : stepHeadings.map((heading) => [heading.text]);
  const findings = [];
  let score = 0;
  if (steps.length >= 3) score += 4;
  else findings.push('d2: fewer than 3 numbered steps or step headings');
  const named = steps.filter(stepNamesArtifact);
  if (steps.length > 0 && named.length === steps.length) score += 3;
  else findings.push('d2: at least one step names no input, output, or artifact');
  const ordering = orderAndCrossReferences(body, blocks.length);
  score += ordering;
  if (ordering < 2) findings.push('d2: order or cross-references are not explicit');
  if (hasSequence(body)) score += 1;
  else findings.push('d2: no sequence or diagram');
  return { score, findings };
}

// ---------------------------------------------------------------------------
// Dimension 3 - failure modes
// ---------------------------------------------------------------------------

function hasFailureBranch(text) {
  const english =
    /\bif\b[^\n]{0,160}\b(?:fails?|failing|errors?|is missing|missing|not found|unavailable|cannot|unable|invalid|absent|rejects?)\b[^\n]{0,100}(?:→|->|\bthen\b|,\s*(?:then\s+)?[A-Za-z]|—|-)/gi;
  const chinese =
    /(?:如果|若|一旦|当)[^。\n]{0,100}(?:失败|出错|不可用|缺失|不存在|无效|报错)[^。\n]{0,120}(?:则|就|→|->|，)/g;
  return countMatches(text, english) > 0 || countMatches(text, chinese) > 0;
}

function hasFallback(text) {
  return (
    /\b(?:fallback|fall[ -]?back|otherwise|default(?:s|ed)?\s+to|degrad(?:e|es|ed|ation)|backup|back-up)\b/i.test(
      text
    ) || /(?:兜底|降级|回退|备用|退回)/.test(text)
  );
}

function hasValidation(text) {
  return (
    /\b(?:refuse[sd]?|reject(?:s|ed)?|validate[sd]?|validation|invalid|error|errors|required|must not|must be|BLOCKING)\b/i.test(
      text
    ) || /(?:禁止|必须|拒绝|校验|报错|非法)/.test(text)
  );
}

function scoreFailureModes(ctx) {
  const text = ctx.text;
  const findings = [];
  let score = 0;
  if (hasFailureBranch(text)) score += 4;
  else findings.push('d3: no explicit "if X fails -> Y" branch');
  if (hasFallback(text)) score += 3;
  else findings.push('d3: no named fallback');
  if (hasValidation(text)) score += 2;
  else findings.push('d3: no error or validation rule');
  if (!SILENT_DROP.test(text)) score += 1;
  else findings.push('d3: silent-drop language present');
  return { score, findings };
}

// ---------------------------------------------------------------------------
// Dimension 4 - checkpoints
// ---------------------------------------------------------------------------

function markerPositions(text) {
  return [...text.matchAll(MARKERS)].map((match) => match.index ?? 0);
}

function riskActionPositions(text) {
  return [...text.matchAll(RISK_ACTIONS)].map((match) => match.index ?? 0);
}

function guardCounts(text) {
  const markers = markerPositions(text);
  const risks = riskActionPositions(text);
  const guarded = risks.filter((risk) =>
    markers.some((marker) => marker < risk && risk - marker <= 500)
  );
  return { markers, risks, guarded };
}

function scoreCheckpoints(ctx) {
  const text = ctx.text;
  const { markers, risks, guarded } = guardCounts(text);
  const findings = [];
  let score = 0;
  if (markers.length >= 2) score += 5;
  else findings.push('d4: fewer than 2 explicit checkpoint markers');
  if (risks.length === 0) score += 3;
  else if (guarded.length === risks.length) score += 3;
  else if (guarded.length > 0) {
    score += 1;
    findings.push('d4: some irreversible/outward actions have no checkpoint before them');
  } else findings.push('d4: no checkpoint precedes an irreversible/outward action');
  const density = text.length > 0 ? markers.length / (text.length / 1000) : 0;
  if (markers.length >= 2 && density <= 10) score += 2;
  else findings.push('d4: checkpoint density is disproportionate');
  return { score, findings };
}

// ---------------------------------------------------------------------------
// Dimension 5 - actionable specificity
// ---------------------------------------------------------------------------

function concreteSignalCount(text) {
  return (
    inlineCodeSpans(text).length +
    countMatches(text, /(?:^|\s)--[a-z][a-z0-9-]*/gm) +
    countMatches(
      text,
      /\b(?:e\.g\.|for example|example:)\b|示例|例如|YYYY-MM-DD|\b\d+(?:ms|s|KB|MB|px|%)\b/gi
    ) +
    (text.includes('```') ? 1 : 0)
  );
}

function imperativeSoftPhrase(text) {
  // A numbered step is as imperative as a bullet: "2. 建议 …" is an
  // instruction, not a description, so it must trip the same check.
  return /^\s*(?:(?:[-*>]|\d+[.)])\s*)?(?:建议|可以考虑|视情况)/m.test(text);
}

function scoreSpecificity(ctx) {
  const text = ctx.text;
  const findings = [];
  let score = 0;
  const softCount = countMatches(text, SOFT_PHRASES);
  const density = text.length > 0 ? softCount / (text.length / 1000) : 0;
  if (density <= 1) score += 4;
  else findings.push(`d5: soft-phrase density ${density.toFixed(2)} per 1000 chars exceeds 1`);
  if (concreteSignalCount(text) >= 3) score += 3;
  else findings.push('d5: fewer than 3 concrete parameters, formats, or examples');
  if (!imperativeSoftPhrase(text)) score += 3;
  else findings.push('d5: imperative soft phrasing (建议 / 可以考虑 / 视情况)');
  return { score, findings };
}

// ---------------------------------------------------------------------------
// Dimension 6 - resource integration
// ---------------------------------------------------------------------------

function scoreResources(ctx) {
  const findings = [];
  let score = 0;
  if (ctx.deadReferences.length === 0) score += 6;
  else findings.push(...ctx.deadReferences);
  if (ctx.missingPeaksNames.length === 0) score += 4;
  else findings.push(...ctx.missingPeaksNames);
  return { score, findings };
}

// ---------------------------------------------------------------------------
// Dimension 7 - architecture
// ---------------------------------------------------------------------------

const AI_FILLER =
  /\bas an AI\b|in today's fast-paced|it's important to note|delve into|seamlessly|unlock the power|game-chang\w*|revolutioniz\w*|cutting-edge|comprehensive solution|at the end of the day|一句话总结|综上所述|总而言之|赋能|闭环|一站式|全方位|robust and scalable/i;

function duplicatedParagraphs(text) {
  const seen = new Set();
  for (const paragraph of multiLineParagraphs(text, 2)) {
    const normalized = paragraph.replace(/\s+/g, ' ').trim();
    if (seen.has(normalized)) return true;
    seen.add(normalized);
  }
  return false;
}

function headingLevelsSkip(text) {
  const levels = headings(text).map((heading) => heading.level);
  for (let index = 1; index < levels.length; index += 1) {
    if ((levels[index] ?? 1) - (levels[index - 1] ?? 1) > 1) return true;
  }
  return false;
}

function scoreArchitecture(ctx) {
  const text = ctx.text;
  const findings = [];
  let score = 0;
  if (headings(text).filter((heading) => heading.level === 2).length >= 3) score += 2;
  else findings.push('d7: fewer than 3 top-level (##) sections');
  if (!duplicatedParagraphs(text)) score += 2;
  else findings.push('d7: a paragraph of 2+ lines is duplicated');
  if (!AI_FILLER.test(text)) score += 2;
  else findings.push('d7: AI-filler phrase present');
  if (ctx.lineCount <= 600) score += 2;
  else findings.push(`d7: ${ctx.lineCount} lines exceeds 600`);
  if (!headingLevelsSkip(text)) score += 2;
  else findings.push('d7: heading levels skip');
  return { score, findings };
}

// ---------------------------------------------------------------------------
// Dimension 9 - counter-examples
// ---------------------------------------------------------------------------

const NEGATIVE_HEADING =
  /(?:不要|禁止|反例|Hard rules|Out of scope|NOT for|must not|do not|never)/i;
const NEGATION_ITEM = /(?:never|not\b|do not|don't|must not|avoid|refuse|禁止|不要|不得|绝不)/i;

function negativeSections(text) {
  const all = headings(text);
  return all.filter((heading) => NEGATIVE_HEADING.test(heading.text));
}

function negativeItemCount(text) {
  const all = headings(text);
  const sections = negativeSections(text);
  if (sections.length === 0) return 0;
  const lines = text.split(/\r?\n/);
  let count = 0;
  for (const section of sections) {
    const start = section.line;
    const next = all.find((heading) => heading.line > start && heading.level <= section.level);
    const end = next === undefined ? lines.length : next.line - 1;
    for (let index = start; index < end; index += 1) {
      const line = lines[index] ?? '';
      if (/^\s*(?:[-*]|\d+[.)])\s+/.test(line) && NEGATION_ITEM.test(line)) count += 1;
    }
  }
  return count;
}

function scoreCounterExamples(ctx) {
  const text = ctx.text;
  const findings = [];
  let score = 0;
  if (negativeSections(text).length > 0) score += 4;
  else findings.push('d9: no negative section (不要 / 禁止 / Hard rules / Out of scope / NOT for)');
  if (negativeItemCount(text) >= 3) score += 4;
  else findings.push('d9: fewer than 3 concrete negative items');
  if (new RegExp(RISK_ACTIONS.source, 'i').test(text)) score += 2;
  else findings.push('d9: no risk action named');
  return { score, findings };
}

// ---------------------------------------------------------------------------
// Dimension 10 - output contract
// ---------------------------------------------------------------------------

function scoreOutputContract(ctx) {
  return checkOutputContract(ctx.text);
}

// ---------------------------------------------------------------------------
// Aggregate
// ---------------------------------------------------------------------------

function dimensionResults(ctx) {
  return {
    d1: scoreFrontmatter(ctx),
    d2: scoreWorkflow(ctx),
    d3: scoreFailureModes(ctx),
    d4: scoreCheckpoints(ctx),
    d5: scoreSpecificity(ctx),
    d6: scoreResources(ctx),
    d7: scoreArchitecture(ctx),
    d9: scoreCounterExamples(ctx),
    d10: scoreOutputContract(ctx)
  };
}

function normaliseScore(results) {
  let weighted = 0;
  let totalWeight = 0;
  for (const [key, weight] of Object.entries(WEIGHTS)) {
    const score = results[key]?.score ?? 0;
    weighted += (score / 10) * weight;
    totalWeight += weight;
  }
  return Math.round((weighted / totalWeight) * 1000) / 10;
}

/**
 * Score one skill. `text` is the raw SKILL.md; the hygiene block and
 * frontmatter are separated here so callers never pre-process.
 */
export function scoreSkill({ skillDir, skillsRoot, text }) {
  const scoredText = stripHygieneBlock(text);
  const split = splitFrontmatter(scoredText);
  const frontmatter = parseFrontmatter(split.raw);
  const deadReferences = deadResourceReferences(scoredText, skillDir);
  const missing = missingPeaksNames(scoredText, skillsRoot);
  const readinessFindings = lintReadiness(text);
  // Plain-language findings are advisory: they stay visible in
  // `readinessFindings`, but they may not move a score or a hard finding. The
  // shared gate would otherwise punish every existing skill for debt this
  // migration already recorded in `.peaks/lint/plain-language-baseline.json`.
  const gatingReadiness = readinessFindings.filter(
    (finding) => !finding.startsWith(PLAIN_LANGUAGE_FINDING_PREFIX)
  );
  const ctx = {
    text: scoredText,
    lineCount: countLines(removeHygieneBlock(text)),
    frontmatter,
    dirName: basename(skillDir),
    deadReferences,
    missingPeaksNames: missing
  };
  const results = dimensionResults(ctx);
  const dimensions = {};
  const findings = [];
  for (const [key, result] of Object.entries(results)) {
    dimensions[key] = result.score;
    findings.push(...result.findings);
  }
  findings.push(...gatingReadiness);
  const hardFindings = unique([
    ...deadReferences,
    ...gatingReadiness.filter((finding) => finding.startsWith('cli-verb-bypass:')),
    ...results.d10.findings
  ]);
  return {
    dir: skillDir,
    score: normaliseScore(results),
    dimensions,
    findings,
    hardFindings,
    readinessFindings,
    effectMeasured: false
  };
}

/** The weakest dimensions, lowest score first; ties break toward the heavier weight. */
export function weakestDimensions(dimensions, limit = 3) {
  return Object.keys(WEIGHTS)
    .map((key) => ({ key, score: dimensions[key] ?? 0, weight: WEIGHTS[key] }))
    .filter((entry) => entry.score < 10)
    .sort((a, b) => a.score - b.score || b.weight - a.weight)
    .slice(0, limit);
}
