import { createDocumentLoader } from "../../vocab-runtime/src/docloader.ts";
import { createPublicFetch } from "../../vocab-runtime/src/public-fetch.ts";
import { mockDocumentLoader, test } from "@fedify/fixture";
import {
  decodeMultibase,
  type DocumentLoader,
  exportMultibaseKey,
  FetchError,
  getDocumentLoader,
  LanguageString,
  parseDecimal,
  parseIri,
  type RemoteDocument,
} from "@fedify/vocab-runtime";
import { hasOmittedAssertionMethod } from "@fedify/vocab-runtime/internal";
import {
  areAllScalarTypes,
  loadSchemaFiles,
  type PropertySchema,
  type TypeSchema,
} from "@fedify/vocab-tools";
import { configure, type LogRecord, reset } from "@logtape/logtape";
import { pascalCase } from "es-toolkit";
import fetchMock from "fetch-mock";
import {
  deepStrictEqual,
  notDeepStrictEqual,
  ok,
  rejects,
  strictEqual,
  throws,
} from "node:assert/strict";
import { inspect } from "node:util";
import { assertInstanceOf } from "./utils.ts";
import * as vocab from "./vocab.ts";
import {
  Accept,
  Activity,
  Agreement,
  Announce,
  Application,
  Collection,
  Commitment,
  Create,
  CryptographicKey,
  type DataIntegrityProof,
  Delete,
  Document,
  Endpoints,
  FeatureAuthorization,
  FeaturedCollection,
  FeaturedItem,
  FeatureRequest,
  Follow,
  Group,
  Hashtag,
  Image,
  Intent,
  InteractionPolicy,
  InteractionRule,
  Link,
  Measure,
  Multikey,
  Note,
  Object,
  Offer,
  OrderedCollectionPage,
  Organization,
  Person,
  Place,
  PropertyValue,
  Proposal,
  Question,
  QuoteAuthorization,
  QuoteRequest,
  Reject,
  Service,
  Source,
  Tombstone,
} from "./vocab.ts";

// The parts of Deno's global that the Deno-only tests use, declared here so
// that the Node.js-based type check does not need Deno's types.  They are only
// accessed after checking that Deno exists.
declare const Deno: {
  inspect(
    value: unknown,
    options?: { colors?: boolean; sorted?: boolean; compact?: boolean },
  ): string;
  test(
    name: string,
    fn: (
      t: Parameters<typeof import("@std/testing/snapshot").assertSnapshot>[0],
    ) => Promise<void>,
  ): void;
};

const CONTEXT_HISTORY_CONTEXT = {
  contextHistory: {
    "@id": "https://w3id.org/fep/171b/contextHistory",
    "@type": "@id",
  },
} as const;

const NOTE_QUOTE_CONTEXT = [
  "https://www.w3.org/ns/activitystreams",
  "https://w3id.org/security/data-integrity/v1",
  "https://gotosocial.org/ns",
  {
    Emoji: "toot:Emoji",
    Hashtag: "as:Hashtag",
    _misskey_quote: "misskey:_misskey_quote",
    QuoteAuthorization: "https://w3id.org/fep/044f#QuoteAuthorization",
    fedibird: "http://fedibird.com/ns#",
    misskey: "https://misskey-hub.net/ns#",
    quote: {
      "@id": "https://w3id.org/fep/044f#quote",
      "@type": "@id",
    },
    quoteAuthorization: {
      "@id": "https://w3id.org/fep/044f#quoteAuthorization",
      "@type": "@id",
    },
    quoteUri: "fedibird:quoteUri",
    quoteUrl: "as:quoteUrl",
    sensitive: "as:sensitive",
    toot: "http://joinmastodon.org/ns#",
    emojiReactions: {
      "@id": "fedibird:emojiReactions",
      "@type": "@id",
    },
  },
  CONTEXT_HISTORY_CONTEXT,
] as const;

const QUOTE_REQUEST_CONTEXT = [
  "https://www.w3.org/ns/activitystreams",
  "https://w3id.org/security/v1",
  "https://w3id.org/security/data-integrity/v1",
  "https://gotosocial.org/ns",
  {
    ...NOTE_QUOTE_CONTEXT[3],
    ChatMessage: "http://litepub.social/ns#ChatMessage",
    QuoteRequest: "https://w3id.org/fep/044f#QuoteRequest",
    votersCount: {
      "@id": "toot:votersCount",
      "@type": "http://www.w3.org/2001/XMLSchema#nonNegativeInteger",
    },
  },
  CONTEXT_HISTORY_CONTEXT,
] as const;

const FEATURE_CONTEXT = [
  "https://www.w3.org/ns/activitystreams",
  "https://w3id.org/security/data-integrity/v1",
  "https://gotosocial.org/ns",
  "https://w3id.org/fep/7aa9",
  CONTEXT_HISTORY_CONTEXT,
] as const;

const FEATURED_COLLECTION_CONTEXT = [
  ...FEATURE_CONTEXT.slice(0, -1),
  {
    Hashtag: "as:Hashtag",
    discoverable: "toot:discoverable",
    sensitive: "as:sensitive",
    toot: "http://joinmastodon.org/ns#",
  },
  CONTEXT_HISTORY_CONTEXT,
] as const;

const DELETE_QUOTE_REQUEST_CONTEXT = [
  "https://www.w3.org/ns/activitystreams",
  "https://w3id.org/security/v1",
  "https://w3id.org/security/data-integrity/v1",
  "https://gotosocial.org/ns",
  {
    ChatMessage: "http://litepub.social/ns#ChatMessage",
    Emoji: "toot:Emoji",
    Hashtag: "as:Hashtag",
    QuoteAuthorization: "https://w3id.org/fep/044f#QuoteAuthorization",
    QuoteRequest: "https://w3id.org/fep/044f#QuoteRequest",
    _misskey_quote: "misskey:_misskey_quote",
    fedibird: "http://fedibird.com/ns#",
    misskey: "https://misskey-hub.net/ns#",
    quote: {
      "@id": "https://w3id.org/fep/044f#quote",
      "@type": "@id",
    },
    quoteAuthorization: {
      "@id": "https://w3id.org/fep/044f#quoteAuthorization",
      "@type": "@id",
    },
    quoteUri: "fedibird:quoteUri",
    quoteUrl: "as:quoteUrl",
    sensitive: "as:sensitive",
    toot: "http://joinmastodon.org/ns#",
    votersCount: {
      "@id": "toot:votersCount",
      "@type": "http://www.w3.org/2001/XMLSchema#nonNegativeInteger",
    },
  },
  CONTEXT_HISTORY_CONTEXT,
] as const;

test("new Object()", () => {
  const obj = new Object({
    name: "Test",
    contents: [
      new LanguageString("Hello", "en"),
      new LanguageString("你好", "zh"),
    ],
  });
  deepStrictEqual(obj.name, "Test");
  deepStrictEqual(obj.contents[0], new LanguageString("Hello", "en"));
  deepStrictEqual(obj.contents[1], new LanguageString("你好", "zh"));

  throws(() => new Object({ id: 123 as unknown as URL }), TypeError);
  throws(() => new Object({ name: "singular", names: ["plural"] }), TypeError);
  throws(() => new Object({ name: 123 as unknown as string }), TypeError);
  throws(() => new Object({ names: "foo" as unknown as string[] }), TypeError);
  throws(
    () => new Object({ names: ["foo", 123 as unknown as string] }),
    TypeError,
  );
});

test(
  // Regression test for
  // https://github.com/fedify-dev/fedify/issues/767:
  // values produced by a `Temporal` implementation other than the one bundled
  // with Fedify (e.g. Node.js 26+ native `Temporal`) must be accepted as
  // long as they conform to the spec-mandated `Symbol.toStringTag`.
  "new Object() accepts foreign Temporal.Instant (issue #767)",
  () => {
    const foreignInstant = globalThis.Object.create(
      globalThis.Object.prototype,
      {
        [Symbol.toStringTag]: { value: "Temporal.Instant" },
        epochNanoseconds: { value: 0n },
        toString: { value: () => "1970-01-01T00:00:00Z" },
      },
    ) as Temporal.Instant;
    const obj = new Object({ published: foreignInstant });
    ok(obj.published === foreignInstant);
  },
);

test("Object.clone() accepts foreign Temporal.Instant (issue #767)", () => {
  const foreignInstant = globalThis.Object.create(globalThis.Object.prototype, {
    [Symbol.toStringTag]: { value: "Temporal.Instant" },
    epochNanoseconds: { value: 0n },
    toString: { value: () => "1970-01-01T00:00:00Z" },
  }) as Temporal.Instant;
  const obj = new Object({}).clone({ published: foreignInstant });
  ok(obj.published === foreignInstant);
});

test("Object.clone()", () => {
  const obj = new Object({
    id: new URL("https://example.com/"),
    name: "Test",
    contents: [
      new LanguageString("Hello", "en"),
      new LanguageString("你好", "zh"),
    ],
  });

  const clone = obj.clone({ content: "Modified" });
  assertInstanceOf(clone, Object);
  deepStrictEqual(clone.id, new URL("https://example.com/"));
  deepStrictEqual(clone.name, "Test");
  deepStrictEqual(clone.content, "Modified");

  const cloned2 = obj.clone({ id: new URL("https://example.com/modified") });
  assertInstanceOf(cloned2, Object);
  deepStrictEqual(cloned2.id, new URL("https://example.com/modified"));
  deepStrictEqual(cloned2.name, "Test");
  deepStrictEqual(cloned2.contents, [
    new LanguageString("Hello", "en"),
    new LanguageString("你好", "zh"),
  ]);

  throws(() => obj.clone({ id: 123 as unknown as URL }), TypeError);
  throws(() => obj.clone({ name: "singular", names: ["plural"] }), TypeError);
  throws(() => obj.clone({ name: 123 as unknown as string }), TypeError);
  throws(() => obj.clone({ names: "foo" as unknown as string[] }), TypeError);
  throws(
    () => obj.clone({ names: ["foo", 123 as unknown as string] }),
    TypeError,
  );
});

test("Object.fromJsonLd()", async () => {
  const obj = await Object.fromJsonLd(
    {
      "@context": "https://www.w3.org/ns/activitystreams",
      "type": "Object",
      "name": "Test",
      "contentMap": {
        "en": "Hello",
        "zh": "你好",
      },
      "source": {
        "content": "Hello",
        "mediaType": "text/plain",
      },
      "published": "2025-01-01 12:34:56",
    },
    { documentLoader: mockDocumentLoader, contextLoader: mockDocumentLoader },
  );
  assertInstanceOf(obj, Object);
  deepStrictEqual(obj.name, "Test");
  deepStrictEqual(obj.contents, [
    new LanguageString("Hello", "en"),
    new LanguageString("你好", "zh"),
  ]);
  assertInstanceOf(obj.source, Source);
  deepStrictEqual(obj.source.content, "Hello");
  deepStrictEqual(obj.source.mediaType, "text/plain");
  deepStrictEqual(obj.published, Temporal.Instant.from("2025-01-01T12:34:56Z"));

  const createJsonLd = {
    "@context": "https://www.w3.org/ns/activitystreams",
    "type": "Create",
    "name": "Test",
    "contentMap": {
      "en": "Hello",
      "zh": "你好",
    },
    "object": {
      "type": "Note",
      "content": "Content",
    },
  };
  const create = await Object.fromJsonLd(createJsonLd, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });
  assertInstanceOf(create, Create);
  deepStrictEqual(create.name, "Test");
  deepStrictEqual(create.contents, [
    new LanguageString("Hello", "en"),
    new LanguageString("你好", "zh"),
  ]);
  deepStrictEqual(await create.toJsonLd(), createJsonLd);
  const note = await create.getObject();
  assertInstanceOf(note, Note);
  deepStrictEqual(note.content, "Content");

  const empty = await Object.fromJsonLd({});
  assertInstanceOf(empty, Object);

  await rejects(() => Object.fromJsonLd(null), TypeError);
  await rejects(() => Object.fromJsonLd(undefined), TypeError);
});

test("Object.toJsonLd()", async () => {
  const obj = new Object({
    name: "Test",
    contents: [
      new LanguageString("Hello", "en"),
      new LanguageString("你好", "zh"),
    ],
  });
  deepStrictEqual(
    await obj.toJsonLd({ format: "expand", contextLoader: mockDocumentLoader }),
    [
      {
        "@type": ["https://www.w3.org/ns/activitystreams#Object"],
        "https://www.w3.org/ns/activitystreams#name": [{ "@value": "Test" }],
        "https://www.w3.org/ns/activitystreams#content": [
          { "@value": "Hello", "@language": "en" },
          { "@value": "你好", "@language": "zh" },
        ],
      },
    ],
  );
  deepStrictEqual(await obj.toJsonLd({ contextLoader: mockDocumentLoader }), {
    "@context": [
      "https://www.w3.org/ns/activitystreams",
      "https://w3id.org/security/data-integrity/v1",
      "https://gotosocial.org/ns",
      {
        fedibird: "http://fedibird.com/ns#",
        sensitive: "as:sensitive",
        emojiReactions: {
          "@id": "fedibird:emojiReactions",
          "@type": "@id",
        },
      },
      CONTEXT_HISTORY_CONTEXT,
    ],
    type: "Object",
    name: "Test",
    contentMap: {
      en: "Hello",
      zh: "你好",
    },
  });
});

test("Note.fromJsonLd() ignores malformed language tags", async () => {
  const note = await Note.fromJsonLd({
    "@context": "https://www.w3.org/ns/activitystreams",
    type: "Note",
    contentMap: {
      invalid_tag: "Hello",
      en: "Hi",
    },
  });

  deepStrictEqual(note.contents, [new LanguageString("Hi", "en")]);
  const jsonLd = (await note.toJsonLd()) as Record<string, unknown>;
  deepStrictEqual(jsonLd.contentMap, { en: "Hi" });
});

test("Note.fromJsonLd() ignores malformed language tags in nested objects", async () => {
  const note = await Note.fromJsonLd({
    "@type": ["https://www.w3.org/ns/activitystreams#Note"],
    "https://www.w3.org/ns/activitystreams#attachment": [
      {
        "@type": ["http://schema.org#PropertyValue"],
        "https://www.w3.org/ns/activitystreams#name": [
          { "@value": "Malformed", "@language": "invalid_tag" },
          { "@value": "Valid", "@language": "en" },
        ],
      },
    ],
  });

  deepStrictEqual(await Array.fromAsync(note.getAttachments()), [
    new PropertyValue({ name: new LanguageString("Valid", "en") }),
  ]);
  const jsonLd = (await note.toJsonLd()) as Record<string, unknown>;
  const attachment = jsonLd.attachment as Record<string, unknown>;
  deepStrictEqual(attachment.nameMap, { en: "Valid" });
});

test("Note.fromJsonLd() normalizes extlang language tags", async () => {
  const json = {
    "@context": "https://www.w3.org/ns/activitystreams",
    type: "Note",
    content: "<p>早晨</p>",
    contentMap: {
      "zh-YUE": "<p>早晨</p>",
      "yue": "<p>早晨呀</p>",
    },
  };
  const note = await Note.fromJsonLd(json);
  // JSON-LD expansion sorts language map keys, so yue comes before zh-yue:
  deepStrictEqual(note.contents, [
    "<p>早晨</p>",
    new LanguageString("<p>早晨呀</p>", "yue"),
    new LanguageString("<p>早晨</p>", "yue"),
  ]);
  deepStrictEqual(
    note.contents.map((c) =>
      typeof c === "string" ? null : c.locale.baseName,
    ),
    [null, "yue", "yue"],
  );

  // The unmodified object is serialized from the cached original document:
  deepStrictEqual(await note.toJsonLd(), json);
  const compact = (await note.toJsonLd({ format: "compact" })) as Record<
    string,
    unknown
  >;
  deepStrictEqual(compact.contentMap, {
    yue: ["<p>早晨呀</p>", "<p>早晨</p>"],
  });
  const expanded = await note.toJsonLd({ format: "expand" });
  deepStrictEqual(
    (expanded as Record<string, unknown>[])[0][
      "https://www.w3.org/ns/activitystreams#content"
    ],
    [
      { "@value": "<p>早晨</p>" },
      { "@value": "<p>早晨呀</p>", "@language": "yue" },
      { "@value": "<p>早晨</p>", "@language": "yue" },
    ],
  );

  const expandedNote = await Note.fromJsonLd({
    "@type": ["https://www.w3.org/ns/activitystreams#Note"],
    "https://www.w3.org/ns/activitystreams#name": [
      { "@value": "早晨", "@language": "zh-yue-HK" },
    ],
  });
  deepStrictEqual(expandedNote.names, [new LanguageString("早晨", "yue-HK")]);
  deepStrictEqual(
    (expandedNote.names[0] as LanguageString).locale.baseName,
    "yue-HK",
  );
});

test("Note.fromJsonLd() caches original language tags", async () => {
  const json = {
    "@context": "https://www.w3.org/ns/activitystreams",
    type: "Note",
    contentMap: { "EN-us": "Hello" },
  };
  const note = await Note.fromJsonLd(json);
  deepStrictEqual(note.contents, [new LanguageString("Hello", "en-US")]);
  deepStrictEqual(
    (note.contents[0] as LanguageString).locale.baseName,
    "en-US",
  );
  deepStrictEqual(await note.toJsonLd(), json);
});

test("Note.toJsonLd()", async () => {
  const note = new Note({
    tags: [
      new Hashtag({
        name: "#Fedify",
        href: new URL("https://fedify.dev/"),
      }),
    ],
  });
  deepStrictEqual(await note.toJsonLd({ contextLoader: mockDocumentLoader }), {
    "@context": [
      ...NOTE_QUOTE_CONTEXT,
      {
        tag: {
          "@id": "https://www.w3.org/ns/activitystreams#tag",
          "@type": "@id",
          "@context": null,
        },
      },
    ],
    tag: {
      "@context": [
        "https://www.w3.org/ns/activitystreams",
        {
          Hashtag: "as:Hashtag",
        },
      ],
      href: "https://fedify.dev/",
      name: "#Fedify",
      type: "Hashtag",
    },
    type: "Note",
  });

  const noteWithName = note.clone({
    name: "Test",
  });
  deepStrictEqual(
    await noteWithName.toJsonLd({ contextLoader: mockDocumentLoader }),
    await noteWithName.toJsonLd({
      contextLoader: mockDocumentLoader,
      format: "compact",
    }),
  );
});

test("Activity.fromJsonLd()", async () => {
  const follow = await Activity.fromJsonLd(
    {
      "@context": "https://www.w3.org/ns/activitystreams",
      id: "https://activitypub.academy/80c50305-7405-4e38-809f-697647a1f679",
      type: "Follow",
      actor: "https://activitypub.academy/users/egulia_anbeiss",
      object: "https://example.com/users/hongminhee",
    },
    { documentLoader: mockDocumentLoader, contextLoader: mockDocumentLoader },
  );
  assertInstanceOf(follow, Follow);
  deepStrictEqual(
    follow.id,
    new URL("https://activitypub.academy/80c50305-7405-4e38-809f-697647a1f679"),
  );
  deepStrictEqual(
    follow.actorId,
    new URL("https://activitypub.academy/users/egulia_anbeiss"),
  );
  deepStrictEqual(
    follow.objectId,
    new URL("https://example.com/users/hongminhee"),
  );

  const create = await Activity.fromJsonLd(
    {
      "@context": [
        "https://www.w3.org/ns/activitystreams",
        "https://w3id.org/security/data-integrity/v1",
      ],
      type: "Create",
      actor: "https://server.example/users/alice",
      object: {
        type: "Note",
        content: "Hello world",
      },
      proof: {
        type: "DataIntegrityProof",
        cryptosuite: "eddsa-jcs-2022",
        verificationMethod: "https://server.example/users/alice#ed25519-key",
        proofPurpose: "assertionMethod",
        proofValue:
          // cSpell: disable
          "z3sXaxjKs4M3BRicwWA9peyNPJvJqxtGsDmpt1jjoHCjgeUf71TRFz56osPSfDErszyLp5Ks1EhYSgpDaNM977Rg2",
        // cSpell: enable
        created: "2023-02-24T23:36:38Z",
      },
    },
    { documentLoader: mockDocumentLoader, contextLoader: mockDocumentLoader },
  );
  const proofs: DataIntegrityProof[] = [];
  for await (const proof of create.getProofs()) proofs.push(proof);
  deepStrictEqual(proofs.length, 1);
  deepStrictEqual(proofs[0].cryptosuite, "eddsa-jcs-2022");
  deepStrictEqual(
    proofs[0].verificationMethodId,
    new URL("https://server.example/users/alice#ed25519-key"),
  );
  deepStrictEqual(proofs[0].proofPurpose, "assertionMethod");
  deepStrictEqual(
    proofs[0].proofValue,
    decodeMultibase(
      // cSpell: disable
      "z3sXaxjKs4M3BRicwWA9peyNPJvJqxtGsDmpt1jjoHCjgeUf71TRFz56osPSfDErszyLp5Ks1EhYSgpDaNM977Rg2",
      // cSpell: enable
    ),
  );
  deepStrictEqual(
    proofs[0].created,
    Temporal.Instant.from("2023-02-24T23:36:38Z"),
  );
});

test("fromJsonLd() handles portable ActivityPub IRIs", async () => {
  const did = "did:key:z6Mkabc";
  const portableActor = `ap://${did}/actor?gateways=https%3A%2F%2Fserver.example`;
  const portableObject = `ap://${did}/objects/1?gateways=https%3A%2F%2Fserver.example`;
  const uppercasePortableObject = `AP://${did}/objects/1?gateways=https%3A%2F%2Fserver.example`;
  const portablePage = `ap://${did}/actor/outbox?page=2`;

  const note = await Note.fromJsonLd(
    {
      "@context": "https://www.w3.org/ns/activitystreams",
      type: "Note",
      id: uppercasePortableObject,
      attributedTo: `ap+ef61://${encodeURIComponent(
        did,
      )}/actor?gateways=https%3A%2F%2Fserver.example`,
    },
    { documentLoader: mockDocumentLoader, contextLoader: mockDocumentLoader },
  );
  deepStrictEqual(
    note.id,
    new URL(
      "ap+ef61://did%3Akey%3Az6Mkabc/objects/1?gateways=https%3A%2F%2Fserver.example",
    ),
  );
  deepStrictEqual(
    note.attributionId,
    new URL(
      "ap+ef61://did%3Akey%3Az6Mkabc/actor?gateways=https%3A%2F%2Fserver.example",
    ),
  );
  const noteJson = (await note.toJsonLd({
    contextLoader: mockDocumentLoader,
  })) as Record<string, unknown>;
  deepStrictEqual(noteJson.type, "Note");
  deepStrictEqual(
    noteJson.id,
    "ap+ef61://did:key:z6Mkabc/objects/1?gateways=https%3A%2F%2Fserver.example",
  );
  deepStrictEqual(
    noteJson.attributedTo,
    "ap+ef61://did:key:z6Mkabc/actor?gateways=https%3A%2F%2Fserver.example",
  );

  const activity = await Activity.fromJsonLd(
    {
      "@context": "https://www.w3.org/ns/activitystreams",
      type: "Create",
      actor: portableActor,
      object: portableObject,
    },
    { documentLoader: mockDocumentLoader, contextLoader: mockDocumentLoader },
  );
  deepStrictEqual(
    activity.actorId,
    new URL(
      "ap+ef61://did%3Akey%3Az6Mkabc/actor?gateways=https%3A%2F%2Fserver.example",
    ),
  );
  const activityJson = (await activity.toJsonLd({
    contextLoader: mockDocumentLoader,
  })) as Record<string, unknown>;
  deepStrictEqual(activityJson.type, "Create");
  deepStrictEqual(
    activityJson.actor,
    "ap+ef61://did:key:z6Mkabc/actor?gateways=https%3A%2F%2Fserver.example",
  );
  deepStrictEqual(
    activityJson.object,
    "ap+ef61://did:key:z6Mkabc/objects/1?gateways=https%3A%2F%2Fserver.example",
  );

  const person = await Person.fromJsonLd(
    {
      "@context": "https://www.w3.org/ns/activitystreams",
      type: "Person",
      inbox: `ap+ef61://${did}/actor/inbox`,
      outbox: `ap+ef61://${did}/actor/outbox`,
    },
    { documentLoader: mockDocumentLoader, contextLoader: mockDocumentLoader },
  );
  deepStrictEqual(
    person.inboxId,
    new URL("ap+ef61://did%3Akey%3Az6Mkabc/actor/inbox"),
  );
  deepStrictEqual(
    person.outboxId,
    new URL("ap+ef61://did%3Akey%3Az6Mkabc/actor/outbox"),
  );
  const personJson = (await person.toJsonLd({
    contextLoader: mockDocumentLoader,
  })) as Record<string, unknown>;
  deepStrictEqual(personJson.type, "Person");
  deepStrictEqual(personJson.inbox, "ap+ef61://did:key:z6Mkabc/actor/inbox");
  deepStrictEqual(personJson.outbox, "ap+ef61://did:key:z6Mkabc/actor/outbox");

  const page = await OrderedCollectionPage.fromJsonLd(
    {
      "@context": "https://www.w3.org/ns/activitystreams",
      type: "OrderedCollectionPage",
      next: portablePage,
      prev: `ap+ef61://${encodeURIComponent(did)}/actor/outbox?page=1`,
    },
    { documentLoader: mockDocumentLoader, contextLoader: mockDocumentLoader },
  );
  deepStrictEqual(
    page.nextId,
    new URL("ap+ef61://did%3Akey%3Az6Mkabc/actor/outbox?page=2"),
  );
  deepStrictEqual(
    page.prevId,
    new URL("ap+ef61://did%3Akey%3Az6Mkabc/actor/outbox?page=1"),
  );
  const pageJson = (await page.toJsonLd({
    contextLoader: mockDocumentLoader,
  })) as Record<string, unknown>;
  deepStrictEqual(pageJson.type, "OrderedCollectionPage");
  deepStrictEqual(
    pageJson.next,
    "ap+ef61://did:key:z6Mkabc/actor/outbox?page=2",
  );
  deepStrictEqual(
    pageJson.prev,
    "ap+ef61://did:key:z6Mkabc/actor/outbox?page=1",
  );
});

test("fromJsonLd() refuses portable IDs changed by URL parsing", async () => {
  const base = "ap://did:key:z6Mkabc";
  for (const id of [
    `${base}/a/../b`,
    `${base}/a/%2e%2E/b`,
    "https://gw.example/.well-known/apgateway/did:key:z6Mkabc/a/../b",
    "https:/gw.example/.well-known/apgateway/did:key:z6Mkabc/a/../b",
  ]) {
    await rejects(
      () =>
        Note.fromJsonLd(
          {
            "@context": "https://www.w3.org/ns/activitystreams",
            type: "Note",
            id,
          },
          {
            documentLoader: mockDocumentLoader,
            contextLoader: mockDocumentLoader,
          },
        ),
      TypeError,
    );
  }
});

test("FEP-ef61: actor gateways round-trip as an ordered URI list", async () => {
  const actorClasses = [Application, Group, Organization, Person, Service];
  const gateways = [
    new URL("https://server1.example/"),
    new URL("https://server2.example/"),
  ];

  for (const ActorClass of actorClasses) {
    const actor = await ActorClass.fromJsonLd({
      "@context": [
        "https://www.w3.org/ns/activitystreams",
        "https://w3id.org/fep/ef61",
      ],
      type: ActorClass.name,
      id: "ap+ef61://did:key:z6Mkabc/actor",
      gateways: gateways.map((gateway) => gateway.href),
    });
    deepStrictEqual(actor.gateways, gateways);

    const jsonLd = (await actor.toJsonLd({
      format: "compact",
    })) as Record<string, unknown>;
    deepStrictEqual(jsonLd.type, ActorClass.name);
    deepStrictEqual(
      jsonLd.gateways,
      gateways.map((gateway) => gateway.origin),
    );

    const restored = await ActorClass.fromJsonLd(jsonLd);
    deepStrictEqual(restored.gateways, gateways);
  }
});

test("FEP-ef61: actor gateways serialize as origins", async () => {
  const actorClasses = [Application, Group, Organization, Person, Service];
  const gateways = [
    new URL("https://first.example:443/"),
    new URL("http://second.example:80/"),
    new URL("https://third.example:8443/"),
    new URL("http://fourth.example:8080/"),
  ];
  const origins = [
    "https://first.example",
    "http://second.example",
    "https://third.example:8443",
    "http://fourth.example:8080",
  ];
  for (const ActorClass of actorClasses) {
    const actor = new ActorClass({
      id: parseIri("ap://did:key:z6Mkabc/actor"),
      gateways,
    });
    const compact = (await actor.toJsonLd()) as Record<string, unknown>;
    deepStrictEqual(compact.gateways, origins);
    const expanded = (await actor.toJsonLd({
      format: "expand",
    })) as Record<string, unknown>[];
    deepStrictEqual(expanded[0]["https://w3id.org/fep/ef61/gateways"], [
      { "@list": origins.map((origin) => ({ "@id": origin })) },
    ]);
    deepStrictEqual(actor.gateways, gateways);
    deepStrictEqual(
      actor.gateways.map((gateway) => gateway.href),
      origins.map((origin) => `${origin}/`),
    );
    deepStrictEqual((await ActorClass.fromJsonLd(compact)).gateways, gateways);
    deepStrictEqual((await ActorClass.fromJsonLd(expanded)).gateways, gateways);
  }
});

test("FEP-ef61: portable actors parse unmapped gateway lists", async () => {
  const actorClasses = [Application, Group, Organization, Person, Service];
  const gateways = ["https://first.example", "https://second.example"];
  const ids = [
    "ap://did:key:z6Mkabc/actor",
    "https://first.example/.well-known/apgateway/did:key:z6Mkabc/actor",
  ];
  for (const ActorClass of actorClasses) {
    for (const id of ids) {
      const actor = await ActorClass.fromJsonLd({
        "@context": "https://www.w3.org/ns/activitystreams",
        type: ActorClass.name,
        id,
        inbox: `${id}/inbox`,
        outbox: `${id}/outbox`,
        gateways,
      });
      deepStrictEqual(
        actor.gateways,
        gateways.map((g) => new URL(g)),
      );
    }
  }
});

test("FEP-ef61: unmapped gateways retain their context meaning", async () => {
  const actorClasses = [Application, Group, Organization, Person, Service];
  const id = "ap://did:key:z6Mkabc/actor";
  for (const ActorClass of actorClasses) {
    const document = {
      type: ActorClass.name,
      id,
      inbox: `${id}/inbox`,
      outbox: `${id}/outbox`,
      gateways: ["https://unmapped.example"],
    };
    for (const context of [
      { gateways: "https://example.com/unrelated" },
      { gateways: null },
      { "@vocab": "https://example.com/" },
      {
        [ActorClass.name]: {
          "@id": `https://www.w3.org/ns/activitystreams#${ActorClass.name}`,
          "@context": { gateways: "https://example.com/scoped" },
        },
      },
    ]) {
      const actor = await ActorClass.fromJsonLd({
        "@context": ["https://www.w3.org/ns/activitystreams", context],
        ...document,
      });
      deepStrictEqual(actor.gateways, []);
    }
    const ordinary = await ActorClass.fromJsonLd({
      "@context": "https://www.w3.org/ns/activitystreams",
      ...document,
      id: "https://ordinary.example/actor",
    });
    deepStrictEqual(ordinary.gateways, []);
    const canonical = await ActorClass.fromJsonLd({
      "@context": "https://www.w3.org/ns/activitystreams",
      ...document,
      "https://w3id.org/fep/ef61/gateways": {
        "@list": [{ "@id": "https://canonical.example" }],
      },
    });
    deepStrictEqual(canonical.gateways, [new URL("https://canonical.example")]);
  }
});

test("FEP-ef61: actor gateways preserve single, empty, and invalid cases", async () => {
  const singleGateway = new Person({
    id: new URL("ap+ef61://did%3Akey%3Az6Mkabc/actor"),
    gateways: [new URL("https://server.example/")],
  });
  deepStrictEqual(
    ((await singleGateway.toJsonLd()) as Record<string, unknown>).gateways,
    ["https://server.example"],
  );

  const noGateways = new Person({
    id: new URL("ap+ef61://did%3Akey%3Az6Mkabc/actor"),
    gateways: [],
  });
  ok(
    !("gateways" in ((await noGateways.toJsonLd()) as Record<string, unknown>)),
  );

  await rejects(
    () =>
      Person.fromJsonLd({
        "@context": [
          "https://www.w3.org/ns/activitystreams",
          "https://w3id.org/fep/ef61",
        ],
        type: "Person",
        gateways: ["not a uri"],
      }),
    TypeError,
  );
});

test("FEP-ef61: actor gateways accept @id typed JSON-LD references", async () => {
  const actor = await Person.fromJsonLd({
    "@context": [
      "https://www.w3.org/ns/activitystreams",
      {
        gateways: {
          "@id": "https://w3id.org/fep/ef61/gateways",
          "@type": "@id",
          "@container": "@list",
        },
      },
    ],
    type: "Person",
    id: "ap+ef61://did:key:z6Mkabc/actor",
    gateways: ["https://gateway.example/"],
  });

  deepStrictEqual(actor.gateways, [new URL("https://gateway.example/")]);
});

test("FEP-ef61: actor gateways must be HTTP(S) base URIs", async () => {
  const validGateways = [
    new URL("https://server.example/"),
    new URL("http://server.example/"),
  ];
  const actor = new Person({
    id: new URL("ap+ef61://did%3Akey%3Az6Mkabc/actor"),
    gateways: validGateways,
  });
  deepStrictEqual(actor.gateways, validGateways);

  for (const gateway of [
    "ftp://server.example/",
    "https://user:pass@server.example/",
    "https://user@server.example/",
    "https://server.example/path",
    "https://server.example/?x=1",
    "https://server.example/?",
    "https://server.example/#fragment",
    "https://server.example/#",
  ]) {
    throws(
      () =>
        new Person({
          id: new URL("ap+ef61://did%3Akey%3Az6Mkabc/actor"),
          gateways: [new URL(gateway)],
        }),
      TypeError,
    );

    await rejects(
      () =>
        Person.fromJsonLd({
          "@context": [
            "https://www.w3.org/ns/activitystreams",
            "https://w3id.org/fep/ef61",
          ],
          type: "Person",
          gateways: [gateway],
        }),
      TypeError,
    );
  }
});

test("FEP-ef61: digestMultibase round-trips on links and media objects", async () => {
  const digestMultibase = "zQmdfTbBqBPQ7VNxZEYEj14VmRuZBkqFbiwReogJgS1zR1n";

  const link = await Link.fromJsonLd({
    "@context": [
      "https://www.w3.org/ns/activitystreams",
      "https://w3id.org/fep/ef61",
    ],
    type: "Link",
    href: "hl:zQmdfTbBqBPQ7VNxZEYEj14VmRuZBkqFbiwReogJgS1zR1n",
    digestMultibase,
  });
  deepStrictEqual(link.digestMultibase, digestMultibase);
  deepStrictEqual(
    ((await link.toJsonLd()) as Record<string, unknown>).digestMultibase,
    digestMultibase,
  );

  for (const cls of [Document, Image]) {
    const media = await cls.fromJsonLd({
      "@context": [
        "https://www.w3.org/ns/activitystreams",
        "https://w3id.org/fep/ef61",
      ],
      type: cls.name,
      url: "hl:zQmdfTbBqBPQ7VNxZEYEj14VmRuZBkqFbiwReogJgS1zR1n",
      mediaType: "image/png",
      digestMultibase,
    });
    deepStrictEqual(media.digestMultibase, digestMultibase);
    const jsonLd = (await media.toJsonLd()) as Record<string, unknown>;
    deepStrictEqual(jsonLd.type, cls.name);
    deepStrictEqual(jsonLd.digestMultibase, digestMultibase);
  }
});

test("FEP-ef61: digestMultibase avoids Data Integrity context conflicts", async () => {
  const digestMultibase = "zQmdfTbBqBPQ7VNxZEYEj14VmRuZBkqFbiwReogJgS1zR1n";
  const image = new Image({
    url: new URL("hl:zQmdfTbBqBPQ7VNxZEYEj14VmRuZBkqFbiwReogJgS1zR1n"),
    mediaType: "image/png",
    digestMultibase,
  });

  const expanded = await image.toJsonLd({ format: "expand" });
  deepStrictEqual(
    (expanded as Record<string, unknown>[])[0][
      "https://www.w3.org/ns/credentials/v2#digestMultibase"
    ],
    [{ "@value": digestMultibase }],
  );
  ok(
    !(
      "https://w3id.org/security#digestMultibase" in
      (expanded as Record<string, unknown>[])[0]
    ),
  );

  const compact = (await image.toJsonLd()) as Record<string, unknown>;
  deepStrictEqual(compact.digestMultibase, digestMultibase);
  ok(!(compact["@context"] as unknown[]).includes("https://w3id.org/fep/ef61"));
  ok(
    (compact["@context"] as unknown[]).some(
      (context) =>
        context != null &&
        typeof context === "object" &&
        (context as Record<string, unknown>).digestMultibase ===
          "https://www.w3.org/ns/credentials/v2#digestMultibase",
    ),
  );
});

test("FEP-ef61: digestMultibase parses after Data Integrity v1 contexts", async () => {
  const digestMultibase = "zQmdfTbBqBPQ7VNxZEYEj14VmRuZBkqFbiwReogJgS1zR1n";
  const image = await Image.fromJsonLd({
    "@context": [
      "https://www.w3.org/ns/activitystreams",
      "https://w3id.org/security/data-integrity/v1",
      "https://w3id.org/fep/ef61",
    ],
    type: "Image",
    url: "hl:zQmdfTbBqBPQ7VNxZEYEj14VmRuZBkqFbiwReogJgS1zR1n",
    mediaType: "image/png",
    digestMultibase,
  });

  deepStrictEqual(image.digestMultibase, digestMultibase);
});

test("FEP-ef61: Link image normalization preserves digestMultibase", async () => {
  const digestMultibase = "zQmdfTbBqBPQ7VNxZEYEj14VmRuZBkqFbiwReogJgS1zR1n";
  const obj = await Object.fromJsonLd({
    "@context": [
      "https://www.w3.org/ns/activitystreams",
      "https://w3id.org/security/data-integrity/v1",
      "https://w3id.org/fep/ef61",
    ],
    type: "Note",
    image: {
      type: "Link",
      href: "hl:zQmdfTbBqBPQ7VNxZEYEj14VmRuZBkqFbiwReogJgS1zR1n",
      mediaType: "image/png",
      digestMultibase,
    },
  });
  const images = [];
  for await (const img of obj.getImages()) {
    images.push(img);
  }

  deepStrictEqual(images[0]?.digestMultibase, digestMultibase);
});

test("fromJsonLd() caches text that mentions portable ActivityPub IRIs", async () => {
  const noteJson = {
    "@context": [
      "https://www.w3.org/ns/activitystreams",
      { extra: "https://example.com/ns#extra" },
    ],
    type: "Note",
    id: "https://example.com/notes/1",
    content: "This is text about ap://did:key:z6Mkabc/actor.",
    extra: "This extension property should stay cached.",
  };

  const note = await Note.fromJsonLd(noteJson, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });

  deepStrictEqual(await note.toJsonLd(), noteJson);
});

test("fromJsonLd() preserves extensions with portable ActivityPub IRIs", async () => {
  const note = await Note.fromJsonLd(
    {
      "@context": [
        "https://www.w3.org/ns/activitystreams",
        { extra: "https://example.com/ns#extra" },
      ],
      type: "Note",
      id: "ap://did:key:z6Mkabc/objects/1",
      extra: "This extension property should stay cached.",
    },
    { documentLoader: mockDocumentLoader, contextLoader: mockDocumentLoader },
  );

  const jsonLd = (await note.toJsonLd()) as Record<string, unknown>;
  deepStrictEqual(jsonLd.extra, "This extension property should stay cached.");
  deepStrictEqual(jsonLd.id, "ap+ef61://did:key:z6Mkabc/objects/1");
});

test("fromJsonLd() preserves unmapped terms with portable IRIs", async () => {
  const note = await Note.fromJsonLd(
    {
      "@context": "https://www.w3.org/ns/activitystreams",
      type: "Note",
      id: "ap://did:key:z6Mkabc/objects/1",
      extra: "This unmapped property should stay cached.",
    },
    { documentLoader: mockDocumentLoader, contextLoader: mockDocumentLoader },
  );

  const jsonLd = (await note.toJsonLd()) as Record<string, unknown>;
  deepStrictEqual(jsonLd.extra, "This unmapped property should stay cached.");
  deepStrictEqual(jsonLd.id, "ap+ef61://did:key:z6Mkabc/objects/1");
});

test("fromJsonLd() preserves expanded arrays with portable IRIs", async () => {
  const expanded = [
    {
      "@id": "https://example.com/activities/1",
      "@type": ["https://www.w3.org/ns/activitystreams#Create"],
      "https://www.w3.org/ns/activitystreams#actor": [
        { "@id": "ap://did:key:z6Mkabc/actor" },
      ],
      "https://www.w3.org/ns/activitystreams#object": [
        { "@id": "https://example.com/objects/1" },
      ],
    },
    {
      "@id": "https://example.com/objects/1",
      "@type": ["https://www.w3.org/ns/activitystreams#Note"],
      "https://www.w3.org/ns/activitystreams#content": [
        { "@value": "Sibling node should stay cached." },
      ],
    },
  ];

  const activity = await Activity.fromJsonLd(expanded, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });

  deepStrictEqual(
    activity.actorId,
    new URL("ap+ef61://did%3Akey%3Az6Mkabc/actor"),
  );
  deepStrictEqual(await activity.toJsonLd(), [
    {
      "@id": "https://example.com/activities/1",
      "@type": ["https://www.w3.org/ns/activitystreams#Create"],
      "https://www.w3.org/ns/activitystreams#actor": [
        { "@id": "ap+ef61://did:key:z6Mkabc/actor" },
      ],
      "https://www.w3.org/ns/activitystreams#object": [
        { "@id": "https://example.com/objects/1" },
      ],
    },
    {
      "@id": "https://example.com/objects/1",
      "@type": ["https://www.w3.org/ns/activitystreams#Note"],
      "https://www.w3.org/ns/activitystreams#content": [
        { "@value": "Sibling node should stay cached." },
      ],
    },
  ]);
  deepStrictEqual(expanded[0]["https://www.w3.org/ns/activitystreams#actor"], [
    { "@id": "ap://did:key:z6Mkabc/actor" },
  ]);
});

test("fromJsonLd() preserves single-node expanded arrays with portable IRIs", async () => {
  const expanded = [
    {
      "@id": "ap://did:key:z6Mkabc/objects/1",
      "@type": ["https://www.w3.org/ns/activitystreams#Note"],
      "https://www.w3.org/ns/activitystreams#attributedTo": [
        { "@id": "ap://did:key:z6Mkabc/actor" },
      ],
      "https://www.w3.org/ns/activitystreams#content": [
        { "@value": "Single expanded node should stay cached as an array." },
      ],
    },
  ];

  const note = await Note.fromJsonLd(expanded, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });

  deepStrictEqual(await note.toJsonLd(), [
    {
      "@id": "ap+ef61://did:key:z6Mkabc/objects/1",
      "@type": ["https://www.w3.org/ns/activitystreams#Note"],
      "https://www.w3.org/ns/activitystreams#attributedTo": [
        { "@id": "ap+ef61://did:key:z6Mkabc/actor" },
      ],
      "https://www.w3.org/ns/activitystreams#content": [
        { "@value": "Single expanded node should stay cached as an array." },
      ],
    },
  ]);
  deepStrictEqual(expanded[0]["@id"], "ap://did:key:z6Mkabc/objects/1");
});

test("fromJsonLd() preserves no-context object shape with portable IRIs", async () => {
  const expanded = {
    "@id": "ap://did:key:z6Mkabc/objects/1",
    "@type": ["https://www.w3.org/ns/activitystreams#Note"],
    "https://www.w3.org/ns/activitystreams#attributedTo": [
      { "@id": "ap://did:key:z6Mkabc/actor" },
    ],
    "https://www.w3.org/ns/activitystreams#content": [
      { "@value": "No-context object shape should stay cached." },
    ],
  };

  const note = await Note.fromJsonLd(expanded, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });

  deepStrictEqual(await note.toJsonLd(), {
    "@id": "ap+ef61://did:key:z6Mkabc/objects/1",
    "@type": ["https://www.w3.org/ns/activitystreams#Note"],
    "https://www.w3.org/ns/activitystreams#attributedTo": [
      { "@id": "ap+ef61://did:key:z6Mkabc/actor" },
    ],
    "https://www.w3.org/ns/activitystreams#content": [
      { "@value": "No-context object shape should stay cached." },
    ],
  });
  deepStrictEqual(expanded["@id"], "ap://did:key:z6Mkabc/objects/1");
});

test("fromJsonLd() preserves expanded subtype cache types", async () => {
  const expanded = [
    {
      "@id": "https://example.com/activities/1",
      "@type": ["https://www.w3.org/ns/activitystreams#Create"],
      "https://www.w3.org/ns/activitystreams#actor": [
        { "@id": "https://example.com/actors/alice" },
      ],
      "https://www.w3.org/ns/activitystreams#object": [
        { "@id": "https://example.com/objects/1" },
      ],
    },
    {
      "@id": "https://example.com/objects/1",
      "@type": ["https://www.w3.org/ns/activitystreams#Note"],
      "https://www.w3.org/ns/activitystreams#attributedTo": [
        { "@id": "ap://did:key:z6Mkabc/actor" },
      ],
    },
  ];

  const activity = await Activity.fromJsonLd(expanded, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });

  deepStrictEqual(await activity.toJsonLd(), [
    {
      "@id": "https://example.com/activities/1",
      "@type": ["https://www.w3.org/ns/activitystreams#Create"],
      "https://www.w3.org/ns/activitystreams#actor": [
        { "@id": "https://example.com/actors/alice" },
      ],
      "https://www.w3.org/ns/activitystreams#object": [
        { "@id": "https://example.com/objects/1" },
      ],
    },
    {
      "@id": "https://example.com/objects/1",
      "@type": ["https://www.w3.org/ns/activitystreams#Note"],
      "https://www.w3.org/ns/activitystreams#attributedTo": [
        { "@id": "ap+ef61://did:key:z6Mkabc/actor" },
      ],
    },
  ]);
  deepStrictEqual(expanded[0]["@type"], [
    "https://www.w3.org/ns/activitystreams#Create",
  ]);
});

test("fromJsonLd() preserves compact array contexts with portable IRIs", async () => {
  const note = await Note.fromJsonLd(
    [
      {
        "@context": "https://www.w3.org/ns/activitystreams",
        type: "Note",
        id: "ap://did:key:z6Mkabc/objects/1",
      },
    ],
    {
      documentLoader: mockDocumentLoader,
      contextLoader: mockDocumentLoader,
    },
  );

  deepStrictEqual(await note.toJsonLd(), [
    {
      "@context": "https://www.w3.org/ns/activitystreams",
      type: "Note",
      id: "ap+ef61://did:key:z6Mkabc/objects/1",
    },
  ]);
});

test("fromJsonLd() preserves compact single-item arrays with portable IRIs", async () => {
  const createJson = {
    "@context": "https://www.w3.org/ns/activitystreams",
    type: "Create",
    actor: ["ap://did:key:z6Mkabc/actor"],
    object: "https://example.com/objects/1",
  };

  const create = await Create.fromJsonLd(createJson, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });

  deepStrictEqual(await create.toJsonLd(), {
    "@context": "https://www.w3.org/ns/activitystreams",
    type: "Create",
    actor: ["ap+ef61://did:key:z6Mkabc/actor"],
    object: "https://example.com/objects/1",
  });
  deepStrictEqual(createJson.actor, ["ap://did:key:z6Mkabc/actor"]);
});

test("fromJsonLd() preserves compact multi-node arrays with portable IRIs", async () => {
  const activityJson = [
    {
      "@context": "https://www.w3.org/ns/activitystreams",
      type: "Create",
      id: "https://example.com/activities/1",
      actor: "https://example.com/actors/alice",
      object: "https://example.com/objects/1",
    },
    {
      "@context": "https://www.w3.org/ns/activitystreams",
      type: "Note",
      id: "https://example.com/objects/1",
      attributedTo: "ap://did:key:z6Mkabc/actor",
    },
  ];

  const activity = await Activity.fromJsonLd(activityJson, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });

  deepStrictEqual(await activity.toJsonLd(), [
    {
      "@context": "https://www.w3.org/ns/activitystreams",
      type: "Create",
      id: "https://example.com/activities/1",
      actor: "https://example.com/actors/alice",
      object: "https://example.com/objects/1",
    },
    {
      "@context": "https://www.w3.org/ns/activitystreams",
      type: "Note",
      id: "https://example.com/objects/1",
      attributedTo: "ap+ef61://did:key:z6Mkabc/actor",
    },
  ]);
});

test("fromJsonLd() preserves nested unmapped terms with portable IRIs", async () => {
  const noteJson = {
    "@context": "https://www.w3.org/ns/activitystreams",
    type: "Note",
    id: "ap://did:key:z6Mkabc/objects/1",
    attachment: {
      type: "Object",
      name: "Attachment with an unmapped extension.",
      extra: "This nested unmapped property should stay cached.",
    },
  };

  const note = await Note.fromJsonLd(noteJson, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });

  deepStrictEqual(await note.toJsonLd(), {
    "@context": "https://www.w3.org/ns/activitystreams",
    type: "Note",
    id: "ap+ef61://did:key:z6Mkabc/objects/1",
    attachment: {
      type: "Object",
      name: "Attachment with an unmapped extension.",
      extra: "This nested unmapped property should stay cached.",
    },
  });
});

test("fromJsonLd() preserves compact array item extension contexts with portable IRIs", async () => {
  const activityJson = [
    {
      "@context": "https://www.w3.org/ns/activitystreams",
      type: "Create",
      id: "https://example.com/activities/1",
      actor: "https://example.com/actors/alice",
      object: "https://example.com/objects/1",
    },
    {
      "@context": [
        "https://www.w3.org/ns/activitystreams",
        {
          extraRef: {
            "@id": "https://example.com/ns#extraRef",
            "@type": "@id",
          },
        },
      ],
      type: "Note",
      id: "https://example.com/objects/1",
      extraRef: "ap://did:key:z6Mkabc/extra",
    },
  ];

  const activity = await Activity.fromJsonLd(activityJson, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });

  deepStrictEqual(await activity.toJsonLd(), [
    {
      "@context": "https://www.w3.org/ns/activitystreams",
      type: "Create",
      id: "https://example.com/activities/1",
      actor: "https://example.com/actors/alice",
      object: "https://example.com/objects/1",
    },
    {
      "@context": [
        "https://www.w3.org/ns/activitystreams",
        {
          extraRef: {
            "@id": "https://example.com/ns#extraRef",
            "@type": "@id",
          },
        },
      ],
      type: "Note",
      id: "https://example.com/objects/1",
      extraRef: "ap+ef61://did:key:z6Mkabc/extra",
    },
  ]);
});

test("fromJsonLd() formats portable IRIs in JSON-LD containers", async () => {
  const note = await Note.fromJsonLd(
    {
      "@context": "https://www.w3.org/ns/activitystreams",
      type: "Note",
      id: "https://example.com/notes/1",
      attributedTo: {
        "@list": ["ap://did:key:z6Mkabc/actor"],
      },
      to: {
        "@set": ["ap://did:key:z6Mkabc/followers"],
      },
    },
    { documentLoader: mockDocumentLoader, contextLoader: mockDocumentLoader },
  );

  const jsonLd = (await note.toJsonLd()) as Record<string, unknown>;
  deepStrictEqual(jsonLd.attributedTo, {
    "@list": ["ap+ef61://did:key:z6Mkabc/actor"],
  });
  deepStrictEqual(jsonLd.to, "ap+ef61://did:key:z6Mkabc/followers");
});

test("fromJsonLd() formats portable IRIs hidden behind JSON-LD aliases", async () => {
  const activity = await Activity.fromJsonLd(
    {
      "@context": [
        "https://www.w3.org/ns/activitystreams",
        {
          as: {
            "@id": "https://www.w3.org/ns/activitystreams#",
            "@prefix": true,
          },
          extra: "https://example.com/ns#extra",
          extraRef: {
            "@id": "https://example.com/ns#extraRef",
            "@type": "@id",
          },
          actorRef: {
            "@id": "as:actor",
            "@type": "@id",
          },
          targetRef: {
            "@id": "as:target",
            "@type": "@id",
          },
        },
      ],
      type: "Create",
      actorRef: "ap://did:key:z6Mkabc/actor",
      object: "https://example.com/objects/1",
      targetRef: "ap://did:key:z6Mkabc/target",
      extra: "This extension property should stay cached.",
      extraRef: "ap://did:key:z6Mkabc/extra",
    },
    { documentLoader: mockDocumentLoader, contextLoader: mockDocumentLoader },
  );

  deepStrictEqual(
    activity.actorId,
    new URL("ap+ef61://did%3Akey%3Az6Mkabc/actor"),
  );
  deepStrictEqual(
    activity.targetId,
    new URL("ap+ef61://did%3Akey%3Az6Mkabc/target"),
  );
  const jsonLd = (await activity.toJsonLd({
    contextLoader: mockDocumentLoader,
  })) as Record<string, unknown>;
  deepStrictEqual(jsonLd.actor, "ap+ef61://did:key:z6Mkabc/actor");
  deepStrictEqual("actorRef" in jsonLd, false);
  deepStrictEqual(jsonLd.target, "ap+ef61://did:key:z6Mkabc/target");
  deepStrictEqual("targetRef" in jsonLd, false);
  deepStrictEqual(jsonLd.extra, "This extension property should stay cached.");
  deepStrictEqual(jsonLd.extraRef, "ap+ef61://did:key:z6Mkabc/extra");
});

test("fromJsonLd() preserves portable IRIs in @id extension terms", async () => {
  const note = await Note.fromJsonLd(
    {
      "@context": [
        "https://www.w3.org/ns/activitystreams",
        {
          extraRef: {
            "@id": "https://example.com/ns#extraRef",
            "@type": "@id",
          },
        },
      ],
      type: "Note",
      id: "https://example.com/notes/1",
      extraRef: "ap://did:key:z6Mkabc/extra",
    },
    { documentLoader: mockDocumentLoader, contextLoader: mockDocumentLoader },
  );

  const jsonLd = (await note.toJsonLd({
    contextLoader: mockDocumentLoader,
  })) as Record<string, unknown>;
  deepStrictEqual(jsonLd.extraRef, "ap+ef61://did:key:z6Mkabc/extra");
});

test("fromJsonLd() ignores malformed portable IRIs in extension cache terms", async () => {
  const noteJson = {
    "@context": [
      "https://www.w3.org/ns/activitystreams",
      {
        extraRef: {
          "@id": "https://example.com/ns#extraRef",
          "@type": "@id",
        },
      },
    ],
    type: "Note",
    id: "https://example.com/notes/1",
    extraRef: "ap://example.com/not-portable",
  };

  const note = await Note.fromJsonLd(noteJson, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });

  deepStrictEqual(await note.toJsonLd(), noteJson);
});

test("fromJsonLd() preserves portable IRIs in @id typed terms", async () => {
  const note = await Note.fromJsonLd(
    {
      "@context": [
        "https://www.w3.org/ns/activitystreams",
        {
          "@vocab": "https://example.com/ns#",
          extraRef: { "@type": "@id" },
        },
      ],
      type: "Note",
      id: "https://example.com/notes/1",
      content: "This text mentions ap://did:key:z6Mkabc/text.",
      extraRef: "ap://did:key:z6Mkabc/extra",
    },
    { documentLoader: mockDocumentLoader, contextLoader: mockDocumentLoader },
  );

  const jsonLd = (await note.toJsonLd({
    contextLoader: mockDocumentLoader,
  })) as Record<string, unknown>;
  deepStrictEqual(
    jsonLd.content,
    "This text mentions ap://did:key:z6Mkabc/text.",
  );
  deepStrictEqual(jsonLd.extraRef, "ap+ef61://did:key:z6Mkabc/extra");
});

test("fromJsonLd() preserves portable IRIs hidden behind remote contexts", async () => {
  const contextUrl = "https://example.com/contexts/portable-iris";
  const contextLoader: DocumentLoader = async (
    resource: string,
    options,
  ): Promise<RemoteDocument> => {
    if (resource === contextUrl) {
      return {
        contextUrl: null,
        documentUrl: resource,
        document: {
          "@context": [
            "https://www.w3.org/ns/activitystreams",
            {
              "@vocab": "https://example.com/ns#",
              extra: "https://example.com/ns#extra",
              extraRef: { "@type": "@id" },
            },
          ],
        },
      };
    }
    return await mockDocumentLoader(resource, options);
  };
  const note = await Note.fromJsonLd(
    {
      "@context": contextUrl,
      type: "Note",
      id: "https://example.com/notes/1",
      content: "This text mentions ap://did:key:z6Mkabc/text.",
      extra: "This extension property should stay cached.",
      extraRef: "ap://did:key:z6Mkabc/extra",
    },
    { documentLoader: mockDocumentLoader, contextLoader },
  );

  const jsonLd = (await note.toJsonLd({ contextLoader })) as Record<
    string,
    unknown
  >;
  deepStrictEqual(
    jsonLd.content,
    "This text mentions ap://did:key:z6Mkabc/text.",
  );
  deepStrictEqual(jsonLd.extra, "This extension property should stay cached.");
  deepStrictEqual(jsonLd.extraRef, "ap+ef61://did:key:z6Mkabc/extra");
});

test("fromJsonLd() formats portable IRIs hidden behind nested remote contexts", async () => {
  const rootContextUrl = "https://example.com/contexts/nested-portable-iris";
  const nestedContextUrl = "https://example.com/contexts/nested-portable-ref";
  const contextLoader: DocumentLoader = async (
    resource: string,
    options,
  ): Promise<RemoteDocument> => {
    if (resource === rootContextUrl) {
      return {
        contextUrl: null,
        documentUrl: resource,
        document: {
          "@context": [
            "https://www.w3.org/ns/activitystreams",
            {
              "@vocab": "https://example.com/ns#",
              extraContainer: "https://example.com/ns#extraContainer",
            },
          ],
        },
      };
    }
    if (resource === nestedContextUrl) {
      return {
        contextUrl: null,
        documentUrl: resource,
        document: {
          "@context": {
            "@vocab": "https://example.com/ns#",
            extra: "https://example.com/ns#extra",
            extraRef: { "@type": "@id" },
          },
        },
      };
    }
    return await mockDocumentLoader(resource, options);
  };
  const note = await Note.fromJsonLd(
    {
      "@context": rootContextUrl,
      type: "Note",
      id: "https://example.com/notes/1",
      extraContainer: {
        "@context": nestedContextUrl,
        content: "This text mentions ap://did:key:z6Mkabc/text.",
        extra: "This nested extension object should stay cached.",
        extraRef: "ap://did:key:z6Mkabc/extra",
      },
    },
    { documentLoader: mockDocumentLoader, contextLoader },
  );

  const jsonLd = (await note.toJsonLd({ contextLoader })) as Record<
    string,
    unknown
  >;
  deepStrictEqual(jsonLd.extraContainer, {
    "@context": nestedContextUrl,
    content: "This text mentions ap://did:key:z6Mkabc/text.",
    extra: "This nested extension object should stay cached.",
    extraRef: { id: "ap+ef61://did:key:z6Mkabc/extra" },
  });
});

test("fromJsonLd() formats portable IRIs in sibling remote-context objects", async () => {
  const rootContextUrl = "https://example.com/contexts/sibling-containers";
  const nestedContextUrl = "https://example.com/contexts/sibling-extra-ref";
  const contextLoader: DocumentLoader = async (
    resource: string,
    options,
  ): Promise<RemoteDocument> => {
    if (resource === rootContextUrl) {
      return {
        contextUrl: null,
        documentUrl: resource,
        document: {
          "@context": [
            "https://www.w3.org/ns/activitystreams",
            {
              "@vocab": "https://example.com/ns#",
              firstExtraContainer: "https://example.com/ns#firstExtraContainer",
              secondExtraContainer:
                "https://example.com/ns#secondExtraContainer",
            },
          ],
        },
      };
    }
    if (resource === nestedContextUrl) {
      return {
        contextUrl: null,
        documentUrl: resource,
        document: {
          "@context": {
            "@vocab": "https://example.com/ns#",
            extraRef: { "@type": "@id" },
          },
        },
      };
    }
    return await mockDocumentLoader(resource, options);
  };
  const note = await Note.fromJsonLd(
    {
      "@context": rootContextUrl,
      type: "Note",
      id: "https://example.com/notes/1",
      firstExtraContainer: {
        "@context": nestedContextUrl,
        content: "No portable IRI here.",
      },
      secondExtraContainer: {
        "@context": nestedContextUrl,
        extraRef: "ap://did:key:z6Mkabc/second",
      },
    },
    { documentLoader: mockDocumentLoader, contextLoader },
  );

  const jsonLd = (await note.toJsonLd({ contextLoader })) as Record<
    string,
    unknown
  >;
  deepStrictEqual(jsonLd.firstExtraContainer, {
    "@context": nestedContextUrl,
    content: "No portable IRI here.",
  });
  deepStrictEqual(jsonLd.secondExtraContainer, {
    "@context": nestedContextUrl,
    extraRef: { id: "ap+ef61://did:key:z6Mkabc/second" },
  });
});

test("fromJsonLd() batches unmapped portable IRI term checks", async () => {
  const contextUrl = "https://example.com/contexts/batched-portable-aliases";
  let contextLoads = 0;
  const contextLoader: DocumentLoader = async (
    resource: string,
    options,
  ): Promise<RemoteDocument> => {
    if (resource === contextUrl) {
      contextLoads++;
      return {
        contextUrl: null,
        documentUrl: resource,
        document: {
          "@context": [
            "https://www.w3.org/ns/activitystreams",
            {
              as: {
                "@id": "https://www.w3.org/ns/activitystreams#",
                "@prefix": true,
              },
              actorRef0: { "@id": "as:actor", "@type": "@id" },
              actorRef1: { "@id": "as:actor", "@type": "@id" },
              targetRef0: { "@id": "as:target", "@type": "@id" },
              targetRef1: { "@id": "as:target", "@type": "@id" },
              objectRef0: { "@id": "as:object", "@type": "@id" },
              objectRef1: { "@id": "as:object", "@type": "@id" },
            },
          ],
        },
      };
    }
    return await mockDocumentLoader(resource, options);
  };

  const activity = await Activity.fromJsonLd(
    {
      "@context": contextUrl,
      type: "Create",
      actorRef0: "ap://did:key:z6Mkabc/actor0",
      actorRef1: "ap://did:key:z6Mkabc/actor1",
      targetRef0: "ap://did:key:z6Mkabc/target0",
      targetRef1: "ap://did:key:z6Mkabc/target1",
      objectRef0: "https://example.com/objects/0",
      objectRef1: "https://example.com/objects/1",
    },
    { documentLoader: mockDocumentLoader, contextLoader },
  );

  await activity.toJsonLd({ contextLoader });

  ok(contextLoads <= 5);
});

test("fromJsonLd() falls back when portable IRI cache merge fails", async () => {
  const contextUrl = "https://example.com/contexts/failing-cache-merge";
  let contextLoads = 0;
  const contextLoader: DocumentLoader = async (
    resource: string,
    options,
  ): Promise<RemoteDocument> => {
    if (resource === contextUrl) {
      contextLoads++;
      if (contextLoads > 1) throw new Error("merge context unavailable");
      return {
        contextUrl: null,
        documentUrl: resource,
        document: {
          "@context": [
            "https://www.w3.org/ns/activitystreams",
            {
              "@vocab": "https://example.com/ns#",
              extraRef: { "@type": "@id" },
            },
          ],
        },
      };
    }
    return await mockDocumentLoader(resource, options);
  };

  const note = await Note.fromJsonLd(
    {
      "@context": contextUrl,
      type: "Note",
      id: "ap://did:key:z6Mkabc/objects/1",
      extraRef: "ap://did:key:z6Mkabc/extra",
    },
    { documentLoader: mockDocumentLoader, contextLoader },
  );

  const jsonLd = (await note.toJsonLd({
    contextLoader: mockDocumentLoader,
  })) as Record<string, unknown>;

  deepStrictEqual(jsonLd.type, "Note");
  deepStrictEqual(jsonLd.id, "ap+ef61://did:key:z6Mkabc/objects/1");
});

test("fromJsonLd() formats portable IRIs in scalar URL values", async () => {
  const note = await Note.fromJsonLd(
    {
      "@context": [
        "https://www.w3.org/ns/activitystreams",
        "https://gotosocial.org/ns",
        { quoteUrl: "as:quoteUrl" },
      ],
      type: "Note",
      id: "https://example.com/notes/1",
      quoteUrl: "ap://did:key:z6Mkabc/objects/1",
    },
    { documentLoader: mockDocumentLoader, contextLoader: mockDocumentLoader },
  );

  deepStrictEqual(
    note.quoteUrl,
    new URL("ap+ef61://did%3Akey%3Az6Mkabc/objects/1"),
  );
  const jsonLd = (await note.toJsonLd({
    contextLoader: mockDocumentLoader,
  })) as Record<string, unknown>;
  deepStrictEqual(jsonLd.quoteUrl, "ap+ef61://did:key:z6Mkabc/objects/1");
});

test("fromJsonLd() formats portable IRIs in URL value lists", async () => {
  const note = await Note.fromJsonLd(
    {
      "@context": [
        "https://www.w3.org/ns/activitystreams",
        "https://gotosocial.org/ns",
        { quoteUrl: "as:quoteUrl" },
      ],
      type: "Note",
      id: "https://example.com/notes/1",
      quoteUrl: {
        "@list": [{ "@value": "ap://did:key:z6Mkabc/objects/1" }],
      },
    },
    { documentLoader: mockDocumentLoader, contextLoader: mockDocumentLoader },
  );

  deepStrictEqual(
    note.quoteUrl,
    new URL("ap+ef61://did%3Akey%3Az6Mkabc/objects/1"),
  );
  const jsonLd = (await note.toJsonLd({
    contextLoader: mockDocumentLoader,
  })) as Record<string, unknown>;
  deepStrictEqual(jsonLd.quoteUrl, {
    "@list": ["ap+ef61://did:key:z6Mkabc/objects/1"],
  });
});

test({
  name: "Activity.getObject()",
  permissions: { env: true, read: true },
  async fn() {
    const activity = new Activity({
      object: new URL("https://example.com/announce"),
    });
    const announce = await activity.getObject({
      documentLoader: mockDocumentLoader,
      contextLoader: mockDocumentLoader,
    });
    assertInstanceOf(announce, Announce);
    deepStrictEqual(announce.id, new URL("https://example.com/announce"));

    const object = await announce.getObject();
    assertInstanceOf(object, Object);
    deepStrictEqual(object.id, new URL("https://example.com/object"));
    deepStrictEqual(object.name, "Fetched object");

    // Is hydration applied to toJsonLd()?
    const jsonLd = await activity.toJsonLd();
    deepStrictEqual(jsonLd, {
      "@context": [
        "https://www.w3.org/ns/activitystreams",
        "https://w3id.org/security/v1",
        "https://w3id.org/security/data-integrity/v1",
        "https://gotosocial.org/ns",
        CONTEXT_HISTORY_CONTEXT,
      ],
      type: "Activity",
      object: {
        id: "https://example.com/announce",
        type: "Announce",
        object: {
          type: "Object",
          id: "https://example.com/object",
          name: "Fetched object",
        },
      },
    });

    const activity2 = new Activity({
      object: new URL("https://example.com/not-found"),
    });
    deepStrictEqual(
      await activity2.getObject({
        documentLoader: mockDocumentLoader,
        contextLoader: mockDocumentLoader,
        suppressError: true,
      }),
      null,
    );

    const activity3 = await Activity.fromJsonLd({
      "@context": "https://www.w3.org/ns/activitystreams",
      type: "Create",
      object: {
        "@context": "https://www.w3.org/ns/activitystreams",
        type: "Note",
        content: "Hello world",
      },
    });
    const object3 = await activity3.getObject();
    assertInstanceOf(object3, Note);
    deepStrictEqual(await object3.toJsonLd(), {
      "@context": "https://www.w3.org/ns/activitystreams",
      type: "Note",
      content: "Hello world",
    });
  },
});
test({
  name: "Announce.getObject() logs suppressed failures as warnings",
  permissions: { env: true, read: true },
  async fn() {
    const records: LogRecord[] = [];
    const notFoundUrl = "https://example.com/suppressed-not-found";
    const invalidObjectUrl = "https://example.com/invalid-object";

    await reset();
    fetchMock.spyGlobal();

    try {
      await configure({
        sinks: {
          buffer(record: LogRecord): void {
            records.push(record);
          },
        },
        filters: {},
        loggers: [{ category: [], sinks: ["buffer"] }],
      });

      fetchMock.get(notFoundUrl, { status: 404 });

      const suppressedFetch = new Announce({
        object: new URL(notFoundUrl),
      });
      deepStrictEqual(
        await suppressedFetch.getObject({ suppressError: true }),
        null,
      );
      ok(
        records.some(
          (record) =>
            record.level === "warning" &&
            record.rawMessage ===
              "Failed to fetch document: {status} {url} {headers}",
        ),
      );
      ok(
        records.some(
          (record) =>
            record.level === "warning" &&
            record.rawMessage === "Failed to fetch {url}: {error}",
        ),
      );
      deepStrictEqual(
        records.some(
          (record) =>
            record.level === "error" &&
            (record.rawMessage ===
              "Failed to fetch document: {status} {url} {headers}" ||
              record.rawMessage === "Failed to fetch {url}: {error}"),
        ),
        false,
      );

      records.length = 0;

      const unsuppressedFetch = new Announce({
        object: new URL(notFoundUrl),
      });
      await rejects(() => unsuppressedFetch.getObject(), FetchError);
      ok(
        records.some(
          (record) =>
            record.level === "error" &&
            record.rawMessage ===
              "Failed to fetch document: {status} {url} {headers}",
        ),
      );

      records.length = 0;

      // oxlint-disable-next-line eslint/require-await
      const invalidDocumentLoader: DocumentLoader = async (url) => ({
        contextUrl: null,
        documentUrl: url,
        document: null,
      });

      const suppressedParsing = new Announce({
        object: new URL(invalidObjectUrl),
      });
      deepStrictEqual(
        await suppressedParsing.getObject({
          documentLoader: invalidDocumentLoader,
          suppressError: true,
        }),
        null,
      );
      ok(
        records.some(
          (record) =>
            record.level === "warning" &&
            record.rawMessage === "Failed to parse {url}: {error}",
        ),
      );
      deepStrictEqual(
        records.some(
          (record) =>
            record.level === "error" &&
            record.rawMessage === "Failed to parse {url}: {error}",
        ),
        false,
      );

      records.length = 0;

      const unsuppressedParsing = new Announce({
        object: new URL(invalidObjectUrl),
      });
      await rejects(
        () =>
          unsuppressedParsing.getObject({
            documentLoader: invalidDocumentLoader,
          }),
        TypeError,
      );
    } finally {
      fetchMock.hardReset();
      await reset();
    }
  },
});

test("Activity.getObject() fetches canonical portable IRIs", async () => {
  const fetchedUrls: string[] = [];
  // oxlint-disable-next-line eslint/require-await
  const documentLoader: DocumentLoader = async (url) => {
    fetchedUrls.push(url);
    return {
      contextUrl: null,
      documentUrl: url,
      document: {
        "@context": "https://www.w3.org/ns/activitystreams",
        id: url,
        type: "Note",
        content: "Fetched portable object",
      },
    };
  };
  const activity = await Activity.fromJsonLd(
    {
      "@context": "https://www.w3.org/ns/activitystreams",
      type: "Create",
      object: "ap://did:key:z6Mkabc/objects/1",
    },
    { documentLoader, contextLoader: mockDocumentLoader },
  );

  const object = await activity.getObject({
    documentLoader,
    contextLoader: mockDocumentLoader,
    // oxlint-disable-next-line eslint/require-await
    verifyPortableObject: async () => ({ verified: true }),
  });

  assertInstanceOf(object, Note);
  deepStrictEqual(fetchedUrls, ["ap+ef61://did:key:z6Mkabc/objects/1"]);
});

test({
  name: "Activity.getObjects()",
  permissions: { env: true, read: true },
  async fn() {
    const activity = new Activity({
      objects: [
        new URL("https://example.com/object"),
        new Object({
          name: "Second object",
        }),
      ],
    });
    const objects = await Array.fromAsync(
      activity.getObjects({
        documentLoader: mockDocumentLoader,
        contextLoader: mockDocumentLoader,
      }),
    );
    deepStrictEqual(objects.length, 2);
    assertInstanceOf(objects[0], Object);
    deepStrictEqual(objects[0].id, new URL("https://example.com/object"));
    deepStrictEqual(objects[0].name, "Fetched object");
    assertInstanceOf(objects[1], Object);
    deepStrictEqual(objects[1].name, "Second object");

    const activity2 = new Activity({
      objects: [
        new URL("https://example.com/not-found"),
        new Object({
          name: "Second object",
        }),
      ],
    });
    const objects2 = await Array.fromAsync(
      activity2.getObjects({
        documentLoader: mockDocumentLoader,
        contextLoader: mockDocumentLoader,
        suppressError: true,
      }),
    );
    deepStrictEqual(objects2.length, 1);
    assertInstanceOf(objects2[0], Object);
    deepStrictEqual(objects2[0].name, "Second object");
  },
});

// The alias is inherited during initial expansion, but is unavailable when
// an embedded value is reparsed standalone from the cached JSON-LD.
function embeddedPropertyDocument(property: "attachment" | "object") {
  const context = "https://www.w3.org/ns/activitystreams";
  return {
    "@context": context,
    type: property === "attachment" ? "Note" : "Create",
    [property]: [
      { "@context": context, type: "Image", name: "Cached image" },
      { "@context": context, type: "Image", name: "Other cached image" },
      { type: "Image", name: "Decoded image" },
    ],
  };
}

test("Note.getAttachments() reuses the contexts loaded while decoding", async () => {
  const note = await Note.fromJsonLd(embeddedPropertyDocument("attachment"));
  let calls = 0;
  const contextLoader = () => {
    calls++;
    return Promise.reject(new Error("Context loader failed"));
  };
  // Matching the cached JSON-LD needs only the contexts that decoding loaded,
  // so a loader that would fail is not called:
  for (const suppressError of [false, true]) {
    const attachments: (Object | Link | PropertyValue)[] =
      await Array.fromAsync(
        note.getAttachments({ contextLoader, suppressError }),
      );
    deepStrictEqual(
      attachments.map((attachment) => attachment.name),
      ["Cached image", "Other cached image", "Decoded image"],
    );
  }
  deepStrictEqual(calls, 0);
});

test("Activity.getObject() reuses the contexts loaded while decoding", async () => {
  const activity = await Activity.fromJsonLd(
    embeddedPropertyDocument("object"),
  );
  let calls = 0;
  const contextLoader = () => {
    calls++;
    return Promise.reject(new Error("Context loader failed"));
  };
  for (const suppressError of [false, true]) {
    const object = await activity.getObject({ contextLoader, suppressError });
    assertInstanceOf(object, Image);
    deepStrictEqual(object.name, "Cached image");
  }
  deepStrictEqual(calls, 0);
});

test("Activity.clone()", async () => {
  const activity = new Activity({
    actor: new Person({
      name: "John Doe",
    }),
    object: new Object({
      name: "Test",
    }),
    name: "Test",
    summary: "Test",
  });
  const clone = activity.clone({
    object: new Object({
      name: "Modified",
    }),
    summary: "Modified",
  });
  deepStrictEqual((await activity.getActor())?.name, "John Doe");
  deepStrictEqual((await clone.getActor())?.name, "John Doe");
  deepStrictEqual((await activity.getObject())?.name, "Test");
  deepStrictEqual((await clone.getObject())?.name, "Modified");
  deepStrictEqual(activity.name, "Test");
  deepStrictEqual(clone.name, "Test");
  deepStrictEqual(activity.summary, "Test");
  deepStrictEqual(clone.summary, "Modified");

  throws(
    () => activity.clone({ summary: "singular", summaries: ["plural"] }),
    TypeError,
  );
});

test("Question.voters", async () => {
  const question = new Question({
    voters: 123,
  });
  const json = await question.toJsonLd({ format: "compact" });
  ok(typeof json === "object" && json != null);
  ok("votersCount" in json);
  deepStrictEqual((json as Record<string, unknown>)["votersCount"], 123);
});

test({
  name: "Deno.inspect(Object)",
  ignore: !("Deno" in globalThis),
  fn() {
    const obj = new Object({
      id: new URL("https://example.com/"),
      attribution: new URL("https://example.com/foo"),
      name: "Test",
      contents: [
        new LanguageString("Hello", "en"),
        new LanguageString("你好", "zh"),
      ],
    });
    deepStrictEqual(
      Deno.inspect(obj, { colors: false, sorted: true, compact: false }),
      "Deno" in globalThis
        ? "Object {\n" +
            '  attribution: URL "https://example.com/foo",\n' +
            "  contents: [\n" +
            '    <en> "Hello",\n' +
            '    <zh> "你好"\n' +
            "  ],\n" +
            '  id: URL "https://example.com/",\n' +
            '  name: "Test"\n' +
            "}"
        : "Object {\n" +
            "  attribution: URL 'https://example.com/foo',\n" +
            "  contents: [\n" +
            "    <en> 'Hello',\n" +
            "    <zh> '你好'\n" +
            "  ],\n" +
            "  id: URL 'https://example.com/',\n" +
            "  name: 'Test'\n" +
            "}",
    );
  },
});

test("inspecting an object prints portable IRIs in their canonical form", () => {
  const did = "did:key:z6MkrJVnaZkeFzdQyMZu1cgjg7k1pZZ6pvBQ7XJPt4swbTQ2";
  const obj = new Object({
    id: parseIri(`ap://${did}/note`),
    attribution: parseIri(`ap://${did}/actor`),
  });
  const inspected = [inspect(obj, { colors: false })];
  if ("Deno" in globalThis) {
    inspected.push(Deno.inspect(obj, { colors: false }));
  }
  for (const text of inspected) {
    ok(text.includes(`ap+ef61://${did}/note`), text);
    ok(text.includes(`ap+ef61://${did}/actor`), text);
    ok(!text.includes("%3A"), text);
  }
  // A URL that cannot be formatted as an IRI does not break inspection:
  const malformed = new Object({ id: new URL("ap://not-a-did/note") });
  ok(inspect(malformed).includes("ap://not-a-did/note"));
});

test("actors preserve unsupported inline keys in the original JSON-LD", async () => {
  const options = {
    contextLoader: mockDocumentLoader,
    documentLoader: mockDocumentLoader,
  };
  const { publicKey } = (await crypto.subtle.generateKey(
    { name: "Ed25519" },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const actorId = "https://example.com/actor";
  const supported = {
    "@context": "https://w3id.org/security/multikey/v1",
    id: `${actorId}#current`,
    type: "Multikey",
    controller: actorId,
    publicKeyMultibase: await exportMultibaseKey(publicKey),
  };
  const unsupported = {
    ...supported,
    id: `${actorId}#future`,
    // The ML-DSA-44 multicodec prefix with synthetic key bytes.
    publicKeyMultibase: "ukCQA",
  };
  const reference = `${actorId}#reference`;
  const context = [
    "https://www.w3.org/ns/activitystreams",
    "https://w3id.org/security/multikey/v1",
    "https://www.w3.org/ns/did/v1",
  ];
  for (const cls of [
    vocab.Application,
    vocab.Group,
    vocab.Organization,
    Person,
    vocab.Service,
  ]) {
    for (const keys of [
      [unsupported, supported],
      [supported, unsupported],
      [null, unsupported, supported],
      [supported, null, unsupported],
      [unsupported, null, supported],
      [[], unsupported, supported],
      [[null, unsupported], [[supported]]],
      [[[supported]], [], [unsupported, null]],
    ]) {
      const input = {
        "@context": context,
        id: actorId,
        type: cls.typeId.href,
        assertionMethod: [...keys, reference],
      };
      const actor = await cls.fromJsonLd(input, options);
      strictEqual(hasOmittedAssertionMethod(actor), true);
      strictEqual(hasOmittedAssertionMethod({ ...actor }), false);
      deepStrictEqual(actor.assertionMethodIds, [
        new URL(supported.id),
        new URL(reference),
      ]);
      strictEqual(
        (await actor.getAssertionMethod(options))?.id?.href,
        supported.id,
      );
      deepStrictEqual(await actor.toJsonLd(options), input);
      const methods = await Array.fromAsync(
        actor.getAssertionMethods({ ...options, suppressError: true }),
      );
      deepStrictEqual(
        methods.map((key) => key.id?.href),
        [supported.id],
      );
    }
  }
  const second = { ...supported, id: `${actorId}#second` };
  for (const assertionMethod of [
    [unsupported, supported, second],
    [{ "@set": [unsupported, supported] }, second],
    [{ "@set": [[null, unsupported], [supported]] }, second],
    [
      { "@context": { keySet: "@set" }, keySet: [unsupported, supported] },
      second,
    ],
    [
      unsupported,
      {
        "@set": [{ ...unsupported, id: `${actorId}#other` }, supported],
      },
      second,
    ],
  ]) {
    const input = {
      "@context": context,
      id: actorId,
      type: "Person",
      assertionMethod,
    };
    const actor = await Person.fromJsonLd(input, options);
    deepStrictEqual(actor.assertionMethodIds, [
      new URL(supported.id),
      new URL(second.id),
    ]);
    strictEqual(
      (await actor.getAssertionMethod(options))?.id?.href,
      supported.id,
    );
    const methods = await Array.fromAsync(actor.getAssertionMethods(options));
    deepStrictEqual(
      methods.map((key) => key.id?.href),
      [supported.id, second.id],
    );
    deepStrictEqual(await actor.toJsonLd(options), input);
  }
  await rejects(
    vocab.Multikey.fromJsonLd({ ...unsupported, "@context": context }, options),
    new TypeError("Unsupported key type: 0x1210"),
  );
  await rejects(
    vocab.DataIntegrityProof.fromJsonLd(
      {
        "@context": [...context, "https://w3id.org/security/data-integrity/v1"],
        type: "DataIntegrityProof",
        verificationMethod: unsupported,
      },
      options,
    ),
    new TypeError("Unsupported key type: 0x1210"),
  );
  await rejects(
    Person.fromJsonLd(
      {
        "@context": context,
        id: actorId,
        type: "Person",
        assertionMethod: [{ ...supported, publicKeyMultibase: "uhSQA" }],
      },
      options,
    ),
  );
});

test("Person.fromJsonLd()", async () => {
  const person = await Person.fromJsonLd(
    {
      "@context": [
        "https://www.w3.org/ns/activitystreams",
        "https://w3id.org/security/v1",
      ],
      "id": "https://todon.eu/users/hongminhee",
      "publicKey": {
        "id": "https://todon.eu/users/hongminhee#main-key",
        "owner": "https://todon.eu/users/hongminhee",
        // cSpell: disable
        "publicKeyPem":
          "-----BEGIN PUBLIC KEY-----\n" +
          "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAxsRuvCkgJtflBTl4OVsm\n" +
          "nt/J1mQfZasfJtN33dcZ3d1lJroxmgmMu69zjGEAwkNbMQaWNLqC4eogkJaeJ4RR\n" +
          "5MHYXkL9nNilVoTkjX5BVit3puzs7XJ7WQnKQgQMI+ezn24GHsZ/v1JIo77lerX5\n" +
          "k4HNwTNVt+yaZVQWaOMR3+6FwziQR6kd0VuG9/a9dgAnz2cEoORRC1i4W7IZaB1s\n" +
          "Znh1WbHbevlGd72HSXll5rocPIHn8gq6xpBgpHwRphlRsgn4KHaJ6brXDIJjrnQh\n" +
          "Ie/YUBOGj/ImSEXhRwlFerKsoAVnZ0Hwbfa46qk44TAt8CyoPMWmpK6pt0ng4pQ2\n" +
          "uwIDAQAB\n" +
          "-----END PUBLIC KEY-----\n",
        // cSpell: enable
      },
    },
    {
      documentLoader: mockDocumentLoader,
      contextLoader: mockDocumentLoader,
      baseUrl: new URL("https://todon.eu/"),
    },
  );
  deepStrictEqual(
    person.publicKeyId,
    new URL("https://todon.eu/users/hongminhee#main-key"),
  );
  const publicKey = await person.getPublicKey({
    documentLoader: mockDocumentLoader,
  });
  assertInstanceOf(publicKey, CryptographicKey);
  deepStrictEqual(
    publicKey?.ownerId,
    new URL("https://todon.eu/users/hongminhee"),
  );

  const person2 = await Person.fromJsonLd({
    "@context": [
      "https://www.w3.org/ns/activitystreams",
      {
        alsoKnownAs: {
          "@id": "as:alsoKnownAs",
          "@type": "@id",
        },
      },
    ],
    "type": "Person",
    // cSpell: disable
    "alsoKnownAs": "at://did:plc:x7xdowahlhm5xulzqw4ehv6q",
    // cSpell: enable
  });
  deepStrictEqual(
    person2.aliasId,
    // cSpell: disable
    new URL("at://did%3Aplc%3Ax7xdowahlhm5xulzqw4ehv6q"),
    // cSpell: enable
  );
});

test("Person.toJsonLd()", async () => {
  const person = new Person({
    aliases: [new URL("https://example.com/alias")],
  });
  deepStrictEqual(await person.toJsonLd(), {
    "@context": [
      "https://www.w3.org/ns/activitystreams",
      "https://w3id.org/fep/ef61",
      "https://w3id.org/security/v1",
      "https://w3id.org/security/data-integrity/v1",
      "https://www.w3.org/ns/did/v1",
      "https://w3id.org/security/multikey/v1",
      "https://gotosocial.org/ns",
      "https://w3id.org/fep/7aa9",
      {
        PropertyValue: "schema:PropertyValue",
        alsoKnownAs: {
          "@id": "as:alsoKnownAs",
          "@type": "@id",
        },
        movedTo: {
          "@id": "as:movedTo",
          "@type": "@id",
        },
        discoverable: "toot:discoverable",
        featured: {
          "@id": "toot:featured",
          "@type": "@id",
        },
        featuredCollections: {
          "@id": "https://w3id.org/fep/7aa9#featuredCollections",
          "@type": "@id",
        },
        featuredTags: {
          "@id": "toot:featuredTags",
          "@type": "@id",
        },
        attributionDomains: {
          "@id": "toot:attributionDomains",
          "@container": "@set",
        },
        indexable: "toot:indexable",
        _misskey_followedMessage: "misskey:_misskey_followedMessage",
        isCat: "misskey:isCat",
        manuallyApprovesFollowers: "as:manuallyApprovesFollowers",
        memorial: "toot:memorial",
        misskey: "https://misskey-hub.net/ns#",
        schema: "http://schema.org#",
        suspended: "toot:suspended",
        toot: "http://joinmastodon.org/ns#",
        value: "schema:value",
        Emoji: "toot:Emoji",
      },
      CONTEXT_HISTORY_CONTEXT,
    ],
    alsoKnownAs: "https://example.com/alias",
    type: "Person",
  });
});

test("Tombstone.toJsonLd() serializes formerType", async () => {
  const deleted = Temporal.Instant.from("2024-01-15T00:00:00Z");
  const tombstone = new Tombstone({
    id: new URL("https://example.com/users/alice"),
    formerType: Person,
    deleted,
  });

  deepStrictEqual(
    await tombstone.toJsonLd({ contextLoader: mockDocumentLoader }),
    {
      "@context": [
        "https://www.w3.org/ns/activitystreams",
        "https://w3id.org/security/data-integrity/v1",
        "https://gotosocial.org/ns",
        CONTEXT_HISTORY_CONTEXT,
      ],
      id: "https://example.com/users/alice",
      type: "Tombstone",
      formerType: "as:Person",
      deleted: "2024-01-15T00:00:00Z",
    },
  );

  const expanded = (await tombstone.toJsonLd({
    format: "expand",
    contextLoader: mockDocumentLoader,
  })) as Record<string, unknown>[];
  deepStrictEqual(expanded, [
    {
      "@id": "https://example.com/users/alice",
      "@type": ["https://www.w3.org/ns/activitystreams#Tombstone"],
      "https://www.w3.org/ns/activitystreams#formerType": [
        {
          "@id": "https://www.w3.org/ns/activitystreams#Person",
        },
      ],
      "https://www.w3.org/ns/activitystreams#deleted": [
        {
          "@type": "http://www.w3.org/2001/XMLSchema#dateTime",
          "@value": "2024-01-15T00:00:00Z",
        },
      ],
    },
  ]);
});

test("Tombstone.fromJsonLd() restores formerType", async () => {
  const tombstone = await Tombstone.fromJsonLd(
    {
      "@context": [
        "https://www.w3.org/ns/activitystreams",
        "https://w3id.org/security/data-integrity/v1",
        "https://gotosocial.org/ns",
      ],
      id: "https://example.com/users/alice",
      type: "Tombstone",
      formerType: "as:Person",
      deleted: "2024-01-15T00:00:00Z",
    },
    {
      contextLoader: mockDocumentLoader,
    },
  );

  deepStrictEqual(tombstone.formerType, Person);
  deepStrictEqual(tombstone.formerTypes, [Person]);
  deepStrictEqual(
    tombstone.deleted,
    Temporal.Instant.from("2024-01-15T00:00:00Z"),
  );
});

test("Tombstone.fromJsonLd() ignores unknown formerType values", async () => {
  const records: LogRecord[] = [];
  await reset();
  try {
    await configure({
      sinks: {
        buffer(record: LogRecord): void {
          records.push(record);
        },
      },
      filters: {},
      loggers: [{ category: [], sinks: ["buffer"] }],
    });

    const tombstone = await Tombstone.fromJsonLd({
      "@id": "https://example.com/users/alice",
      "@type": ["https://www.w3.org/ns/activitystreams#Tombstone"],
      "https://www.w3.org/ns/activitystreams#formerType": [
        {
          "@id": "https://example.com/ns#Widget",
        },
      ],
      "https://www.w3.org/ns/activitystreams#deleted": [
        {
          "@type": "http://www.w3.org/2001/XMLSchema#dateTime",
          "@value": "2024-01-15T00:00:00Z",
        },
      ],
    });

    deepStrictEqual(tombstone.formerTypes, []);
    deepStrictEqual(
      tombstone.deleted,
      Temporal.Instant.from("2024-01-15T00:00:00Z"),
    );
    deepStrictEqual(
      records.some(
        (record) =>
          record.rawMessage ===
            "Ignoring unknown vocabulary entity type reference: {typeId}" &&
          record.properties.typeId === "https://example.com/ns#Widget",
      ),
      true,
    );
  } finally {
    await reset();
  }
});

test("Tombstone.fromJsonLd() ignores malformed formerType values", async () => {
  const tombstone = await Tombstone.fromJsonLd({
    "@id": "https://example.com/users/alice",
    "@type": ["https://www.w3.org/ns/activitystreams#Tombstone"],
    "https://www.w3.org/ns/activitystreams#formerType": [
      {
        "@value": "Widget",
      },
    ],
    "https://www.w3.org/ns/activitystreams#deleted": [
      {
        "@type": "http://www.w3.org/2001/XMLSchema#dateTime",
        "@value": "2024-01-15T00:00:00Z",
      },
    ],
  });

  deepStrictEqual(tombstone.formerTypes, []);
  deepStrictEqual(
    tombstone.deleted,
    Temporal.Instant.from("2024-01-15T00:00:00Z"),
  );
});

test("Endpoints.toJsonLd() omits type", async () => {
  const ep = new Endpoints({
    sharedInbox: new URL("https://example.com/inbox"),
  });

  // Compact heuristic path (format == null)
  const compact = (await ep.toJsonLd()) as Record<string, unknown>;
  ok(!("type" in compact), "compact heuristic output should not have 'type'");
  deepStrictEqual(compact["sharedInbox"], "https://example.com/inbox");
  deepStrictEqual(compact["@context"], "https://www.w3.org/ns/activitystreams");

  // Expanded format
  const expanded = (await ep.toJsonLd({
    format: "expand",
    contextLoader: mockDocumentLoader,
  })) as Record<string, unknown>[];
  ok(!("@type" in expanded[0]), "expanded output should not have '@type'");

  // Compact via JSON-LD library
  const compactLib = (await ep.toJsonLd({
    format: "compact",
    contextLoader: mockDocumentLoader,
  })) as Record<string, unknown>;
  ok(
    !("type" in compactLib),
    "compact (library) output should not have 'type'",
  );

  // Round-trip: compact heuristic → fromJsonLd → compare
  const restored = await Endpoints.fromJsonLd(compact, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });
  deepStrictEqual(restored, ep);
});

test("Endpoints.uploadMedia round-trips", async () => {
  const ep = new Endpoints({
    uploadMedia: new URL("https://example.com/users/alice/media"),
  });
  deepStrictEqual(
    ep.uploadMedia?.href,
    "https://example.com/users/alice/media",
  );

  const compact = (await ep.toJsonLd()) as Record<string, unknown>;
  deepStrictEqual(
    compact["uploadMedia"],
    "https://example.com/users/alice/media",
  );

  // Round-trip through every format under the standard AS term.
  for (const format of [undefined, "compact" as const, "expand" as const]) {
    const jsonLd = await ep.toJsonLd({
      format,
      contextLoader: mockDocumentLoader,
    });
    const restored = await Endpoints.fromJsonLd(jsonLd, {
      documentLoader: mockDocumentLoader,
      contextLoader: mockDocumentLoader,
    });
    deepStrictEqual(
      restored.uploadMedia?.href,
      "https://example.com/users/alice/media",
      `round-trip failed for format=${format ?? "heuristic"}`,
    );
  }
});

test("Source.toJsonLd() omits type", async () => {
  const src = new Source({
    content: "Hello, world!",
    mediaType: "text/plain",
  });

  // Compact heuristic path (format == null)
  const compact = (await src.toJsonLd()) as Record<string, unknown>;
  ok(!("type" in compact), "compact heuristic output should not have 'type'");
  deepStrictEqual(compact["mediaType"], "text/plain");

  // Expanded format
  const expanded = (await src.toJsonLd({
    format: "expand",
    contextLoader: mockDocumentLoader,
  })) as Record<string, unknown>[];
  ok(!("@type" in expanded[0]), "expanded output should not have '@type'");

  // Round-trip: compact heuristic → fromJsonLd → compare
  const restored = await Source.fromJsonLd(compact, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });
  deepStrictEqual(restored, src);
});

test("Endpoints.fromJsonLd() accepts input with @type (backward compat)", async () => {
  // Older Fedify instances may still send @type for Endpoints
  const ep = await Endpoints.fromJsonLd(
    {
      "@context": "https://www.w3.org/ns/activitystreams",
      "type": "as:Endpoints",
      "sharedInbox": "https://example.com/inbox",
    },
    {
      documentLoader: mockDocumentLoader,
      contextLoader: mockDocumentLoader,
    },
  );
  assertInstanceOf(ep, Endpoints);
  deepStrictEqual(ep.sharedInbox?.href, "https://example.com/inbox");
});

test("Source.fromJsonLd() accepts input with @type (backward compat)", async () => {
  const src = await Source.fromJsonLd(
    {
      "@context": "https://www.w3.org/ns/activitystreams",
      "type": "as:Source",
      "content": "Hello",
      "mediaType": "text/plain",
    },
    {
      documentLoader: mockDocumentLoader,
      contextLoader: mockDocumentLoader,
    },
  );
  assertInstanceOf(src, Source);
  deepStrictEqual(src.content, "Hello");
  deepStrictEqual(src.mediaType, "text/plain");
});

test("Endpoints with all properties set omits type", async () => {
  const ep = new Endpoints({
    proxyUrl: new URL("https://example.com/proxy"),
    oauthAuthorizationEndpoint: new URL("https://example.com/oauth/authorize"),
    oauthTokenEndpoint: new URL("https://example.com/oauth/token"),
    provideClientKey: new URL("https://example.com/provide-key"),
    signClientKey: new URL("https://example.com/sign-key"),
    sharedInbox: new URL("https://example.com/inbox"),
    uploadMedia: new URL("https://example.com/upload-media"),
  });

  // Compact heuristic path
  const compact = (await ep.toJsonLd()) as Record<string, unknown>;
  ok(!("type" in compact), "compact output should not have 'type'");
  deepStrictEqual(compact["proxyUrl"], "https://example.com/proxy");
  deepStrictEqual(
    compact["oauthAuthorizationEndpoint"],
    "https://example.com/oauth/authorize",
  );
  deepStrictEqual(
    compact["oauthTokenEndpoint"],
    "https://example.com/oauth/token",
  );
  deepStrictEqual(
    compact["provideClientKey"],
    "https://example.com/provide-key",
  );
  deepStrictEqual(compact["signClientKey"], "https://example.com/sign-key");
  deepStrictEqual(compact["sharedInbox"], "https://example.com/inbox");
  deepStrictEqual(compact["uploadMedia"], "https://example.com/upload-media");

  // Round-trip all three formats
  for (const format of [undefined, "compact" as const, "expand" as const]) {
    const jsonLd = await ep.toJsonLd({
      format,
      contextLoader: mockDocumentLoader,
    });
    const restored = await Endpoints.fromJsonLd(jsonLd, {
      documentLoader: mockDocumentLoader,
      contextLoader: mockDocumentLoader,
    });
    deepStrictEqual(
      restored,
      ep,
      `round-trip failed for format=${format ?? "heuristic"}`,
    );
  }
});

test("Empty Endpoints omits type", async () => {
  const ep = new Endpoints({});

  const compact = (await ep.toJsonLd()) as Record<string, unknown>;
  ok(!("type" in compact), "empty compact output should not have 'type'");

  const expanded = (await ep.toJsonLd({
    format: "expand",
    contextLoader: mockDocumentLoader,
  })) as Record<string, unknown>[];
  ok(
    !("@type" in (expanded[0] ?? {})),
    "empty expanded output should not have '@type'",
  );
});

test("Empty Source omits type", async () => {
  const src = new Source({});

  const compact = (await src.toJsonLd()) as Record<string, unknown>;
  ok(!("type" in compact), "empty compact output should not have 'type'");

  const expanded = (await src.toJsonLd({
    format: "expand",
    contextLoader: mockDocumentLoader,
  })) as Record<string, unknown>[];
  ok(
    !("@type" in (expanded[0] ?? {})),
    "empty expanded output should not have '@type'",
  );
});

test("Person.toJsonLd() embeds Endpoints without type", async () => {
  const person = new Person({
    id: new URL("https://example.com/person/1"),
    endpoints: new Endpoints({
      sharedInbox: new URL("https://example.com/inbox"),
    }),
  });

  // Compact heuristic path (the real-world code path)
  const compact = (await person.toJsonLd()) as Record<string, unknown>;
  const endpoints = compact["endpoints"] as Record<string, unknown>;
  ok(endpoints != null, "endpoints should be present");
  ok(!("type" in endpoints), "embedded endpoints should not have 'type'");
  deepStrictEqual(endpoints["sharedInbox"], "https://example.com/inbox");

  // Round-trip
  const restored = await Person.fromJsonLd(compact, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });
  deepStrictEqual(restored.id, person.id);
  deepStrictEqual(
    restored.endpoints?.sharedInbox,
    person.endpoints?.sharedInbox,
  );

  // Expanded format
  const expanded = (await person.toJsonLd({
    format: "expand",
    contextLoader: mockDocumentLoader,
  })) as Record<string, unknown>[];
  const expandedEndpoints = (
    expanded[0]["https://www.w3.org/ns/activitystreams#endpoints"] as Record<
      string,
      unknown
    >[]
  )?.[0];
  ok(expandedEndpoints != null, "expanded endpoints should be present");
  ok(
    !("@type" in expandedEndpoints),
    "expanded embedded endpoints should not have '@type'",
  );

  // Expanded round-trip
  const restored2 = await Person.fromJsonLd(expanded, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });
  deepStrictEqual(
    restored2.endpoints?.sharedInbox,
    person.endpoints?.sharedInbox,
  );

  // Compact via JSON-LD library
  const compactLib = (await person.toJsonLd({
    format: "compact",
    contextLoader: mockDocumentLoader,
    context: "https://www.w3.org/ns/activitystreams",
  })) as Record<string, unknown>;
  const endpointsLib = compactLib["endpoints"] as Record<string, unknown>;
  ok(endpointsLib != null, "compact-lib endpoints should be present");
  ok(!("type" in endpointsLib), "compact-lib endpoints should not have 'type'");

  // Compact library round-trip
  const restored3 = await Person.fromJsonLd(compactLib, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });
  deepStrictEqual(
    restored3.endpoints?.sharedInbox,
    person.endpoints?.sharedInbox,
  );
});

test("Object.toJsonLd() embeds Source without type", async () => {
  const obj = new Object({
    id: new URL("https://example.com/object/1"),
    source: new Source({
      content: "Hello, world!",
      mediaType: "text/plain",
    }),
  });

  // Compact heuristic path
  const compact = (await obj.toJsonLd()) as Record<string, unknown>;
  const source = compact["source"] as Record<string, unknown>;
  ok(source != null, "source should be present");
  ok(!("type" in source), "embedded source should not have 'type'");
  deepStrictEqual(source["mediaType"], "text/plain");

  // Round-trip
  const restored = await Object.fromJsonLd(compact, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });
  deepStrictEqual(restored.source?.content, "Hello, world!");
  deepStrictEqual(restored.source?.mediaType, "text/plain");
});

test("Person.fromJsonLd() with Mastodon-style endpoints (no type)", async () => {
  // Mastodon serializes endpoints without a type field
  const person = await Person.fromJsonLd(
    {
      "@context": [
        "https://www.w3.org/ns/activitystreams",
        "https://w3id.org/security/v1",
      ],
      "id": "https://mastodon.social/users/testuser",
      "type": "Person",
      "preferredUsername": "testuser",
      "inbox": "https://mastodon.social/users/testuser/inbox",
      "outbox": "https://mastodon.social/users/testuser/outbox",
      "endpoints": {
        "sharedInbox": "https://mastodon.social/inbox",
      },
    },
    {
      documentLoader: mockDocumentLoader,
      contextLoader: mockDocumentLoader,
    },
  );
  assertInstanceOf(person, Person);
  deepStrictEqual(
    person.endpoints?.sharedInbox?.href,
    "https://mastodon.social/inbox",
  );
});

test("Person.fromJsonLd() with old Fedify-style endpoints (with type)", async () => {
  // Older Fedify versions serialized endpoints with type: "as:Endpoints"
  const person = await Person.fromJsonLd(
    {
      "@context": [
        "https://www.w3.org/ns/activitystreams",
        "https://w3id.org/security/v1",
      ],
      "id": "https://example.com/users/testuser",
      "type": "Person",
      "endpoints": {
        "type": "as:Endpoints",
        "sharedInbox": "https://example.com/inbox",
      },
    },
    {
      documentLoader: mockDocumentLoader,
      contextLoader: mockDocumentLoader,
    },
  );
  assertInstanceOf(person, Person);
  deepStrictEqual(
    person.endpoints?.sharedInbox?.href,
    "https://example.com/inbox",
  );
});

test("Source with LanguageString content omits type", async () => {
  const src = new Source({
    contents: [
      new LanguageString("Hello", "en"),
      new LanguageString("Bonjour", "fr"),
    ],
    mediaType: "text/plain",
  });

  const compact = (await src.toJsonLd()) as Record<string, unknown>;
  ok(!("type" in compact), "source with LanguageString should not have 'type'");

  // Round-trip
  const restored = await Source.fromJsonLd(compact, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });
  deepStrictEqual(restored, src);
});

test("Cross-format round-trip for Endpoints", async () => {
  const ep = new Endpoints({
    sharedInbox: new URL("https://example.com/inbox"),
    proxyUrl: new URL("https://example.com/proxy"),
  });

  // compact heuristic → expanded → compact heuristic
  const compact1 = await ep.toJsonLd();
  const restored1 = await Endpoints.fromJsonLd(compact1, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });
  const expanded = await restored1.toJsonLd({
    format: "expand",
    contextLoader: mockDocumentLoader,
  });
  const restored2 = await Endpoints.fromJsonLd(expanded, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });
  const compact2 = await restored2.toJsonLd({
    contextLoader: mockDocumentLoader,
  });
  const restored3 = await Endpoints.fromJsonLd(compact2, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });
  deepStrictEqual(restored3, ep);
});

test("Collection.fromJsonLd()", async () => {
  const collection = await Collection.fromJsonLd({
    "@context": [
      "https://www.w3.org/ns/activitystreams",
      "https://w3id.org/fep/5711",
    ],
    "type": "Collection",
    "id": "https://example.com/collection/jzc50wc28l",
    "inboxOf": "https://example.com/person/bup9a8eqm",
  });
  deepStrictEqual(
    collection.id,
    new URL("https://example.com/collection/jzc50wc28l"),
  );
  deepStrictEqual(
    collection.inboxOfId,
    new URL("https://example.com/person/bup9a8eqm"),
  );
});

test("Note.quoteUrl", async () => {
  const note = new Note({
    quoteUrl: new URL("https://example.com/object"),
  });
  const expected = {
    "@context": NOTE_QUOTE_CONTEXT,
    _misskey_quote: "https://example.com/object",
    quoteUri: "https://example.com/object",
    quoteUrl: "https://example.com/object",
    type: "Note",
  };
  deepStrictEqual(await note.toJsonLd(), expected);
  deepStrictEqual(await note.toJsonLd({ format: "compact" }), expected);

  const jsonLd: Record<string, unknown> = {
    "@context": [
      "https://www.w3.org/ns/activitystreams",
      {
        _misskey_quote: "misskey:_misskey_quote",
        fedibird: "http://fedibird.com/ns#",
        misskey: "https://misskey-hub.net/ns#",
        quoteUri: "fedibird:quoteUri",
        quoteUrl: "as:quoteUrl",
      },
    ],
    type: "Note",
    quoteUrl: "https://example.com/object",
    _misskey_quote: "https://example.com/object2",
    quoteUri: "https://example.com/object3",
  };
  const loaded = await Note.fromJsonLd(jsonLd);
  deepStrictEqual(loaded.quoteUrl, new URL("https://example.com/object"));

  delete jsonLd.quoteUrl;
  const loaded2 = await Note.fromJsonLd(jsonLd);
  deepStrictEqual(loaded2.quoteUrl, new URL("https://example.com/object2"));

  delete jsonLd._misskey_quote;
  const loaded3 = await Note.fromJsonLd(jsonLd);
  deepStrictEqual(loaded3.quoteUrl, new URL("https://example.com/object3"));
});

test("Note.quote", async () => {
  const note = new Note({
    quote: new URL("https://example.com/object"),
  });
  const expected = {
    "@context": NOTE_QUOTE_CONTEXT,
    quote: "https://example.com/object",
    type: "Note",
  };
  deepStrictEqual(await note.toJsonLd(), expected);
  deepStrictEqual(await note.toJsonLd({ format: "compact" }), expected);

  const loaded = await Note.fromJsonLd({
    "@context": [
      "https://www.w3.org/ns/activitystreams",
      {
        quote: {
          "@id": "https://w3id.org/fep/044f#quote",
          "@type": "@id",
        },
      },
    ],
    type: "Note",
    quote: "https://example.com/object",
  });
  deepStrictEqual(loaded.quoteId, new URL("https://example.com/object"));
});

test("Note.quoteAuthorization", async () => {
  const note = new Note({
    quoteAuthorization: new URL("https://example.com/authorizations/1"),
  });
  const expected = {
    "@context": NOTE_QUOTE_CONTEXT,
    quoteAuthorization: "https://example.com/authorizations/1",
    type: "Note",
  };
  deepStrictEqual(await note.toJsonLd(), expected);
  deepStrictEqual(await note.toJsonLd({ format: "compact" }), expected);

  const loaded = await Note.fromJsonLd({
    "@context": [
      "https://www.w3.org/ns/activitystreams",
      {
        QuoteAuthorization: "https://w3id.org/fep/044f#QuoteAuthorization",
        quoteAuthorization: {
          "@id": "https://w3id.org/fep/044f#quoteAuthorization",
          "@type": "@id",
        },
      },
    ],
    type: "Note",
    quoteAuthorization: "https://example.com/authorizations/1",
  });
  deepStrictEqual(
    loaded.quoteAuthorizationId,
    new URL("https://example.com/authorizations/1"),
  );

  const loadedFromGoToSocialContext = await Note.fromJsonLd(
    {
      "@context": [
        "https://www.w3.org/ns/activitystreams",
        "https://gotosocial.org/ns",
      ],
      type: "Note",
      quoteAuthorization: "https://example.com/authorizations/2",
    },
    {
      documentLoader: mockDocumentLoader,
      contextLoader: mockDocumentLoader,
    },
  );
  deepStrictEqual(
    loadedFromGoToSocialContext.quoteAuthorizationId,
    new URL("https://example.com/authorizations/2"),
  );
});

test("InteractionPolicy.canQuote", async () => {
  const note = new Note({
    interactionPolicy: new InteractionPolicy({
      canQuote: new InteractionRule({
        automaticApproval: new URL(
          "https://www.w3.org/ns/activitystreams#Public",
        ),
      }),
    }),
  });
  const expected = {
    "@context": NOTE_QUOTE_CONTEXT,
    interactionPolicy: {
      canQuote: {
        automaticApproval: "as:Public",
      },
    },
    type: "Note",
  };
  deepStrictEqual(
    await note.toJsonLd({ contextLoader: mockDocumentLoader }),
    expected,
  );

  const loaded = await Note.fromJsonLd(expected, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });
  deepStrictEqual(
    await loaded.toJsonLd({ contextLoader: mockDocumentLoader }),
    expected,
  );
});

test("InteractionPolicy.canFeature", async () => {
  const person = new Person({
    id: new URL("https://example.com/users/alice"),
    featuredCollections: new URL(
      "https://example.com/users/alice/featured_collections",
    ),
    interactionPolicy: new InteractionPolicy({
      canFeature: new InteractionRule({
        automaticApproval: new URL(
          "https://www.w3.org/ns/activitystreams#Public",
        ),
      }),
    }),
  });
  const expected = {
    "@context": [
      "https://www.w3.org/ns/activitystreams",
      "https://w3id.org/fep/ef61",
      "https://w3id.org/security/v1",
      "https://w3id.org/security/data-integrity/v1",
      "https://www.w3.org/ns/did/v1",
      "https://w3id.org/security/multikey/v1",
      "https://gotosocial.org/ns",
      "https://w3id.org/fep/7aa9",
      {
        Emoji: "toot:Emoji",
        PropertyValue: "schema:PropertyValue",
        _misskey_followedMessage: "misskey:_misskey_followedMessage",
        alsoKnownAs: {
          "@id": "as:alsoKnownAs",
          "@type": "@id",
        },
        discoverable: "toot:discoverable",
        featured: {
          "@id": "toot:featured",
          "@type": "@id",
        },
        featuredCollections: {
          "@id": "https://w3id.org/fep/7aa9#featuredCollections",
          "@type": "@id",
        },
        featuredTags: {
          "@id": "toot:featuredTags",
          "@type": "@id",
        },
        attributionDomains: {
          "@id": "toot:attributionDomains",
          "@container": "@set",
        },
        indexable: "toot:indexable",
        isCat: "misskey:isCat",
        manuallyApprovesFollowers: "as:manuallyApprovesFollowers",
        memorial: "toot:memorial",
        misskey: "https://misskey-hub.net/ns#",
        movedTo: {
          "@id": "as:movedTo",
          "@type": "@id",
        },
        schema: "http://schema.org#",
        suspended: "toot:suspended",
        toot: "http://joinmastodon.org/ns#",
        value: "schema:value",
      },
      CONTEXT_HISTORY_CONTEXT,
    ],
    type: "Person",
    id: "https://example.com/users/alice",
    featuredCollections: "https://example.com/users/alice/featured_collections",
    interactionPolicy: {
      canFeature: {
        automaticApproval: "as:Public",
      },
    },
  };
  deepStrictEqual(
    await person.toJsonLd({ contextLoader: mockDocumentLoader }),
    expected,
  );

  const loaded = await Person.fromJsonLd(expected, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });
  deepStrictEqual(
    loaded.featuredCollectionsId,
    new URL("https://example.com/users/alice/featured_collections"),
  );
  assertInstanceOf(loaded.interactionPolicy, InteractionPolicy);
  assertInstanceOf(loaded.interactionPolicy.canFeature, InteractionRule);
  deepStrictEqual(
    loaded.interactionPolicy.canFeature.automaticApproval,
    new URL("https://www.w3.org/ns/activitystreams#Public"),
  );
  deepStrictEqual(
    await loaded.toJsonLd({ contextLoader: mockDocumentLoader }),
    expected,
  );

  const loadedFromFepContext = await Person.fromJsonLd(
    {
      "@context": [
        "https://www.w3.org/ns/activitystreams",
        "https://gotosocial.org/ns",
        "https://w3id.org/fep/7aa9",
        {
          featuredCollections: {
            "@id": "https://w3id.org/fep/7aa9#featuredCollections",
            "@type": "@id",
          },
        },
      ],
      type: "Person",
      id: "https://example.com/users/alice",
      featuredCollections:
        "https://example.com/users/alice/featured_collections",
    },
    {
      documentLoader: mockDocumentLoader,
      contextLoader: mockDocumentLoader,
    },
  );
  deepStrictEqual(
    loadedFromFepContext.featuredCollectionsId,
    new URL("https://example.com/users/alice/featured_collections"),
  );
});

test("FeaturedCollection.toJsonLd()", async () => {
  const collection = new FeaturedCollection({
    id: new URL("https://example.com/users/alice/featured/1"),
    name: "Cute cats",
    attribution: new URL("https://example.com/users/alice"),
    topic: new Hashtag({ name: "#cats" }),
    discoverable: false,
    totalItems: 1,
  });
  const expected = {
    "@context": FEATURED_COLLECTION_CONTEXT,
    type: "FeaturedCollection",
    id: "https://example.com/users/alice/featured/1",
    attributedTo: "https://example.com/users/alice",
    name: "Cute cats",
    totalItems: 1,
    topic: {
      type: "Hashtag",
      name: "#cats",
    },
    discoverable: false,
  };
  deepStrictEqual(
    await collection.toJsonLd({ contextLoader: mockDocumentLoader }),
    expected,
  );

  const loaded = await FeaturedCollection.fromJsonLd(expected, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });
  assertInstanceOf(loaded, FeaturedCollection);
  deepStrictEqual(loaded.name, "Cute cats");
  deepStrictEqual(
    loaded.attributionId,
    new URL("https://example.com/users/alice"),
  );
  assertInstanceOf(loaded.topic, Hashtag);
  deepStrictEqual(loaded.topic.name, "#cats");
  deepStrictEqual(loaded.discoverable, false);
  deepStrictEqual(loaded.totalItems, 1);
  deepStrictEqual(
    await loaded.toJsonLd({ contextLoader: mockDocumentLoader }),
    expected,
  );
});

test("FeaturedItem.toJsonLd()", async () => {
  const item = new FeaturedItem({
    id: new URL("https://example.com/users/alice/featured/1/items/1"),
    featuredObject: new URL("https://example.com/users/bob"),
    featureAuthorization: new URL("https://example.com/users/bob/stamps/1"),
  });
  const expected = {
    "@context": FEATURE_CONTEXT,
    type: "FeaturedItem",
    id: "https://example.com/users/alice/featured/1/items/1",
    featuredObject: "https://example.com/users/bob",
    featureAuthorization: "https://example.com/users/bob/stamps/1",
  };
  deepStrictEqual(
    await item.toJsonLd({ contextLoader: mockDocumentLoader }),
    expected,
  );

  const loaded = await FeaturedItem.fromJsonLd(expected, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });
  assertInstanceOf(loaded, FeaturedItem);
  deepStrictEqual(
    loaded.featuredObjectId,
    new URL("https://example.com/users/bob"),
  );
  deepStrictEqual(
    loaded.featureAuthorizationId,
    new URL("https://example.com/users/bob/stamps/1"),
  );
});

test("FeatureAuthorization.fromJsonLd()", async () => {
  const jsonLd = {
    "@context": FEATURE_CONTEXT,
    type: "FeatureAuthorization",
    id: "https://example.com/users/bob/stamps/1",
    interactingObject: "https://example.com/users/alice/featured/1",
    interactionTarget: "https://example.com/users/bob",
  };
  const authorization = await FeatureAuthorization.fromJsonLd(jsonLd, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });
  assertInstanceOf(authorization, FeatureAuthorization);
  deepStrictEqual(
    authorization.interactingObjectId,
    new URL("https://example.com/users/alice/featured/1"),
  );
  deepStrictEqual(
    authorization.interactionTargetId,
    new URL("https://example.com/users/bob"),
  );
  deepStrictEqual(
    await authorization.toJsonLd({ contextLoader: mockDocumentLoader }),
    jsonLd,
  );
});

test("FeatureRequest.toJsonLd()", async () => {
  const request = new FeatureRequest({
    id: new URL("https://example.com/users/alice/featured/1/requests/1"),
    object: new URL("https://example.com/users/bob"),
    instrument: new URL("https://example.com/users/alice/featured/1"),
  });
  const expected = {
    "@context": ["https://w3id.org/identity/v1", ...FEATURE_CONTEXT],
    type: "FeatureRequest",
    id: "https://example.com/users/alice/featured/1/requests/1",
    object: "https://example.com/users/bob",
    instrument: "https://example.com/users/alice/featured/1",
  };
  deepStrictEqual(
    await request.toJsonLd({ contextLoader: mockDocumentLoader }),
    expected,
  );

  const loaded = await FeatureRequest.fromJsonLd(expected, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });
  assertInstanceOf(loaded, FeatureRequest);
  deepStrictEqual(loaded.objectId, new URL("https://example.com/users/bob"));
  deepStrictEqual(
    loaded.instrumentId,
    new URL("https://example.com/users/alice/featured/1"),
  );
});

test("QuoteAuthorization.fromJsonLd()", async () => {
  const jsonLd = {
    "@context": [
      "https://www.w3.org/ns/activitystreams",
      "https://w3id.org/security/data-integrity/v1",
      "https://gotosocial.org/ns",
      {
        QuoteAuthorization: "https://w3id.org/fep/044f#QuoteAuthorization",
      },
    ],
    type: "QuoteAuthorization",
    id: "https://example.com/users/alice/stamps/1",
    attributedTo: "https://example.com/users/alice",
    interactingObject: "https://example.com/users/bob/statuses/1",
    interactionTarget: "https://example.com/users/alice/statuses/1",
  };
  const authorization = await QuoteAuthorization.fromJsonLd(jsonLd, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });
  assertInstanceOf(authorization, QuoteAuthorization);
  deepStrictEqual(
    await authorization.toJsonLd({ contextLoader: mockDocumentLoader }),
    jsonLd,
  );

  const loadedFromGoToSocialContext = await QuoteAuthorization.fromJsonLd(
    {
      "@context": [
        "https://www.w3.org/ns/activitystreams",
        "https://gotosocial.org/ns",
      ],
      type: "QuoteAuthorization",
      id: "https://example.com/users/alice/stamps/2",
      attributedTo: "https://example.com/users/alice",
      interactingObject: "https://example.com/users/bob/statuses/2",
      interactionTarget: "https://example.com/users/alice/statuses/2",
    },
    {
      documentLoader: mockDocumentLoader,
      contextLoader: mockDocumentLoader,
    },
  );
  assertInstanceOf(loadedFromGoToSocialContext, QuoteAuthorization);
  deepStrictEqual(
    loadedFromGoToSocialContext.id,
    new URL("https://example.com/users/alice/stamps/2"),
  );
});

test("QuoteRequest.toJsonLd()", async () => {
  const request = new QuoteRequest({
    object: new URL("https://example.com/users/alice/statuses/1"),
    instrument: new Note({
      id: new URL("https://example.com/users/bob/statuses/1"),
      content: "I am quoting alice's post",
      quote: new URL("https://example.com/users/alice/statuses/1"),
    }),
  });
  const expected = {
    "@context": QUOTE_REQUEST_CONTEXT,
    type: "QuoteRequest",
    object: "https://example.com/users/alice/statuses/1",
    instrument: {
      type: "Note",
      id: "https://example.com/users/bob/statuses/1",
      content: "I am quoting alice's post",
      quote: "https://example.com/users/alice/statuses/1",
    },
  };
  deepStrictEqual(
    await request.toJsonLd({ contextLoader: mockDocumentLoader }),
    expected,
  );

  const loaded = await QuoteRequest.fromJsonLd(expected, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });
  assertInstanceOf(loaded, QuoteRequest);
  deepStrictEqual(
    await loaded.toJsonLd({ contextLoader: mockDocumentLoader }),
    expected,
  );

  const loadedFromGoToSocialContext = await QuoteRequest.fromJsonLd(
    {
      "@context": [
        "https://www.w3.org/ns/activitystreams",
        "https://gotosocial.org/ns",
      ],
      type: "QuoteRequest",
      object: "https://example.com/users/alice/statuses/3",
    },
    {
      documentLoader: mockDocumentLoader,
      contextLoader: mockDocumentLoader,
    },
  );
  assertInstanceOf(loadedFromGoToSocialContext, QuoteRequest);
  deepStrictEqual(
    loadedFromGoToSocialContext.objectId,
    new URL("https://example.com/users/alice/statuses/3"),
  );
});

test("Collection.toJsonLd() compacts embedded QuoteRequest", async () => {
  const collection = new Collection({
    items: [
      new QuoteRequest({
        object: new URL("https://example.com/users/alice/statuses/1"),
      }),
    ],
  });
  deepStrictEqual(
    await collection.toJsonLd({ contextLoader: mockDocumentLoader }),
    {
      "@context": [
        "https://www.w3.org/ns/activitystreams",
        "https://w3id.org/security/data-integrity/v1",
        "https://gotosocial.org/ns",
        {
          ChatMessage: "http://litepub.social/ns#ChatMessage",
          Emoji: "toot:Emoji",
          Hashtag: "as:Hashtag",
          QuoteAuthorization: "https://w3id.org/fep/044f#QuoteAuthorization",
          QuoteRequest: "https://w3id.org/fep/044f#QuoteRequest",
          _misskey_quote: "misskey:_misskey_quote",
          fedibird: "http://fedibird.com/ns#",
          misskey: "https://misskey-hub.net/ns#",
          quote: {
            "@id": "https://w3id.org/fep/044f#quote",
            "@type": "@id",
          },
          quoteAuthorization: {
            "@id": "https://w3id.org/fep/044f#quoteAuthorization",
            "@type": "@id",
          },
          quoteUri: "fedibird:quoteUri",
          quoteUrl: "as:quoteUrl",
          sensitive: "as:sensitive",
          toot: "http://joinmastodon.org/ns#",
          votersCount: "toot:votersCount",
          emojiReactions: {
            "@id": "fedibird:emojiReactions",
            "@type": "@id",
          },
        },
        CONTEXT_HISTORY_CONTEXT,
        {
          items: {
            "@id": "https://www.w3.org/ns/activitystreams#items",
            "@type": "@id",
            "@context": null,
          },
        },
      ],
      items: {
        "@context": QUOTE_REQUEST_CONTEXT,
        object: "https://example.com/users/alice/statuses/1",
        type: "QuoteRequest",
      },
      type: "Collection",
    },
  );
});

test("Delete.toJsonLd() compacts embedded QuoteRequest", async () => {
  const activity = new Delete({
    object: new QuoteRequest({
      object: new URL("https://example.com/users/alice/statuses/1"),
    }),
  });
  deepStrictEqual(
    await activity.toJsonLd({ contextLoader: mockDocumentLoader }),
    {
      "@context": DELETE_QUOTE_REQUEST_CONTEXT,
      object: {
        object: "https://example.com/users/alice/statuses/1",
        type: "QuoteRequest",
      },
      type: "Delete",
    },
  );
});

test("Note.quoteUrl (IRI-typed alias terms)", async () => {
  const jsonLd: Record<string, unknown> = {
    "@context": [
      "https://www.w3.org/ns/activitystreams",
      {
        fedibird: "http://fedibird.com/ns#",
        misskey: "https://misskey-hub.net/ns#",
        _misskey_quote: {
          "@id": "misskey:_misskey_quote",
          "@type": "@id",
        },
        quoteUri: {
          "@id": "fedibird:quoteUri",
          "@type": "@id",
        },
      },
    ],
    id: "https://example.com/notes/1",
    type: "Note",
    _misskey_quote: "https://example.com/notes/quoted",
    quoteUri: "https://example.com/notes/quoted2",
  };

  const loaded = await Note.fromJsonLd(jsonLd);
  deepStrictEqual(loaded.quoteUrl, new URL("https://example.com/notes/quoted"));

  delete jsonLd._misskey_quote;
  const loaded2 = await Note.fromJsonLd(jsonLd);
  deepStrictEqual(
    loaded2.quoteUrl,
    new URL("https://example.com/notes/quoted2"),
  );
});

test("Note.quoteUrl (IRI-typed primary term)", async () => {
  const context = [
    "https://www.w3.org/ns/activitystreams",
    {
      misskey: "https://misskey-hub.net/ns#",
      quoteUrl: { "@id": "as:quoteUrl", "@type": "@id" },
      _misskey_quote: "misskey:_misskey_quote",
    },
  ];

  const loaded = await Note.fromJsonLd({
    "@context": context,
    type: "Note",
    quoteUrl: "https://example.com/object",
  });
  deepStrictEqual(loaded.quoteUrl, new URL("https://example.com/object"));

  // An IRI-valued quoteUrl still takes precedence over a plain-string alias:
  const loaded2 = await Note.fromJsonLd({
    "@context": context,
    type: "Note",
    quoteUrl: "https://example.com/object",
    _misskey_quote: "https://example.com/object2",
  });
  deepStrictEqual(loaded2.quoteUrl, new URL("https://example.com/object"));
});

test("Note.quoteUrl (unparsable IRI-valued terms)", async () => {
  const context = [
    "https://www.w3.org/ns/activitystreams",
    {
      misskey: "https://misskey-hub.net/ns#",
      _misskey_quote: { "@id": "misskey:_misskey_quote", "@type": "@id" },
    },
  ];
  for (const quote of [
    { type: "Note", content: "An inlined quote without an id" },
    "_:b0",
    "",
    "notes/relative",
  ]) {
    const loaded = await Note.fromJsonLd({
      "@context": context,
      id: "https://example.com/notes/1",
      type: "Note",
      content: "Hello",
      _misskey_quote: quote,
    });
    deepStrictEqual(loaded.quoteUrl, null, JSON.stringify(quote));
    deepStrictEqual(loaded.content, "Hello");
  }

  const atUri = await Note.fromJsonLd({
    "@context": context,
    type: "Note",
    _misskey_quote: "at://did:plc:abc/app.bsky.feed.post/xyz",
  });
  deepStrictEqual(
    atUri.quoteUrl,
    new URL("at://" + encodeURIComponent("did:plc:abc/app.bsky.feed.post/xyz")),
  );
});

test("Key.publicKey", async () => {
  const jwk = {
    kty: "RSA",
    alg: "RS256",
    // cSpell: disable
    n:
      "xsRuvCkgJtflBTl4OVsmnt_J1mQfZasfJtN33dcZ3d1lJroxmgmMu69zjGEAwkNbMQaWN" +
      "LqC4eogkJaeJ4RR5MHYXkL9nNilVoTkjX5BVit3puzs7XJ7WQnKQgQMI-ezn24GHsZ_v1J" +
      "Io77lerX5k4HNwTNVt-yaZVQWaOMR3-6FwziQR6kd0VuG9_a9dgAnz2cEoORRC1i4W7IZa" +
      "B1sZnh1WbHbevlGd72HSXll5rocPIHn8gq6xpBgpHwRphlRsgn4KHaJ6brXDIJjrnQhIe_" +
      "YUBOGj_ImSEXhRwlFerKsoAVnZ0Hwbfa46qk44TAt8CyoPMWmpK6pt0ng4pQ2uw",
    e: "AQAB",
    // cSpell: enable
    key_ops: ["verify"],
    ext: true,
  };
  const key = new CryptographicKey({
    publicKey: await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      true,
      ["verify"],
    ),
  });
  const jsonLd = await key.toJsonLd({ contextLoader: mockDocumentLoader });
  deepStrictEqual(jsonLd, {
    "@context": "https://w3id.org/security/v1",
    publicKeyPem:
      "-----BEGIN PUBLIC KEY-----\n" +
      // cSpell: disable
      "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAxsRuvCkgJtflBTl4OVsm\n" +
      "nt/J1mQfZasfJtN33dcZ3d1lJroxmgmMu69zjGEAwkNbMQaWNLqC4eogkJaeJ4RR\n" +
      "5MHYXkL9nNilVoTkjX5BVit3puzs7XJ7WQnKQgQMI+ezn24GHsZ/v1JIo77lerX5\n" +
      "k4HNwTNVt+yaZVQWaOMR3+6FwziQR6kd0VuG9/a9dgAnz2cEoORRC1i4W7IZaB1s\n" +
      "Znh1WbHbevlGd72HSXll5rocPIHn8gq6xpBgpHwRphlRsgn4KHaJ6brXDIJjrnQh\n" +
      "Ie/YUBOGj/ImSEXhRwlFerKsoAVnZ0Hwbfa46qk44TAt8CyoPMWmpK6pt0ng4pQ2\n" +
      "uwIDAQAB\n" +
      // cSpell: enable
      "-----END PUBLIC KEY-----\n",
    type: "CryptographicKey",
  });
  const loadedKey = await CryptographicKey.fromJsonLd(jsonLd, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });
  notDeepStrictEqual(loadedKey.publicKey, null);
  deepStrictEqual(
    await crypto.subtle.exportKey("jwk", loadedKey.publicKey!),
    jwk,
  );
});

test("Place.fromJsonLd()", async () => {
  const place = await Place.fromJsonLd(
    {
      "@context": "https://www.w3.org/ns/activitystreams",
      type: "Place",
      name: "Fresno Area",
      latitude: 36.75,
      longitude: 119.7667,
      radius: 15,
      units: "miles",
    },
    { documentLoader: mockDocumentLoader, contextLoader: mockDocumentLoader },
  );
  assertInstanceOf(place, Place);
  deepStrictEqual(place.name, "Fresno Area");
  deepStrictEqual(place.latitude, 36.75);
  deepStrictEqual(place.longitude, 119.7667);
  deepStrictEqual(place.radius, 15);
  deepStrictEqual(place.units, "miles");

  let jsonLd = await place.toJsonLd({ contextLoader: mockDocumentLoader });
  deepStrictEqual(jsonLd, {
    "@context": "https://www.w3.org/ns/activitystreams",
    type: "Place",
    name: "Fresno Area",
    latitude: 36.75,
    longitude: 119.7667,
    radius: 15,
    units: "miles",
  });

  jsonLd = await place.toJsonLd({
    format: "compact",
    contextLoader: mockDocumentLoader,
  });
  deepStrictEqual(jsonLd, {
    "@context": [
      "https://www.w3.org/ns/activitystreams",
      "https://w3id.org/security/data-integrity/v1",
      "https://gotosocial.org/ns",
      CONTEXT_HISTORY_CONTEXT,
    ],
    type: "Place",
    name: "Fresno Area",
    latitude: 36.75,
    longitude: 119.7667,
    radius: 15,
    units: "miles",
  });
});

test("Actor.getOutbox()", async () => {
  const person = new Person({
    outbox: new URL("https://example.com/orderedcollectionpage"),
  });
  const outbox = await person.getOutbox({ documentLoader: mockDocumentLoader });
  assertInstanceOf(outbox, OrderedCollectionPage);
  deepStrictEqual(outbox.totalItems, 1);
});

test("Link.fromJsonLd()", async () => {
  const link = await Link.fromJsonLd({
    "@context": "https://www.w3.org/ns/activitystreams",
    "type": "Link",
    "rel": "canonical",
    "href":
      "at://did:plc:ia76kvnndjutgedggx2ibrem/app.bsky.feed.post/3lyxjjs27jkqg",
  });
  deepStrictEqual(link.rel, "canonical");
  deepStrictEqual(
    link.href,
    new URL(
      "at://did%3Aplc%3Aia76kvnndjutgedggx2ibrem/app.bsky.feed.post/3lyxjjs27jkqg",
    ),
  );

  const link2 = await Link.fromJsonLd({
    "@context": "https://www.w3.org/ns/activitystreams",
    "type": "Link",
    "href": "at://bnewbold.bsky.team/app.bsky.feed.post/3jwdwj2ctlk26",
  });
  deepStrictEqual(
    link2.href,
    new URL("at://bnewbold.bsky.team/app.bsky.feed.post/3jwdwj2ctlk26"),
  );

  const link3 = await Link.fromJsonLd({
    "@context": "https://www.w3.org/ns/activitystreams",
    "type": "Link",
    "href": "at://did:plc:ia76kvnndjutgedggx2ibrem",
  });
  deepStrictEqual(
    link3.href,
    new URL("at://did%3Aplc%3Aia76kvnndjutgedggx2ibrem"),
  );
});

test("Link.fromJsonLd() normalizes extlang hreflang", async () => {
  const link = await Link.fromJsonLd({
    "@context": "https://www.w3.org/ns/activitystreams",
    type: "Link",
    href: "https://example.com/yue",
    hreflang: "zh-YUE",
  });
  deepStrictEqual(link.language?.baseName, "yue");
  const compact = (await link.toJsonLd({ format: "compact" })) as Record<
    string,
    unknown
  >;
  deepStrictEqual(compact.hreflang, "yue");

  await rejects(
    () =>
      Link.fromJsonLd({
        "@context": "https://www.w3.org/ns/activitystreams",
        type: "Link",
        href: "https://example.com/en",
        hreflang: "en-USA",
      }),
    RangeError,
  );
});

test("Person.fromJsonLd() with relative URLs", async () => {
  const json = {
    "@context": [
      "https://www.w3.org/ns/activitystreams",
      "https://w3id.org/security/v1",
    ],
    id: "https://example.com/ap/actors/019382d3-63d7-7cf7-86e8-91e2551c306c",
    type: "Person",
    name: "Test User",
    icon: { type: "Image", url: "/avatars/test-avatar.jpg" },
  };

  const person = await Person.fromJsonLd(json, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });

  const icon = await person.getIcon();
  deepStrictEqual(
    icon?.url,
    new URL("https://example.com/avatars/test-avatar.jpg"),
  );

  const json2 = {
    "@context": [
      "https://www.w3.org/ns/activitystreams",
      "https://w3id.org/security/v1",
    ],
    id: "https://example.com/ap/actors/019382d3-63d7-7cf7-86e8-91e2551c306c",
    type: "Person",
    name: "Test User",
    icon: {
      id: "https://media.example.com/avatars/test-avatar.jpg",
      type: "Image",
      url: "/avatars/test-avatar.jpg",
    },
  };

  const person2 = await Person.fromJsonLd(json2, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });

  const icon2 = await person2.getIcon();
  deepStrictEqual(
    icon2?.url,
    new URL("https://media.example.com/avatars/test-avatar.jpg"),
  );
});

test("Person.fromJsonLd() with relative URLs and baseUrl", async () => {
  const json = {
    "@context": [
      "https://www.w3.org/ns/activitystreams",
      "https://w3id.org/security/v1",
    ],
    "id": "https://example.com/ap/actors/019382d3-63d7-7cf7-86e8-91e2551c306c",
    "type": "Person",
    "name": "Test User",
    "icon": {
      "type": "Image",
      "url": "/avatars/test-avatar.jpg",
    },
  };

  const personWithBase = await Person.fromJsonLd(json, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
    baseUrl: new URL("https://example.com"),
  });

  const icon = await personWithBase.getIcon();
  deepStrictEqual(
    icon?.url,
    new URL("https://example.com/avatars/test-avatar.jpg"),
  );
});

test("Object.fromJsonLd() normalizes Link icon to Image", async () => {
  const json = {
    "@context": "https://www.w3.org/ns/activitystreams",
    "type": "Note",
    "content": "Hello",
    "icon": {
      "type": "Link",
      "href": "https://example.com/icon.png",
      "mediaType": "image/png",
      "name": "Icon",
      "width": 64,
      "height": 64,
    },
  };
  const obj = await Object.fromJsonLd(json, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });
  const icon = await obj.getIcon();
  deepStrictEqual(icon?.url?.href, "https://example.com/icon.png");
  deepStrictEqual(icon?.mediaType, "image/png");
  deepStrictEqual(icon?.names, ["Icon"]);
  deepStrictEqual(icon?.width, 64);
  deepStrictEqual(icon?.height, 64);
});

test("Object.fromJsonLd() normalizes Link image to Image", async () => {
  const json = {
    "@context": "https://www.w3.org/ns/activitystreams",
    "type": "Note",
    "content": "Hello",
    "image": {
      "type": "Link",
      "href": "https://example.com/banner.png",
      "mediaType": "image/png",
      "width": 800,
      "height": 200,
    },
  };
  const obj = await Object.fromJsonLd(json, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });
  const images = [];
  for await (const img of obj.getImages()) {
    images.push(img);
  }
  deepStrictEqual(images[0]?.url?.href, "https://example.com/banner.png");
  deepStrictEqual(images[0]?.mediaType, "image/png");
  deepStrictEqual(images[0]?.width, 800);
  deepStrictEqual(images[0]?.height, 200);
});

test("Object.fromJsonLd() normalizes Link icon with relative URL", async () => {
  const json = {
    "@context": "https://www.w3.org/ns/activitystreams",
    "type": "Note",
    "id": "https://example.com/notes/1",
    "content": "Hello",
    "icon": {
      "type": "Link",
      "href": "/icons/icon.png",
    },
  };
  const obj = await Object.fromJsonLd(json, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });
  const icon = await obj.getIcon();
  deepStrictEqual(icon?.url?.href, "https://example.com/icons/icon.png");
});

test("Object.fromJsonLd() normalizes Link icon with relative id and baseUrl", async () => {
  const json = {
    "@context": "https://www.w3.org/ns/activitystreams",
    "type": "Note",
    "id": "/notes/1",
    "content": "Hello",
    "icon": {
      "type": "Link",
      "href": "/icons/icon.png",
    },
  };
  const obj = await Object.fromJsonLd(json, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
    baseUrl: new URL("https://example.com/"),
  });
  const icon = await obj.getIcon();
  deepStrictEqual(obj.id?.href, "https://example.com/notes/1");
  deepStrictEqual(icon?.url?.href, "https://example.com/icons/icon.png");
});

test("Object.fromJsonLd() decodes Image icon with relative id and baseUrl", async () => {
  const json = {
    "@context": "https://www.w3.org/ns/activitystreams",
    "type": "Note",
    "id": "/notes/1",
    "content": "Hello",
    "icon": {
      "type": "Image",
      "url": "/icons/icon.png",
    },
  };
  const obj = await Object.fromJsonLd(json, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
    baseUrl: new URL("https://example.com/"),
  });
  const icon = await obj.getIcon();
  deepStrictEqual(obj.id?.href, "https://example.com/notes/1");
  deepStrictEqual(icon?.url?.href, "https://example.com/icons/icon.png");
});

test("Object.fromJsonLd() decodes compact icon id with relative id and baseUrl", async () => {
  const json = {
    "@context": "https://www.w3.org/ns/activitystreams",
    "type": "Note",
    "id": "/notes/1",
    "content": "Hello",
    "icon": "/icons/icon.png",
  };
  const obj = await Object.fromJsonLd(json, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
    baseUrl: new URL("https://example.com/"),
  });
  deepStrictEqual(obj.id?.href, "https://example.com/notes/1");
  deepStrictEqual(obj.iconId?.href, "https://example.com/icons/icon.png");
});

test("Object.fromJsonLd() resolves compact icon id against document base", async () => {
  const json = {
    "@context": "https://www.w3.org/ns/activitystreams",
    "type": "Note",
    "id": "../notes/1",
    "content": "Hello",
    "icon": "icon.png",
  };
  const obj = await Object.fromJsonLd(json, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
    baseUrl: new URL("https://example.com/outbox/page.json"),
  });
  deepStrictEqual(obj.id?.href, "https://example.com/outbox/notes/1");
  deepStrictEqual(obj.iconId?.href, "https://example.com/outbox/icon.png");
});

test("Object.fromJsonLd() skips blank node compact icon id", async () => {
  const json = {
    "@context": "https://www.w3.org/ns/activitystreams",
    "type": "Note",
    "id": "/notes/1",
    "content": "Hello",
    "icon": { "@id": "_:b0" },
  };
  const obj = await Object.fromJsonLd(json, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
    baseUrl: new URL("https://example.com/"),
  });
  deepStrictEqual(obj.id?.href, "https://example.com/notes/1");
  deepStrictEqual(obj.iconId, null);
});

test("Object.fromJsonLd() resolves compact icon id against baseUrl for did id", async () => {
  const json = {
    "@context": "https://www.w3.org/ns/activitystreams",
    "type": "Note",
    "id": "did:plc:example",
    "content": "Hello",
    "icon": "/icons/icon.png",
  };
  const obj = await Object.fromJsonLd(json, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
    baseUrl: new URL("https://example.com/notes/1"),
  });
  deepStrictEqual(obj.id?.href, "did:plc:example");
  deepStrictEqual(obj.iconId?.href, "https://example.com/icons/icon.png");
});

test("Object.getIcon() resolves relative Link href without id via cached re-parse", async () => {
  const json = {
    "@context": "https://www.w3.org/ns/activitystreams",
    "type": "Note",
    "content": "Hello",
    "icon": {
      "@context": "https://www.w3.org/ns/activitystreams",
      "type": "Link",
      "href": "/icons/star.png",
      "mediaType": "image/png",
    },
  };
  const obj = await Object.fromJsonLd(json, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
    baseUrl: new URL("https://example.com/"),
  });
  // getIcon() is called WITHOUT explicit baseUrl — the accessor
  // should reuse the baseUrl that was set during fromJsonLd().
  const icon = await obj.getIcon();
  deepStrictEqual(icon?.url?.href, "https://example.com/icons/star.png");
  deepStrictEqual(icon?.mediaType, "image/png");
});

test("Object.fromJsonLd() resolves Link href against document base, not object id", async () => {
  const json = {
    "@context": "https://www.w3.org/ns/activitystreams",
    "type": "Note",
    "id": "../notes/1",
    "content": "Hello",
    "icon": {
      "type": "Link",
      "href": "icon.png",
    },
  };
  const obj = await Object.fromJsonLd(json, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
    baseUrl: new URL("https://example.com/outbox/page.json"),
  });
  const icon = await obj.getIcon();
  deepStrictEqual(obj.id?.href, "https://example.com/outbox/notes/1");
  deepStrictEqual(icon?.url?.href, "https://example.com/outbox/icon.png");
});

test("Object.getIcon() resolves cached relative Link href against baseUrl for did id", async () => {
  const json = {
    "@context": "https://www.w3.org/ns/activitystreams",
    "type": "Note",
    "id": "did:plc:example",
    "content": "Hello",
    "icon": {
      "@context": "https://www.w3.org/ns/activitystreams",
      "type": "Link",
      "href": "/icons/star.png",
      "mediaType": "image/png",
    },
  };
  const obj = await Object.fromJsonLd(json, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
    baseUrl: new URL("https://example.com/notes/1"),
  });
  const icon = await obj.getIcon();
  deepStrictEqual(obj.id?.href, "did:plc:example");
  deepStrictEqual(icon?.url?.href, "https://example.com/icons/star.png");
  deepStrictEqual(icon?.mediaType, "image/png");
});

test("Object.getIcon() ignores mutation of caller's baseUrl after fromJsonLd()", async () => {
  const origBaseUrl = new URL("https://example.com/");
  const json = {
    "@context": "https://www.w3.org/ns/activitystreams",
    "type": "Note",
    "content": "Hello",
    "icon": {
      "@context": "https://www.w3.org/ns/activitystreams",
      "type": "Link",
      "href": "/icons/star.png",
      "mediaType": "image/png",
    },
  };
  const obj = await Object.fromJsonLd(json, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
    baseUrl: origBaseUrl,
  });
  // Mutate the caller's URL after construction.
  origBaseUrl.href = "https://attacker.example/";
  const icon = await obj.getIcon();
  deepStrictEqual(icon?.url?.href, "https://example.com/icons/star.png");
  deepStrictEqual(icon?.mediaType, "image/png");
});

test("Object.fromJsonLd() does not resolve blank node @id against baseUrl", async () => {
  const json = {
    "@context": "https://www.w3.org/ns/activitystreams",
    "type": "Note",
    "id": "_:b0",
  };
  const obj = await Object.fromJsonLd(json, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
    baseUrl: new URL("https://example.com/"),
  });
  // Blank node identifiers must not be resolved against baseUrl.
  deepStrictEqual(obj.id, null);
});

test("Object.fromJsonLd() handles blank node @id without baseUrl", () => {
  const obj = Object.fromJsonLd(
    {
      "@context": "https://www.w3.org/ns/activitystreams",
      "type": "Note",
      "id": "_:b0",
    },
    {
      documentLoader: mockDocumentLoader,
      contextLoader: mockDocumentLoader,
    },
  );
  // Blank node identifier without baseUrl must not throw.
  return obj.then((o) => deepStrictEqual(o.id, null));
});

test("Object.getAttachments() resolves relative url via stored _baseUrl", async () => {
  const json = {
    "@context": "https://www.w3.org/ns/activitystreams",
    "type": "Note",
    "content": "Hello",
    "attachment": {
      "@context": "https://www.w3.org/ns/activitystreams",
      "type": "Document",
      "url": "/files/report.pdf",
      "mediaType": "application/pdf",
    },
  };
  const obj = await Object.fromJsonLd(json, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
    baseUrl: new URL("https://example.com/"),
  });
  // getAttachments() without explicit baseUrl should use stored _baseUrl.
  const attachments = [];
  for await (const a of obj.getAttachments()) {
    attachments.push(a);
  }
  deepStrictEqual(attachments.length, 1);
  // oxlint-disable-next-line typescript/no-explicit-any
  const doc = attachments[0] as any;
  deepStrictEqual(doc?.url?.href, "https://example.com/files/report.pdf");
  deepStrictEqual(doc?.mediaType, "application/pdf");
});

test("Object.fromJsonLd() normalizes multiple Link icons", async () => {
  const json = {
    "@context": "https://www.w3.org/ns/activitystreams",
    "type": "Note",
    "content": "Hello",
    "icon": [
      { "type": "Link", "href": "https://example.com/a.png" },
      { "type": "Image", "url": "https://example.com/b.png" },
    ],
  };
  const obj = await Object.fromJsonLd(json, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });
  const icons = [];
  for await (const i of obj.getIcons()) {
    icons.push(i);
  }
  deepStrictEqual(icons.length, 2);
  deepStrictEqual(icons[0]?.url?.href, "https://example.com/a.png");
  deepStrictEqual(icons[1]?.url?.href, "https://example.com/b.png");
});

test("Object.getIcon() normalizes fetched Link document to Image", async () => {
  const linkDocUrl = "https://example.com/icons/avatar-link";
  const linkDoc = {
    "@context": "https://www.w3.org/ns/activitystreams",
    type: "Link",
    href: "https://example.com/avatars/user.png",
    mediaType: "image/png",
    width: 128,
    height: 128,
  };
  const docLoader = async (url: string) => {
    if (url === linkDocUrl) {
      return {
        document: linkDoc,
        documentUrl: url,
        contextUrl: null,
      };
    }
    return await mockDocumentLoader(url);
  };

  const person = new Person({
    id: new URL("https://example.com/ap/actors/test-user"),
    icon: new URL(linkDocUrl),
  });

  const icon = await person.getIcon({
    documentLoader: docLoader,
    contextLoader: mockDocumentLoader,
  });
  deepStrictEqual(icon?.url?.href, "https://example.com/avatars/user.png");
  deepStrictEqual(icon?.mediaType, "image/png");
  deepStrictEqual(icon?.width, 128);
  deepStrictEqual(icon?.height, 128);
});

test("FEP-fe34: Trust tracking in object construction", async () => {
  // Test that objects created with embedded objects have trust set
  const note = new Note({
    id: new URL("https://example.com/note"),
    content: "Hello World",
  });

  const create = new Create({
    id: new URL("https://example.com/create"),
    actor: new URL("https://example.com/actor"),
    object: note, // Embedded object should be trusted
  });

  // Trust should be automatically set for embedded objects during construction
  // We can verify this by checking that the object is returned immediately
  // without requiring remote fetching
  deepStrictEqual(create.objectId, new URL("https://example.com/note"));

  // Should return the embedded object directly (no remote fetch needed)
  const result = await create.getObject();
  deepStrictEqual(result, note);
  deepStrictEqual(result?.content, "Hello World");
});

test("FEP-fe34: Trust tracking in object cloning", () => {
  const originalNote = new Note({
    id: new URL("https://example.com/note"),
    content: "Original content",
  });

  const create = new Create({
    id: new URL("https://example.com/create"),
    actor: new URL("https://example.com/actor"),
    object: originalNote,
  });

  const newNote = new Note({
    id: new URL("https://example.com/new-note"),
    content: "New content",
  });

  // Clone with a new embedded object - should establish new trust
  const clonedCreate = create.clone({
    object: newNote,
  });

  deepStrictEqual(
    clonedCreate.objectId,
    new URL("https://example.com/new-note"),
  );
});

for (const property of ["object", "attachment"] as const) {
  for (const fetchOriginal of [false, true]) {
    test(`clone() isolates ${property} dereferencing (${
      fetchOriginal ? "original" : "clone"
    } first)`, async () => {
      const embedded = {
        id: "https://b.example/notes/1",
        type: "Note",
        content: "embedded",
      };
      const json = {
        "@context": "https://www.w3.org/ns/activitystreams",
        id: "https://a.example/activities/1",
        type: "Create",
        [property]: embedded,
      };
      const original = await Create.fromJsonLd(json, {
        contextLoader: mockDocumentLoader,
      });
      const copy = original.clone();
      const fetching = fetchOriginal ? original : copy;
      const untouched = fetchOriginal ? copy : original;
      let fetches = 0;
      // oxlint-disable-next-line eslint/require-await
      const documentLoader = async (url: string) => {
        fetches++;
        return {
          contextUrl: null,
          documentUrl: url,
          document: {
            "@context": "https://www.w3.org/ns/activitystreams",
            ...embedded,
            content: "fetched",
          },
        };
      };
      const options = { documentLoader, contextLoader: mockDocumentLoader };
      const fetched =
        property === "object"
          ? await fetching.getObject(options)
          : (await Array.fromAsync(fetching.getAttachments(options)))[0];
      assertInstanceOf(fetched, Note);
      deepStrictEqual(fetched.content, "fetched");

      // Inspect the other instance before it fetches anything itself.
      const trusted = { crossOrigin: "trust" as const };
      const preserved =
        property === "object"
          ? await untouched.getObject(trusted)
          : (await Array.fromAsync(untouched.getAttachments(trusted)))[0];
      assertInstanceOf(preserved, Note);
      deepStrictEqual(preserved.content, "embedded");
      const serialized = (await original.toJsonLd()) as Record<string, unknown>;
      deepStrictEqual(
        serialized[property],
        fetchOriginal ? { ...embedded, content: "fetched" } : embedded,
      );
      const accept = new Accept({ object: untouched });
      const acceptJson = (await accept.toJsonLd()) as {
        object: Record<string, unknown>;
      };
      const nested = acceptJson.object;
      deepStrictEqual(nested[property], embedded);

      // Successful lookups and their trust metadata belong to each instance.
      const cached =
        property === "object"
          ? await fetching.getObject(options)
          : (await Array.fromAsync(fetching.getAttachments(options)))[0];
      strictEqual(cached, fetched);
      deepStrictEqual(fetches, 1);
      const independentlyFetched =
        property === "object"
          ? await untouched.getObject(options)
          : (await Array.fromAsync(untouched.getAttachments(options)))[0];
      assertInstanceOf(independentlyFetched, Note);
      deepStrictEqual(independentlyFetched.content, "fetched");
      deepStrictEqual(fetches, 2);
      const warmedClone = fetching.clone();
      strictEqual(
        property === "object"
          ? await warmedClone.getObject(options)
          : (await Array.fromAsync(warmedClone.getAttachments(options)))[0],
        fetched,
      );
      deepStrictEqual(fetches, 2);
    });
  }
}

for (const clone of [false, true]) {
  for (const frozen of [false, true]) {
    test(`${clone ? "clone()" : "constructor"} copies ${
      frozen ? "frozen" : "mutable"
    } plural arrays`, async () => {
      const items = [
        new URL("https://example.com/object"),
        new URL("https://example.com/object"),
      ];
      const before = items.slice();
      if (frozen) globalThis.Object.freeze(items);
      const base = new Collection({});
      const collection = clone
        ? base.clone({ items })
        : new Collection({ items });
      const sibling = clone ? base.clone({ items }) : new Collection({ items });
      const fetched = await Array.fromAsync(
        collection.getItems({
          documentLoader: mockDocumentLoader,
          contextLoader: mockDocumentLoader,
        }),
      );
      deepStrictEqual(fetched.length, 2);
      deepStrictEqual(
        fetched.map((item) => item.name),
        ["Fetched object", "Fetched object"],
      );
      deepStrictEqual(items, before);
      strictEqual(items[0], before[0]);
      strictEqual(items[1], before[1]);
      const siblingJson = (await sibling.toJsonLd()) as { items: unknown };
      deepStrictEqual(siblingJson.items, before.map(String));
      if (!frozen) {
        items.push(new URL("https://example.com/extra"));
        deepStrictEqual(collection.itemIds, before);
        deepStrictEqual(sibling.itemIds, before);
      }
    });
  }
}

test("clone() copies scalar arrays without changing sparse inputs", () => {
  const names = ["original"];
  const original = new Object({ names });
  names.push("caller mutation");
  deepStrictEqual(original.names, ["original"]);
  const copy = original.clone();
  copy.names.push("clone mutation");
  deepStrictEqual(original.names, ["original"]);
  deepStrictEqual(copy.names, ["original", "clone mutation"]);
  const replacements = ["replacement"];
  const replaced = original.clone({ names: replacements });
  replacements.push("caller mutation");
  deepStrictEqual(replaced.names, ["replacement"]);

  const sparseNames = new Array<string>(2);
  sparseNames[1] = "kept";
  const sparse = new Object({ names: sparseNames });
  for (const instance of [
    sparse,
    sparse.clone(),
    sparse.clone({ names: sparse.names }),
  ]) {
    deepStrictEqual(instance.names.length, 2);
    deepStrictEqual(0 in instance.names, false);
    deepStrictEqual(instance.names[1], "kept");
  }
});

test("clone() preserves embedded object identity and trust", async () => {
  const note = new Note({ id: new URL("https://b.example/note") });
  const original = new Create({
    id: new URL("https://a.example/create"),
    object: note,
  });
  // oxlint-disable-next-line eslint/require-await
  const documentLoader = async () => {
    throw new Error("Trusted embedded objects must not be fetched.");
  };
  for (const instance of [
    original,
    original.clone(),
    original.clone({ objects: [note] }),
  ]) {
    strictEqual(await instance.getObject({ documentLoader }), note);
    strictEqual(instance.objectId, note.id);
  }
});

test("clone() isolates crossOrigin trust when fetching", async () => {
  const original = new Create({
    id: new URL("https://a.example/create"),
    object: new URL("https://b.example/note"),
  });
  const copy = original.clone();
  // oxlint-disable-next-line eslint/require-await
  const documentLoader = async (url: string) => ({
    contextUrl: null,
    documentUrl: url,
    document: {
      "@context": "https://www.w3.org/ns/activitystreams",
      id: "https://other.example/note",
      type: "Note",
      content: "cross-origin",
    },
  });
  const options = { documentLoader, contextLoader: mockDocumentLoader };
  const trusted = await copy.getObject({ ...options, crossOrigin: "trust" });
  assertInstanceOf(trusted, Note);
  deepStrictEqual(trusted.content, "cross-origin");
  deepStrictEqual(await original.getObject(options), null);
  deepStrictEqual(original.objectId, new URL("https://b.example/note"));
});

test("FEP-fe34: crossOrigin ignore behavior (default)", async () => {
  // Create a mock document loader that returns objects with different origins
  // oxlint-disable-next-line eslint/require-await
  const crossOriginDocumentLoader = async (url: string) => {
    if (url === "https://different-origin.com/note") {
      return {
        documentUrl: url,
        contextUrl: null,
        document: {
          "@context": "https://www.w3.org/ns/activitystreams",
          "@type": "Note",
          "@id": "https://malicious.com/fake-note", // Different origin!
          "content": "This is a spoofed note",
        },
      };
    }
    throw new Error("Document not found");
  };

  const create = new Create({
    id: new URL("https://example.com/create"),
    actor: new URL("https://example.com/actor"),
    object: new URL("https://different-origin.com/note"),
  });

  // Default behavior should ignore cross-origin objects and return null
  const result = await create.getObject({
    documentLoader: crossOriginDocumentLoader,
  });
  deepStrictEqual(result, null);
});

test("FEP-fe34: crossOrigin throw behavior", async () => {
  // oxlint-disable-next-line eslint/require-await
  const crossOriginDocumentLoader = async (url: string) => {
    if (url === "https://different-origin.com/note") {
      return {
        documentUrl: url,
        contextUrl: null,
        document: {
          "@context": "https://www.w3.org/ns/activitystreams",
          "@type": "Note",
          "@id": "https://malicious.com/fake-note", // Different origin!
          "content": "This is a spoofed note",
        },
      };
    }
    throw new Error("Document not found");
  };

  const create = new Create({
    id: new URL("https://example.com/create"),
    actor: new URL("https://example.com/actor"),
    object: new URL("https://different-origin.com/note"),
  });

  // Should throw an error when encountering cross-origin objects
  await rejects(
    () =>
      create.getObject({
        documentLoader: crossOriginDocumentLoader,
        crossOrigin: "throw",
      }),
    Error,
  );
});

test("FEP-fe34: crossOrigin trust behavior", async () => {
  // oxlint-disable-next-line eslint/require-await
  const crossOriginDocumentLoader = async (url: string) => {
    if (url === "https://different-origin.com/note") {
      return {
        documentUrl: url,
        contextUrl: null,
        document: {
          "@context": "https://www.w3.org/ns/activitystreams",
          "@type": "Note",
          "@id": "https://malicious.com/fake-note", // Different origin!
          "content": "This is a spoofed note",
        },
      };
    }
    throw new Error("Document not found");
  };

  const create = new Create({
    id: new URL("https://example.com/create"),
    actor: new URL("https://example.com/actor"),
    object: new URL("https://different-origin.com/note"),
  });

  // Should bypass origin checks and return the object
  const result = await create.getObject({
    documentLoader: crossOriginDocumentLoader,
    crossOrigin: "trust",
  });

  assertInstanceOf(result, Note);
  deepStrictEqual(result?.id, new URL("https://malicious.com/fake-note"));
  deepStrictEqual(result?.content, "This is a spoofed note");
});

test("FEP-fe34: id-less owners honor crossOrigin trust", async () => {
  const create = await Create.fromJsonLd({
    "@context": "https://www.w3.org/ns/activitystreams",
    "@type": "Create",
    "actor": "https://example.com/actor",
    "object": {
      "@type": "Note",
      "@id": "https://different-origin.com/note",
      "content": "Embedded note",
    },
  });

  const result = await create.getObject({
    crossOrigin: "trust",
    // oxlint-disable-next-line eslint/require-await
    documentLoader: async (url) => {
      throw new Error(`Unexpected fetch: ${url}`);
    },
  });

  assertInstanceOf(result, Note);
  deepStrictEqual(result.id, new URL("https://different-origin.com/note"));
  deepStrictEqual(result.content, "Embedded note");
});

test("FEP-fe34: Same origin objects are trusted", async () => {
  // oxlint-disable-next-line eslint/require-await
  const sameOriginDocumentLoader = async (url: string) => {
    if (url === "https://example.com/note") {
      return {
        documentUrl: url,
        contextUrl: null,
        document: {
          "@context": "https://www.w3.org/ns/activitystreams",
          "@type": "Note",
          "@id": "https://example.com/note", // Same origin
          "content": "This is a legitimate note",
        },
      };
    }
    throw new Error("Document not found");
  };

  const create = new Create({
    id: new URL("https://example.com/create"),
    actor: new URL("https://example.com/actor"),
    object: new URL("https://example.com/note"),
  });

  // Same origin objects should be returned normally
  const result = await create.getObject({
    documentLoader: sameOriginDocumentLoader,
  });

  assertInstanceOf(result, Note);
  deepStrictEqual(result?.id, new URL("https://example.com/note"));
  deepStrictEqual(result?.content, "This is a legitimate note");
});

test("FEP-fe34: Same-authority non-FE34 embedded objects are trusted", async () => {
  const create = await Create.fromJsonLd({
    "@context": "https://www.w3.org/ns/activitystreams",
    "@type": "Create",
    "@id": "at://did:plc:example/collection/item",
    "actor": "at://did:plc:example/actor/self",
    "object": {
      "@type": "Note",
      "@id": "at://did:plc:example/collection/reply",
      "content": "Embedded AT Protocol note",
    },
  });

  const result = await create.getObject({
    // oxlint-disable-next-line eslint/require-await
    documentLoader: async (url) => {
      throw new Error(`Unexpected fetch: ${url}`);
    },
  });

  assertInstanceOf(result, Note);
  deepStrictEqual(result.content, "Embedded AT Protocol note");
});

test("FEP-fe34: Embedded cross-origin objects from JSON-LD are ignored by default", async () => {
  // Mock document loader for creating the Create object from JSON-LD
  // oxlint-disable-next-line eslint/require-await
  const createDocumentLoader = async (url: string) => {
    if (url === "https://example.com/create") {
      return {
        documentUrl: url,
        contextUrl: null,
        document: {
          "@context": "https://www.w3.org/ns/activitystreams",
          "@type": "Create",
          "@id": "https://example.com/create",
          "actor": "https://example.com/actor",
          "object": {
            "@type": "Note",
            // Different origin from parent!
            "@id": "https://different-origin.com/note",
            "content": "Embedded note from JSON-LD",
          },
        },
      };
    }
    throw new Error("Document not found");
  };

  // Create object from JSON-LD (embedded objects won't be trusted)
  const create = await Create.fromJsonLd(
    await createDocumentLoader("https://example.com/create").then(
      (r) => r.document,
    ),
    { documentLoader: createDocumentLoader },
  );

  // Mock document loader that would return the "legitimate" version
  // oxlint-disable-next-line eslint/require-await
  const objectDocumentLoader = async (url: string) => {
    if (url === "https://different-origin.com/note") {
      return {
        documentUrl: url,
        contextUrl: null,
        document: {
          "@context": "https://www.w3.org/ns/activitystreams",
          "@type": "Note",
          "@id": "https://different-origin.com/note",
          "content": "Legitimate note from origin",
        },
      };
    }
    throw new Error("Document not found");
  };

  // Should fetch from origin instead of trusting embedded object
  const result = await create.getObject({
    documentLoader: objectDocumentLoader,
  });
  assertInstanceOf(result, Note);
  deepStrictEqual(result?.content, "Legitimate note from origin");
});

test("FEP-fe34: Constructor vs JSON-LD parsing trust difference", async () => {
  // 1. Constructor-created objects: embedded objects are trusted
  const constructorCreate = new Create({
    id: new URL("https://example.com/create"),
    actor: new URL("https://example.com/actor"),
    object: new Note({
      id: new URL("https://different-origin.com/note"), // Different origin!
      content: "Constructor embedded note",
    }),
  });

  // Should return the embedded object directly (trusted)
  const constructorResult = await constructorCreate.getObject();
  deepStrictEqual(constructorResult?.content, "Constructor embedded note");

  // 2. JSON-LD parsed objects: embedded objects are NOT trusted
  const jsonLdCreate = await Create.fromJsonLd({
    "@context": "https://www.w3.org/ns/activitystreams",
    "@type": "Create",
    "@id": "https://example.com/create",
    "actor": "https://example.com/actor",
    "object": {
      "@type": "Note",
      "@id": "https://different-origin.com/note", // Same different origin!
      "content": "JSON-LD embedded note",
    },
  });

  // Mock document loader for the cross-origin fetch
  // oxlint-disable-next-line eslint/require-await
  const documentLoader = async (url: string) => {
    if (url === "https://different-origin.com/note") {
      return {
        documentUrl: url,
        contextUrl: null,
        document: {
          "@context": "https://www.w3.org/ns/activitystreams",
          "@type": "Note",
          "@id": "https://different-origin.com/note",
          "content": "Fetched from origin",
        },
      };
    }
    throw new Error("Document not found");
  };

  // Should fetch from origin instead of using embedded object (not trusted)
  const jsonLdResult = await jsonLdCreate.getObject({ documentLoader });
  deepStrictEqual(jsonLdResult?.content, "Fetched from origin");
});

test("FEP-fe34: Portable DID authorities are cross-origin boundaries", async () => {
  const create = await Create.fromJsonLd({
    "@context": "https://www.w3.org/ns/activitystreams",
    "@type": "Create",
    "@id": "ap://did:key:z6MkOwner/create",
    "actor": "ap://did:key:z6MkOwner/actor",
    "object": {
      "@type": "Note",
      "@id": "ap://did:key:z6MkOther/note",
      "content": "Embedded portable note",
    },
  });

  // oxlint-disable-next-line eslint/require-await
  const documentLoader = async (url: string) => {
    if (url === "ap+ef61://did:key:z6MkOther/note") {
      return {
        documentUrl: url,
        contextUrl: null,
        document: {
          "@context": "https://www.w3.org/ns/activitystreams",
          "@type": "Note",
          "@id": "ap://did:key:z6MkOther/note",
          "content": "Fetched portable note",
        },
      };
    }
    throw new Error("Document not found");
  };

  const result = await create.getObject({
    documentLoader,
    contextLoader: mockDocumentLoader,
    // oxlint-disable-next-line eslint/require-await
    verifyPortableObject: async () => ({ verified: true }),
  });
  assertInstanceOf(result, Note);
  deepStrictEqual(result.content, "Fetched portable note");
});

test("FEP-fe34: DID verification methods share portable actor cryptographic origin", async () => {
  const person = await Person.fromJsonLd({
    "@id": "ap://did:key:z6MkOwner/actor",
    "@type": ["https://www.w3.org/ns/activitystreams#Person"],
    "https://w3id.org/security#assertionMethod": [
      {
        "@id": "did:key:z6MkOwner#z6MkOwner",
        "@type": ["https://w3id.org/security#Multikey"],
        "https://w3id.org/security#controller": [
          {
            "@id": "did:key:z6MkOwner",
          },
        ],
      },
    ],
  });

  // oxlint-disable-next-line eslint/require-await
  const documentLoader = async (url: string) => {
    throw new Error(`Unexpected fetch: ${url}`);
  };

  const methods = [];
  for await (const method of person.getAssertionMethods({ documentLoader })) {
    methods.push(method);
  }

  deepStrictEqual(methods.length, 1);
  assertInstanceOf(methods[0], Multikey);
  deepStrictEqual(methods[0].id, new URL("did:key:z6MkOwner#z6MkOwner"));
});

test("FEP-fe34: DID verification methods from another cryptographic origin are untrusted", async () => {
  const person = await Person.fromJsonLd({
    "@id": "ap://did:key:z6MkOwner/actor",
    "@type": ["https://www.w3.org/ns/activitystreams#Person"],
    "https://w3id.org/security#assertionMethod": [
      {
        "@id": "did:key:z6MkOther#z6MkOther",
        "@type": ["https://w3id.org/security#Multikey"],
        "https://w3id.org/security#controller": [
          {
            "@id": "did:key:z6MkOther",
          },
        ],
      },
    ],
  });

  let fetches = 0;
  const methods = [];
  for await (const method of person.getAssertionMethods({
    suppressError: true,
    // oxlint-disable-next-line eslint/require-await
    documentLoader: async (url) => {
      fetches++;
      throw new Error(`Unexpected fetch: ${url}`);
    },
  })) {
    methods.push(method);
  }
  deepStrictEqual(methods, []);
  deepStrictEqual(fetches, 1);
});

test("FEP-fe34: Array properties respect cross-origin policy", async () => {
  // oxlint-disable-next-line eslint/require-await
  const crossOriginDocumentLoader = async (url: string) => {
    if (url === "https://different-origin.com/note1") {
      return {
        documentUrl: url,
        contextUrl: null,
        document: {
          "@context": "https://www.w3.org/ns/activitystreams",
          "@type": "Note",
          "@id": "https://malicious.com/fake-note1", // Different origin!
          "content": "Fake note 1",
        },
      };
    } else if (url === "https://example.com/note2") {
      return {
        documentUrl: url,
        contextUrl: null,
        document: {
          "@context": "https://www.w3.org/ns/activitystreams",
          "@type": "Note",
          "@id": "https://example.com/note2", // Same origin
          "content": "Legitimate note 2",
        },
      };
    }
    throw new Error("Document not found");
  };

  const collection = new Collection({
    id: new URL("https://example.com/collection"),
    items: [
      new URL("https://different-origin.com/note1"), // Cross-origin
      new URL("https://example.com/note2"), // Same origin
    ],
  });

  const items = [];
  for await (const item of collection.getItems({
    documentLoader: crossOriginDocumentLoader,
  })) {
    items.push(item);
  }

  // Should only get the same-origin item, cross-origin item should be filtered out
  deepStrictEqual(items.length, 1);
  assertInstanceOf(items[0], Note);
  deepStrictEqual((items[0] as Note).content, "Legitimate note 2");
});

test("FEP-fe34: Array properties with crossOrigin trust option", async () => {
  // oxlint-disable-next-line eslint/require-await
  const crossOriginDocumentLoader = async (url: string) => {
    if (url === "https://different-origin.com/note1") {
      return {
        documentUrl: url,
        contextUrl: null,
        document: {
          "@context": "https://www.w3.org/ns/activitystreams",
          "@type": "Note",
          "@id": "https://malicious.com/fake-note1", // Different origin!
          "content": "Fake note 1",
        },
      };
    } else if (url === "https://example.com/note2") {
      return {
        documentUrl: url,
        contextUrl: null,
        document: {
          "@context": "https://www.w3.org/ns/activitystreams",
          "@type": "Note",
          "@id": "https://example.com/note2", // Same origin
          "content": "Legitimate note 2",
        },
      };
    }
    throw new Error("Document not found");
  };

  const collection = new Collection({
    id: new URL("https://example.com/collection"),
    items: [
      new URL("https://different-origin.com/note1"), // Cross-origin
      new URL("https://example.com/note2"), // Same origin
    ],
  });

  const items = [];
  for await (const item of collection.getItems({
    documentLoader: crossOriginDocumentLoader,
    crossOrigin: "trust",
  })) {
    items.push(item);
  }

  // Should get both items when trust mode is enabled
  deepStrictEqual(items.length, 2);
  assertInstanceOf(items[0], Note);
  assertInstanceOf(items[1], Note);
  deepStrictEqual((items[0] as Note).content, "Fake note 1");
  deepStrictEqual((items[1] as Note).content, "Legitimate note 2");
});

test("FEP-fe34: id-less arrays honor crossOrigin trust", async () => {
  const collection = await Collection.fromJsonLd({
    "@context": "https://www.w3.org/ns/activitystreams",
    "@type": "Collection",
    "items": [
      {
        "@type": "Note",
        "@id": "https://different-origin.com/note1",
        "content": "Embedded note 1",
      },
      {
        "@type": "Note",
        "@id": "https://different-origin.com/note2",
        "content": "Embedded note 2",
      },
    ],
  });

  const items = [];
  for await (const item of collection.getItems({
    crossOrigin: "trust",
    // oxlint-disable-next-line eslint/require-await
    documentLoader: async (url) => {
      throw new Error(`Unexpected fetch: ${url}`);
    },
  })) {
    items.push(item);
  }

  deepStrictEqual(items.length, 2);
  assertInstanceOf(items[0], Note);
  assertInstanceOf(items[1], Note);
  deepStrictEqual((items[0] as Note).content, "Embedded note 1");
  deepStrictEqual((items[1] as Note).content, "Embedded note 2");
});

test("FEP-fe34: Array properties track trust per item", async () => {
  const collection = new Collection({
    id: new URL("https://example.com/collection"),
    items: [
      new Note({
        id: new URL("https://malicious.com/fake-note1"),
        content: "Trusted constructor note 1",
      }),
      new URL("https://different-origin.com/note2"),
    ],
  });
  // oxlint-disable-next-line eslint/require-await
  const documentLoader = async (url: string) => {
    if (url === "https://different-origin.com/note2") {
      return {
        documentUrl: url,
        contextUrl: null,
        document: {
          "@context": "https://www.w3.org/ns/activitystreams",
          "@type": "Note",
          "@id": "https://malicious.com/fake-note2",
          "content": "Untrusted fetched note 2",
        },
      };
    }
    throw new Error("Document not found");
  };

  const items = [];
  for await (const item of collection.getItems({ documentLoader })) {
    items.push(item);
  }

  deepStrictEqual(items.length, 1);
  assertInstanceOf(items[0], Note);
  deepStrictEqual((items[0] as Note).content, "Trusted constructor note 1");
});

test("FEP-fe34: Embedded objects in arrays from JSON-LD respect cross-origin policy", async () => {
  // Mock document loader for creating the Collection object from JSON-LD
  // oxlint-disable-next-line eslint/require-await
  const collectionDocumentLoader = async (url: string) => {
    if (url === "https://example.com/collection") {
      return {
        documentUrl: url,
        contextUrl: null,
        document: {
          "@context": "https://www.w3.org/ns/activitystreams",
          "@type": "Collection",
          "@id": "https://example.com/collection",
          "items": [
            {
              "@type": "Note",
              "@id": "https://example.com/trusted-note", // Same origin
              "content": "Trusted embedded note from JSON-LD",
            },
            {
              "@type": "Note",
              "@id": "https://different-origin.com/untrusted-note", // Different origin!
              "content": "Untrusted embedded note from JSON-LD",
            },
          ],
        },
      };
    }
    throw new Error("Document not found");
  };

  // Create collection from JSON-LD (embedded objects won't be trusted)
  const collection = await Collection.fromJsonLd(
    await collectionDocumentLoader("https://example.com/collection").then(
      (r) => r.document,
    ),
    { documentLoader: collectionDocumentLoader },
  );

  // Mock document loader for fetching objects
  // oxlint-disable-next-line eslint/require-await
  const itemDocumentLoader = async (url: string) => {
    if (url === "https://example.com/trusted-note") {
      return {
        documentUrl: url,
        contextUrl: null,
        document: {
          "@context": "https://www.w3.org/ns/activitystreams",
          "@type": "Note",
          "@id": "https://example.com/trusted-note",
          "content": "Trusted note from origin",
        },
      };
    } else if (url === "https://different-origin.com/untrusted-note") {
      return {
        documentUrl: url,
        contextUrl: null,
        document: {
          "@context": "https://www.w3.org/ns/activitystreams",
          "@type": "Note",
          "@id": "https://different-origin.com/untrusted-note",
          "content": "Legitimate note from actual origin",
        },
      };
    }
    throw new Error("Document not found");
  };

  const items = [];
  for await (const item of collection.getItems({
    documentLoader: itemDocumentLoader,
  })) {
    items.push(item);
  }

  // Should get both items
  deepStrictEqual(items.length, 2);

  // First item (same origin) - should use embedded object since it's same-origin as parent
  assertInstanceOf(items[0], Note);
  deepStrictEqual(
    (items[0] as Note).content,
    "Trusted embedded note from JSON-LD",
  );

  // Second item (cross-origin) - should be fetched from origin, not embedded version
  assertInstanceOf(items[1], Note);
  deepStrictEqual(
    (items[1] as Note).content,
    "Legitimate note from actual origin",
  );
});

test("FEP-0837: Commitment roundtrip preserves satisfies and resourceQuantity", async () => {
  const commitment = new Commitment({
    id: new URL("https://market.example/agreements/abc#primary"),
    satisfies: new URL("https://market.example/proposals/abc#primary"),
    resourceQuantity: new Measure({
      unit: "one",
      numericalValue: parseDecimal("1"),
    }),
  });
  const jsonLd = await commitment.toJsonLd({
    contextLoader: mockDocumentLoader,
  });
  const restored = await Commitment.fromJsonLd(jsonLd, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });
  // A finalized Commitment carries a (fragment) id even though Commitment is
  // not an independently fetchable entity (`entity: false`).
  deepStrictEqual(restored.id?.href, commitment.id?.href);
  deepStrictEqual(restored.satisfies, commitment.satisfies);
  deepStrictEqual(restored.resourceQuantity?.unit, "one");
  deepStrictEqual(restored.resourceQuantity?.numericalValue, parseDecimal("1"));
});

test("FEP-0837: Agreement roundtrip with both commitments", async () => {
  const agreement = new Agreement({
    id: new URL(
      "https://market.example/agreements/edc374aa-e580-4a58-9404-f3e8bf8556b2",
    ),
    attribution: new URL("https://market.example/users/alice"),
    stipulates: new Commitment({
      id: new URL(
        "https://market.example/agreements/edc374aa-e580-4a58-9404-f3e8bf8556b2#primary",
      ),
      satisfies: new URL("https://market.example/proposals/ddde9d6f#primary"),
      resourceQuantity: new Measure({
        unit: "one",
        numericalValue: parseDecimal("1"),
      }),
    }),
    stipulatesReciprocal: new Commitment({
      id: new URL(
        "https://market.example/agreements/edc374aa-e580-4a58-9404-f3e8bf8556b2#reciprocal",
      ),
      satisfies: new URL(
        "https://market.example/proposals/ddde9d6f#reciprocal",
      ),
      resourceQuantity: new Measure({
        unit: "currencyAmount",
        numericalValue: parseDecimal("30.00"),
      }),
    }),
  });
  const jsonLd = await agreement.toJsonLd({
    contextLoader: mockDocumentLoader,
  });
  const restored = await Agreement.fromJsonLd(jsonLd, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });
  deepStrictEqual(restored.id?.href, agreement.id?.href);
  deepStrictEqual(
    restored.stipulates?.id?.href,
    agreement.stipulates?.id?.href,
  );
  deepStrictEqual(
    restored.stipulates?.satisfies?.href,
    agreement.stipulates?.satisfies?.href,
  );
  deepStrictEqual(
    restored.stipulates?.resourceQuantity?.numericalValue,
    parseDecimal("1"),
  );
  deepStrictEqual(
    restored.stipulatesReciprocal?.id?.href,
    agreement.stipulatesReciprocal?.id?.href,
  );
  deepStrictEqual(
    restored.stipulatesReciprocal?.satisfies?.href,
    agreement.stipulatesReciprocal?.satisfies?.href,
  );
  deepStrictEqual(
    restored.stipulatesReciprocal?.resourceQuantity?.unit,
    "currencyAmount",
  );
  deepStrictEqual(
    restored.stipulatesReciprocal?.resourceQuantity?.numericalValue,
    parseDecimal("30.00"),
  );
});

test("FEP-0837: Agreement parses Accept-result example adapted from spec", async () => {
  // Adapted from FEP-0837's "Accepting an agreement" example, to Fedify customization
  const json = {
    "@context": [
      "https://www.w3.org/ns/activitystreams",
      {
        vf: "https://w3id.org/valueflows/ont/vf#",
        Agreement: "vf:Agreement",
        stipulates: "vf:stipulates",
        stipulatesReciprocal: "vf:stipulatesReciprocal",
        Commitment: "vf:Commitment",
        satisfies: { "@id": "vf:satisfies", "@type": "@id" },
        resourceQuantity: "vf:resourceQuantity",
        hasUnit: "om2:hasUnit",
        hasNumericalValue: "om2:hasNumericalValue",
        om2: "http://www.ontology-of-units-of-measure.org/resource/om-2/",
      },
    ],
    type: "Agreement",
    id: "https://market.example/agreements/edc374aa-e580-4a58-9404-f3e8bf8556b2",
    attributedTo: "https://market.example/users/alice",
    stipulates: {
      id: "https://market.example/agreements/edc374aa-e580-4a58-9404-f3e8bf8556b2#primary",
      type: "Commitment",
      satisfies:
        "https://market.example/proposals/ddde9d6f-6f3b-4770-a966-3a18ef006930#primary",
      resourceQuantity: {
        hasUnit: "one",
        hasNumericalValue: "1",
      },
    },
    stipulatesReciprocal: {
      id: "https://market.example/agreements/edc374aa-e580-4a58-9404-f3e8bf8556b2#reciprocal",
      type: "Commitment",
      satisfies:
        "https://market.example/proposals/ddde9d6f-6f3b-4770-a966-3a18ef006930#reciprocal",
      resourceQuantity: {
        hasUnit: "currencyAmount",
        hasNumericalValue: "30.00",
      },
    },
  };
  const agreement = await Agreement.fromJsonLd(json, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });
  deepStrictEqual(
    agreement.id?.href,
    "https://market.example/agreements/edc374aa-e580-4a58-9404-f3e8bf8556b2",
  );
  deepStrictEqual(
    agreement.attributionId?.href,
    "https://market.example/users/alice",
  );
  deepStrictEqual(
    agreement.stipulates?.id?.href,
    "https://market.example/agreements/edc374aa-e580-4a58-9404-f3e8bf8556b2#primary",
  );
  deepStrictEqual(
    agreement.stipulates?.satisfies?.href,
    "https://market.example/proposals/ddde9d6f-6f3b-4770-a966-3a18ef006930#primary",
  );
  deepStrictEqual(
    agreement.stipulates?.resourceQuantity?.numericalValue,
    parseDecimal("1"),
  );
  deepStrictEqual(
    agreement.stipulatesReciprocal?.id?.href,
    "https://market.example/agreements/edc374aa-e580-4a58-9404-f3e8bf8556b2#reciprocal",
  );
  deepStrictEqual(
    agreement.stipulatesReciprocal?.satisfies?.href,
    "https://market.example/proposals/ddde9d6f-6f3b-4770-a966-3a18ef006930#reciprocal",
  );
  deepStrictEqual(
    agreement.stipulatesReciprocal?.resourceQuantity?.numericalValue,
    parseDecimal("30.00"),
  );
});

test("FEP-0837: Full marketplace flow - Proposal => Offer => Accept => Confirmation", async () => {
  // Stage 1: Alice publishes a Proposal.  Its id anchors the intent fragment
  // URI (`#primary`) that the downstream commitments satisfy.
  const proposal = new Proposal({
    id: new URL(
      "https://market.example/proposals/ddde9d6f-6f3b-4770-a966-3a18ef006930",
    ),
    attribution: new URL("https://market.example/users/alice"),
    purpose: "offer",
    publishes: new Intent({
      action: "transfer",
      resourceConformsTo: new URL("https://www.wikidata.org/wiki/Q11442"),
      resourceQuantity: new Measure({
        unit: "one",
        numericalValue: parseDecimal("1"),
      }),
    }),
    to: new URL("https://www.w3.org/ns/activitystreams#Public"),
  });
  ok(proposal.purpose === "offer");
  const primaryIntent = new URL(`${proposal.id?.href}#primary`);

  // Stage 2a: Bob sends Offer(Agreement) whose commitment satisfies the
  // proposal's primary intent.
  const offerId = new URL(
    "https://social.example/objects/fc4af0d2-c3a1-409b-947c-3c5be29f49b0/offer",
  );
  const offer = new Offer({
    id: offerId,
    actor: new URL("https://social.example/users/bob"),
    object: new Agreement({
      stipulates: new Commitment({
        satisfies: primaryIntent,
        resourceQuantity: new Measure({
          unit: "one",
          numericalValue: parseDecimal("1"),
        }),
      }),
    }),
    to: new URL("https://market.example/users/alice"),
  });
  const offerJson = await offer.toJsonLd({
    contextLoader: mockDocumentLoader,
  });
  const offerRestored = await Offer.fromJsonLd(offerJson, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });
  const restoredAgreement = await offerRestored.getObject({
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });
  assertInstanceOf(restoredAgreement, Agreement);
  deepStrictEqual(
    restoredAgreement.stipulates?.satisfies?.href,
    primaryIntent.href,
  );
  deepStrictEqual(
    restoredAgreement.stipulates?.resourceQuantity?.numericalValue,
    parseDecimal("1"),
  );

  // Stage 2b: Alice sends Accept(Offer) with finalized Agreement in `result`.
  const agreementId = new URL(
    "https://market.example/agreements/edc374aa-e580-4a58-9404-f3e8bf8556b2",
  );
  const accept = new Accept({
    id: new URL(
      "https://market.example/activities/059f08fa-31b1-4136-8d76-5987d705a0ab",
    ),
    actor: new URL("https://market.example/users/alice"),
    object: offerId,
    result: new Agreement({
      id: agreementId,
      attribution: new URL("https://market.example/users/alice"),
      stipulates: new Commitment({
        satisfies: primaryIntent,
        resourceQuantity: new Measure({
          unit: "one",
          numericalValue: parseDecimal("1"),
        }),
      }),
    }),
    to: new URL("https://social.example/users/bob"),
  });
  const acceptJson = await accept.toJsonLd({
    contextLoader: mockDocumentLoader,
  });
  const acceptRestored = await Accept.fromJsonLd(acceptJson, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });
  deepStrictEqual(acceptRestored.objectId?.href, offerId.href);
  const acceptResult = await acceptRestored.getResult({
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });
  assertInstanceOf(acceptResult, Agreement);
  deepStrictEqual(acceptResult.id?.href, agreementId.href);

  // Stage 2 alt: Reject(Offer) with a reason.
  const reject = new Reject({
    actor: new URL("https://market.example/users/alice"),
    object: offerId,
    content: "Not available",
    to: new URL("https://social.example/users/bob"),
  });
  const rejectJson = await reject.toJsonLd({
    contextLoader: mockDocumentLoader,
  });
  const rejectRestored = await Reject.fromJsonLd(rejectJson, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });
  deepStrictEqual(rejectRestored.objectId?.href, offerId.href);
  deepStrictEqual(rejectRestored.content?.toString(), "Not available");

  // Stage 3: Confirmation as Create(Document) with `context` linking to the
  // finalized Agreement.  The Create activity needs an @id at the same origin
  // as its embedded Document so cross-origin trust preserves the embedded
  // form (rather than unwinding to a URL reference that would require a fetch).
  const receipt = new Create({
    id: new URL(
      "https://market.example/receipts/ad2f7ee1-6567-413e-a10b-72650cbdc743/create",
    ),
    actor: new URL("https://market.example/users/alice"),
    object: new Document({
      id: new URL(
        "https://market.example/receipts/ad2f7ee1-6567-413e-a10b-72650cbdc743",
      ),
      name: "Receipt",
      contexts: [agreementId],
      published: Temporal.Instant.from("2023-07-03T14:13:41.843794Z"),
    }),
    to: new URL("https://social.example/users/bob"),
  });
  const receiptJson = await receipt.toJsonLd({
    contextLoader: mockDocumentLoader,
  });
  const receiptRestored = await Create.fromJsonLd(receiptJson, {
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });
  const receiptObject = await receiptRestored.getObject({
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });
  assertInstanceOf(receiptObject, Document);
  deepStrictEqual(receiptObject.contextIds[0]?.href, agreementId.href);
});

test("FEP-fe34: Embedded singular values respect cross-origin policy", async () => {
  const context = "https://www.w3.org/ns/activitystreams";
  const victim = "https://victim.example/notes/1";

  for (const ownerId of [null, "https://attacker.example/create"]) {
    for (const crossOrigin of [undefined, "throw", "trust"] as const) {
      // Anonymous parents must enforce the same boundary as named parents.
      const create = await Create.fromJsonLd({
        "@context": context,
        type: "Create",
        ...(ownerId == null ? {} : { id: ownerId }),
        object: {
          "@context": context,
          type: "Note",
          id: victim,
          content: "forged",
        },
      });
      const options = {
        crossOrigin,
        documentLoader: (url: string) =>
          Promise.resolve({
            documentUrl: url,
            contextUrl: null,
            document: {
              "@context": context,
              type: "Note",
              id: victim,
              content: "genuine",
            },
          }),
      };
      if (crossOrigin !== "trust") {
        strictEqual(
          await create.getObject({ ...options, dereference: false }),
          null,
        );
      }
      const result = await create.getObject(options);
      assertInstanceOf(result, Note);
      strictEqual(result.id?.href, victim);
      strictEqual(
        result.content,
        crossOrigin === "trust" ? "forged" : "genuine",
      );
    }
  }
});

test("FEP-fe34: Embedded plural values respect cross-origin policy", async () => {
  const context = "https://www.w3.org/ns/activitystreams";
  const victim = "https://victim.example/notes/1";

  for (const ownerId of [null, "https://attacker.example/collection"]) {
    for (const crossOrigin of [undefined, "throw", "trust"] as const) {
      const collection = await Collection.fromJsonLd({
        "@context": context,
        type: "Collection",
        ...(ownerId == null ? {} : { id: ownerId }),
        items: {
          "@context": context,
          type: "Note",
          id: victim,
          content: "forged",
        },
      });
      const fetched: string[] = [];
      const options = {
        crossOrigin,
        documentLoader: (url: string) => {
          fetched.push(url);
          return Promise.resolve({
            documentUrl: url,
            contextUrl: null,
            document: {
              "@context": context,
              type: "Note",
              id: victim,
              content: "genuine",
            },
          });
        },
      };
      const read = () => Array.fromAsync(collection.getItems(options));

      const results = await read();
      const contents = results.map((result) => {
        assertInstanceOf(result, Note);
        return result.content;
      });
      if (crossOrigin === "trust") {
        deepStrictEqual(contents, ["forged"]);
        deepStrictEqual(fetched, []);
      } else {
        deepStrictEqual(contents, ["genuine"]);
        deepStrictEqual(fetched, [victim]);
      }
    }
  }
});

function getAllProperties(
  type: TypeSchema,
  types: Record<string, TypeSchema>,
): PropertySchema[] {
  const props = [...type.properties];
  if (type.extends != null) {
    props.push(...getAllProperties(types[type.extends], types));
  }
  return props;
}

const ed25519PublicKey = new CryptographicKey({
  id: new URL("https://example.com/person2#key4"),
  owner: new URL("https://example.com/person2"),
  publicKey: await crypto.subtle.importKey(
    "jwk",
    {
      crv: "Ed25519",
      ext: true,
      key_ops: ["verify"],
      kty: "OKP",
      // cSpell: disable
      x: "LR8epAGDe-cVq5p2Tx49CCfphpk1rNhkNoY9i-XEUfg",
      // cSpell: enable
    },
    "Ed25519",
    true,
    ["verify"],
  ),
}) as CryptographicKey & { publicKey: CryptoKey };

const rsaPublicKey = new CryptographicKey({
  id: new URL("https://example.com/key"),
  owner: new URL("https://example.com/person"),
  publicKey: await crypto.subtle.importKey(
    "jwk",
    {
      kty: "RSA",
      alg: "RS256",
      // cSpell: disable
      n:
        "yIB9rotX8G6r6_6toT-x24BUiQ_HaPH1Em9dOt4c94s-OPFoEdH7DY7Iym9A8Ll" +
        "H4JaGF8KD38bLHWe1S4x0jV3gHJKhK7veJfGZCKUENcQecBZ-YWUs5HWvUIX1vVB" +
        "__0luHrg6BQKGOrSOE-WIAxyr0qsWCFfZzQrvSnUD2yvg1arJX2xhms14uxoRd5K" +
        "g9efKSCmmQaNEapicARUmFWrIEpGFa_nUUnqimssAGw1eZFqf3wA4TjhsuARBhGa" +
        "Jtv_3KEa016eMZxy3kDlOjZnXZTaTgWkXdodwUvy8563fes3Al6BlcS2iJ9qbtha" +
        "8rSm0FHqoUKH73JsLPKQIwQ",
      e: "AQAB",
      // cSpell: enable
      key_ops: ["verify"],
      ext: true,
    },
    {
      name: "RSASSA-PKCS1-v1_5",
      hash: "SHA-256",
    },
    true,
    ["verify"],
  ),
}) as CryptographicKey & { publicKey: CryptoKey };

// oxlint-disable-next-line typescript/no-explicit-any
const sampleValues: Record<string, any> = {
  "http://www.w3.org/2001/XMLSchema#boolean": true,
  "http://www.w3.org/2001/XMLSchema#integer": -123,
  "http://www.w3.org/2001/XMLSchema#nonNegativeInteger": 123,
  "http://www.w3.org/2001/XMLSchema#float": 12.34,
  "http://www.w3.org/2001/XMLSchema#decimal": parseDecimal("12.34"),
  "http://www.w3.org/2001/XMLSchema#string": "hello",
  "http://www.w3.org/2001/XMLSchema#anyURI": new URL("https://example.com/"),
  "http://www.w3.org/1999/02/22-rdf-syntax-ns#langString": new LanguageString(
    "hello",
    "en",
  ),
  "http://www.w3.org/2001/XMLSchema#dateTime": Temporal.Instant.from(
    "2024-03-03T08:30:06.796196096Z",
  ),
  "http://www.w3.org/2001/XMLSchema#duration": Temporal.Duration.from({
    hours: 1,
  }),
  "https://w3id.org/security#cryptosuiteString": "eddsa-jcs-2022",
  // oxfmt-ignore
  "https://w3id.org/security#multibase": new Uint8Array([
    0x8f, 0x9b, 0x5a, 0xc9, 0x14, 0x17, 0xd0, 0xd1, 0x88, 0xbe, 0xfa, 0x85,
    0x8f, 0x74, 0x44, 0x98, 0x1d, 0xc8, 0x79, 0xda, 0xba, 0x50, 0x98, 0x3c,
    0x43, 0xeb, 0xcf, 0x72, 0x5f, 0x38, 0x58, 0x11, 0x9f, 0x23, 0xc5, 0xbf,
    0x84, 0x23, 0x76, 0xa2, 0x1d, 0x53, 0xc0, 0xbe, 0x1a, 0xaa, 0x96, 0x6e,
    0x30, 0x65, 0x59, 0x76, 0xf0, 0xb0, 0xdb, 0x78, 0x0d, 0xf5, 0xc1, 0xad,
    0x3f, 0xbd, 0xf3, 0x07,
  ]),
  "fedify:typedString": "hello",
  "fedify:positiveSafeInteger": 123,
  "fedify:langTag": new Intl.Locale("en-Latn-US"),
  "fedify:url": new URL("https://fedify.dev/"),
  "fedify:absoluteIri": new URL("https://creativecommons.org/licenses/by/4.0/"),
  "fedify:gatewayUrl": new URL("https://gateway.example/"),
  "fedify:publicKey": rsaPublicKey.publicKey,
  "fedify:multibaseKey": ed25519PublicKey.publicKey,
  "fedify:proofPurpose": "assertionMethod",
  "fedify:units": "m",
  "fedify:vocabEntityType": Person,
};

const types: Record<string, TypeSchema> =
  navigator?.userAgent === "Cloudflare-Workers"
    ? {} // FIXME: Cloudflare Workers does not support async I/O within global scope
    : await loadSchemaFiles(import.meta.dirname!);
for (const typeUri in types) {
  const type = types[typeUri];
  // @ts-ignore: classes are all different
  const cls = vocab[type.name];
  sampleValues[typeUri] = new cls({
    "@id": "https://example.com/",
    "@type": typeUri,
  });
}

// Mistakes in these declarations do not raise errors: terms or IRI references
// would just be serialized differently, or actors would gain a FIRES context.
if (globalThis.Object.keys(types).length > 0) {
  const firesContext = "https://fires.fedimod.org/context/fires.jsonld";
  const xsd = "http://www.w3.org/2001/XMLSchema#";
  const declarations = globalThis.Object.values(types).flatMap((type) =>
    type.properties.map((property) => ({ type: type.name, property })),
  );
  const firesDeclarations = declarations.filter(({ property }) =>
    property.uri.startsWith(`${firesContext}#`),
  );

  test("FIRES schemas activate their context only through FIRES properties", () => {
    deepStrictEqual(
      firesDeclarations
        .map(({ type, property }) => `${type}.${property.compactName}`)
        .sort(),
      [
        "Advisory.entityKey",
        "Advisory.entityKind",
        "Advisory.labels",
        "Collection.changes",
        "Collection.dataset",
        "Endpoints.changes",
        "Endpoints.snapshot",
        "Recommendation.entityKey",
        "Recommendation.entityKind",
        "Recommendation.labels",
        "Recommendation.recommendedFilters",
        "Recommendation.recommendedPolicy",
        "Retraction.comment",
        "Retraction.entityKey",
        "Retraction.entityKind",
      ],
    );
    for (const { property } of firesDeclarations) {
      strictEqual(property.extraContext, firesContext);
      strictEqual(property.uri, `${firesContext}#${property.compactName}`);
    }
    // Activation is global by property IRI, so declaring it here would add
    // the FIRES context to every actor that has endpoints.
    const endpoints = declarations.filter(
      ({ property }) =>
        property.uri === "https://www.w3.org/ns/activitystreams#endpoints",
    );
    ok(endpoints.some(({ type }) => type === "Dataset"));
    for (const { property } of endpoints) {
      strictEqual(property.extraContext, undefined);
    }
  });

  test("FIRES schemas declare each property the same way everywhere", () => {
    const declared = new Map<
      string,
      { functional: boolean; range: string[] }
    >();
    for (const { property } of firesDeclarations) {
      const { functional = false, range } = property;
      const previous = declared.get(property.uri);
      if (previous != null) deepStrictEqual({ functional, range }, previous);
      declared.set(property.uri, { functional, range: [...range] });
    }
    // The context does not coerce these terms, so explicitly typed strings
    // would not be compacted to plain JSON strings.
    for (const term of [
      "entityKind",
      "entityKey",
      "recommendedPolicy",
      "comment",
    ]) {
      deepStrictEqual(declared.get(`${firesContext}#${term}`), {
        functional: true,
        range: [`${xsd}string`],
      });
    }
    deepStrictEqual(declared.get(`${firesContext}#recommendedFilters`), {
      functional: false,
      range: [`${xsd}string`, `${xsd}anyURI`],
    });
  });
}

const { assertSnapshot } = await import("@std/testing/snapshot").catch(() => ({
  assertSnapshot: () => Promise.resolve(),
}));

for (const typeUri in types) {
  const type = types[typeUri];
  // @ts-ignore: classes are all different
  const cls = vocab[type.name];
  const allProperties = getAllProperties(type, types);
  const initValues = globalThis.Object.fromEntries(
    allProperties.map((property) =>
      !property.functional
        ? [property.pluralName, property.range.map((t) => sampleValues[t])]
        : [property.singularName, sampleValues[property.range[0]]],
    ),
  );

  test(`new ${type.name}() [auto]`, async () => {
    const instance = new cls(initValues);
    for (const property of allProperties) {
      if (areAllScalarTypes(property.range, types)) {
        if (property.functional || property.singularAccessor) {
          deepStrictEqual(
            instance[property.singularName],
            sampleValues[property.range[0]],
          );
        }
        if (!property.functional) {
          deepStrictEqual(
            instance[property.pluralName],
            property.range.map((t) => sampleValues[t]),
          );
        }
      } else {
        if (property.functional || property.singularAccessor) {
          deepStrictEqual(
            await instance[`get${pascalCase(property.singularName)}`].call(
              instance,
              { documentLoader: mockDocumentLoader },
            ),
            sampleValues[property.range[0]],
          );
          deepStrictEqual(
            instance[`${property.singularName}Id`],
            sampleValues[property.range[0]].id,
          );
        }
        if (!property.functional) {
          deepStrictEqual(
            await Array.fromAsync(
              instance[`get${pascalCase(property.pluralName)}`].call(instance, {
                documentLoader: mockDocumentLoader,
              }),
            ),
            property.range.map((t) => sampleValues[t]),
          );
          deepStrictEqual(
            instance[`${property.singularName}Ids`],
            property.range
              .map((t) => sampleValues[t].id)
              .filter((i) => i != null),
          );
        }
      }
    }

    const empty = new cls({});
    for (const property of allProperties) {
      if (areAllScalarTypes(property.range, types)) {
        if (property.functional || property.singularAccessor) {
          deepStrictEqual(empty[property.singularName], null);
        }
        if (!property.functional) {
          deepStrictEqual(empty[property.pluralName], []);
        }
      } else {
        if (property.functional || property.singularAccessor) {
          deepStrictEqual(
            await empty[`get${pascalCase(property.singularName)}`].call(empty, {
              documentLoader: mockDocumentLoader,
            }),
            null,
          );
          deepStrictEqual(empty[`${property.singularName}Id`], null);
        }
        if (!property.functional) {
          deepStrictEqual(
            await Array.fromAsync(
              empty[`get${pascalCase(property.pluralName)}`].call(empty, {
                documentLoader: mockDocumentLoader,
              }),
            ),
            [],
          );
          deepStrictEqual(empty[`${property.singularName}Ids`], []);
        }
      }
    }

    for (const property of allProperties) {
      if (!property.functional && property.singularAccessor) {
        throws(
          () =>
            new cls({
              [property.singularName]: sampleValues[property.range[0]],
              [property.pluralName]: property.range.map((t) => sampleValues[t]),
            }),
          TypeError,
        );
      }
    }

    const instance2 = new cls({
      id: new URL("https://example.com/"),
      ...globalThis.Object.fromEntries(
        allProperties
          .filter((p) => !areAllScalarTypes(p.range, types))
          .map((p) =>
            p.functional
              ? [p.singularName, new URL("https://example.com/test")]
              : [p.pluralName, [new URL("https://example.com/test")]],
          ),
      ),
    });
    for (const property of allProperties) {
      if (areAllScalarTypes(property.range, types)) continue;
      if (property.functional || property.singularAccessor) {
        deepStrictEqual(
          instance2[`${property.singularName}Id`],
          new URL("https://example.com/test"),
        );
      }
      if (!property.functional) {
        deepStrictEqual(instance2[`${property.singularName}Ids`], [
          new URL("https://example.com/test"),
        ]);
      }
    }

    throws(
      () => new cls({ id: 123 as unknown as URL }),
      TypeError,
      "The id must be a URL.",
    );

    for (const property of allProperties) {
      const wrongValues = globalThis.Object.fromEntries(
        globalThis.Object.entries(initValues),
      );
      if (property.functional) {
        wrongValues[property.singularName] = {};
      } else {
        wrongValues[property.pluralName] = [{}];
      }
      throws(() => new cls(wrongValues), TypeError);
    }
  });

  test(`${type.name}.clone() [auto]`, () => {
    const instance = new cls({});
    for (const property of allProperties) {
      if (!property.functional && property.singularAccessor) {
        throws(
          () =>
            instance.clone({
              [property.singularName]: sampleValues[property.range[0]],
              [property.pluralName]: property.range.map((t) => sampleValues[t]),
            }),
          TypeError,
        );
      }
    }

    throws(
      () => instance.clone({ id: 123 as unknown as URL }),
      TypeError,
      "The id must be a URL.",
    );
    for (const property of allProperties) {
      const wrongValues = globalThis.Object.fromEntries(
        globalThis.Object.entries(initValues),
      );
      if (property.functional) {
        wrongValues[property.singularName] = {};
      } else {
        wrongValues[property.pluralName] = [{}];
      }
      throws(() => instance.clone(wrongValues), TypeError);
    }
  });

  for (const property of allProperties) {
    if (areAllScalarTypes(property.range, types)) continue;

    const docLoader = async (url: string) => {
      if (url !== `https://example.com/test`) throw new Error("Not Found");
      return {
        documentUrl: url,
        contextUrl: null,
        document: await sampleValues[property.range[0]].toJsonLd({
          contextLoader: mockDocumentLoader,
        }),
      };
    };

    if (property.functional || property.singularAccessor) {
      test(`${type.name}.get${pascalCase(property.singularName)}() [auto]`, async () => {
        const instance = new cls({
          [property.singularName]: new URL("https://example.com/test"),
        });
        const value = await instance[
          `get${pascalCase(property.singularName)}`
        ].call(instance, { documentLoader: docLoader });
        deepStrictEqual(value, sampleValues[property.range[0]]);

        if (property.untyped) return;
        const wrongRef = new cls({
          [property.singularName]: new URL("https://example.com/wrong-type"),
        });
        await rejects(
          () =>
            wrongRef[`get${pascalCase(property.singularName)}`].call(wrongRef, {
              documentLoader: mockDocumentLoader,
            }),
          TypeError,
        );
      });
    }
    if (!property.functional) {
      test(`${type.name}.get${pascalCase(property.pluralName)}() [auto]`, async () => {
        const instance = new cls({
          [property.pluralName]: [new URL("https://example.com/test")],
        });
        const value = instance[`get${pascalCase(property.pluralName)}`].call(
          instance,
          { documentLoader: docLoader },
        );
        deepStrictEqual(await Array.fromAsync(value), [
          sampleValues[property.range[0]],
        ]);

        if (property.untyped) return;
        const wrongRef = new cls({
          [property.pluralName]: [new URL("https://example.com/wrong-type")],
        });
        await rejects(
          () =>
            Array.fromAsync(
              wrongRef[`get${pascalCase(property.pluralName)}`].call(wrongRef, {
                documentLoader: mockDocumentLoader,
              }),
            ),
          TypeError,
        );
      });
    }
  }

  test(`${type.name}.fromJsonLd() [auto]`, async () => {
    const instance = (await cls.fromJsonLd(
      {
        "@id": "https://example.com/",
        "@type": typeUri,
      },
      { documentLoader: mockDocumentLoader, contextLoader: mockDocumentLoader },
    )) as vocab.Object;
    assertInstanceOf(instance, cls);
    deepStrictEqual(instance.id, new URL("https://example.com/"));
    deepStrictEqual(await instance.toJsonLd(), {
      "@id": "https://example.com/",
      "@type": typeUri,
    });
    if (type.typeless) {
      const compactJsonLd = (await instance.toJsonLd({
        format: "compact",
        contextLoader: mockDocumentLoader,
      })) as Record<string, unknown>;
      ok(
        !("type" in compactJsonLd),
        `${type.name} is typeless; compact output should not have 'type'`,
      );
    } else {
      deepStrictEqual(
        await instance.toJsonLd({
          format: "compact",
          contextLoader: mockDocumentLoader,
        }),
        {
          "@context": type.defaultContext,
          "id": "https://example.com/",
          "type":
            type.compactName ??
            (type.name === "DataIntegrityProof" ? type.name : type.uri),
        },
      );
    }

    if (type.extends != null) {
      await rejects(
        () =>
          cls.fromJsonLd({
            "@id": "https://example.com/",
            "@type": "https://example.com/",
          }),
        TypeError,
      );
    }

    await rejects(() => cls.fromJsonLd(null), TypeError);
    await rejects(() => cls.fromJsonLd(undefined), TypeError);
  });

  test(`${type.name}.toJsonLd() [auto]`, async () => {
    const instance = new cls({
      id: new URL("https://example.com/"),
      ...initValues,
    });
    const jsonLd = await instance.toJsonLd({
      contextLoader: mockDocumentLoader,
    });
    const defaultContexts = Array.isArray(type.defaultContext)
      ? type.defaultContext
      : [type.defaultContext];
    const extraContexts = [
      ...new Set(
        allProperties.flatMap((property) =>
          property.extraContext == null ||
          defaultContexts.some((context) => context === property.extraContext)
            ? []
            : [property.extraContext],
        ),
      ),
    ];
    const isolatedTerms: Record<string, Record<string, unknown>> = {
      CryptographicKey: {
        owner: {
          "@id": "https://w3id.org/security#owner",
          "@type": "@id",
          "@context": null,
        },
      },
      Commitment: {
        resourceQuantity: {
          "@id": "https://w3id.org/valueflows/ont/vf#resourceQuantity",
          "@context": null,
        },
      },
      Intent: {
        availableQuantity: {
          "@id": "https://w3id.org/valueflows/ont/vf#availableQuantity",
          "@context": null,
        },
        minimumQuantity: {
          "@id": "https://w3id.org/valueflows/ont/vf#minimumQuantity",
          "@context": null,
        },
        resourceQuantity: {
          "@id": "https://w3id.org/valueflows/ont/vf#resourceQuantity",
          "@context": null,
        },
      },
    };
    if (isolatedTerms[type.name] != null) {
      deepStrictEqual(jsonLd["@context"], [
        ...defaultContexts,
        isolatedTerms[type.name],
      ]);
    } else if (extraContexts.length === 0) {
      deepStrictEqual(jsonLd["@context"], type.defaultContext);
    } else {
      // Extra contexts follow the default ones in the order their terms are
      // found in the compacted document, not in the property order:
      const context = jsonLd["@context"] as unknown[];
      deepStrictEqual(
        context.slice(0, defaultContexts.length),
        defaultContexts,
      );
      deepStrictEqual(
        context.slice(defaultContexts.length).toSorted(),
        extraContexts.toSorted(),
      );
    }
    if (type.entity) deepStrictEqual(jsonLd.id, "https://example.com/");
    const restored = await cls.fromJsonLd(jsonLd, {
      documentLoader: mockDocumentLoader,
      contextLoader: mockDocumentLoader,
    });
    deepStrictEqual(restored, instance);
    deepStrictEqual(
      await restored.toJsonLd({ contextLoader: mockDocumentLoader }),
      jsonLd,
    );

    const jsonLd2 = await instance.toJsonLd({
      contextLoader: mockDocumentLoader,
      format: "compact",
      context: "https://www.w3.org/ns/activitystreams",
    });
    deepStrictEqual(
      jsonLd2["@context"],
      "https://www.w3.org/ns/activitystreams",
    );
    deepStrictEqual(jsonLd2.id, "https://example.com/");
    const restored2 = await cls.fromJsonLd(jsonLd2, {
      documentLoader: mockDocumentLoader,
      contextLoader: mockDocumentLoader,
    });
    deepStrictEqual(restored2, instance);

    const expanded = await instance.toJsonLd({
      contextLoader: mockDocumentLoader,
      format: "expand",
    });
    const restored3 = await cls.fromJsonLd(expanded, {
      documentLoader: mockDocumentLoader,
      contextLoader: mockDocumentLoader,
    });
    deepStrictEqual(restored3, instance);

    const instance2 = new cls({
      id: new URL("https://example.com/"),
      ...initValues,
      ...globalThis.Object.fromEntries(
        allProperties
          .filter((p) => !areAllScalarTypes(p.range, types))
          .map((p) =>
            p.functional
              ? [p.singularName, new URL("https://example.com/test")]
              : [p.pluralName, [new URL("https://example.com/test")]],
          ),
      ),
    });
    const jsonLd3 = await instance2.toJsonLd({
      contextLoader: mockDocumentLoader,
    });
    const restored4 = await cls.fromJsonLd(jsonLd3, {
      documentLoader: mockDocumentLoader,
      contextLoader: mockDocumentLoader,
    });
    deepStrictEqual(restored4, instance2);

    rejects(
      () =>
        instance.toJsonLd({ context: "https://www.w3.org/ns/activitystreams" }),
      TypeError,
    );
    rejects(
      () =>
        instance.toJsonLd({
          format: "expand",
          context: "https://www.w3.org/ns/activitystreams",
        }),
      TypeError,
    );
  });

  if ("Deno" in globalThis) {
    Deno.test(`Deno.inspect(${type.name}) [auto]`, async (t) => {
      const empty = new cls({});
      deepStrictEqual(Deno.inspect(empty), `${type.name} {}`);

      const instance = new cls({
        id: new URL("https://example.com/"),
        ...initValues,
      });
      await assertSnapshot(t, Deno.inspect(instance));

      const instance2 = instance.clone(
        globalThis.Object.fromEntries(
          allProperties
            .filter((p) => !areAllScalarTypes(p.range, types))
            .map((p) =>
              p.functional
                ? [p.singularName, new URL("https://example.com/")]
                : [p.pluralName, [new URL("https://example.com/")]],
            ),
        ),
      );
      await assertSnapshot(t, Deno.inspect(instance2));

      const instance3 = instance.clone(
        globalThis.Object.fromEntries(
          allProperties
            .filter((p) => !p.functional)
            .map((p) => {
              ok(!p.functional);
              return [
                p.pluralName,
                [sampleValues[p.range[0]], sampleValues[p.range[0]]],
              ];
            }),
        ),
      );
      // @ts-ignore: t is TestContext in node:test but Deno.TestContext in Deno
      await assertSnapshot(t, Deno.inspect(instance3));
    });
  }

  test(`${type.name}.typeId`, () => {
    deepStrictEqual(cls.typeId, new URL(type.uri));
  });
}

test("Announce.getObject() suppresses redirect, context, and private URL logs", async () => {
  // Validate every hop, including private redirect targets, while keeping
  // hostname-based fetch mocks independent of runtime connection pinning.
  const publicFetch = createPublicFetch({
    pinner: () => Promise.resolve(null),
    lookup: () => Promise.resolve([{ address: "93.184.215.14", family: 4 }]),
  });
  const documentLoader = createDocumentLoader(
    {},
    {
      openHop: (url) => publicFetch.openPublicFetch(url),
    },
  );
  const records: LogRecord[] = [];
  const objectUrl = "https://example.com/suppression-object";
  const contextUrl = "https://example.com/suppression-context";
  const scenarios = [
    "redirect limit",
    "redirect loop",
    "context",
    "private",
    "private redirect",
  ];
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
  try {
    for (const scenario of scenarios) {
      fetchMock.spyGlobal();
      let fetches = 0;
      fetchMock.get("begin:https://example.com/", (call) => {
        fetches++;
        if (scenario === "redirect limit") {
          return Response.redirect(
            `https://example.com/redirect-${fetches}`,
            302,
          );
        }
        if (scenario === "redirect loop") {
          return Response.redirect(objectUrl, 302);
        }
        if (scenario === "private redirect") {
          return Response.redirect("http://127.0.0.1/private", 302);
        }
        if (call.url === contextUrl) return new Response(null, { status: 404 });
        return new Response(
          JSON.stringify({
            "@context": ["https://www.w3.org/ns/activitystreams", contextUrl],
            id: objectUrl,
            type: "Note",
          }),
          { headers: { "Content-Type": "application/activity+json" } },
        );
      });
      try {
        for (const suppressError of [true, false, undefined]) {
          records.length = 0;
          fetches = 0;
          const announce = new Announce({
            object: new URL(
              scenario === "private" ? "http://127.0.0.1/private" : objectUrl,
            ),
          });
          if (suppressError) {
            deepStrictEqual(
              await announce.getObject({
                suppressError,
                documentLoader,
                contextLoader: documentLoader,
              }),
              null,
            );
            deepStrictEqual(
              records.filter((r) => r.level === "error"),
              [],
              scenario,
            );
            ok(
              records.some((r) => r.level === "warning"),
              scenario,
            );
          } else {
            await rejects(() =>
              announce.getObject({
                suppressError,
                documentLoader,
                contextLoader: documentLoader,
              }),
            );
            ok(
              records.some((r) => r.level === "error"),
              scenario,
            );
          }
          if (scenario === "private") deepStrictEqual(fetches, 0);
          if (scenario === "private redirect") deepStrictEqual(fetches, 1);
        }
      } finally {
        fetchMock.hardReset();
      }
    }
  } finally {
    await reset();
  }
});

test("suppressed context loading does not persist on fetched objects", async () => {
  const states: (boolean | undefined)[] = [];
  const contextLoader: DocumentLoader = (url, options) => {
    if (url === "https://www.w3.org/ns/activitystreams") {
      return mockDocumentLoader(url);
    }
    states.push(options?.suppressError);
    return Promise.resolve({
      contextUrl: null,
      documentUrl: url,
      document: {
        "@context": {
          as: "https://www.w3.org/ns/activitystreams#",
          name: "as:name",
        },
      },
    });
  };
  const documentLoader: DocumentLoader = (url) =>
    Promise.resolve({
      contextUrl: null,
      documentUrl: url,
      document: {
        "@context": [
          "https://www.w3.org/ns/activitystreams",
          "https://example.com/scoped-context",
        ],
        id: url,
        type: url.endsWith("actor") ? "Person" : "Note",
        attributedTo: "https://example.com/scoped-actor",
      },
    });
  const note = await new Announce({
    object: new URL("https://example.com/scoped-note"),
  }).getObject({
    documentLoader,
    contextLoader,
    suppressError: true,
  });
  assertInstanceOf(note, Note);
  ok(states.includes(true));
  states.length = 0;
  const actor = await note.getAttribution();
  assertInstanceOf(actor, Person);
  ok(states.length > 0);
  deepStrictEqual(states.includes(true), false);
});

test("attribution chains alternate ordinary and portable suppression", async () => {
  const states: (boolean | undefined)[] = [];
  const depths: number[][] = [];
  let hop = 0;
  const contextUrl = "https://example.com/attribution-context";
  const contextLoader: DocumentLoader = (url, options) => {
    if (url !== contextUrl) return mockDocumentLoader(url, options);
    states.push(options?.suppressError);
    const stack = new Error("capture stack").stack;
    ok(stack);
    depths[hop]?.push(stack.split("\n").length);
    return Promise.resolve({
      contextUrl: null,
      documentUrl: url,
      document: {
        "@context": { name: "https://www.w3.org/ns/activitystreams#name" },
      },
    });
  };
  const documentLoader: DocumentLoader = (url) => {
    const hop = Number(new URL(url).pathname.split("/").at(-1));
    return Promise.resolve({
      contextUrl: null,
      documentUrl: url,
      document: {
        "@context": ["https://www.w3.org/ns/activitystreams", contextUrl],
        id: url,
        type: "Person",
        name: `Actor ${hop}`,
        attributedTo: `https://example.com/actors/${hop + 1}`,
      },
    });
  };
  let person = new Person(
    {
      id: new URL("https://example.com/actors/root"),
      attribution: new URL("https://example.com/actors/0"),
    },
    { documentLoader, contextLoader },
  );
  const stackTraceLimit = globalThis.Object.getOwnPropertyDescriptor(
    Error,
    "stackTraceLimit",
  );
  try {
    ok(Reflect.set(Error, "stackTraceLimit", Infinity));
    for (; hop < 100; hop++) {
      depths[hop] = [];
      const next = await person.getAttribution({
        suppressError: true,
        ...(hop % 2 === 0
          ? {}
          : {
              verifyPortableObject: () =>
                Promise.resolve({ verified: true as const }),
            }),
      });
      assertInstanceOf(next, Person);
      deepStrictEqual(next.id, new URL(`https://example.com/actors/${hop}`));
      person = next;
    }
    // Compare the same mode after warmup; a retained wrapper per hop would
    // increase the synchronous call depth even before the stack overflows.
    ok(depths.every((values) => values.length > 0));
    deepStrictEqual(depths[98], depths[2]);
    deepStrictEqual(depths[99], depths[3]);
    ok(states.length >= 100);
    ok(states.every((state) => state === true));
    states.length = 0;
    assertInstanceOf(await person.getAttribution(), Person);
    ok(states.length > 0);
    ok(states.every((state) => state !== true));
  } finally {
    if (stackTraceLimit == null) {
      Reflect.deleteProperty(Error, "stackTraceLimit");
    } else {
      globalThis.Object.defineProperty(
        Error,
        "stackTraceLimit",
        stackTraceLimit,
      );
    }
  }
});

test("portable accessors suppress document and context failure logs", async () => {
  const records: LogRecord[] = [];
  const id = new URL("ap+ef61://did%3Akey%3Az6Mkabc/objects/1");
  const contextUrl = "https://example.com/portable-suppression-context";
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
  try {
    for (const failContext of [false, true]) {
      fetchMock.spyGlobal();
      fetchMock.get("begin:https://example.com/", (call) => {
        if (!failContext || call.url === contextUrl) {
          return new Response(null, { status: 404 });
        }
        return new Response(
          JSON.stringify({
            "@context": ["https://www.w3.org/ns/activitystreams", contextUrl],
            id: "ap://did:key:z6Mkabc/objects/1",
            type: "Note",
          }),
          { headers: { "Content-Type": "application/activity+json" } },
        );
      });
      try {
        for (const suppressError of [true, false, undefined]) {
          records.length = 0;
          const announce = new Announce({ object: id });
          const options = {
            suppressError,
            gateways: ["https://example.com/"],
            verifyPortableObject: () =>
              Promise.resolve({ verified: true as const }),
          };
          if (suppressError) {
            deepStrictEqual(await announce.getObject(options), null);
            deepStrictEqual(
              records.filter((r) => r.level === "error"),
              [],
            );
            ok(records.some((r) => r.level === "warning"));
          } else {
            await rejects(() => announce.getObject(options));
            ok(records.some((r) => r.level === "error"));
          }
        }
      } finally {
        fetchMock.hardReset();
      }
    }
  } finally {
    await reset();
  }
});

test("portable verifiers suppress document logs only during dereferencing", async () => {
  const records: LogRecord[] = [];
  const id = new URL("ap+ef61://did%3Akey%3Az6Mkabc/objects/1");
  const verificationUrl = "https://example.com/verification-document";
  const missingUrl = "https://example.com/missing-verification-document";
  const signal = new AbortController().signal;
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
  try {
    for (const failVerification of [false, true]) {
      fetchMock.spyGlobal();
      fetchMock.get("begin:https://example.com/.well-known/", {
        headers: { "Content-Type": "application/activity+json" },
        body: {
          "@context": "https://www.w3.org/ns/activitystreams",
          id: "ap://did:key:z6Mkabc/objects/1",
          type: "Note",
        },
      });
      fetchMock.get(verificationUrl, {
        status: failVerification ? 404 : 200,
        headers: { "Content-Type": "application/ld+json" },
        body: {},
      });
      fetchMock.get(missingUrl, { status: 404 });
      try {
        for (const suppressError of [true, false, undefined]) {
          records.length = 0;
          const baseLoader = getDocumentLoader({ allowPrivateAddress: true });
          const calls: Parameters<DocumentLoader>[1][] = [];
          const documentLoader: DocumentLoader = (url, options) => {
            calls.push(options);
            return baseLoader(url, options);
          };
          let retainedLoader: DocumentLoader | undefined;
          const loaderOptions = { signal };
          const announce = new Announce({ object: id });
          const object = await announce.getObject({
            suppressError,
            documentLoader,
            gateways: ["https://example.com/"],
            verifyPortableObject: async (_document, options) => {
              retainedLoader = options.documentLoader;
              ok(options.documentLoader);
              await options.documentLoader(verificationUrl, loaderOptions);
              return { verified: true };
            },
          });
          if (failVerification) {
            deepStrictEqual(object, null);
            deepStrictEqual(
              records.some((record) => record.level === "error"),
              !suppressError,
            );
            ok(records.some((record) => record.level === "warning"));
          } else {
            assertInstanceOf(object, Note);
          }
          deepStrictEqual(calls.at(-1)?.signal, signal);
          deepStrictEqual(
            calls.at(-1)?.suppressError,
            suppressError ? true : undefined,
          );
          deepStrictEqual(loaderOptions, { signal });

          // A verifier may retain the loader after success or rejection.
          // Suppression must end when the accessor returns in either case.
          records.length = 0;
          const releasedLoader = retainedLoader;
          ok(releasedLoader);
          await rejects(
            () => releasedLoader(missingUrl, loaderOptions),
            FetchError,
          );
          deepStrictEqual(calls.at(-1), loaderOptions);
          ok(records.some((record) => record.level === "error"));
        }
      } finally {
        fetchMock.hardReset();
      }
    }
  } finally {
    await reset();
  }
});

test("Note.fromJsonLd() accepts date-times without seconds", async () => {
  const cases: readonly (readonly [string, string])[] = [
    ["2024-01-01T10:00Z", "2024-01-01T10:00:00Z"],
    ["2024-01-01T10:00+09:00", "2024-01-01T01:00:00Z"],
    ["2024-01-01T10:00-05:00", "2024-01-01T15:00:00Z"],
    ["2024-01-01T10:00", "2024-01-01T10:00:00Z"],
    ["2024-01-01T10:00.5Z", "2024-01-01T10:00:00.5Z"],
    ["2024-01-01T10:00.5+09:00", "2024-01-01T01:00:00.5Z"],
    ["2024-01-01T10:00.5-05:00", "2024-01-01T15:00:00.5Z"],
    ["2024-01-01T10:00.5", "2024-01-01T10:00:00.5Z"],
  ];
  for (const [published, expected] of cases) {
    const note = await Note.fromJsonLd(
      {
        "@context": "https://www.w3.org/ns/activitystreams",
        type: "Note",
        published,
      },
      {
        documentLoader: mockDocumentLoader,
        contextLoader: mockDocumentLoader,
      },
    );
    // deepStrictEqual() cannot tell Temporal.Instant values apart.
    strictEqual(
      note.published?.toString(),
      Temporal.Instant.from(expected).toString(),
    );
  }
});

test("Question.fromJsonLd() decodes closed values without seconds", async () => {
  const parse = (closed: string | boolean) =>
    Question.fromJsonLd(
      {
        "@context": "https://www.w3.org/ns/activitystreams",
        type: "Question",
        closed,
      },
      {
        documentLoader: mockDocumentLoader,
        contextLoader: mockDocumentLoader,
      },
    );
  const cases: readonly (readonly [string, string])[] = [
    ["2024-01-01T10:00.5Z", "2024-01-01T10:00:00.5Z"],
    ["2024-01-01T10:00.5+09:00", "2024-01-01T01:00:00.5Z"],
  ];
  for (const [closed, expected] of cases) {
    const question = await parse(closed);
    strictEqual(
      question.closed?.toString(),
      Temporal.Instant.from(expected).toString(),
    );
  }
  await rejects(() => parse("2024-02-31T10:00.5Z"), RangeError);
  await rejects(() => parse("Sat, 01 Jan 2024 10:00:00 GMT"), RangeError);
  strictEqual((await parse(true)).closed, true);
  strictEqual((await parse("not a date")).closed, null);
});

test("Note.fromJsonLd() rejects date-times that Temporal cannot parse", async () => {
  await rejects(
    () =>
      Note.fromJsonLd(
        {
          "@context": "https://www.w3.org/ns/activitystreams",
          type: "Note",
          published: "Sat, 01 Jan 2024 10:00:00 GMT",
        },
        {
          documentLoader: mockDocumentLoader,
          contextLoader: mockDocumentLoader,
        },
      ),
    RangeError,
  );
});
