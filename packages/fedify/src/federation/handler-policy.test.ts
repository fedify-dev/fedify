import { mockDocumentLoader, test } from "@fedify/fixture";
import { Create, Note, Person } from "@fedify/vocab";
import type { DocumentLoader } from "@fedify/vocab-runtime";
import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import {
  type HttpMessageSignaturesSpec,
  signRequest,
  type VerifyRequestFailureReason,
} from "../sig/http.ts";
import { signJsonLd } from "../sig/ld.ts";
import type { SignaturePolicy } from "../sig/policy.ts";
import { signObject } from "../sig/proof.ts";
import type { InboxVerificationAttempt } from "../sig/verification.ts";
import {
  createInboxContext,
  createRequestContext,
} from "../testing/context.ts";
import {
  ed25519Multikey,
  ed25519PrivateKey,
  rsaPrivateKey3,
  rsaPublicKey3,
} from "../testing/keys.ts";
import { ActivityListenerSet } from "./activity-listener.ts";
import type { InboxContext } from "./context.ts";
import type { InboxRequestReport } from "./inbox-report.ts";
import { handleInbox } from "./handler.ts";
import { MemoryKvStore } from "./kv.ts";
import { createFederation } from "./middleware.ts";
import type { MessageQueue } from "./mq.ts";
import type { InboxMessage } from "./queue.ts";

let counter = 0;

function createActivity(): Create {
  const n = ++counter;
  return new Create({
    id: new URL(`https://example.com/activities/policy-${n}`),
    actor: rsaPublicKey3.ownerId!,
    object: new Note({
      id: new URL(`https://example.com/notes/policy-${n}`),
      attribution: rsaPublicKey3.ownerId!,
      content: "Hello!",
    }),
  });
}

async function createBody(activity: Create): Promise<unknown> {
  return await activity.toJsonLd({
    format: "compact",
    contextLoader: mockDocumentLoader,
  });
}

function createRequest(body: unknown): Request {
  return new Request("https://local.example/users/someone/inbox", {
    method: "POST",
    headers: { "Content-Type": "application/activity+json" },
    body: JSON.stringify(body),
  });
}

async function createHttpSignedRequest(
  spec: HttpMessageSignaturesSpec,
  body?: unknown,
): Promise<Request> {
  return await signRequest(
    createRequest(body ?? (await createBody(createActivity()))),
    rsaPrivateKey3,
    rsaPublicKey3.id!,
    { spec },
  );
}

interface DeliveryResult {
  readonly status: number;
  readonly dispatched: number;
  readonly response: Response;
  readonly unverifiedReason?: VerifyRequestFailureReason;
  readonly queued?: InboxMessage;
}

async function deliver(
  request: Request,
  signaturePolicy: SignaturePolicy | undefined,
  options: {
    readonly unverified?: boolean;
    readonly queue?: boolean;
    readonly challenge?: boolean;
  } = {},
): Promise<DeliveryResult> {
  const federation = createFederation<void>({ kv: new MemoryKvStore() });
  const context = createRequestContext({
    federation,
    request,
    url: new URL(request.url),
    data: undefined,
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  });
  let dispatched = 0;
  const inboxListeners = new ActivityListenerSet<InboxContext<void>>();
  inboxListeners.add(Create, () => {
    dispatched++;
  });
  let unverifiedReason: VerifyRequestFailureReason | undefined;
  let queued: InboxMessage | undefined;
  const queue: MessageQueue = {
    enqueue(message) {
      queued = message as InboxMessage;
      return Promise.resolve();
    },
    async listen() {},
  };
  const response = await handleInbox(request, {
    recipient: "someone",
    context,
    inboxContextFactory(recipient, activity, activityId, activityType) {
      return {
        ...createInboxContext({ ...context, clone: undefined, recipient }),
        activity,
        activityId,
        activityType,
      };
    },
    kv: new MemoryKvStore(),
    kvPrefixes: {
      activityIdempotence: ["_fedify", "activityIdempotence"],
      publicKey: ["_fedify", "publicKey"],
      acceptSignatureNonce: ["_fedify", "acceptSignatureNonce"],
    },
    queue: options.queue ? queue : undefined,
    actorDispatcher: (_ctx, identifier) =>
      identifier === "someone" ? new Person({ name: "Someone" }) : null,
    inboxListeners,
    unverifiedActivityHandler: options.unverified
      ? (_ctx, _activity, reason) => {
          unverifiedReason = reason;
          return new Response("Unverified", { status: 299 });
        }
      : undefined,
    onNotFound: () => new Response("Not found", { status: 404 }),
    signatureTimeWindow: { minutes: 5 },
    skipSignatureVerification: false,
    signaturePolicy,
    inboxChallengePolicy: options.challenge ? { enabled: true } : undefined,
  });
  return {
    status: response.status,
    dispatched,
    response,
    unverifiedReason,
    queued,
  };
}

test("handleInbox() disables HTTP signature schemes independently", async () => {
  const draft = "draft-cavage-http-signatures-12";
  const draftDisabled: SignaturePolicy = { httpSignatures: { verify: false } };
  const rfc9421Disabled: SignaturePolicy = {
    httpMessageSignatures: { verify: false },
  };
  strictEqual(
    (await deliver(await createHttpSignedRequest(draft), undefined)).status,
    202,
  );
  strictEqual(
    (await deliver(await createHttpSignedRequest(draft), draftDisabled)).status,
    401,
  );
  strictEqual(
    (await deliver(await createHttpSignedRequest("rfc9421"), draftDisabled))
      .status,
    202,
  );
  strictEqual(
    (await deliver(await createHttpSignedRequest("rfc9421"), rfc9421Disabled))
      .status,
    401,
  );
  const allowed = await deliver(
    await createHttpSignedRequest(draft),
    rfc9421Disabled,
  );
  strictEqual(allowed.status, 202);
  strictEqual(allowed.dispatched, 1);
});

test("handleInbox() passes policy rejections to onUnverifiedActivity", async () => {
  const result = await deliver(
    await createHttpSignedRequest("draft-cavage-http-signatures-12"),
    {
      httpSignatures: {
        verify: {
          allow: [
            {
              name: "RSASSA-PKCS1-v1_5",
              hash: "SHA-256",
              minModulusLength: 16384,
            },
          ],
        },
      },
    },
    { unverified: true },
  );
  strictEqual(result.status, 299);
  deepStrictEqual(result.unverifiedReason, {
    type: "policy-rejected",
    keyId: rsaPublicKey3.id,
    violation: "key-too-small",
  });
});

test("handleInbox() does not challenge with Accept-Signature for disabled RFC 9421", async () => {
  const unsigned = createRequest(await createBody(createActivity()));
  const enabled = await deliver(unsigned.clone() as Request, undefined, {
    challenge: true,
  });
  strictEqual(enabled.status, 401);
  ok(enabled.response.headers.has("Accept-Signature"));
  const disabled = await deliver(
    unsigned,
    { httpMessageSignatures: { verify: false } },
    { challenge: true },
  );
  strictEqual(disabled.status, 401);
  strictEqual(disabled.response.headers.get("Accept-Signature"), null);
});

test("handleInbox() ignores disabled Linked Data Signatures", async () => {
  const body = await signJsonLd(
    await createBody(createActivity()),
    rsaPrivateKey3,
    rsaPublicKey3.id!,
    { contextLoader: mockDocumentLoader },
  );
  const ldDisabled: SignaturePolicy = {
    linkedDataSignatures: { verify: false },
  };
  // The Linked Data Signature alone authenticates the activity by default:
  const ldOnly = await deliver(createRequest(body), undefined, { queue: true });
  strictEqual(ldOnly.status, 202);
  strictEqual(ldOnly.queued?.ldSignatureVerified, true);
  strictEqual(
    (await deliver(createRequest(body), ldDisabled, { queue: true })).status,
    401,
  );
  // An HTTP signature still authenticates it, while the Linked Data
  // Signature is detached and recorded as unverified:
  const withHttp = await deliver(
    await createHttpSignedRequest("draft-cavage-http-signatures-12", body),
    ldDisabled,
    { queue: true },
  );
  strictEqual(withHttp.status, 202);
  strictEqual(withHttp.queued?.ldSignatureVerified, false);
});

test("handleInbox() ignores disabled Object Integrity Proofs", async () => {
  const signed = await signObject(
    createActivity(),
    ed25519PrivateKey,
    ed25519Multikey.id!,
    { contextLoader: mockDocumentLoader, documentLoader: mockDocumentLoader },
  );
  const body = await signed.toJsonLd({
    format: "compact",
    contextLoader: mockDocumentLoader,
  });
  const proofsDisabled: SignaturePolicy = {
    objectIntegrityProofs: { verify: false },
  };
  strictEqual((await deliver(createRequest(body), undefined)).status, 202);
  strictEqual((await deliver(createRequest(body), proofsDisabled)).status, 401);
  // Another scheme still authenticates the activity:
  const withHttp = await deliver(
    await createHttpSignedRequest("rfc9421", body),
    proofsDisabled,
  );
  strictEqual(withHttp.status, 202);
  strictEqual(withHttp.dispatched, 1);
});

async function deliverWithReport(
  request: Request,
  signaturePolicy: SignaturePolicy,
  contextLoader: DocumentLoader = mockDocumentLoader,
): Promise<{ status: number; report: InboxRequestReport }> {
  const reports: InboxRequestReport[] = [];
  const federation = createFederation<void>({
    kv: new MemoryKvStore(),
    documentLoaderFactory: () => mockDocumentLoader,
    contextLoaderFactory: () => contextLoader,
    signaturePolicy,
  });
  federation
    .setActorDispatcher("/users/{identifier}", (_ctx, identifier) =>
      identifier === "someone" ? new Person({ name: "Someone" }) : null,
    )
    .setKeyPairsDispatcher(() => []);
  federation
    .setInboxListeners("/users/{identifier}/inbox", "/inbox")
    .on(Create, () => {})
    .onRequestFinished((_ctx, report) => {
      reports.push(report);
    });
  const response = await federation.fetch(request, { contextData: undefined });
  strictEqual(reports.length, 1);
  return { status: response.status, report: reports[0] };
}

function getAttempts(
  report: InboxRequestReport,
  mechanism: InboxVerificationAttempt["mechanism"],
): InboxVerificationAttempt[] {
  return report.attempts.filter((attempt) => attempt.mechanism === mechanism);
}

const schemeDisabled = {
  type: "policy-rejected",
  violation: "scheme-disabled",
} as const;

test("handleInbox() reports disabled Linked Data Signatures as rejected by the policy", async () => {
  const body = await signJsonLd(
    await createBody(createActivity()),
    rsaPrivateKey3,
    rsaPublicKey3.id!,
    { contextLoader: mockDocumentLoader },
  );
  const policy: SignaturePolicy = { linkedDataSignatures: { verify: false } };
  const ldOnly = await deliverWithReport(createRequest(body), policy);
  strictEqual(ldOnly.status, 401);
  const [attempt, ...rest] = getAttempts(ldOnly.report, "linkedData");
  deepStrictEqual(rest, []);
  ok(attempt?.status === "rejected");
  deepStrictEqual(attempt.reason, schemeDisabled);
  deepStrictEqual(attempt.checks, []);
  // Another scheme still authenticates the activity:
  const withHttp = await deliverWithReport(
    await createHttpSignedRequest("draft-cavage-http-signatures-12", body),
    policy,
  );
  strictEqual(withHttp.status, 202);
  strictEqual(withHttp.report.authentication.status, "verified");
  const [fallback, ...others] = getAttempts(withHttp.report, "linkedData");
  deepStrictEqual(others, []);
  ok(fallback?.status === "rejected");
  deepStrictEqual(fallback.reason, schemeDisabled);
});

test("handleInbox() reports disabled Object Integrity Proofs as rejected by the policy", async () => {
  const signed = await signObject(
    createActivity(),
    ed25519PrivateKey,
    ed25519Multikey.id!,
    { contextLoader: mockDocumentLoader, documentLoader: mockDocumentLoader },
  );
  const body = await signed.toJsonLd({
    format: "compact",
    contextLoader: mockDocumentLoader,
  });
  const policy: SignaturePolicy = { objectIntegrityProofs: { verify: false } };
  const proofOnly = await deliverWithReport(createRequest(body), policy);
  strictEqual(proofOnly.status, 401);
  const [attempt, ...rest] = getAttempts(proofOnly.report, "objectIntegrity");
  deepStrictEqual(rest, []);
  ok(attempt?.status === "rejected");
  deepStrictEqual(attempt.reason, schemeDisabled);
  deepStrictEqual(attempt.checks, []);
  // Another scheme still authenticates the activity:
  const withHttp = await deliverWithReport(
    await createHttpSignedRequest("rfc9421", body),
    policy,
  );
  strictEqual(withHttp.status, 202);
  strictEqual(withHttp.report.authentication.status, "verified");
  const [fallback, ...others] = getAttempts(withHttp.report, "objectIntegrity");
  deepStrictEqual(others, []);
  ok(fallback?.status === "rejected");
  deepStrictEqual(fallback.reason, schemeDisabled);
  // Nothing is reported for a scheme whose signature is absent:
  const unsigned = await deliverWithReport(
    await createHttpSignedRequest("rfc9421"),
    { objectIntegrityProofs: { verify: false } },
  );
  strictEqual(unsigned.status, 202);
  deepStrictEqual(getAttempts(unsigned.report, "objectIntegrity"), []);
  const noLds = await deliverWithReport(
    await createHttpSignedRequest("rfc9421"),
    { linkedDataSignatures: { verify: false } },
  );
  strictEqual(noLds.status, 202);
  deepStrictEqual(getAttempts(noLds.report, "linkedData"), []);
});

test("handleInbox() fetches no context to report disabled Object Integrity Proofs", async () => {
  const unavailable = "https://contexts.example/unavailable";
  const loads: string[] = [];
  const contextLoader: DocumentLoader = (url, options) => {
    if (url === unavailable) {
      loads.push(url);
      return Promise.reject(new Error("The context is unavailable."));
    }
    return mockDocumentLoader(url, options);
  };
  const policy: SignaturePolicy = { objectIntegrityProofs: { verify: false } };
  const createUnsignedBody = async (
    context: unknown,
    properties: Record<string, unknown> = {},
  ) => ({
    ...((await createBody(createActivity())) as Record<string, unknown>),
    "@context": context,
    ...properties,
  });
  const activityStreams = "https://www.w3.org/ns/activitystreams";
  const proof = { type: "DataIntegrityProof" };
  // An activity without any signature or proof, whose context would have to
  // be fetched, is rejected without fetching it, and no proof is reported:
  const noProof = await deliverWithReport(
    createRequest(await createUnsignedBody([activityStreams, unavailable])),
    policy,
    contextLoader,
  );
  strictEqual(noProof.status, 401);
  deepStrictEqual(loads, []);
  deepStrictEqual(getAttempts(noProof.report, "objectIntegrity"), []);
  // A proof under the `proof` property is reported without fetching it
  // either:
  const literal = await deliverWithReport(
    createRequest(
      await createUnsignedBody([activityStreams, unavailable], { proof }),
    ),
    policy,
    contextLoader,
  );
  strictEqual(literal.status, 401);
  deepStrictEqual(loads, []);
  deepStrictEqual(
    getAttempts(literal.report, "objectIntegrity").map((a) =>
      a.status === "rejected" ? a.reason : a.status,
    ),
    [schemeDisabled],
  );
  // So is a proof under an alias that a context inside the document defines:
  const aliased = await deliverWithReport(
    createRequest(
      await createUnsignedBody(
        [activityStreams, { evidence: "https://w3id.org/security#proof" }],
        { evidence: proof },
      ),
    ),
    policy,
    contextLoader,
  );
  strictEqual(aliased.status, 401);
  deepStrictEqual(
    getAttempts(aliased.report, "objectIntegrity").map((a) =>
      a.status === "rejected" ? a.reason : a.status,
    ),
    [schemeDisabled],
  );
});
