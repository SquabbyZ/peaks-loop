/**
 * The one request-id shape rule — a LEAF module, deliberately import-free.
 *
 * `request-artifact-service.ts` exports it for historical callers, but that
 * module statically reaches the prerequisite table (and therefore the
 * back-compat readers). A leaf that needs only the pattern must not pull that
 * whole chain in: doing so closed a module-init cycle in the 4.6.4 governance
 * batch (`request-prereq-na-command` → `prereq-na-store` →
 * `request-artifact-service` → `artifact-prerequisites` → `backcompat-*` →
 * `prereq-na-store`), and `request-retag-command` read
 * `VALID_REQUEST_TYPES` while it was still undefined.
 *
 * A request id is a single path segment: it starts alphanumeric and then
 * allows letters, digits, dots, underscores and dashes. Anything that builds a
 * filename from one must test it against this first.
 */
export const REQUEST_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
