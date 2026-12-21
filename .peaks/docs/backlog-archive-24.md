## 19. The §18.1 slice (2026-10-22) — what the repair left open

**Source of record**: rid `2026-10-22-code-gate-relative-base`, session `2026-10-22-session-b0e6e2`.
The slice closed §18.1's escape and was reviewed through two RD rounds and two QA rounds; QA round
2 returned `pass`. These four items are what it did **not** close. Each was measured in that
session — none is a guess, and none was carried forward unmeasured.

### 19.1 The bash sibling derives its project root from the filesystem — an owner decision, and a prerequisite for §18.2

- **Where**: `src/services/hooks/pre-tool-code-gate.sh` (the `project_root` walk) against
  `src/cli/commands/hooks-commands.ts:119`, which is what `peaks hooks install` copies into a
  consumer project.
- **Measured**: the sibling takes **no arguments and no env vars**, so it finds the project root by
  walking UP to the nearest peaks workspace. QA confirmed that a `.peaks` directory created inside
  `<root>/src` moves that root — so **anyone who can create a directory can move the root the
  deny families are judged against**. The installed Node gate is immune to this: it is handed the
  root by `--project`.
- **Why it was left**: fixing it means changing the **hook installation shape**, which the slice
  listed as out of scope — and that shape is where §18.2's end-to-end acceptance has to run.
- **The decision** (owner ruling, 2026-10-22): **make the sibling a thin wrapper over the
  Node CLI.** Where a Node CLI is reachable it execs `peaks code-gate` and the payload, so there
  is **ONE** implementation of the rule wherever Node exists and the two cannot drift. Where no Node
  CLI is reachable it falls back to its own conservative guard, and that fallback's contract is
  **tightened** to match what the race-code skill already documents for it: it refuses when it
  cannot place the file. Specifically — a relative path is read against `$PWD` and denied when it
  lands in a hard-blocked family, and **a payload that states a directory the sibling cannot read
  is denied too**, because "this file cannot be placed" is a reason to refuse, not a reason to
  guess. That is what closes **§19.8's MED 1** (the sibling allowing what the Node command denies)
  in the **conservative** direction the sibling's own contract already takes, and it removes
  **MED 2** with it, because the fallback no longer relativizes a canonical reading against a
  **derived** root at all.
- ⚠️ **The remedy as first written — "pass the project root as an argument at install time" — is
  NOT implementable, and the reason is worth keeping.** The sibling is copied **once**, into the
  **user-global** `~/.claude/skills/peaks-code/hooks/` directory, and serves **every** project; the
  project root is **per-project**. One global file cannot carry a per-project root, so the first
  wording of this decision was unbuildable and nobody noticed until the install path was read.
  What carries the information instead is the **payload** (the tool call's own directory) and the
  **process's** working directory — which is why the fallback refuses rather than guesses.
- **What is already known and recorded, and is not this item's job**: the sibling **lies inert**.
  `peaks hooks install --scope global` copies it, **no settings template invokes a `.sh`**, and
  the race-code skill says so in as many words — *"nothing wires that copy up … so it lies inert
  until a harness is pointed at it by hand"*, and that its refusal "will not mention this file".
  The Node CLI is what every adapter installs and what the shipped entries run. So this item is
  about **a second implementation that drifts**, not about a live hole in the shipped path — and the
  thin wrapper is the shape that removes the drift instead of maintaining it.
- **The prerequisite stands**: this is still a **prerequisite for §18.2** — the A-1 acceptance
  needs a project that has actually run `peaks hooks install`, and the sibling's role in that
  environment is exactly what this item settles.

- **IMPLEMENTED 2026-10-23** (slice `§19.1-thin-wrapper`). The sibling is now a **thin wrapper**:
  it finds the CLI — `peaks` on `PATH`, else the sibling file `pre-tool-code-gate.package-root`
  the installer writes beside it (the **package root**, which is *installer* information, not
  project information) — and `exec`s `peaks code-gate [--project <root>]` with the child
  inheriting stdin, so the payload reaches the command **unchanged** and the wrapper reads none of
  it. **Measured over 336 rows** (7 bases × 12 spellings × 4 payload shapes; OLD = the committed
  sibling, NEW = the no-CLI path, CMD = `peaks code-gate`): OLD denies 104, NEW 216, CMD 134.
  **4 rows move allow-ward** — the MED 2 false deny (a junction base pointing OUTSIDE the project
  × `SRC/x.ts` / `src\x.ts`), which the **command allows too**, so it is a corrected false deny
  and not a hole; **116 rows move deny-ward** (accepted false denies).
- **The duplication is REDUCED, not removed — and that is the honest description.** Mode 1 (a CLI
  is reachable) is pure plumbing: one implementation, divergence structurally impossible. Mode 2
  (no CLI reachable) **still carries the bash rule**, and there it disagrees with the command on
  **130 rows**: 116 false denies (the fallback's refusal) and **14 allow-ward**, all of the **one**
  shape §19.2 names — an absolute path inside the project, which the fallback cannot relativize.
  That 14 is **pre-existing and unchanged**; this slice did not create it, and in Mode 1 it does
  not exist.
- **The cheaper honest fix was NOT taken, and the reason is on the record.** Reducing Mode 2 to a
  blanket refusal would close the 14 rows and make "one implementation" literally true — at the
  price of **denying every edit** (including `.peaks/` and `docs/`) on a machine where no Node
  CLI is reachable. The owner ruled the fallback's contract point by point, so the fallback stays
  and the divergence is **measured and recorded** here and in the security audit rather than
  quietly dropped. **This is an accepted residual, and it is the owner's to revisit.**
- **Two new LOWs come with the wrapper itself**, and the security audit names them: the CLI is
  resolved from `PATH` **before** the installer-written pointer, so a stale or shadowed `peaks`
  is executed in preference to the package that installed the hook; and the pointer's content is
  used as an exec path with only an existence check on `<root>/bin/peaks.js`.
### 19.2 The absolute-path parity row is unsatisfiable with the sibling's current shape

- **NARROWED 2026-10-23** (slice `§19.1-thin-wrapper`): the row is no longer a property of "the
  sibling". Where a Node CLI is reachable the sibling **delegates**, and the command judges the
  absolute spelling — so the row does not arise there. It survives **only on the no-CLI fallback
  path**, where it is **still open** and **measured**: with `file_path = <root>/src/x.ts` the Node
  command returns `data.action = deny` and the fallback returns **exit 0 (allow)**. Pre-existing,
  and the shape this entry has always named — the fallback has no project root in the payload's own
  spelling, so it cannot relativize an absolute path.
- **The option that would close it** — reduce the fallback to a blanket refusal — was declined in
  favour of the owner-ruled fallback contract; the residual is recorded in §19.1 and in the security
  audit, which was re-issued twice for this slice.

### 19.3 The doc sentence in `hook-payload-cwd.ts` is accurate for the scenario it names, and not as a general statement

- **Measured** by QA round 2: the module says the fallback's error is *one-directional* — a file
  outside every family can be denied, and *never the other way round*. That holds **for the
  scenario the sentence names** (the call running outside the named project: `src/x.ts` is denied
  by both, measured). It does **not** hold as a general statement of the fallback: when the call
  runs INSIDE the project and the gate process's own working directory is not the call's directory,
  the opposite error appears (below).
- **Not edited** by the slice — production code was out of QA's scope. The sentence should say the
  property holds *while the gate process runs in the call's directory*.
- **IMPLEMENTED 2026-10-23** (slice `rid-t1-doc-claim-corrections`): the sentence in
  `src/services/hooks/hook-payload-cwd.ts` was reworded **as a comment** — no code, no behaviour, one
  paragraph — at **lines 95-103**, inside the `resolveToolCallBaseDir` doc block at **lines 79-110** (measured
  2026-10-23). The one-directional claim is now scoped to *the base the path is read against IS the call's own
  directory*, and the comment states that this is **not a general property of the fallback**: when the base is
  the gate's own working directory and the call runs somewhere else, the call's relative path is read against a
  tree that is not the call's, and a file that really is inside a hard-blocked family can be ALLOWED.
  **Re-measured 2026-10-23** against the working tree (temp fixtures only, no repository mutation):
  - the scenario the sentence names — the call OUTSIDE the named project, the gate process running in the
    call's own directory: the payload `cwd` is rejected, the base is the gate's working directory, `src/x.ts`
    is **denied** (`src/ (orchestrator's hard-blocked path family)`) and `notes.md` is **allowed** — the
    false-deny direction only;
  - the general case — the call INSIDE the project (`<root>/src`), the gate process spawned from the project
    root, the payload `cwd` unusable, so the base is the gate's working directory: the call's relative
    spelling `deep/x.ts` is **allowed** — the other way round, which is §19.4's residual; the same file
    spelled `src/deep/x.ts`, or written absolutely, is **denied**;
  - control — the payload `cwd` usable and naming the call's own directory: the base IS the call's directory
    and `deep/x.ts` is **denied**.

**GUARDED 2026-10-23 (rid `rid-t1-doc-claim-corrections`).** The reworded paragraph above is now pinned by
`tests/unit/standards/doc-claim-corrections.test.ts`, which reads the scoped sentence and goes red if it
drifts. The suite was proved real by restoring the pre-change doc block: `Tests 2 failed | 6 passed (8)`,
exit 1, and green again after a byte-identical restore.

### 19.4 The residual configuration: an unusable payload `cwd` AND a gate that is not running in the call's directory

- **Measured**: the payload's `cwd` is the base only when it is an absolute path naming an
  existing directory INSIDE the named project; otherwise the base is the **gate process's own
  working directory**. When the gate is spawned from the project root while the tool call runs in
  `<root>/src`, an unusable `cwd` yields **allow** for `<root>/src/deep/x.ts`.
- **Reachability**: the hook is installed to run where the tool call runs, so this configuration is
  one the hook is not installed for. **No IDE was measured**, so reachability is unproven rather
  than disproven.
- **Not a regression**: the pre-change code resolved a relative path against the named project
  root and allowed the same case — verified on the HEAD snapshot (allow before, allow after).

### 19.5 The top-level payload `cwd` — MEASURED for Claude Code, still unmeasured for the other IDEs (measured 2026-10-22; **RE-MEASURED 2026-10-23 for Claude Code 2.1.309 — rid `rid-t1-ide-payload-cwd`; the other 8 adapters remain UNMEASURED**)

- **The fact**: the fix does **not** depend on it — the six unusable-`cwd` shapes and the
  *absence* of a `cwd` all deny — but the payload path is the one the ruling names first.
- **Measured 2026-10-22, for Claude Code 2.1.308.** The artifact read is the **real** installed
  binary — `nvm/installs/v24.12.0/node_modules/@anthropic-ai/claude-code/bin/claude.exe`,
  **297 MB**, dated the same day. The `claude.exe` **on PATH** is a 546 KB **dispatcher shim**
  (byte-identical to the shims for `bun`, `npm`, `pnpm` and `peaks` in the same directory) and
  carries **no** hook-payload strings — which is why QA round 2 could not re-derive the reading
  and recorded it as unmeasured.
- **What the binary contains.** Three places, read as plain text:
  1. the hook input's top-level key list —
     `["hook_event_name","session_id","transcript_path","cwd","scratchpad_dir","prompt_id",
     "permission_mode","agent_id","agent_type","served_call","caller_session_id","effort"]` —
     with a validator `typeof e.cwd === "string"`;
  2. the base object built for a session — `{ session_id, transcript_path, cwd, scratchpad_dir,
     prompt_id, permission_mode, agent_id, agent_type, effort }`;
  3. the **assembly site** for the event — `{ ...base, hook_event_name: "PreToolUse", tool_name,
     tool_input, tool_use_id }` — with the per-event schema naming `hook_event_name`, `tool_name`,
     `tool_input`, `tool_use_id` and an optional `mcp_server`.
- **What it settles**: for Claude Code, the **PreToolUse payload carries `cwd` at the top level**,
  as a **string**, and its value is the **session's working directory** — the same directory the
  tool call resolves a relative path against. So §18.1's chosen source is **correct for Claude
  Code**, and the gate's reader (`hook-payload-cwd.ts`, top-level `cwd` only, string only) matches
  what the IDE sends.
- **What is still open**: **the other IDEs this repository supports were not measured.** The adapter
  layer is vendor-neutral and `trae`, `cursor` and `codex` are supported, so the payload shape for
  them is an assumption, not a measurement. The fix does not depend on it — the fallback carries
  it — but the *preference* for the payload `cwd` over the process's own working directory is
  Claude-Code-shaped, and on an IDE that states a `cwd` with a different meaning (or none) the
  fallback is the one that decides.
- **Why it is still written down**: the fallback is what makes the fix safe, and a future reader
  must not mistake the Claude Code measurement for a measurement of every IDE.

**RE-MEASURED 2026-10-23 (rid `rid-t1-ide-payload-cwd`).** The Claude Code installed on this host is
**2.1.309**, not the 2.1.308 recorded above — measured two ways on 2026-10-23 at 22:47 local:
`claude --version` prints `2.1.309 (Claude Code)`, and the installed package's own `package.json` reads
`2.1.309`. The binary read is
`C:\Users\small\AppData\Local\Author Software\nvm\installs\v24.12.0\node_modules\@anthropic-ai\claude-code\bin\claude.exe`,
**298,624,160 bytes**, last written 2026-10-23 19:13:33. The 2026-10-22 measurement above stands — it was
taken against 2.1.308, and it was true of 2.1.308.

**There is NO 2.1.308 → 2.1.309 delta, and the key list above is unchanged.** Measured on 2026-10-23
against BOTH binaries (2.1.308 taken from this host's own npm cache,
`@anthropic-ai/claude-code-win32-x64@2.1.308`, 297,376,928 bytes):

- the **declared** base hook-input schema literal is **byte-identical** in 2.1.308 and 2.1.309 —
  **1,525 bytes**, sha256 `331a86f1afd387ba62c7e80243c6e33160c5356a5a409dc655f4ace578e716f4` in both. It
  names **neither** `scratchpad_dir` **nor** `served_call` **nor** `caller_session_id` in **either** version.
- the **top-level key list** that bullet 1 above prints is **byte-identical** in the two versions —
  **170 bytes**, sha256 `7d48c684bdb5a422481ed33d165af9c69322eaa0151689c77259dd10c41e14d3` in both
  (byte 249,107,284 in 2.1.308; byte 249,937,082 in 2.1.309) — and that list **does** name all three.
- `scratchpad_dir` is built into the **session base object** in **both** versions.

So a reader must **not** be told the top-level key list changed: it did not, and such a sentence would be
false against both binaries. `cwd` is present and **REQUIRED** in both versions.

**One adapter of nine is answered.** Section 19.5 is ANSWERED for `claude-code` and NOT for the other
eight; the eight carry no value because the IDE is not installed on this host, and **no cell is inferred
from the Claude Code row**.

| adapter id | cwd present? | absolute? | names an existing directory inside the project? | how it was measured |
|---|---|---|---|---|
| `claude-code` | YES — top-level key, JSON string | YES — `D:\projects\peaks-loop` | YES — it is the project root in the capture | LIVE capture of a real Claude Code 2.1.309 `PreToolUse` payload on this host, plus a byte scan of the installed binary, plus the repository's own reader run against that captured payload |
| `trae` | UNMEASURED | UNMEASURED | UNMEASURED | not measurable on this host — Trae is not installed (see AC-2) |
| `cursor` | UNMEASURED | UNMEASURED | UNMEASURED | not measurable on this host — Cursor is not installed (see AC-2) |
| `codex` | UNMEASURED | UNMEASURED | UNMEASURED | not measurable on this host — the Codex CLI is not installed (see AC-2) |
| `hermes` | UNMEASURED | UNMEASURED | UNMEASURED | not measurable on this host — Hermes is not installed (see AC-2) |
| `openclaw` | UNMEASURED | UNMEASURED | UNMEASURED | not measurable on this host — OpenClaw is not installed (see AC-2) |
| `qoder` | UNMEASURED | UNMEASURED | UNMEASURED | not measurable on this host — Qoder is not installed (see AC-2) |
| `tongyi-lingma` | UNMEASURED | UNMEASURED | UNMEASURED | not measurable on this host — Tongyi Lingma is not installed (see AC-2) |
| `zcode` | UNMEASURED | UNMEASURED | UNMEASURED | not measurable on this host — z-code is not installed (see AC-2) |

The next host with one of those IDEs installed can close one row using the method in
`qa/test-cases/rid-t1-ide-payload-cwd.md` (TC-B1 to TC-B5) without re-deriving anything.

### 19.6 Two things the §18.2 verification found that are not yet recorded anywhere else

- **`peaks hooks install`'s help text contradicts its behaviour.** The command description says *"the
  only installed entry is the gate-enforce hook entry"* and *"the legacy progress-start hook is no
  longer installed"*. The code installs the whole `resolveHookEntries(ide)` table, which for Claude
  Code includes the **`code-gate` entry** (`Edit|Write|MultiEdit` → `peaks code-gate --project
  "${CLAUDE_PROJECT_DIR}" --json`) and three SessionStart entries and a PostCompact entry. The
  **behaviour is right**; the prose is stale, and it is the prose a reader would check first.
- **The published layout is no longer load-bearing for a LOCAL install.** The 4.1.13 probe recorded
  that `npm i peaks-loop` (local) **hoists** the four subpackages to the top level, so
  `peaks-loop-shared`'s `dist/**` is no longer next to a directory carrying `skills/` and the CLI
  dies at startup with *"Unable to locate Peaks repository root"*. In the 4.1.16 registry install the
  CLI **started and ran** from a local install. That is the 4.1.14 fix ("the package boots anywhere")
  — recorded here because §18.2's own record still carries the older shape.

### 19.7 The Code-Gate's verdict depended on the SPELLING of the base directory (found by the macOS CI job on 4.1.16)

- **Where**: the base a relative path is read against — the payload's top-level `cwd` or the gate
  process's own working directory — compared against the named project root.
- **Found**: 2026-10-22, by the `macos-latest` job of CI run `39743269994`, which went red on the
  4.1.16 push with **8 failing cases** in the two suites this slice added. **Not a macOS quirk**:
  the orchestrator reproduced it on **Windows** with a junction, and the same 14-row matrix was used
  to measure the fix.
- **The mechanism**: the base and the project root were compared **lexically**. A directory can be
  named two ways — a symlink, a junction, macOS's `/var` → `/private/var` — and when the two
  spellings disagreed the gate concluded "the file is outside the project", fell back to reading
  the path's **spelling** against the root, and allowed a spelling that names a hard-blocked
  family. On macOS the harness's project root is `mkdtempSync(tmpdir())` — the **non-canonical**
  `/var/folders/...` — while the gate process's `process.cwd()` returns the **canonical**
  `/private/var/...`; that alone made the two disagree.
- **What it violated**: §18.1's own invariant — *"the verdict depends on **which directory the file
  is in**, not on **how the path is written**"*. A symlinked spelling of the base IS a way of
  writing the path, so the ruling was not fully honoured by the implementation that carried it.
- **The fix**: the path is read **lexically** and **canonically**, and the verdict is the
  **strictest** of the two readings — a path either reading places in a hard-blocked family is
  denied. The allow-list is read **per reading**, so an allow-listed reading is not turned into a
  deny by the other one. The tie-breaker is this repository's own, written in the 4.1.15 CHANGELOG:
  **"误放是漏洞，误拒只是碍事"** — a wrongly allowed edit is a hole, a wrongly refused one is only
  an inconvenience.
- **Measured, and the limits of the measurement**: over a **14-row** matrix against the
  committed pre-change code, **2 rows moved (allow → deny) and 0 moved the other way**; the other
  12 rows — the plain shapes, the absolute path, `./`, `.//`, `SRC/`, a backslash spelling, a
  `..` escape, an allow-listed path, a path outside the project — did not move.
  ⚠️ **That matrix is narrower than the claim it was used to support.** Every base in it was
  **at the project root or inside a hard-blocked family**. A later sweep over a base in a
  **non-family** directory (`<root>/docs`) found the opposite direction — see **§19.8**. The
  "0 moved the other way" line is true **of the 14 rows measured** and is **not** a statement
  about the whole space. ⚠️ And the earlier LOW — *the verdict can ALLOW a spelling that names a
  file outside a hard-blocked family, where the older spelling-anchored rule denied it* — is
  **NOT closed**: that direction change is still there, and it is an **accepted** consequence of
  the ruling rather than a fixed defect. It was wrongly written up as "closed" once already.
- **The accepted price**: a file that really is in `docs/` but is reached through a directory
  **named** `src` stays **denied**. That is a false deny in the physical sense, and it is what the
  tie-breaker charges. It also keeps the monorepo shape (`src` → `shared/src`) denied, which is
  what "never widen" means.
- **The residual that is irreducible**: when the payload states **no usable** `cwd` **and** the gate
  process's own working directory is **not** the call's directory, the path is read against the
  wrong tree. The base the call really ran in is not recoverable from anything the gate holds, so
  this is recorded rather than fixed.
- **A divergence this slice introduced, and the lesson in it**: fixing the Node command left the
  **bash sibling** behind — the sibling judges the path as SPELLED, so on the symlinked-base shape
  it still ALLOWS where the Node command now DENIES. Before the slice both allowed, so they
  agreed; after it they do not, and the handoff's AC-5 ("the Node path and the shell path reach the
  same verdict on the same inputs") is not met. The lesson: **a report that says a defect "cannot
  arise" has generalised past what it measured.** The earlier report had measured the base/root
  spelling mismatch and concluded the sibling was immune because its root and base are always
  consistent with each other — true, and irrelevant to a shape where they are consistent with each
  other AND point at a tree neither implementation resolves. **Two implementations of one rule must
  be compared against each other, on every shape, not only on the shape the last bug was about.**

### 19.8 What an independent review found on the §18.1 slice (2026-10-22) — and the correction it forced

- **Source**: an independent review pass over the whole working-tree diff, run because the
  `rd/code-review-` and `rd/karpathy-review-` artifacts on disk had been written against the
  round-2 code and were **stale**. Verdict: **0 CRITICAL, 0 HIGH, 3 MED, 5 LOW**. The orchestrator
  re-measured all three MEDs independently; **all three reproduce**.

**MED 1 — the bash sibling does not implement §18.1's ruling at all.**

- The sibling reads its base as `$PWD` and **cannot read the payload's top-level `cwd`** (its
  scan is line-oriented). Measured: the payload states `cwd = <root>/src` and
  `file_path = deep/x.ts`; the real file is `<root>/src/deep/x.ts` (inside `src/`), the Node
  command **denies**, the sibling **allows** — before the slice and after it.
- **Why it matters more than a LOW**: §18.1's ruling is *the base is the directory the tool call
  runs in*, and the sibling resolves the base a different way. `peaks hooks install` copies the
  **sibling** into a consumer project, so this is the implementation a consumer actually runs.
- **Reachability**: in the normal invocation the hook's working directory IS the tool call's
  directory, so the two agree; the gap opens when the payload's `cwd` and the process's directory
  differ. The information is **in the payload** — this is a parsing limitation, not an
  information limitation.
- **Disposition**: this is the **§19.1** owner decision, and it is now **load-bearing**: §19.1's
  remedy (carry the project root AND the call's directory to the sibling at install time) closes
  MED 1 and MED 2 together.

**MED 2 — a new divergence, in the safe direction.**

- The sibling relativizes its canonical reading against a root it **derived** from the filesystem
  rather than the named one. Measured: the base is a junction inside the project pointing OUTSIDE
  it — the Node command **allows** (the file lands outside the project) and the sibling **denies**
  `src/` (its derived root degenerated to the base). **Pre-slice both denied**, so the
  divergence is new; the direction is a **false deny**, not a hole.
- **Disposition**: the same §19.1 remedy.

**MED 3 — the slice WIDENS on a base in a non-family directory. This corrects §19.7.**

- Measured: with the base at `<root>/docs`, the spellings `src/x.ts`, `./src/x.ts`,
  `SRC/x.ts`, `src\x.ts`, `tests/unit/x.test.ts`, `config/x.json`, `bin/x.js`, `scripts/x.sh`
  all move from **deny** (pre-slice) to **allow** (now). The bash sibling moves identically.
- **Is it a hole? No.** Every one of those files lands at `<root>/docs/<spelling>`, which is
  **outside every hard-blocked family** — the pre-slice deny was a **false deny**: it judged the
  spelling against the project root and ignored that the base was `docs/`. The slice's direction
  change is the ruling's own invariant (*the verdict follows the file, not the spelling*).
- **But it IS a widening, and it was undisclosed.** The orchestrator's 14-row matrix and the RD's
  833-row sweep both took their bases at the project root or inside a family, so neither could
  see it. **§19.7's "0 moved the other way" and its "one earlier LOW is closed" have been
  corrected above.** The widening is **accepted**, and it is now **recorded** rather than claimed
  away.
- **The lesson, which is the same one §18.3 records**: a claim of the form "nothing moved the
  other way" is a statement about the **rows measured**, not about the space. Say which rows.

**The LOWs.**

- **LOW 1** — §19.7's overstated claims (now corrected above).
- **LOW 2** — `canonicalGatePath`'s doc comment says the two sides are "compared as they are
  SPELLED first and canonically second", but the code compares **only** the canonical spellings.
  A comment that contradicts the code is a finding in this repository's own terms (§9.40, §18.3).
- **LOW 3** — the §19.4 residual is unchanged: with no usable `cwd` and the gate process not
  running in the call's directory, the path is read against the wrong tree.
- **LOW 4** — three shapes are not pinned by a test: the junction-pointing-outside base (MED 2),
  the widening shape (MED 3), and the §19.2 absolute-path divergence.
- **LOW 5** — no file crosses a size cap (`code-gate-command.ts` 294/300, the shell suite 473/500,
  the canonical-spelling suite 459/500).

**QA's final verdict (2026-10-22) — `return-to-rd` on two NON-BEHAVIOURAL items only.**

- **The measurements**: a **900-row** matrix over both implementations, the committed code and the
  pre-slice code (`1feefd13`), 8 bases, 28 spellings, and both base sources (the payload's `cwd`
  and the process's working directory). **Hole check: 0 rows out of 896** where either
  implementation allowed a file that lands in a deny family. **Never looser**, like-for-like: the
  Node command **92 tightened / 0 loosened** against the committed code; the sibling **76 / 0**.
  Against the **pre-slice** code the Node command is 112 tightened / **40 loosened** and the
  sibling 108 / 36 — and every one of those 76 loosenings is on a **non-family base**
  (`docs/`), every file landing outside every family: the corrected false deny of **MED 3**, not a
  hole. **The sibling never loosens at all.**
- **The divergence rows**: 36 of 448 like-for-like rows differ — 32 absolute-inside-the-project
  and 4 nested-`.peaks`, both **unchanged** against the committed sibling, plus the 9 rows of
  the **new** class (**MED 2**, a junction base pointing outside the project). All three are
  recorded above and in the security audit.
- **The two items that held the verdict back**: (R-1) the doc comment on `canonicalGatePath` that
  describes a comparison the code does not make — the review's LOW 2, the Karpathy review's warn,
  and the security audit's **sixth** finding, which the audit's Summary mentions and its
  `## Findings` list omitted; (R-2) that omission itself.
- **Everything else passed**: the full `tests/unit` (572 files, 6301 passed, 3 skipped, exit 0),
  the `.//` fix still deciding absoluteness before the strip, the macOS shape closed over 448
  spelling-pair comparisons (**a construction of the same shape, not a macOS run**), every lint
  ceiling **exactly held** (`1700 / 561 / 0 / 0 / 0 / 22 / 77 / 21935 / 44 / 60`) with
  `prettier --check` clean over the gate's own 1347-file list, and the security audit's five
  judged hashes **5/5 matching**.
- **What the review could not pin, QA pinned**: a new suite
  `tests/unit/hooks/code-gate-qa-final-verification.test.ts` (8 tests) covers the three shapes
  that had no test.
