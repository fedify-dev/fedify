import {
  createTestMeterProvider,
  createTestTracerProvider,
  mockDocumentLoader,
  test,
} from "@fedify/fixture";
import type { CryptographicKey, Multikey } from "@fedify/vocab";
import {
  type DocumentLoader,
  type DocumentLoaderOptions,
  exportSpki,
  FetchError,
  getDocumentLoader,
  NonPublicAccessError,
  UrlError,
} from "@fedify/vocab-runtime";
import {
  openDirectFetch,
  openPublicFetch,
  type PublicFetchSession,
} from "@fedify/vocab-runtime/internal";
import { configure, type LogRecord, reset } from "@logtape/logtape";
import {
  assert,
  assertEquals,
  assertExists,
  assertFalse,
  assertGreaterOrEqual,
  assertRejects,
  assertStringIncludes,
  assertThrows,
} from "@std/assert";
import { encodeBase64 } from "byte-encodings/base64";
import fetchMock from "fetch-mock";
import {
  ed25519PrivateKey,
  ed25519PublicKey,
  rsaPrivateKey2,
  rsaPrivateKey3,
  rsaPublicKey1,
  rsaPublicKey2,
  rsaPublicKey5,
} from "../testing/keys.ts";
import {
  createRfc9421SignatureBase,
  doubleKnock,
  doubleKnockScoped,
  formatRfc9421Signature,
  formatRfc9421SignatureParameters,
  type HttpMessageSignaturesSpec,
  listRequestSignatures,
  parseRfc9421Signature,
  parseRfc9421SignatureInput,
  selectRequestSignature,
  signRequest,
  timingSafeEqual,
  verifyRequest,
  verifyRequestDetailed,
  type VerifyRequestOptions,
} from "./http.ts";
import { KvKeyCache } from "../federation/keycache.ts";
import { MemoryKvStore } from "../federation/kv.ts";
import { createAuthenticatedDocumentLoader } from "../utils/docloader.ts";
import {
  exportJwk,
  type FetchErrorMetadataCache,
  type KeyCache,
} from "./key.ts";

test("signRequest() [draft-cavage]", async () => {
  const request = new Request("https://example.com/", {
    method: "POST",
    body: "Hello, world!",
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      Accept: "text/plain",
    },
  });
  const signed = await signRequest(
    request,
    rsaPrivateKey2,
    new URL("https://example.com/key2"),
  );
  assertEquals(
    await verifyRequest(signed, {
      contextLoader: mockDocumentLoader,
      documentLoader: mockDocumentLoader,
    }),
    rsaPublicKey2,
  );
});

test("verifyRequest() [draft-cavage]", async () => {
  const request = new Request("https://example.com/", {
    method: "POST",
    body: "Hello, world!",
    headers: {
      Accept: "text/plain",
      "Content-Type": "text/plain; charset=utf-8",
      Date: "Tue, 05 Mar 2024 07:49:44 GMT",
      Digest: "sha-256=MV9b23bQeMQ7isAGTkoBZGErH853yGk0W/yUx1iU7dM=",
      Signature:
        'keyId="https://example.com/key",' +
        'headers="(request-target) accept content-type date digest host",' +
        // cSpell: disable
        'signature="ZDeMzjBKPfJvkv4QaxAdOQxKCJ96pOzOCFhhGgGnlsw4N80oN4GEZ/n8n' +
        "NKjpoW95Bcs8N0dZVSQHj3g08AReKIOXpun0tgmaWGKRcRT4kEhAW+uP1wVZPbuOIvVC" +
        "EhMYv6+SbnttgX0GvN365BTZpxh7+gRrRC4mns5qV69cv45I5iJB0aw24GJW9u7lUAm6" +
        "yDEh4N0aXfNqNRq3LHiuPqlDzSenfXbHr0UnAMaGuI4v9/uflu/jNi3hRX4Y/T+ngM1z" +
        "vLvi/BjKK4I1rh520qnkrWpxz9ikLCjIMO7Dwh1nOsPzrZE2t43XHD3evdvm1RM5Ppes" +
        '+M6DrfkfQuUBw=="', // cSpell: enable
    },
  });
  const cache: Record<string, CryptographicKey | Multikey | null> = {};
  const options: VerifyRequestOptions = {
    contextLoader: mockDocumentLoader,
    documentLoader: mockDocumentLoader,
    currentTime: Temporal.Instant.from("2024-03-05T07:49:44Z"),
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
  let key = await verifyRequest(request, options);
  assertEquals(key, rsaPublicKey1);
  assertEquals(cache, { "https://example.com/key": rsaPublicKey1 });
  cache["https://example.com/key"] = rsaPublicKey2;
  key = await verifyRequest(request, options);
  assertEquals(key, rsaPublicKey1);
  assertEquals(cache, { "https://example.com/key": rsaPublicKey1 });

  assertEquals(
    await verifyRequest(new Request("https://example.com/"), {
      documentLoader: mockDocumentLoader,
      contextLoader: mockDocumentLoader,
    }),
    null,
  );
  assertEquals(
    await verifyRequest(
      new Request("https://example.com/", {
        headers: { Date: "Tue, 05 Mar 2024 07:49:44 GMT" },
      }),
      { documentLoader: mockDocumentLoader, contextLoader: mockDocumentLoader },
    ),
    null,
  );
  assertEquals(
    await verifyRequest(
      new Request("https://example.com/", {
        method: "POST",
        headers: {
          Date: "Tue, 05 Mar 2024 07:49:44 GMT",
          Signature: "asdf",
        },
      }),
      { documentLoader: mockDocumentLoader, contextLoader: mockDocumentLoader },
    ),
    null,
  );
  assertEquals(
    await verifyRequest(
      new Request("https://example.com/", {
        method: "POST",
        headers: {
          Date: "Tue, 05 Mar 2024 07:49:44 GMT",
          Signature: "asdf",
          Digest: "invalid",
        },
        body: "",
      }),
      { documentLoader: mockDocumentLoader, contextLoader: mockDocumentLoader },
    ),
    null,
  );
  assertEquals(
    await verifyRequest(
      new Request("https://example.com/", {
        method: "POST",
        headers: {
          Date: "Tue, 05 Mar 2024 07:49:44 GMT",
          Signature: "asdf",
          Digest: "sha-256=MV9b23bQeMQ7isAGTkoBZGErH853yGk0W/yUx1iU7dM=",
        },
        body: "",
      }),
      { documentLoader: mockDocumentLoader, contextLoader: mockDocumentLoader },
    ),
    null,
  );
  assertEquals(
    await verifyRequest(request, {
      documentLoader: mockDocumentLoader,
      contextLoader: mockDocumentLoader,
      currentTime: Temporal.Instant.from("2024-03-05T06:49:43.9999Z"),
    }),
    null,
  );
  assertEquals(
    await verifyRequest(request, {
      documentLoader: mockDocumentLoader,
      contextLoader: mockDocumentLoader,
      currentTime: Temporal.Instant.from("2024-03-05T07:49:13.9999Z"),
      timeWindow: { seconds: 30 },
    }),
    null,
  );
  assertEquals(
    await verifyRequest(request, {
      documentLoader: mockDocumentLoader,
      contextLoader: mockDocumentLoader,
      currentTime: Temporal.Instant.from("2024-03-05T08:49:44.0001Z"),
    }),
    null,
  );
  assertEquals(
    await verifyRequest(request, {
      documentLoader: mockDocumentLoader,
      contextLoader: mockDocumentLoader,
      currentTime: Temporal.Instant.from("2024-03-05T07:50:14.0001Z"),
      timeWindow: { seconds: 30 },
    }),
    null,
  );
  assertEquals(
    await verifyRequest(request, {
      documentLoader: mockDocumentLoader,
      contextLoader: mockDocumentLoader,
      currentTime: Temporal.Instant.from("2024-01-01T00:00:00.0000Z"),
      timeWindow: false,
    }),
    rsaPublicKey1,
  );
  assertEquals(
    await verifyRequest(request, {
      documentLoader: mockDocumentLoader,
      contextLoader: mockDocumentLoader,
      currentTime: Temporal.Instant.from("2025-01-01T00:00:00.0000Z"),
      timeWindow: false,
    }),
    rsaPublicKey1,
  );

  const request2 = new Request("https://c27a97f98d5f.ngrok.app/i/inbox", {
    method: "POST",
    body: '{"@context":["https://www.w3.org/ns/activitystreams","https://w3id.org/security/v1"],"actor":"https://oeee.cafe/ap/users/3609fd4e-d51d-4db8-9f04-4189815864dd","object":{"actor":"https://c27a97f98d5f.ngrok.app/i","object":"https://oeee.cafe/ap/users/3609fd4e-d51d-4db8-9f04-4189815864dd","type":"Follow","id":"https://c27a97f98d5f.ngrok.app/i#follows/https://oeee.cafe/ap/users/3609fd4e-d51d-4db8-9f04-4189815864dd"},"type":"Accept","id":"https://oeee.cafe/objects/0fc2608f-5660-4b91-b8c7-63c0c2ac2e20"}',
    headers: {
      Host: "c27a97f98d5f.ngrok.app",
      "Content-Type": "application/activity+json",
      Date: "Mon, 25 Aug 2025 12:58:14 GMT",
      Digest: "SHA-256=YZyjeVQW5GwliJowASkteBJhFBTq3eQk/AMqRETc//A=",
      Signature:
        'keyId="https://oeee.cafe/ap/users/3609fd4e-d51d-4db8-9f04-4189815864dd#main-key",algorithm="hs2019",created="1756126694",expires="1756130294",headers="(request-target) (created) (expires) content-type date digest host",signature="XFb0jl2uMhE7RhbneE9sK9Zls2qZec8iy6+9O8UgDQeBGJThORFLjXKlps4QO1WAf1YSVB/i5aV6yF+h73Lm3ZiuAJDx1h+00iLsxoYuIw1CZvF0V2jELoo3sQ2/ZzqeoO6H5TbK7tKnU+ulFAPTuJgjIvPwYl11OMRouVS34NiaHP9Yx9pU813TLv37thG/hUKanyq8kk0IJWtDWteY/zxDvzoe7VOkBXVBHslMyrNAI/5JGulVQAQp/E61dJAhTHHIyGxkc/7iutWFZuqFXIiPJ9KR2OuKDj/B32hEzlsf5xH/CjqOJPIg1qMK8FzDiALCq6zjiKIBEnW8HQc/hQ=="',
    },
  });
  const options2: VerifyRequestOptions = {
    ...options,
    currentTime: Temporal.Instant.from("2025-08-25T12:58:14Z"),
  };
  assert((await verifyRequest(request2, options2)) != null);
});

test("verifyRequestDetailed() classifies malformed signatures as invalid", async () => {
  const draftMissingKeyId = await verifyRequestDetailed(
    new Request("https://example.com/", {
      method: "POST",
      headers: {
        Date: "Tue, 05 Mar 2024 07:49:44 GMT",
        Digest: "sha-256=47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=",
        Signature: 'headers="(request-target) date digest",signature="AAAA"',
      },
      body: "",
    }),
    {
      documentLoader: mockDocumentLoader,
      contextLoader: mockDocumentLoader,
    },
  );
  assertFalse(draftMissingKeyId.verified);
  assertEquals(draftMissingKeyId.reason.type, "invalidSignature");
  assertFalse("keyId" in draftMissingKeyId.reason);

  const draftInvalidKeyId = await verifyRequestDetailed(
    new Request("https://example.com/", {
      method: "POST",
      headers: {
        Date: "Tue, 05 Mar 2024 07:49:44 GMT",
        Digest: "sha-256=47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=",
        Signature:
          'keyId="not a url",headers="(request-target) date digest",' +
          'signature="AAAA"',
      },
      body: "",
    }),
    {
      documentLoader: mockDocumentLoader,
      contextLoader: mockDocumentLoader,
    },
  );
  assertFalse(draftInvalidKeyId.verified);
  assertEquals(draftInvalidKeyId.reason.type, "invalidSignature");
  assertFalse("keyId" in draftInvalidKeyId.reason);

  const rfcMissingKeyId = await verifyRequestDetailed(
    new Request("https://example.com/api/resource", {
      method: "GET",
      headers: {
        Host: "example.com",
        Date: "Tue, 05 Mar 2024 07:49:44 GMT",
        "Signature-Input":
          'sig1=("@method" "@target-uri" "@authority");created=1709626184',
        Signature: "sig1=:AAAA:",
      },
    }),
    {
      documentLoader: mockDocumentLoader,
      contextLoader: mockDocumentLoader,
      spec: "rfc9421",
    },
  );
  assertFalse(rfcMissingKeyId.verified);
  assertEquals(rfcMissingKeyId.reason.type, "invalidSignature");
  assertFalse("keyId" in rfcMissingKeyId.reason);
});

test("verifyRequestDetailed() records failure details on span", async () => {
  const [tracerProvider, exporter] = createTestTracerProvider();
  const keyId = new URL("https://gone.example/actors/alice#main-key");
  const request = await signRequest(
    new Request("https://example.com/inbox", {
      method: "POST",
      headers: {
        "Content-Type": "application/activity+json",
        accept: "application/ld+json",
      },
      body: JSON.stringify({
        "@context": "https://www.w3.org/ns/activitystreams",
        type: "Create",
        actor: "https://gone.example/actors/alice",
      }),
    }),
    rsaPrivateKey2,
    keyId,
  );

  const result = await verifyRequestDetailed(request, {
    tracerProvider,
    contextLoader: mockDocumentLoader,
    documentLoader(url) {
      if (url === keyId.href) {
        throw new FetchError(
          keyId,
          `HTTP 410: ${keyId.href}`,
          new Response(null, { status: 410 }),
        );
      }
      return mockDocumentLoader(url);
    },
  });

  assertFalse(result.verified);
  const spans = exporter.getSpans("http_signatures.verify");
  assertEquals(spans.length, 1);
  const span = spans[0];
  assertEquals(span.attributes["http_signatures.verified"], false);
  assertEquals(
    span.attributes["http_signatures.failure_reason"],
    "keyFetchError",
  );
  assertEquals(span.attributes["http_signatures.key_id"], keyId.href);
  assertEquals(span.attributes["http_signatures.key_fetch_status"], 410);
});

test("verifyRequestDetailed() records verification duration metric", async (t) => {
  const buildSignedRequest = (
    spec?: HttpMessageSignaturesSpec,
  ): Promise<Request> =>
    signRequest(
      new Request("https://example.com/inbox", {
        method: "POST",
        headers: {
          "Content-Type": "application/activity+json",
          accept: "application/ld+json",
        },
        body: JSON.stringify({
          "@context": "https://www.w3.org/ns/activitystreams",
          type: "Create",
          actor: "https://example.com/key2",
        }),
      }),
      rsaPrivateKey2,
      new URL("https://example.com/key2"),
      { spec },
    );

  await t.step("verified path emits one measurement", async () => {
    const [meterProvider, recorder] = createTestMeterProvider();
    const request = await buildSignedRequest();

    const result = await verifyRequestDetailed(request, {
      contextLoader: mockDocumentLoader,
      documentLoader: mockDocumentLoader,
      meterProvider,
    });
    assert(result.verified);

    const measurements = recorder.getMeasurements(
      "activitypub.signature.verification.duration",
    );
    assertEquals(measurements.length, 1);
    const measurement = measurements[0];
    assertEquals(measurement.type, "histogram");
    assertGreaterOrEqual(measurement.value, 0);
    assertEquals(measurement.attributes["activitypub.signature.kind"], "http");
    assertEquals(
      measurement.attributes["activitypub.signature.result"],
      "verified",
    );
    assertEquals(
      measurement.attributes["http_signatures.algorithm"],
      "rsa-sha256",
    );
    assertFalse("http_signatures.failure_reason" in measurement.attributes);

    // The HTTP draft-cavage verifier must also forward `meterProvider`
    // through to `fetchKeyDetailed` so the generic
    // `activitypub.key.lookup*` metrics land on the test provider rather
    // than the global default.
    const keyLookups = recorder.getMeasurements("activitypub.key.lookup");
    assertEquals(keyLookups.length, 1);
    assertEquals(
      keyLookups[0].attributes["activitypub.lookup.kind"],
      "public_key",
    );
    assertEquals(
      keyLookups[0].attributes["activitypub.lookup.result"],
      "fetched",
    );
  });

  await t.step("missing signature is recorded as result=missing", async () => {
    const [meterProvider, recorder] = createTestMeterProvider();
    const result = await verifyRequestDetailed(
      new Request("https://example.com/inbox", {
        method: "POST",
        headers: { "Content-Type": "application/activity+json" },
        body: "{}",
      }),
      {
        contextLoader: mockDocumentLoader,
        documentLoader: mockDocumentLoader,
        meterProvider,
      },
    );
    assertFalse(result.verified);
    assertEquals(result.reason.type, "noSignature");

    const measurements = recorder.getMeasurements(
      "activitypub.signature.verification.duration",
    );
    assertEquals(measurements.length, 1);
    assertEquals(
      measurements[0].attributes["activitypub.signature.kind"],
      "http",
    );
    assertEquals(
      measurements[0].attributes["activitypub.signature.result"],
      "missing",
    );
    assertFalse("http_signatures.failure_reason" in measurements[0].attributes);
  });

  await t.step(
    "invalid signature is recorded as result=rejected with failure_reason",
    async () => {
      const [meterProvider, recorder] = createTestMeterProvider();
      const result = await verifyRequestDetailed(
        new Request("https://example.com/", {
          method: "POST",
          headers: {
            Date: "Tue, 05 Mar 2024 07:49:44 GMT",
            Digest: "sha-256=47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=",
            Signature:
              'keyId="https://example.com/key2",' +
              'headers="(request-target) date digest",signature="AAAA"',
          },
          body: "",
        }),
        {
          documentLoader: mockDocumentLoader,
          contextLoader: mockDocumentLoader,
          meterProvider,
        },
      );
      assertFalse(result.verified);
      assertEquals(result.reason.type, "invalidSignature");

      const measurements = recorder.getMeasurements(
        "activitypub.signature.verification.duration",
      );
      assertEquals(measurements.length, 1);
      assertEquals(
        measurements[0].attributes["activitypub.signature.kind"],
        "http",
      );
      assertEquals(
        measurements[0].attributes["activitypub.signature.result"],
        "rejected",
      );
      assertEquals(
        measurements[0].attributes["http_signatures.failure_reason"],
        "invalidSignature",
      );
    },
  );

  await t.step(
    "key fetch failure is recorded as result=rejected with failure_reason=keyFetchError",
    async () => {
      const [meterProvider, recorder] = createTestMeterProvider();
      const keyId = new URL("https://gone.example/actors/alice#main-key");
      const request = await signRequest(
        new Request("https://example.com/inbox", {
          method: "POST",
          headers: {
            "Content-Type": "application/activity+json",
            accept: "application/ld+json",
          },
          body: JSON.stringify({
            "@context": "https://www.w3.org/ns/activitystreams",
            type: "Create",
            actor: "https://gone.example/actors/alice",
          }),
        }),
        rsaPrivateKey2,
        keyId,
      );

      const result = await verifyRequestDetailed(request, {
        contextLoader: mockDocumentLoader,
        documentLoader(url) {
          if (url === keyId.href) {
            throw new FetchError(
              keyId,
              `HTTP 410: ${keyId.href}`,
              new Response(null, { status: 410 }),
            );
          }
          return mockDocumentLoader(url);
        },
        meterProvider,
      });
      assertFalse(result.verified);
      assertEquals(result.reason.type, "keyFetchError");

      const measurements = recorder.getMeasurements(
        "activitypub.signature.verification.duration",
      );
      assertEquals(measurements.length, 1);
      assertEquals(
        measurements[0].attributes["activitypub.signature.result"],
        "rejected",
      );
      assertEquals(
        measurements[0].attributes["http_signatures.failure_reason"],
        "keyFetchError",
      );
    },
  );

  await t.step(
    "verifyRequest() wrapper emits exactly one measurement, not two",
    async () => {
      const [meterProvider, recorder] = createTestMeterProvider();
      const request = await buildSignedRequest();
      const key = await verifyRequest(request, {
        contextLoader: mockDocumentLoader,
        documentLoader: mockDocumentLoader,
        meterProvider,
      });
      assertExists(key);
      assertEquals(
        recorder.getMeasurements("activitypub.signature.verification.duration")
          .length,
        1,
      );
    },
  );

  await t.step("cached-key retry emits one measurement, not two", async () => {
    for (const spec of [
      "draft-cavage-http-signatures-12",
      "rfc9421",
    ] as const) {
      const [meterProvider, recorder] = createTestMeterProvider();
      // Prime the cache with a wrong key so the verifier fails with the
      // cached key and falls through to the fresh-fetch retry path; both
      // attempts must collapse to a single measurement.
      const cache: Record<string, CryptographicKey | Multikey | null> = {
        "https://example.com/key2": rsaPublicKey1,
      };
      const request = await buildSignedRequest(spec);
      const key = await verifyRequest(request, {
        contextLoader: mockDocumentLoader,
        documentLoader: mockDocumentLoader,
        meterProvider,
        keyCache: {
          get(keyId) {
            return Promise.resolve(cache[keyId.href]);
          },
          set(keyId, k) {
            cache[keyId.href] = k;
            return Promise.resolve();
          },
        } satisfies KeyCache,
      });
      assertExists(key, spec);
      assertEquals(
        recorder.getMeasurements("activitypub.signature.verification.duration")
          .length,
        1,
        spec,
      );
      // The cached key and the fresh one are looked up separately:
      assertEquals(
        recorder.getMeasurements("activitypub.signature.key_fetch.duration")
          .length,
        2,
        spec,
      );
    }
  });

  await t.step("key fetch records result=fetched on a cold cache", async () => {
    const [meterProvider, recorder] = createTestMeterProvider();
    const request = await buildSignedRequest();
    const key = await verifyRequest(request, {
      contextLoader: mockDocumentLoader,
      documentLoader: mockDocumentLoader,
      meterProvider,
    });
    assertExists(key);

    const measurements = recorder.getMeasurements(
      "activitypub.signature.key_fetch.duration",
    );
    assertEquals(measurements.length, 1);
    assertEquals(measurements[0].type, "histogram");
    assertGreaterOrEqual(measurements[0].value, 0);
    assertEquals(
      measurements[0].attributes["activitypub.signature.kind"],
      "http",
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
      const cache: Record<string, CryptographicKey | Multikey | null> = {
        "https://example.com/key2": rsaPublicKey2,
      };
      const request = await buildSignedRequest();
      const key = await verifyRequest(request, {
        contextLoader: mockDocumentLoader,
        documentLoader: mockDocumentLoader,
        meterProvider,
        keyCache: {
          get(keyId) {
            return Promise.resolve(cache[keyId.href]);
          },
          set(keyId, k) {
            cache[keyId.href] = k;
            return Promise.resolve();
          },
        } satisfies KeyCache,
      });
      assertExists(key);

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
    "key fetch records result=error when the remote key returns HTTP 410",
    async () => {
      const [meterProvider, recorder] = createTestMeterProvider();
      const keyId = new URL("https://gone.example/actors/alice#main-key");
      const request = await signRequest(
        new Request("https://example.com/inbox", {
          method: "POST",
          headers: {
            "Content-Type": "application/activity+json",
            accept: "application/ld+json",
          },
          body: "{}",
        }),
        rsaPrivateKey2,
        keyId,
      );
      const result = await verifyRequestDetailed(request, {
        contextLoader: mockDocumentLoader,
        documentLoader(url) {
          if (url === keyId.href) {
            throw new FetchError(
              keyId,
              `HTTP 410: ${keyId.href}`,
              new Response(null, { status: 410 }),
            );
          }
          return mockDocumentLoader(url);
        },
        meterProvider,
      });
      assertFalse(result.verified);

      const measurements = recorder.getMeasurements(
        "activitypub.signature.key_fetch.duration",
      );
      assertEquals(measurements.length, 1);
      assertEquals(
        measurements[0].attributes["activitypub.signature.key_fetch.result"],
        "error",
      );
    },
  );

  await t.step(
    "draft-cavage with unknown algorithm omits the algorithm metric attribute",
    async () => {
      const [meterProvider, recorder] = createTestMeterProvider();
      const result = await verifyRequestDetailed(
        new Request("https://example.com/", {
          method: "POST",
          headers: {
            Date: "Tue, 05 Mar 2024 07:49:44 GMT",
            Digest: "sha-256=47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=",
            Signature:
              'keyId="https://example.com/key2",algorithm="x-attacker-supplied",' +
              'headers="(request-target) date digest",signature="AAAA"',
          },
          body: "",
        }),
        {
          documentLoader: mockDocumentLoader,
          contextLoader: mockDocumentLoader,
          meterProvider,
        },
      );
      assertFalse(result.verified);
      const measurements = recorder.getMeasurements(
        "activitypub.signature.verification.duration",
      );
      assertEquals(measurements.length, 1);
      assertFalse("http_signatures.algorithm" in measurements[0].attributes);
    },
  );
});

test("verifyRequestDetailed() reports the host whose address was rejected", async (t) => {
  // The rejected host need not be the one that serves the key:
  const keyId = new URL("https://key.example/key");
  const contextUrl = "https://context.example/v1";
  const redirectUrl = "https://redirect.example/key";
  const lookup = (hostname: string) =>
    Promise.resolve([
      {
        address: hostname === "key.example" ? "8.8.8.8" : "10.0.0.1",
        family: 4,
      },
    ]);
  const openHop = async (url: string) => {
    await (await openPublicFetch(url, { lookup })).close();
    return await openDirectFetch(url);
  };
  for (const [name, hostname] of [
    ["context", "context.example"],
    ["redirect", "redirect.example"],
  ] as const) {
    await t.step(name, async () => {
      fetchMock.mockGlobal().catch(500);
      fetchMock.get(
        keyId.href,
        name === "context"
          ? {
              body: { "@context": contextUrl, id: keyId.href },
              headers: { "Content-Type": "application/activity+json" },
            }
          : Response.redirect(redirectUrl, 302),
      );
      try {
        const loader = createAuthenticatedDocumentLoader(
          {
            keyId: new URL("https://example.com/key2"),
            privateKey: rsaPrivateKey2,
          },
          {},
          { openHop },
        );
        const kv = new MemoryKvStore();
        for (const cached of [false, true]) {
          const request = await signRequest(
            new Request("https://example.com/inbox", {
              method: "POST",
              body: "Test activity",
            }),
            rsaPrivateKey2,
            keyId,
          );
          const result = await verifyRequestDetailed(request, {
            documentLoader: loader,
            contextLoader: (url, options) =>
              url === contextUrl
                ? loader(url, options)
                : mockDocumentLoader(url),
            keyCache: new KvKeyCache(kv, ["pk"]),
          });
          assertFalse(result.verified);
          assert(result.reason.type === "keyFetchError");
          assert("error" in result.reason.result);
          const { error } = result.reason.result;
          assert(error instanceof NonPublicAccessError, String(error));
          assertEquals(error.hostname, hostname);
          assertEquals(error.address, "10.0.0.1");
          assertEquals(error.source, "dns");
          assertEquals(
            fetchMock.callHistory.calls(keyId.href).length,
            1,
            cached ? "Cached failure was refetched" : "",
          );
        }
      } finally {
        fetchMock.hardReset();
      }
    });
  }
});

test("verifyRequestDetailed() preserves cached key fetch errors", async (t) => {
  const keyId = new URL("https://unreachable.example/actors/alice#main-key");
  const timeout = new FetchError(
    "https://unreachable.example/resolved-key",
    "Timed out after 100 ms",
  );
  timeout.cause = new DOMException("The operation timed out", "TimeoutError");
  const failures = [
    timeout,
    new UrlError("DNS lookup failed", {
      reason: "dns",
      cause: new TypeError("No usable IP addresses"),
    }),
    new UrlError("Private IP address is not allowed"),
    new NonPublicAccessError("Invalid or private address: 10.0.0.1", {
      hostname: "unreachable.example",
      address: "10.0.0.1",
      source: "dns",
    }),
  ];

  for (const failure of failures) {
    await t.step(failure.message, async () => {
      const kv = new MemoryKvStore();
      let fetches = 0;
      const documentLoader = (url: string) => {
        if (url === keyId.href) {
          fetches++;
          throw failure;
        }
        return mockDocumentLoader(url);
      };
      for (const cached of [false, true]) {
        const request = await signRequest(
          new Request("https://example.com/inbox", {
            method: "POST",
            body: "Test activity",
          }),
          rsaPrivateKey2,
          keyId,
        );
        const result = await verifyRequestDetailed(request, {
          documentLoader,
          contextLoader: mockDocumentLoader,
          keyCache: new KvKeyCache(kv, ["pk"]),
        });
        assertFalse(result.verified);
        assert(result.reason.type === "keyFetchError");
        assert("error" in result.reason.result);
        const error = result.reason.result.error;
        assertEquals(error.name, failure.name);
        assertEquals(error.message, failure.message);
        if (failure instanceof FetchError) {
          assert(error instanceof FetchError);
          assertEquals(error.url.href, failure.url.href);
          assertEquals(error.response, undefined);
          assert(error.cause instanceof DOMException);
          assertEquals(error.cause.name, "TimeoutError");
          assertEquals(error.cause.message, "The operation timed out");
        } else {
          assert(error instanceof UrlError);
          assertEquals(error.reason, failure.reason);
          assertEquals(error.constructor, failure.constructor);
          if (failure instanceof NonPublicAccessError) {
            assert(error instanceof NonPublicAccessError);
            assertEquals(error.hostname, failure.hostname);
            assertEquals(error.address, failure.address);
            assertEquals(error.source, failure.source);
          }
          if (failure.cause instanceof Error) {
            assert(error.cause instanceof Error);
            assertEquals(error.cause.name, failure.cause.name);
            assertEquals(error.cause.message, failure.cause.message);
          } else {
            assertEquals(error.cause, undefined);
          }
        }
        assertEquals(fetches, 1, cached ? "Cached failure was refetched" : "");
      }
    });
  }
});

test("signRequest() and verifyRequest() [rfc9421] implementation", async () => {
  // Create a fixed timestamp and content for consistent testing
  const currentTimestamp = 1709626184;
  const currentTime = Temporal.Instant.from("2024-03-05T08:09:44Z");
  const requestBody = "Test content for signature verification";

  // Create a request with predetermined values for consistent testing
  const request = new Request("https://example.com/api/resource", {
    method: "POST",
    body: requestBody,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Accept": "application/json",
      "Host": "example.com",
      "Date": "Tue, 05 Mar 2024 07:49:44 GMT",
    },
  });

  // Sign the request using RFC 9421
  const signed = await signRequest(
    request,
    rsaPrivateKey2,
    new URL("https://example.com/key2"),
    {
      spec: "rfc9421",
      currentTime,
    },
  );

  // ==== DETAILED VERIFICATION OF SIGNED REQUEST ====

  // 1. Verify that the signed request has the required RFC 9421 headers
  assertEquals(signed.headers.has("Signature-Input"), true);
  assertEquals(signed.headers.has("Signature"), true);

  // 2. Verify Signature-Input header has the expected format and content
  const signatureInput = signed.headers.get("Signature-Input");
  assertExists(signatureInput);

  // Basic structure checks
  assertStringIncludes(signatureInput, "sig1=", "Should have a signature ID");
  assertStringIncludes(
    signatureInput,
    'keyid="https://example.com/key2"',
    "Should contain the exact keyId",
  );
  assertStringIncludes(
    signatureInput,
    'alg="rsa-v1_5-sha256"',
    "Should specify the correct algorithm",
  );
  assertStringIncludes(
    signatureInput,
    `created=${currentTimestamp}`,
    "Should contain the exact timestamp",
  );

  // Component checks - verify all expected components are included
  const expectedComponents = [
    "@method",
    "@target-uri",
    "@authority",
    "host",
    "date",
    "content-digest",
  ];
  for (const component of expectedComponents) {
    assertStringIncludes(
      signatureInput,
      `"${component}"`,
      `Should include component: ${component}`,
    );
  }

  // 3. Verify Content-Digest header is present for POST request
  assertEquals(
    signed.headers.has("Content-Digest"),
    true,
    "Should include Content-Digest for POST with body",
  );

  // 4. Verify Content-Digest format and value
  const contentDigest = signed.headers.get("Content-Digest");
  assertExists(contentDigest);
  assert(
    contentDigest.startsWith("sha-256=:"),
    "Content-Digest should use RFC 9421 format",
  );

  // Calculate the expected digest to verify it's correct
  const expectedDigest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(requestBody),
  );
  const expectedDigestBase64 = encodeBase64(expectedDigest);
  assertEquals(
    contentDigest,
    `sha-256=:${expectedDigestBase64}:`,
    "Content-Digest should have correct value",
  );

  // 5. Verify Signature header has the correct format
  const signature = signed.headers.get("Signature");
  assertExists(signature);
  const sigFormat = /^sig1=:([A-Za-z0-9+/]+=*):/;
  assert(
    sigFormat.test(signature),
    `Signature format (${signature}) should match RFC 9421 format`,
  );

  // Extract the signature value for later validation
  const sigMatch = signature.match(sigFormat);
  assertExists(sigMatch);
  const sigValue = sigMatch[1];
  assert(
    sigValue.length > 10,
    "Signature value should be a substantial base64 string",
  );

  // 6. Parse the Signature-Input header and verify its structure
  const parsedInput = parseRfc9421SignatureInput(signatureInput);
  assertExists(parsedInput.sig1);
  assertEquals(parsedInput.sig1.keyId, "https://example.com/key2");
  assertEquals(parsedInput.sig1.alg, "rsa-v1_5-sha256");
  assertEquals(parsedInput.sig1.created, currentTimestamp);
  assertEquals(
    parsedInput.sig1.components.length,
    expectedComponents.length,
    "Should have all expected components",
  );
  for (const component of expectedComponents) {
    assert(
      parsedInput.sig1.components.some((c) => c.value === component),
      `Components should include ${component}`,
    );
  }

  // 7. Parse the Signature header and verify its structure
  const parsedSig = parseRfc9421Signature(signature);
  assertExists(parsedSig.sig1);
  assertEquals(
    parsedSig.sig1.byteLength > 0,
    true,
    "Signature value should be a non-empty Uint8Array",
  );

  // 8. Manual verification of the signature
  // Clone all the headers from the signed request except the signature headers
  const verifyHeaders = new Headers();
  for (const [name, value] of signed.headers.entries()) {
    if (name !== "Signature" && name !== "Signature-Input") {
      verifyHeaders.set(name, value);
    }
  }

  // Create a reconstructed request with all the headers needed for verification
  const reconstructedRequest = new Request(request.url, {
    method: request.method,
    headers: verifyHeaders,
  });

  // Reconstruct the signature base manually
  const reconstructedBase = createRfc9421SignatureBase(
    reconstructedRequest,
    parsedInput.sig1.components,
    parsedInput.sig1.parameters,
  );

  // Get the signature bytes
  const signatureBytes = new Uint8Array(parsedSig.sig1);

  // Verify manually using the public key
  const signatureVerifies = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    rsaPublicKey2.publicKey,
    signatureBytes,
    new TextEncoder().encode(reconstructedBase),
  );

  assert(signatureVerifies, "Manual verification of signature should succeed");

  // Due to limitations in the test environment with body streams, some tests are skipped
  // The manual signature verification above confirms the core functionality works
});

test("createRfc9421SignatureBase()", () => {
  const request = new Request("https://example.com/path?query=value", {
    method: "POST",
    headers: {
      Host: "example.com",
      Date: "Tue, 05 Mar 2024 07:49:44 GMT",
      "Content-Type": "text/plain",
    },
  });

  const components = [
    { value: "@method", params: {} },
    { value: "@target-uri", params: {} },
    { value: "host", params: {} },
    { value: "date", params: {} },
  ];
  const created = 1709626184; // 2024-03-05T08:09:44Z

  const signatureBase = createRfc9421SignatureBase(
    request,
    components,
    formatRfc9421SignatureParameters({
      algorithm: "rsa-v1_5-sha256",
      keyId: new URL("https://example.com/key"),
      created,
    }),
  );

  // Expected signature base according to RFC 9421 Section 2.3
  const expected = [
    `"@method": POST`,
    `"@target-uri": https://example.com/path?query=value`,
    `"host": example.com`,
    `"date": Tue, 05 Mar 2024 07:49:44 GMT`,
    `"@signature-params": ("@method" "@target-uri" "host" "date");alg="rsa-v1_5-sha256";keyid="https://example.com/key";created=1709626184`,
  ].join("\n");

  assertEquals(signatureBase, expected);
});

test("createRfc9421SignatureBase() formats @query per RFC 9421", () => {
  const parameters = formatRfc9421SignatureParameters({
    algorithm: "rsa-v1_5-sha256",
    keyId: new URL("https://example.com/key"),
    created: 1709626184,
  });
  for (const [url, expectedQuery] of [
    ["https://example.com/path?query=value", `"@query": ?query=value`],
    ["https://example.com/path", `"@query": ?`],
  ]) {
    const signatureBase = createRfc9421SignatureBase(
      new Request(url),
      [{ value: "@query", params: {} }],
      parameters,
    );
    assertEquals(signatureBase.split("\n")[0], expectedQuery);
  }
});

test("formatRfc9421Signature()", () => {
  const signature = new Uint8Array([1, 2, 3, 4]);
  const keyId = new URL("https://example.com/key");
  const algorithm = "rsa-v1_5-sha256";
  const components = [
    { "value": "@method", params: {} },
    { "value": "@target-uri", params: {} },
    { "value": "host", params: {} },
  ];
  const created = 1709626184;

  const [signatureInput, signatureHeader] = formatRfc9421Signature(
    signature,
    components,
    formatRfc9421SignatureParameters({ algorithm, keyId, created }),
  );

  assertEquals(
    signatureInput,
    `sig1=("@method" "@target-uri" "host");alg="rsa-v1_5-sha256";keyid="https://example.com/key";created=1709626184`,
  );
  // cSpell: disable-next-line
  assertEquals(signatureHeader, `sig1=:AQIDBA==:`);
});

test("formatRfc9421Signature() formats an empty component list", () => {
  const [signatureInput] = formatRfc9421Signature(
    new Uint8Array([1]),
    [],
    formatRfc9421SignatureParameters({
      algorithm: "rsa-v1_5-sha256",
      keyId: new URL("https://example.com/key"),
      created: 1709626184,
    }),
  );
  assertEquals(
    signatureInput,
    `sig1=();alg="rsa-v1_5-sha256";keyid="https://example.com/key";created=1709626184`,
  );
});

test("parseRfc9421SignatureInput()", () => {
  const signatureInput = `sig1=("@method" "@target-uri" "host" "date");keyid="https://example.com/key";alg="rsa-v1_5-sha256";created=1709626184`;

  const parsed = parseRfc9421SignatureInput(signatureInput);

  // Verify each property individually to make debugging easier
  assertEquals(parsed.sig1.keyId, "https://example.com/key");
  assertEquals(parsed.sig1.alg, "rsa-v1_5-sha256");
  assertEquals(parsed.sig1.created, 1709626184);
  assertEquals(parsed.sig1.components, [
    { value: "@method", params: {} },
    { value: "@target-uri", params: {} },
    { value: "host", params: {} },
    { value: "date", params: {} },
  ]);
  assertEquals(
    parsed.sig1.parameters,
    'keyid="https://example.com/key";alg="rsa-v1_5-sha256";created=1709626184',
  );
});

test("parseRfc9421Signature()", () => {
  // cSpell: disable-next-line
  const signature = `sig1=:AQIDBA==:,sig2=:Zm9vYmFy:`;

  const parsed = parseRfc9421Signature(signature);

  // Make sure we have both signatures
  assertExists(parsed.sig1);
  assertExists(parsed.sig2);

  // Convert and check individual bytes for sig1
  const sig1Bytes = new Uint8Array(parsed.sig1);
  assertEquals(sig1Bytes.length, 4);
  assertEquals(sig1Bytes[0], 1);
  assertEquals(sig1Bytes[1], 2);
  assertEquals(sig1Bytes[2], 3);
  assertEquals(sig1Bytes[3], 4);

  // Check second signature
  const sig2Text = new TextDecoder().decode(parsed.sig2);
  assertEquals(sig2Text, "foobar");
});

test("verifyRequest() [rfc9421] successful GET verification", async () => {
  // Create a test timestamp for consistency
  const currentTimestamp = 1709626184;
  const currentTime = Temporal.Instant.from("2024-03-05T08:09:44Z");

  // Create a valid request to sign
  const validRequest = new Request("https://example.com/api/resource", {
    method: "GET",
    headers: {
      "Accept": "application/json",
      "Host": "example.com",
      "Date": "Tue, 05 Mar 2024 07:49:44 GMT",
    },
  });

  // Sign the request with RFC 9421
  const signedRequest = await signRequest(
    validRequest,
    rsaPrivateKey2,
    new URL("https://example.com/key2"),
    {
      spec: "rfc9421",
      currentTime,
    },
  );

  // Verify with the correct timestamp
  const verifiedKey = await verifyRequest(signedRequest, {
    contextLoader: mockDocumentLoader,
    documentLoader: mockDocumentLoader,
    spec: "rfc9421",
    currentTime: Temporal.Instant.from(
      `${new Date(currentTimestamp * 1000).toISOString()}`,
    ),
  });

  assertEquals(
    verifiedKey,
    rsaPublicKey2,
    "Valid signature should verify to the correct public key",
  );
});

test("signRequest() and verifyRequest() [rfc9421] with an Ed25519 key", async () => {
  const currentTime = Temporal.Instant.from("2024-03-05T08:09:44Z");
  const [tracerProvider, exporter] = createTestTracerProvider();
  const signed = await signRequest(
    new Request("https://example.com/inbox", {
      method: "POST",
      headers: { "Content-Type": "text/plain; charset=utf-8" },
      body: "Hello, world!",
    }),
    ed25519PrivateKey,
    ed25519PublicKey.id!,
    { spec: "rfc9421", currentTime, tracerProvider },
  );
  const { sig1 } = parseRfc9421SignatureInput(
    signed.headers.get("Signature-Input")!,
  );
  assertEquals(sig1.alg, "ed25519");
  assertEquals(sig1.keyId, ed25519PublicKey.id?.href);
  const span = exporter.getSpan("http_signatures.sign");
  assertEquals(span?.attributes["http_signatures.algorithm"], "ed25519");

  const key = await verifyRequest(signed, {
    contextLoader: mockDocumentLoader,
    documentLoader: mockDocumentLoader,
    spec: "rfc9421",
    currentTime,
  });
  assertEquals(key?.id?.href, ed25519PublicKey.id?.href);
});

test("signRequest() [draft-cavage] still rejects an Ed25519 key", async () => {
  await assertRejects(
    () =>
      signRequest(
        new Request("https://example.com/inbox", {
          method: "POST",
          body: "Hello, world!",
        }),
        ed25519PrivateKey,
        ed25519PublicKey.id!,
        { spec: "draft-cavage-http-signatures-12" },
      ),
    TypeError,
    "Unsupported algorithm: Ed25519",
  );
});

for (const failure of [
  "missing key",
  "invalid signature",
  "digest mismatch",
  "empty body",
  "cached key",
]) {
  test(`verifyRequest() [rfc9421] multiple POST signatures: ${failure}`, async () => {
    const body = failure === "empty body" ? "" : "Hello, world!";
    const currentTime = Temporal.Instant.from("2024-03-05T08:09:44Z");
    const signed = await signRequest(
      new Request("https://example.com/inbox", { method: "POST", body }),
      rsaPrivateKey2,
      new URL("https://example.com/key2"),
      { spec: "rfc9421", currentTime },
    );
    const input = signed.headers.get("Signature-Input")!;
    const signature = signed.headers.get("Signature")!;
    const firstInput =
      failure === "missing key"
        ? input.replace(
            "https://example.com/key2",
            "https://example.com/missing-key",
          )
        : input;
    signed.headers.set(
      "Signature-Input",
      `${firstInput}, ${input.replace(/^sig1=/, "sig2=")}`,
    );
    signed.headers.set(
      "Signature",
      `sig1=:AAAAAA==:, ${signature.replace(/^sig1=/, "sig2=")}`,
    );
    const request =
      failure === "digest mismatch"
        ? new Request(signed, { body: "Tampered body" })
        : signed;
    const loaded: string[] = [];
    const key = await verifyRequest(request, {
      keyCache:
        failure === "cached key"
          ? { get: () => Promise.resolve(rsaPublicKey1), set: async () => {} }
          : undefined,
      spec: "rfc9421",
      currentTime,
      contextLoader: mockDocumentLoader,
      documentLoader: (url, options) => {
        loaded.push(url);
        return mockDocumentLoader(url, options);
      },
    });
    assertEquals(key, failure === "digest mismatch" ? null : rsaPublicKey2);
    assertEquals(
      loaded,
      failure === "digest mismatch"
        ? []
        : failure === "missing key"
          ? ["https://example.com/missing-key", "https://example.com/key2"]
          : ["https://example.com/key2"],
    );
    assertFalse(request.bodyUsed);
    assertEquals(
      await request.text(),
      failure === "digest mismatch" ? "Tampered body" : body,
    );
  });
}

// Signs a request once for each of the given signatures, in the given order.
// A signature is made with rsaPrivateKey2 unless another private key is given,
// so only the signatures that name https://example.com/key2 and are made with
// rsaPrivateKey2 are valid.
async function signRfc9421Many(
  signatures: readonly (
    | string
    | {
        readonly label?: string;
        readonly keyId: string;
        readonly privateKey?: CryptoKey;
      }
  )[],
  currentTime: Temporal.Instant,
): Promise<Request> {
  let request = new Request("https://example.com/inbox", {
    method: "POST",
    body: "Hello, world!",
  });
  let i = 0;
  for (const signature of signatures) {
    const { label, keyId, privateKey } =
      typeof signature === "string" ? { keyId: signature } : signature;
    i++;
    request = await signRequest(
      request,
      privateKey ?? rsaPrivateKey2,
      new URL(keyId),
      { spec: "rfc9421", currentTime, rfc9421: { label: label ?? `sig${i}` } },
    );
  }
  return request;
}

// Splits a Signature-Input or Signature header made by signRequest() into its
// members by label:
function splitRfc9421Header(header: string): Record<string, string> {
  return Object.fromEntries(
    header
      .split(/,\s*/)
      .map((member) => [member.slice(0, member.indexOf("=")), member]),
  );
}

// A document loader that serves https://example.com/key2, fails to fetch any
// other URL, and records the URLs it is asked for:
function createCountingKeyLoader(): DocumentLoader & { loaded: string[] } {
  const loaded: string[] = [];
  const loader = (url: string, options?: DocumentLoaderOptions) => {
    loaded.push(url);
    if (url === "https://example.com/key2") {
      return mockDocumentLoader(url, options);
    }
    return Promise.reject(new FetchError(url, `Not found: ${url}`));
  };
  return Object.assign(loader, { loaded });
}

test("verifyRequestDetailed() [rfc9421] caps the number of signatures", async (t) => {
  const currentTime = Temporal.Instant.from("2024-03-05T08:09:44Z");
  const missing = (n: number) => `https://example.com/missing-${n}`;
  const valid = "https://example.com/key2";

  await t.step("fetches only the keys of the first signatures", async () => {
    const request = await signRfc9421Many(
      [1, 2, 3, 4, 5].map(missing),
      currentTime,
    );
    for (const [maxSignatures, count] of [
      [undefined, 3],
      [1, 1],
      [5, 5],
      [Infinity, 5],
    ] as const) {
      const documentLoader = createCountingKeyLoader();
      const result = await verifyRequestDetailed(request, {
        documentLoader,
        contextLoader: mockDocumentLoader,
        currentTime,
        maxSignatures,
      });
      assertFalse(result.verified);
      assertEquals(result.reason.type, "keyFetchError");
      assertEquals(
        "keyId" in result.reason ? result.reason.keyId?.href : undefined,
        missing(count),
      );
      assertEquals(
        documentLoader.loaded,
        [1, 2, 3, 4, 5].slice(0, count).map(missing),
      );
    }
  });

  await t.step("accepts a valid signature within the cap", async () => {
    const documentLoader = createCountingKeyLoader();
    const result = await verifyRequestDetailed(
      await signRfc9421Many(
        [missing(1), missing(2), valid, missing(4)],
        currentTime,
      ),
      { documentLoader, contextLoader: mockDocumentLoader, currentTime },
    );
    assert(result.verified);
    assertEquals(result.key, rsaPublicKey2);
    assertEquals(result.signatureLabel, "sig3");
    assertEquals(documentLoader.loaded, [missing(1), missing(2), valid]);
  });

  await t.step("ignores a valid signature beyond the cap", async () => {
    const request = await signRfc9421Many(
      [missing(1), missing(2), missing(3), valid],
      currentTime,
    );
    const documentLoader = createCountingKeyLoader();
    const result = await verifyRequestDetailed(request, {
      documentLoader,
      contextLoader: mockDocumentLoader,
      currentTime,
    });
    assertFalse(result.verified);
    assertEquals(result.reason.type, "keyFetchError");
    assertEquals(
      "keyId" in result.reason ? result.reason.keyId?.href : undefined,
      missing(3),
    );
    assertEquals(documentLoader.loaded, [1, 2, 3].map(missing));
    assertEquals(
      await verifyRequest(request, {
        documentLoader: createCountingKeyLoader(),
        contextLoader: mockDocumentLoader,
        currentTime,
        maxSignatures: 4,
      }),
      rsaPublicKey2,
    );
  });

  await t.step("tries signatures in the header order", async () => {
    const request = await signRfc9421Many(
      [
        { label: "z", keyId: missing(1) },
        { label: "a", keyId: valid },
        { label: "m", keyId: missing(3) },
      ],
      currentTime,
    );
    const documentLoader = createCountingKeyLoader();
    const key = await verifyRequest(request, {
      documentLoader,
      contextLoader: mockDocumentLoader,
      currentTime,
      maxSignatures: 1,
    });
    assertEquals(key, null);
    assertEquals(documentLoader.loaded, [missing(1)]);
  });

  await t.step(
    "counts signatures that fail before their keys are fetched",
    async () => {
      const outdated = await signRfc9421Many(
        [{ label: "old", keyId: missing(1) }],
        currentTime.subtract({ hours: 2 }),
      );
      const signed = await signRfc9421Many(
        [
          { label: "nobytes1", keyId: missing(2) },
          { label: "nobytes2", keyId: missing(3) },
          { label: "valid", keyId: valid },
        ],
        currentTime,
      );
      const inputs = {
        ...splitRfc9421Header(outdated.headers.get("Signature-Input")!),
        ...splitRfc9421Header(signed.headers.get("Signature-Input")!),
      };
      const signatures = {
        ...splitRfc9421Header(outdated.headers.get("Signature")!),
        ...splitRfc9421Header(signed.headers.get("Signature")!),
      };
      const build = (labels: readonly string[]): Request => {
        const headers = new Headers(signed.headers);
        headers.set(
          "Signature-Input",
          [
            // A member that the parser drops, as it has no created parameter,
            // and that therefore does not count:
            `dropped=("@method");keyid="${missing(0)}"`,
            ...labels.map((label) => inputs[label]),
          ].join(", "),
        );
        headers.set(
          "Signature",
          labels
            .flatMap((label) =>
              label.startsWith("nobytes") ? [] : [signatures[label]],
            )
            .join(", "),
        );
        return new Request(signed.url, {
          method: "POST",
          headers,
          body: "Hello, world!",
        });
      };
      let documentLoader = createCountingKeyLoader();
      let result = await verifyRequestDetailed(
        build(["old", "nobytes1", "valid"]),
        { documentLoader, contextLoader: mockDocumentLoader, currentTime },
      );
      assert(result.verified);
      assertEquals(result.signatureLabel, "valid");
      assertEquals(documentLoader.loaded, [valid]);

      documentLoader = createCountingKeyLoader();
      result = await verifyRequestDetailed(
        build(["old", "nobytes1", "nobytes2", "valid"]),
        { documentLoader, contextLoader: mockDocumentLoader, currentTime },
      );
      assertFalse(result.verified);
      assertEquals(documentLoader.loaded, []);
    },
  );

  await t.step("rejects an invalid maxSignatures", async () => {
    const unsigned = new Request("https://example.com/inbox");
    for (const maxSignatures of [0, -1, 1.5, NaN, 2 ** 53, -Infinity]) {
      await assertRejects(
        () => verifyRequestDetailed(unsigned, { maxSignatures }),
        RangeError,
      );
      await assertRejects(
        () => verifyRequest(unsigned, { maxSignatures }),
        RangeError,
      );
    }
    // An untyped caller may pass null, which must not turn off verification:
    await assertRejects(
      () =>
        verifyRequestDetailed(unsigned, {
          maxSignatures: null as unknown as number,
        }),
      RangeError,
    );
  });
});

test("verifyRequestDetailed() [rfc9421] looks up each key once per request", async (t) => {
  const currentTime = Temporal.Instant.from("2024-03-05T08:09:44Z");
  const missing = (n: number) => `https://example.com/missing-${n}`;
  const valid = "https://example.com/key2";
  // Names the key of rsaPrivateKey2 but is made with another key:
  const forged = { keyId: valid, privateKey: rsaPrivateKey3 };

  await t.step("signatures naming the same key", async () => {
    const request = await signRfc9421Many([forged, forged, valid], currentTime);
    for (const keyCache of [
      undefined,
      new KvKeyCache(new MemoryKvStore(), ["pk"]),
    ]) {
      const documentLoader = createCountingKeyLoader();
      const result = await verifyRequestDetailed(request, {
        documentLoader,
        contextLoader: mockDocumentLoader,
        currentTime,
        keyCache,
      });
      assert(result.verified);
      assertEquals(result.signatureLabel, "sig3");
      assertEquals(documentLoader.loaded, [valid]);
    }
  });

  await t.step("signatures naming the same missing key", async () => {
    const documentLoader = createCountingKeyLoader();
    const result = await verifyRequestDetailed(
      await signRfc9421Many([missing(1), missing(1), missing(1)], currentTime),
      { documentLoader, contextLoader: mockDocumentLoader, currentTime },
    );
    assertFalse(result.verified);
    assertEquals(result.reason.type, "keyFetchError");
    assertEquals(documentLoader.loaded, [missing(1)]);
  });

  await t.step("separate requests", async () => {
    const request = await signRfc9421Many([valid], currentTime);
    const documentLoader = createCountingKeyLoader();
    const options = {
      documentLoader,
      contextLoader: mockDocumentLoader,
      currentTime,
    };
    assertEquals(await verifyRequest(request, options), rsaPublicKey2);
    assertEquals(await verifyRequest(request, options), rsaPublicKey2);
    assertEquals(documentLoader.loaded, [valid, valid]);
  });

  // A key cache that has a stale key for https://example.com/key2, a failure
  // to fetch missing-1, and ignores whatever is stored in it:
  const createStaleKeyCache = () => {
    const gets: string[] = [];
    const keyCache: FetchErrorMetadataCache = {
      get(keyId) {
        gets.push(keyId.href);
        return Promise.resolve(
          keyId.href === valid
            ? rsaPublicKey1
            : keyId.href === missing(1)
              ? null
              : undefined,
        );
      },
      set: () => Promise.resolve(),
      getFetchError: (keyId) =>
        Promise.resolve(
          keyId.href === missing(1)
            ? { error: new FetchError(keyId, "Cached failure") }
            : undefined,
        ),
      setFetchError: () => Promise.resolve(),
    };
    return { keyCache, gets };
  };

  await t.step(
    "refreshes a stale cached key once, only for its signature",
    async () => {
      const { keyCache, gets } = createStaleKeyCache();
      const documentLoader = createCountingKeyLoader();
      const result = await verifyRequestDetailed(
        await signRfc9421Many(
          [missing(1), missing(2), forged, valid],
          currentTime,
        ),
        {
          documentLoader,
          contextLoader: mockDocumentLoader,
          currentTime,
          keyCache,
          maxSignatures: 4,
        },
      );
      assert(result.verified);
      assertEquals(result.key, rsaPublicKey2);
      assertEquals(result.signatureLabel, "sig4");
      // The cached failure of missing-1 and the failure of missing-2 are not
      // fetched again, and the last signature uses the fresh key, although
      // the key cache still has the stale one:
      assertEquals(documentLoader.loaded, [missing(2), valid]);
      assertEquals(gets, [missing(1), missing(2), valid]);
    },
  );

  await t.step("refreshes each stale cached key at most once", async () => {
    const stale = (n: number) => `https://example.com/stale-${n}`;
    const gets: string[] = [];
    const keyCache: KeyCache = {
      get(keyId) {
        gets.push(keyId.href);
        return Promise.resolve(rsaPublicKey1);
      },
      set: () => Promise.resolve(),
    };
    const documentLoader = createCountingKeyLoader();
    const result = await verifyRequestDetailed(
      await signRfc9421Many(
        [stale(1), stale(2), stale(1), stale(4)],
        currentTime,
      ),
      {
        documentLoader,
        contextLoader: mockDocumentLoader,
        currentTime,
        keyCache,
      },
    );
    assertFalse(result.verified);
    // The fresh lookup of stale-1 failed, which the third signature reuses:
    assertEquals(result.reason.type, "keyFetchError");
    assertEquals(
      "keyId" in result.reason ? result.reason.keyId?.href : undefined,
      stale(1),
    );
    assertEquals(documentLoader.loaded, [stale(1), stale(2)]);
    assertEquals(gets, [stale(1), stale(2)]);
  });

  await t.step("does not refresh a cached key for other failures", async () => {
    const [input] = Object.values(
      splitRfc9421Header(
        (await signRfc9421Many([valid], currentTime)).headers.get(
          "Signature-Input",
        )!,
      ),
    );
    const withAlg = (alg: string) =>
      /;alg="[^"]*"/.test(input)
        ? input.replace(/;alg="[^"]*"/, `;alg="${alg}"`)
        : `${input};alg="${alg}"`;
    for (const signatureInput of [
      // An unsupported algorithm:
      withAlg("unknown"),
      // A signature base that cannot be made:
      input.replace(/^sig1=\([^)]*\)/, 'sig1=("@unsupported")'),
    ]) {
      const request = await signRfc9421Many([valid], currentTime);
      request.headers.set("Signature-Input", signatureInput);
      const { keyCache } = createStaleKeyCache();
      const documentLoader = createCountingKeyLoader();
      const key = await verifyRequest(request, {
        documentLoader,
        contextLoader: mockDocumentLoader,
        currentTime,
        keyCache,
      });
      assertEquals(key, null, signatureInput);
      assertEquals(documentLoader.loaded, [], signatureInput);
    }
  });

  await t.step(
    "refreshes a cached key of another algorithm family",
    async () => {
      // The sender has rotated its key from RSA to Ed25519, and the key cache
      // still has the RSA one:
      const keyId = ed25519PublicKey.id!.href;
      // signRequest() makes only RSA signatures, so an RSA one is replaced
      // with an Ed25519 one that has an explicit alg parameter:
      const request = await signRfc9421Many([keyId], currentTime);
      const input = request.headers.get("Signature-Input")!;
      request.headers.set(
        "Signature-Input",
        /;alg="[^"]*"/.test(input)
          ? input.replace(/;alg="[^"]*"/, ';alg="ed25519"')
          : `${input};alg="ed25519"`,
      );
      const { sig1 } = parseRfc9421SignatureInput(
        request.headers.get("Signature-Input")!,
      );
      const signature = await crypto.subtle.sign(
        "Ed25519",
        ed25519PrivateKey,
        new TextEncoder().encode(
          createRfc9421SignatureBase(request, sig1.components, sig1.parameters),
        ),
      );
      request.headers.set(
        "Signature",
        `sig1=:${encodeBase64(new Uint8Array(signature))}:`,
      );
      const loaded: string[] = [];
      const result = await verifyRequestDetailed(request, {
        documentLoader: (url, options) => {
          loaded.push(url);
          return mockDocumentLoader(url, options);
        },
        contextLoader: mockDocumentLoader,
        currentTime,
        keyCache: {
          get: (id) =>
            Promise.resolve(id.href === keyId ? rsaPublicKey1 : undefined),
          set: () => Promise.resolve(),
        },
      });
      assert(result.verified);
      assertEquals(result.key.id?.href, keyId);
      assertEquals(loaded.length, 1);
    },
  );
});

test("verifyRequest() [rfc9421] rejects missing request coverage before key lookup", async () => {
  const cases = [
    {
      missing: "content-digest",
      components: '"@method" "@target-uri"',
      method: "POST",
      body: "Hello, world!",
    },
    { missing: "@method", components: '"@target-uri"', method: "GET" },
    { missing: "target", components: '"@method"', method: "GET" },
    {
      missing: "@query",
      components: '"@method" "@authority" "@path"',
      method: "GET",
    },
  ];
  for (const { missing, components, method, body } of cases) {
    const request = new Request("https://example.com/inbox?mode=test", {
      method,
      body,
      headers: {
        "Signature-Input": `sig1=(${components});created=1709626184;keyid="https://example.com/key2"`,
        Signature: "sig1=:AAAAAA==:",
      },
    });
    const loaded: string[] = [];
    const key = await verifyRequest(request, {
      spec: "rfc9421",
      currentTime: Temporal.Instant.from("2024-03-05T08:09:44Z"),
      contextLoader: mockDocumentLoader,
      documentLoader: (url, options) => {
        loaded.push(url);
        return mockDocumentLoader(url, options);
      },
    });
    assertEquals(key, null, `Missing ${missing}`);
    assertEquals(loaded, [], `Missing ${missing} should skip key lookup`);
  }
});

test("verifyRequest() [rfc9421] manual POST verification", async () => {
  // We can't easily test full POST verification due to body consumption issues,
  // so let's manually verify the signature instead, which is more reliable

  // Create a test timestamp for consistency
  const currentTimestamp = 1709626184;
  const currentTime = Temporal.Instant.from("2024-03-05T08:09:44Z");

  // Create a POST request with a simple body
  const postBody = "Test content for signature verification";
  const postRequest = new Request("https://example.com/api/resource", {
    method: "POST",
    body: postBody,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Accept": "application/json",
      "Host": "example.com",
      "Date": "Tue, 05 Mar 2024 07:49:44 GMT",
    },
  });

  // Sign the POST request
  const signedPostRequest = await signRequest(
    postRequest,
    rsaPrivateKey2,
    new URL("https://example.com/key2"),
    { spec: "rfc9421", currentTime },
  );

  const signedKey = await verifyRequest(signedPostRequest, {
    spec: "rfc9421",
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
    currentTime,
  });
  assertExists(signedKey);
  assertEquals(signedKey, rsaPublicKey2);
  assertExists(signedKey.publicKey);
  assertEquals(
    await exportJwk(signedKey.publicKey),
    await exportJwk(rsaPublicKey2.publicKey),
  );

  // Extract the headers we need for manual verification
  const signatureInputHeader =
    signedPostRequest.headers.get("Signature-Input") || "";
  const signatureHeader = signedPostRequest.headers.get("Signature") || "";

  // Parse the Signature-Input and Signature headers
  const parsedInput = parseRfc9421SignatureInput(signatureInputHeader);
  const parsedSignature = parseRfc9421Signature(signatureHeader);

  // Verify we have a valid signature
  assertExists(parsedInput.sig1, "Should have a valid signature input");
  assertExists(parsedSignature.sig1, "Should have a valid signature value");

  // Check the key ID is correct
  assertEquals(
    parsedInput.sig1.keyId,
    "https://example.com/key2",
    "Signature should have the correct key ID",
  );

  // Check the timestamp is correct
  assertEquals(
    parsedInput.sig1.created,
    currentTimestamp,
    "Signature should have the correct timestamp",
  );

  // Manual verification of the signature - create a reconstruction of the request with
  // a fresh body to avoid body consumption issues
  const manualRequest = new Request("https://example.com/api/resource", {
    method: "POST",
    body: postBody,
    headers: new Headers(signedPostRequest.headers),
  });

  // Create the signature base manually
  const signatureBase = createRfc9421SignatureBase(
    manualRequest,
    parsedInput.sig1.components,
    parsedInput.sig1.parameters,
  );

  // Manually verify the signature
  const signatureVerified = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    rsaPublicKey2.publicKey,
    parsedSignature.sig1.slice(),
    new TextEncoder().encode(signatureBase),
  );

  assert(
    signatureVerified,
    "Manual verification of POST signature should succeed",
  );
});

test("verifyRequest() [rfc9421] error cases and edge cases", async () => {
  // Create a test timestamp for consistency
  const currentTimestamp = 1709626184;
  const currentTime = Temporal.Instant.from("2024-03-05T08:09:44Z");

  // Create a valid request to sign
  const validRequest = new Request("https://example.com/api/resource", {
    method: "GET",
    headers: {
      "Accept": "application/json",
      "Host": "example.com",
      "Date": "Tue, 05 Mar 2024 07:49:44 GMT",
    },
  });

  // Sign the request with RFC 9421
  const signedRequest = await signRequest(
    validRequest,
    rsaPrivateKey2,
    new URL("https://example.com/key2"),
    {
      spec: "rfc9421",
      currentTime,
    },
  );

  // Get the headers for tampering tests
  const validSignatureInput =
    signedRequest.headers.get("Signature-Input") || "";
  const validSignature = signedRequest.headers.get("Signature") || "";

  // =================================================================
  // 1. Test error case: Missing headers
  // =================================================================

  // Request with no Signature-Input header
  const missingInputHeader = new Request("https://example.com/api/resource", {
    method: "GET",
    headers: new Headers({
      "Accept": "application/json",
      "Host": "example.com",
      "Signature": validSignature,
    }),
  });

  const missingInputResult = await verifyRequest(missingInputHeader, {
    contextLoader: mockDocumentLoader,
    documentLoader: mockDocumentLoader,
    spec: "rfc9421",
  });

  assertEquals(
    missingInputResult,
    null,
    "Should fail verification when Signature-Input header is missing",
  );

  // Request with no Signature header
  const missingSignatureHeader = new Request(
    "https://example.com/api/resource",
    {
      method: "GET",
      headers: new Headers({
        "Accept": "application/json",
        "Host": "example.com",
        "Signature-Input": validSignatureInput,
      }),
    },
  );

  const missingSignatureResult = await verifyRequest(missingSignatureHeader, {
    contextLoader: mockDocumentLoader,
    documentLoader: mockDocumentLoader,
    spec: "rfc9421",
  });

  assertEquals(
    missingSignatureResult,
    null,
    "Should fail verification when Signature header is missing",
  );

  // =================================================================
  // 2. Test case: Tampered signature
  // =================================================================

  // Create a request with a tampered signature
  const tamperedRequest = new Request("https://example.com/api/resource", {
    method: "GET",
    headers: new Headers({
      "Accept": "application/json",
      "Host": "example.com",
      "Date": "Tue, 05 Mar 2024 07:49:44 GMT",
      "Signature-Input": validSignatureInput,
      // Tamper with signature by replacing it with an invalid one
      "Signature": "sig1=:AAAAAA==:",
    }),
  });

  const tamperedResult = await verifyRequest(tamperedRequest, {
    contextLoader: mockDocumentLoader,
    documentLoader: mockDocumentLoader,
    spec: "rfc9421",
  });

  assertEquals(
    tamperedResult,
    null,
    "Should fail verification when signature is tampered",
  );

  // =================================================================
  // 3. Test case: Expired signature timestamp
  // =================================================================

  // Create a fresh request for expired test
  const expiredRequest = new Request("https://example.com/api/resource", {
    method: "GET",
    headers: new Headers({
      "Accept": "application/json",
      "Host": "example.com",
      "Date": "Tue, 05 Mar 2024 07:49:44 GMT",
      "Signature-Input": validSignatureInput,
      "Signature": validSignature,
    }),
  });

  // Verify with a timestamp too far in the future from the signature creation
  const expiredResult = await verifyRequest(expiredRequest, {
    contextLoader: mockDocumentLoader,
    documentLoader: mockDocumentLoader,
    spec: "rfc9421",
    currentTime: Temporal.Instant.from(
      `${new Date((currentTimestamp + 2592000) * 1000).toISOString()}`,
    ), // 30 days later
    timeWindow: { hours: 1 },
  });

  assertEquals(
    expiredResult,
    null,
    "Should fail verification when signature timestamp is too old",
  );

  // =================================================================
  // 4. Test case: Future-dated signature
  // =================================================================

  // Create a fresh request for future-dated test
  const futureRequest = new Request("https://example.com/api/resource", {
    method: "GET",
    headers: new Headers({
      "Accept": "application/json",
      "Host": "example.com",
      "Date": "Tue, 05 Mar 2024 07:49:44 GMT",
      "Signature-Input": validSignatureInput,
      "Signature": validSignature,
    }),
  });

  // Verify with a timestamp too far in the past from the signature creation
  const futureResult = await verifyRequest(futureRequest, {
    contextLoader: mockDocumentLoader,
    documentLoader: mockDocumentLoader,
    spec: "rfc9421",
    currentTime: Temporal.Instant.from(
      `${new Date((currentTimestamp - 2592000) * 1000).toISOString()}`,
    ), // 30 days earlier
    timeWindow: { hours: 1 },
  });

  assertEquals(
    futureResult,
    null,
    "Should fail verification when signature timestamp is in the future",
  );

  // =================================================================
  // 5. Test case: Disabled time checking
  // =================================================================

  // Create a fresh request for time disabled test
  const timeCheckRequest = new Request("https://example.com/api/resource", {
    method: "GET",
    headers: new Headers({
      "Accept": "application/json",
      "Host": "example.com",
      "Date": "Tue, 05 Mar 2024 07:49:44 GMT",
      "Signature-Input": validSignatureInput,
      "Signature": validSignature,
    }),
  });

  // Verify with a timestamp far in the future, but with time checking disabled
  const timeDisabledResult = await verifyRequest(timeCheckRequest, {
    contextLoader: mockDocumentLoader,
    documentLoader: mockDocumentLoader,
    spec: "rfc9421",
    currentTime: Temporal.Instant.from(
      `${new Date((currentTimestamp + 31536000) * 1000).toISOString()}`,
    ), // 1 year later
    timeWindow: false, // Disable time checking
  });

  assertEquals(
    timeDisabledResult,
    rsaPublicKey2,
    "Should verify signature when time checking is disabled",
  );

  // =================================================================
  // 6. Test case: POST request with Content-Digest
  // =================================================================

  // For the post test, we'll use separate test case to avoid test ordering issues

  // Create a POST request with a body
  const postRequest = new Request("https://example.com/api/resource", {
    method: "POST",
    body: "Test content for signature verification",
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Accept": "application/json",
      "Host": "example.com",
      "Date": "Tue, 05 Mar 2024 07:49:44 GMT",
    },
  });

  // Create a completely fresh signed request
  const freshSignedPostRequest = await signRequest(
    postRequest,
    rsaPrivateKey2,
    new URL("https://example.com/key2"),
    {
      spec: "rfc9421",
      currentTime,
    },
  );

  // Get POST request headers for the content-digest test
  const postSignatureInput =
    freshSignedPostRequest.headers.get("Signature-Input") || "";
  const postSignature = freshSignedPostRequest.headers.get("Signature") || "";
  const postContentDigest =
    freshSignedPostRequest.headers.get("Content-Digest") || "";

  // We don't need to test POST verification success here since we have a separate test for that

  // =================================================================
  // 7. Test case: Invalid Content-Digest
  // =================================================================

  // Create a request with an invalid Content-Digest by modifying an existing header
  const tamperDigestRequest = new Request("https://example.com/api/resource", {
    method: "POST",
    // We need to include a body that doesn't match the digest
    body: "This content won't match the digest",
    headers: new Headers({
      "Accept": "application/json",
      "Host": "example.com",
      "Date": "Tue, 05 Mar 2024 07:49:44 GMT",
      "Signature-Input": postSignatureInput,
      "Signature": postSignature,
      // Keep the original Content-Digest which won't match our new body
      "Content-Digest": postContentDigest,
    }),
  });

  const tamperDigestResult = await verifyRequest(tamperDigestRequest, {
    contextLoader: mockDocumentLoader,
    documentLoader: mockDocumentLoader,
    spec: "rfc9421",
    currentTime: Temporal.Instant.from(
      `${new Date(currentTimestamp * 1000).toISOString()}`,
    ),
  });

  assertEquals(
    tamperDigestResult,
    null,
    "Should fail verification with invalid Content-Digest",
  );

  // =================================================================
  // 8. Test signature component parsing in detail
  // =================================================================

  // Create structured test requests with known values for parsing testing
  const testRequest = new Request("https://example.com/", {
    headers: new Headers({
      "Date": "Tue, 05 Mar 2024 07:49:44 GMT",
      "Host": "example.com",
      // Valid format with structured test values
      "Signature-Input": `sig1=("@method" "@target-uri" "host" "date");keyid="https://example.com/key";alg="rsa-v1_5-sha256";created=1709626184`,
      // cSpell: disable-next-line
      "Signature": `sig1=:YXNkZmprc2RmaGprc2RoZmprc2hkZmtqaHNkZg==:`, // Base64 of fake data
    }),
  });

  // Parse and verify signature-input structure
  const signatureInput = testRequest.headers.get("Signature-Input") || "";
  const parsedInput = parseRfc9421SignatureInput(signatureInput);

  assertExists(parsedInput.sig1);
  assertEquals(parsedInput.sig1.keyId, "https://example.com/key");
  assertEquals(parsedInput.sig1.alg, "rsa-v1_5-sha256");
  assertEquals(parsedInput.sig1.created, 1709626184);
  assertEquals(parsedInput.sig1.components, [
    { value: "@method", params: {} },
    { value: "@target-uri", params: {} },
    { value: "host", params: {} },
    { value: "date", params: {} },
  ]);

  // Parse and verify signature structure
  const signature = testRequest.headers.get("Signature") || "";
  const parsedSig = parseRfc9421Signature(signature);

  assertExists(parsedSig.sig1);
  // Check that we got a non-empty signature
  assert(
    new TextDecoder().decode(parsedSig.sig1).length > 0,
    "Signature base64 should decode to non-empty string",
  );

  // =================================================================
  // 9. Test complex signature input with quotes and special characters
  // =================================================================

  const complexSignatureInput =
    'sig1=("@method" "@target-uri" "host" "content-type" "value with \\"quotes\\" and spaces");keyid="https://example.com/key with spaces";alg="rsa-v1_5-sha256";created=1709626184';
  const complexParsedInput = parseRfc9421SignatureInput(complexSignatureInput);

  assertExists(complexParsedInput.sig1);
  assertEquals(
    complexParsedInput.sig1.keyId,
    "https://example.com/key with spaces",
  );
  assertEquals(complexParsedInput.sig1.alg, "rsa-v1_5-sha256");
  assertEquals(complexParsedInput.sig1.created, 1709626184);
  assert(
    complexParsedInput.sig1.components.some((c) => c.value === "content-type"),
  );
  assert(
    complexParsedInput.sig1.components.some(
      (c) => c.value === 'value with "quotes" and spaces',
    ),
  );

  // =================================================================
  // 10. Test multiple signatures in the same headers
  // =================================================================

  const multiSigRequest = new Request("https://example.com/", {
    headers: new Headers({
      "Signature-Input": `sig1=("@method");keyid="key1";alg="rsa-v1_5-sha256";created=1709626184,sig2=("@target-uri");keyid="key2";alg="rsa-pss-sha512";created=1709626185`,
      // cSpell: disable-next-line
      "Signature": `sig1=:AQIDBA==:,sig2=:Zm9vYmFy:`,
    }),
  });

  const multiParsedInput = parseRfc9421SignatureInput(
    multiSigRequest.headers.get("Signature-Input") || "",
  );
  assertEquals(
    Object.keys(multiParsedInput).length,
    2,
    "Should parse multiple signatures",
  );
  assertEquals(multiParsedInput.sig1.keyId, "key1");
  assertEquals(multiParsedInput.sig2.keyId, "key2");
  assertEquals(multiParsedInput.sig1.alg, "rsa-v1_5-sha256");
  assertEquals(multiParsedInput.sig2.alg, "rsa-pss-sha512");

  const multiParsedSig = parseRfc9421Signature(
    multiSigRequest.headers.get("Signature") || "",
  );
  assertEquals(
    Object.keys(multiParsedSig).length,
    2,
    "Should parse multiple signature values",
  );

  // =================================================================
  // 11. Test malformed/invalid signature headers
  // =================================================================

  // Invalid Signature-Input format
  const invalidInputFormat = "this is not a valid signature-input format";
  const parsedInvalidInput = parseRfc9421SignatureInput(invalidInputFormat);
  assertEquals(
    Object.keys(parsedInvalidInput).length,
    0,
    "Should handle invalid Signature-Input format",
  );

  // Invalid Signature format
  const invalidSigFormat = "this is not a valid signature format";
  const parsedInvalidSig = parseRfc9421Signature(invalidSigFormat);
  assertEquals(
    Object.keys(parsedInvalidSig).length,
    0,
    "Should handle invalid Signature format",
  );

  // Base64 encoding errors
  const invalidBase64Sig = "sig1=:!@#$%%^&*():";
  const parsedInvalidBase64 = parseRfc9421Signature(invalidBase64Sig);
  assertEquals(
    Object.keys(parsedInvalidBase64).length,
    0,
    "Should handle invalid base64 in signature",
  );

  // =================================================================
  // 12. Test request with multiple signatures where one is valid
  // =================================================================

  // Create a request with two signatures - one valid, one invalid
  const mixedRequest = new Request("https://example.com/api/resource", {
    method: "GET",
    headers: new Headers({
      "Accept": "application/json",
      "Host": "example.com",
      "Date": "Tue, 05 Mar 2024 07:49:44 GMT",
      "Signature-Input": `${validSignatureInput},sig2=("@method" "@target-uri" "host" "date");keyid="https://example.com/invalid-key";alg="rsa-v1_5-sha256";created=${currentTimestamp}`,
      "Signature": `${validSignature},sig2=:AAAAAA==:`,
    }),
  });

  const mixedResult = await verifyRequest(mixedRequest, {
    contextLoader: mockDocumentLoader,
    documentLoader: mockDocumentLoader,
    spec: "rfc9421",
    currentTime: Temporal.Instant.from(
      `${new Date(currentTimestamp * 1000).toISOString()}`,
    ),
  });

  assertEquals(
    mixedResult,
    rsaPublicKey2,
    "Should verify when at least one signature is valid",
  );
});

test("verifyRequest() [rfc9421] test vector from Mastodon", async () => {
  const signedRequest = new Request(
    "https://www.example.com/activitypub/success",
    {
      method: "GET",
      headers: {
        Host: "www.example.com",
        "Signature-Input":
          'sig1=("@method" "@target-uri");created=1703066400;keyid="https://remote.domain/users/bob#main-key"',
        Signature:
          "sig1=:WfM6q/qBqhUyqPUDt9metjadJGtLLpmMTBzk/t+R3byKe4/TGAXC6vBB/M6NsD5qv8GCmQGtisCMQxJQO0IGODGzi+Jv+eqDJ50agMVXNV6nUOzY44c4/XTPoI98qyx1oEMa4Hefy3vSYKq96iDVAc+RDLCMTeGP3wn9wizjD1SNmU0RZI1bTB+eCkywMP9mM5zXzUOYF+Qkuf+WdEpPR1XUGPlnqfdvPalcKVfaI/VThBjI91D/lmUGoa69x4EBEHM+aJmW6086e7/dVh+FndKkdGfXslZXFZKi2flTGQZgEWLn948SqAaJQROkJg8B14Sb1NONS1qZBhK3Mum8Pg==:",
      },
    },
  );
  const result = await verifyRequest(signedRequest, {
    contextLoader: mockDocumentLoader,
    documentLoader: mockDocumentLoader,
    currentTime: Temporal.Instant.from("2023-12-20T10:00:00.0000Z"),
    spec: "rfc9421",
  });
  assertExists(result);
  assertExists(result.publicKey);
  assertEquals(result, rsaPublicKey5);
  assertEquals(
    await exportSpki(result.publicKey),
    await exportSpki(rsaPublicKey5.publicKey),
  );

  // Implicit spec
  const result2 = await verifyRequest(signedRequest, {
    contextLoader: mockDocumentLoader,
    documentLoader: mockDocumentLoader,
    currentTime: Temporal.Instant.from("2023-12-20T10:00:00.0000Z"),
  });
  assertExists(result2);
  assertExists(result2.publicKey);
  assertEquals(result2, rsaPublicKey5);
  assertEquals(
    await exportSpki(result2.publicKey),
    await exportSpki(rsaPublicKey5.publicKey),
  );
});

// cSpell: ignore keyid linzer

test("doubleKnock() function with successful first attempt", async () => {
  // Install mock fetch handler
  fetchMock.spyGlobal();

  // A counter to track the number of times the endpoint is hit
  let requestCount = 0;
  let firstRequestSpec: string | null = null;

  // Mock an endpoint that accepts RFC 9421 signatures
  fetchMock.post("https://example.com/inbox-accepts-rfc9421", (cl) => {
    requestCount++;
    const req = cl.request!;
    const signatureInputHeader = req.headers.get("Signature-Input");
    const signatureHeader = req.headers.get("Signature");

    // Check if it's an RFC 9421 signature
    if (signatureInputHeader && signatureHeader) {
      firstRequestSpec = "rfc9421";
      return new Response("", { status: 202 });
    } else {
      return new Response("Unauthorized", { status: 401 });
    }
  });

  // Create a request
  const request = new Request("https://example.com/inbox-accepts-rfc9421", {
    method: "POST",
    body: "Hello, world!",
    headers: {
      "Content-Type": "text/plain",
    },
  });

  // Create a simple spec determiner that remembers what was used
  const specDeterminer = {
    usedSpec: null as string | null,
    determineSpec(_origin: string): HttpMessageSignaturesSpec {
      // Default to RFC 9421
      return "rfc9421";
    },
    rememberSpec(_origin: string, spec: HttpMessageSignaturesSpec): void {
      this.usedSpec = spec;
    },
  };

  // Create a log function to capture what was signed
  let loggedRequest: Request | undefined;
  const logFunction = (req: Request) => {
    loggedRequest = req;
  };

  // Call doubleKnock
  const response = await doubleKnock(
    request,
    {
      keyId: rsaPublicKey2.id!,
      privateKey: rsaPrivateKey2,
    },
    {
      specDeterminer,
      log: logFunction,
    },
  );

  // Verify the response
  assertEquals(response.status, 202, "Response status should be 202 Accepted");
  assertEquals(requestCount, 1, "Only one request should have been made");
  assertEquals(
    firstRequestSpec,
    "rfc9421",
    "First attempt should use RFC 9421",
  );
  assertEquals(specDeterminer.usedSpec, "rfc9421", "Spec should be remembered");
  assertExists(loggedRequest, "Request should be logged");
  assert(
    loggedRequest?.headers.has("Signature-Input"),
    "Logged request should have RFC 9421 Signature-Input header",
  );
  assert(
    loggedRequest?.headers.has("Signature"),
    "Logged request should have RFC 9421 Signature header",
  );

  fetchMock.hardReset();
});

test("doubleKnock() function with fallback to draft-cavage", async () => {
  // Install mock fetch handler
  fetchMock.spyGlobal();

  // Track request attempts and specs used
  let requestCount = 0;
  let firstSpec: string | null = null;
  let secondSpec: string | null = null;

  // Mock an endpoint that only accepts draft-cavage signatures
  fetchMock.post("https://example.com/inbox-accepts-draft-cavage", (cl) => {
    const req = cl.request!;
    requestCount++;

    // Check which signature format was used
    if (req.headers.has("Signature-Input")) {
      // RFC 9421 format
      firstSpec = "rfc9421";
      return new Response("Not Authorized", { status: 401 });
    } else if (req.headers.has("Signature")) {
      // draft-cavage format
      secondSpec = "draft-cavage-http-signatures-12";
      return new Response("", { status: 202 });
    } else {
      return new Response("Bad Request", { status: 400 });
    }
  });

  // Create request
  const request = new Request(
    "https://example.com/inbox-accepts-draft-cavage",
    {
      method: "POST",
      body: "Test message for double-knocking",
      headers: {
        "Content-Type": "text/plain",
      },
    },
  );

  // Create a spec determiner that will track what was remembered
  const specDeterminer = {
    rememberedOrigin: null as string | null,
    rememberedSpec: null as string | null,
    determineSpec(_origin: string): HttpMessageSignaturesSpec {
      // Always try RFC 9421 first
      return "rfc9421";
    },
    rememberSpec(origin: string, spec: HttpMessageSignaturesSpec): void {
      this.rememberedOrigin = origin;
      this.rememberedSpec = spec;
    },
  };

  // Call doubleKnock with the draft-cavage-preferring server
  const response = await doubleKnock(
    request,
    {
      keyId: rsaPublicKey2.id!,
      privateKey: rsaPrivateKey2,
    },
    {
      specDeterminer,
    },
  );

  // Verify response
  assertEquals(response.status, 202, "Response status should be 202 Accepted");
  assertEquals(requestCount, 2, "Two requests should have been made");
  assertEquals(firstSpec, "rfc9421", "First attempt should use RFC 9421");
  assertEquals(
    secondSpec,
    "draft-cavage-http-signatures-12",
    "Second attempt should use draft-cavage",
  );
  assertEquals(
    specDeterminer.rememberedOrigin,
    "https://example.com",
    "Origin should be remembered",
  );
  assertEquals(
    specDeterminer.rememberedSpec,
    "draft-cavage-http-signatures-12",
    "Successful spec should be remembered",
  );

  fetchMock.hardReset();
});

test("doubleKnock() function with redirect handling", async () => {
  // Install mock fetch handler
  fetchMock.spyGlobal();

  // Track request attempts and redirects
  const requestedUrls: string[] = [];
  const responseCodes: number[] = [];
  const validatedRedirects: string[] = [];

  // Mock an endpoint that redirects
  fetchMock.post("https://example.com/redirect-endpoint", (cl) => {
    requestedUrls.push(cl.url);
    responseCodes.push(302);
    return Response.redirect("https://example.com/final-endpoint", 302);
  });

  // Mock the destination endpoint
  fetchMock.post("https://example.com/final-endpoint", (cl) => {
    requestedUrls.push(cl.url);
    responseCodes.push(202);
    return new Response("", { status: 202 });
  });

  // Create request to the redirecting endpoint
  const request = new Request("https://example.com/redirect-endpoint", {
    method: "POST",
    body: "Test message that will be redirected",
    headers: {
      "Content-Type": "text/plain",
    },
  });

  // Call doubleKnock with the redirecting server
  const response = await doubleKnock(
    request,
    {
      keyId: rsaPublicKey2.id!,
      privateKey: rsaPrivateKey2,
    },
    {
      validateRedirect(url) {
        validatedRedirects.push(url);
      },
    },
  );

  // Verify response handling and redirect following
  assertEquals(
    response.status,
    202,
    "Final response status should be 202 Accepted",
  );
  assertEquals(requestedUrls.length, 2, "Two URLs should have been requested");
  assertEquals(
    requestedUrls[0],
    "https://example.com/redirect-endpoint",
    "First request should be to redirect-endpoint",
  );
  assertEquals(
    requestedUrls[1],
    "https://example.com/final-endpoint",
    "Second request should be to final-endpoint",
  );
  assertEquals(
    responseCodes,
    [302, 202],
    "Response status codes should match expected sequence",
  );
  assertEquals(validatedRedirects, ["https://example.com/final-endpoint"]);

  fetchMock.hardReset();
});

test("doubleKnock() validates redirects after signature fallback", async () => {
  fetchMock.spyGlobal();

  let requestCount = 0;
  let privateRequestCount = 0;
  fetchMock.post("https://example.com/redirect-after-fallback", (cl) => {
    requestCount++;
    if (cl.request!.headers.has("Signature-Input")) {
      return new Response("Unauthorized", { status: 401 });
    }
    return Response.redirect("http://localhost/private", 302);
  });
  fetchMock.post("http://localhost/private", () => {
    privateRequestCount++;
    return new Response("", { status: 202 });
  });

  const request = new Request("https://example.com/redirect-after-fallback", {
    method: "POST",
    body: "Test message",
  });

  await assertRejects(
    () =>
      doubleKnock(
        request,
        {
          keyId: rsaPublicKey2.id!,
          privateKey: rsaPrivateKey2,
        },
        {
          validateRedirect(url) {
            throw new Error(`Disallowed redirect: ${url}`);
          },
        },
      ),
    Error,
    "Disallowed redirect: http://localhost/private",
  );
  assertEquals(requestCount, 2);
  assertEquals(privateRequestCount, 0);

  fetchMock.hardReset();
});

test("doubleKnock() function with both specs rejected", async () => {
  // Install mock fetch handler
  fetchMock.spyGlobal();

  // Track request attempts
  let requestCount = 0;
  const attempts: string[] = [];

  // Mock an endpoint that rejects all signatures
  fetchMock.post("https://example.com/inbox-rejects-all", (cl) => {
    const req = cl.request!;
    requestCount++;

    if (req.headers.has("Signature-Input")) {
      attempts.push("rfc9421");
    } else if (req.headers.has("Signature")) {
      attempts.push("draft-cavage");
    } else {
      attempts.push("unknown");
    }

    return new Response("Unauthorized", { status: 401 });
  });

  // Create request
  const request = new Request("https://example.com/inbox-rejects-all", {
    method: "POST",
    body: "Test message that will be rejected regardless of signature format",
    headers: {
      "Content-Type": "text/plain",
    },
  });

  // Call doubleKnock with the rejecting server
  const response = await doubleKnock(request, {
    keyId: rsaPublicKey2.id!,
    privateKey: rsaPrivateKey2,
  });

  // Verify both specs were tried and 401 was returned
  assertEquals(
    response.status,
    401,
    "Final response status should be 401 Unauthorized",
  );
  assertEquals(requestCount, 2, "Two requests should have been made");
  assertEquals(
    attempts.length,
    2,
    "Two signature attempts should have been made",
  );
  assertEquals(attempts[0], "rfc9421", "First attempt should use RFC 9421");
  assertEquals(
    attempts[1],
    "draft-cavage",
    "Second attempt should use draft-cavage",
  );

  fetchMock.hardReset();
});

test("doubleKnock() function with specDeterminer choosing draft-cavage first", async () => {
  // Install mock fetch handler
  fetchMock.spyGlobal();

  // Track request attempts
  let requestCount = 0;
  let firstSpec: string | null = null;

  // Mock an endpoint that accepts draft-cavage signatures
  fetchMock.post("https://example.com/inbox-accepts-any", (cl) => {
    const req = cl.request!;
    requestCount++;

    if (req.headers.has("Signature-Input")) {
      firstSpec = "rfc9421";
    } else if (req.headers.has("Signature")) {
      firstSpec = "draft-cavage";
    }

    return new Response("", { status: 202 });
  });

  // Create a spec determiner that will prefer draft-cavage
  const specDeterminer = {
    determineSpec(_origin: string): HttpMessageSignaturesSpec {
      // Prefer draft-cavage
      return "draft-cavage-http-signatures-12";
    },
    rememberSpec(_origin: string, _spec: HttpMessageSignaturesSpec): void {
      // Not needed for this test
    },
  };

  // Create request
  const request = new Request("https://example.com/inbox-accepts-any", {
    method: "POST",
    body: "Test message with draft-cavage preference",
    headers: {
      "Content-Type": "text/plain",
    },
  });

  // Call doubleKnock with the determiner that prefers draft-cavage
  const response = await doubleKnock(
    request,
    {
      keyId: rsaPublicKey2.id!,
      privateKey: rsaPrivateKey2,
    },
    {
      specDeterminer,
    },
  );

  // Verify draft-cavage was used and succeeded
  assertEquals(response.status, 202, "Response status should be 202 Accepted");
  assertEquals(requestCount, 1, "Only one request should have been made");
  assertEquals(
    firstSpec,
    "draft-cavage",
    "First attempt should use draft-cavage",
  );

  fetchMock.hardReset();
});

test("doubleKnock() complex redirect chain test", async () => {
  // Install mock fetch handler
  fetchMock.spyGlobal();

  // Track request attempts
  const requestedUrls: string[] = [];

  // Create a redirect chain with 3 redirects
  fetchMock.post("https://example.com/redirect1", (cl) => {
    requestedUrls.push(cl.url);
    return Response.redirect("https://example.com/redirect2", 302);
  });

  fetchMock.post("https://example.com/redirect2", (cl) => {
    requestedUrls.push(cl.url);
    return Response.redirect("https://example.com/redirect3", 307);
  });

  fetchMock.post("https://example.com/redirect3", (cl) => {
    requestedUrls.push(cl.url);
    return Response.redirect("https://example.com/final", 301);
  });

  fetchMock.post("https://example.com/final", (cl) => {
    requestedUrls.push(cl.url);
    return new Response("Success", { status: 200 });
  });

  // Create request to start of redirect chain
  const request = new Request("https://example.com/redirect1", {
    method: "POST",
    body: "Test message for redirect chain",
    headers: {
      "Content-Type": "text/plain",
    },
  });

  // Capture logs for debugging
  const logs: Request[] = [];
  const logFunction = (req: Request) => {
    logs.push(req);
  };

  // Call doubleKnock with the redirect chain
  const response = await doubleKnock(
    request,
    {
      keyId: rsaPublicKey2.id!,
      privateKey: rsaPrivateKey2,
    },
    {
      log: logFunction,
    },
  );

  // Verify the entire redirect chain was followed
  assertEquals(response.status, 200, "Final response status should be 200 OK");
  assertEquals(
    await response.text(),
    "Success",
    "Response body should be 'Success'",
  );
  assertEquals(requestedUrls.length, 4, "Four URLs should have been requested");
  assertEquals(
    requestedUrls[0],
    "https://example.com/redirect1",
    "First request should be to redirect1",
  );
  assertEquals(
    requestedUrls[1],
    "https://example.com/redirect2",
    "Second request should be to redirect2",
  );
  assertEquals(
    requestedUrls[2],
    "https://example.com/redirect3",
    "Third request should be to redirect3",
  );
  assertEquals(
    requestedUrls[3],
    "https://example.com/final",
    "Fourth request should be to final",
  );

  // Verify each request in the chain was properly signed
  assertEquals(logs.length, 4, "Four requests should have been logged");
  for (const loggedReq of logs) {
    assert(
      loggedReq.headers.has("Signature-Input") ||
        loggedReq.headers.has("Signature"),
      "Each request should be signed with either RFC 9421 or draft-cavage",
    );
  }

  fetchMock.hardReset();
});

test("doubleKnock() throws on too many redirects", async () => {
  fetchMock.spyGlobal();

  let requestCount = 0;
  fetchMock.post("begin:https://example.com/too-many-redirects/", (cl) => {
    requestCount++;
    const index = Number(cl.url.split("/").at(-1));
    return Response.redirect(
      `https://example.com/too-many-redirects/${index + 1}`,
      302,
    );
  });

  const request = new Request("https://example.com/too-many-redirects/0", {
    method: "POST",
    body: "Redirect loop",
    headers: {
      "Content-Type": "text/plain",
    },
  });

  await assertRejects(
    () =>
      doubleKnock(request, {
        keyId: rsaPublicKey2.id!,
        privateKey: rsaPrivateKey2,
      }),
    Error,
    "Too many redirections",
  );
  assertEquals(requestCount, 21);

  fetchMock.hardReset();
});

test("doubleKnock() respects maxRedirection option", async () => {
  fetchMock.spyGlobal();

  let requestCount = 0;
  fetchMock.post(
    "begin:https://example.com/custom-too-many-redirects/",
    (cl) => {
      requestCount++;
      const index = Number(cl.url.split("/").at(-1));
      return Response.redirect(
        `https://example.com/custom-too-many-redirects/${index + 1}`,
        302,
      );
    },
  );

  const request = new Request(
    "https://example.com/custom-too-many-redirects/0",
    {
      method: "POST",
      body: "Redirect loop",
      headers: {
        "Content-Type": "text/plain",
      },
    },
  );

  await assertRejects(
    () =>
      doubleKnock(
        request,
        {
          keyId: rsaPublicKey2.id!,
          privateKey: rsaPrivateKey2,
        },
        { maxRedirection: 1 },
      ),
    Error,
    "Too many redirections",
  );
  assertEquals(requestCount, 2);

  fetchMock.hardReset();
});

test("doubleKnock() detects redirect loops", async () => {
  fetchMock.spyGlobal();

  let requestCount = 0;
  fetchMock.post("https://example.com/redirect-loop-a", () => {
    requestCount++;
    return Response.redirect("https://example.com/redirect-loop-b", 302);
  });
  fetchMock.post("https://example.com/redirect-loop-b", () => {
    requestCount++;
    return Response.redirect("https://example.com/redirect-loop-a", 302);
  });

  const request = new Request("https://example.com/redirect-loop-a", {
    method: "POST",
    body: "Redirect loop",
    headers: {
      "Content-Type": "text/plain",
    },
  });

  await assertRejects(
    () =>
      doubleKnock(request, {
        keyId: rsaPublicKey2.id!,
        privateKey: rsaPrivateKey2,
      }),
    Error,
    "Redirect loop detected",
  );
  assertEquals(requestCount, 2);

  fetchMock.hardReset();
});

test("doubleKnock() retries idempotent request transport errors", async () => {
  fetchMock.spyGlobal();

  try {
    let requestCount = 0;
    fetchMock.get("https://example.com/flaky-document", () => {
      requestCount++;
      if (requestCount === 1) {
        throw new TypeError("temporary DNS failure");
      }
      return new Response("Success", { status: 200 });
    });

    const request = new Request("https://example.com/flaky-document");
    const response = await doubleKnock(request, {
      keyId: rsaPublicKey2.id!,
      privateKey: rsaPrivateKey2,
    });

    assertEquals(response.status, 200);
    assertEquals(await response.text(), "Success");
    assertEquals(requestCount, 2);
  } finally {
    fetchMock.hardReset();
  }
});

test("doubleKnock() wraps repeated transport errors", async () => {
  fetchMock.spyGlobal();

  try {
    let requestCount = 0;
    const failure = new TypeError("DNS lookup failed");
    fetchMock.get("https://example.com/unreachable-document", () => {
      requestCount++;
      throw failure;
    });

    const request = new Request("https://example.com/unreachable-document");
    const error = await assertRejects(
      () =>
        doubleKnock(request, {
          keyId: rsaPublicKey2.id!,
          privateKey: rsaPrivateKey2,
        }),
      FetchError,
      "DNS lookup failed",
    );

    assertEquals(error.url.href, "https://example.com/unreachable-document");
    assertEquals(error.cause, failure);
    assertEquals(requestCount, 2);
  } finally {
    fetchMock.hardReset();
  }
});

test("doubleKnock() does not retry non-idempotent transport errors", async () => {
  fetchMock.spyGlobal();

  try {
    let requestCount = 0;
    const failure = new TypeError("connection reset");
    fetchMock.post("https://example.com/flaky-inbox", () => {
      requestCount++;
      throw failure;
    });

    const request = new Request("https://example.com/flaky-inbox", {
      method: "POST",
      body: "Test activity content",
      headers: {
        "Content-Type": "application/activity+json",
      },
    });
    const error = await assertRejects(
      () =>
        doubleKnock(request, {
          keyId: rsaPublicKey2.id!,
          privateKey: rsaPrivateKey2,
        }),
      FetchError,
      "connection reset",
    );

    assertEquals(error.url.href, "https://example.com/flaky-inbox");
    assertEquals(error.cause, failure);
    assertEquals(requestCount, 1);
  } finally {
    fetchMock.hardReset();
  }
});

test("doubleKnock() preserves Request signal abort reasons", async () => {
  const controller = new AbortController();
  const abortReason = "request aborted";
  controller.abort(abortReason);

  const request = new Request("https://example.com/request-abort", {
    signal: controller.signal,
  });
  const error = await assertRejects(() =>
    doubleKnock(request, {
      keyId: rsaPublicKey2.id!,
      privateKey: rsaPrivateKey2,
    }),
  );

  assertEquals(error, abortReason);
});

test("doubleKnock() preserves Request signal aborts during retry delay", async () => {
  fetchMock.spyGlobal();

  try {
    let requestCount = 0;
    const controller = new AbortController();
    const abortReason = "retry aborted";
    fetchMock.get("https://example.com/aborted-retry", () => {
      requestCount++;
      setTimeout(() => controller.abort(abortReason));
      throw new TypeError("temporary DNS failure");
    });

    const request = new Request("https://example.com/aborted-retry", {
      signal: controller.signal,
    });
    const error = await assertRejects(() =>
      doubleKnock(request, {
        keyId: rsaPublicKey2.id!,
        privateKey: rsaPrivateKey2,
      }),
    );

    assertEquals(error, abortReason);
    assertEquals(requestCount, 1);
  } finally {
    fetchMock.hardReset();
  }
});

test("doubleKnock() prefers Request aborts over transport errors", async () => {
  fetchMock.spyGlobal();

  try {
    let requestCount = 0;
    const controller = new AbortController();
    const abortReason = "transport aborted";
    fetchMock.get("https://example.com/abort-with-transport-error", () => {
      requestCount++;
      controller.abort(abortReason);
      throw new TypeError("temporary DNS failure");
    });

    const request = new Request(
      "https://example.com/abort-with-transport-error",
      { signal: controller.signal },
    );
    const error = await assertRejects(() =>
      doubleKnock(request, {
        keyId: rsaPublicKey2.id!,
        privateKey: rsaPrivateKey2,
      }),
    );

    assertEquals(error, abortReason);
    assertEquals(requestCount, 1);
  } finally {
    fetchMock.hardReset();
  }
});

test("doubleKnock() async specDeterminer test", async () => {
  // Install mock fetch handler
  fetchMock.spyGlobal();

  // Track request attempts
  let requestCount = 0;
  let specUsed: string | null = null;

  // Mock an endpoint that accepts both types of signatures
  fetchMock.post("https://example.com/inbox-async-determiner", (cl) => {
    const req = cl.request!;
    requestCount++;

    if (req.headers.has("Signature-Input")) {
      specUsed = "rfc9421";
    } else if (req.headers.has("Signature")) {
      specUsed = "draft-cavage-http-signatures-12";
    }

    return new Response("", { status: 202 });
  });

  // Create an async spec determiner that returns after a delay
  const specDeterminer = {
    async determineSpec(_origin: string): Promise<HttpMessageSignaturesSpec> {
      // Simulate async database lookup
      await new Promise((resolve) => setTimeout(resolve, 10));
      return "draft-cavage-http-signatures-12";
    },
    async rememberSpec(_origin: string, _spec: string): Promise<void> {
      // Simulate async database write
      await new Promise((resolve) => setTimeout(resolve, 10));
    },
  };

  // Create request
  const request = new Request("https://example.com/inbox-async-determiner", {
    method: "POST",
    body: "Test message with async spec determiner",
    headers: {
      "Content-Type": "text/plain",
    },
  });

  // Call doubleKnock with the async determiner
  const response = await doubleKnock(
    request,
    {
      keyId: rsaPublicKey2.id!,
      privateKey: rsaPrivateKey2,
    },
    {
      specDeterminer,
    },
  );

  // Verify the async determiner was used correctly
  assertEquals(response.status, 202, "Response status should be 202 Accepted");
  assertEquals(requestCount, 1, "Only one request should have been made");
  assertEquals(
    specUsed,
    "draft-cavage-http-signatures-12",
    "Should use spec from async determiner",
  );

  fetchMock.hardReset();
});

const lifecycleIdentity = {
  keyId: rsaPublicKey2.id!,
  privateKey: rsaPrivateKey2,
};

test("doubleKnockScoped() observes each actual GET and HEAD transport retry", async (t) => {
  for (const method of ["GET", "HEAD"]) {
    await t.step(method, async () => {
      const url = "https://example.com/transport-observation";
      const observed: Request[] = [];
      let submissions = 0;
      let closes = 0;
      const result = await doubleKnockScoped(
        new Request(url, { method }),
        {
          keyId: rsaPublicKey2.id!,
          privateKey: rsaPrivateKey2,
        },
        {},
        () =>
          Promise.resolve({
            url: new URL(url),
            fetch() {
              submissions++;
              return submissions === 1
                ? Promise.reject(new TypeError("temporary failure"))
                : Promise.resolve(new Response(null, { status: 202 }));
            },
            close() {
              closes++;
              return Promise.resolve();
            },
          }),
        (response) => Promise.resolve(response.status),
        {
          fetch(request, submit) {
            observed.push(request);
            return submit();
          },
          response() {},
          error() {
            throw new Error("transport retry must not be a local failure");
          },
        },
      );
      assertEquals(result, 202);
      assertEquals(submissions, 2);
      assertEquals(observed.length, 2);
      assert(
        observed[0] === observed[1],
        "transport retry reuses the signed request",
      );
      assertEquals(observed[0].method, method);
      assertEquals(closes, 1);
    });
  }
});

test("doubleKnockScoped() keeps challenge retries and fallback in the validated hop", async () => {
  const url = "https://example.com/lifecycle/challenge-fallback";
  const hops = recordHops((_, index): RecordedResponseInit =>
    index === 1
      ? {
          status: 401,
          headers: {
            "Accept-Signature":
              'challenge=("@method" "@target-uri" "content-digest");nonce="challenge-nonce"',
          },
          body: "Challenge",
        }
      : index === 2
        ? { status: 401, body: "Unauthorized" }
        : { status: 202, body: "Accepted" },
  );
  const result = await doubleKnockScoped(
    new Request(url, { method: "POST", body: "activity" }),
    lifecycleIdentity,
    {},
    hops.openHop,
    (response) => response.text(),
  );
  assertEquals(result, "Accepted");
  assertEquals(hops.events, [
    `open ${url}`,
    `fetch #1 ${url}`,
    "cancel #1",
    `fetch #2 ${url}`,
    "cancel #2",
    `fetch #3 ${url}`,
    "consumed #3",
    `close ${url}`,
  ]);
  assertStringIncludes(
    hops.requests[1].headers.get("Signature-Input")!,
    'nonce="challenge-nonce"',
  );
  assertFalse(hops.requests[2].headers.has("Signature-Input"));
  hops.assertInvariants();
});

test("doubleKnockScoped() reopens the session after challenge redirects", async () => {
  const url = "https://example.com/lifecycle/challenge-redirect";
  const next = "https://other.example/lifecycle/final";
  const validated: string[] = [];
  const hops = recordHops((_, index): RecordedResponseInit =>
    index === 1
      ? {
          status: 401,
          headers: { "Accept-Signature": 'challenge=("@method");created' },
          body: "Challenge",
        }
      : index === 2
        ? { status: 307, headers: { Location: next }, body: "Redirect" }
        : { status: 200, body: "Done" },
  );
  const result = await doubleKnockScoped(
    new Request(url, { method: "POST", body: "activity" }),
    lifecycleIdentity,
    {
      validateRedirect: (target) => {
        validated.push(target);
      },
    },
    hops.openHop,
    (response) => response.text(),
  );
  assertEquals(result, "Done");
  assertEquals(validated, [next]);
  assertEquals(hops.events, [
    `open ${url}`,
    `fetch #1 ${url}`,
    "cancel #1",
    `fetch #2 ${url}`,
    "cancel #2",
    `close ${url}`,
    `open ${next}`,
    `fetch #3 ${next}`,
    "consumed #3",
    `close ${next}`,
  ]);
  assertEquals(await hops.requests[2].text(), "activity");
  hops.assertInvariants();
});

test("doubleKnockScoped() preserves maxRedirection across challenge redirects", async (t) => {
  for (const maxRedirection of [0, 1]) {
    await t.step(`limit ${maxRedirection}`, async () => {
      const url = "https://example.com/lifecycle/challenge-limit";
      const hops = recordHops((request, index): RecordedResponseInit =>
        index % 2 === 1
          ? {
              status: 401,
              headers: { "Accept-Signature": 'challenge=("@method");created' },
              body: "Challenge",
            }
          : {
              status: 307,
              headers: { Location: `${request.url}/next` },
              body: "Redirect",
            },
      );
      await assertRejects(
        () =>
          doubleKnockScoped(
            new Request(url, { method: "POST", body: "activity" }),
            lifecycleIdentity,
            { maxRedirection },
            hops.openHop,
            (response) => response.text(),
          ),
        FetchError,
        `Too many redirections (${maxRedirection + 1})`,
      );
      assertEquals(hops.requests.length, 2 * (maxRedirection + 1));
      assertEquals(
        hops.events.filter((event) => event.startsWith("open ")).length,
        maxRedirection + 1,
      );
      assertEquals(
        hops.events.filter((event) => event.startsWith("cancel #")).length,
        hops.requests.length,
      );
      hops.assertInvariants();
    });
  }
});

test("doubleKnockScoped() detects loops after challenge redirects", async () => {
  const url = "https://example.com/lifecycle/challenge-loop";
  const hops = recordHops((_, index): RecordedResponseInit =>
    index === 1
      ? {
          status: 401,
          headers: { "Accept-Signature": 'challenge=("@method");created' },
          body: "Challenge",
        }
      : { status: 307, headers: { Location: url }, body: "Redirect" },
  );
  await assertRejects(
    () =>
      doubleKnockScoped(
        new Request(url, { method: "POST", body: "activity" }),
        lifecycleIdentity,
        {},
        hops.openHop,
        (response) => response.text(),
      ),
    FetchError,
    "Redirect loop detected",
  );
  assertEquals(hops.requests.length, 2);
  assertEquals(hops.events, [
    `open ${url}`,
    `fetch #1 ${url}`,
    "cancel #1",
    `fetch #2 ${url}`,
    "cancel #2",
    `close ${url}`,
  ]);
  hops.assertInvariants();
});

test("doubleKnockScoped() closes the session when aborted while determining the spec", async () => {
  const url = "https://example.com/lifecycle/aborted-spec";
  const hops = recordHops(() => ({ status: 202, body: "Accepted" }));
  const controller = new AbortController();
  const reason = new Error("spec determination aborted");
  const error = await assertRejects(
    () =>
      doubleKnockScoped(
        new Request(url, { method: "POST", body: "activity" }),
        lifecycleIdentity,
        {
          signal: controller.signal,
          specDeterminer: {
            determineSpec() {
              controller.abort(reason);
              return Promise.resolve("rfc9421" as const);
            },
            rememberSpec: () => Promise.resolve(),
          },
        },
        hops.openHop,
        (response) => response.text(),
      ),
    Error,
    "spec determination aborted",
  );
  assertEquals(error, reason);
  assertEquals(hops.events, [`open ${url}`, `close ${url}`]);
  assertEquals(hops.requests, []);
  hops.assertInvariants();
});

test("doubleKnockScoped() retries another spec on the same hop", async () => {
  const url = "https://example.com/lifecycle/retry";
  const hops = recordHops((_, index) =>
    index === 1
      ? { status: 401, body: "Unauthorized" }
      : { status: 202, body: "Accepted" },
  );
  const result = await doubleKnockScoped(
    new Request(url, { method: "POST", body: "activity" }),
    lifecycleIdentity,
    {},
    hops.openHop,
    (response) => response.text(),
  );
  assertEquals(result, "Accepted");
  assertEquals(hops.events, [
    `open ${url}`,
    `fetch #1 ${url}`,
    "cancel #1",
    `fetch #2 ${url}`,
    "consumed #2",
    `close ${url}`,
  ]);
  assertEquals(
    hops.requests.map((r) => r.headers.has("Signature-Input")),
    [true, false],
  );
  hops.assertInvariants();
});

test("doubleKnockScoped() closes the retried hop before a redirect", async () => {
  const url = "https://example.com/lifecycle/retry-redirect";
  const next = "https://example.com/lifecycle/final";
  const hops = recordHops((_, index) =>
    index === 1
      ? { status: 401, body: "Unauthorized" }
      : index === 2
        ? { status: 302, headers: { Location: next }, body: "Found" }
        : { status: 200, body: "Done" },
  );
  const result = await doubleKnockScoped(
    new Request(url, { method: "POST", body: "activity" }),
    lifecycleIdentity,
    {},
    hops.openHop,
    (response) => response.text(),
  );
  assertEquals(result, "Done");
  assertEquals(hops.events, [
    `open ${url}`,
    `fetch #1 ${url}`,
    "cancel #1",
    `fetch #2 ${url}`,
    "cancel #2",
    `close ${url}`,
    `open ${next}`,
    `fetch #3 ${next}`,
    "consumed #3",
    `close ${next}`,
  ]);
  assertEquals(await hops.requests[2].text(), "activity");
  hops.assertInvariants();
});

test("doubleKnockScoped() retries transport errors on the same hop", async (t) => {
  await t.step("GET", async () => {
    const url = "https://example.com/lifecycle/flaky";
    const hops = recordHops((_, index) => {
      if (index === 1) throw new TypeError("connection reset");
      return { body: "Success" };
    });
    const result = await doubleKnockScoped(
      new Request(url),
      lifecycleIdentity,
      {},
      hops.openHop,
      (response) => response.text(),
    );
    assertEquals(result, "Success");
    assertEquals(hops.events, [
      `open ${url}`,
      `fetch #1 ${url}`,
      `fetch #2 ${url}`,
      "consumed #2",
      `close ${url}`,
    ]);
    hops.assertInvariants();
  });

  await t.step("POST", async () => {
    const url = "https://example.com/lifecycle/flaky-inbox";
    const hops = recordHops(() => {
      throw new TypeError("connection reset");
    });
    await assertRejects(
      () =>
        doubleKnockScoped(
          new Request(url, { method: "POST", body: "activity" }),
          lifecycleIdentity,
          {},
          hops.openHop,
          (response) => response.text(),
        ),
      FetchError,
    );
    assertEquals(hops.events, [
      `open ${url}`,
      `fetch #1 ${url}`,
      `close ${url}`,
    ]);
    hops.assertInvariants();
  });
});

// Captures the debug logs of fedify while running the given function:
async function captureLogs(fn: () => Promise<void>): Promise<LogRecord[]> {
  const records: LogRecord[] = [];
  await configure({
    sinks: { buffer: (record) => records.push(record) },
    loggers: [
      { category: "fedify", sinks: ["buffer"], lowestLevel: "debug" },
      { category: ["logtape", "meta"], sinks: [] },
    ],
    reset: true,
  });
  try {
    await fn();
    // Let the rejected cancellations be logged:
    await new Promise((resolve) => setTimeout(resolve, 0));
  } finally {
    await reset();
  }
  return records;
}

test("doubleKnockScoped() logs a redirect body failing to cancel and follows the redirect", async () => {
  const url = "https://example.com/lifecycle/cancel-failure";
  const next = "https://example.com/lifecycle/cancel-failure-final";
  const hops = recordHops((_, index) =>
    index === 1
      ? {
          status: 302,
          headers: { Location: next },
          body: "Found",
          failCancel: true,
        }
      : { status: 200, body: "Done" },
  );
  let result: string | undefined;
  const records = await captureLogs(async () => {
    result = await doubleKnockScoped(
      new Request(url),
      lifecycleIdentity,
      {},
      hops.openHop,
      (response) => response.text(),
    );
  });
  assertEquals(result, "Done");
  assertEquals(hops.events, [
    `open ${url}`,
    `fetch #1 ${url}`,
    "cancel #1",
    `close ${url}`,
    `open ${next}`,
    `fetch #2 ${next}`,
    "consumed #2",
    `close ${next}`,
  ]);
  const failures = records.filter(
    (r) =>
      r.rawMessage === "Failed to cancel the response body from {url}: {error}",
  );
  assertEquals(
    failures.map((r) => [r.level, r.properties.url]),
    [["debug", url]],
  );
  assertEquals(
    (failures[0].properties.error as Error).message,
    "cancel #1 failed",
  );
  hops.assertInvariants();
});

test("doubleKnockScoped() is not blocked by a body cancellation that never settles", async () => {
  const url = "https://example.com/lifecycle/hanging-cancel";
  const next = "https://example.com/lifecycle/hanging-cancel-final";
  const hops = recordHops((_, index) =>
    index === 1
      ? { status: 401, body: "Unauthorized", hangCancel: true }
      : index === 2
        ? {
            status: 302,
            headers: { Location: next },
            body: "Found",
            hangCancel: true,
          }
        : { status: 200, body: "Done", hangCancel: true },
  );
  const result = await doubleKnockScoped(
    new Request(url, { method: "POST", body: "activity" }),
    lifecycleIdentity,
    {},
    hops.openHop,
    // Leaves the final body to be cancelled by close():
    (response) => Promise.resolve(response.status),
  );
  assertEquals(result, 200);
  assertEquals(hops.events, [
    `open ${url}`,
    `fetch #1 ${url}`,
    "cancel #1",
    `fetch #2 ${url}`,
    "cancel #2",
    `close ${url}`,
    `open ${next}`,
    `fetch #3 ${next}`,
    "cancel #3 by close",
    `close ${next}`,
  ]);
  hops.assertInvariants();
});

test("doubleKnockScoped() completes with responses cloned by fetch-mock", async () => {
  // fetch-mock returns a clone (a tee branch) of a Response instance, whose
  // cancellation never settles on Node.js:
  fetchMock.spyGlobal();
  try {
    let attempts = 0;
    fetchMock.post("https://example.com/tee/redirect", () => {
      attempts++;
      return attempts === 1
        ? new Response("Unauthorized", { status: 401 })
        : new Response("Found", {
            status: 302,
            headers: { Location: "https://example.com/tee/final" },
          });
    });
    fetchMock.post(
      "https://example.com/tee/final",
      () => new Response("Accepted", { status: 202 }),
    );
    const request = () =>
      new Request("https://example.com/tee/redirect", {
        method: "POST",
        body: "activity",
      });
    const status = await doubleKnockScoped(
      request(),
      lifecycleIdentity,
      {},
      openDirectFetch,
      (response) => Promise.resolve(response.status),
    );
    assertEquals(status, 202);
    assertEquals(attempts, 2);

    attempts = 0;
    const response = await doubleKnock(request(), lifecycleIdentity);
    assertEquals(response.status, 202);
    assertEquals(await response.text(), "Accepted");
    assertEquals(attempts, 2);
  } finally {
    fetchMock.hardReset();
  }
});

test("doubleKnockScoped() closes the session when consuming fails", async (t) => {
  const url = "https://example.com/lifecycle/consume";
  await t.step("exception", async () => {
    const hops = recordHops(() => ({ body: "x".repeat(1024) }));
    const error = new Error("consume failed");
    await assertRejects(
      () =>
        doubleKnockScoped(
          new Request(url),
          lifecycleIdentity,
          {},
          hops.openHop,
          async (response) => {
            const reader = response.body!.getReader();
            await reader.read();
            reader.releaseLock();
            throw error;
          },
        ),
      Error,
      "consume failed",
    );
    assertEquals(hops.events, [
      `open ${url}`,
      `fetch #1 ${url}`,
      "cancel #1 by close",
      `close ${url}`,
    ]);
    hops.assertInvariants();
  });

  await t.step("abort", async () => {
    const hops = recordHops(() => ({ body: "Success" }));
    const controller = new AbortController();
    const reason = new Error("aborted while consuming");
    const error = await assertRejects(() =>
      doubleKnockScoped(
        new Request(url),
        lifecycleIdentity,
        { signal: controller.signal },
        hops.openHop,
        () => {
          controller.abort(reason);
          controller.signal.throwIfAborted();
          return Promise.resolve();
        },
      ),
    );
    assert(error === reason);
    assertEquals(hops.events, [
      `open ${url}`,
      `fetch #1 ${url}`,
      "cancel #1 by close",
      `close ${url}`,
    ]);
    hops.assertInvariants();
  });
});

test("doubleKnock() returns the final response without cancelling its body", async () => {
  const url = "https://example.com/lifecycle/public";
  const next = "https://example.com/lifecycle/public-final";
  const events: string[] = [];
  const responses: RecordedResponse[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = ((input: RequestInfo | URL) => {
    const requestUrl = input instanceof Request ? input.url : String(input);
    const index = responses.length + 1;
    events.push(`fetch #${index} ${requestUrl}`);
    const recorded = createRecordedResponse(
      events,
      index,
      requestUrl === url
        ? { status: 302, headers: { Location: next }, body: "Found" }
        : { status: 200, body: "Done" },
    );
    responses.push(recorded);
    return Promise.resolve(recorded.response);
  }) as typeof globalThis.fetch;
  try {
    const response = await doubleKnock(new Request(url), lifecycleIdentity);
    assertEquals(events, [`fetch #1 ${url}`, "cancel #1", `fetch #2 ${next}`]);
    assertFalse(responses[1].settled());
    assertEquals(await response.text(), "Done");
    assertEquals(events.at(-1), "consumed #2");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("doubleKnock() is not blocked by a body cancellation that never settles", async () => {
  const url = "https://example.com/lifecycle/public-hanging";
  const next = "https://example.com/lifecycle/public-hanging-final";
  const events: string[] = [];
  const originalFetch = globalThis.fetch;
  let index = 0;
  globalThis.fetch = ((input: RequestInfo | URL) => {
    const requestUrl = input instanceof Request ? input.url : String(input);
    index++;
    events.push(`fetch #${index} ${requestUrl}`);
    return Promise.resolve(
      createRecordedResponse(
        events,
        index,
        index === 1
          ? { status: 401, body: "Unauthorized", hangCancel: true }
          : index === 2
            ? {
                status: 302,
                headers: { Location: next },
                body: "Found",
                hangCancel: true,
              }
            : { status: 200, body: "Done" },
      ).response,
    );
  }) as typeof globalThis.fetch;
  try {
    const response = await doubleKnock(
      new Request(url, { method: "POST", body: "activity" }),
      lifecycleIdentity,
    );
    assertEquals(events, [
      `fetch #1 ${url}`,
      "cancel #1",
      `fetch #2 ${url}`,
      "cancel #2",
      `fetch #3 ${next}`,
    ]);
    assertEquals(await response.text(), "Done");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("timingSafeEqual()", async (t) => {
  await t.step("should return true for equal empty arrays", () => {
    const a = new Uint8Array([]);
    const b = new Uint8Array([]);
    assert(timingSafeEqual(a, b));
  });

  await t.step("should return true for equal non-empty arrays", async (t2) => {
    const testCases = [
      { a: [1, 2, 3], b: [1, 2, 3], name: "simple sequence" },
      { a: [0, 0, 0], b: [0, 0, 0], name: "sequence of zeros" },
      { a: [255, 128, 0, 42], b: [255, 128, 0, 42], name: "varied bytes" },
      {
        a: Array.from({ length: 100 }, (_, i) => i),
        b: Array.from({ length: 100 }, (_, i) => i),
        name: "longer sequence (0-99)",
      },
    ];

    for (const tc of testCases) {
      await t2.step(tc.name, () => {
        assert(timingSafeEqual(new Uint8Array(tc.a), new Uint8Array(tc.b)));
      });
    }
  });

  await t.step("should return true for reference equality", () => {
    const arr = new Uint8Array([10, 20, 30, 99, 100, 0]);
    assert(
      timingSafeEqual(arr, arr),
      "Array should be equal to itself by reference",
    );
  });

  await t.step(
    "should return false for arrays with same length but different content",
    async (t2) => {
      const testCases = [
        { a: [1, 2, 3], b: [0, 2, 3], name: "difference at start" },
        { a: [1, 2, 3], b: [1, 0, 3], name: "difference in middle" },
        { a: [1, 2, 3], b: [1, 2, 0], name: "difference at end" },
        { a: [0], b: [1], name: "single byte difference" },
        {
          a: [255, 0, 255],
          b: [255, 1, 255],
          name: "middle byte differs with edge values",
        },
      ];

      for (const tc of testCases) {
        await t2.step(tc.name, () => {
          assertFalse(
            timingSafeEqual(new Uint8Array(tc.a), new Uint8Array(tc.b)),
          );
        });
      }
    },
  );

  await t.step(
    "should return false for arrays with different lengths",
    async (t2) => {
      const testCases = [
        { a: [1, 2, 3], b: [1, 2], name: "b shorter" },
        { a: [1, 2], b: [1, 2, 3], name: "a shorter" },
        { a: [], b: [1, 2, 3], name: "a empty, b non-empty" },
        { a: [1, 2, 3], b: [], name: "a non-empty, b empty" },
      ];

      for (const tc of testCases) {
        await t2.step(tc.name, () => {
          assertFalse(
            timingSafeEqual(new Uint8Array(tc.a), new Uint8Array(tc.b)),
          );
        });
      }
    },
  );

  await t.step(
    "should return false where content matches up to shorter length",
    async (t2) => {
      const testCases = [
        { a: [1, 2], b: [1, 2, 0], name: "a is prefix, b has trailing zero" },
        { a: [1, 2, 0], b: [1, 2], name: "b is prefix, a has trailing zero" },
        { a: [0], b: [0, 0], name: "single zero vs two zeros" },
        { a: [0, 0], b: [0], name: "two zeros vs single zero" },
      ];

      for (const tc of testCases) {
        await t2.step(tc.name, () => {
          assertFalse(
            timingSafeEqual(new Uint8Array(tc.a), new Uint8Array(tc.b)),
          );
        });
      }
    },
  );

  await t.step(
    "should correctly handle comparisons involving padding bytes",
    async (t2) => {
      await t2.step("a=[1], b=[1,0] (b longer with trailing zero)", () => {
        const a1 = new Uint8Array([1]);
        const b1 = new Uint8Array([1, 0]);
        assertFalse(timingSafeEqual(a1, b1));
      });

      await t2.step("a=[1,0], b=[1] (a longer with trailing zero)", () => {
        const a2 = new Uint8Array([1, 0]);
        const b2 = new Uint8Array([1]);
        assertFalse(timingSafeEqual(a2, b2));
      });
    },
  );
});

test("signRequest() [rfc9421] error handling for invalid signature base creation", async () => {
  // Test that createRfc9421SignatureBase errors are properly caught and wrapped
  // We'll test this by directly calling createRfc9421SignatureBase with invalid input
  const request = new Request("https://example.com/test", {
    method: "POST",
    body: "test body",
  });

  // First verify that createRfc9421SignatureBase throws for unsupported components
  await assertThrows(
    () => {
      createRfc9421SignatureBase(
        request,
        [{ value: "@unsupported", params: {} }], // This will trigger the "Unsupported derived component" error
        'alg="rsa-pss-sha256";keyid="https://example.com/key2";created=1234567890',
      );
    },
    Error,
    "Unsupported derived component: @unsupported",
  );

  // The actual error handling in signRequest is tested indirectly by ensuring
  // that normal signing operations work without throwing the wrapped error
  const signedRequest = await signRequest(
    request,
    rsaPrivateKey2,
    new URL("https://example.com/key2"),
    { spec: "rfc9421" },
  );

  // Verify that the request was signed successfully
  assertExists(signedRequest.headers.get("Signature-Input"));
  assertExists(signedRequest.headers.get("Signature"));
});

test("verifyRequest() [rfc9421] error handling for invalid signature base creation", async () => {
  // Create a request with a malformed signature input that will cause createRfc9421SignatureBase to fail
  const request = new Request("https://example.com/test", {
    method: "GET",
    headers: {
      "Accept": "application/json",
      // Add a malformed signature input that references an unsupported component
      "Signature-Input":
        'sig1=("@unsupported");alg="rsa-pss-sha256";keyid="https://example.com/key2";created=1234567890',
      "Signature": "sig1=:invalid_signature_data:",
    },
  });

  // Attempt verification with the malformed signature input
  // This should fail gracefully and return null instead of throwing
  const result = await verifyRequest(request, {
    spec: "rfc9421",
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });

  assertEquals(
    result,
    null,
    "Verification should fail gracefully for malformed signature inputs",
  );
});

test("doubleKnock() regression test for TypeError: unusable bug #294", async () => {
  // This test reproduces the bug where request.clone().body in the second redirect
  // handling path causes "TypeError: unusable" when the body is consumed before
  // subsequent clone() calls in signRequest functions.

  fetchMock.spyGlobal();

  let requestCount = 0;

  // Mock server that:
  // 1. Returns 401 for first spec (triggers retry with different spec)
  // 2. Returns 302 redirect for second spec (triggers redirect handling)
  // 3. Returns 200 for final destination
  fetchMock.post("https://example.com/inbox-retry-redirect", (_cl) => {
    requestCount++;

    if (requestCount === 1) {
      // First request: reject to trigger retry with different spec
      return new Response("Unauthorized", { status: 401 });
    } else if (requestCount === 2) {
      // Second request: redirect to trigger the problematic redirect handling
      return Response.redirect("https://example.com/final-destination", 302);
    }

    return new Response("Should not reach here", { status: 500 });
  });

  // Mock final destination
  fetchMock.post("https://example.com/final-destination", () => {
    return new Response("Success", { status: 200 });
  });

  const request = new Request("https://example.com/inbox-retry-redirect", {
    method: "POST",
    body: "Test activity content",
    headers: {
      "Content-Type": "application/activity+json",
    },
  });

  // This should trigger the bug: 401 -> retry -> 302 -> TypeError: unusable
  // because the second redirect path uses request.clone().body instead of
  // await request.clone().arrayBuffer()
  const response = await doubleKnock(request, {
    keyId: rsaPublicKey2.id!,
    privateKey: rsaPrivateKey2,
  });

  // The test should pass after the fix
  assertEquals(response.status, 200);
  assertEquals(requestCount, 2, "Should make 2 requests before redirect");

  fetchMock.hardReset();
});

test("doubleKnock() regression test for redirect handling bug", async () => {
  // This test reproduces the bug where the redirect handling in doubleKnock
  // would throw for a path only Location header

  fetchMock.spyGlobal();

  fetchMock.post("https://example.com/inbox-retry-redirect", (_cl) => {
    return new Response(null, {
      status: 302,
      headers: {
        location: "/final-destination",
      },
    });
  });

  fetchMock.post("https://example.com/final-destination", () => {
    return new Response("Success", { status: 200 });
  });

  const request = new Request("https://example.com/inbox-retry-redirect", {
    method: "POST",
    body: "Test activity content",
    headers: {
      "Content-Type": "application/activity+json",
    },
  });

  const response = await doubleKnock(request, {
    keyId: rsaPublicKey2.id!,
    privateKey: rsaPrivateKey2,
  });

  assertEquals(response.status, 200);

  fetchMock.hardReset();
});

test(
  "signRequest() and verifyRequest() cancellation",
  {
    sanitizeResources: false,
    sanitizeOps: false,
  },
  async (t) => {
    fetchMock.spyGlobal();

    await t.step("doubleKnock cancellation", async () => {
      fetchMock.post(
        "https://example.com/slow-endpoint",
        () =>
          new Promise((resolve) => {
            setTimeout(() => {
              resolve(new Response("", { status: 202 }));
            }, 1000);
          }),
      );

      const request = new Request("https://example.com/slow-endpoint", {
        method: "POST",
        body: "Test message",
        headers: {
          "Content-Type": "text/plain",
        },
      });

      const controller = new AbortController();
      const promise = doubleKnock(
        request,
        {
          keyId: rsaPublicKey2.id!,
          privateKey: rsaPrivateKey2,
        },
        { signal: controller.signal },
      );

      controller.abort();

      await assertRejects(() => promise, Error);
    });

    await t.step("doubleKnock immediate cancellation", async () => {
      const request = new Request("https://example.com/", {
        method: "POST",
        body: "Hello, world!",
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          Accept: "text/plain",
        },
      });

      const controller = new AbortController();
      controller.abort();

      await assertRejects(
        () =>
          doubleKnock(
            request,
            {
              keyId: rsaPublicKey2.id!,
              privateKey: rsaPrivateKey2,
            },
            { signal: controller.signal },
          ),
        Error,
      );
    });

    fetchMock.hardReset();
  },
);

// ---------------------------------------------------------------------------
// signRequest() with rfc9421 options
// ---------------------------------------------------------------------------

test("signRequest() with custom label", async () => {
  const request = new Request("https://example.com/api", {
    method: "POST",
    body: "test",
    headers: { "Content-Type": "text/plain" },
  });
  const signed = await signRequest(
    request,
    rsaPrivateKey2,
    new URL("https://example.com/key2"),
    {
      spec: "rfc9421",
      rfc9421: { label: "mysig" },
    },
  );
  const sigInput = signed.headers.get("Signature-Input")!;
  assertStringIncludes(sigInput, "mysig=");
  const sig = signed.headers.get("Signature")!;
  assertStringIncludes(sig, "mysig=");
});

test("signRequest() with custom components", async () => {
  const request = new Request("https://example.com/api", {
    method: "POST",
    body: "test",
    headers: {
      "Content-Type": "text/plain",
      "Host": "example.com",
      "Date": "Tue, 05 Mar 2024 07:49:44 GMT",
    },
  });
  const signed = await signRequest(
    request,
    rsaPrivateKey2,
    new URL("https://example.com/key2"),
    {
      spec: "rfc9421",
      rfc9421: {
        components: [
          { value: "@method", params: {} },
          { value: "@target-uri", params: {} },
          { value: "@authority", params: {} },
        ],
      },
    },
  );
  const sigInput = signed.headers.get("Signature-Input")!;
  assertStringIncludes(sigInput, '"@method"');
  assertStringIncludes(sigInput, '"@target-uri"');
  assertStringIncludes(sigInput, '"@authority"');
  // content-digest should be auto-added when body is present
  assertStringIncludes(sigInput, '"content-digest"');
});

test("signRequest() with nonce and tag", async () => {
  const request = new Request("https://example.com/api", {
    method: "GET",
    headers: {
      "Host": "example.com",
      "Date": "Tue, 05 Mar 2024 07:49:44 GMT",
    },
  });
  const signed = await signRequest(
    request,
    rsaPrivateKey2,
    new URL("https://example.com/key2"),
    {
      spec: "rfc9421",
      rfc9421: { nonce: "test-nonce-123", tag: "app-v1" },
    },
  );
  const sigInput = signed.headers.get("Signature-Input")!;
  assertStringIncludes(sigInput, 'nonce="test-nonce-123"');
  assertStringIncludes(sigInput, 'tag="app-v1"');
});

test("formatRfc9421SignatureParameters() escapes nonce and tag", () => {
  const commonParams = {
    algorithm: "rsa-v1_5-sha256",
    keyId: new URL("https://example.com/key"),
    created: 1709626184,
  };
  const slashNonce = formatRfc9421SignatureParameters({
    ...commonParams,
    nonce: "x\\y",
  });
  assertStringIncludes(slashNonce, 'nonce="x\\\\y"');

  const quoteNonce = formatRfc9421SignatureParameters({
    ...commonParams,
    nonce: 'a"b',
  });
  assertStringIncludes(quoteNonce, 'nonce="a\\"b"');

  const slashTag = formatRfc9421SignatureParameters({
    ...commonParams,
    tag: "x\\y",
  });
  assertStringIncludes(slashTag, 'tag="x\\\\y"');

  const quoteTag = formatRfc9421SignatureParameters({
    ...commonParams,
    tag: 'a"b',
  });
  assertStringIncludes(quoteTag, 'tag="a\\"b"');

  const mixed = formatRfc9421SignatureParameters({
    ...commonParams,
    nonce: 'n"o\\nce',
    tag: 't"ag\\value',
  });
  assertStringIncludes(mixed, 'nonce="n\\"o\\\\nce"');
  assertStringIncludes(mixed, 'tag="t\\"ag\\\\value"');
});

test("signRequest() [rfc9421] accumulates multiple signatures when called sequentially", async () => {
  // RFC 9421 §5 requires all labeled signatures from an Accept-Signature
  // challenge to be present in the target message.  The implementation
  // satisfies this by calling signRequest() once per entry, passing the
  // result of each call into the next so that Signature-Input and Signature
  // headers accumulate Dictionary members rather than being overwritten.
  const request = new Request("https://example.com/inbox", {
    method: "POST",
    body: "Hello",
    headers: { "Content-Type": "text/plain" },
  });

  // First signature
  const onceSigned = await signRequest(
    request,
    rsaPrivateKey2,
    new URL("https://example.com/key2"),
    {
      spec: "rfc9421",
      rfc9421: {
        label: "sig1",
        components: [
          { value: "@method", params: {} },
          { value: "@target-uri", params: {} },
        ],
      },
    },
  );

  // Second signature appended onto the already-signed request
  const twiceSigned = await signRequest(
    onceSigned,
    rsaPrivateKey2,
    new URL("https://example.com/key2"),
    {
      spec: "rfc9421",
      rfc9421: {
        label: "sig2",
        components: [{ value: "@authority", params: {} }],
      },
    },
  );

  const sigInput = twiceSigned.headers.get("Signature-Input") ?? "";
  const sig = twiceSigned.headers.get("Signature") ?? "";

  // Both labels must appear in both Dictionary headers
  assertStringIncludes(sigInput, "sig1=");
  assertStringIncludes(sigInput, "sig2=");
  assertStringIncludes(sig, "sig1=");
  assertStringIncludes(sig, "sig2=");
});

// ---------------------------------------------------------------------------
// doubleKnock() with Accept-Signature challenge
// ---------------------------------------------------------------------------

test("doubleKnock(): Accept-Signature challenge retry succeeds", async () => {
  fetchMock.spyGlobal();
  let requestCount = 0;

  fetchMock.post("https://example.com/inbox-challenge-ok", (cl) => {
    const req = cl.request!;
    requestCount++;
    if (requestCount === 1) {
      // First attempt fails with Accept-Signature challenge
      return new Response("Not Authorized", {
        status: 401,
        headers: {
          "Accept-Signature":
            'sig1=("@method" "@target-uri" "@authority" "content-digest")' +
            ';created;nonce="challenge-nonce-1"',
        },
      });
    }
    // Second attempt (challenge retry) succeeds
    const sigInput = req.headers.get("Signature-Input") ?? "";
    if (sigInput.includes("challenge-nonce-1")) {
      return new Response("", { status: 202 });
    }
    return new Response("Bad", { status: 400 });
  });

  const request = new Request("https://example.com/inbox-challenge-ok", {
    method: "POST",
    body: "Test message",
    headers: { "Content-Type": "text/plain" },
  });

  const response = await doubleKnock(request, {
    keyId: rsaPublicKey2.id!,
    privateKey: rsaPrivateKey2,
  });

  assertEquals(response.status, 202);
  assertEquals(requestCount, 2);

  fetchMock.hardReset();
});

test("doubleKnock(): Accept-Signature challenge for ed25519 is fulfilled with an Ed25519 key", async () => {
  fetchMock.spyGlobal();
  let requestCount = 0;

  fetchMock.post("https://example.com/inbox-challenge-ed25519", (cl) => {
    const req = cl.request!;
    requestCount++;
    if (requestCount === 1) {
      return new Response("Not Authorized", {
        status: 401,
        headers: {
          "Accept-Signature":
            'sig1=("@method" "@target-uri" "@authority" "content-digest")' +
            ';alg="ed25519";created;nonce="challenge-nonce-ed25519"',
        },
      });
    }
    const sigInput = req.headers.get("Signature-Input") ?? "";
    if (
      sigInput.includes('alg="ed25519"') &&
      sigInput.includes("challenge-nonce-ed25519")
    ) {
      return new Response("", { status: 202 });
    }
    return new Response("Bad", { status: 400 });
  });

  const request = new Request("https://example.com/inbox-challenge-ed25519", {
    method: "POST",
    body: "Test message",
    headers: { "Content-Type": "text/plain" },
  });

  const response = await doubleKnock(request, {
    keyId: ed25519PublicKey.id!,
    privateKey: ed25519PrivateKey,
  });

  assertEquals(response.status, 202);
  assertEquals(requestCount, 2);

  fetchMock.hardReset();
});

test("doubleKnock(): an Ed25519 key returns an error response without draft-cavage fallback", async () => {
  fetchMock.spyGlobal();
  let requestCount = 0;

  fetchMock.post("https://example.com/inbox-ed25519-not-found", () => {
    requestCount++;
    return new Response("Not Found", { status: 404 });
  });

  const request = new Request("https://example.com/inbox-ed25519-not-found", {
    method: "POST",
    body: "Test message",
    headers: { "Content-Type": "text/plain" },
  });

  const response = await doubleKnock(request, {
    keyId: ed25519PublicKey.id!,
    privateKey: ed25519PrivateKey,
  });

  assertEquals(response.status, 404);
  assertEquals(requestCount, 1);

  fetchMock.hardReset();
});

test("doubleKnock(): an Ed25519 key returns a 401 left after the challenge retry", async () => {
  fetchMock.spyGlobal();
  let requestCount = 0;

  fetchMock.post("https://example.com/inbox-ed25519-still-unauthorized", () => {
    requestCount++;
    return new Response("Not Authorized", {
      status: 401,
      headers: {
        "Accept-Signature":
          'sig1=("@method" "@target-uri" "@authority" "content-digest")' +
          ';alg="ed25519";created',
      },
    });
  });

  const request = new Request(
    "https://example.com/inbox-ed25519-still-unauthorized",
    {
      method: "POST",
      body: "Test message",
      headers: { "Content-Type": "text/plain" },
    },
  );

  const response = await doubleKnock(request, {
    keyId: ed25519PublicKey.id!,
    privateKey: ed25519PrivateKey,
  });

  assertEquals(response.status, 401);
  assertEquals(requestCount, 2);

  fetchMock.hardReset();
});

test("doubleKnock(): an Ed25519 key starts with RFC 9421 even if draft-cavage is remembered", async () => {
  fetchMock.spyGlobal();
  let requestCount = 0;
  let firstSpec: string | null = null;

  fetchMock.post("https://example.com/inbox-ed25519-remembered", (cl) => {
    requestCount++;
    firstSpec ??= cl.request!.headers.has("Signature-Input")
      ? "rfc9421"
      : "draft-cavage";
    return new Response("", { status: 202 });
  });

  let rememberedSpec: HttpMessageSignaturesSpec | null = null;
  const specDeterminer = {
    determineSpec(_origin: string): HttpMessageSignaturesSpec {
      return "draft-cavage-http-signatures-12";
    },
    rememberSpec(_origin: string, spec: HttpMessageSignaturesSpec): void {
      rememberedSpec = spec;
    },
  };

  const request = new Request("https://example.com/inbox-ed25519-remembered", {
    method: "POST",
    body: "Test message",
    headers: { "Content-Type": "text/plain" },
  });

  const response = await doubleKnock(
    request,
    { keyId: ed25519PublicKey.id!, privateKey: ed25519PrivateKey },
    { specDeterminer },
  );

  assertEquals(response.status, 202);
  assertEquals(requestCount, 1);
  assertEquals(firstSpec, "rfc9421");
  assertEquals(rememberedSpec, "rfc9421");

  fetchMock.hardReset();
});

test("doubleKnock(): rejects empty-component Accept-Signature challenge", async () => {
  fetchMock.spyGlobal();
  let requestCount = 0;
  let legacySignatureInput: string | null = null;

  fetchMock.get("https://example.com/inbox-empty-challenge", (cl) => {
    const req = cl.request!;
    requestCount++;
    if (requestCount === 1) {
      return new Response("Not Authorized", {
        status: 401,
        headers: { "Accept-Signature": "sig1=()" },
      });
    }
    legacySignatureInput = req.headers.get("Signature-Input");
    return new Response("", { status: 200 });
  });

  const response = await doubleKnock(
    new Request("https://example.com/inbox-empty-challenge"),
    { keyId: rsaPublicKey2.id!, privateKey: rsaPrivateKey2 },
  );

  assertEquals(response.status, 200);
  assertEquals(requestCount, 2);
  assertEquals(legacySignatureInput, null);

  fetchMock.hardReset();
});

test("doubleKnock(): validates redirects after Accept-Signature challenge retry", async () => {
  fetchMock.spyGlobal();
  let requestCount = 0;
  let privateRequestCount = 0;

  fetchMock.post("https://example.com/inbox-challenge-redirect", () => {
    requestCount++;
    if (requestCount === 1) {
      return new Response("Not Authorized", {
        status: 401,
        headers: {
          "Accept-Signature":
            'sig1=("@method" "@target-uri" "@authority" "content-digest")' +
            ';created;nonce="challenge-nonce-redirect"',
        },
      });
    }
    return Response.redirect("http://localhost/private", 302);
  });
  fetchMock.post("http://localhost/private", () => {
    privateRequestCount++;
    return new Response("", { status: 202 });
  });

  const request = new Request("https://example.com/inbox-challenge-redirect", {
    method: "POST",
    body: "Test message",
    headers: { "Content-Type": "text/plain" },
  });

  await assertRejects(
    () =>
      doubleKnock(
        request,
        {
          keyId: rsaPublicKey2.id!,
          privateKey: rsaPrivateKey2,
        },
        {
          validateRedirect(url) {
            throw new Error(`Disallowed redirect: ${url}`);
          },
        },
      ),
    Error,
    "Disallowed redirect: http://localhost/private",
  );
  assertEquals(requestCount, 2);
  assertEquals(privateRequestCount, 0);

  fetchMock.hardReset();
});

test("doubleKnock(): unfulfillable Accept-Signature falls to legacy fallback", async () => {
  fetchMock.spyGlobal();
  let requestCount = 0;

  fetchMock.post("https://example.com/inbox-unfulfillable", (cl) => {
    const req = cl.request!;
    requestCount++;
    if (requestCount === 1) {
      // Challenge with incompatible algorithm
      return new Response("Not Authorized", {
        status: 401,
        headers: {
          "Accept-Signature":
            'sig1=("@method" "@target-uri" "content-digest");alg="ecdsa-p256-sha256"',
        },
      });
    }
    // Legacy fallback (draft-cavage) succeeds
    if (req.headers.has("Signature") && !req.headers.has("Signature-Input")) {
      return new Response("", { status: 202 });
    }
    return new Response("Bad", { status: 400 });
  });

  const request = new Request("https://example.com/inbox-unfulfillable", {
    method: "POST",
    body: "Test message",
    headers: { "Content-Type": "text/plain" },
  });

  const response = await doubleKnock(request, {
    keyId: rsaPublicKey2.id!,
    privateKey: rsaPrivateKey2,
  });

  assertEquals(response.status, 202);
  assertEquals(requestCount, 2);

  fetchMock.hardReset();
});

test("doubleKnock(): no Accept-Signature falls to legacy fallback", async () => {
  fetchMock.spyGlobal();
  let requestCount = 0;

  fetchMock.post("https://example.com/inbox-no-challenge", (cl) => {
    const req = cl.request!;
    requestCount++;
    if (requestCount === 1) {
      return new Response("Not Authorized", { status: 401 });
    }
    if (req.headers.has("Signature")) {
      return new Response("", { status: 202 });
    }
    return new Response("Bad", { status: 400 });
  });

  const request = new Request("https://example.com/inbox-no-challenge", {
    method: "POST",
    body: "Test message",
    headers: { "Content-Type": "text/plain" },
  });

  const response = await doubleKnock(request, {
    keyId: rsaPublicKey2.id!,
    privateKey: rsaPrivateKey2,
  });

  assertEquals(response.status, 202);
  assertEquals(requestCount, 2);

  fetchMock.hardReset();
});

test("doubleKnock(): challenge retry also fails → legacy fallback attempted", async () => {
  fetchMock.spyGlobal();
  let requestCount = 0;

  fetchMock.post("https://example.com/inbox-challenge-fails", (cl) => {
    const req = cl.request!;
    requestCount++;
    if (requestCount === 1) {
      return new Response("Not Authorized", {
        status: 401,
        headers: {
          "Accept-Signature":
            'sig1=("@method" "@target-uri" "content-digest");created',
        },
      });
    }
    if (requestCount === 2) {
      // Challenge retry also fails
      return new Response("Still Not Authorized", { status: 401 });
    }
    // Legacy fallback (3rd attempt)
    if (req.headers.has("Signature") && !req.headers.has("Signature-Input")) {
      return new Response("", { status: 202 });
    }
    return new Response("Bad", { status: 400 });
  });

  const request = new Request("https://example.com/inbox-challenge-fails", {
    method: "POST",
    body: "Test message",
    headers: { "Content-Type": "text/plain" },
  });

  const response = await doubleKnock(request, {
    keyId: rsaPublicKey2.id!,
    privateKey: rsaPrivateKey2,
  });

  assertEquals(response.status, 202);
  assertEquals(requestCount, 3);

  fetchMock.hardReset();
});

test("doubleKnock(): challenge retry returns another challenge → not followed", async () => {
  fetchMock.spyGlobal();
  let requestCount = 0;

  fetchMock.post("https://example.com/inbox-challenge-loop", (cl) => {
    const req = cl.request!;
    requestCount++;
    if (requestCount === 1) {
      // First attempt: returns Accept-Signature challenge
      return new Response("Not Authorized", {
        status: 401,
        headers: {
          "Accept-Signature":
            'sig1=("@method" "@target-uri" "content-digest");created;nonce="nonce-1"',
        },
      });
    }
    if (requestCount === 2) {
      // Challenge retry: returns ANOTHER Accept-Signature challenge
      // (should NOT be followed—loop prevention)
      return new Response("Still Not Authorized", {
        status: 401,
        headers: {
          "Accept-Signature":
            'sig1=("@method" "@target-uri" "content-digest");created;nonce="nonce-2"',
        },
      });
    }
    // Legacy fallback (3rd attempt, spec-swap to draft-cavage)
    if (req.headers.has("Signature") && !req.headers.has("Signature-Input")) {
      return new Response("", { status: 202 });
    }
    return new Response("Bad", { status: 400 });
  });

  const request = new Request("https://example.com/inbox-challenge-loop", {
    method: "POST",
    body: "Test message",
    headers: { "Content-Type": "text/plain" },
  });

  const response = await doubleKnock(request, {
    keyId: rsaPublicKey2.id!,
    privateKey: rsaPrivateKey2,
  });

  // Should have made exactly 3 requests:
  // 1. Initial → 401 + Accept-Signature
  // 2. Challenge retry → 401 + Accept-Signature (NOT followed again)
  // 3. Legacy fallback (draft-cavage) → 202
  assertEquals(response.status, 202);
  assertEquals(requestCount, 3);

  fetchMock.hardReset();
});

test("doubleKnock(): Accept-Signature with unsupported component falls to legacy fallback", async () => {
  // Regression test for missing error guard in doubleKnock() challenge retry.
  // When a server sends an Accept-Signature challenge containing a component
  // that causes signRequest() to throw (e.g., a header not present on the
  // request), the error should be caught so that doubleKnock() falls through
  // to the legacy spec-swap fallback instead of propagating the TypeError.
  fetchMock.spyGlobal();
  let requestCount = 0;

  fetchMock.post("https://example.com/inbox-bad-challenge", (cl) => {
    const req = cl.request!;
    requestCount++;
    if (requestCount === 1) {
      // Challenge with a header component ("x-custom-required") that is
      // absent from the request—createRfc9421SignatureBase() will throw
      // "Missing header: x-custom-required".
      return new Response("Not Authorized", {
        status: 401,
        headers: {
          "Accept-Signature":
            'sig1=("@method" "@target-uri" "x-custom-required");created',
        },
      });
    }
    // Legacy fallback (draft-cavage) should still be reached
    if (req.headers.has("Signature") && !req.headers.has("Signature-Input")) {
      return new Response("", { status: 202 });
    }
    return new Response("Bad", { status: 400 });
  });

  const request = new Request("https://example.com/inbox-bad-challenge", {
    method: "POST",
    body: "Test message",
    headers: { "Content-Type": "text/plain" },
  });

  const response = await doubleKnock(request, {
    keyId: rsaPublicKey2.id!,
    privateKey: rsaPrivateKey2,
  });

  // The challenge retry should fail gracefully and fall through to legacy
  assertEquals(response.status, 202);
  assertEquals(requestCount, 2);

  fetchMock.hardReset();
});

test("doubleKnock(): Accept-Signature with unsupported derived component falls to legacy fallback", async () => {
  // Similar to the above test, but with an unsupported derived component
  // (e.g., "@query-param") instead of a missing header.
  fetchMock.spyGlobal();
  let requestCount = 0;

  fetchMock.post("https://example.com/inbox-bad-derived", (cl) => {
    const req = cl.request!;
    requestCount++;
    if (requestCount === 1) {
      // Challenge with "@query-param"—a derived component that throws
      // in createRfc9421SignatureBase() because it requires special params.
      return new Response("Not Authorized", {
        status: 401,
        headers: {
          "Accept-Signature": 'sig1=("@method" "@query-param");created',
        },
      });
    }
    // Legacy fallback should be reached
    if (req.headers.has("Signature") && !req.headers.has("Signature-Input")) {
      return new Response("", { status: 202 });
    }
    return new Response("Bad", { status: 400 });
  });

  const request = new Request("https://example.com/inbox-bad-derived", {
    method: "POST",
    body: "Test message",
    headers: { "Content-Type": "text/plain" },
  });

  const response = await doubleKnock(request, {
    keyId: rsaPublicKey2.id!,
    privateKey: rsaPrivateKey2,
  });

  assertEquals(response.status, 202);
  assertEquals(requestCount, 2);

  fetchMock.hardReset();
});

test("doubleKnock(): Accept-Signature with multiple entries where first throws falls to next entry", async () => {
  // When Accept-Signature contains multiple entries, if the first entry
  // causes signRequest() to throw, the loop should catch the error and
  // try the next entry (or fall through to legacy fallback).
  fetchMock.spyGlobal();
  let requestCount = 0;

  fetchMock.post("https://example.com/inbox-multi-challenge", (cl) => {
    const req = cl.request!;
    requestCount++;
    if (requestCount === 1) {
      // First entry has a missing header; second entry is valid
      return new Response("Not Authorized", {
        status: 401,
        headers: {
          "Accept-Signature":
            'sig1=("@method" "@target-uri" "content-digest" "x-nonexistent");created,' +
            'sig2=("@method" "@target-uri" "content-digest");created',
        },
      });
    }
    // Challenge retry with valid sig2 should succeed
    if (req.headers.has("Signature-Input")) {
      return new Response("", { status: 202 });
    }
    return new Response("Bad", { status: 400 });
  });

  const request = new Request("https://example.com/inbox-multi-challenge", {
    method: "POST",
    body: "Test message",
    headers: { "Content-Type": "text/plain" },
  });

  const response = await doubleKnock(request, {
    keyId: rsaPublicKey2.id!,
    privateKey: rsaPrivateKey2,
  });

  assertEquals(response.status, 202);
  assertEquals(requestCount, 2);

  fetchMock.hardReset();
});

test("doubleKnock(): Accept-Signature with multiple compatible entries fulfills all (RFC 9421 §5 MUST)", async () => {
  // "The target message of an Accept-Signature field MUST
  // include all labeled signatures indicated in the Accept-Signature field."
  // When both entries are compatible with the local key, the retry request
  // must carry signatures for sig1 AND sig2—not just the first one.
  fetchMock.spyGlobal();
  let requestCount = 0;

  fetchMock.post("https://example.com/inbox-multi-compat", (cl) => {
    const req = cl.request!;
    requestCount++;
    if (requestCount === 1) {
      // Both entries are compatible (no alg/keyid constraint)
      return new Response("Not Authorized", {
        status: 401,
        headers: {
          "Accept-Signature":
            'sig1=("@method" "@target-uri" "content-digest");created,' +
            'sig2=("@method" "@target-uri" "content-digest");created;nonce="nonce-for-sig2"',
        },
      });
    }
    // The retry request must include signatures for both labels
    const sigInput = req.headers.get("Signature-Input") ?? "";
    const sig = req.headers.get("Signature") ?? "";
    if (
      sigInput.includes("sig1=") &&
      sigInput.includes("sig2=") &&
      sig.includes("sig1=") &&
      sig.includes("sig2=")
    ) {
      return new Response("", { status: 202 });
    }
    return new Response("Missing signatures", { status: 400 });
  });

  const request = new Request("https://example.com/inbox-multi-compat", {
    method: "POST",
    body: "Test message",
    headers: { "Content-Type": "text/plain" },
  });

  const response = await doubleKnock(request, {
    keyId: rsaPublicKey2.id!,
    privateKey: rsaPrivateKey2,
  });

  assertEquals(response.status, 202);
  assertEquals(requestCount, 2);

  fetchMock.hardReset();
});

test("listRequestSignatures()", async (t) => {
  const request = () =>
    new Request("https://example.com/inbox", {
      method: "POST",
      body: "Test message",
    });
  await t.step("draft-cavage", async () => {
    const signed = await signRequest(
      request(),
      rsaPrivateKey2,
      rsaPublicKey2.id!,
    );
    const signatures = listRequestSignatures(signed);
    assertEquals(
      signatures.map((s) => [s.keyId.href, s.label]),
      [[rsaPublicKey2.id!.href, null]],
    );
    const components = signatures[0].components;
    assertEquals(
      components.map((c) => c.value),
      signed.headers
        .get("Signature")!
        .match(/headers="([^"]*)"/)![1]
        .split(" "),
    );
    assert(components.every((c) => Object.keys(c.params).length < 1));
  });
  await t.step("RFC 9421", async () => {
    const signed = await signRequest(
      request(),
      rsaPrivateKey2,
      rsaPublicKey2.id!,
      { spec: "rfc9421", rfc9421: { label: "a" } },
    );
    const signatures = listRequestSignatures(signed);
    assertEquals(
      signatures.map((s) => [s.keyId.href, s.label]),
      [[rsaPublicKey2.id!.href, "a"]],
    );
    assertEquals(
      signatures[0].components.map((c) => c.value),
      [
        "@method",
        "@target-uri",
        "@authority",
        "host",
        "date",
        "content-digest",
      ],
    );
  });
  await t.step("RFC 9421 beyond the limit", async () => {
    const currentTime = Temporal.Instant.from("2024-03-05T08:09:44Z");
    const signed = await signRfc9421Many(
      [1, 2, 3, 4].map((n) => `https://example.com/key-${n}`),
      currentTime,
    );
    // A signature whose key ID is not a URL is not listed, but still counts
    // toward the limit, as it does for verifyRequest():
    const headers = new Headers(signed.headers);
    headers.set(
      "Signature-Input",
      headers
        .get("Signature-Input")!
        .replace("https://example.com/key-1", "not a URL"),
    );
    const request = new Request(signed.url, { method: "POST", headers });
    const keyIds = (maxSignatures?: number) =>
      listRequestSignatures(request, maxSignatures).map((s) => s.keyId.href);
    assertEquals(keyIds(), [
      "https://example.com/key-2",
      "https://example.com/key-3",
    ]);
    assertEquals(keyIds(1), []);
    assertEquals(keyIds(Infinity), [
      "https://example.com/key-2",
      "https://example.com/key-3",
      "https://example.com/key-4",
    ]);
  });
  await t.step("unsigned or malformed", () => {
    assertEquals(listRequestSignatures(request()), []);
    const malformed = request();
    malformed.headers.set("Signature", 'keyId="not a URL",signature="AA=="');
    assertEquals(listRequestSignatures(malformed), []);
    const garbage = request();
    garbage.headers.set("Signature-Input", "((");
    garbage.headers.set("Signature", "((");
    assertEquals(listRequestSignatures(garbage), []);
  });
});

test("selectRequestSignature()", async () => {
  const body = "Test message";
  const sign = (label: string, keyId: URL) =>
    signRequest(
      new Request("https://example.com/inbox", { method: "POST", body }),
      rsaPrivateKey2,
      keyId,
      { spec: "rfc9421", rfc9421: { label } },
    );
  const other = new URL("https://example.com/other#key");
  const first = await sign("a", other);
  const second = await sign("b", rsaPublicKey2.id!);
  const headers = new Headers(second.headers);
  for (const name of ["Signature-Input", "Signature"]) {
    headers.set(
      name,
      `${first.headers.get(name)}, ${second.headers.get(name)}`,
    );
  }
  const request = new Request(second.url, { method: "POST", headers, body });
  const signatures = listRequestSignatures(request);
  assertEquals(
    signatures.map((s) => s.label),
    ["a", "b"],
  );
  const selected = selectRequestSignature(request, signatures[1]);
  assertEquals(
    listRequestSignatures(selected).map((s) => [s.label, s.keyId.href]),
    [["b", rsaPublicKey2.id!.href]],
  );
  const result = await verifyRequestDetailed(selected, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });
  assert(result.verified);
  assertEquals(result.key.id, rsaPublicKey2.id);
  assertEquals(await selected.text(), body);
  // The original request is left intact:
  assertEquals(await request.text(), body);
});

test("verifyRequestDetailed() reports a timed-out key fetch", async (t) => {
  for (const stall of ["headers", "body"] as const) {
    await t.step(`stalled ${stall}`, async () => {
      fetchMock.mockGlobal();
      const keyId = new URL(`https://slow.example/actors/alice#${stall}`);
      let requests = 0;
      fetchMock.get(`begin:https://slow.example/actors/alice`, () => {
        requests++;
        if (stall === "headers") return new Promise<never>(() => {});
        // An error response whose body never ends:
        return new Response(
          new ReadableStream({ pull: () => new Promise(() => {}) }),
          { status: 404 },
        );
      });
      // Skips DNS lookups, which the mocked host would fail:
      const loader = getDocumentLoader({
        allowPrivateAddress: true,
        timeout: 100,
      });
      const documentLoader = (
        url: string,
        options?: { signal?: AbortSignal },
      ) =>
        url.startsWith("https://slow.example/")
          ? loader(url, options)
          : mockDocumentLoader(url);
      const kv = new MemoryKvStore();
      try {
        const sign = () =>
          signRequest(
            new Request("https://example.com/inbox", {
              method: "POST",
              headers: {
                "Content-Type": "application/activity+json",
                accept: "application/ld+json",
              },
              body: JSON.stringify({
                "@context": "https://www.w3.org/ns/activitystreams",
                type: "Create",
                actor: "https://slow.example/actors/alice",
              }),
            }),
            rsaPrivateKey2,
            keyId,
          );
        const result = await verifyRequestDetailed(await sign(), {
          contextLoader: mockDocumentLoader,
          documentLoader,
          keyCache: new KvKeyCache(kv, ["pk"]),
        });
        assertFalse(result.verified);
        assert(result.reason.type === "keyFetchError");
        assertEquals(result.reason.keyId, keyId);
        assert("error" in result.reason.result);
        const error = result.reason.result.error;
        assert(error instanceof FetchError);
        assertEquals(error.response, undefined);
        assert(error.cause instanceof DOMException);
        assertEquals(error.cause.name, "TimeoutError");
        assertEquals(requests, 1);

        // The failure is cached like other fetch failures, even across
        // key cache instances:
        const cached = await verifyRequestDetailed(await sign(), {
          contextLoader: mockDocumentLoader,
          documentLoader,
          keyCache: new KvKeyCache(kv, ["pk"]),
        });
        assertFalse(cached.verified);
        assert(cached.reason.type === "keyFetchError");
        assert("error" in cached.reason.result);
        assertEquals(cached.reason.result.error.name, "FetchError");
        assertStringIncludes(
          cached.reason.result.error.message,
          "Timed out after 100 ms",
        );
        assertEquals(requests, 1);
      } finally {
        fetchMock.hardReset();
      }
    });
  }
});

interface RecordedResponseInit {
  readonly status?: number;
  readonly headers?: HeadersInit;
  readonly body?: string;
  readonly chunkSize?: number;
  readonly failCancel?: boolean;
  readonly hangCancel?: boolean;
}

interface RecordedResponse {
  readonly response: Response;
  readonly settled: () => boolean;
}

// Creates a response whose body records being read to the end
// ("consumed #n") or cancelled ("cancel #n"):
function createRecordedResponse(
  events: string[],
  index: number,
  init: RecordedResponseInit,
  cancelSuffix: () => string = () => "",
): RecordedResponse {
  const bytes = new TextEncoder().encode(init.body ?? "");
  const chunkSize = init.chunkSize ?? 256;
  let offset = 0;
  let settled = false;
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        if (offset >= bytes.length) {
          settled = true;
          events.push(`consumed #${index}`);
          controller.close();
          return;
        }
        controller.enqueue(bytes.slice(offset, offset + chunkSize));
        offset += chunkSize;
      },
      cancel() {
        settled = true;
        events.push(`cancel #${index}${cancelSuffix()}`);
        if (init.failCancel) throw new Error(`cancel #${index} failed`);
        // Like a branch of a tee whose other branch is never cancelled:
        if (init.hangCancel) return new Promise<void>(() => {});
      },
    },
    { highWaterMark: 0 },
  );
  return {
    response: new Response(body, {
      status: init.status ?? 200,
      headers: init.headers,
    }),
    settled: () => settled,
  };
}

interface HopRecorder {
  readonly events: string[];
  readonly requests: Request[];
  openHop(url: string): Promise<PublicFetchSession>;
  assertInvariants(): void;
}

// Records the lifecycle of the hop sessions.  Like the real sessions, close()
// starts cancelling the bodies that are still unsettled without awaiting it,
// but records them as "cancel #n by close" so that tests can tell them apart.
// The cancel callbacks run synchronously inside cancel(), so they are
// recorded before "close":
function recordHops(
  respond: (
    request: Request,
    index: number,
  ) => RecordedResponseInit | Promise<RecordedResponseInit>,
): HopRecorder {
  const events: string[] = [];
  const requests: Request[] = [];
  const unsettledAtClose: number[] = [];
  let opens = 0;
  let closes = 0;
  let fetches = 0;
  return {
    events,
    requests,
    openHop(url: string): Promise<PublicFetchSession> {
      opens++;
      events.push(`open ${url}`);
      const tracked: (RecordedResponse & { index: number })[] = [];
      let closed = false;
      let closing = false;
      return Promise.resolve({
        url: new URL(url),
        async fetch(input, init) {
          if (closed) throw new TypeError("The session is closed.");
          const request = new Request(
            (input instanceof Request ? input.clone() : input) as
              | Request
              | URL
              | string,
            init,
          );
          const index = ++fetches;
          requests.push(request);
          events.push(`fetch #${index} ${request.url}`);
          const recorded = createRecordedResponse(
            events,
            index,
            await respond(request, index),
            () => (closing ? " by close" : ""),
          );
          tracked.push({ ...recorded, index });
          return recorded.response;
        },
        close() {
          if (closed) return Promise.resolve();
          closed = true;
          closes++;
          closing = true;
          for (const { response, settled, index } of tracked) {
            if (settled()) continue;
            if (response.body?.locked) unsettledAtClose.push(index);
            else response.body?.cancel().catch(() => {});
          }
          events.push(`close ${url}`);
          return Promise.resolve();
        },
      });
    },
    assertInvariants() {
      assertEquals(opens, closes);
      assertEquals(unsettledAtClose, []);
    },
  };
}
