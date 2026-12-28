/** The jq filter requested with `--jq` or `-Q`/`--jq-raw`. */
export interface JqOption {
  /** The jq program. */
  readonly filter: string;
  /** Whether to print string results without quotes and escapes. */
  readonly raw: boolean;
}

/** Error thrown when jq cannot apply a filter to a document. */
export class JqFilterError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "JqFilterError";
  }
}

/** Applies a jq filter to JSON-LD documents and prints the results. */
export type JqPrinter = (
  document: unknown,
  write: (text: string) => Promise<void>,
) => Promise<void>;

/**
 * Loads jq and creates a printer for a filter.
 * @param option The filter and how to print its results.
 * @param separator The line to print between the results of adjacent
 *                  documents, if any.
 * @param writeDiagnostics Receives what jq writes to stderr without failing,
 *                         e.g. by `debug`.
 * @returns The printer.  It throws {@link JqFilterError} after printing the
 *          results jq produced before it failed.
 */
export async function createJqPrinter(
  option: JqOption,
  separator: string | undefined,
  writeDiagnostics: (text: string) => void,
): Promise<JqPrinter> {
  // Embeds the WebAssembly binary, so it is loaded only when a filter is used:
  const { loadJq } = await import("jq-wasm/inline");
  const jq = await loadJq();
  let printed = false;
  return async (document, write) => {
    let result: ReturnType<typeof jq.raw>;
    try {
      // "--" keeps a filter such as "-.size" from being read as a jq option.
      result = jq.raw(JSON.stringify(document), option.filter, ["-c", "--"]);
    } catch (error) {
      throw new JqFilterError(
        "jq stopped unexpectedly; it may have run out of memory.",
        { cause: error },
      );
    }
    const { stdout, stderr, exitCode } = result;
    // With -c, each result is one line, so no output means no results:
    if (stdout !== "") {
      const lines = stdout.split("\n");
      // Only strings are decoded, so that numbers stay as jq printed them:
      const output = option.raw
        ? lines.map((line) =>
            line.startsWith('"') ? (JSON.parse(line) as string) : line,
          )
        : lines;
      if (printed && separator != null) await write(`${separator}\n`);
      await write(`${output.join("\n")}\n`);
      printed = true;
    }
    if (exitCode !== 0) {
      throw new JqFilterError(stderr || `jq exited with code ${exitCode}.`);
    }
    if (stderr !== "") writeDiagnostics(`${stderr}\n`);
  };
}
