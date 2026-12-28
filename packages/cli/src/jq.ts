import process from "node:process";
import { describeError } from "./utils.ts";

/** A jq filter given on the command line. */
export interface JqOption {
  /** Whether to print string results as JSON or without quoting. */
  readonly mode: "json" | "raw";
  readonly expression: string;
}

/** What applying a filter to a document produced. */
export interface JqResult {
  /** The results, each of which ends with a newline.  Empty if none. */
  readonly output: string;
  /** What a successful filter wrote to stderr, which is *not* escaped. */
  readonly messages: string;
  /** Why the filter failed, which is *not* escaped, or `undefined`. */
  readonly failure?: string;
}

/** A jq filter that has been compiled successfully. */
export interface JqFilter {
  /**
   * Applies the filter to a JSON document.  A failure is returned rather than
   * thrown, since the results before it are still to be printed.  Do not use
   * the filter after a failure, which can leave the engine broken.
   */
  apply(document: unknown): JqResult;
}

/** The part of the jq-wasm API that this module relies on. */
export interface JqEngine {
  raw(
    input: string,
    query: string,
    flags?: string[],
  ): {
    readonly stdout: string;
    readonly stderr: string;
    readonly exitCode: number;
  };
}

/** Error thrown when a filter cannot be prepared. */
export class JqFilterError extends Error {
  readonly reason: "load" | "compile";
  /** The cause in detail, which is *not* escaped. */
  readonly detail: string;
  constructor(
    reason: "load" | "compile",
    detail: string,
    options?: ErrorOptions,
  ) {
    super(
      reason === "load"
        ? "Failed to load the jq engine."
        : "Invalid jq filter.",
      options,
    );
    this.name = "JqFilterError";
    this.reason = reason;
    this.detail = detail;
  }
}

// jq-wasm embeds a WebAssembly binary of over a megabyte, so it is loaded only
// when a filter is given.
async function loadEngine(): Promise<JqEngine> {
  const { loadJq } = await import("jq-wasm/inline");
  return await loadJq();
}

/**
 * Runs a synchronous function with the default action for `SIGINT`.
 *
 * JavaScript signal listeners cannot run while a filter does, and having any
 * of them (`ora` leaves one) disables the default action, so Ctrl-C could not
 * stop a filter that never ends.
 */
function withDefaultSigint<T>(run: () => T): T {
  const listeners = process.rawListeners(
    "SIGINT",
  ) as (NodeJS.SignalsListener & {
    readonly listener?: NodeJS.SignalsListener;
  })[];
  process.removeAllListeners("SIGINT");
  try {
    return run();
  } finally {
    for (const listener of listeners) {
      // Listeners added through once() are wrapped.
      if (typeof listener.listener === "function") {
        process.once("SIGINT", listener.listener);
      } else {
        process.on("SIGINT", listener);
      }
    }
  }
}

function runEngine(
  engine: JqEngine,
  getInput: () => string,
  expression: string,
): { stdout: string; stderr: string; failure?: string } {
  try {
    const input = getInput();
    const { stdout, stderr, exitCode } = withDefaultSigint(() =>
      // Without "--", an expression like "--help" would be taken as an option.
      engine.raw(input, expression, ["-c", "--"]),
    );
    if (exitCode === 0) return { stdout, stderr };
    const failure =
      stderr === "" ? `jq exited with status ${exitCode}.` : stderr;
    return { stdout, stderr, failure };
  } catch (error) {
    // A deeply nested document or filter can exhaust the stack of either
    // JavaScript or the engine, which then aborts.
    return { stdout: "", stderr: "", failure: describeError(error) };
  }
}

function formatResults(stdout: string, mode: JqOption["mode"]): string {
  if (stdout === "") return "";
  if (mode === "json") return `${stdout}\n`;
  // The engine trims its output, so jq's own -r option would lose leading and
  // trailing whitespace.  Instead, unquote compact JSON, which has one result
  // per line.  A line starting with a quote is always a whole string.  Leave
  // others as they are, since parsing could change numbers.
  return stdout
    .split("\n")
    .map((line) => `${line.startsWith('"') ? JSON.parse(line) : line}\n`)
    .join("");
}

/**
 * Loads the jq engine and compiles a filter without running it.
 * @param option The filter to compile.
 * @param load The function to load the engine with, replaceable for testing.
 * @returns The compiled filter.
 * @throws {JqFilterError} If the engine cannot be loaded, or the filter
 *                         is invalid.
 */
export async function loadJqFilter(
  option: JqOption,
  load: () => Promise<JqEngine> = loadEngine,
): Promise<JqFilter> {
  const { expression, mode } = option;
  let engine: JqEngine;
  try {
    engine = await load();
  } catch (error) {
    throw new JqFilterError("load", describeError(error), { cause: error });
  }
  // With no input, jq compiles the filter but has nothing to run it on.
  const { failure } = runEngine(engine, () => "", expression);
  if (failure != null) throw new JqFilterError("compile", failure);
  return {
    apply(document) {
      const { stdout, stderr, failure } = runEngine(
        engine,
        () => JSON.stringify(document),
        expression,
      );
      const output = formatResults(stdout, mode);
      return failure == null
        ? { output, messages: stderr }
        : { output, messages: "", failure };
    },
  };
}
