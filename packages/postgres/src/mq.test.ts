import {
  type MessageQueueListenOptions,
  ParallelMessageQueue,
} from "@fedify/fedify";
import { test } from "@fedify/fixture";
import { configure, type LogRecord, reset } from "@logtape/logtape";
import { PostgresMessageQueue } from "@fedify/postgres/mq";
import { getRandomKey, testMessageQueue } from "@fedify/testing";
import * as temporal from "@js-temporal/polyfill";
import {
  deepStrictEqual,
  notStrictEqual,
  rejects,
  strictEqual,
} from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { test as nodeTest } from "node:test";
import { setImmediate } from "node:timers/promises";
import postgres from "postgres";

const Temporal = globalThis.Temporal ?? temporal.Temporal;

const dbUrl = process.env.POSTGRES_URL;
const leaseColumns = [
  ["failed_attempts", null],
  ["lease_token", null],
  ["lease_until", null],
];
const mockRelation = {
  describe: () => Promise.resolve({ columns: [{ table: 1 }] }),
};

function queryWithValues<T>(promise: Promise<T>) {
  return Object.assign(promise, { values: () => promise });
}

async function getQueueRelation(sql: postgres.Sql, tableName: string) {
  const [{ relation }] = await sql<{ relation: string }[]>`
    SELECT quote_ident(${tableName})::regclass::oid::text AS relation
  `;
  return relation;
}

nodeTest("PostgresMessageQueue declares non-atomic batch enqueueing", () => {
  const mq = new PostgresMessageQueue({} as unknown as postgres.Sql);
  deepStrictEqual(mq.atomicEnqueueMany, false);
});

// Gate both attempts so concurrent callers cannot accidentally pass by running
// separate initializations that happen to finish before the assertions.
for (const { phase, failAt, initialized } of [
  { phase: "first DDL", failAt: 1, initialized: false },
  { phase: "partial DDL", failAt: 2, initialized: false },
  { phase: "JSON probe", failAt: 7, initialized: false },
  { phase: "JSON probe without DDL", failAt: 1, initialized: true },
]) {
  test(`PostgresMessageQueue.initialize() retries after ${phase} failure`, async () => {
    const failure = Object.assign(new Error("statement timeout"), {
      code: "57014",
    });
    const failureStarted = Promise.withResolvers<void>();
    const failedQuery = Promise.withResolvers<{ test: string }[]>();
    const retryQuery = Promise.withResolvers<object[]>();
    let queries = 0;
    const statements: string[] = [];
    const result = (statement: string) =>
      statement.includes("pg_catalog.pg_attribute")
        ? leaseColumns
        : [{ test: '{"foo":1}' }];
    const sql = Object.assign(
      (strings: TemplateStringsArray | string) => {
        if (!Array.isArray(strings)) return strings;
        if (strings[0] === "SELECT id FROM ") return mockRelation;
        if (strings[0].startsWith("CASE WHEN")) return strings.join("");
        statements.push(strings.join(""));
        queries++;
        if (queries === failAt) {
          failureStarted.resolve();
          return queryWithValues(failedQuery.promise);
        }
        if (queries === failAt + 1) return queryWithValues(retryQuery.promise);
        return queryWithValues(Promise.resolve(result(statements.at(-1)!)));
      },
      { json: (value: unknown) => value },
    ) as unknown as postgres.Sql;
    const mq = new PostgresMessageQueue(sql, { initialized });
    const first = mq.initialize();
    const concurrent = mq.initialize();
    strictEqual(first, concurrent, "pending callers must share one promise");
    const outcomes = Promise.allSettled([first, concurrent]);
    await failureStarted.promise;
    const expectedStatement =
      phase === "first DDL"
        ? "CREATE TABLE"
        : phase === "partial DDL"
          ? "ALTER TABLE"
          : "SELECT";
    strictEqual(statements.at(-1)?.includes(expectedStatement), true);
    failedQuery.reject(failure);
    const rejected = await outcomes;
    for (const outcome of rejected) {
      strictEqual(outcome.status, "rejected");
      if (outcome.status === "rejected") strictEqual(outcome.reason, failure);
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
    strictEqual(queries, failAt, "a rejection must not automatically retry");

    const retry = mq.initialize();
    const concurrentRetry = mq.initialize();
    notStrictEqual(retry, first, "a later call must start a new attempt");
    strictEqual(retry, concurrentRetry);
    strictEqual(queries, failAt + 1);
    retryQuery.resolve(result(statements.at(-1)!));
    await Promise.all([retry, concurrentRetry]);
    const retryQueries = initialized ? 1 : 7;
    const expectedQueries = failAt + retryQueries;
    strictEqual(queries, expectedQueries);
    await mq.initialize();
    strictEqual(
      queries,
      expectedQueries,
      "successful initialization is cached",
    );
  });
}

test("PostgresMessageQueue.enqueue() recovers after initialization failure", async () => {
  const failure = new Error("database unavailable");
  let queries = 0;
  let notifications = 0;
  const sql = Object.assign(
    (strings: TemplateStringsArray | string) => {
      if (!Array.isArray(strings)) return strings;
      if (strings[0] === "SELECT id FROM ") return mockRelation;
      if (strings[0].startsWith("CASE WHEN")) return strings.join("");
      queries++;
      if (queries === 1) return Promise.reject(failure);
      return queryWithValues(
        Promise.resolve(
          strings.join("").includes("pg_catalog.pg_attribute")
            ? leaseColumns
            : [{ test: '{"foo":1}' }],
        ),
      );
    },
    {
      json: (value: unknown) => value,
      notify: () => {
        notifications++;
        return Promise.resolve();
      },
    },
  ) as unknown as postgres.Sql;
  const mq = new PostgresMessageQueue(sql);
  await rejects(mq.enqueue("first"), (error: unknown) => error === failure);
  strictEqual(queries, 1);
  strictEqual(notifications, 0);
  await mq.enqueue("second");
  strictEqual(queries, 9, "retry runs initialization and INSERT");
  strictEqual(notifications, 1);
});

nodeTest(
  "PostgresMessageQueue rolls back a partially inserted unkeyed batch",
  { skip: dbUrl == null },
  async () => {
    if (dbUrl == null) return;
    const tableName = getRandomKey("message");
    const sql = postgres(dbUrl);
    const queue = new PostgresMessageQueue(sql, { tableName });
    try {
      await queue.initialize();
      await sql`
        ALTER TABLE ${sql(tableName)}
        ADD CHECK (message::jsonb <> '"rejected"'::jsonb)
      `;
      await rejects(queue.enqueueMany(["first", "rejected"]), {
        code: "23514",
      });
      strictEqual((await sql`SELECT id FROM ${sql(tableName)}`).length, 0);
      await queue.enqueueMany(["first", "second"]);
      strictEqual((await sql`SELECT id FROM ${sql(tableName)}`).length, 2);
    } finally {
      await queue.drop();
      await sql.end();
    }
  },
);

nodeTest(
  "PostgresMessageQueue uses the public listen override in parallel",
  { skip: dbUrl == null },
  async () => {
    if (dbUrl == null) return;
    const tableName = getRandomKey("message");
    const sql = postgres(dbUrl);
    const controller = new AbortController();
    class FilteringQueue extends PostgresMessageQueue {
      override async listen(
        handler: (message: string) => void | Promise<void>,
        options?: MessageQueueListenOptions,
      ): Promise<void> {
        await Promise.resolve();
        strictEqual(options, controller);
        return super.listen(
          (message: string) => handler(message.toUpperCase()),
          { signal: options?.signal },
        );
      }
    }
    const queue = new FilteringQueue(sql, {
      tableName,
      channelName: tableName,
    });
    const receiveBoth = Promise.withResolvers<void>();
    const finish = Promise.race([
      receiveBoth.promise,
      once(controller.signal, "abort"),
    ]);
    const timeout = setTimeout(() => controller.abort(), 5_000);
    const received: string[] = [];
    try {
      await queue.enqueueMany(["first", "second"]);
      await new ParallelMessageQueue(queue, 2).listen(
        async (message: string) => {
          received.push(message);
          if (received.length === 2) {
            receiveBoth.resolve();
            controller.abort();
          }
          await finish;
        },
        controller,
      );
      deepStrictEqual(received.sort(), ["FIRST", "SECOND"]);
      strictEqual((await sql`SELECT id FROM ${sql(tableName)}`).length, 0);
    } finally {
      clearTimeout(timeout);
      await queue.drop();
      await sql.end();
    }
  },
);

nodeTest(
  "PostgresMessageQueue claims jobs with oversized ordering keys",
  { skip: dbUrl == null },
  async () => {
    if (dbUrl == null) return;
    const tableName = getRandomKey("message");
    const sql = postgres(dbUrl);
    const queue = new PostgresMessageQueue(sql, { tableName });
    const orderingKey = Array.from(
      crypto.getRandomValues(new Uint8Array(4096)),
      (byte) => byte.toString(16).padStart(2, "0"),
    ).join("");
    const controller = new AbortController();
    const received: string[] = [];
    try {
      await queue.enqueue("long", { orderingKey });
      await queue.enqueue("short", { orderingKey: "short" });
      await queue.listen(
        (message: string) => {
          received.push(message);
          if (received.length === 2) controller.abort();
        },
        {
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(5000),
          ]),
        },
      );
      deepStrictEqual(received, ["long", "short"]);
      strictEqual((await sql`SELECT id FROM ${sql(tableName)}`).length, 0);
    } finally {
      await queue.drop();
      await sql.end();
    }
  },
);

nodeTest(
  "PostgresMessageQueue keeps successful enqueues when NOTIFY fails",
  { skip: dbUrl == null },
  async () => {
    if (dbUrl == null) return;
    const tableName = getRandomKey("message");
    const sql = postgres(dbUrl);
    // PostgreSQL rejects notifications sent to an empty channel name.
    const producer = new PostgresMessageQueue(sql, {
      tableName,
      channelName: "",
    });
    const consumer = new PostgresMessageQueue(sql, {
      tableName,
      channelName: getRandomKey("channel"),
      initialized: true,
    });
    const controller = new AbortController();
    const received: string[] = [];
    try {
      await producer.enqueue("one");
      await producer.enqueueMany(["two", "three"]);
      await consumer.listen(
        (message: string) => {
          received.push(message);
          if (received.length === 3) controller.abort();
        },
        {
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(5000),
          ]),
        },
      );
      deepStrictEqual(received.sort(), ["one", "three", "two"]);
      strictEqual((await sql`SELECT id FROM ${sql(tableName)}`).length, 0);
    } finally {
      await producer.drop();
      await sql.end();
    }
  },
);

test("PostgresMessageQueue", { ignore: dbUrl == null }, () => {
  if (dbUrl == null) return; // Bun does not support skip option

  const tableName = getRandomKey("message");
  const channelName = getRandomKey("channel");
  const sqls: postgres.Sql[] = [];

  function createSql() {
    const sql = postgres(dbUrl!);
    sqls.push(sql);
    return sql;
  }

  return testMessageQueue(
    () => new PostgresMessageQueue(createSql(), { tableName, channelName }),
    async ({ mq1, mq2, controller }) => {
      controller.abort();
      await mq1.drop();
      await mq2.drop();
      for (const sql of sqls) {
        await sql.end();
      }
    },
    { testOrderingKey: true },
  );
});

test("PostgresMessageQueue.getDepth()", { ignore: dbUrl == null }, async () => {
  if (dbUrl == null) return; // Bun does not support skip option

  const tableName = getRandomKey("message_depth");
  const channelName = getRandomKey("channel_depth");
  const sql = postgres(dbUrl);
  const mq = new PostgresMessageQueue(sql, { tableName, channelName });
  try {
    deepStrictEqual(await mq.getDepth(), {
      queued: 0,
      ready: 0,
      delayed: 0,
    });
    await mq.enqueue("ready");
    await mq.enqueue("delayed", {
      delay: Temporal.Duration.from({ hours: 1 }),
    });
    deepStrictEqual(await mq.getDepth(), {
      queued: 2,
      ready: 1,
      delayed: 1,
    });
    const table = sql(tableName);
    await sql`
      INSERT INTO ${table} (message, lease_token, lease_until, failed_attempts)
      VALUES
        ('"in-flight"', gen_random_uuid(), now() + interval '1 hour', NULL),
        ('"expired lease"', gen_random_uuid(), now() - interval '1 hour', NULL),
        ('"retry"', NULL, now() + interval '1 hour', 1),
        ('"parked"', NULL, now() - interval '1 hour', 10)
    `;
    deepStrictEqual(await mq.getDepth(), {
      queued: 4,
      ready: 2,
      delayed: 2,
    });
  } finally {
    await mq.drop();
    await sql.end();
  }
});

// Control subscription cleanup without a database so the shutdown race is
// deterministic, including aborts while LISTEN is still being established.
for (const rejectCleanup of [false, true]) {
  for (const abortDuringSubscribe of [false, true]) {
    test(`PostgresMessageQueue waits for ${
      rejectCleanup ? "failed" : "successful"
    } UNLISTEN (${abortDuringSubscribe ? "during" : "after"} subscription)`, async () => {
      const subscribed = Promise.withResolvers<void>();
      const subscription = Promise.withResolvers<void>();
      const cleanupStarted = Promise.withResolvers<void>();
      const cleanup = Promise.withResolvers<void>();
      const controller = new AbortController();
      let unlistenCalls = 0;
      const sql = Object.assign(
        (strings: TemplateStringsArray | string) =>
          Array.isArray(strings) && strings[0] === "SELECT id FROM "
            ? mockRelation
            : queryWithValues(Promise.resolve(leaseColumns)),
        {
          listen: async () => {
            subscribed.resolve();
            await subscription.promise;
            return {
              unlisten: () => {
                unlistenCalls++;
                cleanupStarted.resolve();
                return cleanup.promise;
              },
            };
          },
        },
      ) as unknown as postgres.Sql;
      class InitializedQueue extends PostgresMessageQueue {
        override initialize(): Promise<void> {
          return Promise.resolve();
        }
      }
      const mq = new InitializedQueue(sql);
      let settled = false;
      const listening = mq.listen(() => {}, { signal: controller.signal });
      // Observe settlement before releasing cleanup, and catch unexpected
      // rejections until the final assertion awaits listen() directly.
      const outcome = listening.then(
        () => {
          settled = true;
        },
        (error: unknown) => {
          settled = true;
          return error;
        },
      );
      await subscribed.promise;
      if (abortDuringSubscribe) controller.abort();
      subscription.resolve();
      // Allow listen() to register its abort handler in the normal case.
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (!abortDuringSubscribe) controller.abort();
      try {
        await Promise.race([
          cleanupStarted.promise,
          new Promise<never>((_, reject) => {
            const timer = setTimeout(
              () => reject(new Error("UNLISTEN did not start")),
              1000,
            );
            cleanupStarted.promise.then(() => clearTimeout(timer));
          }),
        ]);
        await new Promise((resolve) => setTimeout(resolve, 0));
        deepStrictEqual(settled, false, "listen() must wait for UNLISTEN");
      } finally {
        if (rejectCleanup) cleanup.reject(new Error("UNLISTEN failed"));
        else cleanup.resolve();
        await outcome;
      }
      deepStrictEqual(unlistenCalls, 1);
      // Cleanup failures must be handled without rejecting listen().
      await listening;
    });
  }
}

test("PostgresMessageQueue skips LISTEN for an aborted signal", async () => {
  const sql = Object.assign(() => Promise.resolve([]), {
    listen: () => {
      throw new Error("An aborted listener must not subscribe");
    },
  }) as unknown as postgres.Sql;
  class InitializedQueue extends PostgresMessageQueue {
    override initialize(): Promise<void> {
      return Promise.resolve();
    }
  }
  await new InitializedQueue(sql).listen(() => {}, {
    signal: AbortSignal.abort(),
  });
});

test("PostgresMessageQueue drains an active poll before UNLISTEN", async () => {
  const pollStarted = Promise.withResolvers<void>();
  const poll = Promise.withResolvers<never[]>();
  let unlistenCalls = 0;
  const sql = Object.assign(
    (strings: TemplateStringsArray | string) => {
      if (!Array.isArray(strings)) return strings;
      if (strings[0] === "SELECT id FROM ") return mockRelation;
      if (strings.join("").includes("pg_catalog.pg_attribute")) {
        return queryWithValues(Promise.resolve(leaseColumns));
      }
      pollStarted.resolve();
      return queryWithValues(poll.promise);
    },
    {
      listen: (
        _channel: string,
        _handler: (payload: string) => Promise<void>,
        onSubscribe: () => Promise<void>,
      ) => {
        void onSubscribe();
        return Promise.resolve({
          unlisten: () => {
            unlistenCalls++;
            return Promise.resolve();
          },
        });
      },
    },
  ) as unknown as postgres.Sql;
  class InitializedQueue extends PostgresMessageQueue {
    override initialize(): Promise<void> {
      return Promise.resolve();
    }
  }
  const controller = new AbortController();
  const listening = new InitializedQueue(sql).listen(() => {}, {
    signal: controller.signal,
  });
  await pollStarted.promise;
  controller.abort();
  try {
    await new Promise((resolve) => setTimeout(resolve, 0));
    deepStrictEqual(unlistenCalls, 0, "poll must finish before UNLISTEN");
  } finally {
    poll.resolve([]);
    await listening;
  }
  deepStrictEqual(unlistenCalls, 1);
});

// Regression test for advisory lock not being fully released after processing
// a message with an ordering key.  This test verifies that after processing
// a message through PostgresMessageQueue.listen(), the advisory lock is fully
// released and another session can immediately acquire it.
//
// The original bug: pg_try_advisory_lock() in a WHERE clause was called
// multiple times during query execution (once per row with the same
// ordering_key), causing the lock's reentrant counter to be > 1.  But
// pg_advisory_unlock() was only called once, leaving the lock partially held.
//
// To reproduce the bug, we need MULTIPLE messages with the SAME ordering key.
// This causes the WHERE clause to evaluate pg_try_advisory_lock() for each row,
// incrementing the lock counter multiple times.
//
// See: https://github.com/fedify-dev/fedify/issues/538
nodeTest(
  "PostgresMessageQueue advisory lock release",
  { skip: dbUrl == null },
  async () => {
    if (dbUrl == null) return; // Bun does not support skip option

    const tableName = getRandomKey("message");
    const channelName = getRandomKey("channel");

    // Use two separate connections to verify lock behavior across sessions
    const sql1 = postgres(dbUrl!);
    const sql2 = postgres(dbUrl!);

    const mq = new PostgresMessageQueue(sql1, {
      tableName,
      channelName,
      pollInterval: { milliseconds: 100 },
    });

    try {
      await mq.initialize();

      // CRITICAL: Enqueue MULTIPLE messages with the SAME ordering key.
      // This is what triggers the bug - the WHERE clause evaluates
      // pg_try_advisory_lock() for each row, incrementing the lock counter
      // multiple times, but pg_advisory_unlock() is only called once.
      const orderingKey = "test-ordering-key";
      await mq.enqueue({ value: 1 }, { orderingKey });
      await mq.enqueue({ value: 2 }, { orderingKey });
      await mq.enqueue({ value: 3 }, { orderingKey });

      // Track when the FIRST message is processed
      let firstMessageProcessed = false;
      let lockReleasedAfterProcessing = false;

      const controller = new AbortController();

      // Start listening - we only care about processing the FIRST message
      const listening = mq.listen(
        () => {
          if (!firstMessageProcessed) {
            firstMessageProcessed = true;
            // Abort after processing first message to stop the listener
            controller.abort();
          }
        },
        { signal: controller.signal },
      );

      // Wait for the first message to be processed
      const startTime = Date.now();
      while (!firstMessageProcessed && Date.now() - startTime < 10000) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      deepStrictEqual(
        firstMessageProcessed,
        true,
        "First message should be processed",
      );

      // Wait for listener to fully stop and release locks
      await listening;
      await new Promise((resolve) => setTimeout(resolve, 200));

      // THE KEY TEST: After processing ONE message (with multiple messages
      // having the same ordering key in the queue), the advisory lock should
      // be FULLY released.  With the bug, the lock counter would be > 0
      // because pg_try_advisory_lock was called N times but pg_advisory_unlock
      // was only called once.
      const relation = await getQueueRelation(sql2, tableName);
      const lockAfterProcessing = await sql2`
        SELECT pg_try_advisory_lock(
          hashtext(${relation}),
          hashtext(${orderingKey})
        ) AS acquired
      `;
      lockReleasedAfterProcessing = lockAfterProcessing[0].acquired;

      // Release the lock we just acquired in sql2
      if (lockReleasedAfterProcessing) {
        await sql2`
          SELECT pg_advisory_unlock(
            hashtext(${relation}),
            hashtext(${orderingKey})
          )
        `;
      }

      // THE FIX: After processing, the lock should be fully released
      // and another session should be able to acquire it
      deepStrictEqual(
        lockReleasedAfterProcessing,
        true,
        "Lock should be fully released after message processing " +
          "(bug: lock counter was incremented multiple times but only " +
          "decremented once)",
      );
    } finally {
      await mq.drop();
      await sql1.end();
      await sql2.end();
    }
  },
);

// Regression test for concurrent initialize() calls.  When listen() and
// enqueue() are called without awaiting listen() first, both code paths enter
// initialize() concurrently.  Without proper promise caching, the DDL runs
// multiple times in parallel, which can cause race conditions.
//
// This test verifies that concurrent initialization is safe: start listen()
// (which internally calls initialize()) without awaiting it, then immediately
// call enqueue() (which also calls initialize()).  The message must still be
// delivered successfully.
nodeTest(
  "PostgresMessageQueue concurrent initialization",
  { skip: dbUrl == null },
  async () => {
    if (dbUrl == null) return; // Bun does not support skip option

    const tableName = getRandomKey("message");
    const channelName = getRandomKey("channel");

    const sql = postgres(dbUrl!);
    const mq = new PostgresMessageQueue(sql, {
      tableName,
      channelName,
      pollInterval: { milliseconds: 100 },
    });

    try {
      // Do NOT call initialize() ahead of time—let listen() and enqueue()
      // race to initialize concurrently.
      const messages: string[] = [];
      const controller = new AbortController();

      // Start listen() WITHOUT awaiting—it will call initialize() internally
      const listening = mq.listen(
        (message: string) => {
          messages.push(message);
        },
        { signal: controller.signal },
      );

      // Immediately enqueue—this also calls initialize(), racing with
      // listen()'s initialize().  With the bug (no promise caching), both
      // would run DDL concurrently.
      await mq.enqueue("concurrent-init-test");

      // Wait for the message to be delivered
      const start = Date.now();
      while (messages.length < 1 && Date.now() - start < 15_000) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }

      deepStrictEqual(
        messages,
        ["concurrent-init-test"],
        "Message should be delivered despite concurrent initialization",
      );

      controller.abort();
      await listening;
    } finally {
      await mq.drop();
      await sql.end();
    }
  },
);

// Regression test for duplicate object race during concurrent initialization.
//
// PostgreSQL can raise duplicate object errors (code 42710) even when
// CREATE TABLE IF NOT EXISTS is used concurrently on the same table.
// Multiple queue instances often initialize in parallel in real deployments
// and in cross-runtime test runners.
nodeTest(
  "PostgresMessageQueue concurrent initialization tolerates duplicate object races",
  { skip: dbUrl == null },
  async () => {
    if (dbUrl == null) return; // Bun does not support skip option

    const tableName = getRandomKey("message");
    const channelName = getRandomKey("channel");
    const sqls = Array.from({ length: 12 }, () => postgres(dbUrl!));
    const mqs = sqls.map(
      (sql) => new PostgresMessageQueue(sql, { tableName, channelName }),
    );

    try {
      await Promise.all(mqs.map((mq) => mq.initialize()));
      await mqs[0].enqueue("initialize-race-smoke");
    } finally {
      try {
        await mqs[0].drop();
      } catch {
        // Ignore cleanup errors to preserve original test failure context.
      }
      await Promise.all(sqls.map((sql) => sql.end()));
    }
  },
);

// Regression test for poll serialization ensuring no messages are lost.
// When multiple messages are enqueued BEFORE listen() starts, there are no
// NOTIFY signals to trigger immediate polling—the listener must discover
// all messages through its periodic poll cycle alone.
//
// This is a deterministic test: by inserting messages before listen() starts,
// we completely eliminate NOTIFY timing as a variable.  If poll() ever skips
// messages (e.g., due to incorrect serialization or debouncing), this test
// will fail consistently.
nodeTest(
  "PostgresMessageQueue processes pre-enqueued messages via polling",
  { skip: dbUrl == null },
  async () => {
    if (dbUrl == null) return; // Bun does not support skip option

    const tableName = getRandomKey("message");
    const channelName = getRandomKey("channel");

    const sql = postgres(dbUrl!);
    const mq = new PostgresMessageQueue(sql, {
      tableName,
      channelName,
      pollInterval: { milliseconds: 100 },
    });

    try {
      await mq.initialize();

      // Enqueue messages BEFORE starting the listener—no NOTIFY will be
      // received by the listener for these messages.
      const count = 20;
      for (let i = 0; i < count; i++) {
        await mq.enqueue(`pre-enqueued-${i}`);
      }

      // Now start listening—messages can only be found through polling
      const messages: string[] = [];
      const controller = new AbortController();

      const listening = mq.listen(
        (message: string) => {
          messages.push(message);
        },
        { signal: controller.signal },
      );

      // With pollInterval=100ms, 20 messages should be processed well
      // within 15 seconds even without NOTIFY
      const start = Date.now();
      while (messages.length < count && Date.now() - start < 15_000) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }

      deepStrictEqual(
        new Set(messages),
        new Set(Array.from({ length: count }, (_, i) => `pre-enqueued-${i}`)),
        `All ${count} pre-enqueued messages should be processed via polling`,
      );

      controller.abort();
      await listening;
    } finally {
      await mq.drop();
      await sql.end();
    }
  },
);

// Regression test for concurrent enqueue + listen not dropping messages.
// This test fires off multiple enqueue() calls concurrently while a listener
// is active.  Each enqueue sends a NOTIFY, creating a burst of notifications
// that exercises the poll serialization logic.
//
// With the old debouncing bug, concurrent NOTIFY handlers would set a
// "pollAgain" flag and return immediately without waiting for the actual
// poll to complete.  This could cause messages to be missed if the timing
// was wrong.  The promise-chain serialization ensures every NOTIFY results
// in an actual poll() execution.
nodeTest(
  "PostgresMessageQueue concurrent enqueue with active listener",
  { skip: dbUrl == null },
  async () => {
    if (dbUrl == null) return; // Bun does not support skip option

    const tableName = getRandomKey("message");
    const channelName = getRandomKey("channel");

    const sql = postgres(dbUrl!);
    const mq = new PostgresMessageQueue(sql, {
      tableName,
      channelName,
      pollInterval: { milliseconds: 100 },
    });

    try {
      await mq.initialize();

      const messages: string[] = [];
      const controller = new AbortController();

      const listening = mq.listen(
        (message: string) => {
          messages.push(message);
        },
        { signal: controller.signal },
      );

      // Wait for the listener to establish its LISTEN subscription
      await new Promise((resolve) => setTimeout(resolve, 1000));

      // Fire off many enqueue() calls concurrently—each one sends a
      // NOTIFY, creating a burst that stresses the serialization logic
      const count = 30;
      const enqueues: Promise<void>[] = [];
      for (let i = 0; i < count; i++) {
        enqueues.push(mq.enqueue(`concurrent-${i}`));
      }
      await Promise.all(enqueues);

      // Wait for all messages to be processed
      const start = Date.now();
      while (messages.length < count && Date.now() - start < 15_000) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }

      deepStrictEqual(
        new Set(messages),
        new Set(Array.from({ length: count }, (_, i) => `concurrent-${i}`)),
        `All ${count} concurrently enqueued messages should be processed`,
      );

      controller.abort();
      await listening;
    } finally {
      await mq.drop();
      await sql.end();
    }
  },
);

// Regression test for advisory lock leak due to connection pool.
//
// PostgreSQL advisory locks are session-level: pg_try_advisory_lock() binds
// the lock to the physical connection that runs the query.  The postgres.js
// driver uses a connection pool internally, so consecutive queries may run on
// *different* pooled connections.  When pg_try_advisory_lock() and
// pg_advisory_unlock() execute on different connections, the unlock silently
// fails (PostgreSQL WARNING: "you don't own a lock of type ExclusiveLock")
// and the lock leaks permanently, blocking all future processing for that
// ordering key.
//
// This test deterministically reproduces the bug by:
// 1. Enqueueing ordering key messages and processing them with a listener
//    while simultaneously saturating the connection pool with concurrent
//    queries, forcing the pool to rotate connections between the lock and
//    unlock calls.
// 2. After all messages are processed, explicitly checking that NO advisory
//    locks remain held for the ordering keys used.
//
// The pool saturation technique (concurrent pg_sleep queries) ensures that
// lock() and unlock() are almost always routed to different connections,
// making the test fail deterministically without the fix (sql.reserve()).
//
// See: https://github.com/fedify-dev/fedify/issues/538
nodeTest(
  "PostgresMessageQueue advisory lock not leaked across pooled connections",
  { skip: dbUrl == null },
  async () => {
    if (dbUrl == null) return; // Bun does not support skip option

    const tableName = getRandomKey("message");
    const channelName = getRandomKey("channel");

    // Use a SMALL pool (max: 3) so that concurrent pg_sleep queries can
    // easily saturate it and force connection rotation.
    const sql = postgres(dbUrl!, { max: 3 });
    const sqlCheck = postgres(dbUrl!);

    const mq = new PostgresMessageQueue(sql, {
      tableName,
      channelName,
      pollInterval: { milliseconds: 100 },
    });

    try {
      await mq.initialize();

      // Enqueue several messages with ordering keys.  Multiple messages per
      // key ensures the poll() loop calls lock→delete→unlock repeatedly.
      const keyA = "pool-leak-key-A";
      const keyB = "pool-leak-key-B";
      for (let i = 1; i <= 3; i++) {
        await mq.enqueue({ key: keyA, value: i }, { orderingKey: keyA });
        await mq.enqueue({ key: keyB, value: i }, { orderingKey: keyB });
      }

      const processed: { key: string | null; value: number }[] = [];
      const controller = new AbortController();

      // Start a listener that processes messages while we saturate the pool.
      const listening = mq.listen(
        (msg: { key: string | null; value: number }) => {
          processed.push(msg);
        },
        { signal: controller.signal },
      );

      // Continuously saturate the connection pool with concurrent queries.
      // This forces postgres.js to use all available pooled connections,
      // making it highly likely that the advisory lock and unlock queries
      // land on different connections.
      let saturating = true;
      const saturate = async () => {
        while (saturating) {
          try {
            await Promise.all([
              sql`SELECT pg_sleep(0.01)`,
              sql`SELECT pg_sleep(0.01)`,
            ]);
          } catch {
            // Ignore errors from pool closing
            break;
          }
        }
      };
      const saturationTask = saturate();

      // Wait for all 6 messages to be processed
      const start = Date.now();
      while (processed.length < 6 && Date.now() - start < 15_000) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }

      saturating = false;
      controller.abort();
      await listening;
      await saturationTask;

      deepStrictEqual(
        processed.length,
        6,
        "All 6 messages should be processed",
      );

      // THE KEY ASSERTION: verify that no advisory locks remain held.
      // If the lock leaked (lock/unlock on different pooled connections),
      // pg_try_advisory_lock from a separate session will return false.
      const relation = await getQueueRelation(sqlCheck, tableName);
      for (const key of [keyA, keyB]) {
        const lockResult = await sqlCheck`
          SELECT pg_try_advisory_lock(
            hashtext(${relation}),
            hashtext(${key})
          ) AS acquired
        `;
        deepStrictEqual(
          lockResult[0].acquired,
          true,
          `Advisory lock for ordering key "${key}" should be fully released ` +
            "(leaked lock indicates lock/unlock ran on different pooled " +
            "connections)",
        );
        // Release the lock we just acquired for the check
        await sqlCheck`
          SELECT pg_advisory_unlock(
            hashtext(${relation}),
            hashtext(${key})
          )
        `;
      }
    } finally {
      await mq.drop();
      await sql.end();
      await sqlCheck.end();
    }
  },
);

// Regression test for delayed NOTIFY timeout handle retention.
//
// If fired timeout handles are not removed from the internal `timeouts` set,
// abort cleanup calls clearTimeout() for already-fired handles, and the set can
// grow monotonically under delayed retry traffic.
//
// See: https://github.com/fedify-dev/fedify/issues/570
nodeTest(
  "PostgresMessageQueue removes fired delayed timeouts from tracking set",
  { skip: dbUrl == null, concurrency: false },
  async () => {
    if (dbUrl == null) return; // Bun does not support skip option

    const tableName = getRandomKey("message");
    const channelName = getRandomKey("channel");
    const delayMs = 50;
    const messageCount = 20;

    const sql = postgres(dbUrl!);
    const mq = new PostgresMessageQueue(sql, {
      tableName,
      channelName,
      pollInterval: { milliseconds: 100 },
    });

    type TimeoutCallback = Parameters<typeof setTimeout>[0];
    type TimeoutHandle = ReturnType<typeof setTimeout>;
    type ClearTimeoutHandle = Parameters<typeof clearTimeout>[0];

    const originalSetTimeout = globalThis.setTimeout;
    const originalClearTimeout = globalThis.clearTimeout;
    const callOriginalSetTimeout = originalSetTimeout as (
      callback: TimeoutCallback,
      timeout?: number,
      ...args: unknown[]
    ) => TimeoutHandle;
    const callOriginalClearTimeout = originalClearTimeout as (
      handle?: ClearTimeoutHandle,
    ) => void;

    const delayedHandles = new Set<TimeoutHandle>();
    const firedDelayedHandles = new Set<TimeoutHandle>();
    let clearedFiredDelayedHandles = 0;

    globalThis.setTimeout = ((
      callback: TimeoutCallback,
      timeout?: number,
      ...args: unknown[]
    ): TimeoutHandle => {
      if (timeout !== delayMs) {
        return callOriginalSetTimeout(callback, timeout, ...args);
      }
      const wrapped = (...wrappedArgs: unknown[]) => {
        firedDelayedHandles.add(handle);
        if (typeof callback === "function") {
          return (callback as (...args: unknown[]) => void)(...wrappedArgs);
        }
      };
      const handle = callOriginalSetTimeout(wrapped, timeout, ...args);
      delayedHandles.add(handle);
      return handle;
    }) as typeof setTimeout;

    globalThis.clearTimeout = ((handle?: ClearTimeoutHandle) => {
      const timeoutHandle = handle as TimeoutHandle;
      if (
        delayedHandles.has(timeoutHandle) &&
        firedDelayedHandles.has(timeoutHandle)
      ) {
        clearedFiredDelayedHandles++;
      }
      return callOriginalClearTimeout(handle);
    }) as typeof clearTimeout;

    try {
      await mq.initialize();

      const controller = new AbortController();
      const received: number[] = [];
      const listening = mq.listen(
        (message: number) => {
          received.push(message);
          if (received.length >= messageCount) controller.abort();
        },
        { signal: controller.signal },
      );

      // Give LISTEN subscription a brief moment to become active.
      await new Promise((resolve) => {
        originalSetTimeout(resolve, 200);
      });

      for (let i = 0; i < messageCount; i++) {
        await mq.enqueue(i, {
          delay: Temporal.Duration.from({ milliseconds: delayMs }),
        });
      }

      const start = Date.now();
      while (received.length < messageCount && Date.now() - start < 15_000) {
        await new Promise((resolve) => {
          originalSetTimeout(resolve, 50);
        });
      }
      if (!controller.signal.aborted) controller.abort();
      await listening;

      deepStrictEqual(
        received.length,
        messageCount,
        `All ${messageCount} delayed messages should be processed`,
      );
      deepStrictEqual(
        clearedFiredDelayedHandles,
        0,
        "Abort cleanup should not clear already-fired delayed timeout handles",
      );
    } finally {
      globalThis.setTimeout = originalSetTimeout;
      globalThis.clearTimeout = originalClearTimeout;
      await mq.drop();
      await sql.end();
    }
  },
);

// Regression test for unhandled rejection in onsubscribe poll.
//
// If handler throws during the initial poll triggered by LISTEN subscription,
// listen() must continue running and process subsequent messages.
//
// See: https://github.com/fedify-dev/fedify/issues/581
nodeTest(
  "PostgresMessageQueue survives handler error during subscribe poll",
  { skip: dbUrl == null },
  async () => {
    if (dbUrl == null) return; // Bun does not support skip option

    const tableName = getRandomKey("message");
    const channelName = getRandomKey("channel");

    const sql = postgres(dbUrl!);
    const mq = new PostgresMessageQueue(sql, {
      tableName,
      channelName,
      pollInterval: { milliseconds: 80 },
    });

    try {
      await mq.initialize();
      // Pre-enqueue to ensure the first handler invocation happens in
      // the subscribe-triggered initial poll.
      await mq.enqueue(1);

      let threwOnFirstMessage = false;
      let processedSecondMessage = false;
      const controller = new AbortController();
      const listening = mq.listen(
        (message: number) => {
          if (message === 1 && !threwOnFirstMessage) {
            threwOnFirstMessage = true;
            throw new Error("test: first subscribe poll handler failure");
          }
          if (message === 2) {
            processedSecondMessage = true;
            controller.abort();
          }
        },
        { signal: controller.signal },
      );

      const firstStart = Date.now();
      while (!threwOnFirstMessage && Date.now() - firstStart < 10_000) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      deepStrictEqual(
        threwOnFirstMessage,
        true,
        "First pre-enqueued message should trigger a handler error",
      );

      await mq.enqueue(2);
      const secondStart = Date.now();
      while (!processedSecondMessage && Date.now() - secondStart < 10_000) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      deepStrictEqual(
        processedSecondMessage,
        true,
        "Listener should continue and process messages after subscribe poll failure",
      );

      if (!controller.signal.aborted) controller.abort();
      await listening;
    } finally {
      await mq.drop();
      await sql.end();
    }
  },
);

// Regression test for unhandled rejection in fallback interval poll.
//
// If poll() throws during periodic polling (without NOTIFY), listener must
// remain alive and retry on the next interval.
//
// See: https://github.com/fedify-dev/fedify/issues/581
nodeTest(
  "PostgresMessageQueue survives handler error during interval poll",
  { skip: dbUrl == null },
  async () => {
    if (dbUrl == null) return; // Bun does not support skip option

    const tableName = getRandomKey("message");
    const channelName = getRandomKey("channel");

    const sql = postgres(dbUrl!);
    const mq = new PostgresMessageQueue(sql, {
      tableName,
      channelName,
      pollInterval: { milliseconds: 80 },
    });

    try {
      await mq.initialize();

      let threwOnFirstMessage = false;
      let processedSecondMessage = false;
      const controller = new AbortController();
      const listening = mq.listen(
        (message: number) => {
          if (message === 1 && !threwOnFirstMessage) {
            threwOnFirstMessage = true;
            throw new Error("test: first interval poll handler failure");
          }
          if (message === 2) {
            processedSecondMessage = true;
            controller.abort();
          }
        },
        { signal: controller.signal },
      );

      // Ensure initial subscribe poll has run before inserting direct rows.
      await new Promise((resolve) => setTimeout(resolve, 200));

      // Insert directly to avoid NOTIFY; processing must happen via interval poll.
      await sql`
        INSERT INTO ${sql(tableName)} (message, delay, ordering_key)
        VALUES ('1'::jsonb, '0 seconds'::interval, NULL)
      `;
      const firstStart = Date.now();
      while (!threwOnFirstMessage && Date.now() - firstStart < 10_000) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      deepStrictEqual(
        threwOnFirstMessage,
        true,
        "First directly inserted message should trigger a handler error",
      );

      await sql`
        INSERT INTO ${sql(tableName)} (message, delay, ordering_key)
        VALUES ('2'::jsonb, '0 seconds'::interval, NULL)
      `;
      const secondStart = Date.now();
      while (!processedSecondMessage && Date.now() - secondStart < 10_000) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      deepStrictEqual(
        processedSecondMessage,
        true,
        "Listener should continue and process later interval-polled messages",
      );

      if (!controller.signal.aborted) controller.abort();
      await listening;
    } finally {
      await mq.drop();
      await sql.end();
    }
  },
);

// Regression test for missing created index used by dequeue query ordering.
//
// See: https://github.com/fedify-dev/fedify/issues/581
nodeTest(
  "PostgresMessageQueue initialize creates created and ready indexes",
  { skip: dbUrl == null },
  async () => {
    if (dbUrl == null) return; // Bun does not support skip option

    const tableName = getRandomKey("message");
    const channelName = getRandomKey("channel");

    const sql = postgres(dbUrl!);
    const mq = new PostgresMessageQueue(sql, { tableName, channelName });

    try {
      await mq.initialize();

      const rows = await sql`
        SELECT indexname, indexdef
        FROM pg_indexes
        WHERE schemaname = current_schema()
          AND tablename = ${tableName}
      `;
      const hasCreatedIndex = rows.some(
        (row) =>
          row.indexname.startsWith("idx_fedify_mq_created_") &&
          row.indexdef.includes("(created)"),
      );
      deepStrictEqual(
        hasCreatedIndex,
        true,
        "initialize() should create an index on the created column",
      );
      strictEqual(
        rows.some((row) => row.indexname.startsWith("idx_fedify_mq_ready_")),
        true,
        "initialize() should index readiness for elapsed delays",
      );
    } finally {
      await mq.drop();
      await sql.end();
    }
  },
);

// Regression test for the driver JSON serialization probe being skipped
// together with the schema DDL when `initialized: true` is passed.
//
// `#doInitialize()` does two unrelated things: it runs the DDL, and it sets
// `#driverSerializesJson` from the `driverSerializesJson()` probe.  Because
// `initialized: true` made `initialize()` return before any of it ran, the
// probe was skipped as well and the flag stayed `false`, so `#json()` called
// `JSON.stringify()` before handing the value to postgres.js, which serialized
// it a second time.  The message was stored as a JSONB string instead of a
// JSONB object, and a listener then received a string with no recognizable
// task type and dropped the work silently.
//
// See: https://github.com/fedify-dev/fedify/issues/1014
nodeTest(
  "PostgresMessageQueue stores JSONB objects when initialized is true",
  { skip: dbUrl == null },
  async () => {
    if (dbUrl == null) return; // Bun does not support skip option

    const tableName = getRandomKey("message");
    const channelName = getRandomKey("channel");

    const sql = postgres(dbUrl!);
    const mq = new PostgresMessageQueue(sql, {
      tableName,
      channelName,
      initialized: true,
    });

    try {
      // Create the table up front, which is the situation `initialized: true`
      // describes.  The DDL is the same one `initialize()` would have run.
      await sql`
        CREATE TABLE IF NOT EXISTS ${sql(tableName)} (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          message jsonb NOT NULL,
          delay interval DEFAULT '0 seconds',
          created timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
          ordering_key text
        );
      `;

      const message = { type: "inbox", payload: { id: "example" } };
      await mq.enqueue(message);

      const [row] = await sql`
        SELECT message, jsonb_typeof(message) AS json_type
        FROM ${sql(tableName)}
      `;
      deepStrictEqual(
        row.json_type,
        "object",
        "initialized: true should still store the message as a JSONB object",
      );
      deepStrictEqual(
        row.message,
        message,
        "the stored message should round-trip as the original object",
      );
    } finally {
      await mq.drop();
      await sql.end();
    }
  },
);

// The other half of the same contract: running the probe unconditionally must
// not drag the DDL along with it.  If `initialized: true` ever starts creating
// the table again, callers that pass it precisely because they manage their own
// schema would silently get a table they did not ask for, so the missing table
// has to surface as an error instead.
nodeTest(
  "PostgresMessageQueue initialized true still skips the schema DDL",
  { skip: dbUrl == null },
  async () => {
    if (dbUrl == null) return; // Bun does not support skip option

    const tableName = getRandomKey("message");
    const channelName = getRandomKey("channel");

    const sql = postgres(dbUrl!);
    const mq = new PostgresMessageQueue(sql, {
      tableName,
      channelName,
      initialized: true,
    });

    try {
      // The table is deliberately never created.
      await rejects(
        () => mq.enqueue({ type: "inbox" }),
        (error: unknown) =>
          error instanceof postgres.PostgresError && error.code === "42P01",
        "initialized: true should not create the table on its own",
      );

      const rows = await sql`
        SELECT 1
        FROM pg_tables
        WHERE schemaname = current_schema()
          AND tablename = ${tableName}
      `;
      deepStrictEqual(rows.length, 0, "no table should have been created");
    } finally {
      await mq.drop();
      await sql.end();
    }
  },
);

// Regression test for unhandled Temporal.Duration.from() error in NOTIFY
// callback crashing the process.
//
// When the NOTIFY payload is malformed (e.g., empty string or invalid duration
// format), Temporal.Duration.from() throws a RangeError.  Without a try-catch,
// this error propagates as an unhandled promise rejection through the postgres
// driver's NotificationResponse handler, crashing the entire process.
//
// This test sends a malformed NOTIFY payload directly via SQL, then verifies
// that the listener survives and continues to process subsequent messages.
//
// See: https://github.com/fedify-dev/fedify/issues/594
nodeTest(
  "PostgresMessageQueue survives malformed NOTIFY payload",
  { skip: dbUrl == null },
  async () => {
    if (dbUrl == null) return; // Bun does not support skip option

    const tableName = getRandomKey("message");
    const channelName = getRandomKey("channel");

    const sql = postgres(dbUrl!);
    const mq = new PostgresMessageQueue(sql, {
      tableName,
      channelName,
      pollInterval: { milliseconds: 100 },
    });

    try {
      await mq.initialize();

      const messages: string[] = [];
      const controller = new AbortController();

      const listening = mq.listen(
        (message: string) => {
          messages.push(message);
        },
        { signal: controller.signal },
      );

      // Wait for the LISTEN subscription to become active
      await new Promise((resolve) => setTimeout(resolve, 500));

      // Send malformed NOTIFY payloads that will cause
      // Temporal.Duration.from() to throw a RangeError
      await sql`SELECT pg_notify(${channelName}, '')`;
      await sql`SELECT pg_notify(${channelName}, 'not-a-duration')`;
      await sql`SELECT pg_notify(${channelName}, '!!!')`;

      // Give the listener time to process (and survive) the bad payloads
      await new Promise((resolve) => setTimeout(resolve, 500));

      // Now enqueue a real message and verify the listener is still alive
      await mq.enqueue("after-malformed");

      const start = Date.now();
      while (messages.length < 1 && Date.now() - start < 10_000) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }

      deepStrictEqual(
        messages,
        ["after-malformed"],
        "Listener should survive malformed NOTIFY payloads and continue " +
          "processing subsequent messages",
      );

      controller.abort();
      await listening;
    } finally {
      await mq.drop();
      await sql.end();
    }
  },
);

// Regression test for serializedPoll permanently stalling when handler hangs.
//
// In PostgresMessageQueue.listen(), the serializedPoll mechanism chains every
// poll() invocation onto a single promise (pollLock).  If a poll() call never
// resolves—because the message handler hangs indefinitely on a network request
// or other I/O—then all subsequent poll() invocations are chained onto the
// pending promise and also never execute, permanently halting all message
// processing.
//
// This test verifies that with handlerTimeout configured, the queue stops
// waiting for a hung handler, allowing the poll loop to recover and process
// subsequent messages.  The timeout does not terminate the handler.
//
// See: https://github.com/fedify-dev/fedify/issues/595
nodeTest(
  "PostgresMessageQueue continues processing when handler hangs (no ordering key)",
  { skip: dbUrl == null },
  async () => {
    if (dbUrl == null) return; // Bun does not support skip option

    const tableName = getRandomKey("message");
    const channelName = getRandomKey("channel");

    const sql = postgres(dbUrl!);
    const mq = new PostgresMessageQueue(sql, {
      tableName,
      channelName,
      pollInterval: { milliseconds: 100 },
      handlerTimeout: { seconds: 1 },
    });

    try {
      await mq.initialize();

      // Enqueue two messages—the handler will hang on the first one
      await mq.enqueue("hang");
      await mq.enqueue("normal");

      const processed: string[] = [];
      const controller = new AbortController();

      const listening = mq.listen(
        async (message: string) => {
          if (message === "hang") {
            // Simulate a handler that hangs forever (e.g., unresponsive
            // remote server)
            await new Promise(() => {}); // never resolves
          }
          processed.push(message);
        },
        { signal: controller.signal },
      );

      // Wait for the second message to be processed.
      // Without the timeout fix, this would hang forever because the first
      // handler never completes and serializedPoll blocks all subsequent
      // polls.
      const start = Date.now();
      while (!processed.includes("normal") && Date.now() - start < 15_000) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }

      deepStrictEqual(
        processed.includes("normal"),
        true,
        "Second message should be processed despite first handler hanging",
      );

      controller.abort();
      await listening;
    } finally {
      await mq.drop();
      await sql.end();
    }
  },
);

// Regression test for serializedPoll stalling with ordering key messages.
//
// Same issue as above, but for messages with ordering keys.  This also verifies
// that the advisory lock and reserved connection are properly released when the
// handler times out, so subsequent messages with the same ordering key can be
// processed.
//
// See: https://github.com/fedify-dev/fedify/issues/595
nodeTest(
  "PostgresMessageQueue continues processing when handler hangs (ordering key)",
  { skip: dbUrl == null },
  async () => {
    if (dbUrl == null) return; // Bun does not support skip option

    const tableName = getRandomKey("message");
    const channelName = getRandomKey("channel");

    const sql = postgres(dbUrl!);
    const sqlCheck = postgres(dbUrl!);
    const mq = new PostgresMessageQueue(sql, {
      tableName,
      channelName,
      pollInterval: { milliseconds: 100 },
      handlerTimeout: { seconds: 1 },
    });

    const orderingKey = "hang-test-key";

    try {
      await mq.initialize();

      // Enqueue two messages with the same ordering key
      await mq.enqueue("hang", { orderingKey });
      await mq.enqueue("normal", { orderingKey });

      const processed: string[] = [];
      const controller = new AbortController();

      const listening = mq.listen(
        async (message: string) => {
          if (message === "hang") {
            await new Promise(() => {}); // never resolves
          }
          processed.push(message);
        },
        { signal: controller.signal },
      );

      // Wait for the second message to be processed
      const start = Date.now();
      while (!processed.includes("normal") && Date.now() - start < 15_000) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }

      deepStrictEqual(
        processed.includes("normal"),
        true,
        "Second message should be processed despite first handler hanging " +
          "(ordering key)",
      );

      controller.abort();
      await listening;

      // Verify advisory lock was released after timeout
      const relation = await getQueueRelation(sqlCheck, tableName);
      const lockResult = await sqlCheck`
        SELECT pg_try_advisory_lock(
          hashtext(${relation}),
          hashtext(${orderingKey})
        ) AS acquired
      `;
      deepStrictEqual(
        lockResult[0].acquired,
        true,
        "Advisory lock should be released after handler timeout",
      );
      if (lockResult[0].acquired) {
        await sqlCheck`
          SELECT pg_advisory_unlock(
            hashtext(${relation}),
            hashtext(${orderingKey})
          )
        `;
      }
    } finally {
      await mq.drop();
      await sql.end();
      await sqlCheck.end();
    }
  },
);

// cspell: ignore sqls

for (const orderingKey of [undefined, "actor"]) {
  for (const mode of ["direct", "parallel"]) {
    nodeTest(
      `PostgresMessageQueue recovers a ${mode} worker's unfinished ${
        orderingKey ? "ordered" : "unordered"
      } job`,
      { skip: dbUrl == null },
      async () => {
        if (dbUrl == null) return;
        const tableName = getRandomKey("message");
        const sql = postgres(dbUrl, { max: 1 });
        const mq = new PostgresMessageQueue(sql, {
          tableName,
          channelName: tableName,
          pollInterval: { milliseconds: 30 },
        });
        const worker = fileURLToPath(
          new URL("./mq-worker.test.ts", import.meta.url),
        );
        const args =
          "Deno" in globalThis
            ? ["run", "--allow-env", "--allow-net", worker]
            : "Bun" in globalThis
              ? [worker]
              : ["--experimental-transform-types", worker];
        const controller = new AbortController();
        try {
          await mq.enqueue("interrupted", { orderingKey });
          const child = spawn(
            process.execPath,
            [...args, "fedify-postgres-crash-test", tableName, mode],
            {
              env: { POSTGRES_URL: dbUrl },
              stdio: ["ignore", "pipe", "inherit"],
            },
          );
          const exited = once(child, "exit");
          // Observe errors from spawn even if it fails before emitting output.
          void exited.catch(() => {});
          let output = "";
          const entered = Promise.withResolvers<void>();
          child.stdout.on("data", (chunk) => {
            output += chunk;
            if (output.includes("handler entered\n")) entered.resolve();
          });
          const watchdog = setTimeout(
            () =>
              entered.reject(new Error("The worker did not enter its handler")),
            10_000,
          );
          try {
            await Promise.race([
              entered.promise,
              exited.then(() => {
                throw new Error(
                  "The worker stopped before entering its handler",
                );
              }),
            ]);
          } finally {
            clearTimeout(watchdog);
            child.kill("SIGKILL");
            await exited;
          }

          const rows = await sql`SELECT message FROM ${sql(tableName)}`;
          deepStrictEqual([...rows], [{ message: "interrupted" }]);
          // Make this particular lease expire shortly so the real polling
          // path observes its expiration without a minute-long runtime test.
          await sql`
            UPDATE ${sql(tableName)}
            SET lease_until = statement_timestamp() + interval '120 milliseconds'
          `;
          const recovered: unknown[] = [];
          const timeout = setTimeout(() => controller.abort(), 5000);
          try {
            await mq.listen(
              async (message) => {
                recovered.push(message);
                // The handler shares a single connection with the listener.
                if (message === "interrupted") {
                  await mq.enqueue("follow-up", { orderingKey });
                } else {
                  controller.abort();
                }
              },
              { signal: controller.signal },
            );
          } finally {
            clearTimeout(timeout);
          }
          deepStrictEqual(recovered, ["interrupted", "follow-up"]);
          strictEqual((await sql`SELECT id FROM ${sql(tableName)}`).length, 0);
        } finally {
          await mq.drop();
          await sql.end();
        }
      },
    );
  }
}

for (const [label, handlerTimeout] of [
  ["the default timeout", undefined],
  ["no timeout", { seconds: 0 }],
] as const) {
  nodeTest(
    `ParallelMessageQueue stops waiting for a PostgreSQL handler on abort with ${label}`,
    { skip: dbUrl == null },
    async () => {
      if (dbUrl == null) return;
      const tableName = getRandomKey("message");
      const sql = postgres(dbUrl);
      const queue = new PostgresMessageQueue(sql, {
        tableName,
        channelName: tableName,
        handlerTimeout,
      });
      const controller = new AbortController();
      const entered = Promise.withResolvers<void>();
      const finish = Promise.withResolvers<void>();
      let listening: Promise<void> | undefined;
      try {
        await queue.enqueue("job", { orderingKey: "actor" });
        const timedOut = once(AbortSignal.timeout(5000), "abort").then(() => {
          throw new Error("The PostgreSQL listener stayed pending");
        });
        listening = new ParallelMessageQueue(queue, 1).listen(() => {
          entered.resolve();
          return finish.promise;
        }, controller);
        await Promise.race([entered.promise, listening, timedOut]);
        controller.abort();
        await Promise.race([listening, timedOut]);

        const readLease = () =>
          sql`
          SELECT message, lease_token IS NOT NULL
            AND lease_until > clock_timestamp() AS leased
          FROM ${sql(tableName)}
        `;
        const leased = [{ message: "job", leased: true }];
        deepStrictEqual([...(await readLease())], leased);
        const begin = sql.begin.bind(sql);
        let transactions = 0;
        sql.begin = ((...args: Parameters<typeof sql.begin>) => {
          transactions++;
          return begin(...args);
        }) as typeof sql.begin;
        finish.resolve();
        await setImmediate();
        strictEqual(transactions, 0, "late completion submitted a lease write");
        deepStrictEqual([...(await readLease())], leased);
      } finally {
        controller.abort();
        finish.resolve();
        await Promise.allSettled([listening]);
        await queue.drop();
        await sql.end();
      }
    },
  );
}

nodeTest(
  "PostgresMessageQueue renews a live lease and fences acknowledgment after reclamation",
  { skip: dbUrl == null },
  async () => {
    if (dbUrl == null) return;
    const tableName = getRandomKey("message");
    const sql = postgres(dbUrl, { max: 2 });
    const options = {
      tableName,
      channelName: tableName,
      handlerTimeout: { seconds: 0 },
      pollInterval: { milliseconds: 100 },
    };
    const first = new PostgresMessageQueue(sql, options);
    const second = new PostgresMessageQueue(sql, {
      ...options,
      initialized: true,
    });
    const firstController = new AbortController();
    const secondController = new AbortController();
    const firstEntered = Promise.withResolvers<string>();
    const secondEntered = Promise.withResolvers<string>();
    const finishFirst = Promise.withResolvers<void>();
    const finishSecond = Promise.withResolvers<void>();
    const listeners: Promise<void>[] = [];
    const readLease = async () => {
      const [row] = await sql<
        {
          lease_token: string;
          lease_until: Date;
          observed_at: Date;
        }[]
      >`
        SELECT lease_token, lease_until, clock_timestamp() AS observed_at
        FROM ${sql(tableName)}
      `;
      return row;
    };
    const waitForHandler = async (
      entered: Promise<string>,
      listening: Promise<void>,
    ) => {
      const timeout = AbortSignal.timeout(5000);
      await Promise.race([
        entered.then((message) => strictEqual(message, "job")),
        listening.then(() => {
          throw new Error("Listener stopped before receiving the job");
        }),
        new Promise<never>((_, reject) => {
          timeout.addEventListener(
            "abort",
            () => reject(new Error("Worker did not receive the job")),
            { once: true },
          );
        }),
      ]);
    };
    try {
      await first.enqueue("job", { orderingKey: "actor" });
      const original = first.listen(
        async (message: string) => {
          firstEntered.resolve(message);
          await finishFirst.promise;
        },
        { signal: firstController.signal },
      );
      listeners.push(original);
      await waitForHandler(firstEntered.promise, original);

      const initial = await readLease();
      const replacement = second.listen(
        async (message: string) => {
          secondEntered.resolve(message);
          await finishSecond.promise;
        },
        { signal: secondController.signal },
      );
      listeners.push(replacement);
      void replacement.catch(() => {});
      // Move the first deadline close to the first scheduled renewal so
      // losing the lease would let the other worker claim it in this test.
      const [shortened] = await sql<{ lease_until: Date }[]>`
        UPDATE ${sql(tableName)}
        SET lease_until = clock_timestamp() + interval '25 seconds'
        RETURNING lease_until
      `;
      const renewalDeadline = Date.now() + 30_000;
      let renewed = await readLease();
      while (
        renewed.observed_at < shortened.lease_until &&
        Date.now() < renewalDeadline
      ) {
        await new Promise((resolve) => setTimeout(resolve, 200));
        renewed = await readLease();
      }
      strictEqual(renewed.observed_at >= shortened.lease_until, true);
      strictEqual(renewed.lease_token, initial.lease_token);
      strictEqual(
        renewed.lease_until > shortened.lease_until,
        true,
        "a running handler must extend its lease",
      );

      // Expire only this row while the first handler is still alive.
      await sql`UPDATE ${sql(tableName)} SET lease_until = clock_timestamp()`;
      await waitForHandler(secondEntered.promise, replacement);
      const reclaimed = await readLease();
      notStrictEqual(reclaimed.lease_token, initial.lease_token);

      firstController.abort();
      finishFirst.resolve();
      await original;
      strictEqual(
        (await readLease())?.lease_token,
        reclaimed.lease_token,
        "the previous handler must leave the replacement worker's claim intact",
      );

      secondController.abort();
      finishSecond.resolve();
      await replacement;
      strictEqual(await readLease(), undefined);
    } finally {
      firstController.abort();
      secondController.abort();
      finishFirst.resolve();
      finishSecond.resolve();
      await Promise.allSettled(listeners);
      await first.drop();
      await sql.end();
    }
  },
);

for (const [label, transform] of [
  ["default", undefined],
  ["camel", postgres.camel],
  ["copied rows", { row: { from: (row: object) => ({ ...row }) } }],
] as const) {
  nodeTest(
    `PostgresMessageQueue acknowledges a late success after another job with the same key runs (${label})`,
    { skip: dbUrl == null },
    async () => {
      if (dbUrl == null) return;
      const tableName = getRandomKey(transform ? "camelQueue" : "message");
      const sql = postgres(dbUrl, { transform });
      const mq = new PostgresMessageQueue(sql, {
        tableName,
        channelName: tableName,
        handlerTimeout: { seconds: 1 },
        pollInterval: { milliseconds: 30 },
      });
      const controller = new AbortController();
      const followUp = Promise.withResolvers<void>();
      const finishLate = Promise.withResolvers<void>();
      let listening: Promise<void> | undefined;
      let lateRuns = 0;
      let unorderedRuns = 0;
      try {
        const orderingKey = "actor";
        await mq.enqueue("unordered");
        await mq.enqueue("late", { orderingKey });
        await mq.enqueue("follow-up", { orderingKey });
        const signal = AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(5000),
        ]);
        listening = mq.listen(
          (message: string) => {
            if (message === "late") {
              lateRuns++;
              return finishLate.promise;
            }
            if (message === "unordered") unorderedRuns++;
            if (message === "follow-up") followUp.resolve();
          },
          { signal },
        );
        await Promise.race([
          followUp.promise,
          listening.then(() => {
            throw new Error("The next job did not run after the timeout");
          }),
        ]);
        strictEqual(unorderedRuns, 1);
        strictEqual(lateRuns, 1);
        finishLate.resolve();

        while (!signal.aborted) {
          const rows = await sql`SELECT id FROM ${sql(tableName)}`;
          if (rows.length === 0) break;
          await new Promise((resolve) => setTimeout(resolve, 30));
        }
        strictEqual((await sql`SELECT id FROM ${sql(tableName)}`).length, 0);
        strictEqual(lateRuns, 1);
      } finally {
        controller.abort();
        finishLate.resolve();
        await Promise.allSettled([listening]);
        await mq.drop();
        await sql.end();
      }
    },
  );
}

nodeTest(
  "PostgresMessageQueue abandons a timeout deferral queued for a connection",
  { skip: dbUrl == null, concurrency: false },
  async () => {
    if (dbUrl == null) return;
    const tableName = getRandomKey("message");
    const sql = postgres(dbUrl, { max: 1 });
    const queue = new PostgresMessageQueue(sql, {
      tableName,
      channelName: tableName,
      handlerTimeout: { milliseconds: 31 },
    });
    const controller = new AbortController();
    const holding = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const deferring = Promise.withResolvers<void>();
    let listening: Promise<void> | undefined;
    const begin = sql.begin.bind(sql);
    let held: Promise<unknown> | undefined;
    try {
      await queue.enqueue("blocked");
      // Observe the deferral being handed to the real one-connection pool.
      sql.begin = ((...args: Parameters<typeof sql.begin>) => {
        deferring.resolve();
        return begin(...args);
      }) as typeof sql.begin;
      listening = queue.listen(
        async () => {
          held = begin(async () => {
            holding.resolve();
            await release.promise;
          });
          await held;
        },
        { signal: controller.signal },
      );
      const neverStarted = listening.then(() => {
        throw new Error("Listener stopped before attempting the deferral");
      });
      const setupTimeout = once(AbortSignal.timeout(5000), "abort").then(() => {
        throw new Error(
          "The handler did not hold a connection for the deferral",
        );
      });
      await Promise.race([holding.promise, neverStarted, setupTimeout]);
      await Promise.race([deferring.promise, neverStarted, setupTimeout]);
      controller.abort();
      await Promise.race([
        listening,
        once(AbortSignal.timeout(1000), "abort").then(() => {
          throw new Error("Shutdown waited for the handler's connection");
        }),
      ]);
      release.resolve();
      await held;
      const [{ leased }] = await sql<{ leased: boolean }[]>`
        SELECT lease_token IS NOT NULL AS leased FROM ${sql(tableName)}
      `;
      strictEqual(
        leased,
        true,
        "the abandoned transaction must not defer the job",
      );
    } finally {
      controller.abort();
      release.resolve();
      await Promise.allSettled([listening, held]);
      await queue.drop();
      await sql.end();
    }
  },
);

nodeTest(
  "PostgresMessageQueue rolls back a blocked deferral before shutdown returns",
  { skip: dbUrl == null, concurrency: false },
  async () => {
    if (dbUrl == null) return;
    const tableName = getRandomKey("message");
    const deferring = Promise.withResolvers<void>();
    const handlerTimeoutMs = 1234;
    const timeoutReady = Promise.withResolvers<() => void>();
    const originalSetTimeout = globalThis.setTimeout;
    const callOriginalSetTimeout = originalSetTimeout as (
      callback: Parameters<typeof setTimeout>[0],
      timeout?: number,
      ...args: unknown[]
    ) => ReturnType<typeof setTimeout>;
    const sql = postgres(dbUrl, {
      max: 1,
      debug(_connection, query) {
        if (query.includes("RETURNING lease_until::text")) deferring.resolve();
      },
    });
    const blocker = postgres(dbUrl);
    const mq = new PostgresMessageQueue(sql, {
      tableName,
      channelName: tableName,
      handlerTimeout: { milliseconds: handlerTimeoutMs },
    });
    const controller = new AbortController();
    const finish = Promise.withResolvers<void>();
    const locked = Promise.withResolvers<void>();
    const unlock = Promise.withResolvers<void>();
    let listening: Promise<void> | undefined;
    let blocking: Promise<void> | undefined;
    try {
      await mq.enqueue("blocked");
      // Hold the handler's timer until the separate transaction owns the
      // row lock.  All other timers keep running on the real clock.
      globalThis.setTimeout = ((
        callback: Parameters<typeof setTimeout>[0],
        timeout?: number,
        ...args: unknown[]
      ) => {
        if (timeout !== handlerTimeoutMs || typeof callback !== "function") {
          return callOriginalSetTimeout(callback, timeout, ...args);
        }
        const handle = originalSetTimeout(() => {}, 60_000);
        timeoutReady.resolve(() => {
          clearTimeout(handle);
          (callback as (...args: unknown[]) => void)(...args);
        });
        return handle;
      }) as typeof globalThis.setTimeout;
      listening = mq.listen(() => finish.promise, {
        signal: AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(12_000),
        ]),
      });
      const stopped = listening.then(() => {
        throw new Error("Listener stopped before attempting the deferral");
      });
      const fireTimeout = await Promise.race([timeoutReady.promise, stopped]);
      globalThis.setTimeout = originalSetTimeout;
      blocking = blocker.begin(async (connection) => {
        const tx = connection as unknown as postgres.Sql;
        await tx`SELECT id FROM ${tx(tableName)} FOR UPDATE`;
        locked.resolve();
        await unlock.promise;
      });
      await Promise.race([locked.promise, blocking, stopped]);
      fireTimeout();
      await Promise.race([deferring.promise, stopped]);
      controller.abort();
      finish.resolve();
      await listening;
      unlock.resolve();
      await blocking;

      // With a one-connection pool this runs after any detached deferral.
      const [{ leased }] = await sql<{ leased: boolean }[]>`
        SELECT lease_token IS NOT NULL AS leased FROM ${sql(tableName)}
      `;
      strictEqual(leased, true, "the timed-out write must roll back");
    } finally {
      globalThis.setTimeout = originalSetTimeout;
      controller.abort();
      finish.resolve();
      unlock.resolve();
      await Promise.allSettled([listening, blocking]);
      await mq.drop();
      await Promise.all([sql.end(), blocker.end()]);
    }
  },
);

nodeTest(
  "PostgresMessageQueue uses the current relation when listening again",
  { skip: dbUrl == null },
  async () => {
    if (dbUrl == null) return;
    // The relation name collides with the pg_catalog text type.
    const schema = getRandomKey("message");
    const tableName = "text";
    const observed: unknown[] = [];
    const sql = postgres(dbUrl, {
      connection: { search_path: `"${schema}"` },
      debug(_connection, query, parameters) {
        if (query.includes("pg_try_advisory_xact_lock")) {
          observed.push(parameters[0]);
        }
      },
    });
    const mq = new PostgresMessageQueue(sql, {
      tableName,
      channelName: tableName,
      pollInterval: { milliseconds: 30 },
    });
    const consume = async (message: string) => {
      const controller = new AbortController();
      const received: string[] = [];
      await mq.enqueue(message, { orderingKey: "actor" });
      await mq.listen(
        (value: string) => {
          received.push(value);
          controller.abort();
        },
        {
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(5000),
          ]),
        },
      );
      deepStrictEqual(received, [message]);
    };
    try {
      await sql`CREATE SCHEMA ${sql(schema)}`;
      await consume("before");
      const before = await getQueueRelation(sql, tableName);
      await mq.drop();
      const replacement = new PostgresMessageQueue(sql, { tableName });
      await replacement.initialize();
      const after = await getQueueRelation(sql, tableName);
      notStrictEqual(before, after);
      await consume("after");
      deepStrictEqual(observed, [before, after]);
    } finally {
      await mq.drop();
      await sql`DROP SCHEMA IF EXISTS ${sql(schema)}`;
      await sql.end();
    }
  },
);

nodeTest(
  "PostgresMessageQueue warns before consuming a table that requires manual upgrade",
  { skip: dbUrl == null },
  async () => {
    if (dbUrl == null) return;
    const schema = getRandomKey("mq_schema");
    const tableName = `${schema}.queue`;
    const sql = postgres(dbUrl);
    const mq = new PostgresMessageQueue(sql, {
      initialized: true,
      tableName,
      channelName: schema,
    });
    const records: LogRecord[] = [];
    await configure({
      sinks: {
        capture(record) {
          records.push(record);
        },
      },
      loggers: [{ category: ["fedify", "postgres", "mq"], sinks: ["capture"] }],
    });
    try {
      await sql`CREATE SCHEMA ${sql(schema)}`;
      await sql`
        CREATE TABLE ${sql(tableName)} (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          message jsonb NOT NULL,
          delay interval DEFAULT '0 seconds',
          created timestamptz DEFAULT CURRENT_TIMESTAMP,
          ordering_key text
        )
      `;
      await mq.enqueue("queued");
      const signal = AbortSignal.timeout(5000);
      const unexpectedDelivery = () => {
        throw new Error("unexpected delivery");
      };
      const outcomes = await Promise.allSettled([
        mq.listen(unexpectedDelivery, { signal }),
        mq.listen(unexpectedDelivery, { signal }),
      ]);
      deepStrictEqual(
        outcomes.map(({ status }) => status),
        ["rejected", "rejected"],
      );
      const warnings = records.filter((record) => record.level === "warning");
      strictEqual(warnings.length, 1);
      strictEqual(warnings[0].properties.tableName, tableName);
      strictEqual(warnings[0].properties.initialized, true);
      strictEqual(
        warnings[0].properties.columnProblems,
        "failed_attempts: missing, lease_token: missing, lease_until: missing",
      );
      strictEqual((await sql`SELECT message FROM ${sql(tableName)}`).length, 1);

      await sql`
        ALTER TABLE ${sql(tableName)}
          ADD COLUMN lease_token uuid, ADD COLUMN lease_until timestamptz,
          ADD COLUMN failed_attempts integer
      `;
      const controller = new AbortController();
      const handled: unknown[] = [];
      const timeout = setTimeout(() => controller.abort(), 5000);
      try {
        await mq.listen(
          (message) => {
            handled.push(message);
            controller.abort();
          },
          { signal: controller.signal },
        );
      } finally {
        clearTimeout(timeout);
      }
      deepStrictEqual(handled, ["queued"]);
      strictEqual((await sql`SELECT id FROM ${sql(tableName)}`).length, 0);
    } finally {
      await mq.drop();
      await sql`DROP SCHEMA IF EXISTS ${sql(schema)}`;
      await sql.end();
      await reset();
    }
  },
);

for (const initialized of [undefined, false]) {
  nodeTest(
    `PostgresMessageQueue upgrades an existing table with initialized=${initialized}`,
    { skip: dbUrl == null },
    async () => {
      if (dbUrl == null) return;
      const tableName = getRandomKey("message");
      const sql = postgres(dbUrl);
      const mq = new PostgresMessageQueue(sql, { tableName, initialized });
      try {
        await sql`
          CREATE TABLE ${sql(tableName)} (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            message jsonb NOT NULL,
            delay interval DEFAULT '0 seconds',
            created timestamptz DEFAULT CURRENT_TIMESTAMP,
            ordering_key text
          )
        `;
        await sql`INSERT INTO ${sql(
          tableName,
        )} (message) VALUES ('"existing"')`;
        await mq.initialize();
        const rows = await sql`
          SELECT message, lease_token, lease_until, failed_attempts FROM ${sql(
            tableName,
          )}
        `;
        deepStrictEqual(
          [...rows],
          [
            {
              message: "existing",
              lease_token: null,
              lease_until: null,
              failed_attempts: null,
            },
          ],
        );
      } finally {
        await mq.drop();
        await sql.end();
      }
    },
  );
}

for (const [previousKey, readyKey] of [
  [undefined, undefined],
  ["actor", "actor"],
  ["first actor", "second actor"],
]) {
  nodeTest(
    `PostgresMessageQueue claims the oldest ready job for keys ${previousKey}/${readyKey}`,
    { skip: dbUrl == null },
    async () => {
      if (dbUrl == null) return;
      const tableName = getRandomKey("message");
      const sql = postgres(dbUrl);
      const mq = new PostgresMessageQueue(sql, {
        tableName,
        channelName: tableName,
      });
      const controller = new AbortController();
      const deliveries: unknown[] = [];
      try {
        await mq.enqueue("previous", { orderingKey: previousKey });
        await mq.enqueue("ready", { orderingKey: readyKey });
        await sql`
          UPDATE ${sql(tableName)}
          SET created = statement_timestamp() - interval '10 seconds',
              lease_until = statement_timestamp() - interval '1 second'
          WHERE message = '"previous"'
        `;
        await sql`
          UPDATE ${sql(tableName)}
          SET created = statement_timestamp() - interval '5 seconds'
          WHERE message = '"ready"'
        `;
        await mq.listen(
          (message) => {
            deliveries.push(message);
            controller.abort();
          },
          {
            signal: AbortSignal.any([
              controller.signal,
              AbortSignal.timeout(5000),
            ]),
          },
        );
        deepStrictEqual(deliveries, ["ready"]);
      } finally {
        await mq.drop();
        await sql.end();
      }
    },
  );
}

for (const orderingKey of [undefined, "actor"]) {
  nodeTest(
    `PostgresMessageQueue retains a failed ${
      orderingKey ? "ordered" : "unordered"
    } job until it succeeds`,
    { skip: dbUrl == null },
    async () => {
      if (dbUrl == null) return;
      const tableName = getRandomKey("message");
      const sql = postgres(dbUrl);
      const options = { tableName, channelName: tableName };
      const mq = new PostgresMessageQueue(sql, options);
      const run = async (
        handler: (message: unknown) => void | Promise<void>,
      ) => {
        const controller = new AbortController();
        await new PostgresMessageQueue(sql, {
          ...options,
          initialized: true,
        }).listen(
          (message) => {
            controller.abort();
            return handler(message);
          },
          {
            signal: AbortSignal.any([
              controller.signal,
              AbortSignal.timeout(5000),
            ]),
          },
        );
      };
      try {
        await mq.enqueue("retry me", { orderingKey });
        await run((message) => {
          strictEqual(message, "retry me");
          const error = new Error("simulated handler failure");
          if (orderingKey != null) return Promise.reject(error);
          throw error;
        });
        const retained = await sql`
          SELECT message, failed_attempts, lease_token,
                 lease_until > statement_timestamp() AS deferred
          FROM ${sql(tableName)}
        `;
        deepStrictEqual(
          [...retained],
          [
            {
              message: "retry me",
              failed_attempts: 1,
              lease_token: null,
              deferred: true,
            },
          ],
        );

        await sql`UPDATE ${sql(
          tableName,
        )} SET lease_until = statement_timestamp()`;
        const successful: unknown[] = [];
        await run((message) => {
          successful.push(message);
        });
        deepStrictEqual(successful, ["retry me"]);
        strictEqual((await sql`SELECT id FROM ${sql(tableName)}`).length, 0);
      } finally {
        await mq.drop();
        await sql.end();
      }
    },
  );
}

nodeTest(
  "PostgresMessageQueue lets another worker run a different key while a lease is live",
  { skip: dbUrl == null },
  async () => {
    if (dbUrl == null) return;
    const tableName = getRandomKey("message");
    const sql = postgres(dbUrl, { max: 4 });
    const options = { tableName, channelName: tableName };
    const owner = new PostgresMessageQueue(sql, options);
    const competitor = new PostgresMessageQueue(sql, {
      ...options,
      initialized: true,
    });
    const controller = new AbortController();
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(10_000),
    ]);
    const entered = Promise.withResolvers<unknown>();
    const release = Promise.withResolvers<void>();
    let listening: Promise<void> | undefined;
    try {
      await owner.enqueue("held", { orderingKey: "same" });
      listening = owner.listen(
        (message) => {
          entered.resolve(message);
          return release.promise;
        },
        { signal },
      );
      const first = await Promise.race([entered.promise, listening]);
      strictEqual(first, "held");
      await owner.enqueue("waiting", { orderingKey: "same" });
      await owner.enqueue("independent", { orderingKey: "different" });
      // Make the blocked job the first candidate even on coarse clocks.
      await sql`
        UPDATE ${sql(tableName)} SET created = created - interval '1 second'
        WHERE message = '"waiting"'
      `;

      const delivered: unknown[] = [];
      const stop = new AbortController();
      await competitor.listen(
        (message) => {
          delivered.push(message);
          stop.abort();
        },
        { signal: AbortSignal.any([signal, stop.signal]) },
      );
      deepStrictEqual(delivered, ["independent"]);
      const [blocked] = await sql`
        SELECT lease_token FROM ${sql(tableName)} WHERE message = '"waiting"'
      `;
      strictEqual(blocked?.lease_token, null);
    } finally {
      controller.abort();
      release.resolve();
      await Promise.allSettled([listening]);
      await owner.drop();
      await sql.end();
    }
  },
);

nodeTest(
  "PostgresMessageQueue backs off and retains a job after ten recorded failures",
  { skip: dbUrl == null },
  async () => {
    if (dbUrl == null) return;
    const tableName = getRandomKey("message");
    const sql = postgres(dbUrl);
    const options = {
      tableName,
      channelName: tableName,
      pollInterval: { seconds: 5 },
    };
    const mq = new PostgresMessageQueue(sql, options);
    const run = async (handler: (message: unknown) => void) => {
      const controller = new AbortController();
      await new PostgresMessageQueue(sql, {
        ...options,
        initialized: true,
      }).listen(
        (message) => {
          controller.abort();
          handler(message);
        },
        {
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(5000),
          ]),
        },
      );
    };
    const deliveries: unknown[] = [];
    const fail = (message: unknown) => {
      deliveries.push(message);
      throw new Error("simulated handler failure");
    };
    try {
      await mq.enqueue("broken", { orderingKey: "actor" });
      const expectDeferral = async (attempt: number, delayMs: number) => {
        const [{ before }] = await sql<{ before: Date }[]>`
          SELECT statement_timestamp() AS before
        `;
        await run(fail);
        const [{ failed_attempts, lease_until, after }] = await sql<
          {
            failed_attempts: number;
            lease_until: Date;
            after: Date;
          }[]
        >`
          SELECT failed_attempts, lease_until, statement_timestamp() AS after
          FROM ${sql(tableName)}
        `;
        // postgres.js converts timestamps to JavaScript Date, truncating
        // fractional milliseconds. Use the server clock for both bounds.
        strictEqual(failed_attempts, attempt);
        strictEqual(+lease_until >= +before + delayMs, true);
        strictEqual(+lease_until <= +after + delayMs, true);
        await sql`UPDATE ${sql(
          tableName,
        )} SET lease_until = statement_timestamp()`;
      };
      await expectDeferral(1, 5000);
      await expectDeferral(2, 10_000);
      // Seed the ninth failure to exercise the cap without extra deliveries.
      await sql`UPDATE ${sql(tableName)} SET failed_attempts = 8`;
      await expectDeferral(9, 60_000);
      await run(fail);
      deepStrictEqual(deliveries, ["broken", "broken", "broken", "broken"]);
      // A deadline in the past is insufficient to re-claim a parked job.
      await sql`
        UPDATE ${sql(tableName)}
        SET lease_until = statement_timestamp() - interval '1 second'
      `;
      await mq.enqueue("new", { orderingKey: "actor" });
      const successful: unknown[] = [];
      await run((message) => {
        successful.push(message);
      });
      deepStrictEqual(successful, ["new"]);
      const rows = await sql`
        SELECT message, failed_attempts, lease_token FROM ${sql(tableName)}
      `;
      deepStrictEqual(
        [...rows],
        [
          {
            message: "broken",
            failed_attempts: 10,
            lease_token: null,
          },
        ],
      );
    } finally {
      await mq.drop();
      await sql.end();
    }
  },
);

nodeTest(
  "PostgresMessageQueue preserves calendar delays across daylight saving time",
  { skip: dbUrl == null },
  async () => {
    if (dbUrl == null) return;
    const tableName = getRandomKey("message");
    const sql = postgres(dbUrl, {
      connection: { TimeZone: "America/New_York" },
    });
    const mq = new PostgresMessageQueue(sql, {
      tableName,
      channelName: tableName,
    });
    const controller = new AbortController();
    const deliveries: unknown[] = [];
    try {
      await mq.initialize();
      await sql`
        INSERT INTO ${sql(tableName)} (message, ordering_key, created, delay)
        VALUES ('"calendar"', 'actor', '2024-03-09 17:00+00', interval '1 day'),
               ('"elapsed"', 'actor', '2024-03-10 16:30+00', interval '0')
      `;
      // In New York one calendar day crossed a 23-hour daylight saving day.
      // The calendar job became ready at 16:00 UTC, not 17:00 UTC.
      await mq.listen(
        (message) => {
          deliveries.push(message);
          controller.abort();
        },
        {
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(5000),
          ]),
        },
      );
      deepStrictEqual(deliveries, ["calendar"]);
    } finally {
      await mq.drop();
      await sql.end();
    }
  },
);
