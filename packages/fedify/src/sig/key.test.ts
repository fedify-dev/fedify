import {
  createTestMeterProvider,
  createTestTracerProvider,
  mockDocumentLoader,
  test,
} from "@fedify/fixture";
import { CryptographicKey, Multikey, Person } from "@fedify/vocab";
import {
  type DocumentLoader,
  exportDidKey,
  FetchError,
  getDocumentLoader,
  UrlError,
} from "@fedify/vocab-runtime";
import {
  assert,
  assertEquals,
  assertFalse,
  assertRejects,
  assertStrictEquals,
  assertThrows,
} from "@std/assert";
import {
  ed25519Multikey,
  ed25519PublicKey,
  rsaPrivateKey2,
  rsaPublicKey1,
  rsaPublicKey2,
  rsaPublicKey3,
} from "../testing/keys.ts";
import { wrapContextLoaderForJsonLd } from "./ld.ts";
import {
  exportJwk,
  fetchKey,
  fetchKeyDetailed,
  type FetchKeyErrorResult,
  type FetchKeyOptions,
  generateCryptoKeyPair,
  importJwk,
  type KeyCache,
  validateCryptoKey,
} from "./key.ts";

test("validateCryptoKey()", async () => {
  const pkcs1v15 = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  validateCryptoKey(pkcs1v15.privateKey, "private");
  validateCryptoKey(pkcs1v15.privateKey);
  validateCryptoKey(pkcs1v15.publicKey, "public");
  validateCryptoKey(pkcs1v15.publicKey);

  const ed25519 = (await crypto.subtle.generateKey("Ed25519", true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  validateCryptoKey(ed25519.privateKey, "private");
  validateCryptoKey(ed25519.privateKey);
  validateCryptoKey(ed25519.publicKey, "public");
  validateCryptoKey(ed25519.publicKey);

  assertThrows(
    () => validateCryptoKey(pkcs1v15.privateKey, "public"),
    TypeError,
    "The key is not a public key.",
  );
  assertThrows(
    () => validateCryptoKey(pkcs1v15.publicKey, "private"),
    TypeError,
    "The key is not a private key.",
  );
  assertThrows(
    () => validateCryptoKey(ed25519.privateKey, "public"),
    TypeError,
    "The key is not a public key.",
  );
  assertThrows(
    () => validateCryptoKey(ed25519.publicKey, "private"),
    TypeError,
    "The key is not a private key.",
  );

  const ecdsa = await crypto.subtle.generateKey(
    {
      name: "ECDSA",
      namedCurve: "P-256",
    },
    true,
    ["sign", "verify"],
  );
  assertThrows(
    () => validateCryptoKey(ecdsa.publicKey),
    TypeError,
    "only RSASSA-PKCS1-v1_5 and Ed25519",
  );

  const pkcs1v15Sha512 = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-512",
    },
    true,
    ["sign", "verify"],
  );
  assertThrows(
    () => validateCryptoKey(pkcs1v15Sha512.privateKey),
    TypeError,
    "hash algorithm for RSASSA-PKCS1-v1_5 keys must be SHA-256",
  );
});

test("generateCryptoKeyPair()", async () => {
  const rsaKeyPair = await generateCryptoKeyPair();
  assertEquals(rsaKeyPair.privateKey.algorithm as unknown, {
    name: "RSASSA-PKCS1-v1_5",
    hash: {
      name: "SHA-256",
    },
    modulusLength: 4096,
    publicExponent: new Uint8Array([0x01, 0x00, 0x01]),
  });
  validateCryptoKey(rsaKeyPair.privateKey, "private");
  validateCryptoKey(rsaKeyPair.publicKey, "public");

  const rsaKeyPair2 = await generateCryptoKeyPair("RSASSA-PKCS1-v1_5");
  assertEquals(rsaKeyPair2.privateKey.algorithm as unknown, {
    name: "RSASSA-PKCS1-v1_5",
    hash: {
      name: "SHA-256",
    },
    modulusLength: 4096,
    publicExponent: new Uint8Array([0x01, 0x00, 0x01]),
  });
  validateCryptoKey(rsaKeyPair2.privateKey, "private");
  validateCryptoKey(rsaKeyPair2.publicKey, "public");

  const ed25519KeyPair = await generateCryptoKeyPair("Ed25519");
  assertEquals(ed25519KeyPair.privateKey.algorithm, { name: "Ed25519" });
  validateCryptoKey(ed25519KeyPair.privateKey, "private");
  validateCryptoKey(ed25519KeyPair.publicKey, "public");
});

const rsaPublicJwk: JsonWebKey = {
  alg: "RS256",
  kty: "RSA",
  // cSpell: disable
  e: "AQAB",
  n:
    "oRmBtnxbdFutoRd1GLGwwGTrsqlRRWUe11hHQaoRLGf5LwQ0tIc6I9q-dynliw-2kxYsL" +
    "n9SH2je6HcTYOolgW7F_cOWXZQN04b-OiYcU1ConAhLjmn4k1uKawJ614y0ScPNd8PQ-Cl" +
    "jsnlPxbq9ofaCMe2BV3B6y09aCuGFJ0nxn1_ubjmIBIWWFTAznoz1J9BhJDGyt3IO3ABy3" +
    "f9zDVlR32L_n5VIkXnxkjUKdzMAOzYb62kuKOp1iznRTPrV71SNtivJMwSh_LVgBrmZjtI" +
    "n_oim-KyX_fdLU3tQ7VClyqmJzyAjccOH6Qj6nFTPh-vX07gqN8IlLT2uye4waw",
  // cSpell: enable
  key_ops: ["verify"],
  ext: true,
};

const rsaPrivateJwk: JsonWebKey = {
  alg: "RS256",
  kty: "RSA",
  // cSpell: disable
  d:
    "f-Pa2L7Sb4YUSa1wlSEC-0li35uQ3DFRkY0QTG2xYnpMFGoXWTV9D1epGrqU8pePzias" +
    "_mCvFiZPx2Y4aRiYm68P2Mu7hCBz9XfWPN1iYTXIFM51BOLVpk3mjdsTICkgOusJI0m9j" +
    "DR3ZAjwLj14K6qhYvd0VbECmoItLjQoW64Sc9iDgD3CvGoTqv71oTfW70cy-Ve1xQ9CTh" +
    "AmMOTKe6rYCUTA8tMZcPszifZ4iOasOjgvRxyel86LqGNtyslY8k86gQlMtFpR3VeZV_8" +
    "otAWZn0mDc4vVU8HUO-DzYiIFdAcVxfPJh6tx7snCTsdzze_98OEAK4EWYBn7vsGFeQ",
  dp:
    "lrXReSkZQXSmSxQ1TimV5kMt96gSu4_r-OGIabVmoG5irhjMyN08Jjc3qK9oZS3uNM-Lx" +
    "AOg4OdzefjsF9IMfZJl6wuLd85g_l4BHSaEk5zC8l3QugX1IU9XZ7wDxXUrutMoNtZXDt" +
    "dbveAMtHNZlIu-qmEBDWzkqJiz2WpW-AE",
  dq:
    "TCLoYcX0ywuNA9DSU6v94KmBh1e_IELEFVbJb5vvLKlAK-ycMK0rfzC1co9Hhkski1Lsk" +
    "TnxnoqwZ5oF-7X10eZvy3Te_FHSl0IsTar8ST2-MRtGh2UjTdvP_nnygj4GcXvKfngjPE" +
    "fthDzVfVMeR38oDhDxMFD5AaY_v9aMH_U",
  e: "AQAB",
  n:
    "oRmBtnxbdFutoRd1GLGwwGTrsqlRRWUe11hHQaoRLGf5LwQ0tIc6I9q-dynliw-2kxYs" +
    "Ln9SH2je6HcTYOolgW7F_cOWXZQN04b-OiYcU1ConAhLjmn4k1uKawJ614y0ScPNd8PQ-" +
    "CljsnlPxbq9ofaCMe2BV3B6y09aCuGFJ0nxn1_ubjmIBIWWFTAznoz1J9BhJDGyt3IO3A" +
    "By3f9zDVlR32L_n5VIkXnxkjUKdzMAOzYb62kuKOp1iznRTPrV71SNtivJMwSh_LVgBrm" +
    "ZjtIn_oim-KyX_fdLU3tQ7VClyqmJzyAjccOH6Qj6nFTPh-vX07gqN8IlLT2uye4waw",
  p:
    "xuDd7tE_47NWwvDTpB403X13EPA3768MlNpl_v_BGiuP-1uvWUnsOVZB0F3HXSVg1sBV" +
    "Ntec46v7OU0P693gvYUhouTmSQpayY_VFqMklprWgs7cfneqbeDzv3C4Fw5waY-vjoIND" +
    "sE1jYELUnl5cVjXXyxuGFG-IaLJKmHmHX0",
  q:
    "z17X2t9zO6WcMp6W04gXdKmniJlxekOrOmWnrX9AwaM8NYCLN3y23r59nqNP9aUAWG1eo" +
    "GFmav2rYQitWhz_VsEu2pQUsfsYKZYHchu5p_jCYwuM3rIg7aCbhtGv_tBoWAf1NvKMhtp" +
    "2es0ZaHZCzKDGSOkIYDOB-ZDmNigWigc",
  qi:
    "KC6gWhVM_x7iQgl-gEoSh_iM1Jf314ZLJKAAz1DsTHMi5yuCkCMmmY7h6jlkAJVngK3KI" +
    "f5LPoAeUoGJ26E1kocbRU_nZBftMDVXHCYICz8qMQXR5euN_5SeJnu_VWXH-CY83MKhPY" +
    "AorWSZ1-G9gh-C16LlRMzJwoE6h5QNeNo",
  // cSpell: enable
  key_ops: ["sign"],
  ext: true,
};

test("exportJwk()", async () => {
  assertEquals(await exportJwk(rsaPrivateKey2), rsaPrivateJwk);
  assertEquals(await exportJwk(rsaPublicKey2.publicKey!), rsaPublicJwk);
});

test("importJwk()", async () => {
  assertEquals(await importJwk(rsaPrivateJwk, "private"), rsaPrivateKey2);
  assertEquals(
    await importJwk(rsaPublicJwk, "public"),
    rsaPublicKey2.publicKey!,
  );
  assertRejects(() => importJwk(rsaPublicJwk, "private"));
  assertRejects(() => importJwk(rsaPrivateJwk, "public"));
});

test("fetchKey()", async () => {
  const cache: Record<string, CryptographicKey | Multikey | null> = {};
  const options: FetchKeyOptions = {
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
  assertEquals(
    await fetchKey("https://example.com/nothing", CryptographicKey, options),
    { key: null, cached: false },
  );
  assertEquals(cache, { "https://example.com/nothing": null });
  assertEquals(
    await fetchKey("https://example.com/nothing", CryptographicKey, options),
    { key: null, cached: true },
  );
  assertEquals(cache, { "https://example.com/nothing": null });
  assertEquals(
    await fetchKey("https://example.com/object", CryptographicKey, options),
    { key: null, cached: false },
  );
  assertEquals(cache, {
    "https://example.com/nothing": null,
    "https://example.com/object": null,
  });
  assertEquals(
    await fetchKey("https://example.com/key", CryptographicKey, options),
    { key: rsaPublicKey1, cached: false },
  );
  assertEquals(cache, {
    "https://example.com/nothing": null,
    "https://example.com/object": null,
    "https://example.com/key": rsaPublicKey1,
  });
  assertEquals(
    await fetchKey("https://example.com/key", CryptographicKey, options),
    { key: rsaPublicKey1, cached: true },
  );
  assertEquals(cache, {
    "https://example.com/nothing": null,
    "https://example.com/object": null,
    "https://example.com/key": rsaPublicKey1,
  });
  assertEquals(
    await fetchKey(
      "https://example.com/person#no-key",
      CryptographicKey,
      options,
    ),
    { key: null, cached: false },
  );
  assertEquals(cache, {
    "https://example.com/nothing": null,
    "https://example.com/object": null,
    "https://example.com/key": rsaPublicKey1,
    "https://example.com/person#no-key": null,
  });
  assertEquals(
    await fetchKey(
      "https://example.com/person2#key3",
      CryptographicKey,
      options,
    ),
    { key: rsaPublicKey3, cached: false },
  );
  assertEquals(cache, {
    "https://example.com/nothing": null,
    "https://example.com/object": null,
    "https://example.com/key": rsaPublicKey1,
    "https://example.com/person#no-key": null,
    "https://example.com/person2#key3": rsaPublicKey3,
  });
  assertEquals(
    await fetchKey(
      "https://example.com/person2#key3",
      CryptographicKey,
      options,
    ),
    { key: rsaPublicKey3, cached: true },
  );
  assertEquals(cache, {
    "https://example.com/nothing": null,
    "https://example.com/object": null,
    "https://example.com/key": rsaPublicKey1,
    "https://example.com/person#no-key": null,
    "https://example.com/person2#key3": rsaPublicKey3,
  });
  assertEquals(
    await fetchKey("https://example.com/person2#key4", Multikey, options),
    { key: ed25519Multikey, cached: false },
  );
  assertEquals(cache, {
    "https://example.com/nothing": null,
    "https://example.com/object": null,
    "https://example.com/key": rsaPublicKey1,
    "https://example.com/person#no-key": null,
    "https://example.com/person2#key3": rsaPublicKey3,
    "https://example.com/person2#key4": ed25519Multikey,
  });
  assertEquals(
    await fetchKey("https://example.com/person2#key4", Multikey, options),
    { key: ed25519Multikey, cached: true },
  );
  assertEquals(
    await fetchKey("https://example.com/key", CryptographicKey, {
      ...options,
      keyCache: undefined,
    }),
    { key: rsaPublicKey1, cached: false },
  );
  // Discard a fragment if no key is found
  assertEquals(
    await fetchKey(
      "https://example.com/users/handle",
      CryptographicKey,
      options,
    ),
    {
      key: new CryptographicKey({
        id: new URL("https://example.com/users/handle#main-key"),
        publicKey: await importJwk(
          {
            kty: "RSA",
            alg: "RS256",
            // cSpell: disable
            n: "oRmBtnxbdFutoRd1GLGwwGTrsqlRRWUe11hHQaoRLGf5LwQ0tIc6I9q-dynliw-2kxYsLn9SH2je6HcTYOolgW7F_cOWXZQN04b-OiYcU1ConAhLjmn4k1uKawJ614y0ScPNd8PQ-CljsnlPxbq9ofaCMe2BV3B6y09aCuGFJ0nxn1_ubjmIBIWWFTAznoz1J9BhJDGyt3IO3ABy3f9zDVlR32L_n5VIkXnxkjUKdzMAOzYb62kuKOp1iznRTPrV71SNtivJMwSh_LVgBrmZjtIn_oim-KyX_fdLU3tQ7VClyqmJzyAjccOH6Qj6nFTPh-vX07gqN8IlLT2uye4waw",
            e: "AQAB",
            // cSpell: enable
            key_ops: ["verify"],
            ext: true,
          },
          "public",
        ),
      }) as CryptographicKey & {
        publicKey: CryptoKey;
      },
      cached: false,
    },
  );
});

test("fetchKeyDetailed()", async () => {
  const cache: Record<string, CryptographicKey | Multikey | null> = {
    "https://example.com/nothing": null,
  };
  let documentLoaderCalls = 0;
  const [tracerProvider, exporter] = createTestTracerProvider();
  const options: FetchKeyOptions = {
    documentLoader(url) {
      documentLoaderCalls++;
      return mockDocumentLoader(url);
    },
    contextLoader: mockDocumentLoader,
    tracerProvider,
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

  assertEquals(
    await fetchKeyDetailed(
      "https://example.com/nothing",
      CryptographicKey,
      options,
    ),
    { key: null, cached: true },
  );
  assertEquals(documentLoaderCalls, 0);

  assertEquals(
    await fetchKeyDetailed(
      "https://example.com/key",
      CryptographicKey,
      options,
    ),
    { key: rsaPublicKey1, cached: false },
  );
  // Two: the key document itself, and the owner it claims, which has to be
  // dereferenced before the key may be used.  See GHSA-q9f8-5hc7-898f.
  assertEquals(documentLoaderCalls, 2);

  const spans = exporter.getSpans("activitypub.fetch_key");
  assertEquals(spans.length, 2);
  assertEquals(spans[0].attributes["activitypub.actor.key.cached"], true);
  assertEquals(spans[1].attributes["activitypub.actor.key.cached"], false);
});

test("fetchKeyDetailed() returns detailed fetch errors", async () => {
  const goneKeyId = new URL("https://example.com/gone-key");
  const goneResult = await fetchKeyDetailed(goneKeyId, CryptographicKey, {
    documentLoader(url) {
      if (url === goneKeyId.href) {
        throw new FetchError(
          goneKeyId,
          `HTTP 410: ${goneKeyId.href}`,
          new Response(null, { status: 410 }),
        );
      }
      return mockDocumentLoader(url);
    },
    contextLoader: mockDocumentLoader,
  });
  assertEquals(goneResult.key, null);
  assertEquals(goneResult.cached, false);
  const goneError = goneResult.fetchError;
  assertEquals(goneError != null && "status" in goneError, true);
  if (goneError == null || !("status" in goneError)) {
    throw new Error("Expected HTTP fetch error details.");
  }
  assertEquals(goneError.status, 410);
  assertEquals(goneError.response.status, 410);

  const failure = new TypeError("boom");
  const errorResult = await fetchKeyDetailed(
    "https://example.com/error-key",
    CryptographicKey,
    {
      documentLoader() {
        throw failure;
      },
      contextLoader: mockDocumentLoader,
    },
  );
  assertEquals(errorResult.key, null);
  assertEquals(errorResult.cached, false);
  const detailedError = errorResult.fetchError;
  assertEquals(detailedError != null && "error" in detailedError, true);
  if (detailedError == null || !("error" in detailedError)) {
    throw new Error("Expected non-HTTP fetch error details.");
  }
  assertEquals(detailedError.error, failure);
});

test("fetchKey() resolves did:key Multikeys without document loading", async () => {
  const did = await exportDidKey(ed25519PublicKey.publicKey);
  const keyId = `${did}#${did.slice("did:key:".length)}`;
  const expectedKey = new Multikey({
    id: new URL(keyId),
    controller: new URL(did),
    publicKey: ed25519PublicKey.publicKey,
  }) as Multikey & { publicKey: CryptoKey };
  const cache: Record<string, CryptographicKey | Multikey | null> = {
    [keyId]: null,
  };
  let documentLoaderCalls = 0;
  const keyCache: KeyCache = {
    get(keyId) {
      return Promise.resolve(cache[keyId.href]);
    },
    set(keyId, key) {
      cache[keyId.href] = key;
      return Promise.resolve();
    },
  };
  const options: FetchKeyOptions = {
    documentLoader() {
      documentLoaderCalls++;
      throw new TypeError("did:key must not use the document loader");
    },
    contextLoader: mockDocumentLoader,
    keyCache,
  };

  assertEquals(await fetchKey(keyId, Multikey, options), {
    key: expectedKey,
    cached: false,
  });
  assertEquals(documentLoaderCalls, 0);
  assertEquals(cache[keyId], expectedKey);
  assertEquals(await fetchKey(keyId, Multikey, options), {
    key: expectedKey,
    cached: true,
  });
  assertEquals(documentLoaderCalls, 0);
});

test("fetchKey() validates cached did:key Multikeys", async () => {
  const did = await exportDidKey(ed25519PublicKey.publicKey);
  const keyId = `${did}#${did.slice("did:key:".length)}`;
  const wrongKeyPair = await generateCryptoKeyPair("Ed25519");
  const cachedKey = new Multikey({
    id: new URL(keyId),
    controller: new URL(did),
    publicKey: wrongKeyPair.publicKey,
  });
  const expectedKey = new Multikey({
    id: new URL(keyId),
    controller: new URL(did),
    publicKey: ed25519PublicKey.publicKey,
  }) as Multikey & { publicKey: CryptoKey };
  const cache: Record<string, CryptographicKey | Multikey | null> = {
    [keyId]: cachedKey,
  };
  let documentLoaderCalls = 0;

  const result = await fetchKey(keyId, Multikey, {
    documentLoader() {
      documentLoaderCalls++;
      throw new TypeError("did:key must not use the document loader");
    },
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
  });

  assertEquals(result, { key: expectedKey, cached: false });
  assertEquals(documentLoaderCalls, 0);
  assertEquals(cache[keyId], expectedKey);
});

test("fetchKey() rejects unsupported did:key values locally", async () => {
  const invalidKeyId =
    "did:key:z6MksHj1MJnidCtDiyYW9ugNFftoX9fLK4bornTxmMZ6X7vq#z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK";
  const cache: Record<string, CryptographicKey | Multikey | null> = {};
  let documentLoaderCalls = 0;
  const [meterProvider, recorder] = createTestMeterProvider();
  const result = await fetchKey(invalidKeyId, Multikey, {
    documentLoader() {
      documentLoaderCalls++;
      throw new TypeError("did:key must not use the document loader");
    },
    contextLoader: mockDocumentLoader,
    meterProvider,
    keyCache: {
      get(keyId) {
        return Promise.resolve(cache[keyId.href]);
      },
      set(keyId, key) {
        cache[keyId.href] = key;
        return Promise.resolve();
      },
    } satisfies KeyCache,
  });

  assertEquals(result, { key: null, cached: false });
  assertEquals(documentLoaderCalls, 0);
  assertEquals(cache, {});
  const counter = recorder.getMeasurement("activitypub.key.lookup");
  assertEquals(counter?.attributes["activitypub.lookup.result"], "invalid");
});

test("fetchKeyDetailed() resolves did:key without fetchError", async () => {
  const did = await exportDidKey(ed25519PublicKey.publicKey);
  const keyId = `${did}#${did.slice("did:key:".length)}`;
  const result = await fetchKeyDetailed(keyId, Multikey, {
    documentLoader() {
      throw new TypeError("did:key must not use the document loader");
    },
    contextLoader: mockDocumentLoader,
  });

  assertEquals(result.key instanceof Multikey, true);
  assertEquals(result.cached, false);
  assertEquals(result.fetchError, undefined);
});

test("fetchKeyDetailed() rejects invalid did:key without fetchError", async () => {
  const invalidKeyId =
    "did:key:z6MksHj1MJnidCtDiyYW9ugNFftoX9fLK4bornTxmMZ6X7vq#z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK";
  const cache: Record<string, CryptographicKey | Multikey | null> = {};
  let documentLoaderCalls = 0;
  const result = await fetchKeyDetailed(invalidKeyId, Multikey, {
    documentLoader() {
      documentLoaderCalls++;
      throw new TypeError("did:key must not use the document loader");
    },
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
  });

  assertEquals(result.key, null);
  assertEquals(result.cached, false);
  assertEquals(result.fetchError, undefined);
  assertEquals(documentLoaderCalls, 0);
  assertEquals(cache, {});
});

test("fetchKey() does not resolve did:key as CryptographicKey", async () => {
  const did = await exportDidKey(ed25519PublicKey.publicKey);
  const keyId = `${did}#${did.slice("did:key:".length)}`;
  let cacheGets = 0;
  let documentLoaderCalls = 0;
  assertEquals(
    await fetchKey(keyId, CryptographicKey, {
      documentLoader() {
        documentLoaderCalls++;
        throw new TypeError("did:key must not use the document loader");
      },
      contextLoader: mockDocumentLoader,
      keyCache: {
        get() {
          cacheGets++;
          throw new TypeError("did:key must not check the cache");
        },
        set() {
          throw new TypeError("did:key must not write to the cache");
        },
      },
    }),
    { key: null, cached: false },
  );
  assertEquals(cacheGets, 0);
  assertEquals(documentLoaderCalls, 0);
});

test("fetchKey() records did:key lookup metrics", async () => {
  const did = await exportDidKey(ed25519PublicKey.publicKey);
  const keyId = `${did}#${did.slice("did:key:".length)}`;
  const [meterProvider, recorder] = createTestMeterProvider();
  const result = await fetchKey(keyId, Multikey, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
    meterProvider,
  });
  assertEquals(result.cached, false);

  const counter = recorder.getMeasurement("activitypub.key.lookup");
  assertEquals(counter?.attributes["activitypub.lookup.result"], "fetched");
  assertEquals(counter?.attributes["activitypub.cache.enabled"], false);
  assertEquals(counter?.attributes["activitypub.remote.host"], "");
});

test("fetchKey() records activitypub.key.lookup with hit on cached key", async () => {
  const [meterProvider, recorder] = createTestMeterProvider();
  const cache: Record<string, CryptographicKey | Multikey | null> = {};
  const keyCache: KeyCache = {
    get(keyId) {
      return Promise.resolve(cache[keyId.href]);
    },
    set(keyId, key) {
      cache[keyId.href] = key;
      return Promise.resolve();
    },
  };
  const options: FetchKeyOptions = {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
    keyCache,
    meterProvider,
  };

  // Warm the cache.
  await fetchKey("https://example.com/key", CryptographicKey, options);
  recorder.clear();

  // Subsequent call should hit the cache.
  const result = await fetchKey(
    "https://example.com/key",
    CryptographicKey,
    options,
  );
  assertEquals(result.cached, true);

  const counters = recorder.getMeasurements("activitypub.key.lookup");
  assertEquals(counters.length, 1);
  assertEquals(counters[0].attributes["activitypub.lookup.kind"], "public_key");
  assertEquals(counters[0].attributes["activitypub.lookup.result"], "hit");
  assertEquals(counters[0].attributes["activitypub.cache.enabled"], true);
  assertEquals(
    counters[0].attributes["activitypub.remote.host"],
    "example.com",
  );

  const duration = recorder.getMeasurement("activitypub.key.lookup.duration");
  assertEquals(duration?.type, "histogram");
  assertEquals(duration?.attributes["activitypub.lookup.result"], "hit");
});

test("fetchKey() records activitypub.key.lookup with fetched on cache miss", async () => {
  const [meterProvider, recorder] = createTestMeterProvider();
  const result = await fetchKey("https://example.com/key", CryptographicKey, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
    meterProvider,
  });
  assertEquals(result.cached, false);

  const counter = recorder.getMeasurement("activitypub.key.lookup");
  assertEquals(counter?.attributes["activitypub.lookup.result"], "fetched");
  assertEquals(counter?.attributes["activitypub.cache.enabled"], false);
  assertEquals(counter?.attributes["activitypub.remote.host"], "example.com");

  const duration = recorder.getMeasurement("activitypub.key.lookup.duration");
  assertEquals(duration?.attributes["activitypub.lookup.result"], "fetched");
});

test("fetchKey() records not_found and status code on HTTP 404", async () => {
  const [meterProvider, recorder] = createTestMeterProvider();
  const missingKeyId = new URL("https://example.com/missing-key");
  const documentLoader: DocumentLoader = (url) => {
    if (url === missingKeyId.href) {
      throw new FetchError(
        missingKeyId,
        `HTTP 404: ${missingKeyId.href}`,
        new Response(null, { status: 404 }),
      );
    }
    return mockDocumentLoader(url);
  };

  const result = await fetchKey(missingKeyId, CryptographicKey, {
    documentLoader,
    contextLoader: mockDocumentLoader,
    meterProvider,
  });
  assertEquals(result.key, null);

  const counter = recorder.getMeasurement("activitypub.key.lookup");
  assertEquals(counter?.attributes["activitypub.lookup.result"], "not_found");
  assertEquals(counter?.attributes["http.response.status_code"], 404);
  assertEquals(counter?.attributes["activitypub.cache.enabled"], false);
  assertEquals(counter?.attributes["activitypub.remote.host"], "example.com");
});

test("fetchKey() records network_error on TypeError from the document loader", async () => {
  const [meterProvider, recorder] = createTestMeterProvider();
  const documentLoader: DocumentLoader = () => {
    throw new TypeError("connect failed");
  };

  await fetchKey("https://example.com/key", CryptographicKey, {
    documentLoader,
    contextLoader: mockDocumentLoader,
    meterProvider,
  });

  const counter = recorder.getMeasurement("activitypub.key.lookup");
  assertEquals(
    counter?.attributes["activitypub.lookup.result"],
    "network_error",
  );
  assertEquals("http.response.status_code" in counter!.attributes, false);
});

test("fetchKeyDetailed() records activitypub.key.lookup with the same taxonomy", async () => {
  const [meterProvider, recorder] = createTestMeterProvider();
  const goneKeyId = new URL("https://example.com/gone-key");
  const documentLoader: DocumentLoader = (url) => {
    if (url === goneKeyId.href) {
      throw new FetchError(
        goneKeyId,
        `HTTP 410: ${goneKeyId.href}`,
        new Response(null, { status: 410 }),
      );
    }
    return mockDocumentLoader(url);
  };

  await fetchKeyDetailed(goneKeyId, CryptographicKey, {
    documentLoader,
    contextLoader: mockDocumentLoader,
    meterProvider,
  });

  const counter = recorder.getMeasurement("activitypub.key.lookup");
  assertEquals(counter?.attributes["activitypub.lookup.result"], "not_found");
  assertEquals(counter?.attributes["http.response.status_code"], 410);
});

test("fetchKey() works when meterProvider is omitted", async () => {
  // Sanity: omitting meterProvider keeps fetchKey functional.
  const result = await fetchKey("https://example.com/key", CryptographicKey, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });
  assertEquals(result.cached, false);
});

test("fetchKey() rejects standalone keys with a mismatched id", async () => {
  for (const { keyId, standaloneKey, fetch } of [
    {
      keyId: "https://example.com/key",
      standaloneKey: rsaPublicKey1,
      fetch: (keyId: string, options: FetchKeyOptions) =>
        fetchKey(keyId, CryptographicKey, options),
    },
    {
      keyId: "https://example.com/multikey",
      standaloneKey: ed25519Multikey,
      fetch: (keyId: string, options: FetchKeyOptions) =>
        fetchKey(keyId, Multikey, options),
    },
  ]) {
    const cache: Record<string, CryptographicKey | Multikey | null> = {};
    const options: FetchKeyOptions = {
      async documentLoader(resource) {
        if (resource === keyId) {
          const document = await standaloneKey.toJsonLd({
            contextLoader: mockDocumentLoader,
          });
          return {
            contextUrl: null,
            documentUrl: resource,
            document: {
              ...(document as Record<string, unknown>),
              id: "https://example.com/different-key",
            },
          };
        }
        return await mockDocumentLoader(resource);
      },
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

    assertEquals(await fetch(keyId, options), {
      key: null,
      cached: false,
    });
    assertEquals(cache, { [keyId]: null });
    assertEquals(await fetch(keyId, options), {
      key: null,
      cached: true,
    });
  }
});

test("fetchKey() returns null for a malformed actor publicKey", async () => {
  const actorId = "https://example.com/malformed-public-key";
  const keyId = "https://example.com/malformed-public-key#main-key";
  const cache: Record<string, CryptographicKey | Multikey | null> = {};
  const options: FetchKeyOptions = {
    async documentLoader(resource) {
      if (resource === actorId) {
        return {
          contextUrl: null,
          documentUrl: resource,
          document: {
            "@context": [
              "https://www.w3.org/ns/activitystreams",
              "https://w3id.org/security/v1",
            ],
            id: actorId,
            type: "Person",
            publicKey: keyId,
          },
        };
      }
      if (resource === keyId) {
        return {
          contextUrl: null,
          documentUrl: resource,
          document: {
            "@context": "https://w3id.org/security/v1",
            id: keyId,
            type: "Key",
            owner: actorId,
            publicKeyPem: "not a public key",
          },
        };
      }
      return await mockDocumentLoader(resource);
    },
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

  assertEquals(await fetchKey(actorId, CryptographicKey, options), {
    key: null,
    cached: false,
  });
  assertEquals(cache, { [actorId]: null });
  assertEquals(await fetchKey(actorId, CryptographicKey, options), {
    key: null,
    cached: true,
  });
});

// Exercise the JSON-LD boundary before key iteration, including the separate
// owner document fetched for a standalone key.
for (const cls of [CryptographicKey, Multikey]) {
  for (const location of ["actor", "key", "owner"] as const) {
    test(`fetchKey() handles JSON-LD context failures in ${cls.name} ${location} documents`, async (t) => {
      const actorId = new URL("https://example.com/context-actor");
      const keyId = new URL(`${actorId.href}#key`);
      const key =
        cls === CryptographicKey
          ? rsaPublicKey1.clone({ id: keyId, owner: actorId })
          : ed25519Multikey.clone({ id: keyId, controller: actorId });
      const actor = new Person({
        id: actorId,
        ...(key instanceof CryptographicKey
          ? { publicKeys: [key] }
          : { assertionMethods: [key] }),
      });
      const actorDocument = (await actor.toJsonLd({
        contextLoader: mockDocumentLoader,
      })) as Record<string, unknown>;
      const keyDocument = (await key.toJsonLd({
        contextLoader: mockDocumentLoader,
      })) as Record<string, unknown>;
      const contextUrl = `https://example.com/context/${cls.name}/${location}`;
      const transportErrors = [
        new TypeError("fetch failed"),
        new TypeError("error reading a body from connection"),
        globalThis.Object.assign(
          new TypeError("The socket connection was closed unexpectedly."),
          { code: "ECONNRESET" },
        ),
        globalThis.Object.assign(new TypeError("Network request failed"), {
          code: "ECONNRESET",
        }),
        new TypeError("Network request failed", {
          cause: globalThis.Object.assign(new Error("connection refused"), {
            code: "ECONNREFUSED",
          }),
        }),
        new FetchError(contextUrl, "HTTP 503"),
        new FetchError(
          contextUrl,
          "HTTP 503",
          new Response("unavailable", { status: 503 }),
        ),
        new UrlError("DNS lookup failed", { reason: "dns" }),
        globalThis.Object.assign(new Error("request aborted"), {
          name: "AbortError",
        }),
      ];
      const programmingErrors = [
        new Error("loader bug"),
        new ReferenceError("loader bug"),
        new TypeError("loader bug"),
        "loader bug",
        null,
        undefined,
      ];
      const cases: (
        | { kind: "inline" }
        | { kind: "remote"; document: unknown }
        | { kind: "url"; wrapped: boolean }
        | { kind: "wrapped"; error: Error }
        | {
            kind: "transport" | "programming";
            error: unknown;
            fallback?: boolean;
          }
      )[] = [
        { kind: "inline" },
        { kind: "url", wrapped: false },
        { kind: "url", wrapped: true },
        { kind: "wrapped", error: new TypeError("Invalid URL string.") },
        { kind: "remote", document: 123 },
        { kind: "remote", document: "not JSON" },
        { kind: "remote", document: { "@context": contextUrl } },
        ...transportErrors.map((error) => ({
          kind: "transport" as const,
          error,
        })),
        ...programmingErrors.map((error) => ({
          kind: "programming" as const,
          error,
        })),
        ...(location === "key"
          ? [
              {
                kind: "transport" as const,
                error: new TypeError("fetch failed"),
                fallback: true,
              },
              {
                kind: "programming" as const,
                error: new ReferenceError("fallback bug"),
                fallback: true,
              },
            ]
          : []),
      ];
      for (const scenario of cases) {
        const description =
          "error" in scenario
            ? scenario.error instanceof Error
              ? `${scenario.error.name}: ${scenario.error.message}`
              : String(scenario.error)
            : "document" in scenario
              ? JSON.stringify(scenario.document)
              : "invalid type mapping";
        await t.step(
          `${scenario.kind}: ${description}${
            "fallback" in scenario ? " (fallback)" : ""
          }`,
          async () => {
            const cache: Record<string, CryptographicKey | Multikey | null> =
              {};
            let fetchError: FetchKeyErrorResult | undefined = {
              error: new Error("stale fetch error"),
            };
            const [meterProvider, recorder] = createTestMeterProvider();
            let recovered = false;
            let contextLoads = 0;
            const options: FetchKeyOptions & {
              keyCache: KeyCache & {
                getFetchError(): Promise<FetchKeyErrorResult | undefined>;
                setFetchError(
                  id: URL,
                  error: FetchKeyErrorResult | null,
                ): Promise<void>;
              };
            } = {
              meterProvider,
              documentLoader(resource) {
                const document = structuredClone(
                  resource === keyId.href && location !== "actor"
                    ? keyDocument
                    : actorDocument,
                );
                if (
                  location === "actor" ||
                  (location === "key" && resource === keyId.href) ||
                  (location === "owner" && resource === actorId.href)
                ) {
                  const context =
                    scenario.kind === "inline"
                      ? {
                          broken: {
                            "@id": "https://example.com/ns#broken",
                            "@type": "not-an-absolute-iri",
                          },
                        }
                      : scenario.kind === "url"
                        ? "http://["
                        : contextUrl;
                  document["@context"] = [document["@context"], context].flat();
                }
                return Promise.resolve({
                  contextUrl: null,
                  documentUrl: resource,
                  document,
                });
              },
              async contextLoader(resource) {
                if (scenario.kind === "url" && resource === "http://[") {
                  const loader = getDocumentLoader();
                  return await (
                    scenario.wrapped
                      ? wrapContextLoaderForJsonLd(loader)
                      : loader
                  )(resource);
                }
                if (scenario.kind === "wrapped" && resource === contextUrl) {
                  return await wrapContextLoaderForJsonLd(() =>
                    Promise.reject(scenario.error),
                  )(resource);
                }
                if (resource !== contextUrl) {
                  return await mockDocumentLoader(resource);
                }
                contextLoads++;
                if (
                  !recovered &&
                  "error" in scenario &&
                  (!("fallback" in scenario) || contextLoads > 1)
                )
                  throw scenario.error;
                return {
                  contextUrl: null,
                  documentUrl: resource,
                  document:
                    !recovered && "document" in scenario
                      ? scenario.document
                      : { "@context": {} },
                };
              },
              keyCache: {
                get: (id) => Promise.resolve(cache[id.href]),
                set(id, value) {
                  cache[id.href] = value;
                  return Promise.resolve();
                },
                getFetchError: () => Promise.resolve(fetchError),
                setFetchError(_id: URL, error: FetchKeyErrorResult | null) {
                  fetchError = error ?? undefined;
                  return Promise.resolve();
                },
              },
            };
            const lookup = () =>
              fetchKey<CryptographicKey | Multikey>(keyId, cls, options);
            if (scenario.kind === "programming" && "error" in scenario) {
              assertStrictEquals(await assertRejects(lookup), scenario.error);
              assertEquals(cache, {});
              assertStrictEquals(
                await assertRejects(() =>
                  fetchKeyDetailed<CryptographicKey | Multikey>(
                    keyId,
                    cls,
                    options,
                  ),
                ),
                scenario.error,
              );
              assertEquals(cache, {});
              return;
            }
            assertEquals(await lookup(), { key: null, cached: false });
            if (scenario.kind === "transport") {
              const counter = recorder.getMeasurement("activitypub.key.lookup");
              const duration = recorder.getMeasurement(
                "activitypub.key.lookup.duration",
              );
              const status =
                scenario.error instanceof FetchError
                  ? scenario.error.response?.status
                  : undefined;
              const expected =
                status != null
                  ? "error"
                  : scenario.error instanceof TypeError ||
                      scenario.error instanceof FetchError ||
                      (scenario.error instanceof Error &&
                        scenario.error.name === "AbortError")
                    ? "network_error"
                    : "error";
              assertEquals(
                counter?.attributes["activitypub.lookup.result"],
                expected,
              );
              assertEquals(
                duration?.attributes["activitypub.lookup.result"],
                expected,
              );
              assertEquals(
                counter?.attributes["http.response.status_code"],
                status,
              );
            }
            assertEquals(cache, { [keyId.href]: null });
            const detailed = await fetchKeyDetailed<
              CryptographicKey | Multikey
            >(keyId, cls, options);
            assertEquals(detailed.cached, true);
            if (scenario.kind === "transport" || scenario.kind === "wrapped") {
              assert(detailed.fetchError != null);
              if (
                scenario.error instanceof FetchError &&
                scenario.error.response != null
              ) {
                assert("status" in detailed.fetchError);
                assertEquals(detailed.fetchError.status, 503);
                assertEquals(
                  await detailed.fetchError.response.text(),
                  "unavailable",
                );
              } else {
                assert("error" in detailed.fetchError);
                assertStrictEquals(detailed.fetchError.error, scenario.error);
              }
            } else {
              assertEquals(detailed.fetchError, undefined);
            }
            const previousLoads = contextLoads;
            assertEquals(await lookup(), { key: null, cached: true });
            assertEquals(contextLoads, previousLoads);
            delete cache[keyId.href];
            fetchError = undefined;
            const fresh = await fetchKeyDetailed<CryptographicKey | Multikey>(
              keyId,
              cls,
              options,
            );
            assertEquals(fresh.cached, false);
            assertEquals(fresh.key, null);
            if (scenario.kind === "transport" || scenario.kind === "wrapped") {
              assert(fresh.fetchError != null);
              if (
                scenario.error instanceof FetchError &&
                scenario.error.response != null
              ) {
                assert("status" in fresh.fetchError);
                assertEquals(fresh.fetchError.status, 503);
                assertEquals(
                  await fresh.fetchError.response.text(),
                  "unavailable",
                );
              } else {
                assert("error" in fresh.fetchError);
                assertStrictEquals(fresh.fetchError.error, scenario.error);
              }
            } else {
              assertEquals(fresh.fetchError, undefined);
            }
            if (scenario.kind === "transport") {
              // An expired negative cache entry must allow the loader to recover.
              delete cache[keyId.href];
              recovered = true;
              const result = await lookup();
              assertEquals(result.cached, false);
              assertEquals(result.key?.id, keyId);
              assert(result.key?.publicKey != null);
            }
          },
        );
      }
    });
  }
}

test("fetchKey() rejects a key whose owner does not link back", async () => {
  // Both sides of the `owner` claim are written by the same host, so the
  // claim is only worth what the named owner's own document says.  Neither
  // impersonated actor below lists the attacker's key.
  // See GHSA-q9f8-5hc7-898f.
  const keyId = "https://attacker.example/key";
  const keyDocument = (await rsaPublicKey1.toJsonLd({
    contextLoader: mockDocumentLoader,
  })) as Record<string, unknown>;
  const serveKeyOwnedBy = (owner: string): FetchKeyOptions => ({
    documentLoader(resource) {
      if (resource === keyId) {
        return Promise.resolve({
          contextUrl: null,
          documentUrl: resource,
          document: { ...keyDocument, id: keyId, owner },
        });
      }
      return mockDocumentLoader(resource);
    },
    contextLoader: mockDocumentLoader,
  });

  assertEquals(
    await fetchKey(
      keyId,
      CryptographicKey,
      serveKeyOwnedBy("https://example.com/person"),
    ),
    { key: null, cached: false },
  );
  // The impersonated actor does not even have to be resolvable.
  assertEquals(
    await fetchKey(
      keyId,
      CryptographicKey,
      serveKeyOwnedBy("https://impersonated.invalid/users/victim"),
    ),
    { key: null, cached: false },
  );
});

test("fetchKey() rejects a Multikey whose controller does not link back", async () => {
  const keyId = "https://attacker.example/multikey";
  const keyDocument = (await ed25519Multikey.toJsonLd({
    contextLoader: mockDocumentLoader,
  })) as Record<string, unknown>;
  const options: FetchKeyOptions = {
    documentLoader(resource) {
      if (resource === keyId) {
        return Promise.resolve({
          contextUrl: null,
          documentUrl: resource,
          document: {
            ...keyDocument,
            id: keyId,
            controller: "https://example.com/person2",
          },
        });
      }
      return mockDocumentLoader(resource);
    },
    contextLoader: mockDocumentLoader,
  };
  assertEquals(await fetchKey(keyId, Multikey, options), {
    key: null,
    cached: false,
  });
});

test("fetchKey() rejects an actor document from another origin", async () => {
  // A key document dressed up as somebody else's actor document.  The key it
  // carries shares that actor's origin, so the vocabulary trusts it as
  // embedded and never fetches it; the fragmentless key id then takes the
  // single-key fallback below, and the attacker's key comes back attributed
  // to the impersonated actor.  Only the host that serves an actor id can
  // speak for it.  See GHSA-q9f8-5hc7-898f.
  const keyId = "https://attacker.example/key";
  const impersonated = "https://example.com/person";
  const { publicKeyPem } = (await rsaPublicKey1.toJsonLd({
    contextLoader: mockDocumentLoader,
  })) as { publicKeyPem: string };
  const options: FetchKeyOptions = {
    documentLoader(resource) {
      if (resource === keyId) {
        return Promise.resolve({
          contextUrl: null,
          documentUrl: resource,
          document: {
            "@context": [
              "https://www.w3.org/ns/activitystreams",
              "https://w3id.org/security/v1",
            ],
            id: impersonated,
            type: "Person",
            publicKey: [
              {
                id: `${impersonated}#main-key`,
                type: "CryptographicKey",
                owner: impersonated,
                publicKeyPem,
              },
            ],
          },
        });
      }
      return mockDocumentLoader(resource);
    },
    contextLoader: mockDocumentLoader,
  };
  assertEquals(await fetchKey(keyId, CryptographicKey, options), {
    key: null,
    cached: false,
  });
});

test("fetchKey() rejects a key that disowns the actor document holding it", async () => {
  // The document is the attacker's own actor document, on the attacker's own
  // origin, but the key inside it points its `owner` at somebody else.
  const actorId = "https://attacker.example/actor";
  const keyId = `${actorId}#main-key`;
  const { publicKeyPem } = (await rsaPublicKey1.toJsonLd({
    contextLoader: mockDocumentLoader,
  })) as { publicKeyPem: string };
  const options: FetchKeyOptions = {
    documentLoader(resource) {
      if (resource === keyId || resource === actorId) {
        return Promise.resolve({
          contextUrl: null,
          documentUrl: resource,
          document: {
            "@context": [
              "https://www.w3.org/ns/activitystreams",
              "https://w3id.org/security/v1",
            ],
            id: actorId,
            type: "Person",
            publicKey: [
              {
                id: keyId,
                type: "CryptographicKey",
                owner: "https://example.com/person",
                publicKeyPem,
              },
            ],
          },
        });
      }
      return mockDocumentLoader(resource);
    },
    contextLoader: mockDocumentLoader,
  };
  assertEquals(await fetchKey(keyId, CryptographicKey, options), {
    key: null,
    cached: false,
  });
});

test("fetchKey() records the owner its actor document establishes", async () => {
  const options: FetchKeyOptions = {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  };
  // The key is listed by the actor document it came from but declares no
  // owner of its own.  That single fetch settles the question, so the answer
  // is recorded on the key instead of being left for every caller to redo.
  const { key } = await fetchKey(
    "https://example.com/users/handle#main-key",
    CryptographicKey,
    options,
  );
  assertEquals(key?.ownerId, new URL("https://example.com/users/handle"));
});

test("fetchKey() accepts a key document that leaves its id implicit", async () => {
  const keyId = "https://example.com/key";
  const keyDocument = (await rsaPublicKey1.toJsonLd({
    contextLoader: mockDocumentLoader,
  })) as Record<string, unknown>;
  delete keyDocument.id;
  const options: FetchKeyOptions = {
    documentLoader(resource) {
      if (resource === keyId) {
        return Promise.resolve({
          contextUrl: null,
          documentUrl: resource,
          document: keyDocument,
        });
      }
      return mockDocumentLoader(resource);
    },
    contextLoader: mockDocumentLoader,
  };
  const { key } = await fetchKey(keyId, CryptographicKey, options);
  // The URL it was fetched from stands in for the id the document left out,
  // which is what its owner links back to.
  assertEquals(key?.id, new URL(keyId));
  assertEquals(key?.ownerId, new URL("https://example.com/person"));
  assert(key?.publicKey != null);
});

test("fetchKey() records the controller an actor document establishes", async () => {
  const actorId = "https://example.com/multikey-actor";
  const keyId = `${actorId}#assertion`;
  const { publicKeyMultibase } = (await ed25519Multikey.toJsonLd({
    contextLoader: mockDocumentLoader,
  })) as { publicKeyMultibase: string };
  const options: FetchKeyOptions = {
    documentLoader(resource) {
      if (resource === actorId || resource === keyId) {
        return Promise.resolve({
          contextUrl: null,
          documentUrl: actorId,
          document: {
            "@context": [
              "https://www.w3.org/ns/activitystreams",
              "https://w3id.org/security/v1",
              "https://w3id.org/security/multikey/v1",
              "https://w3id.org/security/data-integrity/v1",
              "https://www.w3.org/ns/did/v1",
            ],
            id: actorId,
            type: "Person",
            assertionMethod: [
              { id: keyId, type: "Multikey", publicKeyMultibase },
            ],
          },
        });
      }
      return mockDocumentLoader(resource);
    },
    contextLoader: mockDocumentLoader,
  };
  // The same as for a CryptographicKey, but reached through `controller` and
  // `assertionMethod`, which is what the Object Integrity Proof path reads.
  const { key } = await fetchKey(keyId, Multikey, options);
  assertEquals(key?.controllerId, new URL(actorId));
  assert(key?.publicKey != null);
});

test("fetchKey() does not use omitted actor keys for lookup or fallback", async () => {
  const actorId = "https://example.com/actor";
  const supportedId = `${actorId}#current`;
  const unsupportedId = `${actorId}#future`;
  const supported = (await ed25519Multikey
    .clone({
      id: new URL(supportedId),
      controller: new URL(actorId),
    })
    .toJsonLd({ contextLoader: mockDocumentLoader })) as Record<
    string,
    unknown
  >;
  const unsupported = {
    ...supported,
    id: unsupportedId,
    publicKeyMultibase: "ukCQA",
  };
  const optionsFor = (assertionMethod: unknown[]): FetchKeyOptions => ({
    documentLoader(resource) {
      if ([actorId, supportedId, unsupportedId].includes(resource)) {
        return Promise.resolve({
          contextUrl: null,
          documentUrl: actorId,
          document: {
            "@context": [
              "https://www.w3.org/ns/activitystreams",
              "https://w3id.org/security/multikey/v1",
              "https://www.w3.org/ns/did/v1",
            ],
            id: actorId,
            type: "Person",
            assertionMethod,
          },
        });
      }
      return mockDocumentLoader(resource);
    },
    contextLoader: mockDocumentLoader,
  });
  for (const keys of [
    [supported, unsupported],
    [unsupported, supported],
  ]) {
    const options = optionsFor(keys);
    assertEquals(
      (await fetchKey(supportedId, Multikey, options)).key?.id?.href,
      supportedId,
    );
    assertEquals((await fetchKey(unsupportedId, Multikey, options)).key, null);
    assertEquals((await fetchKey(actorId, Multikey, options)).key, null);
  }
  assertEquals(
    (await fetchKey(unsupportedId, Multikey, optionsFor([unsupported]))).key,
    null,
  );
  assertEquals(
    (await fetchKey(actorId, Multikey, optionsFor([supported]))).key?.id?.href,
    supportedId,
  );
});

test("fetchKey() rejects a key whose owner redirects to another actor", async () => {
  // Alice's actor id on victim.example redirects to Mallory's actor document
  // on evil.example, which lists Mallory's standalone key.  That key names
  // Alice as its owner.  The document the owner id leads to has to be
  // Alice's own, not whatever actor the redirect ends at.
  // See GHSA-8863-8468-7hq7.
  const keyId = "https://evil.example/keys/1";
  const victim = "https://victim.example/users/alice";
  const mallory = "https://evil.example/users/mallory";
  const { publicKeyPem } = (await rsaPublicKey3.toJsonLd({
    contextLoader: mockDocumentLoader,
  })) as { publicKeyPem: string };
  const cache: Record<string, CryptographicKey | Multikey | null> = {};
  const options: FetchKeyOptions = {
    documentLoader(resource) {
      if (resource === keyId) {
        return Promise.resolve({
          contextUrl: null,
          documentUrl: resource,
          document: {
            "@context": "https://w3id.org/security/v1",
            id: keyId,
            type: "CryptographicKey",
            owner: victim,
            publicKeyPem,
          },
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
            ],
            id: mallory,
            type: "Person",
            publicKey: keyId,
          },
        });
      }
      return mockDocumentLoader(resource);
    },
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
  assertEquals(await fetchKey(keyId, CryptographicKey, options), {
    key: null,
    cached: false,
  });
  // The forged ownership must not survive in the key cache either.
  assertEquals(cache, { [keyId]: null });
});

test("fetchKey() rejects a key whose owner resolves to another actor on the same origin", async () => {
  // No redirect at all: the server at Alice's id serves Bob's document
  // directly, under Alice's URL.  The origin check alone cannot tell the two
  // apart, since both actors live on victim.example.
  // See GHSA-8863-8468-7hq7.
  const keyId = "https://victim.example/keys/bob";
  const victim = "https://victim.example/users/alice";
  const bob = "https://victim.example/users/bob";
  const { publicKeyPem } = (await rsaPublicKey3.toJsonLd({
    contextLoader: mockDocumentLoader,
  })) as { publicKeyPem: string };
  const options: FetchKeyOptions = {
    documentLoader(resource) {
      if (resource === keyId) {
        return Promise.resolve({
          contextUrl: null,
          documentUrl: resource,
          document: {
            "@context": "https://w3id.org/security/v1",
            id: keyId,
            type: "CryptographicKey",
            owner: victim,
            publicKeyPem,
          },
        });
      }
      if (resource === victim || resource === bob) {
        return Promise.resolve({
          contextUrl: null,
          documentUrl: resource,
          document: {
            "@context": [
              "https://www.w3.org/ns/activitystreams",
              "https://w3id.org/security/v1",
            ],
            id: bob,
            type: "Person",
            publicKey: keyId,
          },
        });
      }
      return mockDocumentLoader(resource);
    },
    contextLoader: mockDocumentLoader,
  };
  assertEquals(await fetchKey(keyId, CryptographicKey, options), {
    key: null,
    cached: false,
  });
});

test("fetchKey() rejects a Multikey whose controller redirects to another actor", async () => {
  // The Object Integrity Proofs counterpart: a Multikey whose `controller`
  // is Alice, while Alice's id leads to Mallory's document, which lists the
  // key as an `assertionMethod`.  See GHSA-8863-8468-7hq7.
  const keyId = "https://evil.example/keys/ed25519";
  const victim = "https://victim.example/users/alice";
  const mallory = "https://evil.example/users/mallory";
  const multikeyDocument = (await ed25519Multikey.toJsonLd({
    contextLoader: mockDocumentLoader,
  })) as Record<string, unknown>;
  const options: FetchKeyOptions = {
    documentLoader(resource) {
      if (resource === keyId) {
        return Promise.resolve({
          contextUrl: null,
          documentUrl: resource,
          document: { ...multikeyDocument, id: keyId, controller: victim },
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
            assertionMethod: [keyId],
          },
        });
      }
      return mockDocumentLoader(resource);
    },
    contextLoader: mockDocumentLoader,
  };
  assertEquals(await fetchKey(keyId, Multikey, options), {
    key: null,
    cached: false,
  });
});

test("fetchKey() accepts an owner whose document URL differs from its id", async () => {
  // A loader may legitimately end up at a different URL than the one it was
  // asked for—a content-negotiation redirect to a .json representation, for
  // instance.  What matters is that the document's `id` is the actor that
  // was requested, not where the bytes came from.
  const keyId = "https://victim.example/keys/alice";
  const alice = "https://victim.example/users/alice";
  const { publicKeyPem } = (await rsaPublicKey3.toJsonLd({
    contextLoader: mockDocumentLoader,
  })) as { publicKeyPem: string };
  const options: FetchKeyOptions = {
    documentLoader(resource) {
      if (resource === keyId) {
        return Promise.resolve({
          contextUrl: null,
          documentUrl: resource,
          document: {
            "@context": "https://w3id.org/security/v1",
            id: keyId,
            type: "CryptographicKey",
            owner: alice,
            publicKeyPem,
          },
        });
      }
      if (resource === alice) {
        return Promise.resolve({
          contextUrl: null,
          documentUrl: `${alice}.json`,
          document: {
            "@context": [
              "https://www.w3.org/ns/activitystreams",
              "https://w3id.org/security/v1",
            ],
            id: alice,
            type: "Person",
            publicKey: keyId,
          },
        });
      }
      return mockDocumentLoader(resource);
    },
    contextLoader: mockDocumentLoader,
  };
  const { key, cached } = await fetchKey(keyId, CryptographicKey, options);
  assertFalse(cached);
  assertEquals(key?.id, new URL(keyId));
  assertEquals(key?.ownerId, new URL(alice));
});

test("fetchKey() rejects an owner reached through a normalization redirect", async () => {
  // Intended behavior, not an oversight: a server that canonicalizes actor
  // URLs (here, /users/Alice redirecting to /users/alice) cannot have a key
  // confirmed through the non-canonical form.  There is no way to tell a
  // same-account normalization apart from a redirect to another actor, so
  // keys have to name the canonical id as their owner.
  // See GHSA-8863-8468-7hq7.
  const keyId = "https://victim.example/keys/alice";
  const canonical = "https://victim.example/users/alice";
  const nonCanonical = "https://victim.example/users/Alice";
  const { publicKeyPem } = (await rsaPublicKey3.toJsonLd({
    contextLoader: mockDocumentLoader,
  })) as { publicKeyPem: string };
  const options: FetchKeyOptions = {
    documentLoader(resource) {
      if (resource === keyId) {
        return Promise.resolve({
          contextUrl: null,
          documentUrl: resource,
          document: {
            "@context": "https://w3id.org/security/v1",
            id: keyId,
            type: "CryptographicKey",
            owner: nonCanonical,
            publicKeyPem,
          },
        });
      }
      if (resource === canonical || resource === nonCanonical) {
        return Promise.resolve({
          contextUrl: null,
          documentUrl: canonical,
          document: {
            "@context": [
              "https://www.w3.org/ns/activitystreams",
              "https://w3id.org/security/v1",
            ],
            id: canonical,
            type: "Person",
            publicKey: keyId,
          },
        });
      }
      return mockDocumentLoader(resource);
    },
    contextLoader: mockDocumentLoader,
  };
  assertEquals(await fetchKey(keyId, CryptographicKey, options), {
    key: null,
    cached: false,
  });
});
