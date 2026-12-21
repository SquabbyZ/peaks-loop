# B-side form interaction reference (reference only)

Use for business / enterprise forms (multi-field data entry with approval, budget or
business rules). Skip for a single-field form or a read-only page.

Source: 大皮不皮, 《B端表单交互设计SOP：实时校验、字段联动、错误定位直接抄》 (2026-12-20)
https://mp.weixin.qq.com/s/F5L-_TfP4UmmazGt2hhWcg — one author's SOP; its case
figures (pass rate, fill time) are the author's and are not independently verified.

## 1. Validation timing

Three timings; choose per field instead of blur-validating everything:

- **Blur validation** — light rules: required, format, length. Feedback as the user leaves
  the field.
- **Debounced input validation** — rules that call the backend, such as "is this code
  already used" or "is the supplier in the approved list": debounce 300–500 ms instead of
  firing on every blur.
- **Submit validation** — the fallback for cross-field business rules (budget balance,
  purchase cap).

Every field states its validation timing and rule source. Error copy says three things:
what is wrong, why, and how to fix it. Put the message beside the field; do not let the
page jump. On submit failure, show a top summary with the error count and anchor jumps to
the fields, plus the inline message under each field.

## 2. Field linkage matrix

Linkage is a constraint between business objects, not ad-hoc script per field. Record for
each link:

- source field → target field;
- trigger condition (equals, contains, non-empty, in range);
- action (show, hide, assign, clear, filter options);
- **reverse rule** — when the source is changed or cleared, is the target reset? A link
  that only defines the forward direction leaves stale values behind (clear the supplier,
  and the payment terms stay).

Avoid cyclic linkage (A controls B's visibility and B controls A's). One source change can
touch several fields, so draw the linkage chain in the PRD instead of letting each
developer read it differently.

## 3. Error localization

For a long form: top error summary (how many, which) → anchor jump to the field → inline
error text. Priority: blocking rules first (required, permission, budget), then format and
range. Error text uses user language, not field codes ("请选择核算单元", not
"字段 F001 不可为空").

## 4. Draft saving

Local draft for light forms (restore after refresh or accidental close); server draft for
long forms and cross-device / multi-role collaboration. Define the trigger (manual +
auto-save throttled, e.g. save when idle ≥30 s and content changed), what is saved, what
happens when saving fails, and the cleanup period. On restore, show the last saved time
and ask whether to continue; if the record was submitted or changed by someone else,
show a conflict and do not overwrite.

## 5. Step forms

Steps are business stages, not one long form split into pages. Validate the current step
before moving on, keep earlier steps' data, allow going back without losing later steps,
and show a summary preview before final submit. Warn before leaving with unsaved changes;
define cross-step temporary storage so a refresh does not wipe earlier steps.

## 6. What the PRD must carry

Write each field's validation timing and rule source, its linkage (including the reverse
rule), the error display, the draft rule and the step storage into the PRD — not only the
field name, required flag and type.

## 7. Check before handoff

- Does every remote validation rule have a debounce instead of blur?
- Does every linkage have a reverse rule, and is there a cycle check?
- Does a submit failure give a count, an anchor and inline messages?
- Does a draft survive refresh, and does a conflict not overwrite?
- Does a step form keep previous data and show a summary before submit?
