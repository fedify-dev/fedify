import { mockDocumentLoader, test } from "@fedify/fixture";
import { Create, Note, Person } from "@fedify/vocab";
import { openDirectFetch } from "@fedify/vocab-runtime/internal";
import { configure, type LogRecord, reset } from "@logtape/logtape";
import fetchMock from "fetch-mock";
import {
  deepStrictEqual,
  match,
  ok,
  rejects,
  strictEqual,
  throws,
} from "node:assert/strict";
import {
  type HttpMessageSignaturesSpec,
  type HttpMessageSignaturesSpecDeterminer,
  verifyRequest,
} from "../sig/http.ts";
import type { SignaturePolicy } from "../sig/policy.ts";
import { signObject } from "../sig/proof.ts";
import { ed25519Multikey, ed25519PrivateKey } from "../testing/keys.ts";
import {
  type AuthenticatedDocumentLoaderFactoryOptions,
  getAuthenticatedDocumentLoader,
} from "../utils/docloader.ts";
import {
  createPolicyTestDocumentLoader,
  generatePolicyTestKeyPairs,
  generatePolicyTestKeys,
  type PolicyTestKey,
} from "../testing/policy-keys.ts";
import type { Federation } from "./federation.ts";
import { MemoryKvStore } from "./kv.ts";
import { createFederation, InboxContextImpl } from "./middleware.ts";
import { InProcessMessageQueue } from "./mq.ts";
import type { Message } from "./queue.ts";
import { signOutgoingActivity } from "./outgoing-proof.ts";
import { sendActivity } from "./send.ts";
import {
  createSigningPolicyDiagnosisClaim,
  planHttpSigning,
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

const unauthorized = () => new Response(null, { status: 401 });

async function withFetchMock<T>(callback: () => Promise<T>): Promise<T> {
  fetchMock.spyGlobal();
  try {
    return await callback();
  } finally {
    fetchMock.hardReset();
  }
}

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

function send(
  keys: readonly PolicyTestKey[],
  inbox: string,
  signaturePolicy: SignaturePolicy | undefined,
  specDeterminer?: HttpMessageSignaturesSpecDeterminer,
): Promise<void> {
  return sendActivity(
    {
      activity: {
        "@context": "https://www.w3.org/ns/activitystreams",
        type: "Create",
        id: "https://example.com/activity",
        actor: "https://example.com/person",
      },
      activityId: "https://example.com/activity",
      keys,
      inbox: new URL(inbox),
      signaturePolicy,
      specDeterminer,
    },
    { openHop: openDirectFetch },
  );
}

const rsa = (minModulusLength?: number) =>
  ({
    name: "RSASSA-PKCS1-v1_5",
    hash: "SHA-256",
    ...(minModulusLength == null ? {} : { minModulusLength }),
  }) as const;

test("sendActivity() signs requests only in enabled HTTP signature schemes", async () => {
  const keys = await generatePolicyTestKeys();
  await withFetchMock(async () => {
    const cases: [SignaturePolicy | undefined, SignatureSummary["spec"][]][] = [
      [undefined, ["rfc9421", "draft"]],
      [{ httpSignatures: { sign: false } }, ["rfc9421"]],
      [{ httpMessageSignatures: { sign: false } }, ["draft"]],
      [
        {
          httpSignatures: { sign: false },
          httpMessageSignatures: { sign: false },
        },
        [null],
      ],
    ];
    for (const [i, [policy, expected]] of cases.entries()) {
      const inbox = `https://inbox.example/schemes/${i}`;
      const requests = mockInbox(inbox, unauthorized);
      await rejects(send([keys.rsa2048], inbox, policy));
      deepStrictEqual(
        requests.map((r) => getSignature(r).spec),
        expected,
        `case ${i}`,
      );
    }
  });
});

test("sendActivity() ignores a remembered spec that the policy disables", async () => {
  const keys = await generatePolicyTestKeys();
  await withFetchMock(async () => {
    const remembered: HttpMessageSignaturesSpec[] = [];
    const determiner: HttpMessageSignaturesSpecDeterminer = {
      determineSpec: () => "draft-cavage-http-signatures-12",
      rememberSpec(_origin, spec) {
        remembered.push(spec);
      },
    };
    const inbox = "https://inbox.example/remembered";
    const requests = mockInbox(inbox);
    await send(
      [keys.rsa2048],
      inbox,
      { httpSignatures: { sign: false } },
      determiner,
    );
    deepStrictEqual(
      requests.map((r) => getSignature(r).spec),
      ["rfc9421"],
    );
    // The remembered spec is still what the origin accepts when the policy
    // allows it, so it is not overwritten:
    deepStrictEqual(remembered, []);
    requests.length = 0;
    await send([keys.rsa2048], inbox, undefined, determiner);
    deepStrictEqual(
      requests.map((r) => getSignature(r).spec),
      ["draft"],
    );
  });
});

test("sendActivity() does not answer a challenge for disabled RFC 9421", async () => {
  const keys = await generatePolicyTestKeys();
  await withFetchMock(async () => {
    const challenge = () =>
      new Response(null, {
        status: 401,
        headers: {
          "Accept-Signature":
            'sig1=("@method" "@target-uri" "@authority" ' +
            '"content-digest");created;nonce="policy-nonce"',
        },
      });
    const inbox = "https://inbox.example/challenge";
    const requests = mockInbox(inbox, challenge);
    await rejects(
      send([keys.rsa2048], inbox, {
        httpMessageSignatures: { sign: false },
      }),
    );
    deepStrictEqual(
      requests.map((r) => getSignature(r).spec),
      ["draft"],
    );
  });
});

test("sendActivity() chooses keys by the policy", async () => {
  const keys = await generatePolicyTestKeys();
  await withFetchMock(async () => {
    const cases: [
      readonly PolicyTestKey[],
      SignaturePolicy | undefined,
      PolicyTestKey,
    ][] = [
      // Without a policy, the first RSA key signs the request:
      [[keys.ed25519, keys.rsa3072, keys.rsa4096], undefined, keys.rsa3072],
      // A key smaller than minModulusLength is skipped:
      [
        [keys.rsa2048, keys.rsa4096],
        { httpMessageSignatures: { sign: { prefer: [rsa(3072)] } } },
        keys.rsa4096,
      ],
      // The order of preference beats the order of keys:
      [
        [keys.rsa2048, keys.rsa3072, keys.rsa4096],
        { httpMessageSignatures: { sign: { prefer: [rsa(4096), rsa()] } } },
        keys.rsa4096,
      ],
    ];
    for (const [i, [candidates, policy, expected]] of cases.entries()) {
      const inbox = `https://inbox.example/keys/${i}`;
      const requests = mockInbox(inbox);
      await send(candidates, inbox, policy);
      deepStrictEqual(
        requests.map(getSignature),
        [{ spec: "rfc9421", keyId: expected.keyId.href }],
        `case ${i}`,
      );
    }
    // Each scheme chooses its own key:
    const inbox = "https://inbox.example/keys/per-scheme";
    const requests = mockInbox(inbox, unauthorized);
    await rejects(
      send([keys.rsa2048, keys.rsa4096], inbox, {
        httpSignatures: { sign: { prefer: [rsa()] } },
        httpMessageSignatures: { sign: { prefer: [rsa(4096)] } },
      }),
    );
    deepStrictEqual(requests.map(getSignature), [
      { spec: "rfc9421", keyId: keys.rsa4096.keyId.href },
      { spec: "draft", keyId: keys.rsa2048.keyId.href },
    ]);
  });
});

const ed25519 = { name: "Ed25519" } as const;

/** Gets the `alg` parameter of an RFC 9421 signature of a request. */
function getRfc9421Algorithm(request: Request): string | null {
  return (
    request.headers.get("Signature-Input")?.match(/alg="([^"]+)"/)?.[1] ?? null
  );
}

test("sendActivity() signs RFC 9421 with an Ed25519 key the policy prefers", async () => {
  const keys = await generatePolicyTestKeys();
  const policy: SignaturePolicy = {
    httpMessageSignatures: { sign: { prefer: [ed25519, rsa()] } },
  };
  await withFetchMock(async () => {
    // The Ed25519 key signs RFC 9421, while draft-cavage keeps signing with
    // the first RSA key, which double-knocking falls back to:
    const inbox = "https://inbox.example/ed25519/fallback";
    const requests = mockInbox(inbox, unauthorized);
    await rejects(send([keys.rsa2048, keys.ed25519], inbox, policy));
    deepStrictEqual(requests.map(getSignature), [
      { spec: "rfc9421", keyId: keys.ed25519.keyId.href },
      { spec: "draft", keyId: keys.rsa2048.keyId.href },
    ]);
    strictEqual(getRfc9421Algorithm(requests[0]), "ed25519");
    // The signature is valid:
    const verified = await verifyRequest(requests[0], {
      documentLoader: createPolicyTestDocumentLoader(
        [keys.ed25519],
        mockDocumentLoader,
      ),
      contextLoader: mockDocumentLoader,
    });
    strictEqual(verified?.id?.href, keys.ed25519.keyId.href);

    // The order of preference beats the order of keys:
    const accepted = "https://inbox.example/ed25519/accepted";
    const acceptedRequests = mockInbox(accepted);
    await send([keys.rsa2048, keys.ed25519], accepted, {
      httpMessageSignatures: { sign: { prefer: [rsa(), ed25519] } },
    });
    deepStrictEqual(acceptedRequests.map(getSignature), [
      { spec: "rfc9421", keyId: keys.rsa2048.keyId.href },
    ]);
  });
});

test("sendActivity() uses a remembered draft-cavage spec with an Ed25519 policy", async () => {
  const keys = await generatePolicyTestKeys();
  const policy: SignaturePolicy = {
    httpMessageSignatures: { sign: { prefer: [ed25519] } },
  };
  await withFetchMock(async () => {
    const remembered: HttpMessageSignaturesSpec[] = [];
    let spec: HttpMessageSignaturesSpec = "rfc9421";
    const determiner: HttpMessageSignaturesSpecDeterminer = {
      determineSpec: () => spec,
      rememberSpec(_origin, s) {
        remembered.push(s);
      },
    };
    // A peer that accepts only HTTP Signatures (draft-cavage):
    const inbox = "https://inbox.example/ed25519/remembered";
    const requests: Request[] = [];
    fetchMock.post(inbox, (call) => {
      const request = call.request!.clone() as Request;
      requests.push(request);
      return new Response(null, {
        status: getSignature(request).spec === "draft" ? 202 : 401,
      });
    });
    await send([keys.ed25519, keys.rsa2048], inbox, policy, determiner);
    deepStrictEqual(requests.map(getSignature), [
      { spec: "rfc9421", keyId: keys.ed25519.keyId.href },
      { spec: "draft", keyId: keys.rsa2048.keyId.href },
    ]);
    deepStrictEqual(remembered, ["draft-cavage-http-signatures-12"]);
    // Once draft-cavage is remembered, the RSA key signs it first, although
    // the Ed25519 key signs RFC 9421:
    spec = "draft-cavage-http-signatures-12";
    requests.length = 0;
    remembered.length = 0;
    await send([keys.ed25519, keys.rsa2048], inbox, policy, determiner);
    deepStrictEqual(requests.map(getSignature), [
      { spec: "draft", keyId: keys.rsa2048.keyId.href },
    ]);
    deepStrictEqual(remembered, ["draft-cavage-http-signatures-12"]);
  });
});

test("sendActivity() never signs draft-cavage with an Ed25519 key", async () => {
  const keys = await generatePolicyTestKeys();
  await withFetchMock(async () => {
    const determiner: HttpMessageSignaturesSpecDeterminer = {
      determineSpec: () => "draft-cavage-http-signatures-12",
      rememberSpec() {},
    };
    const cases: [SignaturePolicy, readonly PolicyTestKey[]][] = [
      // Draft-cavage is turned off:
      [
        {
          httpSignatures: { sign: false },
          httpMessageSignatures: { sign: { prefer: [ed25519] } },
        },
        [keys.rsa2048, keys.ed25519],
      ],
      // The actor has no RSA key:
      [
        { httpMessageSignatures: { sign: { prefer: [ed25519] } } },
        [keys.ed25519],
      ],
    ];
    for (const [i, [policy, candidates]] of cases.entries()) {
      // Even if the peer is remembered to accept draft-cavage, the request is
      // signed with RFC 9421 alone, and not retried:
      const inbox = `https://inbox.example/ed25519/no-draft/${i}`;
      const requests = mockInbox(inbox, unauthorized);
      await rejects(send(candidates, inbox, policy, determiner));
      deepStrictEqual(
        requests.map(getSignature),
        [{ spec: "rfc9421", keyId: keys.ed25519.keyId.href }],
        `case ${i}`,
      );
    }
  });
});

test("sendActivity() answers an ed25519 challenge with the Ed25519 key", async () => {
  const keys = await generatePolicyTestKeys();
  const policy: SignaturePolicy = {
    httpMessageSignatures: { sign: { prefer: [ed25519] } },
  };
  await withFetchMock(async () => {
    const challenge = (alg: string) => (count: number) =>
      count > 1
        ? new Response(null, { status: 202 })
        : new Response(null, {
            status: 401,
            headers: {
              "Accept-Signature":
                'sig1=("@method" "@target-uri" "content-digest");' +
                `alg="${alg}";created;nonce="ed25519-nonce"`,
            },
          });
    const inbox = "https://inbox.example/ed25519/challenge";
    const requests = mockInbox(inbox, challenge("ed25519"));
    await send([keys.rsa2048, keys.ed25519], inbox, policy);
    deepStrictEqual(requests.map(getSignature), [
      { spec: "rfc9421", keyId: keys.ed25519.keyId.href },
      { spec: "rfc9421", keyId: keys.ed25519.keyId.href },
    ]);
    strictEqual(getRfc9421Algorithm(requests[1]), "ed25519");
    match(
      requests[1].headers.get("Signature-Input") ?? "",
      /nonce="ed25519-nonce"/,
    );
    // A challenge that asks for another algorithm than the key's is not
    // answered, and double-knocking falls back to draft-cavage with the RSA
    // key instead:
    const other = "https://inbox.example/ed25519/challenge-rsa";
    const otherRequests = mockInbox(other, challenge("rsa-v1_5-sha256"));
    await send([keys.rsa2048, keys.ed25519], other, policy);
    deepStrictEqual(otherRequests.map(getSignature), [
      { spec: "rfc9421", keyId: keys.ed25519.keyId.href },
      { spec: "draft", keyId: keys.rsa2048.keyId.href },
    ]);
  });
});

test("sendActivity() warns if no key meets an Ed25519 preference", async () => {
  const keys = await generatePolicyTestKeys();
  await withFetchMock(async () => {
    const inbox = "https://inbox.example/ed25519/unmet";
    const requests = mockInbox(inbox);
    const [, records] = await captureLogs(() =>
      send([keys.rsa2048], inbox, {
        httpMessageSignatures: { sign: { prefer: [ed25519] } },
      }),
    );
    // The request is sent without RFC 9421, but draft-cavage, which
    // the policy says nothing about, still signs it with the RSA key:
    deepStrictEqual(requests.map(getSignature), [
      { spec: "draft", keyId: keys.rsa2048.keyId.href },
    ]);
    const warnings = getPolicyWarnings(records);
    strictEqual(warnings.length, 1);
    strictEqual(warnings[0].properties.policyScheme, "httpMessageSignatures");
  });
});

test("sendActivity() warns and sends unsigned if no key meets the policy", async () => {
  const keys = await generatePolicyTestKeys();
  await withFetchMock(async () => {
    const inbox = "https://inbox.example/unmet";
    const requests = mockInbox(inbox);
    const [, records] = await captureLogs(() =>
      send([keys.rsa2048, keys.ed25519], inbox, {
        httpSignatures: { sign: { prefer: [rsa(4096)] } },
        httpMessageSignatures: { sign: { prefer: [rsa(4096)] } },
      }),
    );
    deepStrictEqual(requests.map(getSignature), [{ spec: null, keyId: null }]);
    const warnings = records.filter(
      (r) =>
        r.level === "warning" &&
        r.category.join(".") === "fedify.federation.signature-policy",
    );
    strictEqual(warnings.length, 2);
    for (const warning of warnings) {
      deepStrictEqual(warning.properties.keys, [
        {
          keyId: keys.rsa2048.keyId.href,
          algorithm: "RSASSA-PKCS1-v1_5",
          hash: "SHA-256",
          modulusLength: 2048,
        },
        { keyId: keys.ed25519.keyId.href, algorithm: "Ed25519" },
      ]);
    }
    // No log record carries key material:
    for (const record of records) {
      ok(
        !globalThis.Object.values(record.properties).some(
          (value) => value instanceof CryptoKey,
        ),
      );
      ok(!JSON.stringify(record.properties).includes("privateKey"));
    }
  });
});

/** Filters the warnings of the log records. */
function getWarnings(records: readonly LogRecord[]): LogRecord[] {
  return records.filter((r) => r.level === "warning");
}

/** Filters the warnings of the signature policy. */
function getPolicyWarnings(records: readonly LogRecord[]): LogRecord[] {
  return getWarnings(records).filter(
    (r) => r.category.join(".") === "fedify.federation.signature-policy",
  );
}

test("sendActivity() does not diagnose an empty key list against the policy", async () => {
  await withFetchMock(async () => {
    const inbox = "https://inbox.example/no-keys";
    const requests = mockInbox(inbox);
    // E.g., portable inbox forwarding sends with no keys if none satisfies
    // the policy, which it has already diagnosed with the actual keys:
    const [, records] = await captureLogs(() =>
      send([], inbox, {
        httpSignatures: { sign: { prefer: [rsa()] } },
        httpMessageSignatures: { sign: { prefer: [rsa()] } },
      }),
    );
    deepStrictEqual(requests.map(getSignature), [{ spec: null, keyId: null }]);
    deepStrictEqual(getWarnings(records), []);
  });
});

test("sendActivity() warns if a scheme without a policy has no key", async () => {
  const keys = await generatePolicyTestKeys();
  await withFetchMock(async () => {
    const cases: [SignaturePolicy | undefined, string[]][] = [
      // The scheme left out of the policy falls back to the first RSA key,
      // which the actor does not have:
      [{ httpSignatures: { sign: false } }, ["fedify.federation.outbox"]],
      [
        { httpMessageSignatures: { sign: false } },
        ["fedify.federation.outbox"],
      ],
      [undefined, ["fedify.federation.outbox"]],
      // Both the unmet preference and the missing default key are told:
      [
        { httpSignatures: { sign: { prefer: [rsa()] } } },
        ["fedify.federation.signature-policy", "fedify.federation.outbox"],
      ],
      // Turning a scheme off is deliberate, and the unmet preference is told
      // by the policy's diagnostic alone:
      [
        {
          httpSignatures: { sign: false },
          httpMessageSignatures: { sign: false },
        },
        [],
      ],
      [
        {
          httpSignatures: { sign: false },
          httpMessageSignatures: { sign: { prefer: [rsa()] } },
        },
        ["fedify.federation.signature-policy"],
      ],
    ];
    for (const [i, [policy, categories]] of cases.entries()) {
      const inbox = `https://inbox.example/default-scheme/${i}`;
      const requests = mockInbox(inbox);
      const [, records] = await captureLogs(() =>
        send([keys.ed25519], inbox, policy),
      );
      deepStrictEqual(
        requests.map(getSignature),
        [{ spec: null, keyId: null }],
        `case ${i}`,
      );
      deepStrictEqual(
        getWarnings(records).map((r) => r.category.join(".")),
        categories,
        `case ${i}`,
      );
    }
  });
});

test("signature policy diagnostics keep IDs out of message templates", async () => {
  const keys = await generatePolicyTestKeys();
  await withFetchMock(async () => {
    const inbox = "https://inbox.example/templates";
    mockInbox(inbox);
    // LogTape takes braces in a message template as placeholders, which IDs
    // may contain in their queries:
    const activityId = "https://example.com/activities/1?x={scheme}";
    const federation = createFederation<void>({
      kv: new MemoryKvStore(),
      allowPrivateAddress: true,
      signaturePolicy: {
        linkedDataSignatures: {
          sign: {
            prefer: [
              { signatureType: "RsaSignature2017", algorithm: rsa(4096) },
            ],
          },
        },
        objectIntegrityProofs: { sign: { prefer: ["eddsa-jcs-2022"] } },
      },
    });
    const ctx = federation.createContext(new URL("https://example.com/"));
    const [, records] = await captureLogs(() =>
      ctx.sendActivity(
        [keys.rsa2048],
        new Person({
          id: new URL("https://inbox.example/recipient"),
          inbox: new URL(inbox),
        }),
        new Create({
          id: new URL(activityId),
          actor: new URL("https://example.com/person"),
        }),
        { immediate: true },
      ),
    );
    const warnings = getPolicyWarnings(records);
    deepStrictEqual(warnings.map((r) => r.properties.policyScheme).sort(), [
      "linkedDataSignatures",
      "objectIntegrityProofs",
    ]);
    for (const warning of warnings) {
      strictEqual(warning.properties.activityId, activityId);
      ok(typeof warning.rawMessage === "string");
      ok(!warning.rawMessage.includes("example.com"), warning.rawMessage);
      ok(warning.message.includes(activityId));
    }
  });
});

test("an activity without an ID is diagnosed without an undefined ID", async () => {
  const keys = await generatePolicyTestKeys();
  const [result, records] = await captureLogs(() =>
    signOutgoingActivity(
      new Create({ actor: new URL("https://example.com/person") }),
      [
        {
          verificationMethod: keys.rsa2048.keyId,
          privateKey: keys.rsa2048.privateKey,
        },
      ],
      {
        contextLoader: mockDocumentLoader,
        appendToExistingProofs: false,
        signaturePolicy: {
          objectIntegrityProofs: { sign: { prefer: ["eddsa-jcs-2022"] } },
        },
      },
    ),
  );
  strictEqual(result.proofCreated, false);
  const warnings = getPolicyWarnings(records);
  strictEqual(warnings.length, 1);
  ok(
    !warnings[0].message.some((part) => String(part).includes("undefined")),
    warnings[0].message.join(""),
  );
});

/** Sends an activity to a few inboxes. */
async function sendToInboxes(
  federation: Federation<void>,
  keys: readonly { keyId: URL; privateKey: CryptoKey }[],
  activityId: string,
  inboxes: readonly string[],
  immediate: boolean,
): Promise<void> {
  const ctx = federation.createContext(new URL("https://example.com/"));
  await ctx.sendActivity(
    [...keys],
    inboxes.map(
      (inbox, i) =>
        new Person({
          id: new URL(`https://inbox.example/recipients/${i}`),
          inbox: new URL(inbox),
        }),
    ),
    new Create({
      id: new URL(activityId),
      actor: new URL("https://example.com/person"),
    }),
    { immediate },
  );
}

test("an unmet signing policy is diagnosed once per activity", async () => {
  const keys = await generatePolicyTestKeys();
  const signaturePolicy: SignaturePolicy = {
    httpMessageSignatures: { sign: false },
    httpSignatures: { sign: { prefer: [rsa(4096)] } },
  };
  await withFetchMock(async () => {
    const inboxes = [0, 1, 2].map((i) => `https://inbox.example/once/${i}`);
    const requests = inboxes.map((inbox) => mockInbox(inbox));
    // Sent immediately, the activity is diagnosed for one inbox:
    const federation = createFederation<void>({
      kv: new MemoryKvStore(),
      allowPrivateAddress: true,
      signaturePolicy,
    });
    let [, records] = await captureLogs(() =>
      sendToInboxes(
        federation,
        [keys.rsa2048],
        "https://example.com/activities/once",
        inboxes,
        true,
      ),
    );
    deepStrictEqual(
      requests.map((r) => r.length),
      [1, 1, 1],
    );
    strictEqual(getPolicyWarnings(records).length, 1);
    // Another activity is diagnosed on its own:
    [, records] = await captureLogs(() =>
      sendToInboxes(
        federation,
        [keys.rsa2048],
        "https://example.com/activities/once-more",
        inboxes,
        true,
      ),
    );
    strictEqual(getPolicyWarnings(records).length, 1);
    // So is the same activity sent with other keys, as the outcome may
    // differ:
    [, records] = await captureLogs(() =>
      sendToInboxes(
        federation,
        [keys.rsa2048, keys.ed25519],
        "https://example.com/activities/once",
        inboxes,
        true,
      ),
    );
    strictEqual(getPolicyWarnings(records).length, 1);
  });
});

test("an unmet signing policy is diagnosed once per queued activity", async () => {
  const keys = await generatePolicyTestKeys();
  await withFetchMock(async () => {
    const inboxes = [0, 1, 2].map((i) => `https://inbox.example/queued/${i}`);
    let count = 0;
    const { promise: delivered, resolve } = Promise.withResolvers<void>();
    for (const inbox of inboxes) {
      mockInbox(inbox, () => {
        if (++count >= inboxes.length) resolve();
        return new Response(null, { status: 202 });
      });
    }
    const controller = new AbortController();
    const federation = createFederation<void>({
      kv: new MemoryKvStore(),
      queue: new InProcessMessageQueue(),
      manuallyStartQueue: true,
      allowPrivateAddress: true,
      signaturePolicy: {
        httpMessageSignatures: { sign: false },
        httpSignatures: { sign: { prefer: [rsa(4096)] } },
      },
    });
    const queue = federation.startQueue(undefined, {
      signal: controller.signal,
    });
    try {
      const [, records] = await captureLogs(async () => {
        await sendToInboxes(
          federation,
          [keys.rsa2048],
          "https://example.com/activities/queued-once",
          inboxes,
          false,
        );
        await delivered;
      });
      strictEqual(count, 3);
      strictEqual(getPolicyWarnings(records).length, 1);
    } finally {
      controller.abort();
      await queue;
    }
  });
});

test("a delivery that fails before signing does not take the policy diagnosis", async () => {
  const keys = await generatePolicyTestKeys();
  await withFetchMock(async () => {
    const inbox = "https://inbox.example/fails-first";
    const requests = mockInbox(inbox);
    const messages: Message[] = [];
    const federation = createFederation<void>({
      kv: new MemoryKvStore(),
      queue: {
        enqueue(message) {
          messages.push(message as Message);
          return Promise.resolve();
        },
        listen: () => Promise.resolve(),
      },
      manuallyStartQueue: true,
      allowPrivateAddress: true,
      signaturePolicy: {
        httpMessageSignatures: { sign: false },
        httpSignatures: { sign: { prefer: [rsa(4096)] } },
      },
    });
    await sendToInboxes(
      federation,
      [keys.rsa2048],
      "https://example.com/activities/fails-first",
      [inbox],
      false,
    );
    const [message] = messages.splice(0);
    ok(message?.type === "outbox");
    const [, records] = await captureLogs(async () => {
      // The first delivery fails while it prepares the request, before it
      // plans the HTTP signing:
      await federation
        .processQueuedTask(undefined, {
          ...message,
          headers: { "an invalid header name": "" },
        })
        .catch(() => {});
      strictEqual(requests.length, 0);
      // The delivery that gets to the signing is still diagnosed:
      await federation.processQueuedTask(undefined, message);
    });
    strictEqual(requests.length, 1);
    // The worker's document loader is diagnosed on its own, so only the
    // warnings about the delivery to the inbox count:
    strictEqual(
      getPolicyWarnings(records).filter((r) => r.properties.inbox === inbox)
        .length,
      1,
    );
  });
});

test("a delivery to a disallowed destination does not take the policy diagnosis", async () => {
  const keys = await generatePolicyTestKeys();
  await withFetchMock(async () => {
    // A private address, which destination validation rejects, and a public
    // address literal, which passes it without a DNS lookup:
    const disallowed = "https://10.0.0.1/inbox";
    const inbox = "https://8.8.8.8/inbox";
    // Only counted, as a pinned connection, which a public destination gets
    // on some runtimes, calls fetch() without a Request for mockInbox() to
    // record:
    const calls = { disallowed: 0, inbox: 0 };
    fetchMock.post(disallowed, () => {
      calls.disallowed++;
      return new Response(null, { status: 202 });
    });
    fetchMock.post(inbox, () => {
      calls.inbox++;
      return new Response(null, { status: 202 });
    });
    const messages: Message[] = [];
    const federation = createFederation<void>({
      kv: new MemoryKvStore(),
      queue: {
        enqueue(message) {
          messages.push(message as Message);
          return Promise.resolve();
        },
        listen: () => Promise.resolve(),
      },
      manuallyStartQueue: true,
      signaturePolicy: {
        httpMessageSignatures: { sign: false },
        httpSignatures: { sign: { prefer: [rsa(4096)] } },
      },
    });
    await sendToInboxes(
      federation,
      [keys.rsa2048],
      "https://example.com/activities/disallowed-first",
      [disallowed, inbox],
      false,
    );
    const queued = messages.splice(0);
    const first = queued.find(
      (m) => m.type === "outbox" && m.inbox === disallowed,
    );
    const second = queued.find((m) => m.type === "outbox" && m.inbox === inbox);
    ok(first != null && second != null);
    const [, records] = await captureLogs(async () => {
      // The first delivery fails at destination validation, before it plans
      // the HTTP signing:
      await federation.processQueuedTask(undefined, first).catch(() => {});
      strictEqual(calls.disallowed, 0);
      // The delivery of the same activity that gets to the signing is
      // still diagnosed:
      await federation.processQueuedTask(undefined, second);
    });
    deepStrictEqual(calls, { disallowed: 0, inbox: 1 });
    const warnings = getPolicyWarnings(records);
    strictEqual(
      warnings.filter((r) => r.properties.inbox === disallowed).length,
      0,
    );
    strictEqual(warnings.filter((r) => r.properties.inbox === inbox).length, 1);
  });
});

/**
 * Mocks an inbox at a private address, which destination validation
 * rejects, and one at a public address literal, which passes it without
 * a DNS lookup.  The requests are only counted, as a pinned connection,
 * which a public destination gets on some runtimes, calls fetch() without
 * a Request for mockInbox() to record.
 */
function mockDestinations(): {
  disallowed: string;
  inbox: string;
  calls: { disallowed: number; inbox: number };
} {
  const disallowed = "https://10.0.0.1/inbox";
  const inbox = "https://8.8.8.8/inbox";
  const calls = { disallowed: 0, inbox: 0 };
  fetchMock.post(disallowed, () => {
    calls.disallowed++;
    return new Response(null, { status: 202 });
  });
  fetchMock.post(inbox, () => {
    calls.inbox++;
    return new Response(null, { status: 202 });
  });
  return { disallowed, inbox, calls };
}

/** A policy that no key of generatePolicyTestKeys() but rsa4096 meets. */
const unmetPolicy: SignaturePolicy = {
  httpMessageSignatures: { sign: false },
  httpSignatures: { sign: { prefer: [rsa(4096)] } },
};

/** Counts the policy warnings about the delivery to each destination. */
const countDestinationWarnings = (
  records: readonly LogRecord[],
  destinations: { disallowed: string; inbox: string },
) => {
  const warnings = getPolicyWarnings(records);
  const count = (inbox: string) =>
    warnings.filter((r) => r.properties.inbox === inbox).length;
  return {
    disallowed: count(destinations.disallowed),
    inbox: count(destinations.inbox),
  };
};

test("an immediate delivery to a disallowed destination does not take the policy diagnosis", async () => {
  const keys = await generatePolicyTestKeys();
  await withFetchMock(async () => {
    const destinations = mockDestinations();
    const federation = createFederation<void>({
      kv: new MemoryKvStore(),
      signaturePolicy: unmetPolicy,
    });
    // The delivery to the first inbox fails at destination validation,
    // before it plans the HTTP signing, so the delivery of the same
    // activity to the second inbox is the one that is diagnosed:
    const [, records] = await captureLogs(() =>
      sendToInboxes(
        federation,
        [keys.rsa2048],
        "https://example.com/activities/immediate-disallowed-first",
        [destinations.disallowed, destinations.inbox],
        true,
      ).catch(() => {}),
    );
    deepStrictEqual(destinations.calls, { disallowed: 0, inbox: 1 });
    deepStrictEqual(countDestinationWarnings(records, destinations), {
      disallowed: 0,
      inbox: 1,
    });
  });
});

test("a gateway that is a disallowed destination does not take the policy diagnosis", async () => {
  const keys = await generatePolicyTestKeys();
  await withFetchMock(async () => {
    const destinations = mockDestinations();
    const messages: Message[] = [];
    const federation = createFederation<void>({
      kv: new MemoryKvStore(),
      queue: {
        enqueue(message) {
          messages.push(message as Message);
          return Promise.resolve();
        },
        listen: () => Promise.resolve(),
      },
      manuallyStartQueue: true,
      signaturePolicy: unmetPolicy,
    });
    await sendToInboxes(
      federation,
      [keys.rsa2048],
      "https://example.com/activities/gateway-disallowed-first",
      [destinations.disallowed],
      false,
    );
    const [message] = messages.splice(0);
    ok(message?.type === "outbox");
    // The worker tries the gateways of a portable inbox in order.  The first
    // one fails at destination validation, before it plans the HTTP
    // signing, so the second one is the one that is diagnosed:
    const [, records] = await captureLogs(() =>
      federation.processQueuedTask(undefined, {
        ...message,
        gatewayInboxes: [destinations.disallowed, destinations.inbox],
      }),
    );
    deepStrictEqual(destinations.calls, { disallowed: 0, inbox: 1 });
    deepStrictEqual(countDestinationWarnings(records, destinations), {
      disallowed: 0,
      inbox: 1,
    });
  });
});

test("forwarding to a disallowed destination does not take the policy diagnosis", async () => {
  const keys = await generatePolicyTestKeys();
  await withFetchMock(async () => {
    const destinations = mockDestinations();
    const federation = createFederation<void>({
      kv: new MemoryKvStore(),
      signaturePolicy: unmetPolicy,
    });
    const activity = new Create({
      id: new URL("https://example.com/activities/forward-disallowed-first"),
      actor: new URL("https://example.com/person2"),
    });
    const ctx = new InboxContextImpl(
      null,
      await activity.toJsonLd({ contextLoader: mockDocumentLoader }),
      activity.id?.href,
      "https://www.w3.org/ns/activitystreams#Create",
      {
        data: undefined,
        federation: federation as never,
        url: new URL("https://example.com/"),
        documentLoader: mockDocumentLoader,
        contextLoader: mockDocumentLoader,
      },
    );
    const [, records] = await captureLogs(() =>
      ctx
        .forwardActivity(
          [keys.rsa2048],
          [destinations.disallowed, destinations.inbox].map((inbox, i) => ({
            id: new URL(`https://inbox.example/recipients/${i}`),
            inboxId: new URL(inbox),
          })),
          { immediate: true, skipIfUnsigned: false },
        )
        .catch(() => {}),
    );
    deepStrictEqual(destinations.calls, { disallowed: 0, inbox: 1 });
    deepStrictEqual(countDestinationWarnings(records, destinations), {
      disallowed: 0,
      inbox: 1,
    });
  });
});

test("createSigningPolicyDiagnosisClaim() diagnoses other policies and keys afresh", async () => {
  const keys = await generatePolicyTestKeys();
  const claim = createSigningPolicyDiagnosisClaim(2);
  const policy: SignaturePolicy = {
    httpSignatures: { sign: { prefer: [rsa()] } },
  };
  const id = "https://example.com/activities/claim";
  strictEqual(claim(policy, id, [keys.ed25519]), true);
  strictEqual(claim(policy, id, [keys.ed25519]), false);
  // Other keys:
  strictEqual(claim(policy, id, [keys.rsa2048]), true);
  strictEqual(claim(policy, id, [keys.rsa2048]), false);
  // Another policy, e.g., after the application has changed it:
  const changed: SignaturePolicy = {
    httpSignatures: { sign: { prefer: [rsa(4096)] } },
  };
  strictEqual(claim(changed, id, [keys.rsa2048]), true);
  strictEqual(claim(changed, id, [keys.rsa2048]), false);
  // The deliveries with the first policy are not forgotten, since activities
  // can be sent with different policies at the same time, e.g., with signing
  // settings of their own:
  strictEqual(claim(policy, id, [keys.rsa2048]), false);
  // Without an explicit policy, keys, or an activity ID, nothing is
  // remembered:
  strictEqual(claim(undefined, id, [keys.rsa2048]), true);
  strictEqual(claim(undefined, id, [keys.rsa2048]), true);
  strictEqual(claim(changed, id, []), true);
  strictEqual(claim(changed, undefined, [keys.rsa2048]), true);
  strictEqual(claim(changed, undefined, [keys.rsa2048]), true);
  // The oldest deliveries are forgotten:
  strictEqual(claim(changed, `${id}/2`, [keys.rsa2048]), true);
  strictEqual(claim(changed, `${id}/3`, [keys.rsa2048]), true);
  strictEqual(claim(changed, id, [keys.rsa2048]), true);
});

interface SentActivity {
  readonly body: Record<string, unknown>;
  readonly signature: SignatureSummary;
}

async function sendThroughContext(
  keys: readonly { keyId: URL; privateKey: CryptoKey }[],
  signaturePolicy: SignaturePolicy | undefined,
  inbox: string,
): Promise<SentActivity> {
  const requests = mockInbox(inbox);
  const federation = createFederation<void>({
    kv: new MemoryKvStore(),
    allowPrivateAddress: true,
    signaturePolicy,
  });
  const ctx = federation.createContext(new URL("https://example.com/"));
  await ctx.sendActivity(
    [...keys],
    new Person({
      id: new URL("https://inbox.example/recipient"),
      inbox: new URL(inbox),
    }),
    new Create({
      id: new URL("https://example.com/activities/policy"),
      actor: new URL("https://example.com/person"),
      object: new Note({
        id: new URL("https://example.com/notes/policy"),
        attribution: new URL("https://example.com/person"),
        content: "Hello!",
      }),
    }),
    { immediate: true },
  );
  strictEqual(requests.length, 1);
  return {
    body: await requests[0].json(),
    signature: getSignature(requests[0]),
  };
}

test("Context.sendActivity() applies the policy to signatures in the body", async () => {
  const keys = await generatePolicyTestKeys();
  await withFetchMock(async () => {
    const actorKeys = [keys.rsa2048, keys.rsa4096, keys.ed25519];
    const byDefault = await sendThroughContext(
      actorKeys,
      undefined,
      "https://inbox.example/body/default",
    );
    ok(byDefault.body.signature);
    ok(byDefault.body.proof);
    deepStrictEqual(
      (byDefault.body.signature as Record<string, unknown>).creator,
      keys.rsa2048.keyId.href,
    );
    const ldDisabled = await sendThroughContext(
      actorKeys,
      { linkedDataSignatures: { sign: false } },
      "https://inbox.example/body/lds-disabled",
    );
    strictEqual(ldDisabled.body.signature, undefined);
    ok(ldDisabled.body.proof);
    strictEqual(ldDisabled.signature.spec, "rfc9421");
    const proofsDisabled = await sendThroughContext(
      actorKeys,
      { objectIntegrityProofs: { sign: false } },
      "https://inbox.example/body/oip-disabled",
    );
    ok(proofsDisabled.body.signature);
    strictEqual(proofsDisabled.body.proof, undefined);
    const ldPreferred = await sendThroughContext(
      actorKeys,
      {
        linkedDataSignatures: {
          sign: {
            prefer: [
              { signatureType: "RsaSignature2017", algorithm: rsa(3072) },
            ],
          },
        },
      },
      "https://inbox.example/body/lds-preferred",
    );
    deepStrictEqual(
      (ldPreferred.body.signature as Record<string, unknown>).creator,
      keys.rsa4096.keyId.href,
    );
  });
});

test("Context.sendActivity() creates one proof if the policy prefers cryptosuites", async () => {
  const keys = await generatePolicyTestKeys();
  await withFetchMock(async () => {
    const actorKeys = [
      keys.ed25519,
      { keyId: ed25519Multikey.id!, privateKey: ed25519PrivateKey },
    ];
    const byDefault = await sendThroughContext(
      actorKeys,
      undefined,
      "https://inbox.example/proofs/default",
    );
    ok(Array.isArray(byDefault.body.proof));
    strictEqual(byDefault.body.proof.length, 2);
    const preferred = await sendThroughContext(
      actorKeys,
      { objectIntegrityProofs: { sign: { prefer: ["eddsa-jcs-2022"] } } },
      "https://inbox.example/proofs/preferred",
    );
    const proof = preferred.body.proof as Record<string, unknown>;
    ok(!Array.isArray(proof));
    strictEqual(proof.verificationMethod, keys.ed25519.keyId.href);
  });
});

test("Context.sendActivity() warns if no key meets an explicit proof policy", async () => {
  const keys = await generatePolicyTestKeys();
  await withFetchMock(async () => {
    const actorKeys = [keys.rsa2048, keys.rsa4096];
    const cases: [SignaturePolicy | undefined, string, number][] = [
      // The general warning about a missing proof:
      [undefined, "fedify.federation.outbox", 1],
      // The policy's diagnostic instead, even though the actor has no
      // Ed25519 key at all:
      [
        { objectIntegrityProofs: { sign: { prefer: ["eddsa-jcs-2022"] } } },
        "fedify.federation.signature-policy",
        1,
      ],
      // Turning proofs off is deliberate, so nothing is warned about:
      [{ objectIntegrityProofs: { sign: false } }, "", 0],
    ];
    for (const [i, [signaturePolicy, category, count]] of cases.entries()) {
      const [sent, records] = await captureLogs(() =>
        sendThroughContext(
          actorKeys,
          signaturePolicy,
          `https://inbox.example/proofs/rsa-only-${i}`,
        ),
      );
      strictEqual(sent.body.proof, undefined);
      const warnings = records.filter(
        (r) =>
          r.level === "warning" &&
          (r.message.join("").includes("proof") ||
            r.properties.policyScheme === "objectIntegrityProofs"),
      );
      strictEqual(warnings.length, count, JSON.stringify(signaturePolicy));
      if (count < 1) continue;
      strictEqual(warnings[0].category.join("."), category);
      if (signaturePolicy == null) continue;
      // The diagnostic lists the keys the actor has:
      deepStrictEqual(
        (warnings[0].properties.keys as { keyId: string }[]).map(
          (k) => k.keyId,
        ),
        actorKeys.map((k) => k.keyId.href),
      );
    }
  });
});

test("planHttpSigning() tells how many RFC 9421 signatures a policy allows", () => {
  const key = {
    keyId: new URL("https://example.com/key"),
    privateKey: {
      algorithm: {
        name: "RSASSA-PKCS1-v1_5",
        hash: { name: "SHA-256" },
        modulusLength: 2048,
      },
    } as unknown as CryptoKey,
  };
  const subject = { description: "the request" };
  strictEqual(
    planHttpSigning(undefined, [key], subject).rfc9421Mode,
    undefined,
  );
  strictEqual(
    planHttpSigning(
      { httpSignatures: { sign: { prefer: [rsa()] } } },
      [key],
      subject,
    ).rfc9421Mode,
    undefined,
  );
  strictEqual(
    planHttpSigning(
      { httpMessageSignatures: { sign: { prefer: [rsa()] } } },
      [key],
      subject,
    ).rfc9421Mode,
    "first-match",
  );
  strictEqual(
    planHttpSigning(
      {
        httpMessageSignatures: {
          sign: { mode: "first-match", prefer: [rsa()] },
        },
      },
      [key],
      subject,
    ).rfc9421Mode,
    "first-match",
  );
});

test("InboxContext.forwardActivity() keeps the signatures of the activity", async () => {
  const keys = await generatePolicyTestKeys();
  await withFetchMock(async () => {
    const inbox = "https://inbox.example/forward";
    const requests = mockInbox(inbox);
    const federation = createFederation<void>({
      kv: new MemoryKvStore(),
      allowPrivateAddress: true,
      signaturePolicy: {
        httpSignatures: { sign: false },
        linkedDataSignatures: { sign: false },
        objectIntegrityProofs: { sign: false },
      },
    });
    const activity = await signObject(
      new Create({
        id: new URL("https://example.com/activities/forwarded"),
        actor: new URL("https://example.com/person2"),
      }),
      ed25519PrivateKey,
      ed25519Multikey.id!,
      { contextLoader: mockDocumentLoader, documentLoader: mockDocumentLoader },
    );
    const jsonLd = await activity.toJsonLd({
      contextLoader: mockDocumentLoader,
    });
    const ctx = new InboxContextImpl(
      null,
      jsonLd,
      activity.id?.href,
      "https://www.w3.org/ns/activitystreams#Create",
      {
        data: undefined,
        federation: federation as never,
        url: new URL("https://example.com/"),
        documentLoader: mockDocumentLoader,
        contextLoader: mockDocumentLoader,
      },
    );
    await ctx.forwardActivity(
      [keys.rsa2048],
      [
        {
          id: new URL("https://inbox.example/person"),
          inboxId: new URL(inbox),
        },
      ],
      { immediate: true, skipIfUnsigned: true },
    );
    strictEqual(requests.length, 1);
    deepStrictEqual(await requests[0].json(), jsonLd);
    deepStrictEqual(getSignature(requests[0]), {
      spec: "rfc9421",
      keyId: keys.rsa2048.keyId.href,
    });
  });
});

test("queued deliveries are signed according to the policy", async () => {
  const keys = await generatePolicyTestKeys();
  await withFetchMock(async () => {
    const inbox = "https://inbox.example/queued";
    const { promise: delivered, resolve } = Promise.withResolvers<void>();
    const requests = mockInbox(inbox, () => {
      resolve();
      return new Response(null, { status: 202 });
    });
    const controller = new AbortController();
    const federation = createFederation<void>({
      kv: new MemoryKvStore(),
      queue: new InProcessMessageQueue(),
      manuallyStartQueue: true,
      allowPrivateAddress: true,
      signaturePolicy: {
        httpMessageSignatures: { sign: false },
        httpSignatures: { sign: { prefer: [rsa(3072)] } },
      },
    });
    const queue = federation.startQueue(undefined, {
      signal: controller.signal,
    });
    try {
      const ctx = federation.createContext(new URL("https://example.com/"));
      await ctx.sendActivity(
        [keys.rsa2048, keys.rsa4096],
        new Person({
          id: new URL("https://inbox.example/queued-recipient"),
          inbox: new URL(inbox),
        }),
        new Create({
          id: new URL("https://example.com/activities/queued"),
          actor: new URL("https://example.com/person"),
        }),
      );
      await delivered;
      deepStrictEqual(requests.map(getSignature), [
        { spec: "draft", keyId: keys.rsa4096.keyId.href },
      ]);
    } finally {
      controller.abort();
      await queue;
    }
  });
});

test("Context.getDocumentLoader() signs requests according to the policy", async () => {
  const keys = await generatePolicyTestKeys();
  await withFetchMock(async () => {
    const requests: Request[] = [];
    fetchMock.get("begin:https://remote.example/", (call) => {
      requests.push(call.request!.clone() as Request);
      return new Response(
        JSON.stringify({
          "@context": "https://www.w3.org/ns/activitystreams",
          id: call.url,
          type: "Note",
        }),
        { headers: { "Content-Type": "application/activity+json" } },
      );
    });
    const load = async (
      key: PolicyTestKey,
      signaturePolicy: SignaturePolicy | undefined,
      path: string,
    ) => {
      const ctx = createFederation<void>({
        kv: new MemoryKvStore(),
        allowPrivateAddress: true,
        signaturePolicy,
      }).createContext(new URL("https://example.com/"));
      requests.length = 0;
      await ctx.getDocumentLoader(key)(`https://remote.example/${path}`);
      return requests.map(getSignature);
    };
    deepStrictEqual(await load(keys.rsa2048, undefined, "default"), [
      { spec: "rfc9421", keyId: keys.rsa2048.keyId.href },
    ]);
    deepStrictEqual(
      await load(
        keys.rsa2048,
        { httpMessageSignatures: { sign: false } },
        "draft",
      ),
      [{ spec: "draft", keyId: keys.rsa2048.keyId.href }],
    );
    // A key that the policy does not let sign is not used:
    deepStrictEqual(
      await load(
        keys.rsa2048,
        {
          httpSignatures: { sign: { prefer: [rsa(4096)] } },
          httpMessageSignatures: { sign: false },
        },
        "unsigned",
      ),
      [{ spec: null, keyId: null }],
    );
  });
});

test("Context.getDocumentLoader() passes the policy to a custom factory", async () => {
  const keys = await generatePolicyTestKeys();
  await withFetchMock(async () => {
    const requests: Request[] = [];
    fetchMock.get("begin:https://remote.example/", (call) => {
      requests.push(call.request!.clone() as Request);
      return new Response(null, { status: 401 });
    });
    const load = async (
      signaturePolicy: SignaturePolicy | undefined,
      path: string,
    ) => {
      const factoryPolicies: (SignaturePolicy | undefined)[] = [];
      const ctx = createFederation<void>({
        kv: new MemoryKvStore(),
        signaturePolicy,
        authenticatedDocumentLoaderFactory: (identity, options) => {
          factoryPolicies.push(options?.signaturePolicy);
          // A factory that passes its options on follows the policy:
          return getAuthenticatedDocumentLoader(identity, {
            ...options,
            allowPrivateAddress: true,
          });
        },
      }).createContext(new URL("https://example.com/"));
      requests.length = 0;
      await rejects(() =>
        ctx.getDocumentLoader(keys.rsa2048)(`https://remote.example/${path}`),
      );
      return {
        signatures: requests.map(getSignature),
        hasPolicy: factoryPolicies.map((p) => p != null),
      };
    };
    // Without a policy, both schemes are tried by double-knocking:
    deepStrictEqual(await load(undefined, "default"), {
      signatures: [
        { spec: "rfc9421", keyId: keys.rsa2048.keyId.href },
        { spec: "draft", keyId: keys.rsa2048.keyId.href },
      ],
      hasPolicy: [false],
    });
    deepStrictEqual(
      await load({ httpMessageSignatures: { sign: false } }, "no-rfc9421"),
      {
        signatures: [{ spec: "draft", keyId: keys.rsa2048.keyId.href }],
        hasPolicy: [true],
      },
    );
    deepStrictEqual(
      await load({ httpSignatures: { sign: false } }, "no-draft"),
      {
        signatures: [{ spec: "rfc9421", keyId: keys.rsa2048.keyId.href }],
        hasPolicy: [true],
      },
    );
  });
});

test("Context.getDocumentLoader() gives a custom factory the keys the policy chooses for each scheme", async () => {
  const keyPairs = await generatePolicyTestKeyPairs();
  const smallKeyId = "https://example.com/users/alice#main-key";
  const largeKeyId = "https://example.com/users/alice#key-2";
  await withFetchMock(async () => {
    const requests: Request[] = [];
    // A peer that accepts only HTTP Signatures (draft-cavage):
    fetchMock.get("begin:https://remote.example/", (call) => {
      const request = call.request!.clone() as Request;
      requests.push(request);
      if (getSignature(request).spec !== "draft") {
        return new Response(null, { status: 401 });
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
    // The policy chooses the 4096-bit key for HTTP Signatures (draft-cavage),
    // while HTTP Message Signatures (RFC 9421) sign with the first RSA key:
    const signaturePolicy: SignaturePolicy = {
      httpSignatures: { sign: { prefer: [rsa(4096)] } },
    };
    const load = async (custom: boolean, path: string) => {
      const factoryCalls: {
        identity: string;
        signingKeys: Record<string, string | undefined> | undefined;
      }[] = [];
      const federation = createFederation<void>({
        kv: new MemoryKvStore(),
        signaturePolicy,
        ...(custom
          ? {
              authenticatedDocumentLoaderFactory: (identity, options) => {
                const signingKeys = options?.signingKeys;
                // Without a signing callback, the keys are known already:
                ok(typeof signingKeys !== "function");
                factoryCalls.push({
                  identity: identity.keyId.href,
                  signingKeys:
                    signingKeys == null
                      ? undefined
                      : {
                          httpSignatures:
                            signingKeys.httpSignatures?.keyId.href,
                          httpMessageSignatures:
                            signingKeys.httpMessageSignatures?.keyId.href,
                        },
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
        .setKeyPairsDispatcher(() => [keyPairs.rsa2048, keyPairs.rsa4096]);
      const ctx = federation.createContext(new URL("https://example.com/"));
      const loader = await ctx.getDocumentLoader({ identifier: "alice" });
      requests.length = 0;
      const { document } = await loader(`https://remote.example/${path}`);
      return { signatures: requests.map(getSignature), document, factoryCalls };
    };
    const expected = [
      { spec: "rfc9421", keyId: smallKeyId },
      { spec: "draft", keyId: largeKeyId },
    ];
    const builtin = await load(false, "builtin");
    deepStrictEqual(builtin.signatures, expected);
    // A factory that passes its options on signs with the same keys as
    // the built-in loader, including on the double-knocking retry:
    const custom = await load(true, "custom");
    deepStrictEqual(custom.signatures, expected);
    ok(custom.document != null);
    deepStrictEqual(custom.factoryCalls, [
      {
        identity: smallKeyId,
        signingKeys: {
          httpSignatures: largeKeyId,
          httpMessageSignatures: smallKeyId,
        },
      },
    ]);
  });
});

test("Context.getDocumentLoader() skips RSA keys without SHA-256 for a scheme the policy says nothing about", async () => {
  // An RSA key that uses SHA-384, which cannot sign HTTP requests, comes
  // before the one that uses SHA-256:
  const sha384 = (await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-384",
    },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const { rsa2048 } = await generatePolicyTestKeyPairs();
  const sha256KeyId = "https://example.com/users/alice#key-2";
  await withFetchMock(async () => {
    const requests: Request[] = [];
    fetchMock.get("begin:https://remote.example/", (call) => {
      requests.push(call.request!.clone() as Request);
      return new Response(
        JSON.stringify({
          "@context": "https://www.w3.org/ns/activitystreams",
          id: call.url,
          type: "Note",
        }),
        { headers: { "Content-Type": "application/activity+json" } },
      );
    });
    const load = async (signaturePolicy: SignaturePolicy | undefined) => {
      const federation = createFederation<void>({
        kv: new MemoryKvStore(),
        allowPrivateAddress: true,
        signaturePolicy,
      });
      federation
        .setActorDispatcher("/users/{identifier}", () => null)
        .setKeyPairsDispatcher(() => [sha384, rsa2048]);
      const ctx = federation.createContext(new URL("https://example.com/"));
      const loader = await ctx.getDocumentLoader({ identifier: "alice" });
      requests.length = 0;
      await loader("https://remote.example/object");
      return requests.map(getSignature);
    };
    deepStrictEqual(await load(undefined), [
      { spec: "rfc9421", keyId: sha256KeyId },
    ]);
    // The policy says nothing about HTTP Signatures (draft-cavage):
    deepStrictEqual(await load({ httpMessageSignatures: { sign: false } }), [
      { spec: "draft", keyId: sha256KeyId },
    ]);
    // The policy says nothing about HTTP Message Signatures (RFC 9421):
    deepStrictEqual(await load({ httpSignatures: { sign: false } }), [
      { spec: "rfc9421", keyId: sha256KeyId },
    ]);
  });
});

test("getAuthenticatedDocumentLoader() signs with the given signing keys", async () => {
  const keys = await generatePolicyTestKeys();
  // The policy rules out a key given for a scheme:
  throws(
    () =>
      getAuthenticatedDocumentLoader(keys.rsa4096, {
        signaturePolicy: {
          httpSignatures: { sign: { prefer: [rsa(4096)] } },
          httpMessageSignatures: { sign: false },
        },
        signingKeys: { httpSignatures: keys.rsa2048 },
      }),
    TypeError,
  );
  await withFetchMock(async () => {
    const requests: Request[] = [];
    fetchMock.get("begin:https://remote.example/", (call) => {
      requests.push(call.request!.clone() as Request);
      return new Response(null, { status: 401 });
    });
    const load = async (
      options: Parameters<typeof getAuthenticatedDocumentLoader>[1],
      path: string,
    ) => {
      requests.length = 0;
      await rejects(() =>
        getAuthenticatedDocumentLoader(keys.rsa3072, {
          ...options,
          allowPrivateAddress: true,
        })(`https://remote.example/${path}`),
      );
      return requests.map(getSignature);
    };
    // The signing keys take the place of the identity:
    deepStrictEqual(
      await load(
        {
          signingKeys: {
            httpSignatures: keys.rsa4096,
            httpMessageSignatures: keys.rsa2048,
          },
        },
        "both",
      ),
      [
        { spec: "rfc9421", keyId: keys.rsa2048.keyId.href },
        { spec: "draft", keyId: keys.rsa4096.keyId.href },
      ],
    );
    // A scheme without a signing key does not sign:
    deepStrictEqual(
      await load({ signingKeys: { httpSignatures: keys.rsa4096 } }, "draft"),
      [{ spec: "draft", keyId: keys.rsa4096.keyId.href }],
    );
    // A scheme that the policy turns off does not sign either:
    deepStrictEqual(
      await load(
        {
          signaturePolicy: { httpMessageSignatures: { sign: false } },
          signingKeys: {
            httpSignatures: keys.rsa4096,
            httpMessageSignatures: keys.rsa2048,
          },
        },
        "policy",
      ),
      [{ spec: "draft", keyId: keys.rsa4096.keyId.href }],
    );
  });
});

test("getAuthenticatedDocumentLoader() follows the signature policy", async () => {
  const keys = await generatePolicyTestKeys();
  // The policy lets no scheme sign with the key:
  throws(
    () =>
      getAuthenticatedDocumentLoader(keys.rsa2048, {
        signaturePolicy: {
          httpSignatures: { sign: { prefer: [rsa(4096)] } },
          httpMessageSignatures: { sign: false },
        },
      }),
    TypeError,
  );
  await withFetchMock(async () => {
    const requests: Request[] = [];
    fetchMock.get("begin:https://remote.example/", (call) => {
      requests.push(call.request!.clone() as Request);
      return new Response(null, { status: 401 });
    });
    // A scheme whose sign setting the key does not match does not sign:
    const loader = getAuthenticatedDocumentLoader(keys.rsa2048, {
      allowPrivateAddress: true,
      signaturePolicy: {
        httpMessageSignatures: { sign: { prefer: [rsa(4096)] } },
      },
    });
    await rejects(() => loader("https://remote.example/floor"));
    deepStrictEqual(requests.map(getSignature), [
      { spec: "draft", keyId: keys.rsa2048.keyId.href },
    ]);
  });
});

test("getAuthenticatedDocumentLoader() warns about a scheme left out by the policy", async () => {
  const keys = await generatePolicyTestKeys();
  const keyPairs = await generatePolicyTestKeyPairs();
  const loaderWarnings = (records: readonly LogRecord[]) =>
    getPolicyWarnings(records).filter((r) =>
      String(r.rawMessage).includes(
        "the requests of the authenticated document loader",
      ),
    );
  // No key satisfies the preference for HTTP Signatures (draft-cavage),
  // while HTTP Message Signatures (RFC 9421) sign with the default key:
  const signaturePolicy: SignaturePolicy = {
    httpSignatures: { sign: { prefer: [rsa(4096)] } },
  };
  // A standalone caller has diagnosed nothing, with or without signingKeys:
  let [, records] = await captureLogs(() =>
    getAuthenticatedDocumentLoader(keys.rsa2048, { signaturePolicy }),
  );
  strictEqual(loaderWarnings(records).length, 1);
  [, records] = await captureLogs(() =>
    getAuthenticatedDocumentLoader(keys.rsa2048, {
      signaturePolicy,
      signingKeys: {
        httpSignatures: keys.rsa2048,
        httpMessageSignatures: keys.rsa2048,
      },
    }),
  );
  strictEqual(loaderWarnings(records).length, 1);
  // Neither a preference that a key satisfies nor a disabled scheme warns:
  [, records] = await captureLogs(() =>
    getAuthenticatedDocumentLoader(keys.rsa4096, { signaturePolicy }),
  );
  deepStrictEqual(loaderWarnings(records), []);
  [, records] = await captureLogs(() =>
    getAuthenticatedDocumentLoader(keys.rsa2048, {
      signaturePolicy: { httpSignatures: { sign: false } },
      signingKeys: { httpMessageSignatures: keys.rsa2048 },
    }),
  );
  deepStrictEqual(loaderWarnings(records), []);
  // A custom factory gets the keys that Fedify has already diagnosed, so
  // a loader made with the very same keys and policy does not warn again,
  // unlike one made with another policy or other keys:
  const load = async (
    pass: (
      options: AuthenticatedDocumentLoaderFactoryOptions,
    ) => AuthenticatedDocumentLoaderFactoryOptions,
  ) => {
    const federation = createFederation<void>({
      kv: new MemoryKvStore(),
      signaturePolicy,
      authenticatedDocumentLoaderFactory: (identity, options) =>
        getAuthenticatedDocumentLoader(identity, pass({ ...options })),
    });
    federation
      .setActorDispatcher("/users/{identifier}", () => null)
      .setKeyPairsDispatcher(() => [keyPairs.rsa2048]);
    const ctx = federation.createContext(new URL("https://example.com/"));
    const [, records] = await captureLogs(() =>
      ctx.getDocumentLoader({ identifier: "alice" }),
    );
    return loaderWarnings(records).length;
  };
  strictEqual(await load((options) => options), 0);
  strictEqual(
    await load((options) => ({
      ...options,
      signaturePolicy: { ...options.signaturePolicy },
    })),
    1,
  );
  strictEqual(
    await load((options) => ({
      ...options,
      signingKeys: { ...options.signingKeys },
    })),
    1,
  );
});

test("getAuthenticatedDocumentLoader() signs with an Ed25519 identity under an unrelated policy", async () => {
  const keys = await generatePolicyTestKeys();
  await withFetchMock(async () => {
    const requests: Request[] = [];
    fetchMock.get("begin:https://remote.example/", (call) => {
      requests.push(call.request!.clone() as Request);
      return new Response(null, { status: 401 });
    });
    const policies: SignaturePolicy[] = [
      {},
      // A policy only for verification:
      { httpMessageSignatures: { verify: { allow: [ed25519] } } },
      // A policy only for signing with another scheme:
      { linkedDataSignatures: { sign: false } },
      { httpSignatures: { sign: false } },
    ];
    for (const [i, signaturePolicy] of policies.entries()) {
      requests.length = 0;
      // As without a policy, the identity signs RFC 9421, and draft-cavage,
      // which it cannot sign, is left unsigned:
      const loader = getAuthenticatedDocumentLoader(keys.ed25519, {
        allowPrivateAddress: true,
        signaturePolicy,
      });
      await rejects(() => loader(`https://remote.example/ed25519/${i}`));
      deepStrictEqual(
        requests.map(getSignature),
        [{ spec: "rfc9421", keyId: keys.ed25519.keyId.href }],
        `case ${i}`,
      );
    }
  });
});

test("Context.getDocumentLoader() gives a custom factory an Ed25519 key for RFC 9421", async () => {
  const keyPairs = await generatePolicyTestKeyPairs();
  const rsaKeyId = "https://example.com/users/alice#main-key";
  const ed25519KeyId = "https://example.com/users/alice#key-2";
  await withFetchMock(async () => {
    const requests: Request[] = [];
    // A peer that accepts only HTTP Signatures (draft-cavage):
    fetchMock.get("begin:https://remote.example/", (call) => {
      const request = call.request!.clone() as Request;
      requests.push(request);
      if (getSignature(request).spec !== "draft") {
        return new Response(null, { status: 401 });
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
    const load = async (custom: boolean, path: string) => {
      const factoryCalls: {
        identity: string;
        httpSignatures?: string;
        httpMessageSignatures?: string;
      }[] = [];
      const federation = createFederation<void>({
        kv: new MemoryKvStore(),
        signaturePolicy: {
          httpMessageSignatures: { sign: { prefer: [ed25519] } },
        },
        ...(custom
          ? {
              authenticatedDocumentLoaderFactory: (identity, options) => {
                const signingKeys = options?.signingKeys;
                ok(typeof signingKeys !== "function");
                factoryCalls.push({
                  identity: identity.keyId.href,
                  httpSignatures: signingKeys?.httpSignatures?.keyId.href,
                  httpMessageSignatures:
                    signingKeys?.httpMessageSignatures?.keyId.href,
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
      const loader = await ctx.getDocumentLoader({ identifier: "alice" });
      requests.length = 0;
      await loader(`https://remote.example/${path}`);
      return { signatures: requests.map(getSignature), factoryCalls };
    };
    const expected = [
      { spec: "rfc9421", keyId: ed25519KeyId },
      { spec: "draft", keyId: rsaKeyId },
    ];
    deepStrictEqual((await load(false, "builtin")).signatures, expected);
    const custom = await load(true, "custom");
    deepStrictEqual(custom.signatures, expected);
    deepStrictEqual(custom.factoryCalls, [
      {
        identity: ed25519KeyId,
        httpSignatures: rsaKeyId,
        httpMessageSignatures: ed25519KeyId,
      },
    ]);
  });
});

test("authenticated document loaders never sign draft-cavage with an Ed25519 key", async () => {
  const keys = await generatePolicyTestKeys();
  // Without a key for RFC 9421, an Ed25519 key cannot sign anything:
  throws(
    () =>
      getAuthenticatedDocumentLoader(keys.rsa2048, {
        signingKeys: { httpSignatures: keys.ed25519 },
      }),
    TypeError,
  );
  await withFetchMock(async () => {
    const requests: Request[] = [];
    fetchMock.get("begin:https://remote.example/", (call) => {
      requests.push(call.request!.clone() as Request);
      return new Response(null, { status: 401 });
    });
    // An Ed25519 key given for draft-cavage is ignored:
    await rejects(() =>
      getAuthenticatedDocumentLoader(keys.rsa2048, {
        allowPrivateAddress: true,
        signingKeys: {
          httpSignatures: keys.ed25519,
          httpMessageSignatures: keys.rsa2048,
        },
      })("https://remote.example/signing-keys"),
    );
    deepStrictEqual(requests.map(getSignature), [
      { spec: "rfc9421", keyId: keys.rsa2048.keyId.href },
    ]);
    // An Ed25519 identity signs only RFC 9421, even if the policy says
    // nothing about draft-cavage:
    requests.length = 0;
    const ctx = createFederation<void>({
      kv: new MemoryKvStore(),
      allowPrivateAddress: true,
      signaturePolicy: {
        httpMessageSignatures: { sign: { prefer: [ed25519] } },
      },
    }).createContext(new URL("https://example.com/"));
    await rejects(() =>
      ctx.getDocumentLoader(keys.ed25519)("https://remote.example/identity"),
    );
    deepStrictEqual(requests.map(getSignature), [
      { spec: "rfc9421", keyId: keys.ed25519.keyId.href },
    ]);
    // If the policy does not let the Ed25519 identity sign RFC 9421 either,
    // the requests are not signed at all, rather than failing to sign
    // draft-cavage:
    requests.length = 0;
    const rsaOnly = createFederation<void>({
      kv: new MemoryKvStore(),
      allowPrivateAddress: true,
      signaturePolicy: {
        httpMessageSignatures: { sign: { prefer: [rsa()] } },
      },
    }).createContext(new URL("https://example.com/"));
    await rejects(
      () =>
        rsaOnly.getDocumentLoader(keys.ed25519)(
          "https://remote.example/unsigned",
        ),
      (error) => !(error instanceof TypeError),
    );
    deepStrictEqual(requests.map(getSignature), [{ spec: null, keyId: null }]);
  });
});
