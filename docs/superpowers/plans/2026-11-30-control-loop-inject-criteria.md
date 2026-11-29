# 控制闭环「准则注入」实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让已晋升的准则在**派发发生之前**进入 prompt，并把本次实际套用的准则 id 作为结构化字段报出来（R2-6：不靠 LLM 自述）。

**Architecture:** 不碰 `src/services/code/dag-orchestrator.ts`（525 行，远超 300 上限，加一行都会被基线拒绝）。注入点放在 `src/cli/commands/dispatch-dag-runners.ts` 的 `makeCliRunner`（114 行），它已经在拼 `spec.prompt + scratch 块`。准则从新增的项目级存储读取，经 S5 的 `selectCriteriaForDecision` 选出，再由新模块格式化成 prompt 块，并把 id 记进 DAG 信封。

**Spec:** `docs/superpowers/specs/2026-11-29-control-loop-vertical-slice-design.md` §6.2 S5、R2-6、R3-4、R4-1

## Global Constraints

- Human-NL-Choice-Only：用户不敲 CLI、不手写 JSON。
- 不新增顶层 verb。
- `src/` 文件上限 300 raw 行；**禁止修改 `dag-orchestrator.ts`**。
- 基线顺序：prettier → `git add` → 基线 → tier。
- 红规则：commit message 不得含任何 AI 署名 trailer。
- 未知不能写成零：没有准则时块为空字符串，不得输出"已应用 0 条"冒充"已检查"。

## Review Focus

1. **空准则集** → 格式化返回 `''`，prompt 里不出现空标题块。
2. **存疑准则**（`suspect`）必须带"勿直接套用"标记，且仍出现在块里（R3-2：隐藏等于丢反例记忆）。
3. **候选准则**（`candidate`）永不注入。
4. **最多 3 条**（R3-4）；顺序存疑优先、再按 id。
5. **路径安全**：`lane` / `id` 必须是单一安全路径段，`../../x` 被拒。
6. **信封字段是结构化的**：`appliedCriteria` 由系统写入，测试断言它出现在 DAG 信封里，而非从 prompt 文本推断。

---

### Task 1: 准则存储（项目级、按 lane 分目录）

**Files:** Create `src/services/control/criterion-store.ts`; Test `tests/unit/services/control/criterion-store.test.ts`

**Interfaces:**
- `function criterionDir(projectRoot: string, lane: string): string` — `<root>/.peaks/control/criteria/<lane>/`
- `function writeCriterion(projectRoot: string, lane: string, criterion: Criterion): void`
- `function readCriterion(projectRoot: string, lane: string, id: string): Criterion | null` — fail-closed, never throws
- `function listCriteria(projectRoot: string, lane: string): readonly Criterion[]` — sorted by id; empty when the dir is absent

Rules: reject an unsafe `lane`/`id` before touching the fs (read → `null`, write refuses). Corrupt files are skipped by `listCriteria`, never thrown. `writeCriterion` calls `validateCriterion` and refuses an invalid criterion.

Tests: round-trip; missing → `null`; corrupt → skipped by list; unsafe lane → `null` / refused; invalid criterion refused.

---

### Task 2: 准则块格式化 + 选择

**Files:** Create `src/services/control/criteria-injection.ts`; Test `tests/unit/services/control/criteria-injection.test.ts`

**Interfaces:**
- `function formatCriteriaInjection(criteria: readonly Criterion[]): string`
- `interface CriteriaInjectionResult { readonly block: string; readonly appliedIds: readonly string[] }`
- `function resolveCriteriaInjection(criteria: readonly Criterion[]): CriteriaInjectionResult`

Rules: empty input → `{ block: '', appliedIds: [] }`. Otherwise emit:

```
## Criteria in force (cite the id you relied on)

- c-1 [active] <statement>
- c-2 [suspect — do not apply directly] <statement>
```

Selection goes through `selectCriteriaForDecision` (S5) — do not re-implement ordering. `appliedIds` are the selected ids in order.

Tests: empty → empty block; suspect marked; candidate excluded; cap 3; `appliedIds` matches block order.

---

### Task 3: 注入到 `makeCliRunner` + 信封字段

**Files:** Modify `src/cli/commands/dispatch-dag-runners.ts` (114 lines); Modify `src/cli/commands/dispatch-dag-envelope.ts` (111 lines); Test `tests/unit/cli/dispatch-criteria-injection.test.ts`

**Interfaces:**
- `makeCliRunner` gains `criteria?: readonly Criterion[]` (default `[]`).
- `DagEmissions` gains `appliedCriteria: Record<string, readonly string[]>`.
- `dispatch-dag-envelope.ts` reports `appliedCriteria` per emitted slice.

Rules: the criteria block is appended to the prompt **after** `spec.prompt` and **before/after** the scratch block consistently — pick one order and pin it with a test. `appliedCriteria[spec.sliceId]` is set to `appliedIds` for every emitted slice. Empty criteria → no block, `appliedCriteria[sliceId] = []`.

Tests: prompt contains the block when criteria exist; prompt unchanged when none; envelope carries `appliedCriteria`; suspect criterion appears with the marker.

---

## 完成判据

- 有准则时 prompt 出现块，无准则时 prompt 与今天一致。
- 存疑准则带标记、候选不出现、最多 3 条。
- `appliedCriteria` 在信封里可断言。
- `dag-orchestrator.ts` 未被修改。
- `tsc --noEmit` 0 错误；`tests/unit/services/control/`、`tests/unit/cli/` 全绿。
