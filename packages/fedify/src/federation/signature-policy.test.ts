import { mockDocumentLoader, test } from "@fedify/fixture";
import { Offer } from "@fedify/vocab";
import { configure, type LogRecord, reset } from "@logtape/logtape";
import { deepStrictEqual, ok, strictEqual, throws } from "node:assert/strict";
import { signRequest } from "../sig/http.ts";
import type { SignaturePolicy } from "../sig/policy.ts";
import { signObject } from "../sig/proof.ts";
import {
  ed25519Multikey,
  ed25519PrivateKey,
  rsaPrivateKey3,
  rsaPublicKey3,
} from "../testing/keys.ts";
import { MemoryKvStore } from "./kv.ts";
import { createFederation } from "./middleware.ts";
import type { Message } from "./queue.ts";

async function captureLogs<T>(
  callback: () => T | Promise<T>,
): Promise<[T, LogRecord[]]> {
  const records: LogRecord[] = [];
  await configure({
    sinks: { buffer: (record: LogRecord) => records.push(record) },
    loggers: [
      { category: "fedify", sinks: ["buffer"], lowestLevel: "debug" },
      { category: ["logtape", "meta"], sinks: [], lowestLevel: "fatal" },
    ],
    reset: true,
  });
  try {
    return [await callback(), records];
  } finally {
    await reset();
  }
}

test("createFederation() rejects invalid signature policies", () => {
  const invalid = [
    { httpSignatures: { sign: { prefer: [] } } },
    { objectIntegrityProofs: { verify: { allow: ["unknown-2099"] } } },
    {
      httpMessageSignatures: {
        verify: {
          allow: [
            {
              name: "RSASSA-PKCS1-v1_5",
              hash: "SHA-256",
              minModulusLength: 0,
            },
          ],
        },
      },
    },
  ];
  for (const signaturePolicy of invalid) {
    throws(
      () =>
        createFederation<void>({
          kv: new MemoryKvStore(),
          signaturePolicy: signaturePolicy as SignaturePolicy,
        }),
      TypeError,
    );
  }
});

test("createFederation() rejects sparse signature policy lists", () => {
  const rsa = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" } as const;
  const create = (signaturePolicy: SignaturePolicy) =>
    createFederation<void>({ kv: new MemoryKvStore(), signaturePolicy });
  throws(
    () => create({ httpSignatures: { sign: { prefer: new Array(1) } } }),
    TypeError,
  );
  throws(
    () =>
      create({ httpMessageSignatures: { verify: { allow: new Array(1) } } }),
    TypeError,
  );
  const holed = [rsa, rsa];
  delete (holed as (typeof rsa | undefined)[])[0];
  throws(
    () => create({ httpSignatures: { sign: { prefer: holed } } }),
    TypeError,
  );
  // The same lists without holes are valid:
  create({ httpSignatures: { sign: { prefer: [rsa, rsa] } } });
  create({ httpMessageSignatures: { verify: { allow: [rsa] } } });
});

test("createFederation() warns about likely signature policy mistakes", async () => {
  const [, records] = await captureLogs(() => {
    createFederation<void>({
      kv: new MemoryKvStore(),
      firstKnock: "rfc9421",
      signaturePolicy: { httpMessageSignatures: { sign: false } },
    });
    // firstKnock defaults to "rfc9421":
    createFederation<void>({
      kv: new MemoryKvStore(),
      signaturePolicy: { httpMessageSignatures: { sign: false } },
    });
    createFederation<void>({
      kv: new MemoryKvStore(),
      signaturePolicy: {
        httpSignatures: { verify: false },
        httpMessageSignatures: { verify: false },
        linkedDataSignatures: { verify: false },
        objectIntegrityProofs: { verify: false },
      },
    });
    createFederation<void>({
      kv: new MemoryKvStore(),
      signaturePolicy: { httpSignatures: { sign: false } },
    });
  });
  const warnings = records.filter((r) => r.level === "warning");
  strictEqual(warnings.length, 3);
});

test("RequestContext.getSignedKey() applies the signature policy", async () => {
  const request = await signRequest(
    new Request("https://example.com/users/someone/outbox"),
    rsaPrivateKey3,
    rsaPublicKey3.id!,
    { spec: "draft-cavage-http-signatures-12" },
  );
  const getSignedKey = (signaturePolicy?: SignaturePolicy | null) =>
    createFederation<void>({
      kv: new MemoryKvStore(),
      documentLoaderFactory: () => mockDocumentLoader,
      contextLoaderFactory: () => mockDocumentLoader,
      signaturePolicy,
    })
      .createContext(request.clone() as Request, undefined)
      .getSignedKey();
  ok(await getSignedKey());
  strictEqual(await getSignedKey({ httpSignatures: { verify: false } }), null);
  ok(await getSignedKey({ httpMessageSignatures: { verify: false } }));
});

test("createFederation() treats a null signature policy as omitted", async () => {
  const create = (signaturePolicy?: SignaturePolicy | null) =>
    createFederation<void>({
      kv: new MemoryKvStore(),
      documentLoaderFactory: () => mockDocumentLoader,
      contextLoaderFactory: () => mockDocumentLoader,
      signaturePolicy,
    });
  // The type accepts null, and the federation has no policy:
  const federation = create(null) as unknown as { signaturePolicy?: unknown };
  strictEqual(federation.signaturePolicy, undefined);
  const request = await signRequest(
    new Request("https://example.com/users/someone/outbox"),
    rsaPrivateKey3,
    rsaPublicKey3.id!,
    { spec: "draft-cavage-http-signatures-12" },
  );
  const getSignedKey = (signaturePolicy?: SignaturePolicy | null) =>
    create(signaturePolicy)
      .createContext(request.clone() as Request, undefined)
      .getSignedKey();
  const signedKey = await getSignedKey(null);
  ok(signedKey != null);
  deepStrictEqual(signedKey.id, (await getSignedKey())?.id);
});

test("Context.routeActivity() applies the proof verification policy", async (t) => {
  // An activity without an ID is authenticated only by its proof, since it
  // cannot be fetched instead:
  const signedOffer = await signObject(
    new Offer({ actor: new URL("https://example.com/person2") }),
    ed25519PrivateKey,
    ed25519Multikey.id!,
    { contextLoader: mockDocumentLoader },
  );
  const cases: [string, SignaturePolicy | undefined, boolean][] = [
    ["without a policy", undefined, true],
    [
      "proofs allowed",
      { objectIntegrityProofs: { verify: { allow: ["eddsa-jcs-2022"] } } },
      true,
    ],
    ["proofs disabled", { objectIntegrityProofs: { verify: false } }, false],
  ];
  for (const [name, signaturePolicy, routed] of cases) {
    await t.step(`${name} (immediate)`, async () => {
      const federation = createFederation<void>({
        kv: new MemoryKvStore(),
        documentLoaderFactory: () => mockDocumentLoader,
        contextLoaderFactory: () => mockDocumentLoader,
        signaturePolicy,
      });
      const offers: Offer[] = [];
      federation
        .setInboxListeners("/u/{identifier}/i", "/i")
        .on(Offer, (_, offer) => {
          offers.push(offer);
        });
      const ctx = federation.createContext(new URL("https://example.com/"));
      strictEqual(await ctx.routeActivity(null, signedOffer), routed);
      strictEqual(offers.length, routed ? 1 : 0);
    });
    await t.step(`${name} (queued)`, async () => {
      const enqueued: Message[] = [];
      const federation = createFederation<void>({
        kv: new MemoryKvStore(),
        documentLoaderFactory: () => mockDocumentLoader,
        contextLoaderFactory: () => mockDocumentLoader,
        signaturePolicy,
        queue: {
          enqueue(message) {
            enqueued.push(message);
            return Promise.resolve();
          },
          listen: () => Promise.resolve(),
        },
        manuallyStartQueue: true,
      });
      federation.setInboxListeners("/u/{identifier}/i", "/i");
      const ctx = federation.createContext(new URL("https://example.com/"));
      strictEqual(await ctx.routeActivity(null, signedOffer), routed);
      deepStrictEqual(
        enqueued.map((m) => m.type),
        routed ? ["inbox"] : [],
      );
    });
  }
});
