import {
  createTestTracerProvider,
  mockDocumentLoader,
  test,
} from "@fedify/fixture";
import fetchMock from "fetch-mock";
import { deepStrictEqual, equal, ok, rejects } from "node:assert/strict";
import { lookupObject, traverseCollection } from "./lookup.ts";
import { assertInstanceOf } from "./utils.ts";
import { Collection, Note, Object, Person } from "./vocab.ts";

// lookupObject() accepts this option without declaring it, since Fedify's
// Context passes it.  It makes WebFinger lookups use the global fetch()
// (fetch-mock here) without resolving hostnames, so that the tests do not
// depend on the real DNS:
const allowPrivateAddress = { allowPrivateAddress: true };

test("lookupObject()", {
  sanitizeResources: false,
  sanitizeOps: false,
}, async (t) => {
  fetchMock.spyGlobal();

  fetchMock.get(
    "begin:https://example.com/.well-known/webfinger",
    {
      subject: "acct:johndoe@example.com",
      links: [
        {
          rel: "alternate",
          href: "https://example.com/object",
          type: "application/activity+json",
        },
        {
          rel: "self",
          href: "https://example.com/html/person",
          type: "text/html",
        },
        {
          rel: "self",
          href: "https://example.com/person",
          type: "application/activity+json",
        },
      ],
    },
  );

  const options = {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
    ...allowPrivateAddress,
  };

  await t.step("actor", async () => {
    const person = await lookupObject("@johndoe@example.com", options);
    assertInstanceOf(person, Person);
    deepStrictEqual(person.id, new URL("https://example.com/person"));
    equal(person.name, "John Doe");
    const person2 = await lookupObject("johndoe@example.com", options);
    deepStrictEqual(person2, person);
    const person3 = await lookupObject("acct:johndoe@example.com", options);
    deepStrictEqual(person3, person);
  });

  await t.step("object", async () => {
    const object = await lookupObject("https://example.com/object", options);
    assertInstanceOf(object, Object);
    deepStrictEqual(
      object,
      new Object({
        id: new URL("https://example.com/object"),
        name: "Fetched object",
      }),
    );
    const person = await lookupObject(
      "https://example.com/hong-gildong",
      options,
    );
    assertInstanceOf(person, Person);
    deepStrictEqual(
      person,
      new Person({
        id: new URL("https://example.com/hong-gildong"),
        name: "Hong Gildong",
      }),
    );
  });

  // Workers load fixtures through fetch(), so keep the spy fallback between steps.
  fetchMock.removeRoutes({ includeFallback: false });
  fetchMock.get("begin:https://example.com/.well-known/webfinger", {
    subject: "acct:janedoe@example.com",
    links: [
      {
        rel: "self",
        href: "https://example.com/404",
        type: "application/activity+json",
      },
    ],
  });

  await t.step("not found", async () => {
    deepStrictEqual(await lookupObject("janedoe@example.com", options), null);
    deepStrictEqual(
      await lookupObject("https://example.com/404", options),
      null,
    );
  });

  fetchMock.removeRoutes({ includeFallback: false });
  fetchMock.get(
    "begin:https://example.com/.well-known/webfinger",
    () =>
      new Promise((resolve) => {
        setTimeout(() => {
          resolve({
            subject: "acct:johndoe@example.com",
            links: [
              {
                rel: "self",
                href: "https://example.com/person",
                type: "application/activity+json",
              },
            ],
          });
        }, 1000);
      }),
  );

  await t.step("request cancellation", async () => {
    const controller = new AbortController();
    const promise = lookupObject("johndoe@example.com", {
      ...options,
      signal: controller.signal,
    });

    controller.abort();
    deepStrictEqual(await promise, null);
  });

  fetchMock.removeRoutes({ includeFallback: false });
  fetchMock.get(
    "begin:https://example.com/.well-known/webfinger",
    {
      subject: "acct:johndoe@example.com",
      links: [
        {
          rel: "self",
          href: "https://example.com/person",
          type: "application/activity+json",
        },
      ],
    },
  );

  await t.step("successful request with signal", async () => {
    const controller = new AbortController();
    const person = await lookupObject("johndoe@example.com", {
      ...options,
      signal: controller.signal,
    });
    assertInstanceOf(person, Person);
    deepStrictEqual(person.id, new URL("https://example.com/person"));
  });

  fetchMock.removeRoutes({ includeFallback: false });
  fetchMock.get(
    "begin:https://example.com/.well-known/webfinger",
    () =>
      new Promise((resolve) => {
        setTimeout(() => {
          resolve({
            subject: "acct:johndoe@example.com",
            links: [
              {
                rel: "self",
                href: "https://example.com/person",
                type: "application/activity+json",
              },
            ],
          });
        }, 500);
      }),
  );

  await t.step("cancellation with immediate abort", async () => {
    const controller = new AbortController();
    controller.abort();

    const result = await lookupObject("johndoe@example.com", {
      ...options,
      signal: controller.signal,
    });
    deepStrictEqual(result, null);
  });

  fetchMock.removeRoutes({ includeFallback: false });
  fetchMock.get(
    "https://example.com/slow-object",
    () =>
      new Promise((resolve) => {
        setTimeout(() => {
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

  await t.step("direct object fetch cancellation", async () => {
    const controller = new AbortController();
    const promise = lookupObject("https://example.com/slow-object", {
      contextLoader: mockDocumentLoader,
      signal: controller.signal,
    });

    controller.abort();
    deepStrictEqual(await promise, null);
  });

  fetchMock.hardReset();
  fetchMock.removeRoutes();
});

test("traverseCollection()", {
  sanitizeResources: false,
  sanitizeOps: false,
}, async () => {
  const options = {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  };
  const collection = await lookupObject(
    "https://example.com/collection",
    options,
  );
  assertInstanceOf(collection, Collection);
  deepStrictEqual(
    await Array.fromAsync(traverseCollection(collection, options)),
    [
      new Note({ content: "This is a simple note" }),
      new Note({ content: "This is another simple note" }),
      new Note({ content: "This is a third simple note" }),
    ],
  );
  const pagedCollection = await lookupObject(
    "https://example.com/paged-collection",
    options,
  );
  assertInstanceOf(pagedCollection, Collection);
  deepStrictEqual(
    await Array.fromAsync(traverseCollection(pagedCollection, options)),
    [
      new Note({ content: "This is a simple note" }),
      new Note({ content: "This is another simple note" }),
      new Note({ content: "This is a third simple note" }),
    ],
  );
  deepStrictEqual(
    await Array.fromAsync(
      traverseCollection(pagedCollection, {
        ...options,
        interval: { milliseconds: 250 },
      }),
    ),
    [
      new Note({ content: "This is a simple note" }),
      new Note({ content: "This is another simple note" }),
      new Note({ content: "This is a third simple note" }),
    ],
  );
  // The pages of this collection share an ID, so a page resolved before the
  // traversal must not be mistaken for a link back to the first page:
  const prefetchedCollection = await lookupObject(
    "https://example.com/paged-collection",
    options,
  );
  assertInstanceOf(prefetchedCollection, Collection);
  const firstPage = await prefetchedCollection.getFirst(options);
  const secondPage = await firstPage?.getNext(options);
  deepStrictEqual(secondPage?.id, firstPage?.id);
  deepStrictEqual(
    await Array.fromAsync(traverseCollection(prefetchedCollection, options)),
    [
      new Note({ content: "This is a simple note" }),
      new Note({ content: "This is another simple note" }),
      new Note({ content: "This is a third simple note" }),
    ],
  );
  // Inline-paged collection (CollectionPage embedded without id, with next)
  const inlinePagedCollection = await lookupObject(
    "https://example.com/inline-paged-collection",
    options,
  );
  assertInstanceOf(inlinePagedCollection, Collection);
  deepStrictEqual(
    await Array.fromAsync(
      traverseCollection(inlinePagedCollection, options),
    ),
    [
      new Note({ content: "Inline first note" }),
      new Note({ content: "Inline second note" }),
    ],
  );
});

test("traverseCollection() with cyclic pages", async (t) => {
  interface Page {
    id?: string;
    items: string[];
    next?: string | Page;
  }

  const base = "https://example.test/";

  function toJsonLd(page: Page): Record<string, unknown> {
    return {
      type: "CollectionPage",
      ...(page.id == null ? {} : { id: base + page.id }),
      items: page.items.map((content) => ({ type: "Note", content })),
      ...(page.next == null ? {} : {
        next: typeof page.next === "string"
          ? base + page.next
          : toJsonLd(page.next),
      }),
    };
  }

  function createCollection(pages: Record<string, Page>) {
    const collection = new Collection({ first: new URL("a", base) });
    const loads: string[] = [];
    async function traverse(
      interval?: Temporal.DurationLike,
    ): Promise<unknown[]> {
      const contents: unknown[] = [];
      const items = traverseCollection(collection, {
        // deno-lint-ignore require-await
        async documentLoader(url: string) {
          // Without this limit, a regression would make the test hang:
          if (loads.length >= 10) throw new Error("Too many page loads");
          const name = url.slice(base.length);
          loads.push(name);
          return {
            contextUrl: null,
            documentUrl: url,
            document: {
              "@context": "https://www.w3.org/ns/activitystreams",
              ...toJsonLd(pages[name]),
            },
          };
        },
        contextLoader: mockDocumentLoader,
        interval,
      });
      for await (const item of items) {
        assertInstanceOf(item, Note);
        contents.push(item.content);
      }
      return contents;
    }
    return { loads, traverse };
  }

  await t.step("empty page linking to itself", async () => {
    const { loads, traverse } = createCollection({
      a: { id: "a", items: [], next: "a" },
    });
    deepStrictEqual(await traverse(), []);
    deepStrictEqual(loads, ["a"]);
  });

  await t.step("cycle back to the first page", async () => {
    const { loads, traverse } = createCollection({
      a: { id: "a", items: ["1"], next: "b" },
      b: { id: "b", items: ["2"], next: "a" },
    });
    deepStrictEqual(await traverse(), ["1", "2"]);
    deepStrictEqual(loads, ["a", "b"]);
  });

  await t.step("cycle back to a later page", async () => {
    const { loads, traverse } = createCollection({
      a: { id: "a", items: ["1"], next: "b" },
      b: { id: "b", items: ["2"], next: "c" },
      c: { id: "c", items: ["3"], next: "b" },
    });
    deepStrictEqual(await traverse(), ["1", "2", "3"]);
    deepStrictEqual(loads, ["a", "b", "c"]);
  });

  await t.step("next link to the canonical ID of the page", async () => {
    const { loads, traverse } = createCollection({
      a: { id: "canonical", items: ["1"], next: "canonical" },
      canonical: { id: "canonical", items: ["1"], next: "canonical" },
    });
    deepStrictEqual(await traverse(), ["1"]);
    deepStrictEqual(loads, ["a"]);
  });

  await t.step("pages without IDs, traversed twice", async () => {
    const { loads, traverse } = createCollection({
      a: { items: ["1"], next: "b" },
      b: { items: ["2"], next: "a" },
    });
    deepStrictEqual(await traverse(), ["1", "2"]);
    deepStrictEqual(await traverse(), ["1", "2"]);
    deepStrictEqual(loads, ["a", "b"]);
  });

  await t.step("cycle through an embedded page without ID", async () => {
    const { loads, traverse } = createCollection({
      a: { id: "a", items: ["1"], next: { items: ["2"], next: "a" } },
    });
    deepStrictEqual(await traverse(), ["1", "2"]);
    deepStrictEqual(loads, ["a"]);
  });

  await t.step("embedded page sharing an ID with its parent", async () => {
    const { loads, traverse } = createCollection({
      a: {
        id: "a",
        items: ["1"],
        next: { id: "a", items: ["2"], next: "b" },
      },
      b: { id: "b", items: ["3"], next: "a" },
    });
    deepStrictEqual(await traverse(), ["1", "2", "3"]);
    deepStrictEqual(await traverse(), ["1", "2", "3"]);
    deepStrictEqual(loads, ["a", "b"]);
  });

  await t.step("empty page linking to a new page", async () => {
    const { loads, traverse } = createCollection({
      a: { id: "a", items: [], next: "b" },
      b: { id: "b", items: ["1"] },
    });
    deepStrictEqual(await traverse(), ["1"]);
    deepStrictEqual(loads, ["a", "b"]);
  });

  // A returned page's ID alone does not stop the traversal, because distinct
  // pages can share an ID (see the paged-collection fixture).  An alias of
  // a visited page is therefore yielded once more before the cycle is found:
  await t.step("alias of a visited page", async () => {
    const { loads, traverse } = createCollection({
      a: { id: "a", items: ["1"], next: "alias" },
      alias: { id: "a", items: ["1"], next: "alias" },
    });
    deepStrictEqual(await traverse(), ["1", "1"]);
    deepStrictEqual(loads, ["a", "alias"]);
  });

  await t.step("no delay once a cycle is found", async () => {
    const { traverse } = createCollection({
      a: { id: "a", items: ["1"], next: "a" },
    });
    const started = performance.now();
    deepStrictEqual(await traverse({ seconds: 2 }), ["1"]);
    ok(performance.now() - started < 1000);
  });
});

test("FEP-fe34: lookupObject() cross-origin security", {
  sanitizeResources: false,
  sanitizeOps: false,
}, async (t) => {
  await t.step(
    "crossOrigin: ignore (default) - returns null for cross-origin objects",
    async () => {
      // Create a mock document loader that returns an object with different origin
      // deno-lint-ignore require-await
      const crossOriginDocumentLoader = async (url: string) => {
        if (url === "https://example.com/note") {
          return {
            documentUrl: url,
            contextUrl: null,
            document: {
              "@context": "https://www.w3.org/ns/activitystreams",
              type: "Note",
              id: "https://malicious.com/fake-note", // Different origin!
              content: "This is a spoofed note from a different origin",
            },
          };
        }
        throw new Error(`Unexpected URL: ${url}`);
      };

      const result = await lookupObject("https://example.com/note", {
        documentLoader: crossOriginDocumentLoader,
        contextLoader: mockDocumentLoader,
      });

      // Should return null and log a warning (default behavior)
      deepStrictEqual(result, null);
    },
  );

  await t.step(
    "crossOrigin: throw - throws error for cross-origin objects",
    async () => {
      // deno-lint-ignore require-await
      const crossOriginDocumentLoader = async (url: string) => {
        if (url === "https://example.com/note") {
          return {
            documentUrl: url,
            contextUrl: null,
            document: {
              "@context": "https://www.w3.org/ns/activitystreams",
              type: "Note",
              id: "https://malicious.com/fake-note", // Different origin!
              content: "This is a spoofed note from a different origin",
            },
          };
        }
        throw new Error(`Unexpected URL: ${url}`);
      };

      await rejects(
        () =>
          lookupObject("https://example.com/note", {
            documentLoader: crossOriginDocumentLoader,
            contextLoader: mockDocumentLoader,
            crossOrigin: "throw",
          }),
        Error,
        "The object's @id (https://malicious.com/fake-note) has a different origin than the document URL (https://example.com/note)",
      );
    },
  );

  await t.step("crossOrigin: trust - allows cross-origin objects", async () => {
    // deno-lint-ignore require-await
    const crossOriginDocumentLoader = async (url: string) => {
      if (url === "https://example.com/note") {
        return {
          documentUrl: url,
          contextUrl: null,
          document: {
            "@context": "https://www.w3.org/ns/activitystreams",
            type: "Note",
            id: "https://malicious.com/fake-note", // Different origin!
            content: "This is a spoofed note from a different origin",
          },
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const result = await lookupObject("https://example.com/note", {
      documentLoader: crossOriginDocumentLoader,
      contextLoader: mockDocumentLoader,
      crossOrigin: "trust",
    });

    assertInstanceOf(result, Note);
    deepStrictEqual(result.id, new URL("https://malicious.com/fake-note"));
    deepStrictEqual(
      result.content,
      "This is a spoofed note from a different origin",
    );
  });

  await t.step("same-origin objects are always trusted", async () => {
    // deno-lint-ignore require-await
    const sameOriginDocumentLoader = async (url: string) => {
      if (url === "https://example.com/note") {
        return {
          documentUrl: url,
          contextUrl: null,
          document: {
            "@context": "https://www.w3.org/ns/activitystreams",
            type: "Note",
            id: "https://example.com/note", // Same origin
            content: "This is a legitimate note from the same origin",
          },
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const result = await lookupObject("https://example.com/note", {
      documentLoader: sameOriginDocumentLoader,
      contextLoader: mockDocumentLoader,
    });

    assertInstanceOf(result, Note);
    deepStrictEqual(result.id, new URL("https://example.com/note"));
    deepStrictEqual(
      result.content,
      "This is a legitimate note from the same origin",
    );
  });

  await t.step("objects without @id are trusted", async () => {
    // deno-lint-ignore require-await
    const noIdDocumentLoader = async (url: string) => {
      if (url === "https://example.com/note") {
        return {
          documentUrl: url,
          contextUrl: null,
          document: {
            "@context": "https://www.w3.org/ns/activitystreams",
            type: "Note",
            // No @id field
            content: "This is a note without an ID",
          },
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const result = await lookupObject("https://example.com/note", {
      documentLoader: noIdDocumentLoader,
      contextLoader: mockDocumentLoader,
    });

    assertInstanceOf(result, Note);
    deepStrictEqual(result.id, null);
    deepStrictEqual(result.content, "This is a note without an ID");
  });

  await t.step("WebFinger lookup with cross-origin actor URL", async () => {
    fetchMock.spyGlobal();

    // Mock WebFinger response
    fetchMock.get("begin:https://example.com/.well-known/webfinger", {
      subject: "acct:user@example.com",
      links: [
        {
          rel: "self",
          href: "https://different-origin.com/actor", // Cross-origin actor URL
          type: "application/activity+json",
        },
      ],
    });

    // Mock document loader for the cross-origin actor
    // deno-lint-ignore require-await
    const webfingerDocumentLoader = async (url: string) => {
      if (url === "https://different-origin.com/actor") {
        return {
          documentUrl: url,
          contextUrl: null,
          document: {
            "@context": "https://www.w3.org/ns/activitystreams",
            type: "Person",
            id: "https://malicious.com/fake-actor", // Different origin than document URL!
            name: "Fake Actor",
          },
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    // Default behavior should return null
    const result1 = await lookupObject("@user@example.com", {
      ...allowPrivateAddress,
      documentLoader: webfingerDocumentLoader,
      contextLoader: mockDocumentLoader,
    });
    deepStrictEqual(result1, null);

    // With crossOrigin: throw, should throw error
    await rejects(
      () =>
        lookupObject("@user@example.com", {
          ...allowPrivateAddress,
          documentLoader: webfingerDocumentLoader,
          contextLoader: mockDocumentLoader,
          crossOrigin: "throw",
        }),
      Error,
      "The object's @id (https://malicious.com/fake-actor) has a different origin than the document URL (https://different-origin.com/actor)",
    );

    // With crossOrigin: trust, should return the object
    const result2 = await lookupObject("@user@example.com", {
      ...allowPrivateAddress,
      documentLoader: webfingerDocumentLoader,
      contextLoader: mockDocumentLoader,
      crossOrigin: "trust",
    });
    assertInstanceOf(result2, Person);
    deepStrictEqual(result2.id, new URL("https://malicious.com/fake-actor"));

    fetchMock.removeRoutes();
    fetchMock.hardReset();
  });

  await t.step("subdomain same-origin check", async () => {
    // Test that different subdomains are considered different origins
    // deno-lint-ignore require-await
    const subdomainDocumentLoader = async (url: string) => {
      if (url === "https://api.example.com/note") {
        return {
          documentUrl: url,
          contextUrl: null,
          document: {
            "@context": "https://www.w3.org/ns/activitystreams",
            type: "Note",
            id: "https://www.example.com/note", // Different subdomain = different origin
            content: "Cross-subdomain note",
          },
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const result = await lookupObject("https://api.example.com/note", {
      documentLoader: subdomainDocumentLoader,
      contextLoader: mockDocumentLoader,
    });

    deepStrictEqual(result, null); // Should be blocked
  });

  await t.step("different port same-origin check", async () => {
    // Test that different ports are considered different origins
    // deno-lint-ignore require-await
    const differentPortDocumentLoader = async (url: string) => {
      if (url === "https://example.com:8080/note") {
        return {
          documentUrl: url,
          contextUrl: null,
          document: {
            "@context": "https://www.w3.org/ns/activitystreams",
            type: "Note",
            id: "https://example.com:9090/note", // Different port = different origin
            content: "Cross-port note",
          },
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const result = await lookupObject("https://example.com:8080/note", {
      documentLoader: differentPortDocumentLoader,
      contextLoader: mockDocumentLoader,
    });

    deepStrictEqual(result, null); // Should be blocked
  });

  await t.step("protocol difference same-origin check", async () => {
    // Test that different protocols are considered different origins
    // deno-lint-ignore require-await
    const differentProtocolDocumentLoader = async (url: string) => {
      if (url === "https://example.com/note") {
        return {
          documentUrl: url,
          contextUrl: null,
          document: {
            "@context": "https://www.w3.org/ns/activitystreams",
            type: "Note",
            id: "http://example.com/note", // Different protocol = different origin
            content: "Cross-protocol note",
          },
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const result = await lookupObject("https://example.com/note", {
      documentLoader: differentProtocolDocumentLoader,
      contextLoader: mockDocumentLoader,
    });

    deepStrictEqual(result, null); // Should be blocked
  });

  await t.step("error handling with crossOrigin throw option", async () => {
    // Test that other errors (not cross-origin) are still thrown normally
    // deno-lint-ignore require-await
    const errorDocumentLoader = async (_url: string) => {
      throw new Error("Network error");
    };

    // The WebFinger fallback must not reach the network:
    fetchMock.spyGlobal();
    fetchMock.get("begin:https://example.com/.well-known/webfinger", 404);

    // Network errors should not be confused with cross-origin errors
    let result;
    try {
      result = await lookupObject("https://example.com/note", {
        ...allowPrivateAddress,
        documentLoader: errorDocumentLoader,
        contextLoader: mockDocumentLoader,
        crossOrigin: "throw",
      });
    } finally {
      fetchMock.hardReset();
    }

    // Should return null because the document loader failed,
    // not because of cross-origin policy
    deepStrictEqual(result, null);
  });

  await t.step("malformed JSON handling with cross-origin policy", async () => {
    // deno-lint-ignore require-await
    const malformedJsonDocumentLoader = async (url: string) => {
      if (url === "https://example.com/note") {
        return {
          documentUrl: url,
          contextUrl: null,
          document: "invalid json", // Malformed document
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    // Should return null for malformed JSON regardless of crossOrigin setting
    deepStrictEqual(
      await lookupObject("https://example.com/note", {
        documentLoader: malformedJsonDocumentLoader,
        contextLoader: mockDocumentLoader,
        crossOrigin: "ignore",
      }),
      null,
    );

    deepStrictEqual(
      await lookupObject("https://example.com/note", {
        documentLoader: malformedJsonDocumentLoader,
        contextLoader: mockDocumentLoader,
        crossOrigin: "throw",
      }),
      null,
    );

    deepStrictEqual(
      await lookupObject("https://example.com/note", {
        documentLoader: malformedJsonDocumentLoader,
        contextLoader: mockDocumentLoader,
        crossOrigin: "trust",
      }),
      null,
    );
  });
});

test("lookupObject() records OpenTelemetry span events", async () => {
  const [tracerProvider, exporter] = createTestTracerProvider();

  const object = await lookupObject("https://example.com/object", {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
    tracerProvider,
  });

  assertInstanceOf(object, Object);

  // Check that the span was recorded
  const spans = exporter.getSpans("activitypub.lookup_object");
  deepStrictEqual(spans.length, 1);
  const span = spans[0];

  // Check span attributes
  deepStrictEqual(
    span.attributes["activitypub.object.id"],
    "https://example.com/object",
  );

  // Check that the object.fetched event was recorded
  const events = exporter.getEvents(
    "activitypub.lookup_object",
    "activitypub.object.fetched",
  );
  deepStrictEqual(events.length, 1);
  const event = events[0];

  // Verify event attributes
  ok(event.attributes != null);
  ok(typeof event.attributes["activitypub.object.type"] === "string");
  ok(typeof event.attributes["activitypub.object.json"] === "string");

  // Verify the JSON contains the object
  const recordedObject = JSON.parse(
    event.attributes["activitypub.object.json"] as string,
  );
  deepStrictEqual(recordedObject.id, "https://example.com/object");
});

// cSpell: ignore gildong
