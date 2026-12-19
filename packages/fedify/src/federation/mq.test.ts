import { estimateQueuedMessageSize } from "./inbox.ts";
import { test } from "@fedify/fixture";
import {
  assert,
  assertEquals,
  assertFalse,
  assertGreaterOrEqual,
  assertRejects,
  assertStrictEquals,
} from "@std/assert";
import { delay } from "es-toolkit";
import {
  InProcessMessageQueue,
  type MessageQueue,
  type MessageQueueEnqueueOptions,
  type MessageQueueListenOptions,
  ParallelMessageQueue,
} from "./mq.ts";

async function disposeMessageQueue(mq: object): Promise<void> {
  if (Symbol.asyncDispose in mq) {
    const dispose = mq[Symbol.asyncDispose];
    if (typeof dispose === "function") {
      await dispose.call(mq);
      return;
    }
  }
  if (Symbol.dispose in mq) {
    const dispose = mq[Symbol.dispose];
    if (typeof dispose === "function") dispose.call(mq);
  }
}

test("InProcessMessageQueue", async (t) => {
  const mq = new InProcessMessageQueue();

  await t.step("nativeRetrial property", () => {
    assertFalse(mq.nativeRetrial);
  });

  await t.step("nativeDeduplication property", () => {
    assertFalse(mq.nativeDeduplication);
  });

  await t.step("getDepth() [empty]", async () => {
    assertEquals(await mq.getDepth(), {
      queued: 0,
      ready: 0,
      delayed: 0,
    });
  });

  const messages: string[] = [];
  const controller = new AbortController();
  const listening = mq.listen((message: string) => {
    messages.push(message);
  }, controller);

  try {
    await t.step("enqueue()", async () => {
      await mq.enqueue("Hello, world!");
    });

    await waitFor(() => messages.length > 0, 15_000);

    await t.step("listen()", () => {
      assertEquals(messages, ["Hello, world!"]);
    });

    await t.step("enqueue() with delay", async () => {
      const { timers, enqueued } = captureTimers(() =>
        mq.enqueue("Delayed message", {
          delay: Temporal.Duration.from({ seconds: 3 }),
        }),
      );
      await enqueued;
      assertEquals(timers.length, 1);
      assertEquals(timers[0].delay, 3_000);
      await mq.enqueue("Single delay marker");
      await waitFor(() => messages.includes("Single delay marker"), 15_000);
      assertEquals(messages, ["Hello, world!", "Single delay marker"]);
      timers[0].callback();
    });

    await waitFor(() => messages.length >= 3, 15_000);

    await t.step("listen() with delay", () => {
      assertEquals(messages, [
        "Hello, world!",
        "Single delay marker",
        "Delayed message",
      ]);
    });

    // Clear messages array
    while (messages.length > 0) messages.pop();

    await t.step("enqueueMany()", async () => {
      const testMessages = Array.from(
        { length: 5 },
        (_, i) => `Batch message ${i}!`,
      );
      await mq.enqueueMany(testMessages);
    });

    await waitFor(() => messages.length >= 5, 15_000);

    await t.step("listen() [multiple]", () => {
      assertEquals(messages.length, 5);
      for (let i = 0; i < 5; i++) {
        assertEquals(messages[i], `Batch message ${i}!`);
      }
    });

    // Clear messages array
    while (messages.length > 0) messages.pop();

    await t.step("enqueueMany() with delay", async () => {
      const testMessages = Array.from(
        { length: 3 },
        (_, i) => `Delayed batch ${i}!`,
      );
      const { timers, enqueued } = captureTimers(() =>
        mq.enqueueMany(testMessages, {
          delay: Temporal.Duration.from({ seconds: 2 }),
        }),
      );
      await enqueued;
      assertEquals(timers.length, 1);
      assertEquals(timers[0].delay, 2_000);
      await mq.enqueue("Batch delay marker");
      await waitFor(() => messages.includes("Batch delay marker"), 15_000);
      assertEquals(messages, ["Batch delay marker"]);
      timers[0].callback();
    });

    await waitFor(() => messages.length >= 4, 15_000);

    await t.step("listen() [delayed multiple]", () => {
      assertEquals(messages.length, 4);
      assertEquals(messages[0], "Batch delay marker");
      for (let i = 0; i < 3; i++) {
        assertEquals(messages[i + 1], `Delayed batch ${i}!`);
      }
    });
  } finally {
    controller.abort();
    await listening;
  }
});

// Capture only synchronous enqueue calls so listener and test timers stay real.
function captureTimers(enqueue: () => Promise<void>): {
  timers: { callback: () => void; delay: number | undefined }[];
  enqueued: Promise<void>;
} {
  const timers: { callback: () => void; delay: number | undefined }[] = [];
  const original = globalThis.setTimeout;
  globalThis.setTimeout = ((callback: () => void, delay?: number) => {
    timers.push({ callback, delay });
    return 0;
  }) as unknown as typeof globalThis.setTimeout;
  try {
    return { timers, enqueued: enqueue() };
  } finally {
    globalThis.setTimeout = original;
  }
}

test("InProcessMessageQueue real delay", async (t) => {
  for (const batch of [false, true]) {
    await t.step(batch ? "enqueueMany()" : "enqueue()", async () => {
      const mq = new InProcessMessageQueue();
      const messages: string[] = [];
      const controller = new AbortController();
      const listening = mq.listen((message: string) => {
        messages.push(message);
      }, controller);
      try {
        const delayed = batch ? ["Delayed 1", "Delayed 2"] : ["Delayed"];
        const options = {
          delay: Temporal.Duration.from({ milliseconds: 100 }),
        };
        if (batch) await mq.enqueueMany(delayed, options);
        else await mq.enqueue(delayed[0], options);
        await mq.enqueue("Immediate");

        await waitFor(() => messages.length >= delayed.length + 1, 15_000);
        assertEquals(messages, ["Immediate", ...delayed]);
      } finally {
        controller.abort();
        await listening;
      }
    });
  }
});

test("InProcessMessageQueue.getDepth()", async () => {
  const mq = new InProcessMessageQueue();
  assertEquals(await mq.getDepth(), {
    queued: 0,
    ready: 0,
    delayed: 0,
  });

  await mq.enqueue("Ready message");
  await mq.enqueue("Delayed message", {
    delay: Temporal.Duration.from({ seconds: 1 }),
  });
  assertEquals(await mq.getDepth(), {
    queued: 2,
    ready: 1,
    delayed: 1,
  });

  const messages: string[] = [];
  const controller = new AbortController();
  const listening = mq.listen(
    (message: string) => {
      messages.push(message);
      if (messages.length >= 2) controller.abort();
    },
    { signal: controller.signal },
  );

  await waitFor(() => messages.length >= 2, 15_000);
  await listening;
  assertEquals(await mq.getDepth(), {
    queued: 0,
    ready: 0,
    delayed: 0,
  });
});

test("InProcessMessageQueue.getDepth() snapshots delayed batches", async () => {
  const mq = new InProcessMessageQueue();
  const messages = ["first", "second"];
  await mq.enqueueMany(messages, {
    delay: Temporal.Duration.from({ milliseconds: 250 }),
  });
  messages.length = 0;
  assertEquals(await mq.getDepth(), {
    queued: 2,
    ready: 0,
    delayed: 2,
  });

  const handled: string[] = [];
  const controller = new AbortController();
  const listening = mq.listen(
    (message: string) => {
      handled.push(message);
      if (handled.length >= 2) controller.abort();
    },
    { signal: controller.signal },
  );

  await waitFor(() => handled.length >= 2, 15_000);
  await listening;
  assertEquals(handled, ["first", "second"]);
});

test("InProcessMessageQueue.getDepth() excludes in-flight messages", async () => {
  const mq = new InProcessMessageQueue();
  let resolveHandler: (() => void) | undefined;
  const controller = new AbortController();
  const handled = new Promise<void>((resolve) => {
    resolveHandler = resolve;
  });
  // Resolved after the message has been removed from the queue and handed
  // to the handler.
  let notifyStarted: () => void = () => {};
  const handlerStarted = new Promise<void>((resolve) => {
    notifyStarted = resolve;
  });
  const listening = mq.listen(
    async () => {
      notifyStarted();
      await handled;
      controller.abort();
    },
    { signal: controller.signal },
  );

  try {
    await mq.enqueue("in-flight");
    await handlerStarted;
    assertEquals(await mq.getDepth(), {
      queued: 0,
      ready: 0,
      delayed: 0,
    });
  } finally {
    resolveHandler?.();
    controller.abort();
    await listening;
  }
});

test("InProcessMessageQueue delayed enqueue uses the internal ready path", async () => {
  class RejectingReadyQueue extends InProcessMessageQueue {
    override enqueue(
      message: unknown,
      options?: { delay?: Temporal.Duration },
    ): Promise<void> {
      if (options?.delay == null) {
        return Promise.reject(new Error("ready enqueue should not be called"));
      }
      return super.enqueue(message, options);
    }
  }

  const mq = new RejectingReadyQueue({
    pollInterval: { milliseconds: 10 },
  });
  const messages: string[] = [];
  const controller = new AbortController();
  const listening = mq.listen(
    (message: string) => {
      messages.push(message);
      controller.abort();
    },
    { signal: controller.signal },
  );

  try {
    await mq.enqueue("delayed", {
      delay: Temporal.Duration.from({ milliseconds: 10 }),
    });
    await waitFor(() => messages.length > 0, 2_000);
    assertEquals(messages, ["delayed"]);
  } finally {
    controller.abort();
    await listening;
  }
});

test("InProcessMessageQueue delayed enqueueMany uses the internal ready path", async () => {
  class RejectingReadyQueue extends InProcessMessageQueue {
    override enqueueMany(
      messages: readonly unknown[],
      options?: { delay?: Temporal.Duration },
    ): Promise<void> {
      if (options?.delay == null) {
        return Promise.reject(
          new Error("ready enqueueMany should not be called"),
        );
      }
      return super.enqueueMany(messages, options);
    }
  }

  const mq = new RejectingReadyQueue({
    pollInterval: { milliseconds: 10 },
  });
  const messages: string[] = [];
  const controller = new AbortController();
  const listening = mq.listen(
    (message: string) => {
      messages.push(message);
      if (messages.length >= 2) controller.abort();
    },
    { signal: controller.signal },
  );

  try {
    await mq.enqueueMany(["first", "second"], {
      delay: Temporal.Duration.from({ milliseconds: 10 }),
    });
    await waitFor(() => messages.length >= 2, 2_000);
    assertEquals(messages, ["first", "second"]);
  } finally {
    controller.abort();
    await listening;
  }
});

test("InProcessMessageQueue orderingKey", async (t) => {
  const mq = new InProcessMessageQueue();

  // Track the order of message processing per ordering key
  const orderTracker: Record<string, number[]> = {
    keyA: [],
    keyB: [],
    noKey: [],
  };
  const allMessages: { key: string | null; value: number }[] = [];

  const controller = new AbortController();
  const listening = mq.listen(
    (message: { key: string | null; value: number }) => {
      allMessages.push(message);
      const trackKey = message.key ?? "noKey";
      if (trackKey in orderTracker) {
        orderTracker[trackKey].push(message.value);
      }
    },
    controller,
  );

  await t.step("enqueue with ordering key", async () => {
    // Enqueue messages with different ordering keys
    // Messages with the same key should be processed in order
    await mq.enqueue({ key: "keyA", value: 1 }, { orderingKey: "keyA" });
    await mq.enqueue({ key: "keyB", value: 1 }, { orderingKey: "keyB" });
    await mq.enqueue({ key: "keyA", value: 2 }, { orderingKey: "keyA" });
    await mq.enqueue({ key: "keyB", value: 2 }, { orderingKey: "keyB" });
    await mq.enqueue({ key: "keyA", value: 3 }, { orderingKey: "keyA" });
    await mq.enqueue({ key: "keyB", value: 3 }, { orderingKey: "keyB" });
    await mq.enqueue({ key: null, value: 1 }); // No ordering key
    await mq.enqueue({ key: null, value: 2 }); // No ordering key
  });

  await waitFor(() => allMessages.length >= 8, 30_000);

  await t.step("verify ordering key order", () => {
    // Messages with the same ordering key should be processed in order
    assertEquals(
      orderTracker.keyA,
      [1, 2, 3],
      "Messages with orderingKey 'keyA' should be processed in order",
    );
    assertEquals(
      orderTracker.keyB,
      [1, 2, 3],
      "Messages with orderingKey 'keyB' should be processed in order",
    );
  });

  await t.step("verify messages without ordering key", () => {
    // Messages without ordering key should all be received (order not guaranteed)
    assertEquals(
      orderTracker.noKey.length,
      2,
      "Messages without ordering key should all be received",
    );
    assert(
      orderTracker.noKey.includes(1) && orderTracker.noKey.includes(2),
      "Messages without ordering key should contain values 1 and 2",
    );
  });

  controller.abort();
  await listening;
});

test("MessageQueue.nativeRetrial", async (t) => {
  if (
    "Deno" in globalThis &&
    // @ts-ignore: Works on Deno
    "openKv" in globalThis.Deno &&
    // @ts-ignore: Works on Deno
    typeof globalThis.Deno.openKv === "function"
  ) {
    await t.step("DenoKvMessageQueue", async () => {
      // Import dynamically to avoid error in static check on cfworkers test
      const packageName = () => "@fedify/denokv";
      const { DenoKvMessageQueue } = await import(packageName());
      const mq = new DenoKvMessageQueue(
        // @ts-ignore: Works on Deno
        await globalThis.Deno.openKv(":memory:"),
      );
      assert(mq.nativeRetrial);
      // Deno KV limits a serialized value to 64 KiB:
      assert(mq.maxMessageSize < 64 * 1024);
      // Any message whose estimated size fits the limit can be enqueued,
      // however its serialization expands small values:
      for (const item of [
        [],
        {},
        0.1,
        "",
        "é",
        "한",
        "x".repeat(100),
        true,
        // A long string that is serialized as UTF-16 because of a single
        // character beyond Latin-1:
        "a".repeat(1000) + "한",
      ]) {
        const items: unknown[] = [];
        const message = () => ({ type: "inbox", payload: { items } });
        while (estimateQueuedMessageSize(message()) < mq.maxMessageSize - 64) {
          items.push(item);
        }
        items.pop();
        await mq.enqueue(message());
      }
      await disposeMessageQueue(mq);
    });
  }

  await t.step("WorkersMessageQueue mock", () => {
    // Mock Cloudflare Workers Queue for testing
    class MockQueue {
      send(_message: unknown, _options?: unknown): Promise<void> {
        return Promise.resolve();
      }
      sendBatch(_messages: unknown[], _options?: unknown): Promise<void> {
        return Promise.resolve();
      }
    }

    // We need to mock the WorkersMessageQueue since Cloudflare Workers types
    // might not be available in test environment
    class TestWorkersMessageQueue implements MessageQueue {
      readonly nativeRetrial = true;
      #queue: MockQueue;

      constructor(queue: MockQueue) {
        this.#queue = queue;
      }

      enqueue(message: unknown): Promise<void> {
        return this.#queue.send(message);
      }

      enqueueMany(messages: readonly unknown[]): Promise<void> {
        return this.#queue.sendBatch(messages as unknown[]);
      }

      listen(): Promise<void> {
        throw new TypeError("WorkersMessageQueue does not support listen()");
      }
    }

    const mq = new TestWorkersMessageQueue(new MockQueue());
    assert(mq.nativeRetrial);
  });
});

test("ParallelMessageQueue inherits nativeDeduplication", () => {
  class NativeDeduplicationQueue implements MessageQueue {
    readonly nativeDeduplication = true;
    enqueue(): Promise<void> {
      return Promise.resolve();
    }
    listen(): Promise<void> {
      return Promise.resolve();
    }
  }

  const workers = new ParallelMessageQueue(new NativeDeduplicationQueue(), 5);
  assert(workers.nativeDeduplication);
});

test("ParallelMessageQueue inherits atomicEnqueueMany", () => {
  class NonAtomicBatchQueue implements MessageQueue {
    readonly atomicEnqueueMany = false;
    enqueue(): Promise<void> {
      return Promise.resolve();
    }
    enqueueMany(): Promise<void> {
      return Promise.resolve();
    }
    listen(): Promise<void> {
      return Promise.resolve();
    }
  }

  const workers = new ParallelMessageQueue(new NonAtomicBatchQueue(), 5);
  assertFalse(workers.atomicEnqueueMany);
});

test("ParallelMessageQueue forwards deduplicationKey to the wrapped queue", async () => {
  class RecordingQueue implements MessageQueue {
    readonly nativeDeduplication = true;
    readonly singles: (MessageQueueEnqueueOptions | undefined)[] = [];
    readonly batches: (MessageQueueEnqueueOptions | undefined)[] = [];
    enqueue(
      _message: unknown,
      options?: MessageQueueEnqueueOptions,
    ): Promise<void> {
      this.singles.push(options);
      return Promise.resolve();
    }
    enqueueMany(
      _messages: readonly unknown[],
      options?: MessageQueueEnqueueOptions,
    ): Promise<void> {
      this.batches.push(options);
      return Promise.resolve();
    }
    listen(): Promise<void> {
      return Promise.resolve();
    }
  }

  const inner = new RecordingQueue();
  const workers = new ParallelMessageQueue(inner, 5);
  await workers.enqueue({ x: 1 }, { deduplicationKey: "k1" });
  await workers.enqueueMany([{ x: 1 }, { x: 2 }], { deduplicationKey: "k2" });
  assertEquals(inner.singles[0]?.deduplicationKey, "k1");
  assertEquals(inner.batches[0]?.deduplicationKey, "k2");
});

test(
  "ParallelMessageQueue rejects a deduplicated batch when the wrapped queue " +
    "lacks enqueueMany",
  async () => {
    class NoBulkQueue implements MessageQueue {
      readonly nativeDeduplication = true;
      readonly enqueued: unknown[] = [];
      enqueue(message: unknown): Promise<void> {
        this.enqueued.push(message);
        return Promise.resolve();
      }
      listen(): Promise<void> {
        return Promise.resolve();
      }
    }

    const inner = new NoBulkQueue();
    const workers = new ParallelMessageQueue(inner, 5);
    assertFalse(workers.atomicEnqueueMany);
    await assertRejects(
      () =>
        workers.enqueueMany([{ x: 1 }, { x: 2 }], { deduplicationKey: "k" }),
      TypeError,
      "enqueueMany",
    );
    // It threw before enqueuing anything.
    assertEquals(inner.enqueued.length, 0);
  },
);

test(
  "ParallelMessageQueue falls back to enqueue() for a single deduplicated " +
    "item when the wrapped queue lacks enqueueMany",
  async () => {
    class NoBulkQueue implements MessageQueue {
      readonly nativeDeduplication = true;
      readonly enqueued: unknown[] = [];
      readonly options: (MessageQueueEnqueueOptions | undefined)[] = [];
      enqueue(
        message: unknown,
        options?: MessageQueueEnqueueOptions,
      ): Promise<void> {
        this.enqueued.push(message);
        this.options.push(options);
        return Promise.resolve();
      }
      listen(): Promise<void> {
        return Promise.resolve();
      }
    }

    const inner = new NoBulkQueue();
    const workers = new ParallelMessageQueue(inner, 5);
    // The atomicity limitation only applies to multi-item fan-out, so a
    // single-item batch forwards its deduplicationKey to enqueue() unchanged.
    await workers.enqueueMany([{ x: 1 }], { deduplicationKey: "k" });
    assertEquals(inner.enqueued, [{ x: 1 }]);
    assertEquals(inner.options[0]?.deduplicationKey, "k");
  },
);

test(
  "ParallelMessageQueue still fans out a non-deduplicated batch when the " +
    "wrapped queue lacks enqueueMany",
  async () => {
    class NoBulkQueue implements MessageQueue {
      readonly enqueued: unknown[] = [];
      enqueue(message: unknown): Promise<void> {
        this.enqueued.push(message);
        return Promise.resolve();
      }
      listen(): Promise<void> {
        return Promise.resolve();
      }
    }

    const inner = new NoBulkQueue();
    const workers = new ParallelMessageQueue(inner, 5);
    await workers.enqueueMany([{ x: 1 }, { x: 2 }, { x: 3 }]);
    assertEquals(inner.enqueued.length, 3);
  },
);

const queues: Record<string, () => Promise<MessageQueue>> = {
  InProcessMessageQueue: () => Promise.resolve(new InProcessMessageQueue()),
};
if (
  "Deno" in globalThis &&
  // @ts-ignore: Works on Deno
  "openKv" in globalThis.Deno &&
  // @ts-ignore: Works on Deno
  typeof globalThis.Deno.openKv === "function"
) {
  // Import dynamically to avoid error in static check on cfworkers test
  const packageName = () => "@fedify/denokv";
  const { DenoKvMessageQueue } = await import(packageName());
  queues.DenoKvMessageQueue = async () =>
    new DenoKvMessageQueue(
      // @ts-ignore: Works on Deno
      await globalThis.Deno.openKv(":memory:"),
    );
}

for (const mqName in queues) {
  test({
    name: `ParallelMessageQueue [${mqName}]`,
    ignore: "Bun" in globalThis, // FIXME
    async fn(t) {
      const mq = await queues[mqName]();
      const workers = new ParallelMessageQueue(mq, 5);

      await t.step("nativeRetrial property inheritance", () => {
        assertEquals(workers.nativeRetrial, mq.nativeRetrial);
      });

      await t.step("nativeDeduplication property inheritance", () => {
        assertEquals(workers.nativeDeduplication, mq.nativeDeduplication);
      });

      await t.step("atomicEnqueueMany capability propagation", () => {
        assertEquals(
          workers.atomicEnqueueMany,
          mq.enqueueMany == null ? false : mq.atomicEnqueueMany,
        );
      });

      await t.step("getDepth() delegation", async () => {
        if (mq.getDepth == null) {
          assertEquals(workers.getDepth, undefined);
        } else {
          assertEquals(await workers.getDepth?.(), await mq.getDepth());
        }
      });

      const messages: string[] = [];
      const controller = new AbortController();
      const listening = workers.listen(async (message: string) => {
        for (let i = 0, cnt = 5 + Math.random() * 5; i < cnt; i++) {
          await delay(250);
        }
        messages.push(message);
      }, controller);

      await t.step("enqueue() [single]", async () => {
        await workers.enqueue("Hello, world!");
      });

      await waitFor(() => messages.length > 0, 15_000);

      await t.step("listen() [single]", () => {
        assertEquals(messages, ["Hello, world!"]);
      });

      messages.pop();

      await t.step("enqueue() [multiple]", async () => {
        for (let i = 0; i < 20; i++) {
          await workers.enqueue(`Hello, ${i}!`);
        }
      });

      await t.step("listen() [multiple]", async () => {
        await delay(10 * 250 + 500);
        assertGreaterOrEqual(messages.length, 5);
        await waitFor(() => messages.length >= 20, 15_000);
        assertEquals(messages.length, 20);
      });

      await waitFor(() => messages.length >= 20, 15_000);

      while (messages.length > 0) messages.pop();

      await t.step("enqueueMany()", async () => {
        const messages = Array.from({ length: 20 }, (_, i) => `Hello, ${i}!`);
        await workers.enqueueMany(messages);
      });

      await t.step("listen() [multiple]", async () => {
        await delay(10 * 250 + 500);
        assertGreaterOrEqual(messages.length, 5);
        await waitFor(() => messages.length >= 20, 15_000);
        assertEquals(messages.length, 20);
      });

      await waitFor(() => messages.length >= 20, 15_000);

      controller.abort();
      await listening;

      await disposeMessageQueue(mq);
    },
  });
}

async function waitFor(
  predicate: () => boolean,
  timeoutMs: number,
): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    await delay(500);
    if (Date.now() - started > timeoutMs) {
      throw new Error("Timeout");
    }
  }
}

test("ParallelMessageQueue inherits maxMessageSize", () => {
  class BoundedQueue implements MessageQueue {
    readonly maxMessageSize = 1024;
    enqueue(): Promise<void> {
      return Promise.resolve();
    }
    listen(): Promise<void> {
      return Promise.resolve();
    }
  }
  assertEquals(
    new ParallelMessageQueue(new BoundedQueue(), 2).maxMessageSize,
    1024,
  );
  assertEquals(
    new ParallelMessageQueue(new InProcessMessageQueue(), 2).maxMessageSize,
    undefined,
  );
});

test("ParallelMessageQueue delegates to a native parallel listener", async () => {
  const listenInParallel = Symbol.for("@fedify/fedify/listenInParallel");
  const handler = (_message: unknown) => {};
  const options = { signal: new AbortController().signal };
  let nativeCalls = 0;
  const nativeQueue = {
    enqueue: () => Promise.resolve(),
    listen: () => {
      throw new Error("The serial listener should not run");
    },
    [listenInParallel](
      workers: number,
      providedHandler: (message: unknown) => void | Promise<void>,
      providedOptions: MessageQueueListenOptions,
    ) {
      nativeCalls++;
      assertStrictEquals(workers, 5);
      assertStrictEquals(providedHandler, handler);
      assertStrictEquals(providedOptions, options);
      return Promise.resolve();
    },
  } satisfies MessageQueue & Record<typeof listenInParallel, unknown>;
  await new ParallelMessageQueue(nativeQueue, 5).listen(handler, options);
  assertStrictEquals(nativeCalls, 1);
});
