import {
  createActivityPubRequest,
  type CryptoKeyLike,
  type DocumentLoader,
  type DocumentLoaderFactoryOptions,
  type DocumentLoaderOptions,
  FetchError,
  getDocumentLoader,
  getRemoteDocument,
  logRequest,
  type RemoteDocument,
  UrlError,
} from "@fedify/vocab-runtime";
import {
  openDirectFetch,
  openPublicFetch,
  type PublicFetchSession,
  raceWithDocumentLoaderAbort,
  resolveDocumentLoaderTimeout,
  withDocumentLoaderTimeout,
} from "@fedify/vocab-runtime/internal";
import { getLogger } from "@logtape/logtape";
import type { TracerProvider } from "@opentelemetry/api";
import { curry } from "es-toolkit";
import {
  type DoubleKnockOpenHop,
  doubleKnockScoped,
  type HttpMessageSignaturesSpec,
  type HttpMessageSignaturesSpecDeterminer,
  type HttpSigningIdentity,
  type HttpSigningPlan,
  toHttpSigningPlan,
} from "../sig/http.ts";
import { validateCryptoKey } from "../sig/key.ts";
import type { SignaturePolicy } from "../sig/policy.ts";
import {
  isDiagnosedSigningKeys,
  planHttpSigning,
  planHttpSigningWithKeys,
} from "../federation/signing-policy.ts";
import { readAdvisory } from "./advisory-read.ts";

const logger = getLogger(["fedify", "utils", "docloader"]);
const DEFAULT_MAX_REDIRECTION = 20;
interface PendingSpecWrite {
  latest?: HttpMessageSignaturesSpec;
}
const pendingSpecWrites = new WeakMap<
  HttpMessageSignaturesSpecDeterminer,
  Map<string, PendingSpecWrite>
>();

async function rememberAuthenticatedSpec(
  determiner: HttpMessageSignaturesSpecDeterminer,
  origin: string,
  spec: HttpMessageSignaturesSpec,
): Promise<void> {
  const writes =
    pendingSpecWrites.get(determiner) ?? new Map<string, PendingSpecWrite>();
  pendingSpecWrites.set(determiner, writes);
  const active = writes.get(origin);
  if (active != null) {
    active.latest = spec;
    return;
  }

  writes.set(origin, {});
  try {
    await determiner.rememberSpec(origin, spec);
  } finally {
    // Another writer may have saved a newer preference while this write waited.
    writes.delete(origin);
  }
}

/**
 * The keys that sign HTTP requests in each HTTP signature scheme.
 * A scheme without a key does not sign the requests.
 * @since 2.5.0
 */
export interface HttpSigningKeys {
  /**
   * The key that signs the requests in HTTP Signatures (draft-cavage).
   * Only an RSASSA-PKCS1-v1_5 key can sign them, so any other key, e.g.,
   * an Ed25519 key, is ignored.
   */
  readonly httpSignatures?: {
    readonly keyId: URL;
    readonly privateKey: CryptoKeyLike;
  };

  /**
   * The key that signs the requests in HTTP Message Signatures (RFC 9421).
   */
  readonly httpMessageSignatures?: {
    readonly keyId: URL;
    readonly privateKey: CryptoKeyLike;
    /**
     * How many HTTP Message Signatures (RFC 9421) a request may carry.
     * With `"first-match"`, a request carries a single signature, so
     * an `Accept-Signature` challenge that asks for more than one is not
     * answered.  If omitted, every signature a challenge asks for is made.
     *
     * Fedify sets it when an explicit `sign` setting has chosen the key.
     * An explicit `sign` setting of
     * the {@link AuthenticatedDocumentLoaderFactoryOptions.signaturePolicy}
     * takes precedence over it.
     */
    readonly mode?: "first-match";
  };
}

/**
 * The options that a custom
 * `FederationOptions.authenticatedDocumentLoaderFactory` gets.  A factory
 * that passes them on to {@link getAuthenticatedDocumentLoader} signs
 * requests as Fedify's built-in authenticated document loader does.
 * @since 2.5.0
 */
export interface AuthenticatedDocumentLoaderFactoryOptions extends DocumentLoaderFactoryOptions {
  /**
   * The signature policy that decides which HTTP signature schemes sign the
   * requests with the identity.  A scheme that the policy turns off, or
   * whose `sign` setting the identity's key does not match, does not sign
   * the requests, and double-knocking never retries with it.  If omitted,
   * the requests are signed with the identity in both HTTP Message
   * Signatures (RFC 9421) and HTTP Signatures (draft-cavage).
   *
   * When Fedify calls a custom
   * `FederationOptions.authenticatedDocumentLoaderFactory`, it sets this
   * to its `FederationOptions.signaturePolicy` in the options that
   * the factory gets, so a factory that passes its options on to
   * {@link getAuthenticatedDocumentLoader} follows the policy.
   *
   * If no key satisfies the `prefer` list of a scheme, so that the scheme
   * does not sign the requests, {@link getAuthenticatedDocumentLoader} logs
   * a warning each time it makes a loader.  It does not if it gets the very
   * {@link AuthenticatedDocumentLoaderFactoryOptions.signingKeys} and policy
   * that Fedify has given a custom
   * `FederationOptions.authenticatedDocumentLoaderFactory`, since Fedify has
   * already diagnosed them.
   */
  signaturePolicy?: SignaturePolicy;

  /**
   * The keys to sign the requests with in each HTTP signature scheme,
   * instead of the identity.  The policy can choose different keys of
   * an actor for the two schemes, e.g., a larger RSA key for HTTP Signatures
   * (draft-cavage), while a document loader factory gets a single identity.
   * If set, the requests are signed only with these keys, and
   * the {@link AuthenticatedDocumentLoaderFactoryOptions.signaturePolicy}
   * can still turn off a scheme or rule out its key.
   *
   * When Fedify calls a custom
   * `FederationOptions.authenticatedDocumentLoaderFactory` while
   * `FederationOptions.signaturePolicy` is set, it sets this to the keys
   * that the policy chooses, so a factory that passes its options on to
   * {@link getAuthenticatedDocumentLoader} signs requests with the same keys
   * as the built-in loader.  These keys are frozen, since Fedify has already
   * diagnosed them with the policy.  A factory that signs requests with
   * another identity than the one it gets should remove this property from
   * the options it passes on.
   *
   * It can also be a function that gives the keys for each document.
   * {@link getAuthenticatedDocumentLoader} calls it once each time
   * the loader is called, with the URL that the loader was called with, and
   * signs every request that follows from that call with the keys it
   * returns, i.e., redirects, alternate document links, and signature
   * retries as well.  If it returns no key that can sign, or the policy
   * rules all of them out, the document is fetched without a signature.
   * An invalid key, or an error that the function throws, fails that call
   * of the loader.  The function is held to the timeout and the abort signal
   * of that call, as the requests are, so a function that does not settle in
   * time fails the call.
   *
   * Fedify gives a custom
   * `FederationOptions.authenticatedDocumentLoaderFactory` such a function
   * when `FederationOptions.signaturePolicy` has a signing callback for
   * an HTTP signature scheme, since the callback decides how to sign for
   * each document.  The function calls the callbacks and returns the keys
   * that they choose.
   */
  signingKeys?:
    | HttpSigningKeys
    | ((url: URL) => HttpSigningKeys | Promise<HttpSigningKeys>);
}

/**
 * Options for {@link getAuthenticatedDocumentLoader}.
 * @see {@link getAuthenticatedDocumentLoader}
 * @since 1.3.0
 */
export interface GetAuthenticatedDocumentLoaderOptions extends AuthenticatedDocumentLoaderFactoryOptions {
  /**
   * An optional spec determiner for HTTP Message Signatures.
   * It determines the spec to use for signing requests.
   * It is used for double-knocking
   * (see <https://swicg.github.io/activitypub-http-signature/#how-to-upgrade-supported-versions>).
   * Authenticated loaders sharing a determiner keep at most one preference
   * write in flight per origin.  While that write is pending, later loads
   * prefer the stored value and keep newly learned preferences in memory as
   * a fallback until the write settles.
   * @since 1.6.0
   */
  specDeterminer?: HttpMessageSignaturesSpecDeterminer;

  /**
   * The OpenTelemetry tracer provider.  If omitted, the global tracer provider
   * is used.
   * @since 1.6.0
   */
  tracerProvider?: TracerProvider;
}

/**
 * Gets an authenticated {@link DocumentLoader} for the given identity.
 * Note that an authenticated document loader intentionally does not cache
 * the fetched documents.
 * Each call follows up to 20 HTTP redirects and alternate document links by
 * default. Set `maxRedirection` to change the limit. Revisiting a URL within
 * the chain throws a {@link FetchError}.
 * Each call, including its double-knocking retries, times out after
 * 10 seconds by default; see {@link DocumentLoaderFactoryOptions.timeout}.
 * @param identity The identity to get the document loader for.
 *                 The actor's key pair.  It is not used if
 *                 the {@link AuthenticatedDocumentLoaderFactoryOptions.signingKeys}
 *                 option is set.
 * @param options The options for the document loader.
 * @returns The authenticated document loader.
 * @throws {TypeError} If the key is invalid or unsupported, or if
 *                    the {@link AuthenticatedDocumentLoaderFactoryOptions.signaturePolicy}
 *                    lets no HTTP signature scheme sign with the key.
 *                    If the {@link AuthenticatedDocumentLoaderFactoryOptions.signingKeys}
 *                    option is a function, the keys are not known yet, so
 *                    it is not thrown here: the loader rejects with it for
 *                    an invalid key, and fetches without a signature if no
 *                    scheme signs.
 * @throws {RangeError} If the `timeout` option is invalid.
 * @since 0.4.0
 */
export function getAuthenticatedDocumentLoader(
  identity: { keyId: URL; privateKey: CryptoKeyLike },
  options: GetAuthenticatedDocumentLoaderOptions = {},
): DocumentLoader {
  if (typeof options.signingKeys === "function") {
    return createDeferredAuthenticatedDocumentLoader(
      options.signingKeys,
      options,
    );
  }
  if (options.signingKeys != null) {
    return createAuthenticatedDocumentLoader(
      planHttpSigningWithKeys(options.signaturePolicy, options.signingKeys, {
        description: "the requests of the authenticated document loader",
        // Only the very keys that Fedify has chosen and diagnosed with
        // the same policy, and has given a custom factory, are not diagnosed
        // again; other keys, e.g., the ones that a standalone caller gives,
        // are:
        diagnose: !isDiagnosedSigningKeys(
          options.signingKeys,
          options.signaturePolicy,
        ),
      }),
      options,
    );
  }
  if (options.signaturePolicy == null) {
    return createAuthenticatedDocumentLoader(identity, options);
  }
  const plan = planHttpSigning(
    options.signaturePolicy,
    [identity],
    {
      description: "the requests of the authenticated document loader",
      properties: { keyId: identity.keyId.href },
    },
    // A scheme the policy says nothing about signs with the identity, as
    // it does without a policy; planHttpSigning() still never plans
    // HTTP Signatures (draft-cavage) with a key other than an RSA one:
    (keys) => keys[0] ?? null,
  );
  return createAuthenticatedDocumentLoader(plan, options);
}

/**
 * Makes an authenticated document loader that learns the keys to sign with
 * each time it is called.  The requests that follow from a call, i.e.,
 * redirects, alternate document links, and signature retries, are signed as
 * planned for the URL that the loader was called with.
 * @param resolveKeys Gives the keys for the URL that the loader is called
 *                    with.
 * @param options The options for the document loader.
 * @returns The document loader.
 */
function createDeferredAuthenticatedDocumentLoader(
  resolveKeys: (url: URL) => HttpSigningKeys | Promise<HttpSigningKeys>,
  options: GetAuthenticatedDocumentLoaderOptions,
): DocumentLoader {
  const { signaturePolicy } = options;
  // The function that Fedify gives a custom factory returns keys that Fedify
  // has chosen and diagnosed, so they are not diagnosed again:
  const diagnose = !isDiagnosedSigningKeys(resolveKeys, signaturePolicy);
  let unsigned: DocumentLoader | undefined;
  return createChoosingDocumentLoader(async (url) => {
    const plan = planHttpSigningWithKeys(
      signaturePolicy,
      await resolveKeys(url),
      {
        description: "the requests of the authenticated document loader",
        diagnose,
      },
    );
    if (plan.rfc9421 == null && plan.draft == null) {
      // No scheme signs this document, so it is fetched as it is without
      // an identity:
      unsigned ??= getDocumentLoader({
        allowPrivateAddress: options.allowPrivateAddress,
        userAgent: options.userAgent,
        maxRedirection: options.maxRedirection,
        timeout: options.timeout,
      });
      return { timed: unsigned };
    }
    return { timed: createAuthenticatedDocumentLoader(plan, options) };
  }, resolveDocumentLoaderTimeout(options.timeout));
}

/**
 * The loader that {@link createChoosingDocumentLoader} loads a document
 * with: either a `timed` one, whose load shares the deadline of the choice,
 * or an `untimed` one, which is made after the choice with the time that is
 * left, `null` if there is no timeout, and to whose load the deadline does
 * not apply.
 */
export type ChosenDocumentLoader =
  | { readonly timed: DocumentLoader }
  | { readonly untimed: (remaining: number | null) => DocumentLoader };

/**
 * The placeholder that stands for a document which is loaded outside
 * the deadline of {@link createChoosingDocumentLoader}.
 */
const UNTIMED_PLACEHOLDER: RemoteDocument = Object.freeze({
  contextUrl: null,
  document: null,
  documentUrl: "about:blank",
});

/**
 * Makes a document loader that chooses, each time it is called, the loader
 * that loads the document, e.g., by asking an application how to sign
 * the requests.  The choice is held to the timeout and to the abort signal
 * of the call, like the load itself, so that a choice that never settles
 * does not keep the call pending, and a choice that settles after
 * the deadline or the cancellation starts no request.  This is not exported
 * from any entry point.
 * @param choose Chooses the loader for the URL that the loader is called
 *               with.
 * @param timeout The timeout in milliseconds, which has to be resolved, or
 *                `null` for none.
 * @returns The document loader.
 */
export function createChoosingDocumentLoader(
  choose: (url: URL) => ChosenDocumentLoader | Promise<ChosenDocumentLoader>,
  timeout: number | null,
): DocumentLoader {
  return async (url, options) => {
    const started = performance.now();
    let untimed: ((remaining: number | null) => DocumentLoader) | undefined;
    const document = await withDocumentLoaderTimeout(
      async (url, timedOptions) => {
        const chosen = await choose(new URL(url));
        timedOptions?.signal?.throwIfAborted();
        if ("timed" in chosen) return await chosen.timed(url, timedOptions);
        untimed = chosen.untimed;
        return UNTIMED_PLACEHOLDER;
      },
      timeout,
    )(url, options);
    if (untimed == null) return document;
    return await untimed(
      timeout == null
        ? null
        : Math.max(1, timeout - (performance.now() - started)),
    )(url, options);
  };
}

/**
 * The dependencies of {@link createAuthenticatedDocumentLoader}, for tests.
 */
export interface AuthenticatedDocumentLoaderDependencies {
  /**
   * Opens a fetch session for each hop, instead of `openPublicFetch()` (or
   * `openDirectFetch()` if private addresses are allowed).
   */
  readonly openHop?: DoubleKnockOpenHop;
}

/**
 * The placeholder that the alternate document callback of
 * `getRemoteDocument()` returns, so that the alternate document is loaded
 * after the current hop is closed.
 */
const ALTERNATE_PLACEHOLDER: RemoteDocument = Object.freeze({
  contextUrl: null,
  document: null,
  documentUrl: "about:blank",
});

type LoadResult =
  | { readonly document: RemoteDocument }
  | { readonly alternateUrl: string };

/**
 * The implementation of {@link getAuthenticatedDocumentLoader}.  This is not
 * exported from any entry point.
 * @param signing The identity to get the document loader for, or
 *                the identities to sign requests with in each HTTP signature
 *                scheme.  The plan must have at least one identity.
 * @param options The options for the document loader.
 * @param deps The dependencies, for tests.
 * @returns The authenticated document loader.
 * @throws {TypeError} If the key is invalid or unsupported.
 */
export function createAuthenticatedDocumentLoader(
  signing: HttpSigningIdentity | HttpSigningPlan,
  {
    allowPrivateAddress,
    maxRedirection,
    userAgent,
    specDeterminer,
    tracerProvider,
    timeout,
  }: GetAuthenticatedDocumentLoaderOptions = {},
  deps: AuthenticatedDocumentLoaderDependencies = {},
): DocumentLoader {
  const plan = toHttpSigningPlan(signing);
  if (plan.rfc9421 == null && plan.draft == null) {
    throw new TypeError("No identity to sign requests with.");
  }
  if (plan.rfc9421 != null) validateCryptoKey(plan.rfc9421.privateKey);
  if (plan.draft != null) validateCryptoKey(plan.draft.privateKey);
  const resolvedTimeout = resolveDocumentLoaderTimeout(timeout);
  async function load(
    url: string,
    options?: DocumentLoaderOptions,
    redirected = 0,
    visited = new Set<string>(),
  ): Promise<RemoteDocument> {
    const signal = options?.signal;
    signal?.throwIfAborted();
    let currentUrl = new URL(url).href;
    validateUrl(currentUrl);
    visited.add(currentUrl);
    const originalRequest = createActivityPubRequest(currentUrl, { userAgent });
    function follow(nextUrl: string): void {
      options?.signal?.throwIfAborted();
      if (redirected >= (maxRedirection ?? DEFAULT_MAX_REDIRECTION)) {
        throw new FetchError(
          currentUrl,
          `Too many redirections (${redirected + 1})`,
        );
      }
      if (visited.has(nextUrl)) {
        throw new FetchError(currentUrl, `Redirect loop detected: ${nextUrl}`);
      }
      redirected++;
    }
    const result = await doubleKnockScoped<LoadResult>(
      originalRequest,
      plan,
      {
        maxRedirection,
        specDeterminer:
          specDeterminer == null
            ? undefined
            : {
                determineSpec(origin) {
                  signal?.throwIfAborted();
                  const deferred = pendingSpecWrites
                    .get(specDeterminer)
                    ?.get(origin)?.latest;
                  const read =
                    deferred == null
                      ? Promise.resolve(specDeterminer.determineSpec(origin))
                      : readAdvisory(
                          async () =>
                            await specDeterminer.determineSpec(origin),
                          resolvedTimeout == null
                            ? undefined
                            : resolvedTimeout / 10,
                        ).then(
                          (stored) => stored ?? deferred,
                          (error) => {
                            logger.debug(
                              "Failed to read the HTTP signature preference for {origin}: {error}",
                              { origin, error },
                            );
                            return deferred;
                          },
                        );
                  return signal == null
                    ? read
                    : raceWithDocumentLoaderAbort(read, signal);
                },
                rememberSpec(origin, spec) {
                  signal?.throwIfAborted();
                  const write = rememberAuthenticatedSpec(
                    specDeterminer,
                    origin,
                    spec,
                  );
                  return signal == null
                    ? write
                    : raceWithDocumentLoaderAbort(write, signal);
                },
              },
        log: curry(logRequest)(logger),
        tracerProvider,
        signal,
        validateRedirect: (nextUrl) => {
          follow(nextUrl);
          // Addresses are validated when the next hop is opened:
          validateUrl(nextUrl);
          visited.add(nextUrl);
          currentUrl = nextUrl;
        },
      },
      (hopUrl) => openHop(hopUrl, options),
      async (response) => {
        options?.signal?.throwIfAborted();
        let alternateUrl: string | undefined;
        const document = await getRemoteDocument(
          currentUrl,
          response,
          (url) => {
            alternateUrl = url;
            return Promise.resolve(ALTERNATE_PLACEHOLDER);
          },
          options,
        );
        if (alternateUrl == null) return { document };
        // A Link header alternate leaves the body unread.  getRemoteDocument()
        // has already started cancelling it then; otherwise, start it here
        // without awaiting, since the cancellation of a tee branch (e.g., a
        // body cloned by a fetch mock) may never settle:
        if (!response.bodyUsed && response.body?.locked !== true) {
          response.body?.cancel().catch((error) => {
            logger.debug(
              "Failed to cancel the response body from {url}: {error}",
              { url: currentUrl, error },
            );
          });
        }
        return { alternateUrl };
      },
    );
    options?.signal?.throwIfAborted();
    if ("document" in result) return result.document;
    // The alternate document is loaded after the current hop is closed:
    follow(result.alternateUrl);
    return load(result.alternateUrl, options, redirected, visited);
  }

  function openUnvalidatedHop(
    url: string,
    signal?: AbortSignal,
  ): Promise<PublicFetchSession> {
    if (deps.openHop != null) return deps.openHop(url);
    return allowPrivateAddress
      ? openDirectFetch(url)
      : openPublicFetch(url, { signal });
  }

  async function openHop(
    url: string,
    options?: DocumentLoaderOptions,
  ): Promise<PublicFetchSession> {
    try {
      const signal = options?.signal;
      signal?.throwIfAborted();
      const session = await openUnvalidatedHop(url, signal);
      if (signal == null) return session;
      if (signal.aborted) {
        await session.close();
        signal.throwIfAborted();
      }
      return closeSessionOnAbort(session, signal);
    } catch (error) {
      if (error instanceof UrlError) {
        if (error.reason === "dns") {
          logger.debug("DNS lookup failed for {url}", { url, error });
        } else {
          logger[options?.suppressError ? "warn" : "error"](
            "Disallowed private URL: {url}",
            { url, error },
          );
        }
      }
      throw error;
    }
  }

  function validateUrl(url: string): void {
    const parsedUrl = new URL(url);
    const protocol = parsedUrl.protocol;
    if (protocol !== "http:" && protocol !== "https:") {
      throw new UrlError(`Unsupported protocol: ${protocol}`);
    }
    // When merging forward, keep this guard independent of allowPrivateAddress:
    // private-address opt-in must not permit credentials on any followed URL.
    if (parsedUrl.username !== "" || parsedUrl.password !== "") {
      throw new UrlError("URLs with credentials are not allowed");
    }
  }
  return withDocumentLoaderTimeout(
    (url, options) => load(url, options),
    resolvedTimeout,
  );
}

/** Closes an authenticated hop even if signing has not finished yet. */
function closeSessionOnAbort(
  session: PublicFetchSession,
  signal: AbortSignal,
): PublicFetchSession {
  let closing: Promise<void> | undefined;
  function close(): Promise<void> {
    signal.removeEventListener("abort", onAbort);
    return (closing ??= session.close());
  }
  function onAbort(): void {
    close().catch((error) => {
      logger.debug("Failed to close the session for {url}: {error}", {
        url: session.url.href,
        error,
      });
    });
  }
  signal.addEventListener("abort", onAbort, { once: true });
  return {
    get url() {
      return session.url;
    },
    async fetch(input, init) {
      signal.throwIfAborted();
      return await session.fetch(input, init);
    },
    close,
  };
}
