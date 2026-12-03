# 自进化差距报告与最小闭环（v0.1 探查稿）

> 2026-12-02 · session `2026-12-02-session-d39beb` · 只读探查，不改代码
>
> 本文的消费者是 **LLM**（编排器与角色），不是人。人只在最后一步做
> keep / revert 的决定。凡是需要人来读数字、算指标、决定下一步的写法，都
> 视为设计失败。

## 0. 一句话结论

peaks-loop 的**传感器**（事件流）与**棘轮**（`peaks evolution`）都已存在，
缺的是把评测输出做成 **LLM 可直接执行的控制信号**：今天的数字来自事件流，
但没有归因到"下一手改什么"，棘轮也几乎没有吃过 measured 数据。最小闭环不是
再造三环，而是把已有的 `slice-transition` + hotspot 归因投影成
per-owner 的 first-pass 信号，附上 A1–A4 动作建议，再让棘轮消费它。

## 1. 探查方法

- 代码：`observability-schema.ts` / `observability-service.ts` /
  `near-miss*.ts` / `hotspots.ts` / `compliance-specs/` /
  `workflow-spec-types.ts` / `evolution-types.ts` /
  `dispatch-tool-call.ts` 的 dispatch 事件。
- 历史：10 个 session 的 `metrics/slices.jsonl`，773 条 `slice-transition`，
  415 个 `(rid, state)` 键。
- 一次性复算脚本（不入库）：`.tmp/rid-firstpass-probe.mjs`，输出逐字可用。

## 2. 实测基线（2026-12-02，v1：只算可测子集）

**v0 的 25.7% 是错的，已作废。** 首版把"没有 `prereqOk` 字段"当成"未通过"，
而 773 条 `slice-transition` 里有 **449 条（58%）根本不带该字段**：普通状态
推进不记录前置检查。181 个"stuck"键里 **179 个属于此列**，真正 blocked 的
只有 2 个；可归因 `missing[]` 的 stuck 键只占 1.1%。错误口径把 rd 的阻塞
量放大约 90 倍。

修正口径：键 = `(rid, to)`；只看**第一个携带布尔 `prereqOk` 的事件**；
没有布尔事件 → `unmeasured`，不进分母。

| 指标 | 值 |
|---|---|
| slice-transition 事件 | 773 |
| 携带布尔 `prereqOk` 的事件 | 324（42%） |
| 缺字段的事件 | 449（58%） |
| 键总数 | 415 |
| 可测键（首个可测事件存在） | 236 |
| unmeasured 键 | 179（43%） |

| artifactRole | keys（可测） | firstPass | blocked | firstPassRate |
|---|---|---|---|---|
| qa | 131 | 128 | 3 | 97.7% |
| rd | 88 | 62 | 26 | 70.5% |
| prd | 17 | 17 | 0 | 100% |

首次可测失败归因（owner skill，按 `missing[].ownerSkill` 去重）：

| owner | blocked |
|---|---|
| peaks-qa | 16 |
| peaks-rd | 11 |
| peaks-security-audit | 11 |
| peaks-prd | 4 |
| peaks-perf-audit | 4 |
| peaks-mut | 1 |
| peaks-reviewer | 1 |

**这说明的三件事：**

1. **信号可算，但只在"真的跑了前置检查"的转移上**；43% 的历史回答不了
   这个问题，这个比例本身就是评估的一部分。
2. **分母不是细节，是结论本身**：同一份数据，错误口径给 rd 25.7%，
   正确口径给 70.5%。4.1.23 的 20 倍失真就是同一类问题。
3. **棘轮没有吃过它**。`evolution` 的 `before/after_score` 仍需人手给；
   `state.db` 的 `evolution_evaluation` 表实测 **0 行**。事件类别实测：
   `slice-transition` 773、`dispatch` 184、`gate` 127、`checkpoint` 28，
   其余 7 类为 0（其中 `gate` 已开始落地，审计文档里"0 次"是旧快照）。

## 3. 已有 vs 缺失矩阵

| 能力 | 实现位置 | 已接线 | 历史使用 | 对 LLM 消费的缺口 |
|---|---|---|---|---|
| 事件 schema（11 类） | `observability-schema.ts` | `emitObservabilityEvent` | 4/11 类实际出现 | `detail` 是松散 record；`role` 枚举只有 6 个，prd/ui/sc/txt 会被丢弃 |
| `slice-transition` | `prerequisite-transition-event.ts` | 是 | 773 条 | 记录的是转移结果，不是产生它的决策 |
| `dispatch` | `dispatch-tool-call.ts` | 是 | 322 条 | payload 仅 `{requestId, ide, promptBytes}`；无决策/上下文/交接 |
| near-miss | `near-miss*.ts` | 报告 | 12.8%（4.1.23） | gate 级，不直接给"改哪个 owner" |
| hotspot 归因 | `hotspots.ts` | 报告 | 有 | 已有 artifact+owner 排名，但没有动作建议 |
| compliance spec | `compliance-specs/*.spec.ts` | judge | 仅 2 个 spec | session-row 是手动命令，无自动触发 |
| loop spec/eval/run | `workflow-spec-types.ts`、`src/services/loop/` | CLI | 1 个 loop 目录 | 按 rid 的 spec，不是按角色的契约；evaluator 仍是 sketch 级 |
| 棘轮 | `evolution-service.ts` | CLI | 0 行（`state.db` 实测） | before/after 需人手给；没有 evaluator → proposal 的投影 |
| 编排策略对象 | — | — | — | 路由/上下文/模板只存在于 SKILL.md 与 dispatch builder 的 prose 里 |
| 冻结基准 | 部分：results-baseline / near-miss baseline | — | — | 没有"固定 rid 集 + 版本"的 benchmark |
| LLM 可执行 verdict | 各命令 envelope | — | — | 没有"信号 + 归因 + 建议动作"的一体化 envelope |

## 4. 真正的缺口（按优先级）

- **G1 评测输出不可执行** —— 数字与归因都有，但没有 `suggestedAction`
  字段；LLM 拿到 rate 之后仍要自己二次推导改什么。
- **G2 分母未定义** —— 重试、跨 session 重复、旧 schema 混在同一个
  `stuck` 桶里；必须固定 first-success anchor、去重规则与 `unmeasured` 桶。
- **G3 棘轮没有生产数据** —— `evolution` 的评分入口没有生产者；
  `before/after_score` 仍靠人手给，违反"实测优先"。
- **G4 编排决策不可见** —— dispatch payload 不含决策类型、上下文切片、
  交接对象；prd/ui/sc/txt 的 role 被 schema 丢弃（`OBSERVABILITY_SUBAGENT_ROLES`
  只有 rd/qa/code-reviewer/karpathy-reviewer/security-audit/perf-audit）。
- **G5 基准未冻结** —— 没有"固定 rid 集 + 版本 + holdout"的 benchmark，
  policy 变更无法前后比较。

## 5. 最小闭环候选：Owner First-Pass Loop

### 5.1 控制目标

提高每个 owner skill 的**首次通过率**、降低返工，同时不牺牲最终通过率。
这是 4.1.23 近失率的角色侧对偶：近失率问"门禁错过了什么"，first-pass 问
"哪个 owner 在拖后腿、下一步改什么"。

### 5.2 确定性投影（无 LLM 打分）

输入：`slice-transition` 事件流。规则：

1. 键 = `(rid, to)`；按 `ts` 排序。
2. `firstPass` = 第一次事件 `prereqOk === true`。
3. `reworkBlocked` = 第一次可测成功之前的 blocked 次数；没有布尔事件则记入
   `unmeasured`，并带 `reason`：
   - `prereq-not-evaluated`：事件流里没有携带布尔 `prereqOk` 的转移
     （当前占 43%，是最大的一类）；
   - `session-ended`：最后一次可测事件是 blocked，且同 session 无后续事件；
   - `rid-missing`：事件缺 `sliceRid`。
4. 每个 owner 同时输出 `blockedArtifacts[]`（path + count），直接复用
   `hotspots` 的归因。
5. 任何事件要么计入，要么进 `unmeasured`；不允许静默丢弃。

### 5.3 LLM 消费的 envelope（草案）

```json
{
  "signal": "owner-first-pass",
  "window": { "from": "2026-10-01", "to": "2026-12-02", "ridCount": 415 },
  "measured": { "events": 773, "keys": 415 },
  "unmeasured": [{ "reason": "legacy-schema", "count": 0 }],
  "owners": [
    {
      "owner": "peaks-rd",
      "firstPassRate": 0.257,
      "reworkBlocked": 208,
      "blockedArtifacts": [{ "path": "audit/security-<rid>.md", "count": 11 }],
      "suggestedAction": "A1-hook",
      "evidenceRefs": ["metrics/slices.jsonl#L123"]
    }
  ],
  "verdict": "improve"
}
```

`suggestedAction` 只允许 4 个值，沿用既有成本阶梯：
`A1-hook`（优先）→ `A2-prose` → `A3-gate-contract` → `A4-routing`。
LLM 读这个 envelope 就能直接改，不需要再算一遍。

### 5.4 棘轮接线

1. `peaks evolution propose --target_kind policy`，`before_score` /
   `after_score` 由 5.2 的投影在冻结窗口上算出，**不接受自报**。
2. `regression-skeptic` 在 holdout rid 集上复核；下降即 `revert`。
3. `mark-keep` 需要人确认——这是本闭环里**唯一**的人的决定：LLM 给出
   "proposal + measured Δ + 依据"，人只选 keep / revert。

### 5.5 验收标准（可判定）

- 在冻结窗口上复算，first-pass rate 与一次性脚本逐位一致。
- 分母只包含"首个可测事件存在"的键；`unmeasured` 比例必须随 envelope 输出。
- 每条事件要么计入，要么进 `unmeasured` 且带 reason；不允许丢。
- 构造一个负例（policy 变差）→ `verdict` 必须下降并被 skeptic 拒绝。
- 同一输入运行两次，envelope 逐字节一致（无时间戳漂移字段）。

## 6. 明确不做

- **拓扑进化**（EvoMAS / Cyber Creator 层）：样本量不足以识别；项目自己
  踩过"一条规则扭曲 20 倍"的坑。先参数（路由/上下文切片），后结构。
- **引入 Langfuse**：只借它的数据契约（trace → dataset → experiment →
  eval → deploy）。仓库已有 trace 与 near-miss，不重复建平台。
- **LLM-as-judge 作主信号**：只能兜底；主信号必须是事件流的确定性投影。
- **给人看的 dashboard**：人只做 keep/revert 选择，不读指标。

## 7. 与调研的对应

| 调研概念 | peaks-loop 现状 | 本闭环的动作 |
|---|---|---|
| Langfuse trace | `metrics/slices.jsonl` | 复用，不新建 |
| Build datasets | near-miss/results baseline | 增加"冻结 rid 集 + holdout" |
| Evaluate | `loop eval` + near-miss | 新增 first-pass 投影 |
| Deploy/iterate | `evolution` 棘轮 | 接 measured before/after |
| Hermes 快环 | 无 | 5.2 的投影 |
| Hermes 慢环 | `evolution` | 5.4 的接线 |
| 三环的"中环" | `loop spec/eval/run` | 不新建，按角色补 spec |

## 8. 风险与反模式

- **分母漂移**：同一 `(rid, state)` 的重复 transition 不能算返工。
- **一个数字两个定义**：`successCount` 与"通过了的"必须只有一个口径。
- **松散 detail**：`prereqOk: "true"` 这类字符串曾让 slice 从分母蒸发；
  新字段必须有 schema 约束，畸形进 `unmeasured`。
- **Goodhart**：first-pass rate 可以在不改善真实质量时被刷；必须配 holdout
  与周期性重算，必要时引入新的评估维度。
- **只做快环不做慢环**：信号出来了但没人消费，就是 4.1.23 的"有裁判没有读者"。

## 9. 落地状态（2026-12-02）

两片已落地，快环与慢环现在闭合到"可测量、可拒绝"：

- **v1 `1b823510`** — first-pass projection：双 emitter 的 `prereqEvaluated`
  标记、role/phase 的 first-pass 投影、事件级/键级 `unmeasured`、owner 归因、
  `peaks observability first-pass --json`、runtime artifact、`rd:qa-handoff` 与
  `checkpoint done` 的 best-effort 触发。
- **v2 `f20eb620`** — 纵向棘轮：`benchmark freeze` 冻结 80/20 时间切分与基线
  （tracked artifact），`benchmark measure` 用同一规则在变更后窗口重测
  （runtime record + hash），`evolution propose` 的 measured 模式拒绝 policy
  目标的自报分数、校验 id/phase/hash/spec 并从事件流重推导记录，
  `evolution evaluate --holdout-measurement` 执行记录在案的 holdout 守卫
  （回退强制 revert，重评不带 flag 也不能清除）。

**没有 replay。** before/after 是两个窗口按同一采样规则的对比，不是同一批 rid
的重放；holdout 是每个窗口最后 20% 的漂移检查。文档与 CLI 帮助都写明这一点。

**population 修正 `e531fbe3`**：benchmark 只统计检查型键；纯 move 键记
`notApplicable`，不进分母。冻结基线 `rd-first-pass-full`
（2026-10-01..2026-12-02T16:51:23Z，即 policy 落地前一刻）：**181 个检查型键
（145 evaluation + 36 holdout），score 8.83，holdout 9.44，rd 70.6%（51 键，
15 blocked），qa 97.7%，prd 100%，`notApplicable` 139**。

**窗口口径修正 `rid-2026-12-03-benchmark-window-guard`**：旧工件声称窗口截止
`2026-12-03`，实际在 12-02 15:39Z 就冻结了（最新键 14:55Z），标签比数据晚约
8 小时，少算 policy 前 2 小时的 6 个键，并让探针报假的重叠警告。现在
`benchmark freeze` 拒绝晚于冻结时刻的窗口终点，记录 `frozenAt`，并对
`--from/--to` 做严格 ISO 归一化（date-only → `T00:00:00Z`，偏移 → `Z`）——
标签与扫描的数据不可能再分叉。基线已按 `--to-policy` 重新冻结到 policy 时刻，
探针的重叠警告随之消失。

**首个 policy `4b399fd9`**：rd dispatch 注入 handoff 契约（指向已生成的 artifact
contract）+ 测量反馈块（上一窗口的 rd first-pass、blocked 数、top blocked
artifacts/owners）。block 仅作用于 rd、fail-soft、≤2KB、校验数值、跨 clone/locale
确定；非 rd 的 prompt/record 字节不变。after 窗口从 policy 提交 `4b399fd9`
（`2026-12-02T16:51:23Z`，即本地 2026-12-03 00:51）起积累。

**自动测量 `rid-2026-12-03-after-window-probe`**：`observability benchmark
after-window` 只读地回答「现在能不能测」，与 `measure` 共用同一套判断
（拒绝串逐字一致）；`peaks skill presence --json` 每回合携带
`data.evolution.afterWindow`（fail-soft，任何探针异常都省略字段而不是让
presence 失败）。就绪前它只报缺口与下一条命令；就绪后 LLM 自己按下面的命令
测量、提案，只有 keep/revert 交给人——闭环不再依赖「有人记得」。窗口起点默认
取 policy 文件的落地 commit，`--since` 可覆盖（严格 ISO）；同一起点的测量记录
已存在时给出 `alreadyMeasured` 与提案命令；起点落在冻结基线内时只给重叠警告，
不阻塞。2026-12-03 实测：窗口内 6 个检查型键，未就绪。

```text
peaks observability benchmark measure --benchmark rd-first-pass-full --phase after --from 2026-12-02T16:51:23Z --to <date>
peaks evolution propose --target policy:rd-dispatch --benchmark rd-first-pass-full --after-measurement <record>
peaks evolution evaluate --proposal <id> --evaluator <id> --skeptic <id> --holdout-measurement <record>
# 人只做 keep / revert
```
