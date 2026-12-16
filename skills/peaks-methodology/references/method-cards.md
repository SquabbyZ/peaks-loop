# Method cards — the white-box method each lane carries

Every lane in a composed plan carries the method that fits it. The cards below are
the one source of that method. They ship with the skill tree, so a downstream
project that installs peaks-loop gets them unchanged; the cards read only that
project's own runtime state, never another repository's documents or memory.

There are four kinds of card:

- **role-method** — the lane's own shipped method. One card per lane; its id is
  `role-method:{laneId}` and always equals its own `lanes` value.
- **control-loop** — Qian Xuesen's engineering-cybernetics frame, restated as four
  diagnostic questions: feedback, stability, observability, controllability. The
  card cites the book, never a repository file.
- **eval** — the evaluation loop: target, sensor, comparator, actuator, re-measure.
  Langfuse's ideas (traces, datasets, scores, graders) are cited as a non-normative
  reference only. There is no client, no credential and no outbound call.
- **evolution** — the existing `peaks-mut` / `peaks evolution` propose, evaluate,
  keep or revert loop. Nothing is kept without the person's own pick.

The three systemic cards apply to every lane (`*`). A lane's annotation set is
therefore deterministic: its own role-method card plus `control-loop`, `eval` and
`evolution`.

## The cards

The table is the machine contract. Column order is fixed; the prose above is for a
reader and is not read by any parser.

| cardId | kind | version | lanes | oneLine | method | signal | tuning | source |
|---|---|---|---|---|---|---|---|---|
| role-method:peaks-idea | role-method | 1 | peaks-idea | 先把要解决的问题和验收标准问清楚，再往下走 | 先问清谁遇到什么问题；列出这次必须做到和明确不做的；把想法切成能独立交付的小块；每一块写下验收办法 | none | 当一次发现少了验收标准，就在下一次追问里补上这一项 | peaks-idea/references/methods.md |
| role-method:peaks-design | role-method | 1 | peaks-design | 先定好要什么视觉方向，再按同一套标准检查做出来的页面 | 先读现有设计约定；定一个方向；按固定维度打分；把差距写成可改的几条；改完再对比一次 | none | 当页面反复返工，就把最容易出错的那一维提前写进约定 | peaks-design/references/design-critique.md |
| role-method:peaks-code | role-method | 2 | peaks-code | 先定架构和边界，再写清楚要做什么，最后独立验证 | 先看质量属性和风险，定架构视图、边界与不变量并记下决策；再写需求说明；拆实现步骤；测试先于实现；独立复核；把证据留在这次需求里 | none | 当返工集中在一个环节，就把那一步的检查提前 | peaks-code/references/workflow.md |
| role-method:peaks-content | role-method | 1 | peaks-content | 先定好语气和渠道，写完后逐项检查再发布 | 先问清渠道、语气和长度；写草稿；逐项检查语气、事实、长度和个人信息；人确认后才发布；旧版本归档 | none | 当发布后被退回，就把那一条检查写进发布前的固定清单 | peaks-content/SKILL.md |
| role-method:peaks-ops | role-method | 1 | peaks-ops | 先把服务和回滚方案定好，再上线 | 先定服务目标和观测办法；写回滚方案；小步上线；看指标；出事就按预案回滚 | none | 当一次故障恢复变慢，就把缺的那一步补进运行手册 | peaks-ops/references/operating-model.md |
| control-loop | control-loop | 1 | * | 每一步都问四个问题：反馈从哪来、会不会稳、看不看得见、改不改得动 | 反馈从哪里来；结果会不会越走越偏（稳定性）；内部状态看不看得见（可观测性）；给定输入能不能把结果带到目标（可控性） | gate.detail.outcome | 当一次检查被绕过，就当一次控制偏差记下来，并补上对应的反馈 | external:Qian Xuesen, Engineering Cybernetics (1954) |
| eval | eval | 1 | * | 用固定的标准和真实证据打分，而不是凭感觉 | 先定评分标准；收集真实证据；比较差距；挑最值得改的一处；改完重测；把每次尝试当一条轨迹攒成对照集，用分数和独立评分人复核（Langfuse 的轨迹、对照集、分数、评分人思路仅作参考，不接任何外部服务） | slice-transition.detail.to | 当分数和证据对不上，就先补证据，不补分数 | peaks-methodology/references/evaluation-loop.md |
| evolution | evolution | 1 | * | 把这次的用法记下来，效果更好就保留，更差就退回 | 用已有的使用记录当证据；提出一个改法；找两个人分别评分和挑错；让人决定保留还是退回 | dispatch.detail.status | 当新做法没有让分数变好，就退回原来的做法 | peaks-mut/SKILL.md |

## What each signal becomes

The `signal` column names an existing observability category and the detail field
it reads. No new category, event writer or reader is added; the reading itself is
the existing observability report or a direct read of the project's own
`.peaks/_runtime/<sessionId>/metrics/slices.jsonl`.

| existing category | detail read | evaluation input it becomes |
|---|---|---|
| dispatch | role, detail.status, detail.requestId | one lane attempt and its outcome — the trace |
| slice-transition | sliceRid, detail.to | the request's terminal state — the score input |
| gate | detail.gateId, detail.outcome | pass, block or bypass — the comparator input; a bypass is a control deviation |
| cycle | count | how many iterations a lane needed — feedback latency |
| checkpoint | its detail | checkpoint adherence |
| token-usage | its detail | the cost line only; never a quality score |

Recorded usage is never a quality verdict. A missing event is an absent
measurement, not a pass.

## The evolution loop on existing verbs

Use the verbs that already exist: `propose`, `evaluate`, `mark-keep`, `revert`,
`status`. The before and after scores come from the measured events above, never
from a guess. The evaluator and the skeptic are separate identities. The person
makes one plain keep-or-revert pick; their verbatim words are passed as the
confirmation the CLI already requires. A proposal below the delta threshold is
refused by the existing check, and nothing is kept without the person's pick.

## Version and change

Each card carries a positive integer version. A behaviour change to a card
increments it; a card id never changes. The plan records a digest of this table,
so a table that changed after a draft plan was written makes that plan
unconfirmable until it is rebuilt. There is no local override and no fork: the
installer replaces this file with the package's version.

## Sources

A `source` cell is either a path relative to the installed skill tree root or an
`external:` citation. A path must resolve; an external citation carries no
repository path. The `eval` card's Langfuse reference is conceptual only.
