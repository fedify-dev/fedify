import { trace } from "@opentelemetry/api";
import { deepStrictEqual, ok, throws } from "node:assert/strict";
import { test } from "node:test";
import type { DocumentLoader } from "../docloader.ts";
import { parseIri, withGatewayHints } from "../url.ts";
import { createScopedContextLoader } from "./jsonld-cache.ts";
import {
  copyPortableProvenance,
  createSnapshotContextLoader,
  dereferencePortableIri,
  getPortableGatewayCandidates,
  getReferrerGateways,
  isInPortableChain,
  isPortableIri,
  type PortableDocumentBinding,
  portableDocumentBinding,
  recordPortableReferrer,
  retargetPortableReferrer,
} from "./portable-dereference.ts";

const hrefs = (urls: URL[]) => urls.map((url) => url.href);

test("retargetPortableReferrer() only reconnects existing provenance", () => {
  const id = parseIri("ap://did:key:z6Mkabc/actor");
  const parent = { id, gateways: [new URL("https://original.example")] };
  const copiedParent = { id, gateways: [new URL("https://copy.example")] };
  const source = {};
  const copy = {};
  let calls = 0;
  retargetPortableReferrer(copy, () => {
    calls++;
    return copiedParent;
  });
  deepStrictEqual(calls, 0);
  ok(!isInPortableChain(copy));
  recordPortableReferrer(parent, source, "https://example.com/property");
  copyPortableProvenance(source, copy);
  retargetPortableReferrer(copy, () => undefined);
  deepStrictEqual(hrefs(getReferrerGateways(copy, id)!), [
    "https://original.example/",
  ]);
  retargetPortableReferrer(copy, (original) => {
    ok(original === parent);
    return copiedParent;
  });
  deepStrictEqual(hrefs(getReferrerGateways(copy, id)!), [
    "https://copy.example/",
  ]);
  deepStrictEqual(hrefs(getReferrerGateways(source, id)!), [
    "https://original.example/",
  ]);
});

test("isPortableIri()", () => {
  ok(isPortableIri(parseIri("ap://did:key:z6Mkabc/actor")));
  ok(isPortableIri(parseIri("ap+ef61://did:key:z6Mkabc/actor")));
  ok(isPortableIri(new URL("ap://did%3Akey%3Az6Mkabc/actor")));
  ok(!isPortableIri(new URL("https://example.com/actor")));
  ok(!isPortableIri(new URL("did:key:z6Mkabc")));
});

test("getPortableGatewayCandidates() uses explicit gateways", () => {
  const url = parseIri(
    "ap://did:key:z6Mkabc/actor?@gateway=https%3A%2F%2Fhint.example",
  );
  deepStrictEqual(
    hrefs(
      getPortableGatewayCandidates(url, [
        "https://b.example",
        new URL("https://a.example/"),
        "https://b.example/",
        "http://c.example:8080",
      ]),
    ),
    ["https://b.example/", "https://a.example/", "http://c.example:8080/"],
  );
  deepStrictEqual(getPortableGatewayCandidates(url, []), []);
  for (const gateway of [
    "https://a.example/path",
    "https://a.example/?",
    "https://a.example/#",
    "https://user:pass@a.example",
    "ftp://a.example",
    "a.example",
  ]) {
    throws(() => getPortableGatewayCandidates(url, [gateway]), TypeError);
  }
});

test("getPortableGatewayCandidates() reads @gateway hints", () => {
  deepStrictEqual(
    hrefs(
      getPortableGatewayCandidates(
        parseIri(
          "ap://did:key:z6Mkabc/actor?page=1" +
            "&@gateway=https%3A%2F%2Fa.example" +
            "&gateways=https%3A%2F%2Flegacy.example" +
            "&@gateway=not%20a%20URL" +
            "&@gateway=https%3A%2F%2Fb.example%2Fpath" +
            "&@gateway=https%3A%2F%2Fquery.example%2F%3F" +
            "&@gateway=https%3A%2F%2Ffragment.example%2F%23" +
            "&%40gateway=https%3A%2F%2Fb.example" +
            "&@gateway=https%3A%2F%2Fa.example%2F",
        ),
      ),
    ),
    ["https://a.example/", "https://b.example/"],
  );
  deepStrictEqual(
    getPortableGatewayCandidates(parseIri("ap://did:key:z6Mkabc/actor")),
    [],
  );
  const hints = Array.from(
    { length: 7 },
    (_, i) => `@gateway=https%3A%2F%2Fg${i}.example`,
  );
  deepStrictEqual(
    hrefs(
      getPortableGatewayCandidates(
        parseIri(`ap://did:key:z6Mkabc/actor?${hints.join("&")}`),
      ),
    ),
    [0, 1, 2, 3, 4].map((i) => `https://g${i}.example/`),
  );
});

test("getPortableGatewayCandidates() reads hints from withGatewayHints()", () => {
  const gateways = Array.from({ length: 7 }, (_, i) => `https://g${i}.example`);
  deepStrictEqual(
    hrefs(
      getPortableGatewayCandidates(
        withGatewayHints("ap://did:key:z6Mkabc/actor?page=1", gateways),
      ),
    ),
    [0, 1, 2, 3, 4].map((i) => `https://g${i}.example/`),
  );
});

test("getReferrerGateways() takes gateways from the owner", () => {
  const actor = {
    id: parseIri("ap://did:key:z6Mkabc/actor"),
    gateways: [
      new URL("https://a.example"),
      new URL("https://a.example/"),
      new URL("https://b.example/path"),
      new URL("https://c.example"),
    ],
  };
  const outbox = { id: parseIri("ap://did:key:z6Mkabc/actor/outbox") };
  recordPortableReferrer(actor, outbox, "outbox");
  const page = parseIri("ap://did:key:z6Mkabc/actor/outbox?cursor=1");

  // From the actor itself, and from an object obtained from it; duplicate and
  // invalid gateways are dropped:
  deepStrictEqual(hrefs(getReferrerGateways(actor, outbox.id) ?? []), [
    "https://a.example/",
    "https://c.example/",
  ]);
  deepStrictEqual(hrefs(getReferrerGateways(outbox, page) ?? []), [
    "https://a.example/",
    "https://c.example/",
  ]);

  // Location hints take precedence:
  deepStrictEqual(
    getReferrerGateways(
      outbox,
      withGatewayHints(page, [new URL("https://hint.example")]),
    ),
    undefined,
  );

  // A reference under another DID does not belong to the actor:
  deepStrictEqual(
    getReferrerGateways(outbox, parseIri("ap://did:key:z6Mkdef/notes/1")),
    undefined,
  );

  // An actor with a compatible identifier works the same way:
  const compatible = {
    id: new URL(
      "https://a.example/.well-known/apgateway/did:key:z6Mkabc/actor",
    ),
    gateways: [new URL("https://a.example")],
  };
  deepStrictEqual(hrefs(getReferrerGateways(compatible, outbox.id) ?? []), [
    "https://a.example/",
  ]);

  // Objects that no portable actor leads to have no gateways to offer:
  deepStrictEqual(getReferrerGateways({}, page), undefined);
  deepStrictEqual(
    getReferrerGateways({ id: actor.id, gateways: [] }, page),
    undefined,
  );
});

test("portable dereferencing parses the document supplied by the verifier", async () => {
  const id = parseIri("ap://did:key:z6Mkabc/objects/1");
  const received = { "@id": id.href, label: "received" };
  const authenticated = { "@id": id.href, label: "authenticated" };
  const refuse: DocumentLoader = (url) =>
    Promise.reject(new Error(`Unexpected document load: ${url}`));
  const result = await dereferencePortableIri(id, {
    documentLoader: refuse,
    contextLoader: refuse,
    tracerProvider: trace.getTracerProvider(),
    response: { contextUrl: null, documentUrl: id.href, document: received },
    verifyPortableObject(document, options) {
      deepStrictEqual(document, received);
      const binding = (
        options as {
          [portableDocumentBinding]?: PortableDocumentBinding;
        }
      )[portableDocumentBinding];
      ok(binding);
      deepStrictEqual(binding.baseUrl.href, id.href);
      binding.document = authenticated;
      return Promise.resolve({ verified: true });
    },
    parse(document) {
      deepStrictEqual(document, authenticated);
      return Promise.resolve({ id });
    },
  });
  deepStrictEqual(result, { id });
});

test("createSnapshotContextLoader() does not nest released snapshots", async () => {
  const calls: string[] = [];
  const base: DocumentLoader = (url) => {
    calls.push(url);
    return Promise.resolve({
      contextUrl: null,
      documentUrl: url,
      document: { "@context": {} },
    });
  };
  let loader = base;
  for (let i = 0; i < 10000; i++) {
    const snapshot = createSnapshotContextLoader(loader);
    snapshot.release();
    loader = snapshot.loader;
  }
  // A deep chain of wrappers would overflow the stack here:
  await loader("https://example.com/context");
  deepStrictEqual(calls, ["https://example.com/context"]);

  // Snapshots still in use are kept, so a nested snapshot sees their cache:
  const outer = createSnapshotContextLoader(base);
  await outer.loader("https://example.com/context");
  const inner = createSnapshotContextLoader(outer.loader);
  await inner.loader("https://example.com/context");
  deepStrictEqual(calls.length, 2);
  inner.release();
  outer.release();
});

test("context loaders unwrap mixed released wrappers", async () => {
  const calls: string[] = [];
  const base: DocumentLoader = (url) => {
    calls.push(url);
    return Promise.resolve({
      contextUrl: null,
      documentUrl: url,
      document: { "@context": {} },
    });
  };
  for (const snapshotFirst of [false, true]) {
    let loader = base;
    for (let i = 0; i < 10000; i++) {
      const wrapper =
        (i % 2 === 0) === snapshotFirst
          ? createSnapshotContextLoader(loader, true)
          : createScopedContextLoader(loader, true);
      wrapper.release();
      loader = wrapper.loader;
    }
    const unwrapped = createScopedContextLoader(loader, false).loader;
    deepStrictEqual(unwrapped, base);
    await unwrapped("https://example.com/context");
  }
  deepStrictEqual(calls, [
    "https://example.com/context",
    "https://example.com/context",
  ]);
});

test("mixed context wrappers preserve active suppression and snapshots", async () => {
  for (const activeSnapshot of [false, true]) {
    const calls: Parameters<DocumentLoader>[1][] = [];
    const base: DocumentLoader = (url, options) => {
      calls.push(options);
      return Promise.resolve({
        contextUrl: null,
        documentUrl: url,
        document: { "@context": {} },
      });
    };
    const active = activeSnapshot
      ? createSnapshotContextLoader(base, true)
      : createScopedContextLoader(base, true);
    let loader = active.loader;
    for (let i = 0; i < 4; i++) {
      const wrapper =
        i % 2 === 0
          ? createScopedContextLoader(loader, true)
          : createSnapshotContextLoader(loader, true);
      wrapper.release();
      loader = wrapper.loader;
    }
    const unwrapped = createScopedContextLoader(loader, false).loader;
    deepStrictEqual(unwrapped, active.loader);
    const options = { signal: new AbortController().signal };
    const first = await unwrapped("https://example.com/context", options);
    ok(first.document != null && typeof first.document === "object");
    Reflect.set(first.document, "changed", true);
    const second = await unwrapped("https://example.com/context", options);
    deepStrictEqual(second.document, { "@context": {} });
    deepStrictEqual(calls.length, activeSnapshot ? 1 : 2);
    for (const call of calls) {
      deepStrictEqual(call, { ...options, suppressError: true });
    }
    active.release();
    deepStrictEqual(createScopedContextLoader(loader, false).loader, base);
    await unwrapped("https://example.com/context", options);
    deepStrictEqual(calls.at(-1), options);
  }
});
