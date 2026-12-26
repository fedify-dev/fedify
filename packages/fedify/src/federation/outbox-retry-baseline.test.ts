// Baseline for the queued outbox paths that a per-send attempt limit must not
// change: these tests pin the shape of continuation messages, the inputs given
// to the retry policy, the enqueue options, and the observed worker actions of
// sends that do not limit their attempts.
import { test } from "@fedify/fixture";
import fetchMock from "fetch-mock";
import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert/strict";
import { markCircuitBreakerLegacySweepDone } from "./circuit-breaker-test-utils.ts";
import { MemoryKvStore } from "./kv.ts";
import { FederationImpl } from "./middleware.ts";
import type { MessageQueue, MessageQueueEnqueueOptions } from "./mq.ts";
import type { OutboundWorkerReport } from "./outbound-report.ts";
import type { Message, OutboxMessage } from "./queue.ts";
import type { RetryContext } from "./retry.ts";
import { SendActivityError } from "./send.ts";

const INBOX = "https://remote.example/inbox";
const GATEWAYS = [
  "https://gw1.example/inbox",
  "https://gw2.example/inbox",
] as const;
const POLICY_DELAY = Temporal.Duration.from({ seconds: 7 });
const RECOVERY_DELAY = Temporal.Duration.from({ minutes: 30 });
// Deliveries started an hour ago, so that the policy's elapsed time is checked:
const STARTED = Temporal.Now.instant().subtract({ hours: 1 });

interface Queued {
  readonly message: Message;
  readonly options: MessageQueueEnqueueOptions | undefined;
}

interface Window {
  readonly before: Temporal.Instant;
  readonly after: Temporal.Instant;
}

function createQueue(nativeRetrial?: boolean): {
  queue: MessageQueue;
  queued: Queued[];
} {
  const queued: Queued[] = [];
  const queue: MessageQueue = {
    ...(nativeRetrial == null ? {} : { nativeRetrial }),
    enqueue(message, options) {
      // Round-trips through JSON, as persistent queues do:
      queued.push({ message: JSON.parse(JSON.stringify(message)), options });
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
    started: STARTED.toString(),
    attempt: 0,
    headers: {},
    orderingKey: "ordering-key",
    traceContext: {},
    ...overrides,
  };
}

function createGatewayMessage(
  overrides: Partial<OutboxMessage> = {},
): OutboxMessage {
  return createMessage({
    inbox: GATEWAYS[0],
    portableInbox: "ap+ef61://did:key:z6Mk/actor/inbox",
    gatewayInboxes: [...GATEWAYS],
    ...overrides,
  });
}

async function setup(
  options: {
    readonly nativeRetrial?: boolean;
    readonly circuitBreaker?: false | { readonly failureThreshold: number };
    readonly policyDelay?: Temporal.Duration | null;
  } = {},
) {
  const { queue, queued } = createQueue(options.nativeRetrial);
  const kv = new MemoryKvStore();
  await markCircuitBreakerLegacySweepDone(kv);
  const policyInputs: RetryContext[] = [];
  const reports: OutboundWorkerReport[] = [];
  const federation = new FederationImpl<void>({
    kv,
    queue,
    manuallyStartQueue: true,
    allowPrivateAddress: true,
    circuitBreaker:
      options.circuitBreaker == null || options.circuitBreaker === false
        ? false
        : { ...options.circuitBreaker, recoveryDelay: RECOVERY_DELAY },
    outboxRetryPolicy(context) {
      policyInputs.push(context);
      return options.policyDelay === undefined
        ? POLICY_DELAY
        : options.policyDelay;
    },
  });
  federation.setOutboundObservers({
    onWorker(_ctx, report) {
      reports.push(report);
    },
  });
  return { federation, queued, policyInputs, reports };
}

function describeAction(
  action: NonNullable<OutboundWorkerReport["actions"]>[number],
): readonly [string, string] {
  return [action.type, "action" in action ? action.action : action.reason];
}

function mockInboxes(responses: Record<string, number>): string[] {
  fetchMock.hardReset();
  fetchMock.spyGlobal();
  const requests: string[] = [];
  for (const [inbox, status] of Object.entries(responses)) {
    fetchMock.post(inbox, () => {
      requests.push(inbox);
      return status;
    });
  }
  return requests;
}

/**
 * Runs a queued task and returns the instants around it, so that the times a
 * worker derives from the clock can be bounded.
 */
async function processWithin(
  federation: FederationImpl<void>,
  message: OutboxMessage,
): Promise<Window> {
  const before = Temporal.Now.instant();
  await federation.processQueuedTask(undefined, message);
  return { before, after: Temporal.Now.instant() };
}

// deepStrictEqual() does not compare the values of Temporal objects, so these
// helpers compare them explicitly:
function assertDurationBetween(
  actual: Temporal.Duration | undefined,
  min: Temporal.Duration,
  max: Temporal.Duration = min,
): void {
  ok(actual instanceof Temporal.Duration, `Not a duration: ${actual}`);
  ok(
    Temporal.Duration.compare(actual, min) >= 0 &&
      Temporal.Duration.compare(actual, max) <= 0,
    `${actual} is not within [${min}, ${max}].`,
  );
}

function assertInstantWithin(actual: string | undefined, window: Window): void {
  ok(typeof actual === "string", `Not a string: ${actual}`);
  const instant = Temporal.Instant.from(actual);
  ok(
    Temporal.Instant.compare(instant, window.before) >= 0 &&
      Temporal.Instant.compare(instant, window.after) <= 0,
    `${actual} is not within [${window.before}, ${window.after}].`,
  );
}

/** Asserts the enqueue options of a continuation message. */
function assertEnqueueOptions(
  options: MessageQueueEnqueueOptions | undefined,
  minDelay: Temporal.Duration,
  maxDelay: Temporal.Duration = minDelay,
): void {
  deepStrictEqual(Object.keys(options ?? {}).sort(), ["delay", "orderingKey"]);
  strictEqual(options?.orderingKey, "ordering-key");
  assertDurationBetween(options?.delay, minDelay, maxDelay);
}

/** Asserts the attempt counters and elapsed times the policy was given. */
function assertPolicyInputs(
  inputs: readonly RetryContext[],
  attempts: readonly number[],
  window?: Window,
): void {
  deepStrictEqual(
    inputs.map((input) => input.attempts),
    attempts,
  );
  for (const input of inputs) {
    ok(window != null);
    assertDurationBetween(
      input.elapsedTime,
      STARTED.until(window.before),
      STARTED.until(window.after),
    );
  }
}

test("unlimited outbox retries keep their message shape", async (t) => {
  // A high counter tells forwarding apart from a constant, and lies beyond
  // the default policy's limit, which unlimited sends must not gain:
  for (const attempt of [0, 12]) {
    await t.step(`ordinary retry (attempt ${attempt})`, async () => {
      mockInboxes({ [INBOX]: 500 });
      const { federation, queued, policyInputs, reports } = await setup();
      const message = createMessage({ attempt });
      const window = await processWithin(federation, message);
      strictEqual(queued.length, 1);
      deepStrictEqual(queued[0].message, { ...message, attempt: attempt + 1 });
      assertEnqueueOptions(queued[0].options, POLICY_DELAY);
      assertPolicyInputs(policyInputs, [attempt], window);
      strictEqual(reports.length, 1);
      strictEqual(reports[0].result.type, "completed");
      deepStrictEqual(reports[0].actions?.map(describeAction), [
        ["scheduled", "retry"],
      ]);
    });
  }

  await t.step("retry policy declining", async () => {
    mockInboxes({ [INBOX]: 500 });
    const { federation, queued, policyInputs, reports } = await setup({
      policyDelay: null,
    });
    const window = await processWithin(
      federation,
      createMessage({ attempt: 3 }),
    );
    strictEqual(queued.length, 0);
    assertPolicyInputs(policyInputs, [3], window);
    strictEqual(reports.length, 1);
    strictEqual(reports[0].result.type, "completed");
    deepStrictEqual(reports[0].actions?.map(describeAction), [
      ["abandoned", "retry-policy-declined"],
    ]);
  });

  await t.step("post-failure circuit hold", async () => {
    mockInboxes({ [INBOX]: 503 });
    const { federation, queued, policyInputs, reports } = await setup({
      circuitBreaker: { failureThreshold: 1 },
    });
    const message = createMessage({ attempt: 2 });
    const window = await processWithin(federation, message);
    strictEqual(queued.length, 1);
    const held = queued[0].message as OutboxMessage;
    assertInstantWithin(held.circuitHeldSince, window);
    deepStrictEqual(held, {
      ...message,
      circuitHeld: true,
      circuitHeldSince: held.circuitHeldSince,
    });
    // The hold lasts until the circuit's recovery probe:
    assertEnqueueOptions(
      queued[0].options,
      RECOVERY_DELAY.subtract(window.before.until(window.after)),
      RECOVERY_DELAY,
    );
    assertPolicyInputs(policyInputs, [2], window);
    strictEqual(reports.length, 1);
    strictEqual(reports[0].result.type, "completed");
    deepStrictEqual(reports[0].actions?.map(describeAction), [
      ["scheduled", "defer"],
    ]);
  });

  await t.step("pre-send circuit hold", async () => {
    mockInboxes({ [INBOX]: 503 });
    const { federation, queued, policyInputs, reports } = await setup({
      circuitBreaker: { failureThreshold: 1 },
    });
    const first = await processWithin(
      federation,
      createMessage({ attempt: 2 }),
    );
    const held = queued[0].message as OutboxMessage;
    queued.length = 0;
    policyInputs.length = 0;
    reports.length = 0;
    const requests = mockInboxes({ [INBOX]: 202 });
    const second = await processWithin(federation, held);
    deepStrictEqual(requests, []);
    strictEqual(queued.length, 1);
    deepStrictEqual(queued[0].message, held);
    strictEqual((queued[0].message as OutboxMessage).attempt, 2);
    // The hold still ends at the recovery probe the first round scheduled:
    assertEnqueueOptions(
      queued[0].options,
      RECOVERY_DELAY.subtract(first.before.until(second.after)),
      RECOVERY_DELAY.subtract(first.after.until(second.before)),
    );
    assertPolicyInputs(policyInputs, []);
    strictEqual(reports.length, 1);
    strictEqual(reports[0].result.type, "completed");
    deepStrictEqual(reports[0].actions?.map(describeAction), [
      ["scheduled", "defer"],
    ]);
  });

  await t.step("gateway round retry", async () => {
    const requests = mockInboxes({ [GATEWAYS[0]]: 500, [GATEWAYS[1]]: 502 });
    const { federation, queued, policyInputs, reports } = await setup();
    const message = createGatewayMessage({ attempt: 4 });
    const window = await processWithin(federation, message);
    deepStrictEqual(requests, [...GATEWAYS]);
    strictEqual(queued.length, 1);
    deepStrictEqual(queued[0].message, { ...message, attempt: 5 });
    assertEnqueueOptions(queued[0].options, POLICY_DELAY);
    assertPolicyInputs(policyInputs, [4], window);
    strictEqual(reports.length, 1);
    strictEqual(reports[0].result.type, "completed");
    deepStrictEqual(reports[0].actions?.map(describeAction), [
      ["scheduled", "retry"],
    ]);
  });

  await t.step("native retrial rethrows ordinary failures", async () => {
    mockInboxes({ [INBOX]: 500 });
    const { federation, queued, policyInputs, reports } = await setup({
      nativeRetrial: true,
    });
    await rejects(
      () => federation.processQueuedTask(undefined, createMessage()),
      (error) => error instanceof SendActivityError && error.statusCode === 500,
    );
    strictEqual(queued.length, 0);
    assertPolicyInputs(policyInputs, []);
    strictEqual(reports.length, 1);
    strictEqual(reports[0].result.type, "failed");
    deepStrictEqual(reports[0].actions, []);
  });

  await t.step("native retrial rethrows gateway failures", async () => {
    mockInboxes({ [GATEWAYS[0]]: 500, [GATEWAYS[1]]: 502 });
    const { federation, queued, policyInputs, reports } = await setup({
      nativeRetrial: true,
    });
    const before = Temporal.Now.instant();
    await rejects(
      () => federation.processQueuedTask(undefined, createGatewayMessage()),
      (error) => error instanceof SendActivityError && error.statusCode === 502,
    );
    const after = Temporal.Now.instant();
    strictEqual(queued.length, 0);
    // The policy is consulted for the held branch before the native rethrow:
    assertPolicyInputs(policyInputs, [0], { before, after });
    strictEqual(reports.length, 1);
    strictEqual(reports[0].result.type, "failed");
    deepStrictEqual(reports[0].actions, []);
  });

  fetchMock.hardReset();
});
