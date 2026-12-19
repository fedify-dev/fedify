import { mockDocumentLoader, test } from "@fedify/fixture";
import { CryptographicKey, Multikey } from "@fedify/vocab";
import { FetchError } from "@fedify/vocab-runtime";
import { configure, type LogRecord, reset } from "@logtape/logtape";
import { assert } from "@std/assert/assert";
import { assertEquals } from "@std/assert/assert-equals";
import { assertInstanceOf } from "@std/assert/assert-instance-of";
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
  assertEquals(
    await kv.get(["pk", "3", "https://example.com/key"]),
    {
      "@context": "https://w3id.org/security/v1",
      id: "https://example.com/key",
      type: "CryptographicKey",
    },
  );

  await cache.set(
    new URL("https://example.com/key2"),
    new Multikey({ id: new URL("https://example.com/key2") }),
  );
  assertEquals(
    await kv.get(["pk", "3", "https://example.com/key2"]),
    {
      "@context": "https://w3id.org/security/multikey/v1",
      id: "https://example.com/key2",
      type: "Multikey",
    },
  );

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

test("KvKeyCache unavailable entries expire", async () => {
  const kv = new MemoryKvStore();
  const cache = new KvKeyCache(kv, ["pk"], {
    unavailableKeyTtl: Temporal.Duration.from({ milliseconds: 1 }),
  });
  const keyId = new URL("https://example.com/expired");

  await cache.set(keyId, null);
  await cache.setFetchError(keyId, {
    status: 410,
    response: new Response(null, { status: 410 }),
  });
  await new Promise((resolve) => setTimeout(resolve, 10));

  assertEquals(await cache.get(keyId), undefined);
  assertEquals(await cache.getFetchError(keyId), undefined);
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
  assertEquals(
    await cache.get(new URL("https://example.com/key2")),
    undefined,
  );
});

function documentLoaderTimeout(url: URL): FetchError {
  const error = new FetchError(url, "Timed out after 10 ms");
  error.cause = new DOMException("Timed out", "TimeoutError");
  return error;
}

test("KvKeyCache preserves the negative TTL for a document loader timeout", async () => {
  const url = new URL("https://example.com/slow-key");
  const earliestExpiry = Temporal.Now.instant().add({ minutes: 5 })
    .epochMilliseconds;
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
  const latestExpiry = Temporal.Now.instant().add({ minutes: 5 })
    .epochMilliseconds;
  assert(
    written != null && typeof written === "object" &&
      "expiresAt" in written && typeof written.expiresAt === "number" &&
      written.expiresAt >= earliestExpiry && written.expiresAt <= latestExpiry,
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
