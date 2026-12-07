// src/services/scan/orphan-scan-config.ts
//
// The file walk's roots and skip list, and the text patterns the orphan scan
// applies. One spelling of each rule, shared by every phase module.

export const DEFAULT_DIRS = ['src/cli', 'src/services', 'skills', 'tests'] as const;

// Top-level commands registered via `register*Commands(program)` are wired
// through the program constructor, not through string references. Skip orphan
// detection for them so sub-commands of these parents are not confused for
// top-level orphans.
export const PARENT_COMMANDS = new Set([
  'scan',
  'request',
  'session',
  'sub-agent',
  'openspec',
  'sop',
  'workspace',
  'qa',
  'sc',
  'txt',
  'code-review',
  'rd',
  'sh',
  'config',
  'audit',
  'codegraph',
  'context',
  'agent',
  'capability',
  'classify',
  'gstack',
  'gate',
  'hook',
  'hooks',
  'log',
  'loop',
  'memory',
  'perf',
  'playwright',
  'preferences',
  'project',
  'retrospective',
  'slice',
  'statusline',
  'workflow',
  'migrate',
  'mcp',
  'doctor',
  'help'
]);

export const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'coverage']);

export const EXPORT_FUNCTION_RE = /^export\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/gm;
export const EXPORT_CLASS_RE = /^export\s+class\s+([A-Za-z_$][\w$]*)/gm;
export const EXPORT_CONST_RE = /^export\s+const\s+([A-Za-z_$][\w$]*)/gm;
export const EXPORT_INTERFACE_RE = /^export\s+interface\s+([A-Za-z_$][\w$]*)/gm;
export const EXPORT_TYPE_RE = /^export\s+type\s+([A-Za-z_$][\w$]*)/gm;
export const EXPORT_ENUM_RE = /^export\s+enum\s+([A-Za-z_$][\w$]*)/gm;
// Default-export detection (anonymous forms skipped — no name to track).
export const EXPORT_DEFAULT_FUNCTION_RE =
  /^export\s+default\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/gm;
export const EXPORT_DEFAULT_CLASS_RE = /^export\s+default\s+class\s+([A-Za-z_$][\w$]*)/gm;

export const COMMAND_RE = /\.command\(\s*['"]([a-z][a-z0-9-]*)['"]/g;
// Re-export detection (`export { a, b } from './c'`).
export const RE_EXPORT_NAMED_RE = /export\s*\{([^}]+)\}\s*from\s*['"]([^'"]+)['"]/g;
export const RE_EXPORT_TYPE_RE = /export\s+type\s*\{([^}]+)\}\s*from\s*['"]([^'"]+)['"]/g;

export const NAMED_IMPORT_RE = /import\s*\{([^}]+)\}\s*from\s*['"]([^'"]+)['"]/g;
export const SIDE_EFFECT_IMPORT_RE = /import\s+['"]([^'"]+)['"]/g;

// The final alternative matches a literal `Z` — the same character the
// original pattern matched, since JavaScript regex has no `\Z` anchor.
export const TECH_DOC_API_SECTION_RE =
  /##\s*Existing API\s*\/\s*Component Inventory([\s\S]*?)(?=\n##\s|Z)/g;
