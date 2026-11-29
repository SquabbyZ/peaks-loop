---
name: a-component-is-not-a-feature-until-its-production-caller-supplies-real-data
description: A component is not a feature until its production caller supplies real data
metadata:
  type: lesson
  sourceArtifact: .peaks/_runtime/2026-11-29-session-5c8e65/txt/handoff-24h.md
---

In the criteria-injection work, three slices shipped with green tests — storage, formatting, and the prompt-injection seam — yet production injected nothing, because `dispatch-from-dag.ts` passed a hardcoded `criteria: []`. Every unit test passed; only an end-to-end `--from-dag` dry run exposed it.

**Why:** each slice's tests exercised its own function with data the test supplied. None asserted that the *production call site* passes real data, so the last mile stayed unowned.

**How to apply:** after wiring a new capability into an existing pipeline, run the real command once with a seeded input and grep the output for the effect. When writing a dispatch brief, name the production call site explicitly ("replace the hardcoded `[]`") instead of only the new module. A green suite proves the component; only the real run proves the wiring.
