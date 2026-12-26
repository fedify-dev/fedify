import { mockDocumentLoader, test } from "@fedify/fixture";
import {
  FetchError,
  NonPublicAccessError,
  UrlError,
} from "@fedify/vocab-runtime";
import {
  openDirectFetch,
  openPublicFetch,
  type PublicFetchSession,
} from "@fedify/vocab-runtime/internal";
import { assertEquals, assertRejects } from "@std/assert";
import fetchMock from "fetch-mock";
import { deepStrictEqual, ok, rejects, throws } from "node:assert/strict";
import { type HttpMessageSignaturesSpec, verifyRequest } from "../sig/http.ts";
import { configure, type LogRecord, reset } from "@logtape/logtape";
import { rsaPrivateKey2 } from "../testing/keys.ts";
import {
  createAuthenticatedDocumentLoader,
  getAuthenticatedDocumentLoader,
} from "./docloader.ts";

const identity = {
  keyId: new URL("https://example.com/key2"),
  privateKey: rsaPrivateKey2,
};

// Loads without address validation, so that requests reach fetch-mock with
// their hostnames on every runtime (Bun pins validated hostnames to IPs):
const directDeps = { openHop: openDirectFetch };

// Applies the public address policy with the given lookup, and then fetches
// without pinning, so that requests reach fetch-mock with their hostnames:
function publicPolicyHop(
  lookup: (hostname: string) => Promise<{ address: string; family: number }[]>,
): (url: string) => Promise<PublicFetchSession> {
  return async (url) => {
    const session = await openPublicFetch(url, { lookup });
    await session.close();
    return openDirectFetch(url);
  };
}

const publicLookup = () => Promise.resolve([{ address: "8.8.8.8", family: 4 }]);

test("getAuthenticatedDocumentLoader() validates timeouts", () => {
  for (const timeout of [0, -1, NaN, Infinity, 2_147_483_648]) {
    throws(
      () => getAuthenticatedDocumentLoader(identity, { timeout }),
      RangeError,
    );
  }
});

test("getAuthenticatedDocumentLoader() closes a hop during signature spec selection", async () => {
  const url = "https://example.com/deadline";
  const { promise: selecting, resolve: select } = Promise.withResolvers<void>();
  const { promise: pending, resolve: resume } =
    Promise.withResolvers<"rfc9421">();
  const { promise: closed, resolve: close } = Promise.withResolvers<void>();
  let fetches = 0;
  const loader = createAuthenticatedDocumentLoader(
    identity,
    {
      timeout: 100,
      specDeterminer: {
        determineSpec() {
          select();
          return pending;
        },
        rememberSpec() {},
      },
    },
    {
      openHop: () =>
        Promise.resolve({
          url: new URL(url),
          fetch() {
            fetches++;
            return Promise.resolve(Response.json({}));
          },
          close() {
            close();
            return Promise.resolve();
          },
        }),
    },
  );
  const loading = loader(url);
  try {
    await selecting;
    await rejects(
      loading,
      (error) =>
        error instanceof FetchError &&
        error.cause instanceof DOMException &&
        error.cause.name === "TimeoutError",
    );
    await closed;
  } finally {
    resume("rfc9421");
  }
  deepStrictEqual(fetches, 0);
});

test("authenticated loader retries return while a preference write is pending", async () => {
  const url = "https://example.com/preference";
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const stalledRead = Promise.withResolvers<"rfc9421">();
  const writes: string[] = [];
  const attempts: boolean[] = [];
  let stallRead = false;
  let remembered: HttpMessageSignaturesSpec | undefined;
  const specDeterminer = {
    determineSpec() {
      return stallRead ? stalledRead.promise : (remembered ?? "rfc9421");
    },
    async rememberSpec(_origin: string, spec: HttpMessageSignaturesSpec) {
      writes.push(spec);
      if (writes.length === 1) {
        started.resolve();
        await release.promise;
      }
      remembered = spec;
    },
  };
  const deps = {
    openHop: () =>
      Promise.resolve({
        url: new URL(url),
        fetch(request: Request) {
          const modern = request.headers.has("Signature-Input");
          attempts.push(modern);
          return Promise.resolve(
            attempts.length > 1 && modern
              ? new Response(null, { status: 401 })
              : Response.json({}),
          );
        },
        close: () => Promise.resolve(),
      }),
  };
  const load = createAuthenticatedDocumentLoader(
    identity,
    {
      timeout: 1000,
      specDeterminer,
    },
    deps,
  );
  const retry = createAuthenticatedDocumentLoader(
    identity,
    {
      timeout: null,
      specDeterminer,
    },
    deps,
  );
  const first = load(url);
  try {
    await Promise.race([started.promise, first]);
    await rejects(
      first,
      (error) =>
        error instanceof FetchError &&
        error.cause instanceof DOMException &&
        error.cause.name === "TimeoutError",
    );
    const signal = AbortSignal.timeout(1000);
    deepStrictEqual((await retry(url, { signal })).document, {});
    deepStrictEqual((await retry(url, { signal })).document, {});
    // The third load starts with the stored choice despite a deferred value.
    deepStrictEqual(attempts, [true, true, false, true, false]);
    stallRead = true;
    deepStrictEqual((await retry(url, { signal })).document, {});
    deepStrictEqual(attempts, [true, true, false, true, false, false]);
    deepStrictEqual(writes, ["rfc9421"]);
    // A different writer saves a preference before the in-flight write fails.
    remembered = "rfc9421";
    release.reject(new Error("Preference write failed"));
    await release.promise.catch(() => {});
    await Promise.resolve();
    deepStrictEqual(writes, ["rfc9421"]);
    deepStrictEqual(remembered, "rfc9421");
    stallRead = false;
    deepStrictEqual((await retry(url, { signal })).document, {});
    deepStrictEqual(writes, ["rfc9421", "draft-cavage-http-signatures-12"]);
    deepStrictEqual(remembered, "draft-cavage-http-signatures-12");
  } finally {
    stalledRead.resolve("rfc9421");
    release.resolve();
  }
});

test("getAuthenticatedDocumentLoader()", async (t) => {
  fetchMock.spyGlobal();

  fetchMock.get("begin:https://example.com/object", async (cl) => {
    const v = await verifyRequest(cl.request!, {
      documentLoader: mockDocumentLoader,
      contextLoader: mockDocumentLoader,
      currentTime: Temporal.Now.instant(),
    });
    return new Response(JSON.stringify(v != null), {
      headers: { "Content-Type": "application/json" },
    });
  });

  await t.step("test", async () => {
    const loader = createAuthenticatedDocumentLoader(identity, {}, directDeps);
    assertEquals(await loader("https://example.com/object"), {
      contextUrl: null,
      documentUrl: "https://example.com/object",
      document: true,
    });
  });

  fetchMock.hardReset();

  await t.step("deny non-HTTP/HTTPS", async () => {
    const loader = await getAuthenticatedDocumentLoader({
      keyId: new URL("https://example.com/key2"),
      privateKey: rsaPrivateKey2,
    });
    assertRejects(() => loader("ftp://localhost"), UrlError);
  });

  await t.step("deny private network", async () => {
    const loader = await getAuthenticatedDocumentLoader({
      keyId: new URL("https://example.com/key2"),
      privateKey: rsaPrivateKey2,
    });
    assertRejects(() => loader("http://localhost"), UrlError);
  });

  await t.step("custom max redirection", async () => {
    fetchMock.spyGlobal();
    let requestCount = 0;
    fetchMock.get(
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

    const loader = createAuthenticatedDocumentLoader(
      {
        keyId: new URL("https://example.com/key2"),
        privateKey: rsaPrivateKey2,
      },
      { maxRedirection: 1 },
      directDeps,
    );
    await assertRejects(
      () => loader("https://example.com/custom-too-many-redirects/0"),
      Error,
      "Too many redirections",
    );
    assertEquals(requestCount, 2);

    fetchMock.hardReset();
  });
});

test("getAuthenticatedDocumentLoader() validates redirects", async (t) => {
  fetchMock.spyGlobal();

  let privateRequestCount = 0;
  fetchMock.get("https://example.com/redirect-to-private", () =>
    Response.redirect("http://localhost/private", 302),
  );
  fetchMock.get("http://localhost/private", () => {
    privateRequestCount++;
    return Response.json({ private: true });
  });

  const policyDeps = { openHop: publicPolicyHop(publicLookup) };

  await t.step("deny public-to-private redirects", async () => {
    const loader = createAuthenticatedDocumentLoader(identity, {}, policyDeps);
    await assertRejects(
      () => loader("https://example.com/redirect-to-private"),
      UrlError,
    );
    assertEquals(privateRequestCount, 0);
  });

  fetchMock.get("https://example.com/redirect-to-public", () =>
    Response.redirect("https://www.example.com/document", 302),
  );
  fetchMock.get("https://www.example.com/document", () =>
    Response.json({ public: true }),
  );

  await t.step("allow public-to-public redirects", async () => {
    const loader = createAuthenticatedDocumentLoader(identity, {}, policyDeps);
    const remoteDocument = await loader(
      "https://example.com/redirect-to-public",
    );
    assertEquals(remoteDocument.document, { public: true });
  });

  await t.step("allow private redirects when explicitly enabled", async () => {
    const loader = getAuthenticatedDocumentLoader(
      {
        keyId: new URL("https://example.com/key2"),
        privateKey: rsaPrivateKey2,
      },
      { allowPrivateAddress: true },
    );
    const remoteDocument = await loader(
      "https://example.com/redirect-to-private",
    );
    assertEquals(remoteDocument.document, { private: true });
    assertEquals(privateRequestCount, 1);
  });

  fetchMock.hardReset();
});

test("getAuthenticatedDocumentLoader() cancellation", async (t) => {
  fetchMock.spyGlobal();
  try {
    await t.step("document loader cancellation", async () => {
      let responseTimer: ReturnType<typeof setTimeout> | undefined;
      try {
        fetchMock.get(
          "https://example.com/slow-object",
          () =>
            new Promise((resolve) => {
              responseTimer = setTimeout(() => {
                resolve({
                  status: 200,
                  headers: { "Content-Type": "application/activity+json" },
                  body: {
                    "@context": "https://www.w3.org/ns/activitystreams",
                    type: "Note",
                    content: "Slow response",
                  },
                });
              }, 1000);
            }),
        );

        const loader = createAuthenticatedDocumentLoader(
          identity,
          {},
          directDeps,
        );

        const controller = new AbortController();
        const promise = loader("https://example.com/slow-object", {
          signal: controller.signal,
        });

        controller.abort();

        await assertRejects(() => promise, Error);

        await assertRejects(
          () =>
            loader("https://example.com/object", { signal: controller.signal }),
          Error,
        );
      } finally {
        clearTimeout(responseTimer);
      }
    });

    await t.step("immediate cancellation", async () => {
      const loader = createAuthenticatedDocumentLoader(
        identity,
        {},
        directDeps,
      );

      const controller = new AbortController();
      controller.abort();

      await assertRejects(
        () =>
          loader("https://example.com/object", { signal: controller.signal }),
        Error,
      );
    });
  } finally {
    fetchMock.hardReset();
  }
});

test("getAuthenticatedDocumentLoader() bounds JSON after redirects", async () => {
  fetchMock.mockGlobal();
  let oversized = true;
  try {
    const url = "https://example.com/bounded";
    fetchMock.get(url, {
      status: 302,
      headers: { Location: `${url}/document` },
    });
    fetchMock.get(
      `${url}/document`,
      () =>
        new Response('{"name":"hello"}', {
          headers: {
            "Content-Type": "application/activity+json",
            ...(oversized
              ? { "Content-Length": String(16 * 1024 * 1024 + 1) }
              : {}),
          },
        }),
    );
    const identity = {
      privateKey: rsaPrivateKey2,
      keyId: new URL("https://example.com/key2"),
    };
    const loader = getAuthenticatedDocumentLoader(identity, {
      allowPrivateAddress: true,
    });
    await assertRejects(() => loader(url), FetchError);
    oversized = false;
    assertEquals((await loader(url)).document, { name: "hello" });
  } finally {
    fetchMock.hardReset();
  }
});

test("authenticated document loader suppresses HTTP failure logs", async () => {
  const records: LogRecord[] = [];
  const url = "https://example.com/missing-authenticated-document";
  const loader = getAuthenticatedDocumentLoader(
    {
      keyId: new URL("https://example.com/key2"),
      privateKey: rsaPrivateKey2,
    },
    { allowPrivateAddress: true },
  );
  await reset();
  await configure({
    sinks: { capture: (record) => records.push(record) },
    loggers: [
      {
        category: ["fedify"],
        lowestLevel: "debug",
        sinks: ["capture"],
      },
    ],
  });
  fetchMock.mockGlobal();
  fetchMock.get(url, { status: 404 });
  try {
    for (const suppressError of [true, false, undefined]) {
      records.length = 0;
      const error = await assertRejects(
        () => loader(url, { suppressError }),
        FetchError,
      );
      assertEquals(error.response?.status, 404);
      const failures = records.filter(
        (record) =>
          record.rawMessage ===
          "Failed to fetch document: {status} {url} {headers}",
      );
      assertEquals(failures.length, 1);
      assertEquals(failures[0].level, suppressError ? "warning" : "error");
      if (suppressError) {
        assertEquals(
          records.filter((record) => record.level === "error"),
          [],
        );
      }
    }
  } finally {
    fetchMock.hardReset();
    await reset();
  }
});

test("authenticated document loader suppresses private URL logs", async () => {
  const records: LogRecord[] = [];
  const loader = createAuthenticatedDocumentLoader(
    {
      keyId: new URL("https://example.com/key2"),
      privateKey: rsaPrivateKey2,
    },
    {},
    { openHop: publicPolicyHop(publicLookup) },
  );
  await reset();
  await configure({
    sinks: {
      capture: (record) => {
        records.push(record);
      },
    },
    loggers: [
      {
        category: ["fedify"],
        lowestLevel: "debug",
        sinks: ["capture"],
      },
    ],
  });
  fetchMock.spyGlobal();
  let requests = 0;
  fetchMock.get("https://example.com/private-redirect", () => {
    requests++;
    return Response.redirect("http://127.0.0.1/private", 302);
  });
  try {
    for (const url of [
      "http://127.0.0.1/private",
      "https://example.com/private-redirect",
    ]) {
      for (const suppressError of [true, false, undefined]) {
        records.length = 0;
        requests = 0;
        await assertRejects(() => loader(url, { suppressError }), UrlError);
        const failures = records.filter(
          (r) =>
            r.rawMessage ===
            "Disallowed private URL: {url} " +
              "(address: {address}, source: {source})",
        );
        assertEquals(failures.length, 1);
        assertEquals(failures[0].level, suppressError ? "warning" : "error");
        assertEquals(requests, url.startsWith("http://127") ? 0 : 1);
      }
    }
  } finally {
    fetchMock.hardReset();
    await reset();
  }
});

test("getAuthenticatedDocumentLoader() logs rejected URLs", async (t) => {
  const cases: readonly {
    readonly name: string;
    readonly url: string;
    readonly lookup?: () => Promise<
      readonly { address: string; family: number }[]
    >;
    readonly rejected?: Pick<
      NonPublicAccessError,
      "hostname" | "address" | "source"
    >;
    readonly reason: UrlError["reason"];
  }[] = [
    {
      name: "throws",
      url: "https://dns-failure.invalid/object",
      lookup: () => Promise.reject(new Error("Resolver unavailable")),
      reason: "dns",
    },
    {
      name: "empty",
      url: "https://dns-failure.invalid/object",
      lookup: () => Promise.resolve([]),
      reason: "dns",
    },
    {
      name: "private",
      url: "https://split-dns.invalid/object",
      lookup: () => Promise.resolve([{ address: "10.0.0.1", family: 4 }]),
      rejected: {
        hostname: "split-dns.invalid",
        address: "10.0.0.1",
        source: "dns",
      },
      reason: "disallowed",
    },
    // Without a lookup, the loader that applications use is tested, which
    // rejects these without resolving them:
    {
      name: "IP literal",
      url: "https://10.0.0.1/object",
      rejected: {
        hostname: "10.0.0.1",
        address: "10.0.0.1",
        source: "ip-literal",
      },
      reason: "disallowed",
    },
    {
      name: "localhost",
      url: "https://localhost/object",
      reason: "disallowed",
    },
  ];
  for (const { name, url, lookup, rejected, reason } of cases) {
    for (const suppressError of [false, true]) {
      await t.step(`${name}, suppressError: ${suppressError}`, async () => {
        const loader =
          lookup == null
            ? getAuthenticatedDocumentLoader(identity)
            : createAuthenticatedDocumentLoader(
                identity,
                {},
                { openHop: (url) => openPublicFetch(url, { lookup }) },
              );
        const records: LogRecord[] = [];
        await configure({
          sinks: {
            buffer: (record) => records.push(record),
          },
          loggers: [
            { category: "fedify", sinks: ["buffer"], lowestLevel: "debug" },
            { category: ["logtape", "meta"], sinks: [] },
          ],
          reset: true,
        });
        try {
          let error: unknown;
          await rejects(
            () => loader(url, { suppressError }),
            (e) => {
              error = e;
              return true;
            },
          );
          ok(error instanceof UrlError);
          deepStrictEqual(error.reason, reason);
          deepStrictEqual(
            records.map((r) => [r.level, r.rawMessage, r.properties]),
            [
              reason === "dns"
                ? ["debug", "DNS lookup failed for {url}", { url, error }]
                : [
                    suppressError ? "warning" : "error",
                    rejected == null
                      ? "Disallowed private URL: {url}"
                      : "Disallowed private URL: {url} " +
                        "(address: {address}, source: {source})",
                    rejected == null
                      ? { url, error }
                      : { url, error, ...rejected, reason },
                  ],
            ],
          );
          ok(records[0].properties.error === error);
        } finally {
          await reset();
        }
      });
    }
  }
});

test("getAuthenticatedDocumentLoader() bounds alternate document chains", async (t) => {
  const base = "https://example.com/alternate-chain/";
  const loader = getAuthenticatedDocumentLoader(
    {
      keyId: new URL("https://example.com/key2"),
      privateKey: rsaPrivateKey2,
    },
    { allowPrivateAddress: true },
  );
  for (const mode of ["header", "html", "mixed"] as const) {
    for (const hops of [20, 21]) {
      await t.step(`${mode}: ${hops} hops`, async () => {
        fetchMock.mockGlobal();
        let requests = 0;
        fetchMock.get(`begin:${base}`, ({ url }) => {
          requests++;
          const index = Number(new URL(url).pathname.split("/").at(-1));
          // Keep the unpatched regression bounded too.
          if (index === hops || requests > 30) {
            return Response.json({ done: true });
          }
          const next = `${base}${index + 1}`;
          if (mode === "mixed" && index % 2 === 1) {
            return Response.redirect(next, 302);
          }
          return alternate(next, mode === "html");
        });
        try {
          if (hops === 20) {
            deepStrictEqual((await loader(`${base}0`)).document, {
              done: true,
            });
          } else {
            await rejects(loader(`${base}0`), (error: unknown) => {
              ok(error instanceof FetchError);
              ok(error.message.includes("Too many redirections (21)"));
              return true;
            });
          }
          deepStrictEqual(requests, 21);
        } finally {
          fetchMock.hardReset();
        }
      });
    }
  }

  for (const mode of [
    "header",
    "html",
    "alternate-redirect",
    "redirect-alternate",
    "redirect-intermediate",
  ]) {
    await t.step(`${mode}: cycle`, async () => {
      fetchMock.mockGlobal();
      let requests = 0;
      fetchMock.get(`begin:${base}`, ({ url }) => {
        requests++;
        if (requests > 30) return Response.json({ stopped: true });
        const index = Number(new URL(url).pathname.split("/").at(-1));
        const next = `${base}${
          mode === "redirect-intermediate"
            ? index === 0
              ? 1
              : index === 1
                ? 2
                : 1
            : 1 - index
        }`;
        if (
          (mode === "alternate-redirect" && index === 1) ||
          ((mode === "redirect-alternate" ||
            mode === "redirect-intermediate") &&
            index === 0)
        ) {
          return Response.redirect(next, 302);
        }
        return alternate(next, mode === "html");
      });
      try {
        await rejects(loader(`${base}0`), (error: unknown) => {
          ok(error instanceof FetchError);
          ok(error.message.includes("Redirect loop detected:"));
          return true;
        });
        deepStrictEqual(requests, mode === "redirect-intermediate" ? 3 : 2);
      } finally {
        fetchMock.hardReset();
      }
    });
  }

  await t.step(
    "alternate followed by 20 redirects shares the limit",
    async () => {
      fetchMock.mockGlobal();
      let requests = 0;
      fetchMock.get(`begin:${base}`, ({ url }) => {
        requests++;
        const index = Number(new URL(url).pathname.split("/").at(-1));
        if (index === 21) return Response.json({ done: true });
        return index === 0
          ? alternate(`${base}1`, false)
          : Response.redirect(`${base}${index + 1}`, 302);
      });
      try {
        await rejects(loader(`${base}0`), (error: unknown) => {
          ok(error instanceof FetchError);
          ok(error.message.includes("Too many redirections (21)"));
          return true;
        });
        deepStrictEqual(requests, 21);
      } finally {
        fetchMock.hardReset();
      }
    },
  );

  await t.step(
    "relative alternate after redirect and isolated calls",
    async () => {
      fetchMock.mockGlobal();
      fetchMock.get(`${base}start`, Response.redirect(`${base}html`, 302));
      fetchMock.get(`${base}html`, alternate("./document", true));
      fetchMock.get(`${base}document`, Response.json({ done: true }));
      try {
        for (let i = 0; i < 2; i++) {
          const results = await Promise.all([
            loader(`${base}start`),
            loader(`${base}start`),
          ]);
          for (const result of results) {
            deepStrictEqual(result.document, { done: true });
            deepStrictEqual(result.documentUrl, `${base}document`);
          }
        }
      } finally {
        fetchMock.hardReset();
      }
    },
  );

  function alternate(next: string, html: boolean): Response {
    return html
      ? new Response(
          `<link rel="alternate" type="application/activity+json" href="${next}">`,
          {
            headers: { "Content-Type": "text/html" },
          },
        )
      : new Response("not JSON", {
          headers: {
            "Content-Type": "text/plain",
            Link: `<${next}>; rel="alternate"; type="application/activity+json"`,
          },
        });
  }
});

test("getAuthenticatedDocumentLoader() preserves cancellation across alternates", async (t) => {
  const base = "https://example.com/alternate-abort/";
  const loader = getAuthenticatedDocumentLoader(
    {
      keyId: new URL("https://example.com/key2"),
      privateKey: rsaPrivateKey2,
    },
    { allowPrivateAddress: true },
  );
  for (const html of [false, true]) {
    await t.step(html ? "HTML" : "Link header", async () => {
      fetchMock.mockGlobal();
      const controller = new AbortController();
      const reason = new Error("Alternate document loading cancelled");
      let requests = 0;
      fetchMock.get(`begin:${base}`, ({ url }) => {
        requests++;
        const index = Number(new URL(url).pathname.split("/").at(-1));
        if (index === 2) return Response.json({ done: true });
        if (index === 1) controller.abort(reason);
        const next = `${base}${index + 1}`;
        return new Response(
          html
            ? `<link rel="alternate" type="application/activity+json" href="${next}">`
            : "not JSON",
          {
            headers: html
              ? { "Content-Type": "text/html" }
              : {
                  "Content-Type": "text/plain",
                  Link: `<${next}>; rel="alternate"; type="application/activity+json"`,
                },
          },
        );
      });
      try {
        await rejects(
          loader(`${base}0`, { signal: controller.signal }),
          (error: unknown) => {
            ok(error === reason);
            return true;
          },
        );
        deepStrictEqual(requests, 2);
      } finally {
        fetchMock.hardReset();
      }
    });
  }
});

test("getAuthenticatedDocumentLoader() tracks fallback redirects after alternates", async () => {
  fetchMock.mockGlobal();
  let requests = 0;
  let knocks = 0;
  const first = "https://example.com/fallback-alternate/a";
  const second = "https://example.com/fallback-alternate/b";
  fetchMock.get(first, () => {
    requests++;
    if (requests > 30) return Response.json({ stopped: true });
    return new Response("", {
      headers: {
        "Content-Type": "text/plain",
        Link: `<${second}>; rel="alternate"; type="application/activity+json"`,
      },
    });
  });
  fetchMock.get(second, () => {
    requests++;
    return ++knocks % 2 === 1
      ? new Response("", { status: 401 })
      : Response.redirect(first, 302);
  });
  try {
    const loader = getAuthenticatedDocumentLoader(
      {
        keyId: new URL("https://example.com/key2"),
        privateKey: rsaPrivateKey2,
      },
      { allowPrivateAddress: true },
    );
    await assertRejects(
      () => loader(first),
      FetchError,
      "Redirect loop detected:",
    );
    assertEquals(requests, 3);
  } finally {
    fetchMock.hardReset();
  }
});

test("getAuthenticatedDocumentLoader() resolves relative alternates without response URLs", async () => {
  const originalFetch = globalThis.fetch;
  const base = "https://example.com/empty-response-url/";
  const urls: string[] = [];
  globalThis.fetch = (input) => {
    const url = input instanceof Request ? input.url : String(input);
    urls.push(url);
    if (url === `${base}start`) {
      return Promise.resolve(Response.redirect(`${base}nested/page`, 302));
    }
    if (url === `${base}nested/page`) {
      return Promise.resolve(
        new Response(
          '<link rel="alternate" type="application/activity+json" href="document">',
          { headers: { "Content-Type": "text/html" } },
        ),
      );
    }
    assertEquals(url, `${base}nested/document`);
    return Promise.resolve(Response.json({ done: true }));
  };
  try {
    const loader = getAuthenticatedDocumentLoader(
      {
        keyId: new URL("https://example.com/key2"),
        privateKey: rsaPrivateKey2,
      },
      { allowPrivateAddress: true },
    );
    assertEquals(await loader(`${base}start`), {
      contextUrl: null,
      document: { done: true },
      documentUrl: `${base}nested/document`,
    });
    assertEquals(urls, [
      `${base}start`,
      `${base}nested/page`,
      `${base}nested/document`,
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("getAuthenticatedDocumentLoader() validates alternate addresses", async () => {
  fetchMock.mockGlobal();
  let privateRequests = 0;
  const url = "https://8.8.8.8/alternate";
  fetchMock.get(
    url,
    new Response("", {
      headers: {
        "Content-Type": "text/plain",
        Link: '<http://127.0.0.1/private>; rel="alternate"; type="application/activity+json"',
      },
    }),
  );
  fetchMock.get("http://127.0.0.1/private", () => {
    privateRequests++;
    return Response.json({ private: true });
  });
  try {
    const loader = getAuthenticatedDocumentLoader({
      keyId: new URL("https://example.com/key2"),
      privateKey: rsaPrivateKey2,
    });
    await assertRejects(() => loader(url), UrlError);
    assertEquals(privateRequests, 0);
  } finally {
    fetchMock.hardReset();
  }
});

test("getAuthenticatedDocumentLoader() rejects cancellation before fetching", async () => {
  fetchMock.mockGlobal();
  let requests = 0;
  const url = "https://example.com/pre-aborted-alternate";
  fetchMock.get(url, () => {
    requests++;
    return Response.json({ done: true });
  });
  try {
    const loader = getAuthenticatedDocumentLoader(
      {
        keyId: new URL("https://example.com/key2"),
        privateKey: rsaPrivateKey2,
      },
      { allowPrivateAddress: true },
    );
    const controller = new AbortController();
    controller.abort();
    await rejects(loader(url, { signal: controller.signal }), {
      name: "AbortError",
    });
    deepStrictEqual(requests, 0);
  } finally {
    fetchMock.hardReset();
  }
});

function assertTimeoutFetchError(error: unknown, url: string): true {
  ok(error instanceof FetchError, String(error));
  deepStrictEqual(error.url.href, url);
  deepStrictEqual(error.response, undefined);
  ok(error.cause instanceof DOMException);
  deepStrictEqual(error.cause.name, "TimeoutError");
  return true;
}

test("getAuthenticatedDocumentLoader() times out", async (t) => {
  const identity = {
    keyId: new URL("https://example.com/key2"),
    privateKey: rsaPrivateKey2,
  };
  const delay = (ms: number) =>
    new Promise<void>((resolve) => setTimeout(resolve, ms));

  await t.step("a request without a response", async () => {
    fetchMock.mockGlobal();
    const url = "https://example.com/hang";
    fetchMock.get(url, () => new Promise<never>(() => {}));
    try {
      const loader = getAuthenticatedDocumentLoader(identity, {
        allowPrivateAddress: true,
        timeout: 100,
      });
      await rejects(loader(url), (e) => assertTimeoutFetchError(e, url));
    } finally {
      fetchMock.hardReset();
    }
  });

  await t.step("double-knocking shares the timeout", async () => {
    fetchMock.mockGlobal();
    const url = "https://example.com/double-knock";
    let requests = 0;
    // Each knock takes 200 ms, so the timeout of 300 ms is reached during
    // the second knock only if both share it.  The margins of about 100 ms
    // on both sides leave room for signing the requests on a busy runner:
    fetchMock.get(url, async () => {
      requests++;
      await delay(200);
      return new Response(null, { status: 401 });
    });
    try {
      const loader = getAuthenticatedDocumentLoader(identity, {
        allowPrivateAddress: true,
        timeout: 300,
      });
      await rejects(loader(url), (e) => assertTimeoutFetchError(e, url));
      deepStrictEqual(requests, 2);
      await delay(250);
      deepStrictEqual(requests, 2);
    } finally {
      fetchMock.hardReset();
    }
  });

  for (const step of ["determineSpec", "rememberSpec"] as const) {
    await t.step(`a slow ${step}()`, async () => {
      fetchMock.mockGlobal();
      const url = `https://example.com/slow-${step}`;
      let requests = 0;
      fetchMock.get(url, () => {
        requests++;
        return Response.json({ parsed: true });
      });
      try {
        const loader = getAuthenticatedDocumentLoader(identity, {
          allowPrivateAddress: true,
          timeout: 50,
          specDeterminer: {
            async determineSpec() {
              if (step === "determineSpec") await delay(150);
              return "rfc9421" as const;
            },
            async rememberSpec() {
              if (step === "rememberSpec") await delay(150);
            },
          },
        });
        await rejects(loader(url), (e) => assertTimeoutFetchError(e, url));
        await delay(200);
        // Nothing goes on after the call timed out:
        deepStrictEqual(requests, step === "determineSpec" ? 0 : 1);
      } finally {
        fetchMock.hardReset();
      }
    });
  }

  await t.step("the caller's signal still aborts", async () => {
    fetchMock.mockGlobal();
    const url = "https://example.com/hang";
    fetchMock.get(url, () => new Promise<never>(() => {}));
    try {
      const loader = getAuthenticatedDocumentLoader(identity, {
        allowPrivateAddress: true,
      });
      const controller = new AbortController();
      const reason = new Error("Canceled by the caller");
      setTimeout(() => controller.abort(reason), 50);
      await rejects(
        loader(url, { signal: controller.signal }),
        (e) => e === reason,
      );
    } finally {
      fetchMock.hardReset();
    }
  });
});

test("getAuthenticatedDocumentLoader() closes each hop before opening the next", async (t) => {
  await t.step("redirect", async () => {
    const start = "https://example.com/lifecycle/start";
    const next = "https://example.com/lifecycle/document";
    const hops = recordHops((request): RecordedResponseInit =>
      request.url === start
        ? { status: 302, headers: { Location: next }, body: "Found" }
        : {
            headers: { "Content-Type": "application/activity+json" },
            body: '{"done":true}',
          },
    );
    const loader = createAuthenticatedDocumentLoader(identity, {}, hops);
    deepStrictEqual(await loader(start), {
      contextUrl: null,
      document: { done: true },
      documentUrl: next,
    });
    deepStrictEqual(hops.events, [
      `open ${start}`,
      `fetch #1 ${start}`,
      "cancel #1",
      `close ${start}`,
      `open ${next}`,
      `fetch #2 ${next}`,
      "consumed #2",
      `close ${next}`,
    ]);
    hops.assertInvariants();
  });

  await t.step("Link header alternate", async () => {
    const start = "https://example.com/lifecycle/page";
    const next = "https://example.com/lifecycle/alternate";
    const hops = recordHops((request): RecordedResponseInit =>
      request.url === start
        ? {
            headers: {
              "Content-Type": "text/plain",
              Link: `<${next}>; rel="alternate"; type="application/activity+json"`,
            },
            body: "not JSON",
          }
        : {
            headers: { "Content-Type": "application/activity+json" },
            body: '{"done":true}',
          },
    );
    const loader = createAuthenticatedDocumentLoader(identity, {}, hops);
    deepStrictEqual((await loader(start)).document, { done: true });
    deepStrictEqual(hops.events, [
      `open ${start}`,
      `fetch #1 ${start}`,
      "cancel #1",
      `close ${start}`,
      `open ${next}`,
      `fetch #2 ${next}`,
      "consumed #2",
      `close ${next}`,
    ]);
    hops.assertInvariants();
  });

  await t.step("one lookup per hop", async () => {
    const start = "https://first.example/start";
    const next = "https://second.example/document";
    const lookups: string[] = [];
    const lookup = (hostname: string) => {
      lookups.push(hostname);
      return Promise.resolve([{ address: "8.8.8.8", family: 4 }]);
    };
    // Bun connects to the IP address with the original Host header, so the
    // stub tells the hops apart by their paths:
    await withFetchStub(
      (request) =>
        new URL(request.url).pathname === "/start"
          ? Response.redirect(next, 302)
          : Response.json({ done: true }),
      async (fetched) => {
        const loader = createAuthenticatedDocumentLoader(
          identity,
          {},
          {
            openHop: (url) => openPublicFetch(url, { lookup }),
          },
        );
        deepStrictEqual((await loader(start)).document, { done: true });
        deepStrictEqual(lookups, ["first.example", "second.example"]);
        deepStrictEqual(fetched.length, 2);
      },
    );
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

// Gets the error messages of the logged failures to cancel response bodies:
function getCancelFailures(records: readonly LogRecord[]): string[] {
  return records.flatMap((r) =>
    r.rawMessage === "Failed to cancel the response body from {url}: {error}"
      ? [(r.properties.error as Error).message]
      : [],
  );
}

const linkAlternate = (next: string): RecordedResponseInit => ({
  headers: {
    "Content-Type": "text/plain",
    Link: `<${next}>; rel="alternate"; type="application/activity+json"`,
  },
  body: "not JSON",
});

const jsonDocument: RecordedResponseInit = {
  headers: { "Content-Type": "application/activity+json" },
  body: '{"done":true}',
};

test("getAuthenticatedDocumentLoader() logs bodies failing to cancel and loads the next hop", async (t) => {
  for (const kind of ["redirect", "Link header alternate"] as const) {
    await t.step(kind, async () => {
      const start = "https://example.com/lifecycle/cancel-failure";
      const next = "https://example.com/lifecycle/cancel-failure-next";
      const hops = recordHops((request): RecordedResponseInit =>
        request.url === start
          ? {
              ...(kind === "redirect"
                ? { status: 302, headers: { Location: next }, body: "Found" }
                : linkAlternate(next)),
              failCancel: true,
            }
          : jsonDocument,
      );
      const loader = createAuthenticatedDocumentLoader(identity, {}, hops);
      let document: unknown;
      const records = await captureLogs(async () => {
        document = (await loader(start)).document;
      });
      deepStrictEqual(document, { done: true });
      deepStrictEqual(hops.events, [
        `open ${start}`,
        `fetch #1 ${start}`,
        "cancel #1",
        `close ${start}`,
        `open ${next}`,
        `fetch #2 ${next}`,
        "consumed #2",
        `close ${next}`,
      ]);
      deepStrictEqual(getCancelFailures(records), ["cancel #1 failed"]);
      hops.assertInvariants();
    });
  }
});

test("getAuthenticatedDocumentLoader() is not blocked by a body cancellation that never settles", async (t) => {
  await t.step("redirect and Link header alternate", async () => {
    const start = "https://example.com/lifecycle/hanging-start";
    const page = "https://example.com/lifecycle/hanging-page";
    const next = "https://example.com/lifecycle/hanging-document";
    const hops = recordHops((request): RecordedResponseInit => ({
      ...(request.url === start
        ? { status: 302, headers: { Location: page }, body: "Found" }
        : request.url === page
          ? linkAlternate(next)
          : jsonDocument),
      hangCancel: true,
    }));
    const loader = createAuthenticatedDocumentLoader(identity, {}, hops);
    deepStrictEqual((await loader(start)).document, { done: true });
    deepStrictEqual(hops.events, [
      `open ${start}`,
      `fetch #1 ${start}`,
      "cancel #1",
      `close ${start}`,
      `open ${page}`,
      `fetch #2 ${page}`,
      "cancel #2",
      `close ${page}`,
      `open ${next}`,
      `fetch #3 ${next}`,
      "consumed #3",
      `close ${next}`,
    ]);
    hops.assertInvariants();
  });

  await t.step("not found", async () => {
    const url = "https://example.com/lifecycle/hanging-missing";
    const hops = recordHops((): RecordedResponseInit => ({
      status: 404,
      body: "Not Found",
      hangCancel: true,
    }));
    const loader = createAuthenticatedDocumentLoader(identity, {}, hops);
    await rejects(loader(url), FetchError);
    deepStrictEqual(hops.events.slice(0, 2), [
      `open ${url}`,
      `fetch #1 ${url}`,
    ]);
    deepStrictEqual(hops.events.at(-1), `close ${url}`);
    hops.assertInvariants();
  });
});

test("getAuthenticatedDocumentLoader() completes with responses cloned by fetch-mock", async () => {
  // fetch-mock returns a clone (a tee branch) of a Response instance, whose
  // cancellation never settles on Node.js:
  fetchMock.mockGlobal();
  try {
    const base = "https://example.com/tee/";
    fetchMock.get(
      `${base}start`,
      () =>
        new Response("Found", {
          status: 302,
          headers: { Location: `${base}page` },
        }),
    );
    fetchMock.get(
      `${base}page`,
      () =>
        new Response("not JSON", {
          headers: {
            "Content-Type": "text/plain",
            Link: `<${base}document>; rel="alternate"; type="application/activity+json"`,
          },
        }),
    );
    fetchMock.get(
      `${base}document`,
      () =>
        new Response('{"done":true}', {
          headers: { "Content-Type": "application/activity+json" },
        }),
    );
    fetchMock.get(
      `${base}missing`,
      () => new Response("Not Found", { status: 404 }),
    );
    const loader = createAuthenticatedDocumentLoader(identity, {}, directDeps);
    deepStrictEqual((await loader(`${base}start`)).document, { done: true });
    await rejects(loader(`${base}missing`), FetchError);
  } finally {
    fetchMock.hardReset();
  }
});

const unsupportedUrls = [
  "ftp://example.com/collection",
  "file:///collection",
  `data:application/ld+json,${encodeURIComponent(
    JSON.stringify({ id: "https://example.com/data" }),
  )}`,
];

function isCredentialUrlError(error: unknown): boolean {
  return (
    error instanceof UrlError &&
    !(error instanceof NonPublicAccessError) &&
    error.reason === "disallowed" &&
    error.message === "URLs with credentials are not allowed"
  );
}

test("getAuthenticatedDocumentLoader() rejects URLs with credentials", async (t) => {
  const identity = {
    keyId: new URL("https://example.com/key2"),
    privateKey: rsaPrivateKey2,
  };
  const start = "https://8.8.8.8/start";
  const target = "https://user:pass@8.8.8.8/document";
  for (const allowPrivateAddress of [false, true]) {
    const loader = getAuthenticatedDocumentLoader(identity, {
      allowPrivateAddress,
    });
    for (const path of ["direct", "redirect", "Link", "HTML"]) {
      await t.step(
        `${path}, allowPrivateAddress=${allowPrivateAddress}`,
        async () => {
          await withFetchStub(
            (request) => {
              if (request.url !== start) return Response.json({});
              if (path === "redirect") return Response.redirect(target, 302);
              if (path === "HTML") {
                return new Response(
                  `<link rel="alternate" type="application/activity+json" href="${target}">`,
                  { headers: { "Content-Type": "text/html" } },
                );
              }
              return new Response("", {
                headers: {
                  "Content-Type": "text/plain",
                  Link: `<${target}>; rel="alternate"; type="application/activity+json"`,
                },
              });
            },
            async (fetched) => {
              await rejects(
                loader(path === "direct" ? target : start),
                isCredentialUrlError,
              );
              deepStrictEqual(
                fetched.map((r) => r.url),
                path === "direct" ? [] : [start],
              );
            },
          );
        },
      );
    }
    for (const url of [
      "https://user@8.8.8.8/document",
      "https://:pass@8.8.8.8/document",
      "https://%75ser:p%40ss@8.8.8.8/document",
      "http://user:pass@8.8.8.8/document",
      // The credentials are checked before the IP literal:
      "https://user:pass@10.0.0.1/document",
    ]) {
      await t.step(
        `${url}, allowPrivateAddress=${allowPrivateAddress}`,
        async () => {
          await withFetchStub(
            () => Response.json({}),
            async (fetched) => {
              await rejects(loader(url), isCredentialUrlError);
              deepStrictEqual(fetched, []);
            },
          );
        },
      );
    }
    for (const url of [
      "https://:@8.8.8.8/document",
      "https://8.8.8.8/@user?q=@pass",
    ]) {
      await t.step(
        `allows ${url}, allowPrivateAddress=${allowPrivateAddress}`,
        async () => {
          await withFetchStub(
            () => Response.json({ done: true }),
            async (fetched) => {
              const document = await loader(url);
              deepStrictEqual(document.document, { done: true });
              deepStrictEqual(
                fetched.map((r) => r.url),
                [new URL(url).href],
              );
            },
          );
        },
      );
    }
  }
  for (const firstSpec of [
    "rfc9421",
    "draft-cavage-http-signatures-12",
  ] as const) {
    await t.step(`redirect after fallback from ${firstSpec}`, async () => {
      const loader = getAuthenticatedDocumentLoader(identity, {
        allowPrivateAddress: true,
        specDeterminer: {
          determineSpec: () => firstSpec,
          rememberSpec: () => {},
        },
      });
      await withFetchStub(
        (request) =>
          request.url !== start
            ? Response.json({})
            : request.headers.has("Signature-Input") ===
                (firstSpec === "rfc9421")
              ? new Response(null, { status: 401 })
              : Response.redirect(target, 302),
        async (fetched) => {
          await rejects(loader(start), isCredentialUrlError);
          deepStrictEqual(
            fetched.map((r) => r.url),
            [start, start],
          );
          deepStrictEqual(
            fetched.map((r) => r.headers.has("Signature-Input")),
            [firstSpec === "rfc9421", firstSpec !== "rfc9421"],
          );
        },
      );
    });
  }
});

function isUnsupportedProtocolError(error: unknown, url: string): boolean {
  return (
    error instanceof UrlError &&
    error.message === `Unsupported protocol: ${new URL(url).protocol}` &&
    error.reason === "disallowed"
  );
}

async function withFetchStub(
  respond: (request: Request) => Response,
  callback: (fetched: Request[]) => Promise<void>,
): Promise<void> {
  const fetched: Request[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const request =
      input instanceof Request && init == null
        ? input
        : new Request(input, init);
    fetched.push(request);
    return Promise.resolve(respond(request));
  }) as typeof globalThis.fetch;
  try {
    await callback(fetched);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

for (const url of unsupportedUrls) {
  const scheme = new URL(url).protocol;
  const loader = getAuthenticatedDocumentLoader(
    {
      keyId: new URL("https://example.com/key2"),
      privateKey: rsaPrivateKey2,
    },
    { allowPrivateAddress: true },
  );

  test(`getAuthenticatedDocumentLoader() rejects ${scheme} URLs with private addresses allowed before fetching`, async () => {
    await withFetchStub(
      () => Response.json({}),
      async (fetched) => {
        await rejects(loader(url), (e) => isUnsupportedProtocolError(e, url));
        deepStrictEqual(fetched, []);
      },
    );
  });

  test(`getAuthenticatedDocumentLoader() rejects redirects to ${scheme} URLs with private addresses allowed`, async () => {
    const start = "https://example.com/redirect-to-unsupported";
    await withFetchStub(
      () => Response.redirect(url, 302),
      async (fetched) => {
        await rejects(loader(start), (e) => isUnsupportedProtocolError(e, url));
        deepStrictEqual(
          fetched.map((r) => r.url),
          [start],
        );
      },
    );
  });

  for (const firstSpec of [
    "rfc9421",
    "draft-cavage-http-signatures-12",
  ] as const) {
    test(`getAuthenticatedDocumentLoader() rejects redirects to ${scheme} URLs after signature fallback from ${firstSpec}`, async () => {
      const start = "https://example.com/fallback-redirect-to-unsupported";
      const fallbackLoader = getAuthenticatedDocumentLoader(
        {
          keyId: new URL("https://example.com/key2"),
          privateKey: rsaPrivateKey2,
        },
        {
          allowPrivateAddress: true,
          specDeterminer: {
            determineSpec: () => firstSpec,
            rememberSpec: () => {},
          },
        },
      );
      await withFetchStub(
        (request) =>
          request.headers.has("Signature-Input") === (firstSpec === "rfc9421")
            ? new Response("Unauthorized", { status: 401 })
            : Response.redirect(url, 302),
        async (fetched) => {
          await rejects(fallbackLoader(start), (e) =>
            isUnsupportedProtocolError(e, url),
          );
          deepStrictEqual(
            fetched.map((r) => r.url),
            [start, start],
          );
          deepStrictEqual(
            fetched.map((r) => r.headers.has("Signature-Input")),
            [firstSpec === "rfc9421", firstSpec !== "rfc9421"],
          );
        },
      );
    });
  }

  for (const html of [false, true]) {
    test(`getAuthenticatedDocumentLoader() rejects ${
      html ? "HTML" : "Link header"
    } alternates to ${scheme} URLs with private addresses allowed`, async () => {
      const start = "https://example.com/alternate-to-unsupported";
      await withFetchStub(
        () =>
          html
            ? new Response(
                `<link rel="alternate" type="application/activity+json" href="${url}">`,
                { headers: { "Content-Type": "text/html" } },
              )
            : new Response("", {
                headers: {
                  "Content-Type": "text/plain",
                  Link: `<${url}>; rel="alternate"; type="application/activity+json"`,
                },
              }),
        async (fetched) => {
          await rejects(loader(start), (e) =>
            isUnsupportedProtocolError(e, url),
          );
          deepStrictEqual(
            fetched.map((r) => r.url),
            [start],
          );
        },
      );
    });
  }
}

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
      deepStrictEqual(opens, closes);
      deepStrictEqual(unsettledAtClose, []);
    },
  };
}

test("authenticated loader closes a hop that opens after its timeout", async () => {
  const url = "https://example.com/late-open";
  let release: () => void = () => {};
  const opened = new Promise<void>((resolve) => (release = resolve));
  let closed: () => void = () => {};
  const closure = new Promise<void>((resolve) => (closed = resolve));
  const hops = recordHops(() => jsonDocument);
  const loader = createAuthenticatedDocumentLoader(
    identity,
    { timeout: 20 },
    {
      async openHop(url) {
        await opened;
        const session = await hops.openHop(url);
        return {
          ...session,
          async close() {
            await session.close();
            closed();
          },
        };
      },
    },
  );
  await rejects(loader(url), (error) => assertTimeoutFetchError(error, url));
  release();
  await closure;
  deepStrictEqual(hops.requests, []);
  deepStrictEqual(hops.events, [`open ${url}`, `close ${url}`]);
  hops.assertInvariants();
});
