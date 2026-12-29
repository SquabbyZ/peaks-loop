/**
 * Deterministic language/framework → ECC coding capability mapping.
 *
 * Keys are the OCR-routed language names (`languageForPath`) or the framework
 * names `detectEccCodingSelection` emits. A value names the ECC `rules/<dir>`
 * directories and `agents/<name>.md` files that cover it; the composer filters
 * both against what the installed `ecc-universal` package actually ships.
 */

export interface EccCapability {
  readonly ruleDirs: readonly string[];
  readonly agents: readonly string[];
}

/**
 * Language → ECC capability. Languages without a dedicated ECC surface
 * (`c`, `objc`, `shell`, …) are intentionally absent: the composer treats a
 * missing entry as `{ ruleDirs: [], agents: [] }`, so the common rules still
 * apply while nothing language-specific is claimed.
 */
export const ECC_LANGUAGE_CAPABILITIES: Readonly<Record<string, EccCapability>> = {
  typescript: { ruleDirs: ['typescript'], agents: ['typescript-reviewer'] },
  javascript: { ruleDirs: ['typescript'], agents: ['typescript-reviewer'] },
  python: { ruleDirs: ['python'], agents: ['python-reviewer'] },
  go: { ruleDirs: ['golang'], agents: ['go-reviewer', 'go-build-resolver'] },
  java: { ruleDirs: ['java'], agents: ['java-reviewer', 'java-build-resolver'] },
  kotlin: { ruleDirs: ['kotlin'], agents: ['kotlin-reviewer', 'kotlin-build-resolver'] },
  rust: { ruleDirs: ['rust'], agents: ['rust-reviewer', 'rust-build-resolver'] },
  cpp: { ruleDirs: ['cpp'], agents: ['cpp-reviewer', 'cpp-build-resolver'] },
  csharp: { ruleDirs: ['csharp'], agents: ['csharp-reviewer'] },
  fsharp: { ruleDirs: ['fsharp'], agents: ['fsharp-reviewer'] },
  dart: { ruleDirs: ['dart'], agents: ['flutter-reviewer', 'dart-build-resolver'] },
  php: { ruleDirs: ['php'], agents: ['php-reviewer'] },
  ruby: { ruleDirs: ['ruby'], agents: [] },
  swift: { ruleDirs: ['swift'], agents: ['swift-reviewer', 'swift-build-resolver'] },
  perl: { ruleDirs: ['perl'], agents: [] },
  vue: { ruleDirs: ['vue'], agents: ['vue-reviewer'] },
  arkts: { ruleDirs: ['arkts'], agents: [] },
  sql: { ruleDirs: [], agents: ['database-reviewer'] },
  prisma: { ruleDirs: [], agents: ['database-reviewer'] }
};

/** Framework → ECC capability (detected from project manifests or file hints). */
export const ECC_FRAMEWORK_CAPABILITIES: Readonly<Record<string, EccCapability>> = {
  react: { ruleDirs: ['react'], agents: ['react-reviewer', 'react-build-resolver'] },
  'react-native': {
    ruleDirs: ['react-native'],
    agents: ['react-reviewer', 'react-build-resolver']
  },
  angular: { ruleDirs: ['angular'], agents: [] },
  nuxt: { ruleDirs: ['nuxt'], agents: ['vue-reviewer'] },
  vue: { ruleDirs: ['vue'], agents: ['vue-reviewer'] },
  web: { ruleDirs: ['web'], agents: [] },
  django: { ruleDirs: ['python'], agents: ['django-reviewer', 'django-build-resolver'] },
  fastapi: { ruleDirs: ['python'], agents: ['fastapi-reviewer'] },
  pytorch: { ruleDirs: ['python'], agents: ['pytorch-build-resolver'] }
};

/** Language → ECC coding skill names (filtered to installed skills by the composer). */
export const ECC_SKILLS_BY_LANGUAGE: Readonly<Record<string, readonly string[]>> = {
  typescript: ['coding-standards', 'backend-patterns', 'frontend-patterns'],
  javascript: ['coding-standards', 'backend-patterns', 'frontend-patterns'],
  python: ['python-patterns', 'python-testing'],
  go: ['golang-patterns', 'golang-testing'],
  java: ['java-coding-standards'],
  kotlin: ['kotlin-patterns', 'kotlin-testing'],
  rust: ['rust-patterns', 'rust-testing'],
  cpp: ['cpp-coding-standards', 'cpp-testing'],
  csharp: ['csharp-testing', 'dotnet-patterns'],
  fsharp: ['fsharp-testing'],
  dart: ['dart-flutter-patterns'],
  php: ['laravel-patterns'],
  ruby: ['rails-patterns'],
  swift: ['swiftui-patterns'],
  perl: ['perl-patterns', 'perl-testing'],
  sql: ['postgres-patterns', 'prisma-patterns'],
  prisma: ['postgres-patterns', 'prisma-patterns']
};

/** Framework → ECC coding skill names (filtered to installed skills by the composer). */
export const ECC_SKILLS_BY_FRAMEWORK: Readonly<Record<string, readonly string[]>> = {
  react: ['react-patterns', 'react-testing', 'react-performance'],
  'react-native': ['react-native-patterns']
};

/** Language capability entry, or the empty capability for an unmapped language. */
export function languageCapability(language: string): EccCapability {
  return ECC_LANGUAGE_CAPABILITIES[language] ?? { ruleDirs: [], agents: [] };
}

/** Framework capability entry, or the empty capability for an unmapped framework. */
export function frameworkCapability(framework: string): EccCapability {
  return ECC_FRAMEWORK_CAPABILITIES[framework] ?? { ruleDirs: [], agents: [] };
}
