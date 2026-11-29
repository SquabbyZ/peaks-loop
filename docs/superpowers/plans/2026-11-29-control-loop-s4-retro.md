# 控制闭环 S4 实现计划（复盘票据 · 机理与归因）

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让一次失败必须带着"机理"才能进入归因与准则通道；机理不清时**禁止立准则**；失败代价的下调必须有证据。

**Architecture:** 票据是结构化工件（不是自由散文），存储按项目作用域；校验是纯函数，拒绝非法组合而不是"尽力理解"；CLI 挂在既有 `peaks code control` 下，新增独立文件避免主命令文件超过 300 行。

**Tech Stack:** TypeScript (ESM), commander, vitest。

**Spec:** `docs/superpowers/specs/2026-11-29-control-loop-vertical-slice-design.md` §6.2 S4、D14/D15/D16、R4-3/R4-4

## Global Constraints

- **Human-NL-Choice-Only**：用户不敲 CLI、不手写 JSON；CLI 由 LLM 调用。
- **不新增顶层 verb**；挂在 `peaks code control` 下。
- **`src/` 文件上限 300 raw 行**；`code-control-commands.ts` 已 229 行，只能加 1 行注册。
- **基线顺序**：prettier → `git add` → 基线 → tier。
- **红规则**：commit message 不得含任何 AI 署名 trailer。
- **未知不能写成零**：字段缺失用 `null`，不得用 `0`/`''` 冒充"已测量"。

## Review Focus

1. **空机理**：`mechanism: '   '` 必须被拒绝，不能 trim 后放行。
2. **机理不清 + 想立准则**：`clarity !== 'clear'` 且 `promotesCriterion: true` 必须拒绝。
3. **无证据下调代价**：必须拒绝；上调则不需要理由。
4. **未解归因的合法性**：`layer: 'unresolved'` 只允许出现在 `clarity !== 'clear'` 的票据上。
5. **签署缺原文**：`verbatimChoice` 为空必须拒绝——签署必须能对上用户当时的选择。

---

### Task 1: 票据 schema 与校验

**Files:**
- Create: `src/services/control/retro-ticket.ts`
- Test: `tests/unit/services/control/retro-ticket.test.ts`

**Interfaces:**
- Produces:
  - `type MechanismClarity = 'clear' | 'reproducible-unclear' | 'not-reproducible'`
  - `type AttributionLayer = 'criterion' | 'execution' | 'design' | 'unresolved'`
  - `interface HumanSignature { readonly decidedBy: string; readonly decidedAt: string; readonly verbatimChoice: string }`
  - `interface RetroTicket { readonly rid: string; readonly observedAt: string; readonly mechanism: string; readonly clarity: MechanismClarity; readonly layer: AttributionLayer; readonly evidenceRefs: readonly string[]; readonly proposal: string; readonly signature: HumanSignature; readonly promotesCriterion: boolean }`
  - `type TicketError = 'MISSING_RID' | 'EMPTY_MECHANISM' | 'CRITERION_FORBIDDEN' | 'UNRESOLVED_LAYER_REQUIRES_UNCLEAR_MECHANISM' | 'MISSING_SIGNATURE' | 'EMPTY_VERBATIM_CHOICE'`
  - `function validateRetroTicket(input: unknown): { ok: true; value: RetroTicket } | { ok: false; errors: readonly TicketError[] }`

- [ ] **Step 1: Write the failing test** — cover all six Review Focus paths plus one valid ticket.
- [ ] **Step 2: Run to confirm failure.**
- [ ] **Step 3: Implement** — trim before emptiness; collect all errors; `clarity !== 'clear' && promotesCriterion` → `CRITERION_FORBIDDEN`; `layer === 'unresolved' && clarity === 'clear'` → `UNRESOLVED_LAYER_REQUIRES_UNCLEAR_MECHANISM`.
- [ ] **Step 4: Run to green.**
- [ ] **Step 5: Commit** — `feat(control): validate retrospective tickets and refuse criteria on unclear mechanisms`

---

### Task 2: 票据存储 + 失败代价覆盖护栏

**Files:**
- Create: `src/services/control/retro-store.ts`
- Test: `tests/unit/services/control/retro-store.test.ts`

**Interfaces:**
- Consumes: `RetroTicket`; `FailureCost` from `control-contract-types.js`.
- Produces:
  - `function retroTicketPath(projectRoot: string, rid: string): string` — `<root>/.peaks/control/retro/<rid>.json`
  - `function writeRetroTicket(projectRoot: string, ticket: RetroTicket): void`
  - `function readRetroTicket(projectRoot: string, rid: string): RetroTicket | null`
  - `interface CostOverride { readonly from: FailureCost; readonly to: FailureCost; readonly evidence: string }`
  - `function checkCostOverride(input: CostOverride): { readonly ok: boolean; readonly reason?: 'DOWNGRADE_NEEDS_EVIDENCE' | 'UNKNOWN_COST' }`

- [ ] **Step 1: Write the failing test** — round-trip; missing file `null`; corrupt file `null`; upgrade with empty evidence `ok: true`; downgrade with empty evidence `ok: false, reason: 'DOWNGRADE_NEEDS_EVIDENCE'`.
- [ ] **Step 2: Run to confirm failure.**
- [ ] **Step 3: Implement** — cost order `reversible < needs-discovery < irreversible`; lowering = moving toward `reversible`.
- [ ] **Step 4: Run to green.**
- [ ] **Step 5: Commit** — `feat(control): store retro tickets and guard failure-cost downgrades`

---

### Task 3: `peaks code control retro open|show`

**Files:**
- Create: `src/cli/commands/code-control-retro-command.ts`
- Modify: `src/cli/commands/code-control-commands.ts` — one import + one call
- Test: `tests/unit/cli/code-control-retro.test.ts`

**Interfaces:**
- Produces: `registerCodeControlRetroCommand(control: Command, io: ProgramIO): void`

CLI:

```
peaks code control retro open --ticket-file <path> --project <path> [--json]
peaks code control retro show --rid <rid> --project <path> [--json]
```

- [ ] **Step 1: Write the failing test** — invalid ticket file → exit 2 with `INVALID_RETRO_TICKET`; valid ticket file → written, then `show` resolves.
- [ ] **Step 2: Run to confirm failure.**
- [ ] **Step 3: Implement** — read the file, `validateRetroTicket`, write on success; failure via `this.error(..., { exitCode: 2 })`, never `process.exit`.
- [ ] **Step 4: Run to green** + `tests/unit/cli/` + `tests/unit/services/control/`.
- [ ] **Step 5: prettier → git add → baseline → tier → tsc → commit** — `feat(cli): add retro ticket open and show commands`

---

## 完成判据（对应 spec §6.2 S4）

- 缺机理的票据在**校验入口**即被拒绝，不等到晋升。
- 机理不清的票据**无法**标记 `promotesCriterion`。
- 无证据的代价下调被拒绝；上调不需要理由。
- `tsc --noEmit` 0 错误；`tests/unit/services/control/`、`tests/unit/cli/` 全绿。
