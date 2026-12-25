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

- **Independent reads run together — in parallel tools, not queued Bash.** Issue probes with parallel `Read` / `Grep` / `Glob` tool calls (or parallel read-only readers), never several `Bash` tool calls in one turn: Claude Code queues Bash calls (one Running, the rest Waiting) and runs the PreToolUse hooks on each one. Prefer the dedicated `Grep` / `Glob` tools over shell `grep` for code search; combine patterns over the same tree into one search and let it respect `.gitignore` (skipping `node_modules`, `.umi`, `dist`).
- **Evaluate Bash vs `peaks exec` — prefer `peaks exec`, fall back to Bash when it does not fit.** For multiple independent commands, checks, codemods, or detectors — especially across repos or toolchains — evaluate the batch first and prefer `peaks exec --manifest <file> --json` (bounded OS-level concurrency, per-task cwd/argv, logs, timeouts, process-tree cleanup; Go runner preferred, Node fallback). Use the harness Bash tool when `peaks exec` is not suitable: a single command, a dependency chain, interactive work, shell syntax/streaming output, or a quick one-off where writing a manifest costs more than it saves; if you do run independent shell commands in Bash, keep them in ONE Bash call (background subshells with `&` and `wait`, `xargs -P`, or a script) — never several Bash tool calls in one turn. If a shell `grep` is unavoidable, scope the path and exclude `node_modules`/`.umi`/`dist`. Keep anything sharing writes, git index, ports, or daemon state serial.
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

# peaks-compose — 跨跑道的组合计划器

This skill answers one need: peaks-loop ships many lanes, a person only remembers a
few, and a request that spans two or more of them currently forces the person to know
where to start. `peaks-compose` reads the request, keeps a small record of what the
person actually wants, and offers a few complete routes as plain cards. The person
picks one; each lane then runs under its own existing checks.

It is a **planner**, not an executor. It writes only its own four files under
`.peaks/_runtime/<sessionId>/sc/` and **never** edits `src/`, `tests/`, `.peaks/memory/`,
another session's runtime or a lane's artifacts. The full red lines live in
`.peaks/standards/loop-engineering-guidelines.md`; this skill participates under
`red_lines: [RL-1, RL-8]`.

## 角色与边界（只读计划器）

| 角色 | 做什么 | 写什么 |
|---|---|---|
| **计划器**（本 skill） | 读请求、记下意图、摆出候选路线、收一次选择 | 只写 `sc/` 下的四个文件 |
| **各条跑道**（`/peaks-idea`、`/peaks-design`、`/peaks-code`、`/peaks-content`、`/peaks-ops`） | 各自执行，各自保留原来的检查点和人工确认 | 各自的产物，和今天完全一样 |
| **人** | 说诉求、在一个多选题里挑一条路 | 从不敲命令、从不手写数据文件 |

计划器永不实现、永不替跑道做决定、永不在选择之前执行任何一条跑道。

## 允许读取的来源（只有四种）

1. **当前对话** — 人自己说的话。
2. **人指定的材料** — 纯文本，或人点名的一个本地文本文件；只读一次，最多 100 KB。
3. **这次请求自己的产物** — `idea/`、`prd/`、`rd/`、`qa/` 四个目录下属于本 rid 的文件。
4. **本机的用法记录** — 只有 `.peaks/_runtime/usage.jsonl` 这一个文件；只读，用来排顺序，从不写它，里面没有请求原文。

以下一律不读，也不写：别的 session 的运行目录、`.peaks/memory/`、`.peaks/standards/`、
`src/`、`tests/`、任何网址、任何二进制文件、任何目录遍历。计划器不发网络请求、不上传
任何东西；`lib/` 下的模块只做纯计算，测试静态断言它们不引用网络能力。

意图档案只存来源指针和短引文，从不整份复制材料；四个产物都在 `sc/` 下，随 session
运行目录一起消失，**不**写进 `.peaks/memory/`。

## 首次上手：第一句话就给一个看得见的“接住了”

只在这个项目第一次运行时做：你这轮刚完成 `peaks workspace init`，且返回里
`projectScan.created` 为 true，或 `hooksInstall.action` 是 `first-decision`。
同一项目之后的会话不再重复；首次说明按“项目”维度只出现一次，去重沿用项目 `.peaks/` 工作区
里的现有首次信号。如果首次标记写入失败或 init 返回失败，不阻塞接住与正常流程。

在照常执行 Step 0 之前，先用一两句大白话告诉当事人发生了什么，不提问、不多占一轮：

- 接住了什么：「收到，我先看这件事该走哪条流程。」
- 接下来会怎样：用大白话说清第一步要做什么（例如「接下来会先检查要改的地方，再改代码、跑测试」），并说明需要拍板时会用 A/B 选项问他。
- 第一次在项目里留下了什么：「第一次运行会在项目里建 `.peaks/` 放过程记录，不额外上传代码。」
- 首胜信号（工具支持状态栏时）：「状态栏会显示 `Peaks ● <流程名> → peaks-loop`。」

之后按 Step 0 正常路由：单跑道照旧原样交出去，不多问一个问题；多跑道照旧给六张卡片。
这段首次说明不是确认门，不改变任何分类、产物或确认次数。之后的每一轮不再重复。

不要做：不要为了说这段话停下来等回答；不要在第一次就把一大堆技能名或内部术语倒给人；
不要把“接住了”说成已经完成了事情。

## 首胜路径（首轮收口）

首轮回复必须让当事人看到“被接住”的可见行为（开始走流程并说明第一步 / 有歧义时只问一个
白话选择题 / 直接说明下一步），不要求当事人输入命令、JSON 或表单。首胜以三种终点之一结束：
完成一次小改动或问题处理、门禁因证据不足停下并给出 2–4 个白话选项、只读研究得到结论；
不得以普通聊天回答结束或伪造通过。

首轮用户可见文字（含选项标签）不出现未解释的内部术语；确需出现时同句给一行白话解释。
没有自动接住时，README 的一步兜底 `/peaks-compose` 把同一句话再发一次即可进入同一接住路径。
完整规则见 `references/first-win-path.md`。

## Step 0 — 先判断入口（默认门面）

每一次请求先做入口判定，不是先读意图。优先级固定，按顺序检查，先命中先赢：

**显式技能（explicit）> 单跑道（single-lane）> 多跑道（multi-lane）> 不明确（ambiguous）> 零跑道（zero-lane）。**

- 请求点名了任何已发布的 skill（`/peaks-code`、`peaks-code`、一个蜜蜂、一个 `peaks-race-*` 快车道）→ `explicit`：直接进那个 leaf，计划器**不进入**、不写任何文件、不产计划。点名优先于一切，即使这件事其实跨了好几条跑道。
- 直接入口始终包含这五条跑道：`peaks-idea`、`peaks-design`、`peaks-code`、`peaks-content`、`peaks-ops`，以及 `peaks-solo`；点名它们永远不需要经过计划器，没有任何跑道只能从计划器进入。
- 请求没有点名 skill → 进入本计划器，按 `lib/routing.mjs` 的纯函数 `classifyRoute({ namedSkill, laneHints, readingsAgree })` 分类；`laneHints` 只从做法表的五行里取，计划器从不发明跑道。
- 分类结果与写什么：

| 分类 | 进入 | 计划器写什么 | 确认 |
|---|---|---|---|
| `explicit` | 那个 leaf，直接进 | 什么都不写（计划器没被进入） | leaf 自己的 |
| `single-lane` | 本计划器 → 那条 leaf，原样交出去 | 只写一个 route 记录 | 计划器不问；leaf 自己的确认点照常 |
| `multi-lane` | 本计划器 → MVU-1 六候选计划 | route 记录 + 候选集 + 计划 | 一次多选题（MVU-1） |
| `ambiguous` | 本计划器只问一个问题 | 只写一个带问题的 route 记录 | 那个问题本身 |
| `zero-lane` | 本计划器只问一个问题 | 只写一个带问题的 route 记录 | 那个问题本身 |

- 任何不确定（一条提示可进可出、第二个交付物、点了一个不是已发布 skill 的名字）一律回退为 `ambiguous`：只问一个问题，不产候选、不产计划。计划器从不猜路线，也不替人挑跑道。
- `zero-lane` 的问题里用大白话给出“只是查资料”的只读研究兜底，以及一个人能直接挑的跑道选项；问了问题就不跑任何 leaf。

### Route 记录（只有 row 2-5 才写）

`.peaks/_runtime/<sessionId>/sc/route-<rid>.json`，由 `lib/routing.mjs` 的 `validateRouteRecord` 校验。字段：`schemaVersion`、`rid`、`sessionId`、`decidedAt`、`outcome`（`single-lane` / `multi-lane` / `question`）、`laneHints[]`、`requestExcerpt`（人自己的话，最多 200 字）、`laneId`（只 row 2）、`planPath`（只 row 3）、`question` 与 `answer`（row 4/5，`answer` 在人回复前为空）。记录里没有执行字段，也没有结论字段；带任何一个都会被拒绝。这是 MVU-1“三个文件”规则的一次明示修订：计划器现在在 `sc/` 下最多写四个文件（`intent-`、`candidates-`、`plan-`、`route-`），单跑道请求不打开意图档案或计划。row 2 的 route 记录在交接之前写，所以交接失败也仍然可查。

## 交接时的 presence 与 24h

计划器自己是活动路由时，照 loop-hygiene 块锚定并渲染自己的 header。每次交接——row 2 的单跑道，或 row 3 被确认的第一个节点——先把 presence 设成接收方 leaf（`peaks skill presence:set <leaf>`），再把 session 的 24h 状态原样交过去（`peaks session 24h-mode claim --skill <leaf> --take-over`）。row 3 被确认的那次交接把计划文件路径一并交给 presence 写（`--via-plan <path>`），写入方只记录已确认计划里的跑道；row 2 的单跑道交接带 `--via-handoff`，写入方不记任何用法。计划器从不重置 24h 状态，不开平行模式，也不改写别的 skill 的 driver；状态里的 `state` 不变、`driverSince` 移到 leaf、已经给过的许可不再重复问。

## Step 1 — 读懂意图，写出意图档案

产物：`.peaks/_runtime/<sessionId>/sc/intent-<rid>.json`。形状由
`lib/intent-profile.mjs` 校验，状态由同模块的纯函数算出：

- `collecting` — 还有一个必填项没有记录（目标、范围内、验收、跑道提示之一）。
- `ambiguous` — 两个允许的来源在目标、范围内或验收上说法不一致。
- `settled` — 必填项齐了、来源一致、跑道提示都在做法表里。
- `stale` — 后来的一句话推翻了某个非目标字段，重新投影候选。
- `revoked` — 目标本身变了：旧版本留在历史里，新开一个版本，旧计划作废。

档案只追加、不原地改：每次变化写一个新版本号和一条历史记录。同一批记录跑两次，
状态一定相同——这是纯函数，不是判断。字段行必须带来源指针；没有指针的值不算记录。

只有 `settled` 才投影候选。`collecting` 或 `ambiguous` 只提问，不产计划。

## Step 2 — 一次只问一个问题

一次计划尝试 = 人发一句话后、计划器读请求的这一轮。整个尝试只问一个问题，且只在
`collecting` 或 `ambiguous` 时问；问的只能是卡住 `settled` 的那一个字段。

```text
AskUserQuestion({
  question: "这件事最后要的结果更接近哪一种？",
  options: [
    "一个能用的页面或界面",
    "一篇能发出去的说明",
    "一段能跑的代码或修复",
    "以上都要，按顺序来"
  ],
  multiSelect: false
})
```

- 已经从对话、材料或允许的产物里读得到的事实，不再问。
- `ambiguous` 时，问题里同时说出两种读法，一个都不替人选。
- 答案仍然补不齐那个字段时：写零个计划，用一句话说清还缺什么，本轮不再问第二个问题。
- 下一轮人再开口，才是新的一次尝试。
- 没有一条做法表里的跑道能承接目标时，明确说 `stuck`，问一个问题，不产计划。

## Step 3 — 六份候选计划，用大白话摆出来

只有 `settled` 的档案才产出候选集：
`.peaks/_runtime/<sessionId>/sc/candidates-<rid>.json`。六个维度固定顺序，维度只是
内部标签，人对看到的是下面六张卡（`lib/presentation.mjs` 持有同样的六行字）：

| 内部维度 | 给人看的标签 |
|---|---|
| correctness | 先把最容易出错的地方查清楚 |
| completeness | 一次把能想到的都做完 |
| scope-minimal | 只做最小的一步，先看效果 |
| risk-minimal | 先走最稳、最不容易返工的路 |
| alternatives-first | 先把几种做法摊开比较，再定 |
| constraint-first | 先按你给的限制来，别越界 |

每张卡按同一顺序写五件事：结果（标签本身）、它做什么、要花多少力气、可能出什么问题、
什么情况下别选它。每份候选还带一行取舍说明、一个“它会死在哪”的假设，以及最多一条
审计维度的注记（不逐份调用审计）。选择永远不是自动的：没有人挑，就不往下走。

## 按常用做法排序（只排序，不隐藏）

档案 `settled` 之后，计划器最多读一次 `.peaks/_runtime/usage.jsonl`，用 `lib/usage.mjs` 的
`rankLanes` 打分（`now` 由调用方给，模块不读时钟）。分数只用在两件事上：

1. **同一批相互独立的节点**在纯文字排期里按分数从高到低排；有依赖的节点永远排在它的
   前置之后，分数再高也不提前。
2. 最近 14 天有正分的步骤，排期里可以多一句大白话“你常用的做法”。

排序只改变这些独立节点的先后，不增加、删除或隐藏任何节点；六个候选的节点集合、维度
顺序、选项和那一次确认，都和没有这份记录时完全一样。点名了 skill 的请求走 `explicit`，
根本不进入计划器，也不读这份记录。记录缺失、为空、损坏或是更新的版本时，一律当作没有
分数，不报错、不阻塞任何一步。

## Step 4 — 一次确认，选一条路

确认只有一次多选题，`multiSelect: false`，选项就是上面的大白话标签。选择行必须用一句话
说清：**你是在挑先做哪一步，不是在批准任何检查；每一步自己的检查照常跑，任何一步都可以
在自己的检查点上停下来。**

- 接受 → 计划进入 `confirmed`，第一个节点交给它自己的跑道，走这条跑道现有的入口。
- 拒绝 → 计划进入 `cancelled`，一条跑道都不跑，也不留下任何跑道的产物。
- 改一个节点 → 计划回到 `draft`，成为一个新版本，需要重新确认一次。

确认前会重新核对做法表的 digest；表在计划写出之后变过，计划就算过期，不能确认，必须
重新投影。

## Step 5 — 交回各条跑道，失败就停下

计划文件：`.peaks/_runtime/<sessionId>/sc/plan-<rid>.json`，同时在对话里给一份纯文字
排期。每个节点必填九项：编号、跑道、给人看的短名、输入、输出、验收检查点、人工确认点、
依赖、方法卡。验收检查点和人工确认点必须**照抄**该跑道的做法表行，不能自创。

方法卡（`methodologyCardIds`）是给这一步配的做法清单：这条跑道自己的角色方法，加上反馈
回路、评测、自进化三张公共卡，四类齐全才算通过。卡片来自
`../peaks-methodology/references/method-cards.md`，计划同时记录卡片表的 digest；卡片表
在计划写出后变过，计划同样不能确认。给界面上的每个节点额外写一句大白话，说明这一步的
做法帮什么忙，**不出现卡片编号**。

计划里出现卡片表外的编号时：用大白话说明这张做法不存在，并且不写计划；计划器从不发明
做法卡。

执行只发生在一个节点被接受之后，且由那条跑道自己执行；计划器只负责第一棒交接和记录。

## 单条跑道的请求：原样交出去（row 2）

`classifyRoute` 返回 `single-lane` 时：先写一条 `route-<rid>.json`（`outcome: single-lane`、一个 `laneHints` 项、`laneId` 是那条跑道），再设 presence、交 24h，然后把请求和已经读到的上下文交给那条跑道的现有入口，停下——不跑它的步骤，不打开意图档案，不产候选，不产计划，也不复制它的产物。产物和检查点与今天完全一致。这一条防止计划器变成所有请求的门面。

## 只写四个文件（sc/ 下）

| 文件 | 内容 |
|---|---|
| `route-<rid>.json` | 路由决定：分类结果、跑道提示、人的原话、问题与回答 |
| `intent-<rid>.json` | 意图档案：来源、字段行、状态、版本与历史 |
| `candidates-<rid>.json` | 一份候选集：六个候选、固定顺序、做法表 digest、选择器信息 |
| `plan-<rid>.json` | 被选中的计划：节点、依赖、状态、确认记录、停下的位置 |

计划器不写第五个文件。想留下可复用的做法时，转交 `/peaks-maker`。

## 做法表（references/lane-pool.md）

表里每一行一条跑道，列是 `laneId` / `tier` / `oneLine` / `input` / `output` /
`acceptanceGate` / `humanConfirmation` / `source`。v2 只收五条编排层跑道：
`peaks-idea`、`peaks-design`、`peaks-code`、`peaks-content`、`peaks-ops`。蜜蜂只能
从它自己的编排器里进入；`peaks-race-*` 快车道不是 v2 的节点。

计划里出现表外的跑道时：用大白话说“没有这种做法”，并点名最接近的几条允许的做法；
档案保持原状态，一个计划都不写。计划器从不发明跑道。

## 失败分支（如果…就…）

- 如果某一跑道在它自己的检查点失败 → 计划停在那一个节点，节点记为 `stuck` 或 `returned`；
  把那一条跑道的原话阻塞、以及两到四个大白话下一步（重试这一步 / 改计划再确认 / 就停在这）
  交给当事人；计划器自己**不**重排计划。
- 如果某个已完成节点之后需要重排 → 已完成节点的产物和指针保留在计划里，标记为已完成；
  没有人明确要求，不重跑。
- 如果 `AskUserQuestion` 被关掉或没有选择 → 不选、不跑，计划保持 `draft`，说清还差一个选择。
- 如果材料超过 100 KB、不是纯文本，或来自被禁止的位置 → 不读，说清哪一条被拦下，请人换成允许的材料。
- 如果档案被后来的说法推翻（非目标字段）→ 新开一个版本、记为 `stale`、重新投影候选；
  已有计划回到 `draft`，需要重新确认。
- 如果目标本身被改（`revoked`）→ 旧版本留在历史里，新开一个版本，旧计划 `cancelled`，
  旧计划里的跑道一律不跑。

Fallback：无法判断该走哪条跑道时，回退为“只问一个问题 + 不产计划”，绝不猜一个计划。

## Hard rules（不要…）

- 绝不在确认之前执行任何跑道；不接受或拒绝就是不动。
- 不要跳过、不合并、不软化任何跑道自己的检查点、验收线或人工确认。
- 不得给计划或候选写入任何跑道的检查结论；计划里没有“通过 / 不通过”这类字段。
- 不新增 CLI 动词，不改命令集；计划器是 skill，不是命令面。
- 不要扩大 `peaks-code` 的边界（RL-8）；跨跑道规划属于本 skill，不属于 `peaks-code`。
- 不读 `.peaks/memory/`、不读别的 session、不上传任何东西、不发网络请求。
- 不发布、不部署、不提交、不合并、不删除任何文件；这些只有各跑道在各自检查点之后才可能做。
- 不让人敲命令、不让人手写数据文件；所有命令由 LLM 代跑。

## Self-check（写计划前问自己）

- 这次请求真的跨了两条以上的跑道吗？只跨一条就原样交出去。
- 意图档案的每个值都有来源指针吗？
- 六个候选真的强调了不同的东西，而不是同一份计划的六种说法吗？
- 任何标签里出现了内部术语、跑道名或命令吗？出现就换成人话。
- 计划里的验收检查点和人工确认点是照抄做法表，还是我自己编的？

## References

- `.peaks/standards/loop-engineering-guidelines.md` — RL-1 与 RL-8 的唯一定义处。
- `.peaks/standards/common/plain-language.md` — 判断题与选项标签的大白话规则。
- `references/first-win-path.md` — 首胜路径（首轮接住信号、三类终点、首次说明一次、首轮白话与失败兜底）。
- `references/lane-pool.md` — 五条跑道的做法表，计划器唯一的跑道来源；每行带一个 `methodCard` 指向该跑道的方法卡。
- `../peaks-methodology/references/method-cards.md` — 四类方法卡、评测信号映射与自进化回路的唯一来源。
- `lib/routing.mjs` — 入口分类（`classifyRoute`，顺序 explicit > single-lane > multi-lane > ambiguous > zero-lane）与 route 记录的校验（`validateRouteRecord`）。
- `lib/intent-profile.mjs` — 意图档案的形状校验、状态推导、追加版本。
- `lib/lane-pool.mjs` — 做法表的解析、digest、表外跑道的大白话拒绝。
- `lib/method-cards.mjs` — 方法卡的解析、digest、跑道到卡片的映射、节点注记的校验。
- `lib/plan.mjs` — 计划、节点、边与六个候选的校验，确认前的 digest 复核。
- `lib/presentation.mjs` — 六个大白话标签、五段式卡片、最多四个选项的选择器、每个节点的方法一句话、保留/退回的选项。
- `lib/usage.mjs` — 本机用法记录的读取（`parseUsageLines`）与打分排序（`rankLanes`，`now` 由调用方给）。

## Output contract

- Produces: `route-<rid>.json`, `intent-<rid>.json`, `candidates-<rid>.json` and `plan-<rid>.json` under `.peaks/_runtime/<sessionId>/sc/`
- Format: JSON records validated by `classifyRoute` and the `lib/routing.mjs` helpers; fields `schemaVersion` (number), `rid` (string), `outcome` (string), `laneId` (string), `planPath` (path)
- Validate: check a route record is written for `single-lane`, `multi-lane` and `question` outcomes and the six candidate cards are shown before the single pick
