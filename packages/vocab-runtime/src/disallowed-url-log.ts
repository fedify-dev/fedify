import { NonPublicAccessError, type UrlError } from "./url.ts";

/**
 * The message template and the properties of a log record about a URL that
 * the SSRF protection rejected.
 * @internal
 */
export interface DisallowedUrlLog {
  /** The LogTape message template. */
  readonly message: string;
  /** The properties of the log record. */
  readonly properties: Record<string, unknown>;
}

/**
 * Describes the rejection of a URL, so that every place that makes requests
 * logs it the same way.  The caller chooses the logger and the level.
 *
 * If the error tells which address was rejected, the message includes it,
 * since text formatters do not print properties that the message does not
 * refer to.
 * @param url The rejected URL.
 * @param error The error describing why the URL was rejected.
 * @returns The message template and the properties to log.
 * @internal
 */
export function describeDisallowedUrl(
  url: string,
  error: UrlError,
): DisallowedUrlLog {
  if (!(error instanceof NonPublicAccessError)) {
    return {
      message: "Disallowed private URL: {url}",
      properties: { url, error },
    };
  }
  const { hostname, address, source, reason } = error;
  return {
    message:
      "Disallowed private URL: {url} (address: {address}, source: {source})",
    properties: { url, error, hostname, address, source, reason },
  };
}
