import { mockDocumentLoader, test } from "@fedify/fixture";
import { CryptographicKey, Multikey } from "@fedify/vocab";
import {
  FetchError,
  NonPublicAccessError,
  UrlError,
} from "@fedify/vocab-runtime";
import { configure, type LogRecord, reset } from "@logtape/logtape";
import { assert } from "@std/assert/assert";
import { assertEquals } from "@std/assert/assert-equals";
import { assertInstanceOf } from "@std/assert/assert-instance-of";
import { ManualClockKvStore } from "../testing/kv.ts";
import { fetchKey } from "../sig/key.ts";
import { KvKeyCache } from "./keycache.ts";
import { type KvKey, type KvStoreSetOptions, MemoryKvStore } from "./kv.ts";

test("KvKeyCache.set()", async () => {
  const kv = new MemoryKvStore();
  const cache = new KvKeyCache(kv, ["pk"]);

  await cache.set(
    new URL("https://example.com/key"),
    new CryptographicKey({ id: new URL("https://example.com/key") }),
  );
  assertEquals(await kv.get(["pk", "3", "https://example.com/key"]), {
    "@context": "https://w3id.org/security/v1",
    id: "https://example.com/key",
    type: "CryptographicKey",
  });

  await cache.set(
    new URL("https://example.com/key2"),
    new Multikey({ id: new URL("https://example.com/key2") }),
  );
  assertEquals(await kv.get(["pk", "3", "https://example.com/key2"]), {
    "@context": "https://w3id.org/security/multikey/v1",
    id: "https://example.com/key2",
    type: "Multikey",
  });

  await cache.set(new URL("https://example.com/null"), null);
  assert(cache.nullKeys.has("https://example.com/null"));
  assertEquals(await kv.get(["pk", "3", "https://example.com/null"]), null);
});

test("KvKeyCache.get()", async () => {
  const kv = new MemoryKvStore();
  const cache = new KvKeyCache(kv, ["pk"]);

  await kv.set(["pk", "3", "https://example.com/key"], {
    "@context": "https://w3id.org/security/v1",
    id: "https://example.com/key",
    type: "CryptographicKey",
  });
  const cryptoKey = await cache.get(new URL("https://example.com/key"));
  assertInstanceOf(cryptoKey, CryptographicKey);
  assertEquals(cryptoKey?.id?.href, "https://example.com/key");

  await kv.set(["pk", "3", "https://example.com/key2"], {
    "@context": "https://w3id.org/security/multikey/v1",
    id: "https://example.com/key2",
    type: "Multikey",
  });
  const multikey = await cache.get(new URL("https://example.com/key2"));
  assertInstanceOf(multikey, Multikey);
  assertEquals(multikey?.id?.href, "https://example.com/key2");

  cache.nullKeys.set(
    "https://example.com/null",
    Temporal.Now.instant().add(Temporal.Duration.from({ minutes: 10 })),
  );
  assertEquals(await cache.get(new URL("https://example.com/null")), null);

  await kv.set(["pk", "3", "https://example.com/null2"], null);
  const cache2 = new KvKeyCache(kv, ["pk"]);
  assertEquals(await cache2.get(new URL("https://example.com/null2")), null);
});

test("KvKeyCache fetch error metadata", async () => {
  const kv = new MemoryKvStore();
  const cache = new KvKeyCache(kv, ["pk"]);
  const keyId = new URL("https://example.com/key");

  await cache.setFetchError(keyId, {
    status: 410,
    response: new Response("gone", {
      status: 410,
      statusText: "Gone",
      headers: { "content-type": "text/plain" },
    }),
  });
  const httpError = await cache.getFetchError(keyId);
  assert(httpError != null && "status" in httpError);
  if (httpError == null || !("status" in httpError)) {
    throw new Error("Expected HTTP fetch error metadata.");
  }
  assertEquals(httpError.status, 410);
  assertEquals(httpError.response.status, 410);
  assertEquals(await httpError.response.text(), "gone");

  await cache.setFetchError(keyId, {
    error: Object.assign(new Error("boom"), { name: "TypeError" }),
  });
  const nonHttpError = await cache.getFetchError(keyId);
  assert(nonHttpError != null && "error" in nonHttpError);
  if (nonHttpError == null || !("error" in nonHttpError)) {
    throw new Error("Expected non-HTTP fetch error metadata.");
  }
  assertEquals(nonHttpError.error.name, "TypeError");
  assertEquals(nonHttpError.error.message, "boom");

  await cache.setFetchError(keyId, null);
  assertEquals(await cache.getFetchError(keyId), undefined);
});

test("KvKeyCache reads legacy fetch errors", async () => {
  const kv = new MemoryKvStore();
  const keyId = new URL("https://example.com/key");
  await kv.set(["pk", "__fetchError", keyId.href], {
    errorName: "FetchError",
    errorMessage: "Legacy failure",
  });

  const result = await new KvKeyCache(kv, ["pk"]).getFetchError(keyId);
  assert(result != null && "error" in result);
  assertEquals(result.error.constructor, Error);
  assertEquals(result.error.name, "FetchError");
  assertEquals(result.error.message, "Legacy failure");
  assertEquals(result.error.cause, undefined);
});

test("KvKeyCache keeps unknown error types generic", async () => {
  class CustomError extends Error {}
  const kv = new MemoryKvStore();
  const keyId = new URL("https://example.com/key");
  const error = new CustomError("Custom failure");
  error.name = "FetchError";
  await new KvKeyCache(kv, ["pk"]).setFetchError(keyId, { error });

  const result = await new KvKeyCache(kv, ["pk"]).getFetchError(keyId);
  assert(result != null && "error" in result);
  assertEquals(result.error.constructor, Error);
  assertEquals(result.error.name, "FetchError");
  assertEquals(result.error.message, "Custom failure");
});

test("KvKeyCache stores NonPublicAccessError as an extended UrlError", async () => {
  class CustomAccessError extends NonPublicAccessError {
    override name = "CustomAccessError";
  }
  const kv = new MemoryKvStore();
  const keyId = new URL("https://example.com/key");
  const options = {
    hostname: "social.example",
    address: "192.168.1.20",
    source: "dns",
    cause: new TypeError("Underlying failure"),
  } as const;
  for (const error of [
    new NonPublicAccessError("Rejected address", options),
    new CustomAccessError("Rejected address", options),
  ]) {
    await new KvKeyCache(kv, ["pk"]).setFetchError(keyId, { error });
    // Older versions read the first four fields and ignore the others:
    assertEquals(await kv.get(["pk", "__fetchError", keyId.href]), {
      errorName: error.name,
      errorMessage: "Rejected address",
      errorType: "UrlError",
      errorReason: "disallowed",
      errorHostname: "social.example",
      errorAddress: "192.168.1.20",
      errorSource: "dns",
      errorCause: {
        name: "TypeError",
        message: "Underlying failure",
        isDomException: false,
      },
    });

    const result = await new KvKeyCache(kv, ["pk"]).getFetchError(keyId);
    assert(result != null && "error" in result);
    assertInstanceOf(result.error, NonPublicAccessError);
    assertEquals(result.error.name, error.name);
    assertEquals(result.error.message, "Rejected address");
    assertEquals(result.error.reason, "disallowed");
    assertEquals(result.error.hostname, "social.example");
    assertEquals(result.error.address, "192.168.1.20");
    assertEquals(result.error.source, "dns");
    assertInstanceOf(result.error.cause, Error);
    assertEquals(result.error.cause.name, "TypeError");
    assertEquals(result.error.cause.message, "Underlying failure");
  }
});

test("KvKeyCache reads incomplete UrlError entries", async (t) => {
  const complete = {
    errorName: "NonPublicAccessError",
    errorMessage: "Rejected address",
    errorType: "UrlError",
    errorReason: "disallowed",
    errorHostname: "social.example",
    errorAddress: "192.168.1.20",
    errorSource: "dns",
  };
  const without = (field: keyof typeof complete) =>
    Object.fromEntries(
      Object.entries(complete).filter(([name]) => name !== field),
    );
  const cases: readonly (readonly [
    string,
    Record<string, unknown>,
    (
      | ErrorConstructor
      | typeof UrlError
      | typeof NonPublicAccessError
      | undefined
    ),
  ])[] = [
    ["complete", complete, NonPublicAccessError],
    [
      "from an IP literal",
      { ...complete, errorSource: "ip-literal" },
      NonPublicAccessError,
    ],
    ["no name", without("errorName"), undefined],
    ["no message", without("errorMessage"), undefined],
    ["no type", without("errorType"), Error],
    ["no reason", without("errorReason"), Error],
    ["unknown reason", { ...complete, errorReason: "unknown" }, Error],
    ["DNS failure", { ...complete, errorReason: "dns" }, UrlError],
    ["no hostname", without("errorHostname"), UrlError],
    ["empty hostname", { ...complete, errorHostname: "" }, UrlError],
    ["no address", without("errorAddress"), UrlError],
    ["empty address", { ...complete, errorAddress: "" }, UrlError],
    ["invalid address", { ...complete, errorAddress: 1 }, UrlError],
    ["no source", without("errorSource"), UrlError],
    ["unknown source", { ...complete, errorSource: "unknown" }, UrlError],
  ];
  for (const [name, entry, expected] of cases) {
    await t.step(name, async () => {
      const kv = new MemoryKvStore();
      const keyId = new URL("https://example.com/key");
      await kv.set(["pk", "__fetchError", keyId.href], entry);
      const result = await new KvKeyCache(kv, ["pk"]).getFetchError(keyId);
      if (expected == null) {
        assertEquals(result, undefined);
        return;
      }
      assert(result != null && "error" in result);
      assertEquals(result.error.constructor, expected);
      assertEquals(result.error.name, "NonPublicAccessError");
      assertEquals(result.error.message, "Rejected address");
      if (result.error instanceof UrlError) {
        assertEquals(result.error.reason, entry.errorReason);
      }
    });
  }
});

test("KvKeyCache unavailable entries expire", async () => {
  const kv = new ManualClockKvStore();
  const unavailableKeyTtl = Temporal.Duration.from({ minutes: 10 });
  const cache = new KvKeyCache(kv, ["pk"], { unavailableKeyTtl });
  const keyId = new URL("https://example.com/expired");

  await cache.set(keyId, null);
  await cache.setFetchError(keyId, {
    status: 410,
    response: new Response(null, { status: 410 }),
  });

  kv.advance({ minutes: 20 });

  // `KvKeyCache` also keeps negative results in an in-process map keyed on
  // the real clock.  A fresh cache over the same store stands in for a later
  // process, whose map starts empty, so these reads go to the store, which is
  // what this test is about.
  const later = new KvKeyCache(kv, ["pk"], { unavailableKeyTtl });
  assertEquals(await later.get(keyId), undefined);
  assertEquals(await later.getFetchError(keyId), undefined);
});

test("KvKeyCache.keyTtl defaults to 30 days", () => {
  const kv = new MemoryKvStore();
  const cache = new KvKeyCache(kv, ["pk"]);
  assertEquals(cache.keyTtl.total("day"), 30);
});

test("KvKeyCache.keyTtl is configurable", () => {
  const kv = new MemoryKvStore();
  const cache = new KvKeyCache(kv, ["pk"], {
    keyTtl: Temporal.Duration.from({ days: 7 }),
  });
  assertEquals(cache.keyTtl.total("day"), 7);
});

test("KvKeyCache cached keys expire after keyTtl", async () => {
  const kv = new ManualClockKvStore();
  const cache = new KvKeyCache(kv, ["pk"], {
    keyTtl: Temporal.Duration.from({ days: 30 }),
  });
  const keyId = new URL("https://example.com/key");

  await cache.set(keyId, new CryptographicKey({ id: keyId }));
  // The value is written immediately, and stays readable for as long as the
  // TTL has not elapsed, however long the test itself takes to run.
  assert((await kv.get(["pk", "3", keyId.href])) != null);
  assertInstanceOf(await cache.get(keyId), CryptographicKey);

  // ...but disappears from the underlying KvStore once keyTtl elapses.
  kv.advance({ days: 31 });
  assertEquals(await kv.get(["pk", "3", keyId.href]), undefined);

  // A miss is reported as `undefined` (key unknown), not `null` (key known
  // to be unavailable), so the caller refetches the key instead of treating
  // the actor as keyless.
  assertEquals(await cache.get(keyId), undefined);
  assertEquals(cache.nullKeys.has(keyId.href), false);

  // Refetching and caching the key again repopulates the cache.
  await cache.set(keyId, new CryptographicKey({ id: keyId }));
  const refetched = await cache.get(keyId);
  assertInstanceOf(refetched, CryptographicKey);
  assertEquals(refetched.id?.href, keyId.href);
});

test("KvKeyCache.get() ignores entries from an earlier generation", async () => {
  const kv = new MemoryKvStore();
  const cache = new KvKeyCache(kv, ["pk"]);

  // A key cached before ownership was verified may name any owner at all, so
  // the whole previous generation has to be left behind rather than trusted
  // after an upgrade.  See GHSA-q9f8-5hc7-898f.
  await kv.set(["pk", "https://example.com/key"], {
    "@context": "https://w3id.org/security/v1",
    id: "https://example.com/key",
    owner: "https://example.com/impersonated",
    type: "CryptographicKey",
  });
  assertEquals(await cache.get(new URL("https://example.com/key")), undefined);

  // Generation 2 verified ownership against whatever document the owner's id
  // led to, so a key whose owner redirected to another actor was cached with
  // that forged owner.  See GHSA-8863-8468-7hq7.
  await kv.set(["pk", "2", "https://example.com/key2"], {
    "@context": "https://w3id.org/security/v1",
    id: "https://example.com/key2",
    owner: "https://example.com/impersonated",
    type: "CryptographicKey",
  });
  assertEquals(await cache.get(new URL("https://example.com/key2")), undefined);
});

test("KvKeyCache.compatibleKeyScope() keeps each purpose apart", async () => {
  const kv = new MemoryKvStore();
  const cache = new KvKeyCache(kv, ["pk"]);
  const keyId = new URL(
    "https://gw.example/.well-known/apgateway/did:key:z6Mk/actor#main-key",
  );
  const http = cache.compatibleKeyScope("httpSignature");
  await http.set(keyId, new CryptographicKey({ id: keyId }));
  await cache.compatibleKeyScope("multikey").set(keyId, null);
  assertInstanceOf(await http.get(keyId), CryptographicKey);
  assertEquals(await cache.compatibleKeyScope("multikey").get(keyId), null);
  assertEquals(
    await cache.compatibleKeyScope("cryptographicKey").get(keyId),
    undefined,
  );
  // Nor are the entries visible in the shared namespace:
  assertEquals(await cache.get(keyId), undefined);
  await http.delete(keyId);
  assertEquals(await http.get(keyId), undefined);
});

test("KvKeyCache.compatibleKeyScope() entries expire", async () => {
  const kv = new ManualClockKvStore();
  let now = Temporal.Instant.fromEpochMilliseconds(0);
  const cache = new KvKeyCache(kv, ["pk"], {
    now: () => now,
    keyTtl: Temporal.Duration.from({ days: 30 }),
    unavailableKeyTtl: Temporal.Duration.from({ minutes: 10 }),
  });
  const scope = cache.compatibleKeyScope("httpSignature");
  const keyId = new URL("https://gw.example/.well-known/apgateway/did:key:z/a");
  const nullId = new URL(
    "https://gw.example/.well-known/apgateway/did:key:z/b",
  );
  const expiringId = new URL(
    "https://gw.example/.well-known/apgateway/did:key:z/c",
  );
  await scope.set(keyId, new CryptographicKey({ id: keyId }));
  await scope.set(nullId, null);
  await scope.set(expiringId, new CryptographicKey({ id: expiringId }), {
    expires: now.add({ minutes: 5 }),
  });
  now = now.add({ minutes: 5 });
  assertInstanceOf(await scope.get(keyId), CryptographicKey);
  assertEquals(await scope.get(nullId), null);
  // The given expiration is checked on read, whenever the store evicts it:
  assertEquals(await scope.get(expiringId), undefined);
  now = now.add({ minutes: 5 });
  assertEquals(await scope.get(nullId), undefined);
  // Keys are cached for an hour at most, however long keyTtl is:
  now = Temporal.Instant.fromEpochMilliseconds(0).add({ hours: 1 });
  assertEquals(await scope.get(keyId), undefined);
  // The store evicts them as well:
  kv.advance({ hours: 1 });
  assertEquals(
    await kv.get(["pk", "__compatible", "httpSignature", keyId.href]),
    undefined,
  );
});

test("KvKeyCache.compatibleKeyScope() drops an entry replaced by an expired one", async () => {
  const kv = new MemoryKvStore();
  const now = Temporal.Now.instant();
  const cache = new KvKeyCache(kv, ["pk"], { now: () => now });
  const scope = cache.compatibleKeyScope("httpSignature");
  const keyId = new URL("https://gw.example/.well-known/apgateway/did:key:z/a");
  await scope.set(keyId, new CryptographicKey({ id: keyId }));
  await scope.set(keyId, new CryptographicKey({ id: keyId }), {
    expires: now,
  });
  assertEquals(await scope.get(keyId), undefined);
});

test("KvKeyCache.compatibleKeyScope() ignores malformed entries", async () => {
  const kv = new MemoryKvStore();
  const cache = new KvKeyCache(kv, ["pk"]);
  const keyId = new URL("https://gw.example/.well-known/apgateway/did:key:z/a");
  const entryKey = ["pk", "__compatible", "multikey", keyId.href] as const;
  await kv.set(entryKey, { key: "garbage" });
  assertEquals(
    await cache.compatibleKeyScope("multikey").get(keyId),
    undefined,
  );
  assertEquals(await kv.get(entryKey), undefined);
  // An expiration that is no time at all:
  const httpEntryKey = [
    "pk",
    "__compatible",
    "httpSignature",
    keyId.href,
  ] as const;
  await kv.set(httpEntryKey, {
    key: await new CryptographicKey({ id: keyId }).toJsonLd(),
    expires: 1e300,
  });
  assertEquals(
    await cache.compatibleKeyScope("httpSignature").get(keyId),
    undefined,
  );
  assertEquals(await kv.get(httpEntryKey), undefined);
});

test("KvKeyCache.compatibleKeyScope() keeps the owners of keys", async () => {
  const kv = new MemoryKvStore();
  const now = Temporal.Instant.fromEpochMilliseconds(0);
  const cache = new KvKeyCache(kv, ["pk"], {
    now: () => now,
    keyTtl: Temporal.Duration.from({ minutes: 5 }),
  });
  const scope = cache.compatibleKeyScope("httpSignature");
  const keyId = new URL("https://gw.example/.well-known/apgateway/did:key:z/a");
  const owner = { "@id": "ap://did:key:z/a", "@type": ["urn:example:Actor"] };
  // The configured TTL is shorter than the proof is valid, so it decides when
  // the entry expires:
  assertEquals(
    await scope.set(keyId, new CryptographicKey({ id: keyId }), {
      expires: now.add({ hours: 1 }),
      owner,
    }),
    now.add({ minutes: 5 }),
  );
  const entry = await scope.getEntry(keyId);
  assertInstanceOf(entry?.key, CryptographicKey);
  assertEquals(entry?.owner, owner);
  assertEquals(entry?.expires, now.add({ minutes: 5 }));
  // Stored entries survive a round trip through JSON:
  const entryKey = ["pk", "__compatible", "httpSignature", keyId.href] as const;
  await kv.set(entryKey, JSON.parse(JSON.stringify(await kv.get(entryKey))));
  assertEquals((await scope.getEntry(keyId))?.owner, owner);
  // A malformed owner costs the key only its owner:
  await kv.set(entryKey, {
    ...((await kv.get(entryKey)) ?? {}),
    owner: "bogus",
  });
  const malformed = await scope.getEntry(keyId);
  assertInstanceOf(malformed?.key, CryptographicKey);
  assertEquals(malformed?.owner, undefined);
  // An owner too large for some stores is not stored:
  await scope.set(keyId, new CryptographicKey({ id: keyId }), {
    owner: { ...owner, "urn:example:padding": "x".repeat(64 * 1024) },
  });
  const oversized = await scope.getEntry(keyId);
  assertInstanceOf(oversized?.key, CryptographicKey);
  assertEquals(oversized?.owner, undefined);
  // Invalid keys have neither owners nor expirations to tell:
  assertEquals(await scope.set(keyId, null, { owner }), undefined);
  assertEquals(await kv.get(entryKey), { key: null, expires: 600000 });
  assertEquals(await scope.getEntry(keyId), null);
  // Nor is anything stored with an expired proof:
  assertEquals(
    await scope.set(keyId, new CryptographicKey({ id: keyId }), {
      expires: now,
      owner,
    }),
    undefined,
  );
  assertEquals(await scope.getEntry(keyId), undefined);
});

function documentLoaderTimeout(url: URL): FetchError {
  const error = new FetchError(url, "Timed out after 10 ms");
  error.cause = new DOMException("Timed out", "TimeoutError");
  return error;
}

test("KvKeyCache preserves the negative TTL for a document loader timeout", async () => {
  const url = new URL("https://example.com/slow-key");
  const earliestExpiry = Temporal.Now.instant().add({
    minutes: 5,
  }).epochMilliseconds;
  let ttl: KvStoreSetOptions["ttl"];
  let written: unknown;
  const write = Promise.withResolvers<void>();
  class RecordingKvStore extends MemoryKvStore {
    override async cas(
      key: KvKey,
      expected: unknown,
      value: unknown,
      options?: KvStoreSetOptions,
    ) {
      ttl = options?.ttl;
      written = value;
      const inserted = await super.cas(key, expected, value, options);
      write.resolve();
      return inserted;
    }
  }
  const kv = new RecordingKvStore();
  let fetches = 0;
  const documentLoader = () => {
    fetches++;
    return Promise.reject(documentLoaderTimeout(url));
  };
  const first = await fetchKey(url, CryptographicKey, {
    documentLoader,
    keyCache: new KvKeyCache(kv, ["pk"]),
  });
  assertEquals(first, { key: null, cached: false });
  await write.promise;
  assertEquals(Temporal.Duration.from(ttl!).total("minutes"), 5);
  const latestExpiry = Temporal.Now.instant().add({
    minutes: 5,
  }).epochMilliseconds;
  assert(
    written != null &&
      typeof written === "object" &&
      "expiresAt" in written &&
      typeof written.expiresAt === "number" &&
      written.expiresAt >= earliestExpiry &&
      written.expiresAt <= latestExpiry,
  );
  const second = await fetchKey(url, CryptographicKey, {
    documentLoader,
    keyCache: new KvKeyCache(kv, ["pk"]),
  });
  assertEquals(second, { key: null, cached: true });
  assertEquals(fetches, 1);
});

test("KvKeyCache ignores a late timeout write after its deadline", async () => {
  const kv = new MemoryKvStore();
  const cache = new KvKeyCache(kv, ["pk"]);
  const keyId = new URL("https://example.com/key");
  const entryKey: KvKey = ["pk", "3", keyId.href];
  const now = Temporal.Now.instant();
  const storeOptions = { ttl: Temporal.Duration.from({ minutes: 5 }) };
  await cache.set(keyId, null);
  await kv.delete(entryKey);
  await cache.setUnavailableIfAbsent(keyId);
  assertEquals(await cache.get(keyId), null);

  const timeoutKey: KvKey = [...entryKey, "timeout"];
  const lateEntry = {
    expiresAt: now.subtract({ seconds: 1 }).epochMilliseconds,
  };
  await kv.set(timeoutKey, lateEntry, storeOptions);
  assertEquals(await kv.get(timeoutKey), lateEntry);
  assertEquals(await cache.get(keyId), undefined);
  const lookup = await fetchKey(keyId, CryptographicKey, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
    keyCache: cache,
  });
  assert(!lookup.cached);
  assertEquals(lookup.key?.ownerId, new URL("https://example.com/person"));
});

test("KvKeyCache shares key updates with readers that ignore timeout records", async () => {
  const kv = new MemoryKvStore();
  const cache = new KvKeyCache(kv, ["pk"]);
  const keyId = new URL("https://example.com/key");
  const sharedKey: KvKey = ["pk", "3", keyId.href];
  const key = new CryptographicKey({
    id: keyId,
    owner: new URL("https://example.com/person"),
  });
  const serialized = await key.toJsonLd();

  await cache.setUnavailableIfAbsent(keyId);
  assertEquals(await cache.get(keyId), null);
  assertEquals(await kv.get(sharedKey), undefined);

  // A reader and writer from before timeout caching use only the shared slot.
  await kv.set(sharedKey, serialized);
  const cached = await cache.get(keyId);
  assertInstanceOf(cached, CryptographicKey);
  assertEquals(cached.id, keyId);
  assertEquals(cached.ownerId, key.ownerId);

  const replacement = new Multikey({ id: keyId, controller: key.ownerId });
  await cache.set(keyId, replacement);
  assertEquals(await kv.get(sharedKey), await replacement.toJsonLd());
});

test("KvKeyCache rechecks the shared key after reading a live timeout", async () => {
  const keyId = new URL("https://example.com/key");
  const timeoutRead = Promise.withResolvers<void>();
  const resumeRead = Promise.withResolvers<void>();
  class PausedKvStore extends MemoryKvStore {
    override async get<T>(key: KvKey): Promise<T | undefined> {
      if (key.at(-1) === "timeout") {
        timeoutRead.resolve();
        await resumeRead.promise;
      }
      return await super.get<T>(key);
    }
  }
  const kv = new PausedKvStore();
  const cache = new KvKeyCache(kv, ["pk"]);
  const key = await new CryptographicKey({ id: keyId }).toJsonLd();
  await cache.setUnavailableIfAbsent(keyId);
  const pending = cache.get(keyId);
  await timeoutRead.promise;
  try {
    await kv.set(["pk", "3", keyId.href], key);
  } finally {
    resumeRead.resolve();
  }
  assertEquals((await pending)?.id, keyId);
});

test("KvKeyCache falls back to fetching when an optional timeout read fails", async () => {
  const keyId = new URL("https://example.com/key");
  // After the initial shared-slot miss, the marker read and recheck are optional.
  for (const failingRead of [2, 3]) {
    let reads = 0;
    class FailingKvStore extends MemoryKvStore {
      override async get<T>(key: KvKey): Promise<T | undefined> {
        if (++reads === failingRead) throw new Error("Cache read failed");
        return await super.get<T>(key);
      }
    }
    const kv = new FailingKvStore();
    await kv.set(
      ["pk", "3", keyId.href, "timeout"],
      Temporal.Now.instant().add({ minutes: 5 }).epochMilliseconds,
    );
    const lookup = await fetchKey(keyId, CryptographicKey, {
      documentLoader: mockDocumentLoader,
      contextLoader: mockDocumentLoader,
      keyCache: new KvKeyCache(kv, ["pk"]),
    });
    assert(!lookup.cached);
    assertEquals(lookup.key?.id, keyId);
  }
});

test("KvKeyCache falls back to fetching when an optional timeout read stalls", async () => {
  const keyId = new URL("https://example.com/key");
  for (const stalledRead of [2, 3]) {
    let reads = 0;
    const resume = Promise.withResolvers<undefined>();
    class StalledKvStore extends MemoryKvStore {
      override get<T>(key: KvKey): Promise<T | undefined> {
        return ++reads === stalledRead ? resume.promise : super.get<T>(key);
      }
    }
    const kv = new StalledKvStore();
    await kv.set(
      ["pk", "3", keyId.href, "timeout"],
      Temporal.Now.instant().add({ minutes: 5 }).epochMilliseconds,
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const lookup = await Promise.race([
        fetchKey(keyId, CryptographicKey, {
          documentLoader: mockDocumentLoader,
          contextLoader: mockDocumentLoader,
          keyCache: new KvKeyCache(kv, ["pk"]),
        }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error("Key fetch stalled")),
            1000,
          );
        }),
      ]);
      assertEquals(lookup.key?.id, keyId);
    } finally {
      clearTimeout(timer);
      resume.resolve(undefined);
    }
  }
});

test("KvKeyCache preserves a verified key when another lookup times out", async () => {
  const kv = new MemoryKvStore();
  const actorId = new URL("https://example.com/person");
  const keyId = new URL("https://example.com/key");
  const started = Promise.withResolvers<void>();
  const slow = Promise.withResolvers<never>();
  const slowCache = new KvKeyCache(kv, ["pk"]);
  const pending = fetchKey(keyId, CryptographicKey, {
    documentLoader: (url) => {
      if (url !== actorId.href) return mockDocumentLoader(url);
      started.resolve();
      return slow.promise;
    },
    contextLoader: mockDocumentLoader,
    keyCache: slowCache,
  });
  await started.promise;
  try {
    const fast = await fetchKey(keyId, CryptographicKey, {
      documentLoader: mockDocumentLoader,
      contextLoader: mockDocumentLoader,
      keyCache: new KvKeyCache(kv, ["pk"]),
    });
    assertEquals(fast.key?.ownerId, actorId);
    assert(!fast.cached);
  } finally {
    slow.reject(documentLoaderTimeout(actorId));
    assertEquals(await pending, { key: null, cached: false });
  }
  const cached = await fetchKey(keyId, CryptographicKey, {
    keyCache: slowCache,
  });
  assert(cached.cached);
  assertEquals(cached.key?.ownerId, actorId);
});

test("fetchKey returns before writing a timeout to the cache", async () => {
  const url = new URL("https://example.com/slow-key");
  const started = Promise.withResolvers<void>();
  const write = Promise.withResolvers<void>();
  try {
    const result = await fetchKey(url, CryptographicKey, {
      documentLoader: () => Promise.reject(documentLoaderTimeout(url)),
      keyCache: {
        get: () => Promise.resolve(undefined),
        set: () => Promise.resolve(),
        setUnavailableIfAbsent: () => {
          started.resolve();
          return write.promise;
        },
      },
    });
    assertEquals(result, { key: null, cached: false });
    await started.promise;
  } finally {
    write.reject(new Error("Cache write failed"));
  }
});

test("Key timeout cache warnings omit key URLs and storage errors", async () => {
  const keyId = new URL("https://example.com/key?token=fixture-value");
  class FailingKvStore extends MemoryKvStore {
    override get<T>(key: KvKey): Promise<T | undefined> {
      if (key.at(-1) === "timeout") {
        return Promise.reject(new Error(keyId.href));
      }
      return super.get<T>(key);
    }
    override cas(): Promise<boolean> {
      return Promise.reject(new Error(keyId.href));
    }
  }
  const warnings: LogRecord[] = [];
  await configure({
    sinks: { capture: (record) => warnings.push(record) },
    loggers: [
      {
        category: ["fedify", "sig", "key"],
        sinks: ["capture"],
        lowestLevel: "warning",
      },
      { category: ["logtape", "meta"], sinks: [] },
    ],
    reset: true,
  });
  try {
    const cache = new KvKeyCache(new FailingKvStore(), ["pk"]);
    await fetchKey(keyId, CryptographicKey, {
      keyCache: cache,
      documentLoader: () => Promise.reject(documentLoaderTimeout(keyId)),
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    assertEquals(
      warnings.map(({ rawMessage, properties }) => [rawMessage, properties]),
      [
        ["Failed to read a cached key lookup timeout", {}],
        ["Failed to cache a key lookup timeout", {}],
      ],
    );
  } finally {
    await reset();
  }
});

test("KvKeyCache skips caching timeouts when the store lacks CAS", async () => {
  const store = new MemoryKvStore();
  const kv = {
    get: store.get.bind(store),
    set: store.set.bind(store),
    delete: store.delete.bind(store),
    list: store.list.bind(store),
  };
  const url = new URL("https://example.com/slow-key");
  const cache = new KvKeyCache(kv, ["pk"]);
  const result = await fetchKey(url, CryptographicKey, {
    documentLoader: () => Promise.reject(documentLoaderTimeout(url)),
    keyCache: cache,
  });
  assertEquals(result, { key: null, cached: false });
  assertEquals(await cache.get(url), undefined);
});

test("fetchKey preserves a verified key in a legacy custom cache after a timeout", async () => {
  const keyId = new URL("https://example.com/key");
  const actorId = new URL("https://example.com/person");
  const backing = new KvKeyCache(new MemoryKvStore(), ["pk"]);
  const keyCache = {
    get: backing.get.bind(backing),
    set: backing.set.bind(backing),
  };
  const timedOut = await fetchKey(keyId, CryptographicKey, {
    keyCache,
    documentLoader: async () => {
      const verified = await fetchKey(keyId, CryptographicKey, {
        keyCache,
        documentLoader: mockDocumentLoader,
        contextLoader: mockDocumentLoader,
      });
      assertEquals(verified.key?.ownerId, actorId);
      throw documentLoaderTimeout(keyId);
    },
  });
  assertEquals(timedOut, { key: null, cached: false });
  const cached = await fetchKey(keyId, CryptographicKey, { keyCache });
  assert(cached.cached);
  assertEquals(cached.key?.ownerId, actorId);
});
