# Test confidence metrics — a pass rate is not the whole story

Use when judging AI-driven UI or API test runs, or when building a test-quality report. It
applies to the quality lane and the QA role together.

## Separate the four questions

| Metric | Question | Misreading to avoid |
|---|---|---|
| Execution success rate | within the defined executable scope, how many cases ran and passed | a filtered rise is not more requirement coverage |
| System success rate | did submit → orchestrate → schedule → execute → return work | finding a real product bug is not a platform failure |
| Usage rate | do target users keep the tool in their actual workflow | entry-point count or call count is not effective usage |
| Result confidence | do pass and fail conclusions have enough evidence to survive review | a high model self-score is not trust |

## Executable scope and honest reporting

- Before running, detect cases that cannot execute: missing data, an account without the
  target state, a description that misses a key condition, or a goal not observable through
  the UI. Mark them **not executable** with the reason, then fix the precondition or the
  description before re-queueing. Re-running an infeasible case only burns resources.
- Report the raw totals — total, passed, failed, not executable, not run — and split
  "excluded before execution", "reclassified not executable after a run" and "never ran".
  Each needs a different fix.
- **Executable pass rate = passed / (passed + failed)**, where failed counts product defects
  and environment problems only, after judgment. Never show that ratio alone: filtering can
  raise the ratio while coverage does not grow. Show executable pass rate and executable
  coverage together.

## Pseudo-success and pseudo-failure

- A pass aligns the original expectation, the key actions, the assertions and the same
  run's logs and screenshots; in a Mock run it also confirms the expected rule matched.
- "Clicked the button" or "a toast appeared" is not proof the goal was met; a slow async
  refresh is not proof of a product defect.
- When the evidence is insufficient, record the result as **uncertain** rather than forcing
  a pass or a fail.

## Self-heal boundaries

- A repair corrects a locator, a wait, step wording or a Mock configuration only with a
  stated basis.
- Never delete a key assertion or bypass a required step to raise the success rate.
- After a repair, verify the script still preserves the original business intent; roll the
  repair back when it does not.
- Real product defects and ambiguous business expectations stay with a person.

## Mock and diff boundaries

- Mock makes data states controllable (normal, empty, error, a specific business branch).
  Passing a Mock scenario does not prove the real backend, payment path or production data
  is correct.
- UI diff narrows where old and new pages differ. No difference does not mean full
  equivalence, and the old page may already be defective. Judge both against the
  requirement; end-to-end paths still need real data.

## Iterate from real failures

- Pick samples from real failures, state the hypothesis to verify, check offline on
  historical logs or small samples first, then confirm benefit and side effects with a small
  real run. Do not scale a change just because it was easy to build.
- Golden-set scoring for case generation and regression tests for failure classification
  cover different objects; their union is not an end-to-end confidence score.
- Human judgment remains for requirement boundaries, missing key risks, acceptable
  differences and regulated or financial acceptance.

## Calibration, noise and detection gaps

- **Calibrate the judge before trusting its score.** Two or three domain experts label
  30–50 samples independently; people must agree at **Kappa > 0.6** before the model
  judge is compared to them. The judge can answer `unknown`; show the unknown rate next
  to the mean. Swap answer order, control style, cross-check a second model and
  spot-check with people. Red-line checks are a veto and never averaged into a score.
- **Report reliability, not one run.** State Pass@k vs Pass^k / Pass consecutive@k and
  the denominator split (not applicable / unratable / valid failure). When a candidate
  claims improvement, run independent repetitions and show the spread; check a held-out
  task for a single-rule shortcut. Separate "proposer produced better candidates"
  (Quality@K) from "selector picked the best" before keeping a change.
- **Self-check the harness.** Run the same code twice: finding count and score must be
  identical. A clean fixture must reach the documented clean score; removing one tool
  must add exactly one named **detection gap**. List skipped tools, missing credentials,
  timeouts and unreadable inputs; never convert a skip into a pass. Parse stderr
  separately from stdout and treat non-zero exit codes as normal tool output instead of
  a harness crash. Match findings by explicit rule ids, not string prefixes.
- **Evidence-first release.** A natural-language "looks fine" is never a release
  verdict; the report keeps evidence paths, environment hash, grader version and the
  failure/unknown reasons. Fixed regression tasks and fresh dynamic tasks are scored
  separately so memorising the fixed set cannot look like progress.

## Sources

Distilled from the maintainer's collected article (2026-12-16): 阿里速卖通技术：【从固定巡检到可信测新，
AI驱动的UI 测试实践】. Calibration/noise/detection-gap additions (2026-12-21):
《大厂 Agent 评测方法大揭秘》 https://mp.weixin.qq.com/s/n-gYhhNaRxaY-_3YEEviJw ;
《为什么你的 AI Agent“越改越差”？Anthropic 总结了 8 步评测方法》 https://mp.weixin.qq.com/s/50hqeirjECbDTy4-hHu-uA ;
《字节等团队实测 7 种 Agent 自进化方法》 https://mp.weixin.qq.com/s/50FtrWjW-HpDcnsjZ8LyUQ ;
《同一份代码，为什么两次“体检”能给出两个分数？》 https://mp.weixin.qq.com/s/8DZXt_tvY-RwIJFi16Osow .
