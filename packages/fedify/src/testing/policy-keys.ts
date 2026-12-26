import { CryptographicKey, Multikey, Person } from "@fedify/vocab";
import type { DocumentLoader, RemoteDocument } from "@fedify/vocab-runtime";

/**
 * A key pair of an actor served by {@link createPolicyTestDocumentLoader}.
 */
export interface PolicyTestKey {
  readonly keyId: URL;
  readonly actorId: URL;
  readonly privateKey: CryptoKey;
  readonly publicKey: CryptoKey;
}

/**
 * The names of the keys made by {@link generatePolicyTestKeys}.
 */
export type PolicyTestKeyName = "rsa2048" | "rsa3072" | "rsa4096" | "ed25519";

async function generateRsaKeyPair(
  modulusLength: number,
): Promise<CryptoKeyPair> {
  return await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
}

let generated: Promise<Record<PolicyTestKeyName, CryptoKeyPair>> | undefined;

/**
 * Generates RSA key pairs of 2048, 3072, and 4096 bits and an Ed25519 key
 * pair, once per process.
 */
export function generatePolicyTestKeyPairs(): Promise<
  Record<PolicyTestKeyName, CryptoKeyPair>
> {
  generated ??= (async () => ({
    rsa2048: await generateRsaKeyPair(2048),
    rsa3072: await generateRsaKeyPair(3072),
    rsa4096: await generateRsaKeyPair(4096),
    ed25519: (await crypto.subtle.generateKey("Ed25519", true, [
      "sign",
      "verify",
    ])) as CryptoKeyPair,
  }))();
  return generated;
}

/**
 * Gives each generated key pair its own actor at
 * `https://example.com/policy/<name>`, whose key ID is the actor ID with
 * the `#key` fragment.
 */
export async function generatePolicyTestKeys(): Promise<
  Record<PolicyTestKeyName, PolicyTestKey>
> {
  const pairs = await generatePolicyTestKeyPairs();
  const entries = Object.entries(pairs).map(([name, pair]) => {
    const actorId = new URL(`https://example.com/policy/${name}`);
    return [
      name,
      {
        keyId: new URL(`${actorId.href}#key`),
        actorId,
        privateKey: pair.privateKey,
        publicKey: pair.publicKey,
      },
    ] as const;
  });
  return Object.fromEntries(entries) as Record<
    PolicyTestKeyName,
    PolicyTestKey
  >;
}

/**
 * A document loader that serves the actors of policy test keys.  The public
 * key an actor serves can be swapped to simulate key rotation.
 */
export interface PolicyTestDocumentLoader extends DocumentLoader {
  /** The URLs loaded so far. */
  readonly loaded: string[];
  /**
   * Makes the actor of a key serve another public key under the same ID.
   */
  rotate(key: PolicyTestKey, publicKey: CryptoKey): void;
}

/**
 * Creates a document loader that serves the actors of the given keys, and
 * falls back to the given loader for everything else.
 * @param keys The keys whose actors to serve.
 * @param fallback The loader for other URLs, e.g., `mockDocumentLoader`.
 */
export function createPolicyTestDocumentLoader(
  keys: readonly PolicyTestKey[],
  fallback: DocumentLoader,
): PolicyTestDocumentLoader {
  const loaded: string[] = [];
  const publicKeys = new Map(keys.map((k) => [k.actorId.href, k.publicKey]));
  const loader = async (url: string): Promise<RemoteDocument> => {
    loaded.push(url);
    const actorUrl = new URL(url);
    actorUrl.hash = "";
    const publicKey = publicKeys.get(actorUrl.href);
    if (publicKey == null) return await fallback(url);
    const keyId = new URL(`${actorUrl.href}#key`);
    const actor = new Person({
      id: actorUrl,
      inbox: new URL(`${actorUrl.href}/inbox`),
      publicKey: new CryptographicKey({
        id: keyId,
        owner: actorUrl,
        publicKey,
      }),
      assertionMethod:
        publicKey.algorithm.name === "Ed25519"
          ? new Multikey({ id: keyId, controller: actorUrl, publicKey })
          : null,
    });
    return {
      contextUrl: null,
      documentUrl: actorUrl.href,
      document: await actor.toJsonLd({ contextLoader: fallback }),
    };
  };
  return Object.assign(loader, {
    loaded,
    rotate(key: PolicyTestKey, publicKey: CryptoKey) {
      publicKeys.set(key.actorId.href, publicKey);
    },
  });
}
