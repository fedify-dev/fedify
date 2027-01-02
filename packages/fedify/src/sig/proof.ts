import {
  type InboxSignatureCheck,
  observeAttempt,
  observeCheck,
  triedKey,
  verificationObservation,
  type VerificationObservationOptions,
} from "./verification.ts";
import {
  Activity,
  DataIntegrityProof,
  getTypeId,
  Multikey,
  type Object,
} from "@fedify/vocab";
import {
  type CryptoKeyLike,
  type DocumentLoader,
  encodeMultibase,
  formatIri,
  fromCompatibleEf61Id,
  getDocumentLoader,
  getFe34Origin,
  isTransientFetchError,
  parseGatewayUrl,
  parseIri,
  type PortableObjectVerifier,
  type RemoteDocument,
} from "@fedify/vocab-runtime";
import { asCryptoKey } from "@fedify/vocab-runtime/internal";
import {
  getPortableActorGateways,
  markAuthenticatedContextLoader,
  registerDocumentLoaderWrapper,
} from "@fedify/vocab-runtime/internal/jsonld-cache";
import {
  createSnapshotContextLoader,
  type PortableDocumentBinding,
  portableDocumentBinding,
} from "@fedify/vocab-runtime/internal/portable-dereference";
import {
  isPlainJsonTree,
  retainSignedRepresentation,
} from "@fedify/vocab-runtime/internal/signed-representation";
import jsonld from "@fedify/vocab-runtime/jsonld";
import { getLogger } from "@logtape/logtape";
import {
  type MeterProvider,
  SpanStatusCode,
  trace,
  type TracerProvider,
} from "@opentelemetry/api";
import { encodeHex } from "byte-encodings/hex";
import serialize from "json-canon";
import metadata from "../../deno.json" with { type: "json" };
import { normalizeOutgoingActivityJsonLd } from "../compat/outgoing-jsonld.ts";
import { preloadedOnlyDocumentLoader } from "../compat/preloaded-context-loader.ts";
import {
  getDurationMs,
  getFederationMetrics,
  measureSignatureKeyFetch,
  type ObjectIntegrityProofMetricCryptosuite,
  type SignatureVerificationResult,
} from "../federation/metrics.ts";
import {
  bypassKeyCacheReads,
  fetchKey,
  type FetchKeyErrorResult,
  type FetchKeyResult,
  type KeyCache,
  validateCryptoKey,
} from "./key.ts";
import { getNormalizationContextLoader } from "./ld.ts";
import { getPortableDid, isPortableId } from "./portable-key-id.ts";
import {
  getVerificationPolicy,
  type SignaturePolicy,
  type SignaturePolicyViolation,
} from "./policy.ts";
import { getDefaultPortableObjectVerifier } from "../utils/portable-verifier.ts";

/**
 * Known Object Integrity Proof `cryptosuite` values, used to keep
 * `object_integrity_proofs.cryptosuite` on a bounded set of spec-defined
 * string values.  Fedify currently signs and verifies only
 * `eddsa-jcs-2022`; other values come in only from external proofs and are
 * dropped from the metric attribute to avoid attacker-controlled
 * cardinality.
 */
const OIP_KNOWN_CRYPTOSUITES = new Set<string>([
  "eddsa-jcs-2022",
] satisfies readonly ObjectIntegrityProofMetricCryptosuite[]);

const logger = getLogger(["fedify", "sig", "proof"]);
const SECURITY_NAMESPACE = "https://w3id.org/security#";
const SECURITY_PROOF = `${SECURITY_NAMESPACE}proof`;
const SECURITY_PROOF_VALUE = `${SECURITY_NAMESPACE}proofValue`;
const DATA_INTEGRITY_PROOF = `${SECURITY_NAMESPACE}DataIntegrityProof`;
const SECURITY_VERIFICATION_METHOD = `${SECURITY_NAMESPACE}verificationMethod`;
const SECURITY_EXPIRATION = `${SECURITY_NAMESPACE}expiration`;
const SECURITY_DOMAIN = `${SECURITY_NAMESPACE}domain`;
const SECURITY_CHALLENGE = `${SECURITY_NAMESPACE}challenge`;
const SECURITY_NONCE = `${SECURITY_NAMESPACE}nonce`;
const SECURITY_PREVIOUS_PROOF = `${SECURITY_NAMESPACE}previousProof`;
const supportedCryptosuite = "eddsa-jcs-2022";

/**
 * Checks if the given JSON-LD document has a DataIntegrityProof-like object,
 * without fully deserializing it into vocabulary classes.
 * @param jsonLd The JSON-LD document to check.
 * @returns `true` if the document has a proof-like object; `false` otherwise.
 * @since 2.2.0
 */
export function hasProofLike(jsonLd: unknown): boolean {
  if (typeof jsonLd !== "object" || jsonLd == null) return false;
  const record = jsonLd as Record<string, unknown>;
  const proof = record.proof ?? record["https://w3id.org/security#proof"];

  const getField = (
    source: Record<string, unknown>,
    compact: string,
    expanded: string,
  ): unknown => source[compact] ?? source[expanded];

  const isReference = (value: unknown): boolean => {
    if (typeof value === "string") return true;
    if (Array.isArray(value)) return value.some(isReference);
    return (
      typeof value === "object" &&
      value != null &&
      (("id" in value && typeof value.id === "string") ||
        ("@id" in value && typeof value["@id"] === "string") ||
        ("@value" in value && typeof value["@value"] === "string"))
    );
  };

  const hasType = (value: unknown): boolean => {
    if (typeof value === "string") {
      return (
        value === "DataIntegrityProof" ||
        value === "https://w3id.org/security#DataIntegrityProof"
      );
    }
    if (Array.isArray(value)) return value.some(hasType);
    return false;
  };

  const isProofLike = (value: unknown): boolean => {
    if (typeof value !== "object" || value == null) return false;
    const proofRecord = value as Record<string, unknown>;
    return (
      hasType(proofRecord.type ?? proofRecord["@type"]) &&
      isReference(
        getField(
          proofRecord,
          "verificationMethod",
          "https://w3id.org/security#verificationMethod",
        ),
      ) &&
      isReference(
        getField(
          proofRecord,
          "proofPurpose",
          "https://w3id.org/security#proofPurpose",
        ),
      ) &&
      isReference(
        getField(
          proofRecord,
          "proofValue",
          "https://w3id.org/security#proofValue",
        ),
      )
    );
  };

  return Array.isArray(proof) ? proof.some(isProofLike) : isProofLike(proof);
}

/**
 * Options for {@link createProof}.
 * @since 0.10.0
 */
export interface CreateProofOptions {
  /**
   * The context loader for loading remote JSON-LD contexts.
   */
  contextLoader?: DocumentLoader;

  /**
   * The JSON-LD context to use for serializing the object to sign.
   */
  context?:
    | string
    | Record<string, string>
    | (string | Record<string, string>)[];

  /**
   * The time when the proof was created.  If not specified, the current time
   * will be used.
   */
  created?: Temporal.Instant;
}

/**
 * The outcome of {@link createProofInternal}: the proof, and the secured JSON
 * document that the proof covers when Fedify was able to capture one.
 */
interface CreatedProof {
  jsonLd: unknown;
  readonly proof: DataIntegrityProof;
  /**
   * The complete secured JSON document, or `null` when it could not be
   * captured with certainty.  It is the exact JSON value the signer hashed,
   * plus the proof that was computed over it, so removing its direct `proof`
   * member reproduces the signing input byte for byte.
   */
  readonly securedDocument: Record<string, unknown> | null;
}

function isJsonMap(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value != null && !Array.isArray(value);
}

/**
 * Assembles the secured JSON document from the bytes that were just signed.
 *
 * The document is not re-derived from the vocabulary object: it is
 * `compactMsg`, the value whose JCS form was hashed, with the serialized
 * proof added.  Every part of it is then checked against the digests and the
 * signature that {@link createProofInternal} produced, so a document that is
 * returned verifies under the map-local compound-proof profile by
 * construction.  Anything that does not check out yields `null`, and the
 * caller simply does not retain a representation.
 */
async function captureSecuredDocument(
  proof: DataIntegrityProof,
  compactMsg: unknown,
  msgCanon: string,
  proofCanon: string,
  proofValue: string,
  contextLoader: DocumentLoader | undefined,
): Promise<Record<string, unknown> | null> {
  if (!isJsonMap(compactMsg)) return null;
  const documentContext = compactMsg["@context"];
  // A secured child has to carry its own context; without one it cannot be
  // extracted from a parent document and verified on its own.
  if (documentContext == null) return null;
  if (globalThis.Object.hasOwn(compactMsg, "proof")) return null;
  try {
    const proofJson = await proof.toJsonLd({
      format: "compact",
      contextLoader,
      context: documentContext as
        | string
        | Record<string, string>
        | (string | Record<string, string>)[],
    });
    if (!isJsonMap(proofJson)) return null;
    const { proofValue: serializedProofValue, ...proofConfiguration } =
      proofJson;
    if (serializedProofValue !== proofValue) return null;
    if (serialize(proofConfiguration) !== proofCanon) return null;
    const securedDocument: Record<string, unknown> = {
      ...structuredClone(compactMsg),
      proof: structuredClone(proofJson),
    };
    const { proof: _embeddedProof, ...unsecuredDocument } = securedDocument;
    if (serialize(unsecuredDocument) !== msgCanon) return null;
    // A document that is too large or too deep to validate cannot be
    // retained.  Signing still succeeds; only the representation is dropped.
    if (!isPlainJsonTree(securedDocument)) return null;
    return securedDocument;
  } catch (error) {
    logger.debug(
      "Failed to capture the secured JSON document for a created proof; " +
        "the signed object will not preserve its representation when it is " +
        "embedded in another object.\n{error}",
      { error },
    );
    return null;
  }
}

async function createProofInternal(
  object: Object,
  privateKey: CryptoKeyLike,
  keyId: URL,
  { contextLoader, context, created }: CreateProofOptions = {},
  /**
   * Whether to assemble the secured JSON document.  Only `signObject()` needs
   * it, and only when it can retain it, so `createProof()` skips the extra
   * serialization.
   */
  capture = false,
): Promise<CreatedProof> {
  validateCryptoKey(privateKey, "private");
  if (privateKey.algorithm.name !== "Ed25519") {
    throw new TypeError("Unsupported algorithm: " + privateKey.algorithm.name);
  }
  // Only serialized below, so it needs no portable object verifier:
  const objectWithoutProofs = object.clone(
    { proofs: [] },
    {
      verifyPortableObject: undefined,
    },
  );
  let compactMsg = await objectWithoutProofs.toJsonLd({
    format: "compact",
    contextLoader,
    context,
  });
  compactMsg = await normalizeOutgoingActivityJsonLd(
    compactMsg,
    contextLoader,
    // An embedded secured child is signed as it stands; rewriting anything
    // inside it here would sign bytes that differ from the child's own
    // signing input.
    { preserveNestedSecuredDocuments: true },
  );
  const msgCanon = serialize(compactMsg);
  const encoder = new TextEncoder();
  const msgBytes = encoder.encode(msgCanon);
  const msgDigest = await crypto.subtle.digest("SHA-256", msgBytes);
  created ??= Temporal.Now.instant();
  const proofConfig = {
    // oxlint-disable-next-line typescript/no-explicit-any
    "@context": (compactMsg as any)["@context"],
    type: "DataIntegrityProof",
    cryptosuite: "eddsa-jcs-2022",
    verificationMethod: keyId.href,
    proofPurpose: "assertionMethod",
    created: created.toString(),
  };
  const proofCanon = serialize(proofConfig);
  const proofBytes = encoder.encode(proofCanon);
  const proofDigest = await crypto.subtle.digest("SHA-256", proofBytes);
  const digest = new Uint8Array(proofDigest.byteLength + msgDigest.byteLength);
  digest.set(new Uint8Array(proofDigest), 0);
  digest.set(new Uint8Array(msgDigest), proofDigest.byteLength);
  const sig = new Uint8Array(
    await crypto.subtle.sign("Ed25519", asCryptoKey(privateKey), digest),
  );
  const proof = new DataIntegrityProof({
    cryptosuite: "eddsa-jcs-2022",
    verificationMethod: keyId,
    proofPurpose: "assertionMethod",
    created,
    proofValue: sig,
  });
  const securedDocument = capture
    ? await captureSecuredDocument(
        proof,
        compactMsg,
        msgCanon,
        proofCanon,
        new TextDecoder().decode(encodeMultibase("base58btc", sig)),
        contextLoader,
      )
    : null;
  return { proof, securedDocument, jsonLd: compactMsg };
}

/**
 * Creates a proof for the given object.
 * @param object The object to create a proof for.
 * @param privateKey The private key to sign the proof with.
 * @param keyId The key ID to use in the proof. It will be used by the verifier.
 * @param options Additional options.  See also {@link CreateProofOptions}.
 * @returns The created proof.
 * @throws {TypeError} If the private key is invalid or unsupported.
 * @since 0.10.0
 */
export async function createProof(
  object: Object,
  privateKey: CryptoKeyLike,
  keyId: URL,
  options: CreateProofOptions = {},
): Promise<DataIntegrityProof> {
  const { proof } = await createProofInternal(
    object,
    privateKey,
    keyId,
    options,
  );
  return proof;
}

function getJsonLdContextKey(value: unknown): string {
  const context =
    typeof value === "object" && value != null && !Array.isArray(value)
      ? ((value as Record<string, unknown>)["@context"] ?? null)
      : null;
  return JSON.stringify(sortJsonKeys(context));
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

/**
 * Options for {@link signObject}.
 * @since 0.10.0
 */
export interface SignObjectOptions extends CreateProofOptions {
  /**
   * The document loader for loading remote JSON-LD documents.
   */
  documentLoader?: DocumentLoader;

  /**
   * The OpenTelemetry tracer provider.  If omitted, the global tracer provider
   * is used.
   * @since 1.3.0
   */
  tracerProvider?: TracerProvider;
}

/**
 * Signs the given object with the private key and returns the signed object.
 * @param object The object to create a proof for.
 * @param privateKey The private key to sign the proof with.
 * @param keyId The key ID to use in the proof. It will be used by the verifier.
 * @param options Additional options.  See also {@link SignObjectOptions}.
 * @returns The signed object.
 * @throws {TypeError} If the private key is invalid or unsupported.
 * @since 0.10.0
 */
export async function signObject<T extends Object>(
  object: T,
  privateKey: CryptoKeyLike,
  keyId: URL,
  options: SignObjectOptions = {},
): Promise<T> {
  const tracerProvider = options.tracerProvider ?? trace.getTracerProvider();
  const tracer = tracerProvider.getTracer(metadata.name, metadata.version);
  return await tracer.startActiveSpan(
    "object_integrity_proofs.sign",
    {
      attributes: { "activitypub.object.type": getTypeId(object).href },
    },
    async (span) => {
      try {
        if (object.id != null) {
          span.setAttribute("activitypub.object.id", object.id.href);
        }
        const { proof, jsonLd, securedDocument } = await createProofInternal(
          object,
          privateKey,
          keyId,
          options,
          true,
        );
        // Existing proofs only cover the current serialization if the object
        // is serialized with the same context.  A restored document may retain
        // an older context, and appending to its proofs would leave an invalid
        // proof alongside the new one.
        const existingProofs: DataIntegrityProof[] = [];
        let hasProofs = object.proofIds.length > 0;
        if (!hasProofs) {
          for await (const _ of object.getProofs(options)) {
            hasProofs = true;
            break;
          }
        }
        if (hasProofs) {
          let sameContext = true;
          if (options.context == null) {
            const originalJsonLd = await object.toJsonLd({
              contextLoader: options.contextLoader,
            });
            sameContext =
              getJsonLdContextKey(originalJsonLd) ===
              getJsonLdContextKey(jsonLd);
          }
          if (sameContext) {
            for await (const existingProof of object.getProofs(options)) {
              existingProofs.push(existingProof);
            }
          }
        }
        if (span.isRecording()) {
          if (proof.cryptosuite != null) {
            span.setAttribute(
              "object_integrity_proofs.cryptosuite",
              proof.cryptosuite,
            );
          }
          if (proof.verificationMethodId != null) {
            span.setAttribute(
              "object_integrity_proofs.key_id",
              proof.verificationMethodId.href,
            );
          }
          if (proof.proofValue != null) {
            span.setAttribute(
              "object_integrity_proofs.signature",
              encodeHex(proof.proofValue),
            );
          }
        }
        const signed = object.clone(
          {
            proofs: [...existingProofs, proof],
          },
          {
            // A clone does not inherit the default verifier, so keep it:
            verifyPortableObject: getDefaultPortableObjectVerifier(object),
          },
        ) as T;
        if (securedDocument != null && existingProofs.length < 1) {
          // Retain the secured JSON document so that embedding this object in
          // another object's typed property emits the exact bytes its proof
          // covers instead of reconstructing it under the parent's context.
          retainSignedRepresentation(signed, securedDocument);
        } else if (existingProofs.length > 0) {
          logger.debug(
            "The object {objectId} already had {proofCount} proof(s), so its " +
              "signed representation is not retained for embedding; the " +
              "map-local compound-proof profile accepts exactly one direct " +
              "proof per map.",
            { objectId: object.id?.href, proofCount: existingProofs.length },
          );
        }
        return signed;
      } catch (error) {
        span.setStatus({ code: SpanStatusCode.ERROR, message: String(error) });
        throw error;
      } finally {
        span.end();
      }
    },
  );
}

/**
 * Options for {@link verifyProof}.
 * @since 0.10.0
 */
export interface VerifyProofOptions extends VerificationObservationOptions {
  /**
   * The security domain expected by the verifier.  When specified, it must
   * contain the same strings as the proof's `domain` option.
   * @since 2.4.0
   */
  domain?: string | readonly string[];

  /**
   * The challenge expected by the verifier.  When specified, it must exactly
   * match the proof's `challenge` option.
   * @since 2.4.0
   */
  challenge?: string;

  /**
   * The context loader for loading remote JSON-LD contexts.
   */
  contextLoader?: DocumentLoader;

  /**
   * The document loader for loading remote JSON-LD documents.
   */
  documentLoader?: DocumentLoader;

  /**
   * The key cache to use for caching public keys.
   * @since 0.12.0
   */
  keyCache?: KeyCache;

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
   * The signature policy that decides which proofs are accepted.  Only
   * the `verify` direction of its `objectIntegrityProofs` entry is used.
   * If it is `false`, no proof is accepted; otherwise, a proof whose
   * `cryptosuite` is not allowed is rejected like an unsupported proof.
   * When an object has several proofs, e.g., a proof set, such a proof is
   * skipped instead, so the object is verified if its other proofs
   * authenticate all of its attributions, while a proof that is allowed but
   * fails to verify still fails the object.  An object whose proofs are all
   * skipped is not verified.
   *
   * If omitted, every proof Fedify can verify is accepted.
   * @since 2.5.0
   */
  signaturePolicy?: SignaturePolicy;
}

/**
 * Checks an Object Integrity Proof against the signature policy.
 * @returns `null` if the proof is allowed, or why it is not.
 */
function checkProofPolicy(
  policy: SignaturePolicy | undefined,
  cryptosuite: string | null,
): SignaturePolicyViolation | null {
  const verify = getVerificationPolicy(policy, "objectIntegrityProofs");
  if (verify === false) return "scheme-disabled";
  if (verify == null) return null;
  return cryptosuite != null &&
    (verify.allow as readonly string[]).includes(cryptosuite)
    ? null
    : "algorithm-not-allowed";
}

/**
 * Whether a proof is well-formed apart from its cryptosuite, so that it may
 * be skipped when its cryptosuite is unsupported or not allowed, rather than
 * failing the object: it names a cryptosuite, a verification method, and
 * the `assertionMethod` purpose.  [FEP-8b32] lets a verifier ignore a proof
 * of an unsupported cryptosuite, while [Data Integrity] requires
 * the `cryptosuite` of a proof and errors for a document that does not
 * conform.
 *
 * [FEP-8b32]: https://w3id.org/fep/8b32
 * [Data Integrity]: https://www.w3.org/TR/vc-data-integrity/
 */
function hasSkippableProofShape(proof: DataIntegrityProof): boolean {
  const cryptosuite: unknown = proof.cryptosuite;
  return (
    typeof cryptosuite === "string" &&
    cryptosuite.trim() !== "" &&
    proof.verificationMethodId != null &&
    proof.proofPurpose === "assertionMethod"
  );
}

/**
 * Whether a proof of a proof set that fails to verify is skipped because of
 * the signature policy, rather than failing the object: either Object
 * Integrity Proofs are disabled, or the proof is well-formed and its
 * cryptosuite is not allowed.
 */
function isSkippedByProofPolicy(
  policy: SignaturePolicy | undefined,
  proof: DataIntegrityProof,
): boolean {
  const violation = checkProofPolicy(policy, proof.cryptosuite ?? null);
  return (
    violation === "scheme-disabled" ||
    (violation != null && hasSkippableProofShape(proof))
  );
}

/**
 * Options for {@link verifyPortableObjectProof}.
 * @since 2.4.0
 */
export interface VerifyPortableObjectProofOptions extends VerifyProofOptions {}

/**
 * The reason why {@link verifyPortableObjectProof} could not verify a portable
 * object proof.
 * @since 2.4.0
 */
export type VerifyPortableObjectProofFailureReason =
  | {
      /**
       * The document has neither a portable `ap:` or `ap+ef61:` ID nor an
       * FEP-ef61 compatible identifier.
       */
      readonly type: "notPortableObject";
    }
  | {
      /**
       * The document is a portable collection without an Object Integrity
       * Proof.  Its trust policy is outside this verifier.
       */
      readonly type: "unsecuredCollection";
    }
  | {
      /** The portable document is a core type outside FEP-ef61 proof policy. */
      readonly type: "unsupportedObjectType";
      /** The FEP-2277 core type of the document. */
      readonly objectType: "verificationMethod" | "publicKey" | "link";
    }
  | {
      /** A portable actor, activity, or object has no proof. */
      readonly type: "missingProof";
    }
  | {
      /**
       * {@link VerifyProofOptions.signaturePolicy} rejected the proofs:
       * either Object Integrity Proofs are disabled for verification
       * (`"scheme-disabled"`), or it allows the cryptosuite of none of
       * the proofs (`"algorithm-not-allowed"`).  Proofs whose cryptosuite
       * the policy does not allow are skipped if another proof is allowed.
       * @since 2.5.0
       */
      readonly type: "policy-rejected";
      readonly violation: "scheme-disabled" | "algorithm-not-allowed";
    }
  | {
      /**
       * A portable actor's `gateways` is missing or empty, or has an item that
       * is not an HTTP(S) URI with an empty path, query, and fragment.
       * The document is rejected before its proofs are verified, so this
       * reason does not mean that the proofs are valid.
       */
      readonly type: "invalidGateways";
    }
  | {
      /** The proof is malformed, unsupported, or cryptographically invalid. */
      readonly type: "invalidProof";
      /** The zero-based index of the invalid proof. */
      readonly proofIndex: number;
    }
  | {
      /** The proof's verification method is not a valid DID URL. */
      readonly type: "unsupportedVerificationMethod";
      /** The zero-based index of the proof. */
      readonly proofIndex: number;
      /** The unsupported verification method. */
      readonly verificationMethod: URL;
    }
  | {
      /** The verification method DID does not match the portable ID authority. */
      readonly type: "verificationMethodMismatch";
      /** The zero-based index of the proof. */
      readonly proofIndex: number;
      /** The portable object ID. */
      readonly objectId: URL;
      /** The mismatching verification method. */
      readonly verificationMethod: URL;
    };

/**
 * The detailed result of {@link verifyPortableObjectProof}.
 * @since 2.4.0
 */
export type VerifyPortableObjectProofResult =
  | {
      /** Whether every Object Integrity Proof was verified. */
      readonly verified: true;
      /** The public keys used by the verified proofs, in proof order. */
      readonly keys: readonly Multikey[];
    }
  | {
      /** Whether every Object Integrity Proof was verified. */
      readonly verified: false;
      /** Why portable proof verification did not succeed. */
      readonly reason: VerifyPortableObjectProofFailureReason;
    };

/**
 * Verifies the given proof for the object.
 * @param jsonLd The JSON-LD object to verify the proof for.  Its proof
 *               properties are excluded from the message, but matching proof
 *               occurrences are used to authenticate the received proof
 *               configuration. An explicit proof context must match the
 *               complete document context because this API returns only the key.
 * @param proof The proof to verify.
 * @param options Additional options.  See also {@link VerifyProofOptions}.
 * @returns The public key that was used to sign the proof, or `null` if the
 *          proof is invalid.
 * @since 0.10.0
 * @since 2.4.0 Matching proof configurations are authenticated.
 */
export async function verifyProof(
  jsonLd: unknown,
  proof: DataIntegrityProof,
  options: VerifyProofOptions = {},
): Promise<Multikey | null> {
  const result = await verifyProofWithMessageDigestCache(
    jsonLd,
    proof,
    options,
    {
      requireDocumentContext: true,
    },
  );
  return result?.key ?? null;
}

/**
 * Verifies the one direct literal proof on a map-local secured document.
 *
 * Unlike {@link verifyProof}, this removes only the literal `proof` member
 * from the message digest.  JSON-LD aliases remain part of the signed input,
 * and the document's received `@context` is not replaced by the proof
 * configuration context.
 *
 * @internal
 */
export async function verifyMapLocalProof(
  jsonLd: unknown,
  options: VerifyProofOptions = {},
): Promise<Multikey | null> {
  if (
    !isJsonLdNode(jsonLd) ||
    !globalThis.Object.hasOwn(jsonLd, "proof") ||
    !isJsonLdNode(jsonLd.proof)
  ) {
    return null;
  }
  const rawProof = jsonLd.proof;
  const previousChecks =
    options[verificationObservation]?.attempt?.checks.length;
  const malformed = () =>
    observeCheck<Multikey>(
      options,
      {
        mechanism: "objectIntegrity",
        proofId:
          typeof rawProof.id === "string"
            ? rawProof.id
            : typeof rawProof["@id"] === "string"
              ? rawProof["@id"]
              : null,
        proofIndex: previousChecks ?? null,
      },
      getDeclaredProofKeyId(rawProof),
      () => Promise.resolve(null),
    );
  const proofContextLoader = getNormalizationContextLoader(
    preloadedOnlyDocumentLoader,
  );
  try {
    const [candidate] = await parseRawProofCandidates(
      jsonLd,
      [jsonLd.proof],
      options,
      proofContextLoader,
    );
    if (candidate.proof == null) return await malformed();
    const result = await verifyProofWithMessageDigestCache(
      jsonLd,
      candidate.proof,
      options,
      { proofContextLoader, proofPropertyMode: "literal" },
      candidate,
    );
    return result?.key ?? null;
  } catch {
    if (
      previousChecks != null &&
      options[verificationObservation]?.attempt?.checks.length ===
        previousChecks
    )
      return await malformed();
    return null;
  }
}

function getDeclaredProofKeyId(
  value: unknown,
  propertyNames: Iterable<string> = [
    "verificationMethod",
    "https://w3id.org/security#verificationMethod",
  ],
): string | null {
  if (!isJsonLdNode(value)) return null;
  const method = Array.from(propertyNames, (name) => value[name]).find(
    (v) => v != null,
  );
  const candidate = Array.isArray(method) ? method[0] : method;
  if (typeof candidate === "string") return candidate;
  return isJsonLdNode(candidate) && typeof candidate["@id"] === "string"
    ? candidate["@id"]
    : null;
}

async function verifyProofWithMessageDigestCache(
  jsonLd: unknown,
  proof: DataIntegrityProof,
  options: VerifyProofOptions,
  messageDigestCache: ProofMessageDigestCache = {},
  rawProofCandidate?: RawProofCandidate,
  // See the call in verifyPortableObjectProof() for why this exists.
  keyIdBoundByCaller = false,
): Promise<VerifiedProof | null> {
  if (options[verificationObservation] == null) {
    return await verifyProofWithMessageDigestCache(
      jsonLd,
      proof,
      {
        ...options,
        [verificationObservation]: {
          attempts: [],
          attempt: { checks: [] },
          captureRawKeyIds: false,
        },
      },
      messageDigestCache,
      rawProofCandidate,
      keyIdBoundByCaller,
    );
  }
  if (
    options[verificationObservation]?.attempt != null &&
    options[verificationObservation]?.check == null
  ) {
    let result: VerifiedProof | null = null;
    await observeCheck(
      options,
      {
        mechanism: "objectIntegrity",
        proofId: proof.id?.href ?? null,
        proofIndex: options[verificationObservation]!.attempt!.checks.length,
      },
      rawProofCandidate?.declaredKeyId ??
        getDeclaredProofKeyId(rawProofCandidate?.value) ??
        proof.verificationMethodId?.href ??
        null,
      async (observation) => {
        result = await verifyProofWithMessageDigestCache(
          jsonLd,
          proof,
          { ...options, [verificationObservation]: observation },
          messageDigestCache,
          rawProofCandidate,
          keyIdBoundByCaller,
        );
        return result?.key ?? null;
      },
    );
    return result;
  }
  const tracerProvider = options.tracerProvider ?? trace.getTracerProvider();
  const tracer = tracerProvider.getTracer(metadata.name, metadata.version);
  return await tracer.startActiveSpan(
    "object_integrity_proofs.verify",
    async (span) => {
      const start = performance.now();
      let verified = false;
      let threw = false;
      const cryptosuite: ObjectIntegrityProofMetricCryptosuite | undefined =
        proof.cryptosuite != null &&
        OIP_KNOWN_CRYPTOSUITES.has(proof.cryptosuite)
          ? proof.cryptosuite
          : undefined;
      if (span.isRecording()) {
        if (proof.cryptosuite != null) {
          span.setAttribute(
            "object_integrity_proofs.cryptosuite",
            proof.cryptosuite,
          );
        }
        if (proof.verificationMethodId != null) {
          span.setAttribute(
            "object_integrity_proofs.key_id",
            proof.verificationMethodId.href,
          );
        }
        if (proof.proofValue != null) {
          span.setAttribute(
            "object_integrity_proofs.signature",
            encodeHex(proof.proofValue),
          );
        }
      }
      try {
        const result = await verifyProofInternal(
          jsonLd,
          proof,
          options,
          messageDigestCache,
          rawProofCandidate,
          keyIdBoundByCaller,
        );
        if (result == null) {
          span.setStatus({ code: SpanStatusCode.ERROR });
          span.setAttribute(
            "activitypub.verification.failure_reason",
            options[verificationObservation]?.check?.reason?.type ??
              "invalidSignature",
          );
        } else verified = true;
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
          : verified
            ? "verified"
            : "rejected";
        getFederationMetrics(
          options.meterProvider,
        ).recordSignatureVerificationDuration(
          getDurationMs(start),
          "object_integrity",
          classified,
          {
            cryptosuite,
            verificationFailureReason:
              verified || threw
                ? undefined
                : (options[verificationObservation]?.check?.reason?.type ??
                  "invalidSignature"),
          },
        );
        span.end();
      }
    },
  );
}

interface VerifiedProof {
  readonly key: Multikey;
  readonly document: Record<string, unknown>;
  readonly proofDocument?: Record<string, unknown>;
}

interface ProofMessageCandidate {
  readonly document: Record<string, unknown>;
  readonly digest: ArrayBuffer;
}

interface ProofMessageDigests {
  readonly onWire: ProofMessageCandidate;
  readonly normalized: () => Promise<ProofMessageCandidate | null>;
}

interface ProofMessageDigestCache {
  values?: Map<string, Promise<ProofMessageDigests>>;
  proofContextLoader?: DocumentLoader;
  proofPropertyMode?: "jsonLd" | "literal";
  requireDocumentContext?: boolean;
  /**
   * The earliest expiration among the proof configurations accepted while
   * verifying one document, so that whatever the document vouches for is
   * not trusted for longer than its proofs are.
   */
  expires?: Temporal.Instant;
}

function expandContextPropertyIri(
  activeContext: unknown,
  key: string,
): unknown {
  const termId = jsonld.getContextValue(activeContext, key, "@id");
  if (termId != null) return termId;
  const colon = key.indexOf(":");
  if (colon < 1) return key;
  const prefix = key.substring(0, colon);
  const suffix = key.substring(colon + 1);
  if (prefix === "_" || suffix.startsWith("//")) return key;
  const mapping = jsonld.getContextValue(activeContext, prefix);
  if (
    typeof mapping === "object" &&
    mapping != null &&
    mapping._prefix === true &&
    typeof mapping["@id"] === "string"
  ) {
    return mapping["@id"] + suffix;
  }
  return key;
}

async function getJsonLdPropertyNames(
  jsonLd: Record<string, unknown>,
  propertyIri: string,
  defaults: readonly string[],
  documentLoader: DocumentLoader = preloadedOnlyDocumentLoader,
  inheritedContext?: unknown,
  rejectOnContextError = false,
  contextState?: { initial?: unknown; scoped?: unknown; active?: unknown },
): Promise<Set<string> | null> {
  const names = new Set(defaults);
  const context = jsonLd["@context"] ?? inheritedContext;
  if (context == null && contextState?.initial == null) return names;
  try {
    const options = { documentLoader };
    let activeContext =
      contextState?.initial ??
      (await jsonld.processContext(null, null, options));
    if (contextState?.scoped != null) {
      activeContext = await jsonld.processContext(
        activeContext,
        contextState.scoped,
        options,
      );
    }
    if (context != null) {
      activeContext = await jsonld.processContext(
        activeContext,
        context,
        options,
      );
    }
    const typeScopedContext = activeContext;
    for (const key of globalThis.Object.keys(jsonLd).sort()) {
      if (
        key !== "@type" &&
        expandContextPropertyIri(activeContext, key) !== "@type"
      ) {
        continue;
      }
      const value = jsonLd[key];
      const types = Array.isArray(value) ? value.slice().sort() : [value];
      for (const type of types) {
        if (typeof type !== "string") continue;
        const scopedContext = jsonld.getContextValue(
          typeScopedContext,
          type,
          "@context",
        );
        if (scopedContext != null) {
          activeContext = await jsonld.processContext(
            activeContext,
            scopedContext,
            options,
          );
        }
      }
    }
    if (contextState != null) contextState.active = activeContext;
    for (const key of globalThis.Object.keys(jsonLd)) {
      if (expandContextPropertyIri(activeContext, key) === propertyIri) {
        names.add(key);
      }
    }
  } catch {
    if (rejectOnContextError) return null;
    // Unavailable contexts must not prevent the literal proof properties
    // from being removed without a network fetch.
  }
  return names;
}

async function getProofPropertyNames(
  jsonLd: Record<string, unknown>,
  documentLoader: DocumentLoader = preloadedOnlyDocumentLoader,
): Promise<Set<string>> {
  return (
    (await getJsonLdPropertyNames(
      jsonLd,
      SECURITY_PROOF,
      ["proof", SECURITY_PROOF],
      documentLoader,
    )) ?? new Set(["proof", SECURITY_PROOF])
  );
}

async function createProofMessageDigests(
  jsonLd: Record<string, unknown>,
  proofContextLoader?: DocumentLoader,
  context?: unknown,
  proofPropertyMode: "jsonLd" | "literal" = "jsonLd",
): Promise<ProofMessageDigests> {
  const msg = structuredClone(jsonLd);
  if (proofPropertyMode === "jsonLd" && context != null) {
    msg["@context"] = structuredClone(context);
  }
  if (proofPropertyMode === "literal") {
    delete msg.proof;
  } else {
    // `verifyProof()` promises to ignore existing proofs on the input;
    // strip every top-level property that the active JSON-LD context maps to
    // the security proof predicate so its bytes are not folded into the JCS
    // message digest.
    for (const property of await getProofPropertyNames(
      msg,
      proofContextLoader,
    )) {
      delete msg[property];
    }
  }
  const encoder = new TextEncoder();
  const candidate = async (
    document: Record<string, unknown>,
  ): Promise<ProofMessageCandidate> => {
    const bytes = encoder.encode(serialize(document));
    return {
      document,
      digest: await crypto.subtle.digest("SHA-256", bytes),
    };
  };
  const onWire = await candidate(msg);
  let normalizedPromise: Promise<ProofMessageCandidate | null> | undefined;
  return {
    onWire,
    normalized() {
      normalizedPromise ??= (async () => {
        // This fallback runs on inbound, attacker-controlled JSON-LD, so the
        // loader must not fetch custom `@context` URLs from the network.
        const normalized = await normalizeOutgoingActivityJsonLd(
          msg,
          preloadedOnlyDocumentLoader,
        );
        return normalized === msg || !isJsonLdNode(normalized)
          ? null
          : await candidate(normalized);
      })();
      return normalizedPromise;
    },
  };
}

interface ProofConfiguration {
  readonly value: Record<string, unknown>;
  readonly context: unknown;
  readonly proofDocument?: Record<string, unknown>;
}

function contextValues(context: unknown): unknown[] {
  return Array.isArray(context) ? context : [context];
}

function equalJsonValues(left: unknown, right: unknown): boolean {
  try {
    return serialize(left) === serialize(right);
  } catch {
    return false;
  }
}

function contextStartsWith(
  documentContext: unknown,
  proofContext: unknown,
): boolean {
  if (documentContext == null) return false;
  const documentValues = contextValues(documentContext);
  const proofValues = contextValues(proofContext);
  return (
    proofValues.length <= documentValues.length &&
    proofValues.every((value, index) =>
      equalJsonValues(value, documentValues[index]),
    )
  );
}

function appendProofValues(values: unknown[], value: unknown): void {
  if (Array.isArray(value)) {
    for (const item of value) appendProofValues(values, item);
  } else if (isJsonLdNode(value) && Array.isArray(value["@graph"])) {
    for (const item of value["@graph"]) appendProofValues(values, item);
  } else {
    values.push(value);
  }
}

/**
 * Checks for legacy queue entries whose proof provenance is unknown.
 * An unavailable context cannot establish that the entry has no proof.
 * @internal
 */
export async function mayHaveProofProperty(
  document: unknown,
  contextLoader: DocumentLoader,
): Promise<boolean> {
  if (!isJsonLdNode(document)) return false;
  const names = await getJsonLdPropertyNames(
    document,
    SECURITY_PROOF,
    ["proof", SECURITY_PROOF],
    contextLoader,
    undefined,
    true,
  );
  return (
    names == null ||
    [...names].some((name) => globalThis.Object.hasOwn(document, name))
  );
}

/**
 * Checks whether a document has a proof property, as far as it can be told
 * without fetching anything: under `proof`, the IRI of the property, or
 * a JSON-LD alias of it that the contexts inside the document or
 * the preloaded contexts define.  A context that would have to be fetched is
 * not, so an alias that only such a context defines is not found, and
 * an unavailable context does not count as a proof.
 * @internal
 */
export async function hasKnownProofProperty(
  document: unknown,
): Promise<boolean> {
  if (!isJsonLdNode(document)) return false;
  const names = await getProofPropertyNames(document);
  return [...names].some((name) => globalThis.Object.hasOwn(document, name));
}

async function getRawProofValues(
  jsonLd: Record<string, unknown>,
  documentLoader: DocumentLoader,
): Promise<unknown[]> {
  const propertyNames = await getProofPropertyNames(jsonLd, documentLoader);
  const values: unknown[] = [];
  for (const [property, value] of globalThis.Object.entries(jsonLd)) {
    if (propertyNames.has(property)) appendProofValues(values, value);
  }
  return values;
}

function sameBytes(left: Uint8Array | null, right: Uint8Array | null): boolean {
  if (left == null || right == null) return left === right;
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}

function sameProof(
  left: DataIntegrityProof,
  right: DataIntegrityProof,
): boolean {
  return (
    left.cryptosuite === right.cryptosuite &&
    left.verificationMethodId?.href === right.verificationMethodId?.href &&
    left.proofPurpose === right.proofPurpose &&
    sameBytes(left.proofValue, right.proofValue) &&
    left.created?.toString() === right.created?.toString()
  );
}

interface RawProofCandidate {
  readonly value: unknown;
  readonly proof: DataIntegrityProof | null;
  readonly reference?: string;
  readonly declaredKeyId?: string | null;
  readonly baseUrl?: string;
}

// Replay contexts already read by the vocabulary parser when resolving raw
// property aliases.  Diagnostic extraction never dereferences another context.
function recordProofContexts(documentLoader: DocumentLoader): {
  loader: DocumentLoader;
  replay: DocumentLoader;
} {
  const documents = new Map<string, RemoteDocument>();
  return {
    loader: async (url, options) => {
      const document = await documentLoader(url, options);
      documents.set(url, document);
      return document;
    },
    replay: (url, options) => {
      const document = documents.get(url);
      return document == null
        ? preloadedOnlyDocumentLoader(url, options)
        : Promise.resolve(document);
    },
  };
}

async function getAliasedDeclaredProofKeyId(
  value: unknown,
  inheritedContext: unknown,
  contextLoader: DocumentLoader,
): Promise<string | null> {
  if (!isJsonLdNode(value)) return null;
  const contextState: { active?: unknown } = {};
  const names = await getJsonLdPropertyNames(
    value,
    "https://w3id.org/security#verificationMethod",
    ["verificationMethod", "https://w3id.org/security#verificationMethod"],
    contextLoader,
    inheritedContext,
    false,
    contextState,
  );
  const methodName = Array.from(names ?? []).find(
    (name) => value[name] != null,
  );
  const method = methodName == null ? undefined : value[methodName];
  const candidate = Array.isArray(method) ? method[0] : method;
  if (typeof candidate === "string") return candidate;
  if (!isJsonLdNode(candidate)) return null;
  const idNames = await getJsonLdPropertyNames(
    candidate,
    "@id",
    ["@id"],
    contextLoader,
    undefined,
    false,
    {
      initial: contextState.active,
      scoped:
        contextState.active == null || methodName == null
          ? undefined
          : jsonld.getContextValue(contextState.active, methodName, "@context"),
    },
  );
  for (const name of idNames ?? []) {
    if (typeof candidate[name] === "string") return candidate[name];
  }
  return null;
}

function normalizeDocumentUrl(url: string): string {
  try {
    return formatIri(parseIri(url));
  } catch {
    return URL.canParse(url) ? new URL(url).href : url;
  }
}

function getRawProofReference(value: unknown): string | undefined {
  const node = Array.isArray(value) && value.length === 1 ? value[0] : value;
  if (typeof node === "string") return normalizeDocumentUrl(node);
  if (!isJsonLdNode(node)) return undefined;
  const id = node["@id"] ?? node.id;
  return typeof id === "string" ? normalizeDocumentUrl(id) : undefined;
}

async function parseRawProofCandidates(
  jsonLd: Record<string, unknown>,
  values: readonly unknown[],
  options: VerifyProofOptions,
  documentLoader: DocumentLoader,
): Promise<RawProofCandidate[]> {
  const candidates: RawProofCandidate[] = [];
  for (const value of values) {
    let parsed: DataIntegrityProof | null = null;
    const contexts =
      options[verificationObservation] != null &&
      options[verificationObservation]?.captureRawKeyIds !== false
        ? recordProofContexts(documentLoader)
        : undefined;
    if (isJsonLdNode(value)) {
      const proofJsonLd =
        value["@context"] == null && jsonLd["@context"] != null
          ? { "@context": jsonLd["@context"], ...value }
          : value;
      try {
        parsed = await DataIntegrityProof.fromJsonLd(proofJsonLd, {
          ...options,
          contextLoader: contexts?.loader ?? documentLoader,
        });
      } catch {
        // Malformed sibling proofs cannot match a typed proof.
      }
    }
    candidates.push({
      value,
      proof: parsed,
      reference: getRawProofReference(value) ?? parsed?.id?.href,
      declaredKeyId:
        contexts == null
          ? undefined
          : await getAliasedDeclaredProofKeyId(
              value,
              jsonLd["@context"],
              contexts.replay,
            ),
    });
  }
  return candidates;
}

async function findRawProofCandidate(
  jsonLd: Record<string, unknown>,
  proof: DataIntegrityProof,
  options: VerifyProofOptions,
  documentLoader: DocumentLoader,
): Promise<RawProofCandidate | null | undefined> {
  const candidates = await parseRawProofCandidates(
    jsonLd,
    await getRawProofValues(jsonLd, documentLoader),
    options,
    documentLoader,
  );
  const matches: RawProofCandidate[] = [];
  for (const candidate of candidates) {
    if (candidate.proof != null && sameProof(candidate.proof, proof)) {
      matches.push(candidate);
    }
  }
  if (matches.length < 1) return undefined;
  const first = matches[0];
  // A standalone verifyProof() call cannot know which received occurrence
  // produced the lossy typed proof.  Compare the signed configurations after
  // inheriting the document context and removing proofValue so equivalent
  // JSON-LD representations remain interchangeable.
  const configurations = await Promise.all(
    matches.map((candidate) =>
      normalizeProofConfiguration(
        candidate.value,
        jsonLd["@context"],
        documentLoader,
      ),
    ),
  );
  const firstConfiguration = configurations[0];
  return firstConfiguration != null &&
    configurations.every(
      (configuration) =>
        configuration != null &&
        equalJsonValues(configuration.value, firstConfiguration.value),
    )
    ? first
    : null;
}

interface RawProofCandidatePool {
  readonly candidates: readonly RawProofCandidate[];
  readonly used: Set<number>;
}

function takeRawProofCandidate(
  pool: RawProofCandidatePool,
  proof: DataIntegrityProof,
): RawProofCandidate | undefined {
  for (let index = 0; index < pool.candidates.length; index++) {
    if (pool.used.has(index)) continue;
    const candidate = pool.candidates[index];
    if (candidate.proof != null && sameProof(candidate.proof, proof)) {
      pool.used.add(index);
      return candidate;
    }
  }
  return undefined;
}

const STANDARD_COMPACT_PROOF_PROPERTIES = new Set([
  "@context",
  "type",
  "cryptosuite",
  "verificationMethod",
  "proofPurpose",
  "proofValue",
  "created",
]);

const STANDARD_EXPANDED_PROOF_PROPERTIES = new Set([
  "@context",
  "@type",
  `${SECURITY_NAMESPACE}cryptosuite`,
  SECURITY_VERIFICATION_METHOD,
  `${SECURITY_NAMESPACE}proofPurpose`,
  `${SECURITY_NAMESPACE}proofValue`,
  "http://purl.org/dc/terms/created",
]);

function hasAdditionalProofOptions(value: unknown): boolean {
  const node = Array.isArray(value) && value.length === 1 ? value[0] : value;
  return (
    isJsonLdNode(node) &&
    globalThis.Object.keys(node).some(
      (property) =>
        !STANDARD_COMPACT_PROOF_PROPERTIES.has(property) &&
        !STANDARD_EXPANDED_PROOF_PROPERTIES.has(property),
    )
  );
}

function isExpandedJsonLdNode(value: Record<string, unknown>): boolean {
  const properties = globalThis.Object.keys(value).filter(
    (key) => !key.startsWith("@"),
  );
  return (
    properties.length > 0 &&
    properties.every((property) => URL.canParse(property))
  );
}

async function normalizeProofConfiguration(
  rawProof: unknown,
  documentContext: unknown,
  documentLoader: DocumentLoader,
): Promise<ProofConfiguration | null> {
  let node =
    Array.isArray(rawProof) && rawProof.length === 1 ? rawProof[0] : rawProof;
  if (!isJsonLdNode(node)) return null;
  if (isExpandedJsonLdNode(node)) {
    if (documentContext == null) return null;
    node = await jsonld.compact(node, documentContext, {
      documentLoader,
    });
    if (!isJsonLdNode(node)) return null;
  } else {
    node = structuredClone(node);
  }

  const receivedContext = node["@context"];
  if (
    receivedContext != null &&
    !contextStartsWith(documentContext, receivedContext)
  ) {
    return null;
  }
  const context = receivedContext ?? documentContext;
  if (context != null) node["@context"] = structuredClone(context);

  const proofDocument = { ...node };
  const proofValueProperties =
    (await getJsonLdPropertyNames(
      node,
      SECURITY_PROOF_VALUE,
      ["proofValue", SECURITY_PROOF_VALUE],
      documentLoader,
      context,
    )) ?? new Set(["proofValue", SECURITY_PROOF_VALUE]);
  for (const property of proofValueProperties) delete node[property];
  return { value: node, context, proofDocument };
}

async function createProofConfiguration(
  jsonLd: Record<string, unknown>,
  proof: DataIntegrityProof,
  options: VerifyProofOptions,
  documentLoader: DocumentLoader,
  rawProofCandidate?: RawProofCandidate,
): Promise<ProofConfiguration | null> {
  let rawProof: unknown;
  if (rawProofCandidate == null) {
    const match = await findRawProofCandidate(
      jsonLd,
      proof,
      options,
      documentLoader,
    );
    if (match === null) return null;
    rawProof = match?.value;
  } else {
    rawProof = rawProofCandidate.value;
  }
  if (rawProof == null) {
    const serializedProof = await proof.toJsonLd();
    if (hasAdditionalProofOptions(serializedProof)) {
      rawProof = serializedProof;
    }
  }
  if (rawProof != null) {
    return await normalizeProofConfiguration(
      rawProof,
      jsonLd["@context"],
      documentLoader,
    );
  }
  const context = jsonLd["@context"];
  return {
    value: {
      ...(context == null ? {} : { "@context": context }),
      type: "DataIntegrityProof",
      cryptosuite: proof.cryptosuite,
      verificationMethod: proof.verificationMethodId!.href,
      proofPurpose: proof.proofPurpose,
      created: proof.created!.toString(),
    },
    context,
  };
}

interface ProofOption {
  readonly present: boolean;
  readonly value?: unknown;
}

const KNOWN_PROOF_CONFIGURATION_PROPERTIES = new Set([
  "@context",
  "@id",
  "@type",
  "id",
  "type",
  "cryptosuite",
  `${SECURITY_NAMESPACE}cryptosuite`,
  "verificationMethod",
  SECURITY_VERIFICATION_METHOD,
  "proofPurpose",
  `${SECURITY_NAMESPACE}proofPurpose`,
  "created",
  "http://purl.org/dc/terms/created",
  "expires",
  SECURITY_EXPIRATION,
  "domain",
  SECURITY_DOMAIN,
  "challenge",
  SECURITY_CHALLENGE,
  "nonce",
  SECURITY_NONCE,
  "previousProof",
  SECURITY_PREVIOUS_PROOF,
]);

async function getProofOption(
  proofConfig: Record<string, unknown>,
  propertyIri: string,
  defaults: readonly string[],
  documentLoader: DocumentLoader,
): Promise<ProofOption | null> {
  let names = await getJsonLdPropertyNames(
    proofConfig,
    propertyIri,
    defaults,
    documentLoader,
    proofConfig["@context"],
    true,
  );
  if (names == null) {
    if (
      globalThis.Object.keys(proofConfig).some(
        (property) => !KNOWN_PROOF_CONFIGURATION_PROPERTIES.has(property),
      )
    ) {
      return null;
    }
    names = new Set(defaults);
  }
  const present = globalThis.Object.keys(proofConfig).filter((property) =>
    names.has(property),
  );
  if (present.length > 1) return null;
  return present.length < 1
    ? { present: false }
    : { present: true, value: proofConfig[present[0]] };
}

function parseStringSet(value: unknown): Set<string> | null {
  if (typeof value === "string") return new Set([value]);
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    return null;
  }
  return new Set(value);
}

function equalStringSets(left: Set<string>, right: Set<string>): boolean {
  return (
    left.size === right.size && [...left].every((value) => right.has(value))
  );
}

/**
 * What {@link hasValidProofOptions} learned about a proof configuration it
 * accepted.
 */
interface ValidProofOptions {
  /** When the proof expires, if its configuration says so. */
  readonly expires?: Temporal.Instant;
}

async function hasValidProofOptions(
  proofConfig: Record<string, unknown>,
  options: VerifyProofOptions,
  documentLoader: DocumentLoader,
): Promise<ValidProofOptions | null> {
  const expires = await getProofOption(
    proofConfig,
    SECURITY_EXPIRATION,
    ["expires", SECURITY_EXPIRATION],
    documentLoader,
  );
  if (expires == null) return null;
  let expiration: Temporal.Instant | undefined;
  if (expires.present) {
    if (typeof expires.value !== "string") return null;
    try {
      expiration = Temporal.Instant.from(expires.value);
    } catch {
      return null;
    }
    if (Temporal.Instant.compare(Temporal.Now.instant(), expiration) >= 0) {
      return null;
    }
  }

  const domain = await getProofOption(
    proofConfig,
    SECURITY_DOMAIN,
    ["domain", SECURITY_DOMAIN],
    documentLoader,
  );
  if (domain == null) return null;
  const proofDomains = domain.present ? parseStringSet(domain.value) : null;
  if (domain.present && proofDomains == null) return null;
  if (options.domain != null) {
    const expectedDomains = parseStringSet(options.domain);
    if (
      expectedDomains == null ||
      proofDomains == null ||
      !equalStringSets(proofDomains, expectedDomains)
    ) {
      return null;
    }
  }

  const challenge = await getProofOption(
    proofConfig,
    SECURITY_CHALLENGE,
    ["challenge", SECURITY_CHALLENGE],
    documentLoader,
  );
  if (
    challenge == null ||
    (challenge.present && typeof challenge.value !== "string") ||
    (options.challenge != null &&
      (!challenge.present || challenge.value !== options.challenge))
  ) {
    return null;
  }

  const nonce = await getProofOption(
    proofConfig,
    SECURITY_NONCE,
    ["nonce", SECURITY_NONCE],
    documentLoader,
  );
  if (nonce == null || (nonce.present && typeof nonce.value !== "string")) {
    return null;
  }

  const previousProof = await getProofOption(
    proofConfig,
    SECURITY_PREVIOUS_PROOF,
    ["previousProof", SECURITY_PREVIOUS_PROOF],
    documentLoader,
  );
  if (
    previousProof == null ||
    (previousProof.present &&
      typeof previousProof.value !== "string" &&
      (!Array.isArray(previousProof.value) ||
        previousProof.value.some((item) => typeof item !== "string")))
  ) {
    return null;
  }
  return { expires: expiration };
}

async function verifyProofInternal(
  jsonLd: unknown,
  proof: DataIntegrityProof,
  options: VerifyProofOptions,
  messageDigestCache: ProofMessageDigestCache,
  rawProofCandidate?: RawProofCandidate,
  // See the call in verifyPortableObjectProof() for why this exists.
  keyIdBoundByCaller = false,
): Promise<VerifiedProof | null> {
  const violation = checkProofPolicy(
    options.signaturePolicy,
    proof.cryptosuite ?? null,
  );
  // A malformed proof, e.g., one without a cryptosuite, is not one that
  // the policy rejects for its cryptosuite, but an invalid one:
  if (violation === "algorithm-not-allowed" && !hasSkippableProofShape(proof)) {
    return null;
  }
  if (violation != null) {
    logger.debug(
      "The proof is not allowed by the signature policy ({violation}):\n" +
        "{proof}",
      { proof, violation },
    );
    const check = options[verificationObservation]?.check;
    if (check != null) check.reason = { type: "policy-rejected", violation };
    return null;
  }
  if (
    !isJsonLdNode(jsonLd) ||
    proof.cryptosuite !== "eddsa-jcs-2022" ||
    proof.verificationMethodId == null ||
    proof.proofPurpose !== "assertionMethod" ||
    proof.proofValue == null ||
    proof.created == null
  )
    return null;
  const proofContextLoader =
    messageDigestCache.proofContextLoader ?? preloadedOnlyDocumentLoader;
  const proofConfiguration = await createProofConfiguration(
    jsonLd,
    proof,
    options,
    proofContextLoader,
    rawProofCandidate,
  );
  if (proofConfiguration == null) return null;
  const sameContext = equalJsonValues(
    contextValues(jsonLd["@context"] ?? null),
    contextValues(proofConfiguration.context ?? null),
  );
  if (!sameContext && messageDigestCache.proofPropertyMode !== "literal") {
    if (
      messageDigestCache.requireDocumentContext ||
      rawProofCandidate == null
    ) {
      return null;
    }
    // Authentication also relies on the fields parsed from the proof, such
    // as its verification method.  Compare them under the authenticated
    // context before using the received proof to choose a key.
    const proofParseOptions =
      rawProofCandidate.baseUrl == null
        ? options
        : {
            ...options,
            baseUrl: parseIri(rawProofCandidate.baseUrl),
          };
    const [candidate] = await parseRawProofCandidates(
      { "@context": proofConfiguration.context },
      [rawProofCandidate.value],
      proofParseOptions,
      proofContextLoader,
    );
    if (candidate.proof == null || !sameProof(candidate.proof, proof)) {
      return null;
    }
  }
  const validProofOptions = await hasValidProofOptions(
    proofConfiguration.value,
    options,
    proofContextLoader,
  );
  if (validProofOptions == null) return null;
  const { expires } = validProofOptions;
  if (
    expires != null &&
    (messageDigestCache.expires == null ||
      Temporal.Instant.compare(expires, messageDigestCache.expires) < 0)
  ) {
    messageDigestCache.expires = expires;
  }
  // Start the key fetch eagerly so it overlaps with the JCS
  // canonicalization and SHA-256 digest work below.  `measureSignatureKeyFetch`
  // is an async function whose body runs synchronously up to the first
  // `await`, so invoking it here actually begins the fetch immediately and
  // returns a Promise the caller can hold and await later.
  const publicKeyPromise = measureSignatureKeyFetch(
    options.meterProvider,
    "object_integrity",
    () =>
      fetchKey(proof.verificationMethodId!, Multikey, {
        ...options,
        keyIdBoundByCaller,
      }),
  );
  const encoder = new TextEncoder();
  const proofBytes = encoder.encode(serialize(proofConfiguration.value));
  const proofDigest = await crypto.subtle.digest("SHA-256", proofBytes);
  // Try the on-wire form first.  Only if that fails do we fall back to
  // Fedify's outgoing JSON-LD compatibility form so that signatures created
  // by `createProof` (which signs the normalized bytes) still verify when the
  // caller passes the default `toJsonLd({ format: "compact" })` output.
  //
  // This fallback must stay on normalizeOutgoingActivityJsonLd()'s
  // preloaded-only default loader: it runs on inbound, potentially adversarial
  // JSON-LD, and must not let attacker-supplied `@context` URLs steer
  // canonicalization into a network fetch through `options.contextLoader`.
  let fetchedKey: FetchKeyResult<Multikey> | null;
  try {
    fetchedKey = await publicKeyPromise;
  } catch (error) {
    logger.debug(
      "Failed to get the key (verificationMethod) for the proof:\n{proof}",
      { proof, keyId: proof.verificationMethodId.href, error },
    );
    const check = options[verificationObservation]?.check;
    if (check != null && check.reason == null) {
      check.reason = {
        type: "keyFetchError",
        keyId: new URL(proof.verificationMethodId.href),
        result: {
          error: error instanceof Error ? error : new Error(String(error)),
        },
      };
    }
    return null;
  }
  const publicKey = fetchedKey.key;
  if (publicKey == null) {
    logger.debug(
      "Failed to get the key (verificationMethod) for the proof:\n{proof}",
      { proof, keyId: proof.verificationMethodId.href },
    );
    return null;
  }
  if (publicKey.publicKey.algorithm.name !== "Ed25519") {
    if (fetchedKey.cached) {
      logger.debug(
        "The cached key (verificationMethod) for the proof is not a valid " +
          "Ed25519 key:\n{keyId}; retrying with the freshly fetched key...",
        { proof, keyId: proof.verificationMethodId.href },
      );
      // Recurse into `verifyProofInternal()` (not `verifyProof()`) so the
      // retry reuses the outer `object_integrity_proofs.verify` span and
      // `activitypub.signature.verification.duration` measurement.
      return await verifyProofInternal(
        jsonLd,
        proof,
        {
          ...options,
          keyCache: bypassKeyCacheReads(options.keyCache),
        },
        messageDigestCache,
        rawProofCandidate,
        keyIdBoundByCaller,
      );
    }
    logger.debug(
      "The fetched key (verificationMethod) for the proof is not a valid " +
        "Ed25519 key:\n{keyId}",
      { proof, keyId: proof.verificationMethodId.href },
    );
    return null;
  }
  // SHA-256 always produces 32 bytes; `proofDigest` is constant across
  // candidates, so allocate the combined digest buffer once and only
  // rewrite the message-digest tail per iteration.
  const SHA256_LENGTH = 32;
  const digest = new Uint8Array(proofDigest.byteLength + SHA256_LENGTH);
  digest.set(new Uint8Array(proofDigest), 0);
  const proofValue = proof.proofValue;
  let keyTried = false;
  const verifyCandidate = async (msgDigest: ArrayBuffer): Promise<boolean> => {
    digest.set(new Uint8Array(msgDigest), proofDigest.byteLength);
    if (!keyTried) {
      triedKey(options, publicKey);
      keyTried = true;
    }
    return await crypto.subtle.verify(
      "Ed25519",
      publicKey.publicKey,
      // `.slice()` narrows `Uint8Array<ArrayBufferLike>` (which can be
      // backed by a `SharedArrayBuffer`) to `Uint8Array<ArrayBuffer>`,
      // which is what `crypto.subtle.verify` expects.
      proofValue.slice(),
      digest,
    );
  };
  const messageDigestKey = serialize(proofConfiguration.context ?? null);
  const messageDigestValues = (messageDigestCache.values ??= new Map());
  let messageDigestsPromise = messageDigestValues.get(messageDigestKey);
  if (messageDigestsPromise == null) {
    messageDigestsPromise = createProofMessageDigests(
      jsonLd,
      messageDigestCache.proofContextLoader,
      proofConfiguration.context,
      messageDigestCache.proofPropertyMode,
    );
    messageDigestValues.set(messageDigestKey, messageDigestsPromise);
  }
  const messageDigests = await messageDigestsPromise;
  if (await verifyCandidate(messageDigests.onWire.digest)) {
    return {
      key: publicKey,
      document: messageDigests.onWire.document,
      proofDocument: proofConfiguration.proofDocument,
    };
  }
  if (messageDigestCache.proofPropertyMode !== "literal") {
    const normalized = await messageDigests.normalized();
    if (normalized != null && (await verifyCandidate(normalized.digest))) {
      return {
        key: publicKey,
        document: normalized.document,
        proofDocument: proofConfiguration.proofDocument,
      };
    }
  }
  if (fetchedKey.cached) {
    logger.debug(
      "Failed to verify the proof with the cached key {keyId}; retrying " +
        "with the freshly fetched key...",
      { keyId: proof.verificationMethodId.href, proof },
    );
    // Recurse into `verifyProofInternal()` (not `verifyProof()`) so the
    // retry reuses the outer `object_integrity_proofs.verify` span and
    // `activitypub.signature.verification.duration` measurement.
    return await verifyProofInternal(
      jsonLd,
      proof,
      {
        ...options,
        keyCache: bypassKeyCacheReads(options.keyCache),
      },
      messageDigestCache,
      rawProofCandidate,
      keyIdBoundByCaller,
    );
  }
  logger.debug(
    "Failed to verify the proof with the fetched key {keyId}:\n{proof}",
    { keyId: proof.verificationMethodId.href, proof },
  );
  return null;
}

export type Fep2277CoreType =
  | "actor"
  | "activity"
  | "collection"
  | "verificationMethod"
  | "publicKey"
  | "link"
  | "object";

const AS_NAMESPACE = "https://www.w3.org/ns/activitystreams#";
const FEP_2277_ACTOR_PROPERTIES = [
  "http://www.w3.org/ns/ldp#inbox",
  `${AS_NAMESPACE}outbox`,
] as const;
const FEP_2277_COLLECTION_PROPERTIES = [
  "items",
  "orderedItems",
  "totalItems",
  "partOf",
  "first",
  "last",
  "next",
  "prev",
  "current",
].map((property) => AS_NAMESPACE + property);
const PORTABLE_OBJECT_ID_PATTERN = /^ap(?:\+ef61)?:\/\//i;
const FUNCTIONAL_PROOF_PROPERTIES = [
  `${SECURITY_NAMESPACE}cryptosuite`,
  SECURITY_VERIFICATION_METHOD,
  `${SECURITY_NAMESPACE}proofPurpose`,
  `${SECURITY_NAMESPACE}proofValue`,
  "http://purl.org/dc/terms/created",
] as const;

function isJsonLdNode(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value != null && !Array.isArray(value);
}

function hasValidPortableProofShape(proofValue: unknown): boolean {
  if (!isJsonLdNode(proofValue)) return false;
  let proofNode = proofValue;
  if ("@graph" in proofNode) {
    const graph = proofNode["@graph"];
    if (
      !Array.isArray(graph) ||
      graph.length !== 1 ||
      !isJsonLdNode(graph[0])
    ) {
      return false;
    }
    proofNode = graph[0];
  }
  const types = proofNode["@type"];
  return (
    Array.isArray(types) &&
    types.length === 1 &&
    types[0] === DATA_INTEGRITY_PROOF &&
    FUNCTIONAL_PROOF_PROPERTIES.every((property) => {
      const values = proofNode[property];
      return (
        Array.isArray(values) &&
        values.length === 1 &&
        !(isJsonLdNode(values[0]) && "@list" in values[0])
      );
    })
  );
}

/**
 * Checks whether an expanded portable actor node has the `gateways` that
 * FEP-ef61 requires: a non-empty list whose items are all HTTP(S) URIs with
 * an empty path, query, and fragment.  Like the generated vocabulary decoder,
 * this also tolerates a plain set of values instead of a `@list`, and gateway
 * strings given as `@value`s instead of `@id`s.  JCS-authenticated actors may
 * also supply an unmapped literal `gateways` list.
 */
function hasValidPortableActorGateways(
  node: Record<string, unknown>,
  allowUnmapped: boolean,
): boolean {
  const values = getPortableActorGateways(node, allowUnmapped);
  if (!Array.isArray(values)) return false;
  let items: unknown = values;
  if (values.some((value) => isJsonLdNode(value) && "@list" in value)) {
    if (values.length !== 1 || !isJsonLdNode(values[0])) return false;
    items = values[0]["@list"];
  }
  if (!Array.isArray(items) || items.length < 1) return false;
  return items.every((item) => {
    if (!isJsonLdNode(item)) return false;
    const gateway =
      typeof item["@id"] === "string" ? item["@id"] : item["@value"];
    if (typeof gateway !== "string") return false;
    try {
      parseGatewayUrl(gateway);
    } catch (error) {
      if (error instanceof TypeError) return false;
      throw error;
    }
    return true;
  });
}

/**
 * Classifies an expanded JSON-LD node into an FEP-2277 core type by the
 * properties it has.
 * @internal
 */
export function classifyFep2277CoreType(
  node: Record<string, unknown>,
): Fep2277CoreType {
  if (FEP_2277_ACTOR_PROPERTIES.every((property) => property in node)) {
    return "actor";
  }
  if (`${SECURITY_NAMESPACE}publicKeyMultibase` in node) {
    return "verificationMethod";
  }
  if (`${SECURITY_NAMESPACE}publicKeyPem` in node) return "publicKey";
  if (`${AS_NAMESPACE}href` in node) return "link";
  if (`${AS_NAMESPACE}actor` in node) return "activity";
  if (FEP_2277_COLLECTION_PROPERTIES.some((property) => property in node)) {
    return "collection";
  }
  return "object";
}

async function expandPortableObjectRoot(
  jsonLd: unknown,
  contextLoader: DocumentLoader | undefined,
  baseUrl?: URL,
): Promise<{
  root: Record<string, unknown>;
  proofContextLoader: DocumentLoader;
}> {
  if (!isJsonLdNode(jsonLd)) {
    throw new TypeError("Expected a single JSON-LD object.");
  }
  const loadedContexts = new Map<string, RemoteDocument>();
  const loader = getNormalizationContextLoader(contextLoader);
  const recordingLoader: DocumentLoader = async (url, options) => {
    const remoteDocument = await loader(url, options);
    const key = URL.canParse(url) ? new URL(url).href : url;
    loadedContexts.set(key, structuredClone(remoteDocument));
    return remoteDocument;
  };
  const expanded = await jsonld.expand(jsonLd, {
    documentLoader: recordingLoader,
    base: baseUrl?.href,
    keepFreeFloatingNodes: true,
  });
  if (expanded.length !== 1 || !isJsonLdNode(expanded[0])) {
    throw new TypeError("Expected a single JSON-LD object.");
  }
  return {
    root: expanded[0],
    proofContextLoader: async (url, options) => {
      const key = URL.canParse(url) ? new URL(url).href : url;
      const remoteDocument = loadedContexts.get(key);
      if (remoteDocument != null) return structuredClone(remoteDocument);
      return await preloadedOnlyDocumentLoader(url, options);
    },
  };
}

interface PreparedPortableObjectProof {
  readonly prepared: true;
  readonly root: Record<string, unknown>;
  readonly objectType: Fep2277CoreType;
  readonly objectId: URL;
  readonly proofs: readonly DataIntegrityProof[];
  readonly rawProofValues: readonly unknown[];
  readonly proofContextLoader: DocumentLoader;
}

type PreparePortableObjectProofResult =
  | PreparedPortableObjectProof
  | {
      readonly prepared: false;
      readonly result: Extract<
        VerifyPortableObjectProofResult,
        {
          verified: false;
        }
      >;
      /** The expanded root node, if the document got as far as expansion. */
      readonly root?: Record<string, unknown>;
      /** The FEP-2277 core type of the root node, if it was classified. */
      readonly objectType?: Fep2277CoreType;
    };

/**
 * Gets the DID of a portable object ID, which is either an `ap:` or
 * `ap+ef61:` URI or an FEP-ef61 compatible identifier.
 * @throws {TypeError} If the ID is malformed.
 */
function getObjectDid(id: string): string {
  try {
    parseIri(id);
    if (PORTABLE_OBJECT_ID_PATTERN.test(id)) return getFe34Origin(id);
    const portableId = fromCompatibleEf61Id(id);
    if (portableId != null) return getFe34Origin(portableId);
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    throw new InvalidPortableObjectIdError(id, { cause: error });
  }
  throw new InvalidPortableObjectIdError(id);
}

/**
 * The error thrown when a document's ID looks portable, i.e., it is an `ap:`
 * or `ap+ef61:` URI or looks like an FEP-ef61 compatible identifier, but is
 * malformed.
 * @internal
 */
export class InvalidPortableObjectIdError extends TypeError {
  constructor(id: string, options?: ErrorOptions) {
    super(`Invalid portable object ID: ${id}`, options);
    this.name = "InvalidPortableObjectIdError";
  }
}

async function preparePortableObjectProof(
  jsonLd: unknown,
  options: VerifyPortableObjectProofOptions,
): Promise<PreparePortableObjectProofResult> {
  if (
    isJsonLdNode(jsonLd) &&
    typeof jsonLd["@id"] === "string" &&
    !isPortableId(jsonLd["@id"])
  ) {
    return {
      prepared: false,
      result: {
        verified: false,
        reason: { type: "notPortableObject" },
      },
    };
  }
  const { root, proofContextLoader } = await expandPortableObjectRoot(
    jsonLd,
    options.contextLoader,
  );
  const id = root["@id"];
  if (typeof id !== "string" || !isPortableId(id)) {
    return {
      prepared: false,
      result: {
        verified: false,
        reason: { type: "notPortableObject" },
      },
    };
  }
  // This guarantees that the ID's authority, or the DID in a compatible
  // identifier, is a valid cryptographic origin before any key work begins.
  // The document itself is never rewritten: a compatible identifier stays its
  // ID, and only the DID of its canonical portable ID is compared with
  // the proofs:
  const objectDid = getObjectDid(id);
  const objectId = parseIri(id);

  const objectType = classifyFep2277CoreType(root);
  if (
    objectType === "verificationMethod" ||
    objectType === "publicKey" ||
    objectType === "link"
  ) {
    return {
      prepared: false,
      result: {
        verified: false,
        reason: { type: "unsupportedObjectType", objectType },
      },
    };
  }

  const proofValues = root[SECURITY_PROOF];
  if (
    proofValues == null ||
    (Array.isArray(proofValues) && proofValues.length < 1)
  ) {
    return {
      prepared: false,
      root,
      objectType,
      result:
        objectType === "collection"
          ? {
              verified: false,
              reason: { type: "unsecuredCollection" },
            }
          : {
              verified: false,
              reason: { type: "missingProof" },
            },
    };
  }
  if (!Array.isArray(proofValues)) {
    return {
      prepared: false,
      result: {
        verified: false,
        reason: { type: "invalidProof", proofIndex: 0 },
      },
    };
  }
  const rawProofValues = isJsonLdNode(jsonLd)
    ? await getRawProofValues(jsonLd, proofContextLoader)
    : [];
  const proofs: DataIntegrityProof[] = [];
  for (let proofIndex = 0; proofIndex < proofValues.length; proofIndex++) {
    const proofValue = proofValues[proofIndex];
    if (!hasValidPortableProofShape(proofValue)) {
      return {
        prepared: false,
        result: {
          verified: false,
          reason: { type: "invalidProof", proofIndex },
        },
      };
    }
    let proof: DataIntegrityProof;
    try {
      proof = await DataIntegrityProof.fromJsonLd(proofValue, options);
    } catch {
      return {
        prepared: false,
        result: {
          verified: false,
          reason: { type: "invalidProof", proofIndex },
        },
      };
    }
    proofs.push(proof);
  }

  // Validate the whole proof set before resolving any keys.  A later non-DID
  // or cross-authority proof therefore cannot cause unnecessary
  // attacker-controlled document fetches.
  for (let proofIndex = 0; proofIndex < proofs.length; proofIndex++) {
    const verificationMethod = proofs[proofIndex].verificationMethodId;
    if (verificationMethod == null) {
      return {
        prepared: false,
        result: {
          verified: false,
          reason: { type: "invalidProof", proofIndex },
        },
      };
    }
    if (verificationMethod.protocol !== "did:") {
      return {
        prepared: false,
        result: {
          verified: false,
          reason: {
            type: "unsupportedVerificationMethod",
            proofIndex,
            verificationMethod,
          },
        },
      };
    }
    try {
      getFe34Origin(verificationMethod);
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      return {
        prepared: false,
        result: {
          verified: false,
          reason: {
            type: "unsupportedVerificationMethod",
            proofIndex,
            verificationMethod,
          },
        },
      };
    }
    if (getFe34Origin(verificationMethod) !== objectDid) {
      return {
        prepared: false,
        result: {
          verified: false,
          reason: {
            type: "verificationMethodMismatch",
            proofIndex,
            objectId,
            verificationMethod,
          },
        },
      };
    }
  }

  // FEP-ef61 requires a portable actor to list where it can be retrieved.
  // This is checked before any key is resolved, since the document is
  // rejected whether or not its proofs are valid:
  if (
    objectType === "actor" &&
    !hasValidPortableActorGateways(
      root,
      // JCS authenticates unmapped JSON properties, unlike RDF-based suites.
      proofs.every((proof) => proof.cryptosuite === "eddsa-jcs-2022"),
    )
  ) {
    return {
      prepared: false,
      root,
      objectType,
      result: {
        verified: false,
        reason: { type: "invalidGateways" },
      },
    };
  }

  return {
    prepared: true,
    root,
    objectType,
    objectId,
    proofs,
    rawProofValues,
    proofContextLoader,
  };
}

type PortableObjectProofPolicyResult =
  | Extract<VerifyPortableObjectProofResult, { verified: false }>
  | {
      readonly verified: true;
      readonly keys: readonly Multikey[];
      readonly objectId: string;
    };

/**
 * Policy data for a map whose proof still needs cryptographic verification.
 *
 * @internal
 */
export interface PreparedPortableObjectProofPolicy {
  readonly prepared: true;
  readonly verificationMethod: URL;
  readonly objectId: string;
}

/**
 * Checks portable-object policy without resolving keys or verifying signatures.
 *
 * @internal
 */
export async function preparePortableObjectProofPolicy(
  jsonLd: unknown,
  options: VerifyPortableObjectProofOptions = {},
): Promise<
  | PreparedPortableObjectProofPolicy
  | {
      readonly prepared: false;
      readonly result: Extract<
        VerifyPortableObjectProofResult,
        { verified: false }
      >;
    }
> {
  const policyOptions = {
    ...options,
    contextLoader: preloadedOnlyDocumentLoader,
  };
  const prepared = await preparePortableObjectProof(jsonLd, policyOptions);
  if (!prepared.prepared) return { prepared: false, result: prepared.result };
  const policyProof = prepared.proofs[0];
  const literalProof =
    isJsonLdNode(jsonLd) && isJsonLdNode(jsonLd.proof)
      ? (
          await parseRawProofCandidates(
            jsonLd,
            [jsonLd.proof],
            policyOptions,
            prepared.proofContextLoader,
          )
        )[0]?.proof
      : null;
  const verificationMethod = policyProof?.verificationMethodId;
  if (
    prepared.proofs.length !== 1 ||
    policyProof == null ||
    literalProof == null ||
    !sameProof(policyProof, literalProof) ||
    verificationMethod == null
  ) {
    return {
      prepared: false,
      result: {
        verified: false,
        reason: {
          type: "invalidProof",
          proofIndex: prepared.proofs.length > 1 ? 1 : 0,
        },
      },
    };
  }
  return {
    prepared: true,
    verificationMethod,
    objectId: formatIri(prepared.objectId),
  };
}

/**
 * Binds prepared portable-object policy to the map-local verified key.
 *
 * @internal
 */
export function verifyPreparedPortableObjectProofPolicy(
  prepared: PreparedPortableObjectProofPolicy,
  key: Multikey | null,
): PortableObjectProofPolicyResult {
  if (key == null || key.id?.href !== prepared.verificationMethod.href) {
    return {
      verified: false,
      reason: { type: "invalidProof", proofIndex: 0 },
    };
  }
  return { verified: true, keys: [key], objectId: prepared.objectId };
}

/**
 * Applies portable-object proof policy to one map-local cryptographic result.
 *
 * @internal
 */
export async function verifyPortableObjectProofPolicy(
  jsonLd: unknown,
  key: Multikey | null,
  options: VerifyPortableObjectProofOptions = {},
): Promise<PortableObjectProofPolicyResult> {
  const prepared = await preparePortableObjectProofPolicy(jsonLd, options);
  return prepared.prepared
    ? verifyPreparedPortableObjectProofPolicy(prepared, key)
    : prepared.result;
}

/**
 * Verifies the FEP-ef61 Object Integrity Proof policy for a portable object.
 *
 * This applies the FEP-2277 core-type classification to the top-level JSON-LD
 * node.  Portable actors, activities, and objects require proofs.  A portable
 * collection without a proof is reported separately so a caller can apply a
 * gateway trust policy.  Embedded portable objects are not traversed.
 *
 * A portable object is a document whose ID is an `ap:` or `ap+ef61:` URI, or
 * an [FEP-ef61] compatible identifier such as
 * `https://gw.example/.well-known/apgateway/did:key:z6Mk…/actor`, which
 * stands for the portable ID `ap+ef61://did:key:z6Mk…/actor`.
 *
 * Every proof must use a DID URL whose DID matches the portable object's
 * authority, i.e., the DID of its canonical portable ID, and every proof must
 * pass {@link verifyProof}.  A portable actor must also have a non-empty
 * `gateways` list whose items are all HTTP(S) URIs with an empty path, query,
 * and fragment; otherwise, it is rejected with the `invalidGateways` reason
 * before its proofs are verified.  The proofs are verified over the document as
 * given; a compatible identifier is never rewritten into a portable ID.
 * An unmapped literal `gateways` property is also accepted when every proof
 * uses `eddsa-jcs-2022`, which authenticates the original JSON properties.
 *
 * [FEP-ef61]: https://w3id.org/fep/ef61
 *
 * @param jsonLd The JSON-LD document to verify.
 * @param options Additional options.  See also
 *                {@link VerifyPortableObjectProofOptions}.
 * @returns The detailed portable proof-policy result.
 * @throws {TypeError} If the input is not a single JSON-LD object or has a
 *                     malformed portable ID or compatible identifier.
 * @since 2.4.0
 */
export async function verifyPortableObjectProof(
  jsonLd: unknown,
  options: VerifyPortableObjectProofOptions = {},
): Promise<VerifyPortableObjectProofResult> {
  return (await verifyPortableObjectProofWithRoot(jsonLd, options)).result;
}

/**
 * The result of {@link verifyPortableObjectProofWithRoot}.
 * @internal
 */
export interface PortableObjectProofVerification {
  /** The same result as {@link verifyPortableObjectProof} returns. */
  readonly result: VerifyPortableObjectProofResult;
  /**
   * The expanded root node that the proof policy examined, if the document
   * was a portable object that got as far as expansion.
   */
  readonly root?: Record<string, unknown>;
  /** The FEP-2277 core type of {@link root}. */
  readonly objectType?: Fep2277CoreType;
  /**
   * The earliest expiration among the verified proofs, if any of them has
   * one.  Present only when {@link result} is verified.
   */
  readonly expires?: Temporal.Instant;
}

/**
 * Same as {@link verifyPortableObjectProof}, but also returns the expanded
 * root node and its FEP-2277 core type, so that a caller can apply further
 * policy, such as the gateway trust policy for unsecured collections, to the
 * same interpretation of the document.
 * @internal
 */
export async function verifyPortableObjectProofWithRoot(
  jsonLd: unknown,
  options: VerifyPortableObjectProofOptions = {},
  useAuthenticatedRoot = false,
): Promise<PortableObjectProofVerification> {
  const binding = (
    options as {
      [portableDocumentBinding]?: PortableDocumentBinding;
    }
  )[portableDocumentBinding];
  const prepared = await preparePortableObjectProof(jsonLd, options);
  if (!prepared.prepared) {
    return {
      result: prepared.result,
      ...(prepared.root == null ? {} : { root: prepared.root }),
      ...(prepared.objectType == null
        ? {}
        : { objectType: prepared.objectType }),
    };
  }
  const { proofContextLoader } = prepared;
  if (
    getVerificationPolicy(options.signaturePolicy, "objectIntegrityProofs") ===
    false
  ) {
    return {
      result: {
        verified: false,
        reason: { type: "policy-rejected", violation: "scheme-disabled" },
      },
      root: prepared.root,
      objectType: prepared.objectType,
    };
  }
  const messageDigestCache: ProofMessageDigestCache = {
    proofContextLoader,
    requireDocumentContext: binding == null && !useAuthenticatedRoot,
  };
  const { document, proofDocuments, ...result } =
    await verifyPreparedPortableObjectProof(
      jsonLd,
      prepared,
      options,
      messageDigestCache,
    );
  if (!result.verified || document == null || proofDocuments == null) {
    return { result, root: prepared.root, objectType: prepared.objectType };
  }
  const { root } = await expandPortableObjectRoot(
    document,
    proofContextLoader,
    binding?.baseUrl,
  );
  const objectType = classifyFep2277CoreType(root);
  if (root["@id"] !== prepared.root["@id"]) {
    return {
      result: {
        verified: false,
        reason: { type: "invalidProof", proofIndex: 0 },
      },
    };
  }
  if (
    objectType === "verificationMethod" ||
    objectType === "publicKey" ||
    objectType === "link"
  ) {
    return {
      result: {
        verified: false,
        reason: { type: "unsupportedObjectType", objectType },
      },
    };
  }
  if (objectType === "actor" && !hasValidPortableActorGateways(root, true)) {
    return { result: { verified: false, reason: { type: "invalidGateways" } } };
  }
  if (binding != null) {
    // The runtime may parse the document again, but it shares the context
    // snapshot used by this verification and uses the same base URL.
    binding.document = {
      ...document,
      [SECURITY_PROOF]: proofDocuments.map((proof) => ({ "@graph": [proof] })),
    };
  }
  return {
    result,
    root,
    objectType,
    ...(messageDigestCache.expires == null
      ? {}
      : {
          expires: messageDigestCache.expires,
        }),
  };
}

async function verifyPreparedPortableObjectProof(
  jsonLd: unknown,
  prepared: PreparedPortableObjectProof,
  options: VerifyPortableObjectProofOptions,
  messageDigestCache: ProofMessageDigestCache,
): Promise<
  VerifyPortableObjectProofResult & {
    readonly document?: Record<string, unknown>;
    readonly proofDocuments?: readonly Record<string, unknown>[];
  }
> {
  const { proofs, rawProofValues, proofContextLoader } = prepared;

  const keys: Multikey[] = [];
  const proofDocuments: Record<string, unknown>[] = [];
  let document: Record<string, unknown> | undefined;
  let policyRejectedProofs = 0;
  const rawProofCandidates = await parseRawProofCandidates(
    jsonLd as Record<string, unknown>,
    rawProofValues,
    options,
    proofContextLoader,
  );
  const rawProofCandidatePool: RawProofCandidatePool = {
    candidates: rawProofCandidates,
    used: new Set(),
  };
  for (let proofIndex = 0; proofIndex < proofs.length; proofIndex++) {
    const rawProofCandidate = takeRawProofCandidate(
      rawProofCandidatePool,
      proofs[proofIndex],
    );
    if (rawProofCandidate == null) {
      return {
        verified: false,
        reason: { type: "invalidProof", proofIndex },
      };
    }
    const verified = await verifyProofWithMessageDigestCache(
      jsonLd,
      proofs[proofIndex],
      options,
      messageDigestCache,
      rawProofCandidate,
      // Key resolution normally dereferences the `controller` a key claims
      // and requires that actor's own document to list the key back, since
      // the claim and the key come from one host (GHSA-q9f8-5hc7-898f).
      // Portable objects are bound the other way round, and more tightly:
      // the loop above already rejected every proof whose verification
      // method does not share the object id's FEP-ef34 origin, so the signer
      // is pinned by the identifier being verified, before any key is
      // fetched.
      //
      // Running the ActivityPub check on top would also be impossible, not
      // merely redundant: a portable verification method is a DID, and a DID
      // dereferences to a DID document, which is not an actor with a
      // `publicKey`/`assertionMethod` list.  Requiring it would leave every
      // non-`did:key:` portable proof unverifiable.
      //
      // This does not take the key's word for its `controller`.  Key
      // resolution still refuses a key naming anyone other than the DID its
      // own id is a fragment of; see `FetchKeyOptions.keyIdBoundByCaller`.
      true,
    );
    if (
      verified == null &&
      // As in verifyObjectCore(), a well-formed proof whose cryptosuite
      // the policy does not allow is skipped rather than failing the whole
      // object, so that another proof of the same proof set can authenticate
      // it instead, while a malformed one, e.g., one with an empty
      // cryptosuite, still fails it.  The origin check above has already run
      // for the skipped proof too:
      isSkippedByProofPolicy(options.signaturePolicy, proofs[proofIndex])
    ) {
      policyRejectedProofs++;
      continue;
    }
    if (
      verified?.proofDocument == null ||
      (document != null &&
        document !== verified.document &&
        !equalJsonValues(document, verified.document))
    ) {
      return {
        verified: false,
        reason: { type: "invalidProof", proofIndex },
      };
    }
    document = verified.document;
    keys.push(verified.key);
    proofDocuments.push(verified.proofDocument);
  }
  if (policyRejectedProofs > 0 && keys.length < 1) {
    // Proofs that the policy rejects must not let an object pass as if it
    // had none:
    return {
      verified: false,
      reason: { type: "policy-rejected", violation: "algorithm-not-allowed" },
    };
  }
  return { verified: true, keys, document, proofDocuments };
}

/**
 * Options for {@link verifyObject}.
 * @since 0.10.0
 */
export interface VerifyObjectOptions extends VerifyProofOptions {
  /**
   * The default [FEP-ef61] portable object verifier for the property
   * accessors of the returned object and the objects obtained from it, e.g.,
   * `Context.verifyPortableObject`.  It is not used to verify the given
   * object itself.
   *
   * [FEP-ef61]: https://w3id.org/fep/ef61
   * @since 2.4.0
   */
  verifyPortableObject?: PortableObjectVerifier;
}

/**
 * Verifies the given object. Supported proofs must all be valid and
 * authenticate every attribution and actor. Proofs that declare an
 * unsupported cryptosuite for an assertion method are skipped. A proof set
 * containing only such proofs cannot verify the object.
 * @template T The type of the object to verify.
 * @param cls The class of the object to verify.  It must be a subclass of
 *            the {@link Object}.
 * @param jsonLd The JSON-LD object to verify.  It's assumed that the object
 *               is a compacted JSON-LD representation of a `T` with `@context`.
 * @param options Additional options.  See also {@link VerifyObjectOptions}.
 * @returns The object parsed from the authenticated document if the proofs
 *          verify, or `null` if verification fails.
 * @throws {TypeError} If the object is invalid or unsupported.
 * @since 0.10.0
 */
export async function verifyObject<T extends Object>(
  // oxlint-disable-next-line typescript/no-explicit-any
  cls: (new (...args: any[]) => T) & {
    fromJsonLd(jsonLd: unknown, options: VerifyObjectOptions): Promise<T>;
  },
  jsonLd: unknown,
  options: VerifyObjectOptions = {},
): Promise<T | null> {
  const result = await verifyObjectDetailed(cls, jsonLd, options);
  return result.status === "verified" ? result.object : null;
}

/**
 * A key that verified one of the Object Integrity Proofs of an object,
 * together with whom it authenticates.
 * @internal
 */
export interface ProofSigner {
  /**
   * `"actor"`: `id` is the key's controller, an actor.
   * `"portableAuthority"`: `id` is a DID, which authenticates the FEP-ef61
   * portable objects of that DID only.
   */
  readonly kind: "actor" | "portableAuthority";
  readonly id: URL;
  readonly keyId: URL;
}

/** The signed content and the context responses used to parse it. @internal */
export interface AuthenticatedObjectDocument {
  readonly document: Record<string, unknown>;
  readonly contexts: readonly (readonly [string, RemoteDocument])[];
  readonly baseUrl?: string;
  readonly proofs: readonly AuthenticatedProofDocument[];
}

interface AuthenticatedProofDocument {
  readonly document: Record<string, unknown>;
  readonly baseUrl?: string;
  readonly reference?: string;
}

/** Attaches verified proofs and preserves the authenticated JSON-LD. @internal */
export async function withAuthenticatedProofs<T extends Object>(
  object: T,
  proofs: AuthenticatedObjectDocument["proofs"],
  options: VerifyObjectOptions & { contextLoader: DocumentLoader },
): Promise<T> {
  const verified = object.clone(
    {
      proofs: await Promise.all(
        proofs.map(({ document, baseUrl }) =>
          DataIntegrityProof.fromJsonLd(document, {
            ...options,
            ...(baseUrl == null ? {} : { baseUrl: parseIri(baseUrl) }),
          }),
        ),
      ),
    },
    {
      ...options,
      verifyPortableObject: getDefaultPortableObjectVerifier(object),
    },
  ) as T;
  // Keep the vocabulary parser's cache eligibility and canonical IRI form.
  type CachedJsonLd = { _cachedJsonLd?: unknown };
  const document = (object as unknown as CachedJsonLd)._cachedJsonLd;
  if (!isJsonLdNode(document)) return verified;
  const compact =
    !globalThis.Object.hasOwn(document, "proof") &&
    (
      await getJsonLdPropertyNames(
        { ...document, proof: null },
        SECURITY_PROOF,
        [],
        options.contextLoader,
      )
    )?.has("proof");
  const proofValues = proofs.map(({ document, reference }) =>
    reference == null ? document : { "@id": reference },
  );
  const representation = compact
    ? {
        ...document,
        proof: proofValues.length === 1 ? proofValues[0] : proofValues,
      }
    : {
        ...document,
        [SECURITY_PROOF]: proofValues.map((proof) => ({ "@graph": [proof] })),
      };
  // The vocabulary cache accessor preserves fields outside the typed object.
  (verified as unknown as CachedJsonLd)._cachedJsonLd =
    structuredClone(representation);
  return verified;
}

/** Reuses the context responses from proof verification without network access. @internal */
export function authenticatedContextLoader(
  contexts: AuthenticatedObjectDocument["contexts"],
): DocumentLoader {
  const resolutions = new Map(contexts);
  return (url) => {
    const context = resolutions.get(url);
    return context == null
      ? Promise.reject(new TypeError("Missing authenticated JSON-LD context."))
      : Promise.resolve(structuredClone(context));
  };
}

/**
 * The result of {@link verifyObjectDetailed}.
 * @internal
 */
export type VerifyObjectDetailedResult<T> =
  | {
      readonly status: "verified";
      readonly object: T;
      /** The signers of the verified proofs; empty if there were none. */
      readonly signers: readonly ProofSigner[];
      readonly authenticatedDocument?: AuthenticatedObjectDocument;
    }
  | { readonly status: "invalid" }
  | {
      /** A proof's key could not be obtained for a retryable reason. */
      readonly status: "unavailable";
      readonly error: unknown;
    };

/**
 * Same as {@link verifyObject}, but also tells who signed the verified proofs,
 * and whether a failure was caused by a key that could not be obtained for
 * a retryable reason.
 * @param cls The class of the object to verify.
 * @param jsonLd The JSON-LD object to verify.
 * @param options Additional options.
 * @returns The result.
 * @throws {TypeError} If the object is invalid or unsupported.
 * @internal
 */
export async function verifyObjectDetailed<T extends Object>(
  // oxlint-disable-next-line typescript/no-explicit-any
  cls: (new (...args: any[]) => T) & {
    fromJsonLd(jsonLd: unknown, options: VerifyObjectOptions): Promise<T>;
  },
  jsonLd: unknown,
  options: VerifyObjectOptions = {},
): Promise<VerifyObjectDetailedResult<T>> {
  const classify = (
    result: VerifiedObject<T> | null,
    checks: readonly InboxSignatureCheck[],
  ): VerifyObjectDetailedResult<T> => {
    if (result != null) {
      return {
        status: "verified",
        object: result.object,
        signers: result.signers,
        ...(result.authenticatedDocument == null
          ? {}
          : { authenticatedDocument: result.authenticatedDocument }),
      };
    }
    for (const check of checks) {
      if (check.status === "error" && isTransientFetchError(check.error)) {
        return { status: "unavailable", error: check.error };
      }
      if (
        check.status === "rejected" &&
        check.reason.type === "keyFetchError" &&
        isRetryableKeyFetchError(check.reason.result)
      ) {
        return {
          status: "unavailable",
          error:
            "error" in check.reason.result
              ? check.reason.result.error
              : new Error(
                  `Fetching key ${check.reason.keyId.href} failed with ` +
                    `${check.reason.result.status}.`,
                ),
        };
      }
    }
    return { status: "invalid" };
  };
  if (options[verificationObservation]?.attempt == null) {
    const observedOptions = {
      ...options,
      [verificationObservation]: options[verificationObservation] ?? {
        attempts: [],
        captureRawKeyIds: false,
      },
    };
    const tracer = (
      options.tracerProvider ?? trace.getTracerProvider()
    ).getTracer(metadata.name, metadata.version);
    return await tracer.startActiveSpan(
      "object_integrity_proofs.verify_object",
      async (span) => {
        try {
          return await observeAttempt(
            observedOptions,
            "objectIntegrity",
            async (observation) => {
              const result = await verifyObjectCore(cls, jsonLd, {
                ...options,
                [verificationObservation]: observation,
              });
              if (result == null) {
                span.setStatus({ code: SpanStatusCode.ERROR });
                span.setAttribute(
                  "activitypub.verification.failure_reason",
                  observation.attempt?.reason?.type ??
                    "signatureVerificationFailed",
                );
              }
              return classify(result, observation.attempt?.checks ?? []);
            },
            (value) => value.status === "verified",
          );
        } catch (error) {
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
  const checks = options[verificationObservation]!.attempt!.checks;
  const before = checks.length;
  const result = await verifyObjectCore(cls, jsonLd, options);
  return classify(result, checks.slice(before));
}

function isRetryableKeyFetchError(result: FetchKeyErrorResult): boolean {
  if ("error" in result) return isTransientFetchError(result.error);
  return result.status >= 500 || result.status === 408 || result.status === 429;
}

interface VerifiedObject<T> {
  readonly object: T;
  readonly signers: readonly ProofSigner[];
  readonly authenticatedDocument?: AuthenticatedObjectDocument;
}

async function verifyObjectCore<T extends Object>(
  cls: {
    fromJsonLd(jsonLd: unknown, options: VerifyObjectOptions): Promise<T>;
  },
  jsonLd: unknown,
  options: VerifyObjectOptions,
): Promise<VerifiedObject<T> | null> {
  const snapshot = createSnapshotContextLoader(
    options.contextLoader ?? getDocumentLoader(),
  );
  try {
    return await verifyObjectWithContextLoader(cls, jsonLd, {
      ...options,
      contextLoader: snapshot.loader,
    });
  } finally {
    snapshot.release();
  }
}

async function verifyObjectWithContextLoader<T extends Object>(
  cls: {
    fromJsonLd(jsonLd: unknown, options: VerifyObjectOptions): Promise<T>;
  },
  jsonLd: unknown,
  options: VerifyObjectOptions & { contextLoader: DocumentLoader },
): Promise<VerifiedObject<T> | null> {
  const observation = options[verificationObservation];
  const logger = getLogger(["fedify", "sig", "proof"]);
  const receivedObject = await cls.fromJsonLd(jsonLd, options);
  observation?.parsedObject?.(receivedObject);
  if (observation?.subject != null) {
    observation.subject.id =
      receivedObject.id == null ? null : new URL(receivedObject.id.href);
  }
  if (
    getVerificationPolicy(options.signaturePolicy, "objectIntegrityProofs") ===
    false
  ) {
    // Verifying nothing must not pass when the scheme is disabled:
    if (observation?.attempt != null) {
      observation.attempt.reason = {
        type: "policy-rejected",
        violation: "scheme-disabled",
      };
    }
    logger.debug(
      "Object Integrity Proofs are disabled by the signature policy.",
    );
    return null;
  }
  const proofContextLoader = options.contextLoader;
  const rawProofValues = isJsonLdNode(jsonLd)
    ? await getRawProofValues(jsonLd, proofContextLoader)
    : [];
  const rawProofCandidates = isJsonLdNode(jsonLd)
    ? await parseRawProofCandidates(
        jsonLd,
        rawProofValues,
        options,
        proofContextLoader,
      )
    : [];
  const rawProofCandidatePool: RawProofCandidatePool = {
    candidates: rawProofCandidates,
    used: new Set(),
  };
  const baseDocumentLoader = options.documentLoader ?? getDocumentLoader();
  const hydratedCandidates = new Set<number>();
  // Portable proof references are loaded through the gateway dereferencing
  // path, which rejects a document whose @id does not match the reference
  // before it reaches the verifier.  Counting both sides tells whether any
  // loaded portable proof was rejected, so that it is not skipped silently:
  let loadedPortableProofs = 0;
  let acceptedPortableProofs = 0;
  // A portable proof document carries no proof of its own; it is
  // authenticated below, by verifying it against the object:
  // oxlint-disable-next-line eslint/require-await
  const acceptPortableProofDocument: PortableObjectVerifier = async () => {
    acceptedPortableProofs++;
    return { verified: true };
  };
  const proofDocumentLoader: DocumentLoader = async (url, loaderOptions) => {
    const remoteDocument = await baseDocumentLoader(url, loaderOptions);
    if (isPortableId(url)) loadedPortableProofs++;
    const reference = normalizeDocumentUrl(url);
    const candidateIndex = rawProofCandidates.findIndex(
      (candidate, index) =>
        !hydratedCandidates.has(index) &&
        !rawProofCandidatePool.used.has(index) &&
        candidate.reference === reference,
    );
    if (candidateIndex >= 0) {
      hydratedCandidates.add(candidateIndex);
      let parsed: DataIntegrityProof | null = null;
      const contexts =
        options[verificationObservation] != null &&
        options[verificationObservation]?.captureRawKeyIds !== false
          ? recordProofContexts(proofContextLoader)
          : undefined;
      try {
        parsed = await DataIntegrityProof.fromJsonLd(remoteDocument.document, {
          documentLoader: baseDocumentLoader,
          contextLoader: contexts?.loader ?? proofContextLoader,
          tracerProvider: options.tracerProvider,
          baseUrl: parseIri(remoteDocument.documentUrl),
        });
      } catch {
        // The vocabulary parser will report the same malformed remote proof.
      }
      rawProofCandidates[candidateIndex] = {
        value: structuredClone(remoteDocument.document),
        proof: parsed,
        reference,
        baseUrl: remoteDocument.documentUrl,
        declaredKeyId:
          contexts == null
            ? undefined
            : await getAliasedDeclaredProofKeyId(
                remoteDocument.document,
                undefined,
                contexts.replay,
              ),
      };
    }
    return remoteDocument;
  };
  let document: Record<string, unknown> | undefined;
  const verifiedProofs: {
    key: Multikey;
    proof: DataIntegrityProof;
    representation: AuthenticatedProofDocument;
  }[] = [];
  const messageDigestCache: ProofMessageDigestCache = { proofContextLoader };
  let skippedProof = false;
  // The proofs skipped since the signature policy does not allow them:
  let policyRejectedProofs = 0;
  for await (const proof of receivedObject.getProofs({
    ...options,
    documentLoader: proofDocumentLoader,
    // Keep loading portable proof references through the document loader
    // under their own IRIs, so that proofDocumentLoader can match them with
    // their raw proof candidates:
    gateways: [],
    verifyPortableObject: acceptPortableProofDocument,
    // The proofs are cached in the returned object, so they must not keep
    // the verifier that accepts everything as their default:
    inheritPortableObjectVerifier: false,
  })) {
    const rawProofCandidate = takeRawProofCandidate(
      rawProofCandidatePool,
      proof,
    );
    if (rawProofCandidate == null) return null;
    if (
      hasSkippableProofShape(proof) &&
      proof.cryptosuite !== supportedCryptosuite &&
      // A proof that the signature policy rejects is not skipped here, so
      // that its check tells that the policy rejected it:
      checkProofPolicy(options.signaturePolicy, proof.cryptosuite ?? null) ==
        null
    ) {
      skippedProof = true;
      continue;
    }
    const result = await verifyProofWithMessageDigestCache(
      jsonLd,
      proof,
      options,
      messageDigestCache,
      rawProofCandidate,
    );
    if (
      result == null &&
      // A well-formed proof whose cryptosuite the policy does not allow is
      // skipped rather than failing the whole object, as one of an
      // unsupported cryptosuite is above, so that another proof of the same
      // proof set can authenticate the attributions instead; if none does,
      // the attributions stay unauthenticated below.  A malformed one,
      // e.g., one without a cryptosuite, still fails the object:
      isSkippedByProofPolicy(options.signaturePolicy, proof)
    ) {
      policyRejectedProofs++;
      continue;
    }
    if (result?.proofDocument == null) return null;
    if (
      document != null &&
      document !== result.document &&
      !equalJsonValues(document, result.document)
    ) {
      return null;
    }
    document = result.document;
    verifiedProofs.push({
      key: result.key,
      proof,
      representation: {
        document: result.proofDocument,
        baseUrl: rawProofCandidate.baseUrl,
        reference:
          rawProofCandidate.baseUrl == null
            ? undefined
            : rawProofCandidate.reference,
      },
    });
  }
  if (
    (skippedProof && verifiedProofs.length === 0) ||
    acceptedPortableProofs < loadedPortableProofs ||
    rawProofCandidatePool.used.size !== rawProofCandidates.length
  ) {
    logger.debug("Some proofs could not be verified.");
    return null;
  }
  if (policyRejectedProofs > 0 && verifiedProofs.length < 1) {
    // Proofs that the policy rejects must not let an object pass as if it
    // had none, even if it has no attributions to authenticate; the checks
    // tell that the policy rejected them:
    logger.debug("None of the proofs is allowed by the signature policy.");
    return null;
  }

  const contexts = new Map<string, RemoteDocument>();
  const contextState = { base: proofContextLoader, released: false };
  const parsedOptions = {
    ...options,
    contextLoader: markAuthenticatedContextLoader(
      async (url, loaderOptions) => {
        const remote = await proofContextLoader(url, loaderOptions);
        if (!contextState.released) contexts.set(url, structuredClone(remote));
        return remote;
      },
    ),
  };
  registerDocumentLoaderWrapper(parsedOptions.contextLoader, contextState);
  try {
    const object =
      document == null
        ? receivedObject
        : await cls.fromJsonLd(document, parsedOptions);
    const signers: ProofSigner[] = [];
    const attributions = new Set(object.attributionIds.map((uri) => uri.href));
    if (object instanceof Activity) {
      for (const uri of object.actorIds) attributions.add(uri.href);
    }
    for (const { key, proof } of verifiedProofs) {
      if (proof.verificationMethodId == null) return null;
      if (key.controllerId == null) {
        logger.debug("Key {keyId} does not have a controller.", {
          keyId: key.id?.href,
        });
        continue;
      }
      deleteAuthenticatedAttribution(
        attributions,
        key.controllerId,
        proof.verificationMethodId,
      );
      const keyId = proof.verificationMethodId;
      const signer = getAuthenticatedController(key.controllerId, keyId);
      if (
        signer != null &&
        !signers.some(
          (existing) =>
            existing.kind === signer.kind &&
            existing.id.href === signer.id.href &&
            existing.keyId.href === keyId.href,
        )
      )
        signers.push({ ...signer, keyId });
    }
    if (attributions.size > 0) {
      if (observation?.attempt != null) {
        observation.attempt.reason =
          observation.attempt.checks.length === 0
            ? { type: "noSignature" }
            : {
                type: "uncoveredAttribution",
                attributionIds: [...attributions].map((id) => new URL(id)),
              };
      }

      logger.debug(
        "Some attributions are not authenticated by the proofs: {attributions}.",
        { attributions: [...attributions] },
      );
      return null;
    }
    if (document == null) return { object, signers };
    // Parse the proof metadata under the same snapshot as the signed body.
    // Keep the JSON representations for queue replay, including options that
    // the typed vocabulary parser does not model as first-class properties.
    const proofs = verifiedProofs.map(({ representation }) => representation);
    const verified = await withAuthenticatedProofs(
      object,
      proofs,
      parsedOptions,
    );
    observation?.parsedObject?.(verified);
    if (observation?.subject != null) {
      observation.subject.id =
        verified.id == null ? null : new URL(verified.id.href);
    }
    return {
      object: verified,
      signers,
      authenticatedDocument: {
        document,
        contexts: [...contexts],
        baseUrl:
          "baseUrl" in options && options.baseUrl instanceof URL
            ? options.baseUrl.href
            : undefined,
        proofs,
      },
    };
  } finally {
    contextState.released = true;
    contexts.clear();
  }
}

/**
 * Tells whom a key that verified an Object Integrity Proof authenticates.
 * @param key The key, i.e., the proof's verification method.
 * @returns The signer, or `null` if the key authenticates nobody.
 * @internal
 */
export function getProofSigner(key: Multikey): ProofSigner | null {
  if (key.id == null || key.controllerId == null) return null;
  const signer = getAuthenticatedController(key.controllerId, key.id);
  return signer == null ? null : { ...signer, keyId: key.id };
}

/**
 * Tells whom a verified proof authenticates: the key's controller if it is an
 * ordinary actor, or the DID of a portable controller if the verification
 * method belongs to the same DID.
 */
function getAuthenticatedController(
  controllerId: URL,
  verificationMethodId: URL,
): { readonly kind: "actor" | "portableAuthority"; readonly id: URL } | null {
  if (
    !hasCryptographicOrigin(controllerId.href) &&
    !isPortableId(controllerId)
  ) {
    return { kind: "actor", id: controllerId };
  }
  const did = getPortableDid(controllerId);
  if (
    did == null ||
    !hasCryptographicOrigin(verificationMethodId.href) ||
    getPortableDid(verificationMethodId) !== did ||
    !URL.canParse(did)
  ) {
    return null;
  }
  return { kind: "portableAuthority", id: new URL(did) };
}

function deleteAuthenticatedAttribution(
  attributions: Set<string>,
  controllerId: URL,
  verificationMethodId: URL,
): void {
  // A compatible identifier stands for a portable object, so a controller
  // at one is as cryptographic as an `ap:` URI:
  if (
    !hasCryptographicOrigin(controllerId.href) &&
    !isPortableId(controllerId)
  ) {
    attributions.delete(controllerId.href);
    return;
  }
  // Portable attributions, including compatible identifiers, are
  // authenticated only by a proof whose verification method shares their
  // DID; the web origin of a compatible identifier authenticates nothing:
  const did = getPortableDid(controllerId);
  if (
    did == null ||
    !hasCryptographicOrigin(verificationMethodId.href) ||
    getPortableDid(verificationMethodId) !== did
  ) {
    return;
  }
  for (const attribution of [...attributions]) {
    if (
      (hasCryptographicOrigin(attribution) || isPortableId(attribution)) &&
      getPortableDid(attribution) === did
    ) {
      attributions.delete(attribution);
    }
  }
}

function hasCryptographicOrigin(iri: string): boolean {
  return /^did:/i.test(iri) || /^ap(?:\+ef61)?:\/\//i.test(iri);
}
