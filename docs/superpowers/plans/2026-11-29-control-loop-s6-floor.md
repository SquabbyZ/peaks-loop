# 控制闭环 S6 实现计划（能力地板最小基准：工具不变式探针）

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 用三个**确定性**探针把"工具对用户承诺的下限"钉住，并让基准本身可复现、可比较。

**Architecture:** 探针是纯函数调用的具名检查（不跑 LLM、不跑网络），运行结果是一个可序列化的报告；可复现性由两份报告的 id→passed 映射比较得出。CLI 只读，挂在 `peaks code control` 下。

**Spec:** `docs/superpowers/specs/2026-11-29-control-loop-vertical-slice-design.md` §6.2 S6、D3

## Global Constraints

- Human-NL-Choice-Only：用户不敲 CLI、不手写 JSON。
- 不新增顶层 verb；挂在 `peaks code control` 下。
- `src/` 文件上限 300 raw 行；`code-control-commands.ts` 已 231 行，只能加 1 import + 1 call。
- 基线顺序：prettier → `git add` → 基线 → tier。
- 红规则：commit message 不得含任何 AI 署名 trailer。
- 未知不能写成零：不足 3 个探针时判 `insufficient-evidence`，不得判 `pass`。

## Review Focus

1. **探针不足 3 个** → `insufficient-evidence`，不是 `pass`。
2. **单个探针抛错** → 记为该探针 `failed` 并附错误消息，基准继续跑完其余探针。
3. **可复现性比较**：两次运行的 id 集合不同 → 不可复现（返回 `false`），不得只看通过数。
4. **探针顺序**：报告按探针 id 升序，保证同一输入产出同一份报告。
5. **内置探针确实在验证真实规则**：每个探针必须调用真实模块（晋升门 / 回放 / 切片声明），不得复制一份判定逻辑。

---

### Task 1: 探针注册表 + 运行器 + 可复现性

**Files:** Create `src/services/control/floor-benchmark.ts`; Test `tests/unit/services/control/floor-benchmark.test.ts`

**Interfaces:**
- `interface FloorProbe { readonly id: string; readonly statement: string; readonly run: () => { readonly passed: boolean; readonly detail: string } }`
- `interface FloorProbeResult { readonly id: string; readonly statement: string; readonly passed: boolean; readonly detail: string }`
- `interface FloorReport { readonly total: number; readonly passed: number; readonly failed: number; readonly results: readonly FloorProbeResult[]; readonly verdict: 'pass' | 'fail' | 'insufficient-evidence' }`
- `const BUILT_IN_PROBES: readonly FloorProbe[]` — exactly three:
  - `promotion-rejects-duplicate-support` — `evaluatePromotion` with duplicate support must return `ok: false` containing `DUPLICATE_SUPPORT`.
  - `replay-reports-unmeasured-on-empty-facts` — `replayCriterion` with `facts: []` must return `measured: false`.
  - `slice-declaration-rejects-missing-discovery-point` — `validateSliceDeclaration` on an execution slice without a discovery point must return `ok: false`.
- `function runFloorBenchmark(probes: readonly FloorProbe[]): FloorReport`
- `function checkReproducible(a: FloorReport, b: FloorReport): boolean`

Rules: verdict `insufficient-evidence` when `probes.length < 3`; `fail` when any probe failed; else `pass`. Results sorted by id. A probe that throws becomes `passed: false` with the error message in `detail` and does not abort the run. `checkReproducible` compares the full id set and each id's `passed`.

Tests: 3-probe pass; 2-probe insufficient; one throwing probe → fail with detail; ordering; reproducibility mismatch on differing id sets.

---

### Task 2: `peaks code control floor run|compare`

**Files:** Create `src/cli/commands/code-control-floor-command.ts`; Modify `code-control-commands.ts` (1 import + 1 call); Test `tests/unit/cli/code-control-floor.test.ts`

**Interfaces:** `export function registerCodeControlFloorCommand(control: Command, io: ProgramIO): void`

CLI:

```
peaks code control floor run --project <path> [--json]
peaks code control floor compare --a <file> --b <file> [--json]
```

- `floor run` executes `BUILT_IN_PROBES` and prints the report; exit 0 only when verdict is `pass`; `insufficient-evidence` and `fail` exit non-zero.
- `floor compare` reads two report files, prints `reproducible: true|false` (and a JSON envelope); exit 0 only when reproducible.
- Failures use `this.error(..., { exitCode: 2 })`; never `process.exit`.

Tests: `floor run` resolves with a passing verdict; `compare` on identical reports → reproducible; `compare` on reports with different id sets → non-zero exit.

---

## 完成判据

- 三个内置探针调用真实模块并全部通过。
- 探针不足 3 个 → `insufficient-evidence`。
- 两份 id 集合不同的报告 → 不可复现。
- `tsc --noEmit` 0 错误；`tests/unit/services/control/`、`tests/unit/cli/` 全绿。
