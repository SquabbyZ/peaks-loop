---
name: an-over-cap-file-cannot-grow-pay-for-new-lines-by-extracting
description: An over-cap file cannot grow — pay for new lines by extracting
metadata:
  type: lesson
  sourceArtifact: .peaks/_runtime/2026-11-29-session-5c8e65/txt/handoff.md
---

In peaks-loop the `src/` file-size cap is 300 raw lines (`split('\n').length`, i.e. `wc -l` + 1) from `src/services/scan/file-size-policy.ts`, and `.husky/peaks-gate-baseline.mjs` REFUSES any regeneration that raises `ceilings.fileSizeExcessLines`.

**Why:** a slice that adds lines to an already-over-cap file raises the whole-tree excess and the ratchet refuses the write, so the commit cannot be made green by any legitimate route.

**How to apply:** before adding code to a file, measure it (`fs.readFileSync(f,'utf8').split('\n').length`). If it is near or over 300, put the new logic in a NEW module and, if needed, extract an existing cohesive helper out of the big file so its line count does not increase. In this job `dispatch-record-writer.ts` was 780 lines; the slice reached the budget by moving `pickControlFields` and `writeAtomic` into two new files (780 → 751) and the baseline then descended 21157 → 21149.
