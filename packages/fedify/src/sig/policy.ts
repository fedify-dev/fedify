/**
 * Policies for creating and accepting signatures of the four signature
 * schemes Fedify supports.
 *
 * @module
 */
import type { CryptoKeyLike } from "@fedify/vocab-runtime";

/**
 * An RSASSA-PKCS1-v1_5 key, described the way the Web Cryptography API
 * describes key algorithms.
 * @since 2.5.0
 */
export interface RsaPkcs1Algorithm {
  /** The name of the algorithm. */
  readonly name: "RSASSA-PKCS1-v1_5";

  /**
   * The hash algorithm of the key.  Only SHA-256 is supported for now.
   */
  readonly hash: "SHA-256";

  /**
   * The lower bound of the key's modulus length in bits, i.e., the key's
   * `algorithm.modulusLength`.  A key with a shorter modulus does not match.
   * If omitted, there is no lower bound.
   */
  readonly minModulusLength?: number;
}

/**
 * An Ed25519 key, described the way the Web Cryptography API describes key
 * algorithms.
 * @since 2.5.0
 */
export interface Ed25519Algorithm {
  /** The name of the algorithm. */
  readonly name: "Ed25519";
}

/**
 * A key algorithm that a signature policy can name.
 * @since 2.5.0
 */
export type SignatureKeyAlgorithm = RsaPkcs1Algorithm | Ed25519Algorithm;

/**
 * A key algorithm for [HTTP Signatures (draft-cavage-http-signatures-12)].
 *
 * [HTTP Signatures (draft-cavage-http-signatures-12)]: https://datatracker.ietf.org/doc/html/draft-cavage-http-signatures-12
 * @since 2.5.0
 */
export type HttpSignatureAlgorithm = RsaPkcs1Algorithm;

/**
 * A key algorithm for creating [HTTP Message Signatures (RFC 9421)].
 *
 * Fedify cannot sign HTTP Message Signatures with Ed25519 keys yet, so only
 * RSASSA-PKCS1-v1_5 keys can be preferred for now, although
 * {@link HttpMessageSignatureAlgorithm} accepts Ed25519 keys for verification.
 * This type will be widened once Fedify can sign with other keys.
 *
 * [HTTP Message Signatures (RFC 9421)]: https://www.rfc-editor.org/rfc/rfc9421
 * @since 2.5.0
 */
export type HttpMessageSignatureSigningAlgorithm = RsaPkcs1Algorithm;

/**
 * A key algorithm for verifying [HTTP Message Signatures (RFC 9421)].
 *
 * [HTTP Message Signatures (RFC 9421)]: https://www.rfc-editor.org/rfc/rfc9421
 * @since 2.5.0
 */
export type HttpMessageSignatureAlgorithm =
  | RsaPkcs1Algorithm
  | Ed25519Algorithm;

/**
 * A Linked Data Signature suite.
 * @since 2.5.0
 */
export interface LinkedDataSignatureSuite {
  /** The `type` of the signature. */
  readonly signatureType: "RsaSignature2017";

  /**
   * The key that makes or verifies the signature.  If omitted, any
   * RSASSA-PKCS1-v1_5 key with SHA-256 matches.
   */
  readonly algorithm?: RsaPkcs1Algorithm;
}

/**
 * An [Object Integrity Proof] cryptosuite.
 *
 * [Object Integrity Proof]: https://w3id.org/fep/8b32
 * @since 2.5.0
 */
export type ObjectIntegrityCryptosuite = "eddsa-jcs-2022";

/**
 * How a signature scheme creates signatures.
 * @template T The type of the entries of {@link prefer}.
 * @since 2.5.0
 */
export interface SigningPolicy<T> {
  /**
   * The entries in order of preference.  Fedify goes through the entries in
   * order, and signs with the first of the actor's keys that matches an
   * entry.  If none of the keys matches any entry, Fedify sends without
   * the signature and logs a warning.  It must not be empty.
   */
  readonly prefer: readonly T[];
}

/**
 * How a signature scheme that could create several signatures for the same
 * message creates them.
 * @template T The type of the entries of {@link prefer}.
 * @since 2.5.0
 */
export interface MultipleSigningPolicy<T> extends SigningPolicy<T> {
  /**
   * How many signatures to create.  `"first-match"` creates one signature
   * with the first key that matches the first entry it can.  It is
   * the only mode for now, so an explicit signing policy cannot keep
   * the default behavior of creating several signatures for the same
   * message, e.g., one Object Integrity Proof per Ed25519 key; omit
   * the {@link SignatureSchemePolicy.sign} setting to keep it.
   *
   * This applies only when {@link prefer} is given; an omitted
   * {@link SignatureSchemePolicy.sign} setting keeps Fedify's default
   * behavior instead.
   * @default `"first-match"`
   */
  readonly mode?: "first-match";
}

/**
 * Which signatures of a signature scheme are accepted.
 * @template T The type of the entries of {@link allow}.
 * @since 2.5.0
 */
export interface VerificationPolicy<T> {
  /**
   * The entries that a signature has to match to be accepted.  It must not
   * be empty.
   */
  readonly allow: readonly T[];
}

/**
 * The policy of a signature scheme for both directions.
 * @template TSign The type of the signing policy.
 * @template TVerify The type of the verification policy.
 * @since 2.5.0
 */
export interface SignatureSchemePolicy<TSign, TVerify> {
  /**
   * How outgoing messages are signed.  `false` disables signing with
   * the scheme.  If omitted, Fedify signs the way it does by default.
   */
  readonly sign?: false | TSign;

  /**
   * Which incoming signatures are accepted.  `false` disables
   * the scheme, so that no signature of it is accepted.  If omitted, Fedify
   * accepts what it accepts by default.
   */
  readonly verify?: false | TVerify;
}

/**
 * The policy for creating and accepting signatures of the four signature
 * schemes Fedify supports.  Every value is plain data that can be read from
 * JSON, e.g., a configuration file.
 *
 * A scheme or a direction that is omitted keeps Fedify's default behavior.
 * @since 2.5.0
 */
export interface SignaturePolicy {
  /**
   * The policy for [HTTP Signatures (draft-cavage-http-signatures-12)].
   *
   * [HTTP Signatures (draft-cavage-http-signatures-12)]: https://datatracker.ietf.org/doc/html/draft-cavage-http-signatures-12
   */
  readonly httpSignatures?: SignatureSchemePolicy<
    SigningPolicy<HttpSignatureAlgorithm>,
    VerificationPolicy<HttpSignatureAlgorithm>
  >;

  /**
   * The policy for [HTTP Message Signatures (RFC 9421)].
   *
   * [HTTP Message Signatures (RFC 9421)]: https://www.rfc-editor.org/rfc/rfc9421
   */
  readonly httpMessageSignatures?: SignatureSchemePolicy<
    MultipleSigningPolicy<HttpMessageSignatureSigningAlgorithm>,
    VerificationPolicy<HttpMessageSignatureAlgorithm>
  >;

  /**
   * The policy for Linked Data Signatures.
   */
  readonly linkedDataSignatures?: SignatureSchemePolicy<
    SigningPolicy<LinkedDataSignatureSuite>,
    VerificationPolicy<LinkedDataSignatureSuite>
  >;

  /**
   * The policy for [Object Integrity Proofs].
   *
   * [Object Integrity Proofs]: https://w3id.org/fep/8b32
   */
  readonly objectIntegrityProofs?: SignatureSchemePolicy<
    MultipleSigningPolicy<ObjectIntegrityCryptosuite>,
    VerificationPolicy<ObjectIntegrityCryptosuite>
  >;
}

/**
 * The name of a signature scheme in a {@link SignaturePolicy}.
 * @internal
 */
export type SignatureScheme = keyof SignaturePolicy;

/**
 * Why a signature policy rejected a signature.
 *
 *  -  `"scheme-disabled"`: The scheme of the signature is disabled.
 *  -  `"algorithm-not-allowed"`: The key or the cryptosuite of the signature
 *     matches no allowed entry.
 *  -  `"key-too-small"`: The key would match an allowed entry, but its RSA
 *     modulus is shorter than the entry's `minModulusLength`.
 * @since 2.5.0
 */
export type SignaturePolicyViolation =
  | "scheme-disabled"
  | "algorithm-not-allowed"
  | "key-too-small";

const SCHEMES: readonly SignatureScheme[] = [
  "httpSignatures",
  "httpMessageSignatures",
  "linkedDataSignatures",
  "objectIntegrityProofs",
];

const RSA_SHA256: RsaPkcs1Algorithm = Object.freeze({
  name: "RSASSA-PKCS1-v1_5",
  hash: "SHA-256",
});

const ED25519: Ed25519Algorithm = Object.freeze({ name: "Ed25519" });

const CRYPTOSUITE_ALGORITHMS: Readonly<
  Record<ObjectIntegrityCryptosuite, SignatureKeyAlgorithm>
> = Object.freeze({ "eddsa-jcs-2022": ED25519 });

/**
 * The key algorithms that HTTP Message Signatures can be signed with, i.e.,
 * the names of {@link HttpMessageSignatureSigningAlgorithm}.  Keep them in
 * sync.
 */
const HTTP_MESSAGE_SIGNATURE_SIGNING_ALGORITHMS: readonly HttpMessageSignatureSigningAlgorithm["name"][] =
  ["RSASSA-PKCS1-v1_5"];

// The policies that normalizeSignaturePolicy() returned.  They are deeply
// frozen, so they can be returned as they are.  A policy given by
// an application is never cached by its identity, since the application may
// change it afterwards:
const normalizedPolicies = new WeakSet<object>();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value != null && !Array.isArray(value);
}

function describe(value: unknown): string {
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

function assertKnownProperties(
  value: Record<string, unknown>,
  known: readonly string[],
  path: string,
): void {
  for (const key of globalThis.Object.keys(value)) {
    if (!known.includes(key)) {
      throw new TypeError(`Unknown property ${path}.${key}.`);
    }
  }
}

function normalizeRsaAlgorithm(
  value: Record<string, unknown>,
  path: string,
): RsaPkcs1Algorithm {
  assertKnownProperties(value, ["name", "hash", "minModulusLength"], path);
  if (value.hash !== "SHA-256") {
    throw new TypeError(
      `Unsupported hash algorithm at ${path}.hash: ${describe(value.hash)}.  ` +
        `Only "SHA-256" is supported.`,
    );
  }
  const { minModulusLength } = value;
  if (minModulusLength === undefined) return RSA_SHA256;
  if (
    typeof minModulusLength !== "number" ||
    !Number.isSafeInteger(minModulusLength) ||
    minModulusLength < 1
  ) {
    throw new TypeError(
      `${path}.minModulusLength must be a positive integer, but got ` +
        `${describe(minModulusLength)}.`,
    );
  }
  return Object.freeze({
    name: "RSASSA-PKCS1-v1_5",
    hash: "SHA-256",
    minModulusLength,
  });
}

function normalizeKeyAlgorithm(
  value: unknown,
  path: string,
  allowed: readonly SignatureKeyAlgorithm["name"][],
): SignatureKeyAlgorithm {
  if (!isRecord(value)) {
    throw new TypeError(
      `${path} must be an algorithm object, but got ${describe(value)}.`,
    );
  }
  const name = value.name;
  if (
    typeof name !== "string" ||
    !(allowed as readonly string[]).includes(name)
  ) {
    throw new TypeError(
      `Unsupported algorithm at ${path}.name: ${describe(name)}.  ` +
        `Supported: ${allowed.map((n) => JSON.stringify(n)).join(", ")}.`,
    );
  }
  if (name === "Ed25519") {
    assertKnownProperties(value, ["name"], path);
    return ED25519;
  }
  return normalizeRsaAlgorithm(value, path);
}

function normalizeLinkedDataSignatureSuite(
  value: unknown,
  path: string,
): LinkedDataSignatureSuite {
  if (!isRecord(value)) {
    throw new TypeError(
      `${path} must be a Linked Data Signature suite object, but got ` +
        `${describe(value)}.`,
    );
  }
  assertKnownProperties(value, ["signatureType", "algorithm"], path);
  if (value.signatureType !== "RsaSignature2017") {
    throw new TypeError(
      `Unsupported Linked Data Signature type at ${path}.signatureType: ` +
        `${describe(value.signatureType)}.  Supported: "RsaSignature2017".`,
    );
  }
  if (value.algorithm === undefined) {
    return Object.freeze({ signatureType: "RsaSignature2017" });
  }
  return Object.freeze({
    signatureType: "RsaSignature2017",
    algorithm: normalizeKeyAlgorithm(value.algorithm, `${path}.algorithm`, [
      "RSASSA-PKCS1-v1_5",
    ]) as RsaPkcs1Algorithm,
  });
}

function normalizeCryptosuite(
  value: unknown,
  path: string,
): ObjectIntegrityCryptosuite {
  if (
    typeof value !== "string" ||
    !Object.hasOwn(CRYPTOSUITE_ALGORITHMS, value)
  ) {
    throw new TypeError(
      `Unsupported cryptosuite at ${path}: ${describe(value)}.  Supported: ` +
        globalThis.Object.keys(CRYPTOSUITE_ALGORITHMS)
          .map((s) => JSON.stringify(s))
          .join(", ") +
        ".",
    );
  }
  return value as ObjectIntegrityCryptosuite;
}

function normalizeList<T>(
  value: unknown,
  path: string,
  normalizeEntry: (entry: unknown, path: string) => T,
): readonly T[] {
  if (!Array.isArray(value)) {
    throw new TypeError(
      `${path} must be an array, but got ${describe(value)}.`,
    );
  }
  if (value.length < 1) {
    throw new TypeError(
      `${path} must not be empty; set the direction to false to disable it.`,
    );
  }
  return Object.freeze(
    value.map((entry, i) => normalizeEntry(entry, `${path}[${i}]`)),
  );
}

function normalizeDirection<T>(
  value: unknown,
  path: string,
  listName: "prefer" | "allow",
  normalizeEntry: (entry: unknown, path: string) => T,
  allowMode: boolean,
):
  | false
  | undefined
  | Readonly<
      Record<"prefer" | "allow", readonly T[]> & { mode?: "first-match" }
    > {
  if (value === undefined || value === false) return value;
  if (!isRecord(value)) {
    throw new TypeError(
      `${path} must be false or an object, but got ${describe(value)}.`,
    );
  }
  assertKnownProperties(
    value,
    allowMode ? [listName, "mode"] : [listName],
    path,
  );
  const list = normalizeList(
    value[listName],
    `${path}.${listName}`,
    normalizeEntry,
  );
  if (!allowMode) {
    return Object.freeze({ [listName]: list }) as Record<
      "prefer" | "allow",
      readonly T[]
    >;
  }
  if (value.mode !== undefined && value.mode !== "first-match") {
    throw new TypeError(
      `Unsupported mode at ${path}.mode: ${describe(value.mode)}.  ` +
        `Supported: "first-match".`,
    );
  }
  return Object.freeze(
    value.mode === undefined
      ? { [listName]: list }
      : { [listName]: list, mode: "first-match" as const },
  ) as Record<"prefer" | "allow", readonly T[]>;
}

function normalizeScheme(
  scheme: SignatureScheme,
  value: unknown,
): SignatureSchemePolicy<unknown, unknown> | undefined {
  if (value === undefined) return undefined;
  const path = `signaturePolicy.${scheme}`;
  if (!isRecord(value)) {
    throw new TypeError(
      `${path} must be an object, but got ${describe(value)}.`,
    );
  }
  assertKnownProperties(value, ["sign", "verify"], path);
  let signEntry: (entry: unknown, path: string) => unknown;
  let verifyEntry: (entry: unknown, path: string) => unknown;
  let multiple = false;
  switch (scheme) {
    case "httpSignatures":
      signEntry = verifyEntry = (entry, path) =>
        normalizeKeyAlgorithm(entry, path, ["RSASSA-PKCS1-v1_5"]);
      break;
    case "httpMessageSignatures":
      signEntry = (entry, path) => {
        if (isRecord(entry) && entry.name === "Ed25519") {
          throw new TypeError(
            `Unsupported algorithm at ${path}.name: "Ed25519".  HTTP Message ` +
              `Signatures (RFC 9421) can be verified with Ed25519 keys, but ` +
              `not signed with them yet.  Supported: ` +
              HTTP_MESSAGE_SIGNATURE_SIGNING_ALGORITHMS.map((n) =>
                JSON.stringify(n),
              ).join(", ") +
              ".",
          );
        }
        return normalizeKeyAlgorithm(
          entry,
          path,
          HTTP_MESSAGE_SIGNATURE_SIGNING_ALGORITHMS,
        );
      };
      verifyEntry = (entry, path) =>
        normalizeKeyAlgorithm(entry, path, ["RSASSA-PKCS1-v1_5", "Ed25519"]);
      multiple = true;
      break;
    case "linkedDataSignatures":
      signEntry = verifyEntry = normalizeLinkedDataSignatureSuite;
      break;
    case "objectIntegrityProofs":
      signEntry = verifyEntry = normalizeCryptosuite;
      multiple = true;
      break;
  }
  const sign = normalizeDirection(
    value.sign,
    `${path}.sign`,
    "prefer",
    signEntry,
    multiple,
  );
  const verify = normalizeDirection(
    value.verify,
    `${path}.verify`,
    "allow",
    verifyEntry,
    false,
  );
  return Object.freeze({
    ...(sign === undefined ? {} : { sign }),
    ...(verify === undefined ? {} : { verify }),
  });
}

/**
 * Checks a signature policy and makes a validated, deeply frozen copy of it.
 * Normalizing a normalized policy returns it as is.  Any other policy is
 * normalized anew every time, so a policy object that is changed after it
 * was normalized is normalized as it is now.
 * @param policy The policy to check.
 * @returns The normalized policy, or `undefined` if no policy is given.
 * @throws {TypeError} If the policy is invalid, e.g., a list of entries is
 *                     empty, an entry names an unsupported algorithm, or
 *                     a `minModulusLength` is not a positive integer.
 * @internal
 */
export function normalizeSignaturePolicy(
  policy: SignaturePolicy | undefined,
): SignaturePolicy | undefined {
  if (policy == null) return undefined;
  if (normalizedPolicies.has(policy)) return policy;
  if (!isRecord(policy)) {
    throw new TypeError(
      `signaturePolicy must be an object, but got ${describe(policy)}.`,
    );
  }
  assertKnownProperties(policy, SCHEMES, "signaturePolicy");
  const normalized: Record<string, unknown> = {};
  for (const scheme of SCHEMES) {
    const value = normalizeScheme(scheme, policy[scheme]);
    if (value !== undefined) normalized[scheme] = value;
  }
  const result = Object.freeze(normalized) as SignaturePolicy;
  normalizedPolicies.add(result);
  return result;
}

/**
 * Gets the signing policy of a scheme.
 * @param policy The policy.  It is normalized if it is not yet.
 * @param scheme The scheme.
 * @returns `false` if signing with the scheme is disabled, `undefined` if
 *          the default applies, or the key algorithms in order of preference.
 * @internal
 */
export function getSigningAlgorithms(
  policy: SignaturePolicy | undefined,
  scheme: SignatureScheme,
): false | undefined | readonly SignatureKeyAlgorithm[] {
  const sign = normalizeSignaturePolicy(policy)?.[scheme]?.sign;
  if (sign === false || sign === undefined) return sign;
  return toKeyAlgorithms(scheme, sign.prefer);
}

/**
 * Gets the verification policy of a scheme.
 * @param policy The policy.  It is normalized if it is not yet.
 * @param scheme The scheme.
 * @returns `false` if the scheme is disabled for verification, `undefined`
 *          if the default applies, or the allowed entries.
 * @internal
 */
export function getVerificationPolicy<S extends SignatureScheme>(
  policy: SignaturePolicy | undefined,
  scheme: S,
): false | undefined | NonNullable<NonNullable<SignaturePolicy[S]>["verify"]> {
  return normalizeSignaturePolicy(policy)?.[scheme]?.verify as
    | false
    | undefined
    | NonNullable<NonNullable<SignaturePolicy[S]>["verify"]>;
}

/**
 * Tells apart what is resolved under different verification policies of
 * Object Integrity Proofs, e.g., a key of a portable actor, which the proof
 * of the actor's document vouches for.  Something cached under one policy
 * must not be reused under another one, which might reject the proof.
 * @param policy The policy.  It is normalized if it is not yet.
 * @returns `undefined` for the default policy, or a string that is the same
 *          for the same policy, and different for different policies.
 * @internal
 */
export function getProofVerificationCacheVariant(
  policy: SignaturePolicy | undefined,
): string | undefined {
  const verify = getVerificationPolicy(policy, "objectIntegrityProofs");
  if (verify === undefined) return undefined;
  if (verify === false) return "proofs-disabled";
  return `proofs-allow:${[...new Set(verify.allow)].sort().join(",")}`;
}

/**
 * Whether a scheme is disabled for verification.
 * @internal
 */
export function isVerificationDisabled(
  policy: SignaturePolicy | undefined,
  scheme: SignatureScheme,
): boolean {
  return getVerificationPolicy(policy, scheme) === false;
}

/**
 * Whether a scheme is disabled for signing.
 * @internal
 */
export function isSigningDisabled(
  policy: SignaturePolicy | undefined,
  scheme: SignatureScheme,
): boolean {
  return normalizeSignaturePolicy(policy)?.[scheme]?.sign === false;
}

function toKeyAlgorithms(
  scheme: SignatureScheme,
  entries: readonly unknown[],
): readonly SignatureKeyAlgorithm[] {
  switch (scheme) {
    case "linkedDataSignatures":
      return (entries as readonly LinkedDataSignatureSuite[]).map(
        (suite) => suite.algorithm ?? RSA_SHA256,
      );
    case "objectIntegrityProofs":
      return (entries as readonly ObjectIntegrityCryptosuite[]).map(
        (suite) => CRYPTOSUITE_ALGORITHMS[suite],
      );
    default:
      return entries as readonly SignatureKeyAlgorithm[];
  }
}

/**
 * Gets the key algorithms that a list of Linked Data Signature suites
 * accepts for a signature type.
 * @internal
 */
export function getLinkedDataSignatureAlgorithms(
  allow: readonly LinkedDataSignatureSuite[],
  signatureType: string,
): readonly SignatureKeyAlgorithm[] {
  return allow.flatMap((suite) =>
    suite.signatureType === signatureType
      ? [suite.algorithm ?? RSA_SHA256]
      : [],
  );
}

/**
 * Gets the key algorithm of an Object Integrity Proof cryptosuite.
 * @internal
 */
export function getCryptosuiteAlgorithm(
  cryptosuite: string,
): SignatureKeyAlgorithm | undefined {
  return Object.hasOwn(CRYPTOSUITE_ALGORITHMS, cryptosuite)
    ? CRYPTOSUITE_ALGORITHMS[cryptosuite as ObjectIntegrityCryptosuite]
    : undefined;
}

function getHashName(key: CryptoKeyLike): string | undefined {
  const { hash } = key.algorithm as { hash?: unknown };
  if (typeof hash === "string") return hash;
  if (isRecord(hash) && typeof hash.name === "string") return hash.name;
  return undefined;
}

function getModulusLength(key: CryptoKeyLike): number | undefined {
  const { modulusLength } = key.algorithm as { modulusLength?: unknown };
  return typeof modulusLength === "number" ? modulusLength : undefined;
}

function matchesKind(
  key: CryptoKeyLike,
  algorithm: SignatureKeyAlgorithm,
): boolean {
  if (key.algorithm.name !== algorithm.name) return false;
  if (algorithm.name === "RSASSA-PKCS1-v1_5") {
    return getHashName(key)?.toUpperCase() === algorithm.hash;
  }
  return true;
}

/**
 * Whether a key matches a key algorithm of a policy entry, including its
 * RSA modulus length lower bound.
 * @param key The key, either public or private.
 * @param algorithm The key algorithm.
 * @returns `true` if the key matches.
 * @internal
 */
export function keyMatchesAlgorithm(
  key: CryptoKeyLike,
  algorithm: SignatureKeyAlgorithm,
): boolean {
  if (!matchesKind(key, algorithm)) return false;
  if (
    algorithm.name === "RSASSA-PKCS1-v1_5" &&
    algorithm.minModulusLength != null
  ) {
    const modulusLength = getModulusLength(key);
    return modulusLength != null && modulusLength >= algorithm.minModulusLength;
  }
  return true;
}

/**
 * Checks a key against a list of allowed key algorithms.
 * @param key The public key that verified, or would verify, a signature.
 * @param allow The allowed key algorithms.
 * @returns `null` if the key is allowed, or why it is not.
 * @internal
 */
export function checkKeyAlgorithm(
  key: CryptoKeyLike,
  allow: readonly SignatureKeyAlgorithm[],
): null | Exclude<SignaturePolicyViolation, "scheme-disabled"> {
  if (allow.some((algorithm) => keyMatchesAlgorithm(key, algorithm))) {
    return null;
  }
  return allow.some((algorithm) => matchesKind(key, algorithm))
    ? "key-too-small"
    : "algorithm-not-allowed";
}

/**
 * Chooses the key to sign with: goes through the key algorithms in order of
 * preference, and returns the first key that matches the first algorithm
 * matched by any key.
 * @param prefer The key algorithms in order of preference.
 * @param keys The candidate keys.
 * @returns The chosen key, or `null` if no key matches.
 * @internal
 */
export function selectSigningKey<
  K extends { readonly privateKey: CryptoKeyLike },
>(prefer: readonly SignatureKeyAlgorithm[], keys: readonly K[]): K | null {
  for (const algorithm of prefer) {
    const key = keys.find((k) => keyMatchesAlgorithm(k.privateKey, algorithm));
    if (key != null) return key;
  }
  return null;
}

/**
 * Describes a key for diagnostics, without its key material.
 * @internal
 */
export function describeKeyAlgorithm(key: CryptoKeyLike): {
  readonly algorithm: string;
  readonly hash?: string;
  readonly modulusLength?: number;
} {
  const hash = getHashName(key);
  const modulusLength = getModulusLength(key);
  return {
    algorithm: key.algorithm.name,
    ...(hash == null ? {} : { hash }),
    ...(modulusLength == null ? {} : { modulusLength }),
  };
}

/**
 * Lists the problems of a signature policy that are not errors but are
 * likely mistakes.
 * @param policy The normalized policy.
 * @param options The related options of the federation, as the application
 *                gave them; an omitted `firstKnock` is taken as its default,
 *                `"rfc9421"`.
 * @returns The warnings, if any.
 * @internal
 */
export function getSignaturePolicyWarnings(
  policy: SignaturePolicy | undefined,
  options: {
    readonly firstKnock?: "draft-cavage-http-signatures-12" | "rfc9421";
    readonly skipSignatureVerification?: boolean;
  },
): string[] {
  const normalized = normalizeSignaturePolicy(policy);
  if (normalized == null) return [];
  const warnings: string[] = [];
  // RFC 9421 is the default of the firstKnock option:
  const firstKnock = options.firstKnock ?? "rfc9421";
  const draftSignOff = normalized.httpSignatures?.sign === false;
  const rfc9421SignOff = normalized.httpMessageSignatures?.sign === false;
  if (draftSignOff && rfc9421SignOff) {
    // Neither scheme is used instead of the other, so the firstKnock
    // warnings below would be wrong:
    warnings.push(
      "signaturePolicy.httpSignatures.sign and " +
        "signaturePolicy.httpMessageSignatures.sign are both false, so " +
        "outgoing requests, including activity deliveries, are sent " +
        "without HTTP signatures; most servers reject unsigned deliveries.",
    );
  } else if (firstKnock === "rfc9421" && rfc9421SignOff) {
    warnings.push(
      'firstKnock is "rfc9421"' +
        (options.firstKnock == null ? " by default" : "") +
        ", but signaturePolicy.httpMessageSignatures.sign is false, so " +
        "HTTP Signatures (draft-cavage) are used instead.",
    );
  } else if (firstKnock === "draft-cavage-http-signatures-12" && draftSignOff) {
    warnings.push(
      'firstKnock is "draft-cavage-http-signatures-12", but ' +
        "signaturePolicy.httpSignatures.sign is false, so HTTP Message " +
        "Signatures (RFC 9421) are used instead.",
    );
  }
  if (
    !options.skipSignatureVerification &&
    SCHEMES.every((scheme) => normalized[scheme]?.verify === false)
  ) {
    warnings.push(
      "Every signature scheme is disabled for verification by " +
        "signaturePolicy, so every incoming activity and signed request " +
        "will be rejected.",
    );
  }
  return warnings;
}
