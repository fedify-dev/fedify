import {
  observeAttempt,
  observeCheck,
  triedKey,
  verificationObservation,
  type VerificationObservationOptions,
} from "./verification.ts";
import { CryptographicKey } from "@fedify/vocab";
import {
  type CryptoKeyLike,
  type DocumentLoader,
  FetchError,
} from "@fedify/vocab-runtime";
import {
  asCryptoKey,
  type PublicFetchSession,
} from "@fedify/vocab-runtime/internal";
import { getLogger } from "@logtape/logtape";
import {
  type MeterProvider,
  type Span,
  SpanStatusCode,
  trace,
  type TracerProvider,
} from "@opentelemetry/api";
import {
  ATTR_HTTP_REQUEST_HEADER,
  ATTR_HTTP_REQUEST_METHOD,
  ATTR_URL_FULL,
} from "@opentelemetry/semantic-conventions";
import { decodeBase64, encodeBase64 } from "byte-encodings/base64";
import { encodeHex } from "byte-encodings/hex";
import {
  decodeDict,
  type Dictionary,
  encodeDict,
  encodeItem,
  Item,
} from "structured-field-values";
import metadata from "../../deno.json" with { type: "json" };
import {
  getDurationMs,
  getFederationMetrics,
  type HttpSignatureMetricAlgorithm,
  type HttpSignatureMetricFailureReason,
  measureSignatureKeyFetch,
  type SignatureVerificationResult,
} from "../federation/metrics.ts";
import {
  type AcceptSignatureComponent,
  fulfillAcceptSignature,
  hasRequiredRfc9421Coverage,
  parseAcceptSignature,
  validateAcceptSignature,
} from "./accept.ts";
import {
  bypassKeyCacheReads,
  fetchKeyDetailed,
  type FetchKeyDetailedResult,
  type FetchKeyErrorResult,
  isSignedWithKey,
  type KeyCache,
  type PortableKeyResolvers,
  validateCryptoKey,
} from "./key.ts";
import { promoteKeyOwnerEvidence } from "./key-owner-evidence.ts";
import {
  type PortableGatewayKeyOptions,
  resolvePortableActorKey,
  verifyPortableGatewayKeyDocument,
} from "./portable-key.ts";
import { parseKeyIdString } from "./portable-key-id.ts";
import {
  checkKeyAlgorithm,
  getProofVerificationCacheVariant,
  getVerificationPolicy,
  isVerificationDisabled,
  type MultipleSigningPolicy,
  type SignaturePolicy,
  type SignaturePolicyViolation,
} from "./policy.ts";

const DEFAULT_MAX_REDIRECTION = 20;
const DOUBLE_KNOCK_TRANSPORT_RETRY_DELAY_MS = 100;

/**
 * The standard to use for signing and verifying HTTP signatures.
 * @since 1.6.0
 */
export type HttpMessageSignaturesSpec =
  /**
   * The Signing HTTP Messages (draft-cavage-http-signatures-12) specification,
   * which is widely adopted and used in the fediverse (as of May 2025).
   */
  | "draft-cavage-http-signatures-12"
  /**
   * The HTTP Message Signatures (RFC 9421) specification, which is the
   * finalized standard but not widely adopted yet (as of May 2025).
   */
  | "rfc9421";

/**
 * Options for {@link signRequest}.
 * @since 1.3.0
 */
export interface SignRequestOptions {
  /**
   * The HTTP message signatures specification to use for signing.
   * @default `"draft-cavage-http-signatures-12"`
   * @since 1.6.0
   */
  spec?: HttpMessageSignaturesSpec;

  /**
   * The current time.  If not specified, the current time is used.  This is
   * useful for testing.
   * @since 1.6.0
   */
  currentTime?: Temporal.Instant;

  /**
   * The request body as ArrayBuffer. If provided, avoids cloning the request body.
   * @since 1.7.7
   */
  body?: ArrayBuffer | null;

  /**
   * The OpenTelemetry tracer provider.  If omitted, the global tracer provider
   * is used.
   */
  tracerProvider?: TracerProvider;

  /**
   * Options specific to the RFC 9421 signing path.  These options are
   * ignored when `spec` is `"draft-cavage-http-signatures-12"`.
   * @since 2.1.0
   */
  rfc9421?: Rfc9421SignRequestOptions;
}

/**
 * Options for customizing the RFC 9421 signature label, covered components,
 * and metadata parameters.  These are typically derived from an
 * `Accept-Signature` challenge.
 * @since 2.1.0
 */
export interface Rfc9421SignRequestOptions {
  /**
   * The label for the signature in `Signature-Input` and `Signature` headers.
   * @default `"sig1"`
   */
  label?: string;

  /**
   * The covered component identifiers.  When omitted, the default set
   * `["@method", "@target-uri", "@authority", "host", "date"]`
   * (plus `"content-digest"` when a body is present) is used.
   */
  components?: AcceptSignatureComponent[];

  /**
   * A nonce value to include in the signature parameters.
   */
  nonce?: string;

  /**
   * A tag value to include in the signature parameters.
   */
  tag?: string;

  /**
   * If `true`, an expiration timestamp is generated and included in the
   * signature parameters.  The expiration time defaults to one hour after
   * the signature creation time.
   */
  expires?: true;
}

/**
 * Signs a request using the given private key.
 * @param request The request to sign.
 * @param privateKey The private key to use for signing.  An RSASSA-PKCS1-v1_5
 *                   key can sign with either specification, while an Ed25519
 *                   key can sign only with RFC 9421 (since Fedify 2.5.0).
 * @param keyId The key ID to use for the signature.  It will be used by the
 *              verifier.
 * @returns The signed request.
 * @throws {TypeError} If the private key is invalid or unsupported by
 *                     the specification.
 */
export async function signRequest(
  request: Request,
  privateKey: CryptoKeyLike,
  keyId: URL,
  options: SignRequestOptions = {},
): Promise<Request> {
  validateCryptoKey(privateKey, "private");
  const signingKey = asCryptoKey(privateKey);
  const tracerProvider = options.tracerProvider ?? trace.getTracerProvider();
  const tracer = tracerProvider.getTracer(metadata.name, metadata.version);
  return await tracer.startActiveSpan("http_signatures.sign", async (span) => {
    try {
      // Choose implementation based on spec option
      const spec = options.spec ?? "draft-cavage-http-signatures-12";
      let signed: Request;

      if (spec === "rfc9421") {
        // Pass through test options if provided
        signed = await signRequestRfc9421(
          request,
          signingKey,
          keyId,
          span,
          options.currentTime,
          options.body,
          options.rfc9421,
        );
      } else {
        // Default to draft-cavage
        signed = await signRequestDraft(
          request,
          signingKey,
          keyId,
          span,
          options.currentTime,
          options.body,
        );
      }

      if (span.isRecording()) {
        span.setAttribute(ATTR_HTTP_REQUEST_METHOD, signed.method);
        span.setAttribute(ATTR_URL_FULL, signed.url);
        for (const [name, value] of signed.headers) {
          span.setAttribute(ATTR_HTTP_REQUEST_HEADER(name), value);
        }
        span.setAttribute("http_signatures.key_id", keyId.href);
      }
      return signed;
    } catch (error) {
      span.setStatus({
        code: SpanStatusCode.ERROR,
        message: String(error),
      });
      throw error;
    } finally {
      span.end();
    }
  });
}

async function signRequestDraft(
  request: Request,
  privateKey: CryptoKey,
  keyId: URL,
  span: Span,
  currentTime?: Temporal.Instant,
  bodyBuffer?: ArrayBuffer | null,
): Promise<Request> {
  if (privateKey.algorithm.name !== "RSASSA-PKCS1-v1_5") {
    throw new TypeError("Unsupported algorithm: " + privateKey.algorithm.name);
  }
  const url = new URL(request.url);
  const body: ArrayBuffer | null =
    bodyBuffer !== undefined
      ? bodyBuffer
      : request.method !== "GET" && request.method !== "HEAD"
        ? await request.clone().arrayBuffer()
        : null;
  const headers = new Headers(request.headers);
  if (!headers.has("Host")) {
    headers.set("Host", url.host);
  }
  if (!headers.has("Digest") && body != null) {
    const digest = await crypto.subtle.digest("SHA-256", body);
    headers.set("Digest", `SHA-256=${encodeBase64(digest)}`);
    if (span.isRecording()) {
      span.setAttribute("http_signatures.digest.sha-256", encodeHex(digest));
    }
  }
  if (!headers.has("Date")) {
    headers.set(
      "Date",
      currentTime == null
        ? new Date().toUTCString()
        : // FIXME: Do we have any better way to format Temporal.Instant to RFC 9421?
          new Date(currentTime.toString()).toUTCString(),
    );
  }
  const serialized: [string, string][] = [
    ["(request-target)", `${request.method.toLowerCase()} ${url.pathname}`],
    ...headers,
  ];
  const headerNames: string[] = serialized.map(([name]) => name);
  const message = serialized
    .map(([name, value]) => `${name}: ${value.trim()}`)
    .join("\n");
  // TODO: support other than RSASSA-PKCS1-v1_5:
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    privateKey,
    new TextEncoder().encode(message),
  );
  const sigHeader = `keyId="${keyId.href}",algorithm="rsa-sha256",headers="${headerNames.join(
    " ",
  )}",signature="${encodeBase64(signature)}"`;
  headers.set("Signature", sigHeader);
  if (span.isRecording()) {
    span.setAttribute("http_signatures.algorithm", "rsa-sha256");
    span.setAttribute("http_signatures.signature", encodeHex(signature));
  }
  return new Request(request, {
    headers,
    body,
  });
}

export interface Rfc9421SignatureParameters {
  algorithm: string;
  keyId: URL;
  created: number;
  expires?: number;
  nonce?: string;
  tag?: string;
}

export function formatRfc9421SignatureParameters(
  params: Rfc9421SignatureParameters,
): string {
  return Array.from(iterRfc9421(params)).join(";");
}

function* iterRfc9421(params: Rfc9421SignatureParameters): Iterable<string> {
  yield `alg="${params.algorithm}"`;
  yield `keyid="${params.keyId.href}"`;
  yield `created=${params.created}`;
  if (params.expires != null) yield `expires=${params.expires}`;
  if (params.nonce != null) yield `nonce="${escapeSfString(params.nonce)}"`;
  if (params.tag != null) yield `tag="${escapeSfString(params.tag)}"`;
}

const escapeSfString = (value: string): string =>
  value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');

function formatComponentId(component: AcceptSignatureComponent): string {
  return encodeItem(new Item(component.value, component.params));
}

/**
 * Creates a signature base for a request according to RFC 9421.
 * @param request The request to create a signature base for.
 * @param components The components to include in the signature base.
 * @param parameters The signature parameters to include in the signature base.
 * @returns The signature base as a string.
 */
export function createRfc9421SignatureBase(
  request: Request,
  components: AcceptSignatureComponent[],
  parameters: string,
): string {
  const url = new URL(request.url);
  // Build the base string
  return components
    .map((component) => {
      const id = formatComponentId(component);
      const derived = derivedComponents[component.value]?.(request, url);
      if (derived != null) return `${id}: ${derived}`;
      if (component.value.startsWith("@")) {
        throw new Error(`Unsupported derived component: ${component.value}`);
      }
      const header = request.headers.get(component.value);
      if (header == null) {
        throw new Error(`Missing header: ${component.value}`);
      }
      // Format the component as per RFC 9421 Section 2.1
      return `${id}: ${header}`;
    })
    .concat([
      `"@signature-params": (${components
        .map((c) => formatComponentId(c))
        .join(" ")});${parameters}`,
    ])
    .join("\n");
}

const derivedComponents: Record<
  string,
  (request: Request, url: URL) => string
> = {
  "@method": (request) => request.method.toUpperCase(),
  "@target-uri": (_, url) => url.href,
  "@authority": (_, url) => url.host,
  "@scheme": (_, url) => url.protocol.slice(0, -1),
  "@request-target": (request, url) =>
    `${request.method.toLowerCase()} ${url.pathname}${url.search}`,
  "@path": (_, url) => url.pathname,
  "@query": (_, { search }) => search || "?",
  "@query-param": () => {
    throw new Error("@query-param requires a parameter name");
  },
  "@status": () => {
    throw new Error("@status is only valid for responses");
  },
};

/**
 * Formats a signature using rfc9421 format.
 * @param signature The raw signature bytes.
 * @param components The components that were signed.
 * @param parameters The signature parameters.
 * @returns The formatted signature string.
 */
export function formatRfc9421Signature(
  signature: ArrayBuffer | Uint8Array,
  components: AcceptSignatureComponent[],
  parameters: string,
  label = "sig1",
): [string, string] {
  const signatureInputValue = `${label}=(${components
    .map((c) => formatComponentId(c))
    .join(" ")});${parameters}`;
  const signatureValue = `${label}=:${encodeBase64(signature)}:`;
  return [signatureInputValue, signatureValue];
}

/**
 * Parse RFC 9421 Signature-Input header.
 * @param signatureInput The Signature-Input header value.
 * @returns Parsed signature input parameters.
 */
export function parseRfc9421SignatureInput(signatureInput: string): Record<
  string,
  {
    keyId: string;
    alg?: string;
    created: number;
    nonce?: string;
    tag?: string;
    components: AcceptSignatureComponent[];
    parameters: string;
  }
> {
  let dict: Dictionary;
  try {
    dict = decodeDict(signatureInput);
  } catch (error) {
    getLogger(["fedify", "sig", "http"]).debug(
      "Failed to parse Signature-Input header: {signatureInput}",
      { signatureInput, error },
    );
    return {};
  }
  const result: Record<
    string,
    {
      keyId: string;
      alg?: string;
      created: number;
      nonce?: string;
      tag?: string;
      components: AcceptSignatureComponent[];
      parameters: string;
    }
  > = {};
  for (const [label, item] of Object.entries(dict) as [string, Item][]) {
    if (
      !Array.isArray(item.value) ||
      typeof item.params.keyid !== "string" ||
      typeof item.params.created !== "number"
    )
      continue;
    const components: AcceptSignatureComponent[] = item.value
      .filter((subitem: Item) => typeof subitem.value === "string")
      .map((subitem: Item) => ({
        value: subitem.value as string,
        params: subitem.params ?? {},
      }));
    const params = encodeItem(new Item(0, item.params));
    result[label] = {
      keyId: item.params.keyid,
      alg: item.params.alg,
      created: item.params.created,
      nonce:
        typeof item.params.nonce === "string" ? item.params.nonce : undefined,
      tag: typeof item.params.tag === "string" ? item.params.tag : undefined,
      components,
      parameters: params.slice(params.indexOf(";") + 1),
    };
  }
  return result;
}

/**
 * Parse RFC 9421 Signature header.
 * @param signature The Signature header value.
 * @returns Parsed signature values.
 */
export function parseRfc9421Signature(
  signature: string,
): Record<string, Uint8Array> {
  let dict: Dictionary;
  try {
    dict = decodeDict(signature);
  } catch (error) {
    getLogger(["fedify", "sig", "http"]).debug(
      "Failed to parse Signature header: {signature}",
      { signature, error },
    );
    return {};
  }

  const result: Record<string, Uint8Array> = {};
  for (const [key, value] of Object.entries(dict) as [string, Item][]) {
    if (value.value instanceof Uint8Array) {
      result[key] = value.value;
    }
  }
  return result;
}

/**
 * Parses the `Signature` header of draft-cavage HTTP Signatures into its
 * fields, e.g., `keyId` and `headers`.
 */
function parseDraftSignature(signature: string): Record<string, string> {
  return Object.fromEntries(
    signature
      .split(",")
      .map((pair) => pair.match(/^\s*([A-Za-z]+)=(?:"([^"]*)"|(\d+))\s*$/))
      .filter((m) => m != null)
      .map((m) => [m![1], m![2] ?? m![3]] as [string, string]),
  );
}

/**
 * Whether a request carries a draft-cavage `Signature` header, rather than
 * the `Signature` header of RFC 9421, which is a dictionary of signatures.
 */
function hasDraftSignature(request: Request): boolean {
  const signature = request.headers.get("Signature");
  if (signature == null) return false;
  const parameters = parseDraftSignature(signature);
  return parameters.keyId != null && parameters.signature != null;
}

/**
 * Chooses the HTTP signature scheme to verify a request with.  A request that
 * carries a `Signature-Input` header is verified as RFC 9421, unless
 * the policy turns RFC 9421 off but still accepts a draft-cavage `Signature`
 * header that the request carries as well.
 * @param request The request.
 * @param signaturePolicy The signature policy.
 * @returns The spec to verify the request with.
 */
function chooseVerificationSpec(
  request: Request,
  signaturePolicy: SignaturePolicy | undefined,
): HttpMessageSignaturesSpec {
  return request.headers.has("Signature-Input") &&
    !(
      isVerificationDisabled(signaturePolicy, "httpMessageSignatures") &&
      hasDraftSignature(request) &&
      !isVerificationDisabled(signaturePolicy, "httpSignatures")
    )
    ? "rfc9421"
    : "draft-cavage-http-signatures-12";
}

/**
 * A signature that a request claims to carry, which is not verified yet.
 * @internal
 */
export interface RequestSignature {
  /** The ID of the key that the signature claims to be made with. */
  readonly keyId: URL;
  /**
   * The label of an RFC 9421 signature, or `null` for a draft-cavage
   * signature.
   */
  readonly label: string | null;
  /**
   * The components that the signature covers, as they are spelled in the
   * request.  The header names of a draft-cavage signature have no
   * parameters.
   */
  readonly components: readonly AcceptSignatureComponent[];
}

/**
 * Lists the HTTP Signatures that a request claims to carry, without verifying
 * any of them.  Signatures whose key IDs are not URLs are left out.
 * @param request The request.
 * @param maxSignatures The maximum number of RFC 9421 signatures to consider,
 *                      counted the same way as by {@link verifyRequest}, so
 *                      that the signatures it ignores are not listed either.
 * @param signaturePolicy The signature policy, which chooses the scheme
 *                        the same way as {@link verifyRequestDetailed} does.
 * @returns The signatures; RFC 9421 ones if the request has
 *          a `Signature-Input` header, or a draft-cavage one otherwise or if
 *          the policy has {@link verifyRequestDetailed} verify the request's
 *          draft-cavage signature instead.
 * @internal
 */
export function listRequestSignatures(
  request: Request,
  maxSignatures: number = DEFAULT_MAX_RFC9421_SIGNATURES,
  signaturePolicy?: SignaturePolicy,
): RequestSignature[] {
  const signatureInput = request.headers.get("Signature-Input");
  if (
    signatureInput != null &&
    chooseVerificationSpec(request, signaturePolicy) === "rfc9421"
  ) {
    const signatures: RequestSignature[] = [];
    const inputs = Object.entries(parseRfc9421SignatureInput(signatureInput));
    for (const [label, input] of inputs.slice(0, maxSignatures)) {
      const keyId = parseKeyId(input.keyId);
      if (keyId == null) continue;
      signatures.push({ keyId, label, components: input.components });
    }
    return signatures;
  }
  const signature = request.headers.get("Signature");
  if (signature == null) return [];
  const values = parseDraftSignature(signature);
  const keyId = parseKeyId(values.keyId);
  if (keyId == null) return [];
  const components = (values.headers ?? "")
    .split(/\s+/g)
    .filter((name) => name !== "")
    .map((name) => ({ value: name, params: {} }));
  return [{ keyId, label: null, components }];
}

/**
 * Makes a copy of a request that carries only one of its RFC 9421 signatures,
 * so that verifying the copy verifies that signature and no other.
 * A draft-cavage signature is the only one in its request, so the request is
 * just copied.
 * @param request The request, whose body must not be consumed.
 * @param signature One of the signatures that {@link listRequestSignatures}
 *                  lists for the request.
 * @returns The copy of the request.
 * @internal
 */
export function selectRequestSignature(
  request: Request,
  signature: RequestSignature,
): Request {
  const copy = request.clone() as Request;
  if (signature.label == null) return copy;
  const { label } = signature;
  const pick = (header: string | null): string => {
    if (header == null) return "";
    let dict: Dictionary;
    try {
      dict = decodeDict(header);
    } catch {
      return "";
    }
    return Object.hasOwn(dict, label)
      ? encodeDict({
          [label]: (dict as Record<string, Item>)[label],
        } as Dictionary)
      : "";
  };
  const headers = new Headers(copy.headers);
  headers.set("Signature-Input", pick(headers.get("Signature-Input")));
  headers.set("Signature", pick(headers.get("Signature")));
  return new Request(copy, { headers });
}

/**
 * Gets the RFC 9421 algorithm identifier of a signing key, which an
 * `Accept-Signature` challenge may require.
 */
function getRfc9421Algorithm(key: CryptoKeyLike): string | null {
  switch (key.algorithm.name) {
    case "RSASSA-PKCS1-v1_5":
      return "rsa-v1_5-sha256";
    case "Ed25519":
      return "ed25519";
    default:
      return null;
  }
}

async function signRequestRfc9421(
  request: Request,
  privateKey: CryptoKey,
  keyId: URL,
  span: Span,
  currentTime?: Temporal.Instant,
  bodyBuffer?: ArrayBuffer | null,
  rfc9421Options?: Rfc9421SignRequestOptions,
): Promise<Request> {
  const alg = getRfc9421Algorithm(privateKey)!;
  const url = new URL(request.url);
  const body: ArrayBuffer | null =
    bodyBuffer !== undefined
      ? bodyBuffer
      : request.method !== "GET" && request.method !== "HEAD"
        ? await request.clone().arrayBuffer()
        : null;

  const headers = new Headers(request.headers);
  if (!headers.has("Host")) {
    headers.set("Host", url.host);
  }

  if (!headers.has("Content-Digest") && body != null) {
    // RFC 9421 uses Content-Digest instead of Digest
    const digest = await crypto.subtle.digest("SHA-256", body);
    headers.set("Content-Digest", `sha-256=:${encodeBase64(digest)}:`);
    if (span.isRecording()) {
      span.setAttribute("http_signatures.digest.sha-256", encodeHex(digest));
    }
  }

  // Use provided timestamp or current time
  currentTime ??= Temporal.Now.instant();
  const created = (currentTime.epochMilliseconds / 1000) | 0; // Convert to seconds and truncate to integer

  if (!headers.has("Date")) {
    headers.set("Date", new Date(currentTime.toString()).toUTCString());
  }

  // Define components to include in the signature
  const label = rfc9421Options?.label ?? "sig1";
  const components: AcceptSignatureComponent[] = [
    ...(rfc9421Options?.components ?? [
      { value: "@method", params: {} },
      { value: "@target-uri", params: {} },
      { value: "@authority", params: {} },
      { value: "host", params: {} },
      { value: "date", params: {} },
    ]),
    ...(body != null ? [{ value: "content-digest", params: {} }] : []),
  ];

  // Generate the signature base using the headers
  const expires =
    rfc9421Options?.expires === true
      ? ((currentTime.epochMilliseconds / 1000) | 0) + 3600
      : undefined;
  const signatureParams = formatRfc9421SignatureParameters({
    algorithm: alg,
    keyId,
    created,
    expires,
    nonce: rfc9421Options?.nonce,
    tag: rfc9421Options?.tag,
  });
  let signatureBase: string;
  try {
    signatureBase = createRfc9421SignatureBase(
      new Request(request.url, {
        method: request.method,
        headers,
      }),
      components,
      signatureParams,
    );
  } catch (error) {
    throw new TypeError(
      `Failed to create signature base: ${String(error)}; it is probably ` +
        `a bug in the implementation.  Please report it at Fedify's issue tracker.`,
    );
  }

  // Sign the signature base
  const signatureBytes = await crypto.subtle.sign(
    rfc9421AlgorithmMap[alg],
    privateKey,
    new TextEncoder().encode(signatureBase),
  );

  // Format the signature according to RFC 9421
  const [signatureInput, signature] = formatRfc9421Signature(
    signatureBytes,
    components,
    signatureParams,
    label,
  );

  // Add (or append to) the signature headers.
  // Both Signature-Input and Signature are RFC 8941 Dictionary Structured
  // Fields, so multiple labeled members are comma-separated.  Appending
  // instead of overwriting lets callers accumulate signatures for different
  // labels by calling signRequest() sequentially on the same request.
  const existingInput = headers.get("Signature-Input");
  headers.set(
    "Signature-Input",
    existingInput != null
      ? `${existingInput}, ${signatureInput}`
      : signatureInput,
  );
  const existingSignature = headers.get("Signature");
  headers.set(
    "Signature",
    existingSignature != null
      ? `${existingSignature}, ${signature}`
      : signature,
  );

  if (span.isRecording()) {
    span.setAttribute("http_signatures.algorithm", alg);
    span.setAttribute("http_signatures.signature", encodeHex(signatureBytes));
    span.setAttribute("http_signatures.created", created.toString());
  }

  return new Request(request, { headers, body });
}

/**
 * The default maximum number of RFC 9421 signatures of a request to verify.
 * @internal
 */
export const DEFAULT_MAX_RFC9421_SIGNATURES = 3;

/**
 * Checks that a maximum number of signatures to verify is a positive safe
 * integer or `Infinity`.
 * @param value The value to check.
 * @param name The name of the option, used in the error message.
 * @throws {RangeError} Thrown if the value is not valid.
 * @internal
 */
export function validateMaxSignatures(value: number, name: string): void {
  if (value === Infinity || (Number.isSafeInteger(value) && value >= 1)) return;
  throw new RangeError(`${name} must be a positive integer or Infinity.`);
}

const supportedHashAlgorithms: Record<string, string> = {
  "sha": "SHA-1",
  "sha-256": "SHA-256",
  "sha-512": "SHA-512",
};

/**
 * Options for {@link verifyRequest}.
 */
export interface VerifyRequestOptions extends VerificationObservationOptions {
  /**
   * The document loader to use for fetching the public key.
   */
  documentLoader?: DocumentLoader;

  /**
   * The context loader to use for JSON-LD context retrieval.
   */
  contextLoader?: DocumentLoader;

  /**
   * The time window to allow for the request date.  The actual time window is
   * twice the value of this option, with the current time as the center.
   * Or if it is `false`, no time check is performed.
   *
   * An hour by default.
   */
  timeWindow?: Temporal.Duration | Temporal.DurationLike | false;

  /**
   * The current time.  If not specified, the current time is used.  This is
   * useful for testing.
   */
  currentTime?: Temporal.Instant;

  /**
   * The key cache to use for caching public keys.
   * @since 0.12.0
   */
  keyCache?: KeyCache;

  /**
   * The HTTP message signatures specification to use for verifying.
   * @default `"draft-cavage-http-signatures-12"`
   * @since 1.6.0
   */
  spec?: HttpMessageSignaturesSpec;

  /**
   * The maximum number of [RFC 9421] signatures of a request to verify.
   * A request can carry several signatures, each of which may make Fedify
   * fetch the key that it names, so only the first ones in the order of
   * the `Signature-Input` header are verified, and the rest are ignored as
   * if they were absent.  Every signature among the first ones counts, even
   * if it fails before its key is fetched, e.g., because it is too old, or
   * names the same key as another one.  The key of a key ID is looked up
   * only once for all the signatures that name it.
   *
   * It has to be a positive integer, or `Infinity` to verify every
   * signature, which lets a single request make Fedify fetch any number of
   * keys.  Draft-cavage HTTP Signatures carry a single signature, so this
   * option does not affect them.
   *
   * Three by default.
   *
   * [RFC 9421]: https://www.rfc-editor.org/rfc/rfc9421
   * @throws {RangeError} Thrown by {@link verifyRequest} and
   *         {@link verifyRequestDetailed} if the value is not a positive
   *         integer or `Infinity`.
   * @since 2.4.0
   */
  maxSignatures?: number;

  /**
   * The OpenTelemetry tracer provider.  If omitted, the global tracer provider
   * is used.
   * @since 1.3.0
   */
  tracerProvider?: TracerProvider;

  /**
   * The OpenTelemetry meter provider.  If omitted, the global meter provider
   * is used.
   * @since 2.3.0
   */
  meterProvider?: MeterProvider;

  /**
   * The signature policy that decides which signatures are accepted.  Only
   * the `verify` directions of its `httpSignatures` (draft-cavage) and
   * `httpMessageSignatures` (RFC 9421) entries are used.  A signature that
   * the policy rejects fails verification with the `"policy-rejected"`
   * reason; a signature of a disabled scheme fails without its key being
   * fetched.
   *
   * The policy is checked against the key that verifies a signature, not
   * against the algorithm the signature declares.
   *
   * If omitted, every signature Fedify can verify is accepted.
   * @since 2.5.0
   */
  signaturePolicy?: SignaturePolicy;
}

/**
 * The reason why {@link verifyRequestDetailed} could not verify a request.
 * @since 2.1.0
 */
export type VerifyRequestFailureReason =
  | {
      readonly type: "keyFetchError";
      readonly keyId: URL;
      readonly result: FetchKeyErrorResult;
    }
  | {
      readonly type: "invalidSignature";
      readonly keyId?: URL;
    }
  | {
      readonly type: "noSignature";
    }
  | {
      /**
       * The signature was rejected by
       * {@link VerifyRequestOptions.signaturePolicy}.
       * @since 2.5.0
       */
      readonly type: "policy-rejected";
      /** The ID of the key the rejected signature names, if known. */
      readonly keyId?: URL;
      /** Why the policy rejected the signature. */
      readonly violation: SignaturePolicyViolation;
    };

/**
 * The detailed result of {@link verifyRequestDetailed}.
 * @since 2.1.0
 */
export type VerifyRequestDetailedResult =
  | {
      readonly verified: true;
      readonly key: CryptographicKey;
      readonly signatureLabel?: string;
    }
  | {
      readonly verified: false;
      readonly reason: VerifyRequestFailureReason;
    };

function noSignatureResult(): VerifyRequestDetailedResult {
  return {
    verified: false,
    reason: { type: "noSignature" },
  };
}

function invalidSignatureResult(
  keyId: URL | null,
): VerifyRequestDetailedResult {
  return keyId == null
    ? {
        verified: false,
        reason: { type: "invalidSignature" },
      }
    : {
        verified: false,
        reason: { type: "invalidSignature", keyId },
      };
}

function keyFetchErrorResult(
  keyId: URL,
  result: FetchKeyErrorResult,
): VerifyRequestDetailedResult {
  return {
    verified: false,
    reason: { type: "keyFetchError", keyId, result },
  };
}

function policyRejectedResult(
  keyId: URL | null,
  violation: SignaturePolicyViolation,
): VerifyRequestDetailedResult {
  return {
    verified: false,
    reason:
      keyId == null
        ? { type: "policy-rejected", violation }
        : { type: "policy-rejected", keyId, violation },
  };
}

/**
 * Checks the key that would verify an HTTP signature against the signature
 * policy of the signature's scheme.
 * @returns `null` if the key is allowed, or why it is not.
 */
function checkHttpSignatureKey(
  policy: SignaturePolicy | undefined,
  spec: HttpMessageSignaturesSpec,
  key: CryptographicKey & { publicKey: CryptoKey },
): SignaturePolicyViolation | null {
  const verify = getVerificationPolicy(
    policy,
    spec === "rfc9421" ? "httpMessageSignatures" : "httpSignatures",
  );
  if (verify === false) return "scheme-disabled";
  if (verify == null) return null;
  return checkKeyAlgorithm(key.publicKey, verify.allow);
}

/**
 * Gets the ID of the key that the first signature of a request names,
 * without verifying anything.
 */
function getDeclaredKeyId(
  request: Request,
  spec: HttpMessageSignaturesSpec,
): URL | null {
  try {
    if (spec === "rfc9421") {
      const input = request.headers.get("Signature-Input");
      if (input == null) return null;
      const [first] = Object.values(parseRfc9421SignatureInput(input));
      return parseKeyId(first?.keyId);
    }
    const signature = request.headers.get("Signature");
    return signature == null
      ? null
      : parseKeyId(parseDraftSignature(signature).keyId);
  } catch {
    return null;
  }
}

/**
 * Creates the resolvers of keys of FEP-ef61 portable actors, which HTTP
 * Signature verification alone passes to key lookups.
 */
function createPortableKeyResolvers(
  options: PortableGatewayKeyOptions,
): PortableKeyResolvers {
  const cacheVariant = getProofVerificationCacheVariant(
    options.signaturePolicy,
  );
  return {
    gatewayKey: (document, actor, keyId) =>
      verifyPortableGatewayKeyDocument(document, actor, keyId, options),
    actorKey: (keyId) => resolvePortableActorKey(keyId, options),
    // The keys are vouched for by the proofs of the portable actors'
    // documents, which the policy may reject:
    ...(cacheVariant == null ? {} : { cacheVariant }),
  };
}

function parseKeyId(value: string | undefined): URL | null {
  return value == null ? null : parseKeyIdString(value);
}

function getKeyFetchErrorName(error: Error): string {
  return error.name || error.constructor.name || "Error";
}

interface HttpSignatureMetricsContext {
  algorithm?: HttpSignatureMetricAlgorithm;
}

/**
 * Known draft-cavage `algorithm` parameter values, used to keep the
 * `http_signatures.algorithm` metric attribute on a bounded set.  The header
 * field is attacker-controlled and not used to select the verification
 * algorithm, so unknown values are dropped from the metric to prevent
 * cardinality blow-up.
 */
const DRAFT_KNOWN_ALGORITHMS = new Set<string>([
  "ecdsa-sha256",
  "ecdsa-sha384",
  "ecdsa-sha512",
  "ed25519",
  "hs2019",
  "rsa-sha1",
  "rsa-sha256",
  "rsa-sha512",
] satisfies readonly HttpSignatureMetricAlgorithm[]);

function classifyHttpVerifyResult(
  result: VerifyRequestDetailedResult,
): SignatureVerificationResult {
  if (result.verified) return "verified";
  return result.reason.type === "noSignature" ? "missing" : "rejected";
}

function recordVerificationResult(
  span: Span,
  result: VerifyRequestDetailedResult,
): void {
  span.setAttribute("http_signatures.verified", result.verified);
  if (result.verified === true) return;
  const reason = result.reason;
  span.setAttribute("http_signatures.failure_reason", reason.type);
  if (reason.type === "policy-rejected") {
    span.setAttribute("http_signatures.policy_violation", reason.violation);
  }
  if ("keyId" in reason && reason.keyId != null) {
    span.setAttribute("http_signatures.key_id", reason.keyId.href);
  }
  if (reason.type !== "keyFetchError") return;
  if ("status" in reason.result) {
    span.setAttribute("http_signatures.key_fetch_status", reason.result.status);
  } else {
    span.setAttribute(
      "http_signatures.key_fetch_error",
      getKeyFetchErrorName(reason.result.error),
    );
  }
}

/**
 * Verifies the signature of a request.
 *
 * Note that this function consumes the request body, so it should not be used
 * if the request body is already consumed.  Consuming the request body after
 * calling this function is okay, since this function clones the request
 * under the hood.
 *
 * @param request The request to verify.
 * @param options Options for verifying the request.
 * @returns The public key of the verified signature, or `null` if the signature
 *          could not be verified.
 * @throws {RangeError} Thrown if {@link VerifyRequestOptions.maxSignatures}
 *         is not a positive integer or `Infinity`.
 */
export async function verifyRequest(
  request: Request,
  options: VerifyRequestOptions = {},
): Promise<CryptographicKey | null> {
  const result = await verifyRequestDetailed(request, options);
  return result.verified ? result.key : null;
}

/**
 * Verifies the signature of a request and returns a structured failure reason
 * when verification does not succeed.
 *
 * @param request The request to verify.
 * @param options Options for verifying the request.
 * @returns The verified public key, or a structured verification failure.
 * @throws {RangeError} Thrown if {@link VerifyRequestOptions.maxSignatures}
 *         is not a positive integer or `Infinity`.
 * @since 2.1.0
 */
export async function verifyRequestDetailed(
  request: Request,
  options: VerifyRequestOptions = {},
): Promise<VerifyRequestDetailedResult> {
  if (
    options[verificationObservation] != null &&
    options[verificationObservation]?.attempt == null
  ) {
    return await observeAttempt(
      options,
      "http",
      async (observation) => {
        const result = await verifyRequestDetailed(request, {
          ...options,
          [verificationObservation]: observation,
        });
        if (!result.verified) {
          observation.attempt!.reason =
            result.reason.type === "noSignature"
              ? { type: "noSignature" }
              : result.reason.type === "policy-rejected" &&
                  result.reason.violation === "scheme-disabled"
                ? { type: "policy-rejected", violation: "scheme-disabled" }
                : { type: "signatureVerificationFailed" };
        }
        return result;
      },
      (result) => result.verified,
    );
  }
  if (options.maxSignatures !== undefined) {
    validateMaxSignatures(options.maxSignatures, "maxSignatures");
  }
  const tracerProvider = options.tracerProvider ?? trace.getTracerProvider();
  const tracer = tracerProvider.getTracer(metadata.name, metadata.version);
  return await tracer.startActiveSpan(
    "http_signatures.verify",
    async (span) => {
      if (span.isRecording()) {
        span.setAttribute(ATTR_HTTP_REQUEST_METHOD, request.method);
        span.setAttribute(ATTR_URL_FULL, request.url);
        for (const [name, value] of request.headers) {
          span.setAttribute(ATTR_HTTP_REQUEST_HEADER(name), value);
        }
      }
      const start = performance.now();
      const metricsContext: HttpSignatureMetricsContext = {};
      let result: VerifyRequestDetailedResult | undefined;
      let threw = false;
      try {
        // Choose implementation based on spec option
        const spec =
          options.spec ??
          chooseVerificationSpec(request, options.signaturePolicy);

        const signed =
          spec === "rfc9421"
            ? request.headers.has("Signature-Input")
            : request.headers.has("Signature");
        if (
          signed &&
          getVerificationPolicy(
            options.signaturePolicy,
            spec === "rfc9421" ? "httpMessageSignatures" : "httpSignatures",
          ) === false
        ) {
          // A disabled scheme fails before any key is fetched:
          getLogger(["fedify", "sig", "http"]).debug(
            "Failed to verify; {spec} is disabled by the signature policy.",
            { spec },
          );
          result = policyRejectedResult(
            getDeclaredKeyId(request, spec),
            "scheme-disabled",
          );
        } else if (spec === "rfc9421") {
          result = await verifyRequestRfc9421(
            request,
            span,
            metricsContext,
            options,
          );
        } else {
          result = await verifyRequestDraft(
            request,
            span,
            metricsContext,
            options,
          );
        }

        recordVerificationResult(span, result);
        if (result.verified) {
          // Only now that the key has verified the signature may the owner
          // checks reuse what its portable actor's document told about it:
          promoteKeyOwnerEvidence(result.key);
        } else {
          span.setStatus({ code: SpanStatusCode.ERROR });
        }
        return result;
      } catch (error) {
        threw = true;
        span.setStatus({
          code: SpanStatusCode.ERROR,
          message: String(error),
        });
        throw error;
      } finally {
        const classified: SignatureVerificationResult = threw
          ? "error"
          : classifyHttpVerifyResult(result!);
        // `noSignature` is excluded explicitly so the narrowing flows
        // through to `HttpSignatureMetricFailureReason`
        // (`invalidSignature | keyFetchError`), matching the rule that
        // `missing` rows do not carry a `http_signatures.failure_reason`
        // attribute.
        const failureReason: HttpSignatureMetricFailureReason | undefined =
          result != null &&
          !result.verified &&
          result.reason.type !== "noSignature"
            ? result.reason.type
            : undefined;
        getFederationMetrics(
          options.meterProvider,
        ).recordSignatureVerificationDuration(
          getDurationMs(start),
          "http",
          classified,
          {
            algorithm: metricsContext.algorithm,
            failureReason,
          },
        );
        span.end();
      }
    },
  );
}

async function verifyRequestDraft(
  request: Request,
  span: Span,
  metricsContext: HttpSignatureMetricsContext,
  options: VerifyRequestOptions = {},
): Promise<VerifyRequestDetailedResult> {
  if (options[verificationObservation]?.check != null) {
    return await verifyRequestDraftInternal(
      request,
      span,
      metricsContext,
      options,
    );
  }
  let result: VerifyRequestDetailedResult = noSignatureResult();
  const raw = request.headers.get("Signature");
  const declared =
    raw == null ? null : (parseDraftSignature(raw)?.keyId ?? null);
  if (raw == null) return result;
  await observeCheck(
    options,
    { mechanism: "http", spec: "draft-cavage-http-signatures-12", label: null },
    declared,
    async (observation) => {
      result = await verifyRequestDraftInternal(request, span, metricsContext, {
        ...options,
        [verificationObservation]: observation,
      });
      if (!result.verified && observation.check != null) {
        if (result.reason.type === "keyFetchError") {
          observation.check.reason = result.reason;
        } else if (result.reason.type === "policy-rejected") {
          observation.check.reason = {
            type: "policy-rejected",
            violation: result.reason.violation,
          };
        }
      }
      return result.verified ? result.key : null;
    },
  );
  return result;
}

async function verifyRequestDraftInternal(
  request: Request,
  span: Span,
  metricsContext: HttpSignatureMetricsContext,
  {
    documentLoader,
    contextLoader,
    timeWindow,
    currentTime,
    keyCache,
    meterProvider,
    tracerProvider,
    signaturePolicy,
    [verificationObservation]: observation,
  }: VerifyRequestOptions = {},
): Promise<VerifyRequestDetailedResult> {
  const logger = getLogger(["fedify", "sig", "http"]);
  if (request.bodyUsed) {
    logger.error("Failed to verify; the request body is already consumed.", {
      url: request.url,
    });
    return noSignatureResult();
  } else if (request.body?.locked) {
    logger.error("Failed to verify; the request body is locked.", {
      url: request.url,
    });
    return noSignatureResult();
  }
  const originalRequest = request;
  request = request.clone() as Request;
  const sigHeader = request.headers.get("Signature");
  if (sigHeader == null) {
    logger.debug("Failed to verify; no Signature header found.", {
      headers: Object.fromEntries(request.headers.entries()),
    });
    return noSignatureResult();
  }
  const sigValues = parseDraftSignature(sigHeader);
  const parsedKeyId = parseKeyId(sigValues.keyId);
  const dateHeader = request.headers.get("Date");
  if (dateHeader == null) {
    logger.debug("Failed to verify; no Date header found.", {
      headers: Object.fromEntries(request.headers.entries()),
    });
    return invalidSignatureResult(parsedKeyId);
  }
  const digestHeader = request.headers.get("Digest");
  if (
    request.method !== "GET" &&
    request.method !== "HEAD" &&
    digestHeader == null
  ) {
    logger.debug("Failed to verify; no Digest header found.", {
      headers: Object.fromEntries(request.headers.entries()),
    });
    return invalidSignatureResult(parsedKeyId);
  }
  let body: ArrayBuffer | null = null;
  if (digestHeader != null) {
    body = await request.arrayBuffer();
    const digests = digestHeader
      .split(",")
      .map((pair) =>
        pair.includes("=")
          ? (pair.split("=", 2) as [string, string])
          : [pair, ""],
      );
    let matched = false;
    for (let [algo, digestBase64] of digests) {
      algo = algo.trim().toLowerCase();
      if (!(algo in supportedHashAlgorithms)) continue;
      let digest: Uint8Array;
      try {
        digest = decodeBase64(digestBase64);
      } catch (error) {
        logger.debug("Failed to verify; invalid base64 encoding: {digest}.", {
          digest: digestBase64,
          error,
        });
        return invalidSignatureResult(parsedKeyId);
      }
      if (span.isRecording()) {
        span.setAttribute(`http_signatures.digest.${algo}`, encodeHex(digest));
      }
      const expectedDigest = await crypto.subtle.digest(
        supportedHashAlgorithms[algo],
        body,
      );
      if (!timingSafeEqual(digest, new Uint8Array(expectedDigest))) {
        logger.debug(
          "Failed to verify; digest mismatch ({algorithm}): " +
            "{digest} != {expectedDigest}.",
          {
            algorithm: algo,
            digest: digestBase64,
            expectedDigest: encodeBase64(expectedDigest),
          },
        );
        return invalidSignatureResult(parsedKeyId);
      }
      matched = true;
    }
    if (!matched) {
      logger.debug(
        "Failed to verify; no supported digest algorithm found.  " +
          "Supported: {supportedAlgorithms}; found: {algorithms}.",
        {
          supportedAlgorithms: Object.keys(supportedHashAlgorithms),
          algorithms: digests.map(([algo]) => algo),
        },
      );
      return invalidSignatureResult(parsedKeyId);
    }
  }
  const date = Temporal.Instant.from(new Date(dateHeader).toISOString());
  const now = currentTime ?? Temporal.Now.instant();
  if (timeWindow !== false) {
    const tw: Temporal.Duration | Temporal.DurationLike = timeWindow ?? {
      hours: 1,
    };
    if (Temporal.Instant.compare(date, now.add(tw)) > 0) {
      logger.debug("Failed to verify; Date is too far in the future.", {
        date: date.toString(),
        now: now.toString(),
      });
      return invalidSignatureResult(parsedKeyId);
    } else if (Temporal.Instant.compare(date, now.subtract(tw)) < 0) {
      logger.debug("Failed to verify; Date is too far in the past.", {
        date: date.toString(),
        now: now.toString(),
      });
      return invalidSignatureResult(parsedKeyId);
    }
  }
  if (!("keyId" in sigValues)) {
    logger.debug(
      "Failed to verify; no keyId field found in the Signature header.",
      { signature: sigHeader },
    );
    return invalidSignatureResult(null);
  } else if (!("headers" in sigValues)) {
    logger.debug(
      "Failed to verify; no headers field found in the Signature header.",
      { signature: sigHeader },
    );
    return invalidSignatureResult(parsedKeyId);
  } else if (!("signature" in sigValues)) {
    logger.debug(
      "Failed to verify; no signature field found in the Signature header.",
      { signature: sigHeader },
    );
    return invalidSignatureResult(parsedKeyId);
  }
  if ("expires" in sigValues) {
    const expiresSeconds = parseInt(sigValues.expires);
    if (!Number.isInteger(expiresSeconds)) {
      logger.debug(
        "Failed to verify; invalid expires field in the Signature header: {expires}.",
        { expires: sigValues.expires, signature: sigHeader },
      );
      return invalidSignatureResult(parsedKeyId);
    }
    const expires = Temporal.Instant.fromEpochMilliseconds(
      expiresSeconds * 1000,
    );
    if (Temporal.Instant.compare(now, expires) > 0) {
      logger.debug(
        "Failed to verify; signature expired at {expires} (now: {now}).",
        {
          expires: expires.toString(),
          now: now.toString(),
          signature: sigHeader,
        },
      );
      return invalidSignatureResult(parsedKeyId);
    }
  }
  if ("created" in sigValues) {
    const createdSeconds = parseInt(sigValues.created);
    if (!Number.isInteger(createdSeconds)) {
      logger.debug(
        "Failed to verify; invalid created field in the Signature header: {created}.",
        { created: sigValues.created, signature: sigHeader },
      );
      return invalidSignatureResult(parsedKeyId);
    }
    if (timeWindow !== false) {
      const created = Temporal.Instant.fromEpochMilliseconds(
        createdSeconds * 1000,
      );
      const tw: Temporal.DurationLike = timeWindow ?? { minutes: 1 };
      if (Temporal.Instant.compare(created, now.add(tw)) > 0) {
        logger.debug("Failed to verify; created is too far in the future.", {
          created: created.toString(),
          now: now.toString(),
        });
        return invalidSignatureResult(parsedKeyId);
      } else if (Temporal.Instant.compare(created, now.subtract(tw)) < 0) {
        logger.debug("Failed to verify; created is too far in the past.", {
          created: created.toString(),
          now: now.toString(),
        });
        return invalidSignatureResult(parsedKeyId);
      }
    }
  }
  const { keyId, headers, signature } = sigValues;
  const keyIdUrl = parseKeyId(keyId);
  if (keyIdUrl == null) return invalidSignatureResult(null);
  span?.setAttribute("http_signatures.key_id", keyId);
  if ("algorithm" in sigValues) {
    span?.setAttribute("http_signatures.algorithm", sigValues.algorithm);
    const normalizedAlgorithm = sigValues.algorithm.toLowerCase();
    if (DRAFT_KNOWN_ALGORITHMS.has(normalizedAlgorithm)) {
      // Cast is safe by construction: DRAFT_KNOWN_ALGORITHMS is built from
      // an array that `satisfies readonly HttpSignatureMetricAlgorithm[]`,
      // so every member of the set is a member of that literal union.
      metricsContext.algorithm =
        normalizedAlgorithm as HttpSignatureMetricAlgorithm;
    }
  }
  const fetchResult = await measureSignatureKeyFetch(
    meterProvider,
    "http",
    () =>
      fetchKeyDetailed(keyIdUrl, CryptographicKey, {
        documentLoader,
        contextLoader,
        keyCache,
        tracerProvider,
        meterProvider,
        portableKeyResolvers: createPortableKeyResolvers({
          documentLoader,
          contextLoader,
          keyCache,
          tracerProvider,
          meterProvider,
          signaturePolicy,
        }),
      }),
  );
  const { key, cached, fetchError } = fetchResult;
  if (fetchError != null) {
    return keyFetchErrorResult(keyIdUrl, fetchError);
  }
  if (key == null) return invalidSignatureResult(keyIdUrl);
  const violation = checkHttpSignatureKey(
    signaturePolicy,
    "draft-cavage-http-signatures-12",
    key,
  );
  // A cached key that the policy rejects may be stale, e.g., a key since
  // rotated to a larger one, so it is decided below, after the signature is
  // checked, whether to look the key up again:
  if (violation != null && !cached) {
    logger.debug(
      "Failed to verify; the key {keyId} is not allowed by the signature " +
        "policy ({violation}).",
      { keyId, violation },
    );
    return policyRejectedResult(keyIdUrl, violation);
  }
  const headerNames = headers.split(/\s+/g);
  if (
    !headerNames.includes("(request-target)") ||
    !headerNames.includes("date")
  ) {
    logger.debug(
      "Failed to verify; required headers missing in the Signature header: " +
        "{headers}.",
      { headers },
    );
    return invalidSignatureResult(keyIdUrl);
  }
  if (body != null && !headerNames.includes("digest")) {
    logger.debug(
      "Failed to verify; required headers missing in the Signature header: " +
        "{headers}.",
      { headers },
    );
    return invalidSignatureResult(keyIdUrl);
  }
  const message = headerNames
    .map(
      (name) =>
        `${name}: ` +
        (name === "(request-target)"
          ? `${request.method.toLowerCase()} ${new URL(request.url).pathname}`
          : name === "(created)"
            ? (sigValues.created ?? "")
            : name === "(expires)"
              ? (sigValues.expires ?? "")
              : name === "host"
                ? (request.headers.get("host") ?? new URL(request.url).host)
                : request.headers.get(name)),
    )
    .join("\n");
  const sig = decodeBase64(signature);
  span?.setAttribute("http_signatures.signature", encodeHex(sig));
  if (violation != null) {
    // The cached key is not allowed by the signature policy.  If it made
    // the signature, the signer still uses it, so looking it up again would
    // only fetch the same key for every request.  The key is tried, and
    // therefore recorded as tried, only if it is an RSASSA-PKCS1-v1_5 key,
    // as isSignedWithKey() does not try a key of another algorithm:
    const tried = key.publicKey.algorithm.name === "RSASSA-PKCS1-v1_5";
    if (tried) triedKey({ [verificationObservation]: observation }, key);
    if (
      tried &&
      (await isSignedWithKey(
        "RSASSA-PKCS1-v1_5",
        key.publicKey,
        sig,
        new TextEncoder().encode(message),
      ))
    ) {
      logger.debug(
        "Failed to verify; the key {keyId} is not allowed by the signature " +
          "policy ({violation}).",
        { keyId, violation },
      );
      return policyRejectedResult(keyIdUrl, violation);
    }
    logger.debug(
      "The cached key {keyId} is not allowed by the signature policy " +
        "({violation}) and did not make the signature; retrying with " +
        "the freshly fetched key...",
      { keyId, violation },
    );
    return await verifyRequestDraft(originalRequest, span, metricsContext, {
      documentLoader,
      contextLoader,
      timeWindow,
      currentTime,
      keyCache: bypassKeyCacheReads(keyCache),
      meterProvider,
      tracerProvider,
      signaturePolicy,
      [verificationObservation]: observation,
    });
  }
  // TODO: support other than RSASSA-PKCS1-v1_5:
  triedKey({ [verificationObservation]: observation }, key);
  const verified = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    key.publicKey,
    sig,
    new TextEncoder().encode(message),
  );
  if (!verified) {
    if (cached) {
      logger.debug(
        "Failed to verify with the cached key {keyId}; signature {signature} " +
          "is invalid.  Retrying with the freshly fetched key...",
        { keyId, signature, message },
      );
      // Reuse the outer span and metricsContext so the cached-key retry stays
      // a single observed verification operation: one `http_signatures.verify`
      // span and one `activitypub.signature.verification.duration` measurement
      // per public call.
      return await verifyRequestDraft(originalRequest, span, metricsContext, {
        documentLoader,
        contextLoader,
        timeWindow,
        currentTime,
        keyCache: bypassKeyCacheReads(keyCache),
        meterProvider,
        tracerProvider,
        signaturePolicy,
        [verificationObservation]: observation,
      });
    }
    logger.debug(
      "Failed to verify with the fetched key {keyId}; signature {signature} " +
        "is invalid.  Check if the key is correct or if the signed message " +
        "is correct.  The message to sign is:\n{message}",
      { keyId, signature, message },
    );
    return invalidSignatureResult(keyIdUrl);
  }
  return { verified: true, key };
}

/**
 * RFC 9421 map of algorithm identifiers to WebCrypto algorithms
 */
const rfc9421AlgorithmMap: Record<
  string,
  AlgorithmIdentifier | RsaPssParams | EcdsaParams
> = {
  "rsa-v1_5-sha256": { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
  "rsa-v1_5-sha512": { name: "RSASSA-PKCS1-v1_5", hash: "SHA-512" },
  "rsa-pss-sha512": { name: "RSA-PSS", hash: "SHA-512" },
  "ecdsa-p256-sha256": { name: "ECDSA", hash: "SHA-256" },
  "ecdsa-p384-sha384": { name: "ECDSA", hash: "SHA-384" },
  "ed25519": { name: "Ed25519" },
};

/**
 * Verifies a Content-Digest header according to RFC 9421.
 * @param digestHeader The Content-Digest header value.
 * @param body The message body to verify against.
 * @returns Whether the digest is valid.
 */
async function verifyRfc9421ContentDigest(
  digestHeader: string,
  body: ArrayBuffer,
): Promise<boolean> {
  const digests = digestHeader.split(",").map((pair) => {
    pair = pair.trim();
    const pos = pair.indexOf("=");
    const algo = pos < 0 ? pair : pair.slice(0, pos);
    const value = pos < 0 ? "" : pair.slice(pos + 1);
    return { algo: algo.trim().toLowerCase(), value: value.trim() };
  });

  for (const { algo, value } of digests) {
    // Extract hash algorithm
    let hashAlgo: string;
    if (algo === "sha-256") {
      hashAlgo = "SHA-256";
    } else if (algo === "sha-512") {
      hashAlgo = "SHA-512";
    } else {
      // Unsupported algorithm
      continue;
    }

    // Process RFC 9421 format: sha-256=:base64value:
    const base64Match = value.match(/^:([^:]+):$/);
    if (!base64Match) continue;

    let digest: Uint8Array;
    try {
      digest = decodeBase64(base64Match[1]);
    } catch {
      // Invalid base64 encoding
      continue;
    }

    // Calculate and compare digests
    const calculatedDigest = await crypto.subtle.digest(hashAlgo, body);
    if (timingSafeEqual(digest, new Uint8Array(calculatedDigest))) {
      return true;
    }
  }

  return false;
}

/**
 * The result of {@link verifyRfc9421SignatureWithKey}.
 */
type Rfc9421SignatureVerification =
  | {
      readonly verified: true;
      readonly algorithm: HttpSignatureMetricAlgorithm;
    }
  | {
      readonly verified: false;
      readonly algorithm?: HttpSignatureMetricAlgorithm;
      /**
       * Whether the signature is well-formed and just does not match the key,
       * so that another version of the key, e.g., a fresh one instead of
       * a cached one, might verify it.
       */
      readonly mismatched: boolean;
    };

/**
 * Verifies one RFC 9421 signature of a request with a key.
 * @param request The request, whose body may be consumed already.
 * @param sigInput The parsed `Signature-Input` member of the signature.
 * @param sigBytes The bytes of the signature.
 * @param key The public key named by the signature.
 * @param span The span to record the algorithm and the signature on.
 * @returns Whether the signature is verified, and the algorithm of the
 *          signature if it is supported.
 */
async function verifyRfc9421SignatureWithKey(
  request: Request,
  sigInput: ReturnType<typeof parseRfc9421SignatureInput>[string],
  sigBytes: Uint8Array,
  key: CryptographicKey & { publicKey: CryptoKey },
  span: Span,
  observationOptions: VerificationObservationOptions = {},
): Promise<Rfc9421SignatureVerification> {
  const logger = getLogger(["fedify", "sig", "http"]);
  // Map algorithm name to WebCrypto algorithm
  let alg = sigInput.alg?.toLowerCase();
  if (alg == null) {
    if (key.publicKey.algorithm.name === "RSASSA-PKCS1-v1_5") {
      alg =
        "hash" in key.publicKey.algorithm
          ? key.publicKey.algorithm.hash === "SHA-512"
            ? "rsa-v1_5-sha512"
            : "rsa-v1_5-sha256"
          : "rsa-v1_5-sha256";
    } else if (key.publicKey.algorithm.name === "RSA-PSS") {
      alg = "rsa-pss-sha512";
    } else if (key.publicKey.algorithm.name === "ECDSA") {
      alg =
        "namedCurve" in key.publicKey.algorithm &&
        key.publicKey.algorithm.namedCurve === "P-256"
          ? "ecdsa-p256-sha256"
          : "ecdsa-p384-sha384";
    } else if (key.publicKey.algorithm.name === "Ed25519") {
      alg = "ed25519";
    }
  }
  if (alg) {
    span?.setAttribute("http_signatures.algorithm", alg);
  }
  const algorithm = alg && rfc9421AlgorithmMap[alg];
  if (!algorithm) {
    logger.debug("Failed to verify; unsupported algorithm: {algorithm}", {
      algorithm: sigInput.alg,
      supported: Object.keys(rfc9421AlgorithmMap),
    });
    return { verified: false, mismatched: false };
  }
  // Only record the algorithm metric attribute after the value matches the
  // RFC 9421 algorithm map, so attacker-supplied `alg` strings cannot
  // inflate `http_signatures.algorithm` cardinality.  The cast is safe by
  // construction: every key of `rfc9421AlgorithmMap` is a member of
  // `HttpSignatureMetricAlgorithm`.
  const metricAlgorithm = alg as HttpSignatureMetricAlgorithm;

  // Rebuild the signature base for verification
  let signatureBase: string;
  try {
    signatureBase = createRfc9421SignatureBase(
      request,
      sigInput.components,
      sigInput.parameters,
    );
  } catch (error) {
    logger.debug("Failed to create signature base for verification: {error}", {
      error,
      signatureInput: sigInput,
    });
    return { verified: false, algorithm: metricAlgorithm, mismatched: false };
  }
  const signatureBaseBytes = new TextEncoder().encode(signatureBase);

  // Verify the signature
  span?.setAttribute("http_signatures.signature", encodeHex(sigBytes));
  // A key of another algorithm family cannot verify the signature, and
  // WebCrypto throws for it rather than returning false, but it may be
  // a stale copy of a key that has since been rotated, e.g., from RSA to
  // Ed25519, which a fresh copy of the key could verify:
  const algorithmName =
    typeof algorithm === "string" ? algorithm : algorithm.name;
  if (key.publicKey.algorithm.name !== algorithmName) {
    logger.debug(
      "Failed to verify; key {keyId} is not a key for algorithm {algorithm}.",
      { keyId: sigInput.keyId, algorithm: alg },
    );
    return { verified: false, algorithm: metricAlgorithm, mismatched: true };
  }
  let verified: boolean;
  try {
    triedKey(observationOptions, key);
    verified = await crypto.subtle.verify(
      algorithm,
      key.publicKey,
      sigBytes.slice(),
      signatureBaseBytes,
    );
  } catch (error) {
    logger.debug("Error during signature verification: {error}", {
      error,
      keyId: sigInput.keyId,
      algorithm: sigInput.alg,
    });
    return { verified: false, algorithm: metricAlgorithm, mismatched: false };
  }
  if (verified) return { verified: true, algorithm: metricAlgorithm };
  logger.debug(
    "Failed to verify signature with key {keyId}; signature invalid.",
    { keyId: sigInput.keyId, signatureBase },
  );
  return { verified: false, algorithm: metricAlgorithm, mismatched: true };
}

async function verifyRequestRfc9421(
  request: Request,
  span: Span,
  metricsContext: HttpSignatureMetricsContext,
  {
    documentLoader,
    contextLoader,
    timeWindow,
    currentTime,
    keyCache,
    maxSignatures = DEFAULT_MAX_RFC9421_SIGNATURES,
    [verificationObservation]: observation,
    meterProvider,
    tracerProvider,
    signaturePolicy,
  }: VerifyRequestOptions = {},
): Promise<VerifyRequestDetailedResult> {
  const logger = getLogger(["fedify", "sig", "http"]);
  if (request.bodyUsed) {
    logger.error("Failed to verify; the request body is already consumed.", {
      url: request.url,
    });
    return noSignatureResult();
  } else if (request.body?.locked) {
    logger.error("Failed to verify; the request body is locked.", {
      url: request.url,
    });
    return noSignatureResult();
  }

  request = request.clone() as Request;

  // Check for required headers
  const signatureInputHeader = request.headers.get("Signature-Input");
  if (!signatureInputHeader) {
    logger.debug("Failed to verify; no Signature-Input header found.", {
      headers: Object.fromEntries(request.headers.entries()),
    });
    return noSignatureResult();
  }

  const signatureHeader = request.headers.get("Signature");
  if (!signatureHeader) {
    logger.debug("Failed to verify; no Signature header found.", {
      headers: Object.fromEntries(request.headers.entries()),
    });
    return noSignatureResult();
  }

  // Parse the Signature-Input and Signature headers
  const signatureInputs = parseRfc9421SignatureInput(signatureInputHeader);
  logger.debug("Parsed Signature-Input header: {signatureInputs}", {
    signatureInputs,
  });
  const signatures = parseRfc9421Signature(signatureHeader);

  // Check if we have at least one signature to verify
  const signatureNames = Object.keys(signatureInputs);
  if (signatureNames.length === 0) {
    logger.debug(
      "Failed to verify; no valid signatures found in Signature-Input header.",
      { header: signatureInputHeader },
    );
    return invalidSignatureResult(null);
  }
  // Each signature may make us fetch the key it names, so only the first ones
  // are verified:
  if (signatureNames.length > maxSignatures) {
    logger.debug(
      "Verifying only the first {maxSignatures} of the {count} signatures " +
        "in the Signature-Input header; the rest are ignored.",
      { maxSignatures, count: signatureNames.length },
    );
    signatureNames.splice(maxSignatures);
  }

  // The results of the key lookups for this request by key ID, so that
  // signatures naming the same key do not look it up again:
  const keyLookups = new Map<
    string,
    FetchKeyDetailedResult<CryptographicKey>
  >();
  // The key IDs whose cached keys have been looked up again without the cache:
  const refreshedKeyIds = new Set<string>();
  const lookUpKey = (
    keyId: URL,
    keyCache: KeyCache | undefined,
  ): Promise<FetchKeyDetailedResult<CryptographicKey>> =>
    measureSignatureKeyFetch(meterProvider, "http", () =>
      fetchKeyDetailed(keyId, CryptographicKey, {
        documentLoader,
        contextLoader,
        keyCache,
        tracerProvider,
        meterProvider,
        portableKeyResolvers: createPortableKeyResolvers({
          documentLoader,
          contextLoader,
          keyCache,
          tracerProvider,
          meterProvider,
          signaturePolicy,
        }),
      }),
    );

  let failure: VerifyRequestDetailedResult = noSignatureResult();
  // Tracks the bounded algorithm of the candidate that ended up as the final
  // `failure`, so a histogram measurement records the algorithm of the
  // signature actually returned rather than an earlier candidate that
  // happened to carry a bounded algorithm but was overwritten by a later
  // unsupported candidate.
  let failureAlgorithm: HttpSignatureMetricAlgorithm | undefined;

  // `setFailure` keeps the failure result and its bounded algorithm in sync;
  // every continue-out-of-iteration path goes through it so a later candidate
  // cannot inherit an earlier candidate's algorithm.
  const setFailure = (
    result: VerifyRequestDetailedResult,
    algorithm?: HttpSignatureMetricAlgorithm,
  ): void => {
    failure = result;
    failureAlgorithm = algorithm;
  };
  let body: ArrayBuffer | null = null;
  let digestValid: boolean | null = null;

  for (const sigName of signatureNames) {
    let winning: VerifyRequestDetailedResult | undefined;
    await observeCheck(
      { [verificationObservation]: observation },
      { mechanism: "http", spec: "rfc9421", label: sigName },
      signatureInputs[sigName]?.keyId ?? null,
      async (candidateObservation) => {
        // Skip if we don't have the signature bytes
        if (!signatures[sigName]) {
          setFailure(
            invalidSignatureResult(parseKeyId(signatureInputs[sigName]?.keyId)),
          );
          return null;
        }

        const sigInput = signatureInputs[sigName];
        const sigBytes = signatures[sigName];
        const keyId = parseKeyId(sigInput.keyId);

        // Validate signature input parameters
        if (!sigInput.keyId) {
          logger.debug(
            "Failed to verify; missing keyId in signature {signatureName}.",
            { signatureName: sigName, signatureInput: signatureInputHeader },
          );
          setFailure(invalidSignatureResult(null));
          return null;
        }

        if (!sigInput.created) {
          logger.debug(
            "Failed to verify; missing created timestamp in signature {signatureName}.",
            { signatureName: sigName, signatureInput: signatureInputHeader },
          );
          setFailure(invalidSignatureResult(keyId));
          return null;
        }

        if (!hasRequiredRfc9421Coverage(sigInput.components, request)) {
          logger.debug(
            "Failed to verify; signature does not cover the required request components.",
            { components: sigInput.components },
          );
          setFailure(invalidSignatureResult(keyId));
          return null;
        }

        // Check timestamp validity
        const signatureCreated = Temporal.Instant.fromEpochMilliseconds(
          sigInput.created * 1000,
        );
        const now = currentTime ?? Temporal.Now.instant();

        if (timeWindow !== false) {
          const tw: Temporal.Duration | Temporal.DurationLike = timeWindow ?? {
            hours: 1,
          };
          if (Temporal.Instant.compare(signatureCreated, now.add(tw)) > 0) {
            logger.debug(
              "Failed to verify; signature created time is too far in the future.",
              { created: signatureCreated.toString(), now: now.toString() },
            );
            setFailure(invalidSignatureResult(keyId));
            return null;
          } else if (
            Temporal.Instant.compare(signatureCreated, now.subtract(tw)) < 0
          ) {
            logger.debug(
              "Failed to verify; signature created time is too far in the past.",
              { created: signatureCreated.toString(), now: now.toString() },
            );
            setFailure(invalidSignatureResult(keyId));
            return null;
          }
        }

        // Verify Content-Digest if present and required
        if (
          request.method !== "GET" &&
          request.method !== "HEAD" &&
          sigInput.components.some((c) => c.value === "content-digest")
        ) {
          const contentDigestHeader = request.headers.get("Content-Digest");
          if (!contentDigestHeader) {
            logger.debug(
              "Failed to verify; Content-Digest header required but not found.",
              { components: sigInput.components },
            );
            setFailure(invalidSignatureResult(keyId));
            return null;
          }

          // Every signature covers the same body and Content-Digest header.
          body ??= await request.arrayBuffer();
          digestValid ??= await verifyRfc9421ContentDigest(
            contentDigestHeader,
            body,
          );

          if (!digestValid) {
            logger.debug(
              "Failed to verify; Content-Digest verification failed.",
              { contentDigest: contentDigestHeader },
            );
            setFailure(invalidSignatureResult(keyId));
            return null;
          }
        }

        // Fetch the public key
        span?.setAttribute("http_signatures.key_id", sigInput.keyId);
        span?.setAttribute(
          "http_signatures.created",
          sigInput.created.toString(),
        );
        if (keyId == null) {
          setFailure(invalidSignatureResult(null));
          return null;
        }

        let lookup = keyLookups.get(keyId.href);
        if (lookup == null) {
          lookup = await lookUpKey(keyId, keyCache);
          keyLookups.set(keyId.href, lookup);
        }
        while (true) {
          const { key, cached, fetchError } = lookup;
          if (fetchError != null) {
            setFailure(keyFetchErrorResult(keyId, fetchError));
            break;
          }
          if (!key) {
            logger.debug("Failed to fetch key: {keyId}", {
              keyId: sigInput.keyId,
            });
            setFailure(invalidSignatureResult(keyId));
            break;
          }
          const violation = checkHttpSignatureKey(
            signaturePolicy,
            "rfc9421",
            key,
          );
          if (violation != null) {
            // If the cached key made the signature, the signer still uses it,
            // so looking it up again would only fetch the same key for every
            // request.  As in the ordinary case below, only a signature that
            // does not match the key may have been made with a fresher copy
            // of it, unlike, e.g., one with an unsupported algorithm:
            const probe =
              cached && !refreshedKeyIds.has(keyId.href)
                ? await verifyRfc9421SignatureWithKey(
                    request,
                    sigInput,
                    sigBytes,
                    key,
                    span,
                    { [verificationObservation]: candidateObservation },
                  )
                : null;
            if (probe != null && !probe.verified && probe.mismatched) {
              // The cached key may be stale, e.g., a key since rotated to
              // a larger one, so look it up again without the cache once:
              logger.debug(
                "The cached key {keyId} is not allowed by the signature " +
                  "policy ({violation}); retrying with fresh key...",
                { keyId: sigInput.keyId, violation },
              );
              refreshedKeyIds.add(keyId.href);
              lookup = await lookUpKey(keyId, bypassKeyCacheReads(keyCache));
              keyLookups.set(keyId.href, lookup);
              continue;
            }
            logger.debug(
              "Failed to verify signature {signatureName}; the key {keyId} " +
                "is not allowed by the signature policy ({violation}).",
              { signatureName: sigName, keyId: sigInput.keyId, violation },
            );
            setFailure(policyRejectedResult(keyId, violation));
            break;
          }
          const result = await verifyRfc9421SignatureWithKey(
            request,
            sigInput,
            sigBytes,
            key,
            span,
            { [verificationObservation]: candidateObservation },
          );
          if (result.verified) {
            metricsContext.algorithm = result.algorithm;
            winning = { verified: true, key, signatureLabel: sigName };
            return key;
          }
          if (result.mismatched && cached && !refreshedKeyIds.has(keyId.href)) {
            // The cached key may be stale, so look it up again without the cache,
            // but only once for each key ID, and only for this signature; the
            // other signatures naming the same key use the fresh one:
            logger.debug(
              "Failed to verify with cached key {keyId}; retrying with fresh " +
                "key...",
              { keyId: sigInput.keyId },
            );
            refreshedKeyIds.add(keyId.href);
            lookup = await lookUpKey(keyId, bypassKeyCacheReads(keyCache));
            keyLookups.set(keyId.href, lookup);
            continue;
          }
          setFailure(invalidSignatureResult(keyId), result.algorithm);
          break;
        }
        if (!failure.verified && candidateObservation.check != null) {
          if (failure.reason.type === "keyFetchError") {
            candidateObservation.check.reason = failure.reason;
          } else if (failure.reason.type === "policy-rejected") {
            candidateObservation.check.reason = {
              type: "policy-rejected",
              violation: failure.reason.violation,
            };
          }
        }
        return null;
      },
    );
    if (winning != null) return winning;
  }

  metricsContext.algorithm = failureAlgorithm;
  return failure;
}

/**
 * A spec determiner for HTTP Message Signatures.
 * It determines the spec to use for signing requests.
 * It is used for double-knocking
 * (see <https://swicg.github.io/activitypub-http-signature/#how-to-upgrade-supported-versions>).
 * @since 1.6.0
 */
export interface HttpMessageSignaturesSpecDeterminer {
  /**
   * Determines the spec to use for signing requests.
   * @param origin The origin of the URL to make the request to.
   * @returns The spec to use for signing requests.
   */
  determineSpec(
    origin: string,
  ): HttpMessageSignaturesSpec | Promise<HttpMessageSignaturesSpec>;

  /**
   * Remembers the successfully used spec for the given origin.
   * @param origin The origin of the URL that was requested.
   * @param spec The spec to remember.
   */
  rememberSpec(
    origin: string,
    spec: HttpMessageSignaturesSpec,
  ): void | Promise<void>;
}

/**
 * The options for double-knock requests.
 * @since 1.6.0
 */
export interface DoubleKnockOptions {
  /**
   * The spec determiner to use for signing requests with double-knocking.
   */
  specDeterminer?: HttpMessageSignaturesSpecDeterminer;

  /**
   * The logging function to use for logging the request.
   * @param request The request to log.
   */
  log?: (request: Request) => void;

  /**
   * The request body as ArrayBuffer. If provided, avoids cloning the request body.
   * @since 1.7.7
   */
  body?: ArrayBuffer | null;

  /**
   * The OpenTelemetry tracer provider.  If omitted, the global tracer provider
   * is used.
   */
  tracerProvider?: TracerProvider;

  /**
   * An `AbortSignal` for cancellation.
   * @since 1.8.0
   */
  signal?: AbortSignal;

  /**
   * The maximum number of redirections to follow.
   * @default `20`
   * @since 2.2.0
   */
  maxRedirection?: number;

  /**
   * A function to validate a redirect URL before following it.  The function
   * can reject the redirect by throwing an error.
   * @param url The absolute redirect URL to validate.
   * @since 2.0.25
   */
  validateRedirect?: (url: string) => void | Promise<void>;
}

/**
 * Helper function to create a new Request for redirect handling.
 * @param request The original request.
 * @param location The redirect location.
 * @param body The request body as ArrayBuffer or null.
 * @param validateRedirect The function to validate the redirect URL.
 * @returns A new Request object for the redirect.
 */
async function createRedirectRequest(
  request: Request,
  location: string,
  body: ArrayBuffer | null,
  validateRedirect?: (url: string) => void | Promise<void>,
): Promise<Request> {
  const url = new URL(location, request.url);
  await validateRedirect?.(url.href);
  return new Request(url, {
    method: request.method,
    headers: request.headers,
    body,
    redirect: "manual",
    signal: request.signal,
    mode: request.mode,
    credentials: request.credentials,
    referrer: request.referrer,
    referrerPolicy: request.referrerPolicy,
    integrity: request.integrity,
    keepalive: request.keepalive,
    cache: request.cache,
  });
}

/** In-process hooks for scoped outbound delivery, outside the public options. */
export interface DoubleKnockObservation {
  fetch(request: Request, submit: () => Promise<Response>): Promise<Response>;
  response(response: Response, disposition: "final" | "intermediate"): void;
  error(
    phase: "signing" | "spec-lookup" | "post-response",
    error: unknown,
  ): void;
}

function observeDoubleKnockOperation<T>(
  observation: DoubleKnockObservation | undefined,
  phase: "signing" | "spec-lookup" | "post-response",
  operation: () => T | Promise<T>,
): T | Promise<T> {
  if (observation == null) return operation();
  try {
    return Promise.resolve(operation()).catch((error) => {
      observation.error(phase, error);
      throw error;
    });
  } catch (error) {
    observation.error(phase, error);
    throw error;
  }
}

function submitDoubleKnockRequest(
  session: PublicFetchSession,
  request: Request,
  signal: AbortSignal | undefined,
  observation: DoubleKnockObservation | undefined,
): Promise<Response> {
  const submit = () =>
    session.fetch(request, {
      // Since Bun has a bug that ignores the `Request.redirect` option,
      // to work around it we specify `redirect: "manual"` here too:
      // https://github.com/oven-sh/bun/issues/10754
      redirect: "manual",
      signal,
    });
  return observation == null ? submit() : observation.fetch(request, submit);
}

async function fetchDoubleKnockRequest(
  session: PublicFetchSession,
  request: Request,
  signedRequest: Request,
  signal: AbortSignal | undefined,
  observation?: DoubleKnockObservation,
): Promise<Response> {
  const maxAttempts =
    request.method === "GET" || request.method === "HEAD" ? 2 : 1;
  for (let attempt = 1; ; attempt++) {
    const alreadyAborted = getAbortedSignal(
      signal,
      request.signal,
      signedRequest.signal,
    );
    if (alreadyAborted != null) throw getAbortReason(alreadyAborted);
    try {
      return await submitDoubleKnockRequest(
        session,
        signedRequest,
        signal,
        observation,
      );
    } catch (error) {
      const abortedSignal = getAbortedSignal(
        signal,
        request.signal,
        signedRequest.signal,
      );
      if (abortedSignal != null) throw getAbortReason(abortedSignal);
      if (isAbortError(error)) {
        throw error;
      }
      if (attempt >= maxAttempts) throw createFetchError(request.url, error);
      await sleep(
        DOUBLE_KNOCK_TRANSPORT_RETRY_DELAY_MS,
        signal,
        request.signal,
        signedRequest.signal,
      );
    }
  }
}

function createFetchError(url: string, cause: unknown): FetchError {
  const message = cause instanceof Error ? cause.message : String(cause);
  const error = new FetchError(url, message);
  error.cause = cause;
  return error;
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

async function sleep(
  ms: number,
  ...signals: (AbortSignal | undefined)[]
): Promise<void> {
  const abortSignals = signals.filter((signal) => signal != null);
  const abortedSignal = getAbortedSignal(...abortSignals);
  if (abortedSignal != null) throw getAbortReason(abortedSignal);
  if (abortSignals.length < 1) {
    await new Promise<void>((resolve) => setTimeout(resolve, ms));
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const removeAbortListeners = () => {
      for (const signal of abortSignals) {
        signal.removeEventListener("abort", handleAbort);
      }
    };
    const timeout = setTimeout(() => {
      removeAbortListeners();
      resolve();
    }, ms);
    function handleAbort(event: Event) {
      clearTimeout(timeout);
      removeAbortListeners();
      reject(getAbortReason(event.currentTarget as AbortSignal));
    }
    for (const signal of abortSignals) {
      signal.addEventListener("abort", handleAbort, { once: true });
    }
  });
}

function getAbortedSignal(
  ...signals: (AbortSignal | undefined)[]
): AbortSignal | undefined {
  return signals.find((signal) => signal?.aborted);
}

function getAbortReason(signal: AbortSignal): unknown {
  return (
    signal.reason ??
    new DOMException("The operation was aborted.", "AbortError")
  );
}

/**
 * A key pair that signs HTTP requests.
 * @internal
 */
export interface HttpSigningIdentity {
  readonly keyId: URL;
  readonly privateKey: CryptoKeyLike;
}

/**
 * The identities to sign an HTTP request with, per HTTP signature scheme.
 * A request is signed only with the schemes that have an identity, and is
 * never retried with a scheme that has none.
 * @internal
 */
export interface HttpSigningPlan {
  /** The identity for HTTP Message Signatures (RFC 9421). */
  readonly rfc9421?: HttpSigningIdentity;
  /**
   * How many HTTP Message Signatures (RFC 9421) a request may carry, if
   * an explicit signing policy says so.  With `"first-match"`, a request
   * carries a single signature, so an `Accept-Signature` challenge that
   * asks for more than one is not answered.  If omitted, every signature
   * a challenge asks for is made.
   */
  readonly rfc9421Mode?: NonNullable<MultipleSigningPolicy<unknown>["mode"]>;
  /** The identity for HTTP Signatures (draft-cavage-http-signatures-12). */
  readonly draft?: HttpSigningIdentity;
}

/**
 * Turns a single identity into a plan that signs with it in both schemes,
 * as {@link doubleKnock} does, and leaves a plan as is.
 * @internal
 */
export function toHttpSigningPlan(
  signing: HttpSigningIdentity | HttpSigningPlan,
): HttpSigningPlan {
  return "keyId" in signing ? { rfc9421: signing, draft: signing } : signing;
}

function getPlanIdentity(
  plan: HttpSigningPlan,
  spec: HttpMessageSignaturesSpec,
): HttpSigningIdentity | undefined {
  return spec === "rfc9421" ? plan.rfc9421 : plan.draft;
}

/**
 * Whether the plan can actually sign with the spec.  Unlike
 * {@link getPlanIdentity}, which reflects only the signing policy, this also
 * accounts for draft-cavage being able to sign only with RSASSA-PKCS1-v1_5
 * keys.
 */
function canSignWith(
  plan: HttpSigningPlan,
  spec: HttpMessageSignaturesSpec,
): boolean {
  const identity = getPlanIdentity(plan, spec);
  return (
    identity != null &&
    (spec === "rfc9421" ||
      identity.privateKey.algorithm.name === "RSASSA-PKCS1-v1_5")
  );
}

function getOtherSpec(
  spec: HttpMessageSignaturesSpec,
): HttpMessageSignaturesSpec {
  return spec === "rfc9421" ? "draft-cavage-http-signatures-12" : "rfc9421";
}

/**
 * Opens a fetch session for a hop of a double-knock request.
 * @param url The URL of the hop.
 * @returns The session.  It must be closed.
 */
export type DoubleKnockOpenHop = (url: string) => Promise<PublicFetchSession>;

/**
 * The last hop of a double-knock request.
 */
interface DoubleKnockHop {
  /**
   * The final response.
   */
  readonly response: Response;

  /**
   * The session the final response was fetched with.  It is still open.
   */
  readonly session: PublicFetchSession;
}

/**
 * Performs a double-knock request to the given URL.  For the details of
 * double-knocking, see
 * <https://swicg.github.io/activitypub-http-signature/#how-to-upgrade-supported-versions>.
 * @param request The request to send.
 * @param identity The identity to use for signing the request.
 * @param options The options for double-knock requests.
 * @returns The response to the request.
 * @since 1.6.0
 */
export async function doubleKnock(
  request: Request,
  identity: { keyId: URL; privateKey: CryptoKeyLike },
  options: DoubleKnockOptions = {},
): Promise<Response> {
  const { response } = await doubleKnockCore(
    request,
    toHttpSigningPlan(identity),
    options,
    openGlobalFetchHop,
  );
  return response;
}

/**
 * Performs a double-knock request like {@link doubleKnock}, opening a session
 * for every hop with the given function, and passes the final response to
 * the given function.  The final session is closed after `consume` settles,
 * so `consume` must read or cancel the response body before it returns.
 * This is not exported from any entry point.
 * @param request The request to send.
 * @param signing The identity to use for signing the request, or the
 *                identities to use for each HTTP signature scheme.
 * @param options The options for double-knock requests.
 * @param openHop The function to open a session for each hop.  The session of
 *                a hop is closed before the next hop is opened.
 * @param consume The function to consume the final response.
 * @param observation The in-process transport/finality hooks, if registered.
 * @returns The value returned by `consume`.
 */
export async function doubleKnockScoped<T>(
  request: Request,
  signing: HttpSigningIdentity | HttpSigningPlan,
  options: DoubleKnockOptions,
  openHop: DoubleKnockOpenHop,
  consume: (response: Response) => Promise<T>,
  observation?: DoubleKnockObservation,
): Promise<T> {
  const { response, session } = await doubleKnockCore(
    request,
    toHttpSigningPlan(signing),
    options,
    openHop,
    observation,
  );
  try {
    return await consume(response);
  } catch (error) {
    getLogger(["fedify", "sig", "http"]).debug(
      "Failed to consume the response from {url}; closing the session: " +
        "{error}",
      { url: request.url, error },
    );
    throw error;
  } finally {
    await session.close();
  }
}

/**
 * A hop session for {@link doubleKnock}: it uses the global `fetch()` without
 * validating or pinning addresses, and its `close()` does nothing, so that
 * the final response can be returned to the caller.
 */
function openGlobalFetchHop(url: string): Promise<PublicFetchSession> {
  const sessionUrl = new URL(url);
  return Promise.resolve({
    get url() {
      return new URL(sessionUrl);
    },
    fetch: (input, init) => fetch(input, init),
    close: () => Promise.resolve(),
  });
}

function isRedirectResponse(response: Response): boolean {
  return (
    response.status >= 300 &&
    response.status < 400 &&
    response.headers.has("Location")
  );
}

/**
 * Starts cancelling the body of a response that is not passed to the caller,
 * without waiting for it to settle.  The cancellation of a branch of a tee
 * (e.g., a body cloned by a fetch mock) settles only after the other branch
 * is cancelled too, per the Streams standard, so awaiting it could block
 * forever.  Failures are only logged.
 */
function cancelResponseBody(response: Response, url: string): void {
  response.body?.cancel().catch((error) => {
    getLogger(["fedify", "sig", "http"]).debug(
      "Failed to cancel the response body from {url}: {error}",
      { url, error },
    );
  });
}

async function doubleKnockCore(
  request: Request,
  plan: HttpSigningPlan,
  options: DoubleKnockOptions,
  openHop: DoubleKnockOpenHop,
  observation?: DoubleKnockObservation,
): Promise<DoubleKnockHop> {
  const { specDeterminer, log, tracerProvider, signal } = options;
  if (plan.rfc9421 == null && plan.draft == null) {
    throw new TypeError("No identity to sign the request with.");
  }
  signal?.throwIfAborted();
  const signWith = (
    target: Request,
    spec: HttpMessageSignaturesSpec,
    rfc9421?: Rfc9421SignRequestOptions,
  ): Promise<Request> => {
    const identity = getPlanIdentity(plan, spec)!;
    return signRequest(target, identity.privateKey, identity.keyId, {
      spec,
      tracerProvider,
      body,
      ...(rfc9421 == null ? {} : { rfc9421 }),
    });
  };
  const maximumRedirection = options.maxRedirection ?? DEFAULT_MAX_REDIRECTION;
  const visited = new Set<string>();

  // Get the request body once at the top level to avoid multiple clones
  const body =
    options.body !== undefined
      ? options.body
      : request.method !== "GET" && request.method !== "HEAD"
        ? await request.clone().arrayBuffer()
        : null;

  let session = await openHop(request.url);
  try {
    for (let redirected = 0; ; redirected++) {
      visited.add(request.url);
      const origin = new URL(request.url).origin;
      const determinedSpec: HttpMessageSignaturesSpec =
        specDeterminer == null
          ? "rfc9421"
          : await observeDoubleKnockOperation(observation, "spec-lookup", () =>
              specDeterminer.determineSpec(origin),
            );
      // A spec that the policy disables is ignored, and is not overwritten
      // either, since it may become usable again once the policy changes:
      const rememberable = getPlanIdentity(plan, determinedSpec) != null;
      // Only RSASSA-PKCS1-v1_5 keys can sign with draft-cavage, so other keys
      // start with RFC 9421, whatever spec the origin remembers; the spec
      // they succeed with is remembered as usual.  A spec without any identity
      // is never chosen, so that signing fails with a meaningful error:
      const firstTrySpec =
        canSignWith(plan, determinedSpec) ||
        getPlanIdentity(plan, getOtherSpec(determinedSpec)) == null
          ? determinedSpec
          : getOtherSpec(determinedSpec);
      const rememberSpec = (spec: HttpMessageSignaturesSpec) =>
        observeDoubleKnockOperation(observation, "post-response", () =>
          rememberable
            ? (specDeterminer?.rememberSpec(origin, spec) ?? Promise.resolve())
            : Promise.resolve(),
        );
      signal?.throwIfAborted();
      let signedRequest = await observeDoubleKnockOperation(
        observation,
        "signing",
        () => signWith(request, firstTrySpec),
      );
      signal?.throwIfAborted();
      log?.(signedRequest);
      let response = await fetchDoubleKnockRequest(
        session,
        request,
        signedRequest,
        signal,
        observation,
      );
      const firstRedirected = isRedirectResponse(response);
      if (
        !firstRedirected &&
        // FIXME: Temporary hotfix for Mastodon RFC 9421 implementation bug (as of 2025-06-19).
        // Some Mastodon servers (including mastodon.social) are running bleeding edge versions
        // with RFC 9421 support that have a bug causing 500 Internal Server Error when receiving
        // RFC 9421 signatures. This extends double-knocking to 5xx errors as a workaround,
        // allowing fallback to draft-cavage signatures. This should be reverted once Mastodon
        // fixes their RFC 9421 implementation and affected servers are updated.
        (response.status === 400 ||
          response.status === 401 ||
          response.status > 401)
      ) {
        const logger = getLogger(["fedify", "sig", "http"]);

        // RFC 9421 §5: If the response includes an Accept-Signature header,
        // attempt a challenge-driven retry before falling back to spec-swap.
        const acceptSigHeader = response.headers.get("Accept-Signature");
        const challengeIdentity = plan.rfc9421;
        const localAlg =
          challengeIdentity == null
            ? null
            : getRfc9421Algorithm(challengeIdentity.privateKey);
        if (
          acceptSigHeader != null &&
          challengeIdentity != null &&
          localAlg != null
        ) {
          const entries = validateAcceptSignature(
            parseAcceptSignature(acceptSigHeader),
            request,
          );
          const localKeyId = challengeIdentity.keyId.href;
          const compatible = entries.flatMap((entry) => {
            const rfc9421 = fulfillAcceptSignature(entry, localKeyId, localAlg);
            return rfc9421 == null ? [] : [{ entry, rfc9421 }];
          });
          // RFC 9421 §5: "The target message of an Accept-Signature field MUST
          // include all labeled signatures indicated in the Accept-Signature
          // field."  We therefore accumulate every compatible entry's signature
          // into challengeRequest before sending a single retry, rather than
          // stopping at the first success.  A policy that allows a single
          // signature therefore cannot answer a challenge that asks for more,
          // whether or not the local key could make all of them, since
          // answering only some of them does not fulfill the challenge:
          const declined =
            plan.rfc9421Mode === "first-match" && entries.length > 1;
          if (declined) {
            logger.debug(
              "Not answering the Accept-Signature challenge, which asks for " +
                "{count} signatures, since the signature policy allows only " +
                "one HTTP Message Signature per request.",
              { count: entries.length },
            );
          }
          let fulfilled = false;
          let challengeRequest: Request | undefined;
          for (const { entry, rfc9421 } of declined ? [] : compatible) {
            signal?.throwIfAborted();
            logger.debug(
              "Received Accept-Signature challenge; accumulating " +
                "label {label} and components {components}.",
              { label: rfc9421.label, components: rfc9421.components },
            );
            try {
              // Pass the previously-signed request so that Signature-Input /
              // Signature headers are appended to rather than overwritten.
              challengeRequest = await signWith(
                challengeRequest ?? request,
                "rfc9421",
                rfc9421,
              );
              fulfilled = true;
            } catch (error) {
              logger.debug(
                "Failed to fulfill Accept-Signature challenge entry " +
                  "{label}: {error}",
                { label: entry.label, error },
              );
            }
          }
          if (fulfilled && challengeRequest != null) {
            observation?.response(response, "intermediate");
            signal?.throwIfAborted();
            // The challenge retry stays on the current validated hop.
            cancelResponseBody(response, request.url);
            signedRequest = challengeRequest;
            log?.(signedRequest);
            response = await submitDoubleKnockRequest(
              session,
              signedRequest,
              signal,
              observation,
            );
          }
          if (fulfilled && !isRedirectResponse(response)) {
            if (response.status < 300) {
              observation?.response(response, "final");
              await rememberSpec("rfc9421");
              return { response, session };
            }
            if (response.status !== 400 && response.status !== 401) {
              observation?.response(response, "final");
              return { response, session };
            }
          }
          // Otherwise use the legacy fallback, or follow the redirect below.
        }

        const spec = getOtherSpec(firstTrySpec);
        // The draft-cavage fallback can sign only with RSASSA-PKCS1-v1_5 keys,
        // and neither spec is retried when the policy disables it:
        if (!isRedirectResponse(response) && !canSignWith(plan, spec)) {
          logger.debug(
            "Failed to verify with the spec {spec} ({status} {statusText}); " +
              "not retrying with spec {secondSpec}, which cannot be used for " +
              "signing.",
            {
              spec: firstTrySpec,
              secondSpec: spec,
              status: response.status,
              statusText: response.statusText,
            },
          );
        } else if (!isRedirectResponse(response)) {
          observation?.response(response, "intermediate");
          // verification failed; retry with the other spec of HTTP Signatures
          // (double-knocking; see https://swicg.github.io/activitypub-http-signature/#how-to-upgrade-supported-versions)
          getLogger(["fedify", "sig", "http"]).debug(
            "Failed to verify with the spec {spec} ({status} {statusText}); retrying with spec {secondSpec}... (double-knocking)",
            {
              spec: firstTrySpec,
              secondSpec: spec,
              status: response.status,
              statusText: response.statusText,
            },
          );
          // The retry goes to the same URL, so it uses the same session:
          cancelResponseBody(response, request.url);
          signal?.throwIfAborted();
          signedRequest = await observeDoubleKnockOperation(
            observation,
            "signing",
            () => signWith(request, spec),
          );
          signal?.throwIfAborted();
          log?.(signedRequest);
          response = await fetchDoubleKnockRequest(
            session,
            request,
            signedRequest,
            signal,
            observation,
          );
          if (
            !isRedirectResponse(response) &&
            response.status !== 400 &&
            response.status !== 401
          ) {
            observation?.response(response, "final");
            await rememberSpec(spec);
          }
        }
      } else if (!firstRedirected) {
        observation?.response(response, "final");
        await rememberSpec(firstTrySpec);
      }
      if (!isRedirectResponse(response)) {
        observation?.response(response, "final");
        return { response, session };
      }

      // Follow redirects manually to get the final URL.  The current hop is
      // closed before the next one is validated and opened:
      observation?.response(response, "intermediate");
      cancelResponseBody(response, request.url);
      await session.close();
      if (redirected >= maximumRedirection) {
        throw new FetchError(
          request.url,
          `Too many redirections (${redirected + 1})`,
        );
      }
      const location = response.headers.get("Location")!;
      const redirectRequest = await createRedirectRequest(
        request,
        location,
        body,
        options.validateRedirect,
      );
      if (visited.has(redirectRequest.url)) {
        throw new FetchError(
          request.url,
          `Redirect loop detected: ${redirectRequest.url}`,
        );
      }
      request = redirectRequest;
      session = await openHop(request.url);
    }
  } catch (error) {
    // The session may already be closed; closing it again does nothing:
    try {
      await session.close();
    } catch (closeError) {
      getLogger(["fedify", "sig", "http"]).debug(
        "Failed to close the session for {url}: {error}",
        { url: request.url, error: closeError },
      );
    }
    throw error;
  }
}

/**
 * Performs a timing-safe equality comparison between two `Uint8Array` values.
 *
 * This function is designed to take a constant amount of time to execute,
 * dependent only on the length of the longer of the two arrays,
 * regardless of where the first difference in bytes occurs. This helps
 * prevent timing attacks.
 *
 * @param a The first bytes.
 * @param b The second bytes.
 * @returns `true` if the arrays are of the same length and contain the same
 *          bytes, `false` otherwise.
 * @since 1.6.0
 */
export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  const lenA = a.length;
  const lenB = b.length;
  const commonLength = Math.max(lenA, lenB);
  let result = 0;

  // Perform byte-wise XOR comparison for the length of the longer array.
  // If one array is shorter, its out-of-bounds "bytes" are treated as 0 for the comparison.
  // All byte differences are accumulated into the `result` using bitwise OR.
  for (let i = 0; i < commonLength; i++) {
    const byteA = i < lenA ? a[i] : 0;
    const byteB = i < lenB ? b[i] : 0;
    result |= byteA ^ byteB;
  }

  // Incorporate the length difference into the result.
  // If lengths are different, (lenA ^ lenB) will be non-zero, making `result` non-zero.
  // This ensures that arrays are only considered equal if both their contents
  // (up to their respective lengths) and their lengths are identical.
  result |= lenA ^ lenB;

  // `result` will be 0 if and only if all XORed byte pairs were 0 AND lengths were equal.
  return result === 0;
}

// cSpell: ignore keyid
