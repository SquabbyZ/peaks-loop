# Plain language at every judgment point (2.0 canonical)

> Effective 2026-12-08. A project-level law, frozen with the person on 2026-12-08.
> The executable form is the fourth loop-engineering readiness check in
> `src/services/standards/plain-language-judgment-check.ts`; the ratchet is
> `.peaks/lint/plain-language-baseline.json`; the hard gate is
> `tests/unit/standards/plain-language-judgment.test.ts`.

## The rule

At every human-judgment moment — an `AskUserQuestion` pick, a confirmation gate, a
keep/revert choice — the question and **every** option label use everyday language. An
internal term may appear only after a one-line plain explanation in the same prompt. The
person must never have to learn a term to answer.

- The option label states the **outcome** the person can judge, not the mechanism.
- At most **one new term per choice**.
- The LLM maps the person's plain answer back to the internal term and continues; the
  person is never asked to confirm a term they were not given.
- This extends the Human-NL-Choice-Only law in `AGENTS.md`; it does not replace it.

## The canonical term map

This map is two things at once: the forbidden set the check matches in a judgment string, and the
glossary the LLM uses when it rewrites one. The check does not guess at general language, and it
does not inspect prose or a description — a term is a finding only when it appears in a judgment
string listed under *How the check matches* and carries no gloss. A term whose plain phrase is the
same concept in another language is still a term — the person's language does not decide the rule.

| Internal term | Plain phrase | One-sentence explanation (used once, before the choice) |
|---|---|---|
| slice | 这一小步 | 一次可以独立完成、独立验收的小块工作。 |
| bee | 一个可复用的做法 | 一个分工角色，或一段可以重复使用的工作方法。 |
| rid | 这次需求的编号 | 用来把同一次需求的产物串起来的编号。 |
| gate | 检查点 | 继续之前必须通过的一道确认。 |
| benchmark key | 衡量指标 | 用来比较前后效果的一个数。 |
| manifest | 配置文件 | 描述一个包或技能内容的文件。 |
| schema | 数据格式 | 一个文件或消息里每个字段的含义和类型。 |
| setpoint | 已确认的验收线 | 人已经确认、之后不再悄悄改动的验收条件。 |
| MVU | 最小可用单元 | 能独立交付、单独就有价值的最小一块。 |
| sub-agent / dispatch | 派给子任务 | 把一段工作交给另一个专门的角色去做。 |
| envelope | 结果包 | 命令返回的结构化结果。 |
| artifact | 产物 | 一次工作留下的文件。 |
| PRD | 需求说明 | 写清楚要做什么、不做什么的文档。 |
| RD | 实现 | 写代码的那一步。 |
| QA | 验证 | 独立检查做对了没有的那一步。 |
| JSON | 数据文件 | 一种机器可读的文本格式。 |
| CLI | 命令行 | 在终端里运行的程序接口。 |
| loop | 流程 | 可以重复使用的一套工作步骤。 |
| contract | 约定 | 双方确认后不再随意改的规则。 |
| SLO | 服务目标 | 对服务可用程度给出的一个承诺值。 |
| ICP | 理想客户画像 | 最想服务、最像典型用户的那一类人。 |
| PMF | 产品市场匹配 | 做出来的东西正好是市场需要的。 |
| one-way door | 难回头的决定 | 一旦做了就很难改回来的选择。 |
| 0→1 | 从无到有 | 把还没有的东西第一次做出来。 |
| deferred | 已暂缓 | 先放下、以后再做，不是取消。 |
| allPass | 全部通过 | 每一项检查都通过了。 |
| needsAttention | 需要注意的项 | 需要人来决定的那几项。 |
| create_new_loop | 存成新的流程 | 把这次的做法存成一个新的、可复用的流程。 |
| update_existing_loop | 并进已有的流程 | 把这次的做法补进一个已经存在的流程。 |
| trace_only | 只留记录 | 只保存这次的记录，不生成可复用的流程。 |
| no-sediment outcome | 不写长期记忆的结论 | 这次往不往长期记忆里写东西的决定。 |
| spec §6.6 | 规范第 6.6 节 | 设计规范里讲那三个选择的那一节。 |
| toC | 面向普通消费者 | 给个人用户使用的产品。 |
| toB | 面向企业 | 给公司或团队使用的产品。 |
| toG | 面向政府 | 给政府机构使用的产品。 |
| route | 走哪条路 | 接下来交给哪个流程或角色。 |
| crystallization_event | 沉淀事件 | 一次把做法固化成流程的记录。 |

The lint carries the same rows as data (`PLAIN_LANGUAGE_TERMS` in
`src/services/standards/plain-language-terms.ts`). A change to this table and a change to that list
are one change.

## How the check matches

The lint implements exactly these rules; the standard is the human reading of them.

1. **Scope.** Only a judgment question — an `AskUserQuestion` `question:` / `label:` /
   `header:` field (read inside its fenced block as well as outside one), a question line, a
   quoted confirmation question — and its option labels: the first column of an option table,
   or a list item whose introducing paragraph ends with a colon and names `AskUserQuestion` or
   选项. A `description:` field, a rationale and ordinary prose are never inspected.
2. **A question line is a line that ends with `?` / `？`.** It is not a list item, and it is
   not one of the skill's own `Self-check` questions — those ask the author, not the person.
3. **Match.** Case-insensitive and word-bounded, on the canonical term or its listed alias.
   A term inside a longer word does not match; a backticked file path (a backticked span
   containing `/`) and a non-`AskUserQuestion` fenced block are skipped.
4. **Gloss exception.** A term is allowed when the same string explains it: a parenthetical
   adjoining the term that carries the term's plain phrase, any CJK character, or more than
   one word; or one of `即`, `也就是`, `意思是`, `means`, `用大白话说`, `简单说` anywhere in
   the same string. A one-word tag such as `(Recommended)` is not an explanation and opens
   no exception.
5. **One new term per choice.** This is a rule for the LLM, not for the lint.
6. **Report.** `plain-language-at-judgment: line N <term> [question|option] — <excerpt>`.
   The bracketed moment says whether the term sat in the question or in an option label.
7. **Identity.** The ratchet keys a finding by file + term + moment + a digest of the
   normalised excerpt. A line number is never part of the identity, so moving a line is not
   a new finding. An edited excerpt is a new finding until reviewed — that is the point.
8. **Direction.** A baseline row whose finding no longer appears is removed when the
   baseline is regenerated. The ratchet only moves down.

## Audience calibration (adapted from ELI5, MIT)

The explanation style is adapted from the ELI5 skill at
https://github.com/DreambigOu/ELI5 — MIT licence, original author DreambigOu. Its text,
audience tables and "no jargon, zero" calibration are that project's; this section is the
peaks-loop reading of them, and the vendored `skills/peaks-eli5/SKILL.md` is the
user-invocable form.

- **Default audience: the 0-basis adult.** A professional who has never seen this system.
  Not a child; do not talk down. Change the audience only when the person names one.
- **No jargon. Zero.** If a technical term is essential, define it immediately.
- **Structure: what → analogy → detail → so-what.** One idea per sentence; a concrete noun
  beats an abstraction; use "you" and "your".
- **Never condescend.** A simple explanation is a courtesy, not a verdict on the listener.
- **Purpose before mechanism.** Nobody needs the syntax before they know why it exists.
- **Never invent a mechanism.** A simplification may leave detail out; it may not add a
  fact the source does not contain.

## Bad and good examples

**Bad** — the person cannot judge it:

> 是否保留 eval-530f94dc2b4b 这个 first-pass 提案？

**Good** — the same decision, stated as an outcome the person can judge:

> 这次改动把首次通过率从 8.83 降到 8.81，没有变好。要保留这次改动吗？
> - 保留这次改动（内部值 `mark-keep`）
> - 撤回这次改动（内部值 `revert`）

**Bad** — raw enum labels at a retention gate:

> `create_new_loop | update_existing_loop | trace_only`

**Good** — three plain outcomes, internal values kept in the description:

> save it as a reusable workflow / add it to a workflow you already have / keep only the
> record, no workflow

**Bad** — an internal field name with no explanation:

> confirm that `allPass === true` corresponds to the outcome you want

**Good** — the name explained once, then the choice in plain words:

> `allPass` is the overall answer (true when every check passed). Check that "everything
> passed" really matches the outcome you want.

## The exception workflow

A term is unavoidable only when it is the product's own name and removing it would change
what the person is agreeing to. Then:

1. Write the one-line gloss immediately before the choice, in the same prompt.
2. Record the row below, so the next reader sees the exception was reviewed rather than
   missed.
3. Keep the gloss when the surrounding wording changes; a gloss that disappears is a new
   finding.

| Term | Why it is unavoidable | The gloss used |
|---|---|---|

The check itself is not edited for an exception: a recorded gloss is what the check reads.

## What this is not

- Not a ban on every technical word in every document.
- Not a translation of internal documentation or of runtime history.
- Not a lint over directly rendered CLI strings in this version; the scan and the check
  cover `skills/**/SKILL.md`.
- Not a hardness increase on the shared readiness command: the fourth check is advisory
  there, and the whole-tree ratchet is the hard gate.
