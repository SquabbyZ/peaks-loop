/**
 * Plain-language control loops and findings for the slice-D measurements.
 * Kept apart from the shared plain-language module so both stay under the cap.
 */

import type { ControlLoop, QualityFinding } from './quality-types.js';

export const API_LATENCY_CONTROL_LOOP: ControlLoop = {
  feedbackSource:
    'autocannon measurements after warmup, compared with the project latency budgets; no model opinion decides a verdict.',
  stability:
    'The same endpoint, environment and config produce the same measurement fields; an unstable error rate is retried once and then not-run.',
  observability:
    'Each endpoint record carries samples, p50/p95/p99, budgets, error rate and the environment hash; each breach is a finding.',
  controllability:
    'Reduce the measured latency, raise capacity, or restore a stable environment, then re-run; the budget itself must not be lowered to pass.'
};

export const WEB_PERF_CONTROL_LOOP: ControlLoop = {
  feedbackSource:
    'Lighthouse performance metrics over fixed device/network settings, compared with the project budgets.',
  stability:
    'Multiple runs are reduced by a per-metric median; Chrome or Lighthouse unavailability is not-run, never a pass.',
  observability:
    'The median value, budget, delta, report paths, Lighthouse version and Chrome version are written to evidence.',
  controllability:
    'Fix the page, rebuild, and re-run; no rounding or tolerance may hide a value that is over its budget.'
};

export const CONTRACT_CONTROL_LOOP: ControlLoop = {
  feedbackSource:
    'The existing peaks api check --diff comparison of a human-confirmed baseline with the current OpenAPI document.',
  stability:
    'The same two documents produce the same DIFF001–DIFF009 classification; an unreadable or missing document is not-run.',
  observability:
    'Each breaking change keeps its DIFF code and location in the finding and evidence.',
  controllability:
    'Move the change behind a new major version or keep the old shape additive, then re-run the comparison.'
};

export const LOAD_CONTROL_LOOP: ControlLoop = {
  feedbackSource:
    'autocannon endpoint stages after warmup and artillery scenario runs, compared with the project load budgets; no model opinion decides a verdict.',
  stability:
    'The same target, environment and config produce the same measurement fields; an unstable error rate is retried once and then not-run.',
  observability:
    'Each endpoint and scenario record carries samples, p50/p95/p99, RPS, error rate, budgets and the environment hash; each breach is a finding.',
  controllability:
    'Reduce the measured latency, raise capacity, or restore a stable environment, then re-run; the budget itself must not be lowered to pass.'
};

export const E2E_CONTROL_LOOP: ControlLoop = {
  feedbackSource:
    "The pinned e2e runner's machine report: each suite's deterministic pass/fail and each step's replay-cache mode; no model opinion decides a verdict.",
  stability:
    'Replay runs with a strict cache, so the same recording and app produce the same verdict; a stale recording fails instead of quietly drifting into a live run.',
  observability:
    'Each suite records its selected/passed/failed counts, each step that ran live or healed with its replay progress and model name, and the model-call count; a supplemental result is a warning, never a pass.',
  controllability:
    'Fix the failing assertion or refresh the recording, then re-run; a live run is opt-in in both the config and the invocation and never lowers the deterministic bar.'
};

export const AI_EVAL_CONTROL_LOOP: ControlLoop = {
  feedbackSource:
    'Several samples of the project endpoint scored by the configured predicate rubric; the pass rate, mean and variance come from the samples, not from a model opinion.',
  stability:
    'The same target, rubric and stored samples produce the same scores on replay, except where a rubric references a redacted value; that difference is visible in the replay score instead of a passing guess.',
  observability:
    'Each target records its samples, each predicate reason, the pass rate, the mean and the variance; a high variance is a warning and a below-threshold rate is a failure.',
  controllability:
    'Improve the feature or correct the rubric wording, then replay the stored samples or re-run with consent; the threshold itself must not be lowered to pass.'
};

export const SIDE_EFFECTS_CONTROL_LOOP: ControlLoop = {
  feedbackSource:
    'Read-only probes declared in the project config: an HTTP GET/HEAD status or JSON-path, or an existing read-only client command exit code and stdout; a model opinion never decides a verdict.',
  stability:
    'The same probe, environment and config produce the same observed value; a mismatch is a failure, and a value the check cannot read is not-run.',
  observability:
    'Each probe records its status, the expected value, the observed value and a named reason; no secret and no full response body is kept.',
  controllability:
    'Fix the row, message or endpoint the probe reads, or correct the probe, then re-run; never add a write to the probe or lower the expectation to pass.'
};

export const CLI_CONTROL_LOOP: ControlLoop = {
  feedbackSource:
    'Named invocations of the project command declared in config.cli, judged by exit code, separate stdout/stderr and a stdout JSON value; no model opinion decides a verdict.',
  stability:
    'Each case runs with stdin ignored and streams captured separately, so the same command produces the same verdict; a timeout, signal or spawn failure is not-run.',
  observability:
    'Each case records its status, expected value, bounded redacted stdout/stderr excerpts, exit code and duration; each mismatch is a finding.',
  controllability:
    'Fix the command behavior or the case expectation, then re-run; never replace an exact exit code or hide output to make a case pass.'
};

export type MeasurementRuleId =
  | 'QUALITY_API_P95_OVER_BUDGET'
  | 'QUALITY_API_P99_OVER_BUDGET'
  | 'QUALITY_WEB_PERF_OVER_BUDGET'
  | 'QUALITY_CONTRACT_BREAKING'
  | 'QUALITY_LOAD_P95_OVER_BUDGET'
  | 'QUALITY_LOAD_P99_OVER_BUDGET'
  | 'QUALITY_LOAD_RPS_UNDER_MIN'
  | 'QUALITY_E2E_DETERMINISTIC_FAILED'
  | 'QUALITY_AI_EVAL_BELOW_THRESHOLD'
  | 'QUALITY_SIDE_EFFECT_MISMATCH'
  | 'QUALITY_SIDE_EFFECT_WRITE_REFUSED'
  | 'QUALITY_CLI_CASE_FAILED';

const MEASUREMENT_PLAIN: Record<MeasurementRuleId, QualityFinding['plainLanguage']> = {
  QUALITY_API_P95_OVER_BUDGET: {
    what: '接口的 p95 超过了项目预算。',
    why: '变慢的接口会让用户等待，也可能拖垮上下游。',
    how: '先定位这次改动带来的耗时，优化或扩容后再测；不要把预算调低来绕过。'
  },
  QUALITY_API_P99_OVER_BUDGET: {
    what: '接口的 p99 超过了项目预算。',
    why: '尾延迟过高时，少数用户会明显卡顿，高峰期更严重。',
    how: '排查长尾请求、锁竞争或下游超时，修复后再测；预算本身不能调低。'
  },
  QUALITY_WEB_PERF_OVER_BUDGET: {
    what: '页面的一项性能指标超过了项目预算。',
    why: '页面变慢会直接影响用户体感和转化。',
    how: '优化对应的资源或渲染代码，重新构建后再测；不允许用四舍五入或容差隐藏超限。'
  },
  QUALITY_CONTRACT_BREAKING: {
    what: '接口契约出现了破坏性变更。',
    why: '已有的调用方会因此报错。',
    how: '把变更放到新的大版本，或保持旧结构兼容，再重新对比。'
  },
  QUALITY_LOAD_P95_OVER_BUDGET: {
    what: '并发压测中接口的 p95 超过了项目预算。',
    why: '并发升高时变慢的接口会让用户明显等待。',
    how: '定位耗时点、优化或扩容后再压测；不能把预算调低来绕过。'
  },
  QUALITY_LOAD_P99_OVER_BUDGET: {
    what: '并发压测中接口的 p99 超过了项目预算。',
    why: '尾延迟过高时，少数请求会卡住，高峰期更明显。',
    how: '排查长尾请求、锁竞争和下游超时，修复后重新压测。'
  },
  QUALITY_LOAD_RPS_UNDER_MIN: {
    what: '压测达到的每秒请求数低于项目最低要求。',
    why: '吞吐不足会让并发用户排队。',
    how: '优化热点或扩容，使吞吐达到配置的最低 RPS，再重新压测。'
  },
  QUALITY_E2E_DETERMINISTIC_FAILED: {
    what: '端到端用例的确定性断言没有通过（或回放录制已经过期）。',
    why: '这是真实的功能回归；如果放行，用户会碰到同样的错误。',
    how: '按用例和步骤修复代码，或重新录制这一步，再回放；不要让 AI 步骤代替它通过。'
  },
  QUALITY_AI_EVAL_BELOW_THRESHOLD: {
    what: '这次 AI 能力评估的通过率低于项目设定的最低通过率。',
    why: '这说明输出质量不稳定或不符合约定；只看一次结果会漏掉这个问题。',
    how: '按每个样本给出的理由修正功能或评分规则措辞，再回放已记录的样本或重新采样；不要为了通过而调低最低通过率。'
  },
  QUALITY_SIDE_EFFECT_MISMATCH: {
    what: '这次检查读到的副作用（数据库里的一行、消息队列里的一条消息）和期望不一致。',
    why: '说明这次改动没有留下应有的结果，或者留下了不该有的结果。',
    how: '按探针名核对实际值和期望值，修正代码或数据后重新检查；不要把期望值改成实际值来让它通过。'
  },
  QUALITY_SIDE_EFFECT_WRITE_REFUSED: {
    what: '这次检查的探针里出现了写操作或 shell。',
    why: '检查只允许读取；一旦写入，检查本身就会改坏数据，结果也不可信。',
    how: '把探针改成只读的查询命令（去掉 INSERT/UPDATE/DELETE/SET 等）或换成只读账号，再重新检查。'
  },
  QUALITY_CLI_CASE_FAILED: {
    what: '命令行用例的退出码、标准输出或标准错误和期望不一致。',
    why: '命令行是脚本和用户直接调用的契约；退出码或输出变了，调用方就会出错。',
    how: '按用例名核对退出码、标准输出和标准错误，修好命令或更新期望后再检查；不要把期望改成实际值来让它通过。'
  }
};

export function measurementFinding(input: {
  readonly checkId: string;
  readonly ruleId: MeasurementRuleId;
  readonly message: string;
}): QualityFinding {
  return {
    checkId: input.checkId,
    ruleId: input.ruleId,
    severity: 'error',
    route: null,
    sourceFile: null,
    line: null,
    column: null,
    ticketId: null,
    ticketStatus: null,
    hitValue: null,
    suggestion: null,
    message: input.message,
    plainLanguage: {
      ...MEASUREMENT_PLAIN[input.ruleId],
      what: `${MEASUREMENT_PLAIN[input.ruleId].what} ${input.message}`
    }
  };
}
