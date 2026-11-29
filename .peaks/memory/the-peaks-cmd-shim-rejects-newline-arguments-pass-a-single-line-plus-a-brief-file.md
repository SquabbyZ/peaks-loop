---
name: the-peaks-cmd-shim-rejects-newline-arguments-pass-a-single-line-plus-a-brief-file
description: The peaks cmd shim rejects newline arguments — pass a single line plus a brief file
metadata:
  type: technical-pattern
  sourceArtifact: .peaks/_runtime/2026-11-29-session-5c8e65/txt/handoff.md
---

`peaks <cmd> --prompt "<multi-line text>"` fails with `InvalidBatchScriptArg` because the Windows `.cmd` shim cannot carry a newline in an argument (recorded as an open defect in `.peaks/docs/backlog.md` §7.12).

**Why:** the obvious workaround — a here-doc file piped into the flag — still ends up as one argv element with newlines and is refused.

**How to apply:** pass a ONE-LINE prompt that points at a brief file under `.peaks/_runtime/<sessionId>/dispatch/<rid>.md`, and let the sub-agent read the file. Then extract the CLI-generated full prompt from the dispatch record JSON (`.peaks/_sub_agents/<sid>/dispatch-<rid>-<ts>.json` → `data.toolCall.args.prompt`) into a file and hand the sub-agent a one-line instruction to read that too.
