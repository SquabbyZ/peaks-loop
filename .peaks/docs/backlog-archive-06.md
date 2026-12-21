## 5. Method notes (carried forward, not defects)

Three habits from this session that found things nothing else found. They are listed because each one produced a
finding that had survived every test, every CI run, and every prior review.

1. **Try to make it red, then try to make it miss.** A guard proven falsifiable is not yet a guard proven adequate.
   The `package.json#files` gap was found by a THIRD mutation, after two had already reddened the guard.
2. **Recover the deleted test from git before deciding what a module meant.** Twice (`f17aa377^`, and G15's
   `release-state.test.ts`) the author's original assertions contradicted the surviving prose, and in both cases the
   test was right. A module's intent dies with its tests; half of it is recoverable from history.
3. **When a claim cites a past incident, read the incident.** A fix was once declined by citing 4.0.48 — which
   records two slices overwriting the same rid-less `.peaks/_runtime/` artifact path, not two edits to a tracked
   test file. The citation looked rigorous and was never checked.

---
