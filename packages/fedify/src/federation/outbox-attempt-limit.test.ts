// Enforcement of the per-send attempt limit by the outbox and fanout workers.
// These tests drive the workers with queued messages directly, or with the
// internal sendActivity() options, as the public option arrives separately.
import {
  createTestMeterProvider,
  createTestTracerProvider,
  test,
} from "@fedify/fixture";
import { Create, Note } from "@fedify/vocab";
import {
  type Counter,
  type Gauge,
  type Histogram,
  type Meter,
  type MeterProvider,
  type ObservableGauge,
  SpanStatusCode,
  type TracerProvider,
} from "@opentelemetry/api";
import fetchMock from "fetch-mock";
import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert/strict";
import { exportJwk } from "../sig/key.ts";
import { rsaPrivateKey2 } from "../testing/keys.ts";
import {
  CircuitBreaker,
  type CircuitBreakerOptions,
} from "./circuit-breaker.ts";
import { markCircuitBreakerLegacySweepDone } from "./circuit-breaker-test-utils.ts";
import { MemoryKvStore } from "./kv.ts";
import type { KvKey, KvStoreSetOptions } from "./kv.ts";
import { FederationImpl } from "./middleware.ts";
import {
  type MessageQueue,
  type MessageQueueEnqueueOptions,
  ParallelMessageQueue,
} from "./mq.ts";
import type {
  OutboundAttemptReport,
  OutboundWorkerAction,
  OutboundWorkerReport,
} from "./outbound-report.ts";
import type { FanoutMessage, Message, OutboxMessage } from "./queue.ts";

const INBOX = "https://remote.example/inbox";
const OTHER_INBOX = "https://other.example/inbox";
const GATEWAYS = [
  "https://gw1.example/inbox",
  "https://gw2.example/inbox",
] as const;
const POLICY_DELAY = Temporal.Duration.from({ seconds: 7 });

interface Queued {
  readonly message: Message;
  readonly options: MessageQueueEnqueueOptions | undefined;
}

interface QueueOptions {
  readonly nativeRetrial?: boolean;
  /** Makes every enqueue fail with this error. */
  readonly rejectWith?: Error;
  /** Makes enqueues with a delay fail, as a backend with a delay limit can. */
  readonly rejectDelays?: boolean;
  /** Called after every accepted enqueue. */
  readonly onEnqueued?: () => void;
}

function createQueue(options: QueueOptions = {}): {
  queue: MessageQueue;
  queued: Queued[];
} {
  const queued: Queued[] = [];
  const queue: MessageQueue = {
    ...(options.nativeRetrial == null
      ? {}
      : { nativeRetrial: options.nativeRetrial }),
    enqueue(message, enqueueOptions) {
      if (options.rejectWith != null) {
        return Promise.reject(options.rejectWith);
      }
      if (options.rejectDelays && enqueueOptions?.delay != null) {
        return Promise.reject(new RangeError("The delay is too long."));
      }
      // Round-trips through JSON, as persistent queues do:
      queued.push({
        message: JSON.parse(JSON.stringify(message)),
        options: enqueueOptions,
      });
      options.onEnqueued?.();
      return Promise.resolve();
    },
    listen: () => Promise.resolve(),
  };
  return { queue, queued };
}

function createMessage(overrides: Partial<OutboxMessage> = {}): OutboxMessage {
  return {
    type: "outbox",
    id: crypto.randomUUID(),
    baseUrl: "https://example.com",
    keys: [],
    activity: {
      "@context": "https://www.w3.org/ns/activitystreams",
      type: "Create",
      id: "https://example.com/activities/1",
      actor: "https://example.com/users/alice",
      object: { type: "Note", content: "test" },
    },
    activityId: "https://example.com/activities/1",
    activityType: "https://www.w3.org/ns/activitystreams#Create",
    inbox: INBOX,
    sharedInbox: false,
    actorIds: ["https://example.com/users/alice"],
    started: new Date().toISOString(),
    attempt: 0,
    headers: {},
    orderingKey: "ordering-key",
    traceContext: {},
    ...overrides,
  };
}

function limited(
  maxAttempts: number,
  overrides: Partial<OutboxMessage> = {},
): OutboxMessage {
  return createMessage({
    attemptBudget: { maxAttempts, consumedRounds: 0 },
    ...overrides,
  });
}

function gatewayFields(): Partial<OutboxMessage> {
  return {
    inbox: GATEWAYS[0],
    portableInbox: "ap+ef61://did:key:z6Mk/actor/inbox",
    gatewayInboxes: [...GATEWAYS],
  };
}

interface SetupOptions extends QueueOptions {
  readonly circuitBreaker?: false | CircuitBreakerOptions;
  readonly retryPolicy?: () => Temporal.Duration | null;
  readonly kv?: MemoryKvStore;
  readonly parallel?: boolean;
  readonly observe?: boolean;
  readonly meterProvider?: MeterProvider;
  readonly tracerProvider?: TracerProvider;
  readonly noOutboxQueue?: boolean;
  /** The clock of the circuit breaker, if it is enabled. */
  readonly now?: () => Temporal.Instant;
}

async function setup(options: SetupOptions = {}) {
  const { queue, queued } = createQueue(options);
  const outboxQueue = options.parallel
    ? new ParallelMessageQueue(queue, 2)
    : queue;
  const kv = options.kv ?? new MemoryKvStore();
  await markCircuitBreakerLegacySweepDone(kv);
  const reports: OutboundWorkerReport[] = [];
  const attempts: OutboundAttemptReport[] = [];
  const errors: Error[] = [];
  const permanentFailures: unknown[] = [];
  const federation = new FederationImpl<void>({
    kv,
    queue: options.noOutboxQueue
      ? { fanout: queue }
      : { outbox: outboxQueue, fanout: queue },
    manuallyStartQueue: true,
    allowPrivateAddress: true,
    circuitBreaker: options.circuitBreaker ?? false,
    outboxRetryPolicy: options.retryPolicy ?? (() => POLICY_DELAY),
    onOutboxError(error) {
      errors.push(error);
    },
    ...(options.meterProvider == null
      ? {}
      : { meterProvider: options.meterProvider }),
    ...(options.tracerProvider == null
      ? {}
      : { tracerProvider: options.tracerProvider }),
  });
  if (options.now != null && options.circuitBreaker) {
    federation.circuitBreaker = new CircuitBreaker({
      kv,
      prefix: ["_fedify", "circuit"],
      options: options.circuitBreaker,
      now: options.now,
    });
  }
  federation.setOutboxPermanentFailureHandler((_ctx, values) => {
    permanentFailures.push(values);
  });
  if (options.observe ?? true) {
    federation.setOutboundObservers({
      onWorker(_ctx, report) {
        reports.push(report);
      },
      onAttempt(_ctx, report) {
        attempts.push(report);
      },
    });
  }
  return { federation, queued, reports, attempts, errors, permanentFailures };
}

type Federation = Awaited<ReturnType<typeof setup>>["federation"];

/** Counts the requests to each inbox, answering with the given statuses. */
function mockInboxes(
  responses: Record<string, number | { status: number; headers?: object }>,
): string[] {
  fetchMock.hardReset();
  fetchMock.spyGlobal();
  const requests: string[] = [];
  for (const [inbox, response] of Object.entries(responses)) {
    fetchMock.post(inbox, () => {
      requests.push(inbox);
      return response;
    });
  }
  return requests;
}

/**
 * Processes the message and then every continuation it causes, as a queue
 * would, ignoring delays.
 */
async function drain(
  federation: Federation,
  queued: Queued[],
  first: Message,
  limit = 20,
  enqueued: (MessageQueueEnqueueOptions | undefined)[] = [],
): Promise<Message[]> {
  const processed: Message[] = [first];
  await federation.processQueuedTask(undefined, first);
  for (let i = 0; i < limit && queued.length > 0; i++) {
    const { message, options } = queued.shift()!;
    enqueued.push(options);
    processed.push(message);
    await federation.processQueuedTask(undefined, message);
  }
  return processed;
}

function describeAction(action: OutboundWorkerAction): string {
  return `${action.type}:${"action" in action ? action.action : action.reason}`;
}

function lastActions(reports: readonly OutboundWorkerReport[]): string[] {
  return (reports.at(-1)?.actions ?? []).map(describeAction);
}

function outboxActivityResults(
  recorder: ReturnType<typeof createTestMeterProvider>[1],
): unknown[] {
  return recorder
    .getMeasurements("activitypub.outbox.activity")
    .map((m) => m.attributes["activitypub.processing.result"]);
}

test("limited sends use at most maxAttempts delivery rounds", async (t) => {
  for (const variant of [
    { name: "non-native", nativeRetrial: false, parallel: false },
    { name: "native", nativeRetrial: true, parallel: false },
    { name: "parallel native", nativeRetrial: true, parallel: true },
  ]) {
    for (const maxAttempts of [1, 2, 3]) {
      await t.step(`${variant.name}, maxAttempts ${maxAttempts}`, async () => {
        const requests = mockInboxes({ [INBOX]: 503 });
        const { federation, queued, reports, errors, permanentFailures } =
          await setup(variant);
        const processed = await drain(federation, queued, limited(maxAttempts));
        strictEqual(requests.length, maxAttempts);
        strictEqual(processed.length, maxAttempts);
        deepStrictEqual(
          processed.map((m) => (m as OutboxMessage).attemptBudget),
          Array.from({ length: maxAttempts }, (_, i) => ({
            maxAttempts,
            consumedRounds: i,
          })),
        );
        deepStrictEqual(
          processed.map((m) => (m as OutboxMessage).attempt),
          Array.from({ length: maxAttempts }, (_, i) => i),
        );
        strictEqual(errors.length, maxAttempts);
        strictEqual(permanentFailures.length, 0);
        strictEqual(reports.length, maxAttempts);
        for (const report of reports) {
          strictEqual(report.result.type, "completed");
        }
        deepStrictEqual(lastActions(reports), [
          "abandoned:attempt-limit-reached",
        ]);
        deepStrictEqual(reports.at(-1)!.actions![0], {
          type: "abandoned",
          reason: "attempt-limit-reached",
          inboxUrls: [INBOX],
        });
      });
    }
  }
  fetchMock.hardReset();
});

test("limited gateway sends use at most maxAttempts delivery rounds", async (t) => {
  for (const nativeRetrial of [false, true]) {
    for (const maxAttempts of [1, 2, 3]) {
      await t.step(
        `${nativeRetrial ? "native" : "non-native"}, maxAttempts ${maxAttempts}`,
        async () => {
          const requests = mockInboxes({
            [GATEWAYS[0]]: 500,
            [GATEWAYS[1]]: 502,
          });
          const { federation, queued, reports, errors } = await setup({
            nativeRetrial,
          });
          const enqueued: (MessageQueueEnqueueOptions | undefined)[] = [];
          const processed = await drain(
            federation,
            queued,
            limited(maxAttempts, gatewayFields()),
            20,
            enqueued,
          );
          // Each continuation keeps the delay and the ordering key:
          strictEqual(enqueued.length, maxAttempts - 1);
          for (const options of enqueued) {
            strictEqual(
              Temporal.Duration.compare(options!.delay!, POLICY_DELAY),
              0,
            );
            strictEqual(options?.orderingKey, "ordering-key");
          }
          // Each round tries every gateway once:
          strictEqual(requests.length, maxAttempts * 2);
          strictEqual(processed.length, maxAttempts);
          deepStrictEqual(
            processed.map((m) => (m as OutboxMessage).attemptBudget),
            Array.from({ length: maxAttempts }, (_, i) => ({
              maxAttempts,
              consumedRounds: i,
            })),
          );
          strictEqual(errors.length, maxAttempts * 2);
          deepStrictEqual(reports.at(-1)!.actions, [
            {
              type: "abandoned",
              reason: "attempt-limit-reached",
              inboxUrls: [...GATEWAYS],
            },
          ]);
        },
      );
    }
  }
  fetchMock.hardReset();
});

test("limited sends count rounds rather than HTTP exchanges", async (t) => {
  await t.step("signature negotiation", async () => {
    // A 401 makes the sender knock again with another signature spec within
    // the same round:
    const requests = mockInboxes({ [INBOX]: 401 });
    const { federation, queued } = await setup();
    const keyId = "https://example.com/users/alice#main-key";
    const processed = await drain(
      federation,
      queued,
      limited(2, {
        keys: [{ keyId, privateKey: await exportJwk(rsaPrivateKey2) }],
      }),
    );
    strictEqual(processed.length, 2);
    ok(requests.length > processed.length);
  });

  await t.step("independent budgets per destination", async () => {
    mockInboxes({ [INBOX]: 503, [OTHER_INBOX]: 503 });
    const { federation, queued } = await setup();
    await federation.processQueuedTask(undefined, limited(2));
    await federation.processQueuedTask(
      undefined,
      limited(2, { inbox: OTHER_INBOX }),
    );
    deepStrictEqual(
      queued.map((q) => [
        (q.message as OutboxMessage).inbox,
        (q.message as OutboxMessage).attemptBudget,
      ]),
      [
        [INBOX, { maxAttempts: 2, consumedRounds: 1 }],
        [OTHER_INBOX, { maxAttempts: 2, consumedRounds: 1 }],
      ],
    );
  });
  fetchMock.hardReset();
});

test("limited sends keep the order of retry decisions", async (t) => {
  await t.step("Retry-After leaving rounds", async () => {
    mockInboxes({
      [INBOX]: { status: 503, headers: { "Retry-After": "60" } },
    });
    const { federation, queued, reports } = await setup();
    await federation.processQueuedTask(undefined, limited(2));
    strictEqual(queued.length, 1);
    deepStrictEqual((queued[0].message as OutboxMessage).attemptBudget, {
      maxAttempts: 2,
      consumedRounds: 1,
    });
    strictEqual(
      Temporal.Duration.compare(
        queued[0].options!.delay!,
        Temporal.Duration.from({ seconds: 60 }),
      ),
      0,
    );
    strictEqual(queued[0].options?.orderingKey, "ordering-key");
    deepStrictEqual(lastActions(reports), ["scheduled:retry"]);
  });

  await t.step("Retry-After on the last round", async () => {
    mockInboxes({
      [INBOX]: { status: 503, headers: { "Retry-After": "60" } },
    });
    const { federation, queued, reports } = await setup();
    await federation.processQueuedTask(undefined, limited(1));
    strictEqual(queued.length, 0);
    deepStrictEqual(lastActions(reports), ["abandoned:attempt-limit-reached"]);
  });

  await t.step("the policy declining first", async () => {
    mockInboxes({ [INBOX]: 503 });
    const { federation, queued, reports } = await setup({
      retryPolicy: () => null,
    });
    await federation.processQueuedTask(undefined, limited(3));
    strictEqual(queued.length, 0);
    deepStrictEqual(lastActions(reports), ["abandoned:retry-policy-declined"]);
  });

  await t.step("a permanent failure on the last round", async () => {
    mockInboxes({ [INBOX]: 410 });
    const { federation, queued, reports, permanentFailures } = await setup();
    await federation.processQueuedTask(undefined, limited(1));
    strictEqual(queued.length, 0);
    strictEqual(permanentFailures.length, 1);
    deepStrictEqual(lastActions(reports), ["abandoned:permanent-failure"]);
  });

  await t.step("a post-failure hold uses a round", async () => {
    mockInboxes({ [INBOX]: 503 });
    const { federation, queued, reports } = await setup({
      circuitBreaker: { failureThreshold: 1 },
    });
    const message = limited(3, { attempt: 4 });
    await federation.processQueuedTask(undefined, message);
    strictEqual(queued.length, 1);
    const held = queued[0].message as OutboxMessage;
    strictEqual(held.circuitHeld, true);
    strictEqual(held.attempt, 4);
    deepStrictEqual(held.attemptBudget, { maxAttempts: 3, consumedRounds: 1 });
    strictEqual(queued[0].options?.orderingKey, "ordering-key");
    deepStrictEqual(lastActions(reports), ["scheduled:defer"]);
  });

  await t.step("a post-failure hold on the last round", async () => {
    mockInboxes({ [INBOX]: 503 });
    const { federation, queued, reports } = await setup({
      circuitBreaker: { failureThreshold: 1 },
    });
    await federation.processQueuedTask(undefined, limited(1));
    strictEqual(queued.length, 0);
    deepStrictEqual(lastActions(reports), ["abandoned:attempt-limit-reached"]);
  });

  await t.step("pre-send holds use no round", async () => {
    const requests = mockInboxes({ [INBOX]: 503 });
    const { federation, queued } = await setup({
      circuitBreaker: { failureThreshold: 1 },
    });
    await federation.processQueuedTask(undefined, limited(2));
    let held = queued.shift()!.message as OutboxMessage;
    strictEqual(requests.length, 1);
    for (let i = 0; i < 3; i++) {
      await federation.processQueuedTask(undefined, held);
      held = queued.shift()!.message as OutboxMessage;
      deepStrictEqual(held.attemptBudget, {
        maxAttempts: 2,
        consumedRounds: 1,
      });
    }
    strictEqual(requests.length, 1);
  });

  await t.step("a post-failure gateway hold uses a round", async () => {
    mockInboxes({ [GATEWAYS[0]]: 503, [GATEWAYS[1]]: 503 });
    const { federation, queued } = await setup({
      circuitBreaker: { failureThreshold: 1 },
    });
    await federation.processQueuedTask(
      undefined,
      limited(3, { ...gatewayFields(), attempt: 2 }),
    );
    strictEqual(queued.length, 1);
    const held = queued[0].message as OutboxMessage;
    ok(
      Temporal.Duration.compare(queued[0].options!.delay!, { seconds: 0 }) > 0,
    );
    strictEqual(queued[0].options?.orderingKey, "ordering-key");
    strictEqual(held.circuitHeld, true);
    strictEqual(held.attempt, 2);
    deepStrictEqual(held.attemptBudget, { maxAttempts: 3, consumedRounds: 1 });
  });
  fetchMock.hardReset();
});

test("limited sends consume rounds only once they prepare a send", async (t) => {
  await t.step("an invalid inbox URL uses the round", async () => {
    const requests = mockInboxes({});
    const { federation, queued, reports } = await setup();
    await federation.processQueuedTask(
      undefined,
      limited(1, { inbox: "not a url" }),
    );
    strictEqual(requests.length, 0);
    strictEqual(queued.length, 0);
    strictEqual(reports.at(-1)!.result.type, "completed");
    deepStrictEqual(lastActions(reports), ["abandoned:attempt-limit-reached"]);
  });

  await t.step("an invalid header uses the round", async () => {
    const requests = mockInboxes({ [INBOX]: 202 });
    const { federation, queued } = await setup();
    await federation.processQueuedTask(
      undefined,
      limited(2, { headers: { "Invalid Header": "value" } }),
    );
    strictEqual(requests.length, 0);
    deepStrictEqual((queued[0].message as OutboxMessage).attemptBudget, {
      maxAttempts: 2,
      consumedRounds: 1,
    });
  });

  await t.step("a failing pre-send hold uses no round", async () => {
    const outage: { error?: Error } = {};
    let declineRetries = false;
    const requests = mockInboxes({ [INBOX]: 503 });
    const { federation, queued, reports } = await setup({
      nativeRetrial: true,
      circuitBreaker: { failureThreshold: 1 },
      retryPolicy: () => (declineRetries ? null : POLICY_DELAY),
      get rejectWith() {
        return outage.error;
      },
    });
    // Opens the circuit, and holds the message after a used round:
    await federation.processQueuedTask(undefined, limited(2));
    const held = queued.shift()!.message as OutboxMessage;
    deepStrictEqual(held.attemptBudget, { maxAttempts: 2, consumedRounds: 1 });
    // The hold before sending fails, and as the policy declines holding it
    // again, the failure is left to the native queue as before, since the
    // round sent nothing:
    const failure = new Error("The queue is down.");
    outage.error = failure;
    declineRetries = true;
    await rejects(
      () => federation.processQueuedTask(undefined, held),
      (error) => error === failure,
    );
    strictEqual(requests.length, 1);
    strictEqual(queued.length, 0);
    deepStrictEqual(lastActions(reports), ["action-failed:defer"]);
  });

  await t.step("a failing pre-send drop uses no round", async () => {
    const requests = mockInboxes({ [INBOX]: 202 });
    const { federation, queued, reports } = await setup({
      nativeRetrial: true,
      circuitBreaker: { failureThreshold: 1 },
    });
    // The held message has expired, and its drop cannot parse the activity,
    // which is left to the queue as before, since the round sent nothing:
    await rejects(() =>
      federation.processQueuedTask(
        undefined,
        limited(2, {
          activity: { "@context": 123, type: [] },
          circuitHeld: true,
          circuitHeldSince: "2000-01-01T00:00:00Z",
          attemptBudget: { maxAttempts: 2, consumedRounds: 1 },
        }),
      ),
    );
    deepStrictEqual(requests, []);
    strictEqual(queued.length, 0);
    deepStrictEqual(lastActions(reports), [
      "abandoned:held-ttl-expired",
      "action-failed:drop",
    ]);
  });

  await t.step("a key import failure uses no round", async () => {
    const requests = mockInboxes({ [INBOX]: 202 });
    const { federation, queued } = await setup({ nativeRetrial: true });
    await rejects(() =>
      federation.processQueuedTask(
        undefined,
        limited(1, {
          keys: [
            {
              keyId: "https://example.com/users/alice#main-key",
              privateKey: { kty: "invalid" },
            },
          ],
        }),
      ),
    );
    strictEqual(requests.length, 0);
    strictEqual(queued.length, 0);
  });
  fetchMock.hardReset();
});

test("limited sends without a usable budget are not sent", async (t) => {
  // Keys that cannot be imported show that nothing was prepared either:
  const keys = [
    {
      keyId: "https://example.com/users/alice#main-key",
      privateKey: { kty: "invalid" },
    },
  ];
  for (const { name, budget, reason } of [
    {
      name: "exhausted",
      budget: { maxAttempts: 2, consumedRounds: 2 },
      reason: "attempt-limit-reached",
    },
    {
      name: "malformed",
      budget: { maxAttempts: 2, consumedRounds: 3 },
      reason: "invalid-attempt-limit",
    },
    {
      name: "null",
      budget: null,
      reason: "invalid-attempt-limit",
    },
  ]) {
    for (const gateway of [false, true]) {
      for (const observe of [true, false]) {
        await t.step(
          `${name}${gateway ? " gateway" : ""}${observe ? "" : " unobserved"}`,
          async () => {
            const requests = mockInboxes({
              [INBOX]: 202,
              [GATEWAYS[0]]: 202,
              [GATEWAYS[1]]: 202,
            });
            const [meterProvider, recorder] = createTestMeterProvider();
            const { federation, queued, reports } = await setup({
              observe,
              meterProvider,
              nativeRetrial: true,
            });
            await federation.processQueuedTask(
              undefined,
              createMessage({
                keys,
                attemptBudget: budget as OutboxMessage["attemptBudget"],
                ...(gateway ? gatewayFields() : {}),
              }),
            );
            strictEqual(requests.length, 0);
            strictEqual(queued.length, 0);
            deepStrictEqual(outboxActivityResults(recorder), ["abandoned"]);
            if (observe) {
              deepStrictEqual(reports.at(-1)!.actions, [
                {
                  type: "abandoned",
                  reason,
                  inboxUrls: gateway ? [...GATEWAYS] : [INBOX],
                },
              ]);
              strictEqual(reports.at(-1)!.result.type, "completed");
            }
          },
        );
      }
    }
  }
  fetchMock.hardReset();
});

test("limited sends contain failures after a used round", async (t) => {
  for (const observe of [true, false]) {
    const suffix = observe ? "" : " (unobserved)";

    await t.step(`a rejected enqueue${suffix}`, async () => {
      mockInboxes({ [INBOX]: 503 });
      const [meterProvider, recorder] = createTestMeterProvider();
      const { federation, reports } = await setup({
        observe,
        meterProvider,
        nativeRetrial: true,
        rejectWith: new Error("The queue is down."),
      });
      await federation.processQueuedTask(undefined, limited(3));
      // Whether the backend accepted it is unknown, so it is not abandoned:
      deepStrictEqual(outboxActivityResults(recorder), []);
      if (observe) {
        strictEqual(reports.at(-1)!.result.type, "completed");
        const actions = reports.at(-1)!.actions!;
        strictEqual(actions.length, 1);
        ok(actions[0].type === "action-failed" && "acceptance" in actions[0]);
        strictEqual(actions[0].action, "retry");
        strictEqual(actions[0].acceptance, "unknown");
      }
    });

    await t.step(`a throwing retry policy${suffix}`, async () => {
      mockInboxes({ [INBOX]: 503 });
      const [meterProvider, recorder] = createTestMeterProvider();
      const failure = new Error("The policy failed.");
      const { federation, queued, reports } = await setup({
        observe,
        meterProvider,
        nativeRetrial: true,
        retryPolicy: () => {
          throw failure;
        },
      });
      await federation.processQueuedTask(undefined, limited(3));
      strictEqual(queued.length, 0);
      deepStrictEqual(outboxActivityResults(recorder), ["abandoned"]);
      if (observe) {
        strictEqual(reports.at(-1)!.result.type, "completed");
        deepStrictEqual(reports.at(-1)!.actions, [
          {
            type: "abandoned",
            reason: "continuation-failed",
            inboxUrls: [INBOX],
            error: failure,
          },
        ]);
      }
    });

    await t.step(`an unparsable activity${suffix}`, async () => {
      mockInboxes({ [INBOX]: 503 });
      const [meterProvider, recorder] = createTestMeterProvider();
      const [tracerProvider, exporter] = createTestTracerProvider();
      const { federation, queued, reports } = await setup({
        observe,
        meterProvider,
        tracerProvider,
        nativeRetrial: true,
      });
      await federation.processQueuedTask(
        undefined,
        limited(3, { activity: { "@context": 123, type: [] } }),
      );
      strictEqual(queued.length, 0);
      deepStrictEqual(outboxActivityResults(recorder), ["abandoned"]);
      assertOutboxSpanFailed(exporter);
      if (observe) {
        strictEqual(reports.at(-1)!.result.type, "completed");
        deepStrictEqual(lastActions(reports), [
          "abandoned:continuation-failed",
        ]);
      }
    });

    await t.step(`a delay the backend rejects${suffix}`, async () => {
      mockInboxes({ [INBOX]: 503 });
      const { federation, reports } = await setup({
        observe,
        rejectDelays: true,
      });
      await federation.processQueuedTask(undefined, limited(3));
      if (observe) {
        strictEqual(reports.at(-1)!.result.type, "completed");
        const action = reports.at(-1)!.actions![0];
        ok(action.type === "action-failed" && "acceptance" in action);
        strictEqual(action.acceptance, "unknown");
      }
    });
  }

  await t.step("an unlimited send still rethrows", async () => {
    mockInboxes({ [INBOX]: 503 });
    const { federation, reports } = await setup({
      retryPolicy: () => {
        throw new Error("The policy failed.");
      },
    });
    await rejects(() =>
      federation.processQueuedTask(undefined, createMessage()),
    );
    strictEqual(reports.at(-1)!.result.type, "failed");
  });
  fetchMock.hardReset();
});

/** A meter provider whose instruments throw once `fail` is set. */
class FailingMeterProvider implements MeterProvider {
  fail = false;
  readonly #meter: Meter;

  constructor() {
    const fail = () => {
      if (this.fail) throw new Error("The meter failed.");
    };
    const instrument: Counter & Histogram & Gauge & ObservableGauge = {
      add: fail,
      record: fail,
      addCallback() {},
      removeCallback() {},
    };
    this.#meter = {
      createCounter: () => instrument,
      createUpDownCounter: () => instrument,
      createHistogram: () => instrument,
      createGauge: () => instrument,
      createObservableGauge: () => instrument,
      createObservableCounter: () => instrument,
      createObservableUpDownCounter: () => instrument,
      addBatchObservableCallback() {},
      removeBatchObservableCallback() {},
    };
  }

  getMeter(): Meter {
    return this.#meter;
  }
}

test("limited sends report failures after an accepted enqueue only in logs", async () => {
  mockInboxes({ [INBOX]: 503 });
  const metrics = new FailingMeterProvider();
  const { federation, queued, reports } = await setup({
    nativeRetrial: true,
    meterProvider: metrics,
    onEnqueued() {
      metrics.fail = true;
    },
  });
  // The metrics after the accepted enqueue fail, and so does the telemetry
  // that ends the worker body, which the queue must not see either:
  await federation.processQueuedTask(undefined, limited(3));
  metrics.fail = false;
  strictEqual(queued.length, 1);
  const actions = reports.at(-1)!.actions!.map(describeAction);
  deepStrictEqual(actions, ["scheduled:retry"]);
  // The worker body itself failed in its telemetry:
  strictEqual(reports.at(-1)!.result.type, "failed");
  fetchMock.hardReset();
});

test("limited sends that reach the limit report it", async () => {
  mockInboxes({ [INBOX]: 503 });
  const { federation, queued, reports, errors, permanentFailures } =
    await setup({ circuitBreaker: { failureThreshold: 10 } });
  await federation.processQueuedTask(undefined, limited(1));
  strictEqual(queued.length, 0);
  strictEqual(errors.length, 1);
  strictEqual(permanentFailures.length, 0);
  const actions = lastActions(reports);
  deepStrictEqual(actions, ["abandoned:attempt-limit-reached"]);
  fetchMock.hardReset();
});

test("limited gateway sends contain failures after a used round", async (t) => {
  await t.step("an invalid later gateway", async () => {
    const requests = mockInboxes({ [GATEWAYS[0]]: 503 });
    const [meterProvider, recorder] = createTestMeterProvider();
    const { federation, queued, reports } = await setup({
      meterProvider,
      nativeRetrial: true,
    });
    const routes = [GATEWAYS[0], "not a url", GATEWAYS[1]];
    await federation.processQueuedTask(
      undefined,
      limited(3, {
        ...gatewayFields(),
        gatewayInboxes: routes,
      }),
    );
    deepStrictEqual(requests, [GATEWAYS[0]]);
    strictEqual(queued.length, 0);
    deepStrictEqual(outboxActivityResults(recorder), ["abandoned"]);
    const actions = reports.at(-1)!.actions!;
    strictEqual(actions.length, 1);
    ok(
      actions[0].type === "abandoned" &&
        actions[0].reason === "continuation-failed",
    );
    deepStrictEqual(actions[0].inboxUrls, routes);
    ok(actions[0].error instanceof TypeError);
    // The invalid gateway's validation failure is reported with it:
    deepStrictEqual(
      actions[0].preparationFailures?.map((d) => [d.inboxUrl, d.failure.phase]),
      [["not a url", "validation"]],
    );
    strictEqual(
      actions[0].preparationFailures?.[0].failure.error,
      actions[0].error,
    );
  });

  await t.step("an invalid first gateway", async () => {
    const requests = mockInboxes({ [GATEWAYS[1]]: 202 });
    const [tracerProvider, exporter] = createTestTracerProvider();
    const { federation, queued, reports } = await setup({
      nativeRetrial: true,
      tracerProvider,
    });
    const routes = ["not a url", GATEWAYS[1]];
    // The queue must not deliver it again:
    await federation.processQueuedTask(
      undefined,
      limited(3, {
        ...gatewayFields(),
        inbox: routes[0],
        gatewayInboxes: routes,
      }),
    );
    deepStrictEqual(requests, []);
    strictEqual(queued.length, 0);
    assertOutboxSpanFailed(exporter);
    const actions = reports.at(-1)!.actions!;
    strictEqual(reports.at(-1)!.result.type, "completed");
    strictEqual(actions.length, 1);
    ok(
      actions[0].type === "abandoned" &&
        actions[0].reason === "continuation-failed",
    );
    deepStrictEqual(actions[0].inboxUrls, routes);
    deepStrictEqual(
      actions[0].preparationFailures?.map((d) => [d.inboxUrl, d.failure.phase]),
      [["not a url", "validation"]],
    );
  });

  await t.step("a permanent gateway is not abandoned twice", async () => {
    mockInboxes({ [GATEWAYS[0]]: 410 });
    const { federation, reports } = await setup({ nativeRetrial: true });
    const routes = [GATEWAYS[0], "not a url", GATEWAYS[1]];
    await federation.processQueuedTask(
      undefined,
      limited(3, { ...gatewayFields(), gatewayInboxes: routes }),
    );
    const actions = reports.at(-1)!.actions!;
    deepStrictEqual(
      actions.map((a) => [describeAction(a), a.inboxUrls]),
      [
        ["abandoned:permanent-failure", [GATEWAYS[0]]],
        ["abandoned:continuation-failed", routes.slice(1)],
      ],
    );
  });

  await t.step("a failing permanent failure handler", async () => {
    mockInboxes({ [GATEWAYS[0]]: 410, [GATEWAYS[1]]: 404 });
    const { federation, reports } = await setup({ nativeRetrial: true });
    federation.setOutboxPermanentFailureHandler(() => {
      throw new Error("The handler failed.");
    });
    await federation.processQueuedTask(undefined, limited(1, gatewayFields()));
    strictEqual(reports.at(-1)!.result.type, "completed");
    // Both gateways ended permanently, and nothing else is reported:
    deepStrictEqual(
      lastActions(reports).filter((a) => a.startsWith("abandoned")),
      ["abandoned:permanent-failure", "abandoned:permanent-failure"],
    );
  });

  await t.step("a failing drop of a later held gateway", async () => {
    // The first gateway fails permanently, which asks the circuit breaker
    // nothing, and the held message expires before the second gateway is
    // tried, whose drop cannot parse the activity:
    const ttl = Temporal.Duration.from({ hours: 1 });
    const heldSince = Temporal.Now.instant();
    let now = heldSince;
    fetchMock.hardReset();
    fetchMock.spyGlobal();
    const requests: string[] = [];
    fetchMock.post(GATEWAYS[0], (call) => {
      requests.push(call.url);
      now = heldSince.add(ttl);
      return 410;
    });
    const [tracerProvider, exporter] = createTestTracerProvider();
    const { federation, queued, reports } = await setup({
      nativeRetrial: true,
      tracerProvider,
      circuitBreaker: { failureThreshold: 10, heldActivityTtl: ttl },
      now: () => now,
    });
    // The queue must not deliver it again:
    await federation.processQueuedTask(
      undefined,
      limited(3, {
        ...gatewayFields(),
        activity: { "@context": 123, type: [] },
        circuitHeld: true,
        circuitHeldSince: heldSince.toString(),
      }),
    );
    deepStrictEqual(requests, [GATEWAYS[0]]);
    strictEqual(queued.length, 0);
    strictEqual(reports.at(-1)!.result.type, "completed");
    deepStrictEqual(
      reports.at(-1)!.actions!.map((a) => [describeAction(a), a.inboxUrls]),
      [
        ["abandoned:permanent-failure", [GATEWAYS[0]]],
        ["abandoned:held-ttl-expired", [GATEWAYS[1]]],
        ["action-failed:drop", [GATEWAYS[1]]],
      ],
    );
    assertOutboxSpanFailed(exporter);
  });

  await t.step("a failing drop of permanent gateways", async () => {
    let failLoader = false;
    fetchMock.hardReset();
    fetchMock.spyGlobal();
    fetchMock.post(GATEWAYS[0], 410);
    fetchMock.post(GATEWAYS[1], () => {
      // The drop that follows cannot build its context:
      failLoader = true;
      return 404;
    });
    const { federation, queued, reports } = await setup({
      nativeRetrial: true,
    });
    const loaderFactory = federation.documentLoaderFactory;
    federation.documentLoaderFactory = (options) => {
      if (failLoader) throw new Error("The loader failed.");
      return loaderFactory(options);
    };
    federation.setOutboxPermanentFailureHandler(() => {});
    // The queue must not deliver it again:
    await federation.processQueuedTask(undefined, limited(3, gatewayFields()));
    strictEqual(queued.length, 0);
    strictEqual(reports.at(-1)!.result.type, "completed");
    deepStrictEqual(lastActions(reports), [
      "abandoned:permanent-failure",
      "abandoned:permanent-failure",
      "action-failed:drop",
    ]);
  });
  fetchMock.hardReset();
});

test("limited gateway rounds decide like unlimited ones", async (t) => {
  await t.step("a held unused round waits despite the policy", async () => {
    const requests = mockInboxes({});
    const { federation, queued, reports } = await setup({
      retryPolicy: () => null,
    });
    const later = Temporal.Now.instant().add({ minutes: 5 }).toString();
    const message = limited(1, {
      ...gatewayFields(),
      gatewayNotBefore: { [GATEWAYS[0]]: later, [GATEWAYS[1]]: later },
    });
    await federation.processQueuedTask(undefined, message);
    strictEqual(requests.length, 0);
    strictEqual(queued.length, 1);
    deepStrictEqual((queued[0].message as OutboxMessage).attemptBudget, {
      maxAttempts: 1,
      consumedRounds: 0,
    });
    deepStrictEqual(lastActions(reports), ["scheduled:defer"]);
  });

  await t.step(
    "every gateway failing permanently on the last round",
    async () => {
      mockInboxes({ [GATEWAYS[0]]: 410, [GATEWAYS[1]]: 404 });
      const { federation, queued, permanentFailures } = await setup();
      await federation.processQueuedTask(
        undefined,
        limited(1, gatewayFields()),
      );
      strictEqual(queued.length, 0);
      strictEqual(permanentFailures.length, 1);
    },
  );

  await t.step("a mixed round on the last round", async () => {
    mockInboxes({ [GATEWAYS[0]]: 410, [GATEWAYS[1]]: 503 });
    const { federation, queued, reports } = await setup();
    await federation.processQueuedTask(undefined, limited(1, gatewayFields()));
    strictEqual(queued.length, 0);
    deepStrictEqual(
      reports.at(-1)!.actions!.map((a) => [describeAction(a), a.inboxUrls]),
      [
        ["abandoned:permanent-failure", [GATEWAYS[0]]],
        ["abandoned:attempt-limit-reached", [GATEWAYS[1]]],
      ],
    );
  });

  await t.step(
    "one surviving gateway continues as an ordinary inbox",
    async () => {
      const requests = mockInboxes({ [GATEWAYS[0]]: 410, [GATEWAYS[1]]: 503 });
      const { federation, queued, reports } = await setup();
      const processed = await drain(
        federation,
        queued,
        limited(2, gatewayFields()),
      );
      deepStrictEqual(requests, [...GATEWAYS, GATEWAYS[1]]);
      strictEqual(processed.length, 2);
      const second = processed[1] as OutboxMessage;
      deepStrictEqual(second.gatewayInboxes, [GATEWAYS[1]]);
      deepStrictEqual(second.attemptBudget, {
        maxAttempts: 2,
        consumedRounds: 1,
      });
      deepStrictEqual(lastActions(reports), [
        "abandoned:attempt-limit-reached",
      ]);
    },
  );

  await t.step("a later gateway succeeding in the only round", async () => {
    const requests = mockInboxes({ [GATEWAYS[0]]: 503, [GATEWAYS[1]]: 202 });
    const { federation, queued, reports } = await setup();
    await federation.processQueuedTask(undefined, limited(1, gatewayFields()));
    deepStrictEqual(requests, [...GATEWAYS]);
    strictEqual(queued.length, 0);
    deepStrictEqual(lastActions(reports), []);
  });

  // The first gateway fails permanently, which uses the round, and the
  // second one is held before sending:
  const mixed = (message: OutboxMessage): OutboxMessage => ({
    ...message,
    gatewayNotBefore: {
      [GATEWAYS[1]]: Temporal.Now.instant().add({ minutes: 5 }).toString(),
    },
  });

  await t.step("a used held round stops when the policy declines", async () => {
    const requests = mockInboxes({ [GATEWAYS[0]]: 410 });
    const { federation, queued, reports } = await setup({
      retryPolicy: () => null,
    });
    await federation.processQueuedTask(
      undefined,
      mixed(limited(3, gatewayFields())),
    );
    deepStrictEqual(requests, [GATEWAYS[0]]);
    strictEqual(queued.length, 0);
    deepStrictEqual(
      reports.at(-1)!.actions!.map((a) => [describeAction(a), a.inboxUrls]),
      [
        ["abandoned:permanent-failure", [GATEWAYS[0]]],
        ["abandoned:retry-policy-declined", [GATEWAYS[1]]],
      ],
    );
  });

  await t.step("an unlimited held round still waits", async () => {
    mockInboxes({ [GATEWAYS[0]]: 410 });
    const { federation, queued } = await setup({ retryPolicy: () => null });
    await federation.processQueuedTask(
      undefined,
      mixed(createMessage(gatewayFields())),
    );
    strictEqual(queued.length, 1);
    ok(!("attemptBudget" in queued[0].message));
  });
  fetchMock.hardReset();
});

class SpecFailingKvStore extends MemoryKvStore {
  override set(
    key: KvKey,
    value: unknown,
    options?: KvStoreSetOptions,
  ): Promise<void> {
    if (key[1] === "httpMessageSignaturesSpec") {
      return Promise.reject(new Error("The store failed."));
    }
    return super.set(key, value, options);
  }
}

/** Asserts that the worker span of the only execution failed. */
function assertOutboxSpanFailed(
  exporter: ReturnType<typeof createTestTracerProvider>[1],
): void {
  const spans = exporter.getSpans("activitypub.outbox");
  strictEqual(spans.length, 1);
  strictEqual(spans[0].status.code, SpanStatusCode.ERROR);
}

/**
 * Asserts that the attempt observer still sees the accepted final response
 * and the local failure after it, as for unlimited sends.
 */
function assertLocalFailureAfter202(
  attempts: readonly OutboundAttemptReport[],
): void {
  strictEqual(attempts.length, 1);
  const { outcome } = attempts[0];
  ok(outcome.type === "failed");
  strictEqual(outcome.failure.kind, "local");
  strictEqual(outcome.failure.phase, "post-response");
  ok(outcome.response.type === "final");
  strictEqual(outcome.response.metadata.status, 202);
}

test("limited sends settle once the inbox accepts the activity", async (t) => {
  const keys = [
    {
      keyId: "https://example.com/users/alice#main-key",
      privateKey: await exportJwk(rsaPrivateKey2),
    },
  ];
  for (const observe of [true, false]) {
    const suffix = observe ? "" : " (unobserved)";

    await t.step(`a failing spec cache after a 202${suffix}`, async () => {
      const requests = mockInboxes({ [INBOX]: 202 });
      const { federation, queued, reports, attempts, errors } = await setup({
        observe,
        kv: new SpecFailingKvStore(),
        circuitBreaker: { failureThreshold: 1 },
      });
      await federation.processQueuedTask(undefined, limited(1, { keys }));
      strictEqual(requests.length, 1);
      strictEqual(queued.length, 0);
      strictEqual(errors.length, 0);
      if (observe) {
        strictEqual(reports.at(-1)!.result.type, "completed");
        deepStrictEqual(lastActions(reports), []);
        assertLocalFailureAfter202(attempts);
      }
    });

    await t.step(
      `a failing spec cache after a gateway 202${suffix}`,
      async () => {
        const requests = mockInboxes({
          [GATEWAYS[0]]: 202,
          [GATEWAYS[1]]: 202,
        });
        const { federation, queued, reports, attempts, errors } = await setup({
          observe,
          kv: new SpecFailingKvStore(),
        });
        await federation.processQueuedTask(
          undefined,
          limited(2, { ...gatewayFields(), keys }),
        );
        // The other gateway would deliver the activity a second time:
        deepStrictEqual(requests, [GATEWAYS[0]]);
        strictEqual(queued.length, 0);
        strictEqual(errors.length, 0);
        if (observe) {
          deepStrictEqual(lastActions(reports), []);
          assertLocalFailureAfter202(attempts);
        }
      },
    );
  }

  for (const [label, message] of [
    ["the last round", () => limited(1)],
    ["a round with more left", () => limited(2)],
    ["a gateway round", () => limited(2, gatewayFields())],
  ] as const) {
    await t.step(
      `a failing meter after an unsigned 202 on ${label}`,
      async () => {
        // Unsigned deliveries take another transport path than signed ones:
        const metrics = new FailingMeterProvider();
        const requests: string[] = [];
        fetchMock.hardReset();
        fetchMock.spyGlobal();
        for (const inbox of [INBOX, ...GATEWAYS]) {
          fetchMock.post(inbox, () => {
            requests.push(inbox);
            metrics.fail = true;
            return 202;
          });
        }
        const { federation, queued, reports, errors } = await setup({
          meterProvider: metrics,
        });
        await federation.processQueuedTask(undefined, message());
        metrics.fail = false;
        // Neither delivered again nor reported as abandoned:
        strictEqual(requests.length, 1);
        strictEqual(queued.length, 0);
        strictEqual(errors.length, 0);
        deepStrictEqual(lastActions(reports), []);
      },
    );
  }

  await t.step("an unlimited send retries as before", async () => {
    mockInboxes({ [INBOX]: 202 });
    const { federation, queued, errors } = await setup({
      kv: new SpecFailingKvStore(),
    });
    await federation.processQueuedTask(undefined, createMessage({ keys }));
    strictEqual(queued.length, 1);
    strictEqual(errors.length, 1);
  });

  await t.step("the circuit learns the success", async () => {
    const { federation, queued } = await setup({
      kv: new SpecFailingKvStore(),
      circuitBreaker: { failureThreshold: 2 },
    });
    // One failure, short of the threshold:
    mockInboxes({ [INBOX]: 503 });
    await federation.processQueuedTask(undefined, createMessage());
    queued.length = 0;
    // The success resets the failure count despite the failing spec cache:
    mockInboxes({ [INBOX]: 202 });
    await federation.processQueuedTask(undefined, limited(1, { keys }));
    strictEqual(queued.length, 0);
    // So another failure does not open the circuit and hold the message:
    mockInboxes({ [INBOX]: 503 });
    await federation.processQueuedTask(undefined, createMessage());
    strictEqual(queued.length, 1);
    strictEqual((queued[0].message as OutboxMessage).circuitHeld, undefined);
  });
  fetchMock.hardReset();
});

test("outbox workers without an outbox queue record giving up", async (t) => {
  for (const budget of [2, null]) {
    for (const gateway of [false, true]) {
      await t.step(
        `${budget == null ? "unlimited" : "limited"}${gateway ? " gateway" : ""}`,
        async () => {
          const requests = mockInboxes({
            [INBOX]: 503,
            [GATEWAYS[0]]: 503,
            [GATEWAYS[1]]: 503,
          });
          const [meterProvider, recorder] = createTestMeterProvider();
          const { federation, reports } = await setup({
            noOutboxQueue: true,
            meterProvider,
          });
          const overrides = gateway ? gatewayFields() : {};
          await federation.processQueuedTask(
            undefined,
            budget == null
              ? createMessage(overrides)
              : limited(budget, overrides),
          );
          ok(requests.length > 0);
          deepStrictEqual(outboxActivityResults(recorder), ["abandoned"]);
          deepStrictEqual(lastActions(reports), [
            "abandoned:queue-unavailable",
          ]);
        },
      );
    }
  }
  fetchMock.hardReset();
});

test("limited fanout messages pass their limit on", async (t) => {
  const keys = [
    {
      keyId: "https://example.com/users/alice#main-key",
      privateKey: await exportJwk(rsaPrivateKey2),
    },
  ];
  const fanout = (maxAttempts: unknown): FanoutMessage => ({
    type: "fanout",
    id: crypto.randomUUID(),
    baseUrl: "https://example.com",
    keys,
    inboxes: {
      [INBOX]: { actorIds: [], sharedInbox: false },
      [OTHER_INBOX]: { actorIds: [], sharedInbox: false },
    },
    activity: createMessage().activity,
    activityId: "https://example.com/activities/1",
    activityType: "https://www.w3.org/ns/activitystreams#Create",
    traceContext: {},
    ...(maxAttempts === undefined
      ? {}
      : { maxAttempts: maxAttempts as number }),
  });

  await t.step("to every outbox message", async () => {
    const { federation, queued } = await setup();
    await federation.processQueuedTask(undefined, fanout(2));
    deepStrictEqual(
      queued.map((q) => (q.message as OutboxMessage).attemptBudget),
      [
        { maxAttempts: 2, consumedRounds: 0 },
        { maxAttempts: 2, consumedRounds: 0 },
      ],
    );
  });

  await t.step("not to unlimited outbox messages", async () => {
    const { federation, queued } = await setup();
    await federation.processQueuedTask(undefined, fanout(undefined));
    strictEqual(queued.length, 2);
    for (const { message } of queued) ok(!("attemptBudget" in message));
  });

  for (const [name, options, maxAttempts, reason] of [
    ["an invalid limit", {}, null, "invalid-attempt-limit"],
    ["no outbox queue", { noOutboxQueue: true }, 2, "queue-unavailable"],
  ] as const) {
    await t.step(name, async () => {
      const requests = mockInboxes({ [INBOX]: 202, [OTHER_INBOX]: 202 });
      const [meterProvider, recorder] = createTestMeterProvider();
      const { federation, queued, reports } = await setup({
        ...options,
        meterProvider,
      });
      await federation.processQueuedTask(undefined, fanout(maxAttempts));
      strictEqual(queued.length, 0);
      strictEqual(requests.length, 0);
      deepStrictEqual(outboxActivityResults(recorder), ["abandoned"]);
      deepStrictEqual(reports.at(-1)!.actions, [
        { type: "abandoned", reason, inboxUrls: [INBOX, OTHER_INBOX] },
      ]);
    });
  }
  fetchMock.hardReset();
});

test("FederationImpl.sendActivity() writes the attempt budget", async (t) => {
  const { federation, queued } = await setup();
  const ctx = federation.createContext(
    new URL("https://example.com"),
    undefined,
  );
  const activity = new Create({
    id: new URL("https://example.com/activities/1"),
    actor: new URL("https://example.com/users/alice"),
    object: new Note({ content: "test" }),
  });
  const keys = [
    {
      keyId: new URL("https://example.com/users/alice#main-key"),
      privateKey: rsaPrivateKey2,
    },
  ];
  const inboxes = {
    [INBOX]: { actorIds: [], sharedInbox: false },
    [OTHER_INBOX]: { actorIds: [], sharedInbox: false },
  };

  await t.step("for every destination of a limited send", async () => {
    await federation.sendActivity(keys, inboxes, activity, {
      context: ctx,
      maxAttempts: 4,
    });
    deepStrictEqual(
      queued.map((q) => (q.message as OutboxMessage).attemptBudget),
      [
        { maxAttempts: 4, consumedRounds: 0 },
        { maxAttempts: 4, consumedRounds: 0 },
      ],
    );
    queued.length = 0;
  });

  await t.step("for no destination of an unlimited send", async () => {
    await federation.sendActivity(keys, inboxes, activity, { context: ctx });
    strictEqual(queued.length, 2);
    for (const { message } of queued) ok(!("attemptBudget" in message));
    queued.length = 0;
  });

  await t.step("rejecting invariant violations", async () => {
    for (const options of [
      { maxAttempts: 0 },
      { maxAttempts: 1.5 },
      { maxAttempts: 1, immediate: true },
    ]) {
      await rejects(
        () =>
          federation.sendActivity(keys, inboxes, activity, {
            context: ctx,
            ...options,
          }),
        TypeError,
      );
    }
    strictEqual(queued.length, 0);
  });
});

test("limited sends record a failed drop after a used round once", async () => {
  // The held message expires while it is being sent, so that the circuit
  // breaker drops it after the failure, and the drop itself fails:
  const ttl = Temporal.Duration.from({ hours: 1 });
  const heldSince = Temporal.Instant.from("2026-01-01T00:00:00Z");
  let now = heldSince.add({ minutes: 59 });
  const metrics = new FailingMeterProvider();
  const requests: string[] = [];
  fetchMock.hardReset();
  fetchMock.spyGlobal();
  fetchMock.post("https://remote.example/", (call) => {
    requests.push(call.url);
    now = heldSince.add(ttl);
    return 503;
  });
  const { federation, queued, reports } = await setup({
    nativeRetrial: true,
    meterProvider: metrics,
    now: () => now,
    circuitBreaker: {
      failureThreshold: 1,
      heldActivityTtl: ttl,
      onActivityDrop() {
        metrics.fail = true;
      },
    },
  });
  // A valid inbox spelled differently from its parsed form:
  const inbox = "https://REMOTE.example";
  // On the last round, so that the expiry wins over the attempt limit:
  await federation.processQueuedTask(
    undefined,
    limited(1, {
      inbox,
      circuitHeld: true,
      circuitHeldSince: heldSince.toString(),
    }),
  );
  metrics.fail = false;
  strictEqual(requests.length, 1);
  strictEqual(queued.length, 0);
  const actions = reports.at(-1)!.actions!;
  deepStrictEqual(actions.map(describeAction), [
    "abandoned:held-ttl-expired",
    "action-failed:drop",
  ]);
  fetchMock.hardReset();
});
