import {
  createTestMeterProvider,
  mockDocumentLoader,
  test,
} from "@fedify/fixture";
import { normalizeOutgoingActivityJsonLd } from "../compat/outgoing-jsonld.ts";
import {
  Create,
  type CryptographicKey,
  DataIntegrityProof,
  Document,
  getRawPropertyValues,
  Multikey,
  Note,
  OrderedCollectionPage,
  Place,
  PUBLIC_COLLECTION,
  Translation,
  withRawProperty,
} from "@fedify/vocab";
import { getRetainedSignedRepresentation } from "@fedify/vocab-runtime/internal/signed-representation";
import {
  decodeMultibase,
  encodeMultibase,
  exportDidKey,
  exportMultibaseKey,
  FetchError,
  formatIri,
  importMultibaseKey,
  parseIri,
} from "@fedify/vocab-runtime";
import {
  type PortableDocumentBinding,
  portableDocumentBinding,
} from "@fedify/vocab-runtime/internal/portable-dereference";
import jsonld from "@fedify/vocab-runtime/jsonld";
import {
  assert,
  assertEquals,
  assertFalse,
  assertGreaterOrEqual,
  assertInstanceOf,
  assertRejects,
} from "@std/assert";
import { decodeHex } from "byte-encodings/hex";
import fetchMock from "fetch-mock";
import serialize from "json-canon";
import {
  ed25519Multikey,
  ed25519PrivateKey,
  ed25519PublicKey,
  rsaPrivateKey2,
  rsaPublicKey2,
} from "../testing/keys.ts";
import { getAuthenticatedDocumentLoader } from "../utils/docloader.ts";
import { verifyRequest } from "./http.ts";
import type { KeyCache } from "./key.ts";
import { detachSignature, signJsonLd, verifySignature } from "./ld.ts";
import {
  authenticatedContextLoader,
  createProof,
  hasProofLike,
  signObject,
  verifyMapLocalProof,
  verifyObject,
  verifyObjectDetailed,
  type VerifyObjectOptions,
  verifyPortableObjectProof,
  verifyPortableObjectProofWithRoot,
  verifyProof,
  type VerifyProofOptions,
} from "./proof.ts";
import { verificationObservation } from "./verification.ts";

// Test vector from <https://codeberg.org/fediverse/fep/src/branch/main/fep/8b32/fep-8b32.feature>:
const fep8b32TestVectorPrivateKey = await crypto.subtle.importKey(
  "jwk",
  {
    "kty": "OKP",
    "crv": "Ed25519",
    // cSpell: disable
    "d": "yW756hDF5BTEcXI6_53nLDX6W3D66X6IMuysfS4rjtY",
    "x": "sA2Nk45_dz1RVlqtNqYj9TRPf10ZYPnPPo4SYg6igQ8",
    // cSpell: enable
    key_ops: ["sign"],
    ext: true,
  },
  "Ed25519",
  true,
  ["sign"],
);
const fep8b32TestVectorKeyId = new URL(
  "https://server.example/users/alice#ed25519-key",
);

const portableDid = await exportDidKey(ed25519PublicKey.publicKey);
const portableDidMethod = portableDid.substring("did:key:".length);
const portableKeyId = new URL(`${portableDid}#${portableDidMethod}`);
const portableContext = [
  "https://www.w3.org/ns/activitystreams",
  "https://w3id.org/security/data-integrity/v1",
];
const portableActorContext = [...portableContext, "https://w3id.org/fep/ef61"];
const portableProofCreated = "2023-02-24T23:36:38Z";

async function signPortableJsonLd(
  document: Record<string, unknown>,
  {
    privateKey = ed25519PrivateKey,
    verificationMethod = portableKeyId,
    proofOptions = {},
  }: {
    privateKey?: CryptoKey;
    verificationMethod?: URL;
    proofOptions?: Record<string, unknown>;
  } = {},
): Promise<Record<string, unknown>> {
  const proofConfig = {
    "@context": document["@context"],
    type: "DataIntegrityProof",
    cryptosuite: "eddsa-jcs-2022",
    verificationMethod: verificationMethod.href,
    proofPurpose: "assertionMethod",
    created: portableProofCreated,
    ...proofOptions,
  };
  const encoder = new TextEncoder();
  const proofDigest = await crypto.subtle.digest(
    "SHA-256",
    encoder.encode(serialize(proofConfig)),
  );
  const messageDigest = await crypto.subtle.digest(
    "SHA-256",
    encoder.encode(serialize(document)),
  );
  const digest = new Uint8Array(
    proofDigest.byteLength + messageDigest.byteLength,
  );
  digest.set(new Uint8Array(proofDigest), 0);
  digest.set(new Uint8Array(messageDigest), proofDigest.byteLength);
  const signature = await crypto.subtle.sign("Ed25519", privateKey, digest);
  return {
    ...document,
    proof: {
      ...proofConfig,
      proofValue: new TextDecoder().decode(
        encodeMultibase("base58btc", new Uint8Array(signature)),
      ),
    },
  };
}

async function parsePortableProof(
  document: Record<string, unknown>,
): Promise<DataIntegrityProof> {
  const proof = document.proof;
  assert(typeof proof === "object" && proof != null && !Array.isArray(proof));
  return await DataIntegrityProof.fromJsonLd(
    {
      "@context": document["@context"],
      ...proof,
    },
    {
      documentLoader: mockDocumentLoader,
      contextLoader: mockDocumentLoader,
    },
  );
}

async function assertPortableProofVerified(
  document: Record<string, unknown>,
  options: VerifyProofOptions,
): Promise<void> {
  const key = await verifyProof(
    document,
    await parsePortableProof(document),
    options,
  );
  assert(key != null);
  assertEquals(key.id, portableKeyId);
}
const fep8b32TestVectorActivity = new Create({
  id: new URL("https://server.example/activities/1"),
  actor: new URL("https://server.example/users/alice"),
  object: new Note({
    id: new URL("https://server.example/objects/1"),
    attribution: new URL("https://server.example/users/alice"),
    content: "Hello world",
    location: new Place({
      longitude: -71.184902,
      latitude: 25.273962,
    }),
  }),
});

test("createProof()", async () => {
  const create = new Create({
    actor: new URL("https://example.com/person"),
    object: new Note({
      content: "Hello, world!",
    }),
  });
  const created = Temporal.Instant.from("2023-02-24T23:36:38Z");
  const proof = await createProof(
    create,
    ed25519PrivateKey,
    ed25519PublicKey.id!,
    { created, contextLoader: mockDocumentLoader },
  );
  assertEquals(proof.cryptosuite, "eddsa-jcs-2022");
  assertEquals(proof.verificationMethodId, ed25519PublicKey.id);
  assertEquals(proof.proofPurpose, "assertionMethod");
  assertEquals(
    proof.proofValue,
    decodeHex(
      "27bb442f68e219535da79b052ee6486126b6b8e6044a3a0ef4a32f1484fedb78" +
        "637d17e885fa1c56f121bf5ecc9747c6f5d177bc2521d2f4ef911102bbc1b209",
    ),
  );
  assertEquals(proof.created, created);
  assertEquals(
    await verifyProof(
      await create.toJsonLd({
        format: "compact",
        contextLoader: mockDocumentLoader,
      }),
      proof,
      { documentLoader: mockDocumentLoader, contextLoader: mockDocumentLoader },
    ),
    ed25519Multikey,
  );

  // Test vector from <https://codeberg.org/fediverse/fep/src/branch/main/fep/8b32/fep-8b32.feature>:
  const proof2 = await createProof(
    fep8b32TestVectorActivity,
    fep8b32TestVectorPrivateKey,
    fep8b32TestVectorKeyId,
    {
      created,
      contextLoader: mockDocumentLoader,
      context: [
        "https://www.w3.org/ns/activitystreams",
        "https://w3id.org/security/data-integrity/v1",
      ],
    },
  );
  assertEquals(proof2.cryptosuite, "eddsa-jcs-2022");
  assertEquals(proof2.verificationMethodId, fep8b32TestVectorKeyId);
  assertEquals(proof2.proofPurpose, "assertionMethod");
  assertEquals(
    proof2.proofValue,
    decodeMultibase(
      // cSpell: disable
      "zLaewdp4H9kqtwyrLatK4cjY5oRHwVcw4gibPSUDYDMhi4M49v8pcYk3ZB6D69dNpAPbUmY8ocuJ3m9KhKJEEg7z",
      // cSpell: enable
    ),
  );
  assertEquals(proof2.created, created);

  await assertRejects(
    () =>
      createProof(create, rsaPrivateKey2, rsaPublicKey2.id!, {
        created,
        contextLoader: mockDocumentLoader,
      }),
    TypeError,
    "Unsupported algorithm",
  );
});

test("signObject()", async () => {
  const options = {
    format: "compact" as const,
    contextLoader: mockDocumentLoader,
    documentLoader: mockDocumentLoader,
    context: [
      "https://www.w3.org/ns/activitystreams",
      "https://w3id.org/security/data-integrity/v1",
    ],
  };
  const created = Temporal.Instant.from("2023-02-24T23:36:38Z");
  const signedObject = await signObject(
    fep8b32TestVectorActivity,
    fep8b32TestVectorPrivateKey,
    fep8b32TestVectorKeyId,
    { ...options, created },
  );
  assertEquals(await signedObject.toJsonLd(options), {
    "@context": [
      "https://www.w3.org/ns/activitystreams",
      "https://w3id.org/security/data-integrity/v1",
    ],
    id: "https://server.example/activities/1",
    type: "Create",
    actor: "https://server.example/users/alice",
    object: {
      id: "https://server.example/objects/1",
      type: "Note",
      attributedTo: "https://server.example/users/alice",
      content: "Hello world",
      location: {
        type: "Place",
        longitude: -71.184902,
        latitude: 25.273962,
      },
    },
    proof: {
      "@context": [
        "https://www.w3.org/ns/activitystreams",
        "https://w3id.org/security/data-integrity/v1",
      ],
      type: "DataIntegrityProof",
      cryptosuite: "eddsa-jcs-2022",
      verificationMethod: "https://server.example/users/alice#ed25519-key",
      proofPurpose: "assertionMethod",
      proofValue:
        // cSpell: disable
        "zLaewdp4H9kqtwyrLatK4cjY5oRHwVcw4gibPSUDYDMhi4M49v8pcYk3ZB6D69dNpAPbUmY8ocuJ3m9KhKJEEg7z",
      // cSpell: enable
      created: "2023-02-24T23:36:38Z",
    },
  });

  const signedObject2 = await signObject(
    signedObject,
    ed25519PrivateKey,
    ed25519Multikey.id!,
    { ...options, created },
  );
  assertEquals(await signedObject2.toJsonLd(options), {
    "@context": [
      "https://www.w3.org/ns/activitystreams",
      "https://w3id.org/security/data-integrity/v1",
    ],
    id: "https://server.example/activities/1",
    type: "Create",
    actor: "https://server.example/users/alice",
    object: {
      id: "https://server.example/objects/1",
      type: "Note",
      attributedTo: "https://server.example/users/alice",
      content: "Hello world",
      location: {
        type: "Place",
        longitude: -71.184902,
        latitude: 25.273962,
      },
    },
    proof: [
      {
        "@context": [
          "https://www.w3.org/ns/activitystreams",
          "https://w3id.org/security/data-integrity/v1",
        ],
        type: "DataIntegrityProof",
        cryptosuite: "eddsa-jcs-2022",
        verificationMethod: "https://server.example/users/alice#ed25519-key",
        proofPurpose: "assertionMethod",
        proofValue:
          // cSpell: disable
          "zLaewdp4H9kqtwyrLatK4cjY5oRHwVcw4gibPSUDYDMhi4M49v8pcYk3ZB6D69dNpAPbUmY8ocuJ3m9KhKJEEg7z",
        // cSpell: enable
        created: "2023-02-24T23:36:38Z",
      },
      {
        "@context": [
          "https://www.w3.org/ns/activitystreams",
          "https://w3id.org/security/data-integrity/v1",
        ],
        created: "2023-02-24T23:36:38Z",
        cryptosuite: "eddsa-jcs-2022",
        proofPurpose: "assertionMethod",
        proofValue:
          // cSpell: disable
          "zVrcY69MxozB9V9hmMmsjoB4YLCXvn6ienKr6jsP2rztSEr1WhMJymPqujKofkrV3C7A2C9iKYnRNSvtPgDQBCw2",
        // cSpell: enable
        type: "DataIntegrityProof",
        verificationMethod: "https://example.com/person2#key4",
      },
    ],
  });

  await assertRejects(
    () =>
      signObject(fep8b32TestVectorActivity, rsaPrivateKey2, rsaPublicKey2.id!, {
        created,
        contextLoader: mockDocumentLoader,
      }),
    TypeError,
    "Unsupported algorithm",
  );

  // The proof hashed during signObject() must cover the same JSON-LD bytes
  // that the activity serializes to on the wire—otherwise the outgoing
  // JSON-LD normalization applied before sending would break verifyProof()
  // for the eddsa-jcs-2022 cryptosuite, which canonicalises the JCS form
  // byte-for-byte rather than running URDNA2015.
  const publicActivity = new Create({
    id: new URL("https://server.example/activities/2"),
    actor: new URL("https://server.example/users/alice"),
    object: new Note({
      id: new URL("https://server.example/objects/2"),
      attribution: new URL("https://server.example/users/alice"),
      content: "Hello public",
      attachments: [
        new Document({
          mediaType: "image/png",
          url: new URL("https://server.example/objects/2/image.png"),
        }),
      ],
    }),
    tos: [PUBLIC_COLLECTION],
  });
  const signed = await signObject(
    publicActivity,
    fep8b32TestVectorPrivateKey,
    fep8b32TestVectorKeyId,
    { ...options, created },
  );
  const [proof] = await Array.fromAsync(signed.getProofs(options));
  assertInstanceOf(proof, DataIntegrityProof);
  const signedJson = (await normalizeOutgoingActivityJsonLd(
    await signed.toJsonLd(options),
    mockDocumentLoader,
  )) as Record<string, unknown>;
  assertEquals(signedJson.to, PUBLIC_COLLECTION.href);
  const signedJsonObject = signedJson.object as Record<string, unknown>;
  assertEquals(Array.isArray(signedJsonObject.attachment), true);
  const verifyCache: Record<string, CryptographicKey | Multikey | null> = {};
  const verifyOptions: VerifyProofOptions = {
    contextLoader: mockDocumentLoader,
    documentLoader: mockDocumentLoader,
    keyCache: {
      get: (keyId) => Promise.resolve(verifyCache[keyId.href]),
      set: (keyId, key) => {
        verifyCache[keyId.href] = key;
        return Promise.resolve();
      },
    },
  };
  const verifyingKey = await verifyProof(signedJson, proof, verifyOptions);
  assertInstanceOf(verifyingKey, Multikey);

  // Round-trip regression guard: `signObject()` returns a vocab object
  // whose default `toJsonLd({ format: "compact" })` output still compacts
  // the public audience to the `as:Public` CURIE and single attachments to
  // scalars, even though the bytes signed by `createProof()` were first
  // normalized to the outgoing wire form.
  // `verifyProof()` must accept either form so the in-memory pipeline
  // (sign, reserialize, verify) continues to work without every caller
  // having to know about the outgoing JSON-LD compat helper.
  const signedJsonWithCurie = (await signed.toJsonLd(options)) as Record<
    string,
    unknown
  >;
  assertEquals(signedJsonWithCurie.to, "as:Public");
  const signedJsonWithCurieObject = signedJsonWithCurie.object as Record<
    string,
    unknown
  >;
  assertEquals(Array.isArray(signedJsonWithCurieObject.attachment), false);
  const verifyingKeyFromCurie = await verifyProof(
    signedJsonWithCurie,
    proof,
    verifyOptions,
  );
  assertInstanceOf(verifyingKeyFromCurie, Multikey);
});

test("hasProofLike()", () => {
  assert(
    hasProofLike({
      proof: {
        type: "DataIntegrityProof",
        verificationMethod: "https://example.com/users/alice#main-key",
        proofPurpose: "assertionMethod",
        proofValue: "signature",
      },
    }),
  );
  assert(
    hasProofLike({
      proof: {
        type: "DataIntegrityProof",
        verificationMethod: { id: "https://example.com/users/alice#main-key" },
        proofPurpose: "assertionMethod",
        proofValue: "signature",
      },
    }),
  );
  assert(
    hasProofLike({
      proof: [
        {
          type: "DataIntegrityProof",
          verificationMethod: {
            id: "https://example.com/users/alice#main-key",
          },
          proofPurpose: "assertionMethod",
          proofValue: "signature",
        },
      ],
    }),
  );
  assert(
    hasProofLike({
      proof: {
        type: ["https://w3id.org/security#DataIntegrityProof"],
        verificationMethod: [
          {
            "@id": "https://example.com/users/alice#main-key",
          },
        ],
        proofPurpose: { "@id": "https://w3id.org/security#assertionMethod" },
        proofValue: "signature",
      },
    }),
  );
  assert(
    hasProofLike({
      "https://w3id.org/security#proof": {
        type: "DataIntegrityProof",
        verificationMethod: {
          "@id": "https://example.com/users/alice#main-key",
        },
        proofPurpose: { "@id": "https://w3id.org/security#assertionMethod" },
        proofValue: "signature",
      },
    }),
  );
  assert(
    hasProofLike({
      "https://w3id.org/security#proof": [
        {
          "@type": ["https://w3id.org/security#DataIntegrityProof"],
          "https://w3id.org/security#verificationMethod": [
            {
              "@id": "https://example.com/users/alice#main-key",
            },
          ],
          "https://w3id.org/security#proofPurpose": [
            {
              "@id": "https://w3id.org/security#assertionMethod",
            },
          ],
          "https://w3id.org/security#proofValue": [{ "@value": "signature" }],
        },
      ],
    }),
  );
  assertFalse(
    hasProofLike({
      proof: {
        type: "DataIntegrityProof",
        verificationMethod: { id: "https://example.com/users/alice#main-key" },
        proofPurpose: "assertionMethod",
      },
    }),
  );
});

test("collection serialization preserves cached object integrity proofs", async () => {
  const options = {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  };
  const signed = await signObject(
    fep8b32TestVectorActivity,
    fep8b32TestVectorPrivateKey,
    fep8b32TestVectorKeyId,
    { ...options, created: Temporal.Instant.from("2023-02-24T23:36:38Z") },
  );
  const source = await signed.toJsonLd(options);
  assertInstanceOf(await verifyObject(Create, source, options), Create);
  const cached = await Create.fromJsonLd(source, options);
  const json = (await new OrderedCollectionPage({
    id: new URL("https://server.example/outbox?page=1"),
    items: [cached],
  }).toJsonLd(options)) as { orderedItems: unknown[] };
  assertEquals(json.orderedItems[0], source);
  assertEquals(await cached.toJsonLd(), source);
  assertInstanceOf(
    await verifyObject(Create, json.orderedItems[0], options),
    Create,
  );
  const restored = await OrderedCollectionPage.fromJsonLd(json, options);
  const items = await Array.fromAsync(restored.getItems(options));
  assertEquals(items.length, 1);
  assertEquals(await items[0].toJsonLd(), source);
});

test("signObject() migrates proofs from an older context", async () => {
  const oldContext = [
    "https://w3id.org/identity/v1",
    "https://www.w3.org/ns/activitystreams",
    "https://w3id.org/security/data-integrity/v1",
  ];
  const activity = new Create({
    id: new URL("https://example.com/activities/1"),
    actor: new URL("https://example.com/users/alice"),
  });
  const oldSigned = await signObject(
    activity,
    ed25519PrivateKey,
    ed25519Multikey.id!,
    { contextLoader: mockDocumentLoader, context: oldContext },
  );
  const oldJson = await oldSigned.toJsonLd({
    format: "compact",
    contextLoader: mockDocumentLoader,
    context: oldContext,
  });
  const restored = await Create.fromJsonLd(oldJson, {
    contextLoader: mockDocumentLoader,
    documentLoader: mockDocumentLoader,
  });
  const resigned = await signObject(
    restored,
    ed25519PrivateKey,
    ed25519Multikey.id!,
    { contextLoader: mockDocumentLoader },
  );
  const json = (await resigned.toJsonLd({
    format: "compact",
    contextLoader: mockDocumentLoader,
  })) as Record<string, unknown>;
  const proofs = Array.isArray(json.proof) ? json.proof : [json.proof];
  assertEquals(proofs.length, 1);
  assertEquals(
    (proofs[0] as Record<string, unknown>).verificationMethod,
    ed25519Multikey.id!.href,
  );
});

test("signObject() skips context comparison for proofless objects", async () => {
  const activity = new Create({
    id: new URL("https://example.com/activities/1"),
    actor: new URL("https://example.com/users/alice"),
  });
  let unformattedSerializations = 0;
  const originalToJsonLd = activity.toJsonLd.bind(activity);
  Object.defineProperty(activity, "toJsonLd", {
    value: async (options?: { format?: "compact" | "expand" }) => {
      if (options?.format == null) unformattedSerializations++;
      return await originalToJsonLd(options);
    },
  });
  await signObject(activity, ed25519PrivateKey, ed25519Multikey.id!, {
    contextLoader: mockDocumentLoader,
  });
  assertEquals(unformattedSerializations, 0);
});

test("verifyProof()", async () => {
  const cache: Record<string, CryptographicKey | Multikey | null> = {};
  const options: VerifyProofOptions = {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
    keyCache: {
      get(keyId) {
        return Promise.resolve(cache[keyId.href]);
      },
      set(keyId, key) {
        cache[keyId.href] = key;
        return Promise.resolve();
      },
    } satisfies KeyCache,
  };
  // Test vector from <https://codeberg.org/fediverse/fep/src/branch/main/fep/8b32/fep-8b32.feature>:
  const jsonLd = {
    "@context": [
      "https://www.w3.org/ns/activitystreams",
      "https://w3id.org/security/data-integrity/v1",
    ],
    id: "https://server.example/activities/1",
    type: "Create",
    actor: "https://server.example/users/alice",
    object: {
      id: "https://server.example/objects/1",
      type: "Note",
      attributedTo: "https://server.example/users/alice",
      content: "Hello world",
      location: {
        type: "Place",
        longitude: -71.184902,
        latitude: 25.273962,
      },
    },
  };
  const proof = new DataIntegrityProof({
    cryptosuite: "eddsa-jcs-2022",
    verificationMethod: new URL(
      "https://server.example/users/alice#ed25519-key",
    ),
    proofPurpose: "assertionMethod",
    proofValue: decodeMultibase(
      // cSpell: disable
      "zLaewdp4H9kqtwyrLatK4cjY5oRHwVcw4gibPSUDYDMhi4M49v8pcYk3ZB6D69dNpAPbUmY8ocuJ3m9KhKJEEg7z",
      // cSpell: enable
    ),
    created: Temporal.Instant.from("2023-02-24T23:36:38Z"),
  });
  const expectedKey = new Multikey({
    id: new URL("https://server.example/users/alice#ed25519-key"),
    controller: new URL("https://server.example/users/alice"),
    publicKey: await importMultibaseKey(
      "z6MkrJVnaZkeFzdQyMZu1cgjg7k1pZZ6pvBQ7XJPt4swbTQ2",
    ),
  });
  assertEquals(await verifyProof(jsonLd, proof, options), expectedKey);
  assertEquals(
    cache["https://server.example/users/alice#ed25519-key"],
    expectedKey,
  );
  cache["https://server.example/users/alice#ed25519-key"] = ed25519Multikey;
  assertEquals(await verifyProof(jsonLd, proof, options), expectedKey);
  assertEquals(
    cache["https://server.example/users/alice#ed25519-key"],
    expectedKey,
  );

  const jsonLd2 = { ...jsonLd, object: { ...jsonLd.object, content: "bye" } };
  assertEquals(await verifyProof(jsonLd2, proof, options), null);

  const wrongProof = proof.clone({ created: Temporal.Now.instant() });
  assertEquals(await verifyProof(jsonLd, wrongProof, options), null);

  // verifyProof() promises to ignore any proof already present on the
  // input; make sure the expanded JSON-LD form of that key
  // (`https://w3id.org/security#proof`) is stripped before JCS, not just
  // the compact `proof` alias, so callers passing JSON-LD in either
  // shape get the same message digest as the signer computed.
  const jsonLdWithExpandedProof: Record<string, unknown> = {
    ...jsonLd,
    "https://w3id.org/security#proof": {
      "@type": ["https://w3id.org/security#DataIntegrityProof"],
      "https://w3id.org/security#proofValue": [{ "@value": "stale" }],
    },
  };
  assertEquals(
    await verifyProof(jsonLdWithExpandedProof, proof, options),
    expectedKey,
  );

  // A top-level array is not a valid FEP-8b32 signed document: the
  // spread-into-object trick we use to drop the proof key before JCS
  // hashing would turn `[x, y]` into `{ "0": x, "1": y }`, which would
  // produce a misleading canonical form.  Reject the input outright.
  assertEquals(await verifyProof([jsonLd] as unknown, proof, options), null);

  // verifyProof() runs on inbound, potentially adversarial JSON-LD, so
  // normalizeOutgoingActivityJsonLd() must not hand an attacker-controlled
  // `@context` URL to a network-capable document loader.  The attacker
  // input below would otherwise take the canonicalization path (its
  // `@context` is not drawn entirely from Fedify's preloaded set).
  // verifyProof() deliberately does not pass its own `contextLoader` to
  // normalizeOutgoingActivityJsonLd(), so that helper falls back to the
  // internal preloaded-only loader, rejects the attacker URL, and drops
  // the normalized candidate.  verify then tries the on-wire form against
  // a proof that was signed over a different activity and returns null
  // cleanly without any network request.
  const attackerInput = {
    "@context": [
      "https://www.w3.org/ns/activitystreams",
      "https://attacker.example/ctx",
    ],
    id: "https://server.example/activities/attacker",
    type: "Create",
    actor: "https://server.example/users/alice",
    object: {
      id: "https://server.example/objects/attacker",
      type: "Note",
      attributedTo: "https://server.example/users/alice",
      content: "n/a",
      to: "as:Public",
    },
  };
  const contextLoaderCalls: string[] = [];
  assertEquals(
    await verifyProof(attackerInput, proof, {
      contextLoader: async (url) => {
        contextLoaderCalls.push(url);
        return await mockDocumentLoader(url);
      },
      documentLoader: mockDocumentLoader,
      keyCache: options.keyCache,
    }),
    null,
  );
  assertFalse(contextLoaderCalls.includes("https://attacker.example/ctx"));
});

test("verifyProof() authenticates the complete proof configuration", async (t) => {
  const jsonLd = {
    "@context": portableContext,
    id: "https://example.com/activities/complete-proof-options",
    type: "Create",
    actor: "https://example.com/users/alice",
    object: {
      type: "Note",
      content: "Every proof option is authenticated.",
    },
  };
  const options: VerifyProofOptions = {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  };

  await t.step("rejects an expires option added after signing", async () => {
    const signed = await signPortableJsonLd(jsonLd);
    const tampered = {
      ...signed,
      proof: {
        ...(signed.proof as Record<string, unknown>),
        expires: "3000-01-01T00:00:00Z",
      },
    };
    assertEquals(
      await verifyProof(tampered, await parsePortableProof(tampered), options),
      null,
    );
  });

  await t.step("accepts an authenticated future expiration", async () => {
    const signed = await signPortableJsonLd(jsonLd, {
      proofOptions: { expires: "3000-01-01T00:00:00Z" },
    });
    await assertPortableProofVerified(signed, options);
  });

  await t.step("rejects an authenticated expired proof", async () => {
    const signed = await signPortableJsonLd(jsonLd, {
      proofOptions: { expires: "2000-01-01T00:00:00Z" },
    });
    assertEquals(
      await verifyProof(signed, await parsePortableProof(signed), options),
      null,
    );
  });

  await t.step("authenticates domain, challenge, and nonce", async () => {
    const signed = await signPortableJsonLd(jsonLd, {
      proofOptions: {
        domain: ["social.example", "https://social.example"],
        challenge: "challenge-123",
        nonce: "nonce-456",
      },
    });
    const proof = await parsePortableProof(signed);
    const matchingKey = await verifyProof(signed, proof, {
      ...options,
      domain: ["https://social.example", "social.example"],
      challenge: "challenge-123",
    });
    assert(matchingKey != null);
    assertEquals(matchingKey.id, portableKeyId);
    assertEquals(
      await verifyProof(signed, proof, {
        ...options,
        domain: ["social.example"],
        challenge: "challenge-123",
      }),
      null,
    );
    assertEquals(
      await verifyProof(signed, proof, {
        ...options,
        domain: ["https://social.example", "social.example"],
        challenge: "wrong-challenge",
      }),
      null,
    );

    for (const [property, value] of [
      ["domain", ["other.example"]],
      ["challenge", "tampered-challenge"],
      ["nonce", "tampered-nonce"],
    ] as const) {
      const tampered = {
        ...signed,
        proof: {
          ...(signed.proof as Record<string, unknown>),
          [property]: value,
        },
      };
      assertEquals(
        await verifyProof(
          tampered,
          await parsePortableProof(tampered),
          options,
        ),
        null,
      );
    }
  });

  await t.step("requires requested domain and challenge options", async () => {
    const signed = await signPortableJsonLd(jsonLd);
    const proof = await parsePortableProof(signed);
    assertEquals(
      await verifyProof(signed, proof, {
        ...options,
        domain: "social.example",
      }),
      null,
    );
    assertEquals(
      await verifyProof(signed, proof, {
        ...options,
        challenge: "challenge-123",
      }),
      null,
    );
  });

  await t.step("rejects malformed proof options", async () => {
    for (const proofOptions of [
      { expires: "not-a-date" },
      { domain: ["social.example", 42] },
      { challenge: 42 },
      { nonce: { value: "not-a-string" } },
      { nonce: ["not", "a", "string"] },
      { previousProof: ["urn:uuid:proof-1", 42] },
    ]) {
      const signed = await signPortableJsonLd(jsonLd, { proofOptions });
      assertEquals(
        await verifyProof(signed, await parsePortableProof(signed), options),
        null,
      );
    }
  });

  await t.step("authenticates aliased and extension options", async () => {
    const aliasedJsonLd = {
      ...jsonLd,
      "@context": [
        ...portableContext,
        {
          validUntil: {
            "@id": "https://w3id.org/security#expiration",
            "@type": "http://www.w3.org/2001/XMLSchema#dateTime",
          },
          extensionOption: "https://example.com/security#extensionOption",
        },
      ],
    };
    const signed = await signPortableJsonLd(aliasedJsonLd, {
      proofOptions: {
        validUntil: "3000-01-01T00:00:00Z",
        extensionOption: { nested: ["one", "two"] },
      },
    });
    await assertPortableProofVerified(signed, options);

    for (const [property, value] of [
      ["validUntil", "2999-01-01T00:00:00Z"],
      ["extensionOption", { nested: ["one", "changed"] }],
    ] as const) {
      const tampered = {
        ...signed,
        proof: {
          ...(signed.proof as Record<string, unknown>),
          [property]: value,
        },
      };
      assertEquals(
        await verifyProof(
          tampered,
          await parsePortableProof(tampered),
          options,
        ),
        null,
      );
    }
  });

  await t.step(
    "distinguishes equivalent and ambiguous raw proof configurations",
    async () => {
      const signed = await signPortableJsonLd(jsonLd);
      const proof = signed.proof as Record<string, unknown>;
      const parsed = await parsePortableProof(signed);
      const identicalDuplicates = {
        ...signed,
        proof: [proof, structuredClone(proof)],
      };
      assert((await verifyProof(identicalDuplicates, parsed, options)) != null);

      const inheritedContextProof = structuredClone(proof);
      delete inheritedContextProof["@context"];
      const equivalentDuplicates = {
        ...signed,
        proof: [proof, inheritedContextProof],
      };
      assert(
        (await verifyProof(equivalentDuplicates, parsed, options)) != null,
      );

      const ambiguousDuplicates = {
        ...signed,
        proof: [
          proof,
          {
            ...structuredClone(proof),
            expires: "3000-01-01T00:00:00Z",
          },
        ],
      };
      assertEquals(
        await verifyProof(ambiguousDuplicates, parsed, options),
        null,
      );
    },
  );

  await t.step(
    "accepts literal proof fields with an unresolved extra context",
    async () => {
      const document = {
        ...jsonLd,
        "@context": [...portableContext, "https://context.example/unrelated"],
      };
      const signed = await signPortableJsonLd(document);
      const rawProof = signed.proof as Record<string, unknown>;
      const proof = new DataIntegrityProof({
        cryptosuite: "eddsa-jcs-2022",
        verificationMethod: portableKeyId,
        proofPurpose: "assertionMethod",
        proofValue: decodeMultibase(rawProof.proofValue as string),
        created: Temporal.Instant.from(portableProofCreated),
      });
      const key = await verifyProof(signed, proof, options);
      assert(key != null);
      assertEquals(key.id, portableKeyId);
    },
  );

  await t.step(
    "rejects aliases whose proof context cannot be resolved safely",
    async () => {
      const contextUrl = "https://context.example/proof-options";
      const document = {
        ...jsonLd,
        "@context": [...portableContext, contextUrl],
      };
      const signed = await signPortableJsonLd(document, {
        proofOptions: {
          validUntil: "2000-01-01T00:00:00Z",
        },
      });
      const rawProof = signed.proof as Record<string, unknown>;
      const proof = new DataIntegrityProof({
        cryptosuite: "eddsa-jcs-2022",
        verificationMethod: portableKeyId,
        proofPurpose: "assertionMethod",
        proofValue: decodeMultibase(rawProof.proofValue as string),
        created: Temporal.Instant.from(portableProofCreated),
      });
      const contextLoader = async (url: string) => {
        if (url !== contextUrl) return await mockDocumentLoader(url);
        return {
          contextUrl: null,
          documentUrl: url,
          document: {
            "@context": {
              validUntil: {
                "@id": "https://w3id.org/security#expiration",
                "@type": "http://www.w3.org/2001/XMLSchema#dateTime",
              },
            },
          },
        };
      };
      assertEquals(
        await verifyProof(signed, proof, {
          ...options,
          contextLoader,
        }),
        null,
      );
    },
  );
});

test("verifyProof() resolves did:key verification methods locally", async () => {
  const multibaseKey = (await exportDidKey(ed25519PublicKey.publicKey)).slice(
    "did:key:".length,
  );
  const did = `did:key:${multibaseKey}`;
  const keyId = new URL(`${did}#${multibaseKey}`);
  const created = Temporal.Instant.from("2023-02-24T23:36:38Z");
  const note = new Note({
    id: parseIri(`ap://did:key:${multibaseKey}/objects/1`),
    attribution: parseIri(`ap://did:key:${multibaseKey}/actor`),
    content: "Portable hello",
  });
  const proof = await createProof(note, ed25519PrivateKey, keyId, {
    created,
    contextLoader: mockDocumentLoader,
    context: [
      "https://www.w3.org/ns/activitystreams",
      "https://w3id.org/security/data-integrity/v1",
    ],
  });
  const jsonLd = await note.toJsonLd({
    format: "compact",
    contextLoader: mockDocumentLoader,
    context: [
      "https://www.w3.org/ns/activitystreams",
      "https://w3id.org/security/data-integrity/v1",
    ],
  });
  let documentLoaderCalls = 0;
  const verifiedKey = await verifyProof(jsonLd, proof, {
    contextLoader: mockDocumentLoader,
    documentLoader() {
      documentLoaderCalls++;
      throw new TypeError("did:key must not use the document loader");
    },
  });
  assertEquals(
    verifiedKey,
    new Multikey({
      id: keyId,
      controller: new URL(did),
      publicKey: ed25519PublicKey.publicKey,
    }),
  );
  assertEquals(documentLoaderCalls, 0);

  const tampered = { ...(jsonLd as Record<string, unknown>) };
  tampered.content = "Portable goodbye";
  assertEquals(
    await verifyProof(tampered, proof, {
      contextLoader: mockDocumentLoader,
      documentLoader() {
        throw new TypeError("did:key must not use the document loader");
      },
    }),
    null,
  );

  const badProof = proof.clone({
    verificationMethod: new URL(
      `${did}#z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK`,
    ),
  });
  assertEquals(
    await verifyProof(jsonLd, badProof, {
      contextLoader: mockDocumentLoader,
      documentLoader() {
        throw new TypeError("did:key must not use the document loader");
      },
    }),
    null,
  );

  const unsupportedMultibaseKey = await exportMultibaseKey(
    rsaPublicKey2.publicKey,
  );
  const unsupportedDid = `did:key:${unsupportedMultibaseKey}`;
  const unsupportedProof = proof.clone({
    verificationMethod: new URL(`${unsupportedDid}#${unsupportedMultibaseKey}`),
  });
  let unsupportedDocumentLoaderCalls = 0;
  assertEquals(
    await verifyProof(jsonLd, unsupportedProof, {
      contextLoader: mockDocumentLoader,
      documentLoader() {
        unsupportedDocumentLoaderCalls++;
        throw new TypeError("did:key must not use the document loader");
      },
    }),
    null,
  );
  assertEquals(unsupportedDocumentLoaderCalls, 0);
});

test("verifyProof() records verification duration metric", async (t) => {
  const jsonLd = {
    "@context": [
      "https://www.w3.org/ns/activitystreams",
      "https://w3id.org/security/data-integrity/v1",
    ],
    id: "https://server.example/activities/1",
    type: "Create",
    actor: "https://server.example/users/alice",
    object: {
      id: "https://server.example/objects/1",
      type: "Note",
      attributedTo: "https://server.example/users/alice",
      content: "Hello world",
      location: {
        type: "Place",
        longitude: -71.184902,
        latitude: 25.273962,
      },
    },
  };
  const proof = new DataIntegrityProof({
    cryptosuite: "eddsa-jcs-2022",
    verificationMethod: new URL(
      "https://server.example/users/alice#ed25519-key",
    ),
    proofPurpose: "assertionMethod",
    proofValue: decodeMultibase(
      // cSpell: disable
      "zLaewdp4H9kqtwyrLatK4cjY5oRHwVcw4gibPSUDYDMhi4M49v8pcYk3ZB6D69dNpAPbUmY8ocuJ3m9KhKJEEg7z",
      // cSpell: enable
    ),
    created: Temporal.Instant.from("2023-02-24T23:36:38Z"),
  });

  await t.step(
    "verified path records result=verified with bounded cryptosuite",
    async () => {
      const [meterProvider, recorder] = createTestMeterProvider();
      const key = await verifyProof(jsonLd, proof, {
        documentLoader: mockDocumentLoader,
        contextLoader: mockDocumentLoader,
        meterProvider,
      });
      assert(key != null);

      const measurements = recorder.getMeasurements(
        "activitypub.signature.verification.duration",
      );
      assertEquals(measurements.length, 1);
      const m = measurements[0];
      assertEquals(m.type, "histogram");
      assertGreaterOrEqual(m.value, 0);
      assertEquals(
        m.attributes["activitypub.signature.kind"],
        "object_integrity",
      );
      assertEquals(m.attributes["activitypub.signature.result"], "verified");
      assertEquals(
        m.attributes["object_integrity_proofs.cryptosuite"],
        "eddsa-jcs-2022",
      );
    },
  );

  await t.step("rejected path records result=rejected", async () => {
    const [meterProvider, recorder] = createTestMeterProvider();
    const tampered = {
      ...jsonLd,
      object: { ...jsonLd.object, content: "bye" },
    };
    const key = await verifyProof(tampered, proof, {
      documentLoader: mockDocumentLoader,
      contextLoader: mockDocumentLoader,
      meterProvider,
    });
    assertEquals(key, null);

    const measurements = recorder.getMeasurements(
      "activitypub.signature.verification.duration",
    );
    assertEquals(measurements.length, 1);
    assertEquals(
      measurements[0].attributes["activitypub.signature.result"],
      "rejected",
    );
    assertEquals(
      measurements[0].attributes["object_integrity_proofs.cryptosuite"],
      "eddsa-jcs-2022",
    );
  });

  await t.step("cached-key retry emits one measurement, not two", async () => {
    const [meterProvider, recorder] = createTestMeterProvider();
    const keyId = "https://server.example/users/alice#ed25519-key";
    // Prime the cache with a different valid Ed25519 Multikey for the same
    // keyId.  fetchKey returns it as cached=true, the Ed25519 algorithm
    // check passes, and verification fails because the key doesn't match
    // the proof, so verifyProofInternal goes through its
    // "signature failed with cached key" recursive retry.
    const cache: Record<string, CryptographicKey | Multikey | null> = {
      [keyId]: ed25519Multikey,
    };
    const key = await verifyProof(jsonLd, proof, {
      documentLoader: mockDocumentLoader,
      contextLoader: mockDocumentLoader,
      meterProvider,
      keyCache: {
        get(id) {
          return Promise.resolve(cache[id.href]);
        },
        set(id, k) {
          cache[id.href] = k;
          return Promise.resolve();
        },
      } satisfies KeyCache,
    });
    assert(key != null);
    assertEquals(
      recorder.getMeasurements("activitypub.signature.verification.duration")
        .length,
      1,
    );
    // The retry path is observable as a per-fetch sequence on
    // `activitypub.signature.key_fetch.duration`: a `hit` for the stale
    // cached attempt, then a `fetched` for the fresh refetch.  Mirrors the
    // LD cached-key retry test.
    const keyFetches = recorder.getMeasurements(
      "activitypub.signature.key_fetch.duration",
    );
    assertEquals(keyFetches.length, 2);
    assertEquals(
      keyFetches[0].attributes["activitypub.signature.key_fetch.result"],
      "hit",
    );
    assertEquals(
      keyFetches[1].attributes["activitypub.signature.key_fetch.result"],
      "fetched",
    );
  });

  await t.step("key fetch records result=fetched on a cold cache", async () => {
    const [meterProvider, recorder] = createTestMeterProvider();
    const key = await verifyProof(jsonLd, proof, {
      documentLoader: mockDocumentLoader,
      contextLoader: mockDocumentLoader,
      meterProvider,
    });
    assert(key != null);

    const measurements = recorder.getMeasurements(
      "activitypub.signature.key_fetch.duration",
    );
    assertEquals(measurements.length, 1);
    assertGreaterOrEqual(measurements[0].value, 0);
    assertEquals(
      measurements[0].attributes["activitypub.signature.kind"],
      "object_integrity",
    );
    assertEquals(
      measurements[0].attributes["activitypub.signature.key_fetch.result"],
      "fetched",
    );
  });

  await t.step(
    "key fetch records result=hit when served from the key cache",
    async () => {
      const [meterProvider, recorder] = createTestMeterProvider();
      const expectedKey = new Multikey({
        id: new URL("https://server.example/users/alice#ed25519-key"),
        controller: new URL("https://server.example/users/alice"),
        publicKey: await importMultibaseKey(
          "z6MkrJVnaZkeFzdQyMZu1cgjg7k1pZZ6pvBQ7XJPt4swbTQ2",
        ),
      });
      const cache: Record<string, CryptographicKey | Multikey | null> = {
        "https://server.example/users/alice#ed25519-key": expectedKey,
      };
      const key = await verifyProof(jsonLd, proof, {
        documentLoader: mockDocumentLoader,
        contextLoader: mockDocumentLoader,
        meterProvider,
        keyCache: {
          get(id) {
            return Promise.resolve(cache[id.href]);
          },
          set(id, k) {
            cache[id.href] = k;
            return Promise.resolve();
          },
        } satisfies KeyCache,
      });
      assert(key != null);

      const measurements = recorder.getMeasurements(
        "activitypub.signature.key_fetch.duration",
      );
      assertEquals(measurements.length, 1);
      assertEquals(
        measurements[0].attributes["activitypub.signature.key_fetch.result"],
        "hit",
      );
    },
  );

  await t.step(
    "verifyObject() wrapper emits one measurement per inner verifyProof()",
    async () => {
      const [meterProvider, recorder] = createTestMeterProvider();
      const serializedProof = (await proof.toJsonLd({
        format: "compact",
        contextLoader: mockDocumentLoader,
      })) as Record<string, unknown>;
      const { "@context": _proofContext, ...embeddedProof } = serializedProof;
      const create = await verifyObject(
        Create,
        {
          ...jsonLd,
          proof: embeddedProof,
        },
        {
          documentLoader: mockDocumentLoader,
          contextLoader: mockDocumentLoader,
          meterProvider,
        },
      );
      assert(create != null);
      // The fixture has exactly one proof; the wrapper should not
      // double-instrument.
      assertEquals(
        recorder.getMeasurements("activitypub.signature.verification.duration")
          .length,
        1,
      );
    },
  );

  await t.step(
    "unknown cryptosuite omits the cryptosuite metric attribute",
    async () => {
      const [meterProvider, recorder] = createTestMeterProvider();
      // `DataIntegrityProof`'s constructor and `clone()` reject any
      // cryptosuite other than `eddsa-jcs-2022`, but `fromJsonLd()` does
      // not, so build the exotic proof through the JSON-LD path to
      // exercise the metric attribute whitelist on an inbound proof that
      // the validator would later reject.
      const exoticProof = await DataIntegrityProof.fromJsonLd(
        {
          "@context": "https://w3id.org/security/data-integrity/v1",
          type: "DataIntegrityProof",
          cryptosuite: "made-up-suite-9999",
          verificationMethod: "https://server.example/users/alice#ed25519-key",
          proofPurpose: "assertionMethod",
          proofValue:
            // cSpell: disable
            "zLaewdp4H9kqtwyrLatK4cjY5oRHwVcw4gibPSUDYDMhi4M49v8pcYk3ZB6D69dNpAPbUmY8ocuJ3m9KhKJEEg7z",
          // cSpell: enable
          created: "2023-02-24T23:36:38Z",
        },
        {
          documentLoader: mockDocumentLoader,
          contextLoader: mockDocumentLoader,
        },
      );
      assertEquals(exoticProof.cryptosuite, "made-up-suite-9999");

      const key = await verifyProof(jsonLd, exoticProof, {
        documentLoader: mockDocumentLoader,
        contextLoader: mockDocumentLoader,
        meterProvider,
      });
      assertEquals(key, null);

      const measurements = recorder.getMeasurements(
        "activitypub.signature.verification.duration",
      );
      assertEquals(measurements.length, 1);
      assertEquals(
        measurements[0].attributes["activitypub.signature.result"],
        "rejected",
      );
      assertFalse(
        "object_integrity_proofs.cryptosuite" in measurements[0].attributes,
      );
    },
  );
});

test("proof verification processes raw declaration contexts only for observers", async (t) => {
  const options = {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  };
  const proofUrl = `ap://did:key:${portableDidMethod}/proofs/diagnostics`;
  const signed = await signPortableJsonLd(
    {
      "@context": portableContext,
      id: `ap://did:key:${portableDidMethod}/objects/diagnostics`,
      type: "Note",
      attributedTo: `ap://did:key:${portableDidMethod}/actor`,
      content: "Observed proof",
    },
    { proofOptions: { id: proofUrl } },
  );
  const rawProof = signed.proof;
  const proof = await DataIntegrityProof.fromJsonLd(rawProof, options);
  const referenced = { ...signed };
  delete referenced.proof;
  referenced["https://w3id.org/security#proof"] = {
    "@graph": [{ "@id": proofUrl }],
  };
  const cases: {
    name: string;
    verify: (options: VerifyProofOptions) => Promise<boolean>;
  }[] = [
    {
      name: "object",
      verify: async (options) =>
        (await verifyObject(Note, structuredClone(signed), options)) != null,
    },
    {
      name: "portable",
      verify: async (options) =>
        (await verifyPortableObjectProof(structuredClone(signed), options))
          .verified,
    },
    {
      name: "map-local",
      verify: async (options) =>
        (await verifyMapLocalProof(structuredClone(signed), options)) != null,
    },
    {
      name: "proof",
      verify: async (options) =>
        (await verifyProof(structuredClone(signed), proof, options)) != null,
    },
    {
      name: "remote proof",
      verify: async (options) =>
        (await verifyObject(Note, structuredClone(referenced), {
          ...options,
          documentLoader: (url) =>
            Promise.resolve({
              contextUrl: null,
              documentUrl: url,
              document: structuredClone(rawProof),
            }),
        })) != null,
    },
  ];
  for (const { name, verify } of cases) {
    await t.step(name, async () => {
      const original = jsonld.processContext;
      let calls = 0;
      jsonld.processContext = (...args: Parameters<typeof original>) => {
        calls++;
        return original(...args);
      };
      try {
        assert(await verify(options));
        const unobservedCalls = calls;
        calls = 0;
        assert(
          await verify({
            ...options,
            [verificationObservation]: {
              attempts: [],
              attempt: { checks: [] },
            },
          }),
        );
        assert(
          calls > unobservedCalls,
          "Raw declaration processing should be absent from unobserved verification",
        );
      } finally {
        jsonld.processContext = original;
      }
    });
  }
});

test("verifyPortableObjectProof()", async (t) => {
  const options: VerifyProofOptions = {
    documentLoader() {
      throw new TypeError("did:key must not use the document loader");
    },
    contextLoader: mockDocumentLoader,
  };
  const objectId = `ap://did:key:${portableDidMethod}/objects/1`;
  const unsignedObject = {
    "@context": portableContext,
    id: objectId,
    type: "Note",
    attributedTo: `ap://did:key:${portableDidMethod}/actor`,
    content: "Portable note",
  };

  await t.step(
    "verifies a portable object with a matching DID proof",
    async () => {
      const result = await verifyPortableObjectProof(
        await signPortableJsonLd(unsignedObject),
        options,
      );
      assert(result.verified);
      assertEquals(result.keys.length, 1);
      assertEquals(result.keys[0].id, portableKeyId);
    },
  );

  await t.step(
    "rejects unauthenticated and expired proof options",
    async () => {
      const signed = await signPortableJsonLd(unsignedObject);
      const tampered = {
        ...signed,
        proof: {
          ...(signed.proof as Record<string, unknown>),
          expires: "3000-01-01T00:00:00Z",
        },
      };
      const tamperedResult = await verifyPortableObjectProof(tampered, options);
      assertFalse(tamperedResult.verified);
      assertEquals(tamperedResult.reason, {
        type: "invalidProof",
        proofIndex: 0,
      });

      const expiredResult = await verifyPortableObjectProof(
        await signPortableJsonLd(unsignedObject, {
          proofOptions: { expires: "2000-01-01T00:00:00Z" },
        }),
        options,
      );
      assertFalse(expiredResult.verified);
      assertEquals(expiredResult.reason, {
        type: "invalidProof",
        proofIndex: 0,
      });
    },
  );

  await t.step("verifies aliased proof properties", async () => {
    const proofAlias = "integrityProof";
    const proofIri = "https://w3id.org/security#proof";
    for (const { context, proofProperty, typeProperty, type } of [
      {
        context: { [proofAlias]: proofIri },
        proofProperty: proofAlias,
        typeProperty: "type",
        type: "Note",
      },
      {
        context: {
          PortableNote: {
            "@id": "https://www.w3.org/ns/activitystreams#Note",
            "@context": { [proofAlias]: proofIri },
          },
        },
        proofProperty: proofAlias,
        typeProperty: "type",
        type: "PortableNote",
      },
      {
        context: {
          kind: "@type",
          PortableNote: {
            "@id": "https://www.w3.org/ns/activitystreams#Note",
            "@context": { [proofAlias]: proofIri },
          },
        },
        proofProperty: proofAlias,
        typeProperty: "kind",
        type: "PortableNote",
      },
      {
        context: { sec: "https://w3id.org/security#" },
        proofProperty: "sec:proof",
        typeProperty: "type",
        type: "Note",
      },
      {
        context: {
          sec: {
            "@id": "https://w3id.org/security#",
            "@prefix": true,
          },
        },
        proofProperty: "sec:proof",
        typeProperty: "type",
        type: "Note",
      },
    ]) {
      const document: Record<string, unknown> = {
        ...unsignedObject,
        "@context": [...portableContext, context],
      };
      delete document.type;
      document[typeProperty] = type;
      const { proof, ...signed } = await signPortableJsonLd(document);
      const result = await verifyPortableObjectProof(
        {
          ...signed,
          [proofProperty]: proof,
        },
        options,
      );
      assert(result.verified);
      assertEquals(result.keys.length, 1);
      assertEquals(result.keys[0].id, portableKeyId);
    }
  });

  await t.step(
    "verifies proof aliases from caller-loaded contexts",
    async () => {
      const contextUrl = "https://context.example/security";
      const proofAlias = "integrityProof";
      const proofIri = "https://w3id.org/security#proof";
      let contextLoads = 0;
      const contextLoader = async (url: string) => {
        if (url !== contextUrl) return await mockDocumentLoader(url);
        contextLoads++;
        return {
          contextUrl: null,
          documentUrl: url,
          document: {
            "@context": { [proofAlias]: proofIri },
          },
        };
      };
      const document = {
        ...unsignedObject,
        "@context": [...portableContext, contextUrl],
      };
      const { proof, ...signed } = await signPortableJsonLd(document);
      const result = await verifyPortableObjectProof(
        {
          ...signed,
          [proofAlias]: proof,
        },
        {
          ...options,
          contextLoader,
        },
      );
      assert(result.verified);
      assertEquals(result.keys.length, 1);
      assertEquals(result.keys[0].id, portableKeyId);
      assertEquals(contextLoads, 1);
    },
  );

  await t.step("verifies portable actors and activities by shape", async () => {
    for (const document of [
      {
        "@context": portableActorContext,
        id: `ap+ef61://did:key:${portableDidMethod}/actor`,
        type: "UnknownActorType",
        inbox: "https://gateway.example/users/alice/inbox",
        outbox: "https://gateway.example/users/alice/outbox",
        gateways: ["https://gateway.example"],
      },
      {
        "@context": portableContext,
        id: `ap://did:key:${portableDidMethod}/activities/1`,
        type: "UnknownActivityType",
        actor: `ap://did:key:${portableDidMethod}/actor`,
        object: objectId,
      },
    ]) {
      const result = await verifyPortableObjectProof(
        await signPortableJsonLd(document),
        options,
      );
      assert(result.verified);
      assertEquals(result.keys.length, 1);
    }
  });

  await t.step("requires portable actors to have valid gateways", async () => {
    const actorIds = [
      `ap://did:key:${portableDidMethod}/actor`,
      `ap+ef61://did%3Akey%3A${portableDidMethod}/actor`,
      `https://gateway.example/.well-known/apgateway/did:key:${portableDidMethod}/actor`,
    ];
    const actor = (id: string, extra: Record<string, unknown>) => ({
      "@context": portableActorContext,
      id,
      type: "Person",
      inbox: `${id}/inbox`,
      outbox: `${id}/outbox`,
      ...extra,
    });
    const validGateways = [
      ["https://gateway.example"],
      ["https://gateway.example/"],
      ["https://gateway.example", "http://other.example:8080"],
    ];
    const invalidGateways: Record<string, unknown>[] = [
      {},
      { gateways: [] },
      { gateways: ["https://gateway.example/path"] },
      { gateways: ["https://gateway.example/?query"] },
      { gateways: ["https://gateway.example/?"] },
      { gateways: ["https://gateway.example/#fragment"] },
      { gateways: ["https://gateway.example/#"] },
      { gateways: ["ftp://gateway.example"] },
      { gateways: ["https://user:password@gateway.example"] },
      { gateways: ["gateway.example"] },
      // Some valid and some invalid gateways:
      { gateways: ["https://gateway.example", "https://other.example/path"] },
    ];
    for (const id of actorIds) {
      for (const gateways of validGateways) {
        const result = await verifyPortableObjectProof(
          await signPortableJsonLd(actor(id, { gateways })),
          options,
        );
        assert(result.verified, `${id} with ${gateways}`);
      }
      for (const extra of invalidGateways) {
        assertEquals(
          await verifyPortableObjectProof(
            await signPortableJsonLd(actor(id, extra)),
            options,
          ),
          { verified: false, reason: { type: "invalidGateways" } },
          `${id} with ${JSON.stringify(extra)}`,
        );
      }
    }
  });

  await t.step("reads gateways in any JSON-LD form", async () => {
    const id = `ap://did:key:${portableDidMethod}/actor`;
    const property = "https://w3id.org/fep/ef61/gateways";
    const documents = [
      // An expanded IRI with an explicit list:
      {
        "@context": portableContext,
        [property]: { "@list": [{ "@id": "https://gateway.example" }] },
      },
      // A plain set of string values, as the vocabulary decoder tolerates:
      { "@context": portableContext, [property]: "https://gateway.example" },
      // An aliased term:
      {
        "@context": [
          ...portableContext,
          {
            relays: {
              "@id": property,
              "@type": "@id",
              "@container": "@list",
            },
          },
        ],
        relays: ["https://gateway.example"],
      },
    ];
    for (const document of documents) {
      const result = await verifyPortableObjectProof(
        await signPortableJsonLd({
          ...document,
          id,
          type: "Person",
          inbox: `${id}/inbox`,
          outbox: `${id}/outbox`,
        }),
        options,
      );
      assert(result.verified, JSON.stringify(document));
    }
    assertEquals(
      await verifyPortableObjectProof(
        await signPortableJsonLd({
          "@context": portableContext,
          id,
          type: "Person",
          inbox: `${id}/inbox`,
          outbox: `${id}/outbox`,
          [property]: [
            { "@list": [{ "@id": "https://gateway.example" }] },
            { "@list": [{ "@id": "https://other.example" }] },
          ],
        }),
        options,
      ),
      { verified: false, reason: { type: "invalidGateways" } },
    );
  });

  await t.step(
    "verifies JCS-signed actors with unmapped gateways",
    async () => {
      for (const id of [
        `ap+ef61://${portableDid}/actor`,
        `https://gateway.example/.well-known/apgateway/${portableDid}/actor`,
      ]) {
        const actor = {
          "@context": portableContext,
          id,
          type: "Person",
          inbox: `${id}/inbox`,
          outbox: `${id}/outbox`,
          gateways: ["https://gateway.example", "https://other.example"],
        };
        const signed = await signPortableJsonLd(actor);
        const original = structuredClone(signed);
        assert((await verifyPortableObjectProof(signed, options)).verified);
        assertEquals(signed, original);
        assertEquals(
          await verifyPortableObjectProof(
            {
              ...signed,
              gateways: ["https://attacker.example"],
            },
            options,
          ),
          { verified: false, reason: { type: "invalidProof", proofIndex: 0 } },
        );
      }
    },
  );

  await t.step("rejects malformed unmapped actor gateways", async () => {
    const id = `ap+ef61://${portableDid}/actor`;
    for (const gateways of [
      [],
      ["https://gateway.example", 42],
      [{ bad: "https://gateway.example" }],
      ["ftp://gateway.example"],
      ["https://gateway.example/path"],
      ["https://gateway.example/?query"],
      ["https://gateway.example/#fragment"],
      ["https://user:password@gateway.example"],
    ]) {
      assertEquals(
        await verifyPortableObjectProof(
          await signPortableJsonLd({
            "@context": portableContext,
            id,
            type: "Person",
            inbox: `${id}/inbox`,
            outbox: `${id}/outbox`,
            gateways,
          }),
          options,
        ),
        { verified: false, reason: { type: "invalidGateways" } },
        JSON.stringify(gateways),
      );
    }
  });

  await t.step(
    "does not replace context-defined gateway semantics",
    async () => {
      const id = `ap+ef61://${portableDid}/actor`;
      const actor = {
        "@context": portableContext,
        id,
        type: "Person",
        inbox: `${id}/inbox`,
        outbox: `${id}/outbox`,
        gateways: ["https://gateway.example"],
      };
      const property = "https://w3id.org/fep/ef61/gateways";
      for (const extra of [
        { [property]: { "@list": [] } },
        { [property]: { "@list": [{ "@id": "https://bad.example/path" }] } },
        { "@context": [...portableContext, { gateways: null }] },
        {
          "@context": [
            ...portableContext,
            { gateways: "https://other.example/gateways" },
          ],
        },
        {
          "@context": [
            ...portableContext,
            {
              Person: {
                "@id": "https://www.w3.org/ns/activitystreams#Person",
                "@context": { gateways: null },
              },
            },
          ],
        },
      ]) {
        assertEquals(
          await verifyPortableObjectProof(
            await signPortableJsonLd({ ...actor, ...extra }),
            options,
          ),
          { verified: false, reason: { type: "invalidGateways" } },
          JSON.stringify(extra),
        );
      }
      assert(
        (
          await verifyPortableObjectProof(
            await signPortableJsonLd({
              ...actor,
              gateways: ["https://bad.example/path"],
              [property]: { "@list": [{ "@id": "https://canonical.example" }] },
            }),
            options,
          )
        ).verified,
      );
      assertEquals(
        await verifyPortableObjectProof(
          await signPortableJsonLd(actor, {
            proofOptions: { cryptosuite: "eddsa-rdfc-2022" },
          }),
          options,
        ),
        { verified: false, reason: { type: "invalidGateways" } },
      );
    },
  );

  await t.step("checks gateways only for FEP-2277 actors", async () => {
    // Without an outbox, a Person is not an actor by FEP-2277:
    const result = await verifyPortableObjectProof(
      await signPortableJsonLd({
        "@context": portableContext,
        id: `ap://did:key:${portableDidMethod}/actor`,
        type: "Person",
        inbox: `ap://did:key:${portableDidMethod}/actor/inbox`,
      }),
      options,
    );
    assert(result.verified);
    // Portable objects do not need gateways:
    assert(
      (
        await verifyPortableObjectProof(
          await signPortableJsonLd(unsignedObject),
          options,
        )
      ).verified,
    );
  });

  await t.step(
    "checks gateways after the proof shape and before the keys",
    async () => {
      const id = `ap://did:key:${portableDidMethod}/actor`;
      const document = {
        "@context": portableActorContext,
        id,
        type: "Person",
        inbox: `${id}/inbox`,
        outbox: `${id}/outbox`,
      };
      assertEquals(await verifyPortableObjectProof(document, options), {
        verified: false,
        reason: { type: "missingProof" },
      });
      const keyIds: string[] = [];
      const keyCache: KeyCache = {
        get(keyId) {
          keyIds.push(keyId.href);
          return Promise.resolve(undefined);
        },
        set(keyId) {
          keyIds.push(keyId.href);
          return Promise.resolve();
        },
      };
      const signed = await signPortableJsonLd(document);
      const tampered = { ...signed, name: "Tampered" };
      assertEquals(
        await verifyPortableObjectProof(tampered, { ...options, keyCache }),
        { verified: false, reason: { type: "invalidGateways" } },
      );
      assertEquals(keyIds, []);
      // The same actor with gateways resolves its key:
      const withGateways = await signPortableJsonLd({
        ...document,
        gateways: ["https://gateway.example"],
      });
      assert(
        (
          await verifyPortableObjectProof(withGateways, {
            ...options,
            keyCache,
          })
        ).verified,
      );
      assert(keyIds.length > 0);
    },
  );

  await t.step("uses the normative FEP-2277 precedence order", async () => {
    for (const document of [
      {
        "@context": portableContext,
        id: `ap://did:key:${portableDidMethod}/actor`,
        type: "Collection",
        inbox: "https://gateway.example/users/alice/inbox",
        outbox: "https://gateway.example/users/alice/outbox",
        totalItems: 0,
      },
      {
        "@context": portableContext,
        id: `ap://did:key:${portableDidMethod}/activities/1`,
        type: "Collection",
        actor: `ap://did:key:${portableDidMethod}/actor`,
        totalItems: 0,
      },
    ]) {
      assertEquals(await verifyPortableObjectProof(document, options), {
        verified: false,
        reason: { type: "missingProof" },
      });
    }
  });

  await t.step(
    "accepts portable URI spelling and location-hint variants",
    async () => {
      const variants = [
        `ap+ef61://did%3Akey%3A${portableDidMethod}/objects/1`,
        `AP://did:key:${portableDidMethod}/objects/1`,
        `ap://did:key:${portableDidMethod}/objects/1?%40gateway=${encodeURIComponent(
          "https://gateway.example",
        )}`,
        `ap://did:key:${portableDidMethod}/objects/1#content`,
      ];
      for (const id of variants) {
        const result = await verifyPortableObjectProof(
          await signPortableJsonLd({ ...unsignedObject, id }),
          options,
        );
        assert(result.verified, id);
      }
    },
  );

  await t.step(
    "supports matching DID methods resolved by a caller",
    async () => {
      const verificationMethod = new URL("did:web:example.com#key");
      const document = {
        ...unsignedObject,
        id: "ap://did:web:example.com/objects/1",
      };
      let fetches = 0;
      const result = await verifyPortableObjectProof(
        await signPortableJsonLd(document, { verificationMethod }),
        {
          contextLoader: mockDocumentLoader,
          documentLoader: async (url) => {
            fetches++;
            assertEquals(url, verificationMethod.href);
            return {
              contextUrl: null,
              documentUrl: url,
              document: {
                "@context": "https://w3id.org/security/multikey/v1",
                id: verificationMethod.href,
                type: "Multikey",
                controller: "did:web:example.com",
                publicKeyMultibase: await exportMultibaseKey(
                  ed25519PublicKey.publicKey,
                ),
              },
            };
          },
        },
      );
      assert(result.verified);
      assertEquals(fetches, 1);
    },
  );

  await t.step("caches keys owned by their own DID", async () => {
    // The key names the DID its own id is a fragment of, so ownership holds
    // without dereferencing anything and the key is as cacheable as any
    // other.  See `FetchKeyOptions.keyIdBoundByCaller`.
    const verificationMethod = new URL("did:web:example.com#key");
    const document = {
      ...unsignedObject,
      id: "ap://did:web:example.com/objects/1",
    };
    const cached: string[] = [];
    const result = await verifyPortableObjectProof(
      await signPortableJsonLd(document, { verificationMethod }),
      {
        contextLoader: mockDocumentLoader,
        keyCache: {
          get: () => Promise.resolve(undefined),
          set: (keyId) => {
            cached.push(keyId.href);
            return Promise.resolve();
          },
        },
        documentLoader: async (url) => ({
          contextUrl: null,
          documentUrl: url,
          document: {
            "@context": "https://w3id.org/security/multikey/v1",
            id: verificationMethod.href,
            type: "Multikey",
            controller: "did:web:example.com",
            publicKeyMultibase: await exportMultibaseKey(
              ed25519PublicKey.publicKey,
            ),
          },
        }),
      },
    );
    assert(result.verified);
    assertEquals(cached, [verificationMethod.href]);
  });

  await t.step(
    "rejects a portable key that names another controller",
    async () => {
      // The exemption corroborates the `controller` claim against the key id
      // rather than believing it, so a key handing itself to some other DID
      // falls back to the ordinary check and fails it.
      const verificationMethod = new URL("did:web:example.com#key");
      const document = {
        ...unsignedObject,
        id: "ap://did:web:example.com/objects/1",
      };
      const result = await verifyPortableObjectProof(
        await signPortableJsonLd(document, { verificationMethod }),
        {
          contextLoader: mockDocumentLoader,
          documentLoader: async (url) => ({
            contextUrl: null,
            documentUrl: url,
            document: {
              "@context": "https://w3id.org/security/multikey/v1",
              id: verificationMethod.href,
              type: "Multikey",
              controller: "did:web:attacker.example",
              publicKeyMultibase: await exportMultibaseKey(
                ed25519PublicKey.publicKey,
              ),
            },
          }),
        },
      );
      assertEquals(result.verified, false);
    },
  );

  await t.step("reports a missing proof on portable objects", async () => {
    assertEquals(await verifyPortableObjectProof(unsignedObject, options), {
      verified: false,
      reason: { type: "missingProof" },
    });
  });

  await t.step("treats compatible identifiers as portable IDs", async () => {
    // As tootik does, a portable actor identified by its compatible
    // identifier on a gateway:
    const compatibleActorId = `https://gateway.example/.well-known/apgateway/did:key:${portableDidMethod}/actor`;
    const actor = {
      "@context": portableActorContext,
      id: compatibleActorId,
      type: "Person",
      inbox: `${compatibleActorId}/inbox`,
      outbox: `${compatibleActorId}/outbox`,
      gateways: ["https://gateway.example"],
    };
    const signed = await signPortableJsonLd(actor);
    const result = await verifyPortableObjectProof(signed, options);
    assert(result.verified);
    assertEquals(result.keys[0].id, portableKeyId);
    // The proof is verified over the document as is, not a rewritten one:
    assertEquals(signed.id, compatibleActorId);
    assertEquals(await verifyPortableObjectProof(actor, options), {
      verified: false,
      reason: { type: "missingProof" },
    });
    // A compatible identifier naming another DID:
    const otherDid = "did:key:z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK";
    const otherId = `https://gateway.example/.well-known/apgateway/${otherDid}/activities/1`;
    assertEquals(
      await verifyPortableObjectProof(
        await signPortableJsonLd({
          "@context": portableContext,
          id: otherId,
          type: "Create",
          actor: compatibleActorId,
          object: "https://social.example/objects/1",
        }),
        options,
      ),
      {
        verified: false,
        reason: {
          type: "verificationMethodMismatch",
          proofIndex: 0,
          objectId: new URL(otherId),
          verificationMethod: portableKeyId,
        },
      },
    );
    // A malformed compatible identifier is not trusted by its web origin:
    await assertRejects(
      () =>
        verifyPortableObjectProof(
          {
            ...actor,
            id: `https://user@gateway.example/.well-known/apgateway/did:key:${portableDidMethod}/actor`,
          },
          options,
        ),
      TypeError,
    );
  });

  await t.step("keeps non-portable documents outside the policy", async () => {
    for (const document of [
      { ...unsignedObject, id: "https://social.example/objects/1" },
      {
        ...unsignedObject,
        // Other gateway routes are not compatible identifiers:
        id: "https://gateway.example/.well-known/apgateway/hl:zQmdfTbBqBPQ",
      },
      {
        "@context": portableContext,
        type: "Note",
        content: "Object without an ID",
      },
    ]) {
      assertEquals(await verifyPortableObjectProof(document, options), {
        verified: false,
        reason: { type: "notPortableObject" },
      });
    }
  });

  await t.step("short-circuits clearly non-portable raw IDs", async () => {
    let contextLoads = 0;
    const result = await verifyPortableObjectProof(
      {
        "@context": "https://attacker.example/context",
        "@id": "https://social.example/objects/1",
      },
      {
        ...options,
        contextLoader() {
          contextLoads++;
          throw new TypeError("unexpected context load");
        },
      },
    );
    assertEquals(result, {
      verified: false,
      reason: { type: "notPortableObject" },
    });
    assertEquals(contextLoads, 0);
  });

  await t.step("distinguishes unsecured and signed collections", async () => {
    const collection = {
      "@context": portableContext,
      id: `ap://did:key:${portableDidMethod}/collections/1`,
      type: "Note",
      totalItems: 0,
    };
    assertEquals(await verifyPortableObjectProof(collection, options), {
      verified: false,
      reason: { type: "unsecuredCollection" },
    });
    const result = await verifyPortableObjectProof(
      await signPortableJsonLd(collection),
      options,
    );
    assert(result.verified);
  });

  await t.step(
    "classifies unsupported core types without using type",
    async () => {
      const cases = [
        {
          document: { ...unsignedObject, href: "https://example.com/" },
          objectType: "link",
        },
        {
          document: {
            ...unsignedObject,
            "https://w3id.org/security#publicKeyMultibase":
              "z6MkrJVnaZkeFzdQyMZu1cgjg7k1pZZ6pvBQ7XJPt4swbTQ2",
          },
          objectType: "verificationMethod",
        },
        {
          document: {
            ...unsignedObject,
            "https://w3id.org/security#publicKeyPem": "not-a-real-key",
          },
          objectType: "publicKey",
        },
      ] as const;
      for (const { document, objectType } of cases) {
        assertEquals(await verifyPortableObjectProof(document, options), {
          verified: false,
          reason: { type: "unsupportedObjectType", objectType },
        });
      }
    },
  );

  await t.step(
    "rejects non-DID verification methods before fetching",
    async () => {
      let fetched = false;
      const verificationMethod = new URL(
        "https://attacker.example/keys/ed25519",
      );
      const result = await verifyPortableObjectProof(
        await signPortableJsonLd(unsignedObject, { verificationMethod }),
        {
          contextLoader: mockDocumentLoader,
          documentLoader() {
            fetched = true;
            throw new TypeError("unexpected fetch");
          },
        },
      );
      assertFalse(result.verified);
      assertEquals(result.reason, {
        type: "unsupportedVerificationMethod",
        proofIndex: 0,
        verificationMethod,
      });
      assertFalse(fetched);
    },
  );

  await t.step("rejects malformed DID verification methods", async () => {
    const verificationMethod = new URL("did:invalid");
    const result = await verifyPortableObjectProof(
      await signPortableJsonLd(unsignedObject, { verificationMethod }),
      options,
    );
    assertFalse(result.verified);
    assertEquals(result.reason, {
      type: "unsupportedVerificationMethod",
      proofIndex: 0,
      verificationMethod,
    });
  });

  await t.step("rejects a proof from another DID before fetching", async () => {
    let fetched = false;
    const verificationMethod = new URL("did:key:z6MkMallory#z6MkMallory");
    const result = await verifyPortableObjectProof(
      await signPortableJsonLd(unsignedObject, { verificationMethod }),
      {
        contextLoader: mockDocumentLoader,
        documentLoader() {
          fetched = true;
          throw new TypeError("unexpected fetch");
        },
      },
    );
    assertFalse(result.verified);
    assertEquals(result.reason, {
      type: "verificationMethodMismatch",
      proofIndex: 0,
      objectId: parseIri(objectId),
      verificationMethod,
    });
    assertFalse(fetched);
  });

  await t.step(
    "rejects proofs with multiple verification methods",
    async () => {
      const signed = await signPortableJsonLd(unsignedObject);
      const proof = signed.proof as Record<string, unknown>;
      for (const additionalVerificationMethod of [
        "did:key:z6MkMallory#z6MkMallory",
        "https://attacker.example/key",
      ]) {
        assertEquals(
          await verifyPortableObjectProof(
            {
              ...signed,
              proof: {
                ...proof,
                verificationMethod: [
                  portableKeyId.href,
                  additionalVerificationMethod,
                ],
              },
            },
            options,
          ),
          {
            verified: false,
            reason: { type: "invalidProof", proofIndex: 0 },
          },
        );
      }
    },
  );

  await t.step(
    "rejects multiple values in functional proof fields",
    async () => {
      const signed = await signPortableJsonLd(unsignedObject);
      const proof = signed.proof as Record<string, unknown>;
      const cases: readonly (readonly [string, unknown])[] = [
        ["cryptosuite", "eddsa-jcs-2022"],
        ["proofPurpose", "authentication"],
        ["proofValue", proof.proofValue],
        ["created", "2024-01-01T00:00:00Z"],
      ];
      for (const [field, additionalValue] of cases) {
        const originalValue = proof[field];
        assert(originalValue != null);
        assertEquals(
          await verifyPortableObjectProof(
            {
              ...signed,
              proof: {
                ...proof,
                [field]: [originalValue, additionalValue],
              },
            },
            options,
          ),
          {
            verified: false,
            reason: { type: "invalidProof", proofIndex: 0 },
          },
        );
      }
    },
  );

  await t.step("requires exactly the DataIntegrityProof type", async () => {
    const signed = await signPortableJsonLd(unsignedObject);
    const proof = signed.proof as Record<string, unknown>;
    const missingType = { ...proof };
    delete missingType.type;
    for (const invalidProof of [
      missingType,
      { ...proof, type: "Object" },
      { ...proof, type: ["DataIntegrityProof", "Object"] },
    ]) {
      assertEquals(
        await verifyPortableObjectProof(
          {
            ...signed,
            proof: invalidProof,
          },
          options,
        ),
        {
          verified: false,
          reason: { type: "invalidProof", proofIndex: 0 },
        },
      );
    }
  });

  await t.step("reports cryptographic failures separately", async () => {
    const signed = await signPortableJsonLd(unsignedObject);
    const tampered = { ...signed, content: "Tampered" };
    assertEquals(await verifyPortableObjectProof(tampered, options), {
      verified: false,
      reason: { type: "invalidProof", proofIndex: 0 },
    });
  });

  await t.step("reports malformed proof structures as invalid", async () => {
    for (const proof of [
      { type: "DataIntegrityProof" },
      {
        type: "DataIntegrityProof",
        cryptosuite: "eddsa-jcs-2022",
        verificationMethod: portableKeyId.href,
        proofPurpose: "assertionMethod",
        proofValue: "zInvalid",
        created: "not-an-instant",
      },
    ]) {
      assertEquals(
        await verifyPortableObjectProof(
          {
            ...unsignedObject,
            proof,
          },
          options,
        ),
        {
          verified: false,
          reason: { type: "invalidProof", proofIndex: 0 },
        },
      );
    }
  });

  await t.step("accepts multiple valid proofs in input order", async () => {
    const signed = await signPortableJsonLd(unsignedObject);
    const proof = signed.proof as Record<string, unknown>;
    const result = await verifyPortableObjectProof(
      {
        ...signed,
        proof: [proof, structuredClone(proof)],
      },
      options,
    );
    assert(result.verified);
    assertEquals(result.keys.length, 2);
    assertEquals(
      result.keys.map((key) => key.id),
      [portableKeyId, portableKeyId],
    );
  });

  await t.step("rejects a tampered duplicate proof", async () => {
    const signed = await signPortableJsonLd(unsignedObject);
    const proof = signed.proof as Record<string, unknown>;
    const result = await verifyPortableObjectProof(
      {
        ...signed,
        proof: [
          proof,
          {
            ...structuredClone(proof),
            expires: "3000-01-01T00:00:00Z",
          },
        ],
      },
      options,
    );
    assertFalse(result.verified);
  });

  await t.step("matches proofs across aliased properties", async () => {
    const document = {
      ...unsignedObject,
      "@context": [
        ...portableContext,
        {
          firstProof: "https://w3id.org/security#proof",
          secondProof: "https://w3id.org/security#proof",
        },
      ],
    };
    const firstSigned = await signPortableJsonLd(document, {
      proofOptions: { domain: "first.example" },
    });
    const secondSigned = await signPortableJsonLd(document, {
      proofOptions: { domain: "second.example" },
    });
    const result = await verifyPortableObjectProof(
      {
        ...document,
        secondProof: secondSigned.proof,
        firstProof: firstSigned.proof,
      },
      options,
    );
    assert(result.verified);
    assertEquals(result.keys.length, 2);
  });

  await t.step(
    "canonicalizes the document only once for multiple proofs",
    async () => {
      async function countContentReads(proofCount: number): Promise<number> {
        const signed = await signPortableJsonLd(unsignedObject);
        const proof = signed.proof as Record<string, unknown>;
        const document = {
          ...signed,
          proof: Array.from({ length: proofCount }, () =>
            structuredClone(proof),
          ),
        };
        let contentReads = 0;
        Object.defineProperty(document, "content", {
          configurable: true,
          enumerable: true,
          get() {
            contentReads++;
            return unsignedObject.content;
          },
        });
        const result = await verifyPortableObjectProof(document, options);
        assert(result.verified);
        assertEquals(result.keys.length, proofCount);
        return contentReads;
      }

      assertEquals(await countContentReads(3), await countContentReads(1));
    },
  );

  await t.step("requires every proof to verify", async () => {
    const signed = await signPortableJsonLd(unsignedObject);
    const proof = signed.proof as Record<string, unknown>;
    const result = await verifyPortableObjectProof(
      {
        ...signed,
        proof: [proof, { ...proof, proofValue: "zInvalid" }],
      },
      options,
    );
    assertEquals(result, {
      verified: false,
      reason: { type: "invalidProof", proofIndex: 1 },
    });
  });

  await t.step("checks every proof policy before resolving keys", async () => {
    const didWebId = "ap://did:web:example.com/objects/1";
    const didWebMethod = new URL("did:web:example.com#key");
    const didWebSigned = await signPortableJsonLd(
      { ...unsignedObject, id: didWebId },
      { verificationMethod: didWebMethod },
    );
    const httpMethod = new URL("https://attacker.example/key");
    const httpSigned = await signPortableJsonLd(
      { ...unsignedObject, id: didWebId },
      { verificationMethod: httpMethod },
    );
    let fetched = false;
    const result = await verifyPortableObjectProof(
      {
        ...didWebSigned,
        proof: [didWebSigned.proof, httpSigned.proof],
      },
      {
        contextLoader: mockDocumentLoader,
        documentLoader() {
          fetched = true;
          throw new TypeError("unexpected fetch");
        },
      },
    );
    assertFalse(result.verified);
    assertEquals(result.reason, {
      type: "unsupportedVerificationMethod",
      proofIndex: 1,
      verificationMethod: httpMethod,
    });
    assertFalse(fetched);
  });

  await t.step("accepts the expanded proof property", async () => {
    const signed = await signPortableJsonLd(unsignedObject);
    const { proof, ...document } = signed;
    const parsedProof = await DataIntegrityProof.fromJsonLd(proof, {
      contextLoader: mockDocumentLoader,
      documentLoader: mockDocumentLoader,
    });
    const expandedProof = await parsedProof.toJsonLd({
      format: "expand",
      contextLoader: mockDocumentLoader,
    });
    const result = await verifyPortableObjectProof(
      {
        ...document,
        "https://w3id.org/security#proof": expandedProof,
      },
      options,
    );
    assert(result.verified);
  });

  await t.step(
    "classifies JSON-LD aliases by their expanded properties",
    async () => {
      const aliasedActivity = {
        "@context": [
          ...portableContext,
          { performedBy: "https://www.w3.org/ns/activitystreams#actor" },
        ],
        id: `ap://did:key:${portableDidMethod}/activities/aliased`,
        type: "UnknownActivity",
        performedBy: `ap://did:key:${portableDidMethod}/actor`,
      };
      const result = await verifyPortableObjectProof(
        await signPortableJsonLd(aliasedActivity),
        options,
      );
      assert(result.verified);
    },
  );

  await t.step(
    "does not claim to verify embedded portable objects",
    async () => {
      const outer = {
        "@context": portableContext,
        id: `ap://did:key:${portableDidMethod}/activities/outer`,
        type: "Create",
        actor: `ap://did:key:${portableDidMethod}/actor`,
        object: {
          id: `ap://did:key:${portableDidMethod}/objects/embedded`,
          type: "Note",
          content: "Unsigned embedded object",
        },
      };
      const result = await verifyPortableObjectProof(
        await signPortableJsonLd(outer),
        options,
      );
      assert(result.verified);
    },
  );

  await t.step("rejects malformed roots and portable IDs", async () => {
    await assertRejects(
      () => verifyPortableObjectProof([], options),
      TypeError,
      "single JSON-LD object",
    );
    await assertRejects(
      () =>
        verifyPortableObjectProof(
          {
            ...unsignedObject,
            id: `ap://did:key:${portableDidMethod}`,
          },
          options,
        ),
      TypeError,
    );
    await assertRejects(
      () =>
        verifyPortableObjectProof(
          {
            ...unsignedObject,
            id: "ap://did%ZZkey/objects/1",
          },
          options,
        ),
      TypeError,
    );
  });

  await t.step(
    "emits metrics only for attempted proof verification",
    async () => {
      const [meterProvider, recorder] = createTestMeterProvider();
      const signed = await signPortableJsonLd(unsignedObject);
      const proof = signed.proof as Record<string, unknown>;
      const verified = await verifyPortableObjectProof(
        {
          ...signed,
          proof: [proof, structuredClone(proof)],
        },
        { ...options, meterProvider },
      );
      assert(verified.verified);
      assertEquals(
        recorder.getMeasurements("activitypub.signature.verification.duration")
          .length,
        2,
      );

      const [rejectedMeterProvider, rejectedRecorder] =
        createTestMeterProvider();
      await verifyPortableObjectProof(unsignedObject, {
        ...options,
        meterProvider: rejectedMeterProvider,
      });
      assertEquals(
        rejectedRecorder.getMeasurements(
          "activitypub.signature.verification.duration",
        ).length,
        0,
      );
    },
  );
});

test("signJsonLd() does not invalidate an existing proof", async () => {
  const options = {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  };
  const note = new Note({
    id: new URL("https://example.com/notes/1"),
    attribution: new URL("https://example.com/users/alice"),
    content: "Hello",
  });
  const proof = await createProof(
    note,
    ed25519PrivateKey,
    ed25519PublicKey.id!,
    options,
  );
  const jsonLd = (await note.toJsonLd({
    format: "compact",
    contextLoader: mockDocumentLoader,
  })) as Record<string, unknown>;
  const withProof: Record<string, unknown> = {
    ...jsonLd,
    proof: await proof.toJsonLd({
      format: "compact",
      contextLoader: mockDocumentLoader,
      context: jsonLd["@context"] as (string | Record<string, string>)[],
    }),
  };
  const signed = (await signJsonLd(
    withProof,
    rsaPrivateKey2,
    rsaPublicKey2.id!,
    options,
  )) as Record<string, unknown>;
  assertEquals(signed["@context"], withProof["@context"]);
  assertEquals(
    await verifyProof(detachSignature(signed), proof, options),
    ed25519Multikey,
  );
  assertEquals(await verifySignature(signed, options), rsaPublicKey2);
});

test("verifyObject()", async () => {
  const options: VerifyObjectOptions = {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  };
  const create = await verifyObject(
    Create,
    {
      "@context": [
        "https://www.w3.org/ns/activitystreams",
        "https://w3id.org/security/data-integrity/v1",
      ],
      id: "https://server.example/activities/1",
      type: "Create",
      actor: "https://server.example/users/alice",
      object: {
        id: "https://server.example/objects/1",
        type: "Note",
        attributedTo: "https://server.example/users/alice",
        content: "Hello world",
        location: {
          type: "Place",
          longitude: -71.184902,
          latitude: 25.273962,
        },
      },
      proof: [
        {
          type: "DataIntegrityProof",
          cryptosuite: "eddsa-jcs-2022",
          verificationMethod: "https://server.example/users/alice#ed25519-key",
          proofPurpose: "assertionMethod",
          proofValue:
            // cSpell: disable
            "zLaewdp4H9kqtwyrLatK4cjY5oRHwVcw4gibPSUDYDMhi4M49v8pcYk3ZB6D69dNpAPbUmY8ocuJ3m9KhKJEEg7z",
          // cSpell: enable
          created: "2023-02-24T23:36:38Z",
        },
        {
          created: "2023-02-24T23:36:38Z",
          cryptosuite: "eddsa-jcs-2022",
          proofPurpose: "assertionMethod",
          proofValue:
            // cSpell: disable
            "zVrcY69MxozB9V9hmMmsjoB4YLCXvn6ienKr6jsP2rztSEr1WhMJymPqujKofkrV3C7A2C9iKYnRNSvtPgDQBCw2",
          // cSpell: enable
          type: "DataIntegrityProof",
          verificationMethod: "https://example.com/person2#key4",
        },
      ],
    },
    options,
  );
  assertInstanceOf(create, Create);
  assertEquals(create.actorId, new URL("https://server.example/users/alice"));
  const note = await create.getObject(options);
  assertInstanceOf(note, Note);
  assertEquals(note.content, "Hello world");
});

test("verifyObjectDetailed() retains the authenticated JSON and context responses", async () => {
  const document = {
    "@context": portableContext,
    id: `ap://did:key:${portableDidMethod}/objects/1`,
    type: "Note",
    attributedTo: `ap://did:key:${portableDidMethod}/actor`,
    content: "Authenticated content",
    "https://example.org/label": "Verified extension",
  };
  const signed = await signPortableJsonLd(document, {
    proofOptions: { domain: "example.org", expires: "3000-01-01T00:00:00Z" },
  });
  const result = await verifyObjectDetailed(Note, signed, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });
  assert(result.status === "verified" && result.authenticatedDocument != null);
  const authenticated = result.authenticatedDocument;
  assertEquals(authenticated.document, document);
  assertEquals(
    authenticated.proofs.map(({ document }) => document),
    [signed.proof],
  );
  assertEquals(result.object.content, document.content);
  assertEquals(await result.object.toJsonLd(), {
    ...signed,
    id: formatIri(parseIri(document.id)),
    attributedTo: formatIri(parseIri(document.attributedTo)),
  });
  const proofs = await Array.fromAsync(result.object.getProofs());
  assertEquals(await Promise.all(proofs.map((proof) => proof.toJsonLd())), [
    signed.proof,
  ]);

  const contextLoader = authenticatedContextLoader(authenticated.contexts);
  assertEquals(
    (await Note.fromJsonLd(authenticated.document, { contextLoader })).content,
    document.content,
  );
  await assertRejects(
    () => contextLoader("https://example.org/uncaptured-context"),
    TypeError,
  );

  const binding: PortableDocumentBinding = { baseUrl: parseIri(document.id) };
  const portableOptions = {
    [portableDocumentBinding]: binding,
    contextLoader: mockDocumentLoader,
  };
  const portableVerification = await verifyPortableObjectProofWithRoot(
    signed,
    portableOptions,
  );
  assert(portableVerification.result.verified);
  assertEquals(binding.document, {
    ...document,
    "https://w3id.org/security#proof": [{ "@graph": [signed.proof] }],
  });
  const portable = await Note.fromJsonLd(binding.document, {
    contextLoader: mockDocumentLoader,
  });
  assertEquals((await Array.fromAsync(portable.getProofs())).length, 1);
});

test("verifyObject() accepts did:key proofs for matching portable attribution origin", async () => {
  const did = await exportDidKey(ed25519PublicKey.publicKey);
  const keyId = new URL(`${did}#${did.substring("did:key:".length)}`);
  const note = new Note({
    id: parseIri(`ap://did:key:${did.substring("did:key:".length)}/objects/1`),
    attribution: parseIri(
      `ap://did:key:${did.substring("did:key:".length)}/actor`,
    ),
    content: "Portable note",
  });
  const signed = await signObject(note, ed25519PrivateKey, keyId, {
    contextLoader: mockDocumentLoader,
    context: [
      "https://www.w3.org/ns/activitystreams",
      "https://w3id.org/security/data-integrity/v1",
    ],
  });
  const jsonLd = await signed.toJsonLd({
    format: "compact",
    contextLoader: mockDocumentLoader,
    context: [
      "https://www.w3.org/ns/activitystreams",
      "https://w3id.org/security/data-integrity/v1",
    ],
  });

  const verified = await verifyObject(Note, jsonLd, {
    documentLoader() {
      throw new TypeError("did:key must not use the document loader");
    },
    contextLoader: mockDocumentLoader,
  });

  assertInstanceOf(verified, Note);
  assertEquals(verified.content, "Portable note");

  assert(
    typeof jsonLd === "object" && jsonLd != null && !Array.isArray(jsonLd),
  );
  const rawProof = (jsonLd as Record<string, unknown>).proof;
  assert(
    typeof rawProof === "object" &&
      rawProof != null &&
      !Array.isArray(rawProof),
  );
  assertEquals(
    await verifyObject(
      Note,
      {
        ...(jsonLd as Record<string, unknown>),
        proof: [
          rawProof,
          {
            ...structuredClone(rawProof),
            expires: "3000-01-01T00:00:00Z",
          },
        ],
      },
      {
        documentLoader() {
          throw new TypeError("did:key must not use the document loader");
        },
        contextLoader: mockDocumentLoader,
      },
    ),
    null,
  );

  async function verifyRemotelyReferencedProof(
    proofOptions: Record<string, unknown> = {},
    proofUrl = "https://proof.example/proofs/1",
  ): Promise<Note | null> {
    const remotelyReferencedJsonLd = {
      ...(jsonLd as Record<string, unknown>),
    };
    delete remotelyReferencedJsonLd.proof;
    remotelyReferencedJsonLd["https://w3id.org/security#proof"] = [
      { "@graph": [rawProof] },
      { "@graph": [{ "@id": proofUrl }] },
    ];
    let proofFetches = 0;
    const result = await verifyObject(Note, remotelyReferencedJsonLd, {
      documentLoader(url) {
        if (url !== formatIri(parseIri(proofUrl))) {
          throw new TypeError(`unexpected document URL: ${url}`);
        }
        proofFetches++;
        return Promise.resolve({
          contextUrl: null,
          document: {
            "@context": (jsonLd as Record<string, unknown>)["@context"],
            ...structuredClone(rawProof as Record<string, unknown>),
            ...proofOptions,
          },
          documentUrl: url,
        });
      },
      contextLoader: mockDocumentLoader,
    });
    assertEquals(proofFetches, 1);
    return result;
  }

  assertInstanceOf(await verifyRemotelyReferencedProof(), Note);
  assertInstanceOf(
    await verifyRemotelyReferencedProof(
      {},
      `ap://did:key:${did.substring("did:key:".length)}/proofs/1`,
    ),
    Note,
  );
  assertEquals(
    await verifyRemotelyReferencedProof({
      expires: "3000-01-01T00:00:00Z",
    }),
    null,
  );
});

test("verifyObject() hydrates pending proof references", async () => {
  const did = await exportDidKey(ed25519PublicKey.publicKey);
  const method = did.substring("did:key:".length);
  const keyId = new URL(`${did}#${method}`);
  const proofUrl = `ap://did:key:${method}/proofs/1`;
  const signed = await signPortableJsonLd(
    {
      "@context": portableContext,
      id: `ap://did:key:${method}/objects/1`,
      type: "Note",
      attributedTo: `ap://did:key:${method}/actor`,
      content: "Portable note with a referenced proof",
    },
    {
      verificationMethod: keyId,
      proofOptions: { id: proofUrl },
    },
  );
  const rawProof = signed.proof as Record<string, unknown>;
  const remotelyReferencedJsonLd = { ...signed };
  delete remotelyReferencedJsonLd.proof;
  remotelyReferencedJsonLd["https://w3id.org/security#proof"] = [
    { "@graph": [rawProof] },
    { "@graph": [{ "@id": proofUrl }] },
  ];

  let proofFetches = 0;
  const verified = await verifyObject(Note, remotelyReferencedJsonLd, {
    documentLoader(url) {
      assertEquals(url, formatIri(parseIri(proofUrl)));
      proofFetches++;
      return Promise.resolve({
        contextUrl: null,
        document: structuredClone(rawProof),
        documentUrl: url,
      });
    },
    contextLoader: mockDocumentLoader,
  });

  assertEquals(proofFetches, 1);
  assertInstanceOf(verified, Note);
});

test("verifyObject() does not pass its proof verifier on to cached proofs", async () => {
  const did = await exportDidKey(ed25519PublicKey.publicKey);
  const method = did.substring("did:key:".length);
  const keyId = new URL(`${did}#${method}`);
  const proofUrl = `ap://did:key:${method}/proofs/1`;
  const signed = await signPortableJsonLd(
    {
      "@context": portableContext,
      id: `ap://did:key:${method}/objects/1`,
      type: "Note",
      attributedTo: `ap://did:key:${method}/actor`,
      content: "Portable note with a referenced proof",
    },
    {
      verificationMethod: keyId,
      proofOptions: { id: proofUrl },
    },
  );
  const rawProof = signed.proof as Record<string, unknown>;
  const referencedJsonLd = { ...signed };
  delete referencedJsonLd.proof;
  referencedJsonLd["https://w3id.org/security#proof"] = [
    { "@graph": [rawProof] },
    { "@graph": [{ "@id": proofUrl }] },
  ];

  // oxlint-disable-next-line eslint/require-await
  const rootVerifier = async () => ({ verified: false });
  for (const verifyPortableObject of [undefined, rootVerifier]) {
    let proofFetches = 0;
    const verified = await verifyObject(Note, referencedJsonLd, {
      documentLoader(url) {
        proofFetches++;
        return Promise.resolve({
          contextUrl: null,
          document: structuredClone(rawProof),
          documentUrl: url,
        });
      },
      contextLoader: mockDocumentLoader,
      ...(verifyPortableObject == null ? {} : { verifyPortableObject }),
    });
    assertInstanceOf(verified, Note);
    assertEquals(proofFetches, 1);
    // The fetched proof is cached in the returned object, and uses the
    // object's own default verifier, not the one that verifyObject() used to
    // fetch it, which accepts everything:
    const proofs = await Array.fromAsync(verified.getProofs());
    assertEquals(proofs.length, 2);
    assertEquals(proofFetches, 1);
    for (const proof of proofs) {
      assert(
        (proof as unknown as { _verifyPortableObject?: unknown })
          ._verifyPortableObject === verifyPortableObject,
      );
    }
  }
});

test("verifyObject() hydrates portable proof references with gateway hints", async () => {
  const did = await exportDidKey(ed25519PublicKey.publicKey);
  const method = did.substring("did:key:".length);
  const keyId = new URL(`${did}#${method}`);
  const proofId = `ap://did:key:${method}/proofs/1`;
  const proofReference = `${proofId}?@gateway=https%3A%2F%2Fgateway.example`;
  const signed = await signPortableJsonLd(
    {
      "@context": portableContext,
      id: `ap://did:key:${method}/objects/1`,
      type: "Note",
      attributedTo: `ap://did:key:${method}/actor`,
      content: "Portable note with a hinted proof reference",
    },
    {
      verificationMethod: keyId,
      proofOptions: { id: proofId },
    },
  );
  const rawProof = signed.proof as Record<string, unknown>;
  const referencedJsonLd = { ...signed };
  delete referencedJsonLd.proof;
  referencedJsonLd["https://w3id.org/security#proof"] = [
    { "@graph": [rawProof] },
    { "@graph": [{ "@id": proofReference }] },
  ];

  const fetched: string[] = [];
  const verified = await verifyObject(Note, referencedJsonLd, {
    documentLoader(url) {
      fetched.push(url);
      return Promise.resolve({
        contextUrl: null,
        document: structuredClone(rawProof),
        documentUrl: url,
      });
    },
    contextLoader: mockDocumentLoader,
  });

  assertEquals(fetched, [formatIri(parseIri(proofReference))]);
  assertInstanceOf(verified, Note);
});

test("verifyObject() rejects portable proof references it cannot dereference", async () => {
  const did = await exportDidKey(ed25519PublicKey.publicKey);
  const method = did.substring("did:key:".length);
  const keyId = new URL(`${did}#${method}`);
  const proofUrl = `ap://did:key:${method}/proofs/2`;
  const signed = await signPortableJsonLd(
    {
      "@context": portableContext,
      id: `ap://did:key:${method}/objects/1`,
      type: "Note",
      attributedTo: `ap://did:key:${method}/actor`,
      content: "Portable note with an extra referenced proof",
    },
    { verificationMethod: keyId },
  );
  const rawProof = signed.proof as Record<string, unknown>;
  const withProofs = (proofs: unknown[]) => {
    const referencedJsonLd: Record<string, unknown> = { ...signed };
    delete referencedJsonLd.proof;
    referencedJsonLd["https://w3id.org/security#proof"] = proofs;
    return referencedJsonLd;
  };
  const embedded = { "@graph": [rawProof] };
  const referenced = { "@graph": [{ "@id": proofUrl }] };

  for (const [id, referencedJsonLd] of [
    [`ap://did:key:${method}/proofs/3`, withProofs([embedded, referenced])],
    [
      `ap://did:key:z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK/proofs/2`,
      withProofs([embedded, referenced]),
    ],
    // The rejected reference comes before an identical embedded proof:
    [`ap://did:key:${method}/proofs/3`, withProofs([referenced, embedded])],
  ] as const) {
    const verified = await verifyObject(Note, referencedJsonLd, {
      documentLoader(url) {
        return Promise.resolve({
          contextUrl: null,
          document: { ...rawProof, id },
          documentUrl: url,
        });
      },
      contextLoader: mockDocumentLoader,
    });
    assertEquals(verified, null);
  }
});

test("verifyObject() accepts multiple portable attributions from the same did:key origin", async () => {
  const did = await exportDidKey(ed25519PublicKey.publicKey);
  const method = did.substring("did:key:".length);
  const keyId = new URL(`${did}#${method}`);
  const create = new Create({
    id: parseIri(`ap://did:key:${method}/activities/1`),
    actor: parseIri(`ap://did:key:${method}/actor`),
    attribution: parseIri(`ap://did:key:${method}/profile`),
    object: new Note({
      id: parseIri(`ap://did:key:${method}/objects/1`),
      content: "Portable note",
    }),
  });
  const signed = await signObject(create, ed25519PrivateKey, keyId, {
    contextLoader: mockDocumentLoader,
    context: [
      "https://www.w3.org/ns/activitystreams",
      "https://w3id.org/security/data-integrity/v1",
    ],
  });
  const jsonLd = await signed.toJsonLd({
    format: "compact",
    contextLoader: mockDocumentLoader,
    context: [
      "https://www.w3.org/ns/activitystreams",
      "https://w3id.org/security/data-integrity/v1",
    ],
  });

  const verified = await verifyObject(Create, jsonLd, {
    documentLoader() {
      throw new TypeError("did:key must not use the document loader");
    },
    contextLoader: mockDocumentLoader,
  });

  assertInstanceOf(verified, Create);
  assertEquals(verified.actorId, parseIri(`ap://did:key:${method}/actor`));
  assertEquals(
    verified.attributionId,
    parseIri(`ap://did:key:${method}/profile`),
  );
});

test("verifyObject() rejects HTTPS keys claiming a portable DID controller", async () => {
  const victimDid = "did:key:z6MkVictim";
  const keyId = new URL("https://attacker.example/keys/ed25519");
  const note = new Note({
    id: parseIri("ap://did:key:z6MkVictim/objects/1"),
    attribution: parseIri("ap://did:key:z6MkVictim/actor"),
    content: "Spoofed portable note",
  });
  const signed = await signObject(note, ed25519PrivateKey, keyId, {
    contextLoader: mockDocumentLoader,
    context: [
      "https://www.w3.org/ns/activitystreams",
      "https://w3id.org/security/data-integrity/v1",
    ],
  });
  const jsonLd = await signed.toJsonLd({
    format: "compact",
    contextLoader: mockDocumentLoader,
    context: [
      "https://www.w3.org/ns/activitystreams",
      "https://w3id.org/security/data-integrity/v1",
    ],
  });

  const verified = await verifyObject(Note, jsonLd, {
    documentLoader: async (url) => {
      if (url === keyId.href) {
        return {
          documentUrl: url,
          contextUrl: null,
          document: {
            "@context": "https://w3id.org/security/multikey/v1",
            id: keyId.href,
            type: "Multikey",
            controller: victimDid,
            publicKeyMultibase: await exportMultibaseKey(
              ed25519PublicKey.publicKey,
            ),
          },
        };
      }
      throw new TypeError(`Unexpected fetch: ${url}`);
    },
    contextLoader: mockDocumentLoader,
  });

  assertEquals(verified, null);
});

test("verifyObject() rejects HTTPS keys claiming an exact DID attribution", async () => {
  const victimDid = "did:key:z6MkVictim";
  const keyId = new URL("https://attacker.example/keys/ed25519");
  const note = new Note({
    id: parseIri("ap://did:key:z6MkVictim/objects/1"),
    attribution: new URL(victimDid),
    content: "Spoofed DID-attributed note",
  });
  const signed = await signObject(note, ed25519PrivateKey, keyId, {
    contextLoader: mockDocumentLoader,
    context: [
      "https://www.w3.org/ns/activitystreams",
      "https://w3id.org/security/data-integrity/v1",
    ],
  });
  const jsonLd = await signed.toJsonLd({
    format: "compact",
    contextLoader: mockDocumentLoader,
    context: [
      "https://www.w3.org/ns/activitystreams",
      "https://w3id.org/security/data-integrity/v1",
    ],
  });

  const verified = await verifyObject(Note, jsonLd, {
    documentLoader: async (url) => {
      if (url === keyId.href) {
        return {
          documentUrl: url,
          contextUrl: null,
          document: {
            "@context": "https://w3id.org/security/multikey/v1",
            id: keyId.href,
            type: "Multikey",
            controller: victimDid,
            publicKeyMultibase: await exportMultibaseKey(
              ed25519PublicKey.publicKey,
            ),
          },
        };
      }
      throw new TypeError(`Unexpected fetch: ${url}`);
    },
    contextLoader: mockDocumentLoader,
  });

  assertEquals(verified, null);
});

test("verifyObject() rejects did:key proofs from another portable attribution origin", async () => {
  const did = await exportDidKey(ed25519PublicKey.publicKey);
  const keyId = new URL(`${did}#${did.substring("did:key:".length)}`);
  const note = new Note({
    id: parseIri(`ap://did:key:${did.substring("did:key:".length)}/objects/1`),
    attribution: parseIri("ap://did:key:z6MkOther/actor"),
    content: "Portable note",
  });
  const signed = await signObject(note, ed25519PrivateKey, keyId, {
    contextLoader: mockDocumentLoader,
    context: [
      "https://www.w3.org/ns/activitystreams",
      "https://w3id.org/security/data-integrity/v1",
    ],
  });
  const jsonLd = await signed.toJsonLd({
    format: "compact",
    contextLoader: mockDocumentLoader,
    context: [
      "https://www.w3.org/ns/activitystreams",
      "https://w3id.org/security/data-integrity/v1",
    ],
  });

  assertEquals(
    await verifyObject(Note, jsonLd, {
      documentLoader() {
        throw new TypeError("did:key must not use the document loader");
      },
      contextLoader: mockDocumentLoader,
    }),
    null,
  );
});

async function signCompatibleNote(
  attribution: string,
  keyId: URL,
): Promise<unknown> {
  const context = [
    "https://www.w3.org/ns/activitystreams",
    "https://w3id.org/security/data-integrity/v1",
  ];
  const signed = await signObject(
    new Note({
      id: new URL(`${attribution}/notes/1`),
      attribution: new URL(attribution),
      content: "Note of a compatible-ID actor",
    }),
    ed25519PrivateKey,
    keyId,
    { contextLoader: mockDocumentLoader, context },
  );
  return await signed.toJsonLd({
    format: "compact",
    contextLoader: mockDocumentLoader,
    context,
  });
}

test("verifyObject() authenticates compatible-ID attributions by DID proofs", async () => {
  const did = await exportDidKey(ed25519PublicKey.publicKey);
  const keyId = new URL(`${did}#${did.substring("did:key:".length)}`);
  const options = {
    documentLoader() {
      throw new TypeError("did:key must not use the document loader");
    },
    contextLoader: mockDocumentLoader,
  };
  // Any gateway's compatible identifier of the DID's actor:
  for (const gateway of ["https://gw1.example", "https://gw2.example"]) {
    const attribution = `${gateway}/.well-known/apgateway/${did}/actor`;
    assertInstanceOf(
      await verifyObject(
        Note,
        await signCompatibleNote(attribution, keyId),
        options,
      ),
      Note,
    );
  }
  // Another DID's actor is not authenticated by this DID's proof:
  assertEquals(
    await verifyObject(
      Note,
      await signCompatibleNote(
        "https://gw1.example/.well-known/apgateway/did:key:z6MkOther/actor",
        keyId,
      ),
      options,
    ),
    null,
  );
});

test("verifyObject() does not trust compatible-ID actors by web origin", async () => {
  // An ordinary HTTPS key that names a compatible-ID actor as its controller,
  // whose unsigned document at the attacker's gateway lists the key back:
  const did = await exportDidKey(ed25519PublicKey.publicKey);
  const attribution = `https://evil.example/.well-known/apgateway/${did}/actor`;
  const keyId = new URL("https://evil.example/keys/1");
  const documents: Record<string, unknown> = {
    [keyId.href]: {
      "@context": "https://w3id.org/security/multikey/v1",
      id: keyId.href,
      type: "Multikey",
      controller: attribution,
      publicKeyMultibase: await exportMultibaseKey(ed25519PublicKey.publicKey),
    },
    [attribution]: {
      "@context": [
        "https://www.w3.org/ns/activitystreams",
        "https://w3id.org/security/multikey/v1",
      ],
      id: attribution,
      type: "Person",
      inbox: `${attribution}/inbox`,
      assertionMethod: keyId.href,
    },
  };
  const fetched: string[] = [];
  assertEquals(
    await verifyObject(Note, await signCompatibleNote(attribution, keyId), {
      documentLoader: (url) => {
        fetched.push(url);
        const document = documents[url];
        if (document == null) throw new TypeError(`Unexpected: ${url}`);
        return Promise.resolve({
          contextUrl: null,
          documentUrl: url,
          document,
        });
      },
      contextLoader: mockDocumentLoader,
    }),
    null,
  );
  // The actor document is not even asked for:
  assertEquals(fetched, [keyId.href]);
  // Nor is a malformed compatible identifier ever authenticated:
  assertEquals(
    await verifyObject(
      Note,
      await signCompatibleNote(
        `https://user@gw.example/.well-known/apgateway/${did}/actor`,
        new URL(`${did}#${did.substring("did:key:".length)}`),
      ),
      { contextLoader: mockDocumentLoader },
    ),
    null,
  );
});

test("raw property writes discard signed documents and can be signed again", async () => {
  const extension = "https://example.com/vocab#extension";
  const note = await withRawProperty(
    new Note({
      id: parseIri(`ap+ef61://${portableDid}/objects/raw-properties`),
      attribution: parseIri(`ap+ef61://${portableDid}/actor`),
      content: "A note with an extension",
    }),
    extension,
    [{ "@value": "original" }],
  );
  const options = {
    contextLoader: mockDocumentLoader,
    context: portableContext,
  };
  const signed = await signObject(
    note,
    ed25519PrivateKey,
    portableKeyId,
    options,
  );
  const secured = getRetainedSignedRepresentation(signed);
  assert(secured != null);
  const verification = {
    contextLoader: mockDocumentLoader,
    documentLoader() {
      throw new Error("did:key verification must not fetch documents");
    },
  };
  assertInstanceOf(await verifyObject(Note, secured, verification), Note);

  const changed = await withRawProperty(signed, extension, [
    { "@value": "changed" },
  ]);
  assertEquals(getRetainedSignedRepresentation(changed), undefined);
  assertEquals(getRetainedSignedRepresentation(signed), secured);
  assertEquals(await getRawPropertyValues(signed, extension), [
    { "@value": "original" },
  ]);
  const changedJson = await changed.toJsonLd({ format: "compact", ...options });
  assertEquals(await verifyObject(Note, changedJson, verification), null);

  const parent = new Create({ object: changed });
  const expandedParent = await parent.toJsonLd({ format: "expand" });
  assert(Array.isArray(expandedParent));
  const embedded = (expandedParent[0] as Record<string, unknown>)[
    "https://www.w3.org/ns/activitystreams#object"
  ] as Record<string, unknown>[];
  assertEquals(embedded[0][extension], [{ "@value": "changed" }]);

  const resigned = await signObject(
    changed.clone({ proofs: [] }),
    ed25519PrivateKey,
    portableKeyId,
    options,
  );
  const resignedDocument = getRetainedSignedRepresentation(resigned);
  assert(resignedDocument != null);
  const verified = await verifyObject(Note, resignedDocument, verification);
  assertInstanceOf(verified, Note);
  assertEquals(await getRawPropertyValues(verified, extension), [
    { "@value": "changed" },
  ]);

  // An unchanged signed child keeps its exact secured representation.
  const preserved = await new Create({ object: signed }).toJsonLd();
  assert(
    preserved != null && typeof preserved === "object" && "object" in preserved,
  );
  assertEquals(preserved.object, secured);
});

test("signObject() preserves FEP-22cd contexts through proof verification", async () => {
  const did = await exportDidKey(ed25519PublicKey.publicKey);
  const keyId = new URL(`${did}#${did.substring("did:key:".length)}`);
  const id = parseIri(`ap://${did}/objects/translation`);
  const note = new Note({
    id,
    attribution: parseIri(`ap://${did}/actor`),
    content: "A translated note",
    translations: [
      new Translation({
        language: new Intl.Locale("ko"),
        translator: new URL("https://example.com/translator"),
        original: id,
      }),
    ],
  });
  const signed = await signObject(note, ed25519PrivateKey, keyId);
  const json = await signed.toJsonLd({ format: "compact" });
  assert(
    typeof json === "object" &&
      json != null &&
      "@context" in json &&
      "proof" in json,
  );
  assertEquals(
    (json.proof as Record<string, unknown>)["@context"],
    json["@context"],
  );
  const verified = await verifyObject(Note, json, {
    documentLoader() {
      throw new Error("No document fetch expected");
    },
  });
  assertInstanceOf(verified, Note);
  assertEquals(verified.translations[0].language?.baseName, "ko");
});

async function signLicensedNote(
  license: Record<string, unknown>,
  context: unknown[] = [],
): Promise<Record<string, unknown>> {
  return await signPortableJsonLd({
    "@context": [...portableContext, ...context],
    // Fedify formats portable IDs with the ap+ef61: scheme, so these round-trip
    // without changing the signed bytes:
    id: `ap+ef61://${portableDid}/objects/licensed`,
    type: "Note",
    attributedTo: `ap+ef61://${portableDid}/actor`,
    content: "A licensed note",
    ...license,
  });
}

const licenseVerifyOptions = {
  documentLoader() {
    throw new Error("No document fetch expected");
  },
  contextLoader: mockDocumentLoader,
};

test("verifyObject() keeps FEP-6757 license synonyms of a parsed object", async () => {
  const license = "https://creativecommons.org/licenses/by/4.0/";
  const signed = await signLicensedNote({ "schema:license": license }, [
    { schema: "https://schema.org/" },
  ]);
  const verified = await verifyObject(Note, signed, licenseVerifyOptions);
  assertInstanceOf(verified, Note);
  assertEquals(verified.licenses, [new URL(license)]);
  // Reading a synonym must not rewrite the proof-covered input:
  const parsed = await Note.fromJsonLd(signed, licenseVerifyOptions);
  const json = (await parsed.toJsonLd()) as Record<string, unknown>;
  assertEquals(json, signed);
  assertFalse("license" in json);
  assertInstanceOf(await verifyObject(Note, json, licenseVerifyOptions), Note);
});

test("signObject() signs FEP-6757 licenses", async () => {
  const license = new URL("https://creativecommons.org/licenses/by/4.0/");
  const signed = await signObject(
    new Note({
      id: parseIri(`ap://${portableDid}/objects/licensed`),
      attribution: parseIri(`ap://${portableDid}/actor`),
      content: "A licensed note",
      licenses: [license],
    }),
    ed25519PrivateKey,
    portableKeyId,
    { contextLoader: mockDocumentLoader },
  );
  const json = (await signed.toJsonLd({
    format: "compact",
    contextLoader: mockDocumentLoader,
  })) as Record<string, unknown>;
  assertEquals(json.license, license.href);
  assert((json["@context"] as unknown[]).includes("https://w3id.org/fep/6757"));
  const verified = await verifyObject(Note, json, licenseVerifyOptions);
  assertInstanceOf(verified, Note);
  assertEquals(verified.licenses, [license]);

  // The signed note embedded in an activity keeps its own representation:
  const create = (await new Create({
    actor: parseIri(`ap://${portableDid}/actor`),
    object: signed,
  }).toJsonLd({ contextLoader: mockDocumentLoader })) as Record<
    string,
    unknown
  >;
  assertEquals(create.object, json);
  assertInstanceOf(
    await verifyObject(Note, create.object, licenseVerifyOptions),
    Note,
  );

  // Changing the license invalidates the proof until the note is re-signed:
  const relicensed = signed.clone({
    licenses: [new URL("https://creativecommons.org/publicdomain/zero/1.0/")],
  });
  assertEquals(
    await verifyObject(
      Note,
      await relicensed.toJsonLd({ contextLoader: mockDocumentLoader }),
      licenseVerifyOptions,
    ),
    null,
  );
  const resigned = await signObject(
    relicensed.clone({ proofs: [] }),
    ed25519PrivateKey,
    portableKeyId,
    { contextLoader: mockDocumentLoader },
  );
  assertInstanceOf(
    await verifyObject(
      Note,
      await resigned.toJsonLd({ contextLoader: mockDocumentLoader }),
      licenseVerifyOptions,
    ),
    Note,
  );
});

test("verifyObject() and FEP-6757 licenses that cannot be preserved", async () => {
  const license = "https://creativecommons.org/licenses/by/4.0/";
  const contexts = ["https://w3id.org/fep/6757"];
  // A parsed note embedded in a new activity is serialized again, which
  // writes the canonical license property instead of the synonym:
  const aliased = await signLicensedNote({ "schema:license": license }, [
    { schema: "https://schema.org/" },
  ]);
  const create = (await new Create({
    actor: parseIri(`ap://${portableDid}/actor`),
    object: await Note.fromJsonLd(aliased, licenseVerifyOptions),
  }).toJsonLd({
    format: "compact",
    contextLoader: mockDocumentLoader,
  })) as Record<string, unknown>;
  const object = create.object as Record<string, unknown>;
  assertEquals(object.license, license);
  assertEquals(
    await verifyObject(
      Note,
      { ...object, "@context": create["@context"] },
      licenseVerifyOptions,
    ),
    null,
  );

  // A license value that is dropped while parsing makes the parsed object
  // lose its cached input, so its serialization no longer verifies:
  const invalid = await signLicensedNote(
    { license: ["CC-BY-4.0", license] },
    contexts,
  );
  const verified = await verifyObject(Note, invalid, licenseVerifyOptions);
  assertInstanceOf(verified, Note);
  assertEquals(verified.licenses, [new URL(license)]);
  const parsed = await Note.fromJsonLd(invalid, licenseVerifyOptions);
  const json = (await parsed.toJsonLd()) as Record<string, unknown>;
  assertEquals(json.license, license);
  assertEquals(await verifyObject(Note, json, licenseVerifyOptions), null);
});

test("verifyObject() skips only explicitly unsupported assertion proofs", async () => {
  const options = {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  };
  const signed = await signObject(
    fep8b32TestVectorActivity,
    fep8b32TestVectorPrivateKey,
    fep8b32TestVectorKeyId,
    options,
  );
  const json = (await signed.toJsonLd(options)) as Record<string, unknown>;
  const proof = json.proof as Record<string, unknown>;
  const unsupported = {
    ...proof,
    cryptosuite: "mldsa44-jcs-2024",
    verificationMethod: "https://server.example/users/alice#future-key",
  };
  assertInstanceOf(await verifyObject(Create, json, options), Create);
  for (const proofs of [
    [proof, unsupported],
    [unsupported, proof],
  ]) {
    const input = { ...json, proof: proofs };
    const verified = await verifyObject(Create, input, options);
    assertInstanceOf(verified, Create);
    assertEquals(await verified.toJsonLd(options), json);
  }
  assertEquals(
    await verifyObject(Create, { ...json, proof: unsupported }, options),
    null,
  );
  const unattributed = {
    "@context": json["@context"],
    type: "Note",
    content: "A note without an attribution",
  };
  assertInstanceOf(await verifyObject(Note, unattributed, options), Note);
  assertEquals(
    await verifyObject(Note, { ...unattributed, proof: unsupported }, options),
    null,
  );
  const invalid = { ...proof, created: "2024-01-01T00:00:00Z" };
  for (const proofs of [
    [proof, invalid],
    [invalid, proof],
    [proof, { ...proof, cryptosuite: undefined }],
    [proof, { ...unsupported, verificationMethod: undefined }],
    [proof, { ...unsupported, proofPurpose: "authentication" }],
  ]) {
    assertEquals(
      await verifyObject(Create, { ...json, proof: proofs }, options),
      null,
    );
  }
  assertEquals(
    await verifyProof(
      json,
      await DataIntegrityProof.fromJsonLd(
        { "@context": json["@context"], ...unsupported },
        options,
      ),
      options,
    ),
    null,
  );
});

test("verifyObject() rejects a key that claims a forged controller", async () => {
  // Object Integrity Proofs clear an object's attributions with the
  // `controller` the signing key declares about itself, and this path needs
  // no HTTP signature at all.  See GHSA-q9f8-5hc7-898f.
  const keyId = new URL("https://attacker.example/multikey");
  const impersonated = "https://example.com/person2";
  const attackerActor = "https://attacker.example/actor";
  const multikeyDocument = (await ed25519Multikey.toJsonLd({
    contextLoader: mockDocumentLoader,
  })) as Record<string, unknown>;
  const options = {
    format: "compact" as const,
    contextLoader: mockDocumentLoader,
    documentLoader: mockDocumentLoader,
    context: [
      "https://www.w3.org/ns/activitystreams",
      "https://w3id.org/security/data-integrity/v1",
    ],
  };
  const signed = await signObject(
    new Create({
      id: new URL("https://attacker.example/activities/1"),
      actor: new URL(impersonated),
      object: new Note({
        id: new URL("https://attacker.example/notes/1"),
        attribution: new URL(impersonated),
        content: "Hello world",
      }),
    }),
    ed25519PrivateKey,
    keyId,
    options,
  );
  const jsonLd = await signed.toJsonLd(options);
  const serveKeyControlledBy = (controller: string) => (resource: string) => {
    if (resource === keyId.href) {
      return Promise.resolve({
        contextUrl: null,
        documentUrl: resource,
        document: { ...multikeyDocument, id: keyId.href, controller },
      });
    }
    if (resource === attackerActor) {
      return Promise.resolve({
        contextUrl: null,
        documentUrl: resource,
        document: {
          "@context": [
            "https://www.w3.org/ns/activitystreams",
            "https://w3id.org/security/v1",
            "https://w3id.org/security/multikey/v1",
            "https://w3id.org/security/data-integrity/v1",
            "https://www.w3.org/ns/did/v1",
          ],
          id: resource,
          type: "Person",
          assertionMethod: [keyId.href],
        },
      });
    }
    return mockDocumentLoader(resource);
  };

  assertEquals(
    await verifyObject(Create, jsonLd, {
      documentLoader: serveKeyControlledBy(impersonated),
      contextLoader: mockDocumentLoader,
    }),
    null,
  );

  // The proof itself is sound: served under a controller that really does
  // list the key, the same proof verifies.  What it authenticates is that
  // controller, though, and not the actor the activity claims.
  const honestLoader = serveKeyControlledBy(attackerActor);
  let proof: DataIntegrityProof | null = null;
  for await (const p of signed.getProofs(options)) {
    proof = p;
    break;
  }
  assertInstanceOf(proof, DataIntegrityProof);
  assertInstanceOf(
    await verifyProof(jsonLd, proof, {
      documentLoader: honestLoader,
      contextLoader: mockDocumentLoader,
    }),
    Multikey,
  );
  assertEquals(
    await verifyObject(Create, jsonLd, {
      documentLoader: honestLoader,
      contextLoader: mockDocumentLoader,
    }),
    null,
  );
});

test("verifyPortableObjectProof() verifies objects fetched through gateways", async (t) => {
  const objectId = `ap://${portableDid}/objects/gateway`;
  const gatewayUrl = `https://gateway.example/.well-known/apgateway/${portableDid}/objects/gateway`;
  const signedNote = await signPortableJsonLd({
    "@context": portableContext,
    id: objectId,
    type: "Note",
    attributedTo: `ap://${portableDid}/actor`,
    content: "Hello from a gateway",
  });
  const getObject = async (
    document: unknown,
    object: string = objectId,
    url: string = gatewayUrl,
  ) => {
    const create = await Create.fromJsonLd(
      {
        "@context": "https://www.w3.org/ns/activitystreams",
        type: "Create",
        id: `ap://${portableDid}/activities/1`,
        object,
      },
      { contextLoader: mockDocumentLoader },
    );
    return await create.getObject({
      // oxlint-disable-next-line eslint/require-await
      documentLoader: async (requestUrl) => {
        if (requestUrl !== url) {
          throw new Error(`Unexpected URL: ${requestUrl}`);
        }
        return { contextUrl: null, documentUrl: requestUrl, document };
      },
      contextLoader: mockDocumentLoader,
      gateways: ["https://gateway.example"],
      verifyPortableObject: verifyPortableObjectProof,
    });
  };

  await t.step("a properly signed object", async () => {
    const object = await getObject(signedNote);
    assertInstanceOf(object, Note);
    assertEquals(object.content, "Hello from a gateway");
  });

  await t.step("a tampered object", async () => {
    assertEquals(await getObject({ ...signedNote, content: "Tampered" }), null);
  });

  await t.step("an object without a proof", async () => {
    const { proof: _, ...unsigned } = signedNote;
    assertEquals(await getObject(unsigned), null);
  });

  await t.step("an object without an ID", async () => {
    const withoutId = await signPortableJsonLd({
      "@context": portableContext,
      type: "Note",
      content: "Hello from a gateway",
    });
    assertEquals(await getObject(withoutId), null);
  });

  await t.step("another object of the same DID", async () => {
    assertEquals(
      await getObject(
        signedNote,
        `ap://${portableDid}/objects/other`,
        `https://gateway.example/.well-known/apgateway/${portableDid}/objects/other`,
      ),
      null,
    );
  });

  await t.step("an object signed by another DID", async () => {
    const otherPublicKey = await crypto.subtle.importKey(
      "jwk",
      {
        kty: "OKP",
        crv: "Ed25519",
        // cSpell: disable
        x: "sA2Nk45_dz1RVlqtNqYj9TRPf10ZYPnPPo4SYg6igQ8",
        // cSpell: enable
        key_ops: ["verify"],
        ext: true,
      },
      "Ed25519",
      true,
      ["verify"],
    );
    const otherDid = await exportDidKey(otherPublicKey);
    const otherObjectId = `ap://${otherDid}/objects/gateway`;
    const otherGatewayUrl = `https://gateway.example/.well-known/apgateway/${otherDid}/objects/gateway`;
    // Signed by the portable DID's key, but claims the other DID's ID:
    const spoofed = await signPortableJsonLd({
      "@context": portableContext,
      id: otherObjectId,
      type: "Note",
      content: "Spoofed",
    });
    assertEquals(
      await getObject(spoofed, otherObjectId, otherGatewayUrl),
      null,
    );
    // Signed by the other DID's key, which does not match its proof's
    // verification method:
    const forged = await signPortableJsonLd(
      {
        "@context": portableContext,
        id: objectId,
        type: "Note",
        content: "Forged",
      },
      { privateKey: fep8b32TestVectorPrivateKey },
    );
    assertEquals(await getObject(forged), null);
  });
});

test(
  "getAuthenticatedDocumentLoader() signs portable object requests to gateways",
  {
    sanitizeResources: false,
    sanitizeOps: false,
  },
  async () => {
    const objectId = `ap://${portableDid}/objects/private`;
    const signedNote = await signPortableJsonLd({
      "@context": portableContext,
      id: objectId,
      type: "Note",
      attributedTo: `ap://${portableDid}/actor`,
      content: "Followers only",
    });
    fetchMock.spyGlobal();
    let signed = false;
    let accept: string | null = null;
    fetchMock.get(
      `https://example.com/.well-known/apgateway/${portableDid}/objects/private`,
      async (cl) => {
        accept = cl.request!.headers.get("Accept");
        signed =
          (await verifyRequest(cl.request!, {
            documentLoader: mockDocumentLoader,
            contextLoader: mockDocumentLoader,
            currentTime: Temporal.Now.instant(),
          })) != null;
        if (!signed) return new Response(null, { status: 401 });
        return new Response(JSON.stringify(signedNote), {
          headers: {
            "Content-Type":
              'application/ld+json; profile="https://www.w3.org/ns/activitystreams"',
          },
        });
      },
    );
    try {
      const create = await Create.fromJsonLd(
        {
          "@context": "https://www.w3.org/ns/activitystreams",
          type: "Create",
          id: `ap://${portableDid}/activities/1`,
          object: objectId,
        },
        { contextLoader: mockDocumentLoader },
      );
      const object = await create.getObject({
        documentLoader: getAuthenticatedDocumentLoader(
          {
            keyId: new URL("https://example.com/key2"),
            privateKey: rsaPrivateKey2,
          },
          { allowPrivateAddress: true },
        ),
        contextLoader: mockDocumentLoader,
        gateways: ["https://example.com"],
        verifyPortableObject: verifyPortableObjectProof,
      });
      assertInstanceOf(object, Note);
      assertEquals(object.content, "Followers only");
      assert(signed);
      assertEquals(
        accept,
        "application/activity+json, " +
          'application/ld+json; profile="https://www.w3.org/ns/activitystreams"',
      );
    } finally {
      fetchMock.hardReset();
    }
  },
);

test("verifyObject() rejects a key whose controller redirects to another actor", async () => {
  // Alice's actor id redirects to Mallory's document, which lists Mallory's
  // Multikey as an assertionMethod; the Multikey names Alice as its
  // controller.  An object attributed to Alice and proven with Mallory's key
  // must not verify.  See GHSA-8863-8468-7hq7.
  const keyId = new URL("https://evil.example/keys/ed25519");
  const victim = "https://victim.example/users/alice";
  const mallory = "https://evil.example/users/mallory";
  const multikeyDocument = (await ed25519Multikey.toJsonLd({
    contextLoader: mockDocumentLoader,
  })) as Record<string, unknown>;
  const signOptions = {
    format: "compact" as const,
    contextLoader: mockDocumentLoader,
    documentLoader: mockDocumentLoader,
    context: [
      "https://www.w3.org/ns/activitystreams",
      "https://w3id.org/security/data-integrity/v1",
    ],
  };
  const signed = await signObject(
    new Create({
      id: new URL("https://victim.example/activities/forged"),
      actor: new URL(victim),
      object: new Note({
        id: new URL("https://victim.example/notes/forged"),
        attribution: new URL(victim),
        content: "forged",
      }),
    }),
    ed25519PrivateKey,
    keyId,
    signOptions,
  );
  const jsonLd = await signed.toJsonLd(signOptions);
  const options = {
    documentLoader(resource: string) {
      if (resource === keyId.href) {
        return Promise.resolve({
          contextUrl: null,
          documentUrl: resource,
          document: { ...multikeyDocument, id: keyId.href, controller: victim },
        });
      }
      if (resource === victim || resource === mallory) {
        return Promise.resolve({
          contextUrl: null,
          documentUrl: mallory,
          document: {
            "@context": [
              "https://www.w3.org/ns/activitystreams",
              "https://w3id.org/security/v1",
              "https://w3id.org/security/multikey/v1",
              "https://w3id.org/security/data-integrity/v1",
              "https://www.w3.org/ns/did/v1",
            ],
            id: mallory,
            type: "Person",
            assertionMethod: [keyId.href],
          },
        });
      }
      return mockDocumentLoader(resource);
    },
    contextLoader: mockDocumentLoader,
  };
  assertEquals(await verifyObject(Create, jsonLd, options), null);
});

test("verifyObjectDetailed() tells who signed the proofs", async () => {
  const keyId = new URL("https://example.com/person2#key4");
  const actor = new URL("https://example.com/person2");
  const signed = await signObject(
    new Create({
      id: new URL("https://example.com/activities/detailed"),
      actor,
      object: new Note({ content: "Hello" }),
    }),
    ed25519PrivateKey,
    keyId,
    { contextLoader: mockDocumentLoader },
  );
  const json = await signed.toJsonLd({ contextLoader: mockDocumentLoader });
  const options = {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  };
  const result = await verifyObjectDetailed(Create, json, options);
  assertEquals(result.status, "verified");
  assertEquals(
    result.status === "verified"
      ? result.signers.map((s) => [s.kind, s.id.href, s.keyId.href])
      : [],
    [["actor", actor.href, keyId.href]],
  );

  // An object without actors and attributions verifies without any proof,
  // but then nobody signed it:
  const unsigned = await verifyObjectDetailed(
    Note,
    {
      "@context": "https://www.w3.org/ns/activitystreams",
      id: "https://example.com/notes/unsigned",
      type: "Note",
    },
    options,
  );
  assertEquals(unsigned.status, "verified");
  assertEquals(unsigned.status === "verified" ? unsigned.signers : null, []);

  // A key that cannot be fetched for now makes the result unavailable, not
  // invalid:
  const unavailable = await verifyObjectDetailed(Create, json, {
    ...options,
    documentLoader: (url) =>
      url.startsWith("https://example.com/person2")
        ? Promise.reject(
            new FetchError(
              url,
              "Unavailable",
              new Response(null, {
                status: 503,
              }),
            ),
          )
        : mockDocumentLoader(url),
  });
  assertEquals(unavailable.status, "unavailable");

  const gone = await verifyObjectDetailed(Create, json, {
    ...options,
    documentLoader: (url) =>
      url.startsWith("https://example.com/person2")
        ? Promise.reject(
            new FetchError(url, "Gone", new Response(null, { status: 410 })),
          )
        : mockDocumentLoader(url),
  });
  assertEquals(gone.status, "invalid");
  assertEquals((await verifyObject(Create, json, options)) != null, true);
});

test("verifyPortableObjectProof() applies the signature policy", async () => {
  const options: VerifyProofOptions = {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  };
  const signed = await signPortableJsonLd({
    "@context": portableContext,
    id: `ap://did:key:${portableDidMethod}/objects/policy`,
    type: "Note",
    attributedTo: `ap://did:key:${portableDidMethod}/actor`,
    content: "Portable note",
  });
  assert(
    (
      await verifyPortableObjectProof(structuredClone(signed), {
        ...options,
        signaturePolicy: {
          objectIntegrityProofs: { verify: { allow: ["eddsa-jcs-2022"] } },
        },
      })
    ).verified,
  );
  const disabled = await verifyPortableObjectProof(structuredClone(signed), {
    ...options,
    signaturePolicy: { objectIntegrityProofs: { verify: false } },
  });
  assertFalse(disabled.verified);
  assertEquals(disabled.reason, {
    type: "policy-rejected",
    violation: "scheme-disabled",
  });
});

test("verifyPortableObjectProof() skips proofs the policy does not allow", async () => {
  const options: VerifyProofOptions = {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
    signaturePolicy: {
      objectIntegrityProofs: { verify: { allow: ["eddsa-jcs-2022"] } },
    },
  };
  const signed = await signPortableJsonLd({
    "@context": portableContext,
    id: `ap://did:key:${portableDidMethod}/objects/policy`,
    type: "Note",
    attributedTo: `ap://did:key:${portableDidMethod}/actor`,
    content: "Portable note",
  });
  const allowed = signed.proof as Record<string, unknown>;
  const excluded = { ...allowed, cryptosuite: "mldsa44-jcs-2024" };
  for (const proof of [
    [allowed, excluded],
    [excluded, allowed],
  ]) {
    const document = { ...signed, proof };
    const portable = await verifyPortableObjectProof(
      structuredClone(document),
      options,
    );
    assert(portable.verified);
    assertEquals(portable.keys.length, 1);
    // The same proof set passes ordinary object verification too:
    assert(
      (await verifyObject(Note, structuredClone(document), options)) != null,
    );
  }
  const onlyExcluded = await verifyPortableObjectProof(
    { ...structuredClone(signed), proof: excluded },
    options,
  );
  assertFalse(onlyExcluded.verified);
  assertEquals(onlyExcluded.reason, {
    type: "policy-rejected",
    violation: "algorithm-not-allowed",
  });
  // An allowed proof that fails to verify still fails the object:
  const tampered = await verifyPortableObjectProof(
    {
      ...structuredClone(signed),
      proof: [excluded, { ...allowed, created: "2000-01-01T00:00:00Z" }],
    },
    options,
  );
  assertFalse(tampered.verified);
  assertEquals(tampered.reason, { type: "invalidProof", proofIndex: 1 });
  // A malformed proof still fails the object rather than being skipped.
  // A proof without a cryptosuite is rejected by the shape check before
  // the policy applies, but one with an empty cryptosuite or another
  // purpose reaches it:
  for (const malformed of [
    { ...allowed, cryptosuite: "" },
    { ...excluded, proofPurpose: "authentication" },
  ]) {
    const result = await verifyPortableObjectProof(
      { ...structuredClone(signed), proof: [allowed, malformed] },
      options,
    );
    assertFalse(result.verified, JSON.stringify(malformed));
    assertEquals(result.reason, { type: "invalidProof", proofIndex: 1 });
  }
});
