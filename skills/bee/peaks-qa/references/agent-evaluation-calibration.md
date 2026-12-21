# Agent evaluation harness and calibration

Use when a workflow evaluates an Agent, a Skill, a prompt or a model-backed feature,
or when a claimed improvement comes from an LLM judge. A pass rate alone is not an
evaluation: it must say what was measured, on which denominator, with what noise and
against which baseline. Distilled from the 2026-12 articles listed under Sources.

## Evaluation object: task, trial, grader, transcript, outcome

- A **task** is a goal with constraints and an observable end state; a **trial** is one
  independent run; a **grader** turns the transcript and final state into a score; the
  **outcome** is the real final state, not the Agent's claim of completion.
- Prefer state evidence: query the database/object/file after the run and check the
  tool-call DAG, not just the final text. An answer that says "done" without the state
  change is a failure.
- Keep the rubric separate from the executor: the evaluator and the Agent/skill under
  test must not share a context that lets the evaluator approve its own edit.
- Task quality comes first. A task that consistently scores 0% is usually ambiguous or
  broken; two domain experts should agree on its expected outcome before blaming the
  model. Start with 20–50 real failure tasks, not an invented hundred-case suite.

## Harness shape

A maintainable evaluation harness has five separable parts:

1. **Task set** — versioned cases with inputs, expected outcome and grader config
   (`Task Schema` YAML or JSON). Keep fixed regression tasks and fresh dynamic tasks
   in separate pools with separate pass lines.
2. **Runner** — starts a clean environment per trial, calls the Agent through its real
   interface and captures a transcript: every step has type/name/input/output/duration/
   tokens/reason/ok, plus tool calls and side effects.
3. **Grader registry** — deterministic checks first (exit code, JSON field, state diff,
   tool-call DAG, forbidden facts, citation presence/absence); an LLM rubric only for
   semantics that code cannot settle; a human review sample as the reference.
4. **Report** — per-case, per-dimension and aggregate scores, denominators, variance,
   failure reasons, baseline comparison (better/same/worse) and evidence pointers.
5. **Replay/mock layer** — golden traces let grader changes be tested offline and
   deterministically before re-running a real Agent.

Useful grader forms from the articles: expected outputs by dimension (`contains`,
`regex`, `json`, planning order/require_replan, `must_call`/`forbid_call`/params/
`use_result`, hallucination `forbidden_facts`/`require_citation`/`should_refuse`), a
`tool_calls_dag` with nodes and edges instead of a rigid linear order, and an
`llm_rubric` that names its dimension (for example hallucination, output format,
conditional execution). A grader returns `{score, pass, detail, metrics}` and can say
`unknown` when the evidence does not settle the result.

## Metric contract

Every evaluation report states its denominator and separates these values:

- **Pass@k** — at least one success in k trials: an upper-bound capability signal.
- **Pass^k / Pass consecutive@k** — all k trials succeed: a reliability signal for a
  user-facing promise. A 60% single-run rate gives Pass@k ≈ 98.98% at k=5 but Pass
  consecutive@k ≈ 7.78%; a 75% rate gives about 42% for three consecutive runs. Report
  which one the decision depends on; retrying in production is not the same as Pass^k.
- **Three-way denominator** — `not applicable`, `unratable` and `valid failure` are
  counted separately from valid success. Hiding `unratable` inflates the rate; treating
  it as failure deflates it. Show raw counts and the rule used to classify each case.
- **Unknown rate** — the share of grader verdicts that are `unknown`. A high unknown
  share is a rubric or transcript-quality defect, not a pass. Fix the rubric, the
  missing evidence or the trace before running more candidates.
- **Red-line veto** — security leaks, unauthorized writes, dangerous actions or
  regulated false promises are blocked outright and never averaged into an overall
  score. Keep quality, risk and cost thresholds as separate gates.
- **Weighted dimensions** — when a weighted total is used (the common starting point
  is process 40 / result 40 / expression 20), record the task type, the version of the
  weights and why it was chosen. Expression is a bonus, not a veto. A hazard item never
  participates in the weighted sum.
- **Threshold provenance** — set a new scene's threshold from a human baseline or an
  observed run distribution (for example a percentile), then version it. Do not copy a
  number from another project. For large tools, sample enough tasks for a meaningful
  interval; one run of three cases is not a distribution.
- **Cost and path metrics** — latency, token use (input/output and cache), tool calls,
  retries, empty-search rate and loop/duplicate calls belong beside the success rate.
  A cheaper-but-wrong or lucky-but-expensive run is not a win.

## Judge calibration

An LLM judge is an instrument and needs calibration before its scores can be trusted:

1. **Write the rubric in three parts** — full score, mid-tier deductions, low-score
   red line (for example "invents a return window or omits the amount"). Use binary
   checks, graded descriptions or a mandatory-condition checklist; avoid vague words
   such as "professional" without observable evidence.
2. **Calibrate people first** — two or three domain experts label 30–50 samples
   independently. Agreement must clear **Kappa > 0.6**. If people disagree, the rubric
   is unfinished: add positive and negative examples. Only then compare the model
   judge against the human consensus; a model disagreement triggers prompt/rubric
   adjustment, not a lower Kappa target.
3. **Check six judge biases** — explicit verifiable criteria, constrained procedure,
   style control (do not reward verbosity or fluency), swap answer order to detect
   position bias, cross-check with a second model, and periodic human spot checks.
   Judges with tools re-run read-only claims and reject fabricated command output.
4. **Keep the reason and sub-scores** — every judge result carries per-dimension
   scores and a short reason so a person can audit it. Never aggregate a judge score
   without keeping the sample-level verdicts.
5. **Sampling discipline** — use fixed temperature (0 when supported), multiple
   independent runs, a fixed evaluation set for regression and a separate fresh set
   for generalisation. Report an interval or spread; a 1-point difference inside the
   noise band is not an improvement.

## LLM-as-Judge is not a release gate on its own

- A deterministic predicate owns the facts that code can verify (money, dates, order
  status, exit code, schema field, state diff, exact refusal). The judge adds semantic
  dimensions such as completeness, tone or faithfulness; it does not overrule a
  deterministic failure.
- Judge prompts must include a `unknown` option (checklist: is the needed evidence
  present? is the rubric unambiguous?). Report the unknown rate next to the mean score.
- Do not treat a judge's confidence, an aggregate total or a "looks fine" summary as
  evidence. Keep the transcript, the grader input and the reason.
- For a real-world action task, verify the final environment state and unintended side
  effects, not only one reference trajectory. A state change cliff (several states
  changing together) is a coverage gap until tested.

## Noise, shortcuts and selection

- **Measure noise before ranking.** One run of a benchmark mixes real quality with
  sampling noise. Independent runs show whether a gain survives: in one 2026 study
  (7 methods × 6 models × 4 benchmarks, 1030 evolutions) evaluation noise was
  1.0–4.5 percentage points while many reported method advantages were ~3.4pp; 80%
  power to detect 3.4pp needed roughly 5–23 independent runs depending on the
  benchmark.
- **Prefer fine-grained intermediate signals.** Step-level/behavioral feedback had
  13–57× lower noise than a final pass/fail verdict in the same study. Use them to
  diagnose a candidate; keep the final outcome metric for the verdict.
- **Separate proposer from selector.** Improving candidate generation (Quality@K with
  a fixed pool) is different from reliably selecting the best candidate under a
  budget. Selection can hover near random when the score is noisy. Budget multiple
  independent trials around any kept change and record the spread.
- **Look for evaluation shortcuts.** A single rule that pleases the grader (or a
  narrow prompt fragment that passes one benchmark) can capture most of the apparent
  gain. After an improvement, check a held-out task, a negative case and a
  counter-example; a shortcut fix moved a median gain from 17.6pp to 0.8pp in the
  same study.
- **Report `cannot judge` / truncated / environment error** separately from a real
  failure. A run that hit the step limit or a flaky simulator is not evidence of
  capability. Save the seed, environment version and transcript for replay.

## Budget and coverage

- Allocate a sample budget by information gain rather than equal counts: a common
  starting split is core capability 40%, high-risk path 25%, high-uncertainty area
  20%, edge exploration 10%, random sample 5%; rebalance after each batch from
  observed variance.
- Change-targeted evaluation: a change to memory checks retrieval consistency; a
  change to runtime checks state transition; a change to a skill prompt re-runs its
  portable contract cases and a small regression set.
- Track coverage by capability (`software — feature — operation` or
  `capability — strength`), not by file or line count. For a skill or workflow,
  record uncovered capability leaves as coverage gaps; never report an unexecuted
  requirement as passed.
- For a multi-step task, choose the granularity deliberately: whole-task pass for
  delivery, per-checkpoint partial credit for diagnosis, and group-level scoring only
  when every step must be right. State which granularity produced the headline number.

## Harness and report self-checks

- **Deterministic re-run check** — the same code and environment must produce the
  same finding count and score twice in a row. A difference means the harness itself
  is nondeterministic; fix it before judging the product.
- **Clean-sample check** — a known-good fixture must reach 100 (or the documented
  clean score), and removing one tool must add exactly one named detection gap.
- **Detection gaps are first-class results** — skipped tools, missing credentials,
  unreadable inputs and timeouts are listed explicitly; a 100/100 with half the
  checks skipped is not a clean report. Never convert a skipped check into a pass.
- **Process outputs are parsed as data** — read exit code, stdout and stderr
  separately. Many tools write configuration errors to stderr; a non-zero exit is
  normal output, not a harness crash. Match findings by explicit rule ids, not by
  string prefixes (a prefix such as `S` or `F8` does not imply a severity class).
- **Evidence package or nothing** — a natural-language summary ("all passed") cannot
  release; the report carries the transcript/evidence paths, the environment hash, the
  grader version, the denominator counts and the failure reasons. A missing evidence
  file is `not-run`, never a pass.

## Source map

- Harness structure and judge dimensions: 《Agent Eval Harness 源码全公开》 https://mp.weixin.qq.com/s/SrwG6u6DXFLK1WCFfRcJGA
- Metrics, judge bias and dynamic evaluation: 《Agent Evaluation：如何构建一套真正可靠的智能体评估体系？》 https://mp.weixin.qq.com/s/PeyO2ca_agNjbU4tL8uX6g
- Eight-step evaluation method and Pass^k: 《为什么你的 AI Agent“越改越差”？Anthropic 总结了 8 步评测方法》 https://mp.weixin.qq.com/s/50hqeirjECbDTy4-hHu-uA
- Four-dimension rubric, Kappa, three-way denominator: 《大厂 Agent 评测方法大揭秘》 https://mp.weixin.qq.com/s/n-gYhhNaRxaY-_3YEEviJw
- Task/verifier evolution and capability-strength matrix: 《阿里、浙大：让评测任务持续进化》 https://mp.weixin.qq.com/s/kAcgFUpyddEiAuBr-TKyAw
- Noise, shortcuts and selector bottleneck: 《字节等团队实测 7 种 Agent 自进化方法》 https://mp.weixin.qq.com/s/50FtrWjW-HpDcnsjZ8LyUQ
- Deterministic self-check and detection gaps: 《同一份代码，为什么两次“体检”能给出两个分数？》 https://mp.weixin.qq.com/s/8DZXt_tvY-RwIJFi16Osow
- Stateful environments and Pass³: 《AI Agent 评测正在发生一场底层基础设施的变化》 https://mp.weixin.qq.com/s/Ybm6TZfzcQsNZ4mhKR6teg
