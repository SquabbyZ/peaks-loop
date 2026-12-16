/**
 * Types for the quality toolchain adapters and the tool doctor.
 *
 * These tools are supplemental: a run produces its own evidence document and
 * never changes a check score or a release verdict. The doctor reports what is
 * available; it never installs anything.
 */

export const QUALITY_TOOL_DOCTOR_SCHEMA = 'quality-tool-doctor/1' as const;
export const QUALITY_TOOL_RUN_SCHEMA = 'quality-tool-run/1' as const;

export type QualityToolId =
  | 'lighthouse'
  | 'autocannon'
  | 'hoppscotch'
  | 'e2e'
  | 'midscene'
  | 'clipy'
  | 'jmeter'
  | 'locust'
  | 'testsprite'
  | 'moli';

/** Required tools block; optional tools and recipes never do. */
export type QualityToolKind = 'required' | 'optional' | 'recipe';

/** A tool/session probe either produced a version or a named reason. */
export type ToolProbeResult =
  { readonly ok: true; readonly version: string } | { readonly ok: false; readonly reason: string };

export type ToolDoctorStatus = 'ready' | 'not-run';
export type ToolRowStatus = 'ready' | 'blocked' | 'not-run';

/** One definition the doctor and the wrappers read. */
export type QualityToolDefinition = {
  readonly id: QualityToolId;
  readonly label: string;
  readonly kind: QualityToolKind;
  /** True when running the tool reaches a model or a cloud service. */
  readonly external: boolean;
  readonly packageName?: string;
  /** The package-relative bin path a wrapper executes. */
  readonly bin?: string;
  /** External commands probed rather than packages (e.g. jmeter, chrome). */
  readonly command?: readonly string[];
  readonly installPackage?: string;
  readonly installVersion?: string;
  readonly remediation: string;
};

export type ToolDoctorRow = {
  readonly id: QualityToolId;
  readonly label: string;
  readonly kind: QualityToolKind;
  readonly external: boolean;
  readonly status: ToolRowStatus;
  readonly version: string | null;
  readonly remediation: string;
};

export type ToolDoctorReport = {
  readonly schemaVersion: typeof QUALITY_TOOL_DOCTOR_SCHEMA;
  readonly status: ToolDoctorStatus;
  readonly summary: string;
  readonly rows: readonly ToolDoctorRow[];
  readonly checkedAt: string;
};

export type ToolRunStatus = 'pass' | 'not-run' | 'blocked';

/** Clipy read actions the screen-evidence wrapper may run. */
export type ClipyScreenAction =
  | 'list'
  | 'search'
  | 'show'
  | 'context'
  | 'summary'
  | 'transcript'
  | 'moments'
  | 'diagnostics'
  | 'interactions'
  | 'recheck'
  | 'memory-search'
  | 'context-read';

export type ScreenRunMeta = {
  readonly action: string;
  readonly subject: string | null;
};

export type ToolRunReport = {
  readonly schemaVersion: typeof QUALITY_TOOL_RUN_SCHEMA;
  readonly tool: { readonly id: QualityToolId; readonly version: string | null };
  /** Present for the Clipy screen-evidence adapter: which read action and subject ran. */
  readonly screen?: ScreenRunMeta;
  readonly status: ToolRunStatus;
  readonly exitCode: number | null;
  readonly reasonCode: string | null;
  readonly message: string;
  readonly evidencePath: string | null;
  /** Project-relative path of the run's captured stdout, or null. */
  readonly outputPath: string | null;
  readonly startedAt: string;
  readonly finishedAt: string;
};

export type ToolProcessResult = {
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
};

export type ToolProcessRunner = (input: {
  readonly executable: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly timeoutMs: number;
  /** When set, the child gets exactly this environment; absent inherits. */
  readonly env?: NodeJS.ProcessEnv;
}) => Promise<ToolProcessResult>;

export type ToolProbeDependencies = {
  readonly packageVersion: (packageName: string) => ToolProbeResult;
  readonly commandVersion: (command: readonly string[]) => ToolProbeResult;
  readonly chromeVersion: () => ToolProbeResult;
  readonly now: () => string;
};

/** Options accepted by the three adapters; each adapter validates its subset. */
export type ToolRunOptions = {
  readonly input?: string | undefined;
  readonly collection?: string | undefined;
  readonly env?: string | undefined;
  readonly junit?: string | undefined;
  readonly delayMs?: number | undefined;
  readonly iterations?: number | undefined;
  readonly files?: readonly string[] | undefined;
  readonly config?: string | undefined;
  readonly grep?: string | undefined;
  readonly tag?: string | undefined;
  readonly headed?: boolean | undefined;
  readonly resultDir?: string | undefined;
  readonly reporter?: string | undefined;
  readonly allowExternal?: boolean | undefined;
  readonly reuse?: string | undefined;
  readonly screenAction?: ClipyScreenAction | undefined;
  readonly recording?: string | undefined;
  readonly query?: string | undefined;
  readonly url?: string | undefined;
  readonly marksOnly?: boolean | undefined;
  readonly errorsOnly?: boolean | undefined;
  readonly consoleLogs?: boolean | undefined;
  readonly networkOnly?: boolean | undefined;
  readonly httpStatus?: string | undefined;
  readonly interactionTypes?: string | undefined;
  readonly plan?: boolean | undefined;
  readonly noUpload?: boolean | undefined;
  readonly limit?: number | undefined;
  readonly bundlePath?: string | undefined;
};

export type ToolAdapterId = 'hoppscotch' | 'e2e' | 'midscene' | 'clipy';

/** The recipe rows the doctor prints without probing a package. */
export const TOOL_RECIPE_IDS: readonly QualityToolId[] = ['testsprite', 'moli'];
