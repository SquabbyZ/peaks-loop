/**
 * The repo's slice-id control — no separator, no drive, no `..`, non-empty, and
 * not a bare `.`/`..`. Exported so the slice-id axis has ONE control shared by
 * every command that turns a caller-supplied slice id into a path; a second
 * copy of this regex would decide the axis twice.
 */
export const SLICE_ID_PATTERN = /^(?!\.{1,2}$)[A-Za-z0-9._-]+$/;
