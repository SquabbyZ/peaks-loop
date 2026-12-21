# Step 0.75: checkpoint resume — full probe + decision tree

## Mid-session resume

When a NEW conversation opens on a session whose `lastActivity` is from the
SAME date as today (within minutes/hours), the LLM should surface the most
recent checkpoint so the user can resume mid-session without losing context.

## When this step fires (resume)

Only when ALL of the following hold:

1. Canonical `<sessionId>` is bound (resolved via `peaks session info --active`).
2. `<sessionId>` lastActivity is from today's date (`YYYY-MM-DD` matches).
3. `lastActivity` time-of-day is recent (within minutes/hours, not days).
4. `.peaks/_runtime/<sessionId>/checkpoints/` contains at least one `*.json` file.

If any of these are false, Step 0.75 is a no-op and the skill proceeds to Step 1 (mode selection).

## Resume probe

```sh
sid=$(peaks session info --active --json | jq -r '.data.sessionId // empty')
[ -z "$sid" ] && exit 0
last=$(jq -r '.lastActivity // empty' ".peaks/_runtime/$sid/session.json" 2>/dev/null)
today=$(date -u +%Y-%m-%d)
[ "${last:0:10}" != "$today" ] && exit 0
latest=$(ls -1t ".peaks/_runtime/$sid/checkpoints/"*.json 2>/dev/null | head -1)
[ -z "$latest" ] && exit 0
echo "$latest"
```

## Resume decision tree

```
If a checkpoint path exists:
  LLM prompts the user via IDE-native ask_user_question:
    Q: "Resume from checkpoint <basename> (last saved <relative-time>)?
        1: resume (recommended), 2: start fresh."
  A1 -> peaks session resume --from <path> --project <repo>
        prepend the emitted markdown block to the skill's own prompt
  A2 -> ignore the checkpoint; proceed to Step 1

Else:
  proceed to Step 1 (mode selection)
```

## Resume CLI contract

`peaks session resume --from <path> [--project <path>] [--json]`

- Reads the checkpoint JSON at `<path>`.
- Emits a markdown "resume context" block on stdout (or in the `--json` envelope) listing the captured state: session id, captured at, last activity, reason, relative age, current plan, open questions, recent decisions, recent artifact paths, todo state, active skills, git status.

Alternative discovery when the caller does not have the path handy:

`peaks session resume --session-id <sid> [--project <path>]`

This resolves the latest checkpoint for the given `<sid>` automatically.

## Resume edge cases

- **No checkpoint dir**: Step 0.75 is a no-op; proceed to Step 1.
- **Multiple checkpoints**: use the latest by mtime (`ls -1t`).
- **Checkpoint JSON malformed**: CLI throws `SyntaxError`; treat as "no resume possible" and proceed to Step 1.
- **User picks "fresh" but session is recent**: honor the choice; the on-disk checkpoint stays untouched for the next invocation.

## Resume IDE note

This step is strictly IDE-agnostic. All checkpoint discovery goes through the peaks CLI.

## Durable run contract (session, thread, turn, run, step)

A resumable Agent workflow keeps identity and state separate from one process lifetime:

- **Session** is a namespace plus a session id; a **Thread** binds an Agent definition
  and version, its own context and a turn queue; a **Turn** is accepted durably with a
  turn id and is composed of **Runs** and **Steps**. Replaying the same request id
  after a lost response must find the same Turn, not create a second effect.
- **What must survive a restart**: the Agent definition and version, the latest
  committed checkpoint, interaction/signal state, tool-phase progress, the thread's
  shared business state with a revision number, and `turn.taskGraph()`. A checkpoint
  records workspace/evidence references — the path to re-read a file, the tool-call
  record, the pending decision — not only a search query or a summary sentence.
- **Brain–Hands split**: the reasoning side decides and dispatches; the execution side
  runs tools and reports back along `executionId`/`callId`. Both sides share the
  authoritative store (turn progress vs tool execution ledger), and a transport
  retry must be idempotent. The brain holds no side effect that cannot be recovered.
- **Steer/cancel/approval** are explicit durable signals. Cancellation must stop
  scheduling further steps and release child sub-agent grants; an approval resumes
  the same Turn at the waiting step.
- A sub-agent result is persisted to a durable record before it is delivered to the
  parent Thread; a duplicate delivery is de-duplicated by the child run id.

## Side-effect recovery: intent first, idempotency key, reverse lookup

The 2026 AI Agent Handbook crash experiment (20,000 trials, failure probability
p = 2%–35%) is the rule of thumb:

| Recovery strategy | Duplicate effect rate |
|---|---|
| Blind retry of an uncommitted call | ≈ p (at p=35%, 6947/20000 duplicated) |
| Write intent + idempotency key, look up before retry | 0 in the experiment |
| Cannot look up the external side effect → hand to a human | ≈ 2p (57.8% at p=35% still needed manual action) |

- **Write intent before the external call**, in a durable record with a correlation/
  idempotency key and the declared tool metadata: does it have an external side effect,
  is it idempotent, can it be safely retried? A tool without these three declarations
  is not admitted to the retryable path.
- **Look up the authoritative state before retrying** (query the order, read the file,
  ask the provider with the same request id). A "request sent" or "tool returned OK"
  is not proof of the effect. When the provider offers no lookup, stop and ask a
  person — do not blindly retry and do not assume success.
- **Compensate or rollback** is a separate recorded action; when a partial write is
  possible, define the compensation and its own idempotency before starting.
- A recovery must re-read the old workspace and evidence references; state that only
  holds a summary or query cannot reconstruct what happened. A failed recovery is
  `not-run`/blocked, never a pass.

## Sub-agent context quarantine and async state

- **Context quarantine**: a sub-agent isolates its message history, not the workspace
  files. The parent should receive a compact result (status, answer, evidence paths,
  open issues), while large artifacts are written to disk and referenced. An
  orchestrator's own history must not grow by every child transcript.
- **Description is a routing contract**: write when to use the sub-agent (and when not
  to), not a capability essay. The system prompt states the role, deliverable format
  and length limit. `tools`, `permissions`, skills and middleware are inherited only
  when explicitly declared; a general-purpose fallback is configured deliberately.
- **Async sub-agents** expose start / check / update / cancel / list and store their
  task metadata in a state channel that context compaction cannot drop. Completion is
  an event/message from the child, with `check` only as a fallback; do not poll in a
  loop. The orchestrator returns control immediately after start.
- **Parallel fan-out** has a result contract per child: what state it owns, what
  evidence it returns, how duplicates/overlaps are resolved, and which worker slots
  it holds. A child that hits a missing prerequisite reports blocked with the reason
  rather than expanding its own scope.
- **Rule-of-thumb delegation map**: classify/dispatch, fan-out and summarize,
  adversarial verification, generate-then-select, tournament, and loop-until-no-new-
  findings. Keep orchestration decisions in code/events where possible; the LLM
  should not be the only scheduler.

Sources: 《别让主 Agent 什么都自己干：Deep Agents 子 Agent 设计拆解》 (2026-12-16)
https://mp.weixin.qq.com/s/DjxWbi4-NKXKGWsYe-efnQ ; 《为什么 Durable Runtime 正在成为 Agent 运行基础设施？》 (2026-12-11)
https://mp.weixin.qq.com/s/_gCPCTrJRNLpJLKXXeVrHg ; 《阿里云开源了 30 章 Agent 踩坑记录《AI agent Handbook》》 (2026-12-11)
https://mp.weixin.qq.com/s/gtVwnlRvEYHKPIVePE6T1w ; 《Agent 评测这个趋势你必须了解》 (2026-11-07)
https://mp.weixin.qq.com/s/ZAJb1OHB0g2McXZO8-18bQ .