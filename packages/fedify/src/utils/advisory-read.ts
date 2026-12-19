import { raceWithDocumentLoaderAbort } from "@fedify/vocab-runtime/internal";

const ADVISORY_READ_TIMEOUT = 100;

/** Bounds the wait for an optional storage read, including any follow-up reads. */
export async function readAdvisory<T>(
  read: (signal: AbortSignal) => Promise<T>,
  maxWait = ADVISORY_READ_TIMEOUT,
): Promise<T | undefined> {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    Math.min(maxWait, ADVISORY_READ_TIMEOUT),
  );
  try {
    return await raceWithDocumentLoaderAbort(
      read(controller.signal),
      controller.signal,
    );
  } catch (error) {
    if (!controller.signal.aborted) throw error;
  } finally {
    clearTimeout(timer);
  }
}
