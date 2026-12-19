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
  Multikey,
  Note,
  OrderedCollectionPage,
  Place,
  PUBLIC_COLLECTION,
} from "@fedify/vocab";
import { decodeMultibase, importMultibaseKey } from "@fedify/vocab-runtime";
import {
  assert,
  assertEquals,
  assertFalse,
  assertGreaterOrEqual,
  assertInstanceOf,
  assertRejects,
} from "@std/assert";
import { decodeHex } from "byte-encodings/hex";
import {
  ed25519Multikey,
  ed25519PrivateKey,
  ed25519PublicKey,
  rsaPrivateKey2,
  rsaPublicKey2,
} from "../testing/keys.ts";
import type { KeyCache } from "./key.ts";
import { detachSignature, signJsonLd, verifySignature } from "./ld.ts";
import {
  createProof,
  hasProofLike,
  signObject,
  verifyObject,
  type VerifyObjectOptions,
  verifyProof,
  type VerifyProofOptions,
} from "./proof.ts";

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
      "471e7aefd4ce4be462d1d7e1194ccfe3c177e10986740e47b60330e1655a0242202e" +
        "47d3fa6599a83bf9f989c05a1507907e3bbea44c6391243a8e5c29d8ba00",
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
  assertEquals(
    await signedObject.toJsonLd(options),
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
    },
  );

  const signedObject2 = await signObject(
    signedObject,
    ed25519PrivateKey,
    ed25519Multikey.id!,
    { ...options, created },
  );
  assertEquals(
    await signedObject2.toJsonLd(options),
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
    },
  );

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
  const signedJson = await normalizeOutgoingActivityJsonLd(
    await signed.toJsonLd(options),
    mockDocumentLoader,
  ) as Record<string, unknown>;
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
  const signedJsonWithCurie = await signed.toJsonLd(options) as Record<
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
  assert(hasProofLike({
    proof: {
      type: "DataIntegrityProof",
      verificationMethod: "https://example.com/users/alice#main-key",
      proofPurpose: "assertionMethod",
      proofValue: "signature",
    },
  }));
  assert(hasProofLike({
    proof: {
      type: "DataIntegrityProof",
      verificationMethod: { id: "https://example.com/users/alice#main-key" },
      proofPurpose: "assertionMethod",
      proofValue: "signature",
    },
  }));
  assert(hasProofLike({
    proof: [{
      type: "DataIntegrityProof",
      verificationMethod: { id: "https://example.com/users/alice#main-key" },
      proofPurpose: "assertionMethod",
      proofValue: "signature",
    }],
  }));
  assert(hasProofLike({
    proof: {
      type: ["https://w3id.org/security#DataIntegrityProof"],
      verificationMethod: [{
        "@id": "https://example.com/users/alice#main-key",
      }],
      proofPurpose: { "@id": "https://w3id.org/security#assertionMethod" },
      proofValue: "signature",
    },
  }));
  assert(hasProofLike({
    "https://w3id.org/security#proof": {
      type: "DataIntegrityProof",
      verificationMethod: { "@id": "https://example.com/users/alice#main-key" },
      proofPurpose: { "@id": "https://w3id.org/security#assertionMethod" },
      proofValue: "signature",
    },
  }));
  assert(hasProofLike({
    "https://w3id.org/security#proof": [{
      "@type": ["https://w3id.org/security#DataIntegrityProof"],
      "https://w3id.org/security#verificationMethod": [{
        "@id": "https://example.com/users/alice#main-key",
      }],
      "https://w3id.org/security#proofPurpose": [{
        "@id": "https://w3id.org/security#assertionMethod",
      }],
      "https://w3id.org/security#proofValue": [{ "@value": "signature" }],
    }],
  }));
  assertFalse(hasProofLike({
    proof: {
      type: "DataIntegrityProof",
      verificationMethod: { id: "https://example.com/users/alice#main-key" },
      proofPurpose: "assertionMethod",
    },
  }));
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
  const json = await new OrderedCollectionPage({
    id: new URL("https://server.example/outbox?page=1"),
    items: [cached],
  }).toJsonLd(
    options,
  ) as { orderedItems: unknown[] };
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
  const json = await resigned.toJsonLd({
    format: "compact",
    contextLoader: mockDocumentLoader,
  }) as Record<string, unknown>;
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
  await signObject(
    activity,
    ed25519PrivateKey,
    ed25519Multikey.id!,
    { contextLoader: mockDocumentLoader },
  );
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
  assertEquals(
    await verifyProof(jsonLd, proof, options),
    expectedKey,
  );
  assertEquals(
    cache["https://server.example/users/alice#ed25519-key"],
    expectedKey,
  );
  cache["https://server.example/users/alice#ed25519-key"] = ed25519Multikey;
  assertEquals(
    await verifyProof(jsonLd, proof, options),
    expectedKey,
  );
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
  assertEquals(
    await verifyProof([jsonLd] as unknown, proof, options),
    null,
  );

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
      recorder.getMeasurements(
        "activitypub.signature.verification.duration",
      ).length,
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

  await t.step(
    "key fetch records result=fetched on a cold cache",
    async () => {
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
        measurements[0].attributes[
          "activitypub.signature.key_fetch.result"
        ],
        "fetched",
      );
    },
  );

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
        measurements[0].attributes[
          "activitypub.signature.key_fetch.result"
        ],
        "hit",
      );
    },
  );

  await t.step(
    "verifyObject() wrapper emits one measurement per inner verifyProof()",
    async () => {
      const [meterProvider, recorder] = createTestMeterProvider();
      const create = await verifyObject(Create, {
        ...jsonLd,
        proof: await proof.toJsonLd({
          format: "compact",
          contextLoader: mockDocumentLoader,
        }),
      }, {
        documentLoader: mockDocumentLoader,
        contextLoader: mockDocumentLoader,
        meterProvider,
      });
      assert(create != null);
      // The fixture has exactly one proof; the wrapper should not
      // double-instrument.
      assertEquals(
        recorder.getMeasurements(
          "activitypub.signature.verification.duration",
        ).length,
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
      const exoticProof = await DataIntegrityProof.fromJsonLd({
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
      }, {
        documentLoader: mockDocumentLoader,
        contextLoader: mockDocumentLoader,
      });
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
  const jsonLd = await note.toJsonLd({
    format: "compact",
    contextLoader: mockDocumentLoader,
  }) as Record<string, unknown>;
  const withProof: Record<string, unknown> = {
    ...jsonLd,
    proof: await proof.toJsonLd({
      format: "compact",
      contextLoader: mockDocumentLoader,
    }),
  };
  const signed = await signJsonLd(
    withProof,
    rsaPrivateKey2,
    rsaPublicKey2.id!,
    options,
  ) as Record<string, unknown>;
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
  const create = await verifyObject(Create, {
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
  }, options);
  assertInstanceOf(create, Create);
  assertEquals(create.actorId, new URL("https://server.example/users/alice"));
  const note = await create.getObject(options);
  assertInstanceOf(note, Note);
  assertEquals(note.content, "Hello world");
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
  const json = await signed.toJsonLd(options) as Record<string, unknown>;
  const proof = json.proof as Record<string, unknown>;
  const unsupported = {
    ...proof,
    cryptosuite: "mldsa44-jcs-2024",
    verificationMethod: "https://server.example/users/alice#future-key",
  };
  assertInstanceOf(await verifyObject(Create, json, options), Create);
  for (const proofs of [[proof, unsupported], [unsupported, proof]]) {
    const input = { ...json, proof: proofs };
    const verified = await verifyObject(Create, input, options);
    assertInstanceOf(verified, Create);
    assertEquals(await verified.toJsonLd(options), input);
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
  for (
    const proofs of [
      [proof, invalid],
      [invalid, proof],
      [proof, { ...proof, cryptosuite: undefined }],
      [proof, { ...unsupported, verificationMethod: undefined }],
      [proof, { ...unsupported, proofPurpose: "authentication" }],
    ]
  ) {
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
  const multikeyDocument = await ed25519Multikey.toJsonLd({
    contextLoader: mockDocumentLoader,
  }) as Record<string, unknown>;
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

test("verifyObject() rejects a key whose controller redirects to another actor", async () => {
  // Alice's actor id redirects to Mallory's document, which lists Mallory's
  // Multikey as an assertionMethod; the Multikey names Alice as its
  // controller.  An object attributed to Alice and proven with Mallory's key
  // must not verify.  See GHSA-8863-8468-7hq7.
  const keyId = new URL("https://evil.example/keys/ed25519");
  const victim = "https://victim.example/users/alice";
  const mallory = "https://evil.example/users/mallory";
  const multikeyDocument = await ed25519Multikey.toJsonLd({
    contextLoader: mockDocumentLoader,
  }) as Record<string, unknown>;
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
