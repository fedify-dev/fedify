import type { CryptoKeyLike } from "@fedify/vocab-runtime";
import { asCryptoKey } from "@fedify/vocab-runtime/internal";
import { getLogger } from "@logtape/logtape";
import type { HttpSigningPlan } from "../sig/http.ts";
import {
  describeKeyAlgorithm,
  getSigningAlgorithms,
  normalizeSignaturePolicy,
  selectSigningKey,
  type SignaturePolicy,
  type SignatureScheme,
} from "../sig/policy.ts";

/**
 * A key pair that may sign an outgoing message.
 * @internal
 */
export interface SigningKeyPair {
  readonly keyId: URL;
  readonly privateKey: CryptoKeyLike;
}

/**
 * What is being signed, for diagnostics.
 * @internal
 */
export interface SigningSubject {
  /**
   * What the signature would be made for, e.g., `"the request to {url}"`.
   * It becomes part of a LogTape message template, so it has to be a fixed
   * string: put dynamic values, e.g., IDs, which may contain braces, in
   * {@link properties} and refer to them with placeholders instead of
   * interpolating them.
   */
  readonly description: string;
  /** Additional properties of the log records. */
  readonly properties?: Record<string, unknown>;
  /**
   * All keys of the actor, which the diagnostics list if no key satisfies
   * the policy.  If omitted, the candidate keys are listed.  It is for when
   * the candidates are a subset of them, e.g., only the Ed25519 keys, so
   * that the diagnostics tell what keys the actor has.
   */
  readonly keys?: readonly SigningKeyPair[];
  /**
   * Whether to warn if no key satisfies the policy.  It is `false` when
   * the same message has already been diagnosed, so that the warning is
   * not repeated.
   * @default `true`
   */
  readonly diagnose?: boolean;
}

const SCHEME_NAMES: Readonly<Record<SignatureScheme, string>> = {
  httpSignatures: "HTTP Signatures (draft-cavage)",
  httpMessageSignatures: "HTTP Message Signatures (RFC 9421)",
  linkedDataSignatures: "Linked Data Signatures",
  objectIntegrityProofs: "Object Integrity Proofs",
};

/**
 * Describes keys for diagnostics, without their key material.
 * @internal
 */
export function describeSigningKeys(
  keys: readonly SigningKeyPair[],
): { keyId: string; algorithm: string; modulusLength?: number }[] {
  return keys.map(({ keyId, privateKey }) => ({
    keyId: keyId.href,
    ...describeKeyAlgorithm(privateKey),
  }));
}

/**
 * Chooses the key to sign with in a scheme according to the signature
 * policy, and logs why no key is chosen if the policy is the reason.
 * @param policy The signature policy.
 * @param scheme The signature scheme.
 * @param keys The candidate keys, i.e., the keys of the actor that the
 *             scheme can sign with regardless of the policy.
 * @param defaultKey Chooses the key if the policy does not say anything
 *                   about signing with the scheme.
 * @param subject What is being signed, for diagnostics.
 * @returns The key, or `null` if nothing should be signed with the scheme.
 * @internal
 */
export function resolveSigningKey<K extends SigningKeyPair>(
  policy: SignaturePolicy | undefined,
  scheme: SignatureScheme,
  keys: readonly K[],
  defaultKey: (keys: readonly K[]) => K | null,
  subject: SigningSubject,
): K | null {
  const algorithms = getSigningAlgorithms(policy, scheme);
  const logger = getLogger(["fedify", "federation", "signature-policy"]);
  if (algorithms === false) {
    logger.debug(
      `{scheme} are disabled by the signature policy, so ` +
        `${subject.description} is not signed with them.`,
      { ...subject.properties, scheme: SCHEME_NAMES[scheme] },
    );
    return null;
  }
  if (algorithms == null) return defaultKey(keys);
  const key = selectSigningKey(algorithms, keys);
  if (key == null && subject.diagnose !== false) {
    logger.warn(
      `None of the keys satisfies signaturePolicy.{policyScheme}.sign, so ` +
        `${subject.description} is sent without {scheme}.  Add a key that ` +
        `matches one of the preferred entries to the key pairs dispatcher, ` +
        `or change the policy.`,
      {
        ...subject.properties,
        scheme: SCHEME_NAMES[scheme],
        policyScheme: scheme,
        prefer: normalizeSignaturePolicy(policy)?.[scheme]?.sign,
        keys: describeSigningKeys(subject.keys ?? keys),
      },
    );
  }
  return key;
}

/**
 * Returns the first RSASSA-PKCS1-v1_5 key that uses SHA-256, which is what
 * Fedify signs HTTP requests and Linked Data Signatures with by default.
 * An RSA key with another hash algorithm cannot sign them, so it is skipped.
 * @internal
 */
export function getFirstRsaSha256Key<K extends SigningKeyPair>(
  keys: readonly K[],
): K | null {
  return (
    keys.find(
      ({ privateKey: { algorithm } }) =>
        algorithm.name === "RSASSA-PKCS1-v1_5" &&
        (algorithm as { hash?: { name?: string } }).hash?.name === "SHA-256",
    ) ?? null
  );
}

/**
 * Whether a key can sign HTTP Signatures (draft-cavage), which only
 * RSASSA-PKCS1-v1_5 keys can, unlike HTTP Message Signatures (RFC 9421),
 * which Ed25519 keys can sign as well.
 */
function canSignDraftCavage(key: SigningKeyPair): boolean {
  return key.privateKey.algorithm.name === "RSASSA-PKCS1-v1_5";
}

/**
 * Whether a key can sign HTTP requests in any HTTP signature scheme.  A key
 * whose ID is a DID URL, e.g., a portable actor's `did:key` key, which signs
 * only its Object Integrity Proofs, cannot: verifiers resolve the key ID of
 * an HTTP signature to a `CryptographicKey`, which a DID URL does not
 * dereference to.  An HTTPS key ID of a gateway, including an FEP-ef61
 * compatible identifier, can.
 * @internal
 */
export function canSignHttpRequests(key: SigningKeyPair): boolean {
  return key.keyId.protocol !== "did:";
}

/**
 * Plans which keys sign an HTTP request in each HTTP signature scheme.
 * HTTP Signatures (draft-cavage) are planned only with RSASSA-PKCS1-v1_5
 * keys, so that the plan never has double-knocking sign them with a key,
 * e.g., an Ed25519 key, that can sign only HTTP Message Signatures (RFC 9421).
 * Neither scheme is planned with a key that cannot sign HTTP requests at all,
 * i.e., a key whose ID is a DID URL; see {@link canSignHttpRequests}.
 * @param policy The signature policy.
 * @param keys The keys of the actor.
 * @param subject What is being signed, for diagnostics.
 * @param defaultKey Chooses the key for a scheme the policy says nothing
 *                   about.  The first RSA key that uses SHA-256 by default.
 * @returns The plan.  It is empty if the request should not be signed.
 * @internal
 */
export function planHttpSigning<K extends SigningKeyPair>(
  policy: SignaturePolicy | undefined,
  keys: readonly K[],
  subject: SigningSubject,
  defaultKey: (keys: readonly K[]) => K | null = getFirstRsaSha256Key,
): HttpSigningPlan {
  // The diagnostics list all the keys of the actor, not only the candidates:
  const diagnosed = { ...subject, keys: subject.keys ?? keys };
  const candidates = keys.filter(canSignHttpRequests);
  const draft = resolveSigningKey(
    policy,
    "httpSignatures",
    candidates.filter(canSignDraftCavage),
    defaultKey,
    diagnosed,
  );
  const rfc9421 = resolveSigningKey(
    policy,
    "httpMessageSignatures",
    candidates,
    defaultKey,
    diagnosed,
  );
  return toPlan(policy, draft, rfc9421);
}

/**
 * Plans to sign HTTP requests with the keys already chosen for each HTTP
 * signature scheme, e.g., the ones that Fedify gives a custom authenticated
 * document loader factory.  The policy can still turn off a scheme, or rule
 * out the key chosen for it.  As {@link planHttpSigning} does, it warns if
 * no key satisfies an explicit preference of a scheme, including when no
 * key, or a key that cannot sign the scheme, is given for it.
 * @param policy The signature policy.
 * @param keys The keys for each scheme.
 * @param subject What is being signed, for diagnostics.
 * @returns The plan.  It is empty if the requests should not be signed.
 * @internal
 */
export function planHttpSigningWithKeys(
  policy: SignaturePolicy | undefined,
  keys: {
    readonly httpSignatures?: SigningKeyPair;
    readonly httpMessageSignatures?: SigningKeyPair & {
      readonly mode?: HttpSigningPlan["rfc9421Mode"];
    };
  },
  subject: SigningSubject,
): HttpSigningPlan {
  // The diagnostics list all the given keys, not only the candidates:
  const diagnosed = {
    ...subject,
    keys:
      subject.keys ??
      [...new Set([keys.httpSignatures, keys.httpMessageSignatures])].filter(
        (key): key is SigningKeyPair => key != null,
      ),
  };
  const resolve = (scheme: "httpSignatures" | "httpMessageSignatures") => {
    const key = keys[scheme];
    // As planHttpSigning() does, no scheme is planned with a key that cannot
    // sign HTTP requests, nor HTTP Signatures (draft-cavage) with a key that
    // cannot sign them:
    const candidates =
      key == null ||
      !canSignHttpRequests(key) ||
      (scheme === "httpSignatures" && !canSignDraftCavage(key))
        ? []
        : [key];
    return resolveSigningKey(
      policy,
      scheme,
      candidates,
      (candidates) => candidates[0] ?? null,
      diagnosed,
    );
  };
  return toPlan(
    policy,
    resolve("httpSignatures"),
    resolve("httpMessageSignatures"),
    keys.httpMessageSignatures?.mode,
  );
}

function toPlan(
  policy: SignaturePolicy | undefined,
  draft: SigningKeyPair | null,
  rfc9421: SigningKeyPair | null,
  rfc9421Mode?: HttpSigningPlan["rfc9421Mode"],
): HttpSigningPlan {
  const rfc9421Policy =
    normalizeSignaturePolicy(policy)?.httpMessageSignatures?.sign;
  // An explicit signing policy creates as many signatures as its mode says.
  // Otherwise, the mode that came with the key applies, i.e., that of
  // the policy that chose the key, e.g., what a signing callback decided:
  const mode =
    rfc9421Policy == null ||
    rfc9421Policy === false ||
    rfc9421Policy === "default"
      ? rfc9421Mode
      : (rfc9421Policy.mode ?? "first-match");
  return {
    ...(draft == null
      ? {}
      : { draft: { keyId: draft.keyId, privateKey: draft.privateKey } }),
    ...(rfc9421 == null
      ? {}
      : { rfc9421: { keyId: rfc9421.keyId, privateKey: rfc9421.privateKey } }),
    ...(rfc9421 == null || mode == null ? {} : { rfc9421Mode: mode }),
  };
}

// The signing keys that Fedify has given a custom authenticated document
// loader factory, each with the policy that chose and diagnosed them:
const diagnosedSigningKeys = new WeakMap<object, SignaturePolicy>();

/**
 * Remembers that the keys have been chosen and diagnosed with the policy, so
 * that {@link isDiagnosedSigningKeys} tells a loader made with them not to
 * diagnose them again.  The keys are frozen, so that what was diagnosed
 * cannot change afterwards.
 * @param keys The keys for each HTTP signature scheme, or the function that
 *             gives the keys that Fedify chooses and diagnoses for each
 *             document.
 * @param policy The policy that chose them.
 * @returns The frozen keys.
 * @internal
 */
export function markDiagnosedSigningKeys<T extends object>(
  keys: T,
  policy: SignaturePolicy,
): T {
  for (const key of Object.values(keys)) Object.freeze(key);
  Object.freeze(keys);
  diagnosedSigningKeys.set(keys, policy);
  return keys;
}

/**
 * Whether the keys are the very ones that {@link markDiagnosedSigningKeys}
 * remembered with the same policy object, i.e., whether Fedify has already
 * diagnosed them.  Equal but distinct keys or policies are not.
 * @param keys The keys for each HTTP signature scheme.
 * @param policy The policy to sign with.
 * @returns `true` if the keys have been diagnosed with the policy.
 * @internal
 */
export function isDiagnosedSigningKeys(
  keys: object,
  policy: SignaturePolicy | undefined,
): boolean {
  return policy != null && diagnosedSigningKeys.get(keys) === policy;
}

/**
 * Gets the keys of a plan for each HTTP signature scheme, as a custom
 * authenticated document loader factory gets them.
 * @internal
 */
export function getHttpSigningKeys(plan: HttpSigningPlan): {
  httpSignatures?: { keyId: URL; privateKey: CryptoKey };
  httpMessageSignatures?: {
    keyId: URL;
    privateKey: CryptoKey;
    mode?: NonNullable<HttpSigningPlan["rfc9421Mode"]>;
  };
} {
  return {
    ...(plan.draft == null
      ? {}
      : {
          httpSignatures: {
            keyId: plan.draft.keyId,
            privateKey: asCryptoKey(plan.draft.privateKey),
          },
        }),
    ...(plan.rfc9421 == null
      ? {}
      : {
          httpMessageSignatures: {
            keyId: plan.rfc9421.keyId,
            privateKey: asCryptoKey(plan.rfc9421.privateKey),
            // The mode travels with the key, since the policy that
            // a loader gets with the keys may not say it, e.g., when
            // a signing callback has decided it:
            ...(plan.rfc9421Mode == null ? {} : { mode: plan.rfc9421Mode }),
          },
        }),
  };
}

/**
 * Whether the policy says anything about signing HTTP requests.
 * @internal
 */
export function hasHttpSigningPolicy(
  policy: SignaturePolicy | undefined,
): boolean {
  return (
    getSigningAlgorithms(policy, "httpSignatures") !== undefined ||
    getSigningAlgorithms(policy, "httpMessageSignatures") !== undefined
  );
}

/**
 * Tells whether a delivery should diagnose its HTTP signing against
 * the signature policy, i.e., warn if no key satisfies an explicit
 * preference.  See {@link createSigningPolicyDiagnosisClaim}.
 * @param policy The signature policy.
 * @param activityId The ID of the activity being delivered.
 * @param keys The keys that the delivery is signed with.
 * @returns `true` if the delivery should diagnose.
 * @internal
 */
export type SigningPolicyDiagnosisClaim = (
  policy: SignaturePolicy | undefined,
  activityId: string | null | undefined,
  keys: readonly SigningKeyPair[],
) => boolean;

/**
 * Creates a function that lets only the first delivery of an activity
 * diagnose its HTTP signing against the signature policy, so that an activity
 * delivered to many inboxes, or retried, warns once instead of once per inbox
 * and attempt.  A delivery with another policy or other keys, e.g., one that
 * the queue delivers after the policy or the actor's keys have changed, is
 * diagnosed afresh, since the outcome may differ.
 * @param capacity How many deliveries to remember.  The oldest one is
 *                 forgotten first, and is then diagnosed again.
 * @returns The function.
 * @internal
 */
export function createSigningPolicyDiagnosisClaim(
  capacity: number = 1024,
): SigningPolicyDiagnosisClaim {
  const diagnosed = new Set<string>();
  // Policies are told apart by their identity.  Deliveries of different
  // activities can follow different policies at the same time, e.g., when
  // signing settings are given for a single send, so each policy gets
  // a number instead of the deliveries of the previous one being forgotten:
  const policyNumbers = new WeakMap<object, number>();
  let policyCount = 0;
  return (policy, activityId, keys) => {
    // Nothing is diagnosed without an explicit policy or keys, and a delivery
    // without an activity ID cannot be told apart from others:
    if (
      activityId == null ||
      keys.length < 1 ||
      !hasHttpSigningPolicy(policy)
    ) {
      return true;
    }
    let policyNumber = policyNumbers.get(policy!);
    if (policyNumber == null) {
      policyNumbers.set(policy!, (policyNumber = policyCount++));
    }
    // The policy chooses keys by their IDs' order and algorithms only:
    const entry = JSON.stringify([
      policyNumber,
      activityId,
      describeSigningKeys(keys),
    ]);
    if (diagnosed.has(entry)) return false;
    if (diagnosed.size >= capacity) {
      const [oldest] = diagnosed;
      diagnosed.delete(oldest);
    }
    diagnosed.add(entry);
    return true;
  };
}

/**
 * Whether the policy says nothing about signing in at least one HTTP
 * signature scheme, which then signs with the default key, i.e., the first
 * RSA key.  Unlike an explicit preference, the default does not warn if
 * no key qualifies, so the caller has to.
 * @internal
 */
export function hasDefaultHttpSigningScheme(
  policy: SignaturePolicy | undefined,
): boolean {
  return (
    getSigningAlgorithms(policy, "httpSignatures") === undefined ||
    getSigningAlgorithms(policy, "httpMessageSignatures") === undefined
  );
}

/**
 * Gets the identity of a plan that a single-identity API, e.g., a custom
 * authenticated document loader factory, should sign with.
 * @internal
 */
export function getPrimaryIdentity(
  plan: HttpSigningPlan,
): SigningKeyPair | null {
  return plan.rfc9421 ?? plan.draft ?? null;
}
