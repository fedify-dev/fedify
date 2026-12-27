import {
  markAuthenticatedContextLoader,
  registerDocumentLoaderWrapper,
} from "@fedify/vocab-runtime/internal/jsonld-cache";
import {
  createInboxRequestSource,
  emptyProvenance,
  getOutboundProvenance,
  outboundProvenance,
  restoreProvenance,
  serializeProvenance,
  sourceLogContext,
} from "./outbound-provenance.ts";
import type {
  OutboundInboxRequest,
  OutboundObservers,
  OutboundProvenance,
  OutboundWorkerPreparationDiagnostic,
} from "./outbound-report.ts";
import {
  observeOutboundBroadcast,
  OutboundAttemptObserver,
  OutboundBroadcastObservation,
  OutboundWorkerObservation,
} from "./outbound-observation.ts";
import { InboxObservation } from "./inbox-observation.ts";
import { type Path, RouterError } from "@fedify/uri-template";
import {
  type Actor,
  type Collection,
  type Link,
  type LookupObjectOptions,
  type Object,
  type Recipient,
  type TraverseCollectionOptions,
  Activity,
  CryptographicKey,
  type DataIntegrityProof,
  getTypeId,
  lookupObject,
  lookupObserver,
  Multikey,
  Tombstone,
  traverseCollection,
} from "@fedify/vocab";
import type { DereferenceCandidate } from "@fedify/vocab-runtime/internal/portable-dereference";
import type {
  CryptoKeyLike,
  CryptoKeyPairLike,
  AuthenticatedDocumentLoaderFactory,
  DocumentLoader,
  DocumentLoaderFactory,
  DocumentLoaderFactoryOptions,
  GetUserAgentOptions,
  PortableObjectVerifier,
} from "@fedify/vocab-runtime";
import { asCryptoKey } from "@fedify/vocab-runtime/internal";
import { getDefaultPortableObjectVerifier } from "../utils/portable-verifier.ts";
import {
  FetchError,
  getDocumentLoader,
  resolveDocumentLoaderTimeout,
} from "@fedify/vocab-runtime";
import type {
  LookupWebFingerOptions,
  ResourceDescriptor,
} from "@fedify/webfinger";
import { lookupWebFinger } from "@fedify/webfinger";
import { getLogger, withContext } from "@logtape/logtape";
import {
  type Attributes,
  context,
  type MeterProvider,
  metrics,
  propagation,
  type Span,
  type SpanContext,
  SpanKind,
  SpanStatusCode,
  trace,
  type Tracer,
  type TracerProvider,
} from "@opentelemetry/api";
import {
  ATTR_HTTP_REQUEST_HEADER,
  ATTR_HTTP_REQUEST_METHOD,
  ATTR_HTTP_RESPONSE_HEADER,
  ATTR_HTTP_RESPONSE_STATUS_CODE,
  ATTR_URL_FULL,
} from "@opentelemetry/semantic-conventions";
import metadata from "../../deno.json" with { type: "json" };
import { normalizeOutgoingActivityJsonLd } from "../compat/outgoing-jsonld.ts";
import { getDefaultActivityTransformers } from "../compat/transformers.ts";
import type { ActivityTransformer } from "../compat/types.ts";
import { getNodeInfo, type GetNodeInfoOptions } from "../nodeinfo/client.ts";
import { handleNodeInfo, handleNodeInfoJrd } from "../nodeinfo/handler.ts";
import type { JsonValue, NodeInfo } from "../nodeinfo/types.ts";
import {
  DEFAULT_MAX_RFC9421_SIGNATURES,
  type HttpMessageSignaturesSpec,
  type HttpMessageSignaturesSpecDeterminer,
  validateMaxSignatures,
  verifyRequest,
} from "../sig/http.ts";
import { exportJwk, importJwk, validateCryptoKey } from "../sig/key.ts";
import {
  assertSafeJsonLd,
  compactJsonLd,
  detachSignature,
  getNormalizationContextLoader,
  hasSignatureLike,
  InvalidContextReferenceError,
  isClearlyMalformedContextReference,
  isInvalidUrlTypeError,
  signJsonLd,
  wrapContextLoaderForJsonLd,
} from "../sig/ld.ts";
import { getKeyOwner, type GetKeyOwnerOptions } from "../sig/owner.ts";
import {
  getAuthenticationOrigin,
  getCanonicalPortableId,
  getGatewayKeyBase,
  hasPortableActor,
  isPortableId,
  isPortableKeyId,
  isSameObjectId,
} from "../sig/portable-key-id.ts";
import {
  verifyPortableObject,
  type VerifyPortableObjectResult,
} from "../sig/portable-collection.ts";
import {
  authenticatedContextLoader,
  getProofSigner,
  mayHaveProofProperty,
  withAuthenticatedProofs,
  hasProofLike,
  verifyObjectDetailed,
} from "../sig/proof.ts";
import { getAuthenticatedDocumentLoader } from "../utils/docloader.ts";
import { kvCache } from "../utils/kv-cache.ts";
import {
  type AttemptBudgetState,
  readAttemptBudget,
  readFanoutMaxAttempts,
  validateForwardAttemptOptions,
  validateSendAttemptOptions,
} from "./attempt-limit.ts";
import { isInAudience } from "./audience.ts";
import {
  type BenchmarkMetricReader,
  type BenchmarkTriggerOptions,
  createBenchmarkMeterProvider,
  handleBenchmarkStats,
  handleBenchmarkTrigger,
} from "./bench.ts";
import { ACTOR_ALIAS_PREFIX, FederationBuilderImpl } from "./builder.ts";
import { warnCompatibleIdsInJson } from "./compatible-id-warning.ts";
import type { OutboxErrorHandler } from "./callback.ts";
import {
  CircuitBreaker,
  type CircuitBreakerBeforeSendDecision,
  type CircuitBreakerState,
  type CircuitBreakerStateChange,
} from "./circuit-breaker.ts";
import { buildCollectionSynchronizationHeader } from "./collection.ts";
import type {
  ActorKeyPair,
  Context,
  ForwardActivityOptions,
  GetActorOptions,
  GetObjectOptions,
  GetSignedKeyOptions,
  InboxContext,
  IsSignedByAudienceOptions,
  OutboxContext,
  ParseUriOptions,
  ParseUriResult,
  PortableRequest,
  RequestContext,
  RouteActivityOptions,
  SendActivityOptionsForCollection,
} from "./context.ts";
import type {
  ConstructorWithTypeId,
  Federation,
  FederationBenchmarkOptions,
  FederationFetchOptions,
  FederationOptions,
  FederationStartQueueOptions,
  InboxChallengePolicy,
} from "./federation.ts";
import {
  type CollectionCallbacks,
  handleActor,
  handleCollection,
  handleCustomCollection,
  handleInbox,
  handleMediaUpload,
  handleObject,
  handleOrderedCollection,
  handleOutbox,
  handlePortableObject,
  type PortableInboxDelivery,
  rawInboxContextFactorySymbol,
} from "./handler.ts";
import {
  actorsHaveSameOrigin,
  getInboxIdempotencyKey,
  type InboxContextMetadata,
  isActorlessActivityAuthenticated,
  isInboxActivityProcessed,
  routeActivity,
} from "./inbox.ts";
import {
  createAuthenticationEvidence,
  deserializeAuthentication,
  getEmptyAuthenticationEvidence,
  type InboxAuthenticationEvidence,
  type InboxPrincipal,
  toProofPrincipal,
} from "./inbox-authentication.ts";
import {
  buildVerifiedActivityView,
  type ContextSnapshot,
  ContextSnapshotMissError,
  createContextSnapshot,
  createReleasableLoader,
  deepFreeze,
  getActorPresence,
  parseSerializedVerifiedActivityView,
  type RestoredVerifiedActivityView,
  restoreVerifiedActivityView,
  type VerifiedActivityViewSource,
} from "./inbox-view.ts";
import { KvKeyCache } from "./keycache.ts";
import type { KvKey, KvStore } from "./kv.ts";
import {
  type CollectionMetricDispatcher,
  type CollectionMetricKind,
  getDurationMs,
  getFederationMetrics,
  getRemoteHost,
  instrumentDocumentLoader,
  isAbortError,
  type QueueDepthGaugeEntry,
  type QueueTaskCommonAttributes,
  recordCircuitBreakerStateChange,
  recordCollectionRequest,
  recordFanoutRecipients,
  recordInboxActivity,
  recordOutboxActivity,
  recordOutboxEnqueue,
  registerQueueDepthGauge,
} from "./metrics.ts";
import type { MessageQueue } from "./mq.ts";
import { acceptsJsonLd } from "./negotiation.ts";
import {
  buildPortableUri,
  HASHLINK_MEDIA_ROUTE_TEMPLATE,
  type HashlinkGatewayRequest,
  parseHashlinkGatewayRequest,
  parsePortableGatewayRequest,
  parsePortableId,
  type PortableGatewayRequest,
} from "./portable.ts";
import {
  buildPortableCollectionView,
  resolvePortableCollectionOwner,
} from "./portable-collection.ts";
import {
  forwardPortableInboxActivity,
  type PortableInboxRecipient,
  type ResolvedPortableInboxForwardingOptions,
  resolvePortableInboxForwardingOptions,
  resolvePortableInboxRecipient,
} from "./portable-inbox.ts";
import { getOrderingDestination } from "./portable-delivery.ts";
import {
  createOutboxExecutionState,
  describeError,
  getContinuationBudget,
  isLastRound,
  type OutboxExecutionState,
  OutboxRouteTracker,
} from "./outbox-execution.ts";
import {
  assertSupportedCompoundProofShape,
  signOutgoingActivity,
} from "./outgoing-proof.ts";
import type {
  FanoutMessage,
  InboxMessage,
  Message,
  OutboxMessage,
  SenderKeyJwkPair,
  TaskMessage,
} from "./queue.ts";
import { createExponentialBackoffPolicy, type RetryPolicy } from "./retry.ts";
import {
  extractInboxes,
  sendActivity,
  SendActivityError,
  type SendActivityParameters,
  sendActivityThroughGateways,
  type SenderKeyPair,
} from "./send.ts";
import {
  classifyAbortableError,
  classifyTaskError,
  enqueueTasks,
  type QueueTaskDispatchResult,
  TaskCodec,
  type TaskDefinition,
  type TaskEnqueueOptions,
  TaskRetryEnqueueError,
} from "./tasks/mod.ts";
import { hasMalformedKnownTemporalLiteral } from "./temporal.ts";
import { handleWebFinger } from "./webfinger.ts";

const circuitBreakerCasWarningKvStores = new WeakSet<KvStore>();
let nextQueueDepthGaugeSourceId = 0;
const retryAfterHttpDate = new RegExp(
  "^(?:" +
    "(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \\d{2} " +
    "(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) " +
    "\\d{4} \\d{2}:\\d{2}:\\d{2} GMT" +
    "|" +
    "(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), " +
    "\\d{2}-(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)-" +
    "\\d{2} \\d{2}:\\d{2}:\\d{2} GMT" +
    "|" +
    "(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) " +
    "(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) " +
    "(?: \\d|\\d{2}) \\d{2}:\\d{2}:\\d{2} \\d{4}" +
    ")$",
);

function parseRetryAfter(
  headers: Headers,
  now: Temporal.Instant = Temporal.Now.instant(),
): Temporal.Duration | undefined {
  const value = headers.get("Retry-After");
  if (value == null) return undefined;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (!Number.isFinite(seconds)) return undefined;
    return parseRetryAfterDuration({ seconds });
  }
  if (!retryAfterHttpDate.test(trimmed)) return undefined;
  const httpDate = trimmed.endsWith("GMT") ? trimmed : `${trimmed} GMT`;
  const retryAtMs = Date.parse(httpDate);
  if (Number.isNaN(retryAtMs)) return undefined;
  const nowMs = Number(now.epochMilliseconds);
  return parseRetryAfterDuration({
    milliseconds: Math.max(0, retryAtMs - nowMs),
  });
}

function parseRetryAfterDuration(
  durationLike: Temporal.DurationLike,
): Temporal.Duration | undefined {
  try {
    return Temporal.Duration.from(durationLike);
  } catch (error) {
    if (error instanceof RangeError) return undefined;
    throw error;
  }
}

function clampNegativeDelay(delay: Temporal.Duration): Temporal.Duration {
  return delay.sign < 0 ? Temporal.Duration.from({ seconds: 0 }) : delay;
}

type BenchmarkRelaxation =
  | {
      readonly protection: "private_address_checks";
      readonly effect: "disabled";
      readonly effectiveValue: true;
    }
  | {
      readonly protection: "http_signature_time_window";
      readonly effect: "disabled";
      readonly effectiveValue: false;
      readonly secureDefaultSeconds: 3600;
    }
  | {
      readonly protection: "http_signature_time_window";
      readonly effect: "changed";
      readonly effectiveSeconds: number;
      readonly secureDefaultSeconds: 3600;
    };

function getBenchmarkRelaxations(
  allowPrivateAddress: boolean,
  signatureTimeWindow: Temporal.Duration | Temporal.DurationLike | false,
): BenchmarkRelaxation[] {
  const relaxations: BenchmarkRelaxation[] = [];
  if (allowPrivateAddress) {
    relaxations.push({
      protection: "private_address_checks",
      effect: "disabled",
      effectiveValue: true,
    });
  }
  if (signatureTimeWindow === false) {
    relaxations.push({
      protection: "http_signature_time_window",
      effect: "disabled",
      effectiveValue: false,
      secureDefaultSeconds: 3600,
    });
  } else {
    try {
      const seconds = Temporal.Duration.from(signatureTimeWindow).total({
        unit: "seconds",
      });
      if (seconds !== 3600) {
        relaxations.push({
          protection: "http_signature_time_window",
          effect: "changed",
          effectiveSeconds: seconds,
          secureDefaultSeconds: 3600,
        });
      }
    } catch {
      // Keep benchmark warning formatting best-effort for unusual
      // DurationLike values.
    }
  }
  return relaxations;
}

function formatBenchmarkRelaxations(
  relaxations: readonly BenchmarkRelaxation[],
): string {
  if (relaxations.length < 1) return "no benchmark-only protections relaxed";
  return relaxations
    .map((relaxation) => {
      switch (relaxation.protection) {
        case "private_address_checks":
          return "private address checks disabled (allowPrivateAddress=true)";
        case "http_signature_time_window":
          if (relaxation.effect === "disabled") {
            return `HTTP Signature time window disabled (signatureTimeWindow=false)`;
          }
          return (
            `HTTP Signature time window set to ${relaxation.effectiveSeconds}s ` +
            `(secure default: ${relaxation.secureDefaultSeconds}s)`
          );
      }
    })
    .join("; ");
}

function getBenchmarkTriggerOptions(
  benchmarkOptions: FederationBenchmarkOptions,
): BenchmarkTriggerOptions {
  const sinks = benchmarkOptions.triggerSinks?.map((sink) => {
    try {
      return new URL(sink).href;
    } catch {
      throw new TypeError("benchmarkMode.triggerSinks must contain only URLs.");
    }
  });
  return {
    sinks: sinks == null ? undefined : new Set(sinks),
    allowUnsafeRecipients:
      benchmarkOptions.allowUnsafeTriggerRecipients === true,
  };
}

function maxDelay(
  first: Temporal.Duration,
  second: Temporal.Duration,
): Temporal.Duration {
  return Temporal.Duration.compare(first, second) >= 0 ? first : second;
}

/**
 * Gets the fields of a queued message that describe the FEP-ef61 portable
 * inbox an inbox stands for, if any, omitting the absent ones.
 */
function getPortableMessageFields(
  portableInbox: string | undefined,
  gatewayInboxes: readonly string[] | undefined,
): { portableInbox?: string; gatewayInboxes?: readonly string[] } {
  return {
    ...(portableInbox == null ? {} : { portableInbox }),
    ...(gatewayInboxes == null ? {} : { gatewayInboxes: [...gatewayInboxes] }),
  };
}

/**
 * Sends an activity to an inbox, or, if the inbox is the compatible
 * identifier of an FEP-ef61 portable inbox on more than one gateway, through
 * the first gateway that accepts it.
 */
function sendActivityToInbox(
  inbox: string,
  gatewayInboxes: readonly string[] | undefined,
  parameters: Omit<SendActivityParameters, "inbox">,
): Promise<void> {
  if (gatewayInboxes == null || gatewayInboxes.length < 2) {
    return sendActivity({ ...parameters, inbox: new URL(inbox) });
  }
  return sendActivityThroughGateways(
    parameters,
    gatewayInboxes.map((i) => new URL(i)),
  );
}

function parseInstant(value: string | undefined): Temporal.Instant | undefined {
  if (value == null) return undefined;
  try {
    return Temporal.Instant.from(value);
  } catch (error) {
    if (error instanceof RangeError) return undefined;
    throw error;
  }
}

function isTransportDeliveryError(error: unknown): boolean {
  return error instanceof FetchError || isAbortError(error);
}

function toCircuitBreakerMetricState(
  state: CircuitBreakerState,
): "closed" | "open" | "half_open" {
  return state === "half-open" ? "half_open" : state;
}

function recordCircuitBreakerSpanEvent(
  span: Span,
  remoteHost: string,
  change: CircuitBreakerStateChange,
): void {
  span.addEvent("activitypub.circuit_breaker.state_change", {
    "activitypub.remote.host": remoteHost,
    "activitypub.circuit_breaker.previous_state": toCircuitBreakerMetricState(
      change.previousState,
    ),
    "activitypub.circuit_breaker.state": toCircuitBreakerMetricState(
      change.newState,
    ),
  });
}

function recordCircuitBreakerHeldSpanEvent(
  span: Span,
  remoteHost: string,
  state: "open" | "half-open",
): void {
  span.addEvent("activitypub.circuit_breaker.held", {
    "activitypub.remote.host": remoteHost,
    "activitypub.circuit_breaker.state": toCircuitBreakerMetricState(state),
  });
}

function isRemoteContextLoadingFailure(error: unknown): boolean {
  return (
    error instanceof Error &&
    typeof (error as Error & { details?: { code?: unknown } }).details ===
      "object" &&
    (error as Error & { details?: { code?: unknown } }).details != null &&
    (error as Error & { details: { code?: unknown } }).details.code ===
      "loading remote context failed"
  );
}

function isPermanentRemoteContextError(error: unknown): boolean {
  if (!(error instanceof Error) || error.name !== "jsonld.InvalidUrl") {
    return false;
  }
  const details = (
    error as Error & {
      details?: { code?: unknown; url?: unknown };
    }
  ).details;
  if (details?.code === "invalid remote context") {
    return true;
  }
  return (
    isRemoteContextLoadingFailure(error) &&
    typeof details?.url === "string" &&
    !URL.canParse(details.url) &&
    isClearlyMalformedContextReference(details.url)
  );
}

function isPermanentInboxParseError(error: unknown): error is Error {
  // jsonld.InvalidUrl is only treated as permanent for upstream
  // "invalid remote context" failures or for clearly malformed non-URL
  // context strings such as values containing whitespace/control characters.
  // Opaque or relative context ids may be valid for deployment-specific
  // loaders, so loading failures for other non-parseable ids stay retriable
  // instead of being forced into the malformed bucket.  compactJsonLd()
  // separately tags malformed raw @context/@import references with
  // InvalidContextReferenceError so the queue worker can drop sender-side
  // defects without conflating them with loader outages or LD signature
  // metadata URL failures.  jsonld.SyntaxError is similarly only permanent
  // when it is local to the payload rather than a remote-context loading
  // failure.  Raw loader TypeErrors for @context resolution are normalized
  // earlier at the context-loading layer, so any remaining invalid-URL
  // TypeError here comes from sender-controlled ActivityPub IRI fields and stays
  // permanent instead of churning the retry queue.
  return (
    (error instanceof Error &&
      (error.name === "UnsafeJsonLdError" ||
        error instanceof InvalidContextReferenceError ||
        isPermanentRemoteContextError(error) ||
        (error.name === "jsonld.SyntaxError" &&
          !isRemoteContextLoadingFailure(error)))) ||
    (error instanceof TypeError &&
      (/^(Invalid JSON-LD:|Invalid type:|Unexpected type:|Invalid @id:|Invalid FEP-ef61 gateway:)/.test(
        error.message,
      ) ||
        isInvalidUrlTypeError(error)))
  );
}

type LinkedDataSignatureJsonLdProcessingError = Error & {
  details?: { code?: unknown; cause?: unknown };
  cause?: unknown;
};

function hasLinkedDataSignatureJsonLdProcessingError(
  error: LinkedDataSignatureJsonLdProcessingError,
): boolean {
  if (error.message.startsWith("Maximum deep iterations exceeded")) {
    return true;
  }
  const cause =
    error.cause instanceof Error ? error.cause : error.details?.cause;
  if (
    error.name === "jsonld.InvalidUrl" &&
    error.details?.code === "loading remote context failed" &&
    cause instanceof Error
  ) {
    return (
      cause.message.startsWith("Maximum deep iterations exceeded") ||
      cause.name.startsWith("jsonld.")
    );
  }
  return error.name !== "jsonld.InvalidUrl" && error.name.startsWith("jsonld.");
}

function isLinkedDataSignatureJsonLdProcessingError(
  error: unknown,
): error is LinkedDataSignatureJsonLdProcessingError {
  return (
    error instanceof Error && hasLinkedDataSignatureJsonLdProcessingError(error)
  );
}

/**
 * Options for {@link createFederation} function.
 * @template TContextData The type of the context data.
 * @since 0.10.0
 * @deprecated Use {@link FederationOptions} instead.
 */
export interface CreateFederationOptions<
  TContextData,
> extends FederationOptions<TContextData> {}

/**
 * Configures the task queues for sending and receiving activities.
 * @since 1.3.0
 */
export interface FederationQueueOptions {
  /**
   * The message queue for incoming activities.  If not provided, incoming
   * activities will not be queued and will be processed immediately.
   */
  readonly inbox?: MessageQueue;

  /**
   * The message queue for outgoing activities.  If not provided, outgoing
   * activities will not be queued and will be sent immediately.
   */
  readonly outbox?: MessageQueue;

  /**
   * The message queue for fanning out outgoing activities.  If not provided,
   * outgoing activities will not be fanned out in the background, but will be
   * fanned out immediately, which causes slow response times on
   * {@link Context.sendActivity} calls.
   */
  readonly fanout?: MessageQueue;

  /**
   * The message queue for custom background tasks.  If not provided,
   * tasks are routed to the outbox queue (unless
   * {@link FederationOptions.taskQueueResolution} is `"strict"`).
   * @since 2.4.0
   */
  readonly task?: MessageQueue;
}

/**
 * Prefixes for namespacing keys in the key–value store.
 */
export interface FederationKvPrefixes {
  /**
   * The key prefix used for storing whether activities have already been
   * processed or not.
   * @default `["_fedify", "activityIdempotence"]`
   */
  readonly activityIdempotence: KvKey;

  /**
   * The key prefix used for storing remote JSON-LD documents.
   * @default `["_fedify", "remoteDocument"]`
   */
  readonly remoteDocument: KvKey;

  /**
   * The key prefix used for caching public keys.
   * @default `["_fedify", "publicKey"]`
   * @since 0.12.0
   */
  readonly publicKey: KvKey;

  /**
   * The key prefix used for caching HTTP Message Signatures specs.
   * The cached spec is used to reduce the number of requests to make signed
   * requests ("double-knocking" technique).
   * @default `["_fedify", "httpMessageSignaturesSpec"]`
   * @since 1.6.0
   */
  readonly httpMessageSignaturesSpec: KvKey;

  /**
   * The key prefix used for storing `Accept-Signature` challenge nonces.
   * Only used when {@link InboxChallengePolicy.requestNonce} is `true`.
   * @default `["_fedify", "acceptSignatureNonce"]`
   * @since 2.1.0
   */
  readonly acceptSignatureNonce: KvKey;

  /**
   * The key prefix used for storing outbound delivery circuit breaker state.
   * @default `["_fedify", "circuit"]`
   * @since 2.3.0
   */
  readonly circuitBreaker: KvKey;

  /**
   * The key prefix used for storing custom background task deduplication
   * markers.  Kept separate from {@link activityIdempotence} so the two key
   * spaces never collide.
   * @default `["_fedify", "taskDeduplication"]`
   * @since 2.4.0
   */
  readonly taskDeduplication: KvKey;

  /**
   * The key prefix used for remembering which activities received in
   * [FEP-ef61] portable inboxes have been forwarded to which gateways, so that
   * each activity is forwarded at most once.
   *
   * [FEP-ef61]: https://w3id.org/fep/ef61
   * @default `["_fedify", "portableInboxForwarding"]`
   * @since 2.4.0
   */
  readonly portableInboxForwarding: KvKey;
}

/**
 * Options for {@link FederationOptions.origin} when it is not a string.
 * @since 1.5.0
 */
export interface FederationOrigin {
  /**
   * The canonical hostname for fediverse handles (which are looked up through
   * WebFinger).  This is used for WebFinger lookups.  It has to be a valid
   * hostname, e.g., `"example.com"`.
   */
  handleHost: string;

  /**
   * The canonical origin for web URLs.  This is used for constructing absolute
   * URLs.  It has to start with either `"http://"` or `"https://"`, and must
   * not contain a path or query string, e.g., `"https://example.com"`.
   */
  webOrigin: string;
}

/**
 * Create a new {@link Federation} instance.
 * @param options Parameters for initializing the instance.
 * @returns A new {@link Federation} instance.
 * @throws {TypeError} If benchmark mode and `meterProvider` are both
 * specified.
 * @throws {RangeError} If {@link FederationOptions.maxHttpSignatures} is not
 * a positive integer or `Infinity`.
 * @since 0.10.0
 */
export function createFederation<TContextData>(
  options: FederationOptions<TContextData>,
): Federation<TContextData> {
  return new FederationImpl<TContextData>(options);
}

export class FederationImpl<TContextData>
  extends FederationBuilderImpl<TContextData>
  implements Federation<TContextData>
{
  kv: KvStore;
  kvPrefixes: FederationKvPrefixes;
  publicKeyTtl: Temporal.Duration;
  httpMessageSignaturesSpecTtl: Temporal.Duration;
  portableInboxForwarding: ResolvedPortableInboxForwardingOptions;
  inboxQueue?: MessageQueue;
  outboxQueue?: MessageQueue;
  fanoutQueue?: MessageQueue;
  taskQueue?: MessageQueue;
  startedQueues: Set<MessageQueue>;
  readonly #failedQueueListeners = new Set<MessageQueue>();
  manuallyStartQueue: boolean;
  origin?: FederationOrigin;
  documentLoaderFactory: DocumentLoaderFactory;
  contextLoaderFactory: DocumentLoaderFactory;
  authenticatedDocumentLoaderFactory: AuthenticatedDocumentLoaderFactory;
  allowPrivateAddress: boolean;
  userAgent?: GetUserAgentOptions | string;
  onOutboxError?: OutboxErrorHandler;
  permanentFailureStatusCodes: readonly number[];
  signatureTimeWindow: Temporal.Duration | Temporal.DurationLike | false;
  maxHttpSignatures: number;
  skipSignatureVerification: boolean;
  outboxRetryPolicy: RetryPolicy;
  inboxRetryPolicy: RetryPolicy;
  taskRetryPolicy: RetryPolicy;
  taskQueueResolution: "fallback" | "strict";
  taskDeduplicationTtl: Temporal.Duration;
  taskDeduplicationFallback: "open" | "closed";
  circuitBreaker?: CircuitBreaker;
  activityTransformers: readonly ActivityTransformer<TContextData>[];
  _tracerProvider: TracerProvider | undefined;
  _meterProvider: MeterProvider | undefined;
  firstKnock?: HttpMessageSignaturesSpec;
  inboxChallengePolicy?: InboxChallengePolicy;
  benchmarkMode: boolean;
  benchmarkMetricReader?: BenchmarkMetricReader;
  benchmarkTriggerOptions: BenchmarkTriggerOptions;
  #mediaUploaderNoAuthWarned = false;
  #portableInboxForwardingWarned = false;
  readonly #queueDepthGaugeSourceId = `fedify-${(++nextQueueDepthGaugeSourceId).toString(
    36,
  )}`;
  #queueDepthGaugeEntries: readonly QueueDepthGaugeEntry[] = [];
  #queueDepthGaugeMeterProvider?: MeterProvider;

  constructor(options: FederationOptions<TContextData>) {
    super();
    const benchmarkMode =
      options.benchmarkMode != null && options.benchmarkMode !== false;
    const benchmarkOptions =
      typeof options.benchmarkMode === "object" ? options.benchmarkMode : {};
    const hasCustomLoaderFactory =
      options.documentLoaderFactory != null ||
      options.contextLoaderFactory != null;
    const allowPrivateAddress =
      options.allowPrivateAddress ??
      (benchmarkMode && !hasCustomLoaderFactory ? true : false);
    const signatureTimeWindow =
      options.signatureTimeWindow ?? (benchmarkMode ? false : { hours: 1 });
    if (options.maxHttpSignatures !== undefined) {
      validateMaxSignatures(options.maxHttpSignatures, "maxHttpSignatures");
    }
    if (benchmarkMode && options.meterProvider != null) {
      throw new TypeError(
        "benchmarkMode requires Fedify to own the meterProvider; " +
          "OpenTelemetry metric readers cannot be added after a " +
          "MeterProvider is constructed.",
      );
    }
    if (benchmarkMode) {
      const relaxations = getBenchmarkRelaxations(
        allowPrivateAddress,
        signatureTimeWindow,
      );
      const relaxationSummary = formatBenchmarkRelaxations(relaxations);
      getLogger(["fedify", "federation", "benchmark"]).warn(
        "Fedify benchmarkMode is enabled; {relaxationSummary}. " +
          "Benchmark endpoints are active and must not be used in production.",
        {
          relaxations,
          relaxationSummary,
        },
      );
    }
    this.benchmarkMode = benchmarkMode;
    this.benchmarkTriggerOptions = benchmarkMode
      ? getBenchmarkTriggerOptions(benchmarkOptions)
      : {};
    this.kv = options.kv;
    this.kvPrefixes = {
      ...({
        activityIdempotence: ["_fedify", "activityIdempotence"],
        remoteDocument: ["_fedify", "remoteDocument"],
        publicKey: ["_fedify", "publicKey"],
        httpMessageSignaturesSpec: ["_fedify", "httpMessageSignaturesSpec"],
        acceptSignatureNonce: ["_fedify", "acceptSignatureNonce"],
        circuitBreaker: ["_fedify", "circuit"],
        taskDeduplication: ["_fedify", "taskDeduplication"],
        portableInboxForwarding: ["_fedify", "portableInboxForwarding"],
      } satisfies FederationKvPrefixes),
      ...(options.kvPrefixes ?? {}),
    };
    this.publicKeyTtl = Temporal.Duration.from(
      options.publicKeyTtl ?? { days: 30 },
    );
    this.httpMessageSignaturesSpecTtl = Temporal.Duration.from(
      options.httpMessageSignaturesSpecTtl ?? { days: 90 },
    );
    this.portableInboxForwarding = resolvePortableInboxForwardingOptions(
      options.portableInboxForwarding,
    );
    if (options.queue == null) {
      this.inboxQueue = undefined;
      this.outboxQueue = undefined;
      this.fanoutQueue = undefined;
      this.taskQueue = undefined;
    } else if ("enqueue" in options.queue && "listen" in options.queue) {
      this.inboxQueue = options.queue;
      this.outboxQueue = options.queue;
      this.fanoutQueue = options.queue;
      // A bare queue leaves taskQueue undefined; tasks are served through
      // the outboxQueue fallback.
      this.taskQueue = undefined;
    } else {
      this.inboxQueue = options.queue.inbox;
      this.outboxQueue = options.queue.outbox;
      this.fanoutQueue = options.queue.fanout;
      this.taskQueue = options.queue.task;
    }
    if (options.circuitBreaker !== false && this.outboxQueue != null) {
      this.circuitBreaker = new CircuitBreaker({
        kv: options.kv,
        prefix: this.kvPrefixes.circuitBreaker,
        options: options.circuitBreaker,
        stateChangeObserver: (remoteHost, _previousState, newState) => {
          const metricState = toCircuitBreakerMetricState(newState);
          recordCircuitBreakerStateChange(
            this.meterProvider,
            remoteHost,
            metricState,
          );
        },
      });
      if (
        options.kv.cas == null &&
        !circuitBreakerCasWarningKvStores.has(options.kv)
      ) {
        circuitBreakerCasWarningKvStores.add(options.kv);
        getLogger(["fedify", "federation", "circuit"]).warn(
          "The configured key-value store does not support CAS; outbound " +
            "delivery circuit breaker updates may race under concurrent " +
            "workers.",
        );
      }
    }
    this.startedQueues = new Set();
    this.manuallyStartQueue = options.manuallyStartQueue ?? false;
    if (options.origin != null) {
      if (typeof options.origin === "string") {
        if (
          !URL.canParse(options.origin) ||
          !options.origin.match(/^https?:\/\//)
        ) {
          throw new TypeError(
            `Invalid origin: ${JSON.stringify(options.origin)}`,
          );
        }
        const origin = new URL(options.origin);
        if (
          !origin.pathname.match(/^\/*$/) ||
          origin.search !== "" ||
          origin.hash !== ""
        ) {
          throw new TypeError(
            `Invalid origin: ${JSON.stringify(options.origin)}`,
          );
        }
        this.origin = { handleHost: origin.host, webOrigin: origin.origin };
      } else {
        const { handleHost, webOrigin } = options.origin;
        if (
          !URL.canParse(`https://${handleHost}/`) ||
          handleHost.includes("/")
        ) {
          throw new TypeError(
            `Invalid origin.handleHost: ${JSON.stringify(handleHost)}`,
          );
        }
        if (!URL.canParse(webOrigin) || !webOrigin.match(/^https?:\/\//)) {
          throw new TypeError(
            `Invalid origin.webOrigin: ${JSON.stringify(webOrigin)}`,
          );
        }
        const webOriginUrl = new URL(webOrigin);
        if (
          !webOriginUrl.pathname.match(/^\/*$/) ||
          webOriginUrl.search !== "" ||
          webOriginUrl.hash !== ""
        ) {
          throw new TypeError(
            `Invalid origin.webOrigin: ${JSON.stringify(webOrigin)}`,
          );
        }
        this.origin = {
          handleHost: new URL(`https://${handleHost}/`).host,
          webOrigin: webOriginUrl.origin,
        };
      }
    }
    this.router.trailingSlashInsensitive =
      options.trailingSlashInsensitive ?? false;
    this._initializeRouter();
    if (options.allowPrivateAddress === true || options.userAgent != null) {
      if (options.documentLoaderFactory != null) {
        throw new TypeError(
          "Cannot set documentLoaderFactory with allowPrivateAddress or " +
            "userAgent options.",
        );
      }
      if (options.contextLoaderFactory != null) {
        throw new TypeError(
          "Cannot set contextLoaderFactory with allowPrivateAddress or " +
            "userAgent options.",
        );
      }
      if (options.authenticatedDocumentLoaderFactory != null) {
        throw new TypeError(
          "Cannot set authenticatedDocumentLoaderFactory with " +
            "allowPrivateAddress or userAgent options.",
        );
      }
    }
    const { userAgent } = options;
    this.allowPrivateAddress = allowPrivateAddress;
    const documentLoaderTimeout = resolveDocumentLoaderTimeout(
      options.documentLoaderTimeout == null
        ? options.documentLoaderTimeout
        : Temporal.Duration.from(options.documentLoaderTimeout).total(
            "millisecond",
          ),
    );
    // The loader factory closures below read `this._meterProvider` at
    // call time, not when they are created.  Factories are only invoked
    // after the constructor has assigned `_meterProvider` (see below), so
    // the lookup is safe; no eager assignment is needed here.
    const userDocumentLoaderFactory = options.documentLoaderFactory;
    const userContextLoaderFactory = options.contextLoaderFactory;
    const userAuthFactory = options.authenticatedDocumentLoaderFactory;
    const builtinDocumentLoaderFactory: DocumentLoaderFactory = (opts) =>
      kvCache({
        loader: getDocumentLoader({
          allowPrivateAddress: opts?.allowPrivateAddress ?? allowPrivateAddress,
          userAgent: opts?.userAgent ?? userAgent,
          timeout:
            opts?.timeout !== undefined ? opts.timeout : documentLoaderTimeout,
        }),
        kv: options.kv,
        prefix: this.kvPrefixes.remoteDocument,
        meterProvider: this._meterProvider,
        kind: "object",
      });
    const builtinContextLoaderFactory: DocumentLoaderFactory = (opts) =>
      kvCache({
        loader: getDocumentLoader({
          allowPrivateAddress: opts?.allowPrivateAddress ?? allowPrivateAddress,
          userAgent: opts?.userAgent ?? userAgent,
          timeout:
            opts?.timeout !== undefined ? opts.timeout : documentLoaderTimeout,
        }),
        kv: options.kv,
        prefix: this.kvPrefixes.remoteDocument,
        meterProvider: this._meterProvider,
        kind: "context",
      });
    // Only the built-in factories use `kvCache()`, so we can confidently
    // record `activitypub.cache.enabled=true` for them; user-supplied
    // factories may or may not cache, so the attribute is omitted.
    this.documentLoaderFactory = (opts) =>
      instrumentDocumentLoader(
        (userDocumentLoaderFactory ?? builtinDocumentLoaderFactory)(opts),
        {
          meterProvider: this._meterProvider,
          kind: "object",
          cacheEnabled: userDocumentLoaderFactory == null ? true : undefined,
        },
      );
    // When the user customises `documentLoaderFactory` but not
    // `contextLoaderFactory`, Fedify has historically fallen back to the
    // (customised) document factory rather than the built-in one so
    // context fetches inherit the user's settings.  Preserve that
    // semantic, just with a separate instrumentation kind so the metric
    // attributes reflect the call-site intent.
    const resolvedContextLoaderFactory: DocumentLoaderFactory =
      userContextLoaderFactory ??
      userDocumentLoaderFactory ??
      builtinContextLoaderFactory;
    this.contextLoaderFactory = (opts) =>
      instrumentDocumentLoader(resolvedContextLoaderFactory(opts), {
        meterProvider: this._meterProvider,
        kind: "context",
        cacheEnabled:
          userContextLoaderFactory == null && userDocumentLoaderFactory == null
            ? true
            : undefined,
      });
    this.authenticatedDocumentLoaderFactory = (identity, factoryOpts) =>
      instrumentDocumentLoader(
        userAuthFactory != null
          ? // Forward `factoryOpts` so user-supplied factories receive the
            // per-call `DocumentLoaderFactoryOptions` (allowPrivateAddress,
            // userAgent) just like they did before this wrapper was added.
            userAuthFactory(identity, factoryOpts)
          : // The built-in default honors per-call `factoryOpts` overrides
            // the same way `documentLoaderFactory` / `contextLoaderFactory`
            // do above, falling back to the constructor-level settings when
            // the caller did not supply an override.
            getAuthenticatedDocumentLoader(identity, {
              allowPrivateAddress:
                factoryOpts?.allowPrivateAddress ?? allowPrivateAddress,
              userAgent: factoryOpts?.userAgent ?? userAgent,
              timeout:
                factoryOpts?.timeout !== undefined
                  ? factoryOpts.timeout
                  : documentLoaderTimeout,
              specDeterminer: new KvSpecDeterminer(
                this.kv,
                this.kvPrefixes.httpMessageSignaturesSpec,
                options.firstKnock,
                { specTtl: this.httpMessageSignaturesSpecTtl },
              ),
              tracerProvider: this.tracerProvider,
            }),
        {
          meterProvider: this._meterProvider,
          kind: "object",
          // The authenticated document loader does not cache.
          cacheEnabled: userAuthFactory == null ? false : undefined,
        },
      );
    this.userAgent = userAgent;
    this.onOutboxError = options.onOutboxError;
    this.permanentFailureStatusCodes = options.permanentFailureStatusCodes ?? [
      404, 410,
    ];
    this.signatureTimeWindow = signatureTimeWindow;
    this.maxHttpSignatures =
      options.maxHttpSignatures ?? DEFAULT_MAX_RFC9421_SIGNATURES;
    this.skipSignatureVerification = options.skipSignatureVerification ?? false;
    this.inboxChallengePolicy = options.inboxChallengePolicy;
    this.outboxRetryPolicy =
      options.outboxRetryPolicy ?? createExponentialBackoffPolicy();
    this.inboxRetryPolicy =
      options.inboxRetryPolicy ?? createExponentialBackoffPolicy();
    this.taskRetryPolicy =
      options.taskRetryPolicy ?? createExponentialBackoffPolicy();
    this.taskQueueResolution = options.taskQueueResolution ?? "fallback";
    this.taskDeduplicationTtl = Temporal.Duration.from(
      options.taskDeduplicationTtl ?? { hours: 1 },
    );
    this.taskDeduplicationFallback =
      options.taskDeduplicationFallback ?? "open";
    this.activityTransformers =
      options.activityTransformers ??
      getDefaultActivityTransformers<TContextData>();
    this._tracerProvider = options.tracerProvider;
    if (benchmarkMode) {
      const benchmarkMetrics = createBenchmarkMeterProvider();
      this._meterProvider = benchmarkMetrics.meterProvider;
      this.benchmarkMetricReader = benchmarkMetrics.reader;
    } else {
      this._meterProvider = options.meterProvider;
    }
    this.#queueDepthGaugeEntries = [
      { role: "inbox", queue: this.inboxQueue },
      { role: "outbox", queue: this.outboxQueue },
      { role: "fanout", queue: this.fanoutQueue },
    ];
    this.#registerQueueDepthGauge(
      this._meterProvider ?? metrics.getMeterProvider(),
    );
    this.firstKnock = options.firstKnock;
  }

  get tracerProvider(): TracerProvider {
    return this._tracerProvider ?? trace.getTracerProvider();
  }

  get meterProvider(): MeterProvider {
    const meterProvider = this._meterProvider ?? metrics.getMeterProvider();
    this.#registerQueueDepthGauge(meterProvider);
    return meterProvider;
  }

  get metrics(): ReturnType<typeof getFederationMetrics> {
    return getFederationMetrics(this.meterProvider);
  }

  #registerQueueDepthGauge(meterProvider: MeterProvider): void {
    if (meterProvider === this.#queueDepthGaugeMeterProvider) return;
    registerQueueDepthGauge(meterProvider, this.#queueDepthGaugeEntries, {
      sourceId: this.#queueDepthGaugeSourceId,
    });
    this.#queueDepthGaugeMeterProvider = meterProvider;
  }

  _initializeRouter(): void {
    this.router.add("/.well-known/webfinger", "webfinger");
    this.router.add("/.well-known/nodeinfo", "nodeInfoJrd");
    if (this.benchmarkMode) {
      this.router.add("/.well-known/fedify/bench/stats", "benchmarkStats");
      this.router.add("/.well-known/fedify/bench/trigger", "benchmarkTrigger");
    }
  }

  override _getTracer(): Tracer {
    return this.tracerProvider.getTracer(metadata.name, metadata.version);
  }

  resolveTaskQueue(taskName: string): MessageQueue | undefined {
    const def = this.taskDefinitions.get(taskName);
    const resolved = def?.queue ?? this.taskQueue;
    if (resolved != null) return resolved;
    return this.taskQueueResolution === "strict" ? undefined : this.outboxQueue;
  }

  async #listenQueue(
    queue: MessageQueue,
    ctxData: TContextData,
    signal?: AbortSignal,
  ): Promise<void> {
    try {
      await queue.listen((msg) => this.processQueuedTask(ctxData, msg), {
        signal,
      });
    } catch (error) {
      this.startedQueues.delete(queue);
      this.#failedQueueListeners.add(queue);
      throw error;
    }
  }

  async _startQueueInternal(
    ctxData: TContextData,
    signal?: AbortSignal,
    queue?: keyof FederationQueueOptions,
    automatic = false,
  ): Promise<void> {
    // Tasks fall back to the outbox queue and may add per-task queues; the
    // identity Set then starts each instance once even when roles share one.
    type QueueNameMessage = [
      keyof FederationQueueOptions,
      MessageQueue | undefined,
    ];
    const taskQueue =
      this.taskQueue ??
      (this.taskQueueResolution === "fallback" ? this.outboxQueue : undefined);
    const customQueues = this.taskDefinitions
      .values()
      .map((def): QueueNameMessage => ["task", def.queue]);
    const targets: QueueNameMessage[] = [
      ["inbox", this.inboxQueue],
      ["outbox", this.outboxQueue],
      ["fanout", this.fanoutQueue],
      ["task", taskQueue],
      ...customQueues,
    ];
    const logger = getLogger(["fedify", "federation", "queue"]);
    const promises: Promise<void>[] = [];
    for (const [role, target] of targets) {
      if (target == null || !(queue == null || queue === role)) continue;
      if (
        this.startedQueues.has(target) ||
        (automatic && this.#failedQueueListeners.has(target))
      )
        continue;
      this.startedQueues.add(target);
      logger.debug("Starting a {role} queue worker.", { role });
      promises.push(this.#listenQueue(target, ctxData, signal));
    }
    await Promise.all(promises);
  }

  #queueStartupFailureReported = false;

  _startQueueAutomatically(ctxData: TContextData): void {
    this._startQueueInternal(ctxData, undefined, undefined, true).catch(
      (error) => {
        if (this.#queueStartupFailureReported) return;
        this.#queueStartupFailureReported = true;
        getLogger(["fedify", "federation", "queue"]).warn(
          "Failed to start queue workers automatically: {error}",
          { error },
        );
      },
    );
  }

  async processQueuedTask(
    contextData: TContextData,
    message: Message,
  ): Promise<void> {
    const extractedContext = propagation.extract(
      context.active(),
      message.traceContext,
    );
    let provenance: OutboundProvenance = emptyProvenance;
    if (message.type !== "task") {
      try {
        provenance = restoreProvenance(message.provenance);
      } catch (error) {
        try {
          getLogger(["fedify", "federation", "queue"]).warn(
            "Ignoring invalid provenance in queue message {messageId}: {error}",
            { messageId: message.id, error },
          );
        } catch {
          // A logging sink must not prevent processing a queued task.
        }
      }
    }
    if (message.type !== "task" && message.provenance !== undefined) {
      message = { ...message, provenance };
    }
    return await withContext(
      {
        messageId: message.id,
        inboxRequestId: undefined,
        ...sourceLogContext(provenance),
      },
      async () => {
        if (message.type === "fanout") {
          const observers = this.outboundObservers;
          const worker = this.#createOutboundWorkerObservation(
            contextData,
            message,
            provenance,
            observers.onWorker,
          );
          const common: QueueTaskCommonAttributes = {
            role: "fanout",
            queue: this.fanoutQueue,
            activityType: message.activityType,
          };
          const execute = () =>
            this.#runWorkerSpan(
              "activitypub.fanout",
              { "activitypub.activity.type": message.activityType },
              extractedContext,
              this.#instrumentWorkerBody(
                common,
                async (span) => {
                  if (message.activityId != null) {
                    span.setAttribute(
                      "activitypub.activity.id",
                      message.activityId,
                    );
                  }
                  await this.#listenFanoutMessage(
                    contextData,
                    message,
                    provenance,
                    span,
                    trace.getSpanContext(extractedContext),
                    observers,
                    worker,
                  );
                  return { outcome: "completed" };
                },
                classifyAbortableError,
              ),
              worker,
            );
          await (worker == null ? execute() : worker.run(execute));
        } else if (message.type === "outbox") {
          const observers = this.outboundObservers;
          const worker = this.#createOutboundWorkerObservation(
            contextData,
            message,
            provenance,
            observers.onWorker,
          );
          const common: QueueTaskCommonAttributes = {
            role: "outbox",
            queue: this.outboxQueue,
            activityType: message.activityType,
          };
          const budget = readAttemptBudget(message);
          const state = createOutboxExecutionState(budget);
          const execute = () =>
            this.#runWorkerSpan(
              "activitypub.outbox",
              {
                "activitypub.activity.type": message.activityType,
                "activitypub.activity.retries": message.attempt,
              },
              extractedContext,
              this.#instrumentWorkerBody(
                common,
                async (span) => {
                  if (message.activityId != null) {
                    span.setAttribute(
                      "activitypub.activity.id",
                      message.activityId,
                    );
                  }
                  await this.#listenOutboxMessage(
                    contextData,
                    message,
                    span,
                    provenance,
                    observers,
                    budget,
                    state,
                    worker,
                  );
                  return { outcome: "completed" };
                },
                classifyAbortableError,
              ),
              worker,
            );
          try {
            await (worker == null ? execute() : worker.run(execute));
          } catch (error) {
            // Paths that did not use a round of a limited budget are left to
            // the queue as before:
            if (!(state.limited && state.consumed)) throw error;
            try {
              getLogger(["fedify", "federation", "outbox"]).error(
                "An error occurred after activity {activityId} used a " +
                  "delivery round to {inbox}; not letting the queue deliver " +
                  "it again because the send limits automatic retries:\n" +
                  "{error}",
                {
                  activityId: message.activityId,
                  inbox: message.inbox,
                  settled: state.settled,
                  error,
                },
              );
            } catch {
              // Logging is best effort, and must not let the queue retry.
            }
          }
        } else if (message.type === "inbox") {
          const common: QueueTaskCommonAttributes = {
            role: "inbox",
            queue: this.inboxQueue,
          };
          await this.#runWorkerSpan(
            "activitypub.inbox",
            { "activitypub.shared_inbox": message.identifier == null },
            extractedContext,
            this.#instrumentWorkerBody(
              common,
              async (span) => {
                await this.#listenInboxMessage(
                  contextData,
                  message,
                  span,
                  provenance,
                  (activityType) => {
                    common.activityType = activityType;
                  },
                );
                return { outcome: "completed" };
              },
              classifyAbortableError,
            ),
          );
        } else if (message.type === "task") {
          const registered = this.taskDefinitions.get(message.taskName) != null;
          const common: QueueTaskCommonAttributes = {
            role: "task",
            queue: this.resolveTaskQueue(message.taskName),
            taskName: registered ? message.taskName : undefined,
          };
          await this.#runWorkerSpan(
            "fedify.task",
            {
              "fedify.task.name": message.taskName,
              "fedify.task.attempt": message.attempt,
            },
            extractedContext,
            this.#instrumentWorkerBody(
              common,
              () => this.#listenTaskMessage(contextData, message),
              classifyTaskError,
            ),
          );
        }
      },
    );
  }

  #createOutboundWorkerObservation(
    contextData: TContextData,
    message: FanoutMessage | OutboxMessage,
    provenance: OutboundProvenance,
    callback: OutboundObservers<TContextData>["onWorker"],
  ): OutboundWorkerObservation<TContextData> | undefined {
    if (callback == null) return undefined;
    let documentLoader: DocumentLoader | undefined;
    let contextLoader: DocumentLoader | undefined;
    return new OutboundWorkerObservation(
      () => {
        const loaderOptions = this.#getLoaderOptions(message.baseUrl);
        return new ContextImpl({
          [outboundProvenance]: provenance,
          federation: this,
          url: new URL("/", message.baseUrl),
          data: contextData,
          documentLoader: (...args) =>
            (documentLoader ??= this.documentLoaderFactory(loaderOptions))(
              ...args,
            ),
          contextLoader: (...args) =>
            (contextLoader ??= this.contextLoaderFactory(loaderOptions))(
              ...args,
            ),
        });
      },
      callback,
      message,
      provenance,
    );
  }

  /**
   * Opens a CONSUMER span for a queue worker and scopes the extracted trace
   * context around its body.  The body—typically built by
   * {@link FederationImpl.instrumentWorkerBody}—receives the span and returns
   * the context-scoped worker callback.
   * @param spanName The consumer span name (for example, `"fedify.task"`).
   * @param spanAttributes The initial span attributes.
   * @param extractedContext The trace context extracted from the message.
   * @param instrumentedBody Builds the context-scoped worker callback for the
   *                         opened span.
   */
  async #runWorkerSpan(
    spanName: string,
    spanAttributes: Attributes,
    extractedContext: ReturnType<typeof propagation.extract>,
    instrumentedBody: (span: Span) => () => Promise<void>,
    worker?: OutboundWorkerObservation<TContextData>,
  ): Promise<void> {
    await this._getTracer().startActiveSpan(
      spanName,
      { kind: SpanKind.CONSUMER, attributes: spanAttributes },
      extractedContext,
      async (span: Span) => {
        worker?.setSpan(span, trace.getSpanContext(extractedContext));
        const spanCtx = span.spanContext();
        return await withContext(
          { traceId: spanCtx.traceId, spanId: spanCtx.spanId },
          instrumentedBody(span),
        );
      },
    );
  }

  /**
   * Wraps a worker body with the shared `fedify.queue.task.*` boundary
   * telemetry, returning the instrumented body keyed by its span.  The
   * instrumentation records the started, outcome, and duration metrics, pairs
   * the in-flight increment with its decrement, sets the span's error status
   * from the terminal outcome, and ends the span.  The fanout, outbox, inbox,
   * and task workers differ only in `common`, the body, and how a thrown error
   * maps to an outcome.
   * @param common The shared queue-task metric attributes for this worker.
   * @param run Runs the worker body and resolves to its terminal outcome.
   * @param classifyError Maps a thrown error to a terminal outcome.
   */
  #instrumentWorkerBody =
    (
      common: QueueTaskCommonAttributes,
      run: (span: Span) => Promise<QueueTaskDispatchResult>,
      classifyError: (error: unknown) => QueueTaskDispatchResult,
    ) =>
    (span: Span) =>
    async () => {
      this.metrics.recordQueueTaskStarted(common);
      this.metrics.incrementQueueTaskInFlight(common);
      const startedAt = performance.now();
      let result: QueueTaskDispatchResult = { outcome: "completed" };
      try {
        result = await run(span);
      } catch (e) {
        result = classifyError(e);
        throw e;
      } finally {
        if (result.outcome === "failed") {
          if (result.failureReason != null) {
            span.setAttribute(
              "fedify.task.failure_reason",
              result.failureReason,
            );
          }
          span.setStatus({
            code: SpanStatusCode.ERROR,
            ...(result.error == null ? {} : { message: String(result.error) }),
          });
        }
        this.metrics.recordQueueTaskOutcome(
          common,
          result.outcome,
          getDurationMs(startedAt),
          result.outcome === "failed" ? result.failureReason : undefined,
        );
        this.metrics.decrementQueueTaskInFlight(common);
        span.end();
      }
    };

  async #listenFanoutMessage(
    data: TContextData,
    message: FanoutMessage,
    provenance: OutboundProvenance,
    span: Span,
    parentSpanContext: SpanContext | undefined,
    observers: OutboundObservers<TContextData>,
    worker?: OutboundWorkerObservation<TContextData>,
  ): Promise<void> {
    worker?.enableActions();
    const logger = getLogger(["fedify", "federation", "fanout"]);
    const attemptLimit = readFanoutMaxAttempts(message);
    if (
      attemptLimit.kind === "invalid" ||
      (attemptLimit.kind === "limited" && this.outboxQueue == null)
    ) {
      const inboxUrls = globalThis.Object.keys(message.inboxes);
      if (attemptLimit.kind === "invalid") {
        worker?.abandon("invalid-attempt-limit", inboxUrls);
        logger.warn(
          "Not fanning out activity {activityId} because its queued attempt " +
            "limit is invalid: {reason}",
          { activityId: message.activityId, reason: attemptLimit.reason },
        );
      } else {
        // Delivering at once would not limit the retries the send asked for:
        worker?.abandon("queue-unavailable", inboxUrls);
        logger.warn(
          "Not fanning out activity {activityId} because it limits its " +
            "attempts, which requires an outbox queue.",
          { activityId: message.activityId },
        );
      }
      recordOutboxActivity(
        this.meterProvider,
        "abandoned",
        message.activityType,
      );
      return;
    }
    logger.debug(
      "Fanning out activity {activityId} to {inboxes} inbox(es)...",
      () => ({
        activityId: message.activityId,
        inboxes: globalThis.Object.keys(message.inboxes).length,
      }),
    );
    const importKeys = () =>
      Promise.all(
        message.keys.map(async ({ keyId, privateKey }) => ({
          keyId: new URL(keyId),
          privateKey: await importJwk(privateKey, "private"),
        })),
      );
    const keys: SenderKeyPair[] =
      worker == null
        ? await importKeys()
        : await worker.prepare("key-import", importKeys);
    const parseActivity = () =>
      Activity.fromJsonLd(message.activity, {
        contextLoader: this.contextLoaderFactory({
          allowPrivateAddress: this.allowPrivateAddress,
          userAgent: this.userAgent,
        }),
        documentLoader: this.documentLoaderFactory({
          allowPrivateAddress: this.allowPrivateAddress,
          userAgent: this.userAgent,
        }),
        tracerProvider: this.tracerProvider,
      });
    const activity =
      worker == null
        ? await parseActivity()
        : await worker.prepare("activity-parsing", parseActivity);
    const createContext = () =>
      this.#createContext(new URL(message.baseUrl), data, {
        [outboundProvenance]: provenance,
        documentLoader: this.documentLoaderFactory({
          allowPrivateAddress: this.allowPrivateAddress,
          userAgent: this.userAgent,
        }),
      });
    const context =
      worker == null
        ? createContext()
        : await worker.prepare("context-preparation", createContext);
    worker?.useContext(context);
    const observation = await OutboundBroadcastObservation.resumeFanout(
      context,
      observers,
      message,
      span,
      parentSpanContext,
    );
    await this.sendActivity(keys, message.inboxes, activity, {
      collectionSync: message.collectionSync,
      orderingKey: message.orderingKey,
      normalizeExistingProofs: message.normalizeExistingProofs,
      activityJsonLd: message.activity,
      observation,
      worker,
      context,
      ...(attemptLimit.kind === "limited"
        ? { maxAttempts: attemptLimit.maxAttempts }
        : {}),
    });
  }

  async #listenOutboxMessage(
    contextData: TContextData,
    message: OutboxMessage,
    span: Span,
    provenance: OutboundProvenance,
    observers: OutboundObservers<TContextData>,
    budget: AttemptBudgetState,
    state: OutboxExecutionState,
    worker?: OutboundWorkerObservation<TContextData>,
  ): Promise<void> {
    const { onAttempt, onHttpExchange } = observers;
    worker?.enableActions();
    const logger = getLogger(["fedify", "federation", "outbox"]);
    const logData = {
      keyIds: message.keys.map((pair) => pair.keyId),
      inbox: message.inbox,
      activity: message.activity,
      activityId: message.activityId,
      attempt: message.attempt,
      headers: message.headers,
    };
    const routes =
      message.gatewayInboxes != null && message.gatewayInboxes.length > 1
        ? message.gatewayInboxes
        : [message.inbox];
    // A delivery with no round left, or whose budget cannot be trusted, is
    // not sent at all, before its keys are even imported:
    if (budget.kind === "invalid" || budget.kind === "exhausted") {
      if (budget.kind === "invalid") {
        worker?.abandon("invalid-attempt-limit", routes);
        logger.warn(
          "Not sending activity {activityId} to {inbox} because its queued " +
            "attempt limit is invalid: {reason}",
          { ...logData, reason: budget.reason },
        );
      } else {
        worker?.abandon("attempt-limit-reached", routes);
        logger.warn(
          "Not sending activity {activityId} to {inbox} because it already " +
            "used all {maxAttempts} allowed delivery rounds.",
          { ...logData, maxAttempts: budget.maxAttempts },
        );
      }
      recordOutboxActivity(
        this.meterProvider,
        "abandoned",
        message.activityType,
      );
      return;
    }
    const tracker = new OutboxRouteTracker(state, worker, routes);
    const onDelivered = state.limited
      ? () => {
          state.settled = "delivered";
        }
      : undefined;
    const keys: SenderKeyPair[] = [];
    let rsaKeyPair: SenderKeyPair | null = null;
    for (const { keyId, privateKey } of message.keys) {
      const importPair = async (): Promise<SenderKeyPair> => ({
        keyId: new URL(keyId),
        privateKey: await importJwk(privateKey, "private"),
      });
      const pair =
        worker == null
          ? await importPair()
          : await worker.prepare("key-import", importPair);
      if (
        rsaKeyPair == null &&
        pair.privateKey.algorithm.name === "RSASSA-PKCS1-v1_5"
      ) {
        rsaKeyPair = pair;
      }
      keys.push(pair);
    }
    const loaderOptions = this.#getLoaderOptions(message.baseUrl);
    let observationContext: ContextImpl<TContextData> | undefined;
    let observationDocumentLoader: DocumentLoader | undefined;
    let observationContextLoader: DocumentLoader | undefined;
    const observation = OutboundAttemptObserver.resumeOutbox(
      () =>
        worker?.getContext() ??
        (observationContext ??= new ContextImpl({
          [outboundProvenance]: provenance,
          federation: this,
          url: new URL("/", message.baseUrl),
          data: contextData,
          // Observing settlement must not create loaders or perform lookups.
          documentLoader: (...args) =>
            (observationDocumentLoader ??=
              this.documentLoaderFactory(loaderOptions))(...args),
          contextLoader: (...args) =>
            (observationContextLoader ??=
              this.contextLoaderFactory(loaderOptions))(...args),
        })),
      onAttempt,
      message,
      provenance,
      onHttpExchange,
      observers,
      observers.responseBodyCapture,
    );
    let parsedActorIds: URL[] | undefined;
    const getActorIds = () => {
      parsedActorIds ??= (message.actorIds ?? []).flatMap((id) => {
        try {
          return [new URL(id)];
        } catch {
          logger.warn("Invalid actorId URL in OutboxMessage: {id}", { id });
          return [];
        }
      });
      return parsedActorIds;
    };
    const parseActivity = () => {
      const contextLoader = this.contextLoaderFactory(loaderOptions);
      const documentLoader =
        rsaKeyPair == null
          ? this.documentLoaderFactory(loaderOptions)
          : this.authenticatedDocumentLoaderFactory(rsaKeyPair, loaderOptions);
      return Activity.fromJsonLd(message.activity, {
        contextLoader,
        documentLoader,
        tracerProvider: this.tracerProvider,
        verifyPortableObject: createPortableObjectVerifier(
          documentLoader,
          contextLoader,
          this,
        ),
      });
    };
    const enqueueHeldOutboxMessage = async (
      delay: Temporal.Duration,
      heldSince: Temporal.Instant,
      preparationFailures?: readonly OutboundWorkerPreparationDiagnostic[],
    ) => {
      const { outboxQueue } = this;
      if (outboxQueue == null) return;
      const attemptBudget = getContinuationBudget(state);
      const heldMessage = {
        ...message,
        circuitHeld: true,
        circuitHeldSince: heldSince.toString(),
        ...(attemptBudget == null ? {} : { attemptBudget }),
      } satisfies OutboxMessage;
      const enqueueOptions = {
        delay: clampNegativeDelay(delay),
        orderingKey: message.orderingKey,
      };
      const enqueue = tracker.continuation(() =>
        outboxQueue.enqueue(heldMessage, enqueueOptions),
      );
      await (worker == null
        ? enqueue()
        : worker.enqueue(
            "defer",
            heldMessage,
            enqueueOptions.delay,
            enqueue,
            preparationFailures,
          ));
      this.metrics.recordQueueTaskEnqueued(
        {
          role: "outbox",
          queue: outboxQueue,
          activityType: heldMessage.activityType,
        },
        heldMessage.attempt,
      );
    };
    const dropHeldOutboxMessage = async (
      circuit: CircuitBreaker,
      remoteHost: string,
      inbox: URL,
      heldSince: Temporal.Instant,
      activity: Awaited<ReturnType<typeof parseActivity>>,
    ) => {
      await circuit.dropActivity(remoteHost, {
        inbox,
        activity,
        activityId: message.activityId,
        activityType: message.activityType,
        actorIds: getActorIds(),
        heldSince,
      });
      if (this.outboxPermanentFailureHandler != null) {
        const ctx = this.#createContext(new URL(message.baseUrl), contextData, {
          [outboundProvenance]: provenance,
          documentLoader: this.documentLoaderFactory(loaderOptions),
        });
        try {
          await this.outboxPermanentFailureHandler(ctx, {
            reason: "circuit-breaker-ttl",
            inbox,
            activity,
            error: new SendActivityError(
              inbox,
              0,
              "Circuit breaker held activity expired.",
              "",
            ),
            statusCode: 0,
            circuitHeldSince: heldSince,
            actorIds: getActorIds(),
          });
        } catch (handlerError) {
          worker?.dropFailure([inbox.href], handlerError);
          logger.error(
            "An unexpected error occurred in " +
              "outboxPermanentFailureHandler:\n{error}",
            { ...logData, error: handlerError },
          );
        }
      }
      recordOutboxActivity(
        this.meterProvider,
        "abandoned",
        message.activityType,
      );
    };
    const { gatewayInboxes } = message;
    if (gatewayInboxes != null && gatewayInboxes.length > 1) {
      const preparationFailuresByRoute = new Map<
        string,
        readonly OutboundWorkerPreparationDiagnostic[]
      >();
      try {
        await this.#listenGatewayOutboxMessage(
          contextData,
          {
            ...message,
            gatewayInboxes,
          },
          span,
          {
            observation,
            worker,
            provenance,
            keys,
            logData,
            getActorIds,
            parseActivity,
            dropHeldOutboxMessage,
            state,
            tracker,
            onDelivered,
            preparationFailuresByRoute,
          },
        );
      } catch (error) {
        if (!(state.limited && state.consumed)) throw error;
        this.#containLimitedOutboxFailure(error, {
          span,
          tracker,
          state,
          logData,
          inbox: message.inbox,
          activityType: message.activityType,
          preparationFailures: tracker.pending.flatMap(
            (route) => preparationFailuresByRoute.get(route) ?? [],
          ),
        });
      }
      return;
    }
    // Everything in the try block uses a round of a limited budget, except
    // the circuit breaker's handling before sending, which sends nothing:
    let preSendCircuitStep = false;
    try {
      const parseInbox = () => new URL(message.inbox);
      const inbox =
        worker == null
          ? parseInbox()
          : await worker.prepare("validation", parseInbox);
      const circuit =
        this.outboxQueue == null ? undefined : this.circuitBreaker;
      const remoteHost = getRemoteHost(inbox);
      let decision: CircuitBreakerBeforeSendDecision | undefined;
      if (circuit != null) {
        try {
          decision = await circuit.beforeSend(remoteHost, message);
        } catch (circuitError) {
          getLogger(["fedify", "federation", "circuit"]).error(
            "Failed to check circuit breaker state before sending; " +
              "proceeding with delivery:\n{error}",
            { ...logData, remoteHost, error: circuitError },
          );
        }
      }
      if (decision != null && circuit != null) {
        if (decision.type === "hold") {
          preSendCircuitStep = true;
          recordCircuitBreakerHeldSpanEvent(span, remoteHost, decision.state);
          await enqueueHeldOutboxMessage(decision.delay, decision.heldSince);
          return;
        }
        if (decision.type === "drop") {
          preSendCircuitStep = true;
          tracker.abandon("held-ttl-expired", [inbox.href], undefined, [
            message.inbox,
          ]);
          const drop = tracker.submission(async () => {
            const activity = await parseActivity();
            await dropHeldOutboxMessage(
              circuit,
              remoteHost,
              inbox,
              decision.heldSince,
              activity,
            );
          });
          await (worker == null ? drop() : worker.drop([inbox.href], drop));
          return;
        }
        if (decision.stateChange != null) {
          recordCircuitBreakerSpanEvent(span, remoteHost, decision.stateChange);
        }
      }
      state.consumed = true;
      await sendActivity({
        attemptStarted: worker?.attemptStarted,
        observation,
        ...(onDelivered == null ? {} : { onDelivered }),
        allowPrivateAddress: this.allowPrivateAddress,
        keys,
        activity: message.activity,
        activityId: message.activityId,
        activityType: message.activityType,
        inbox,
        sharedInbox: message.sharedInbox,
        headers:
          worker == null
            ? new Headers(message.headers)
            : await worker.prepare(
                "request-preparation",
                () => new Headers(message.headers),
              ),
        specDeterminer: new KvSpecDeterminer(
          this.kv,
          this.kvPrefixes.httpMessageSignaturesSpec,
          this.firstKnock,
          { specTtl: this.httpMessageSignaturesSpecTtl },
        ),
        meterProvider: this.meterProvider,
        tracerProvider: this.tracerProvider,
      });
      tracker.delivered();
      if (circuit != null) {
        try {
          const stateChange = await circuit.recordSuccess(remoteHost);
          if (stateChange != null) {
            recordCircuitBreakerSpanEvent(span, remoteHost, stateChange);
          }
        } catch (error) {
          getLogger(["fedify", "federation", "circuit"]).error(
            "Failed to record successful delivery in circuit breaker state; " +
              "the activity was already delivered:\n{error}",
            { ...logData, remoteHost, error },
          );
        }
      }
    } catch (error) {
      if (!preSendCircuitStep) state.consumed = true;
      if (state.limited && state.settled === "delivered") {
        // The inbox accepted the activity, so a failure of the local work
        // after it is no reason to send it again:
        await this.#settleDeliveredOutboxMessage(
          span,
          message.inbox,
          logData,
          error,
        );
        return;
      }
      let preparationFailures: readonly OutboundWorkerPreparationDiagnostic[] =
        [];
      const handleFailure = async () => {
        preparationFailures =
          worker?.recordPreparationFailure(error, message.inbox) ?? [];
        span.setStatus({ code: SpanStatusCode.ERROR, message: String(error) });
        const remoteHost = (() => {
          if (error instanceof SendActivityError) {
            return getRemoteHost(error.inbox);
          }
          try {
            return getRemoteHost(new URL(message.inbox));
          } catch {
            logger.warn(
              "Invalid inbox URL in queued outbox message: {inbox}",
              logData,
            );
            return undefined;
          }
        })();
        let retryAfterDelay: Temporal.Duration | undefined;
        let circuitHold:
          | {
              delay: Temporal.Duration;
              heldSince: Temporal.Instant;
              remoteHost: string;
              state: "open" | "half-open";
            }
          | undefined;
        let circuitDrop:
          | {
              circuit: CircuitBreaker;
              remoteHost: string;
              inbox: URL;
              heldSince: Temporal.Instant;
            }
          | undefined;
        let retryPolicyDelay: Temporal.Duration | null | undefined;
        let policyDelayCalculated = false;
        const getPolicyDelay = () => {
          if (!policyDelayCalculated) {
            retryPolicyDelay = this.outboxRetryPolicy({
              elapsedTime: Temporal.Instant.from(message.started).until(
                Temporal.Now.instant(),
              ),
              attempts: message.attempt,
            });
            policyDelayCalculated = true;
          }
          return retryPolicyDelay;
        };
        const isPermanentFailure =
          error instanceof SendActivityError &&
          this.permanentFailureStatusCodes.includes(error.statusCode);
        if (
          !isPermanentFailure &&
          error instanceof SendActivityError &&
          (error.statusCode === 429 || error.statusCode === 503)
        ) {
          retryAfterDelay = parseRetryAfter(error.responseHeaders);
        }
        if (
          remoteHost != null &&
          this.outboxQueue != null &&
          this.circuitBreaker != null
        ) {
          try {
            if (error instanceof SendActivityError) {
              const { statusCode } = error;
              const stateChange =
                isPermanentFailure ||
                statusCode === 429 ||
                (statusCode >= 400 && statusCode < 500)
                  ? await this.circuitBreaker.recordReachableFailure(remoteHost)
                  : statusCode >= 500
                    ? await this.circuitBreaker.recordFailure(remoteHost)
                    : undefined;
              if (stateChange != null) {
                recordCircuitBreakerSpanEvent(span, remoteHost, stateChange);
              }
            } else if (isTransportDeliveryError(error)) {
              const stateChange =
                await this.circuitBreaker.recordFailure(remoteHost);
              if (stateChange != null) {
                recordCircuitBreakerSpanEvent(span, remoteHost, stateChange);
              }
            }
            if (!isPermanentFailure) {
              const circuitDecision = await this.circuitBreaker.beforeSend(
                remoteHost,
                message,
              );
              if (circuitDecision.type === "hold") {
                circuitHold = {
                  delay: circuitDecision.delay,
                  heldSince: circuitDecision.heldSince,
                  remoteHost,
                  state: circuitDecision.state,
                };
              } else if (circuitDecision.type === "drop") {
                circuitDrop = {
                  circuit: this.circuitBreaker,
                  remoteHost,
                  inbox: new URL(message.inbox),
                  heldSince: circuitDecision.heldSince,
                };
              }
            }
          } catch (circuitError) {
            getLogger(["fedify", "federation", "circuit"]).error(
              "Failed to update circuit breaker state after delivery failure; " +
                "falling back to normal failure handling:\n{error}",
              { ...logData, remoteHost, error: circuitError },
            );
          }
        }
        span.addEvent("activitypub.delivery.failed", {
          ...(remoteHost == null
            ? {}
            : { "activitypub.remote.host": remoteHost }),
          "activitypub.delivery.attempt": message.attempt,
          "activitypub.delivery.permanent_failure": isPermanentFailure,
          ...(error instanceof SendActivityError
            ? { "http.response.status_code": error.statusCode }
            : {}),
        });
        const activity = await parseActivity();
        try {
          await this.onOutboxError?.(error as Error, activity);
        } catch (error) {
          logger.error(
            "An unexpected error occurred in onError handler:\n{error}",
            { ...logData, error },
          );
        }

        if (circuitDrop != null) {
          tracker.abandon(
            "held-ttl-expired",
            [circuitDrop.inbox.href],
            preparationFailures,
            [message.inbox],
          );
          const drop = tracker.submission(() =>
            dropHeldOutboxMessage(
              circuitDrop.circuit,
              circuitDrop.remoteHost,
              circuitDrop.inbox,
              circuitDrop.heldSince,
              activity,
            ),
          );
          await (worker == null
            ? drop()
            : worker.drop([circuitDrop.inbox.href], drop));
          return;
        }

        // Check if the error is a permanent delivery failure
        if (isPermanentFailure) {
          tracker.abandon(
            "permanent-failure",
            [message.inbox],
            preparationFailures,
          );
          this.metrics.recordPermanentFailure(error.inbox, error.statusCode);
          logger.warn(
            "Permanent delivery failure for activity {activityId} to " +
              "{inbox} ({status}); not retrying.",
            {
              ...logData,
              status: error.statusCode,
            },
          );
          if (this.outboxPermanentFailureHandler != null) {
            const drop = tracker.submission(async () => {
              const ctx = this.#createContext(
                new URL(message.baseUrl),
                contextData,
                {
                  [outboundProvenance]: provenance,
                  documentLoader: this.documentLoaderFactory(loaderOptions),
                },
              );
              try {
                await this.outboxPermanentFailureHandler!(ctx, {
                  reason: "http",
                  inbox: new URL(message.inbox),
                  activity,
                  error,
                  statusCode: error.statusCode,
                  actorIds: getActorIds(),
                });
              } catch (handlerError) {
                worker?.dropFailure([message.inbox], handlerError);
                logger.error(
                  "An unexpected error occurred in " +
                    "outboxPermanentFailureHandler:\n{error}",
                  { ...logData, error: handlerError },
                );
              }
            });
            await (worker == null
              ? drop()
              : worker.drop([message.inbox], drop));
          }
          recordOutboxActivity(
            this.meterProvider,
            "abandoned",
            message.activityType,
          );
          return;
        }

        // Neither a hold nor a retry may exceed the rounds the send allows:
        if (isLastRound(state)) {
          tracker.abandon(
            "attempt-limit-reached",
            [message.inbox],
            preparationFailures,
          );
          recordOutboxActivity(
            this.meterProvider,
            "abandoned",
            message.activityType,
          );
          logger.error(
            "Failed to send activity {activityId} to {inbox} after " +
              "{roundsUsed} of {maxAttempts} allowed delivery rounds; giving " +
              "up:\n{error}",
            {
              ...logData,
              roundsUsed: state.budget!.consumedRounds + 1,
              maxAttempts: state.budget!.maxAttempts,
              error,
            },
          );
          return;
        }

        if (circuitHold != null && getPolicyDelay() != null) {
          logger.error(
            "Failed to send activity {activityId} to {inbox}; holding because " +
              "the remote host circuit is open:\n{error}",
            { ...logData, error },
          );
          recordCircuitBreakerHeldSpanEvent(
            span,
            circuitHold.remoteHost,
            circuitHold.state,
          );
          const circuit = this.circuitBreaker;
          const holdDelay =
            retryAfterDelay == null || circuit == null
              ? circuitHold.delay
              : circuit.capHeldDelay(
                  circuitHold.heldSince,
                  maxDelay(circuitHold.delay, retryAfterDelay),
                );
          await enqueueHeldOutboxMessage(
            holdDelay,
            circuitHold.heldSince,
            preparationFailures,
          );
          return;
        }

        // Skip retry logic if the message queue backend handles retries
        // automatically, unless the send limits them, which the backend's
        // redelivery would not:
        if (
          this.outboxQueue?.nativeRetrial &&
          retryAfterDelay == null &&
          !(state.limited && state.consumed)
        ) {
          logger.error(
            "Failed to send activity {activityId} to {inbox}; backend will handle retry:\n{error}",
            { ...logData, error },
          );
          throw error;
        }

        const policyDelay = getPolicyDelay();
        const delay =
          policyDelay == null ? null : (retryAfterDelay ?? policyDelay);
        if (delay != null) {
          logger.error(
            "Failed to send activity {activityId} to {inbox} (attempt " +
              "#{attempt}); retry...:\n{error}",
            { ...logData, error },
          );
          const attemptBudget = getContinuationBudget(state);
          const retryMessage = {
            ...message,
            attempt: message.attempt + 1,
            ...(attemptBudget == null ? {} : { attemptBudget }),
          } satisfies OutboxMessage;
          const { outboxQueue } = this;
          if (outboxQueue != null) {
            const enqueueOptions = {
              delay: clampNegativeDelay(delay),
              orderingKey: message.orderingKey,
            };
            const enqueue = tracker.continuation(() =>
              outboxQueue.enqueue(retryMessage, enqueueOptions),
            );
            await (worker == null
              ? enqueue()
              : worker.enqueue(
                  "retry",
                  retryMessage,
                  enqueueOptions.delay,
                  enqueue,
                  preparationFailures,
                ));
            this.metrics.recordQueueTaskEnqueued(
              {
                role: "outbox",
                queue: outboxQueue,
                activityType: retryMessage.activityType,
              },
              retryMessage.attempt,
            );
            recordOutboxActivity(
              this.meterProvider,
              "retried",
              retryMessage.activityType,
            );
          } else {
            tracker.abandon(
              "queue-unavailable",
              [message.inbox],
              preparationFailures,
            );
            logger.error(
              "Failed to send activity {activityId} to {inbox}, and no " +
                "outbox queue is configured to retry it; giving up:\n{error}",
              { ...logData, error },
            );
            recordOutboxActivity(
              this.meterProvider,
              "abandoned",
              message.activityType,
            );
          }
        } else {
          tracker.abandon(
            "retry-policy-declined",
            [message.inbox],
            preparationFailures,
          );
          logger.error(
            "Failed to send activity {activityId} to {inbox} after {attempt} " +
              "attempts; giving up:\n{error}",
            { ...logData, error },
          );
          recordOutboxActivity(
            this.meterProvider,
            "abandoned",
            message.activityType,
          );
        }
      };
      if (!(state.limited && state.consumed)) {
        await handleFailure();
        return;
      }
      try {
        await handleFailure();
      } catch (failure) {
        this.#containLimitedOutboxFailure(failure, {
          span,
          tracker,
          state,
          logData,
          inbox: message.inbox,
          activityType: message.activityType,
          preparationFailures,
        });
      }
      return;
    }
    logger.info("Successfully sent activity {activityId} to {inbox}.", {
      ...logData,
    });
  }

  /**
   * Finishes a limited delivery whose inbox accepted the activity even though
   * the work after the response failed: the failure is no reason to send it
   * again, but the circuit breaker still learns that the remote host
   * succeeded, so that its recovery probe is released.  Nothing here throws.
   */
  async #settleDeliveredOutboxMessage(
    span: Span,
    inbox: string,
    logData: Record<string, unknown>,
    error: unknown,
  ): Promise<void> {
    try {
      getLogger(["fedify", "federation", "outbox"]).warn(
        "Delivered activity {activityId} to {inbox}, but the local work " +
          "after the delivery failed; not retrying because the send limits " +
          "automatic retries:\n{error}",
        { ...logData, inbox, error },
      );
    } catch {
      // Logging is best effort.
    }
    const circuit = this.outboxQueue == null ? undefined : this.circuitBreaker;
    if (circuit == null) return;
    let remoteHost: string;
    try {
      remoteHost = getRemoteHost(new URL(inbox));
    } catch {
      return;
    }
    try {
      const stateChange = await circuit.recordSuccess(remoteHost);
      if (stateChange != null) {
        recordCircuitBreakerSpanEvent(span, remoteHost, stateChange);
      }
    } catch (circuitError) {
      try {
        getLogger(["fedify", "federation", "circuit"]).error(
          "Failed to record successful delivery in circuit breaker state; " +
            "the activity was already delivered:\n{error}",
          { ...logData, remoteHost, error: circuitError },
        );
      } catch {
        // Logging is best effort.
      }
    }
  }

  /**
   * Contains a failure of a limited delivery after it used a delivery round,
   * so that the queue does not deliver the message again, which would exceed
   * the rounds the send allows.  If no queue operation was submitted and no
   * route had ended, the remaining routes are abandoned as
   * `"continuation-failed"`.  Every diagnostic is best effort; nothing here
   * throws.
   */
  #containLimitedOutboxFailure(
    error: unknown,
    {
      span,
      tracker,
      state,
      logData,
      inbox,
      activityType,
      preparationFailures,
    }: {
      readonly span: Span;
      readonly tracker: OutboxRouteTracker<TContextData>;
      readonly state: OutboxExecutionState;
      readonly logData: Record<string, unknown>;
      readonly inbox: string;
      readonly activityType: string;
      readonly preparationFailures: readonly OutboundWorkerPreparationDiagnostic[];
    },
  ): void {
    const logger = getLogger(["fedify", "federation", "outbox"]);
    const settled = state.settled !== "none";
    // A submitted queue operation records its own failure:
    const pending = settled || tracker.submitted ? [] : tracker.pending;
    // A failure after the activity was delivered or its next round accepted
    // does not fail the execution, but one while ending it does:
    if (state.settled === "none" || state.settled === "terminal") {
      try {
        span.setStatus({
          code: SpanStatusCode.ERROR,
          message: describeError(error),
        });
      } catch {
        // Telemetry is best effort.
      }
    }
    if (pending.length > 0) {
      try {
        tracker.abandonContinuation(pending, preparationFailures, error);
      } catch {
        // Observation is best effort.
      }
      try {
        recordOutboxActivity(this.meterProvider, "abandoned", activityType);
      } catch {
        // Telemetry is best effort.
      }
    }
    try {
      if (settled) {
        logger.error(
          "An error occurred after the delivery of activity {activityId} to " +
            "{inbox} was settled; ignoring it because the send limits " +
            "automatic retries:\n{error}",
          { ...logData, inbox, settled: state.settled, error },
        );
      } else {
        logger.error(
          "Failed to schedule the next delivery round of activity " +
            "{activityId} to {inbox}; not retrying because the send limits " +
            "automatic retries:\n{error}",
          { ...logData, inbox, error },
        );
      }
    } catch {
      // Logging is best effort.
    }
  }

  /**
   * Delivers a queued activity to an FEP-ef61 portable inbox through the first
   * of its gateways that accepts it, trying them one after another in a single
   * round, so that the round counts as one attempt for the retry policy, keeps
   * the message's place in its ordering key, and is replayed as a whole by
   * queues that retry natively.
   *
   * A gateway that fails with a permanent failure status is not tried again.
   * A gateway whose circuit is open, or which asked to be retried later with
   * `Retry-After`, is skipped in this round.  If no gateway accepts the
   * activity, the message is held while every remaining gateway is held, and
   * otherwise retried according to the retry policy.
   */
  async #listenGatewayOutboxMessage(
    contextData: TContextData,
    message: OutboxMessage & { readonly gatewayInboxes: readonly string[] },
    span: Span,
    helpers: {
      readonly observation: SendActivityParameters["observation"];
      readonly worker: OutboundWorkerObservation<TContextData> | undefined;
      readonly provenance: OutboundProvenance;
      readonly keys: readonly SenderKeyPair[];
      readonly logData: Record<string, unknown>;
      readonly getActorIds: () => URL[];
      readonly parseActivity: () => Promise<Activity>;
      readonly dropHeldOutboxMessage: (
        circuit: CircuitBreaker,
        remoteHost: string,
        inbox: URL,
        heldSince: Temporal.Instant,
        activity: Activity,
      ) => Promise<void>;
      readonly state: OutboxExecutionState;
      readonly tracker: OutboxRouteTracker<TContextData>;
      readonly onDelivered: (() => void) | undefined;
      /** Filled with the preparation failures of each route. */
      readonly preparationFailuresByRoute: Map<
        string,
        readonly OutboundWorkerPreparationDiagnostic[]
      >;
    },
  ): Promise<void> {
    const logger = getLogger(["fedify", "federation", "outbox"]);
    const circuitLogger = getLogger(["fedify", "federation", "circuit"]);
    const {
      observation,
      worker,
      provenance,
      keys,
      logData,
      getActorIds,
      parseActivity,
      dropHeldOutboxMessage,
      state,
      tracker,
      onDelivered,
      preparationFailuresByRoute,
    } = helpers;
    const circuit = this.outboxQueue == null ? undefined : this.circuitBreaker;
    const specDeterminer = new KvSpecDeterminer(
      this.kv,
      this.kvPrefixes.httpMessageSignaturesSpec,
      this.firstKnock,
      { specTtl: this.httpMessageSignaturesSpecTtl },
    );
    interface Survivor {
      readonly inbox: string;
      /** How long the gateway is held, or `undefined` if it just failed. */
      readonly holdDelay?: Temporal.Duration;
      /** Whether the gateway's circuit holds it, rather than `Retry-After`. */
      readonly circuitHeld?: boolean;
      /** Whether the gateway was held after it failed in this round. */
      readonly postFailure?: boolean;
      /** The time before which the gateway must not be tried again. */
      readonly notBefore?: Temporal.Instant;
      readonly retryAfter?: Temporal.Duration;
    }
    const survivors: Survivor[] = [];
    const permanentRoutes = new Set<string>();
    let lastError: unknown;
    let lastPermanent: { error: SendActivityError; inbox: URL } | undefined;
    let activity: Activity | undefined;
    const getActivity = async () => (activity ??= await parseActivity());
    const drop = async (
      circuit: CircuitBreaker,
      remoteHost: string,
      inbox: URL,
      heldSince: Temporal.Instant,
    ) => {
      const routes = message.gatewayInboxes.filter(
        (route) => !permanentRoutes.has(route),
      );
      tracker.abandon(
        "held-ttl-expired",
        routes,
        routes.flatMap((route) => preparationFailuresByRoute.get(route) ?? []),
      );
      const execute = tracker.submission(async () =>
        dropHeldOutboxMessage(
          circuit,
          remoteHost,
          inbox,
          heldSince,
          await getActivity(),
        ),
      );
      await (worker == null ? execute() : worker.drop(routes, execute));
    };
    // Checked up front, as gateways deferred by Retry-After are skipped
    // without asking the circuit breaker, which would otherwise tell:
    const heldSince = parseInstant(message.circuitHeldSince);
    if (
      circuit != null &&
      heldSince != null &&
      Temporal.Instant.compare(
        heldSince.add(circuit.options.heldActivityTtl),
        Temporal.Now.instant(),
      ) <= 0
    ) {
      const parseInbox = () => new URL(message.gatewayInboxes[0]);
      const inbox =
        worker == null
          ? parseInbox()
          : await worker.prepare("validation", parseInbox);
      await drop(circuit, getRemoteHost(inbox), inbox, heldSince);
      return;
    }
    for (const inboxHref of message.gatewayInboxes) {
      const parseInbox = () => new URL(inboxHref);
      let inbox: URL;
      try {
        inbox =
          worker == null
            ? parseInbox()
            : await worker.prepare("validation", parseInbox);
      } catch (error) {
        // An invalid gateway uses the round, as an invalid inbox does:
        state.consumed = true;
        if (state.limited) {
          // A contained failure reports the diagnostic with the routes it
          // abandons, as the failure is not rethrown to the worker:
          const preparationFailures =
            worker?.recordPreparationFailure(error, inboxHref) ?? [];
          if (preparationFailures.length > 0) {
            preparationFailuresByRoute.set(inboxHref, preparationFailures);
          }
        }
        throw error;
      }
      const remoteHost = getRemoteHost(inbox);
      const now = Temporal.Now.instant();
      const notBefore = parseInstant(message.gatewayNotBefore?.[inboxHref]);
      if (notBefore != null && Temporal.Instant.compare(notBefore, now) > 0) {
        // Checked before the circuit, so that no recovery probe is taken:
        survivors.push({
          inbox: inboxHref,
          holdDelay: now.until(notBefore),
          notBefore,
        });
        continue;
      }
      let decision: CircuitBreakerBeforeSendDecision | undefined;
      if (circuit != null) {
        try {
          decision = await circuit.beforeSend(remoteHost, message);
        } catch (circuitError) {
          circuitLogger.error(
            "Failed to check circuit breaker state before sending; " +
              "proceeding with delivery:\n{error}",
            { ...logData, remoteHost, error: circuitError },
          );
        }
      }
      if (decision != null && circuit != null) {
        if (decision.type === "drop") {
          await drop(circuit, remoteHost, inbox, decision.heldSince);
          return;
        } else if (decision.type === "hold") {
          recordCircuitBreakerHeldSpanEvent(span, remoteHost, decision.state);
          survivors.push({
            inbox: inboxHref,
            holdDelay: decision.delay,
            circuitHeld: true,
          });
          continue;
        } else if (decision.stateChange != null) {
          recordCircuitBreakerSpanEvent(span, remoteHost, decision.stateChange);
        }
      }
      try {
        state.consumed = true;
        await sendActivity({
          attemptStarted: worker?.attemptStarted,
          observation,
          ...(onDelivered == null ? {} : { onDelivered }),
          allowPrivateAddress: this.allowPrivateAddress,
          keys,
          activity: message.activity,
          activityId: message.activityId,
          activityType: message.activityType,
          inbox,
          sharedInbox: message.sharedInbox,
          headers:
            worker == null
              ? new Headers(message.headers)
              : await worker.prepare(
                  "request-preparation",
                  () => new Headers(message.headers),
                ),
          specDeterminer,
          meterProvider: this.meterProvider,
          tracerProvider: this.tracerProvider,
        });
      } catch (error) {
        if (state.limited && state.settled === "delivered") {
          // The gateway accepted the activity, so neither this failure of the
          // local work after it nor the other gateways are tried:
          await this.#settleDeliveredOutboxMessage(
            span,
            inboxHref,
            logData,
            error,
          );
          return;
        }
        const preparationFailures =
          worker?.recordPreparationFailure(error, inboxHref) ?? [];
        if (preparationFailures.length > 0) {
          preparationFailuresByRoute.set(inboxHref, preparationFailures);
        }
        lastError = error;
        const isPermanentFailure =
          error instanceof SendActivityError &&
          this.permanentFailureStatusCodes.includes(error.statusCode);
        let retryAfter =
          !isPermanentFailure &&
          error instanceof SendActivityError &&
          (error.statusCode === 429 || error.statusCode === 503)
            ? parseRetryAfter(error.responseHeaders)
            : undefined;
        let retryAt: Temporal.Instant | undefined;
        if (retryAfter != null) {
          try {
            retryAt = Temporal.Now.instant().add(retryAfter);
          } catch (e) {
            // A Retry-After too long to be an instant cannot be honored, and
            // must not keep the round from trying the other gateways:
            if (!(e instanceof RangeError)) throw e;
            retryAfter = undefined;
          }
        }
        let postDecision: CircuitBreakerBeforeSendDecision | undefined;
        if (circuit != null) {
          try {
            if (error instanceof SendActivityError) {
              const { statusCode } = error;
              const stateChange =
                isPermanentFailure ||
                statusCode === 429 ||
                (statusCode >= 400 && statusCode < 500)
                  ? await circuit.recordReachableFailure(remoteHost)
                  : statusCode >= 500
                    ? await circuit.recordFailure(remoteHost)
                    : undefined;
              if (stateChange != null) {
                recordCircuitBreakerSpanEvent(span, remoteHost, stateChange);
              }
            } else if (isTransportDeliveryError(error)) {
              const stateChange = await circuit.recordFailure(remoteHost);
              if (stateChange != null) {
                recordCircuitBreakerSpanEvent(span, remoteHost, stateChange);
              }
            }
            if (!isPermanentFailure) {
              postDecision = await circuit.beforeSend(remoteHost, message);
            }
          } catch (circuitError) {
            circuitLogger.error(
              "Failed to update circuit breaker state after delivery " +
                "failure; falling back to normal failure handling:\n{error}",
              { ...logData, remoteHost, error: circuitError },
            );
          }
        }
        span.addEvent("activitypub.delivery.failed", {
          "activitypub.remote.host": remoteHost,
          "activitypub.delivery.attempt": message.attempt,
          "activitypub.delivery.permanent_failure": isPermanentFailure,
          ...(error instanceof SendActivityError
            ? { "http.response.status_code": error.statusCode }
            : {}),
        });
        try {
          await this.onOutboxError?.(error as Error, await getActivity());
        } catch (handlerError) {
          logger.error(
            "An unexpected error occurred in onError handler:\n{error}",
            { ...logData, inbox: inboxHref, error: handlerError },
          );
        }
        if (isPermanentFailure) {
          permanentRoutes.add(inboxHref);
          tracker.abandon(
            "permanent-failure",
            [inboxHref],
            preparationFailures,
          );
          logger.warn(
            "Permanent delivery failure for activity {activityId} to " +
              "{inbox} ({status}); not trying the gateway again.",
            { ...logData, inbox: inboxHref, status: error.statusCode },
          );
          lastPermanent = { error, inbox };
          continue;
        }
        if (postDecision?.type === "drop" && circuit != null) {
          await drop(circuit, remoteHost, inbox, postDecision.heldSince);
          return;
        } else if (postDecision?.type === "hold") {
          recordCircuitBreakerHeldSpanEvent(
            span,
            remoteHost,
            postDecision.state,
          );
          survivors.push({
            inbox: inboxHref,
            holdDelay:
              retryAfter == null
                ? postDecision.delay
                : maxDelay(postDecision.delay, retryAfter),
            circuitHeld: true,
            postFailure: true,
            notBefore: retryAt,
            retryAfter,
          });
        } else {
          survivors.push({ inbox: inboxHref, notBefore: retryAt, retryAfter });
        }
        logger.warn(
          "Failed to send activity {activityId} to {inbox} (attempt " +
            "#{attempt}); trying the next gateway if any:\n{error}",
          { ...logData, inbox: inboxHref, error },
        );
        continue;
      }
      tracker.delivered();
      if (circuit != null) {
        try {
          const stateChange = await circuit.recordSuccess(remoteHost);
          if (stateChange != null) {
            recordCircuitBreakerSpanEvent(span, remoteHost, stateChange);
          }
        } catch (error) {
          circuitLogger.error(
            "Failed to record successful delivery in circuit breaker state; " +
              "the activity was already delivered:\n{error}",
            { ...logData, remoteHost, error },
          );
        }
      }
      logger.info("Successfully sent activity {activityId} to {inbox}.", {
        ...logData,
        inbox: inboxHref,
      });
      return;
    }
    if (lastError != null) {
      span.setStatus({
        code: SpanStatusCode.ERROR,
        message: String(lastError),
      });
    }
    if (survivors.length < 1) {
      // Every gateway failed permanently:
      const { error, inbox } = lastPermanent!;
      this.metrics.recordPermanentFailure(error.inbox, error.statusCode);
      logger.warn(
        "Permanent delivery failure for activity {activityId} to every " +
          "gateway of {portableInbox}; not retrying.",
        { ...logData, portableInbox: message.portableInbox },
      );
      if (this.outboxPermanentFailureHandler != null) {
        const drop = tracker.submission(async () => {
          const ctx = this.#createContext(
            new URL(message.baseUrl),
            contextData,
            {
              [outboundProvenance]: provenance,
              documentLoader: this.documentLoaderFactory(
                this.#getLoaderOptions(message.baseUrl),
              ),
            },
          );
          try {
            await this.outboxPermanentFailureHandler!(ctx, {
              reason: "http",
              inbox,
              activity: await getActivity(),
              error,
              statusCode: error.statusCode,
              actorIds: getActorIds(),
            });
          } catch (handlerError) {
            worker?.dropFailure(message.gatewayInboxes, handlerError);
            logger.error(
              "An unexpected error occurred in " +
                "outboxPermanentFailureHandler:\n{error}",
              { ...logData, error: handlerError },
            );
          }
        });
        await (worker == null
          ? drop()
          : worker.drop(message.gatewayInboxes, drop));
      }
      recordOutboxActivity(
        this.meterProvider,
        "abandoned",
        message.activityType,
      );
      return;
    }
    // Neither a hold nor a retry may exceed the rounds the send allows:
    if (isLastRound(state)) {
      tracker.abandon(
        "attempt-limit-reached",
        survivors.map((route) => route.inbox),
        survivors.flatMap(
          (route) => preparationFailuresByRoute.get(route.inbox) ?? [],
        ),
      );
      recordOutboxActivity(
        this.meterProvider,
        "abandoned",
        message.activityType,
      );
      logger.error(
        "Failed to send activity {activityId} to every gateway of " +
          "{portableInbox} after {roundsUsed} of {maxAttempts} allowed " +
          "delivery rounds; giving up:\n{error}",
        {
          ...logData,
          portableInbox: message.portableInbox,
          roundsUsed: state.budget!.consumedRounds + 1,
          maxAttempts: state.budget!.maxAttempts,
          error: lastError,
        },
      );
      return;
    }
    const now = Temporal.Now.instant();
    const gatewayNotBefore: Record<string, string> = {};
    for (const survivor of survivors) {
      if (
        survivor.notBefore != null &&
        Temporal.Instant.compare(survivor.notBefore, now) > 0
      ) {
        gatewayNotBefore[survivor.inbox] = survivor.notBefore.toString();
      }
    }
    const {
      circuitHeld: _circuitHeld,
      gatewayNotBefore: _gatewayNotBefore,
      ...rest
    } = message;
    const attemptBudget = getContinuationBudget(state);
    const nextMessage = {
      ...rest,
      inbox: survivors[0].inbox,
      gatewayInboxes: survivors.map((s) => s.inbox),
      ...(globalThis.Object.keys(gatewayNotBefore).length < 1
        ? {}
        : { gatewayNotBefore }),
      ...(attemptBudget == null ? {} : { attemptBudget }),
    } satisfies OutboxMessage;
    const { outboxQueue } = this;
    const policyDelay = this.outboxRetryPolicy({
      elapsedTime: Temporal.Instant.from(message.started).until(now),
      attempts: message.attempt,
    });
    if (
      outboxQueue != null &&
      survivors.every((s) => s.holdDelay != null) &&
      (policyDelay != null ||
        // A round that sent something does not wait once the policy declines,
        // even if every gateway is held, as it would not count the wait:
        (state.limited && state.consumed
          ? false
          : !survivors.some((s) => s.postFailure)))
    ) {
      // Every remaining gateway is held, so the whole delivery waits for the
      // first of them without counting as an attempt:
      let delay = survivors
        .map((s) => s.holdDelay!)
        .reduce((a, b) => (Temporal.Duration.compare(a, b) <= 0 ? a : b));
      let heldMessage: OutboxMessage = nextMessage;
      if (survivors.some((s) => s.circuitHeld)) {
        const since = heldSince ?? now;
        if (circuit != null) delay = circuit.capHeldDelay(since, delay);
        heldMessage = {
          ...nextMessage,
          circuitHeld: true,
          circuitHeldSince: since.toString(),
        };
      }
      logger.warn(
        "Failed to send activity {activityId} to {portableInbox}; holding it " +
          "until one of its gateways can be tried again.",
        { ...logData, portableInbox: message.portableInbox },
      );
      const enqueueOptions = {
        delay: clampNegativeDelay(delay),
        orderingKey: message.orderingKey,
      };
      const enqueue = tracker.continuation(() =>
        outboxQueue.enqueue(heldMessage, enqueueOptions),
      );
      await (worker == null
        ? enqueue()
        : worker.enqueue(
            "defer",
            heldMessage,
            enqueueOptions.delay,
            enqueue,
            survivors.flatMap(
              (route) => preparationFailuresByRoute.get(route.inbox) ?? [],
            ),
          ));
      this.metrics.recordQueueTaskEnqueued(
        {
          role: "outbox",
          queue: outboxQueue,
          activityType: heldMessage.activityType,
        },
        heldMessage.attempt,
      );
      return;
    }
    const hasRetryAfter = survivors.some((s) => s.retryAfter != null);
    // A natively retrying queue replays the original message, so it is left
    // to the queue only if no gateway has to be excluded from the retry:
    if (
      outboxQueue?.nativeRetrial &&
      !hasRetryAfter &&
      survivors.length === message.gatewayInboxes.length &&
      globalThis.Object.keys(gatewayNotBefore).length < 1 &&
      !(state.limited && state.consumed)
    ) {
      logger.error(
        "Failed to send activity {activityId} to every gateway of " +
          "{portableInbox}; backend will handle retry:\n{error}",
        { ...logData, portableInbox: message.portableInbox, error: lastError },
      );
      throw lastError;
    }
    if (policyDelay == null || outboxQueue == null) {
      tracker.abandon(
        outboxQueue == null ? "queue-unavailable" : "retry-policy-declined",
        survivors.map((route) => route.inbox),
        survivors.flatMap(
          (route) => preparationFailuresByRoute.get(route.inbox) ?? [],
        ),
      );
      logger.error(
        "Failed to send activity {activityId} to every gateway of " +
          "{portableInbox} after {attempt} attempts; giving up:\n{error}",
        { ...logData, portableInbox: message.portableInbox, error: lastError },
      );
      recordOutboxActivity(
        this.meterProvider,
        "abandoned",
        message.activityType,
      );
      return;
    }
    // The next round is due as soon as any gateway can be tried again; the
    // others are skipped then until their own time comes:
    const delay = survivors
      .map((s) => s.holdDelay ?? s.retryAfter ?? policyDelay)
      .reduce((a, b) => (Temporal.Duration.compare(a, b) <= 0 ? a : b));
    const retryMessage = {
      ...nextMessage,
      attempt: message.attempt + 1,
    } satisfies OutboxMessage;
    logger.error(
      "Failed to send activity {activityId} to every gateway of " +
        "{portableInbox} (attempt #{attempt}); retry...:\n{error}",
      { ...logData, portableInbox: message.portableInbox, error: lastError },
    );
    const enqueueOptions = {
      delay: clampNegativeDelay(delay),
      orderingKey: message.orderingKey,
    };
    const enqueue = tracker.continuation(() =>
      outboxQueue.enqueue(retryMessage, enqueueOptions),
    );
    await (worker == null
      ? enqueue()
      : worker.enqueue(
          "retry",
          retryMessage,
          enqueueOptions.delay,
          enqueue,
          survivors.flatMap(
            (route) => preparationFailuresByRoute.get(route.inbox) ?? [],
          ),
        ));
    this.metrics.recordQueueTaskEnqueued(
      {
        role: "outbox",
        queue: outboxQueue,
        activityType: retryMessage.activityType,
      },
      retryMessage.attempt,
    );
    recordOutboxActivity(
      this.meterProvider,
      "retried",
      retryMessage.activityType,
    );
  }

  async #listenInboxMessage(
    ctxData: TContextData,
    message: InboxMessage,
    span: Span,
    provenance: OutboundProvenance,
    onActivityType?: (activityType: string) => void,
  ): Promise<void> {
    const logger = getLogger(["fedify", "federation", "inbox"]);
    const baseUrl = new URL(message.baseUrl);
    let context = this.#createContext(baseUrl, ctxData, {
      [outboundProvenance]: provenance,
    });
    // A portable actor does not necessarily have key pairs for authorized
    // fetch, so fall back to the default document loader without them:
    if (
      message.identifier != null &&
      this.actorCallbacks?.keyPairsDispatcher != null
    ) {
      context = this.#createContext(baseUrl, ctxData, {
        [outboundProvenance]: provenance,
        documentLoader: await context.getDocumentLoader({
          identifier: message.identifier,
        }),
      });
    } else if (
      message.identifier == null &&
      this.sharedInboxKeyDispatcher != null
    ) {
      const identity = await this.sharedInboxKeyDispatcher(context);
      if (identity != null) {
        context = this.#createContext(baseUrl, ctxData, {
          [outboundProvenance]: provenance,
          documentLoader:
            "identifier" in identity || "username" in identity
              ? await context.getDocumentLoader(identity)
              : context.getDocumentLoader(identity),
        });
      }
    }
    await this._getTracer().startActiveSpan(
      "activitypub.dispatch_inbox_listener",
      { kind: SpanKind.INTERNAL },
      async (listenerSpan) => {
        let activity: Activity | null = null;
        let cacheKey: KvKey | null = null;
        let activityType: string | undefined;
        const reportInboxError = async (error: unknown) => {
          try {
            await this.inboxErrorHandler?.(context, error as Error);
          } catch (error) {
            logger.error(
              "An unexpected error occurred in inbox error handler:\n{error}",
              {
                error,
                trial: message.attempt,
                activityId: activity?.id?.href,
                activity: message.activity,
                recipient: message.identifier,
              },
            );
          }
        };
        const handleRetriableFailure = async (error: unknown) => {
          await reportInboxError(error);
          // Skip retry logic if the message queue backend handles retries automatically
          if (this.inboxQueue?.nativeRetrial) {
            logger.error(
              "Failed to process the incoming activity {activityId}; backend will handle retry:\n{error}",
              {
                error,
                activityId: activity?.id?.href,
                activity: message.activity,
                recipient: message.identifier,
              },
            );
            listenerSpan.setStatus({
              code: SpanStatusCode.ERROR,
              message: String(error),
            });
            listenerSpan.end();
            throw error;
          }

          const delay = this.inboxRetryPolicy({
            elapsedTime: Temporal.Instant.from(message.started).until(
              Temporal.Now.instant(),
            ),
            attempts: message.attempt,
          });
          if (delay != null) {
            logger.error(
              "Failed to process the incoming activity {activityId} (attempt " +
                "#{attempt}); retry...:\n{error}",
              {
                error,
                attempt: message.attempt,
                activityId: activity?.id?.href,
                activity: message.activity,
                recipient: message.identifier,
              },
            );
            if (this.inboxQueue == null) {
              // processQueuedTask() can be called directly without a configured
              // inbox queue.  In that manual-processing mode the caller owns
              // ack/retry semantics, so retriable failures must bubble out
              // instead of being silently acknowledged here.
              listenerSpan.setStatus({
                code: SpanStatusCode.ERROR,
                message: String(error),
              });
              listenerSpan.end();
              throw error;
            }
            const retryMessage = {
              ...message,
              attempt: message.attempt + 1,
            } satisfies InboxMessage;
            await this.inboxQueue.enqueue(retryMessage, {
              delay: clampNegativeDelay(delay),
            });
            if (activityType != null) {
              this.metrics.recordQueueTaskEnqueued(
                {
                  role: "inbox",
                  queue: this.inboxQueue,
                  activityType,
                },
                retryMessage.attempt,
              );
              recordInboxActivity(this.meterProvider, "retried", activityType);
            }
          } else {
            logger.error(
              "Failed to process the incoming activity {activityId} after " +
                "{trial} attempts; giving up:\n{error}",
              {
                error,
                activityId: activity?.id?.href,
                activity: message.activity,
                recipient: message.identifier,
              },
            );
            if (activityType != null) {
              recordInboxActivity(
                this.meterProvider,
                "abandoned",
                activityType,
              );
            }
          }
          listenerSpan.setStatus({
            code: SpanStatusCode.ERROR,
            message: String(error),
          });
          listenerSpan.end();
        };

        let dispatched:
          | ReturnType<
              NonNullable<typeof this.inboxListeners>["dispatchWithClass"]
            >
          | null
          | undefined;
        let parseInput: unknown = undefined;
        let parseContextLoader = context.contextLoader;
        let authentication: InboxAuthenticationEvidence =
          getEmptyAuthenticationEvidence();
        let actorPresence: "absent" | "present" = "present";
        if (message.verifiedView !== undefined) {
          // The interpretation that was authenticated is replayed exactly,
          // without loading any context; a message whose interpretation
          // cannot be replayed is never processed any other way:
          const view = parseSerializedVerifiedActivityView(
            message.verifiedView,
          );
          let restored: RestoredVerifiedActivityView | undefined;
          let restoredAuthentication: InboxAuthenticationEvidence | null = null;
          let failure: unknown;
          if (view == null) {
            failure = new TypeError(
              "The queued activity has a malformed verified view.",
            );
          } else {
            try {
              // A queued normalized payload has to satisfy the same JSON-LD
              // safety invariants as a freshly compacted one:
              if (view.source === "normalizedActivity") {
                assertSafeJsonLd(message.normalizedActivity);
              }
              restored = await restoreVerifiedActivityView(view, message);
            } catch (error) {
              if (
                !(error instanceof ContextSnapshotMissError) &&
                !isPermanentInboxParseError(error)
              ) {
                await handleRetriableFailure(error);
                return;
              }
              failure = error;
            }
          }
          if (restored != null) {
            const expandedActivity = deepFreeze(restored.expanded);
            restoredAuthentication =
              message.authentication === undefined
                ? createAuthenticationEvidence({
                    ...getEmptyAuthenticationEvidence(),
                    expandedActivity,
                    baseUrl: restored.baseUrl,
                  })
                : deserializeAuthentication(
                    message.authentication,
                    expandedActivity,
                    restored.baseUrl,
                  );
            if (restoredAuthentication == null) {
              failure = new TypeError(
                "The queued activity has malformed authentication evidence.",
              );
            }
          }
          if (
            failure != null ||
            restored == null ||
            restoredAuthentication == null
          ) {
            await reportInboxError(failure);
            logger.error(
              "Failed to replay the queued incoming activity:\n{error}",
              {
                error: failure,
                trial: message.attempt,
                activity: message.activity,
                recipient: message.identifier,
              },
            );
            listenerSpan.setStatus({
              code: SpanStatusCode.ERROR,
              message: String(failure),
            });
            listenerSpan.end();
            return;
          }
          authentication = restoredAuthentication;
          actorPresence = getActorPresence(restored.expanded);
          const policy = view!.policy;
          const replayLoader = createReleasableLoader(
            restored.loader,
            policy === "normalization"
              ? getNormalizationContextLoader(context.contextLoader)
              : wrapContextLoaderForJsonLd(context.contextLoader),
            policy,
          );
          parseInput = restored.document;
          parseContextLoader = restored.loader;
          try {
            const authenticated =
              view!.source === "authenticatedDocument"
                ? message.authenticatedDocument
                : undefined;
            if (
              view!.source === "authenticatedDocument" &&
              !authenticated?.proofs?.length
            ) {
              throw new TypeError("Missing authenticated inbox proofs.");
            }
            const parseContext = {
              ...context,
              contextLoader:
                authenticated == null
                  ? replayLoader.loader
                  : markAuthenticatedContextLoader((url, options) =>
                      replayLoader.loader(url, options),
                    ),
              ...(restored.baseUrl == null
                ? {}
                : { baseUrl: restored.baseUrl }),
            };
            activity = await Activity.fromJsonLd(
              restored.document,
              parseContext,
            );
            if (authenticated != null)
              activity = await withAuthenticatedProofs(
                activity,
                authenticated.proofs,
                parseContext,
              );
          } catch (error) {
            if (isPermanentInboxParseError(error)) {
              await reportInboxError(error);
              logger.error(
                "Failed to parse the queued incoming activity:\n{error}",
                {
                  error,
                  trial: message.attempt,
                  activity: message.activity,
                  recipient: message.identifier,
                },
              );
              listenerSpan.setStatus({
                code: SpanStatusCode.ERROR,
                message: String(error),
              });
              listenerSpan.end();
              return;
            }
            await handleRetriableFailure(error);
            return;
          } finally {
            // Later dereferences from the activity load contexts as usual:
            replayLoader.release();
          }
        }
        try {
          // Messages without a verified view, e.g., those queued by older
          // versions of Fedify, are parsed as they used to be:
          if (activity == null && "authenticatedDocument" in message) {
            const authenticated = message.authenticatedDocument;
            if (authenticated == null || authenticated.proofs.length === 0) {
              throw new TypeError("Missing authenticated inbox activity.");
            }
            const { document, contexts, baseUrl, proofs } = authenticated;
            parseInput = document;
            let replayContextLoader: typeof context.contextLoader | undefined =
              authenticatedContextLoader(contexts);
            parseContextLoader = replayContextLoader;
            const contextState = {
              base: context.contextLoader,
              released: false,
            };
            const parseContext = {
              ...context,
              ...(baseUrl == null ? {} : { baseUrl: new URL(baseUrl) }),
              contextLoader: markAuthenticatedContextLoader((url, options) =>
                (replayContextLoader ?? context.contextLoader)(url, options),
              ),
            };
            registerDocumentLoaderWrapper(
              parseContext.contextLoader,
              contextState,
            );
            try {
              const verifiedActivity = await Activity.fromJsonLd(
                document,
                parseContext,
              );
              activity = await withAuthenticatedProofs(
                verifiedActivity,
                proofs,
                parseContext,
              );
            } finally {
              replayContextLoader = undefined;
              contextState.released = true;
            }
          } else if (activity == null) {
            const hasSignatureField = hasSignatureLike(message.activity);
            const shouldParseFromNormalizedSignedPayload =
              message.ldSignatureVerified === true ||
              message.normalizedActivity != null ||
              (message.ldSignatureVerified == null && hasSignatureField);
            const parseContext = hasSignatureField
              ? {
                  ...context,
                  // Verified LDS replay, fallback-authenticated queue items with a
                  // producer-side normalized cache, and legacy queued LDS
                  // messages may still reference Fedify's built-in signature
                  // contexts at the root after we detach the signature object, so
                  // keep the normalization loader shortcut available whenever a
                  // signature block remains.  Authentication provenance lives in
                  // ldSignatureVerified; normalizedActivity is a separate parse
                  // cache that rolling upgrades and stricter worker loaders may
                  // still depend on.
                  contextLoader: getNormalizationContextLoader(
                    context.contextLoader,
                  ),
                }
              : {
                  ...context,
                  contextLoader: wrapContextLoaderForJsonLd(
                    context.contextLoader,
                  ),
                };
            parseContextLoader = parseContext.contextLoader;
            let normalizedActivity: unknown | undefined;
            if (shouldParseFromNormalizedSignedPayload) {
              normalizedActivity =
                message.normalizedActivity ??
                (await compactJsonLd(message.activity, context.contextLoader));
              // Queue backends are trusted in the normal deployment model, but a
              // cached normalized payload should still satisfy the same JSON-LD
              // safety invariants as a freshly compacted one before the worker
              // strips the signature block and parses it.
              assertSafeJsonLd(normalizedActivity);
            }
            parseInput = shouldParseFromNormalizedSignedPayload
              ? detachSignature(normalizedActivity)
              : hasSignatureField
                ? detachSignature(message.activity)
                : message.activity;
            activity = await Activity.fromJsonLd(parseInput, parseContext);
            if (
              !this.skipSignatureVerification &&
              !message.independentlyAuthenticated &&
              !(
                message.ldSignatureVerified === true &&
                !hasPortableActor(activity) &&
                !isPortableId(activity.id ?? "")
              ) &&
              (hasProofLike(message.activity) ||
                activity.proofIds.length > 0 ||
                (await mayHaveProofProperty(parseInput, parseContextLoader)))
            ) {
              // Keep legacy work apart from messages eligible for dispatch.
              // Redelivery stores the same message under the same key.
              await this.kv.set(
                [
                  ...this.kvPrefixes.activityIdempotence,
                  "unverified-oip",
                  message.id,
                ],
                message,
              );
              logger.warn(
                "Held queued activity with no authenticated proof document.",
                { activityId: activity.id?.href, messageId: message.id },
              );
              listenerSpan.end();
              return;
            }
          }
          activityType = getTypeId(activity).href;
          span.setAttribute("activitypub.activity.type", activityType);
          listenerSpan.setAttribute("activitypub.activity.type", activityType);
          onActivityType?.(activityType);
          if (activity.id != null) {
            span.setAttribute("activitypub.activity.id", activity.id.href);
            listenerSpan.setAttribute(
              "activitypub.activity.id",
              activity.id.href,
            );
          }
          // An activity without an actor is processed only if its listener
          // still allows that, and a principal authenticated it under the
          // same rules as when it was received:
          const actorless =
            actorPresence === "absent" &&
            !this.skipSignatureVerification &&
            authentication.verified &&
            this.inboxListeners?.dispatchWithClass(activity)?.options
              .allowActorless === true &&
            isActorlessActivityAuthenticated(activity, authentication);
          if (activity.actorId == null && !actorless) {
            logger.error("Missing actor in queued incoming activity.", {
              activityId: activity.id?.href,
              activity: message.activity,
              recipient: message.identifier,
            });
            listenerSpan.setStatus({
              code: SpanStatusCode.ERROR,
              message: "Missing actor.",
            });
            recordInboxActivity(this.meterProvider, "rejected", activityType);
            listenerSpan.end();
            return;
          }
          if (
            !this.skipSignatureVerification &&
            !actorless &&
            activity.id != null &&
            !actorsHaveSameOrigin(activity)
          ) {
            logger.error(
              "The queued activity ({activityId}) and its actors do not " +
                "have the same origin.",
              {
                activityId: activity.id.href,
                actorIds: activity.actorIds.map((actor) => actor.href),
                activity: message.activity,
                recipient: message.identifier,
              },
            );
            listenerSpan.setStatus({
              code: SpanStatusCode.ERROR,
              message:
                `The activity (${activity.id.href}) and its actors ` +
                "do not have the same origin.",
            });
            recordInboxActivity(this.meterProvider, "rejected", activityType);
            listenerSpan.end();
            return;
          }
          const parsedActivity = activity;
          const parsedActivityType = activityType;
          cacheKey = await getInboxIdempotencyKey(
            this.idempotencyStrategy,
            () =>
              context.toInboxContext(
                message.identifier,
                message.activity,
                parsedActivity.id?.href,
                parsedActivityType,
                { authentication },
              ),
            activity,
            context.origin,
            message.identifier,
            this.kvPrefixes.activityIdempotence,
          );
          {
            const cached = await isInboxActivityProcessed(
              this.kv,
              cacheKey,
              activity,
              context.origin,
              this.kvPrefixes.activityIdempotence,
            );
            if (cached) {
              logger.debug(
                "Activity {activityId} has already been processed.",
                {
                  activityId: activity.id?.href,
                  activity: message.activity,
                  recipient: message.identifier,
                },
              );
              recordInboxActivity(this.meterProvider, "rejected", activityType);
              listenerSpan.end();
              return;
            }
          }
          dispatched = this.inboxListeners?.dispatchWithClass(activity);
        } catch (error) {
          if (
            activity == null &&
            error instanceof RangeError &&
            (await hasMalformedKnownTemporalLiteral(
              parseInput,
              parseContextLoader,
            ))
          ) {
            // Patch releases must not change parser exception types to signal
            // malformed Temporal literals.  Instead, the queue worker keeps
            // loader/KV RangeErrors retriable by default and only restores the
            // old drop semantics when the raw/normalized payload at this
            // boundary already shows a malformed ActivityPub / proof temporal
            // field.
            await reportInboxError(error);
            logger.error(
              "Failed to parse the queued incoming activity {activityId}:\n{error}",
              {
                error,
                trial: message.attempt,
                activityId: null,
                activity: message.activity,
                recipient: message.identifier,
              },
            );
            listenerSpan.setStatus({
              code: SpanStatusCode.ERROR,
              message: String(error),
            });
            listenerSpan.end();
            return;
          }
          if (isPermanentInboxParseError(error)) {
            await reportInboxError(error);
            logger.error(
              "Failed to parse the queued incoming activity {activityId}:\n{error}",
              {
                error,
                trial: message.attempt,
                activityId: activity?.id?.href,
                activity: message.activity,
                recipient: message.identifier,
              },
            );
            listenerSpan.setStatus({
              code: SpanStatusCode.ERROR,
              message: String(error),
            });
            listenerSpan.end();
            return;
          }
          await handleRetriableFailure(error);
          return;
        }
        if (dispatched == null) {
          logger.error("Unsupported activity type:\n{activity}", {
            activityId: activity.id?.href,
            activity: message.activity,
            recipient: message.identifier,
            trial: message.attempt,
          });
          listenerSpan.setStatus({
            code: SpanStatusCode.ERROR,
            message: `Unsupported activity type: ${activityType}`,
          });
          recordInboxActivity(this.meterProvider, "rejected", activityType);
          listenerSpan.end();
          return;
        }
        const { class: cls, listener } = dispatched;
        listenerSpan.updateName(
          `activitypub.dispatch_inbox_listener ${cls.name}`,
        );
        try {
          const started = performance.now();
          try {
            await listener(
              context.toInboxContext(
                message.identifier,
                message.activity,
                activity.id?.href,
                activityType,
                { authentication },
              ),
              activity,
            );
          } finally {
            this.metrics.recordInboxProcessingDuration(
              activityType,
              getDurationMs(started),
            );
          }
          recordInboxActivity(this.meterProvider, "processed", activityType);
        } catch (error) {
          await handleRetriableFailure(error);
          return;
        }
        if (cacheKey != null) {
          await this.kv.set(cacheKey, true, {
            ttl: Temporal.Duration.from({ days: 1 }),
          });
        }
        logger.info("Activity {activityId} has been processed.", {
          activityId: activity?.id?.href,
          activity: message.activity,
          recipient: message.identifier,
        });
        listenerSpan.end();
      },
    );
  }

  async #listenTaskMessage(
    contextData: TContextData,
    message: TaskMessage,
  ): Promise<QueueTaskDispatchResult> {
    const logger = getLogger(["fedify", "federation", "task"]);
    const def = this.taskDefinitions.get(message.taskName);
    if (def == null) {
      // Unknown task: a handler won't appear by retrying.  Drop and log.
      logger.warn(
        "Received a custom task {taskName} with no registered handler; " +
          "dropping.",
        { taskName: message.taskName },
      );
      return { outcome: "failed", failureReason: "unknown_task" };
    }
    const context = this.#createContext(new URL(message.baseUrl), contextData);
    const data = await context.codec.decode(def.schema, message.data);
    if (!data.ok) {
      if (data.phase === "deserialization") {
        logger.error(
          "Custom task {taskName} payload could not be deserialized; " +
            "dropping:\n{error}",
          { taskName: message.taskName, error: data.error },
        );
      } else {
        logger.error(
          "Custom task {taskName} payload failed schema validation; " +
            "dropping:\n{error}",
          { taskName: message.taskName, error: data.error },
        );
      }
      return { outcome: "failed", failureReason: data.phase };
    }
    try {
      await def.handler(context, data.value);
      return { outcome: "completed" };
    } catch (error) {
      if (def.onError != null) {
        try {
          await def.onError(context, error, data.value);
        } catch (onErrorError) {
          logger.error("onError for custom task {taskName} threw:\n{error}", {
            taskName: message.taskName,
            error: onErrorError,
          });
        }
      }
      const queue = this.resolveTaskQueue(def.name);
      if (queue?.nativeRetrial) throw error; // the backend owns retries
      const retryPolicy = def.retryPolicy ?? this.taskRetryPolicy;
      // A corrupted `started` must not throw here and abort the retry.
      let elapsedTime = Temporal.Duration.from({ seconds: 0 });
      try {
        elapsedTime = Temporal.Instant.from(message.started).until(
          Temporal.Now.instant(),
        );
      } catch (parseError) {
        logger.error(
          "Custom task {taskName} has an unparsable started time " +
            "{started}; treating elapsedTime as zero:\n{error}",
          {
            taskName: message.taskName,
            started: message.started,
            error: parseError,
          },
        );
      }
      const delay = retryPolicy({
        elapsedTime,
        attempts: message.attempt,
      });
      if (delay != null && queue != null) {
        logger.error(
          "Custom task {taskName} failed (attempt #{attempt}); retry...:" +
            "\n{error}",
          { taskName: message.taskName, attempt: message.attempt, error },
        );
        const retryMessage = {
          ...message,
          attempt: message.attempt + 1,
        } satisfies TaskMessage;
        try {
          await queue.enqueue(retryMessage, {
            delay: clampNegativeDelay(delay),
            orderingKey: message.orderingKey,
          });
        } catch (enqueueError) {
          logger.error(
            "Custom task {taskName} could not be re-enqueued for a retry " +
              "(attempt #{attempt}):\n{error}",
            {
              taskName: message.taskName,
              attempt: retryMessage.attempt,
              error: enqueueError,
            },
          );
          throw new TaskRetryEnqueueError(error);
        }
        this.metrics.recordQueueTaskEnqueued(
          { role: "task", queue, taskName: message.taskName },
          retryMessage.attempt,
        );
        // `completed` here means the attempt was folded into a scheduled retry,
        // not that the handler succeeded; only a terminal give-up records
        // `failed`. This mirrors the inbox/outbox worker-boundary convention—
        // do not change it to `failed` without regressing terminal-failure-only
        // task telemetry.
        // See also: https://fedify.dev/manual/tasks#observability
        return { outcome: "completed" };
      } else {
        logger.error(
          "Custom task {taskName} failed after {attempt} attempts; giving " +
            "up:\n{error}",
          { taskName: message.taskName, attempt: message.attempt, error },
        );
      }
      // A swallowed abort is a graceful interruption, not a task failure.
      return isAbortError(error)
        ? { outcome: "aborted" }
        : { outcome: "failed", failureReason: "handler" };
    }
  }

  startQueue(
    contextData: TContextData,
    options: FederationStartQueueOptions = {},
  ): Promise<void> {
    return this._startQueueInternal(contextData, options.signal, options.queue);
  }

  createContext(baseUrl: URL, contextData: TContextData): Context<TContextData>;
  createContext(
    request: Request,
    contextData: TContextData,
  ): RequestContext<TContextData>;
  createContext(
    urlOrRequest: Request | URL,
    contextData: TContextData,
  ): Context<TContextData> {
    return urlOrRequest instanceof Request
      ? this.#createContext(urlOrRequest, contextData)
      : this.#createContext(urlOrRequest, contextData);
  }

  #createContext(
    baseUrl: URL,
    contextData: TContextData,
    opts?: {
      documentLoader?: DocumentLoader;
      [outboundProvenance]?: OutboundProvenance;
    },
  ): ContextImpl<TContextData>;

  #createContext(
    request: Request,
    contextData: TContextData,
    opts?: {
      [outboundProvenance]?: OutboundProvenance;
      documentLoader?: DocumentLoader;
      invokedFromActorDispatcher?: { identifier: string };
      invokedFromObjectDispatcher?: {
        cls: ConstructorWithTypeId<Object>;
        values: Record<string, string>;
      };
      portableRequest?: PortableRequest;
    },
  ): RequestContextImpl<TContextData>;

  #createContext(
    urlOrRequest: Request | URL,
    contextData: TContextData,
    opts: {
      [outboundProvenance]?: OutboundProvenance;
      documentLoader?: DocumentLoader;
      invokedFromActorDispatcher?: { identifier: string };
      invokedFromObjectDispatcher?: {
        cls: ConstructorWithTypeId<Object>;
        values: Record<string, string>;
      };
      portableRequest?: PortableRequest;
    } = {},
  ): ContextImpl<TContextData> | RequestContextImpl<TContextData> {
    const request = urlOrRequest instanceof Request ? urlOrRequest : null;
    const url =
      urlOrRequest instanceof URL
        ? new URL(urlOrRequest)
        : new URL(urlOrRequest.url);
    if (request == null) {
      url.pathname = "/";
      url.hash = "";
      url.search = "";
    }
    const loaderOptions = this.#getLoaderOptions(url.origin);
    const ctxOptions: ContextOptions<TContextData> = {
      [outboundProvenance]: opts[outboundProvenance],
      url,
      federation: this,
      data: contextData,
      documentLoader:
        opts.documentLoader ?? this.documentLoaderFactory(loaderOptions),
      contextLoader: this.contextLoaderFactory(loaderOptions),
    };
    if (request == null) return new ContextImpl(ctxOptions);
    return new RequestContextImpl({
      ...ctxOptions,
      request,
      invokedFromActorDispatcher: opts.invokedFromActorDispatcher,
      invokedFromObjectDispatcher: opts.invokedFromObjectDispatcher,
      portableRequest: opts.portableRequest,
    });
  }

  #getLoaderOptions(origin: URL | string): DocumentLoaderFactoryOptions {
    origin =
      typeof origin === "string" ? new URL(origin).origin : origin.origin;
    return {
      allowPrivateAddress: this.allowPrivateAddress,
      userAgent:
        typeof this.userAgent === "string"
          ? this.userAgent
          : {
              url: origin,
              ...this.userAgent,
            },
    };
  }

  async sendActivity(
    keys: SenderKeyPair<CryptoKeyLike>[],
    inboxes: Record<
      string,
      {
        actorIds: Iterable<string>;
        sharedInbox: boolean;
        portableInbox?: string;
        gatewayInboxes?: readonly string[];
      }
    >,
    activity: Activity,
    options: SendActivityInternalOptions<TContextData>,
  ): Promise<void> {
    const logger = getLogger(["fedify", "federation", "outbox"]);
    const {
      immediate,
      maxAttempts,
      collectionSync,
      orderingKey,
      context: ctx,
      observation,
      worker,
      provenance = getOutboundProvenance(ctx),
    } = options;
    observation?.setPhase("validation");
    if (maxAttempts !== undefined) {
      // Callers validate the public option first, so these are invariant
      // violations rather than invalid input:
      if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1) {
        throw new TypeError(
          "Internal error: maxAttempts must be a positive safe integer.",
        );
      }
      if (immediate || this.outboxQueue == null) {
        throw new TypeError(
          "Internal error: maxAttempts requires queued delivery.",
        );
      }
    }
    const validateActivity = () => {
      if (activity.id == null) {
        throw new TypeError("The activity to send must have an id.");
      }
      if (activity.actorId == null) {
        throw new TypeError(
          "The activity to send must have at least one actor property.",
        );
      } else if (keys.length < 1) {
        throw new TypeError("The keys must not be empty.");
      }
      return activity.id.href;
    };
    const activityId =
      worker == null
        ? validateActivity()
        : await worker.prepare("validation", validateActivity);
    observation?.setPhase("serialization");
    const createContextLoader = () =>
      this.contextLoaderFactory(this.#getLoaderOptions(ctx.origin));
    const contextLoader =
      worker == null
        ? createContextLoader()
        : await worker.prepare("serialization", createContextLoader);
    // A Linked Data Signature attests authorship, which neither a gateway key
    // nor any key other than the DID's can do for a portable actor's
    // activity; its Object Integrity Proof does that instead:
    const resolveRsaKey = () => {
      const ldSignable = !hasPortableActor(activity);
      let rsaKey: SenderKeyPair<CryptoKeyLike> | null = null;
      for (const { keyId, privateKey } of keys) {
        validateCryptoKey(privateKey, "private");
        if (
          ldSignable &&
          rsaKey == null &&
          privateKey.algorithm.name === "RSASSA-PKCS1-v1_5" &&
          !isPortableKeyId(keyId)
        ) {
          rsaKey = { keyId, privateKey };
        }
      }
      return { rsaKey, ldSignable };
    };
    observation?.setPhase("key-resolution");
    const { rsaKey, ldSignable } =
      worker == null
        ? resolveRsaKey()
        : await worker.prepare("key-resolution", resolveRsaKey);
    // If Object Integrity Proofs were already created before fanout (e.g., in
    // sendActivityInternal()), skip signing to avoid duplicates.
    observation?.setPhase("signing");
    const signActivity = () =>
      signOutgoingActivity(
        activity,
        keys.map(({ keyId, privateKey }) => ({
          verificationMethod: keyId,
          privateKey,
        })),
        {
          contextLoader,
          tracerProvider: this.tracerProvider,
          appendToExistingProofs: false,
        },
      );
    const signed =
      worker == null
        ? await signActivity()
        : await worker.prepare("signing", signActivity);
    activity = signed.activity;
    const { hasProof, proofCreated } = signed;
    observation?.setPhase("serialization");
    const serializeActivity = async () => {
      let result =
        signed.jsonLd ??
        (!proofCreated && options.activityJsonLd != null
          ? options.activityJsonLd
          : await activity.toJsonLd({ format: "compact", contextLoader }));
      // Existing proofs are preserved by default because they may have been
      // created over the compact JSON-LD bytes exactly as supplied.  Fedify can
      // safely normalize unsigned activities, proofs it just created, or
      // locally pre-signed activities when callers opt in.
      if (proofCreated || !hasProof || options.normalizeExistingProofs) {
        result = await normalizeOutgoingActivityJsonLd(result, contextLoader, {
          preserveNestedSecuredDocuments: true,
        });
      }
      return result;
    };
    let jsonLd =
      worker == null
        ? await serializeActivity()
        : await worker.prepare("serialization", serializeActivity);
    observation?.setPhase("validation");
    const validateProofShape = () =>
      assertSupportedCompoundProofShape(jsonLd, activityId);
    if (worker == null) validateProofShape();
    else await worker.prepare("validation", validateProofShape);
    if (rsaKey == null && !ldSignable) {
      logger.debug(
        "The activity {activityId} is performed by a portable actor, so it " +
          "is sent without a Linked Data signature.",
        { activityId },
      );
    } else if (rsaKey == null) {
      logger.warn(
        "No supported key found to create a Linked Data signature for " +
          "the activity {activityId}.  The activity will be sent without " +
          "a Linked Data signature.  In order to create a Linked Data " +
          "signature, at least one RSASSA-PKCS1-v1_5 key must be provided.",
        () => ({
          activityId,
          keys: keys.map((pair) => ({
            keyId: pair.keyId.href,
            privateKey: pair.privateKey,
          })),
        }),
      );
    } else {
      const signLinkedData = async () => {
        try {
          observation?.setPhase("signing");
          return await signJsonLd(jsonLd, rsaKey.privateKey, rsaKey.keyId, {
            contextLoader,
            tracerProvider: this.tracerProvider,
          });
        } catch (error) {
          if (!isLinkedDataSignatureJsonLdProcessingError(error)) throw error;
          logger.warn(
            "Failed to create a Linked Data signature for the activity " +
              "{activityId}.  The activity will be sent without a Linked " +
              "Data signature.",
            { activityId, error },
          );
          return jsonLd;
        }
      };
      jsonLd =
        worker == null
          ? await signLinkedData()
          : await worker.prepare("signing", signLinkedData);
    }
    if (!hasProof) {
      logger.warn(
        "No supported key found to create a proof for the activity {activityId}.  " +
          "The activity will be sent without a proof.  " +
          "In order to create a proof, at least one Ed25519 key must be provided.",
        () => ({
          activityId,
          keys: keys.map((pair) => ({
            keyId: pair.keyId.href,
            privateKey: pair.privateKey,
          })),
        }),
      );
    }
    observation?.setPhase("request-preparation");
    if (immediate || this.outboxQueue == null) {
      if (immediate) {
        logger.debug(
          "Sending activity immediately without queue since immediate option " +
            "is set.",
          { activityId: activity.id!.href, activity: jsonLd },
        );
      } else {
        logger.debug(
          "Sending activity immediately without queue since queue is not set.",
          { activityId: activity.id!.href, activity: jsonLd },
        );
      }
      const promises: Promise<void>[] = [];
      try {
        for (const inbox in inboxes) {
          const delivery = observation?.delivery(inbox);
          let sending: Promise<void>;
          try {
            const createHeaders =
              collectionSync == null
                ? undefined
                : async () =>
                    new Headers({
                      "Collection-Synchronization":
                        await buildCollectionSynchronizationHeader(
                          collectionSync,
                          inboxes[inbox].actorIds,
                        ),
                    });
            const sendActivityId = activity.id?.href;
            const activityType = getTypeId(activity).href;
            observation?.setActivity({
              ...(sendActivityId == null ? {} : { id: sendActivityId }),
              type: activityType,
            });
            sending = sendActivityToInbox(
              inbox,
              inboxes[inbox].gatewayInboxes,
              {
                attemptStarted:
                  worker == null
                    ? undefined
                    : (target) =>
                        worker.directAttemptStarted(
                          target,
                          observation?.continuation(inbox)?.outbound,
                        ),
                observation: delivery,
                allowPrivateAddress: this.allowPrivateAddress,
                keys,
                activity: jsonLd,
                activityId: sendActivityId,
                activityType,
                sharedInbox: inboxes[inbox].sharedInbox,
                headers:
                  createHeaders == null
                    ? undefined
                    : await (worker == null
                        ? createHeaders()
                        : worker.prepare("request-preparation", createHeaders)),
                specDeterminer: new KvSpecDeterminer(
                  this.kv,
                  this.kvPrefixes.httpMessageSignaturesSpec,
                  this.firstKnock,
                  { specTtl: this.httpMessageSignaturesSpecTtl },
                ),
                meterProvider: this.meterProvider,
                tracerProvider: this.tracerProvider,
              },
            );
          } catch (error) {
            if (delivery != null) await delivery.failed(error);
            throw error;
          }
          sending.catch(() => {});
          promises.push(sending);
          if (delivery != null) await delivery.handoff({ type: "direct" });
        }
        if (observation != null) await observation.prepared("delivery");
        await Promise.all(promises);
      } finally {
        await Promise.allSettled(promises);
      }
      return;
    }
    logger.debug("Enqueuing activity {activityId} to send later.", {
      activityId: activity.id!.href,
      activity: jsonLd,
    });
    observation?.setPhase("key-resolution");
    const keyJwkPairs: SenderKeyJwkPair[] = [];
    for (const { keyId, privateKey } of keys) {
      const exportPrivateKey = () => exportJwk(privateKey);
      const privateKeyJwk =
        worker == null
          ? await exportPrivateKey()
          : await worker.prepare("key-export", exportPrivateKey);
      keyJwkPairs.push({ keyId: keyId.href, privateKey: privateKeyJwk });
    }
    if (!this.manuallyStartQueue) this._startQueueAutomatically(ctx.data);
    observation?.setPhase("request-preparation");
    const carrier: Record<string, string> = {};
    const injectTraceContext = () =>
      propagation.inject(context.active(), carrier);
    if (worker == null) injectTraceContext();
    else await worker.prepare("request-preparation", injectTraceContext);
    const messages: { message: OutboxMessage; orderingKey?: string }[] = [];
    for (const inbox in inboxes) {
      try {
        const prepareMessage = async () => {
          const { portableInbox, gatewayInboxes } = inboxes[inbox];
          const messageOrderingKey =
            orderingKey == null
              ? undefined
              : `${orderingKey}\n${getOrderingDestination(inbox, portableInbox)}`;
          const messageActivityId = activity.id?.href;
          const messageActivityType = getTypeId(activity).href;
          observation?.setActivity({
            ...(messageActivityId == null ? {} : { id: messageActivityId }),
            type: messageActivityType,
          });
          const message: OutboxMessage = {
            type: "outbox",
            ...serializeProvenance(provenance),
            id: crypto.randomUUID(),
            baseUrl: ctx.origin,
            keys: keyJwkPairs,
            activity: jsonLd,
            activityId: messageActivityId,
            activityType: messageActivityType,
            inbox,
            ...observation?.continuation(inbox),
            sharedInbox: inboxes[inbox].sharedInbox,
            actorIds: [...inboxes[inbox].actorIds],
            started: new Date().toISOString(),
            attempt: 0,
            headers:
              collectionSync == null
                ? {}
                : {
                    "Collection-Synchronization":
                      await buildCollectionSynchronizationHeader(
                        collectionSync,
                        inboxes[inbox].actorIds,
                      ),
                  },
            orderingKey: messageOrderingKey,
            ...getPortableMessageFields(portableInbox, gatewayInboxes),
            ...(maxAttempts === undefined
              ? {}
              : { attemptBudget: { maxAttempts, consumedRounds: 0 } }),
            traceContext: carrier,
          };
          return { message, orderingKey: messageOrderingKey };
        };
        messages.push(
          await (worker == null
            ? prepareMessage()
            : worker.prepare("request-preparation", prepareMessage)),
        );
      } catch (error) {
        if (observation != null) {
          await observation.delivery(inbox)?.failed(error);
        }
        throw error;
      }
    }
    if (observation != null) await observation.prepared("delivery");
    const { outboxQueue } = this;
    // enqueueMany does not support per-message orderingKey, so fall back to
    // individual enqueues whenever orderingKey is specified or the backend
    // does not implement enqueueMany.
    if (outboxQueue.enqueueMany == null || orderingKey != null) {
      const promises: PromiseSettledResult<void>[] = await Promise.allSettled(
        messages.map(async (m) => {
          const enqueue = () =>
            worker == null
              ? outboxQueue.enqueue(m.message, { orderingKey: m.orderingKey })
              : worker.enqueueChildren([m.message], () =>
                  outboxQueue.enqueue(m.message, {
                    orderingKey: m.orderingKey,
                  }),
                );
          await (observation == null
            ? enqueue()
            : observation.enqueue(
                [{ inbox: m.message.inbox, queueMessageId: m.message.id }],
                "outbox",
                enqueue,
              ));
          recordOutboxEnqueue(this.meterProvider, outboxQueue, m.message);
        }),
      );
      const errors = promises.flatMap((r) =>
        r.status === "rejected" ? [(r as PromiseRejectedResult).reason] : [],
      );
      if (errors.length > 0) {
        logger.error(
          "Failed to enqueue activity {activityId} to send later: {errors}",
          { activityId: activity.id!.href, errors },
        );
        if (errors.length > 1) {
          throw new AggregateError(
            errors,
            `Failed to enqueue activity ${activityId} to send later.`,
          );
        }
        throw errors[0];
      }
    } else {
      try {
        const enqueue = () =>
          worker == null
            ? outboxQueue.enqueueMany!(messages.map((m) => m.message))
            : worker.enqueueChildren(
                messages.map((m) => m.message),
                () => outboxQueue.enqueueMany!(messages.map((m) => m.message)),
              );
        await (observation == null
          ? enqueue()
          : observation.enqueue(
              messages.map(({ message }) => ({
                inbox: message.inbox,
                queueMessageId: message.id,
              })),
              "outbox",
              enqueue,
            ));
      } catch (error) {
        logger.error(
          "Failed to enqueue activity {activityId} to send later: {error}",
          { activityId: activity.id!.href, error },
        );
        throw error;
      }
      for (const m of messages) {
        recordOutboxEnqueue(this.meterProvider, outboxQueue, m.message);
      }
    }
  }

  fetch(
    request: Request,
    options: FederationFetchOptions<TContextData>,
  ): Promise<Response> {
    const requestId = getRequestId(request);
    return withContext(
      {
        requestId,
        // Each HTTP ingress owns its current identity; async ancestry is not
        // evidence that this request came from another inbox request.
        inboxRequestId: undefined,
        dispatchId: undefined,
        sourceInboxRequestId: undefined,
        sourceRequestId: undefined,
      },
      async () => {
        const tracer = this._getTracer();
        const metricState: HttpMetricState = { requestId };
        const metricStart = performance.now();
        return await tracer.startActiveSpan(
          request.method,
          {
            kind: SpanKind.SERVER,
            attributes: {
              [ATTR_HTTP_REQUEST_METHOD]: request.method,
              [ATTR_URL_FULL]: request.url,
            },
          },
          async (span) => {
            const spanCtx = span.spanContext();
            return await withContext(
              { traceId: spanCtx.traceId, spanId: spanCtx.spanId },
              () =>
                this.#observeInboxFetch(metricState, async () => {
                  const logger = getLogger(["fedify", "federation", "http"]);
                  if (span.isRecording()) {
                    for (const [k, v] of request.headers) {
                      span.setAttribute(ATTR_HTTP_REQUEST_HEADER(k), [v]);
                    }
                  }
                  let response: Response;
                  try {
                    response = await this.#fetch(request, {
                      ...options,
                      span,
                      tracer,
                      metricState,
                    });
                    if (metricState.inboxCompletion != null) {
                      metricState.inboxCompletion.observation.stage = "respond";
                    }
                    // Hashlink media responses are not negotiated, and they are
                    // sent as the application returns them, whose headers may
                    // even be immutable:
                    if (
                      metricState.endpoint !== "hashlink_media" &&
                      acceptsJsonLd(request)
                    ) {
                      response.headers.set("Vary", "Accept");
                    }
                  } catch (error) {
                    metricState.inboxCompletion?.observation.project(span, {
                      type: "exception",
                      stage: metricState.inboxCompletion.observation.stage,
                      error,
                    });
                    this.metrics.recordHttpServerRequest(
                      request.method,
                      metricState.endpoint ?? "error",
                      getDurationMs(metricStart),
                      { routeTemplate: metricState.routeTemplate },
                    );
                    span.setStatus({
                      code: SpanStatusCode.ERROR,
                      message: `${error}`,
                    });
                    span.end();
                    logger.error(
                      "An error occurred while serving request " +
                        "{method} {url}: {error}",
                      {
                        method: request.method,
                        url: request.url,
                        error,
                        ...(metricState.inboxRequest == null
                          ? {}
                          : {
                              inboxRequestId:
                                metricState.inboxRequest.inboxRequestId,
                            }),
                      },
                    );
                    throw error;
                  }
                  this.metrics.recordHttpServerRequest(
                    request.method,
                    metricState.endpoint ?? "error",
                    getDurationMs(metricStart),
                    {
                      statusCode: response.status,
                      routeTemplate: metricState.routeTemplate,
                    },
                  );
                  if (span.isRecording()) {
                    span.setAttribute(
                      ATTR_HTTP_RESPONSE_STATUS_CODE,
                      response.status,
                    );
                    for (const [k, v] of response.headers) {
                      span.setAttribute(ATTR_HTTP_RESPONSE_HEADER(k), [v]);
                    }
                    span.setStatus({
                      code:
                        response.status >= 500
                          ? SpanStatusCode.ERROR
                          : SpanStatusCode.UNSET,
                      message: response.statusText,
                    });
                  }
                  span.end();
                  const url = new URL(request.url);
                  const logTpl = "{method} {path}: {status}";
                  const values = {
                    ...(metricState.inboxRequest == null
                      ? {}
                      : {
                          inboxRequestId:
                            metricState.inboxRequest.inboxRequestId,
                        }),
                    method: request.method,
                    path: `${url.pathname}${url.search}`,
                    url: request.url,
                    status: response.status,
                  };
                  if (response.status >= 500) logger.error(logTpl, values);
                  else if (response.status >= 400) logger.warn(logTpl, values);
                  else logger.info(logTpl, values);
                  return response;
                }),
            );
          },
        );
      },
    );
  }

  async #fetch(
    request: Request,
    {
      onNotFound,
      onNotAcceptable,
      onUnauthorized,
      contextData,
      span,
      tracer,
      metricState,
    }: FederationFetchOptions<TContextData> & {
      span: Span;
      tracer: Tracer;
      metricState: HttpMetricState;
    },
  ): Promise<Response> {
    onNotFound ??= notFound;
    onNotAcceptable ??= notAcceptable;
    onUnauthorized ??= unauthorized;
    const url = new URL(request.url);
    const route = this.router.route(url.pathname as Path, {
      allowUnencodedColon: true,
    });
    if (route == null) {
      // Routes registered by the application take precedence over the FEP-ef61
      // gateway endpoint, so that existing routes keep working unchanged:
      const media =
        this.hashlinkMediaDispatcher == null
          ? null
          : parseHashlinkGatewayRequest(url);
      if (media != null) {
        return await this.#fetchHashlinkMedia(request, media, {
          onNotFound,
          contextData,
          span,
          metricState,
        });
      }
      if (request.method === "POST") {
        const portable = parsePortableGatewayRequest(url);
        if (portable != null) {
          return await this.#fetchPortableInbox(request, portable, {
            onNotFound,
            contextData,
            span,
            metricState,
          });
        }
      }
      const portable =
        request.method === "GET" || request.method === "HEAD"
          ? parsePortableGatewayRequest(url)
          : null;
      if (portable != null) {
        const response = await this.#fetchPortableObject(request, portable, {
          onNotFound,
          onNotAcceptable,
          onUnauthorized,
          contextData,
          span,
          metricState,
        });
        // Also covers the responses of the application's callbacks:
        return await discardBodyForHead(request, response);
      }
      metricState.endpoint = "not_found";
      return await onNotFound(request);
    }
    metricState.routeTemplate = route.template;
    metricState.endpoint = getEndpointCategory(route.name);
    span.updateName(`${request.method} ${route.template}`);
    const routeName = route.name.replace(/:.*$/, "");
    const source =
      request.method === "POST" &&
      (routeName === "inbox" || routeName === "sharedInbox")
        ? this.#createInboxRequestSource(request, metricState)
        : undefined;
    const provenance = globalThis.Object.freeze(
      source == null
        ? { originatingRequestId: metricState.requestId }
        : { inboxRequest: source },
    );
    let context: RequestContextImpl<TContextData>;
    try {
      context = withContext(
        source == null ? {} : { inboxRequestId: source.inboxRequestId },
        () =>
          this.#createContext(request, contextData, {
            [outboundProvenance]: provenance,
          }),
      );
    } catch (error) {
      if (
        request.method !== "POST" ||
        (routeName !== "inbox" && routeName !== "sharedInbox")
      )
        throw error;
      return await this.#reportInboxPreparationError(
        request,
        contextData,
        {
          kind: routeName === "inbox" ? "personal" : "shared",
          recipient: route.values.identifier ?? null,
        },
        error,
        span,
        metricState,
      );
    }

    // Routes that aren't JSON-LD based:
    switch (routeName) {
      case "webfinger":
        return await handleWebFinger(request, {
          context,
          host: this.origin?.handleHost,
          actorDispatcher: this.actorCallbacks?.dispatcher,
          actorHandleMapper: this.actorCallbacks?.handleMapper,
          actorAliasMapper: this.actorCallbacks?.aliasMapper,
          webFingerLinksDispatcher: this.webFingerLinksDispatcher,
          onNotFound,
          tracer,
          // Use the raw field, not the `meterProvider` getter, so an
          // application that omits `meterProvider` in createFederation()
          // does not get the WebFinger metrics enabled implicitly via
          // the global meter provider fallback.  The metric helpers are
          // opt-in by design.
          meterProvider: this._meterProvider,
        });
      case "nodeInfoJrd":
        return await handleNodeInfoJrd(request, context);
      case "nodeInfo":
        return await handleNodeInfo(request, {
          context,
          nodeInfoDispatcher: this.nodeInfoDispatcher!,
        });
      case "benchmarkStats":
        return await handleBenchmarkStats(request, this.benchmarkMetricReader!);
      case "benchmarkTrigger":
        return await handleBenchmarkTrigger(
          request,
          context,
          this.benchmarkTriggerOptions,
        );
      case "mediaUploader":
        // The media upload endpoint accepts a multipart/form-data POST and is
        // not subject to JSON-LD content negotiation, so it is handled here,
        // before the Accept gate below.  Any non-POST method is 405.
        if (request.method !== "POST" || this.mediaUploaderCallback == null) {
          return new Response("Method not allowed.", {
            status: 405,
            headers: {
              Allow: "POST",
              "Content-Type": "text/plain; charset=utf-8",
            },
          });
        }
        if (
          this.mediaUploaderAuthorizePredicate == null &&
          !this.#mediaUploaderNoAuthWarned
        ) {
          // Warn once: a media uploader without an authorize hook accepts
          // uploads from anyone who can reach the URL.  This is a serious
          // exposure for an endpoint that stores files, so surface it unless
          // a public upload endpoint is genuinely intended.
          this.#mediaUploaderNoAuthWarned = true;
          getLogger(["fedify", "federation", "mediaUploader"]).warn(
            "The media uploader is registered without an authorize() hook, " +
              "so it accepts uploads from anyone who can reach the endpoint.  " +
              "Protect it with .authorize() unless a public upload endpoint " +
              "is intended.",
          );
        }
        return await handleMediaUpload(request, {
          identifier: route.values.identifier,
          context,
          mediaUploaderCallback: this.mediaUploaderCallback,
          actorDispatcher: this.actorCallbacks?.dispatcher,
          authorizePredicate: this.mediaUploaderAuthorizePredicate,
          isRegisteredObjectUri: (uri) =>
            context.parseUri(uri)?.type === "object",
          onUnauthorized,
          onNotFound,
        });
    }

    // Routes that require JSON-LD Accepts header:
    if (request.method !== "POST" && !acceptsJsonLd(request)) {
      metricState.endpoint = "not_acceptable";
      const response = await onNotAcceptable(request);
      const collectionRoute = getCollectionMetricRoute(routeName);
      if (collectionRoute != null) {
        recordCollectionRequest(this._meterProvider, {
          ...collectionRoute,
          page: url.searchParams.get("cursor") != null,
          result: "not_acceptable",
          statusCode: response.status,
        });
      }
      return response;
    }
    if (
      request.method === "POST" &&
      (routeName === "inbox" || routeName === "sharedInbox")
    ) {
      const recipient = route.values.identifier ?? null;
      const observation = new InboxObservation(
        {
          kind: routeName === "inbox" ? "personal" : "shared",
          recipient,
        },
        source,
      );
      this.#setInboxCompletion(metricState, observation, () => context);
      return await withContext({ inboxRequestId: source!.inboxRequestId }, () =>
        observation.run(async () => {
          if (routeName === "inbox") {
            context = this.#createContext(request, contextData, {
              [outboundProvenance]: getOutboundProvenance(context),
              documentLoader: await context.getDocumentLoader({
                identifier: recipient!,
              }),
            });
          } else if (this.sharedInboxKeyDispatcher != null) {
            const identity = await this.sharedInboxKeyDispatcher(context);
            if (identity != null) {
              context = this.#createContext(request, contextData, {
                [outboundProvenance]: getOutboundProvenance(context),
                documentLoader:
                  "identifier" in identity || "username" in identity
                    ? await context.getDocumentLoader(identity)
                    : context.getDocumentLoader(identity),
              });
            }
          }
          return await this.#handleInbox(request, {
            recipient,
            context,
            contextData,
            onNotFound,
            observation,
          });
        }, span),
      );
    }
    switch (routeName) {
      case "actor":
      case "actorAlias": {
        const identifier = route.name.startsWith(ACTOR_ALIAS_PREFIX)
          ? route.name.substring(ACTOR_ALIAS_PREFIX.length)
          : route.values.identifier;
        context = this.#createContext(request, contextData, {
          [outboundProvenance]: getOutboundProvenance(context),
          invokedFromActorDispatcher: { identifier },
        });
        return await handleActor(request, {
          identifier,
          context,
          actorDispatcher: this.actorCallbacks?.dispatcher,
          authorizePredicate: this.actorCallbacks?.authorizePredicate,
          onUnauthorized,
          onNotFound,
        });
      }
      case "object": {
        const typeId = route.name.replace(/^object:/, "");
        const callbacks = this.objectCallbacks[typeId];
        const cls = this.objectTypeIds[typeId];
        context = this.#createContext(request, contextData, {
          [outboundProvenance]: getOutboundProvenance(context),
          invokedFromObjectDispatcher: { cls, values: route.values },
        });
        return await handleObject(request, {
          values: route.values,
          context,
          objectDispatcher: callbacks?.dispatcher,
          authorizePredicate: callbacks?.authorizePredicate,
          onUnauthorized,
          onNotFound,
        });
      }
      case "outbox":
        if (request.method === "POST") {
          if (this.outboxListeners == null) {
            return new Response("Method not allowed.", {
              status: 405,
              headers: {
                Allow: "GET, HEAD",
                "Content-Type": "text/plain; charset=utf-8",
              },
            });
          }
          return await handleOutbox(request, {
            identifier: route.values.identifier,
            context,
            outboxContextFactory: context.toOutboxContext.bind(context),
            actorDispatcher: this.actorCallbacks?.dispatcher,
            authorizePredicate:
              this.outboxAuthorizePredicate ??
              this.outboxCallbacks?.authorizePredicate,
            outboxListeners: this.outboxListeners,
            outboxErrorHandler: this.outboxListenerErrorHandler,
            onUnauthorized,
            onNotFound,
          });
        }
        return await handleCollection(request, {
          name: "outbox",
          identifier: route.values.identifier,
          uriGetter: context.getOutboxUri.bind(context),
          context,
          collectionCallbacks: this.outboxCallbacks,
          tracerProvider: this.tracerProvider,
          meterProvider: this._meterProvider,
          onUnauthorized,
          onNotFound,
        });
      case "inbox":
        if (request.method !== "POST") {
          return await handleCollection(request, {
            name: "inbox",
            identifier: route.values.identifier,
            uriGetter: context.getInboxUri.bind(context),
            context,
            collectionCallbacks: this.inboxCallbacks,
            tracerProvider: this.tracerProvider,
            meterProvider: this._meterProvider,
            onUnauthorized,
            onNotFound,
          });
        }
        // POST deliveries are handled by the observed ingress above.
        throw new Error("Unreachable inbox delivery.");
      case "sharedInbox": {
        // Preserve the existing non-POST handling without reporting a delivery.
        if (this.sharedInboxKeyDispatcher != null) {
          const identity = await this.sharedInboxKeyDispatcher(context);
          if (identity != null) {
            context = this.#createContext(request, contextData, {
              [outboundProvenance]: getOutboundProvenance(context),
              documentLoader:
                "identifier" in identity || "username" in identity
                  ? await context.getDocumentLoader(identity)
                  : context.getDocumentLoader(identity),
            });
          }
        }
        return await this.#handleInbox(request, {
          recipient: route.values.identifier ?? null,
          context,
          contextData,
          onNotFound,
        });
      }
      case "following":
        return await handleCollection(request, {
          name: "following",
          identifier: route.values.identifier,
          uriGetter: context.getFollowingUri.bind(context),
          context,
          collectionCallbacks: this.followingCallbacks,
          tracerProvider: this.tracerProvider,
          meterProvider: this._meterProvider,
          onUnauthorized,
          onNotFound,
        });
      case "followers": {
        const baseUrl = getFollowersBaseUrl(url);
        return await handleCollection(request, {
          name: "followers",
          identifier: route.values.identifier,
          uriGetter:
            baseUrl == null
              ? context.getFollowersUri.bind(context)
              : (identifier) => {
                  const uri = context.getFollowersUri(identifier);
                  uri.searchParams.set("base-url", baseUrl!);
                  return uri;
                },
          context,
          filter: baseUrl != null ? new URL(baseUrl) : undefined,
          filterPredicate:
            baseUrl != null ? getFollowersFilterPredicate(baseUrl) : undefined,
          collectionCallbacks: this.followersCallbacks,
          tracerProvider: this.tracerProvider,
          meterProvider: this._meterProvider,
          onUnauthorized,
          onNotFound,
        });
      }
      case "liked":
        return await handleCollection(request, {
          name: "liked",
          identifier: route.values.identifier,
          uriGetter: context.getLikedUri.bind(context),
          context,
          collectionCallbacks: this.likedCallbacks,
          tracerProvider: this.tracerProvider,
          meterProvider: this._meterProvider,
          onUnauthorized,
          onNotFound,
        });
      case "featured":
        return await handleCollection(request, {
          name: "featured",
          identifier: route.values.identifier,
          uriGetter: context.getFeaturedUri.bind(context),
          context,
          collectionCallbacks: this.featuredCallbacks,
          tracerProvider: this.tracerProvider,
          meterProvider: this._meterProvider,
          onUnauthorized,
          onNotFound,
        });
      case "featuredTags":
        return await handleCollection(request, {
          name: "featured tags",
          identifier: route.values.identifier,
          uriGetter: context.getFeaturedTagsUri.bind(context),
          context,
          collectionCallbacks: this.featuredTagsCallbacks,
          tracerProvider: this.tracerProvider,
          meterProvider: this._meterProvider,
          onUnauthorized,
          onNotFound,
        });
      case "collection": {
        const name = this.getCollectionName(route.name);
        const callbacks = this.collectionCallbacks[name];
        return await handleCustomCollection<
          URL | Object | Link | Recipient,
          string,
          RequestContext<TContextData>,
          TContextData
        >(request, {
          name: String(name),
          context,
          values: route.values,
          collectionCallbacks: callbacks,
          tracerProvider: this.tracerProvider,
          meterProvider: this._meterProvider,
          onUnauthorized,
          onNotFound,
        });
      }
      case "orderedCollection": {
        const name = this.getCollectionName(route.name);
        const callbacks = this.collectionCallbacks[name];
        return await handleOrderedCollection<
          URL | Object | Link | Recipient,
          string,
          RequestContext<TContextData>,
          TContextData
        >(request, {
          name: String(name),
          context,
          values: route.values,
          collectionCallbacks: callbacks,
          tracerProvider: this.tracerProvider,
          meterProvider: this._meterProvider,
          onUnauthorized,
          onNotFound,
        });
      }
      default: {
        metricState.endpoint = "not_found";
        const response = onNotFound(request);
        return response instanceof Promise ? await response : response;
      }
    }
  }

  async #fetchPortableObject(
    request: Request,
    portable: PortableGatewayRequest,
    {
      onNotFound,
      onNotAcceptable,
      onUnauthorized,
      contextData,
      span,
      metricState,
    }: Required<
      Pick<
        FederationFetchOptions<TContextData>,
        "onNotFound" | "onNotAcceptable" | "onUnauthorized"
      >
    > & {
      contextData: TContextData;
      span: Span;
      metricState: HttpMetricState;
    },
  ): Promise<Response> {
    if (portable.type === "malformed") {
      metricState.endpoint = "not_found";
      getLogger(["fedify", "federation", "object"]).debug(
        "Malformed FEP-ef61 gateway request {url}: {error}",
        { url: request.url, error: portable.error },
      );
      return new Response(
        request.method === "HEAD" ? null : "Malformed portable object ID.",
        {
          status: 400,
          headers: { "Content-Type": "text/plain; charset=utf-8" },
        },
      );
    }
    const route = this.router.route(portable.path);
    const isActor =
      route != null &&
      (route.name === "actor" || route.name.startsWith(ACTOR_ALIAS_PREFIX));
    const collectionRoute =
      route == null
        ? undefined
        : getCollectionMetricRoute(route.name.replace(/:.*$/, ""));
    if (
      route == null ||
      (!isActor && !route.name.startsWith("object:") && collectionRoute == null)
    ) {
      metricState.endpoint = "not_found";
      return await onNotFound(request);
    }
    metricState.routeTemplate = PORTABLE_GATEWAY_ROUTE_PREFIX + route.template;
    metricState.endpoint = getEndpointCategory(route.name);
    span.updateName(`${request.method} ${metricState.routeTemplate}`);
    if (!acceptsJsonLd(request)) {
      metricState.endpoint = "not_acceptable";
      const response = await onNotAcceptable(request);
      if (collectionRoute != null) {
        recordCollectionRequest(this._meterProvider, {
          ...collectionRoute,
          page: new URL(request.url).searchParams.get("cursor") != null,
          result: "not_acceptable",
          statusCode: response.status,
        });
      }
      return response;
    }
    const provenance = globalThis.Object.freeze({
      originatingRequestId: metricState.requestId,
    });
    if (collectionRoute != null) {
      return await this.#fetchPortableCollection(request, portable, route, {
        onNotFound,
        onUnauthorized,
        contextData,
        provenance,
      });
    }
    if (isActor) {
      const identifier = route.name.startsWith(ACTOR_ALIAS_PREFIX)
        ? route.name.substring(ACTOR_ALIAS_PREFIX.length)
        : route.values.identifier;
      const context = this.#createContext(request, contextData, {
        [outboundProvenance]: provenance,
        invokedFromActorDispatcher: { identifier },
        portableRequest: portable.portableRequest,
      });
      const actorDispatcher = this.actorCallbacks?.dispatcher;
      const authorizePredicate = this.actorCallbacks?.authorizePredicate;
      return await handlePortableObject(request, {
        values: { identifier },
        context,
        objectDispatcher:
          actorDispatcher == null
            ? undefined
            : (ctx) => actorDispatcher(ctx, identifier),
        authorizePredicate:
          authorizePredicate == null
            ? undefined
            : (ctx) => authorizePredicate(ctx, identifier),
        canonicalId: portable.canonicalId,
        kind: "actor",
        onUnauthorized,
        onNotFound,
      });
    }
    const typeId = route.name.replace(/^object:/, "");
    const callbacks = this.objectCallbacks[typeId];
    const cls = this.objectTypeIds[typeId];
    const context = this.#createContext(request, contextData, {
      [outboundProvenance]: provenance,
      invokedFromObjectDispatcher: { cls, values: route.values },
      portableRequest: portable.portableRequest,
    });
    return await handlePortableObject(request, {
      values: route.values,
      context,
      objectDispatcher: callbacks?.dispatcher,
      authorizePredicate: callbacks?.authorizePredicate,
      canonicalId: portable.canonicalId,
      kind: "object",
      onUnauthorized,
      onNotFound,
    });
  }

  async #fetchPortableCollection(
    request: Request,
    portable: Extract<PortableGatewayRequest, { type: "object" }>,
    route: { name: string; values: Record<string, string> },
    {
      onNotFound,
      onUnauthorized,
      contextData,
      provenance,
    }: Required<
      Pick<
        FederationFetchOptions<TContextData>,
        "onNotFound" | "onUnauthorized"
      >
    > & { contextData: TContextData; provenance: OutboundProvenance },
  ): Promise<Response> {
    const logger = getLogger(["fedify", "federation", "collection"]);
    const url = new URL(request.url);
    const { authority } = portable.portableRequest;
    // The owner is looked up with a context without the portable request, so
    // that its ID comes from the application's data rather than from
    // the authority of the request, which the portable ID helpers would
    // otherwise default to:
    const ownerContext = this.#createContext(request, contextData, {
      [outboundProvenance]: provenance,
    });
    const context = this.#createContext(request, contextData, {
      [outboundProvenance]: provenance,
      portableRequest: portable.portableRequest,
    });
    const reject = async (reason: string, identifier?: string) => {
      logger.debug(
        "Not serving the portable collection {collection} of the actor " +
          "{identifier}: {reason}.",
        { collection: portable.canonicalId, identifier, reason },
      );
      return await onNotFound(request);
    };
    const routeName = route.name.replace(/:.*$/, "");
    if (routeName === "collection" || routeName === "orderedCollection") {
      const name = route.name.replace(/^(?:ordered)?[cC]ollection:/, "");
      const callbacks = this.collectionCallbacks[name];
      if (callbacks == null) return await onNotFound(request);
      const mapper = callbacks.portableOwnerMapper;
      if (mapper == null) return await reject("noPortableOwnerMapper");
      const identifier = await mapper(ownerContext, route.values);
      if (identifier == null) return await reject("notPortable");
      const resolution = resolvePortableCollectionOwner(
        await this.actorCallbacks?.dispatcher?.(ownerContext, identifier),
        { authority, portableId: portable.portableRequest.id },
      );
      if (resolution.status === "rejected") {
        return await reject(resolution.reason, identifier);
      }
      const view = buildPortableCollectionView(resolution.collectionId, url);
      const handle =
        routeName === "collection"
          ? handleCustomCollection
          : handleOrderedCollection;
      return await handle<
        URL | Object | Link | Recipient,
        string,
        RequestContext<TContextData>,
        TContextData
      >(request, {
        name,
        context,
        values: route.values,
        collectionCallbacks: callbacks,
        portable: { id: view, view, attribution: resolution.ownerId },
        tracerProvider: this.tracerProvider,
        meterProvider: this._meterProvider,
        onUnauthorized,
        onNotFound,
      });
    }
    const identifier = route.values.identifier;
    const serve = async <
      TItem extends URL | Object | Link | Recipient,
      TFilter,
    >(
      name: string,
      callbacks:
        | CollectionCallbacks<
            TItem,
            RequestContext<TContextData>,
            TContextData,
            TFilter
          >
        | undefined,
      property: (actor: Actor) => URL | null,
      filter?: {
        value: TFilter;
        predicate: (item: TItem) => boolean;
        /** The query parameter that the collection's ID gets. */
        parameter: readonly [string, string];
      },
    ): Promise<Response> => {
      if (callbacks == null) return await onNotFound(request);
      const resolution = resolvePortableCollectionOwner(
        await this.actorCallbacks?.dispatcher?.(ownerContext, identifier),
        { authority, canonicalId: portable.canonicalId, property },
      );
      if (resolution.status === "rejected") {
        return await reject(resolution.reason, identifier);
      }
      const id = new URL(resolution.collectionId);
      if (filter != null) id.searchParams.set(...filter.parameter);
      const view = buildPortableCollectionView(resolution.collectionId, url);
      if (routeName === "followers") {
        // The pages have the same filter as the collection's ID, i.e.,
        // the normalized base-url, or none if it is invalid:
        view.searchParams.delete("base-url");
        if (filter != null) view.searchParams.set(...filter.parameter);
      }
      return await handleCollection(request, {
        name,
        identifier,
        uriGetter: () => id,
        context,
        filter: filter?.value,
        filterPredicate: filter?.predicate,
        collectionCallbacks: callbacks,
        portable: {
          id,
          view,
          attribution: resolution.ownerId,
        },
        tracerProvider: this.tracerProvider,
        meterProvider: this._meterProvider,
        onUnauthorized,
        onNotFound,
      });
    };
    switch (routeName) {
      case "outbox":
        return await serve("outbox", this.outboxCallbacks, (a) => a.outboxId);
      case "inbox":
        return await serve("inbox", this.inboxCallbacks, (a) => a.inboxId);
      case "following":
        return await serve(
          "following",
          this.followingCallbacks,
          (a) => a.followingId,
        );
      case "followers": {
        const baseUrl = getFollowersBaseUrl(url);
        return await serve(
          "followers",
          this.followersCallbacks,
          (a) => a.followersId,
          baseUrl == null
            ? undefined
            : {
                value: new URL(baseUrl),
                predicate: getFollowersFilterPredicate(baseUrl),
                parameter: ["base-url", baseUrl],
              },
        );
      }
      case "liked":
        return await serve("liked", this.likedCallbacks, (a) => a.likedId);
      case "featured":
        return await serve(
          "featured",
          this.featuredCallbacks,
          (a) => a.featuredId,
        );
      case "featuredTags":
        return await serve(
          "featured tags",
          this.featuredTagsCallbacks,
          (a) => a.featuredTagsId,
        );
    }
    return await onNotFound(request);
  }

  #createInboxRequestSource(
    request: Request,
    metricState: HttpMetricState,
  ): OutboundInboxRequest {
    const source = createInboxRequestSource(
      request,
      metricState.requestId ?? getRequestId(request),
      this.origin?.webOrigin,
    );
    metricState.inboxRequest = source;
    return source;
  }

  #setInboxCompletion(
    metricState: HttpMetricState,
    observation: InboxObservation,
    getContext: () => RequestContext<TContextData>,
  ): void {
    const handler = this.inboxRequestFinishedHandler;
    metricState.inboxCompletion = {
      observation,
      finish: (outcome) => observation.finish(getContext(), handler, outcome),
    };
  }

  async #observeInboxFetch(
    metricState: HttpMetricState,
    operation: () => Promise<Response>,
  ): Promise<Response> {
    let response: Response;
    try {
      response = await operation();
    } catch (error) {
      const completion = metricState.inboxCompletion;
      if (completion != null) {
        await completion.finish({
          type: "exception",
          stage: completion.observation.stage,
          error,
        });
      }
      throw error;
    }
    const completion = metricState.inboxCompletion;
    if (completion != null) {
      await completion.finish({
        type: "response",
        status: response.status,
        ...completion.observation.result,
      });
    }
    return response;
  }

  async #reportInboxPreparationError(
    request: Request,
    contextData: TContextData,
    inbox: import("./inbox-report.ts").InboxRequestReport["inbox"],
    error: unknown,
    span: Span,
    metricState: HttpMetricState,
  ): Promise<Response> {
    const unavailableLoader: DocumentLoader = () => Promise.reject(error);
    const context = new RequestContextImpl({
      [outboundProvenance]: globalThis.Object.freeze({
        inboxRequest: metricState.inboxRequest,
      }),
      url: new URL(request.url),
      request,
      federation: this,
      data: contextData,
      documentLoader: unavailableLoader,
      contextLoader: unavailableLoader,
    });
    const observation = new InboxObservation(inbox, metricState.inboxRequest);
    this.#setInboxCompletion(metricState, observation, () => context);
    return await observation.run(() => Promise.reject(error), span);
  }

  async #handleInbox(
    request: Request,
    {
      recipient,
      context,
      contextData,
      onNotFound,
      portableInbox,
      observation,
    }: {
      recipient: string | null;
      context: RequestContextImpl<TContextData>;
      contextData: TContextData;
      onNotFound: (request: Request) => Response | Promise<Response>;
      portableInbox?: PortableInboxDelivery;
      observation?: InboxObservation;
    },
  ): Promise<Response> {
    if (!this.manuallyStartQueue) this._startQueueAutomatically(contextData);
    const inboxContextFactory = context.toInboxContext.bind(
      context,
    ) as typeof context.toInboxContext & {
      [rawInboxContextFactorySymbol]?: typeof context.toInboxContext;
    };
    inboxContextFactory[rawInboxContextFactorySymbol] =
      context.toInboxContext.bind(context);
    return await handleInbox(request, {
      recipient,
      context,
      inboxContextFactory,
      kv: this.kv,
      kvPrefixes: this.kvPrefixes,
      publicKeyTtl: this.publicKeyTtl,
      queue: this.inboxQueue,
      actorDispatcher: this.actorCallbacks?.dispatcher,
      inboxListeners: this.inboxListeners,
      inboxErrorHandler: this.inboxErrorHandler,
      unverifiedActivityHandler: this.unverifiedActivityHandler,
      onNotFound,
      signatureTimeWindow: this.signatureTimeWindow,
      maxHttpSignatures: this.maxHttpSignatures,
      skipSignatureVerification: this.skipSignatureVerification,
      inboxChallengePolicy: this.inboxChallengePolicy,
      meterProvider: this.meterProvider,
      tracerProvider: this.tracerProvider,
      idempotencyStrategy: this.idempotencyStrategy,
      portableInbox,
      observation,
    });
  }

  async #fetchPortableInbox(
    request: Request,
    portable: PortableGatewayRequest,
    {
      onNotFound,
      contextData,
      span,
      metricState,
    }: Required<Pick<FederationFetchOptions<TContextData>, "onNotFound">> & {
      contextData: TContextData;
      span: Span;
      metricState: HttpMetricState;
    },
  ): Promise<Response> {
    const logger = getLogger(["fedify", "federation", "inbox"]);
    if (portable.type === "malformed") {
      metricState.endpoint = "not_found";
      logger.debug("Malformed FEP-ef61 gateway inbox request {url}: {error}", {
        url: request.url,
        error: portable.error,
      });
      return new Response("Malformed portable inbox ID.", {
        status: 400,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      });
    }
    // Only personal inboxes are reachable through the gateway endpoint:
    const route = this.router.route(portable.path);
    if (route == null || route.name !== "inbox") {
      metricState.endpoint = "not_found";
      return await onNotFound(request);
    }
    metricState.routeTemplate = PORTABLE_GATEWAY_ROUTE_PREFIX + route.template;
    metricState.endpoint = "inbox";
    span.updateName(`${request.method} ${metricState.routeTemplate}`);
    const identifier = route.values.identifier;
    const source = this.#createInboxRequestSource(request, metricState);
    let context: RequestContextImpl<TContextData>;
    try {
      context = withContext({ inboxRequestId: source.inboxRequestId }, () =>
        this.#createContext(request, contextData, {
          [outboundProvenance]: globalThis.Object.freeze({
            inboxRequest: source,
          }),
        }),
      );
    } catch (error) {
      return await this.#reportInboxPreparationError(
        request,
        contextData,
        { kind: "portable", recipient: identifier },
        error,
        span,
        metricState,
      );
    }
    const observation = new InboxObservation(
      {
        kind: "portable",
        recipient: identifier,
      },
      source,
    );
    this.#setInboxCompletion(metricState, observation, () => context);
    return await withContext({ inboxRequestId: source.inboxRequestId }, () =>
      observation.run(async () => {
        // The actor is looked up only by its identifier, as for ordinary inbox
        // deliveries, so that the identifier alone determines the recipient,
        // also for inbox listeners and queued deliveries:
        const actor =
          this.actorCallbacks?.dispatcher == null
            ? null
            : await this.actorCallbacks.dispatcher(context, identifier);
        const localOrigin = context.canonicalOrigin;
        const resolution = resolvePortableInboxRecipient(
          actor == null || actor instanceof Tombstone ? null : actor,
          {
            authority: portable.portableRequest.authority,
            canonicalInboxId: portable.canonicalId,
            localOrigin,
          },
        );
        if (resolution.status === "rejected") {
          logger.debug(
            "Not accepting a delivery to the portable inbox {inbox} on behalf " +
              "of the actor {identifier}: {reason}.",
            {
              inbox: portable.canonicalId,
              identifier,
              reason: resolution.reason,
            },
          );
          return await onNotFound(request);
        }
        const { recipient } = resolution;
        // A portable actor does not necessarily have key pairs for authorized
        // fetch, so fall back to the default document loader without them:
        if (this.actorCallbacks?.keyPairsDispatcher != null) {
          context = this.#createContext(request, contextData, {
            [outboundProvenance]: getOutboundProvenance(context),
            documentLoader: await context.getDocumentLoader({ identifier }),
          });
        }
        const excludedOrigins = [localOrigin, new URL(request.url).origin];
        return await this.#handleInbox(request, {
          recipient: identifier,
          observation,
          context,
          contextData,
          onNotFound,
          portableInbox: {
            recipient,
            forward: (activity, activityId, activityType, signatures) =>
              observeOutboundBroadcast(
                context,
                this.outboundObservers,
                async (observation) => {
                  observation?.setActivity({
                    ...(activityId == null ? {} : { id: activityId.href }),
                    type: activityType,
                  });
                  if (this.portableInboxForwarding.maxTargets < 1) {
                    if (observation != null) {
                      await observation.skipped("forwarding-disabled");
                    }
                    return;
                  }
                  if (this.kv.cas == null) {
                    if (!this.#portableInboxForwardingWarned) {
                      this.#portableInboxForwardingWarned = true;
                      logger.warn(
                        "Activities delivered to FEP-ef61 portable inboxes are not " +
                          "forwarded to the other gateways, as the key–value store " +
                          "does not support compare-and-swap (KvStore.cas()), which " +
                          "is needed to forward each activity at most once.",
                      );
                    }
                    if (observation != null) {
                      await observation.skipped("forwarding-unavailable");
                    }
                    return;
                  }
                  await forwardPortableInboxActivity(
                    {
                      provenance: getOutboundProvenance(context),
                      recipient,
                      activity,
                      activityId,
                      activityType,
                      excludedOrigins,
                      baseUrl: context.origin,
                      kv: this.kv,
                      kvPrefix: this.kvPrefixes.portableInboxForwarding,
                      outboxQueue: this.outboxQueue,
                      startQueue: this.manuallyStartQueue
                        ? undefined
                        : () => this._startQueueAutomatically(contextData),
                      allowPrivateAddress: this.allowPrivateAddress,
                      getKeys: () =>
                        this.#getPortableGatewayKeyPairs(
                          context,
                          identifier,
                          recipient,
                        ),
                      specDeterminer: new KvSpecDeterminer(
                        this.kv,
                        this.kvPrefixes.httpMessageSignaturesSpec,
                        this.firstKnock,
                        { specTtl: this.httpMessageSignaturesSpecTtl },
                      ),
                      signatures,
                      options: this.portableInboxForwarding,
                      meterProvider: this.meterProvider,
                      tracerProvider: this.tracerProvider,
                    },
                    observation,
                  );
                },
                "portable-replication",
              ),
          },
        });
      }, span),
    );
  }

  /**
   * Gets this server's gateway key pairs for the portable actor that owns
   * a portable inbox, which sign the activities forwarded from the inbox.
   * @param context The context.
   * @param identifier The identifier of the portable actor.
   * @param recipient The portable inbox.
   * @returns The key pairs, or an empty array if the actor has no gateway
   *          keys on this server.
   */
  async #getPortableGatewayKeyPairs(
    context: Context<TContextData>,
    identifier: string,
    recipient: PortableInboxRecipient,
  ): Promise<SenderKeyPair[]> {
    const logger = getLogger(["fedify", "federation", "inbox"]);
    if (
      this.actorCallbacks?.keyPairsDispatcher == null ||
      this.actorCallbacks.portableActorIdMapper == null
    ) {
      logger.debug(
        "Forwarding activities from the portable inbox {inbox} without HTTP " +
          "Signatures, as gateway keys need both a key pairs dispatcher " +
          "and a portable actor ID mapper.",
        { inbox: recipient.canonicalInboxId },
      );
      return [];
    }
    const actorId = getCanonicalPortableId(recipient.actorId);
    if (actorId == null) return [];
    const keyPairs = await context.getActorKeyPairs(identifier);
    // Context.getActorKeyPairs() makes the portable actor that the mapper
    // returns the owner of the key pairs; they are this server's gateway keys
    // for the recipient only if the mapper returns the recipient:
    for (const { cryptographicKey } of keyPairs) {
      const owner = cryptographicKey.ownerId;
      const canonicalOwner =
        owner == null ? null : getCanonicalPortableId(owner);
      if (canonicalOwner === actorId) continue;
      if (canonicalOwner == null) {
        logger.debug(
          "Forwarding activities from the portable inbox {inbox} without " +
            "HTTP Signatures, as the key pairs of the actor {identifier} are " +
            "not the gateway keys of a portable actor.",
          { inbox: recipient.canonicalInboxId, identifier },
        );
      } else {
        logger.warn(
          "Forwarding activities from the portable inbox {inbox} without " +
            "HTTP Signatures, as the key pairs of the actor {identifier} are " +
            "the gateway keys of {owner}, not of the recipient {actorId}.",
          {
            inbox: recipient.canonicalInboxId,
            identifier,
            owner: canonicalOwner,
            actorId,
          },
        );
      }
      return [];
    }
    return keyPairs.map(({ keyId, privateKey }) => ({ keyId, privateKey }));
  }

  async #fetchHashlinkMedia(
    request: Request,
    media: HashlinkGatewayRequest,
    {
      onNotFound,
      contextData,
      span,
      metricState,
    }: Required<Pick<FederationFetchOptions<TContextData>, "onNotFound">> & {
      contextData: TContextData;
      span: Span;
      metricState: HttpMetricState;
    },
  ): Promise<Response> {
    metricState.endpoint = "hashlink_media";
    metricState.routeTemplate = HASHLINK_MEDIA_ROUTE_TEMPLATE;
    span.updateName(`${request.method} ${HASHLINK_MEDIA_ROUTE_TEMPLATE}`);
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method not allowed.", {
        status: 405,
        headers: {
          Allow: "GET, HEAD",
          "Content-Type": "text/plain; charset=utf-8",
        },
      });
    }
    if (media.type === "malformed") {
      getLogger(["fedify", "federation", "hashlinkMedia"]).debug(
        "Malformed FEP-ef61 hashlink media request {url}: {error}",
        { url: request.url, error: media.error },
      );
      return new Response(
        request.method === "HEAD" ? null : "Malformed hashlink.",
        {
          status: 400,
          headers: { "Content-Type": "text/plain; charset=utf-8" },
        },
      );
    }
    const context = this.#createContext(request, contextData, {
      [outboundProvenance]: globalThis.Object.freeze({
        originatingRequestId: metricState.requestId,
      }),
    });
    const response = await this.hashlinkMediaDispatcher!(context, media.media);
    // The onNotFound response is returned as is, since integrations may
    // recognize it by its identity:
    if (response == null) return await onNotFound(request);
    // The body may be, e.g., a clone of a cached response, whose cancellation
    // does not settle until the other branch is consumed on Node.js, so this
    // does not wait for it:
    return await discardBodyForHead(request, response, false);
  }
}

const PORTABLE_GATEWAY_ROUTE_PREFIX = "/.well-known/apgateway/{did}";

/**
 * Gets the origin that a followers collection request filters followers by,
 * i.e., its normalized `base-url` query parameter (FEP-8fcf).
 * @returns The origin with a trailing slash, or `null` if the parameter is
 *          missing or invalid.
 */
function getFollowersBaseUrl(url: URL): string | null {
  const baseUrl = url.searchParams.get("base-url");
  if (baseUrl == null) return null;
  try {
    return `${new URL(baseUrl).origin}/`;
  } catch {
    // If base-url is invalid, behave as if it wasn't provided:
    return null;
  }
}

function getFollowersFilterPredicate(
  baseUrl: string,
): (item: Recipient) => boolean {
  return (i) =>
    (i instanceof URL ? i.href : (i.id?.href ?? "")).startsWith(baseUrl);
}

const ACTOR_COLLECTION_ROUTE_ERRORS = {
  outbox: "No outbox dispatcher registered.",
  following: "No following collection path registered.",
  followers: "No followers collection path registered.",
  liked: "No liked collection path registered.",
  featured: "No featured collection path registered.",
  featuredTags: "No featured tags collection path registered.",
} as const;

/**
 * Checks that the authority of a portable ID to build is given, either
 * explicitly or by the FEP-ef61 gateway request being handled.
 * @throws {TypeError} If the authority is missing.
 */
function requirePortableAuthority(authority: string | undefined): string {
  if (authority == null) {
    throw new TypeError(
      "The authority of a portable ID is required outside an FEP-ef61 " +
        "gateway request.",
    );
  }
  return authority;
}

/**
 * Removes the body of a response to a `HEAD` request.
 * @param request The request.
 * @param response The response to the request.
 * @param waitForCancel Whether to wait until the discarded body is cancelled.
 * @returns The response without a body if the request is a `HEAD` request,
 *          or the response itself otherwise.
 */
async function discardBodyForHead(
  request: Request,
  response: Response,
  waitForCancel: boolean = true,
): Promise<Response> {
  if (request.method !== "HEAD" || response.body == null) return response;
  // Release the discarded body, which may be a stream of, e.g., a file:
  const cancelled = response.body.cancel();
  if (waitForCancel) await cancelled;
  else {
    cancelled.catch((error) => {
      getLogger(["fedify", "federation", "http"]).debug(
        "Failed to cancel the body of a response to {method} {url}: {error}",
        { method: request.method, url: request.url, error },
      );
    });
  }
  return new Response(null, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

type FedifyEndpoint =
  | "webfinger"
  | "nodeinfo"
  | "actor"
  | "inbox"
  | "shared_inbox"
  | "outbox"
  | "media_upload"
  | "hashlink_media"
  | "object"
  | "following"
  | "followers"
  | "liked"
  | "featured"
  | "featured_tags"
  | "collection"
  | "benchmark"
  | "not_found"
  | "not_acceptable"
  | "error";

interface HttpMetricState {
  requestId?: string;
  inboxRequest?: OutboundInboxRequest;
  inboxCompletion?: {
    observation: InboxObservation;
    finish(
      outcome: import("./inbox-report.ts").InboxRequestOutcome,
    ): Promise<void>;
  };
  endpoint?: FedifyEndpoint;
  routeTemplate?: string;
}

function getEndpointCategory(routeName: string): FedifyEndpoint {
  if (routeName.startsWith("object:")) return "object";
  if (
    routeName.startsWith("collection:") ||
    routeName.startsWith("orderedCollection:")
  ) {
    return "collection";
  }
  if (routeName.startsWith(ACTOR_ALIAS_PREFIX)) return "actor";
  switch (routeName) {
    case "webfinger":
      return "webfinger";
    case "nodeInfoJrd":
    case "nodeInfo":
      return "nodeinfo";
    case "actor":
      return "actor";
    case "inbox":
      return "inbox";
    case "sharedInbox":
      return "shared_inbox";
    case "outbox":
      return "outbox";
    case "mediaUploader":
      return "media_upload";
    case "following":
      return "following";
    case "followers":
      return "followers";
    case "liked":
      return "liked";
    case "featured":
      return "featured";
    case "featuredTags":
      return "featured_tags";
    case "benchmarkStats":
    case "benchmarkTrigger":
      return "benchmark";
    default:
      return "not_found";
  }
}

function getCollectionMetricRoute(routeName: string):
  | {
      kind: CollectionMetricKind;
      dispatcher: CollectionMetricDispatcher;
    }
  | undefined {
  switch (routeName) {
    case "inbox":
    case "outbox":
    case "following":
    case "followers":
    case "liked":
    case "featured":
      return { kind: routeName, dispatcher: "built_in" };
    case "featuredTags":
      return { kind: "featured_tags", dispatcher: "built_in" };
    case "collection":
    case "orderedCollection":
      return { kind: "custom", dispatcher: "custom" };
    default:
      return undefined;
  }
}

interface ContextOptions<TContextData> {
  [outboundProvenance]?: OutboundProvenance;
  url: URL;
  federation: FederationImpl<TContextData>;
  data: TContextData;
  documentLoader: DocumentLoader;
  contextLoader: DocumentLoader;
  invokedFromActorKeyPairsDispatcher?: { identifier: string };
}

const FANOUT_THRESHOLD = 5;

/** The options of `sendActivity()` that its snapshot reads explicitly. */
const SEND_ACTIVITY_OPTION_KEYS = [
  "dispatchId",
  "preferSharedInbox",
  "immediate",
  "fanout",
  "normalizeExistingProofs",
  "excludeBaseUris",
  "orderingKey",
  "syncCollection",
  "maxAttempts",
] as const;

/**
 * Reads the options of a `sendActivity()` call once, when it is called, so
 * that the send follows the values it validates even if the caller changes
 * the options object while the send is in progress.  Each known option is read
 * exactly once, including one given through a getter of a class or a proxy,
 * and no other property is read.
 *
 * A failure to read an option, e.g., from a throwing getter, is returned
 * instead of thrown, so that the send rejects with it as a validation failure,
 * which its observers see.  The options read before it are kept, so that
 * `dispatchId`, which is read first, is still validated first.
 * @param options The options given to `sendActivity()`.
 * @returns The options read, and the failure to read the rest, if any.
 */
function readSendActivityOptions(
  options: SendActivityOptionsForCollection | null | undefined,
): {
  readonly options: SendActivityOptionsForCollection & {
    readonly maxAttempts?: unknown;
  };
  readonly failure?: { readonly error: unknown };
} {
  const snapshot: Record<string, unknown> = {};
  const read = snapshot as SendActivityOptionsForCollection & {
    readonly maxAttempts?: unknown;
  };
  if (
    options == null ||
    (typeof options !== "object" && typeof options !== "function")
  ) {
    return { options: read };
  }
  try {
    for (const key of SEND_ACTIVITY_OPTION_KEYS) {
      snapshot[key] = (options as Record<string, unknown>)[key];
    }
  } catch (error) {
    return { options: read, failure: { error } };
  }
  return { options: read };
}

/**
 * A portable actor whose gateway keys this server holds, as resolved through
 * the portable actor ID mapper.
 */
interface PortableActorKeyOwner {
  /** The portable actor's ID, as the application publishes it. */
  readonly id: URL;
  /** The actor's compatible identifier on this server, the key ID base. */
  readonly keyBase: URL;
}

/**
 * Creates the FEP-ef61 portable object verifier that a context applies to
 * portable objects it dereferences: `verifyPortableObject()` with the given
 * loaders and the federation's tracer provider as defaults.  Other options,
 * such as the document URL, gateways, and referrer, are passed through as
 * they are.
 */
function createPortableObjectVerifier(
  documentLoader: DocumentLoader,
  contextLoader: DocumentLoader,
  federation: { readonly tracerProvider: TracerProvider },
): PortableObjectVerifier {
  return (document, options = {}) =>
    verifyPortableObject(document, {
      ...options,
      documentLoader: options.documentLoader ?? documentLoader,
      contextLoader: options.contextLoader ?? contextLoader,
      tracerProvider: options.tracerProvider ?? federation.tracerProvider,
    });
}

export class ContextImpl<TContextData> implements Context<TContextData> {
  readonly url: URL;
  readonly federation: FederationImpl<TContextData>;
  readonly data: TContextData;
  readonly documentLoader: DocumentLoader;
  readonly contextLoader: DocumentLoader;
  // An own property rather than a method, so that it survives spreading the
  // context into options, e.g., { ...ctx, contextLoader }:
  readonly verifyPortableObject: PortableObjectVerifier;
  readonly invokedFromActorKeyPairsDispatcher?: { identifier: string };
  #codec?: TaskCodec;

  constructor({
    url,
    federation,
    data,
    documentLoader,
    contextLoader,
    invokedFromActorKeyPairsDispatcher,
    [outboundProvenance]: provenance = emptyProvenance,
  }: ContextOptions<TContextData>) {
    this.url = url;
    // Keep internal symbol metadata enumerable for context spreads, without
    // exposing a computed class field in generated declarations.
    globalThis.Object.assign(this, { [outboundProvenance]: provenance });
    this.federation = federation;
    this.data = data;
    this.documentLoader = documentLoader;
    this.contextLoader = contextLoader;
    this.verifyPortableObject = createPortableObjectVerifier(
      documentLoader,
      contextLoader,
      federation,
    );
    this.invokedFromActorKeyPairsDispatcher =
      invokedFromActorKeyPairsDispatcher;
  }

  /**
   * A {@link TaskCodec} bound to this context's loaders, used to encode
   * and decode custom task payloads.  Lazily created and cached so a context
   * that never enqueues or dispatches a task pays nothing.
   * @internal
   */
  get codec(): TaskCodec {
    return (this.#codec ??= new TaskCodec(this));
  }

  get #enqueueTasks() {
    return enqueueTasks(this);
  }

  clone(data: TContextData): Context<TContextData> {
    return new ContextImpl<TContextData>({
      [outboundProvenance]: getOutboundProvenance(this),
      url: this.url,
      federation: this.federation,
      data,
      documentLoader: this.documentLoader,
      contextLoader: this.contextLoader,
      invokedFromActorKeyPairsDispatcher:
        this.invokedFromActorKeyPairsDispatcher,
    });
  }

  toInboxContext(
    recipient: string | null,
    activity: unknown,
    activityId: string | undefined,
    activityType: string,
    metadata?: InboxContextMetadata,
  ): InboxContextImpl<TContextData> {
    return new InboxContextImpl(
      recipient,
      activity,
      activityId,
      activityType,
      {
        [outboundProvenance]: getOutboundProvenance(this),
        url: this.url,
        federation: this.federation,
        data: this.data,
        documentLoader: this.documentLoader,
        contextLoader: this.contextLoader,
        invokedFromActorKeyPairsDispatcher:
          this.invokedFromActorKeyPairsDispatcher,
      },
      metadata?.authentication,
    );
  }

  toOutboxContext(
    identifier: string,
    activity: unknown,
    activityId: string | undefined,
    activityType: string,
  ): OutboxContextImpl<TContextData> {
    return new OutboxContextImpl(
      identifier,
      activity,
      activityId,
      activityType,
      {
        [outboundProvenance]: getOutboundProvenance(this),
        url: this.url,
        federation: this.federation,
        data: this.data,
        documentLoader: this.documentLoader,
        contextLoader: this.contextLoader,
        invokedFromActorKeyPairsDispatcher:
          this.invokedFromActorKeyPairsDispatcher,
      },
    );
  }

  get hostname(): string {
    return this.url.hostname;
  }

  get host(): string {
    return this.url.host;
  }

  get origin(): string {
    return this.url.origin;
  }

  get canonicalOrigin(): string {
    return this.federation.origin?.webOrigin ?? this.origin;
  }

  get tracerProvider(): TracerProvider {
    return this.federation.tracerProvider;
  }

  get meterProvider(): MeterProvider {
    return this.federation.meterProvider;
  }

  getNodeInfoUri(): URL {
    const path = this.federation.router.build("nodeInfo", {});
    if (path == null) {
      throw new RouterError("No NodeInfo dispatcher registered.");
    }
    return new URL(path, this.canonicalOrigin);
  }

  getActorUri(identifier: string): URL {
    return new URL(this.#getActorPath(identifier), this.canonicalOrigin);
  }

  getPortableActorUri(identifier: string, authority?: string): URL {
    const path = this.#getActorPath(identifier);
    return buildPortableUri(requirePortableAuthority(authority), path);
  }

  #getActorPath(identifier: string): string {
    const path =
      this.federation.router.build(`${ACTOR_ALIAS_PREFIX}${identifier}`, {}) ??
      this.federation.router.build("actor", { identifier });
    if (path == null) {
      throw new RouterError("No actor dispatcher registered.");
    }
    return path;
  }

  getObjectUri<TObject extends Object>(
    cls: ConstructorWithTypeId<TObject>,
    values: Record<string, string>,
  ): URL {
    return new URL(this.#getObjectPath(cls, values), this.canonicalOrigin);
  }

  getPortableObjectUri<TObject extends Object>(
    cls: ConstructorWithTypeId<TObject>,
    values: Record<string, string>,
    authority?: string,
  ): URL {
    const path = this.#getObjectPath(cls, values);
    return buildPortableUri(requirePortableAuthority(authority), path);
  }

  #getObjectPath<TObject extends Object>(
    cls: ConstructorWithTypeId<TObject>,
    values: Record<string, string>,
  ): string {
    const callbacks = this.federation.objectCallbacks[cls.typeId.href];
    if (callbacks == null) {
      throw new RouterError("No object dispatcher registered.");
    }
    for (const param of callbacks.parameters) {
      if (!(param in values)) {
        throw new TypeError(`Missing parameter: ${param}`);
      }
    }
    const path = this.federation.router.build(
      `object:${cls.typeId.href}`,
      values,
    );
    if (path == null) {
      throw new RouterError("No object dispatcher registered.");
    }
    return path;
  }

  #getActorCollectionPath(
    route: keyof typeof ACTOR_COLLECTION_ROUTE_ERRORS,
    identifier: string,
  ): string {
    const path = this.federation.router.build(route, { identifier });
    if (path == null) {
      throw new RouterError(ACTOR_COLLECTION_ROUTE_ERRORS[route]);
    }
    return path;
  }

  getOutboxUri(identifier: string): URL {
    return new URL(
      this.#getActorCollectionPath("outbox", identifier),
      this.canonicalOrigin,
    );
  }

  getPortableOutboxUri(identifier: string, authority?: string): URL {
    const path = this.#getActorCollectionPath("outbox", identifier);
    return buildPortableUri(requirePortableAuthority(authority), path);
  }

  getMediaUploaderUri(identifier: string): URL {
    const path = this.federation.router.build("mediaUploader", { identifier });
    if (path == null) {
      throw new RouterError("No media uploader registered.");
    }
    return new URL(path, this.canonicalOrigin);
  }

  getInboxUri(): URL;
  getInboxUri(identifier: string): URL;
  getInboxUri(identifier?: string): URL {
    if (identifier == null) {
      const path = this.federation.router.build("sharedInbox", {});
      if (path == null) {
        throw new RouterError("No shared inbox path registered.");
      }
      return new URL(path, this.canonicalOrigin);
    }
    const path = this.federation.router.build("inbox", { identifier });
    if (path == null) {
      throw new RouterError("No inbox path registered.");
    }
    return new URL(path, this.canonicalOrigin);
  }

  getPortableInboxUri(identifier: string, authority?: string): URL {
    const path = this.federation.router.build("inbox", { identifier });
    if (path == null) {
      throw new RouterError("No inbox path registered.");
    }
    return buildPortableUri(requirePortableAuthority(authority), path);
  }

  getFollowingUri(identifier: string): URL {
    return new URL(
      this.#getActorCollectionPath("following", identifier),
      this.canonicalOrigin,
    );
  }

  getPortableFollowingUri(identifier: string, authority?: string): URL {
    const path = this.#getActorCollectionPath("following", identifier);
    return buildPortableUri(requirePortableAuthority(authority), path);
  }

  getFollowersUri(identifier: string): URL {
    return new URL(
      this.#getActorCollectionPath("followers", identifier),
      this.canonicalOrigin,
    );
  }

  getPortableFollowersUri(identifier: string, authority?: string): URL {
    const path = this.#getActorCollectionPath("followers", identifier);
    return buildPortableUri(requirePortableAuthority(authority), path);
  }

  getLikedUri(identifier: string): URL {
    return new URL(
      this.#getActorCollectionPath("liked", identifier),
      this.canonicalOrigin,
    );
  }

  getPortableLikedUri(identifier: string, authority?: string): URL {
    const path = this.#getActorCollectionPath("liked", identifier);
    return buildPortableUri(requirePortableAuthority(authority), path);
  }

  getFeaturedUri(identifier: string): URL {
    return new URL(
      this.#getActorCollectionPath("featured", identifier),
      this.canonicalOrigin,
    );
  }

  getPortableFeaturedUri(identifier: string, authority?: string): URL {
    const path = this.#getActorCollectionPath("featured", identifier);
    return buildPortableUri(requirePortableAuthority(authority), path);
  }

  getFeaturedTagsUri(identifier: string): URL {
    return new URL(
      this.#getActorCollectionPath("featuredTags", identifier),
      this.canonicalOrigin,
    );
  }

  getPortableFeaturedTagsUri(identifier: string, authority?: string): URL {
    const path = this.#getActorCollectionPath("featuredTags", identifier);
    return buildPortableUri(requirePortableAuthority(authority), path);
  }

  getCollectionUri<TParam extends Record<string, string>>(
    name: string | symbol,
    values: TParam,
  ): URL {
    // Get a path for a collection dispatcher registered for the given name.
    const path = this.federation.getCollectionPath(name, values);
    if (path === null) {
      // If no collection dispatcher is registered for the given name,
      // throw a router error.
      throw new RouterError(
        `No collection dispatcher registered for "${String(name)}".`,
      );
    }
    // Return a URL for the collection path.
    return new URL(path, this.canonicalOrigin);
  }

  getPortableCollectionUri<TParam extends Record<string, string>>(
    name: string | symbol,
    values: TParam,
    authority?: string,
  ): URL {
    const path = this.federation.getCollectionPath(name, values);
    if (path === null) {
      throw new RouterError(
        `No collection dispatcher registered for "${String(name)}".`,
      );
    }
    return buildPortableUri(requirePortableAuthority(authority), path);
  }

  parseUri(
    uri: URL | null,
    options: ParseUriOptions = {},
  ): ParseUriResult | null {
    if (uri == null) return null;
    if (uri.origin === this.origin || uri.origin === this.canonicalOrigin) {
      const route = this.federation.router.route(uri.pathname as Path);
      // Routes registered by the application take precedence over
      // the FEP-ef61 gateway endpoint, as they do in Federation.fetch():
      if (route != null) return this.#parseRoute(route);
    }
    if (!options.portable) return null;
    const portable = parsePortableId(uri);
    if (portable == null) return null;
    const route = this.federation.router.route(portable.path);
    // The gateway endpoint serves no shared inbox:
    if (route == null || route.name === "sharedInbox") return null;
    const result = this.#parseRoute(route);
    return result == null
      ? null
      : ({ ...result, authority: portable.authority } as ParseUriResult);
  }

  #parseRoute(route: {
    name: string;
    values: Record<string, string>;
  }): ParseUriResult | null {
    if (route.name === "sharedInbox") {
      return {
        type: "inbox",
        identifier: undefined,
      };
    }
    const identifier = route.name.startsWith(ACTOR_ALIAS_PREFIX)
      ? route.name.substring(ACTOR_ALIAS_PREFIX.length)
      : route.values.identifier;
    if (route.name === "actor" || route.name.startsWith(ACTOR_ALIAS_PREFIX)) {
      return {
        type: "actor",
        identifier,
      };
    } else if (route.name.startsWith("object:")) {
      const typeId = route.name.replace(/^object:/, "");
      return {
        type: "object",
        class: this.federation.objectTypeIds[typeId],
        typeId: new URL(typeId),
        values: route.values,
      };
    } else if (route.name === "inbox") {
      return {
        type: "inbox",
        identifier,
      };
    } else if (route.name === "outbox") {
      return {
        type: "outbox",
        identifier,
      };
    } else if (route.name === "following") {
      return {
        type: "following",
        identifier,
      };
    } else if (route.name === "followers") {
      return {
        type: "followers",
        identifier,
      };
    } else if (route.name === "liked") {
      return {
        type: "liked",
        identifier,
      };
    } else if (route.name === "featured") {
      return {
        type: "featured",
        identifier,
      };
    } else if (route.name === "featuredTags") {
      return {
        type: "featuredTags",
        identifier,
      };
    }

    const collectionTypes = ["collection", "orderedCollection"] as const;
    const collectionRegex = new RegExp(`^(${collectionTypes.join("|")}):(.*)$`);
    const match = route.name.match(collectionRegex) as
      | null
      | [unknown, (typeof collectionTypes)[number], string];
    if (match !== null) {
      const [, type] = match;
      const name = this.federation.getCollectionName(route.name);
      const cls = this.federation.collectionTypeIds[name];
      if (cls == null) return null;
      return {
        type,
        name,
        class: cls,
        typeId: cls.typeId,
        values: route.values,
      };
    }
    return null;
  }

  async getActorKeyPairs(identifier: string): Promise<ActorKeyPair[]> {
    const logger = getLogger(["fedify", "federation", "actor"]);
    if (this.invokedFromActorKeyPairsDispatcher != null) {
      logger.warn(
        "Context.getActorKeyPairs({getActorKeyPairsIdentifier}) method is " +
          "invoked from the actor key pairs dispatcher " +
          "({actorKeyPairsDispatcherIdentifier}); this may cause " +
          "an infinite loop.",
        {
          getActorKeyPairsIdentifier: identifier,
          actorKeyPairsDispatcherIdentifier:
            this.invokedFromActorKeyPairsDispatcher.identifier,
        },
      );
    }
    // Resolved outside the try block below, so that errors from the portable
    // actor ID mapper are not mistaken for a missing key pairs dispatcher:
    const portableActor = await this.getPortableActorKeyOwner(identifier);
    let keyPairs: (CryptoKeyPairLike & { keyId: URL })[];
    try {
      keyPairs = await this.getKeyPairsFromIdentifier(
        identifier,
        portableActor,
      );
    } catch (_) {
      logger.warn("No actor key pairs dispatcher registered.");
      return [];
    }
    const owner = portableActor?.id ?? this.getActorUri(identifier);
    const result = [];
    let i = 1;
    for (const keyPair of keyPairs) {
      const newPair: ActorKeyPair = {
        ...keyPair,
        privateKey: asCryptoKey(keyPair.privateKey),
        publicKey: asCryptoKey(keyPair.publicKey),
        cryptographicKey: new CryptographicKey({
          id: keyPair.keyId,
          owner,
          publicKey: keyPair.publicKey,
        }),
        multikey: new Multikey({
          // FEP-ef61 requires the keys that gateways sign HTTP requests with
          // to be listed in the portable actor's assertionMethod, where
          // verifiers look them up by the keyId of the signature:
          id:
            portableActor == null
              ? new URL(`#multikey-${i}`, owner)
              : keyPair.keyId,
          controller: owner,
          publicKey: keyPair.publicKey,
        }),
      };
      result.push(newPair);
      i++;
    }
    return result;
  }

  /**
   * Resolves the portable actor that the actor with the given identifier is,
   * through the portable actor ID mapper, along with the base of its gateway
   * key IDs on this server.
   * @param identifier The actor's identifier.
   * @returns The portable actor's ID and key ID base, or `null` if the actor
   *          is not portable.
   * @throws {TypeError} If the mapper returns an invalid portable actor ID.
   */
  protected async getPortableActorKeyOwner(
    identifier: string,
  ): Promise<PortableActorKeyOwner | null> {
    const mapper = this.federation.actorCallbacks?.portableActorIdMapper;
    if (mapper == null) return null;
    const id = await mapper(this, identifier);
    if (id == null) return null;
    return { id, keyBase: getGatewayKeyBase(id, this.canonicalOrigin) };
  }

  protected async getKeyPairsFromIdentifier(
    identifier: string,
    portableActor?: PortableActorKeyOwner | null,
  ): Promise<(CryptoKeyPairLike & { keyId: URL })[]> {
    const logger = getLogger(["fedify", "federation", "actor"]);
    if (this.federation.actorCallbacks?.keyPairsDispatcher == null) {
      throw new Error("No actor key pairs dispatcher registered.");
    }
    let actorUri: URL;
    try {
      actorUri = this.getActorUri(identifier);
    } catch (error) {
      if (error instanceof RouterError) {
        logger.warn(error.message);
        return [];
      }
      throw error;
    }
    if (portableActor === undefined) {
      portableActor = await this.getPortableActorKeyOwner(identifier);
    }
    // A portable actor's keys are this server's gateway keys for it, so they
    // are identified under its compatible identifier on this server:
    const keyBase = portableActor?.keyBase ?? actorUri;
    const keyPairs = await this.federation.actorCallbacks?.keyPairsDispatcher(
      new ContextImpl({
        ...this,
        invokedFromActorKeyPairsDispatcher: { identifier },
      }),
      identifier,
    );
    if (keyPairs.length < 1) {
      logger.warn("No key pairs found for actor {identifier}.", { identifier });
    }
    let i = 0;
    const result = [];
    for (const keyPair of keyPairs) {
      result.push({
        ...keyPair,
        keyId: new URL(
          // For backwards compatibility, the first key is always the #main-key:
          i == 0 ? `#main-key` : `#key-${i + 1}`,
          keyBase,
        ),
      });
      i++;
    }
    return result;
  }

  protected async getRsaKeyPairFromIdentifier(
    identifier: string,
  ): Promise<(CryptoKeyPairLike & { keyId: URL }) | null> {
    const keyPairs = await this.getKeyPairsFromIdentifier(identifier);
    for (const keyPair of keyPairs) {
      const { privateKey } = keyPair;
      if (
        privateKey.algorithm.name === "RSASSA-PKCS1-v1_5" &&
        (privateKey.algorithm as unknown as { hash: { name: string } }).hash
          .name === "SHA-256"
      ) {
        return keyPair;
      }
    }
    getLogger(["fedify", "federation", "actor"]).warn(
      "No RSA-PKCS#1-v1.5 SHA-256 key found for actor {identifier}.",
      { identifier },
    );
    return null;
  }

  getDocumentLoader(
    identity: { identifier: string } | { username: string },
  ): Promise<DocumentLoader>;
  getDocumentLoader(identity: SenderKeyPair<CryptoKeyLike>): DocumentLoader;
  getDocumentLoader(
    identity:
      | SenderKeyPair<CryptoKeyLike>
      | { identifier: string }
      | { username: string },
  ): DocumentLoader | Promise<DocumentLoader> {
    if ("identifier" in identity || "username" in identity) {
      let identifierPromise: Promise<string | null>;
      if ("username" in identity) {
        const username = identity.username;
        const mapper = this.federation.actorCallbacks?.handleMapper;
        if (mapper == null) {
          identifierPromise = Promise.resolve(username);
        } else {
          const identifier = mapper(this, username);
          identifierPromise =
            identifier instanceof Promise
              ? identifier
              : Promise.resolve(identifier);
        }
      } else {
        identifierPromise = Promise.resolve(identity.identifier);
      }
      return identifierPromise.then(async (identifier) => {
        if (identifier == null) return this.documentLoader;
        const pair = await this.getRsaKeyPairFromIdentifier(identifier);
        return pair == null
          ? this.documentLoader
          : this.federation.authenticatedDocumentLoaderFactory({
              keyId: pair.keyId,
              privateKey: asCryptoKey(pair.privateKey),
            });
      });
    }
    return this.federation.authenticatedDocumentLoaderFactory({
      keyId: identity.keyId,
      privateKey: asCryptoKey(identity.privateKey),
    });
  }

  lookupObject(
    identifier: string | URL,
    options: LookupObjectOptions = {},
  ): Promise<Object | null> {
    return lookupObject(identifier, {
      ...options,
      documentLoader: options.documentLoader ?? this.documentLoader,
      contextLoader: options.contextLoader ?? this.contextLoader,
      userAgent: options.userAgent ?? this.federation.userAgent,
      tracerProvider: options.tracerProvider ?? this.tracerProvider,
      meterProvider: options.meterProvider ?? this.meterProvider,
      verifyPortableObject:
        options.verifyPortableObject ?? this.verifyPortableObject,
      // @ts-ignore: `allowPrivateAddress` is not in the type definition.
      allowPrivateAddress: this.federation.allowPrivateAddress,
    });
  }

  traverseCollection(
    collection: Collection,
    options: TraverseCollectionOptions = {},
  ): AsyncIterable<Object | Link> {
    return traverseCollection(collection, {
      ...options,
      documentLoader: options.documentLoader ?? this.documentLoader,
      contextLoader: options.contextLoader ?? this.contextLoader,
      verifyPortableObject:
        options.verifyPortableObject ?? this.verifyPortableObject,
    });
  }

  lookupNodeInfo(
    url: URL | string,
    options?: GetNodeInfoOptions & { parse?: "strict" | "best-effort" },
  ): Promise<NodeInfo | undefined>;

  lookupNodeInfo(
    url: URL | string,
    options?: GetNodeInfoOptions & { parse: "none" },
  ): Promise<JsonValue | undefined>;

  lookupNodeInfo(
    url: URL | string,
    options: GetNodeInfoOptions = {},
  ): Promise<NodeInfo | JsonValue | undefined> {
    return options.parse === "none"
      ? getNodeInfo(url, {
          parse: "none",
          direct: options.direct,
          timeout: options.timeout,
          signal: options.signal,
          userAgent: options?.userAgent ?? this.federation.userAgent,
        })
      : getNodeInfo(url, {
          parse: options.parse,
          direct: options.direct,
          timeout: options.timeout,
          signal: options.signal,
          userAgent: options?.userAgent ?? this.federation.userAgent,
        });
  }

  lookupWebFinger(
    resource: URL | string,
    options: LookupWebFingerOptions = {},
  ): Promise<ResourceDescriptor | null> {
    return lookupWebFinger(resource, {
      ...options,
      userAgent: options.userAgent ?? this.federation.userAgent,
      tracerProvider: options.tracerProvider ?? this.tracerProvider,
      // Default from the federation's raw field, not the
      // `meterProvider` getter, so omitting `meterProvider` from
      // createFederation() does not implicitly enable the
      // `webfinger.lookup` metric through the global meter provider
      // fallback.  The metric helper is opt-in by design.
      meterProvider: options.meterProvider ?? this.federation._meterProvider,
      allowPrivateAddress: this.federation.allowPrivateAddress,
      // `options` may structurally contain `withDiagnostics: true` even
      // though its declared type does not name that field (e.g., a value
      // typed as `LookupWebFingerOptions & { withDiagnostics: true }`
      // assigned to a variable before being passed in).  Force it to
      // `false` last, after the spread, so this method's return type
      // always matches its declared `ResourceDescriptor | null`.
      withDiagnostics: false,
    });
  }

  async enqueueTask<TData>(
    task: TaskDefinition<TContextData, TData>,
    data: TData,
    options: TaskEnqueueOptions = {},
  ): Promise<void> {
    await this.#enqueueTasks(task, [data], options);
  }

  async enqueueTaskMany<TData>(
    task: TaskDefinition<TContextData, TData>,
    payloads: readonly TData[],
    options: TaskEnqueueOptions = {},
  ): Promise<void> {
    await this.#enqueueTasks(task, payloads, options);
  }

  sendActivity(
    sender:
      | SenderKeyPair<CryptoKeyLike>
      | SenderKeyPair<CryptoKeyLike>[]
      | { identifier: string }
      | { username: string },
    recipients: Recipient | Recipient[] | "followers",
    activity: Activity,
    options: SendActivityOptionsForCollection = {},
  ): Promise<void> {
    const read = readSendActivityOptions(options);
    options = read.options;
    return observeOutboundBroadcast(
      this,
      this.federation.outboundObservers,
      async (observation, provenance) => {
        observation?.setPhase("validation");
        if (read.failure != null) throw read.failure.error;
        const maxAttempts = validateSendAttemptOptions(
          options,
          this.federation.outboxQueue != null,
        );
        observation?.setPhase("signing");
        // Preserve the proof-covered representation before lazy accessors run.
        let activityJsonLd: unknown = undefined;
        let hasProof = activity.proofIds.length > 0;
        if (!hasProof) {
          for await (const _ of activity.getProofs({
            contextLoader: this.contextLoader,
          })) {
            hasProof = true;
            break;
          }
        }
        if (hasProof) {
          activityJsonLd = await activity.toJsonLd({
            contextLoader: this.contextLoader,
          });
          if (!hasTopLevelProof(activityJsonLd)) activityJsonLd = undefined;
        }
        const tracer = this.tracerProvider.getTracer(
          metadata.name,
          metadata.version,
        );
        const parentSpanContext = trace.getSpanContext(context.active());
        const activityType = getTypeId(activity).href;
        observation?.setActivity({ type: activityType });
        return tracer.startActiveSpan(
          this.federation.outboxQueue == null || options.immediate
            ? "activitypub.outbox"
            : "activitypub.fanout",
          {
            kind:
              this.federation.outboxQueue == null || options.immediate
                ? SpanKind.CLIENT
                : SpanKind.PRODUCER,
            attributes: {
              "activitypub.activity.type": activityType,
              "activitypub.activity.to": activity.toIds.map((to) => to.href),
              "activitypub.activity.cc": activity.ccIds.map((cc) => cc.href),
              "activitypub.activity.bto": activity.btoIds.map(
                (bto) => bto.href,
              ),
              "activitypub.activity.bcc": activity.bccIds.map(
                (bcc) => bcc.href,
              ),
            },
          },
          async (span) => {
            observation?.setSpan(span, parentSpanContext);
            try {
              const activityId = activity.id?.href;
              if (activityId != null) {
                span.setAttribute("activitypub.activity.id", activityId);
              }
              observation?.setActivity({
                type: activityType,
                ...(activityId == null ? {} : { id: activityId }),
              });
              await this.sendActivityInternal(
                sender,
                recipients,
                activity,
                { ...options, maxAttempts },
                span,
                observation,
                provenance,
                activityJsonLd,
              );
            } catch (e) {
              span.setStatus({
                code: SpanStatusCode.ERROR,
                message: String(e),
              });
              throw e;
            } finally {
              span.end();
            }
          },
        );
      },
      "send",
      options.dispatchId,
    );
  }

  protected async sendActivityInternal(
    sender:
      | SenderKeyPair<CryptoKeyLike>
      | SenderKeyPair<CryptoKeyLike>[]
      | { identifier: string }
      | { username: string },
    recipients: Recipient | Recipient[] | "followers",
    activity: Activity,
    options: SendActivityOptionsForCollection & {
      /** The validated attempt limit, or `undefined` for no limit. */
      readonly maxAttempts?: number;
    },
    span: Span,
    observation?: OutboundBroadcastObservation<TContextData>,
    provenance: OutboundProvenance = getOutboundProvenance(this),
    activityJsonLd?: unknown,
  ): Promise<boolean> {
    const logger = getLogger(["fedify", "federation", "outbox"]);
    observation?.setPhase("sender-resolution");
    let keys: SenderKeyPair<CryptoKeyLike>[];
    let identifier: string | null = null;
    let actorKeyPairs: ActorKeyPair[] | null = null;
    if ("identifier" in sender || "username" in sender) {
      if ("identifier" in sender) {
        identifier = sender.identifier;
      } else {
        const username = sender.username;
        if (this.federation.actorCallbacks?.handleMapper == null) {
          identifier = username;
        } else {
          const mapped = await this.federation.actorCallbacks.handleMapper(
            this,
            username,
          );
          if (mapped == null) {
            throw new Error(
              `No actor found for the given username ${JSON.stringify(
                username,
              )}.`,
            );
          }
          identifier = mapped;
        }
      }
      span.setAttribute("fedify.actor.identifier", identifier);
      observation?.setPhase("key-resolution");
      if (this.federation.actorCallbacks?.keyPairsDispatcher == null) {
        throw new Error("No actor key pairs dispatcher registered.");
      }
      actorKeyPairs = await this.getActorKeyPairs(identifier);
      if (actorKeyPairs.length < 1) {
        throw new Error(
          `No key pair found for actor ${JSON.stringify(identifier)}.`,
        );
      }
      keys = actorKeyPairs.map((kp) => ({
        keyId: kp.keyId,
        privateKey: kp.privateKey,
      }));
    } else if (Array.isArray(sender)) {
      observation?.setPhase("key-resolution");
      if (sender.length < 1) {
        throw new Error("The sender's key pairs are empty.");
      }
      keys = sender;
    } else {
      keys = [sender];
    }
    if (keys.length < 1) {
      throw new TypeError("The sender's keys must not be empty.");
    }
    observation?.setPhase("key-resolution");
    for (const { privateKey } of keys) {
      validateCryptoKey(privateKey, "private");
    }
    observation?.setPhase("recipient-resolution");
    let expandedRecipients: Recipient[];
    let collectionSync: string | undefined;
    if (Array.isArray(recipients)) {
      expandedRecipients = recipients;
    } else if (recipients === "followers") {
      if (identifier == null) {
        throw new Error(
          'If recipients is "followers", ' +
            "sender must be an actor identifier or username.",
        );
      }
      expandedRecipients = [];
      for await (const recipient of this.getFollowers(identifier)) {
        expandedRecipients.push(recipient);
      }
      if (options.syncCollection) {
        try {
          collectionSync = this.getFollowersUri(identifier).href;
        } catch (error) {
          if (!(error instanceof RouterError)) {
            throw error;
          }
        }
      }
    } else {
      expandedRecipients = [recipients];
    }
    const opts: SendActivityInternalOptions<TContextData> = {
      context: this,
      observation,
      provenance,
      orderingKey: options.orderingKey,
      collectionSync,
      immediate: options.immediate,
      normalizeExistingProofs: options.normalizeExistingProofs,
      maxAttempts: options.maxAttempts,
    };
    span.setAttribute("activitypub.inboxes", expandedRecipients.length);
    observation?.setPhase("transformation");
    if (this.federation.activityTransformers.length > 0) {
      // A transformer can replace the Activity; do not retain its old ID/type.
      observation?.setActivity({});
    }
    for (const activityTransformer of this.federation.activityTransformers) {
      activity = activityTransformer(activity, this);
    }
    let contextMatches = false;
    if (activityJsonLd != null) {
      const capturedJsonLd = activityJsonLd;
      const transformedJsonLd = await activity.toJsonLd({
        format: "compact",
        contextLoader: this.contextLoader,
      });
      const contentChanged =
        getContentFields(transformedJsonLd) !==
        getContentFields(capturedJsonLd);
      contextMatches =
        getContextFields(transformedJsonLd) ===
        getContextFields(capturedJsonLd);
      const proofsChanged =
        getProofFields(transformedJsonLd) !== getProofFields(capturedJsonLd);
      if (contentChanged || (!contextMatches && proofsChanged)) {
        activity = activity.clone(
          {
            proofs: await getUncapturedProofs(
              activity,
              capturedJsonLd,
              this.contextLoader,
            ),
          },
          {
            verifyPortableObject: getDefaultPortableObjectVerifier(activity),
          },
        );
        activityJsonLd = undefined;
      } else if (proofsChanged) {
        activityJsonLd = undefined;
      }
    }
    let transformedActivityId: string | undefined;
    try {
      transformedActivityId = activity?.id?.href;
    } finally {
      if (observation != null) {
        let activityType: string | undefined;
        try {
          activityType = getTypeId(activity)?.href;
        } catch {
          // Observation must not replace an error from reading the Activity.
        }
        observation.setActivity({
          ...(transformedActivityId == null
            ? {}
            : { id: transformedActivityId }),
          ...(activityType == null ? {} : { type: activityType }),
        });
      }
    }
    span?.setAttribute("activitypub.activity.id", transformedActivityId ?? "");
    observation?.setPhase("validation");
    if (activity.actorId == null) {
      logger.error("Activity {activityId} to send does not have an actor.", {
        activity,
        activityId: activity?.id?.href,
      });
      throw new TypeError(
        "The activity to send must have at least one actor property.",
      );
    }
    // Pre-sign with Object Integrity Proofs before fanout so that all
    // recipients receive the same signed activity.  Uses Multikey IDs so that
    // verifiers can look up the correct key type in the actor document.
    //
    // Explicit sender keys carry no Multikey, so they sign with the key ID
    // the caller supplied, which is exactly what the delivery worker would do
    // after reparsing the activity.  Signing here instead keeps a signed
    // child's retained representation intact: the reparsed activity no
    // longer carries one, so a worker-side proof would cover a rebuilt child
    // whose own proof no longer verifies.
    //
    // An activity the caller already signed keeps its own proof when sent
    // with explicit keys: appending another would turn a single-proof
    // document into a proof set, which the map-local compound-proof profile
    // does not accept.  This mirrors the guard `FederationImpl.sendActivity()`
    // applies before signing.  Actor key pairs keep appending outside that
    // profile, as they always have.
    observation?.setPhase("signing");
    if (
      actorKeyPairs != null &&
      activityJsonLd != null &&
      !contextMatches &&
      actorKeyPairs.some(
        (kp) =>
          kp.privateKey.algorithm.name === "Ed25519" &&
          kp.multikey.id != null &&
          !isPortableKeyId(kp.multikey.id),
      )
    ) {
      activity = activity.clone(
        { proofs: [] },
        {
          verifyPortableObject: getDefaultPortableObjectVerifier(activity),
        },
      );
      activityJsonLd = undefined;
    }
    const signed = await signOutgoingActivity(
      activity,
      actorKeyPairs == null
        ? keys.map(({ keyId, privateKey }) => ({
            verificationMethod: keyId,
            privateKey,
          }))
        : actorKeyPairs.flatMap((kp) =>
            kp.multikey.id == null
              ? []
              : [
                  {
                    verificationMethod: kp.multikey.id,
                    privateKey: kp.privateKey,
                  },
                ],
          ),
      {
        contextLoader: this.contextLoader,
        tracerProvider: this.tracerProvider,
        appendToExistingProofs: actorKeyPairs != null,
      },
    );
    activity = signed.activity;
    const { proofCreated } = signed;
    observation?.setPhase("destination-planning");
    const inboxes = extractInboxes({
      recipients: expandedRecipients,
      preferSharedInbox: options.preferSharedInbox,
      excludeBaseUris: options.excludeBaseUris,
    });
    if (observation != null) await observation.planDestinations(inboxes);
    if (globalThis.Object.keys(inboxes).length < 1) {
      logger.debug("No inboxes found for activity {activityId}.", {
        activityId: activity.id?.href,
        activity,
      });
      if (observation != null) await observation.skipped();
      return false;
    }
    logger.debug(
      "Sending activity {activityId} to inboxes:\n{inboxes}",
      () => ({
        inboxes: globalThis.Object.keys(inboxes),
        activityId: activity.id?.href,
        activity,
      }),
    );
    observation?.setPhase("serialization");
    activityJsonLd =
      signed.jsonLd ??
      (!proofCreated && activityJsonLd != null
        ? activityJsonLd
        : await activity.toJsonLd({
            format: "compact",
            contextLoader: this.contextLoader,
          }));
    try {
      await warnCompatibleIdsInJson(
        activityJsonLd,
        this instanceof RequestContextImpl && !this.isInActorDispatcher()
          ? this
          : undefined,
      );
    } catch (error) {
      logger.debug(
        "Could not check the first gateway of activity {activityId}: {error}",
        { activityId: activity.id?.href, error },
      );
    }
    if (
      this.federation.fanoutQueue == null ||
      options.immediate ||
      options.fanout === "skip" ||
      ((options.fanout ?? "auto") === "auto" &&
        globalThis.Object.keys(inboxes).length < FANOUT_THRESHOLD)
    ) {
      await this.federation.sendActivity(keys, inboxes, activity, {
        ...opts,
        activityJsonLd,
        normalizeExistingProofs:
          proofCreated || options.normalizeExistingProofs,
      });
      return true;
    }
    // Reject before anything is enqueued, so the caller learns about it
    // instead of the fanout worker.
    observation?.setPhase("validation");
    assertSupportedCompoundProofShape(activityJsonLd, activity.id?.href);
    observation?.setPhase("key-resolution");
    const keyJwkPairs = await Promise.all(
      keys.map(async ({ keyId, privateKey }) => ({
        keyId: keyId.href,
        privateKey: await exportJwk(privateKey),
      })),
    );
    observation?.setPhase("request-preparation");
    const carrier: Record<string, string> = {};
    propagation.inject(context.active(), carrier);
    const activityId = activity.id?.href;
    const activityType = getTypeId(activity).href;
    observation?.setActivity({
      ...(activityId == null ? {} : { id: activityId }),
      type: activityType,
    });
    const message: FanoutMessage = {
      type: "fanout",
      ...serializeProvenance(provenance),
      id: crypto.randomUUID(),
      baseUrl: this.origin,
      keys: keyJwkPairs,
      inboxes: globalThis.Object.fromEntries(
        globalThis.Object.entries(inboxes).map(
          ([k, { actorIds, sharedInbox, portableInbox, gatewayInboxes }]) => [
            k,
            {
              actorIds: [...actorIds],
              ...observation?.continuation(k),
              sharedInbox,
              ...getPortableMessageFields(portableInbox, gatewayInboxes),
            },
          ],
        ),
      ),
      activity: activityJsonLd,
      activityId,
      activityType,
      collectionSync: opts.collectionSync,
      orderingKey: options.orderingKey,
      normalizeExistingProofs: proofCreated || options.normalizeExistingProofs,
      ...(options.maxAttempts === undefined
        ? {}
        : { maxAttempts: options.maxAttempts }),
      traceContext: carrier,
    };
    if (!this.federation.manuallyStartQueue) {
      this.federation._startQueueAutomatically(this.data);
    }
    if (observation != null) await observation.prepared("fanout");
    await (observation == null
      ? this.federation.fanoutQueue.enqueue(message, {
          orderingKey: options.orderingKey,
        })
      : observation.enqueue(
          globalThis.Object.keys(inboxes).map((inbox) => ({
            inbox,
            queueMessageId: message.id,
          })),
          "fanout",
          () =>
            this.federation.fanoutQueue!.enqueue(message, {
              orderingKey: options.orderingKey,
            }),
        ));
    getFederationMetrics(this.federation.meterProvider).recordQueueTaskEnqueued(
      {
        role: "fanout",
        queue: this.federation.fanoutQueue,
        activityType: message.activityType,
      },
      0,
    );
    recordFanoutRecipients(
      this.federation.meterProvider,
      globalThis.Object.keys(message.inboxes).length,
      message.activityType,
    );
    return true;
  }

  async *getFollowers(identifier: string): AsyncIterable<Recipient> {
    if (this.federation.followersCallbacks == null) {
      throw new Error("No followers collection dispatcher registered.");
    }
    const result = await this.federation.followersCallbacks.dispatcher(
      this,
      identifier,
      null,
    );
    if (result != null) {
      for (const recipient of result.items) yield recipient;
      return;
    }
    if (this.federation.followersCallbacks.firstCursor == null) {
      throw new Error(
        "No first cursor dispatcher registered for followers collection.",
      );
    }
    let cursor = await this.federation.followersCallbacks.firstCursor(
      this,
      identifier,
    );
    if (cursor != null) {
      getLogger(["fedify", "federation", "outbox"]).warn(
        "Since the followers collection dispatcher returned null for no " +
          "cursor (i.e., one-shot dispatcher), the pagination is used to fetch " +
          '"followers".  However, it is recommended to implement the one-shot ' +
          "dispatcher for better performance.",
        { identifier },
      );
    }
    while (cursor != null) {
      const result = await this.federation.followersCallbacks.dispatcher(
        this,
        identifier,
        cursor,
      );
      if (result == null) break;
      for (const recipient of result.items) yield recipient;
      cursor = result.nextCursor ?? null;
    }
  }

  routeActivity(
    recipient: string | null,
    activity: Activity,
    options: RouteActivityOptions = {},
  ): Promise<boolean> {
    const tracerProvider = this.tracerProvider ?? this.tracerProvider;
    const tracer = tracerProvider.getTracer(metadata.name, metadata.version);
    return tracer.startActiveSpan(
      "activitypub.inbox",
      {
        kind:
          this.federation.inboxQueue == null || options.immediate
            ? SpanKind.INTERNAL
            : SpanKind.PRODUCER,
        attributes: {
          "activitypub.activity.type": getTypeId(activity).href,
        },
      },
      async (span) => {
        if (activity.id != null) {
          span.setAttribute("activitypub.activity.id", activity.id.href);
        }
        if (activity.toIds.length > 0) {
          span.setAttribute(
            "activitypub.activity.to",
            activity.toIds.map((to) => to.href),
          );
        }
        if (activity.ccIds.length > 0) {
          span.setAttribute(
            "activitypub.activity.cc",
            activity.ccIds.map((cc) => cc.href),
          );
        }
        if (activity.btoIds.length > 0) {
          span.setAttribute(
            "activitypub.activity.bto",
            activity.btoIds.map((bto) => bto.href),
          );
        }
        if (activity.bccIds.length > 0) {
          span.setAttribute(
            "activitypub.activity.bcc",
            activity.bccIds.map((bcc) => bcc.href),
          );
        }
        try {
          const ok = await this.routeActivityInternal(
            recipient,
            activity,
            options,
            span,
          );
          if (ok) {
            span.setAttribute("activitypub.shared_inbox", recipient == null);
            if (recipient != null) {
              span.setAttribute("fedify.inbox.recipient", recipient);
            }
          } else {
            span.setStatus({ code: SpanStatusCode.ERROR });
          }
          return ok;
        } catch (e) {
          span.setStatus({ code: SpanStatusCode.ERROR, message: String(e) });
          throw e;
        } finally {
          span.end();
        }
      },
    );
  }

  protected async routeActivityInternal(
    recipient: string | null,
    activity: Activity,
    options: RouteActivityOptions | undefined = {},
    span: Span,
  ): Promise<boolean> {
    // Every JSON-LD processing step sees the same remote context responses,
    // which are kept for queue workers, as for activities delivered to inboxes:
    const snapshot = createContextSnapshot(
      options.contextLoader ?? this.contextLoader,
    );
    try {
      return await this.#routeActivityWithSnapshot(
        recipient,
        activity,
        options,
        span,
        snapshot,
      );
    } finally {
      snapshot.release();
    }
  }

  async #routeActivityWithSnapshot(
    recipient: string | null,
    activity: Activity,
    options: RouteActivityOptions,
    span: Span,
    snapshot: ContextSnapshot,
  ): Promise<boolean> {
    const logger = getLogger(["fedify", "federation", "inbox"]);
    const contextLoader = snapshot.loader("standard");
    let json = await activity.toJsonLd({ contextLoader });
    const keyCache = new KvKeyCache(
      this.federation.kv,
      this.federation.kvPrefixes.publicKey,
      {
        documentLoader: this.documentLoader,
        contextLoader: this.contextLoader,
        tracerProvider: this.tracerProvider,
        keyTtl: this.federation.publicKeyTtl,
      },
    );
    let documentSigners: InboxPrincipal[] = [];
    let originAuthenticated: InboxPrincipal[] = [];
    let viewSource: VerifiedActivityViewSource;
    let normalizedActivity: unknown;
    let fetchedView:
      | Awaited<ReturnType<typeof buildVerifiedActivityView>>
      | undefined;
    // A Linked Data Signature is made after the Object Integrity Proofs, so
    // the proofs are verified without it, as for inbox deliveries:
    const document = detachSignature(json);
    const verified = await verifyObjectDetailed(Activity, document, {
      contextLoader,
      documentLoader: options.documentLoader ?? this.documentLoader,
      meterProvider: this.meterProvider,
      tracerProvider: options.tracerProvider ?? this.tracerProvider,
      keyCache,
    });
    if (verified.status !== "verified") {
      logger.debug("Object Integrity Proofs are not verified.", {
        recipient,
        activity: json,
      });
      if (activity.id == null) {
        logger.debug("Activity is missing an ID; unable to fetch.", {
          recipient,
          activity: json,
        });
        return false;
      }
      // The fetched document is taken from the boundary that returns the
      // object, so that the dispatched activity and the kept interpretation
      // are the same:
      let candidate: DereferenceCandidate<Object> | undefined;
      let candidateView:
        | Awaited<ReturnType<typeof buildVerifiedActivityView>>
        | undefined;
      const verifications = new WeakMap<object, unknown>();
      const fetched = await this.lookupObject(activity.id, {
        ...options,
        contextLoader,
        verifyPortableObject: async (document, verifierOptions) => {
          const result = await this.verifyPortableObject(
            document,
            verifierOptions,
          );
          if (document != null && typeof document === "object") {
            verifications.set(document, result);
          }
          return result;
        },
        [lookupObserver]: {
          accept: async (accepted) => {
            // The interpretation is taken with the context documents the
            // candidate was parsed with, while they are still served:
            candidate = accepted;
            candidateView = await buildVerifiedActivityView(
              createContextSnapshot(accepted.contextLoader),
              {
                policy: "standard",
                source:
                  accepted.authenticatedDocument == null
                    ? "activity"
                    : "normalizedActivity",
                document: detachSignature(
                  accepted.authenticatedDocument ?? accepted.document,
                ),
                baseUrl: accepted.baseUrl,
              },
            );
            return true;
          },
        },
      });
      if (fetched == null || candidate == null || candidateView == null) {
        logger.debug(
          "Failed to fetch the remote activity object {activityId}.",
          { recipient, activity: json, activityId: activity.id.href },
        );
        return false;
      } else if (!(fetched instanceof Activity)) {
        logger.debug("Fetched object is not an Activity.", {
          recipient,
          activity: await fetched.toJsonLd({ contextLoader }),
        });
        return false;
      } else if (
        fetched.id == null ||
        !isSameObjectId(fetched.id, activity.id)
      ) {
        logger.debug(
          "Fetched activity object has a different ID; failed to verify.",
          { recipient, activity: await fetched.toJsonLd({ contextLoader }) },
        );
        return false;
      } else if (fetched.actorIds.length < 1) {
        logger.debug(
          "Fetched activity object is missing an actor; unable to verify.",
          { recipient, activity: await fetched.toJsonLd({ contextLoader }) },
        );
        return false;
      }
      // A portable activity and its actors are compared by their DIDs, as
      // FEP-ef61 requires; a compatible identifier's gateway does not count,
      // since the activity's proof is made only by the DID of its own ID:
      const activityOrigin = getAuthenticationOrigin(fetched.id);
      if (
        activityOrigin == null ||
        !fetched.actorIds.every(
          (actor) => getAuthenticationOrigin(actor) === activityOrigin,
        )
      ) {
        logger.debug(
          "Fetched activity object has actors from different origins; " +
            "unable to verify.",
          { recipient, activity: await fetched.toJsonLd({ contextLoader }) },
        );
        return false;
      }
      logger.debug(
        "Successfully fetched the remote activity object {activityId}; " +
          "ignore the original activity and use the fetched one, which is trustworthy.",
      );
      activity = fetched;
      json = candidate.document;
      fetchedView = candidateView;
      normalizedActivity = candidate.authenticatedDocument;
      viewSource = {
        policy: "standard",
        source: normalizedActivity == null ? "activity" : "normalizedActivity",
        document: detachSignature(normalizedActivity ?? candidate.document),
        baseUrl: candidate.baseUrl,
      };
      if (isPortableId(fetched.id)) {
        // A portable activity is authenticated by its proofs, which the
        // portable object policy verified, never by where it was fetched:
        const result = verifications.get(candidate.document as object) as
          | VerifyPortableObjectResult
          | undefined;
        if (result?.verified === true && result.method === "proof") {
          documentSigners = result.keys.flatMap((key) => {
            const signer = getProofSigner(key);
            return signer == null ? [] : [toProofPrincipal(signer)];
          });
        }
      } else {
        originAuthenticated = fetched.actorIds.map((actorId) => ({
          kind: "actor" as const,
          id: actorId,
          mechanism: "origin" as const,
          keyId: null,
        }));
      }
    } else {
      logger.debug("Object Integrity Proofs are verified.", {
        recipient,
        activity: json,
      });
      activity = verified.object;
      documentSigners = verified.signers.map(toProofPrincipal);
      viewSource = {
        policy: "standard",
        source:
          verified.authenticatedDocument == null
            ? "activity"
            : "authenticatedDocument",
        document: verified.authenticatedDocument?.document ?? document,
        baseUrl: null,
      };
    }
    if (activity.actorId == null) {
      logger.debug("Activity is missing an actor; unable to verify.", {
        recipient,
        activity: json,
      });
      return false;
    }
    if (activity.id != null && !actorsHaveSameOrigin(activity)) {
      logger.debug(
        "Activity has actors from different origins; unable to verify.",
        { recipient, activity: json },
      );
      return false;
    }
    const view =
      fetchedView ?? (await buildVerifiedActivityView(snapshot, viewSource));
    const routeResult = await routeActivity({
      context: this,
      json,
      // Programmatic routeActivity() may serialize an Activity that still
      // carries a signature block, but this path only authenticated the input
      // through proof/dereference rules above. Mark queued work explicitly so
      // the worker does not mistake a preserved signature field for verified
      // LDS replay.
      ldSignatureVerified: false,
      normalizedActivity,
      authenticatedDocument:
        verified.status === "verified"
          ? verified.authenticatedDocument
          : undefined,
      independentlyAuthenticated: viewSource.source !== "authenticatedDocument",
      authentication: createAuthenticationEvidence({
        verified: true,
        requestSigners: [],
        documentSigners,
        originAuthenticated,
        expandedActivity: deepFreeze(view.expanded),
        baseUrl: viewSource.baseUrl,
      }),
      verifiedView: view.view,
      replayable: view.replayable,
      activity,
      recipient,
      inboxListeners: this.federation.inboxListeners,
      inboxContextFactory: this.toInboxContext.bind(this),
      inboxErrorHandler: this.federation.inboxErrorHandler,
      kv: this.federation.kv,
      kvPrefixes: this.federation.kvPrefixes,
      queue: this.federation.inboxQueue,
      span,
      meterProvider: this.federation.meterProvider,
      tracerProvider: options.tracerProvider ?? this.tracerProvider,
      idempotencyStrategy: this.federation.idempotencyStrategy,
    });
    return (
      routeResult === "alreadyProcessed" ||
      routeResult === "enqueued" ||
      routeResult === "unsupportedActivity" ||
      routeResult === "success"
    );
  }
}

interface RequestContextOptions<
  TContextData,
> extends ContextOptions<TContextData> {
  request: Request;
  invokedFromActorDispatcher?: { identifier: string };
  invokedFromObjectDispatcher?: {
    cls: ConstructorWithTypeId<Object>;
    values: Record<string, string>;
  };
  portableRequest?: PortableRequest;
}

/** Pending or completed checks made with one pair of document loaders. */
interface SignatureCheck {
  key?: Promise<CryptographicKey | null>;
  owner?: Promise<Actor | null>;
}

class RequestContextImpl<TContextData>
  extends ContextImpl<TContextData>
  implements RequestContext<TContextData>
{
  readonly #invokedFromActorDispatcher?: { identifier: string };
  readonly #invokedFromObjectDispatcher?: {
    cls: ConstructorWithTypeId<Object>;
    values: Record<string, string>;
  };
  readonly request: Request;

  /** Whether a diagnostic actor lookup would re-enter the actor dispatcher. */
  isInActorDispatcher(): boolean {
    return this.#invokedFromActorDispatcher != null;
  }
  // oxlint-disable-next-line typescript/no-explicit-any
  override readonly url: URL = undefined as any;
  // An own property, so that the contexts derived by spreading this one, e.g.,
  // in getActor() and getObject(), keep it:
  readonly portableRequest?: PortableRequest;

  constructor(options: RequestContextOptions<TContextData>) {
    super(options);
    this.#invokedFromActorDispatcher = options.invokedFromActorDispatcher;
    this.#invokedFromObjectDispatcher = options.invokedFromObjectDispatcher;
    this.request = options.request;
    this.url = options.url;
    this.portableRequest = options.portableRequest;
  }

  override clone(data: TContextData): RequestContext<TContextData> {
    return new RequestContextImpl<TContextData>({
      [outboundProvenance]: getOutboundProvenance(this),
      url: this.url,
      federation: this.federation,
      data,
      documentLoader: this.documentLoader,
      contextLoader: this.contextLoader,
      invokedFromActorKeyPairsDispatcher:
        this.invokedFromActorKeyPairsDispatcher,
      invokedFromActorDispatcher: this.#invokedFromActorDispatcher,
      invokedFromObjectDispatcher: this.#invokedFromObjectDispatcher,
      portableRequest: this.portableRequest,
      request: this.request,
    });
  }

  override getPortableActorUri(identifier: string, authority?: string): URL {
    return super.getPortableActorUri(
      identifier,
      authority ?? this.portableRequest?.authority,
    );
  }

  override getPortableObjectUri<TObject extends Object>(
    cls: ConstructorWithTypeId<TObject>,
    values: Record<string, string>,
    authority?: string,
  ): URL {
    return super.getPortableObjectUri(
      cls,
      values,
      authority ?? this.portableRequest?.authority,
    );
  }

  override getPortableInboxUri(identifier: string, authority?: string): URL {
    return super.getPortableInboxUri(
      identifier,
      authority ?? this.portableRequest?.authority,
    );
  }

  override getPortableOutboxUri(identifier: string, authority?: string): URL {
    return super.getPortableOutboxUri(
      identifier,
      authority ?? this.portableRequest?.authority,
    );
  }

  override getPortableFollowingUri(
    identifier: string,
    authority?: string,
  ): URL {
    return super.getPortableFollowingUri(
      identifier,
      authority ?? this.portableRequest?.authority,
    );
  }

  override getPortableFollowersUri(
    identifier: string,
    authority?: string,
  ): URL {
    return super.getPortableFollowersUri(
      identifier,
      authority ?? this.portableRequest?.authority,
    );
  }

  override getPortableLikedUri(identifier: string, authority?: string): URL {
    return super.getPortableLikedUri(
      identifier,
      authority ?? this.portableRequest?.authority,
    );
  }

  override getPortableFeaturedUri(identifier: string, authority?: string): URL {
    return super.getPortableFeaturedUri(
      identifier,
      authority ?? this.portableRequest?.authority,
    );
  }

  override getPortableFeaturedTagsUri(
    identifier: string,
    authority?: string,
  ): URL {
    return super.getPortableFeaturedTagsUri(
      identifier,
      authority ?? this.portableRequest?.authority,
    );
  }

  override getPortableCollectionUri<TParam extends Record<string, string>>(
    name: string | symbol,
    values: TParam,
    authority?: string,
  ): URL {
    return super.getPortableCollectionUri(
      name,
      values,
      authority ?? this.portableRequest?.authority,
    );
  }

  getActor(identifier: string): Promise<Actor | null>;
  getActor(
    identifier: string,
    options: GetActorOptions & { readonly tombstone: "passthrough" },
  ): Promise<Actor | Tombstone | null>;
  getActor(
    identifier: string,
    options: GetActorOptions & { readonly tombstone?: "suppress" | undefined },
  ): Promise<Actor | null>;
  getActor(
    identifier: string,
    options: GetActorOptions,
  ): Promise<Actor | Tombstone | null>;
  async getActor(
    identifier: string,
    options?: GetActorOptions,
  ): Promise<Actor | Tombstone | null> {
    if (
      this.federation.actorCallbacks == null ||
      this.federation.actorCallbacks.dispatcher == null
    ) {
      throw new Error("No actor dispatcher registered.");
    }
    if (this.#invokedFromActorDispatcher != null) {
      getLogger(["fedify", "federation", "actor"]).warn(
        "RequestContext.getActor({getActorIdentifier}) is invoked from " +
          "the actor dispatcher ({actorDispatcherIdentifier}); " +
          "this may cause an infinite loop.",
        {
          getActorIdentifier: identifier,
          actorDispatcherIdentifier:
            this.#invokedFromActorDispatcher.identifier,
        },
      );
    }
    const actor = await this.federation.actorCallbacks.dispatcher(
      new RequestContextImpl({
        ...this,
        invokedFromActorDispatcher: { identifier },
      }),
      identifier,
    );
    if (actor instanceof Tombstone && options?.tombstone !== "passthrough") {
      return null;
    }
    return actor;
  }

  getObject<TObject extends Object>(
    cls: ConstructorWithTypeId<TObject>,
    values: Record<string, string>,
  ): Promise<TObject | null>;
  getObject<TObject extends Object>(
    cls: ConstructorWithTypeId<TObject>,
    values: Record<string, string>,
    options: GetObjectOptions & { readonly tombstone: "passthrough" },
  ): Promise<TObject | Tombstone | null>;
  getObject<TObject extends Object>(
    cls: ConstructorWithTypeId<TObject>,
    values: Record<string, string>,
    options: GetObjectOptions & { readonly tombstone?: "suppress" | undefined },
  ): Promise<TObject | null>;
  getObject<TObject extends Object>(
    cls: ConstructorWithTypeId<TObject>,
    values: Record<string, string>,
    options: GetObjectOptions,
  ): Promise<TObject | Tombstone | null>;
  async getObject<TObject extends Object>(
    cls: ConstructorWithTypeId<TObject>,
    values: Record<string, string>,
    options?: GetObjectOptions,
  ): Promise<TObject | Tombstone | null> {
    const callbacks = this.federation.objectCallbacks[cls.typeId.href];
    if (callbacks == null) {
      throw new Error("No object dispatcher registered.");
    }
    for (const param of callbacks.parameters) {
      if (!(param in values)) {
        throw new TypeError(`Missing parameter: ${param}`);
      }
    }
    if (this.#invokedFromObjectDispatcher != null) {
      getLogger(["fedify", "federation"]).warn(
        "RequestContext.getObject({getObjectClass}, " +
          "{getObjectValues}) is invoked from the object dispatcher " +
          "({actorDispatcherClass}, {actorDispatcherValues}); " +
          "this may cause an infinite loop.",
        {
          getObjectClass: cls.name,
          getObjectValues: values,
          actorDispatcherClass: this.#invokedFromObjectDispatcher.cls.name,
          actorDispatcherValues: this.#invokedFromObjectDispatcher.values,
        },
      );
    }
    const object = await callbacks.dispatcher(
      new RequestContextImpl({
        ...this,
        invokedFromObjectDispatcher: { cls, values },
      }),
      values,
    );
    // A tombstone that is an instance of the requested class, e.g., Object or
    // Tombstone itself, is an object of that class, so it is not suppressed:
    if (
      object instanceof Tombstone &&
      !(object instanceof cls) &&
      options?.tombstone !== "passthrough"
    ) {
      return null;
    }
    return object as TObject | Tombstone | null;
  }

  #signedKey: CryptographicKey | null = null;
  #signedKeyOwner: Actor | null = null;
  #signatureChecks: WeakMap<
    DocumentLoader,
    WeakMap<DocumentLoader, SignatureCheck>
  > = new WeakMap();

  #getSignatureCheck(
    documentLoader: DocumentLoader,
    contextLoader: DocumentLoader,
  ): SignatureCheck {
    let checks = this.#signatureChecks.get(documentLoader);
    if (checks == null) {
      checks = new WeakMap();
      this.#signatureChecks.set(documentLoader, checks);
    }
    let check = checks.get(contextLoader);
    if (check == null) {
      check = {};
      checks.set(contextLoader, check);
    }
    return check;
  }

  async getSignedKey(
    options: GetSignedKeyOptions = {},
  ): Promise<CryptographicKey | null> {
    if (this.#signedKey != null) return this.#signedKey;
    const documentLoader = options.documentLoader ?? this.documentLoader;
    const contextLoader = options.contextLoader ?? this.contextLoader;
    const check = this.#getSignatureCheck(documentLoader, contextLoader);
    if (check.key != null) return check.key;
    // Only the default loader pair shares persistent keys.  Another pair
    // may have a different view of a key, so a cached negative result from
    // the default loaders must not prevent its independent verification.
    const keyCache =
      documentLoader === this.documentLoader &&
      contextLoader === this.contextLoader
        ? new KvKeyCache(
            this.federation.kv,
            this.federation.kvPrefixes.publicKey,
            {
              documentLoader,
              contextLoader,
              tracerProvider: options.tracerProvider ?? this.tracerProvider,
              keyTtl: this.federation.publicKeyTtl,
            },
          )
        : undefined;
    const promise: Promise<CryptographicKey | null> = verifyRequest(
      this.request,
      {
        ...this,
        contextLoader,
        documentLoader,
        timeWindow: this.federation.signatureTimeWindow,
        maxSignatures: this.federation.maxHttpSignatures,
        keyCache,
        meterProvider: this.meterProvider,
        tracerProvider: options.tracerProvider ?? this.tracerProvider,
      },
    )
      .then((key) => {
        if (key != null) this.#signedKey ??= key;
        return key;
      })
      .catch((error) => {
        if (check.key === promise) check.key = undefined;
        throw error;
      });
    check.key = promise;
    return await promise;
  }

  async getSignedKeyOwner(
    options: GetKeyOwnerOptions = {},
  ): Promise<Actor | null> {
    if (this.#signedKeyOwner != null) return this.#signedKeyOwner;
    const normalizedOptions = {
      documentLoader: options.documentLoader ?? this.documentLoader,
      contextLoader: options.contextLoader ?? this.contextLoader,
      tracerProvider: options.tracerProvider ?? this.tracerProvider,
    };
    const check = this.#getSignatureCheck(
      normalizedOptions.documentLoader,
      normalizedOptions.contextLoader,
    );
    if (check.owner != null) return check.owner;
    const promise: Promise<Actor | null> = this.getSignedKey(normalizedOptions)
      .then(async (key) => {
        if (key == null) {
          // Another loader may verify the key later.  Its success must let
          // these loaders check ownership instead of reusing this null.
          if (check.owner === promise) check.owner = undefined;
          return null;
        }
        try {
          const owner = await getKeyOwner(key, normalizedOptions);
          if (owner != null) this.#signedKeyOwner ??= owner;
          return owner;
        } catch (error) {
          if (error instanceof FetchError) {
            getLogger(["fedify", "federation", "actor"]).warn(
              "Failed to fetch the key owner {keyOwner} of {keyId} while " +
                "verifying the request signature; treating the request as " +
                "unauthenticated: {error}",
              { keyId: key.id?.href, keyOwner: error.url.href, error },
            );
            return null;
          }
          throw error;
        }
      })
      .catch((error) => {
        if (check.owner === promise) check.owner = undefined;
        throw error;
      });
    check.owner = promise;
    return await promise;
  }

  async isSignedByAudience(
    object: Object,
    options: IsSignedByAudienceOptions = {},
  ): Promise<boolean> {
    return (
      (await isInAudience(object, null)) ||
      (await isInAudience(
        object,
        await this.getSignedKeyOwner(options),
        options,
      ))
    );
  }
}

type ForwardActivityContext<TContextData> = ContextImpl<TContextData> & {
  readonly activity: unknown;
  readonly activityId?: string;
  readonly activityType: string;
};

function forwardActivity<TContextData>(
  ctx: ForwardActivityContext<TContextData>,
  loggerCategory: "inbox" | "outbox",
  forwarder:
    | SenderKeyPair<CryptoKeyLike>
    | SenderKeyPair<CryptoKeyLike>[]
    | { identifier: string }
    | { username: string },
  recipients: Recipient | Recipient[] | "followers",
  options?: ForwardActivityOptions,
): Promise<boolean> {
  // Read when it is called, as the observers may defer the validation; a
  // failure to read it rejects as a validation failure:
  let attemptOptions: { readonly maxAttempts?: unknown } | undefined;
  let attemptOptionsFailure: { readonly error: unknown } | undefined;
  try {
    attemptOptions =
      options == null
        ? undefined
        : {
            maxAttempts: (options as { readonly maxAttempts?: unknown })
              .maxAttempts,
          };
  } catch (error) {
    attemptOptionsFailure = { error };
  }
  return observeOutboundBroadcast(
    ctx,
    ctx.federation.outboundObservers,
    (observation, provenance) => {
      // A synchronous throw still rejects, as the caller awaits this inside
      // an async function:
      observation?.setPhase("validation");
      if (attemptOptionsFailure != null) throw attemptOptionsFailure.error;
      validateForwardAttemptOptions(attemptOptions);
      observation?.setActivity({
        ...(ctx.activityId == null ? {} : { id: ctx.activityId }),
        type: ctx.activityType,
      });
      const tracer = ctx.tracerProvider.getTracer(
        metadata.name,
        metadata.version,
      );
      const parentSpanContext = trace.getSpanContext(context.active());
      return tracer.startActiveSpan(
        ctx.federation.outboxQueue == null || options?.immediate
          ? `activitypub.${loggerCategory}`
          : "activitypub.fanout",
        {
          kind:
            ctx.federation.outboxQueue == null || options?.immediate
              ? SpanKind.CLIENT
              : SpanKind.PRODUCER,
          attributes: { "activitypub.activity.type": ctx.activityType },
        },
        async (span) => {
          observation?.setSpan(span, parentSpanContext);
          try {
            if (ctx.activityId != null) {
              span.setAttribute("activitypub.activity.id", ctx.activityId);
            }
            return await forwardActivityInternal(
              ctx,
              loggerCategory,
              forwarder,
              recipients,
              options,
              observation,
              provenance,
            );
          } catch (e) {
            span.setStatus({ code: SpanStatusCode.ERROR, message: String(e) });
            throw e;
          } finally {
            span.end();
          }
        },
      );
    },
    "forward",
    options?.dispatchId,
  );
}

async function forwardActivityInternal<TContextData>(
  ctx: ForwardActivityContext<TContextData>,
  loggerCategory: "inbox" | "outbox",
  forwarder:
    | SenderKeyPair<CryptoKeyLike>
    | SenderKeyPair<CryptoKeyLike>[]
    | { identifier: string }
    | { username: string },
  recipients: Recipient | Recipient[] | "followers",
  options?: ForwardActivityOptions,
  observation?: OutboundBroadcastObservation<TContextData>,
  provenance: OutboundProvenance = getOutboundProvenance(ctx),
): Promise<boolean> {
  const logger = getLogger(["fedify", "federation", loggerCategory]);
  observation?.setPhase("sender-resolution");
  let keys: SenderKeyPair<CryptoKeyLike>[];
  let identifier: string | null = null;
  if ("identifier" in forwarder || "username" in forwarder) {
    if ("identifier" in forwarder) {
      identifier = forwarder.identifier;
    } else {
      const username = forwarder.username;
      if (ctx.federation.actorCallbacks?.handleMapper == null) {
        identifier = username;
      } else {
        const mapped = await ctx.federation.actorCallbacks.handleMapper(
          ctx,
          username,
        );
        if (mapped == null) {
          throw new Error(
            `No actor found for the given username ${JSON.stringify(
              username,
            )}.`,
          );
        }
        identifier = mapped;
      }
    }
    observation?.setPhase("key-resolution");
    const actorKeyPairs = await ctx.getActorKeyPairs(identifier);
    if (actorKeyPairs.length < 1) {
      throw new Error(
        `No key pair found for actor ${JSON.stringify(identifier)}.`,
      );
    }
    keys = actorKeyPairs.map((kp) => ({
      keyId: kp.keyId,
      privateKey: kp.privateKey,
    }));
  } else if (Array.isArray(forwarder)) {
    observation?.setPhase("key-resolution");
    if (forwarder.length < 1) {
      throw new Error("The forwarder's key pairs are empty.");
    }
    keys = forwarder;
  } else {
    keys = [forwarder];
  }
  observation?.setPhase("validation");
  if (!hasSignatureLike(ctx.activity)) {
    const hasProof = hasProofLike(ctx.activity);
    if (!hasProof) {
      if (options?.skipIfUnsigned) {
        if (observation != null) await observation.skipped("unsigned");
        return false;
      }
      logger.warn(
        "The activity {activityId} is not signed; even if it is " +
          "forwarded to other servers as is, it may not be accepted by " +
          "them due to the lack of a signature/proof.",
        {
          activityId: ctx.activityId,
          activityType: ctx.activityType,
          identifier: identifier ?? undefined,
        },
      );
    }
  }
  observation?.setPhase("recipient-resolution");
  if (recipients === "followers") {
    if (identifier == null) {
      throw new Error(
        'If recipients is "followers", ' +
          "forwarder must be an actor identifier or username.",
      );
    }
    const followers: Recipient[] = [];
    for await (const recipient of ctx.getFollowers(identifier)) {
      followers.push(recipient);
    }
    recipients = followers;
  }
  observation?.setPhase("destination-planning");
  const inboxes = extractInboxes({
    recipients: Array.isArray(recipients) ? recipients : [recipients],
    preferSharedInbox: options?.preferSharedInbox,
    excludeBaseUris: options?.excludeBaseUris,
  });
  if (observation != null) await observation.planDestinations(inboxes);
  if (globalThis.Object.keys(inboxes).length < 1) {
    logger.debug("No inboxes found for activity {activityId}.", {
      activityId: ctx.activityId,
      activityType: ctx.activityType,
      identifier: identifier ?? undefined,
    });
    if (observation != null) await observation.skipped();
    return false;
  }
  logger.debug(
    "Forwarding activity {activityId} to inboxes:\n{inboxes}",
    () => ({
      inboxes: globalThis.Object.keys(inboxes),
      activityId: ctx.activityId,
      activity: ctx.activity,
    }),
  );
  if (options?.immediate || ctx.federation.outboxQueue == null) {
    if (options?.immediate) {
      logger.debug(
        "Forwarding activity immediately without queue since immediate " +
          "option is set.",
      );
    } else {
      logger.debug(
        "Forwarding activity immediately without queue since queue is not " +
          "set.",
      );
    }
    observation?.setPhase("request-preparation");
    const promises: Promise<void>[] = [];
    try {
      for (const inbox in inboxes) {
        const delivery = observation?.delivery(inbox);
        let sending: Promise<void>;
        try {
          sending = sendActivityToInbox(inbox, inboxes[inbox].gatewayInboxes, {
            observation: delivery,
            allowPrivateAddress: ctx.federation.allowPrivateAddress,
            keys,
            activity: ctx.activity,
            activityId: ctx.activityId,
            activityType: ctx.activityType,
            sharedInbox: inboxes[inbox].sharedInbox,
            meterProvider: ctx.meterProvider,
            tracerProvider: ctx.tracerProvider,
            specDeterminer: new KvSpecDeterminer(
              ctx.federation.kv,
              ctx.federation.kvPrefixes.httpMessageSignaturesSpec,
              ctx.federation.firstKnock,
              { specTtl: ctx.federation.httpMessageSignaturesSpecTtl },
            ),
          });
        } catch (error) {
          if (delivery != null) await delivery.failed(error);
          throw error;
        }
        sending.catch(() => {});
        promises.push(sending);
        if (delivery != null) await delivery.handoff({ type: "direct" });
      }
      if (observation != null) await observation.prepared("delivery");
      await Promise.all(promises);
    } finally {
      await Promise.allSettled(promises);
    }
    return true;
  }
  logger.debug("Enqueuing activity {activityId} to forward later.", {
    activityId: ctx.activityId,
    activity: ctx.activity,
  });
  observation?.setPhase("request-preparation");
  if (!ctx.federation.manuallyStartQueue) {
    ctx.federation._startQueueAutomatically(ctx.data);
  }
  observation?.setPhase("key-resolution");
  const keyJwkPairs: SenderKeyJwkPair[] = [];
  for (const { keyId, privateKey } of keys) {
    const privateKeyJwk = await exportJwk(privateKey);
    keyJwkPairs.push({ keyId: keyId.href, privateKey: privateKeyJwk });
  }
  observation?.setPhase("request-preparation");
  const carrier: Record<string, string> = {};
  propagation.inject(context.active(), carrier);
  const orderingKey = options?.orderingKey;
  const started = new Date().toISOString();
  const messages: { message: OutboxMessage; orderingKey?: string }[] = [];
  for (const inbox in inboxes) {
    try {
      const { portableInbox, gatewayInboxes } = inboxes[inbox];
      const message: OutboxMessage = {
        type: "outbox",
        ...serializeProvenance(provenance),
        id: crypto.randomUUID(),
        baseUrl: ctx.origin,
        keys: keyJwkPairs,
        activity: ctx.activity,
        activityId: ctx.activityId,
        activityType: ctx.activityType,
        inbox,
        ...observation?.continuation(inbox),
        sharedInbox: inboxes[inbox].sharedInbox,
        actorIds: [...inboxes[inbox].actorIds],
        started,
        attempt: 0,
        headers: {},
        orderingKey:
          orderingKey == null
            ? undefined
            : `${orderingKey}\n${getOrderingDestination(inbox, portableInbox)}`,
        ...getPortableMessageFields(portableInbox, gatewayInboxes),
        traceContext: carrier,
      };
      messages.push({
        message,
        orderingKey: message.orderingKey,
      });
    } catch (error) {
      if (observation != null) await observation.delivery(inbox)?.failed(error);
      throw error;
    }
  }
  if (observation != null) await observation.prepared("delivery");
  const { outboxQueue } = ctx.federation;
  if (outboxQueue.enqueueMany == null || orderingKey != null) {
    const promises: PromiseSettledResult<void>[] = await Promise.allSettled(
      messages.map(async (m) => {
        await (observation == null
          ? outboxQueue.enqueue(m.message, { orderingKey: m.orderingKey })
          : observation.enqueue(
              [{ inbox: m.message.inbox, queueMessageId: m.message.id }],
              "outbox",
              () =>
                outboxQueue.enqueue(m.message, { orderingKey: m.orderingKey }),
            ));
        recordOutboxEnqueue(
          ctx.federation.meterProvider,
          outboxQueue,
          m.message,
        );
      }),
    );
    const errors: unknown[] = promises.flatMap((r) =>
      r.status === "rejected" ? [(r as PromiseRejectedResult).reason] : [],
    );
    if (errors.length > 0) {
      logger.error(
        "Failed to enqueue activity {activityId} to forward later:\n{errors}",
        { activityId: ctx.activityId, errors },
      );
      if (errors.length > 1) {
        throw new AggregateError(
          errors,
          `Failed to enqueue activity ${ctx.activityId} to forward later.`,
        );
      }
      throw errors[0];
    }
  } else {
    try {
      await (observation == null
        ? outboxQueue.enqueueMany(messages.map((m) => m.message))
        : observation.enqueue(
            messages.map(({ message }) => ({
              inbox: message.inbox,
              queueMessageId: message.id,
            })),
            "outbox",
            () => outboxQueue.enqueueMany!(messages.map((m) => m.message)),
          ));
    } catch (error) {
      logger.error(
        "Failed to enqueue activity {activityId} to forward later:\n{error}",
        { activityId: ctx.activityId, error },
      );
      throw error;
    }
    for (const m of messages) {
      recordOutboxEnqueue(ctx.federation.meterProvider, outboxQueue, m.message);
    }
  }
  return true;
}

export class InboxContextImpl<TContextData>
  extends ContextImpl<TContextData>
  implements InboxContext<TContextData>
{
  readonly recipient: string | null;
  /**
   * The original received activity payload.
   *
   * Fedify may normalize a Linked Data Signature payload internally for safe
   * parsing, but forwarding must keep the sender's payload unchanged so
   * third-party signatures/proofs remain intact.
   * @internal
   */
  readonly activity: unknown;
  readonly activityId?: string;
  readonly activityType: string;
  readonly authentication: InboxAuthenticationEvidence;

  constructor(
    recipient: string | null,
    activity: unknown,
    activityId: string | undefined,
    activityType: string,
    options: ContextOptions<TContextData>,
    authentication?: InboxAuthenticationEvidence,
  ) {
    super(options);
    this.recipient = recipient;
    this.activity = activity;
    this.activityId = activityId;
    this.activityType = activityType;
    this.authentication = authentication ?? getEmptyAuthenticationEvidence();
  }

  override clone(data: TContextData): InboxContext<TContextData> {
    return new InboxContextImpl<TContextData>(
      this.recipient,
      this.activity,
      this.activityId,
      this.activityType,
      {
        [outboundProvenance]: getOutboundProvenance(this),
        url: this.url,
        federation: this.federation,
        data,
        documentLoader: this.documentLoader,
        contextLoader: this.contextLoader,
        invokedFromActorKeyPairsDispatcher:
          this.invokedFromActorKeyPairsDispatcher,
      },
      this.authentication,
    );
  }

  forwardActivity(
    forwarder:
      | SenderKeyPair<CryptoKeyLike>
      | SenderKeyPair<CryptoKeyLike>[]
      | { identifier: string }
      | { username: string },
    recipients: Recipient | Recipient[],
    options?: ForwardActivityOptions,
  ): Promise<void>;
  forwardActivity(
    forwarder: { identifier: string } | { username: string },
    recipients: "followers",
    options?: ForwardActivityOptions,
  ): Promise<void>;
  forwardActivity(
    forwarder:
      | SenderKeyPair<CryptoKeyLike>
      | SenderKeyPair<CryptoKeyLike>[]
      | { identifier: string }
      | { username: string },
    recipients: Recipient | Recipient[] | "followers",
    options?: ForwardActivityOptions,
  ): Promise<void> {
    return forwardActivity(this, "inbox", forwarder, recipients, options).then(
      () => undefined,
    );
  }
}

export class OutboxContextImpl<TContextData>
  extends ContextImpl<TContextData>
  implements OutboxContext<TContextData>
{
  readonly #deliveryState: { delivered: boolean };
  readonly identifier: string;
  readonly activity: unknown;
  readonly activityId?: string;
  readonly activityType: string;

  constructor(
    identifier: string,
    activity: unknown,
    activityId: string | undefined,
    activityType: string,
    options: ContextOptions<TContextData>,
    deliveryState: { delivered: boolean } = { delivered: false },
  ) {
    super(options);
    this.#deliveryState = deliveryState;
    this.identifier = identifier;
    this.activity = activity;
    this.activityId = activityId;
    this.activityType = activityType;
  }

  hasDeliveredActivity(): boolean {
    return this.#deliveryState.delivered;
  }

  override sendActivity(
    sender:
      | SenderKeyPair<CryptoKeyLike>
      | SenderKeyPair<CryptoKeyLike>[]
      | { identifier: string }
      | { username: string },
    recipients: Recipient | Recipient[] | "followers",
    activity: Activity,
    options: SendActivityOptionsForCollection = {},
  ): Promise<void> {
    const read = readSendActivityOptions(options);
    options = read.options;
    return observeOutboundBroadcast(
      this,
      this.federation.outboundObservers,
      (observation, provenance) => {
        // A synchronous throw still rejects, as the caller awaits this inside
        // an async function:
        observation?.setPhase("validation");
        if (read.failure != null) throw read.failure.error;
        const maxAttempts = validateSendAttemptOptions(
          options,
          this.federation.outboxQueue != null,
        );
        const tracer = this.tracerProvider.getTracer(
          metadata.name,
          metadata.version,
        );
        const parentSpanContext = trace.getSpanContext(context.active());
        const activityType = getTypeId(activity).href;
        observation?.setActivity({ type: activityType });
        return tracer.startActiveSpan(
          this.federation.outboxQueue == null || options.immediate
            ? "activitypub.outbox"
            : "activitypub.fanout",
          {
            kind:
              this.federation.outboxQueue == null || options.immediate
                ? SpanKind.CLIENT
                : SpanKind.PRODUCER,
            attributes: {
              "activitypub.activity.type": activityType,
              "activitypub.activity.to": activity.toIds.map((to) => to.href),
              "activitypub.activity.cc": activity.ccIds.map((cc) => cc.href),
              "activitypub.activity.bto": activity.btoIds.map(
                (bto) => bto.href,
              ),
              "activitypub.activity.bcc": activity.bccIds.map(
                (bcc) => bcc.href,
              ),
            },
          },
          async (span) => {
            observation?.setSpan(span, parentSpanContext);
            try {
              const activityId = activity.id?.href;
              if (activityId != null) {
                span.setAttribute("activitypub.activity.id", activityId);
              }
              observation?.setActivity({
                type: activityType,
                ...(activityId == null ? {} : { id: activityId }),
              });
              const delivered = await this.sendActivityInternal(
                sender,
                recipients,
                activity,
                { ...options, maxAttempts },
                span,
                observation,
                provenance,
              );
              if (delivered) this.#deliveryState.delivered = true;
            } catch (e) {
              span.setStatus({
                code: SpanStatusCode.ERROR,
                message: String(e),
              });
              throw e;
            } finally {
              span.end();
            }
          },
        );
      },
      "send",
      options.dispatchId,
    );
  }

  forwardActivity(
    forwarder:
      | SenderKeyPair<CryptoKeyLike>
      | SenderKeyPair<CryptoKeyLike>[]
      | { identifier: string }
      | { username: string },
    recipients: Recipient | Recipient[],
    options?: ForwardActivityOptions,
  ): Promise<void>;
  forwardActivity(
    forwarder: { identifier: string } | { username: string },
    recipients: "followers",
    options?: ForwardActivityOptions,
  ): Promise<void>;
  forwardActivity(
    forwarder:
      | SenderKeyPair<CryptoKeyLike>
      | SenderKeyPair<CryptoKeyLike>[]
      | { identifier: string }
      | { username: string },
    recipients: Recipient | Recipient[] | "followers",
    options?: ForwardActivityOptions,
  ): Promise<void> {
    return forwardActivity(this, "outbox", forwarder, recipients, options).then(
      (delivered) => {
        if (delivered) this.#deliveryState.delivered = true;
      },
    );
  }

  override clone(data: TContextData): OutboxContext<TContextData> {
    return new OutboxContextImpl<TContextData>(
      this.identifier,
      this.activity,
      this.activityId,
      this.activityType,
      {
        [outboundProvenance]: getOutboundProvenance(this),
        url: this.url,
        federation: this.federation,
        data,
        documentLoader: this.documentLoader,
        contextLoader: this.contextLoader,
        invokedFromActorKeyPairsDispatcher:
          this.invokedFromActorKeyPairsDispatcher,
      },
      this.#deliveryState,
    );
  }
}

interface SendActivityInternalOptions<TContextData> {
  readonly worker?: OutboundWorkerObservation<TContextData>;
  readonly provenance?: OutboundProvenance;
  readonly observation?: OutboundBroadcastObservation<TContextData>;
  readonly immediate?: boolean;
  /**
   * The validated `maxAttempts` of a send that limits its automatic retries,
   * written into every queued outbox message as its attempt budget.  It
   * requires an outbox queue and must not be combined with `immediate`.
   */
  readonly maxAttempts?: number;
  readonly collectionSync?: string;
  readonly orderingKey?: string;
  readonly normalizeExistingProofs?: boolean;
  /**
   * The compact JSON-LD document the activity was already serialized into,
   * when the caller has one.  Reusing it keeps a document that embeds a
   * secured child intact: reparsing an activity and serializing it again
   * rebuilds the child under the parent's context and invalidates both its
   * own proof and the outer proof that covered it.
   */
  readonly activityJsonLd?: unknown;
  readonly context: Context<TContextData>;
}

/**
 * Options for {@link KvSpecDeterminer}.
 * @since 2.4.0
 */
export interface KvSpecDeterminerOptions {
  /**
   * The TTL for remembered specs.  `90` days by default.
   *
   * Entries written by Fedify versions older than 2.4.0 have no TTL and
   * are left untouched by this option; see the *Clearing legacy cache
   * entries* section of the key–value store guide if you want to expire
   * them proactively.
   * @default `Temporal.Duration.from({ days: 90 })`
   */
  specTtl?: Temporal.Duration;
}

export class KvSpecDeterminer implements HttpMessageSignaturesSpecDeterminer {
  kv: KvStore;
  prefix: KvKey;
  defaultSpec: HttpMessageSignaturesSpec;
  specTtl: Temporal.Duration;

  constructor(
    kv: KvStore,
    prefix: KvKey,
    defaultSpec: HttpMessageSignaturesSpec = "rfc9421",
    options: KvSpecDeterminerOptions = {},
  ) {
    this.kv = kv;
    this.prefix = prefix;
    this.defaultSpec = defaultSpec;
    this.specTtl = options.specTtl ?? Temporal.Duration.from({ days: 90 });
  }

  async determineSpec(origin: string): Promise<HttpMessageSignaturesSpec> {
    return (
      (await this.kv.get<HttpMessageSignaturesSpec>([
        ...this.prefix,
        origin,
      ])) ?? this.defaultSpec
    );
  }

  async rememberSpec(
    origin: string,
    spec: HttpMessageSignaturesSpec,
  ): Promise<void> {
    await this.kv.set([...this.prefix, origin], spec, { ttl: this.specTtl });
  }
}

function notFound(_request: Request): Response {
  return new Response("Not Found", { status: 404 });
}

function hasTopLevelProof(value: unknown): boolean {
  return (
    typeof value === "object" &&
    value != null &&
    !Array.isArray(value) &&
    globalThis.Object.prototype.hasOwnProperty.call(value, "proof")
  );
}

function getContentFields(value: unknown): string {
  if (typeof value !== "object" || value == null || Array.isArray(value)) {
    return JSON.stringify(sortJsonKeys(value));
  }
  const record = { ...(value as Record<string, unknown>) };
  delete record["@context"];
  delete record.proof;
  delete record.signature;
  return JSON.stringify(sortJsonKeys(record));
}

function getContextFields(value: unknown): string {
  if (typeof value !== "object" || value == null || Array.isArray(value)) {
    return JSON.stringify(sortJsonKeys(value));
  }
  const context = (value as Record<string, unknown>)["@context"];
  return JSON.stringify(sortJsonKeys(context ?? null));
}

function getProofEntries(value: unknown): unknown[] {
  if (typeof value !== "object" || value == null || Array.isArray(value)) {
    return [];
  }
  const proof = (value as Record<string, unknown>).proof;
  if (proof == null) return [];
  return Array.isArray(proof) ? proof : [proof];
}

function normalizeProofEntry(proof: unknown): unknown {
  const stripped = stripContexts(proof);
  if (
    typeof stripped !== "object" ||
    stripped == null ||
    Array.isArray(stripped)
  ) {
    return stripped;
  }
  const record = { ...(stripped as Record<string, unknown>) };
  if (typeof record.created === "string") {
    try {
      record.created = Temporal.Instant.from(record.created).toString();
    } catch {
      // Keep unrecognized timestamps as they are.
    }
  }
  return record;
}

function getProofEntryFields(proof: unknown): string {
  return JSON.stringify(sortJsonKeys(normalizeProofEntry(proof)));
}

function getProofFields(value: unknown): string {
  return JSON.stringify(getProofEntries(value).map(getProofEntryFields).sort());
}

async function getUncapturedProofs(
  activity: Activity,
  capturedJsonLd: unknown,
  contextLoader: DocumentLoader,
): Promise<DataIntegrityProof[]> {
  const capturedProofs = new Set(
    getProofEntries(capturedJsonLd).map(getProofEntryFields),
  );
  const retainedProofs: DataIntegrityProof[] = [];
  for await (const proof of activity.getProofs({ contextLoader })) {
    const proofJsonLd = await proof.toJsonLd({
      format: "compact",
      contextLoader,
    });
    if (!capturedProofs.has(getProofEntryFields(proofJsonLd))) {
      retainedProofs.push(proof);
    }
  }
  return retainedProofs;
}

function stripContexts(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripContexts);
  if (typeof value !== "object" || value == null) return value;
  const record = { ...(value as Record<string, unknown>) };
  delete record["@context"];
  delete record.signature;
  for (const key of globalThis.Object.keys(record)) {
    record[key] = stripContexts(record[key]);
  }
  return record;
}

function sortJsonKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortJsonKeys);
  if (typeof value !== "object" || value == null) return value;
  return globalThis.Object.fromEntries(
    globalThis.Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, item]) => [key, sortJsonKeys(item)]),
  );
}

function notAcceptable(_request: Request): Response {
  return new Response("Not Acceptable", {
    status: 406,
    headers: {
      Vary: "Accept, Signature",
    },
  });
}

function unauthorized(_request: Request): Response {
  return new Response("Unauthorized", {
    status: 401,
    headers: {
      Vary: "Accept, Signature",
    },
  });
}

/**
 * Generates or extracts a unique identifier for a request.
 *
 * This function first attempts to extract an existing request ID from standard
 * tracing headers. If none exists, it generates a new one. The ID format is:
 *
 *  -  If from headers, uses the existing ID.
 *  -  If generated, uses format `req_` followed by a base36 timestamp and
 *     6 random chars.
 *
 * @param request The incoming HTTP request.
 * @returns A string identifier unique to this request.
 */
function getRequestId(request: Request): string {
  // First try to get existing trace ID from standard headers:
  const traceId =
    request.headers.get("X-Request-Id") ||
    request.headers.get("X-Correlation-Id") ||
    request.headers.get("Traceparent")?.split("-")[1];
  if (traceId != null) return traceId;
  // Generate new ID if none exists:
  // - Use timestamp for rough chronological ordering
  // - Add random suffix for uniqueness within same millisecond
  // - Prefix to distinguish from potential existing IDs
  const timestamp = Date.now().toString(36);
  const random = Math.random().toString(36).slice(2, 8);
  return `req_${timestamp}${random}`;
}
