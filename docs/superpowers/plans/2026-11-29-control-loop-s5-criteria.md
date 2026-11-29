# 控制闭环 S5 实现计划（准则资产 · 晋升门 · 回放引擎 · 检索引用）

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让一条经验只有通过"机械三条件 + 历史回放 + 人签署"才能成为准则，并让准则在**判断发生之前**被检索、被引用。

**Architecture:** 准则是一种新的项目级资产（与 bee 晋升门并存、不合并，R4-7）。晋升与回放是纯函数；检索结果通过既有 dispatch 组装的注入点进入 prompt，并把 `appliedCriteria` 写成结构化字段（R2-6：不靠 LLM 自述）。

**Spec:** `docs/superpowers/specs/2026-11-29-control-loop-vertical-slice-design.md` §6.2 S5、D12/D13/D17、R4-1/R4-2/R4-5/R4-7

## Global Constraints

- Human-NL-Choice-Only：用户不敲 CLI、不手写 JSON。
- 不新增顶层 verb；CLI 挂在既有 `peaks code control` 下。
- `src/` 文件上限 300 raw 行；`code-control-commands.ts` 已 231 行，只能加 1 import + 1 call。
- 基线顺序：prettier → `git add` → 基线 → tier。
- 红规则：commit message 不得含任何 AI 署名 trailer。
- 未知不能写成零：无法回放时必须显式标记，不得返回"未触发"冒充"已验证"。

## Review Focus

1. **同一张票据凑数**：`supportingTickets: ['rid-1','rid-1']` 必须被拒（去重后不足 2 条）。
2. **层不一致**：票据归因层与拟立准则层不同 → 拒绝。
3. **无回放证据**：没有任何一张支持票据会被该准则命中 → 拒绝晋升。
4. **无签署**：`signature` 缺失或 `verbatimChoice` 为空 → 拒绝。
5. **检索引用不可伪造**：`appliedCriteria` 必须由系统写入，测试断言它出现在派发记录里，而不是由 prompt 文本推断。

---

### Task 1: 准则资产与校验

**Files:** Create `src/services/control/criterion.ts`; Test `tests/unit/services/control/criterion.test.ts`

**Interfaces:**
- `type CriterionStatus = 'candidate' | 'active' | 'suspect' | 'retired'`
- `interface CriterionPredicate { readonly kind: 'gate-fail-at-least'; readonly gateId: string; readonly count: number }`
- `interface Criterion { readonly id: string; readonly statement: string; readonly layer: 'method' | 'implementation'; readonly status: CriterionStatus; readonly predicate: CriterionPredicate; readonly supportingTickets: readonly string[]; readonly promotedAt: string | null; readonly signature: HumanSignature | null }`
- `type CriterionError = 'MISSING_ID' | 'EMPTY_STATEMENT' | 'EMPTY_SUPPORT' | 'DUPLICATE_SUPPORT' | 'INVALID_PREDICATE'`
- `function validateCriterion(input: unknown): { ok: true; value: Criterion } | { ok: false; errors: readonly CriterionError[] }`

Rules: trim before emptiness; `supportingTickets` must contain ≥1 distinct non-empty rid and must be de-duplicated (duplicates are an error, not silently collapsed); `predicate.count` must be a finite integer ≥ 1.

Tests: valid; empty statement; duplicate support; empty support; invalid predicate count; unknown status coerced to `'candidate'` (fail-closed).

---

### Task 2: 晋升门（三条件 + 人签署）

**Files:** Create `src/services/control/criterion-promotion.ts`; Test `tests/unit/services/control/criterion-promotion.test.ts`

**Interfaces:**
- `interface PromotionTicketFact { readonly rid: string; readonly layer: 'criterion' | 'execution' | 'design' | 'unresolved'; readonly clearer: boolean }`
- `interface PromotionInput { readonly criterion: Criterion; readonly tickets: readonly PromotionTicketFact[]; readonly wouldFireOn: readonly string[]; readonly signature: HumanSignature }`
- `type PromotionError = 'NOT_ENOUGH_SUPPORT' | 'DUPLICATE_SUPPORT' | 'TICKET_MISSING' | 'LAYER_MISMATCH' | 'NO_REPLAY_PROOF' | 'MISSING_SIGNATURE' | 'EMPTY_VERBATIM_CHOICE'`
- `function evaluatePromotion(input: PromotionInput): { ok: true; value: Criterion } | { ok: false; errors: readonly PromotionError[] }`

Rules:
- ≥2 **distinct** supporting rids, and every one must appear in `tickets` with `clearer: true` (mechanism understood).
- Every supporting ticket's `layer` must be `'criterion'` or `'execution'` and must match the criterion's layer intent (`criterion` layer → `'method'`, `execution`/`design` → `'implementation'`); `'unresolved'` never qualifies.
- At least one supporting rid must appear in `wouldFireOn` (that is the replay proof, D12 condition 3).
- `signature.verbatimChoice` non-empty; on success the criterion's `status` becomes `'active'` and `promotedAt` = the signature's `decidedAt`.
- Collect all errors.

---

### Task 3: 回放引擎

**Files:** Create `src/services/control/criterion-replay.ts`; Test `tests/unit/services/control/criterion-replay.test.ts`

**Interfaces:**
- `interface ReplayFact { readonly rid: string; readonly gateId: string; readonly outcome: string }`
- `interface ReplayResult { readonly measured: boolean; readonly firedOn: readonly string[] }`
- `function replayCriterion(criterion: Criterion, facts: readonly ReplayFact[]): ReplayResult`

Rules:
- Only `outcome === 'fail'` counts. Group failing facts by rid; a rid fires when it has ≥ `predicate.count` failures for `predicate.gateId`.
- `measured: false` when `facts` is empty — **not** "fired on nothing". The caller must distinguish "no data" from "no match".
- Deterministic order: rids sorted ascending.

---

### Task 4: 判断时刻检索 + 引用 + 反例降级

**Files:** Create `src/services/control/criterion-retrieval.ts`; Modify `src/services/dispatch/dispatch-record-types.ts` + `dispatch-record-input-types.ts` + `dispatch-record-writer.ts` (one optional field `appliedCriteria?: readonly string[]`); Test `tests/unit/services/control/criterion-retrieval.test.ts` and extend the dispatch record test.

**Interfaces:**
- `interface RetrievalInput { readonly criteria: readonly Criterion[]; readonly limit?: number }`
- `function selectCriteriaForDecision(input: RetrievalInput): readonly Criterion[]`
- `function downgradeOnCounterexample(criterion: Criterion, ticket: PromotionTicketFact): Criterion`

Rules:
- Selection: exclude `retired`; sort **suspect first**, then by id; cap at 3 (R3-4). Never return a criterion with `status === 'candidate'` (not yet approved).
- `downgradeOnCounterexample`: only a ticket whose `layer` matches the criterion's layer intent and `clearer: true` may downgrade; result has `status: 'suspect'`.
- `appliedCriteria` is written by the caller into the dispatch record; the CLI/prompt path must not infer it from prose.

Tests: suspect sorts first; cap 3; candidates excluded; matching counterexample downgrades; mismatched layer does not.

---

## 完成判据

- 同一张票据凑数、层不一致、无回放证据、无签署，全部在**晋升入口**被拒。
- 回放对空事实返回 `measured: false`，不冒充"未触发"。
- 检索最多 3 条、候选不入选、存疑优先；`appliedCriteria` 是可断言的记录字段。
- `tsc --noEmit` 0 错误；`tests/unit/services/control/`、`tests/unit/cli/`、`tests/unit/services/dispatch/` 全绿。

## 本计划不含（后续切片）

- 把准则块真正注入 dispatch prompt 的组装处（需要改 `dag-orchestrator` 的 `buildDispatchSpec`，单独一片）。
- 准则的 CLI 面（`peaks code control criterion ...`）。
- 准则 bundle 的版本化写入（注册表已在 S1 落地，接上即可）。
