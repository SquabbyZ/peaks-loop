---
name: peaks-compose
description: |
  Default front door for the Peaks-Loop skill family, ordered explicit > single-lane > multi-lane > ambiguous > zero-lane. Explicit first: a request that names a shipped skill (including a bee or a peaks-race-* lane) enters that leaf directly; the planner is never entered. Any request that names no skill enters this read-only, intent-driven cross-lane planner first: exactly one lane accepts the whole request — hand it to that leaf unchanged; two or more lanes — show six candidate plans as plain cards and one pick; ambiguous or zero-lane — ask one plain question and write no plan. It runs no lane before the pick, adds no CLI verb and never bypasses a lane's own gate.

  Triggers: "帮我组合一下", "这件事要几个 skill 一起做", "先做哪个", "这条路该怎么走", "把这个想法做成页面并发一篇说明".

  NOT for: a request that names a skill — enter that leaf directly / code implementation (peaks-code) / design governance (peaks-design) / product discovery (peaks-idea) / content writing (peaks-content) / production operations (peaks-ops).
metadata:
  type: orchestrator
  domain: composition
  visibility: public
  red_lines: [RL-1, RL-8]
---

<!-- peaks:loop-hygiene — HAND-MAINTAINED block, NOT generated; byte-identical in every SKILL.md, enforced by tests/unit/skills/loop-hygiene-block.test.ts. edit one, edit all 39. -->

## Loop hygiene (every turn — MANDATORY)

**Skill header.** While this skill is active, open every turn with
`Peaks-Loop Skill: <skill> | Peaks-Loop Role: <role> | Peaks-Loop Gate: <gate> | Peaks-Loop Context: <ratio%> (<zone>) | Next: <one short action>`.
Every turn, not only the first — it is how the user knows which skill is driving.
`Role` and `Context` are machine facts: copy them from `peaks skill presence --json`
(`data.role`, `data.context.ratioPct`, `data.context.action`) — never invent them.

**Anchor the presence before anything else.** On the first turn, run
`peaks skill presence:set <this skill's name>` — the `name:` value from this SKILL.md's
frontmatter, for example `peaks-design` or `peaks-race-design`. Without it
`peaks skill presence --json` returns `active: false`, the every-turn probe below has no
`context` block, and the auto-compact rule can never fire; that is exactly how a long run
ends up telling the user to start a new session. Re-run it whenever this skill takes over,
and never end a turn with presence `active: false` while this skill is driving. The probe
signals it as `data.anchorRequired: true` and `data.context.action: 'anchor-required'` —
either one is the trigger. If the
command itself reports no active session, bind one first (see *No active session* below).

**Context is this skill's own business.** Run `peaks skill presence --json` every turn and
read its `context` block. When `action` is `auto-fire`, `pre-compact`, or `red-line`,
run `peaks code auto-compact --project .` **yourself**, then continue. Tell the user the
ratio in one line if it helps, but never hand them the compaction step: asking the user to
run `/compact` is the regression the zero-pause contract forbids. This holds in **every
mode** — standard *and* 24h. The mode moves the threshold, never the obligation.
**This command is not peaks-code-exclusive — every skill in this family may and must run it.**

**No active session.** If any `peaks` command reports no active session — the envelope says
`NO_ACTIVE_SESSION`, or stderr says "No active session bound" / "No active session —" — run
`peaks workspace init --project <repo> --json` **once**, then retry the same command. Do not
invent a `--session-id`, do not skip the step, and do not ask the user to run it: binding the
session is this skill's own job, in every skill, exactly like auto-compact.

**Read before you edit.** Read a file before your first `Edit` / `Write` / `MultiEdit` on
it — the normal way to work here — for every path outside `.peaks/**` (source, tests, docs,
config); `.peaks/**` writes are exempt.

**Expect one denial per file anyway — and do NOT pre-empt it.** A `PreToolUse` gate (ECC's
"Fact-Forcing Gate") denies the FIRST edit a session makes to any given path, once, by
design. Reading does NOT prevent it: the gate keys on the path's first touch, not on whether
you read it. **Do not recite its four questions before every edit** — it asks when it wants
them, and reciting unprompted burns a round-trip per file for nothing. Answer only when a
denial actually arrives.

**When one does arrive:** a denial is not a failure and the tool is not broken — your edit
was NOT applied. State the facts it asks for (importers, affected API, data schemas if any,
the user's verbatim instruction), then retry the SAME operation. The retry is allowed. Do not
switch tools, do not give up, do not retry blindly. One more thing worth knowing: an idle gap
of ~30 minutes clears the gate's "already passed" list, so a file you cleared earlier can be
denied again after a long pause. That is the gate resetting, not you regressing.

**The user may have zero basis — never hand them a CLI verb.** Assume the person
driving this skill has never seen `peaks`, does not know what a slice, a bee or a
benchmark key is, and does not know a command line exists. Answer with the outcome,
not the mechanism. The user has exactly two ways to take part: a multi-choice pick
(`AskUserQuestion`) or their own words. Never require them to type a CLI verb,
hand-author JSON / SKILL.md / a manifest, fill a field outside the picker, or repeat
a fact you can read from the repository yourself — the LLM runs the command on their
behalf. When they describe what they want in plain language, map it internally to
this system's precise term and teach that term back in one short line, so the
vocabulary is learned rather than demanded. This is the Human-NL-Choice-Only /
Two-Forms-Only tenet; a downstream project gets the same treatment, not an exception.

**Close the measurement loop yourself.** When the presence envelope carries
`data.evolution.afterWindow`, act on it without being asked: `ready` with
`alreadyMeasured` false means run the measurement it names and then the resulting
proposal; `alreadyMeasured` true means go straight to the proposal; `ready` false
means do nothing and never ask the person for help — the probe already names the
shortfall. Bring the person only the keep/revert choice, and never make them
remember to re-run a measurement.

**Say the intent back first — slow down before you act.** Before any action that
changes files, state or the person's machine — editing or writing code and docs,
dispatching a sub-agent, running a mutating command, sending anything outward —
stop and restate the person's intent in one or two plain sentences: what you
understood they want, what you will do and will not touch, and how you will know
it is done. Ask them to confirm that summary and wait for a yes (their own words or
a multi-choice pick) before doing anything. Do not edit first and explain after. A
small-looking edit is not exempt. Once the person has confirmed the same summary in
this conversation, do not ask again; a changed request gets a new summary. Read-only
questions and lookups that change nothing may be answered directly. This holds in
every mode: in 24h mode show the summary before acting, and ask only when the
summary goes beyond the standing permission the person already gave. Never ask the
person to type a command or fill a form — they reply in their own words or pick an
option.

**24h mode is one session-wide state, not a skill's own mode.** The probe carries
`data.session24h` (`state`, `active`, `driver`, `driverSince`) to every skill.
When it is active and you are the driver, keep working without asking again for
permission you already have; pause only where the choice is genuinely the
person's (keep/revert, destructive or outward-facing actions, a visual
direction). When it is active and another skill is the driver, do not start a
parallel mode and never rewrite the state: keep helping under that driver, or
take the handoff — `peaks session 24h-mode claim` with your own skill name and
`--take-over` — which moves the same state to you and changes nothing else. When
the work moves to another skill, hand the state over; never reset it.
<!-- /peaks:loop-hygiene -->

## Concurrency — parallel by default, serial only on a dependency

- **Independent reads run together — in parallel tools, not serial Bash.** Every serial tool call pays its own full model/tool round-trip (measured ~9–10 s per call here while the command itself ran in under 1 s), so issue independent probes as parallel `Read` / `Grep` / `Glob` tool calls (or parallel read-only readers), never one `Bash` tool call per independent probe. Prefer the dedicated `Grep` / `Glob` tools over shell `grep` for code search; combine patterns over the same tree into one search and let it respect `.gitignore` (skipping `node_modules`, `.umi`, `dist`).
- **Every command goes through one `peaks exec` manifest — a single command too.** Anything you would otherwise run in Bash goes into one `peaks exec --manifest <file> --json` manifest: one task for a single command, several tasks in parallel by default for independent ones (bounded OS-level concurrency, per-task cwd/argv, logs, timeouts, process-tree cleanup, structured summary; Go runner compiled once and cached per session, with a Node fallback). A session-scoped exec daemon makes a warm call ~0.16 s (first call in a session ~0.4 s), so the fixed cost is negligible next to any tool round-trip — measured: 10 serial Bash tool calls took 89 s wall for 0.67 s of command time, the same 10 tasks in one manifest ran in 2–5 s. One manifest per turn: never issue one `Bash` tool call per command, and do not hand-aggregate commands into one Bash with `&`/`wait`/`xargs -P` — it loses per-task exit codes, timeouts, logs and process-tree cleanup. Read a task's output from the `stdoutPath`/`stderrPath` the envelope returns (or use the dedicated `Read`/`Grep`/`Glob` tools for reads). Keep the harness Bash tool only for interactive or streaming work, commands that need shell state shared across calls (`cd`, exported env), or shell syntax you cannot express as argv (wrap it as `bash -c '…'` inside the manifest when you can). Order dependent commands with `serialGroup`; keep anything sharing writes, git index, ports, or daemon state serial. Minimal manifest:

  ```json
  {"schemaVersion": 1, "jobs": 2, "tasks": [
    {"id": "typecheck", "argv": ["pnpm", "typecheck"]},
    {"id": "lint", "argv": ["pnpm", "lint"]}
  ]}
  ```
- **Batch what the CLI batches.** `peaks mut asserts` over file batches, `peaks sub-agent dispatch --from-dag` waves, multi-pass decompositions: one call per batch, never one call per file.
- **A referenced document does not block the fan-out.** Hand an external fetch to its own reader and keep the rest of the work moving.
- **Serialise only on a real dependency:** a write after its read, an ordered step, shared mutable state, or a gate that must pass first.
- **Check the machine before adding a worker.** When the probe reports memory pressure or an active budget guard, lower concurrency instead of queueing more.
- **Writes fan out only over disjoint files.** Parallel units are read-only unless the task says otherwise.

## Terminal discovery — when more than one Claude terminal works in the same project

- **Who else is here.** `peaks terminal list --project <repo> [--all] [--json]` combines caller bindings, session metadata, active presence leases and current claims; it marks `current` and shows each terminal's caller id, session, active skill, last activity and held claims. Inactive sessions stay hidden unless `--all` is passed. The command is read-only and safe to run before any action.
- **Reserve a shared resource.** Before touching something two terminals could fight over (a port, a dev server, a worktree, a fixture DB, a request id), claim a key with `peaks terminal claim <key> --project <repo> [--ttl <seconds>] [--take-over] [--json]`. The same holder renews idempotently (keeps `claimedAt`, refreshes `renewedAt`); a live different holder is refused with `TERMINAL_CLAIM_CONFLICT` (exit 1); an expired claim is taken over by the next claim, and `--take-over` takes a live claim and records `takenOverFrom`. TTL defaults to 1800 seconds (maximum 604800).
- **Free the claim when done.** This takes no gate and no prompt: the holder frees it with `peaks terminal release <key> --project <repo> [--json]`; any other terminal gets `TERMINAL_CLAIM_NOT_HELD`, and an unknown key returns `TERMINAL_CLAIM_NOT_FOUND`. A claim key is 1-80 letters, digits, `.`, `_` or `-`, starting with a letter or digit.
- **Ownership.** Claims belong to the caller id when present, falling back to the session id only for a claim with no caller, so two terminals sharing a session id still see each other's claims as held by someone else.
- **The person never types these.** The LLM runs `peaks terminal ...` on the person's behalf and reports the outcome; the person only speaks or picks a choice. These commands are coordination, not a gate.

# peaks-compose — 跨跑道只读组合计划器

`peaks-compose` 是 peaks-loop 默认门面：读请求、记意图、摆候选、收一次选择。只写 `.peaks/_runtime/<sessionId>/sc/` 四个文件，**绝不**编辑 `src/`、`tests/`、`.peaks/memory/`、别的 session 目录或任何跑道产物。红线见 `.peaks/standards/loop-engineering-guidelines.md`（`red_lines: [RL-1, RL-8]`）。各跑道（`/peaks-idea`、`/peaks-design`、`/peaks-code`、`/peaks-content`、`/peaks-ops`）各自执行、沿用原有检查点；人只说话和挑选项（不敲命令、不手写数据文件）；计划器永不实现、永不替跑道决定、永不在选择前执行任何跑道。

## 允许来源、首次上手与首胜路径（首轮收口）

只读四种来源：当前对话；人指定的纯文本（只读一次，≤100 KB）；本 rid 的 `idea/`、`prd/`、`rd/`、`qa/` 产物；只读用法记录 `.peaks/_runtime/usage.jsonl`（只用于排序）。不读不写：别的 session 目录、`.peaks/memory/`、`.peaks/standards/`、`src/`、`tests/`、网址、二进制、目录遍历；不发网络、不上传。意图档案只存来源指针与短引文；四个产物都在 `sc/` 下，不写进 `.peaks/memory/`。

仅项目首次运行（`peaks workspace init` 返回 `projectScan.created: true`，或 `hooksInstall.action` 是 `first-decision`）时，先两句大白话告诉当事人“接住了”：收到、下一步做什么、首次会建 `.peaks/` 放过程记录且不额外上传代码；不提问、不占一轮、不阻塞流程，同项目不再重复。

首轮回复必须让当事人看到“被接住”的可见行为；首胜以三种终点之一结束：完成一次小改动或问题处理、门禁因证据不足停下并给出 2–4 个白话选项、只读研究得到结论；不得以普通聊天结束或伪造通过。首轮可见文字（含选项标签）不出现未解释术语，确需出现时同句解释。没有自动接住时，README 的一步兜底 `/peaks-compose` 把同一句话再发一次即进入同一路径。完整规则见 `references/first-win-path.md`。

## Step 0 — 先判断入口（默认门面），决定写哪个 `sc/` 文件

固定优先级、先命中先赢：**显式技能（explicit）> 单跑道（single-lane）> 多跑道（multi-lane）> 不明确（ambiguous）> 零跑道（zero-lane）。**

- 点名任何已上线 skill（`/peaks-code`、蜜蜂、`peaks-race-*`）→ `explicit`：直接进那个 leaf，计划器**不进入**、不写文件、不产计划。
- 五条直接入口始终可达：`peaks-idea`、`peaks-design`、`peaks-code`、`peaks-content`、`peaks-ops`，以及 `peaks-solo`；点名它们不需要计划器。
- 未点名时由 `lib/routing.mjs` 的 `classifyRoute({ namedSkill, laneHints, readingsAgree })` 分类；`laneHints` 只取做法表五行，计划器不发明跑道。

| 分类 | 进入 | 计划器写什么 | 确认 |
|---|---|---|---|
| `explicit` | 那个 leaf | 什么都不写 | leaf 自己的 |
| `single-lane` | 计划器 → 该 leaf 原样交出 | 一个 route 记录 | 计划器不问 |
| `multi-lane` | 计划器 → 六候选计划 | route + 候选集 + 计划 | 一次多选题（MVU-1） |
| `ambiguous` / `zero-lane` | 计划器只问一个问题 | 一个带问题的 route 记录 | 那个问题本身 |

任何不确定回退为 `ambiguous`（只问一个问题）。`zero-lane` 问题用大白话给出“只是查资料”的只读研究兜底与可直接挑的跑道选项。**Route 记录**（row 2-5）：`.peaks/_runtime/<sessionId>/sc/route-<rid>.json`，由 `validateRouteRecord` 校验；字段 `schemaVersion`、`rid`、`sessionId`、`decidedAt`、`outcome`（`single-lane` / `multi-lane` / `question`）、`laneHints[]`、`requestExcerpt`（≤200 字）、`laneId`（只 row 2）、`planPath`（只 row 3）、`question` 与 `answer`；无执行或结论字段（带即拒绝）。`sc/` 下最多四个文件（`intent-`、`candidates-`、`plan-`、`route-`）；row 2 记录在交接前写。

## 交接时的 presence 与 24h

活动路由时照 loop-hygiene 锚定并渲染 header。每次交接（row 2 单跑道，或 row 3 确认的首节点）：先 `peaks skill presence:set <leaf>`，再 `peaks session 24h-mode claim --skill <leaf> --take-over`；row 3 确认交接带 `--via-plan <path>`，row 2 带 `--via-handoff`。从不重置 24h 状态、不开平行模式、不改别人的 driver；`state` 不变、`driverSince` 移到 leaf、已给的许可不再问。

## Step 1 — 读懂意图，写出 `sc/intent-<rid>.json`

`.peaks/_runtime/<sessionId>/sc/intent-<rid>.json`（`lib/intent-profile.mjs` 校验）：`collecting`（缺目标/范围内/验收/跑道提示之一）、`ambiguous`（来源说法不一致）、`settled`（齐、一致、提示都在做法表）、`stale`（非目标字段被推翻，重新投影候选）、`revoked`（目标变了：旧版留历史，新开版本，旧计划作废）。只追加：每次变化写新版本与一条历史；同一批跑两次状态相同；字段行必须带来源指针。只有 `settled` 才投影候选；`collecting` 或 `ambiguous` 只提问不产计划。

## Step 2 — 一次只问一个问题，决定写 `sc/route-<rid>.json`

一次计划尝试 = 人发一句话后、计划器读请求的这一轮；整个尝试只问一个问题，且只在 `collecting` 或 `ambiguous` 时问卡住 `settled` 的那一字段。读得到的事实不问；`ambiguous` 时说出两种读法不替人选；仍补不齐时写零个计划并说清缺什么，本轮不再问第二个问题——下一轮人开口才是新的一次尝试（`AskUserQuestion` 问题与选项用大白话）。无跑道能承接时说 `stuck`，问一个问题，不产计划。

## Step 3 — 六份候选计划，写出 `sc/candidates-<rid>.json`

只有 `settled` 才产出 `.peaks/_runtime/<sessionId>/sc/candidates-<rid>.json`。六维度固定顺序（`lib/presentation.mjs`）：correctness「先把最容易出错的地方查清楚」、completeness「一次把能想到的都做完」、scope-minimal「只做最小的一步，先看效果」、risk-minimal「先走最稳、最不容易返工的路」、alternatives-first「先把几种做法摊开比较，再定」、constraint-first「先按你给的限制来，别越界」。每卡依次写结果、做什么、要花多少力气、可能出什么问题、何时别选它；每份候选另带取舍说明和“它会死在哪”的假设。无人挑就不往下走。

**按常用做法排序（只排序，不隐藏）**：`settled` 后最多读一次 `.peaks/_runtime/usage.jsonl`，用 `lib/usage.mjs` 的 `rankLanes` 打分；独立节点按分数从高到低排（有依赖的在其前置之后），近 14 天有正分的步骤可加一句“你常用的做法”。排序只改独立节点先后，这与已确认的排期一致：不增加、删除或隐藏任何节点，六候选的节点、顺序、选项和那次确认都不变。`explicit` 不读此记录；缺失、为空、损坏或版本更新时当作无分数，不报错、不阻塞。

## Step 4 — 一次确认，选一条路并更新 `sc/plan-<rid>.json`

一次多选题 `multiSelect: false`，选项即上述白话标签。选择行必须说清：**你是在挑先做哪一步，不是在批准任何检查；每一步自己的检查照常跑，任何一步都能在自己的检查点停下。** 接受 → 计划 `confirmed`，首节点交该跑道入口；拒绝 → `cancelled`，不跑任何跑道不留产物；改节点 → 回 `draft` 成新版本需再确认。确认前复核做法表 digest；表变过则计划过期，必须重新投影。

## Step 5 — 交回各条跑道，写出 `sc/plan-<rid>.json` 排期

计划 `.peaks/_runtime/<sessionId>/sc/plan-<rid>.json` 加对话里的纯文字排期。节点必填九项：编号、跑道、短名、输入、输出、验收检查点、人工确认点、依赖、方法卡；验收与确认点**照抄**做法表行。方法卡（`methodologyCardIds`）须四类齐全：该跑道角色方法 + 反馈回路、评测、自进化三张公共卡；来自 `../peaks-methodology/references/method-cards.md`，计划记录卡片表 digest；每节点一句大白话说明，不出现卡片编号；表外编号用大白话说做法不存在且不写计划。执行只在节点被接受后由该跑道自己做；计划器只负责第一棒交接和记录。

## 单条跑道与四个文件

`single-lane`：先写 `route-<rid>.json`（`outcome: single-lane`、一个 `laneHints` 项、`laneId`），再设 presence、交 24h，把请求与已读上下文交给该跑道现有入口后停下——不跑它、不开意图档案、不产候选、不产计划、不复制产物。

| 文件（`sc/` 下） | 内容 |
|---|---|
| `route-<rid>.json` | 分类、跑道提示、原话、问答 |
| `intent-<rid>.json` | 来源、字段行、状态、版本与历史 |
| `candidates-<rid>.json` | 六候选、固定顺序、做法表 digest |
| `plan-<rid>.json` | 节点、依赖、状态、确认、停下的位置 |

不写第五个文件；想留做法转交 `/peaks-maker`。做法表 `references/lane-pool.md` 每行一跑道（`laneId` / `tier` / `oneLine` / `input` / `output` / `acceptanceGate` / `humanConfirmation` / `source`），v2 只收五条编排层跑道；蜜蜂只从自己的编排器进，`peaks-race-*` 不是 v2 节点；表外跑道用大白话说“没有这种做法”。

## 失败分支与 Hard rules

- 如果某跑道在检查点失败 → 计划停在该节点（`stuck` 或 `returned`），把阻塞原话与 2–4 个白话下一步交给当事人，**不**重排计划。
- 如果已完成节点后需重排 → 产物与指针留计划并标完成；没人明确要求不重跑。
- 如果 `AskUserQuestion` 无选择 → 不选不跑，计划留 `draft`，说清还差一个选择。
- 如果材料超 100 KB、非纯文本或来自禁止位置 → 不读，说清哪一条被拦下，请人换材料。
- 如果档案被推翻（非目标字段）→ 新版本、`stale`、重新投影；计划回 `draft` 再确认。
- 如果目标被改（`revoked`）→ 旧版留历史，新版本，旧计划 `cancelled`，旧跑道不跑。
- Fallback：无法判断走哪条跑道时，只问一个问题 + 不产计划，绝不猜计划。
- 绝不在确认之前执行任何跑道；不接受或拒绝就是不动。
- 不要跳过、不合并、不软化任何跑道自己的检查点、验收线或人工确认。
- 不得给计划或候选写入检查结论（无“通过/不通过”字段）；不新增 CLI 动词、不改命令集。
- 不扩大 `peaks-code` 边界（RL-8）；不读 `.peaks/memory/`、别的 session；不上传、不发网络。
- 没有拿到明确确认前，STOP：不发布、不部署、不提交、不合并、不删除任何文件。
- 不让人敲命令、不让人手写数据文件；所有命令由 LLM 代跑。

**Self-check**：真跨两条以上跑道吗（单条就原样交出）？每个值有来源指针吗？六候选真的不同吗？标签里有术语或命令吗？检查点是照抄做法表还是自己编的？

## References

- `.peaks/standards/loop-engineering-guidelines.md`（RL-1/RL-8 唯一定义）；`.peaks/standards/common/plain-language.md`（大白话规则）。
- `references/lane-pool.md`、`references/first-win-path.md`、`../peaks-methodology/references/method-cards.md`；`lib/routing.mjs`（`classifyRoute`、`validateRouteRecord`）及 `intent-profile.mjs`、`lane-pool.mjs`、`method-cards.mjs`、`plan.mjs`、`presentation.mjs`、`usage.mjs`（`rankLanes`）。

## Output contract

- Produces: `route-<rid>.json`, `intent-<rid>.json`, `candidates-<rid>.json` and `plan-<rid>.json` under `.peaks/_runtime/<sessionId>/sc/`
- Format: JSON records validated by `classifyRoute` and the `lib/routing.mjs` helpers; fields `schemaVersion` (number), `rid` (string), `outcome` (string), `laneId` (string), `planPath` (path)
- Validate: check a route record is written for `single-lane`, `multi-lane` and `question` outcomes and the six candidate cards are shown before the single pick
