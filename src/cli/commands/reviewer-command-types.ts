/** Shared option shapes for the `peaks reviewer` subcommands. */
export type ConfigPathOptions = { config?: string; json?: boolean; project?: string };

export type RunOptions = ConfigPathOptions & {
  rid?: string;
  write?: boolean;
  sessionId?: string;
};

export function isJson(options: ConfigPathOptions): boolean {
  return options.json === true;
}
