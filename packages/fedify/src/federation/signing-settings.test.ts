import { test } from "@fedify/fixture";
import { Create, Note, Person } from "@fedify/vocab";
import {
  type DocumentLoader,
  FetchError,
  getDocumentLoader,
} from "@fedify/vocab-runtime";
import fetchMock from "fetch-mock";
import {
  deepStrictEqual,
  ok,
  rejects,
  strictEqual,
  throws,
} from "node:assert/strict";
import {
  normalizeSignaturePolicy,
  type SigningSettings,
} from "../sig/policy.ts";
import {
  generatePolicyTestKeyPairs,
  generatePolicyTestKeys,
} from "../testing/policy-keys.ts";
import {
  getAuthenticatedDocumentLoader,
  type HttpSigningKeys,
} from "../utils/docloader.ts";
import type { SenderKeyPair } from "./send.ts";
import type { ForwardActivityOptions } from "./context.ts";
import { type KvStore, MemoryKvStore } from "./kv.ts";
import { createFederation } from "./middleware.ts";
import type { MessageQueue } from "./mq.ts";
import type { Message } from "./queue.ts";
import {
  type ActivitySigningInput,
  type FederationSignaturePolicy,
  type HttpSigningInput,
  splitSignaturePolicy,
} from "./signing.ts";
import {
  getHttpSigningKeys,
  planHttpSigningWithKeys,
} from "./signing-policy.ts";

interface SignatureSummary {
  readonly spec: "rfc9421" | "draft" | null;
  readonly keyId: string | null;
}

/** Tells which HTTP signature scheme signed a request, and with which key. */
function getSignature(request: Request): SignatureSummary {
  const input = request.headers.get("Signature-Input");
  if (input != null) {
    return {
      spec: "rfc9421",
      keyId: input.match(/keyid="([^"]+)"/)?.[1] ?? null,
    };
  }
  const signature = request.headers.get("Signature");
  if (signature != null) {
    return {
      spec: "draft",
      keyId: signature.match(/keyId="([^"]+)"/)?.[1] ?? null,
    };
  }
  return { spec: null, keyId: null };
}

const UNSIGNED: SignatureSummary = { spec: null, keyId: null };

async function withFetchMock<T>(callback: () => Promise<T>): Promise<T> {
  fetchMock.spyGlobal();
  try {
    return await callback();
  } finally {
    fetchMock.hardReset();
  }
}

/** Records the requests to an inbox, which responds as given. */
function mockInbox(
  url: string,
  respond: (count: number) => Response = () =>
    new Response(null, { status: 202 }),
): Request[] {
  const requests: Request[] = [];
  fetchMock.post(url, (call) => {
    requests.push(call.request!.clone() as Request);
    return respond(requests.length);
  });
  return requests;
}

/**
 * Serves a note at every URL of the given hosts, except that
 * `/redirect/<host>` redirects to `/target` on that host, and records
 * the requests.
 */
function mockDocuments(...hosts: string[]): Request[] {
  const requests: Request[] = [];
  for (const host of hosts) {
    fetchMock.get(`begin:https://${host}/`, (call) => {
      requests.push(call.request!.clone() as Request);
      const url = new URL(call.url);
      const redirect = url.pathname.match(/^\/redirect\/(.+)$/);
      if (redirect != null) {
        return new Response(null, {
          status: 302,
          headers: { Location: `https://${redirect[1]}/target` },
        });
      }
      return new Response(
        JSON.stringify({
          "@context": "https://www.w3.org/ns/activitystreams",
          id: call.url,
          type: "Note",
        }),
        { headers: { "Content-Type": "application/activity+json" } },
      );
    });
  }
  return requests;
}

/** A message queue that only records what is enqueued. */
function createRecordingQueue(): MessageQueue & { messages: Message[] } {
  const messages: Message[] = [];
  return {
    messages,
    enqueue(message) {
      messages.push(message as Message);
      return Promise.resolve();
    },
    listen: () => Promise.resolve(),
  };
}

const rsa = (minModulusLength?: number) =>
  ({
    name: "RSASSA-PKCS1-v1_5",
    hash: "SHA-256",
    ...(minModulusLength == null ? {} : { minModulusLength }),
  }) as const;

const recipient = (inbox: string) =>
  new Person({
    id: new URL("https://inbox.example/recipient"),
    inbox: new URL(inbox),
  });

const createActivity = (name: string) =>
  new Create({
    id: new URL(`https://example.com/activities/${name}`),
    actor: new URL("https://example.com/person"),
    object: new Note({
      id: new URL(`https://example.com/notes/${name}`),
      attribution: new URL("https://example.com/person"),
      content: "Hello!",
    }),
  });

interface SentActivity {
  readonly body: Record<string, unknown>;
  readonly signature: SignatureSummary;
}

async function toSentActivity(request: Request): Promise<SentActivity> {
  return { body: await request.json(), signature: getSignature(request) };
}

async function sendImmediately(
  keys: readonly SenderKeyPair[],
  signaturePolicy: FederationSignaturePolicy<void> | undefined,
  signing: SigningSettings | undefined,
  name: string,
): Promise<SentActivity> {
  const inbox = `https://inbox.example/${name}`;
  const requests = mockInbox(inbox);
  const federation = createFederation<void>({
    kv: new MemoryKvStore(),
    allowPrivateAddress: true,
    signaturePolicy,
  });
  const ctx = federation.createContext(new URL("https://example.com/"));
  await ctx.sendActivity([...keys], recipient(inbox), createActivity(name), {
    immediate: true,
    signing,
  });
  strictEqual(requests.length, 1);
  return await toSentActivity(requests[0]);
}

const getCreator = (sent: SentActivity) =>
  (sent.body.signature as Record<string, unknown> | undefined)?.creator;

test("Context.sendActivity() signs as its signing option says", async () => {
  const keys = await generatePolicyTestKeys();
  const actorKeys = [keys.rsa2048, keys.rsa4096, keys.ed25519];
  await withFetchMock(async () => {
    // Without the option, the policy applies:
    const inherited = await sendImmediately(
      actorKeys,
      undefined,
      undefined,
      "inherited",
    );
    strictEqual(getCreator(inherited), keys.rsa2048.keyId.href);
    ok(inherited.body.proof);
    deepStrictEqual(inherited.signature, {
      spec: "rfc9421",
      keyId: keys.rsa2048.keyId.href,
    });
    // false turns a scheme off for the send:
    const off = await sendImmediately(
      actorKeys,
      undefined,
      {
        httpMessageSignatures: false,
        linkedDataSignatures: false,
        objectIntegrityProofs: false,
      },
      "off",
    );
    strictEqual(off.body.signature, undefined);
    strictEqual(off.body.proof, undefined);
    deepStrictEqual(off.signature, {
      spec: "draft",
      keyId: keys.rsa2048.keyId.href,
    });
    // "default" brings back the built-in behavior of a scheme that the policy
    // changes, and a scheme that the option leaves out follows the policy:
    const byDefault = await sendImmediately(
      actorKeys,
      {
        httpMessageSignatures: { sign: false },
        httpSignatures: { sign: { prefer: [rsa(4096)] } },
        linkedDataSignatures: { sign: false },
        objectIntegrityProofs: { sign: false },
      },
      { linkedDataSignatures: "default", httpSignatures: "default" },
      "default",
    );
    strictEqual(getCreator(byDefault), keys.rsa2048.keyId.href);
    strictEqual(byDefault.body.proof, undefined);
    deepStrictEqual(byDefault.signature, {
      spec: "draft",
      keyId: keys.rsa2048.keyId.href,
    });
    // A signing policy chooses the key for the send:
    const preferred = await sendImmediately(
      actorKeys,
      { httpMessageSignatures: { sign: false } },
      {
        httpSignatures: { prefer: [rsa(4096)] },
        linkedDataSignatures: {
          prefer: [{ signatureType: "RsaSignature2017", algorithm: rsa(3072) }],
        },
      },
      "preferred",
    );
    strictEqual(getCreator(preferred), keys.rsa4096.keyId.href);
    deepStrictEqual(preferred.signature, {
      spec: "draft",
      keyId: keys.rsa4096.keyId.href,
    });
  });
});

test("Context.sendActivity() rejects an invalid signing option", async () => {
  const keys = await generatePolicyTestKeys();
  await withFetchMock(async () => {
    const inbox = "https://inbox.example/invalid";
    const requests = mockInbox(inbox);
    const queue = createRecordingQueue();
    const federation = createFederation<void>({
      kv: new MemoryKvStore(),
      queue,
      manuallyStartQueue: true,
      allowPrivateAddress: true,
    });
    const ctx = federation.createContext(new URL("https://example.com/"));
    const invalid: unknown[] = [
      "default",
      { httpSignatures: true },
      { objectIntegrityProofs: { prefer: [] } },
      { linkedDataSignatures: () => false },
      { httpSignature: false },
    ];
    for (const signing of invalid) {
      await rejects(
        () =>
          ctx.sendActivity(
            [keys.rsa2048],
            recipient(inbox),
            createActivity("invalid"),
            { signing: signing as SigningSettings },
          ),
        TypeError,
      );
    }
    strictEqual(queue.messages.length, 0);
    strictEqual(requests.length, 0);
  });
});

test("queued deliveries are signed as the signing option says", async () => {
  const keys = await generatePolicyTestKeys();
  await withFetchMock(async () => {
    const inbox = "https://inbox.example/queued-option";
    // The first delivery fails, so that it is retried:
    const requests = mockInbox(
      inbox,
      (count) => new Response(null, { status: count < 2 ? 500 : 202 }),
    );
    const queue = createRecordingQueue();
    const federation = createFederation<void>({
      kv: new MemoryKvStore(),
      queue,
      manuallyStartQueue: true,
      allowPrivateAddress: true,
    });
    const ctx = federation.createContext(new URL("https://example.com/"));
    const signing: SigningSettings = {
      httpMessageSignatures: false,
      linkedDataSignatures: false,
    };
    await ctx.sendActivity(
      [keys.rsa2048, keys.ed25519],
      recipient(inbox),
      createActivity("queued-option"),
      { signing, fanout: "force" },
    );
    // The fanout message, the outbox message, and its retry all carry
    // the settings:
    const [fanout] = queue.messages.splice(0);
    ok(fanout?.type === "fanout");
    deepStrictEqual(fanout.signing, signing);
    await federation.processQueuedTask(undefined, fanout);
    const [outbox] = queue.messages.splice(0);
    ok(outbox?.type === "outbox");
    deepStrictEqual(outbox.signing, signing);
    await federation.processQueuedTask(undefined, outbox).catch(() => {});
    const [retry] = queue.messages.splice(0);
    ok(retry?.type === "outbox");
    strictEqual(retry.attempt, 1);
    deepStrictEqual(retry.signing, signing);
    await federation.processQueuedTask(undefined, retry);
    strictEqual(requests.length, 2);
    for (const request of requests) {
      const sent = await toSentActivity(request);
      deepStrictEqual(sent.signature, {
        spec: "draft",
        keyId: keys.rsa2048.keyId.href,
      });
      strictEqual(sent.body.signature, undefined);
      // A scheme that the option leaves out signs as usual:
      ok(sent.body.proof);
    }
  });
});

interface CallbackCall {
  readonly scheme: string;
  readonly data: string;
  readonly input: ActivitySigningInput | HttpSigningInput;
}

test("signing callbacks decide how each activity is signed", async () => {
  const keys = await generatePolicyTestKeys();
  const keyPairs = await generatePolicyTestKeyPairs();
  await withFetchMock(async () => {
    const inbox = "https://inbox.example/callbacks";
    const requests = mockInbox(inbox);
    const queue = createRecordingQueue();
    const calls: CallbackCall[] = [];
    const federation = createFederation<string>({
      kv: new MemoryKvStore(),
      queue,
      manuallyStartQueue: true,
      allowPrivateAddress: true,
      signaturePolicy: {
        // A callback that returns nothing chooses the default:
        httpSignatures: {
          sign: (ctx, input) => {
            calls.push({ scheme: "httpSignatures", data: ctx.data, input });
          },
        },
        httpMessageSignatures: {
          sign: async (ctx, input) => {
            await Promise.resolve();
            calls.push({
              scheme: "httpMessageSignatures",
              data: ctx.data,
              input,
            });
            // TypeScript widens the only literal that an async function
            // returns, so it is kept with a const assertion:
            return false as const;
          },
        },
        linkedDataSignatures: {
          sign: (ctx, input) => {
            calls.push({
              scheme: "linkedDataSignatures",
              data: ctx.data,
              input,
            });
            return {
              prefer: [
                { signatureType: "RsaSignature2017", algorithm: rsa(3072) },
              ],
            };
          },
        },
        objectIntegrityProofs: {
          sign: (ctx, input) => {
            calls.push({
              scheme: "objectIntegrityProofs",
              data: ctx.data,
              input,
            });
            return false;
          },
          verify: { allow: ["eddsa-jcs-2022"] },
        },
      },
    });
    federation
      .setActorDispatcher("/users/{identifier}", () => null)
      .setKeyPairsDispatcher(() => [keyPairs.rsa2048, keyPairs.ed25519]);
    const ctx = federation.createContext(
      new URL("https://example.com/"),
      "data",
    );
    const actorKeys = [keys.rsa2048, keys.rsa4096, keys.ed25519];
    await ctx.sendActivity(
      actorKeys,
      recipient(inbox),
      createActivity("callbacks"),
      { fanout: "skip" },
    );
    // Each callback is called once, with the context and what is signed:
    deepStrictEqual(calls.map((call) => call.scheme).sort(), [
      "httpMessageSignatures",
      "httpSignatures",
      "linkedDataSignatures",
      "objectIntegrityProofs",
    ]);
    for (const { scheme, data, input } of calls) {
      strictEqual(data, "data");
      strictEqual(
        "kind" in input ? input.kind : undefined,
        scheme.startsWith("http") ? "delivery" : undefined,
      );
      ok("activity" in input && input.activity instanceof Create);
      strictEqual(
        input.activity.id?.href,
        "https://example.com/activities/callbacks",
      );
      deepStrictEqual(input.sender, {
        type: "keys",
        keyIds: actorKeys.map((key) => key.keyId),
      });
    }
    // The queued message records what the callbacks decided, the default
    // included, so the workers sign accordingly without calling them:
    const [outbox] = queue.messages.splice(0);
    ok(outbox?.type === "outbox");
    strictEqual(outbox.signing?.httpSignatures, "default");
    strictEqual(outbox.signing?.httpMessageSignatures, false);
    strictEqual(outbox.signing?.objectIntegrityProofs, false);
    ok(typeof outbox.signing?.linkedDataSignatures === "object");
    await federation.processQueuedTask("data", outbox);
    strictEqual(calls.length, 4);
    strictEqual(requests.length, 1);
    const sent = await toSentActivity(requests[0]);
    deepStrictEqual(sent.signature, {
      spec: "draft",
      keyId: keys.rsa2048.keyId.href,
    });
    strictEqual(getCreator(sent), keys.rsa4096.keyId.href);
    strictEqual(sent.body.proof, undefined);

    // A scheme that the call sets does not have its callback called:
    calls.length = 0;
    requests.length = 0;
    await ctx.sendActivity(
      actorKeys,
      recipient(inbox),
      createActivity("callbacks-explicit"),
      {
        immediate: true,
        signing: {
          httpMessageSignatures: "default",
          objectIntegrityProofs: "default",
        },
      },
    );
    deepStrictEqual(calls.map((call) => call.scheme).sort(), [
      "httpSignatures",
      "linkedDataSignatures",
    ]);
    strictEqual(requests.length, 1);
    const explicit = await toSentActivity(requests[0]);
    deepStrictEqual(explicit.signature, {
      spec: "rfc9421",
      keyId: keys.rsa2048.keyId.href,
    });
    ok(explicit.body.proof);

    // An actor that sends is told by its identifier:
    calls.length = 0;
    await ctx.sendActivity(
      { identifier: "alice" },
      recipient(inbox),
      createActivity("callbacks-actor"),
      { immediate: true },
    );
    strictEqual(calls.length, 4);
    for (const { input } of calls) {
      ok("sender" in input);
      deepStrictEqual(input.sender, { type: "actor", identifier: "alice" });
    }
  });
});

test("an invalid result of a signing callback fails the send", async () => {
  const keys = await generatePolicyTestKeys();
  await withFetchMock(async () => {
    const inbox = "https://inbox.example/invalid-callback";
    const requests = mockInbox(inbox);
    const queue = createRecordingQueue();
    for (const result of [true, { prefer: [] }, { prefer: ["unknown"] }]) {
      const federation = createFederation<void>({
        kv: new MemoryKvStore(),
        queue,
        manuallyStartQueue: true,
        allowPrivateAddress: true,
        signaturePolicy: {
          objectIntegrityProofs: { sign: () => result as never },
        },
      });
      const ctx = federation.createContext(new URL("https://example.com/"));
      await rejects(
        () =>
          ctx.sendActivity(
            [keys.rsa2048, keys.ed25519],
            recipient(inbox),
            createActivity("invalid-callback"),
          ),
        TypeError,
      );
    }
    strictEqual(queue.messages.length, 0);
    strictEqual(requests.length, 0);
  });
});

test("signing callbacks decide how each document fetch is signed", async () => {
  const keys = await generatePolicyTestKeys();
  const keyPairs = await generatePolicyTestKeyPairs();
  await withFetchMock(async () => {
    const requests = mockDocuments(
      "both.example",
      "draft.example",
      "unsigned.example",
    );
    const getHost = (input: HttpSigningInput) =>
      input.kind === "document-fetch" ? input.url.host : undefined;
    // Each loader fetches documents of its own, since the built-in loader
    // that fetches without a signature caches what it fetches:
    const getUrls = (loader: number) => [
      `https://both.example/note/${loader}`,
      `https://draft.example/note/${loader}`,
      `https://unsigned.example/note/${loader}`,
      // The redirect is signed as decided for the URL that the loader
      // was called with, not for the URL it leads to:
      `https://draft.example/redirect/both.example?loader=${loader}`,
    ];
    const load = async (custom: boolean) => {
      const calls: HttpSigningInput[] = [];
      const factoryCalls: { identity: string; signingKeys: string }[] = [];
      const federation = createFederation<void>({
        kv: new MemoryKvStore(),
        signaturePolicy: {
          httpMessageSignatures: {
            sign: (_ctx, input) => {
              calls.push(input);
              return getHost(input) === "both.example" ? undefined : false;
            },
          },
          httpSignatures: {
            sign: (_ctx, input) =>
              getHost(input) === "unsigned.example" ? false : "default",
          },
        },
        ...(custom
          ? {
              authenticatedDocumentLoaderFactory: (identity, options) => {
                factoryCalls.push({
                  identity: identity.keyId.href,
                  signingKeys: typeof options?.signingKeys,
                });
                return getAuthenticatedDocumentLoader(identity, {
                  ...options,
                  allowPrivateAddress: true,
                });
              },
            }
          : { allowPrivateAddress: true }),
      });
      federation
        .setActorDispatcher("/users/{identifier}", () => null)
        .setKeyPairsDispatcher(() => [keyPairs.rsa2048, keyPairs.ed25519]);
      const ctx = federation.createContext(new URL("https://example.com/"));
      const loaders = [
        ctx.getDocumentLoader(keys.rsa2048),
        await ctx.getDocumentLoader({ identifier: "alice" }),
      ];
      const signatures: SignatureSummary[][] = [];
      for (const [i, loader] of loaders.entries()) {
        for (const url of getUrls(i)) {
          requests.length = 0;
          const { document } = await loader(url);
          ok(document != null);
          signatures.push(requests.map(getSignature));
        }
      }
      return { calls, factoryCalls, signatures };
    };
    const actorKeyId = "https://example.com/users/alice#main-key";
    for (const custom of [false, true]) {
      const { calls, factoryCalls, signatures } = await load(custom);
      const expected = (keyId: string): SignatureSummary[][] => [
        [{ spec: "rfc9421", keyId }],
        [{ spec: "draft", keyId }],
        [UNSIGNED],
        [
          { spec: "draft", keyId },
          { spec: "draft", keyId },
        ],
      ];
      deepStrictEqual(signatures, [
        ...expected(keys.rsa2048.keyId.href),
        ...expected(actorKeyId),
      ]);
      // The callback is called once per call of a loader, with the URL
      // the loader was called with, and who signs:
      deepStrictEqual(
        calls.map((input) =>
          input.kind === "document-fetch"
            ? [input.url.href, input.signer]
            : null,
        ),
        [
          { type: "keys" as const, keyIds: [keys.rsa2048.keyId] },
          { type: "actor" as const, identifier: "alice" },
        ].flatMap((signer, i) => getUrls(i).map((url) => [url, signer])),
      );
      // A custom factory is called once per loader, before any document is
      // known, with a function that gives the keys for each document:
      deepStrictEqual(
        factoryCalls,
        custom
          ? [
              { identity: keys.rsa2048.keyId.href, signingKeys: "function" },
              { identity: actorKeyId, signingKeys: "function" },
            ]
          : [],
      );
    }
  });
});

test("a custom factory gets the keys and the mode that a signing callback chooses", async () => {
  const keys = await generatePolicyTestKeys();
  const received: HttpSigningKeys[] = [];
  const federation = createFederation<void>({
    kv: new MemoryKvStore(),
    signaturePolicy: {
      httpSignatures: { sign: false },
      httpMessageSignatures: {
        sign: (_ctx, input) =>
          input.kind === "document-fetch" &&
          input.url.host === "explicit.example"
            ? { prefer: [rsa(4096), rsa()] }
            : undefined,
      },
    },
    authenticatedDocumentLoaderFactory: (_identity, options) => {
      const signingKeys = options?.signingKeys;
      ok(typeof signingKeys === "function");
      return async (url) => {
        received.push(await signingKeys(new URL(url)));
        return { contextUrl: null, document: {}, documentUrl: url };
      };
    },
  });
  const ctx = federation.createContext(new URL("https://example.com/"));
  const loader = ctx.getDocumentLoader(keys.rsa2048);
  await loader("https://explicit.example/note");
  await loader("https://default.example/note");
  deepStrictEqual(received, [
    // An explicit setting allows a single signature per request:
    {
      httpMessageSignatures: {
        keyId: keys.rsa2048.keyId,
        privateKey: keys.rsa2048.privateKey,
        mode: "first-match",
      },
    },
    {
      httpMessageSignatures: {
        keyId: keys.rsa2048.keyId,
        privateKey: keys.rsa2048.privateKey,
      },
    },
  ]);
});

test("planHttpSigningWithKeys() keeps the mode that comes with a key", async () => {
  const keys = await generatePolicyTestKeys();
  const subject = { description: "the requests of a test" };
  const withMode = planHttpSigningWithKeys(
    undefined,
    { httpMessageSignatures: { ...keys.rsa2048, mode: "first-match" } },
    subject,
  );
  strictEqual(withMode.rfc9421Mode, "first-match");
  strictEqual(
    getHttpSigningKeys(withMode).httpMessageSignatures?.mode,
    "first-match",
  );
  const withoutMode = planHttpSigningWithKeys(
    undefined,
    { httpMessageSignatures: keys.rsa2048 },
    subject,
  );
  strictEqual(withoutMode.rfc9421Mode, undefined);
  ok(!("mode" in getHttpSigningKeys(withoutMode).httpMessageSignatures!));
  // An explicit setting of the policy decides the mode by itself:
  const explicit = planHttpSigningWithKeys(
    { httpMessageSignatures: { sign: { prefer: [rsa()] } } },
    { httpMessageSignatures: keys.rsa2048 },
    subject,
  );
  strictEqual(explicit.rfc9421Mode, "first-match");
});

test("getAuthenticatedDocumentLoader() asks a signing keys function for each document", async () => {
  const keys = await generatePolicyTestKeys();
  await withFetchMock(async () => {
    const requests = mockDocuments(
      "both.example",
      "draft.example",
      "unsigned.example",
    );
    const urls: string[] = [];
    const signingKeys = (url: URL): HttpSigningKeys => {
      urls.push(url.href);
      switch (url.host) {
        case "both.example":
          return {
            httpSignatures: keys.rsa4096,
            httpMessageSignatures: keys.rsa2048,
          };
        case "draft.example":
          return { httpSignatures: keys.rsa4096 };
        default:
          return {};
      }
    };
    const load = async (
      url: string,
      options: Parameters<typeof getAuthenticatedDocumentLoader>[1] = {},
    ) => {
      requests.length = 0;
      // The identity is not used:
      const loader = getAuthenticatedDocumentLoader(keys.rsa3072, {
        signingKeys,
        allowPrivateAddress: true,
        ...options,
      });
      const { document } = await loader(url);
      ok(document != null);
      return requests.map(getSignature);
    };
    deepStrictEqual(await load("https://both.example/note"), [
      { spec: "rfc9421", keyId: keys.rsa2048.keyId.href },
    ]);
    deepStrictEqual(await load("https://draft.example/note"), [
      { spec: "draft", keyId: keys.rsa4096.keyId.href },
    ]);
    // Without a key, the document is fetched without a signature:
    deepStrictEqual(await load("https://unsigned.example/note"), [UNSIGNED]);
    // The keys for the URL that the loader was called with sign
    // the redirect too:
    deepStrictEqual(await load("https://draft.example/redirect/both.example"), [
      { spec: "draft", keyId: keys.rsa4096.keyId.href },
      { spec: "draft", keyId: keys.rsa4096.keyId.href },
    ]);
    // The policy still turns off a scheme, even all of them:
    deepStrictEqual(
      await load("https://both.example/policy", {
        signaturePolicy: { httpMessageSignatures: { sign: false } },
      }),
      [{ spec: "draft", keyId: keys.rsa4096.keyId.href }],
    );
    deepStrictEqual(
      await load("https://both.example/off", {
        signaturePolicy: {
          httpSignatures: { sign: false },
          httpMessageSignatures: { sign: false },
        },
      }),
      [UNSIGNED],
    );
    // The function is called once per call of the loader:
    deepStrictEqual(urls, [
      "https://both.example/note",
      "https://draft.example/note",
      "https://unsigned.example/note",
      "https://draft.example/redirect/both.example",
      "https://both.example/policy",
      "https://both.example/off",
    ]);

    // An invalid key or a failing function fails the call, not the creation:
    requests.length = 0;
    const invalid = getAuthenticatedDocumentLoader(keys.rsa3072, {
      signingKeys: () =>
        Promise.resolve({
          httpMessageSignatures: {
            keyId: keys.rsa2048.keyId,
            privateKey: keys.rsa2048.publicKey,
          },
        }),
      allowPrivateAddress: true,
    });
    await rejects(() => invalid("https://both.example/invalid"), TypeError);
    const failing = getAuthenticatedDocumentLoader(keys.rsa3072, {
      signingKeys: () => {
        throw new RangeError("No keys.");
      },
      allowPrivateAddress: true,
    });
    await rejects(() => failing("https://both.example/failing"), RangeError);
    strictEqual(requests.length, 0);
  });
});

test("ForwardActivityOptions has no signing option", () => {
  // Forwarding creates no signature in the body and signs its requests as
  // the policy says, so it does not take the settings of a single send:
  const options: ForwardActivityOptions = {
    skipIfUnsigned: true,
    // @ts-expect-error: forwarding takes no signing settings.
    signing: { httpSignatures: false },
  };
  ok(options.skipIfUnsigned);
});

test("splitSignaturePolicy() keeps settings that are inherited or not enumerable", () => {
  const sign = () => false as const;
  // A scheme whose settings a class defines:
  class Scheme {
    sign() {
      return false as const;
    }
    get verify() {
      return false as const;
    }
  }
  const scheme = new Scheme();
  const split = splitSignaturePolicy<void>({
    httpSignatures: scheme,
    linkedDataSignatures: { sign, verify: false },
    objectIntegrityProofs: { verify: { allow: ["eddsa-jcs-2022"] } },
  });
  strictEqual(split.callbacks?.httpSignatures, scheme.sign);
  strictEqual(split.callbacks?.linkedDataSignatures, sign);
  // The callbacks are taken out, and the rest stays as it is validated:
  deepStrictEqual(normalizeSignaturePolicy(split.policy), {
    httpSignatures: { verify: false },
    linkedDataSignatures: { verify: false },
    objectIntegrityProofs: { verify: { allow: ["eddsa-jcs-2022"] } },
  });
  // A policy whose schemes a class defines:
  class Policy {
    get httpMessageSignatures() {
      return { sign, verify: false as const };
    }
    get httpSignatures() {
      return { verify: false as const };
    }
  }
  const inherited = splitSignaturePolicy<void>(new Policy());
  strictEqual(inherited.callbacks?.httpMessageSignatures, sign);
  deepStrictEqual(normalizeSignaturePolicy(inherited.policy), {
    httpMessageSignatures: { verify: false },
    httpSignatures: { verify: false },
  });
  // An unknown property is still there to be rejected:
  const unknown = splitSignaturePolicy<void>({
    httpSignatures: { sign, verify: false, unknown: true },
  } as never);
  throws(() => normalizeSignaturePolicy(unknown.policy), TypeError);
});

const isTimeout = (error: unknown) =>
  error instanceof FetchError &&
  error.cause instanceof DOMException &&
  error.cause.name === "TimeoutError";

/** Checks that a loader whose signing decision never settles gives up. */
async function assertSigningDecisionIsBounded(
  getLoader: () => DocumentLoader | Promise<DocumentLoader>,
  requests: Request[],
  decide: PromiseWithResolvers<void>,
): Promise<void> {
  // The decision is held to the timeout of the call:
  const loader = await getLoader();
  await rejects(() => loader("https://both.example/stalled"), isTimeout);
  // and to its abort signal:
  const controller = new AbortController();
  const reason = new Error("Aborted.");
  const loading = loader("https://both.example/aborted", {
    signal: controller.signal,
  });
  controller.abort(reason);
  await rejects(loading, (error) => error === reason);
  // A decision that comes too late starts no request:
  decide.resolve();
  await new Promise((resolve) => setTimeout(resolve, 20));
  strictEqual(requests.length, 0);
}

test("getAuthenticatedDocumentLoader() holds a signing keys function to the timeout", async () => {
  const keys = await generatePolicyTestKeys();
  await withFetchMock(async () => {
    const requests = mockDocuments("both.example");
    const decide = Promise.withResolvers<void>();
    await assertSigningDecisionIsBounded(
      () =>
        getAuthenticatedDocumentLoader(keys.rsa3072, {
          signingKeys: async () => {
            await decide.promise;
            return { httpSignatures: keys.rsa2048 };
          },
          allowPrivateAddress: true,
          timeout: 50,
        }),
      requests,
      decide,
    );
    // An invalid timeout fails the creation, as it does with the keys:
    throws(
      () =>
        getAuthenticatedDocumentLoader(keys.rsa3072, {
          signingKeys: () => ({}),
          timeout: -1,
        }),
      RangeError,
    );
  });
});

test("signing callbacks are held to the timeout of the document loader", async () => {
  const keys = await generatePolicyTestKeys();
  await withFetchMock(async () => {
    const requests = mockDocuments("both.example");
    for (const custom of [false, true]) {
      requests.length = 0;
      const decide = Promise.withResolvers<void>();
      const federation = createFederation<void>({
        kv: new MemoryKvStore(),
        signaturePolicy: {
          httpSignatures: {
            sign: async () => {
              await decide.promise;
            },
          },
        },
        ...(custom
          ? {
              authenticatedDocumentLoaderFactory: (identity, options) =>
                getAuthenticatedDocumentLoader(identity, {
                  ...options,
                  allowPrivateAddress: true,
                  timeout: 50,
                }),
            }
          : {
              allowPrivateAddress: true,
              documentLoaderTimeout: { milliseconds: 50 },
            }),
      });
      const ctx = federation.createContext(new URL("https://example.com/"));
      await assertSigningDecisionIsBounded(
        () => ctx.getDocumentLoader(keys.rsa2048),
        requests,
        decide,
      );
    }
  });
});

test("a document loader with signing callbacks keeps one spec write in flight", async () => {
  const keys = await generatePolicyTestKeys();
  await withFetchMock(async () => {
    const requests = mockDocuments("both.example");
    // A store where writing which HTTP signature spec a server takes never
    // settles:
    const store = new MemoryKvStore();
    let specWrites = 0;
    const kv: KvStore = {
      get: (key) => store.get(key),
      set: (key, value, options) => {
        if (key.includes("httpMessageSignaturesSpec")) {
          specWrites++;
          return new Promise<void>(() => {});
        }
        return store.set(key, value, options);
      },
      delete: (key) => store.delete(key),
      list: (prefix) => store.list(prefix),
    };
    const federation = createFederation<void>({
      kv,
      allowPrivateAddress: true,
      documentLoaderTimeout: { milliseconds: 200 },
      signaturePolicy: { httpSignatures: { sign: () => undefined } },
    });
    const ctx = federation.createContext(new URL("https://example.com/"));
    const loader = ctx.getDocumentLoader(keys.rsa2048);
    // The first call learns the spec, and times out while it is written:
    await rejects(() => loader("https://both.example/first"), isTimeout);
    strictEqual(specWrites, 1);
    // The calls that follow do not wait for another write of their own,
    // although each of them asks the callback and makes a loader for its
    // plan:
    const { document } = await loader("https://both.example/second");
    ok(document != null);
    strictEqual(specWrites, 1);
    strictEqual(requests.length, 2);
  });
});

test("signing callbacks are called for an actor without a key that can sign", async () => {
  await withFetchMock(async () => {
    const requests = mockDocuments("unsigned.example");
    for (const custom of [false, true]) {
      requests.length = 0;
      const calls: string[] = [];
      let factoryCalls = 0;
      const federation = createFederation<void>({
        kv: new MemoryKvStore(),
        signaturePolicy: {
          httpSignatures: {
            sign: (_ctx, input) => {
              if (input.kind !== "document-fetch") return;
              calls.push(input.url.href);
              if (input.url.pathname === "/refused") {
                throw new RangeError("Refused.");
              }
            },
          },
        },
        ...(custom
          ? {
              authenticatedDocumentLoaderFactory: (identity, options) => {
                factoryCalls++;
                return getAuthenticatedDocumentLoader(identity, options);
              },
              documentLoaderFactory: () =>
                getDocumentLoader({ allowPrivateAddress: true }),
            }
          : { allowPrivateAddress: true }),
      });
      federation
        .setActorDispatcher("/users/{identifier}", () => null)
        .setKeyPairsDispatcher(() => []);
      const ctx = federation.createContext(new URL("https://example.com/"));
      const loader = await ctx.getDocumentLoader({ identifier: "alice" });
      // The callback is still asked about each document, which is fetched
      // without a signature:
      const url = `https://unsigned.example/note?custom=${custom}`;
      const { document } = await loader(url);
      ok(document != null);
      deepStrictEqual(requests.map(getSignature), [UNSIGNED]);
      // What it throws fails the call:
      await rejects(
        () => loader("https://unsigned.example/refused"),
        RangeError,
      );
      deepStrictEqual(calls, [url, "https://unsigned.example/refused"]);
      strictEqual(requests.length, 1);
      // A custom factory, which takes an identity, is not called:
      strictEqual(factoryCalls, 0);
    }
  });
});
