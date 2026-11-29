# 控制闭环 S1+S2 实现计划（控制契约 · 决策链账本）

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让每条 lane 有一份可推导证据密度的控制契约，让每个切片在开工前必须声明"失败了在哪被发现"，并让每次派发留下可归因、可回放的决策链。

**Architecture:** 新增 `src/services/control/` 三个纯逻辑模块（契约类型与推导、切片声明校验、准则注册表），把契约作为可选块挂进既有 `ComplianceSpec`，把决策链字段作为**可选字段**加进既有 `DispatchRecord`，并在观测事件上补 `sliceRid` 让派发可归因。CLI 一律挂在既有 `peaks code` 组下，不新增顶层 verb。

**Tech Stack:** TypeScript (ESM), commander, vitest, zod（既有模式）。

**Spec:** `docs/superpowers/specs/2026-11-29-control-loop-vertical-slice-design.md`

## Global Constraints

- **Human-NL-Choice-Only**：用户不敲 CLI、不手写 JSON；CLI 由 LLM 调用。
- **不新增顶层 CLI verb**：全部挂在 `peaks code` / `peaks slice` 下。
- **RL-7**：禁止 count-only 证据；不得出现"经验条数"这类字段作为有效性证明。
- **记录预算**：每次派发新增字段 ≤ 2KB；派发墙钟开销 ≤ 5%。
- **存储作用域**：准则与控制契约按**项目**存储（`.peaks/control/**`），不得写入 `~/.peaks` 全局存储。
- **不改门禁语义**：不得修改 commit / worktree 门的行为。
- **红规则**：任何 commit message 不得含 `Co-Authored-By: Claude`、`Co-Authored-By: Anthropic` 或等价 AI 署名 trailer；SquabbyZ 是唯一作者。
- **测试口令**：`npx vitest run <file>`；unit include 为 `tests/unit/**/*.test.ts`。

## Review Focus

1. **未知 role 的派发**：`dispatch` 事件当前把未知 role 整个丢掉。归因不能跟着一起丢——rid 必须仍在。
2. **只有空白的发现点**：`--discovery-point "   "` 必须被拒绝，不能 trim 后当作未提供而放过。
3. **S1 之前的旧派发记录**：没有新字段的记录必须能被读出来，不得抛错。
4. **准则 bundle 缺失或损坏**：读不到必须是 `null`（fail-closed 的记录），不能让派发崩掉。
5. **跨 session 的派发**：观测归因不得把不同 session 的派发并进同一个切片。

---

### Task 1: 控制契约类型与证据密度推导

**Files:**
- Create: `src/services/control/control-contract-types.ts`
- Create: `src/services/control/evidence-density.ts`
- Test: `tests/unit/services/control/evidence-density.test.ts`

**Interfaces:**
- Consumes: 无。
- Produces:
  - `type ControlledQuantity = 'correctness' | 'information-gain'`
  - `type FailureCost = 'reversible' | 'needs-discovery' | 'irreversible'`
  - `type EvidenceDensity = 'post-hoc-sample' | 'pre-and-post' | 'pre-independent-full'`
  - `interface ControlContract { lane: string; controlledQuantity: ControlledQuantity; constraint: string; failureCost: FailureCost; evidenceDensity: EvidenceDensity; declaredAt: string; criteriaSetVersion: string }`
  - `function deriveEvidenceDensity(cost: FailureCost): EvidenceDensity`
  - `function deriveRetroThreshold(cost: FailureCost): { minEscapeSlices: number; minHumanInterventions: number }`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from 'vitest';
import { deriveEvidenceDensity, deriveRetroThreshold } from '~/src/services/control/evidence-density.js';

describe('deriveEvidenceDensity', () => {
  it('maps reversible to post-hoc sampling', () => {
    expect(deriveEvidenceDensity('reversible')).toBe('post-hoc-sample');
  });
  it('maps needs-discovery to pre and post', () => {
    expect(deriveEvidenceDensity('needs-discovery')).toBe('pre-and-post');
  });
  it('maps irreversible to pre-independent-full', () => {
    expect(deriveEvidenceDensity('irreversible')).toBe('pre-independent-full');
  });
});

describe('deriveRetroThreshold', () => {
  it('raises the bar as the cost drops', () => {
    expect(deriveRetroThreshold('reversible')).toEqual({ minEscapeSlices: 3, minHumanInterventions: 2 });
    expect(deriveRetroThreshold('needs-discovery')).toEqual({ minEscapeSlices: 2, minHumanInterventions: 1 });
    expect(deriveRetroThreshold('irreversible')).toEqual({ minEscapeSlices: 1, minHumanInterventions: 0 });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/unit/services/control/evidence-density.test.ts`
Expected: FAIL — cannot resolve `~/src/services/control/evidence-density.js`.

- [ ] **Step 3: Implement the types and the two lookup tables**

`control-contract-types.ts` holds the unions and the `ControlContract` interface exactly as in Interfaces. `evidence-density.ts` exports the two functions as **pure switch tables** (no LLM judgement, no defaults): an unhandled `FailureCost` must be a compile error, so use an exhaustive `switch` with a `default: { const _never: never = cost; return _never; }` guard.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/unit/services/control/evidence-density.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add src/services/control/control-contract-types.ts src/services/control/evidence-density.ts tests/unit/services/control/evidence-density.test.ts
git commit -m "feat(control): derive evidence density and retro threshold from failure cost"
```

---

### Task 2: 切片声明校验（执行型 / 探索型）

**Files:**
- Create: `src/services/control/slice-declaration.ts`
- Test: `tests/unit/services/control/slice-declaration.test.ts`

**Interfaces:**
- Consumes: 无。
- Produces:
  - `type SliceKind = 'execution' | 'exploration'`
  - `type SliceDeclaration = { rid: string; kind: 'execution'; discoveryPoint: string } | { rid: string; kind: 'exploration'; question: string; timeBoxMinutes: number }`
  - `type DeclarationError = 'MISSING_RID' | 'MISSING_KIND' | 'MISSING_DISCOVERY_POINT' | 'EMPTY_DISCOVERY_POINT' | 'MISSING_QUESTION' | 'EMPTY_QUESTION' | 'INVALID_TIME_BOX'`
  - `function validateSliceDeclaration(decl: unknown): { ok: true; value: SliceDeclaration } | { ok: false; errors: readonly DeclarationError[] }`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from 'vitest';
import { validateSliceDeclaration } from '~/src/services/control/slice-declaration.js';

describe('validateSliceDeclaration', () => {
  it('accepts an execution slice with a discovery point', () => {
    const result = validateSliceDeclaration({ rid: 'rid-1', kind: 'execution', discoveryPoint: 'gate:verify-pipeline' });
    expect(result.ok).toBe(true);
  });
  it('rejects an execution slice with no discovery point', () => {
    const result = validateSliceDeclaration({ rid: 'rid-1', kind: 'execution' });
    expect(result).toEqual({ ok: false, errors: ['MISSING_DISCOVERY_POINT'] });
  });
  it('rejects a whitespace-only discovery point', () => {
    const result = validateSliceDeclaration({ rid: 'rid-1', kind: 'execution', discoveryPoint: '   ' });
    expect(result).toEqual({ ok: false, errors: ['EMPTY_DISCOVERY_POINT'] });
  });
  it('rejects an exploration slice without a question', () => {
    const result = validateSliceDeclaration({ rid: 'rid-2', kind: 'exploration', timeBoxMinutes: 30 });
    expect(result).toEqual({ ok: false, errors: ['MISSING_QUESTION'] });
  });
  it('rejects a non-positive time box', () => {
    const result = validateSliceDeclaration({ rid: 'rid-2', kind: 'exploration', question: 'which layout?', timeBoxMinutes: 0 });
    expect(result).toEqual({ ok: false, errors: ['INVALID_TIME_BOX'] });
  });
  it('accepts a valid exploration slice', () => {
    const result = validateSliceDeclaration({ rid: 'rid-2', kind: 'exploration', question: 'which layout?', timeBoxMinutes: 30 });
    expect(result.ok).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/unit/services/control/slice-declaration.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `validateSliceDeclaration`**

Trim every string before the emptiness check; a trimmed-empty string yields the `EMPTY_*` error, a missing key yields the `MISSING_*` error (Review Focus #2). Collect **all** errors rather than returning the first. `timeBoxMinutes` must be a finite integer `> 0`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/unit/services/control/slice-declaration.test.ts`
Expected: PASS (6 tests).

- [ ] **Step 5: Commit**

```bash
git add src/services/control/slice-declaration.ts tests/unit/services/control/slice-declaration.test.ts
git commit -m "feat(control): validate execution and exploration slice declarations"
```

---

### Task 3: 准则注册表（项目级、可哈希、fail-closed）

**Files:**
- Create: `src/services/control/criteria-registry.ts`
- Test: `tests/unit/services/control/criteria-registry.test.ts`

**Interfaces:**
- Consumes: 无。
- Produces:
  - `interface CriterionRef { id: string; layer: 'method' | 'implementation'; status: 'active' | 'suspect' }`
  - `interface CriteriaBundle { version: string; lane: string; criteria: readonly CriterionRef[] }`
  - `function emptyCriteriaBundle(lane: string): CriteriaBundle`
  - `function hashCriteriaBundle(bundle: CriteriaBundle): string` — sha256 hex, first 16 chars
  - `function criteriaRegistryPath(projectRoot: string, lane: string): string` — `<projectRoot>/.peaks/control/criteria/<lane>.json`
  - `function readCriteriaBundle(projectRoot: string, lane: string): CriteriaBundle | null`
  - `function writeCriteriaBundle(projectRoot: string, lane: string, bundle: CriteriaBundle): void`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  emptyCriteriaBundle, hashCriteriaBundle, readCriteriaBundle, writeCriteriaBundle
} from '~/src/services/control/criteria-registry.js';

describe('criteria registry', () => {
  it('hashes deterministically regardless of key order', () => {
    const a = { version: '1', lane: 'peaks-code', criteria: [{ id: 'c1', layer: 'method' as const, status: 'active' as const }] };
    const b = { criteria: [{ status: 'active' as const, layer: 'method' as const, id: 'c1' }], lane: 'peaks-code', version: '1' };
    expect(hashCriteriaBundle(a)).toBe(hashCriteriaBundle(b));
    expect(hashCriteriaBundle(a)).toHaveLength(16);
  });
  it('returns null for a missing bundle', () => {
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));
    expect(readCriteriaBundle(root, 'peaks-code')).toBeNull();
  });
  it('returns null for a corrupt bundle', () => {
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));
    mkdirSync(join(root, '.peaks', 'control', 'criteria'), { recursive: true });
    writeFileSync(join(root, '.peaks', 'control', 'criteria', 'peaks-code.json'), '{not json');
    expect(readCriteriaBundle(root, 'peaks-code')).toBeNull();
  });
  it('round-trips a written bundle', () => {
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-'));
    const bundle = emptyCriteriaBundle('peaks-code');
    writeCriteriaBundle(root, 'peaks-code', bundle);
    expect(readCriteriaBundle(root, 'peaks-code')).toEqual(bundle);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/unit/services/control/criteria-registry.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement the registry**

Hash the bundle by serialising with **sorted keys** at every level (a small `stableStringify`), then `createHash('sha256')`, slice `[0, 16)`. `readCriteriaBundle` wraps parse + shape validation in `try/catch` and returns `null` on any failure (Review Focus #4). `writeCriteriaBundle` creates the directory recursively and writes pretty JSON.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/unit/services/control/criteria-registry.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add src/services/control/criteria-registry.ts tests/unit/services/control/criteria-registry.test.ts
git commit -m "feat(control): add project-scoped, hashable criteria registry"
```

---

### Task 4: 把控制契约挂进既有的 `ComplianceSpec`

**Files:**
- Modify: `src/services/observability/compliance-spec.ts`
- Modify: `src/services/observability/compliance-specs/peaks-rd.spec.ts`
- Test: `tests/unit/services/observability/compliance-control-block.test.ts`

**Interfaces:**
- Consumes: `deriveEvidenceDensity`, `FailureCost`, `ControlledQuantity`, `EvidenceDensity` from Task 1.
- Produces:
  - `interface ComplianceControlBlock { controlledQuantity: ControlledQuantity; failureCost: FailureCost; evidenceDensity: EvidenceDensity }`
  - `ComplianceSpec` gains `readonly control?: ComplianceControlBlock`
  - `function specEvidenceDensity(spec: ComplianceSpec): EvidenceDensity | null`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from 'vitest';
import { specEvidenceDensity } from '~/src/services/observability/compliance-spec.js';
import { PEAKS_RD_SPEC } from '~/src/services/observability/compliance-specs/peaks-rd.spec.js';

describe('specEvidenceDensity', () => {
  it('returns the declared density for a spec with a control block', () => {
    expect(specEvidenceDensity(PEAKS_RD_SPEC)).toBe('pre-and-post');
  });
  it('returns null for a spec without a control block', () => {
    expect(specEvidenceDensity({ id: 'x', source: 's', owner: 'o', steps: [] })).toBeNull();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/unit/services/observability/compliance-control-block.test.ts`
Expected: FAIL — `specEvidenceDensity` is not exported.

- [ ] **Step 3: Extend the spec type and add the peaks-rd control block**

Add the optional `control` field to `ComplianceSpec` (do **not** create a parallel lane registry). Add `specEvidenceDensity` returning `spec.control?.evidenceDensity ?? null`. In `PEAKS_RD_SPEC`, add:

```ts
control: {
  controlledQuantity: 'correctness',
  failureCost: 'needs-discovery',
  evidenceDensity: deriveEvidenceDensity('needs-discovery')
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/unit/services/observability/compliance-control-block.test.ts`
Expected: PASS (2 tests). Also run the existing `npx vitest run tests/unit/services/observability/` and expect no regressions.

- [ ] **Step 5: Commit**

```bash
git add src/services/observability/compliance-spec.ts src/services/observability/compliance-specs/peaks-rd.spec.ts tests/unit/services/observability/compliance-control-block.test.ts
git commit -m "feat(observability): attach a control block to compliance specs"
```

---

### Task 5: 派发记录携带决策链字段（向后兼容）

**Files:**
- Modify: `src/services/dispatch/dispatch-record-types.ts`
- Modify: `src/services/dispatch/dispatch-record-input-types.ts`
- Modify: `src/services/dispatch/dispatch-record-writer.ts`
- Test: `tests/unit/services/dispatch/dispatch-record-control-fields.test.ts`

**Interfaces:**
- Consumes: `CriteriaBundle` hash (Task 3) only as a **string**.
- Produces:
  - `DispatchRecord` gains four optional fields:
    `readonly sliceRid?: string; readonly criteriaSetHash?: string; readonly decisionReason?: string; readonly contextSnapshot?: { readonly ref: string; readonly hash: string };`
  - `WriteInitialDispatchInput` gains the same four optional fields.
  - `writeInitialDispatchRecord` persists them when present and omits them when absent.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeInitialDispatchRecord, readRecord } from '~/src/services/dispatch/dispatch-record-writer.js';

const toolCall = { name: 'Task', args: { prompt: 'x' } } as never;

describe('dispatch record control fields', () => {
  it('round-trips the four decision-chain fields', () => {
    const root = mkdtempSync(join(tmpdir(), 'peaks-dispatch-'));
    const { path } = writeInitialDispatchRecord({
      projectRoot: root, sessionId: '2026-11-29-session-test', requestId: 'rid-1',
      role: 'rd', prompt: 'p', toolCall, batchId: 'b1',
      sliceRid: 'rid-1', criteriaSetHash: 'abcdef0123456789',
      decisionReason: 'slice has schema change', contextSnapshot: { ref: 'ctx/1', hash: 'h1' }
    });
    const record = readRecord(path);
    expect(record.sliceRid).toBe('rid-1');
    expect(record.criteriaSetHash).toBe('abcdef0123456789');
    expect(record.decisionReason).toBe('slice has schema change');
    expect(record.contextSnapshot).toEqual({ ref: 'ctx/1', hash: 'h1' });
  });
  it('reads a legacy record without the fields', () => {
    const root = mkdtempSync(join(tmpdir(), 'peaks-dispatch-'));
    const { path } = writeInitialDispatchRecord({
      projectRoot: root, sessionId: '2026-11-29-session-test', requestId: 'rid-2',
      role: 'rd', prompt: 'p', toolCall, batchId: 'b1'
    });
    const record = readRecord(path);
    expect(record.sliceRid).toBeUndefined();
    expect(record.criteriaSetHash).toBeUndefined();
  });
  it('keeps the record under the 2KB budget', () => {
    const root = mkdtempSync(join(tmpdir(), 'peaks-dispatch-'));
    const { record } = writeInitialDispatchRecord({
      projectRoot: root, sessionId: '2026-11-29-session-test', requestId: 'rid-3',
      role: 'rd', prompt: 'p', toolCall, batchId: 'b1',
      sliceRid: 'rid-3', criteriaSetHash: 'abcdef0123456789',
      decisionReason: 'r'.repeat(400), contextSnapshot: { ref: 'ctx/3', hash: 'h3' }
    });
    const bytes = Buffer.byteLength(JSON.stringify({ sliceRid: record.sliceRid, criteriaSetHash: record.criteriaSetHash, decisionReason: record.decisionReason, contextSnapshot: record.contextSnapshot }));
    expect(bytes).toBeLessThanOrEqual(2048);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/unit/services/dispatch/dispatch-record-control-fields.test.ts`
Expected: FAIL — the writer does not persist the fields.

- [ ] **Step 3: Add the optional fields**

Add the four optional fields to `DispatchRecord` and `WriteInitialDispatchInput`, and persist each only when defined (`...(input.sliceRid !== undefined ? { sliceRid: input.sliceRid } : {})`). **Do not** bump the record `version` literal — the fields are additive and optional, so legacy records keep parsing (Review Focus #3).

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/unit/services/dispatch/dispatch-record-control-fields.test.ts`
Expected: PASS (3 tests). Then run the existing dispatch suite: `npx vitest run tests/unit/services/dispatch/` and expect no regressions.

- [ ] **Step 5: Commit**

```bash
git add src/services/dispatch/dispatch-record-types.ts src/services/dispatch/dispatch-record-input-types.ts src/services/dispatch/dispatch-record-writer.ts tests/unit/services/dispatch/dispatch-record-control-fields.test.ts
git commit -m "feat(dispatch): record slice, criteria hash, decision reason and snapshot pointer"
```

---

### Task 6: 让派发事件可归因到切片

**Files:**
- Modify: `src/cli/commands/dispatch-tool-call.ts`
- Modify: `src/services/observability/observability-service.ts`
- Modify: `src/services/observability/aggregation-helpers.ts`
- Test: `tests/unit/services/observability/dispatch-slice-attribution.test.ts`

**Interfaces:**
- Consumes: `emitObservabilityEvent` (existing).
- Produces:
  - `emitDispatchEvent` gains optional `rid?: string`; when present it sets the **top-level** `sliceRid`.
  - `dispatchRid(event: ObservabilityEvent): string | null` in `aggregation-helpers.ts` — for `category === 'dispatch'`, return the top-level `sliceRid` if present, otherwise fall back to `detail.requestId` (the field the real dispatch site writes today, and the only one legacy events carry), else `null`.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { emitDispatchEvent, readObservabilityEvents } from '~/src/services/observability/observability-service.js';
import { dispatchRid } from '~/src/services/observability/aggregation-helpers.js';

describe('dispatch attribution', () => {
  it('writes the rid as a top-level sliceRid', () => {
    const root = mkdtempSync(join(tmpdir(), 'peaks-obs-'));
    const res = emitDispatchEvent({ projectRoot: root, sessionId: '2026-11-29-session-test', role: 'rd', status: 'done', rid: 'rid-9' });
    expect(res.written).toBe(true);
    const [event] = readObservabilityEvents(root, '2026-11-29-session-test');
    expect(event.sliceRid).toBe('rid-9');
    expect(dispatchRid(event)).toBe('rid-9');
  });
  it('keeps the rid even when the role is unknown', () => {
    const event = {
      schemaVersion: 1,
      ts: '2026-11-29T00:00:00.000Z',
      sessionId: '2026-11-29-session-test',
      category: 'dispatch',
      detail: { requestId: 'rid-11', status: 'done' }
    } as never;
    expect(dispatchRid(event)).toBe('rid-11');
  });
  it('does not attribute events across sessions', () => {
    const root = mkdtempSync(join(tmpdir(), 'peaks-obs-'));
    emitDispatchEvent({ projectRoot: root, sessionId: '2026-11-29-session-a', role: 'rd', status: 'done', rid: 'rid-a' });
    emitDispatchEvent({ projectRoot: root, sessionId: '2026-11-29-session-b', role: 'rd', status: 'done', rid: 'rid-b' });
    const a = readObservabilityEvents(root, '2026-11-29-session-a');
    const b = readObservabilityEvents(root, '2026-11-29-session-b');
    expect(a.map(dispatchRid)).toEqual(['rid-a']);
    expect(b.map(dispatchRid)).toEqual(['rid-b']);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/unit/services/observability/dispatch-slice-attribution.test.ts`
Expected: FAIL — `emitDispatchEvent` ignores `rid`; `dispatchRid` is not exported.

- [ ] **Step 3: Add the rid and the helper**

In `emitDispatchEvent`, add `...(opts.rid !== undefined ? { sliceRid: opts.rid } : {})` to the emitted event (top-level, not inside `detail`). Do the same in the private `emitDispatchObservability` helper in `dispatch-tool-call.ts`, which currently only writes `detail.requestId` — **keep** `detail.requestId` for compatibility and add the top-level `sliceRid`. Add `dispatchRid` to `aggregation-helpers.ts`. Do **not** change `rollupSlices`; it must keep grouping only `slice-transition` events.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/unit/services/observability/dispatch-slice-attribution.test.ts`
Expected: PASS (3 tests). Then run `npx vitest run tests/unit/services/observability/` and expect no regressions.

- [ ] **Step 5: Commit**

```bash
git add src/cli/commands/dispatch-tool-call.ts src/services/observability/observability-service.ts src/services/observability/aggregation-helpers.ts tests/unit/services/observability/dispatch-slice-attribution.test.ts
git commit -m "feat(observability): attribute dispatch events to a slice rid"
```

---

### Task 7: `peaks code control` 命令组

**Files:**
- Create: `src/services/control/contract-store.ts`
- Create: `src/cli/commands/code-control-commands.ts`
- Modify: `src/cli/commands/code-commands.ts`
- Test: `tests/unit/cli/code-control.test.ts`

**Interfaces:**
- Consumes: `validateSliceDeclaration` (Task 2), `readCriteriaBundle`/`writeCriteriaBundle`/`emptyCriteriaBundle`/`hashCriteriaBundle` (Task 3), `deriveEvidenceDensity` (Task 1).
- Produces:
  - `contractStorePath(projectRoot: string, lane: string): string` — `<projectRoot>/.peaks/control/contracts/<lane>.json`
  - `readControlContract(projectRoot: string, lane: string): ControlContract | null`
  - `writeControlContract(projectRoot: string, lane: string, contract: ControlContract): void`
  - `registerCodeControlCommands(code: Command, io: ProgramIO): void`
  - Subcommands:
    - `peaks code control contract set --lane <lane> --quantity <correctness|information-gain> --constraint <text> --cost <reversible|needs-discovery|irreversible> --project <path>`
    - `peaks code control contract show --lane <lane> --project <path> [--json]`
    - `peaks code control slice declare --rid <rid> --kind <execution|exploration> [--discovery-point <text>] [--question <text>] [--time-box <minutes>] --project <path> [--json]`
  - All three emit the standard error envelope on failure and exit non-zero; `slice declare` exits 2 with `code: 'INVALID_SLICE_DECLARATION'` when validation fails.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { registerCodeControlCommands } from '~/src/cli/commands/code-control-commands.js';

function makeProgram() {
  const program = new Command();
  const code = program.command('code', { hidden: true });
  registerCodeControlCommands(code, {} as never);
  return program;
}

describe('peaks code control', () => {
  it('rejects an execution slice with no discovery point', async () => {
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-cli-'));
    const program = makeProgram();
    program.exitOverride();
    await expect(
      program.parseAsync(['node', 'peaks', 'code', 'control', 'slice', 'declare', '--rid', 'rid-1', '--kind', 'execution', '--project', root])
    ).rejects.toMatchObject({ exitCode: 2 });
  });
  it('rejects a whitespace-only discovery point', async () => {
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-cli-'));
    const program = makeProgram();
    program.exitOverride();
    await expect(
      program.parseAsync(['node', 'peaks', 'code', 'control', 'slice', 'declare', '--rid', 'rid-1', '--kind', 'execution', '--discovery-point', '   ', '--project', root])
    ).rejects.toMatchObject({ exitCode: 2 });
  });
  it('round-trips a contract', async () => {
    const root = mkdtempSync(join(tmpdir(), 'peaks-control-cli-'));
    const program = makeProgram();
    program.exitOverride();
    await program.parseAsync(['node', 'peaks', 'code', 'control', 'contract', 'set', '--lane', 'peaks-code', '--quantity', 'correctness', '--constraint', 'single slice', '--cost', 'needs-discovery', '--project', root]);
    await expect(
      program.parseAsync(['node', 'peaks', 'code', 'control', 'contract', 'show', '--lane', 'peaks-code', '--project', root, '--json'])
    ).resolves.toBe(program);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/unit/cli/code-control.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement the command group and register it**

Create `registerCodeControlCommands` with a `control` subcommand parent. Validate enum options with `InvalidArgumentError` so bad values exit non-zero.

- `contract set`: read the lane's criteria bundle (`readCriteriaBundle(...) ?? emptyCriteriaBundle(lane)`), compute `criteriaSetVersion = hashCriteriaBundle(bundle)`, build a `ControlContract` with `evidenceDensity = deriveEvidenceDensity(failureCost)` and `declaredAt = new Date().toISOString()`, then `writeControlContract(...)`.
- `contract show`: `readControlContract(...)`; missing → error `code: 'CONTROL_CONTRACT_MISSING'`; otherwise print JSON.
- `slice declare`: `validateSliceDeclaration(...)`; invalid → error `code: 'INVALID_SLICE_DECLARATION'`; valid → write `.peaks/control/slices/<rid>.json`.

**Failure mechanism:** signal failure by calling the subcommand's `this.error(message, { exitCode: 2 })` (or `throw new CommanderError(2, 'INVALID_SLICE_DECLARATION', message)`), never `process.exit(...)` directly — `exitOverride()` only intercepts commander's own exit path, so a direct `process.exit` would terminate the test process. Register it in `code-commands.ts` **after** `registerCodeRunCommand`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/unit/cli/code-control.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add src/cli/commands/code-control-commands.ts src/cli/commands/code-commands.ts tests/unit/cli/code-control.test.ts
git commit -m "feat(cli): add code control contract and slice declaration commands"
```

---

### Task 8: 端到端串联（声明 → 派发记录 → 观测归因）

**Files:**
- Test: `tests/unit/control/e2e-decision-chain.test.ts`
- (No production files — this task proves Tasks 1–7 connect.)

**Interfaces:**
- Consumes: all of Tasks 1–7 through their public exports.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateSliceDeclaration } from '~/src/services/control/slice-declaration.js';
import { emptyCriteriaBundle, hashCriteriaBundle } from '~/src/services/control/criteria-registry.js';
import { writeInitialDispatchRecord } from '~/src/services/dispatch/dispatch-record-writer.js';
import { emitDispatchEvent, readObservabilityEvents } from '~/src/services/observability/observability-service.js';
import { dispatchRid } from '~/src/services/observability/aggregation-helpers.js';

const toolCall = { name: 'Task', args: { prompt: 'x' } } as never;

describe('decision chain end to end', () => {
  it('declares a slice, records a dispatch and attributes it', () => {
    const root = mkdtempSync(join(tmpdir(), 'peaks-e2e-'));
    const sessionId = '2026-11-29-session-e2e';
    const declaration = validateSliceDeclaration({ rid: 'rid-1', kind: 'execution', discoveryPoint: 'gate:verify-pipeline' });
    expect(declaration.ok).toBe(true);

    const bundle = emptyCriteriaBundle('peaks-code');
    writeInitialDispatchRecord({
      projectRoot: root, sessionId, requestId: 'rid-1', role: 'rd', prompt: 'p', toolCall, batchId: 'b1',
      sliceRid: 'rid-1', criteriaSetHash: hashCriteriaBundle(bundle), decisionReason: 'execution slice'
    });
    emitDispatchEvent({ projectRoot: root, sessionId, role: 'rd', status: 'done', rid: 'rid-1' });

    const events = readObservabilityEvents(root, sessionId);
    expect(events.map(dispatchRid)).toEqual(['rid-1']);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/unit/control/e2e-decision-chain.test.ts`
Expected: FAIL — path/assertion mismatch until the wiring lands.

- [ ] **Step 3: Run test to verify it passes**

Run: `npx vitest run tests/unit/control/e2e-decision-chain.test.ts`
Expected: PASS. If it fails, the mismatch is real — fix the production code, never the assertion.

- [ ] **Step 4: Run the full unit suite**

Run: `npx vitest run tests/unit/`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add tests/unit/control/e2e-decision-chain.test.ts
git commit -m "test(control): prove the S1+S2 decision chain end to end"
```

---

## 完成判据（对应 spec §6.2）

- **S1**：执行型切片缺发现点 → CLI 拒绝；探索型缺问题声明 → 拒绝；两种正例通过。
- **S2**：一次派发能回溯到 slice、准则集哈希、决策理由与快照指针；观测事件带顶层 `sliceRid`。
- **总预算**：Task 5 的第三个测试把新增字段钉在 2KB 以内。
- **无回归**：Task 4 / 5 / 6 各自跑一遍所在目录的既有测试；Task 8 跑全量 `tests/unit/`。
