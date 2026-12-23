export interface LanguageAdapter {
  /** Language id used in submissions (e.g. "python3"). */
  readonly id: string;
  /** File name inside the sandbox box (e.g. "main.py"). */
  readonly sourceFilename: string;
  /** Command (argv) that checks the source without executing user code. */
  syntaxCheck(sourcePath: string): string[];
  /** Command (argv) that runs the program. */
  run(sourcePath: string): string[];
  /** Extra environment variables passed into the sandbox. */
  readonly env?: Record<string, string>;
}
