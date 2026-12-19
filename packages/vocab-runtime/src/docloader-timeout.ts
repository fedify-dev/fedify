import { getLogger } from "@logtape/logtape";
import type { DocumentLoader } from "./docloader.ts";
import { FetchError } from "./request.ts";

export const DEFAULT_DOCUMENT_LOADER_TIMEOUT = 10_000;
export const MAX_DOCUMENT_LOADER_TIMEOUT = 2_147_483_647;

export function resolveDocumentLoaderTimeout(
  timeout: number | null | undefined,
): number | null {
  if (timeout === undefined) return DEFAULT_DOCUMENT_LOADER_TIMEOUT;
  if (timeout === null) return null;
  if (
    typeof timeout !== "number" ||
    !Number.isFinite(timeout) ||
    timeout <= 0
  ) {
    throw new RangeError(
      "The document loader timeout must be a positive finite number of milliseconds.",
    );
  }
  const ms = Math.ceil(timeout);
  if (ms > MAX_DOCUMENT_LOADER_TIMEOUT) {
    throw new RangeError(
      `The document loader timeout must not exceed ${MAX_DOCUMENT_LOADER_TIMEOUT} ms.`,
    );
  }
  return ms;
}

/** Stops waiting for work that may not observe an abort signal itself. */
export async function raceWithDocumentLoaderAbort<T>(
  work: Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  let onAbort!: () => void;
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) onAbort();
  });
  try {
    return await Promise.race([aborted, work]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

export function withDocumentLoaderTimeout(
  load: DocumentLoader,
  timeout: number | null,
): DocumentLoader {
  return async (url, options) => {
    const callerSignal = options?.signal;
    callerSignal?.throwIfAborted();
    if (timeout === null) {
      if (callerSignal == null) return load(url, options);
      const signal =
        typeof AbortSignal.any === "function"
          ? AbortSignal.any([callerSignal])
          : callerSignal;
      return raceWithDocumentLoaderAbort(
        load(url, { ...options, signal }),
        signal,
      );
    }
    const controller = new AbortController();
    const timeoutReason = new DOMException(
      `The document loader timed out after ${timeout} ms.`,
      "TimeoutError",
    );
    const timer = setTimeout(() => controller.abort(timeoutReason), timeout);
    // A dependent signal observes cancellation independently of event listeners
    // on the caller's signal.  Older runtimes use explicit forwarding.
    const signal =
      callerSignal != null && typeof AbortSignal.any === "function"
        ? AbortSignal.any([callerSignal, controller.signal])
        : controller.signal;
    const forwardedCaller =
      signal === controller.signal ? callerSignal : undefined;
    const onCallerAbort = () => controller.abort(callerSignal?.reason);
    forwardedCaller?.addEventListener("abort", onCallerAbort, { once: true });
    try {
      return await raceWithDocumentLoaderAbort(
        load(url, { ...options, signal }),
        signal,
      );
    } catch (error) {
      if (error !== timeoutReason) throw error;
      getLogger(["fedify", "runtime", "docloader"]).error(
        "Timed out after {timeout} ms while fetching a document",
        { timeout },
      );
      const failure = new FetchError(url, `Timed out after ${timeout} ms`);
      failure.cause = timeoutReason;
      throw failure;
    } finally {
      clearTimeout(timer);
      forwardedCaller?.removeEventListener("abort", onCallerAbort);
    }
  };
}
