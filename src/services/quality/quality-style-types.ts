/**
 * Style-check summary types, kept apart from the shared quality types so the
 * central module stays under the source line cap.
 */

export type StyleAllowlistSummary = {
  readonly file: string;
  readonly selector: string;
  readonly property: string | null;
  readonly value: string;
  readonly owner: string;
  readonly reason: string;
  readonly expiresAt: string;
};

export type StyleSummary = {
  readonly scannedFiles: number;
  readonly tokenRulesVersion: string;
  readonly allowlistFile: string;
  readonly validAllowlistEntries: readonly StyleAllowlistSummary[];
};
