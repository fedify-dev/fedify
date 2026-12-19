import { getLogger } from "@logtape/logtape";
import { type Span, SpanKind, SpanStatusCode, trace } from "@opentelemetry/api";
import metadata from "../deno.json" with { type: "json" };
import { MAX_BODY_SIZE, readBoundedText } from "./body.ts";
import {
  resolveDocumentLoaderTimeout,
  withDocumentLoaderTimeout,
} from "./docloader-timeout.ts";
import preloadedContexts from "./contexts.ts";
import { HttpHeaderLink } from "./link.ts";
import {
  openDirectFetch,
  openPublicFetch,
  type PublicFetchSession,
} from "./public-fetch.ts";
import {
  createActivityPubRequest,
  FetchError,
  type GetUserAgentOptions,
  logRequest,
} from "./request.ts";
import { UrlError } from "./url.ts";

const logger = getLogger(["fedify", "runtime", "docloader"]);
const DEFAULT_MAX_REDIRECTION = 20;

/**
 * A remote JSON-LD document and its context fetched by
 * a {@link DocumentLoader}.
 */
export interface RemoteDocument {
  /**
   * The URL of the context document.
   */
  contextUrl: string | null;

  /**
   * The fetched JSON-LD document.
   */
  document: unknown;

  /**
   * The URL of the fetched document.
   */
  documentUrl: string;
}

/**
 * Options for {@link DocumentLoader}.
 * @since 1.8.0
 */
export interface DocumentLoaderOptions {
  /**
   * An `AbortSignal` for cancellation.
   * @since 1.8.0
   */
  signal?: AbortSignal;
}

/**
 * A JSON-LD document loader that fetches documents from the Web.
 * @param url The URL of the document to load.
 * @param options The options for the document loader.
 * @returns The loaded remote document.
 */
export type DocumentLoader = (
  url: string,
  options?: DocumentLoaderOptions,
) => Promise<RemoteDocument>;

/**
 * A factory function that creates a {@link DocumentLoader} with options.
 * @param options The options for the document loader.
 * @returns The document loader.
 * @since 1.4.0
 */
export type DocumentLoaderFactory = (
  options?: DocumentLoaderFactoryOptions,
) => DocumentLoader;

/**
 * Options for {@link DocumentLoaderFactory}.
 * @see {@link DocumentLoaderFactory}
 * @see {@link AuthenticatedDocumentLoaderFactory}
 * @since 1.4.0
 */
export interface DocumentLoaderFactoryOptions {
  /**
   * Whether to allow fetching private network addresses.
   * Turned off by default.
   * @default `false``
   */
  allowPrivateAddress?: boolean;

  /**
   * Options for making `User-Agent` string.
   * If a string is given, it is used as the `User-Agent` header value.
   * If an object is given, it is passed to {@link getUserAgent} function.
   */
  userAgent?: GetUserAgentOptions | string;

  /**
   * The maximum number of redirections to follow.
   * @default `20`
   * @since 2.2.0
   */
  maxRedirection?: number;

  /**
   * The deadline in milliseconds for one call of a built-in loader, including
   * redirects, alternate documents, retries, and reading the response body.
   * Defaults to 10,000 milliseconds.  Set to `null` to disable the deadline.
   * A timeout throws a {@link FetchError} whose cause is a `TimeoutError`.
   * @since 2.0.37
   */
  timeout?: number | null;
}

/**
 * A factory function that creates an authenticated {@link DocumentLoader} for
 * a given identity.  This is used for fetching documents that require
 * authentication.
 * @param identity The identity to create the document loader for.
 *                 The actor's key pair.
 * @param options The options for the document loader.
 * @returns The authenticated document loader.
 * @since 0.4.0
 */
export type AuthenticatedDocumentLoaderFactory = (
  identity: { keyId: URL; privateKey: CryptoKey },
  options?: DocumentLoaderFactoryOptions,
) => DocumentLoader;

/**
 * Gets a {@link RemoteDocument} from the given response.
 * @param url The URL of the document to load.
 * @param response The response to get the document from.
 * @param fetch The function to fetch the document.  It is called with the URL
 *              of an alternate document, if any, after the response body has
 *              been either read or its cancellation has been started.
 * @param signal An optional signal for cancelling the response body read.
 * @returns The loaded remote document.
 * @throws {FetchError} If the response is not OK.
 * @internal
 */
export async function getRemoteDocument(
  url: string,
  response: Response,
  fetch: (
    url: string,
    options?: DocumentLoaderOptions,
  ) => Promise<RemoteDocument>,
  signal?: AbortSignal,
): Promise<RemoteDocument> {
  const result = await parseRemoteDocument(url, response, signal);
  signal?.throwIfAborted();
  if ("alternate" in result) return await fetch(result.alternate);
  return result.document;
}

/**
 * Starts cancelling the body of a response without waiting for it to settle.
 * The cancellation of a branch of a tee (e.g., a body cloned by a fetch mock)
 * settles only after the other branch is cancelled too, per the Streams
 * standard, so awaiting it could block forever.  Failures are only logged.
 * @param response The response whose body is cancelled.
 * @param url The URL of the response, for logging.
 */
function cancelResponseBody(response: Response, url: string): void {
  response.body?.cancel().catch((error) => {
    logger.debug(
      "Failed to cancel the response body from {url}: {error}",
      { url, error },
    );
  });
}

/**
 * The result of {@link parseRemoteDocument}: either the loaded document, or
 * the URL of an alternate document to load instead.
 */
type ParsedRemoteDocument =
  | { readonly document: RemoteDocument }
  | { readonly alternate: string };

/**
 * Gets a {@link RemoteDocument} from the given response, or the URL of an
 * alternate document to load instead.  When an alternate document is found,
 * the response body has been either read or its cancellation has been started
 * (without waiting for it), so that the alternate document can be loaded after
 * the response's session is closed.
 * @param url The URL of the document to load.
 * @param response The response to get the document from.
 * @returns The loaded remote document, or the alternate document URL.
 * @throws {FetchError} If the response is not OK.
 */
async function parseRemoteDocument(
  url: string,
  response: Response,
  signal?: AbortSignal,
): Promise<ParsedRemoteDocument> {
  // Since the response URL is an IP address URL on runtimes that pin
  // connections, the request URL is used instead:
  signal?.throwIfAborted();
  const documentUrl = url;
  const docUrl = new URL(documentUrl);
  if (!response.ok) {
    logger.error(
      "Failed to fetch document: {status} {url} {headers}",
      {
        status: response.status,
        url: documentUrl,
        headers: Object.fromEntries(response.headers.entries()),
      },
    );
    throw new FetchError(
      documentUrl,
      `HTTP ${response.status}: ${documentUrl}`,
      response.clone(),
    );
  }
  const contentType = response.headers.get("Content-Type");
  const jsonLd = contentType == null ||
    contentType === "application/activity+json" ||
    contentType.startsWith("application/activity+json;") ||
    contentType === "application/ld+json" ||
    contentType.startsWith("application/ld+json;");
  const linkHeader = response.headers.get("Link");
  let contextUrl: string | null = null;
  if (linkHeader != null) {
    let link: HttpHeaderLink;
    try {
      link = new HttpHeaderLink(linkHeader);
    } catch (e) {
      if (e instanceof SyntaxError) {
        link = new HttpHeaderLink();
      } else {
        throw e;
      }
    }
    if (jsonLd) {
      const entries = link.getByRel("http://www.w3.org/ns/json-ld#context");
      for (const [uri, params] of entries) {
        if ("type" in params && params.type === "application/ld+json") {
          contextUrl = uri;
          break;
        }
      }
    } else {
      const entries = link.getByRel("alternate");
      for (const [uri, params] of entries) {
        const altUri = new URL(uri, docUrl);
        if (
          "type" in params &&
          (params.type === "application/activity+json" ||
            params.type === "application/ld+json" ||
            params.type.startsWith("application/ld+json;")) &&
          altUri.href !== docUrl.href
        ) {
          logger.debug(
            "Found alternate document: {alternateUrl} from {url}",
            { alternateUrl: altUri.href, url: documentUrl },
          );
          cancelResponseBody(response, documentUrl);
          return { alternate: altUri.href };
        }
      }
    }
  }
  let document: unknown;
  if (
    !jsonLd &&
    (contentType === "text/html" || contentType?.startsWith("text/html;") ||
      contentType === "application/xhtml+xml" ||
      contentType?.startsWith("application/xhtml+xml;"))
  ) {
    // Security: Limit HTML response size to mitigate ReDoS attacks
    const MAX_HTML_SIZE = 1024 * 1024; // 1MB
    const html = await readBoundedText(
      response,
      MAX_HTML_SIZE,
      documentUrl,
      signal,
    );
    signal?.throwIfAborted();
    // Safe regex patterns without nested quantifiers to prevent ReDoS
    // (CVE-2025-68475)
    // Step 1: Extract <a ...> or <link ...> tags
    const tagPattern = /<(a|link)\s+([^>]*?)\s*\/?>/gi;
    // Step 2: Parse attributes
    const attrPattern = /([a-z][a-z:_-]*)=(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;

    let tagMatch: RegExpExecArray | null;
    while ((tagMatch = tagPattern.exec(html)) !== null) {
      const tagContent = tagMatch[2];
      let attrMatch: RegExpExecArray | null;
      const attribs: Record<string, string> = {};

      // Reset regex state for attribute parsing
      attrPattern.lastIndex = 0;
      while ((attrMatch = attrPattern.exec(tagContent)) !== null) {
        const key = attrMatch[1].toLowerCase();
        const value = attrMatch[2] ?? attrMatch[3] ?? attrMatch[4] ?? "";
        attribs[key] = value;
      }

      if (
        attribs.rel === "alternate" && "type" in attribs && (
          attribs.type === "application/activity+json" ||
          attribs.type === "application/ld+json" ||
          attribs.type.startsWith("application/ld+json;")
        ) && "href" in attribs &&
        new URL(attribs.href, docUrl).href !== docUrl.href
      ) {
        logger.debug(
          "Found alternate document: {alternateUrl} from {url}",
          { alternateUrl: attribs.href, url: documentUrl },
        );
        return { alternate: new URL(attribs.href, docUrl).href };
      }
    }
    document = JSON.parse(html);
  } else {
    const body = await readBoundedText(
      response,
      MAX_BODY_SIZE,
      documentUrl,
      signal,
    );
    signal?.throwIfAborted();
    document = JSON.parse(body);
  }
  logger.debug(
    "Fetched document: {status} {url} {headers}",
    {
      status: response.status,
      url: documentUrl,
      headers: Object.fromEntries(response.headers.entries()),
    },
  );
  return { document: { contextUrl, document, documentUrl } };
}

/**
 * Options for {@link getDocumentLoader}.
 * @since 1.3.0
 */
export interface GetDocumentLoaderOptions extends DocumentLoaderFactoryOptions {
  /**
   * Whether to preload the frequently used contexts.
   */
  skipPreloadedContexts?: boolean;
}

/**
 * Creates a JSON-LD document loader that utilizes the browser's `fetch` API.
 * Each call follows up to 20 HTTP redirects and alternate document links by
 * default.  Set `maxRedirection` to change the limit.  Revisiting a URL within
 * the chain throws a {@link FetchError}.
 *
 * The created loader preloads the below frequently used contexts by default
 * (unless `options.skipPreloadedContexts` is set to `true`):
 *
 * - <https://www.w3.org/ns/activitystreams>
 * - <https://w3id.org/security/v1>
 * - <https://w3id.org/security/data-integrity/v1>
 * - <https://www.w3.org/ns/did/v1>
 * - <https://www.w3.org/ns/cid/v1>
 * - <https://w3id.org/security/multikey/v1>
 * - <https://w3id.org/fep/ef61>
 * - <https://w3id.org/fep/7aa9>
 * - <https://w3id.org/fep/6757>
 * - <https://w3id.org/fep/22cd>
 * - <https://purl.archive.org/socialweb/webfinger>
 * - <http://schema.org/>
 * @param options Options for the document loader.
 * @returns The document loader.
 * @throws {RangeError} If the timeout is outside the supported timer range.
 * @since 1.3.0
 */
export function getDocumentLoader(
  options: GetDocumentLoaderOptions = {},
): DocumentLoader {
  return createDocumentLoader(options);
}

/**
 * The dependencies of {@link createDocumentLoader}.
 */
export interface DocumentLoaderDependencies {
  /**
   * Opens the fetch session for a single hop, instead of
   * {@link openPublicFetch} (or {@link openDirectFetch} if private addresses
   * are allowed).
   */
  readonly openHop?: (url: string) => Promise<PublicFetchSession>;
}

/**
 * The outcome of a single hop of {@link createDocumentLoader}, decided while
 * its fetch session is open.
 */
type HopOutcome = ParsedRemoteDocument | { readonly location: string };

/**
 * The implementation of {@link getDocumentLoader}, with injectable
 * dependencies.  This is not exported from any entry point.
 * @param options Options for the document loader.
 * @param deps The dependencies.
 * @returns The document loader.
 */
export function createDocumentLoader(
  {
    allowPrivateAddress,
    maxRedirection,
    skipPreloadedContexts,
    userAgent,
    timeout,
  }: GetDocumentLoaderOptions = {},
  deps: DocumentLoaderDependencies = {},
): DocumentLoader {
  const resolvedTimeout = resolveDocumentLoaderTimeout(timeout);
  const tracerProvider = trace.getTracerProvider();
  const tracer = tracerProvider.getTracer(metadata.name, metadata.version);
  const maximumRedirection = maxRedirection ?? DEFAULT_MAX_REDIRECTION;

  async function openHop(
    url: string,
    signal?: AbortSignal,
  ): Promise<PublicFetchSession> {
    try {
      signal?.throwIfAborted();
      const session = deps.openHop != null
        ? await deps.openHop(url)
        : allowPrivateAddress
        ? await openDirectFetch(url)
        : await openPublicFetch(url, { signal });
      if (signal?.aborted) {
        await session.close();
        signal.throwIfAborted();
      }
      return session;
    } catch (error) {
      if (error instanceof UrlError) {
        if (error.reason === "dns") {
          logger.debug("DNS lookup failed for {url}", { url, error });
        } else {
          logger.error("Disallowed private URL: {url}", { url, error });
        }
      }
      throw error;
    }
  }

  async function fetchHop(
    session: PublicFetchSession,
    url: string,
    span: Span,
    options?: DocumentLoaderOptions,
  ): Promise<HopOutcome> {
    try {
      options?.signal?.throwIfAborted();
      const request = createActivityPubRequest(url, { userAgent });
      logRequest(logger, request);
      const response = await session.fetch(request, {
        // Since Bun has a bug that ignores the `Request.redirect` option,
        // to work around it we specify `redirect: "manual"` here too:
        // https://github.com/oven-sh/bun/issues/10754
        redirect: "manual",
        signal: options?.signal,
      });
      span.setAttribute("http.response.status_code", response.status);

      // Follow redirects manually to get the final URL:
      if (
        response.status >= 300 && response.status < 400 &&
        response.headers.has("Location")
      ) {
        const location = response.headers.get("Location")!;
        cancelResponseBody(response, url);
        return { location };
      }
      return await parseRemoteDocument(url, response, options?.signal);
    } finally {
      await session.close();
    }
  }

  async function load(
    url: string,
    options?: DocumentLoaderOptions,
    redirected = 0,
    visited = new Set<string>(),
  ): Promise<RemoteDocument> {
    options?.signal?.throwIfAborted();
    const parsedUrl = new URL(url);
    if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
      throw new UrlError(`Unsupported protocol: ${parsedUrl.protocol}`);
    }
    // When merging forward, keep this guard independent of allowPrivateAddress:
    // private-address opt-in must not permit credentials on any followed URL.
    if (parsedUrl.username !== "" || parsedUrl.password !== "") {
      throw new UrlError("URLs with credentials are not allowed");
    }
    const currentUrl = parsedUrl.href;
    if (!skipPreloadedContexts && currentUrl in preloadedContexts) {
      logger.debug("Using preloaded context: {url}.", { url: currentUrl });
      return {
        contextUrl: null,
        document: preloadedContexts[currentUrl],
        documentUrl: currentUrl,
      };
    }
    // Opening the session validates the URL; the session is closed by
    // fetchHop() before the next hop is opened:
    const session = await openHop(currentUrl, options?.signal);
    visited.add(currentUrl);

    return await tracer.startActiveSpan(
      "activitypub.fetch_document",
      {
        kind: SpanKind.CLIENT,
        attributes: {
          "url.full": currentUrl,
        },
      },
      async (span) => {
        try {
          const outcome = await fetchHop(session, currentUrl, span, options);
          if ("location" in outcome) {
            if (redirected >= maximumRedirection) {
              logger.error(
                "Too many redirections ({redirections}) while fetching document.",
                { redirections: redirected + 1, url: currentUrl },
              );
              throw new FetchError(
                currentUrl,
                `Too many redirections (${redirected + 1})`,
              );
            }
            const redirectUrl = new URL(outcome.location, currentUrl).href;
            span.setAttribute("http.redirect.url", redirectUrl);
            if (visited.has(redirectUrl)) {
              logger.error(
                "Detected a redirect loop while fetching document: {url} -> " +
                  "{redirectUrl}",
                { url: currentUrl, redirectUrl },
              );
              throw new FetchError(
                currentUrl,
                `Redirect loop detected: ${redirectUrl}`,
              );
            }
            return await load(redirectUrl, options, redirected + 1, visited);
          }

          let result: RemoteDocument;
          if ("alternate" in outcome) {
            const alternateUrl = outcome.alternate;
            options?.signal?.throwIfAborted();
            if (redirected >= DEFAULT_MAX_REDIRECTION) {
              throw new FetchError(
                currentUrl,
                `Too many redirections (${redirected + 1})`,
              );
            }
            if (visited.has(alternateUrl)) {
              throw new FetchError(
                currentUrl,
                `Redirect loop detected: ${alternateUrl}`,
              );
            }
            result = await load(alternateUrl, options, redirected + 1, visited);
          } else {
            result = outcome.document;
          }
          span.setAttribute("docloader.document_url", result.documentUrl);
          if (result.contextUrl != null) {
            span.setAttribute("docloader.context_url", result.contextUrl);
          }
          return result;
        } catch (error) {
          span.recordException(error as Error);
          span.setStatus({
            code: SpanStatusCode.ERROR,
            message: String(error),
          });
          throw error;
        } finally {
          span.end();
        }
      },
    );
  }
  return withDocumentLoaderTimeout(
    (url, options) => load(url, options),
    resolvedTimeout,
  );
}
