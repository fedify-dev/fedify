// oxlint-disable typescript/no-explicit-any

/**
 * Additional options for enqueuing a message in a queue.
 *
 * @since 0.5.0
 */
export interface MessageQueueEnqueueOptions {
  /**
   * The delay before the message is enqueued.  No delay by default.
   *
   * It must not be negative.
   */
  readonly delay?: Temporal.Duration;

  /**
   * An optional key for grouping messages for sequential processing.
   * The queue implementation defines the ordering guarantees, including
   * what happens when work is retried or a lease expires.  Messages with
   * different ordering keys (or no ordering key) may be processed in parallel.
   *
   * Use it to group related messages, such as `Create` and `Delete`
   * activities for the same object.
   *
   * @since 2.0.0
   */
  readonly orderingKey?: string;

  /**
   * An optional key requesting at-most-once enqueue semantics for messages
   * that share it.  A backend that declares
   * {@link MessageQueue.nativeDeduplication} `true` owns the check: a message
   * whose `deduplicationKey` was already seen within the backend's
   * deduplication window is dropped instead of enqueued.  Backends without
   * native deduplication ignore this field; Fedify performs its own
   * best-effort deduplication before reaching them on the paths that support
   * it.
   *
   * @since 2.4.0
   */
  readonly deduplicationKey?: string;
}

/**
 * Additional options for listening to a message queue.
 *
 * @since 1.0.0
 */
export interface MessageQueueListenOptions {
  /**
   * The signal to abort listening to the message queue.
   */
  signal?: AbortSignal;
}

/**
 * The number of messages waiting in a message queue.
 *
 * @since 2.3.0
 */
export interface MessageQueueDepth {
  /**
   * The total number of messages still waiting in the backend queue.
   *
   * This does not include messages that have already been handed to a worker
   * for processing.
   */
  readonly queued: number;

  /**
   * The number of queued messages eligible for immediate processing.
   *
   * Queue backends that cannot cheaply distinguish ready and delayed messages
   * may omit this field.
   */
  readonly ready?: number;

  /**
   * The number of queued messages scheduled for later delivery.
   *
   * Queue backends that cannot cheaply distinguish ready and delayed messages
   * may omit this field.
   */
  readonly delayed?: number;
}

/**
 * An abstract interface for a message queue.
 *
 * @since 0.5.0
 */
export interface MessageQueue {
  /**
   * Whether the message queue backend provides native retry mechanisms.
   * When `true`, Fedify will skip its own retry logic for ordinary failures
   * and rely on the backend to handle retries. When `false` or omitted,
   * Fedify will handle retries using its own retry policies.
   *
   * Even when `true`, Fedify schedules some outgoing retries itself, such as
   * those after a `Retry-After` header on a 429 or 503 response and those of
   * a send that limits its retries with the `maxAttempts` option of
   * `Context.sendActivity()`, since the backend's redelivery would not respect
   * that limit.
   *
   * @default `false`
   * @since 1.7.0
   */
  readonly nativeRetrial?: boolean;

  /**
   * Whether the message queue backend deduplicates messages that share a
   * {@link MessageQueueEnqueueOptions.deduplicationKey} natively.  When `true`,
   * Fedify forwards the `deduplicationKey` and relies on the backend to drop
   * duplicates; when `false` or omitted, Fedify applies its own best-effort
   * key–value deduplication on the paths that request it.
   *
   * @default `false`
   * @since 2.4.0
   */
  readonly nativeDeduplication?: boolean;

  /**
   * Whether {@link enqueueMany} accepts either every message or no messages.
   * Backends that implement `enqueueMany()` by sending messages individually
   * must set this to `false`, so Fedify does not use that method for a batch
   * governed by one `deduplicationKey`.  `true` by default when `enqueueMany`
   * is implemented.
   *
   * @default `true`
   * @since 2.4.0
   */
  readonly atomicEnqueueMany?: boolean;

  /**
   * The largest message, in bytes, that the backend can hold.  Fedify compares
   * it with a conservative estimate of a message's serialized size: the
   * length of its JSON serialization encoded in UTF-8, plus 8 bytes for each
   * JSON value in it, plus what encoding strings beyond Latin-1 as UTF-16
   * adds, which also bounds binary serialization formats.  When an
   * incoming activity would make a larger inbox message, Fedify processes the
   * activity right away instead of enqueueing it, as if there were no inbox
   * queue.  When omitted, messages are enqueued regardless of their size.
   * @since 2.5.0
   */
  readonly maxMessageSize?: number;

  /**
   * Enqueues a message in the queue.
   * @param message The message to enqueue.
   * @param options Additional options for enqueuing the message.
   */
  enqueue(message: any, options?: MessageQueueEnqueueOptions): Promise<void>;

  /**
   * Enqueues multiple messages in the queue.  This operation is optional,
   * and may not be supported by all implementations.  If not supported,
   * Fedify will invoke {@link enqueue} for each message.  An implementation
   * that may accept only part of a batch before rejecting must declare
   * {@link atomicEnqueueMany} `false`.
   *
   * @param messages The messages to enqueue.
   * @param options Additional options for enqueuing the messages.
   */
  enqueueMany?: (
    messages: readonly any[],
    options?: MessageQueueEnqueueOptions,
  ) => Promise<void>;

  /**
   * Listens for messages in the queue.
   * @param handler The handler for messages in the queue.
   * @param options Additional options for listening to the message queue.
   * @returns A promise that resolves when the listener finishes shutting
   *          down after its signal is aborted.  Queue implementations may
   *          report startup failures by throwing or rejecting.
   */
  listen(
    handler: (message: any) => Promise<void> | void,
    options?: MessageQueueListenOptions,
  ): Promise<void>;

  /**
   * Gets the number of messages waiting in the queue.
   *
   * This operation is optional, and may not be supported by all
   * implementations.  The returned counts exclude messages currently being
   * handled by a worker.
   *
   * @since 2.3.0
   */
  getDepth?(): Promise<MessageQueueDepth>;
}

/**
 * Additional options for {@link InProcessMessageQueue}.
 * @since 1.0.0
 */
export interface InProcessMessageQueueOptions {
  /**
   * The interval to poll for messages in the queue.  5 seconds by default.
   * @default `{ seconds: 5 }`
   */
  pollInterval?: Temporal.Duration | Temporal.DurationLike;
}

/**
 * Internal structure for storing messages with their ordering key.
 */
interface QueuedMessage {
  message: any;
  orderingKey: string | null;
}

/**
 * A message queue that processes messages in the same process.
 * Do not use this in production as it does neither persist messages nor
 * distribute them across multiple processes.
 *
 * @since 0.5.0
 */
export class InProcessMessageQueue implements MessageQueue {
  #messages: QueuedMessage[];
  #monitors: Record<ReturnType<typeof crypto.randomUUID>, () => void>;
  #pollIntervalMs: number;
  #delayedMessages: number;
  /**
   * Tracks which ordering keys are currently being processed to ensure
   * sequential processing for messages with the same key.
   */
  #processingKeys: Set<string>;

  /**
   * In-process message queue does not provide native retry mechanisms.
   * @since 1.7.0
   */
  readonly nativeRetrial = false;

  /**
   * In-process message queue does not deduplicate messages natively.
   * @since 2.4.0
   */
  readonly nativeDeduplication = false;

  /**
   * Constructs a new {@link InProcessMessageQueue} with the given options.
   * @param options Additional options for the in-process message queue.
   */
  constructor(options: InProcessMessageQueueOptions = {}) {
    this.#messages = [];
    this.#monitors = {};
    this.#pollIntervalMs = Temporal.Duration.from(
      options.pollInterval ?? { seconds: 5 },
    ).total("millisecond");
    this.#delayedMessages = 0;
    this.#processingKeys = new Set();
  }

  enqueue(message: any, options?: MessageQueueEnqueueOptions): Promise<void> {
    const delay =
      options?.delay == null
        ? 0
        : Math.max(options.delay.total("millisecond"), 0);
    if (delay > 0) {
      this.#delayedMessages++;
      setTimeout(() => {
        this.#delayedMessages--;
        this.#enqueueReady(message, options);
      }, delay);
      return Promise.resolve();
    }
    this.#enqueueReady(message, options);
    return Promise.resolve();
  }

  #enqueueReady(message: any, options?: MessageQueueEnqueueOptions): void {
    const orderingKey = options?.orderingKey ?? null;
    this.#messages.push({ message, orderingKey });
    this.#notifyMonitors();
  }

  #notifyMonitors(): void {
    for (const monitorId in this.#monitors) {
      this.#monitors[monitorId as ReturnType<typeof crypto.randomUUID>]();
    }
  }

  enqueueMany(
    messages: readonly any[],
    options?: MessageQueueEnqueueOptions,
  ): Promise<void> {
    if (messages.length === 0) return Promise.resolve();
    const delay =
      options?.delay == null
        ? 0
        : Math.max(options.delay.total("millisecond"), 0);
    if (delay > 0) {
      const delayedCount = messages.length;
      const deferredMessages = [...messages];
      this.#delayedMessages += delayedCount;
      setTimeout(() => {
        this.#delayedMessages -= delayedCount;
        this.#enqueueManyReady(deferredMessages, options);
      }, delay);
      return Promise.resolve();
    }
    this.#enqueueManyReady(messages, options);
    return Promise.resolve();
  }

  #enqueueManyReady(
    messages: readonly any[],
    options?: MessageQueueEnqueueOptions,
  ): void {
    const orderingKey = options?.orderingKey ?? null;
    for (const message of messages) {
      this.#messages.push({ message, orderingKey });
    }
    this.#notifyMonitors();
  }

  async listen(
    handler: (message: any) => Promise<void> | void,
    options: MessageQueueListenOptions = {},
  ): Promise<void> {
    const signal = options.signal;
    while (signal == null || !signal.aborted) {
      // Find a message that can be processed (either no ordering key, or
      // its ordering key is not currently being processed)
      const idx = this.#messages.findIndex(
        (m) =>
          m.orderingKey == null || !this.#processingKeys.has(m.orderingKey),
      );
      if (idx >= 0) {
        const queued = this.#messages.splice(idx, 1)[0];
        const { message, orderingKey } = queued;
        // Mark the ordering key as being processed
        if (orderingKey != null) {
          this.#processingKeys.add(orderingKey);
        }
        try {
          await handler(message);
        } finally {
          // Release the ordering key
          if (orderingKey != null) {
            this.#processingKeys.delete(orderingKey);
          }
        }
      } else if (this.#messages.length === 0) {
        // No messages at all, wait for new ones
        await this.#wait(this.#pollIntervalMs, signal);
      } else {
        // Messages exist but all their ordering keys are being processed
        // Wait a bit before checking again
        await this.#wait(10, signal);
      }
    }
  }

  getDepth(): Promise<MessageQueueDepth> {
    const ready = this.#messages.length;
    const delayed = this.#delayedMessages;
    return Promise.resolve({
      queued: ready + delayed,
      ready,
      delayed,
    });
  }

  #wait(ms: number, signal?: AbortSignal): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | null = null;
    return Promise.any([
      new Promise<void>((resolve) => {
        signal?.addEventListener(
          "abort",
          () => {
            if (timer != null) clearTimeout(timer);
            resolve();
          },
          { once: true },
        );
        const monitorId = crypto.randomUUID();
        this.#monitors[monitorId] = () => {
          delete this.#monitors[monitorId];
          if (timer != null) clearTimeout(timer);
          resolve();
        };
      }),
      new Promise<void>((resolve) => (timer = setTimeout(resolve, ms))),
    ]);
  }
}

type Uuid = ReturnType<typeof crypto.randomUUID>;

// PostgreSQL ties acknowledgment to actual handler completion and owns the
// concurrency limit when it implements this capability.
const listenInParallel: unique symbol = Symbol.for(
  "@fedify/fedify/listenInParallel",
);
type ParallelConsumer = MessageQueue & {
  [listenInParallel]?: (
    workers: number,
    handler: (message: unknown) => void | Promise<void>,
    options: MessageQueueListenOptions,
  ) => Promise<void>;
};

/**
 * A message queue that processes messages in parallel.  It takes another
 * {@link MessageQueue}, and processes messages in parallel up to a certain
 * number of workers.
 *
 * With `PostgresMessageQueue`, a handler timeout frees its worker slot while
 * the handler can still be running.  A new handler can start in that slot.
 * Set the PostgreSQL option `handlerTimeout: { seconds: 0 }` to keep the slot
 * occupied until the handler settles or the listener is aborted.  On abort,
 * the parallel listener stops waiting for pending handlers, regardless of
 * their timeout.  Their jobs become available for retry after their leases
 * expire.  Shutdown still waits for in-flight polls and database writes.
 * Use a separate database pool for handlers that hold long transactions.
 *
 * Pass `PostgresMessageQueue` directly to this wrapper for completion-aware
 * acknowledgment.  Put custom decorators outside the parallel queue and
 * return the handler's result if a decorator wraps it.
 * A decorator between these two queues that forwards only public methods
 * uses the generic scheduler, which can acknowledge before the handler ends.
 *
 * Actually, it's rather a decorator than a queue itself.
 *
 * Note that the workers do not run in truly parallel, in the sense that they
 * are not running in separate threads or processes.  They are running in the
 * same process, but are scheduled to run in parallel.  Hence, this is useful
 * for I/O-bound tasks, but not for CPU-bound tasks, which is okay for Fedify's
 * workloads.
 *
 * The wrapper sequences messages with an embedded `__fedify_ordering_key__`
 * from `DenoKvMessageQueue` and `WorkersMessageQueue`.  With multiple workers,
 * Redis and SQLite can release a key before its user handler finishes.
 * PostgreSQL excludes concurrent claims for a key while workers can see
 * its active lease.  If the lease expires, another worker can start while
 * the previous handler is still running.
 * Messages with different ordering keys (or no ordering key) can still be
 * processed in parallel.
 *
 * @since 1.0.0
 */
export class ParallelMessageQueue implements MessageQueue {
  readonly queue: MessageQueue;
  readonly workers: number;

  /**
   * Inherits the native retry capability from the wrapped queue.
   * @since 1.7.0
   */
  readonly nativeRetrial?: boolean;

  /**
   * Inherits the native deduplication capability from the wrapped queue.
   * @since 2.4.0
   */
  readonly nativeDeduplication?: boolean;
  /**
   * Inherits the atomic batch capability from the wrapped queue.
   * @since 2.4.0
   */
  readonly atomicEnqueueMany?: boolean;
  /**
   * Inherits the message size limit from the wrapped queue.
   * @since 2.5.0
   */
  readonly maxMessageSize?: number;
  readonly getDepth?: () => Promise<MessageQueueDepth>;

  /**
   * Tracks which ordering keys are currently being processed to ensure
   * sequential processing for messages with the same key.
   */
  #processingKeys: Set<string> = new Set();

  /**
   * Pending messages waiting for their ordering key to become available.
   */
  #pendingMessages: Array<{
    message: any;
    orderingKey: string;
    resolve: () => void;
  }> = [];

  /**
   * Constructs a new {@link ParallelMessageQueue} with the given queue and
   * number of workers.
   * @param queue The message queue to use under the hood.  Note that
   *              {@link ParallelMessageQueue} cannot be nested.
   * @param workers The number of workers to process messages in parallel.
   * @throws {TypeError} If the given queue is an instance of
   *                     {@link ParallelMessageQueue}.
   */
  constructor(queue: MessageQueue, workers: number) {
    if (queue instanceof ParallelMessageQueue) {
      throw new TypeError("Cannot nest ParallelMessageQueue.");
    }
    this.queue = queue;
    this.workers = workers;
    this.nativeRetrial = queue.nativeRetrial;
    this.nativeDeduplication = queue.nativeDeduplication;
    this.maxMessageSize = queue.maxMessageSize;
    this.atomicEnqueueMany =
      queue.enqueueMany == null ? false : queue.atomicEnqueueMany;
    if (queue.getDepth != null) {
      this.getDepth = () => queue.getDepth!();
    }
  }

  enqueue(message: any, options?: MessageQueueEnqueueOptions): Promise<void> {
    return this.queue.enqueue(message, options);
  }

  async enqueueMany(
    messages: readonly any[],
    options?: MessageQueueEnqueueOptions,
  ): Promise<void> {
    if (this.queue.enqueueMany == null) {
      if (messages.length === 1) {
        await this.queue.enqueue(messages[0], options);
        return;
      }
      if (options?.deduplicationKey != null) {
        throw new TypeError(
          "Cannot enqueue a batch with a deduplicationKey: the wrapped queue " +
            "does not implement enqueueMany, so ParallelMessageQueue would " +
            "have to fan out to individual enqueue() calls that cannot share " +
            "one deduplicationKey atomically.  Wrap a queue that implements " +
            "enqueueMany instead.",
        );
      }
      const results = await Promise.allSettled(
        messages.map((message) => this.queue.enqueue(message, options)),
      );
      const errors = results
        .filter((r): r is PromiseRejectedResult => r.status === "rejected")
        .map((r) => r.reason);
      if (errors.length > 1) {
        throw new AggregateError(errors, "Failed to enqueue messages.");
      } else if (errors.length === 1) throw errors[0];
      return;
    }
    await this.queue.enqueueMany(messages, options);
  }

  /**
   * Extracts ordering key from a message if present.
   *
   * This method only works for queue implementations that deliver messages
   * in the wrapper format with `__fedify_ordering_key__` property.  Currently,
   * only `DenoKvMessageQueue` and `WorkersMessageQueue` use this format.
   *
   * For other queue implementations (`InProcessMessageQueue`,
   * `RedisMessageQueue`, `PostgresMessageQueue`, `SqliteMessageQueue`,
   * `AmqpMessageQueue`), messages are delivered as raw payloads without the
   * wrapper, so the ordering key cannot be detected here.  Those
   * implementations handle ordering guarantees internally.
   */
  #extractOrderingKey(message: any): string | undefined {
    if (message != null && typeof message === "object") {
      // Check for standard wrapper format used by DenoKvMessageQueue and
      // WorkersMessageQueue.  Other implementations (InProcess, Redis,
      // Postgres, Sqlite, Amqp) deliver raw payloads without this wrapper.
      if ("__fedify_ordering_key__" in message) {
        return message.__fedify_ordering_key__ as string | undefined;
      }
    }
    return undefined;
  }

  listen(
    handler: (message: any) => Promise<void> | void,
    options: MessageQueueListenOptions = {},
  ): Promise<void> {
    const queue: ParallelConsumer = this.queue;
    if (queue[listenInParallel] != null) {
      return queue[listenInParallel](this.workers, handler, options);
    }
    const workers = new Map<Uuid, Promise<Uuid>>();
    return this.queue.listen(async (message) => {
      while (workers.size >= this.workers) {
        const consumedId = await Promise.any(workers.values());
        workers.delete(consumedId);
      }
      const workerId = crypto.randomUUID();
      const orderingKey = this.#extractOrderingKey(message);

      // If this ordering key is being processed, wait for it
      if (orderingKey != null && this.#processingKeys.has(orderingKey)) {
        await new Promise<void>((resolve) => {
          this.#pendingMessages.push({ message, orderingKey, resolve });
        });
      }

      // Mark ordering key as being processed
      if (orderingKey != null) {
        this.#processingKeys.add(orderingKey);
      }

      const promise = this.#work(workerId, handler, message, orderingKey);
      workers.set(workerId, promise);
    }, options);
  }

  async #work(
    workerId: Uuid,
    handler: (message: any) => Promise<void> | void,
    message: any,
    orderingKey: string | undefined,
  ): Promise<Uuid> {
    await this.#sleep(0);
    try {
      await handler(message);
    } finally {
      // Release the ordering key and process any pending messages
      if (orderingKey != null) {
        this.#processingKeys.delete(orderingKey);
        // Find and wake up the next pending message with this ordering key
        const pendingIdx = this.#pendingMessages.findIndex(
          (p) => p.orderingKey === orderingKey,
        );
        if (pendingIdx >= 0) {
          const pending = this.#pendingMessages.splice(pendingIdx, 1)[0];
          pending.resolve();
        }
      }
    }
    return workerId;
  }

  #sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
