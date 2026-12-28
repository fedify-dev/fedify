import { takeCapturedDiagnostic } from "./outbound-capture.ts";
import { ResponseBodyPump } from "./outbound-body.ts";
import type { Recipient } from "@fedify/vocab";
import {
  type CryptoKeyLike,
  FetchError,
  UrlError,
} from "@fedify/vocab-runtime";
import {
  openDirectFetch,
  openPublicFetch,
  type PublicFetchSession,
} from "@fedify/vocab-runtime/internal";
import { getLogger, withContext } from "@logtape/logtape";
import {
  type Attributes,
  context,
  type MeterProvider,
  type Span,
  SpanKind,
  SpanStatusCode,
  trace,
  type TracerProvider,
} from "@opentelemetry/api";
import metadata from "../../deno.json" with { type: "json" };
import {
  type DoubleKnockOpenHop,
  doubleKnockScoped,
  type HttpMessageSignaturesSpecDeterminer,
  type HttpSigningPlan,
} from "../sig/http.ts";
import type { SignaturePolicy } from "../sig/policy.ts";
import { isPortableUri } from "../sig/portable-key-id.ts";
import {
  hasDefaultHttpSigningScheme,
  planHttpSigning,
} from "./signing-policy.ts";
import type { OutboundAttemptObservation } from "./outbound-observation.ts";
import { getDurationMs, getFederationMetrics } from "./metrics.ts";
import {
  mergeGatewayInboxes,
  resolvePortableDeliveryTarget,
} from "./portable-delivery.ts";

/**
 * Parameters for {@link extractInboxes}.
 */
export interface ExtractInboxesParameters {
  /**
   * Actors to extract the inboxes from.
   */
  readonly recipients: readonly Recipient[];

  /**
   * Whether to prefer the shared inbox over the personal inbox.
   * Defaults to `false`.
   */
  readonly preferSharedInbox?: boolean;

  /**
   * The base URIs to exclude from the recipients' inboxes.  It is useful
   * for excluding the recipients having the same shared inbox with the sender.
   *
   * Note that the only `origin` parts of the `URL`s are compared.  For
   * an [FEP-ef61] portable inbox, they are compared with the origins of
   * the recipient's gateways, and only the excluded gateways are skipped.
   *
   * [FEP-ef61]: https://w3id.org/fep/ef61
   *
   * @since 0.9.0
   */
  readonly excludeBaseUris?: readonly URL[];
}

/**
 * An inbox extracted by {@link extractInboxes}.
 */
export interface ExtractedInbox {
  /**
   * The IDs of the recipients that the inbox belongs to.
   */
  actorIds: Set<string>;

  /**
   * Whether the inbox is a shared inbox.
   */
  sharedInbox: boolean;

  /**
   * The canonical form of the [FEP-ef61] portable inbox, i.e., an `ap:` or
   * `ap+ef61:` URI, that the inbox stands for.  It is set only if the inbox
   * is resolved from a portable inbox, in which case the inbox is the portable
   * inbox's compatible identifier on its first gateway.
   *
   * [FEP-ef61]: https://w3id.org/fep/ef61
   * @since 2.4.0
   */
  portableInbox?: string;

  /**
   * The compatible identifiers of the portable inbox on each gateway to
   * deliver through, in order, starting with the inbox itself.  It is set
   * only if {@link portableInbox} is set.
   * @since 2.4.0
   */
  gatewayInboxes?: string[];
}

/**
 * Extracts the inbox URLs from recipients.
 *
 * An [FEP-ef61] portable inbox, i.e., an `ap:` or `ap+ef61:` URI, is resolved
 * to its compatible identifiers on the recipient's gateways, or, if the
 * recipient has no valid gateway, on the gateways in the `@gateway` location
 * hints of the inbox URI.  The inbox is keyed by the compatible identifier on
 * the first gateway, and the others are listed in
 * {@link ExtractedInbox.gatewayInboxes}.  A recipient whose portable inbox
 * has no gateway to deliver through is skipped.  The shared inbox of
 * a recipient with a portable inbox is never preferred, since only a portable
 * inbox is synchronized between the gateways.
 *
 * [FEP-ef61]: https://w3id.org/fep/ef61
 * @param parameters The parameters to extract the inboxes.
 *                   See also {@link ExtractInboxesParameters}.
 * @returns The inboxes as a map of inbox URL to actor URIs.
 */
export function extractInboxes({
  recipients,
  preferSharedInbox,
  excludeBaseUris,
}: ExtractInboxesParameters): Record<string, ExtractedInbox> {
  const inboxes: Record<string, ExtractedInbox> = {};
  // The keys of portable inboxes by their canonical forms, so that different
  // spellings of the same portable inbox are merged:
  const portableKeys = new Map<string, string>();
  // The keys of portable inboxes by their compatible identifiers on each of
  // their gateways, so that a recipient that has one of them as its inbox is
  // merged too:
  const compatibleKeys = new Map<string, string>();
  for (const recipient of recipients) {
    if (recipient.id == null) continue;
    let inbox: URL | null;
    let sharedInbox = false;
    if (
      preferSharedInbox &&
      recipient.endpoints?.sharedInbox != null &&
      (recipient.inboxId == null || !isPortableUri(recipient.inboxId))
    ) {
      inbox = recipient.endpoints.sharedInbox;
      sharedInbox = true;
    } else {
      inbox = recipient.inboxId;
    }
    if (inbox == null) continue;
    if (isPortableUri(inbox)) {
      const target = resolvePortableDeliveryTarget(
        recipient,
        inbox,
        excludeBaseUris,
      );
      if (target == null) continue;
      const gatewayInboxes = target.inboxes.map((u) => u.href);
      // Every entry that already stands for this portable inbox, i.e., its
      // entry, and those of ordinary recipients that reached it through one
      // of its compatible identifiers, is folded into one:
      const existingKeys = new Set<string>();
      const portableKey = portableKeys.get(target.portableInbox);
      if (portableKey != null) existingKeys.add(portableKey);
      for (const i of gatewayInboxes) {
        const k = compatibleKeys.get(i) ?? i;
        if (Object.hasOwn(inboxes, k)) existingKeys.add(k);
      }
      const [key = gatewayInboxes[0], ...otherKeys] = existingKeys;
      portableKeys.set(target.portableInbox, key);
      const entry = (inboxes[key] ??= { actorIds: new Set(), sharedInbox });
      for (const k of otherKeys) {
        for (const actorId of inboxes[k].actorIds) entry.actorIds.add(actorId);
        delete inboxes[k];
      }
      // An entry that an ordinary recipient reached through the same URL,
      // e.g., the compatible identifier as its inbox, is upgraded:
      entry.sharedInbox = false;
      entry.portableInbox = target.portableInbox;
      entry.gatewayInboxes = mergeGatewayInboxes(
        entry.gatewayInboxes ?? [key],
        gatewayInboxes,
      );
      for (const i of entry.gatewayInboxes) compatibleKeys.set(i, key);
      entry.actorIds.add(recipient.id.href);
      continue;
    }
    if (
      excludeBaseUris != null &&
      excludeBaseUris.some((u) => u.origin === inbox?.origin)
    ) {
      continue;
    }
    const key = compatibleKeys.get(inbox.href) ?? inbox.href;
    inboxes[key] ??= { actorIds: new Set(), sharedInbox };
    inboxes[key].actorIds.add(recipient.id.href);
  }
  return inboxes;
}

/**
 * A key pair for an actor who sends an activity.
 *
 * The private key type is parameterized so that Fedify can accept keys from
 * `node:crypto` at its input boundaries while `SenderKeyPair` still exposes the
 * ambient `CryptoKey` type by default.
 * @template TKey The type of the private key.
 * @since 0.10.0
 */
export interface SenderKeyPair<TKey extends CryptoKeyLike = CryptoKey> {
  /**
   * The actor's private key to sign the request.
   */
  readonly privateKey: TKey;

  /**
   * The public key ID that corresponds to the private key.
   */
  readonly keyId: URL;
}

/**
 * Parameters for {@link sendActivity}.
 */
export interface SendActivityParameters {
  /** Count actual sender entry for the current outgoing worker. @internal */
  readonly attemptStarted?: (inboxUrl: string) => void;
  /** In-process destination observation; never serialized. @internal */
  readonly observation?: {
    startAttempt(inboxUrl: string): OutboundAttemptObservation | undefined;
  };

  /**
   * The activity to send.
   */
  readonly activity: unknown;

  /**
   * The activity ID to send.
   * @since 1.0.0
   */
  readonly activityId?: string | null;

  /**
   * The qualified URI of the activity type.
   * @since 1.3.0
   */
  readonly activityType?: string;

  /**
   * The key pairs of the sender to sign the request.  If it is empty,
   * the request is sent without a signature, e.g., when the activity is
   * authenticated by its own proof.
   * @since 0.10.0
   */
  readonly keys: readonly SenderKeyPair<CryptoKeyLike>[];

  /**
   * The inbox URL to send the activity to.
   */
  readonly inbox: URL;

  /**
   * Whether to allow delivery to private network addresses, including redirects.
   * Defaults to `false`.  Only enable this for local testing.
   */
  readonly allowPrivateAddress?: boolean;

  /**
   * Whether the inbox is a shared inbox.
   * @since 1.3.0
   */
  readonly sharedInbox?: boolean;

  /**
   * Additional headers to include in the request.
   */
  readonly headers?: Headers;

  /**
   * The spec determiner to use for signing requests with double-knocking.
   * @since 1.6.0
   */
  readonly specDeterminer?: HttpMessageSignaturesSpecDeterminer;

  /**
   * The signature policy that chooses the keys among {@link keys} to sign
   * the request with in each HTTP signature scheme.  If omitted, the first
   * RSA key signs the request in both schemes.
   * @internal
   */
  readonly signaturePolicy?: SignaturePolicy;

  /**
   * Whether to warn if no key satisfies an explicit {@link signaturePolicy}.
   * It is `false` when another delivery of the same activity with the same
   * keys has already been diagnosed, so that an activity sent to many
   * inboxes, or retried, does not repeat the same warning for each of them.
   * A function is called only when the HTTP signing is planned, so that
   * a delivery that fails before, e.g., because its destination is not
   * allowed, does not take the diagnosis from a later delivery that gets
   * that far.
   * @default `true`
   * @internal
   */
  readonly diagnoseSigningPolicy?: boolean | (() => boolean);

  /**
   * The meter provider for recording metrics.
   * If omitted, the global meter provider is used.
   * @since 2.3.0
   */
  readonly meterProvider?: MeterProvider;

  /**
   * The tracer provider for tracing the request.
   * If omitted, the global tracer provider is used.
   * @since 1.3.0
   */
  readonly tracerProvider?: TracerProvider;
}

/**
 * The dependencies of {@link sendActivity}, for tests.
 */
export interface SendActivityDependencies {
  /**
   * Opens a fetch session for each hop, instead of `openPublicFetch()` (or
   * `openDirectFetch()` if private addresses are allowed).
   */
  readonly openHop?: DoubleKnockOpenHop;

  /** The delivery deadline in milliseconds, for tests. */
  readonly timeoutMs?: number;
}

/**
 * Sends an {@link Activity} to an inbox.
 *
 * @param parameters The parameters for sending the activity.
 *                   See also {@link SendActivityParameters}.
 * @param deps The dependencies, for tests.
 * @throws {FetchError} If the delivery times out before receiving a response.
 * @throws {SendActivityError} If the inbox returns an unsuccessful response.
 */
export function sendActivity(
  options: SendActivityParameters,
  deps: SendActivityDependencies = {},
): Promise<void> {
  options.attemptStarted?.(options.inbox.href);
  const attempt = options.observation?.startAttempt(options.inbox.href);
  const parentSpanContext = trace.getSpanContext(context.active());
  const tracerProvider = options.tracerProvider ?? trace.getTracerProvider();
  const tracer = tracerProvider.getTracer(metadata.name, metadata.version);
  return tracer.startActiveSpan(
    "activitypub.send_activity",
    {
      kind: SpanKind.CLIENT,
      attributes: {
        "activitypub.shared_inbox": options.sharedInbox ?? false,
      },
    },
    async (span) => {
      attempt?.setSpan(span, parentSpanContext);
      if (options.activityId != null) {
        span.setAttribute("activitypub.activity.id", options.activityId);
      }
      if (options.activityType != null) {
        span.setAttribute("activitypub.activity.type", options.activityType);
      }
      const spanContext = span.spanContext();
      try {
        await withContext(
          { traceId: spanContext.traceId, spanId: spanContext.spanId },
          () =>
            sendActivityInternal(
              { ...options, tracerProvider },
              span,
              deps,
              attempt,
            ),
        );
        await attempt?.succeeded();
      } catch (e) {
        span.setStatus({ code: SpanStatusCode.ERROR, message: String(e) });
        await attempt?.failed(e);
        throw e;
      } finally {
        span.end();
      }
    },
  );
}

/**
 * Sends an activity to the first of the given inboxes that accepts it, i.e.,
 * the compatible identifiers of a portable inbox on its gateways, trying them
 * one after another.
 * @param parameters The parameters, except for the inbox.
 * @param inboxes The inboxes to try, in order.  Must not be empty.
 * @throws {Error} The error of the last inbox if no inbox accepts it.
 */
export async function sendActivityThroughGateways(
  parameters: Omit<SendActivityParameters, "inbox">,
  inboxes: readonly URL[],
): Promise<void> {
  const logger = getLogger(["fedify", "federation", "outbox"]);
  let lastError: unknown;
  for (const [i, inbox] of inboxes.entries()) {
    try {
      await sendActivity({ ...parameters, inbox });
      return;
    } catch (error) {
      lastError = error;
      if (i < inboxes.length - 1) {
        logger.warn(
          "Failed to send activity {activityId} to {inbox}; trying the next " +
            "gateway {next}:\n{error}",
          {
            activityId: parameters.activityId,
            inbox: inbox.href,
            next: inboxes[i + 1].href,
            error,
          },
        );
      }
    }
  }
  throw lastError;
}

const MAX_ERROR_RESPONSE_BODY_BYTES = 1024;
// Diagnostic previews must not indefinitely delay an already known HTTP failure.
// This budget is independent of opt-in application response-body capture.
const ERROR_RESPONSE_BODY_TIMEOUT_MS = 1000;
const SEND_ACTIVITY_TIMEOUT_MS = 30_000;

function raceWithAbort<T>(
  promise: Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      signal.removeEventListener("abort", onAbort);
      reject(signal.reason);
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

function getActivityActorId(activity: unknown): string | undefined {
  if (!isRecord(activity)) return undefined;
  return getIdValue(activity.actor);
}

function getIdValue(value: unknown): string | undefined {
  if (typeof value === "string" && value !== "") return value;
  if (value instanceof URL) return value.href;
  if (Array.isArray(value)) {
    for (const item of value) {
      const id = getIdValue(item);
      if (id != null) return id;
    }
    return undefined;
  }
  if (isRecord(value)) return getIdValue(value.id);
  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value != null;
}

async function readLimitedResponseBody(
  response: Response,
  maxBytes: number,
  signal: AbortSignal,
): Promise<string> {
  const captured = takeCapturedDiagnostic(response);
  if (captured !== undefined) return captured;
  if (response.body == null) {
    return "";
  }
  const pump = new ResponseBodyPump(
    response.body,
    ERROR_RESPONSE_BODY_TIMEOUT_MS,
  );
  const decoder = new TextDecoder();
  const chunks: string[] = [];
  let totalBytes = 0;
  let truncated = false;
  let timedOut = false;
  try {
    while (true) {
      signal.throwIfAborted();
      const result = await raceWithAbort(pump.read(), signal);
      if (result == null) {
        timedOut = true;
        break;
      }
      const { done, value } = result;
      if (done) break;
      if (value.length === 0) continue;
      if (totalBytes + value.length > maxBytes) {
        const remaining = maxBytes - totalBytes;
        if (remaining > 0) {
          chunks.push(
            decoder.decode(value.slice(0, remaining), { stream: true }),
          );
        }
        truncated = true;
        break;
      }
      chunks.push(decoder.decode(value, { stream: true }));
      totalBytes += value.length;
    }
  } finally {
    pump.close();
  }
  let result = chunks.join("");
  if (truncated) {
    result += "… (truncated)";
  } else if (timedOut) {
    result += "… (timed out)";
  }
  return result;
}

/**
 * The outcome of a delivery, determined while its session is open.
 */
type SendActivityOutcome =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly status: number;
      readonly statusText: string;
      readonly error: string;
      readonly responseHeaders: Headers;
    };

async function sendActivityInternal(
  {
    activity,
    activityId,
    activityType,
    keys,
    inbox,
    allowPrivateAddress,
    headers,
    specDeterminer,
    signaturePolicy,
    diagnoseSigningPolicy,
    meterProvider,
    tracerProvider,
  }: SendActivityParameters,
  span: Span,
  deps: SendActivityDependencies,
  attempt?: OutboundAttemptObservation,
): Promise<void> {
  const logger = getLogger(["fedify", "federation", "outbox"]);
  const federationMetrics = getFederationMetrics(meterProvider);
  const started = performance.now();
  let deliverySuccess = false;
  const timeoutMs = deps.timeoutMs ?? SEND_ACTIVITY_TIMEOUT_MS;
  const controller = new AbortController();
  const { signal } = controller;
  const timer = setTimeout(
    () =>
      controller.abort(
        new DOMException("The delivery timed out.", "TimeoutError"),
      ),
    timeoutMs,
  );
  function timeoutFailure(error: unknown): unknown {
    if (!signal.aborted || error instanceof SendActivityError) return error;
    const failure = new FetchError(
      inbox.href,
      `Timed out after ${timeoutMs} ms`,
    );
    failure.cause = signal.reason;
    return failure;
  }
  const openUnvalidatedHop: DoubleKnockOpenHop =
    deps.openHop ??
    (allowPrivateAddress
      ? openDirectFetch
      : (url) => openPublicFetch(url, { signal }));
  async function openHop(url: string): Promise<PublicFetchSession> {
    let session: PublicFetchSession;
    try {
      signal.throwIfAborted();
      const opening = openUnvalidatedHop(url);
      opening.then(
        (lateSession) => {
          if (signal.aborted) void closeAfterError(lateSession, logger);
        },
        () => {},
      );
      session = await raceWithAbort(opening, signal);
      if (signal.aborted) {
        void closeAfterError(session, logger);
        signal.throwIfAborted();
      }
    } catch (error) {
      if (error instanceof UrlError && error.reason === "dns") {
        attempt?.failure({ kind: "transport", phase: "validation", error });
        logger.error("DNS resolution failed for URL: {url}", { url, error });
        const failure = new FetchError(url, error.message);
        failure.cause = error;
        throw failure;
      }
      if (error instanceof UrlError) {
        if (error.reason === "disallowed") {
          attempt?.failure({ kind: "policy", phase: "validation", error });
        }
        logger.error("Disallowed private URL: {url}", { url, error });
      }
      throw error;
    }
    if (attempt == null) return session;
    return {
      url: session.url,
      async fetch(input, init) {
        try {
          return await session.fetch(input, init);
        } catch (error) {
          attempt.failure({ kind: "transport", phase: "request", error });
          throw error;
        }
      },
      async close() {
        try {
          await session.close();
        } catch (error) {
          attempt.failure({ kind: "local", phase: "cleanup", error });
          throw error;
        }
      },
    };
  }

  let initialSession: PublicFetchSession;
  try {
    initialSession = await openHop(inbox.href);
  } catch (error) {
    // Initial DNS failures are transport failures, while initial policy
    // rejections remain outside delivery accounting and request creation.
    const failure = timeoutFailure(error);
    if (failure instanceof FetchError) {
      federationMetrics.recordDelivery(
        inbox,
        getDurationMs(started),
        false,
        activityType,
      );
    }
    if (signal.aborted) {
      logger.error(
        "Failed to send activity {activityId} to {inbox}:\n{error}",
        { activityId, inbox: inbox.href, error: failure },
      );
    }
    clearTimeout(timer);
    throw failure;
  }
  let initialPending = true;
  const openDeliveryHop: DoubleKnockOpenHop = (url) => {
    if (initialPending) {
      initialPending = false;
      return Promise.resolve(initialSession);
    }
    return openHop(url);
  };
  try {
    let request: Request;
    let body: string | undefined;
    try {
      headers = new Headers(headers);
      headers.set("Content-Type", "application/activity+json");
    } catch (error) {
      attempt?.failure({ kind: "local", phase: "request-preparation", error });
      throw error;
    }
    try {
      attempt?.snapshotSenderPayload(activity);
      body = JSON.stringify(activity);
    } catch (error) {
      attempt?.failure({ kind: "local", phase: "serialization", error });
      throw error;
    }
    try {
      request = new Request(inbox, {
        method: "POST",
        headers,
        body,
        redirect: "manual",
        signal,
      });
    } catch (error) {
      attempt?.failure({ kind: "local", phase: "request-preparation", error });
      throw error;
    }
    // No keys are given on purpose, e.g., when the activity is authenticated
    // by its own proof, or when no forwarding key satisfies the policy, which
    // has then been diagnosed with the keys of the actor, so an empty list is
    // not diagnosed against the policy:
    const signingPlan: HttpSigningPlan =
      keys.length < 1
        ? {}
        : planHttpSigning(signaturePolicy, keys, {
            description: "the activity {activityId} to {inbox}",
            properties: { activityId, inbox: inbox.href },
            diagnose:
              typeof diagnoseSigningPolicy === "function"
                ? diagnoseSigningPolicy()
                : diagnoseSigningPolicy,
          });
    const signed = signingPlan.draft != null || signingPlan.rfc9421 != null;
    if (!signed && keys.length < 1) {
      logger.debug(
        "Sending the activity {activityId} to {inbox} without a signature.",
        { activityId, inbox: inbox.href },
      );
    } else if (!signed && !hasDefaultHttpSigningScheme(signaturePolicy)) {
      // Each HTTP signature scheme is either turned off, or has an explicit
      // preference that resolveSigningKey() has diagnosed if no key meets it.
      // A scheme the policy says nothing about falls back to the first RSA
      // key without a word, so the warning below is for that case:
      logger.debug(
        "Sending the activity {activityId} to {inbox} without a signature, " +
          "as the signature policy chooses no key to sign it with.",
        { activityId, inbox: inbox.href },
      );
    } else if (!signed) {
      logger.warn(
        "No supported key found to sign the request to {inbox}.  " +
          "The request will be sent without a signature.  " +
          "In order to sign the request, at least one RSASSA-PKCS1-v1_5 key " +
          "must be provided.",
        {
          inbox: inbox.href,
          keys: keys.map((pair) => ({
            keyId: pair.keyId.href,
            privateKey: pair.privateKey,
          })),
        },
      );
    }
    const consume = (response: Response) => {
      return consumeSendActivityResponse(response, inbox, signal);
    };
    let outcome: SendActivityOutcome;
    const boundedSpecDeterminer:
      | HttpMessageSignaturesSpecDeterminer
      | undefined =
      specDeterminer == null
        ? undefined
        : {
            determineSpec(origin) {
              signal.throwIfAborted();
              return raceWithAbort(
                Promise.resolve(specDeterminer.determineSpec(origin)),
                signal,
              );
            },
            rememberSpec(origin, spec) {
              signal.throwIfAborted();
              return raceWithAbort(
                Promise.resolve(specDeterminer.rememberSpec(origin, spec)),
                signal,
              );
            },
          };
    try {
      outcome = !signed
        ? await fetchWithValidatedRedirects(
            request,
            openDeliveryHop,
            consume,
            attempt,
            signal,
          )
        : await doubleKnockScoped(
            request,
            signingPlan,
            { tracerProvider, specDeterminer: boundedSpecDeterminer, signal },
            openDeliveryHop,
            consume,
            attempt == null
              ? undefined
              : {
                  fetch: (request, submit) => attempt.fetch(request, submit),
                  response: (response, disposition) =>
                    attempt.response(response, disposition),
                  error: (phase, error) =>
                    attempt.failure({ kind: "local", phase, error }),
                },
          );
    } catch (error) {
      attempt?.unknown(error);
      // A refused redirect remains a policy error rather than a transport
      // failure, just as a refused initial inbox does.
      const boundedError = timeoutFailure(error);
      const failure =
        boundedError instanceof FetchError || boundedError instanceof UrlError
          ? boundedError
          : createFetchError(inbox.href, boundedError);
      logger.error(
        "Failed to send activity {activityId} to {inbox}:\n{error}",
        { activityId, inbox: inbox.href, error: failure },
      );
      federationMetrics.recordDelivery(
        inbox,
        getDurationMs(started),
        false,
        activityType,
      );
      throw failure;
    }
    try {
      if (!outcome.ok) {
        const { status, statusText, error, responseHeaders } = outcome;
        logger.error(
          "Failed to send activity {activityId} to {inbox} ({status} " +
            "{statusText}):\n{error}",
          { activityId, inbox: inbox.href, status, statusText, error },
        );
        const failure = new SendActivityError(
          inbox,
          status,
          `Failed to send activity ${activityId} to ${inbox.href} ` +
            `(${status} ${statusText}):\n${error}`,
          error,
          responseHeaders,
        );
        attempt?.failure({ kind: "http", phase: "response", error: failure });
        throw failure;
      }
      deliverySuccess = true;

      // Record the sent activity with delivery details
      const eventAttributes: Attributes = {
        "activitypub.inbox.url": inbox.href,
        "activitypub.activity.id": activityId ?? "",
      };
      if (activityType != null) {
        eventAttributes["activitypub.activity.type"] = activityType;
      }
      const actorId = getActivityActorId(activity);
      if (actorId != null) {
        eventAttributes["activitypub.actor.id"] = actorId;
      }
      span.addEvent("activitypub.activity.sent", eventAttributes);
    } finally {
      federationMetrics.recordDelivery(
        inbox,
        getDurationMs(started),
        deliverySuccess,
        activityType,
      );
    }
  } finally {
    clearTimeout(timer);
    // Once handed to scoped delivery, it owns closing the session.  Until
    // then, cover failures during request construction or body preparation.
    if (initialPending) await initialSession.close();
  }
}

function createFetchError(url: string, cause: unknown): FetchError {
  const message = cause instanceof Error ? cause.message : String(cause);
  const error = new FetchError(url, message);
  error.cause = cause;
  return error;
}

/**
 * Starts cancelling the body of a response without waiting for it to settle.
 * The cancellation of a branch of a tee (e.g., a body cloned by a fetch mock)
 * settles only after the other branch is cancelled too, per the Streams
 * standard, so awaiting it could block forever.  Failures are only logged.
 */
function cancelResponseBody(response: Response, url: string): void {
  response.body?.cancel().catch((error) => {
    getLogger(["fedify", "federation", "outbox"]).debug(
      "Failed to cancel the response body from {url}: {error}",
      { url, error },
    );
  });
}

/**
 * Reads what is needed from the final response of a delivery while its
 * session is open: the body of a successful response is cancelled, and at
 * most 1 KiB of an error response body is read within its diagnostic budget.
 */
async function consumeSendActivityResponse(
  response: Response,
  inbox: URL,
  signal: AbortSignal,
): Promise<SendActivityOutcome> {
  if (response.ok) {
    cancelResponseBody(response, response.url || inbox.href);
    return { ok: true };
  }
  let error: string;
  try {
    error = await readLimitedResponseBody(
      response,
      MAX_ERROR_RESPONSE_BODY_BYTES,
      signal,
    );
  } catch (_) {
    error = "";
  }
  if (signal.aborted) {
    error = "(timed out reading response body)";
  }
  return {
    ok: false,
    status: response.status,
    statusText: response.statusText,
    error,
    responseHeaders: new Headers(response.headers),
  };
}

/**
 * Sends a request without signing it, following redirects manually like the
 * Fetch standard does.  Every hop is opened with `openHop()`, which validates
 * the destination, after the previous hop is closed.  The final response is
 * passed to `consume()`, and its session is closed after that.
 * This is exported only for tests; it is not exported from any entry point.
 * @param request The request to send.
 * @param openHop The function to open a session for each hop.
 * @param consume The function to consume the final response.
 * @param attempt The in-process attempt observation, if registered.
 * @returns The value returned by `consume`.
 */
export async function fetchWithValidatedRedirects<T>(
  request: Request,
  openHop: DoubleKnockOpenHop,
  consume: (response: Response) => Promise<T>,
  attempt?: OutboundAttemptObservation,
  signal?: AbortSignal,
): Promise<T> {
  const logger = getLogger(["fedify", "federation", "outbox"]);
  let body: string | undefined = await request.clone().text();
  for (let redirects = 0; ; redirects++) {
    signal?.throwIfAborted();
    const session = await openHop(request.url);
    let response: Response;
    try {
      // Bun also needs the redirect option on fetch() itself.
      response = await (attempt == null
        ? session.fetch(request, { redirect: "manual", signal })
        : attempt.fetch(request, () =>
            session.fetch(request, { redirect: "manual", signal }),
          ));
    } catch (error) {
      await closeAfterError(session, logger);
      throw error;
    }
    const location = response.headers.get("Location");
    if (
      ![301, 302, 303, 307, 308].includes(response.status) ||
      location == null
    ) {
      attempt?.response(response, "final");
      try {
        return await consume(response);
      } catch (error) {
        logger.debug(
          "Failed to consume the response from {url}; closing the session: " +
            "{error}",
          { url: request.url, error },
        );
        throw error;
      } finally {
        await session.close();
      }
    }
    // The current hop is closed before the next one is validated and opened:
    attempt?.response(response, "intermediate");
    cancelResponseBody(response, request.url);
    await session.close();
    if (redirects >= 20) throw new TypeError("Too many redirects");
    const url = new URL(location, request.url);
    const headers = new Headers(request.headers);
    if (url.origin !== new URL(request.url).origin) {
      headers.delete("Authorization");
      headers.delete("Proxy-Authorization");
      headers.delete("Cookie");
      headers.delete("Host");
    }
    let method = request.method;
    if (
      ((response.status === 301 || response.status === 302) &&
        method === "POST") ||
      (response.status === 303 && method !== "GET" && method !== "HEAD")
    ) {
      method = "GET";
      body = undefined;
      for (const name of [
        "Content-Encoding",
        "Content-Language",
        "Content-Length",
        "Content-Location",
        "Content-Type",
      ])
        headers.delete(name);
    }
    request = new Request(url, {
      method,
      headers,
      body,
      redirect: "manual",
      signal: signal ?? request.signal,
    });
  }
}

async function closeAfterError(
  session: PublicFetchSession,
  logger: ReturnType<typeof getLogger>,
): Promise<void> {
  try {
    await session.close();
  } catch (error) {
    logger.debug("Failed to close the session for {url}: {error}", {
      url: session.url.href,
      error,
    });
  }
}

/**
 * An error that is thrown when an activity fails to send to a remote inbox.
 * It contains structured information about the failure, including the HTTP
 * status code, the inbox URL, and the response body.
 * @since 2.0.0
 */
export class SendActivityError extends Error {
  /**
   * The inbox URL that the activity was being sent to.
   */
  readonly inbox: URL;

  /**
   * The HTTP status code returned by the inbox.
   */
  readonly statusCode: number;

  /**
   * The response body from the inbox, if any.  Note that this may be
   * truncated to a maximum of 1 KiB to prevent excessive memory consumption
   * when remote servers return large error pages (e.g., Cloudflare error pages).
   * If truncated, the string will end with `"… (truncated)"`. Diagnostic reading
   * has a separate one-second budget; a deadline retains any partial preview and
   * appends `"… (timed out)"`. This is independent of application body capture.
   */
  readonly responseBody: string;

  /**
   * The response headers from the inbox.
   * @since 2.3.0
   */
  readonly responseHeaders: Headers;

  /**
   * Creates a new {@link SendActivityError}.
   * @param inbox The inbox URL.
   * @param statusCode The HTTP status code.
   * @param message The error message.
   * @param responseBody The response body.
   * @param responseHeaders The response headers.
   */
  constructor(
    inbox: URL,
    statusCode: number,
    message: string,
    responseBody: string,
    responseHeaders?: HeadersInit,
  ) {
    super(message);
    this.name = "SendActivityError";
    this.inbox = inbox;
    this.statusCode = statusCode;
    this.responseBody = responseBody;
    this.responseHeaders = new Headers(responseHeaders);
  }
}
