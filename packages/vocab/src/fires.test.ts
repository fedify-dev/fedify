import { mockDocumentLoader, test } from "@fedify/fixture";
import { type DocumentLoader, getDocumentLoader } from "@fedify/vocab-runtime";
import jsonld from "@fedify/vocab-runtime/jsonld";
import { deepStrictEqual, ok, rejects, throws } from "node:assert/strict";
import preloadedContexts from "../../vocab-runtime/src/contexts.ts";
import {
  Advisory,
  Application,
  Collection,
  CollectionPage,
  Dataset,
  Endpoints,
  FeaturedCollection,
  getRawPropertyValues,
  Group,
  Object as ActivityObject,
  OrderedCollection,
  OrderedCollectionPage,
  Organization,
  Person,
  Recommendation,
  Retraction,
  Service,
  Tombstone,
  withRawProperty,
} from "./mod.ts";

const { Temporal: TemporalPolyfill } = await import("temporal-polyfill");
// Source-based Workers tests do not receive tsdown's Temporal banner.
const TemporalForTest = (globalThis.Temporal ??= TemporalPolyfill);

const AS = "https://www.w3.org/ns/activitystreams";
const FIRES = "https://fires.fedimod.org/context/fires.jsonld";
const NS = `${FIRES}#`;
const CONTEXT = [AS, FIRES];
const datasetId = "https://fires.example/datasets/1";
const snapshotId = `${datasetId}/snapshot`;
const changesId = `${datasetId}/changes`;
const pageId = `${changesId}?since=0`;
const labelId = "https://fires.example/labels/spam";
const published = "2026-12-30T00:00:00Z";

const noFetch: DocumentLoader = (url) => {
  throw new Error(`Unexpected fetch: ${url}`);
};
const options = { documentLoader: noFetch, contextLoader: getDocumentLoader() };

function record(value: unknown): Record<string, unknown> {
  ok(value != null && typeof value === "object" && !Array.isArray(value));
  return value as Record<string, unknown>;
}

function contexts(value: unknown): unknown[] {
  const context = record(value)["@context"];
  return Array.isArray(context) ? context : [context];
}

async function expand(value: unknown): Promise<Record<string, unknown>> {
  return record(
    (await jsonld.expand(value, { documentLoader: getDocumentLoader() }))[0],
  );
}

async function items(
  collection: Collection,
  itemOptions: { dereference?: boolean } = {},
): Promise<ActivityObject[]> {
  const result: ActivityObject[] = [];
  for await (const item of collection.getItems({
    ...options,
    ...itemOptions,
  })) {
    ok(item instanceof ActivityObject);
    result.push(item);
  }
  return result;
}

const hrefs = (values: readonly (string | URL)[]) =>
  values.map((v) => (v instanceof URL ? { url: v.href } : v));

const datasetDocument = {
  "@context": CONTEXT,
  id: datasetId,
  type: "Dataset",
  name: "Example dataset",
  summary: "Made-up records",
  url: "https://fires.example/example-dataset",
  published,
  updated: published,
  endpoints: { snapshot: snapshotId, changes: changesId },
};

const changeDocuments = [
  {
    id: `${changesId}/1`,
    type: "Advisory",
    published,
    entityKind: "domain",
    entityKey: "suspicious.example",
    labels: [labelId],
  },
  {
    id: `${changesId}/2`,
    type: "Recommendation",
    published,
    entityKind: "domain",
    entityKey: "spam.example",
    labels: [labelId, "https://fires.example/labels/scam"],
    recommendedPolicy: "filter",
    recommendedFilters: ["reject-media", "auto-cw"],
  },
  {
    id: `${changesId}/3`,
    type: "Retraction",
    published,
    entityKind: "actor",
    entityKey: "https://social.example/actor",
    comment: "Reported by mistake",
  },
  {
    id: `${changesId}/4`,
    type: "Recommendation",
    published,
    entityKind: "domain",
    entityKey: "bad.example",
    labels: [],
    recommendedPolicy: "reject",
    recommendedFilters: [],
  },
];

const pageDocument = {
  "@context": CONTEXT,
  id: pageId,
  type: "OrderedCollectionPage",
  dataset: datasetId,
  totalItems: 6,
  partOf: changesId,
  next: `${changesId}?since=4`,
  orderedItems: changeDocuments,
};

function checkChanges(changes: readonly ActivityObject[]): void {
  deepStrictEqual(
    changes.map((c) => c.id?.href),
    changeDocuments.map((c) => c.id),
  );
  const [advisory, filter, retraction, reject] = changes;
  ok(advisory instanceof Advisory);
  deepStrictEqual(advisory.entityKind, "domain");
  deepStrictEqual(advisory.entityKey, "suspicious.example");
  deepStrictEqual(advisory.labels, [new URL(labelId)]);
  deepStrictEqual(advisory.published?.toString(), published);
  ok(filter instanceof Recommendation);
  ok(!((filter as ActivityObject) instanceof Advisory));
  deepStrictEqual(filter.entityKind, "domain");
  deepStrictEqual(filter.entityKey, "spam.example");
  deepStrictEqual(filter.labels, [
    new URL(labelId),
    new URL("https://fires.example/labels/scam"),
  ]);
  deepStrictEqual(filter.recommendedPolicy, "filter");
  deepStrictEqual(filter.recommendedFilters, ["reject-media", "auto-cw"]);
  ok(retraction instanceof Retraction);
  deepStrictEqual(retraction.entityKind, "actor");
  deepStrictEqual(retraction.entityKey, "https://social.example/actor");
  deepStrictEqual(retraction.comment, "Reported by mistake");
  ok(reject instanceof Recommendation);
  deepStrictEqual(reject.labels, []);
  deepStrictEqual(reject.recommendedPolicy, "reject");
  deepStrictEqual(reject.recommendedFilters, []);
}

function changes(): ActivityObject[] {
  const common = {
    published: TemporalForTest.Instant.from(published),
    entityKind: "domain",
  };
  return [
    new Advisory({
      ...common,
      id: new URL(`${changesId}/1`),
      entityKey: "suspicious.example",
      labels: [new URL(labelId)],
    }),
    new Recommendation({
      ...common,
      id: new URL(`${changesId}/2`),
      entityKey: "spam.example",
      labels: [new URL(labelId), new URL("https://fires.example/labels/scam")],
      recommendedPolicy: "filter",
      recommendedFilters: ["reject-media", "auto-cw"],
    }),
    new Retraction({
      ...common,
      id: new URL(`${changesId}/3`),
      entityKind: "actor",
      entityKey: "https://social.example/actor",
      comment: "Reported by mistake",
    }),
    new Recommendation({
      ...common,
      id: new URL(`${changesId}/4`),
      entityKey: "bad.example",
      recommendedPolicy: "reject",
    }),
  ];
}

test("FIRES documents are read as typed objects", async () => {
  const dataset = await ActivityObject.fromJsonLd(datasetDocument, options);
  ok(dataset instanceof Dataset);
  deepStrictEqual(dataset.id, new URL(datasetId));
  deepStrictEqual(dataset.name, "Example dataset");
  deepStrictEqual(dataset.summary, "Made-up records");
  deepStrictEqual(dataset.updated?.toString(), published);
  ok(dataset.endpoints instanceof Endpoints);
  deepStrictEqual(dataset.endpoints.snapshot, new URL(snapshotId));
  deepStrictEqual(dataset.endpoints.changes, new URL(changesId));
  const bare = await Dataset.fromJsonLd(
    { "@context": CONTEXT, type: "Dataset" },
    options,
  );
  deepStrictEqual(bare.endpoints, null);

  const page = await ActivityObject.fromJsonLd(pageDocument, options);
  ok(page instanceof OrderedCollectionPage);
  deepStrictEqual(page.datasetId, new URL(datasetId));
  deepStrictEqual(page.changes, null);
  deepStrictEqual(page.nextId, new URL(`${changesId}?since=4`));
  checkChanges(await items(page));

  // The root of the change history has a total but no items of its own.
  const root = await ActivityObject.fromJsonLd(
    {
      "@context": CONTEXT,
      id: changesId,
      type: "OrderedCollection",
      dataset: datasetId,
      totalItems: 6,
      first: pageId,
      last: `${changesId}?since=4`,
      partOf: null,
      orderedItems: [],
    },
    options,
  );
  ok(root instanceof OrderedCollection);
  deepStrictEqual(root.totalItems, 6);
  deepStrictEqual(root.firstId, new URL(pageId));
  deepStrictEqual(root.datasetId, new URL(datasetId));
  deepStrictEqual(await items(root), []);

  // Servers type snapshots as `Collection` while using `orderedItems`.
  for (const type of ["Collection", "OrderedCollection"]) {
    const snapshot = await ActivityObject.fromJsonLd(
      {
        "@context": CONTEXT,
        id: snapshotId,
        type,
        dataset: datasetId,
        changes: `${changesId}?since=4`,
        totalItems: 4,
        orderedItems: changeDocuments,
      },
      options,
    );
    ok(snapshot instanceof Collection);
    deepStrictEqual(snapshot.datasetId, new URL(datasetId));
    deepStrictEqual(snapshot.changes, new URL(`${changesId}?since=4`));
    checkChanges(await items(snapshot));
  }
});

test("FIRES objects round-trip without a cached document", async () => {
  const dataset = new Dataset({
    id: new URL(datasetId),
    name: "Example dataset",
    endpoints: new Endpoints({
      snapshot: new URL(snapshotId),
      changes: new URL(changesId),
    }),
  });
  const page = new OrderedCollectionPage({
    id: new URL(pageId),
    partOf: new URL(changesId),
    dataset: new URL(datasetId),
    totalItems: 6,
    items: changes(),
  });
  const snapshot = new OrderedCollection({
    id: new URL(snapshotId),
    dataset: new URL(datasetId),
    changes: new URL(`${changesId}?since=4`),
    totalItems: 4,
    items: changes(),
  });
  for (const format of [undefined, "compact", "expand"] as const) {
    const datasetJson = await dataset.toJsonLd({ ...options, format });
    const pageJson = await page.toJsonLd({ ...options, format });
    const snapshotJson = await snapshot.toJsonLd({ ...options, format });
    if (format !== "expand") {
      for (const json of [datasetJson, pageJson, snapshotJson]) {
        deepStrictEqual(contexts(json).at(-1), FIRES);
      }
      const { "@context": _, ...compactDataset } = record(datasetJson);
      deepStrictEqual(compactDataset, {
        id: datasetId,
        type: "Dataset",
        name: "Example dataset",
        endpoints: { snapshot: snapshotId, changes: changesId },
      });
      for (const json of [pageJson, snapshotJson]) {
        const { dataset, orderedItems } = record(json);
        deepStrictEqual(dataset, datasetId);
        // Bare terms, and arrays even for single values.  Empty properties
        // are left out.
        const {
          labels: _,
          recommendedFilters: __,
          ...last
        } = changeDocuments[3];
        deepStrictEqual(orderedItems, [...changeDocuments.slice(0, 3), last]);
      }
      deepStrictEqual(record(snapshotJson).changes, `${changesId}?since=4`);
    }
    const parsedDataset = await ActivityObject.fromJsonLd(datasetJson, options);
    ok(parsedDataset instanceof Dataset);
    deepStrictEqual(parsedDataset.name, "Example dataset");
    deepStrictEqual(parsedDataset.endpoints?.snapshot, new URL(snapshotId));
    deepStrictEqual(parsedDataset.endpoints?.changes, new URL(changesId));
    const parsedPage = await ActivityObject.fromJsonLd(pageJson, options);
    ok(parsedPage instanceof OrderedCollectionPage);
    deepStrictEqual(parsedPage.datasetId, new URL(datasetId));
    checkChanges(await items(parsedPage));
    const parsedSnapshot = await ActivityObject.fromJsonLd(
      snapshotJson,
      options,
    );
    ok(parsedSnapshot instanceof OrderedCollection);
    deepStrictEqual(parsedSnapshot.changes, new URL(`${changesId}?since=4`));
    checkChanges(await items(parsedSnapshot));
  }
});

test("FIRES documents need no contexts beyond the preloaded ones", async () => {
  const loaded = new Set<string>();
  const loader = getDocumentLoader();
  const contextLoader: DocumentLoader = (url, loaderOptions) => {
    loaded.add(url);
    return loader(url, loaderOptions);
  };
  for (const document of [datasetDocument, pageDocument]) {
    const object = await ActivityObject.fromJsonLd(document, {
      documentLoader: noFetch,
      contextLoader,
    });
    for (const format of [undefined, "compact", "expand"] as const) {
      await object.clone().toJsonLd({ format, contextLoader });
    }
  }
  ok(loaded.has(FIRES));
  deepStrictEqual(
    [...loaded].filter((url) => !(url in preloadedContexts)),
    [],
  );
  // The copy for tests must not drift from the one that is shipped.
  deepStrictEqual(
    (await mockDocumentLoader(FIRES)).document,
    (await loader(FIRES)).document,
  );
});

test("FIRES recommendedFilters keeps strings and IRI references apart", async () => {
  const url = "https://fires.example/filters/reject-media";
  const mixed = {
    "@context": CONTEXT,
    id: `${changesId}/1`,
    type: "Recommendation",
    recommendedFilters: ["reject-media", { id: url }, url],
  };
  const expected = ["reject-media", { url }, url];
  const parsed = await Recommendation.fromJsonLd(mixed, options);
  deepStrictEqual(hrefs(parsed.recommendedFilters), expected);
  for (const format of [undefined, "compact", "expand"] as const) {
    // clone() drops the cached document.
    const json = await parsed.clone().toJsonLd({ ...options, format });
    if (format !== "expand") {
      deepStrictEqual(
        record(json).recommendedFilters,
        mixed.recommendedFilters,
      );
    }
    deepStrictEqual(
      hrefs(
        (await Recommendation.fromJsonLd(json, options)).recommendedFilters,
      ),
      expected,
    );
  }

  const skipped = await Recommendation.fromJsonLd(
    {
      "@context": CONTEXT,
      type: "Recommendation",
      recommendedFilters: [
        42,
        { "@value": "tagged", "@language": "en" },
        { type: "Dataset", name: "No id" },
        "auto-cw",
      ],
    },
    options,
  );
  deepStrictEqual(skipped.recommendedFilters, ["auto-cw"]);

  for (const invalid of [42, null, {}]) {
    throws(
      () => new Recommendation({ recommendedFilters: [invalid as never] }),
      TypeError,
    );
  }
});

test("FIRES string filters are published as they were received", async () => {
  // Only IRI references are normalized to the canonical portable form:
  const literal = "ap://did:key:z6Mkabc/filters/1";
  const json = await (
    await Recommendation.fromJsonLd(
      {
        "@context": CONTEXT,
        type: "Recommendation",
        recommendedFilters: [literal, { id: literal }],
      },
      options,
    )
  ).toJsonLd(options);
  deepStrictEqual(record(json).recommendedFilters, [
    literal,
    { id: "ap+ef61://did:key:z6Mkabc/filters/1" },
  ]);
});

// These pin down how `xsd:anyURI` currently behaves so that a change does not
// go unnoticed.  They are not guarantees, and may change along with the format
// of filter identifiers: https://github.com/fedimod/fires/issues/291
test("FIRES recommendedFilters resolves or rejects non-absolute IRI references", async () => {
  const filter = (reference: string, id?: string) => ({
    ...(id == null ? {} : { "@id": id }),
    "@type": [`${NS}Recommendation`],
    [`${NS}recommendedFilters`]: [{ "@id": reference }],
  });
  const id = `${changesId}/1`;
  for (const [reference, resolved] of [
    ["reject-media", `${changesId}/reject-media`],
    ["_:b0", `${changesId}/_:b0`],
  ]) {
    const withId = await Recommendation.fromJsonLd(
      filter(reference, id),
      options,
    );
    deepStrictEqual(withId.recommendedFilters, [new URL(resolved)]);
    const withBaseUrl = await Recommendation.fromJsonLd(filter(reference), {
      ...options,
      baseUrl: new URL(id),
    });
    deepStrictEqual(withBaseUrl.recommendedFilters, [new URL(resolved)]);
    await rejects(
      () => Recommendation.fromJsonLd(filter(reference), options),
      TypeError,
    );
  }
  for (const document of [filter("http://[bad", id), filter("http://[bad")]) {
    await rejects(
      () => Recommendation.fromJsonLd(document, options),
      TypeError,
    );
    // One such value fails the collection that embeds it, too.
    await rejects(
      () =>
        OrderedCollection.fromJsonLd(
          {
            "@id": changesId,
            "@type": [`${AS}#OrderedCollection`],
            [`${AS}#items`]: [{ "@list": [document] }],
          },
          options,
        ),
      TypeError,
    );
  }
});

test("FIRES Tombstone and Label are not mistaken for known types", async () => {
  const id = `${changesId}/9`;
  const page = await ActivityObject.fromJsonLd(
    {
      ...pageDocument,
      orderedItems: [
        { id, type: "Tombstone", entityKind: "domain", entityKey: "a.example" },
        { id: labelId, type: "Label", name: "Spam" },
        { id: `${changesId}/10`, type: "SomethingElse" },
        changeDocuments[0],
        { id: `${changesId}/11`, type: "as:Tombstone" },
      ],
    },
    options,
  );
  ok(page instanceof OrderedCollectionPage);
  const found = await items(page);
  deepStrictEqual(
    found.map((item) => [item.constructor, item.id?.href]),
    [
      [Advisory, changeDocuments[0].id],
      [Tombstone, `${changesId}/11`],
    ],
  );
  for (const type of ["Tombstone", "Label"]) {
    await rejects(
      () =>
        ActivityObject.fromJsonLd({ "@context": CONTEXT, id, type }, options),
      { name: "TypeError", message: `Invalid type: ${NS}${type}` },
    );
  }

  // An Activity Streams tombstone keeps its IRI next to FIRES terms.
  const collection = new OrderedCollection({
    id: new URL(changesId),
    dataset: new URL(datasetId),
    items: [new Tombstone({ id: new URL(id) })],
  });
  for (const format of [undefined, "compact"] as const) {
    const json = await collection.toJsonLd({ ...options, format });
    ok(contexts(json).includes(FIRES));
    deepStrictEqual((await expand(json))[`${AS}#items`], [
      { "@list": [{ "@id": id, "@type": [`${AS}#Tombstone`] }] },
    ]);
  }
});

test("FIRES properties skip unusable values without failing", async () => {
  const advisory = await Advisory.fromJsonLd(
    {
      "@context": CONTEXT,
      type: "Advisory",
      entityKey: ["first.example", "second.example"],
      labels: [
        { id: labelId, type: "Label", name: "Spam" },
        { type: "Label", name: "No id" },
        "http://[bad",
        "relative",
      ],
    },
    options,
  );
  deepStrictEqual(advisory.labels, [new URL(labelId)]);
  deepStrictEqual(advisory.entityKind, null);
  deepStrictEqual(advisory.entityKey, "first.example");
  deepStrictEqual(await getRawPropertyValues(advisory, `${NS}entityKey`), [
    { "@value": "first.example" },
    { "@value": "second.example" },
  ]);

  const retraction = await Retraction.fromJsonLd(
    {
      "@context": CONTEXT,
      type: "Retraction",
      entityKey: "a.example",
      comment: { "@value": "Tagged", "@language": "en" },
    },
    options,
  );
  deepStrictEqual(retraction.comment, null);
  deepStrictEqual(retraction.entityKey, "a.example");

  for (const bad of [
    { "@id": "http://[bad" },
    { "@value": 42 },
    { "@value": "not a URL" },
    { "@type": ["https://example.com/Other"] },
  ]) {
    const collection = await OrderedCollection.fromJsonLd(
      {
        "@id": changesId,
        "@type": [`${AS}#OrderedCollection`],
        [`${NS}changes`]: [bad],
        [`${AS}#totalItems`]: [{ "@value": 3 }],
      },
      options,
    );
    deepStrictEqual(collection.changes, null);
    deepStrictEqual(collection.totalItems, 3);
    const dataset = await Dataset.fromJsonLd(
      {
        "@id": datasetId,
        "@type": [`${NS}Dataset`],
        [`${AS}#endpoints`]: [
          {
            [`${NS}snapshot`]: [bad],
            [`${NS}changes`]: [{ "@id": changesId }],
          },
        ],
      },
      options,
    );
    deepStrictEqual(dataset.endpoints?.snapshot, null);
    deepStrictEqual(dataset.endpoints?.changes, new URL(changesId));
  }
});

test("FIRES dataset of a collection behaves like other object properties", async () => {
  const parse = (dataset: unknown) =>
    Collection.fromJsonLd(
      { "@context": CONTEXT, id: snapshotId, type: "Collection", dataset },
      options,
    );
  const local = { ...options, dereference: false };

  const literal = await parse({ "@value": "not a dataset" });
  deepStrictEqual(literal.datasetId, null);
  ok((await literal.getDataset(local)) instanceof Dataset);

  const withoutId = await parse({ type: "Dataset", name: "No id" });
  deepStrictEqual(withoutId.datasetId, null);
  deepStrictEqual((await withoutId.getDataset(local))?.name, "No id");

  const embedded = await parse({
    id: datasetId,
    type: "Dataset",
    name: "Embedded",
  });
  deepStrictEqual(embedded.datasetId, new URL(datasetId));
  deepStrictEqual((await embedded.getDataset(local))?.name, "Embedded");

  await rejects(() => parse({ type: "Note", content: "Hello" }), TypeError);

  const reference = await parse(datasetId);
  deepStrictEqual(await reference.getDataset(local), null);
  const fetched = await reference.getDataset({
    ...options,
    documentLoader: (url) =>
      Promise.resolve({
        contextUrl: null,
        documentUrl: url,
        document: datasetDocument,
      }),
  });
  deepStrictEqual(fetched?.name, "Example dataset");
});

test("FIRES items without a trusted origin are skipped unless dereferenced", async () => {
  const { id: _, ...page } = pageDocument;
  const collection = await OrderedCollectionPage.fromJsonLd(
    {
      ...page,
      orderedItems: [
        changeDocuments[0],
        { type: "Advisory", entityKey: "no-id.example" },
      ],
    },
    options,
  );
  const found = await items(collection, { dereference: false });
  deepStrictEqual(
    found.map((item) => item instanceof Advisory && item.entityKey),
    ["no-id.example"],
  );
});

test("FIRES raw properties can be read replaced and removed", async () => {
  const raw = (property: string, value: string) =>
    [`${NS}${property}`, [{ "@id": value }]] as const;
  const other = "https://fires.example/other";

  let collection = await OrderedCollection.fromJsonLd(
    {
      "@context": CONTEXT,
      type: "OrderedCollection",
      dataset: datasetId,
      changes: [changesId, other],
    },
    options,
  );
  deepStrictEqual(await getRawPropertyValues(collection, `${NS}dataset`), [
    { "@id": datasetId },
  ]);
  deepStrictEqual(await getRawPropertyValues(collection, `${NS}changes`), [
    { "@id": changesId },
    { "@id": other },
  ]);
  collection = await withRawProperty(collection, ...raw("dataset", other));
  collection = await withRawProperty(collection, ...raw("changes", other));
  deepStrictEqual(collection.datasetId, new URL(other));
  deepStrictEqual(collection.changes, new URL(other));
  collection = await withRawProperty(collection, `${NS}dataset`, []);
  collection = await withRawProperty(collection, `${NS}changes`, []);
  deepStrictEqual(collection.datasetId, null);
  deepStrictEqual(collection.changes, null);

  let endpoints = new Endpoints({ snapshot: new URL(snapshotId) });
  deepStrictEqual(await getRawPropertyValues(endpoints, `${NS}snapshot`), [
    { "@id": snapshotId },
  ]);
  endpoints = await withRawProperty(endpoints, ...raw("snapshot", other));
  endpoints = await withRawProperty(endpoints, ...raw("changes", changesId));
  deepStrictEqual(endpoints.snapshot, new URL(other));
  deepStrictEqual(endpoints.changes, new URL(changesId));
  endpoints = await withRawProperty(endpoints, `${NS}snapshot`, []);
  endpoints = await withRawProperty(endpoints, `${NS}changes`, []);
  deepStrictEqual(endpoints.snapshot, null);
  deepStrictEqual(endpoints.changes, null);

  for (const property of ["dataset", "changes"]) {
    for (const values of [
      [{ "@id": datasetId }, { "@id": other }],
      [{ "@type": [`${AS}#Note`] }],
    ]) {
      await rejects(
        () => withRawProperty(collection, `${NS}${property}`, values),
        TypeError,
      );
    }
  }
  for (const property of ["snapshot", "changes"]) {
    for (const values of [
      [{ "@id": datasetId }, { "@id": other }],
      [{ "@value": 42 }],
    ]) {
      await rejects(
        () => withRawProperty(endpoints, `${NS}${property}`, values),
        TypeError,
      );
    }
  }
});

test("FIRES properties survive cloning and can be overridden", () => {
  const source = new Recommendation({
    id: new URL(`${changesId}/1`),
    entityKind: "domain",
    entityKey: "a.example",
    labels: [new URL(labelId)],
    recommendedPolicy: "filter",
    recommendedFilters: ["auto-cw", new URL("https://fires.example/f")],
  });
  for (const copy of [source.clone(), source.deepClone()]) {
    deepStrictEqual(copy.entityKind, "domain");
    deepStrictEqual(copy.entityKey, "a.example");
    deepStrictEqual(copy.labels, source.labels);
    deepStrictEqual(copy.recommendedPolicy, "filter");
    deepStrictEqual(
      hrefs(copy.recommendedFilters),
      hrefs(source.recommendedFilters),
    );
  }
  const changed = source.clone({
    entityKey: "b.example",
    recommendedPolicy: "drop",
    recommendedFilters: [],
  });
  deepStrictEqual(changed.entityKey, "b.example");
  deepStrictEqual(changed.recommendedPolicy, "drop");
  deepStrictEqual(changed.recommendedFilters, []);
  deepStrictEqual(source.recommendedPolicy, "filter");

  const snapshot = new OrderedCollection({
    dataset: new URL(datasetId),
    changes: new URL(changesId),
  });
  const cloned = snapshot.clone({ changes: new URL(pageId) });
  deepStrictEqual(cloned.datasetId, new URL(datasetId));
  deepStrictEqual(cloned.changes, new URL(pageId));
  const dataset = new Dataset({
    endpoints: new Endpoints({ snapshot: new URL(snapshotId) }),
  });
  deepStrictEqual(dataset.deepClone().endpoints?.snapshot, new URL(snapshotId));
});

// The expected values were produced by a build that predates the FIRES
// properties of `Endpoints` and `Collection`.
test("FIRES support leaves unrelated actors and collections unchanged", async () => {
  const actorId = "https://social.example/actor";
  const inbox = `${actorId}/inbox`;
  const sharedInbox = "https://social.example/inbox";
  const actorContext = [
    "https://www.w3.org/ns/activitystreams",
    "https://w3id.org/fep/ef61",
    "https://w3id.org/security/v1",
    "https://w3id.org/security/data-integrity/v1",
    "https://www.w3.org/ns/did/v1",
    "https://w3id.org/security/multikey/v1",
    "https://gotosocial.org/ns",
    "https://w3id.org/fep/7aa9",
    {
      "alsoKnownAs": { "@id": "as:alsoKnownAs", "@type": "@id" },
      "featuredCollections": {
        "@id": "https://w3id.org/fep/7aa9#featuredCollections",
        "@type": "@id",
      },
      "manuallyApprovesFollowers": "as:manuallyApprovesFollowers",
      "movedTo": { "@id": "as:movedTo", "@type": "@id" },
      "toot": "http://joinmastodon.org/ns#",
      "Emoji": "toot:Emoji",
      "featured": { "@id": "toot:featured", "@type": "@id" },
      "featuredTags": { "@id": "toot:featuredTags", "@type": "@id" },
      "discoverable": "toot:discoverable",
      "suspended": "toot:suspended",
      "memorial": "toot:memorial",
      "indexable": "toot:indexable",
      "attributionDomains": {
        "@id": "toot:attributionDomains",
        "@container": "@set",
      },
      "schema": "http://schema.org#",
      "PropertyValue": "schema:PropertyValue",
      "value": "schema:value",
      "misskey": "https://misskey-hub.net/ns#",
      "_misskey_followedMessage": "misskey:_misskey_followedMessage",
      "isCat": "misskey:isCat",
    },
    {
      "contextHistory": {
        "@id": "https://w3id.org/fep/171b/contextHistory",
        "@type": "@id",
      },
    },
  ];
  for (const Actor of [Application, Group, Organization, Person, Service]) {
    const actor = new Actor({
      id: new URL(actorId),
      preferredUsername: "alice",
      inbox: new URL(inbox),
      endpoints: new Endpoints({ sharedInbox: new URL(sharedInbox) }),
    });
    for (const format of [undefined, "compact"] as const) {
      deepStrictEqual(await actor.toJsonLd({ ...options, format }), {
        "@context": actorContext,
        id: actorId,
        type: Actor.name,
        inbox,
        endpoints: { sharedInbox },
        preferredUsername: "alice",
      });
    }
    deepStrictEqual(await actor.toJsonLd({ ...options, format: "expand" }), [
      {
        "@id": actorId,
        "@type": [`${AS}#${Actor.name}`],
        "http://www.w3.org/ns/ldp#inbox": [{ "@id": inbox }],
        [`${AS}#endpoints`]: [
          { [`${AS}#sharedInbox`]: [{ "@id": sharedInbox }] },
        ],
        [`${AS}#preferredUsername`]: [{ "@value": "alice" }],
      },
    ]);
  }

  const id = "https://social.example/items";
  const item = "https://social.example/notes/1";
  const collectionContext = [
    "https://www.w3.org/ns/activitystreams",
    "https://w3id.org/security/data-integrity/v1",
    "https://gotosocial.org/ns",
    {
      "toot": "http://joinmastodon.org/ns#",
      "misskey": "https://misskey-hub.net/ns#",
      "fedibird": "http://fedibird.com/ns#",
      "ChatMessage": "http://litepub.social/ns#ChatMessage",
      "sensitive": "as:sensitive",
      "votersCount": "toot:votersCount",
      "Emoji": "toot:Emoji",
      "Hashtag": "as:Hashtag",
      "quote": { "@id": "https://w3id.org/fep/044f#quote", "@type": "@id" },
      "quoteUrl": "as:quoteUrl",
      "_misskey_quote": "misskey:_misskey_quote",
      "quoteUri": "fedibird:quoteUri",
      "QuoteAuthorization": "https://w3id.org/fep/044f#QuoteAuthorization",
      "QuoteRequest": "https://w3id.org/fep/044f#QuoteRequest",
      "quoteAuthorization": {
        "@id": "https://w3id.org/fep/044f#quoteAuthorization",
        "@type": "@id",
      },
      "emojiReactions": { "@id": "fedibird:emojiReactions", "@type": "@id" },
    },
    {
      "contextHistory": {
        "@id": "https://w3id.org/fep/171b/contextHistory",
        "@type": "@id",
      },
    },
  ];
  const featuredContext = [
    "https://www.w3.org/ns/activitystreams",
    "https://w3id.org/security/data-integrity/v1",
    "https://gotosocial.org/ns",
    "https://w3id.org/fep/7aa9",
    {
      "toot": "http://joinmastodon.org/ns#",
      "sensitive": "as:sensitive",
      "discoverable": "toot:discoverable",
      "Hashtag": "as:Hashtag",
    },
    {
      "contextHistory": {
        "@id": "https://w3id.org/fep/171b/contextHistory",
        "@type": "@id",
      },
    },
  ];
  for (const Type of [
    Collection,
    CollectionPage,
    OrderedCollection,
    OrderedCollectionPage,
    FeaturedCollection,
  ]) {
    const featured = Type === FeaturedCollection;
    const ordered = Type !== Collection && Type !== CollectionPage;
    const collection = new Type({
      id: new URL(id),
      totalItems: 1,
      items: [new URL(item)],
    });
    for (const format of [undefined, "compact"] as const) {
      deepStrictEqual(await collection.toJsonLd({ ...options, format }), {
        "@context": featured ? featuredContext : collectionContext,
        id,
        type: Type.name,
        totalItems: 1,
        ...(ordered ? { orderedItems: [item] } : { items: item }),
      });
    }
    deepStrictEqual(
      await collection.toJsonLd({ ...options, format: "expand" }),
      [
        {
          "@id": id,
          "@type": [
            featured
              ? "https://w3id.org/fep/7aa9#FeaturedCollection"
              : `${AS}#${Type.name}`,
          ],
          [`${AS}#items`]: ordered
            ? [{ "@list": [{ "@id": item }] }]
            : [{ "@id": item }],
          [`${AS}#totalItems`]: [
            {
              "@type": "http://www.w3.org/2001/XMLSchema#nonNegativeInteger",
              "@value": 1,
            },
          ],
        },
      ],
    );
  }
});
