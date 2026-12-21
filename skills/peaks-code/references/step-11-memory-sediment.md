# Peaks-Loop Step 11 — Memory sediment (substep details)

Companion to `SKILL.md` §"Peaks-Loop Step 11". This file holds the substep-by-substep bash + flow + sediment history; the SKILL.md only carries the hard-rule one-liner and the link.

## Blocking rule

Code MUST NOT declare a workflow complete until Step 11 has produced ≥ 1 file in `.peaks/memory/` OR the user has explicitly approved a no-sediment outcome via AskUserQuestion. Applies to **all modes** including `assisted` and `strict`.

## Single authority (2026-09-09)

**Inside a peaks-code workflow, sedimenting memory writes to `.peaks/memory/`. The IDE-side memory dir is a session note, not the authority.**

- `.peaks/memory/` is peaks-owned and authoritative. Every sediment action ends there.
- Claude Code's per-project memory dir (`~/.claude/projects/<project-hash>/memory/*.md`) is the IDE's own scratch memory. It is **read-only** for peaks — never write there (same rule as `~/.claude/agents/`).
- If a session note was written to the IDE-side dir instead of `.peaks/memory/`, pull it in with `peaks memory ingest --apply` (LLM-run; read-only on the IDE side, normalizes frontmatter to `metadata.type`, idempotent by filename stem). Conflicts leave both copies in place — resolve by hand.
- Never let a memory exist only in the IDE-side dir when the workflow claims the memory was sedimented.

## Memory lifecycle — evidence, layering, and pruning

- **Keep hard rules out of soft memory.** Operational constraints ("ask before deleting",
  "never skip the gate") belong in `AGENTS.md` / `CLAUDE.md` and a memory note pinned in
  `MEMORY.md` (tier A/B) — not in a soft observation that rotation may archive.
- **Record the evidence level with the observation.** An observation that merges several
  memories carries its source references and evidence count; a new observation strengthens,
  weakens, or supplements an existing one instead of silently overwriting it. Keep the
  evolution (for example "moved from MySQL to Postgres") rather than deleting the old fact.
- **Keep the layers distinct.** Project/world facts, past experiences ("last time X fixed
  Y"), and derived observations are different kinds; a precomputed answer or index belongs
  in `.peaks/PROJECT.md` / `MEMORY.md`, not mixed into an experience note.
- **Prune by utility, not only age.** Rotation archives unreferenced tier-C notes after the
  retention window. A note that is frequently re-read but rarely changes a decision is a
  review/retirement candidate instead of staying forever; a recurring failure is better
  promoted into a rule or a skill-evolution case.
- **Cross-project reuse is not free.** A lesson from one project or skill is a hypothesis
  for another until a replay or holdout check accepts it.

## Memory types, read/write path and forgetting

Use the four memory kinds deliberately; they have different write and retention rules:

| Kind | Holds | Typical store |
|---|---|---|
| Working | system prompt, recent turns, tool results, injected memory | context window (not durable) |
| Episodic | logs, trajectories, summaries of what happened | event log / summary note |
| Semantic | facts, entities, relations with `valid_from`/`valid_to` | graph/relational + embeddings |
| Procedural | rules, skills, tools, `CLAUDE.md`/`AGENTS.md` | repo files / skill references |

- **Write path**: raw input → extract (subject/predicate/object, source, time,
  importance) → resolve (deduplicate/disambiguate) → merge (overwrite, append or
  supersede by time) → persist atomically with consolidation and forgetting. Keep the
  old fact's validity window instead of silently erasing history.
- **Read path**: route the query by type (person → graph, "what did we decide last
  week" → time-filtered episodic, "how to deploy" → procedural) → hybrid retrieval
  (vector + BM25 + graph, fused with RRF) → rank by relevance, recency, validity and
  feedback → budget/trim → return with **source attribution**. Sending every query to
  pure vector search is a common reason memory feels random.
- **Scope and permissions**: organize by organization/project/agent/user scope with
  row-level isolation; read, write, delete and share are separate permissions. A
  deletion must clear graph, vector and log copies together; `forget` is an action,
  not a soft flag.
- **Evaluate memory as a subsystem**: compare success with memory on/off, retrieval
  precision/recall, p95 retrieval latency, and stale/contradictory recall; a memory
  that never changes a decision is a pruning candidate. Start with high-leverage
  pieces: time validity → episodic summaries → hybrid routing → full-store forget.

## Rules file hygiene (AGENTS.md)

A large rules file can make a Coding Agent slower and less accurate; every rule must
prove its value. Apply this order before adding another paragraph:

1. **Delete duplicates** — if code, types or the build already express it, remove the
   prose. Do not restate repository conventions in two files.
2. **Turn text rules into program constraints** — `any` ban → ESLint; module boundary
   → dependency check; regression guard → automated test. A rule that repeats a defect
   belongs in the gate, not in a longer prompt.
3. **Keep only project-specific knowledge** — unique business logic, design intent,
   decision principles and facts that cannot be checked by code. Specialised workflows
   load through a Skill on demand instead of sitting in every prompt.
4. **Test a rules change** — compare (A) full rules + skills, (B) domain knowledge only
   and (C) minimal base instructions, each run ≥3 times independently, scored by
   automated tests plus a blind judge. Keep a rule only when the comparison supports it.
5. **Record the result** — a rule promoted from a memory or experience notes its source
   and evidence; the executable form lives in the corresponding check, and the memory
   keeps the reason and link.

Sources: 《AI Agent 记忆架构：组件、架构图与设计选择》 (2026-10-28)
https://mp.weixin.qq.com/s/Oes33p0kK8bb52Ud6JuKIQ ; 《你的 AGENTS.md，可能正在让 AI 变笨》 (2026-12-17)
https://mp.weixin.qq.com/s/CdKYUUTt3hBISJQdLV5dUA ; 《结构化 Prompt 设计》 (2026-12-20)
https://mp.weixin.qq.com/s/LlIlS3TjMpSIhGLl4rURiw .

## Substeps

### 11a — Gate A (txt/ inventory)

```bash
find .peaks/_runtime/<sessionId>/txt/ -type f -name '*.md' | head
```

If **0 files** → STOP. Dispatch `peaks-txt` first to write `handoff.md`, then return to 11c.

### 11b — Gate B (memory block embed scan)

```bash
grep -c 'peaks-memory:start' .peaks/_runtime/<sessionId>/txt/handoff.md || true
```

If **0 AND this session surfaced a stable project fact** (decision / convention / approved refactor / hard rule), STOP and tell peaks-txt to embed at least one `<!-- peaks-memory:start -->` block first.

### 11c — Canonical extract

```bash
peaks memory extract --project <repo> --artifact .peaks/_runtime/<sessionId>/txt/handoff.md --apply --json
```

`--apply` is REQUIRED (without it the command only previews — no files land).

> **CLI reality check (D-010 sediment, 2026-07-09; warnings added 2026-09-17):** The `<!-- peaks-memory:start -->` block must be followed immediately by a **YAML frontmatter** (`title: ...`, `kind: lesson | decision | convention`) and a `---` separator. Each block must close with `<!-- peaks-memory:end -->`. A marker whose body lacks those fields produces no `plannedWrites`, so `extractedCount` stays 0 — and the CLI now says why: the rejected block is named, with the failed precondition, in the envelope's `warnings[]`. The same channel catches a marker that is not the exact literal (e.g. a `kind=…` written inside it), which `warnings` reports as "… is not the exact marker …". Read `warnings` before treating `extractedCount: 0` as "there was no block" — but note the warning reports the loss, it does not recover it: fix the marker and re-run.

> **Second outcome, measured 2026-10-12 and reported since 2026-10-13 (D-011).** A block can be found, parsed and listed in `plannedWrites`, and still never reach the disk: the write is skipped when `.peaks/memory/` already holds a file with that block's target name (the step is idempotent by design — a re-run of the same handoff must not abort on `EEXIST`). Before this was reported, that outcome produced `extractedCount: 5`, `plannedWrites.length: 5`, `warnings: []` and **4** files — a skipped write and a completed one were indistinguishable in the envelope. The envelope now names each skipped block and closes with `Wrote N of M planned memories; K skipped because the target file already exists`. So: compare `writtenFiles` against `plannedWrites` **before** reporting the sediment complete, and treat `writtenFiles` shorter than `plannedWrites` with `warnings: []` as the report being wrong rather than as a clean run.

> **Also measured, and it is a NAME rule rather than a warning rule.** A block titled only in a non-Latin script used to resolve to one shared filename for every such title, so the second one collided with the first and was skipped without a word. The name now derives from the title itself, which is why two CJK-titled blocks reach two files. A title with no letter or digit in any script still gets a derived name of its own rather than a shared one.

### 11d — Gate C (zero-write outcome)

If `extractedCount === 0` after 11c, fire AskUserQuestion:

> "本次 code 未沉淀任何 `.peaks/memory` 文件。可选: (a) 回去在 handoff.md 嵌入至少 1 个 `peaks-memory:start` block 后重试; (b) 显式接受 no-sediment 并记录为 lesson; (c) 取消完成。"

> **D-010 fix root cause check:** When firing 11d, first inspect whether the block has the YAML frontmatter (`title:` + `kind:` + `---`). If the `<!-- peaks-memory:start -->` exists but no `title:` line follows, fix the block format and re-run 11c — don't ask the user yet. Default option = (a). Code MUST NOT silently accept (b) without user pick.

### 11e — Index hygiene (run after any sediment)

```bash
peaks memory reindex --project <repo> --json          # drift report (dry run)
peaks memory reindex --project <repo> --apply --json  # rebuild index.json + MEMORY.md
```

`reindex` re-scans **every** `.peaks/memory/*.md` (including `archived/`), resolves each file's kind as `metadata.type` → top-level `kind:` → top-level `type:`, rebuilds `index.json` deterministically, and regenerates `MEMORY.md` (generated banner; do not hand-edit). It reports, never silently drops:

- `unclassified[]` — files with no resolvable kind (add `metadata.type` to fix);
- `orphanIndex[]` — index entries whose `sourcePath` no longer exists;
- `orphanDisk[]` — files on disk the rebuilt index does not contain.

Run it whenever Step 11 wrote or imported memories, so the machine index and `MEMORY.md` never drift apart again.

### 11f — Pull in IDE-side session notes (only when needed)

If a memory was written to Claude Code's own memory dir during the session instead of `.peaks/memory/`:

```bash
peaks memory ingest --project <repo> --json          # preview
peaks memory ingest --project <repo> --apply --json  # write into .peaks/memory
```

Source defaults to `~/.claude/projects/<project-hash>/memory/` (read-only). Import is idempotent by filename stem; differing destinations are reported as conflicts and both copies are left in place. Files whose kind cannot be resolved are reported as needing classification — never invented.

## Why Step 11 exists

Audit 2026-07-03 confirmed 2 consecutive sessions produced zero `.peaks/memory/` files despite completing RD + QA + handoff artifacts; `assisted` mode silently skipped runbook Step 10 (no STOP condition).

## Why `peaks memory extract` (not `peaks project memories:extract`)

The artifact-scoped extract is canonical; the batch-scoped sibling is for non-handoff flows. Always use `peaks memory extract --apply`.

## Related

- `runbook.md` §Step 11 — full bash + flow.
- `project-memory-loading.md` — Step 2.3 memory loading (read-side).