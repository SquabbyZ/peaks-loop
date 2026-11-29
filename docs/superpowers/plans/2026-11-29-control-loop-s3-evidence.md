# 控制闭环 S3 实现计划（证据回挂 · 逃逸长度）

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把门禁结论与派发记录按 rid 拼成一张只读的证据视图，并从中算出"缺陷从引入到被发现"的逃逸长度。

**Architecture:** 不做写回。派发记录是带生命周期管理的不可变事实，回写会破坏它；证据是**从事实派生出的只读视图**（`dispatch` 记录 + `gate` 观测事件按 `sliceRid` 连接）。三个纯函数模块加一个只读 CLI 面，全部挂在既有 `peaks code control` 下。

**Tech Stack:** TypeScript (ESM), commander, vitest。

**Spec:** `docs/superpowers/specs/2026-11-29-control-loop-vertical-slice-design.md` §6.2 S3

## Global Constraints

- **Human-NL-Choice-Only**：用户不敲 CLI、不手写 JSON。
- **不新增顶层 CLI verb**；挂在 `peaks code control` 下。
- **不改门禁语义**；S3 只读，不阻断任何流程。
- **`src/` 文件上限 300 raw 行**（`split('\n').length`）；超限不许增长，抽文件解决。
- **基线顺序**：先 `git add`，再 `node .husky/peaks-gate-baseline.mjs`，再跑 tier。
- **红规则**：commit message 不得含任何 AI 署名 trailer。
- **测试口令**：`pnpm exec vitest run <file>`；tier =
  `tests/unit/standards tests/unit/lint tests/unit/publish-tag-strict.test.ts tests/unit/spawn-windows-hide-guard.test.ts tests/unit/vitest-concurrency-guard.test.ts`。

## Review Focus

1. **有派发、无门禁**：证据行必须存在且失败字段为 `null`，且**不产生**逃逸行。
2. **有门禁、无派发**：不得产生"测得"的逃逸行（`measured` 必须为 `false` / 无行），否则是假阳性。
3. **损坏的派发记录**：跳过该记录，不崩、不把它算成 0 次派发。
4. **跨 session**：两个 session 的 rid 相同也不得互并。
5. **非 pass/fail 的门禁结论**（如 `not-run`）：既不记 pass 也不记 fail，不能被当成失败。

---

### Task 1: 证据模型与派生

**Files:**
- Create: `src/services/control/evidence-model.ts`
- Test: `tests/unit/services/control/evidence-model.test.ts`

**Interfaces:**
- Consumes: 无（纯函数）。
- Produces:
  - `interface DispatchFact { readonly sliceRid: string; readonly createdAt: string; readonly totalTokens: number }`
  - `interface GateFact { readonly sliceRid: string; readonly at: string; readonly outcome: string; readonly gateId: string }`
  - `interface RidEvidence { readonly rid: string; readonly dispatchCount: number; readonly firstDispatchAt: string | null; readonly lastDispatchAt: string | null; readonly gatePass: number; readonly gateFail: number; readonly firstFailureAt: string | null; readonly firstFailureGateId: string | null; readonly tokensBeforeFailure: number | null }`
  - `function deriveRidEvidence(dispatches: readonly DispatchFact[], gates: readonly GateFact[]): readonly RidEvidence[]`

- [ ] **Step 1: Write the failing test**

```ts
it('builds one row per rid and counts only pass and fail', () => {
  const rows = deriveRidEvidence(
    [{ sliceRid: 'rid-1', createdAt: '2026-11-29T00:00:00.000Z', totalTokens: 10 },
     { sliceRid: 'rid-1', createdAt: '2026-11-29T00:10:00.000Z', totalTokens: 20 }],
    [{ sliceRid: 'rid-1', at: '2026-11-29T00:05:00.000Z', outcome: 'pass', gateId: 'g1' },
     { sliceRid: 'rid-1', at: '2026-11-29T00:20:00.000Z', outcome: 'fail', gateId: 'g2' },
     { sliceRid: 'rid-1', at: '2026-11-29T00:21:00.000Z', outcome: 'not-run', gateId: 'g3' }]
  );
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ rid: 'rid-1', dispatchCount: 2, gatePass: 1, gateFail: 1,
    firstFailureAt: '2026-11-29T00:20:00.000Z', firstFailureGateId: 'g2', tokensBeforeFailure: 30 });
});
it('keeps a dispatch-only rid with null failure fields', () => {
  const rows = deriveRidEvidence([{ sliceRid: 'rid-2', createdAt: '2026-11-29T00:00:00.000Z', totalTokens: 5 }], []);
  expect(rows[0]).toMatchObject({ rid: 'rid-2', dispatchCount: 1, gatePass: 0, gateFail: 0, firstFailureAt: null });
});
it('sorts rows by rid deterministically', () => {
  const rows = deriveRidEvidence([], [
    { sliceRid: 'rid-b', at: '2026-11-29T00:00:00.000Z', outcome: 'pass', gateId: 'g' },
    { sliceRid: 'rid-a', at: '2026-11-29T00:00:00.000Z', outcome: 'pass', gateId: 'g' }]);
  expect(rows.map((r) => r.rid)).toEqual(['rid-a', 'rid-b']);
});
```

- [ ] **Step 2: Run test to verify it fails** — module not found.
- [ ] **Step 3: Implement `deriveRidEvidence`**

Group both inputs by exact `sliceRid`. `gatePass` counts `outcome === 'pass'`; `gateFail` counts `outcome === 'fail'`; anything else is neither (Review Focus #5). `firstFailureAt` is the earliest failing gate's `at`; `tokensBeforeFailure` sums dispatch tokens with `createdAt <= firstFailureAt` (Review Focus #1 leaves it `null` when there is no failure). Rows sorted by `rid`.

- [ ] **Step 4: Run test to verify it passes** — 3 passing.
- [ ] **Step 5: Commit** — `feat(control): derive per-rid evidence from dispatch and gate facts`

---

### Task 2: 逃逸长度

**Files:**
- Create: `src/services/control/escape-length.ts`
- Test: `tests/unit/services/control/escape-length.test.ts`

**Interfaces:**
- Consumes: `RidEvidence`, `GateFact` (Task 1).
- Produces:
  - `interface EscapeLength { readonly rid: string; readonly introduction: 'rid-first-dispatch'; readonly observationsBeforeFailure: number; readonly wallClockMs: number | null; readonly tokensBeforeFailure: number | null; readonly firstFailureGateId: string }`
  - `function computeEscapeLength(evidence: readonly RidEvidence[], gates: readonly GateFact[]): readonly EscapeLength[]`

- [ ] **Step 1: Write the failing test**

```ts
it('measures how many observations were bought before the first failure', () => {
  const rows = computeEscapeLength(
    [{ rid: 'rid-1', dispatchCount: 2, firstDispatchAt: '2026-11-29T00:00:00.000Z', lastDispatchAt: '2026-11-29T00:10:00.000Z',
       gatePass: 2, gateFail: 1, firstFailureAt: '2026-11-29T00:20:00.000Z', firstFailureGateId: 'g2', tokensBeforeFailure: 30 }],
    [{ sliceRid: 'rid-1', at: '2026-11-29T00:05:00.000Z', outcome: 'pass', gateId: 'g1' },
     { sliceRid: 'rid-1', at: '2026-11-29T00:15:00.000Z', outcome: 'pass', gateId: 'g1b' },
     { sliceRid: 'rid-1', at: '2026-11-29T00:20:00.000Z', outcome: 'fail', gateId: 'g2' }]
  );
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ rid: 'rid-1', introduction: 'rid-first-dispatch',
    observationsBeforeFailure: 2, wallClockMs: 1_200_000, tokensBeforeFailure: 30, firstFailureGateId: 'g2' });
});
it('emits no row when there was no failure', () => {
  expect(computeEscapeLength(
    [{ rid: 'rid-2', dispatchCount: 1, firstDispatchAt: '2026-11-29T00:00:00.000Z', lastDispatchAt: '2026-11-29T00:00:00.000Z',
       gatePass: 3, gateFail: 0, firstFailureAt: null, firstFailureGateId: null, tokensBeforeFailure: null }], [])).toEqual([]);
});
it('does not claim a measurement when the dispatch start is unknown', () => {
  const rows = computeEscapeLength(
    [{ rid: 'rid-3', dispatchCount: 0, firstDispatchAt: null, lastDispatchAt: null,
       gatePass: 0, gateFail: 1, firstFailureAt: '2026-11-29T00:20:00.000Z', firstFailureGateId: 'g9', tokensBeforeFailure: null }],
    [{ sliceRid: 'rid-3', at: '2026-11-29T00:20:00.000Z', outcome: 'fail', gateId: 'g9' }]);
  expect(rows).toEqual([]);
});
```

- [ ] **Step 2: Run test to verify it fails.**
- [ ] **Step 3: Implement `computeEscapeLength`**

Only rids with both `firstDispatchAt` and `firstFailureAt` produce a row (Review Focus #2). `observationsBeforeFailure` = count of gate facts for that rid with `at < firstFailureAt`. `wallClockMs` = `Date.parse(firstFailureAt) - Date.parse(firstDispatchAt)`. `introduction` is the literal `'rid-first-dispatch'` — artifact-level provenance does not exist yet, and the field says so rather than pretending.

- [ ] **Step 4: Run test to verify it passes** — 3 passing.
- [ ] **Step 5: Commit** — `feat(control): compute escape length from first dispatch to first gate failure`

---

### Task 3: 只读查询面 `peaks code control evidence`

**Files:**
- Create: `src/services/control/evidence-reader.ts`
- Modify: `src/cli/commands/code-control-commands.ts`
- Test: `tests/unit/cli/code-control-evidence.test.ts`

**Interfaces:**
- Consumes: `deriveRidEvidence` (Task 1), `computeEscapeLength` (Task 2), `readObservabilityEvents`, `readRecord` + the active dispatch index.
- Produces:
  - `interface ControlEvidenceReport { readonly rid: string | null; readonly rows: readonly RidEvidence[]; readonly escapes: readonly EscapeLength[] }`
  - `function readControlEvidence(input: { projectRoot: string; sessionId: string; rid?: string }): ControlEvidenceReport`
  - CLI: `peaks code control evidence --project <path> [--rid <rid>] [--session-id <sid>] [--json]`

- [ ] **Step 1: Write the failing test**

```ts
it('reports a rid with dispatches and no gates without inventing an escape', () => {
  // fixture: one dispatch record for rid-7, zero gate events
  const report = readControlEvidence({ projectRoot, sessionId, rid: 'rid-7' });
  expect(report.rows.map((r) => r.rid)).toEqual(['rid-7']);
  expect(report.escapes).toEqual([]);
});
it('does not join events from another session', () => {
  // same rid in two sessions, different gate outcomes
  const a = readControlEvidence({ projectRoot, sessionId: '2026-11-29-session-a', rid: 'rid-7' });
  const b = readControlEvidence({ projectRoot, sessionId: '2026-11-29-session-b', rid: 'rid-7' });
  expect(a.rows[0]?.gateFail).toBe(0);
  expect(b.rows[0]?.gateFail).toBe(1);
});
it('skips a corrupt dispatch record instead of crashing', () => {
  const report = readControlEvidence({ projectRoot, sessionId, rid: 'rid-8' });
  expect(report.rows.some((r) => r.rid === 'rid-8')).toBe(true);
  expect(report.rows.every((r) => r.dispatchCount >= 0)).toBe(true);
});
```

- [ ] **Step 2: Run test to verify it fails.**
- [ ] **Step 3: Implement the reader and the command**

`evidence-reader.ts` reads the active dispatch index for the session, parses each record via `readRecord`, maps to `DispatchFact` using the record's `sliceRid ?? requestId` and `tokenUsage?.promptTokens + completionTokens` (0 when null), and reads `gate` events via `readObservabilityEvents`. A record that fails to parse is skipped (Review Focus #3). The report filters to `rid` when provided. The CLI prints JSON with `--json`, otherwise one line per rid with `dispatch= gate=pass/fail escape=`.

- [ ] **Step 4: Run test to verify it passes** — 3 passing; also `pnpm exec vitest run tests/unit/cli/` green (Review Focus #5's sibling paths).
- [ ] **Step 5: `git add` → baseline → tier → tsc → commit** — `feat(cli): add read-only control evidence query`

---

## 完成判据（对应 spec §6.2 S3）

- 一次"错误引入 → 被门禁抓到"的夹具算出非空逃逸长度。
- 没有失败的 rid **不产生**逃逸行（无假阳性）。
- 证据行能指回该 rid 的派发次数与 token，且跨 session 不互并。
- `tsc --noEmit` 0 错误；`tests/unit/control/`、`tests/unit/services/control/`、`tests/unit/cli/` 全绿。
