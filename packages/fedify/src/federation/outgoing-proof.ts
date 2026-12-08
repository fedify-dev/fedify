import type { Activity } from "@fedify/vocab";
import type { CryptoKeyLike, DocumentLoader } from "@fedify/vocab-runtime";
import { isCompatibleEf61Iri } from "@fedify/vocab-runtime/internal/portable-dereference";
import { getLogger } from "@logtape/logtape";
import { trace, type TracerProvider } from "@opentelemetry/api";
import {
  containsCompoundPortableObject,
  findEmbeddedProofWithoutContext,
  findUnsupportedCompoundProofShape,
} from "../sig/compound-proof.ts";
import {
  getPortableDid,
  isPortableId,
  isPortableKeyId,
} from "../sig/portable-key-id.ts";
import { getSigningAlgorithms, type SignaturePolicy } from "../sig/policy.ts";
import { signObject } from "../sig/proof.ts";
import { resolveSigningKey } from "./signing-policy.ts";
import {
  prepareActivityJsonLd,
  signActivityJsonLd,
} from "../compat/delivery-jsonld.ts";

/**
 * A key that could create an Object Integrity Proof for an outgoing activity.
 * @internal
 */
export interface ProofSigningCandidate {
  /** The verification method ID the proof will name. */
  readonly verificationMethod: URL;
  /** The private key.  Keys other than Ed25519 are ignored. */
  readonly privateKey: CryptoKeyLike;
}

/** @internal */
export interface SignOutgoingActivityOptions {
  readonly contextLoader: DocumentLoader;
  readonly tracerProvider?: TracerProvider;
  /**
   * Whether an activity that already carries a proof gets one more proof per
   * key when it is outside the map-local compound-proof profile.  Inside the
   * profile, an existing proof is always kept as is.
   */
  readonly appendToExistingProofs: boolean;
  /**
   * The signature policy.  If it disables signing Object Integrity Proofs,
   * no proof is created.  If it prefers certain cryptosuites, a
   * non-portable activity is signed by the first key that matches them
   * instead of every Ed25519 key.
   */
  readonly signaturePolicy?: SignaturePolicy;
  /**
   * Whether to warn if no key satisfies the signature policy.  It is `false`
   * when the activity has already been through this function with the same
   * policy, so that the warning is not repeated.
   * @default `true`
   */
  readonly diagnose?: boolean;
}

/** @internal */
export interface SignOutgoingActivityResult {
  readonly activity: Activity;
  /** Exact normalized JSON signed by this call, when normalization changed it. */
  readonly jsonLd?: unknown;
  /** Whether the resulting activity carries at least one proof. */
  readonly hasProof: boolean;
  /** Whether this call created a proof. */
  readonly proofCreated: boolean;
}

function formatKeyIds(candidates: readonly ProofSigningCandidate[]): string {
  return candidates.map((c) => c.verificationMethod.href).join(", ");
}

/**
 * Rejects an activity of a portable actor whose ID cannot be authenticated by
 * the actor's DID: FEP-ef61 requires the activity to be a portable object
 * signed by that DID, so its ID has to be a portable ID, i.e., an `ap:` or
 * `ap+ef61:` URI or a compatible identifier, with the same DID.  A portable
 * actor is one whose ID is such an ID as well.
 * @throws {TypeError} If the activity is performed by a portable actor, but
 *                     its ID is not a portable ID of the actor's DID, its
 *                     portable actors do not share a DID, or the ID of one of
 *                     them is a malformed compatible identifier.
 * @internal
 */
export function assertPortableActorActivity(activity: Activity): void {
  const portableActors = activity.actorIds.filter((id) => isPortableId(id));
  if (portableActors.length < 1) return;
  const dids = portableActors.map((actorId) => {
    const did = getPortableDid(actorId);
    if (did == null) {
      throw new TypeError(
        `The activity ${activity.id?.href} is performed by the actor ` +
          `${actorId.href}, whose ID is a malformed FEP-ef61 portable ID.  ` +
          `A compatible identifier must have a valid DID and an object ` +
          `path, and must not have credentials or @gateway location hints.`,
      );
    }
    return did;
  });
  const did = dids[0];
  if (dids.some((d) => d !== did)) {
    throw new TypeError(
      `The activity ${activity.id?.href} has portable actors with different ` +
        `DIDs (${portableActors.map((a) => a.href).join(", ")}); ` +
        `a portable activity is signed by a single DID.`,
    );
  }
  if (
    activity.id == null ||
    !isPortableId(activity.id) ||
    getPortableDid(activity.id) !== did
  ) {
    throw new TypeError(
      `The activity ${activity.id?.href} is performed by the portable actor ` +
        `${portableActors[0].href}, so its ID has to be an ap: or ap+ef61: ` +
        `URI, or an FEP-ef61 compatible identifier, with the same DID ` +
        `(${did}), as FEP-ef61 requires it to carry an Object Integrity ` +
        `Proof made by that DID.`,
    );
  }
  // Receivers compare DIDs, not gateways, so this is not an error, but
  // FEP-ef61 requires publishers to build compatible identifiers with
  // the actor's first gateway, which the actor and the activity then share:
  if (!isCompatibleEf61Iri(activity.id)) return;
  const mismatched = portableActors.find(
    (actorId) =>
      isCompatibleEf61Iri(actorId) && actorId.origin !== activity.id?.origin,
  );
  if (mismatched == null) return;
  getLogger(["fedify", "federation", "outbox"]).warn(
    "The activity {activityId} and its actor {actorId} are identified by " +
      "FEP-ef61 compatible identifiers on different gateways.  FEP-ef61 " +
      "requires publishers to use the first gateway in the actor's gateways " +
      "when constructing compatible identifiers.",
    { activityId: activity.id.href, actorId: mismatched.href },
  );
}

/**
 * Creates the Object Integrity Proofs Fedify attaches to an outgoing activity.
 *
 * Keys whose IDs are FEP-ef61 compatible identifiers are gateway keys, which
 * never sign proofs.  A portable activity, i.e., one with an `ap:` or
 * `ap+ef61:` ID or a compatible identifier, that carries no proof is signed only by the one Ed25519 key
 * whose verification method is a DID URL for its DID, even if it is the only
 * key; if no key or more than one key qualifies, this function throws.  If
 * the signature policy prefers cryptosuites, the first of these keys that
 * matches them signs it instead, so more than one key may qualify, e.g.,
 * during a key rotation.
 *
 * Outside the map-local compound-proof profile, i.e., when the activity
 * embeds no portable object, every Ed25519 key signs the activity, as it
 * always has.  Inside the profile, which accepts exactly one direct proof per
 * map, Fedify creates at most one proof:
 *
 *  -  An activity that already carries a proof is kept as is.
 *  -  A single Ed25519 key signs a non-portable activity.
 *  -  With several Ed25519 keys, a non-portable activity is ambiguous, and
 *     this function throws.
 *
 * @throws {TypeError} If a single proof key cannot be chosen, or the activity
 *                     is performed by a portable actor but is not a portable
 *                     activity of the same DID.
 * @internal
 */
export async function signOutgoingActivity(
  activity: Activity,
  candidates: readonly ProofSigningCandidate[],
  options: SignOutgoingActivityOptions,
): Promise<SignOutgoingActivityResult> {
  const { contextLoader, tracerProvider } = options;
  assertPortableActorActivity(activity);
  const sign = async (
    selected: readonly ProofSigningCandidate[],
  ): Promise<SignOutgoingActivityResult> => {
    const prepared = !hasProof
      ? await prepareActivityJsonLd(activity, contextLoader)
      : undefined;
    if (prepared != null) {
      const signed = await signActivityJsonLd(
        activity,
        prepared,
        selected.map(({ verificationMethod, privateKey }) => ({
          keyId: verificationMethod,
          privateKey,
        })),
        { tracerProvider: tracerProvider ?? trace.getTracerProvider() },
      );
      return { ...signed, hasProof: true, proofCreated: true };
    }
    for (const { verificationMethod, privateKey } of selected) {
      activity = await signObject(activity, privateKey, verificationMethod, {
        contextLoader,
        tracerProvider,
      });
    }
    return { activity, hasProof: true, proofCreated: true };
  };
  let hasProof = false;
  for await (const _ of activity.getProofs({ contextLoader })) {
    hasProof = true;
    break;
  }
  const { signaturePolicy } = options;
  const algorithms = getSigningAlgorithms(
    signaturePolicy,
    "objectIntegrityProofs",
  );
  if (algorithms === false) {
    const logger = getLogger(["fedify", "federation", "outbox"]);
    if (!hasProof && activity.id != null && isPortableId(activity.id)) {
      logger.warn(
        "Signing Object Integrity Proofs is disabled by the signature " +
          "policy, so the portable activity {activityId} is sent without " +
          "a proof.  Receivers authenticate a portable activity only by its " +
          "proof, so they will reject it.",
        { activityId: activity.id.href },
      );
    } else {
      logger.debug(
        "Signing Object Integrity Proofs is disabled by the signature " +
          "policy, so the activity {activityId} is sent without a new proof.",
        { activityId: activity.id?.href },
      );
    }
    return { activity, hasProof, proofCreated: false };
  }
  let keys = candidates.filter(
    (c) =>
      c.privateKey.algorithm.name === "Ed25519" &&
      // Gateway keys and keys at ap: URIs only sign HTTP requests; a proof
      // made with a gateway key would claim that the gateway authored
      // the activity, and a portable activity's proof is made by its DID:
      !isPortableKeyId(c.verificationMethod),
  );
  // Chooses the one key that the explicit policy prefers among the keys:
  const resolvePolicyKey = (
    eligible: readonly ProofSigningCandidate[],
  ): ProofSigningCandidate | null =>
    resolveSigningKey(
      signaturePolicy,
      "objectIntegrityProofs",
      eligible.map((candidate) => ({
        keyId: candidate.verificationMethod,
        privateKey: candidate.privateKey,
        candidate,
      })),
      () => null,
      {
        ...(activity.id == null
          ? { description: "an activity without an ID" }
          : {
              description: "the activity {activityId}",
              properties: { activityId: activity.id.href },
            }),
        diagnose: options.diagnose,
        keys: candidates.map((c) => ({
          keyId: c.verificationMethod,
          privateKey: c.privateKey,
        })),
      },
    )?.candidate ?? null;
  if (!hasProof && activity.id != null && isPortableId(activity.id)) {
    // The single-key shortcut below does not apply: FEP-ef61 accepts only
    // a proof made by the activity's own DID.
    if (algorithms == null) {
      return await sign(selectPortableActivityKey(activity, activity.id, keys));
    }
    // An explicit policy makes a single proof, so it chooses among the keys
    // of the activity's DID, e.g., the old and the new key during a key
    // rotation, instead of requiring exactly one of them:
    const key = resolvePolicyKey(
      getPortableActivityKeys(activity.id, keys, false),
    );
    if (key == null) return { activity, hasProof, proofCreated: false };
    return await sign([key]);
  }
  if (hasProof && !options.appendToExistingProofs) {
    return { activity, hasProof, proofCreated: false };
  }
  if (algorithms != null) {
    // Even if the actor has no key that can make a proof at all, an explicit
    // policy that cannot be met is diagnosed here; sendActivity() leaves it
    // to this function:
    const key = resolvePolicyKey(keys);
    if (key == null) return { activity, hasProof, proofCreated: false };
    keys = [key];
  }
  if (keys.length < 1) return { activity, hasProof, proofCreated: false };
  // A single key produces a single proof whatever the document contains, so
  // the activity need not be serialized to find out.
  if (keys.length < 2 && !hasProof) return await sign(keys);
  const compound = containsCompoundPortableObject(
    await activity.toJsonLd({ format: "compact", contextLoader }),
  );
  if (!compound) return await sign(keys);
  const logger = getLogger(["fedify", "federation", "outbox"]);
  const activityId = activity.id?.href;
  if (hasProof) {
    logger.debug(
      "The activity {activityId} embeds portable objects and already carries " +
        "a proof, so no further proof is added; the map-local compound-proof " +
        "profile accepts exactly one direct proof per map.",
      { activityId },
    );
    return { activity, hasProof, proofCreated: false };
  }
  // An unsigned portable activity was handled above, so the activity is not
  // portable itself, but embeds portable objects:
  throw new TypeError(
    `Cannot choose an Object Integrity Proof key for the activity ` +
      `${activityId}: it embeds portable objects, so it falls under the ` +
      `map-local compound-proof profile, which accepts exactly one direct ` +
      `proof per map, but ${keys.length} Ed25519 keys were supplied ` +
      `(${formatKeyIds(keys)}).  Send it with explicit sender keys that ` +
      `contain exactly one Ed25519 key (RSA keys for HTTP Signatures may ` +
      `stay), or sign it with signObject() before sending it.`,
  );
}

/**
 * Chooses the one Ed25519 key that can sign a portable activity: the key
 * whose verification method is a DID URL for the activity's DID.
 * @throws {TypeError} If no key or more than one key qualifies.
 */
function selectPortableActivityKey(
  activity: Activity,
  activityId: URL,
  keys: readonly ProofSigningCandidate[],
): readonly ProofSigningCandidate[] {
  const eligible = getPortableActivityKeys(activityId, keys, true);
  getLogger(["fedify", "federation", "outbox"]).debug(
    "The portable activity {activityId} is signed only by {keyId}, the one " +
      "Ed25519 key whose verification method matches its DID.",
    {
      activityId: activity.id?.href,
      keyId: eligible[0].verificationMethod.href,
    },
  );
  return eligible;
}

/**
 * Gets the Ed25519 keys that can sign a portable activity: the keys whose
 * verification methods are DID URLs for the activity's DID.
 * @param activityId The ID of the portable activity.
 * @param keys The Ed25519 keys.
 * @param single Whether exactly one key has to qualify.  Otherwise, at least
 *               one key has to.
 * @throws {TypeError} If no key qualifies, or `single` is `true` and more
 *                     than one key qualifies.
 */
function getPortableActivityKeys(
  activityId: URL,
  keys: readonly ProofSigningCandidate[],
  single: boolean,
): readonly ProofSigningCandidate[] {
  // The DID of a compatible identifier is not its web origin, so the DIDs
  // are compared rather than the FEP-fe34 origins of the IDs:
  const activityDid = getPortableDid(activityId);
  if (activityDid == null) {
    throw new TypeError(
      `Cannot sign the portable activity ${activityId.href}, as its ID is ` +
        `a malformed FEP-ef61 portable ID.  A compatible identifier must ` +
        `have a valid DID and an object path, and must not have credentials ` +
        `or @gateway location hints.`,
    );
  }
  const eligible = keys.filter(
    (c) =>
      c.verificationMethod.protocol === "did:" &&
      getPortableDid(c.verificationMethod) === activityDid,
  );
  if (eligible.length < 1 || (single && eligible.length > 1)) {
    throw new TypeError(
      `Cannot choose an Object Integrity Proof key for the portable activity ` +
        `${activityId.href}: ` +
        (eligible.length < 1
          ? `none of its ${keys.length} Ed25519 keys (${formatKeyIds(keys)}) `
          : `${eligible.length} of its Ed25519 keys ` +
            `(${formatKeyIds(eligible)}) `) +
        `${eligible.length < 1 ? "is" : "are"} a DID URL verification ` +
        `method for ${activityDid}.  FEP-ef61 requires a portable activity's ` +
        `proof to be made by its DID, and the map-local compound-proof ` +
        `profile accepts exactly one direct proof per map.  Gateway keys, ` +
        `whose IDs are compatible identifiers, never sign proofs.  Supply ` +
        `${single ? "exactly one" : "an"} Ed25519 key whose key ID is a DID ` +
        `URL for ${activityDid}, or sign the activity with signObject() ` +
        `before sending it.`,
    );
  }
  return eligible;
}

/**
 * Rejects an outgoing activity whose proofs Fedify's own inbox would reject
 * as unsupported: a document with portable objects in which some map carries
 * a proof set or another value that is not a single proof map, or in which
 * an embedded map carries a proof but not its own `@context`, e.g., a signed
 * object parsed from a received document and rebuilt under the activity's
 * context.
 *
 * @param jsonLd The compact JSON-LD document about to be delivered.
 * @param activityId The activity ID, for the error message.
 * @throws {TypeError} If the document has an unsupported proof shape.
 * @internal
 */
export function assertSupportedCompoundProofShape(
  jsonLd: unknown,
  activityId: string | undefined,
): void {
  if (!containsCompoundPortableObject(jsonLd)) return;
  const path = findUnsupportedCompoundProofShape(jsonLd);
  if (path != null) {
    throw new TypeError(
      `Cannot send the activity ${activityId}: it embeds portable objects, ` +
        `but its proof at the JSON Pointer ${JSON.stringify(path)} is not a ` +
        `single proof map.  The map-local compound-proof profile accepts ` +
        `exactly one direct proof per map, so Fedify inboxes would reject ` +
        `the activity.  Sign each object with exactly one key.`,
    );
  }
  const embedded = findEmbeddedProofWithoutContext(jsonLd);
  if (embedded != null) {
    throw new TypeError(
      `Cannot send the activity ${activityId}: it embeds portable objects, ` +
        `but the map at the JSON Pointer ${JSON.stringify(embedded)} carries ` +
        `a proof without its own @context.  The map-local compound-proof ` +
        `profile verifies each proof-bearing map on its own, so Fedify ` +
        `inboxes would reject the activity.  This happens when a signed ` +
        `object parsed from a received document, e.g., a Follow in an ` +
        `inbox listener, is embedded, as it is rebuilt under the activity's ` +
        `context and its proof no longer covers it.  Refer to such an object ` +
        `by its ID instead, e.g., new Accept({ object: follow.id }), or embed ` +
        `an object that you signed with signObject().`,
    );
  }
}
