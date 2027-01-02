import type { Activity } from "@fedify/vocab";
import type {
  HttpMessageSignatureAlgorithm,
  HttpMessageSignatureSigningAlgorithm,
  HttpSignatureAlgorithm,
  LinkedDataSignatureSuite,
  MultipleSigningPolicy,
  ObjectIntegrityCryptosuite,
  SignaturePolicy,
  SignatureScheme,
  SigningPolicy,
  SigningSetting,
  SigningSettings,
  VerificationPolicy,
} from "../sig/policy.ts";
import {
  normalizeSigningSetting,
  normalizeSigningSettings,
} from "../sig/policy.ts";
import type { Context } from "./context.ts";

/**
 * Who signs an activity or a request: an actor, whose keys the actor key
 * pairs dispatcher gives, or the keys that were passed to Fedify directly.
 * @since 2.5.0
 */
export type SigningIdentity =
  | {
      /** The signer is an actor. */
      readonly type: "actor";
      /** The identifier of the actor. */
      readonly identifier: string;
    }
  | {
      /** The signer is the keys that were given, e.g., sender key pairs. */
      readonly type: "keys";
      /** The IDs of the keys. */
      readonly keyIds: readonly URL[];
    };

/**
 * What a signing callback of Linked Data Signatures or Object Integrity
 * Proofs is called for: an activity that is about to be sent.
 * @since 2.5.0
 */
export interface ActivitySigningInput {
  /** The activity to send, after the activity transformers. */
  readonly activity: Activity;
  /** Who sends the activity. */
  readonly sender: SigningIdentity;
}

/**
 * What a signing callback of an HTTP signature scheme is called for: either
 * the delivery of an activity, or a request of an authenticated document
 * loader.
 * @since 2.5.0
 */
export type HttpSigningInput =
  | ({
      /** The requests deliver an activity to inboxes. */
      readonly kind: "delivery";
    } & ActivitySigningInput)
  | {
      /** The requests fetch a document with an authenticated loader. */
      readonly kind: "document-fetch";
      /**
       * The URL that the loader was called with.  Redirects, alternate
       * document links, and signature retries that follow from it are signed
       * as decided for this URL.
       */
      readonly url: URL;
      /** Who signs the requests. */
      readonly signer: SigningIdentity;
    };

/**
 * A callback that decides how a signature scheme signs, in place of a fixed
 * `sign` setting in `FederationOptions.signaturePolicy`.  Returning
 * `undefined` is the same as returning `"default"`.
 * @template TContextData The context data to pass to the {@link Context}.
 * @template TInput What the callback is called for.
 * @template TSign The type of the signing policy of the scheme.
 * @param context The context.
 * @param input What is about to be signed.
 * @returns How the scheme signs it.
 * @since 2.5.0
 */
export type SigningCallback<TContextData, TInput, TSign> = (
  context: Context<TContextData>,
  input: TInput,
) =>
  | SigningSetting<TSign>
  | undefined
  | Promise<SigningSetting<TSign> | undefined>;

/**
 * The policy of a signature scheme in `FederationOptions.signaturePolicy`.
 * Unlike {@link SignatureSchemePolicy}, its `sign` setting can be a callback.
 * @template TContextData The context data to pass to the {@link Context}.
 * @template TInput What a signing callback of the scheme is called for.
 * @template TSign The type of the signing policy.
 * @template TVerify The type of the verification policy.
 * @since 2.5.0
 */
export interface FederationSignatureSchemePolicy<
  TContextData,
  TInput,
  TSign,
  TVerify,
> {
  /**
   * How outgoing messages are signed.  `false` disables signing with
   * the scheme.  If omitted or `"default"`, Fedify signs the way it does
   * by default.  A callback decides it for each activity that
   * `Context.sendActivity()` sends, or, for the HTTP signature schemes,
   * for each document that an authenticated document loader fetches as well.
   */
  readonly sign?:
    | SigningSetting<TSign>
    | SigningCallback<TContextData, TInput, TSign>;

  /**
   * Which incoming signatures are accepted.  `false` disables
   * the scheme, so that no signature of it is accepted.  If omitted, Fedify
   * accepts what it accepts by default.
   */
  readonly verify?: false | TVerify;
}

/**
 * The policy for creating and accepting signatures of the four signature
 * schemes Fedify supports, as `FederationOptions.signaturePolicy` takes it.
 * It is a {@link SignaturePolicy} whose `sign` settings can also be
 * callbacks, so any {@link SignaturePolicy}, e.g., one read from
 * a configuration file, is one.
 * @template TContextData The context data to pass to the {@link Context}.
 * @since 2.5.0
 */
export interface FederationSignaturePolicy<TContextData> {
  /**
   * The policy for [HTTP Signatures (draft-cavage-http-signatures-12)].
   *
   * [HTTP Signatures (draft-cavage-http-signatures-12)]: https://datatracker.ietf.org/doc/html/draft-cavage-http-signatures-12
   */
  readonly httpSignatures?: FederationSignatureSchemePolicy<
    TContextData,
    HttpSigningInput,
    SigningPolicy<HttpSignatureAlgorithm>,
    VerificationPolicy<HttpSignatureAlgorithm>
  >;

  /**
   * The policy for [HTTP Message Signatures (RFC 9421)].
   *
   * [HTTP Message Signatures (RFC 9421)]: https://www.rfc-editor.org/rfc/rfc9421
   */
  readonly httpMessageSignatures?: FederationSignatureSchemePolicy<
    TContextData,
    HttpSigningInput,
    MultipleSigningPolicy<HttpMessageSignatureSigningAlgorithm>,
    VerificationPolicy<HttpMessageSignatureAlgorithm>
  >;

  /**
   * The policy for Linked Data Signatures.
   */
  readonly linkedDataSignatures?: FederationSignatureSchemePolicy<
    TContextData,
    ActivitySigningInput,
    SigningPolicy<LinkedDataSignatureSuite>,
    VerificationPolicy<LinkedDataSignatureSuite>
  >;

  /**
   * The policy for [Object Integrity Proofs].
   *
   * [Object Integrity Proofs]: https://w3id.org/fep/8b32
   */
  readonly objectIntegrityProofs?: FederationSignatureSchemePolicy<
    TContextData,
    ActivitySigningInput,
    MultipleSigningPolicy<ObjectIntegrityCryptosuite>,
    VerificationPolicy<ObjectIntegrityCryptosuite>
  >;
}

const HTTP_SCHEMES = ["httpSignatures", "httpMessageSignatures"] as const;

const DOCUMENT_SCHEMES = [
  "linkedDataSignatures",
  "objectIntegrityProofs",
] as const;

type AnySigningCallback<TContextData> = SigningCallback<
  TContextData,
  // oxlint-disable-next-line typescript/no-explicit-any -- inputs differ by scheme
  any,
  unknown
>;

/**
 * The signing callbacks of a {@link FederationSignaturePolicy}, by scheme.
 * @internal
 */
export type SigningCallbacks<TContextData> = Readonly<
  Partial<Record<SignatureScheme, AnySigningCallback<TContextData>>>
>;

/**
 * Splits a {@link FederationSignaturePolicy} into the part that is plain
 * data, i.e., a {@link SignaturePolicy}, and its signing callbacks.  A scheme
 * whose `sign` setting is a callback has no `sign` setting in the plain
 * part, so wherever the callback is not called, the scheme signs by default.
 * @param policy The policy.  It is not validated here.
 * @returns The plain part, which is the policy itself if it has no callback,
 *          and the callbacks, if any.
 * @internal
 */
export function splitSignaturePolicy<TContextData>(
  policy: FederationSignaturePolicy<TContextData> | null | undefined,
): {
  policy: SignaturePolicy | null | undefined;
  callbacks?: SigningCallbacks<TContextData>;
} {
  if (policy == null || typeof policy !== "object") {
    return { policy: policy as SignaturePolicy | null | undefined };
  }
  const callbacks: Partial<
    Record<SignatureScheme, AnySigningCallback<TContextData>>
  > = {};
  // The policy is validated by reading its named properties, so they are
  // read the same way here: an object spread alone would leave out the ones
  // that are inherited or not enumerable, e.g., an accessor of a class, and
  // so drop a `verify` setting of a scheme whose `sign` is a callback.
  // The other own properties are kept so that an unknown one is rejected:
  const plain: Record<string, unknown> = { ...policy };
  for (const scheme of [...HTTP_SCHEMES, ...DOCUMENT_SCHEMES]) {
    const value: unknown = policy[scheme];
    if (value !== undefined) plain[scheme] = value;
    if (value == null || typeof value !== "object") continue;
    const { sign, verify } = value as { sign?: unknown; verify?: unknown };
    if (typeof sign !== "function") continue;
    callbacks[scheme] = sign as AnySigningCallback<TContextData>;
    const rest: Record<string, unknown> = { ...value };
    delete rest.sign;
    if (verify !== undefined) rest.verify = verify;
    plain[scheme] = rest;
  }
  return Object.keys(callbacks).length < 1
    ? { policy: policy as SignaturePolicy }
    : { policy: plain as SignaturePolicy, callbacks };
}

/**
 * Whether any HTTP signature scheme has a signing callback.
 * @internal
 */
export function hasHttpSigningCallback<TContextData>(
  callbacks: SigningCallbacks<TContextData> | undefined,
): boolean {
  return (
    callbacks?.httpSignatures != null ||
    callbacks?.httpMessageSignatures != null
  );
}

async function callSigningCallback<TContextData>(
  callbacks: SigningCallbacks<TContextData>,
  scheme: SignatureScheme,
  context: Context<TContextData>,
  input: ActivitySigningInput | HttpSigningInput,
): Promise<SigningSetting<unknown> | undefined> {
  const callback = callbacks[scheme];
  if (callback == null) return undefined;
  // A callback that returns nothing chooses the default behavior, which is
  // recorded as such, so that it holds wherever the activity is signed:
  const setting = (await callback(context, input)) ?? "default";
  return normalizeSigningSetting(
    scheme,
    setting,
    `The value that the signaturePolicy.${scheme}.sign callback returned`,
  );
}

/**
 * Decides how each signature scheme signs an activity that is about to be
 * sent: a scheme that the call sets explicitly signs as it says, without
 * its callback being called; any other scheme that has a callback signs as
 * the callback says; the rest are left out, so that they follow the policy
 * of whichever stage signs.
 * @param callbacks The signing callbacks of the policy, if any.
 * @param explicit The settings that the call gives.  They have to be
 *                 normalized.
 * @param context The context to call the callbacks with.
 * @param input The activity and its sender.
 * @returns The settings, or `undefined` if no scheme is decided.
 * @throws {TypeError} If a callback returns an invalid setting.
 * @internal
 */
export async function resolveSigningSettings<TContextData>(
  callbacks: SigningCallbacks<TContextData> | undefined,
  explicit: SigningSettings | undefined,
  context: Context<TContextData>,
  input: ActivitySigningInput,
): Promise<SigningSettings | undefined> {
  if (callbacks == null) return explicit;
  const settings: Record<string, unknown> = { ...explicit };
  for (const scheme of DOCUMENT_SCHEMES) {
    if (explicit?.[scheme] !== undefined) continue;
    const setting = await callSigningCallback(
      callbacks,
      scheme,
      context,
      input,
    );
    if (setting !== undefined) settings[scheme] = setting;
  }
  for (const scheme of HTTP_SCHEMES) {
    if (explicit?.[scheme] !== undefined) continue;
    const setting = await callSigningCallback(callbacks, scheme, context, {
      kind: "delivery",
      ...input,
    });
    if (setting !== undefined) settings[scheme] = setting;
  }
  return normalizeSigningSettings(settings);
}

/**
 * Decides how the HTTP signature schemes that have a callback sign.
 * @param callbacks The signing callbacks of the policy, if any.
 * @param context The context to call the callbacks with.
 * @param input What the requests are for.
 * @returns The settings, or `undefined` if no scheme has a callback.
 * @throws {TypeError} If a callback returns an invalid setting.
 * @internal
 */
export async function resolveHttpSigningSettings<TContextData>(
  callbacks: SigningCallbacks<TContextData> | undefined,
  context: Context<TContextData>,
  input: HttpSigningInput,
): Promise<SigningSettings | undefined> {
  if (callbacks == null) return undefined;
  const settings: Record<string, unknown> = {};
  for (const scheme of HTTP_SCHEMES) {
    const setting = await callSigningCallback(
      callbacks,
      scheme,
      context,
      input,
    );
    if (setting !== undefined) settings[scheme] = setting;
  }
  return normalizeSigningSettings(settings);
}
