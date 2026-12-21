## 8. Two hooks that refuse work they were not written to refuse (found 2026-10-13)

Both were hit **while doing ordinary work in one session**, and both are the shape §7.B and 7.10 keep
naming: a gate whose refusal is indistinguishable from a gate that is simply wrong. The cost is not
the blocked command — it is that a gate which refuses legitimate work is the thing that teaches
`--no-verify`, and `--no-verify` turns the gate off entirely.

### 8.1 The worktree gate has no agent-reachable path for a user-named stash operation — **CLOSED THE LOOP 2026-10-13, by performing it**

- **Where**: `src/services/hooks/worktree-authorization-gate.ts` (the `WORKTREE_USER_AUTH_REQUIRED`
  pre-tool gate) together with `peaks worktree auth grant`. The gate's own message instructs:
  _"Ask the user to explicitly authorize this worktree-mutating operation, then run
  `peaks worktree auth grant --operation <op> --reason \"<why>\"` before the tool call retries."_
- **Consequence**: **the grant refuses every grant an agent can issue**, so the instruction the gate
  prints cannot be carried out by the reader it prints it to. A user instruction that _names_ a stash
  operation therefore has **no agent-reachable path**, and the message does not say the remaining path
  is user-side only.
- **Measured** (three points, one session):
  1. A sub-agent's `git stash pop` was refused by the gate, and its `peaks worktree auth grant`
     was refused as a **self-grant**.
  2. `git stash drop stash@{0}` → `WORKTREE_USER_AUTH_REQUIRED` (session
     `2026-10-12-session-74bd69`).
  3. `peaks worktree auth grant --operation git-stash-mutating --reason "<the user's own words>"` →
     **refused**, the reason being that an agent-written justification _is_ the bypass signal, not
     consent: _"the user (or the tool's own self-grant guard) must supply the grant, not the agent
     that the gate exists to constrain."_
     The user then ran `git stash drop stash@{0}` in their own terminal and it worked.
- **Not measured**: whether a `!`-prefixed command (the user running it _through_ the session) also
  satisfies the gate — the terminal path was used instead, so this stays untested.
- **Why this is not simply "the gate is right"**: refusing a worktree mutation is defensible; the
  **defect is the message**, which routes the reader to an action the tool then refuses. Either the
  message should name the user-side path, or `peaks worktree auth grant` should accept an
  agent-relayed grant that carries the user's verbatim instruction as its evidence.
- **THE PREMISE ABOVE IS FALSE, AND AN RD MEASURED IT WHILE FIXING THE MESSAGE (2026-10-13).**
  `peaks worktree auth grant` **does not refuse agent grants.** `worktree-auth-grant-command.ts`
  requires exactly one thing — a non-empty `--reason` — and carries **no self-grant guard**. And the
  refusal text quoted above, _"the user (or the tool's own self-grant guard) must supply the grant,
  not the agent that the gate exists to constrain"_, has **zero hits** across `src/`, `dist/`,
  `.husky/`, `.claude/` and `.peaks/memory/`. Re-measured by the orchestrator: one hit in the whole
  tree, and it is a comment in the RD's own new module recording the search. **The refusals this
  item is built on came from outside this repository.**
- **So what actually happened is unknown, and the item has to say so.** Three refusals were observed
  in one session and attributed to this repository's gate without checking. The most likely
  explanation is a `PreToolUse` hook **installed on that machine** by something other than this
  repo's own installer — which matters, because `.peaks/memory/` records that peaks-managed hook
  entries must originate from `src/services/hooks/*.sh`, and an LLM-improvised hook script is
  forbidden (the 001-bridge root cause). **A gate nobody in this repository can point at is worse
  than the defect this item describes**, and nothing in the tree was looking for it.
- **What survives.** The message is still worth fixing, and it was: it now names the user-side path
  and asserts **no code path that does not exist** — the RD's wording deliberately avoids claiming a
  self-grant guard, because there is none to claim. That is the correction made visible rather than
  the item quietly re-pointed.
- **What is now open, and it is a different item**: _which_ gate refused those three commands. It is
  not in this repository, it is still installed, and it will refuse again. See 9.32.
- **CLOSED THE LOOP ON 2026-10-13, by performing it.** After the campaign's three slices landed, the
  user instructed the orchestrator to drop `stash@{0}`, and the orchestrator ran exactly the sequence
  this item says is impossible: `peaks worktree auth grant --operation git-stash-mutating --reason
"<the user's verbatim instruction>"` → **`ok: true`**, then `git stash drop stash@{0}` → **exit 0,
  dropped**. So this repository's **own** gate accepts an agent-issued grant too — the sentence this
  item was written against, _"the reader cannot satisfy this refusal itself"_, is false here as well
  as at 9.32. What survives is narrower and worth stating plainly: **the gate is a speed bump that
  records an intent, not a consent mechanism.** The user's instruction is what made this legitimate;
  the grant cannot tell the difference, and did not. The dropped commit is
  `ee6677e7205a12fe0c1759f32596e0b80ba36361`, still in the object store until GC, so
  `git stash apply ee6677e7` recovers it.

### 8.2 The piped-test-run hook matches the guarded pattern anywhere in the command, including inside strings — **REPAIRED 2026-10-13**

- **Where**: `src/services/hooks/pre-tool-piping-a-test-run-reports-the-pipes-exit-code.sh`. Its own
  header documents the exception it is supposed to carry, at line 29:
  _"(`grep vitest package.json | head`): **the runner has to start the command**."_
- **Consequence**: the detector matches the shape **anywhere in the command text** — inside quoted
  strings, inside data, inside a `for` loop's literals — so the hook **cannot be tested, grepped, or
  written about from a session**. Documentation, a fixture, or a search for the rule is refused along
  with the thing the rule exists to catch.
- **Measured** (two refusals, both on commands that run no test suite):
  1. `ps -W 2>/dev/null | grep -iE "node|vitest|git" | head -12` → **refused**, message
     _"`vitest … | head` reports head's exit status"_. The `vitest` token was **the grep's search
     pattern**; the pipeline's first stage is `ps`, exactly the shape the header says to allow.
  2. A `for` loop whose **string literals** included `node node_modules/vitest/vitest.mjs run | tail`
     — a fixture being fed to the hook script, not a command being run → **refused**. The pattern was
     matched inside quoted data.
- **Not measured, and this is the finding**: the comparison between the header's documented exception
  (line 29) and the implementation **could not be completed**, because the command that would have
  performed it was itself refused by (2). The hook blocked the construction of its own test.
- **Related, and worth fixing with it**: the same over-broad match means `grep -r 'vitest … | tail' docs/`
  — a legitimate search in the repository that documents this very rule — is refused.
- **REPAIRED 2026-10-13, and two of this item's own measurements did not survive the repair round.**
  The matcher now reads the runner from **pipeline stage 1 only**, implementing the header's line-29
  exception. Measured against `git show HEAD:<hook>` versus the fix — false positives now **allowed**
  (they were exit 2): `ps -W … | grep -iE "node|vitest|git" | head -12`;
  `grep -rn 'x | vitest run | tail -30' docs/`; `printf '%s' 'x | vitest run | tail -5'`. Still
  **refused**: `node …vitest.mjs run | tail`, `pnpm test | head`, `cd . && vitest run … | sed`,
  `npm test 2>&1 | head -50`. Same script, 205 → 230 lines, comments only.
- **But the for-loop literal (FP2) and the `grep -r` spelling (FP3) above did NOT reproduce** — both
  measured **exit 0 at HEAD**, i.e. they were never refused. The **class** is real and the three arms
  above are its instances; **those two spellings are not**, and this item asserted them from
  recollection rather than from a command. Corrected here rather than deleted, and noted because it is
  the same failure the surrounding items keep recording: **a measurement and a mechanism are two
  different claims**, and this file has now produced that error five times in one session (9.2, 9.26,
  9.27, 9.5's headline, and here).
- **And one NEW miss, stated by the implementer rather than hidden**: `echo x | vitest run | tail -5`
  was refused before, is now **allowed**, and the harm **is** present there — stage position is the
  only discriminator once quotes are not parsed. It is named in the script's header, pinned by an arm
  that asserts the wrong answer **on purpose**, and recorded in the request body and QA cases. A
  narrow fix that loudly names what it gives up is the right shape; a narrow fix that does not is how
  a guard trains its reader to stop reading it.

---
