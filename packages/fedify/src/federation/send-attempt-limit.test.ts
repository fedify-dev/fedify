// The public maxAttempts option of sendActivity(): its validation, how the
// validated limit reaches the queued messages, and forwardActivity()'s
// rejection of it.
import { mockDocumentLoader, test } from "@fedify/fixture";
import { Create, Note, type Recipient } from "@fedify/vocab";
import { parseIri } from "@fedify/vocab-runtime";
import { trace, type Tracer, type TracerProvider } from "@opentelemetry/api";
import fetchMock from "fetch-mock";
import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert/strict";
import { rsaPrivateKey2, rsaPublicKey2 } from "../testing/keys.ts";
import { markCircuitBreakerLegacySweepDone } from "./circuit-breaker-test-utils.ts";
import type {
  Context,
  InboxContext,
  OutboxContext,
  SendActivityOptionsForCollection,
} from "./context.ts";
import { MemoryKvStore } from "./kv.ts";
import {
  FederationImpl,
  InboxContextImpl,
  OutboxContextImpl,
} from "./middleware.ts";
import type { MessageQueue, MessageQueueEnqueueOptions } from "./mq.ts";
import type {
  OutboundBroadcastEvent,
  OutboundWorkerReport,
} from "./outbound-report.ts";
import type { FanoutMessage, Message, OutboxMessage } from "./queue.ts";

const INBOX = "https://remote.example/inbox";
// cSpell: disable
const DID = "did:key:z6MkrJVnaZkeFzdQyMZu1cgjg7k1pZZ6pvBQ7XJPt4swbTQ2";
// cSpell: enable
const GATEWAYS = ["https://gw1.example", "https://gw2.example"] as const;
const gatewayInbox = (gateway: string) =>
  `${gateway}/.well-known/apgateway/${DID}/actor/inbox`;

const recipient: Recipient = {
  id: new URL("https://remote.example/actor"),
  inboxId: new URL(INBOX),
};

const portableRecipient: Recipient = {
  id: parseIri(`ap://${DID}/actor`),
  inboxId: parseIri(`ap://${DID}/actor/inbox`),
  gateways: GATEWAYS.map((g) => new URL(g)),
};

const activity = new Create({
  id: new URL("https://example.com/activities/1"),
  actor: new URL("https://example.com/users/alice"),
  object: new Note({ content: "Hello" }),
});

const keys = [{ keyId: rsaPublicKey2.id!, privateKey: rsaPrivateKey2 }];

interface Queued {
  readonly message: Message;
  readonly options?: MessageQueueEnqueueOptions;
}

interface SetupOptions {
  /** Which queues the federation has. */
  readonly queues?: "outbox" | "fanout-only" | "none";
  /** Called when the send starts its span, after validating the options. */
  readonly onSpan?: () => void;
}

/** A no-op tracer provider that calls the hook whenever a span starts. */
function createHookedTracerProvider(hook: () => void): TracerProvider {
  const base = trace.getTracerProvider();
  return {
    getTracer(name, version, options) {
      const tracer = base.getTracer(name, version, options);
      return {
        startSpan: tracer.startSpan.bind(tracer),
        startActiveSpan: ((...args: unknown[]) => {
          hook();
          return (tracer.startActiveSpan as (...args: unknown[]) => unknown)(
            ...args,
          );
        }) as Tracer["startActiveSpan"],
      };
    },
  };
}

async function setup(options: SetupOptions = {}) {
  const queued: Queued[] = [];
  const queue: MessageQueue = {
    enqueue(message, enqueueOptions) {
      // Round-trip through JSON, as a real queue would:
      queued.push({
        message: JSON.parse(JSON.stringify(message)),
        options: enqueueOptions,
      });
      return Promise.resolve();
    },
    listen: () => Promise.resolve(),
  };
  const kv = new MemoryKvStore();
  await markCircuitBreakerLegacySweepDone(kv);
  const queues = options.queues ?? "outbox";
  const federation = new FederationImpl<void>({
    kv,
    ...(queues === "outbox"
      ? { queue: { outbox: queue, fanout: queue } }
      : queues === "fanout-only"
        ? { queue: { fanout: queue } }
        : {}),
    manuallyStartQueue: true,
    allowPrivateAddress: true,
    circuitBreaker: false,
    ...(options.onSpan == null
      ? {}
      : { tracerProvider: createHookedTracerProvider(options.onSpan) }),
  });
  federation
    .setActorDispatcher("/users/{identifier}", () => null)
    .setKeyPairsDispatcher(() => [
      { privateKey: rsaPrivateKey2, publicKey: rsaPublicKey2.publicKey! },
    ]);
  federation.setFollowersDispatcher("/users/{identifier}/followers", () => ({
    items: [recipient],
  }));
  const broadcasts: OutboundBroadcastEvent[] = [];
  const reports: OutboundWorkerReport[] = [];
  federation.setOutboundObservers({
    onBroadcast(_ctx, event) {
      broadcasts.push(event);
    },
    onWorker(_ctx, report) {
      reports.push(report);
    },
  });
  const contextOptions = {
    data: undefined,
    federation,
    url: new URL("https://example.com/"),
    documentLoader: mockDocumentLoader,
    contextLoader: mockDocumentLoader,
  };
  return { federation, queued, broadcasts, reports, contextOptions };
}

/** Asserts that the last broadcast failed validation with the error. */
function assertValidationFailure(
  broadcasts: readonly OutboundBroadcastEvent[],
  error: unknown,
): void {
  const event = broadcasts.at(-1);
  ok(event?.stage === "preparation-finished");
  ok(event.result.type === "failed");
  strictEqual(event.result.failure.phase, "validation");
  strictEqual(event.result.failure.error, error);
}

/** Counts the outbox messages, i.e., the delivery rounds, processed. */
function countRounds(processed: readonly Message[]): number {
  return processed.filter((m) => m.type === "outbox").length;
}

/** Processes the queued messages and their continuations. */
async function drain(
  federation: FederationImpl<void>,
  queued: Queued[],
): Promise<Message[]> {
  const processed: Message[] = [];
  for (let i = 0; i < 50 && queued.length > 0; i++) {
    const { message } = queued.shift()!;
    processed.push(message);
    await federation.processQueuedTask(undefined, message);
  }
  return processed;
}

function mockInboxes(status: number, inboxes: readonly string[]): string[] {
  fetchMock.hardReset();
  fetchMock.spyGlobal();
  const requests: string[] = [];
  for (const inbox of inboxes) {
    fetchMock.post(inbox, () => {
      requests.push(inbox);
      return status;
    });
  }
  return requests;
}

// Rejected options, with the error each must raise; the first failing check
// decides it:
const REJECTED: readonly [
  string,
  Record<string, unknown>,
  ErrorConstructor | RangeErrorConstructor,
  string,
][] = [
  [
    "a string",
    { maxAttempts: "1" },
    TypeError,
    "maxAttempts must be a number.",
  ],
  ["null", { maxAttempts: null }, TypeError, "maxAttempts must be a number."],
  [
    "zero",
    { maxAttempts: 0 },
    RangeError,
    "maxAttempts must be a positive safe integer.",
  ],
  [
    "a fraction",
    { maxAttempts: 1.5 },
    RangeError,
    "maxAttempts must be a positive safe integer.",
  ],
  [
    "an unsafe integer",
    { maxAttempts: 2 ** 53 },
    RangeError,
    "maxAttempts must be a positive safe integer.",
  ],
  [
    "a bad range before immediate",
    { maxAttempts: 0, immediate: true },
    RangeError,
    "maxAttempts must be a positive safe integer.",
  ],
  [
    "immediate",
    { maxAttempts: 1, immediate: true },
    TypeError,
    "immediate must be false or omitted when maxAttempts is specified.",
  ],
  [
    "a non-boolean immediate",
    { maxAttempts: 1, immediate: 0 },
    TypeError,
    "immediate must be false or omitted when maxAttempts is specified.",
  ],
];

const NO_QUEUE_MESSAGE =
  "maxAttempts requires an outbox queue; configure the queue option of " +
  "createFederation().";

test("sendActivity() validates maxAttempts before preparing", async (t) => {
  for (const kind of ["context", "outbox context"] as const) {
    for (const [label, options, type, message] of REJECTED) {
      await t.step(`${kind}: ${label}`, async () => {
        const { federation, queued, broadcasts, contextOptions } =
          await setup();
        const ctx: Context<void> =
          kind === "context"
            ? federation.createContext(new URL("https://example.com/"))
            : new OutboxContextImpl(
                "alice",
                {},
                undefined,
                "https://www.w3.org/ns/activitystreams#Create",
                contextOptions,
              );
        let thrown: unknown;
        await rejects(
          () =>
            ctx.sendActivity(
              keys,
              recipient,
              activity,
              options as SendActivityOptionsForCollection,
            ),
          (error) => {
            thrown = error;
            return error instanceof type && error.message === message;
          },
        );
        strictEqual(queued.length, 0);
        assertValidationFailure(broadcasts, thrown);
      });
    }
  }

  await t.step("dispatchId is validated first", async () => {
    const { federation, queued } = await setup();
    const ctx = federation.createContext(new URL("https://example.com/"));
    await rejects(
      () =>
        ctx.sendActivity(keys, recipient, activity, {
          dispatchId: 1,
          maxAttempts: "1",
        } as unknown as SendActivityOptionsForCollection),
      new TypeError("dispatchId must be a string."),
    );
    strictEqual(queued.length, 0);
  });

  await t.step("no recipients", async () => {
    const { federation, queued, broadcasts } = await setup();
    const ctx = federation.createContext(new URL("https://example.com/"));
    await rejects(
      () => ctx.sendActivity(keys, [], activity, { maxAttempts: 0 }),
      RangeError,
    );
    strictEqual(queued.length, 0);
    ok(broadcasts.at(-1)?.stage === "preparation-finished");
  });

  for (const queues of ["fanout-only", "none"] as const) {
    await t.step(`no outbox queue: ${queues}`, async () => {
      const { federation, queued, broadcasts } = await setup({ queues });
      const ctx = federation.createContext(new URL("https://example.com/"));
      let thrown: unknown;
      await rejects(
        () => ctx.sendActivity(keys, recipient, activity, { maxAttempts: 1 }),
        (error) => {
          thrown = error;
          return (
            error instanceof TypeError && error.message === NO_QUEUE_MESSAGE
          );
        },
      );
      strictEqual(queued.length, 0);
      assertValidationFailure(broadcasts, thrown);
    });
  }

  await t.step("an undefined limit is no limit", async () => {
    const { federation, queued } = await setup();
    const ctx = federation.createContext(new URL("https://example.com/"));
    await ctx.sendActivity(keys, recipient, activity, {
      maxAttempts: undefined,
    });
    strictEqual(queued.length, 1);
    strictEqual((queued[0].message as OutboxMessage).attemptBudget, undefined);
  });
});

test("OutboxContext.hasDeliveredActivity() stays after a rejected send", async (t) => {
  for (const delivered of [false, true]) {
    await t.step(`delivered: ${delivered}`, async () => {
      const { queued, contextOptions } = await setup();
      const ctx: OutboxContext<void> = new OutboxContextImpl(
        "alice",
        {},
        undefined,
        "https://www.w3.org/ns/activitystreams#Create",
        contextOptions,
        { delivered },
      );
      await rejects(
        () => ctx.sendActivity(keys, recipient, activity, { maxAttempts: 0 }),
        RangeError,
      );
      strictEqual(ctx.hasDeliveredActivity(), delivered);
      strictEqual(queued.length, 0);
    });
  }
});

test("sendActivity() follows the options it validated", async (t) => {
  for (const kind of ["context", "outbox context"] as const) {
    await t.step(kind, async () => {
      const options: { maxAttempts: number; immediate: boolean } = {
        maxAttempts: 2,
        immediate: false,
      };
      const requests = mockInboxes(202, [INBOX]);
      const { federation, queued, contextOptions } = await setup({
        // Changes the options after they were validated, and before they
        // are prepared for the queue:
        onSpan() {
          options.maxAttempts = 0;
          options.immediate = true;
        },
      });
      const ctx: Context<void> =
        kind === "context"
          ? federation.createContext(new URL("https://example.com/"))
          : new OutboxContextImpl(
              "alice",
              {},
              undefined,
              "https://www.w3.org/ns/activitystreams#Create",
              contextOptions,
            );
      await ctx.sendActivity(
        { identifier: "alice" },
        recipient,
        activity,
        options as SendActivityOptionsForCollection,
      );
      // Still queued, with the validated limit:
      deepStrictEqual(requests, []);
      strictEqual(queued.length, 1);
      deepStrictEqual((queued[0].message as OutboxMessage).attemptBudget, {
        maxAttempts: 2,
        consumedRounds: 0,
      });
      fetchMock.hardReset();
    });
  }
});

test("sendActivity() reads the options when it is called", async (t) => {
  class Options {
    get maxAttempts(): number {
      return 2;
    }
  }
  for (const kind of ["context", "outbox context"] as const) {
    const createContext = (
      federation: FederationImpl<void>,
      contextOptions: Awaited<ReturnType<typeof setup>>["contextOptions"],
    ): Context<void> =>
      kind === "context"
        ? federation.createContext(new URL("https://example.com/"))
        : new OutboxContextImpl(
            "alice",
            {},
            undefined,
            "https://www.w3.org/ns/activitystreams#Create",
            contextOptions,
          );

    await t.step(`${kind}: an option given through a getter`, async () => {
      const { federation, queued, contextOptions } = await setup();
      await createContext(federation, contextOptions).sendActivity(
        keys,
        recipient,
        activity,
        new Options() as SendActivityOptionsForCollection,
      );
      strictEqual(queued.length, 1);
      deepStrictEqual((queued[0].message as OutboxMessage).attemptBudget, {
        maxAttempts: 2,
        consumedRounds: 0,
      });
    });

    await t.step(`${kind}: an option given through a proxy`, async () => {
      const { federation, queued, contextOptions } = await setup();
      // A proxy that answers reads only, and lists no properties:
      const options = new Proxy(
        {},
        { get: (_target, key) => (key === "maxAttempts" ? 2 : undefined) },
      );
      await createContext(federation, contextOptions).sendActivity(
        keys,
        recipient,
        activity,
        options as SendActivityOptionsForCollection,
      );
      deepStrictEqual((queued[0].message as OutboxMessage).attemptBudget, {
        maxAttempts: 2,
        consumedRounds: 0,
      });
    });

    await t.step(`${kind}: an unrelated property`, async () => {
      const { federation, queued, contextOptions } = await setup();
      const options = {
        maxAttempts: 2,
        get unrelated(): never {
          throw new Error("Not an option of sendActivity().");
        },
      };
      await createContext(federation, contextOptions).sendActivity(
        keys,
        recipient,
        activity,
        options as SendActivityOptionsForCollection,
      );
      deepStrictEqual((queued[0].message as OutboxMessage).attemptBudget, {
        maxAttempts: 2,
        consumedRounds: 0,
      });
    });

    await t.step(`${kind}: an option that cannot be read`, async () => {
      const { federation, queued, broadcasts, contextOptions } = await setup();
      const failure = new Error("The option cannot be read.");
      const options = {
        get immediate(): never {
          throw failure;
        },
      };
      // Rejects instead of throwing, and the observers see the failure:
      const sending = createContext(federation, contextOptions).sendActivity(
        keys,
        recipient,
        activity,
        options as SendActivityOptionsForCollection,
      );
      await rejects(sending, (error) => error === failure);
      strictEqual(queued.length, 0);
      assertValidationFailure(broadcasts, failure);
    });

    for (const dispatchId of ["dispatch", 1]) {
      await t.step(
        `${kind}: dispatchId ${dispatchId} before an unreadable option`,
        async () => {
          const { federation, broadcasts, contextOptions } = await setup();
          const failure = new Error("The option cannot be read.");
          const options = {
            dispatchId,
            get maxAttempts(): never {
              throw failure;
            },
          };
          const sending = createContext(
            federation,
            contextOptions,
          ).sendActivity(
            keys,
            recipient,
            activity,
            options as unknown as SendActivityOptionsForCollection,
          );
          if (typeof dispatchId === "string") {
            await rejects(sending, (error) => error === failure);
            strictEqual(broadcasts.at(-1)?.provenance.dispatchId, dispatchId);
          } else {
            // The invalid dispatchId is still reported first:
            await rejects(
              sending,
              new TypeError("dispatchId must be a string."),
            );
          }
        },
      );
    }

    await t.step(`${kind}: an option read only once`, async () => {
      const { federation, queued, contextOptions } = await setup();
      let reads = 0;
      const options = {
        get maxAttempts(): number | undefined {
          return ++reads === 1 ? 2 : undefined;
        },
      };
      await createContext(federation, contextOptions).sendActivity(
        keys,
        recipient,
        activity,
        options as SendActivityOptionsForCollection,
      );
      strictEqual(reads, 1);
      deepStrictEqual((queued[0].message as OutboxMessage).attemptBudget, {
        maxAttempts: 2,
        consumedRounds: 0,
      });
    });

    await t.step(`${kind}: options changed right after the call`, async () => {
      // The observers, which setup() registers, defer the validation:
      const { federation, queued, contextOptions } = await setup();
      const options: { maxAttempts?: number } = { maxAttempts: 2 };
      const sending = createContext(federation, contextOptions).sendActivity(
        keys,
        recipient,
        activity,
        options as SendActivityOptionsForCollection,
      );
      delete options.maxAttempts;
      await sending;
      strictEqual(queued.length, 1);
      deepStrictEqual((queued[0].message as OutboxMessage).attemptBudget, {
        maxAttempts: 2,
        consumedRounds: 0,
      });
    });
  }
});

test("forwardActivity() rejects maxAttempts", async (t) => {
  // Unsigned, so that skipIfUnsigned would skip it:
  const raw = {
    "@context": "https://www.w3.org/ns/activitystreams",
    type: "Create",
    id: "https://example.com/activities/1",
    actor: "https://example.com/users/alice",
  };
  for (const kind of ["inbox context", "outbox context"] as const) {
    for (const maxAttempts of [1, null]) {
      await t.step(`${kind}: ${maxAttempts}`, async () => {
        const { queued, broadcasts, contextOptions } = await setup();
        const ctx: InboxContext<void> | OutboxContext<void> =
          kind === "inbox context"
            ? new InboxContextImpl(
                null,
                raw,
                raw.id,
                "https://www.w3.org/ns/activitystreams#Create",
                contextOptions,
              )
            : new OutboxContextImpl(
                "alice",
                raw,
                raw.id,
                "https://www.w3.org/ns/activitystreams#Create",
                contextOptions,
              );
        let thrown: unknown;
        await rejects(
          () =>
            ctx.forwardActivity(keys, recipient, {
              skipIfUnsigned: true,
              maxAttempts,
            } as unknown as { skipIfUnsigned: boolean }),
          (error) => {
            thrown = error;
            return (
              error instanceof TypeError &&
              error.message ===
                "maxAttempts is not supported by forwardActivity()."
            );
          },
        );
        strictEqual(queued.length, 0);
        const event = broadcasts.at(-1);
        strictEqual(event?.operation, "forward");
        assertValidationFailure(broadcasts, thrown);
      });
    }
  }

  for (const kind of ["inbox context", "outbox context"] as const) {
    await t.step(`${kind}: an unreadable maxAttempts`, async () => {
      const { broadcasts, contextOptions } = await setup();
      const ctx: InboxContext<void> | OutboxContext<void> =
        kind === "inbox context"
          ? new InboxContextImpl(
              null,
              raw,
              raw.id,
              "https://www.w3.org/ns/activitystreams#Create",
              contextOptions,
            )
          : new OutboxContextImpl(
              "alice",
              raw,
              raw.id,
              "https://www.w3.org/ns/activitystreams#Create",
              contextOptions,
            );
      const failure = new Error("The option cannot be read.");
      const forwarding = ctx.forwardActivity(keys, recipient, {
        skipIfUnsigned: true,
        get maxAttempts(): never {
          throw failure;
        },
      } as unknown as { skipIfUnsigned: boolean });
      await rejects(forwarding, (error) => error === failure);
      assertValidationFailure(broadcasts, failure);
    });

    await t.step(`${kind}: options changed right after the call`, async () => {
      // The observers, which setup() registers, defer the validation:
      const { contextOptions } = await setup();
      const ctx: InboxContext<void> | OutboxContext<void> =
        kind === "inbox context"
          ? new InboxContextImpl(
              null,
              raw,
              raw.id,
              "https://www.w3.org/ns/activitystreams#Create",
              contextOptions,
            )
          : new OutboxContextImpl(
              "alice",
              raw,
              raw.id,
              "https://www.w3.org/ns/activitystreams#Create",
              contextOptions,
            );
      const options: { skipIfUnsigned: boolean; maxAttempts?: number } = {
        skipIfUnsigned: true,
        maxAttempts: 1,
      };
      const forwarding = ctx.forwardActivity(keys, recipient, options);
      delete options.maxAttempts;
      await rejects(
        forwarding,
        new TypeError("maxAttempts is not supported by forwardActivity()."),
      );
    });
  }
});

test("public sends use at most maxAttempts delivery rounds", async (t) => {
  await t.step("one round to an inbox", async () => {
    const requests = mockInboxes(503, [INBOX]);
    const { federation, queued, reports } = await setup();
    const ctx = federation.createContext(new URL("https://example.com/"));
    await ctx.sendActivity(keys, recipient, activity, { maxAttempts: 1 });
    // The direct path writes the budget into the first message:
    deepStrictEqual((queued[0].message as OutboxMessage).attemptBudget, {
      maxAttempts: 1,
      consumedRounds: 0,
    });
    const processed = await drain(federation, queued);
    strictEqual(countRounds(processed), 1);
    ok(requests.length > 0);
    deepStrictEqual(reports.at(-1)!.actions, [
      {
        type: "abandoned",
        reason: "attempt-limit-reached",
        inboxUrls: [INBOX],
      },
    ]);
  });

  await t.step("three rounds to followers through the fanout", async () => {
    const requests = mockInboxes(503, [INBOX]);
    const { federation, queued, reports } = await setup();
    const ctx = federation.createContext(new URL("https://example.com/"));
    await ctx.sendActivity({ identifier: "alice" }, "followers", activity, {
      maxAttempts: 3,
      fanout: "force",
    });
    // The fanout message carries the limit, and its child starts unused:
    strictEqual(queued.length, 1);
    const fanout = queued[0].message as FanoutMessage;
    strictEqual(fanout.type, "fanout");
    strictEqual(fanout.maxAttempts, 3);
    const processed = await drain(federation, queued);
    deepStrictEqual(
      processed
        .filter((m): m is OutboxMessage => m.type === "outbox")
        .map((m) => m.attemptBudget),
      [0, 1, 2].map((consumedRounds) => ({ maxAttempts: 3, consumedRounds })),
    );
    strictEqual(countRounds(processed), 3);
    ok(requests.length >= 3);
    deepStrictEqual(reports.at(-1)!.actions, [
      {
        type: "abandoned",
        reason: "attempt-limit-reached",
        inboxUrls: [INBOX],
      },
    ]);
  });

  await t.step("one round to a portable inbox", async () => {
    const inboxes = GATEWAYS.map(gatewayInbox);
    const requests = mockInboxes(503, inboxes);
    const { federation, queued, reports } = await setup();
    const ctx = federation.createContext(new URL("https://example.com/"));
    await ctx.sendActivity(keys, portableRecipient, activity, {
      maxAttempts: 1,
    });
    const processed = await drain(federation, queued);
    strictEqual(countRounds(processed), 1);
    // Both gateways are tried within the one round:
    deepStrictEqual([...new Set(requests)], inboxes);
    deepStrictEqual(reports.at(-1)!.actions, [
      {
        type: "abandoned",
        reason: "attempt-limit-reached",
        inboxUrls: inboxes,
      },
    ]);
  });
  fetchMock.hardReset();
});
