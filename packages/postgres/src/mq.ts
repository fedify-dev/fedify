import type {
  MessageQueue,
  MessageQueueDepth,
  MessageQueueEnqueueOptions,
  MessageQueueListenOptions,
} from "@fedify/fedify";
import { getLogger } from "@logtape/logtape";
import { AsyncLocalStorage } from "node:async_hooks";
import type { Parameter, Sql } from "postgres";
import postgres from "postgres";
import { driverSerializesJson } from "./utils.ts";

const logger = getLogger(["fedify", "postgres", "mq"]);
const INITIALIZE_MAX_ATTEMPTS = 5;
const INITIALIZE_BACKOFF_MS = 10;
const LEASE_DURATION_MS = 60_000;
const LEASE_RENEWAL_MS = 20_000;
const LEASE_WRITE_TIMEOUT_MS = 5_000;
const MAX_HANDLER_FAILURES = 10;
const MAX_RETRY_DELAY_MS = 60_000;

// Shared with ParallelMessageQueue without exposing a new public queue option.
const listenInParallel: unique symbol = Symbol.for(
  "@fedify/fedify/listenInParallel",
);

// postgres.js 3.4.8 omits the callable overloads on its transaction type,
// but begin() still passes a query tag at runtime.
type QueueSql = Sql<Record<never, never>>;

// Read positional rows by index. A row transform can copy them into objects.
type Claim = [id: string, message: unknown, orderingHash: number | null];

class QueueTimeoutError extends Error {}
const handlerAborted = Symbol();

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function waitForHandler(
  pending: Promise<void>,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<void | typeof handlerAborted> {
  const outcomes: Promise<void | typeof handlerAborted>[] = [pending];
  const aborted = Promise.withResolvers<typeof handlerAborted>();
  let abortTimer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    // A handler may request shutdown as its final action.  Let its result
    // settle in the same turn before abandoning the lease.
    abortTimer = setTimeout(() => aborted.resolve(handlerAborted), 0);
  };
  if (signal != null) {
    if (signal.aborted) stop();
    else signal.addEventListener("abort", stop, { once: true });
    outcomes.push(aborted.promise);
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  if (timeoutMs > 0) {
    outcomes.push(
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(
            new QueueTimeoutError(
              `Message handler timed out after ${timeoutMs}ms`,
            ),
          );
        }, timeoutMs);
      }),
    );
  }
  try {
    return await Promise.race(outcomes);
  } finally {
    clearTimeout(timer);
    clearTimeout(abortTimer);
    signal?.removeEventListener("abort", stop);
  }
}

function isInitializationRaceError(error: unknown): boolean {
  return (
    error instanceof postgres.PostgresError &&
    // When concurrent CREATE TABLE IF NOT EXISTS statements race, PostgreSQL
    // may still raise duplicate-type errors for the table's implicit row type.
    (error.constraint_name === "pg_type_typname_nsp_index" ||
      // Concurrent CREATE INDEX IF NOT EXISTS can race on pg_class metadata.
      error.constraint_name === "pg_class_relname_nsp_index" ||
      error.code === "42P07" || // duplicate_table
      error.code === "42710") // duplicate_object
  );
}

function isConnectionDestroyedError(error: unknown): boolean {
  if (typeof error !== "object" || error == null) return false;
  return (
    ("code" in error && error.code === "CONNECTION_DESTROYED") ||
    ("errno" in error && error.errno === "CONNECTION_DESTROYED")
  );
}

// PostgreSQL uses the session time zone when adding calendar days or months
// to a timestamptz. Index elapsed delays in UTC, and keep calendar delays
// in a separate part of the index for sorting with the listening session's
// time zone.
function queueClaimIndexKeys(sql: QueueSql) {
  const orderingKind = sql`CASE WHEN ordering_key IS NULL THEN 0 ELSE 1 END`;
  const delayKind = sql`CASE WHEN EXTRACT(YEAR FROM delay) <> 0
    OR EXTRACT(MONTH FROM delay) <> 0 OR EXTRACT(DAY FROM delay) <> 0
    THEN 1 ELSE 0 END`;
  const readyAt = sql`CASE WHEN (${delayKind}) = 0 THEN
    GREATEST((created AT TIME ZONE 'UTC') + delay, lease_until AT TIME ZONE 'UTC')
    END`;
  return { orderingKind, delayKind, readyAt };
}

function getQueueIndexName(
  tableName: string,
  column: "created" | "lease" | "ready",
): string {
  // Keep identifier short and deterministic to avoid PostgreSQL's 63-byte
  // identifier truncation collisions for long/UUID-based table names.
  let hash = 0;
  for (let i = 0; i < tableName.length; i++) {
    hash = (hash * 31 + tableName.charCodeAt(i)) >>> 0;
  }
  return `idx_fedify_mq_${column}_${hash.toString(16).padStart(8, "0")}`;
}

/**
 * Options for the PostgreSQL message queue.
 */
export interface PostgresMessageQueueOptions {
  /**
   * The table name to use for the message queue.
   * `"fedify_message_v2"` by default.
   * @default `"fedify_message_v2"`
   */
  readonly tableName?: string;

  /**
   * The channel name to use for the message queue.
   * `"fedify_channel"` by default.
   * @default `"fedify_channel"`
   */
  readonly channelName?: string;

  /**
   * Whether the table has been initialized.  `false` by default.
   *
   * This skips only the table's schema DDL.  Driver-specific runtime setup,
   * such as detecting whether the driver serializes JSON parameters on its
   * own, still runs before the first message is enqueued.  When this option
   * is enabled, add nullable `lease_token uuid`,
   * `lease_until timestamp with time zone`, and `failed_attempts integer`
   * columns without defaults or generation expressions before starting
   * queue consumers.
   * @default `false`
   */
  readonly initialized?: boolean;

  /**
   * The poll interval for the message queue.  5 seconds by default.
   * @default `{ seconds: 5 }`
   */
  readonly pollInterval?: Temporal.Duration | Temporal.DurationLike;

  /**
   * The maximum time to wait for a message handler to complete before
   * considering it hung.  When a handler exceeds this timeout, it is
   * treated as an error and the poll loop moves on to the next message,
   * preventing a single hung handler from permanently blocking the queue.
   * A timed-out handler can still acknowledge its job if it succeeds within
   * 60 seconds of deferral and before the listener stops accepting writes.
   * Once `listen()` returns, any pending timed-out handler leaves its job
   * eligible for retry if it has fewer than 10 recorded failures.
   * A timeout frees the worker slot while the original handler can still run.
   *
   * Use `{ seconds: 0 }` to disable the timeout (not recommended in production).
   *
   * 60 seconds by default.
   * @default `{ seconds: 60 }`
   * @since 2.0.3
   */
  readonly handlerTimeout?: Temporal.Duration | Temporal.DurationLike;
}

/**
 * A message queue that uses PostgreSQL as the underlying storage.
 *
 * @example
 * ```ts
 * import { createFederation } from "@fedify/fedify";
 * import { PostgresKvStore, PostgresMessageQueue } from "@fedify/postgres";
 * import postgres from "postgres";
 *
 * const sql = postgres("postgres://user:pass@localhost/db");
 *
 * const federation = createFederation({
 *   kv: new PostgresKvStore(sql),
 *   queue: new PostgresMessageQueue(sql),
 * });
 * ```
 */
export class PostgresMessageQueue implements MessageQueue {
  readonly atomicEnqueueMany = false;

  // oxlint-disable-next-line typescript/no-empty-object-type
  readonly #sql: Sql<{}>;
  readonly #tableName: string;
  readonly #channelName: string;
  readonly #pollIntervalMs: number;
  readonly #handlerTimeoutMs: number;
  readonly #skipDdl: boolean;
  readonly #parallelWorkers = new AsyncLocalStorage<number | undefined>();
  #initialized = false;
  #initPromise?: Promise<void>;
  #leaseSchema?: Promise<string>;
  #driverSerializesJson = false;

  constructor(
    // oxlint-disable-next-line typescript/no-empty-object-type
    sql: Sql<{}>,
    options: PostgresMessageQueueOptions = {},
  ) {
    this.#sql = sql;
    this.#tableName = options?.tableName ?? "fedify_message_v2";
    this.#channelName = options?.channelName ?? "fedify_channel";
    this.#pollIntervalMs = Temporal.Duration.from(
      options?.pollInterval ?? { seconds: 5 },
    ).total("millisecond");
    this.#handlerTimeoutMs = Temporal.Duration.from(
      options?.handlerTimeout ?? { seconds: 60 },
    ).total("millisecond");
    this.#skipDdl = options?.initialized ?? false;
    Object.defineProperty(this, listenInParallel, {
      value: (
        workers: number,
        handler: (message: unknown) => void | Promise<void>,
        options: MessageQueueListenOptions,
      ) =>
        // An override may await startup and forward just the public options.
        this.#parallelWorkers.run(workers, () => this.listen(handler, options)),
    });
  }

  async enqueue(
    // oxlint-disable-next-line typescript/no-explicit-any
    message: any,
    options?: MessageQueueEnqueueOptions,
  ): Promise<void> {
    await this.initialize();
    const delay = options?.delay ?? Temporal.Duration.from({ seconds: 0 });
    const orderingKey = options?.orderingKey ?? null;
    if (options?.delay) {
      logger.debug("Enqueuing a message with a delay of {delay}...", {
        delay,
        message,
        orderingKey,
      });
    } else {
      logger.debug("Enqueuing a message...", { message, orderingKey });
    }
    await this.#sql`
      INSERT INTO ${this.#sql(this.#tableName)} (message, delay, ordering_key)
      VALUES (
        ${this.#json(message)},
        ${delay.toString()},
        ${orderingKey}
      );
    `;
    logger.debug("Enqueued a message.", { message, orderingKey });
    await this.#notify(delay);
  }

  async enqueueMany(
    // oxlint-disable-next-line typescript/no-explicit-any
    messages: readonly any[],
    options?: MessageQueueEnqueueOptions,
  ): Promise<void> {
    if (messages.length === 0) return;
    await this.initialize();
    const delay = options?.delay ?? Temporal.Duration.from({ seconds: 0 });
    const orderingKey = options?.orderingKey ?? null;
    if (options?.delay) {
      logger.debug("Enqueuing messages with a delay of {delay}...", {
        delay,
        messages,
        orderingKey,
      });
    } else {
      logger.debug("Enqueuing messages...", { messages, orderingKey });
    }
    const insert = async (sql: QueueSql) => {
      for (const message of messages) {
        await sql`
          INSERT INTO ${sql(this.#tableName)} (message, delay, ordering_key)
          VALUES (
            ${this.#json(message)},
            ${delay.toString()},
            ${orderingKey}
          );
        `;
      }
    };
    if (orderingKey == null) {
      await this.#sql.begin((tx) => insert(tx as unknown as QueueSql));
    } else {
      // Keep distinct transaction timestamps for jobs that share a key.
      await insert(this.#sql);
    }
    logger.debug("Enqueued messages.", { messages, orderingKey });
    await this.#notify(delay);
  }

  async #notify(delay: Temporal.Duration): Promise<void> {
    try {
      await this.#sql.notify(this.#channelName, delay.toString());
    } catch (error) {
      // The jobs are already stored.  Rejecting here can cause a caller to
      // insert them again, while polling can deliver them without a wake-up.
      logger.warn(
        "Could not notify PostgreSQL queue channel {channelName} after enqueue. Workers will discover the queued jobs by polling: {error}",
        { channelName: this.#channelName, error },
      );
      return;
    }
    logger.debug("Notified the message queue channel {channelName}.", {
      channelName: this.#channelName,
    });
  }

  async getDepth(): Promise<MessageQueueDepth> {
    await this.initialize();
    const result = await this.#sql`
      SELECT
        COUNT(*) AS queued,
        COUNT(*) FILTER (
          WHERE created + delay <= statement_timestamp()
            AND (lease_until IS NULL OR lease_until <= statement_timestamp())
        ) AS ready
      FROM ${this.#sql(this.#tableName)}
      WHERE COALESCE(failed_attempts, 0) < ${MAX_HANDLER_FAILURES}
        AND (
          lease_token IS NULL OR lease_until IS NULL
          OR lease_until <= statement_timestamp()
        )
    `;
    const queued = Number(result[0].queued);
    const ready = Number(result[0].ready);
    return {
      queued,
      ready,
      delayed: Math.max(0, queued - ready),
    };
  }

  listen(
    // oxlint-disable-next-line typescript/no-explicit-any
    handler: (message: any) => void | Promise<void>,
    options: MessageQueueListenOptions = {},
  ): Promise<void> {
    const parallelWorkers = this.#parallelWorkers.getStore();
    // Consume the count here so handlers do not inherit it for new listeners.
    return this.#parallelWorkers.run(undefined, () =>
      this.#listenInParallel(parallelWorkers, handler, options),
    );
  }

  async #listenInParallel(
    parallelWorkers: number | undefined,
    handler: (message: unknown) => void | Promise<void>,
    options: MessageQueueListenOptions,
  ): Promise<void> {
    await this.initialize();
    const { signal } = options;
    const abortHandlerWait = parallelWorkers != null;
    if (signal?.aborted) return;
    const relation = await this.#ensureLeaseSchema();
    if (signal?.aborted) return;

    // A wake-up arriving during a poll is coalesced into one extra poll per
    // worker.  Other slots can pick up new work while a handler is pending.
    const slots = Array.from({ length: parallelWorkers ?? 1 }, () => ({
      pending: false,
      running: undefined as Promise<void> | undefined,
    }));
    const acknowledgments = new Set<Promise<void>>();
    let closed = false;
    const acknowledgeDeferred = (id: string, deferredUntil: string) => {
      if (closed) return;
      const acknowledgment = this.#acknowledgeDeferred(
        id,
        deferredUntil,
        signal,
      )
        .catch((error) => {
          logger.warn(
            "Could not acknowledge a PostgreSQL queue handler that finished after its timeout for {tableName}: {error}",
            { tableName: this.#tableName, error },
          );
        })
        .finally(() => {
          acknowledgments.delete(acknowledgment);
        });
      // Track the settled operation separately from the uncancellable handler.
      acknowledgments.add(acknowledgment);
    };
    const requestPoll = (trigger: string) => {
      if (signal?.aborted) return;
      for (const slot of slots) {
        slot.pending = true;
        slot.running ??= (async () => {
          try {
            while (slot.pending && !signal?.aborted) {
              slot.pending = false;
              await this.#poll(
                relation,
                handler,
                acknowledgeDeferred,
                abortHandlerWait,
                signal,
              );
            }
          } catch (error) {
            logger.error(
              "Error while polling for messages ({trigger}); will retry on next trigger: {error}",
              { trigger, error },
            );
          } finally {
            slot.running = undefined;
          }
        })();
      }
    };
    const timeouts = new Set<ReturnType<typeof setTimeout>>();
    const listen = await this.#sql.listen(
      this.#channelName,
      (delay) => {
        if (signal?.aborted) return;
        try {
          const durationMs = Temporal.Duration.from(delay).total("millisecond");
          if (durationMs < 1) requestPoll("notify-immediate");
          else {
            const timeout = setTimeout(() => {
              timeouts.delete(timeout);
              requestPoll("notify-delayed");
            }, durationMs);
            timeouts.add(timeout);
          }
        } catch (error) {
          logger.error("Error parsing NOTIFY payload {delay}: {error}", {
            delay,
            error,
          });
          requestPoll("notify-fallback");
        }
      },
      () => requestPoll("subscribe"),
    );
    const interval = setInterval(
      () => requestPoll("interval"),
      this.#pollIntervalMs,
    );
    try {
      if (!signal?.aborted) {
        await new Promise<void>((resolve) =>
          signal?.addEventListener("abort", () => resolve(), { once: true }),
        );
      }
    } finally {
      clearInterval(interval);
      for (const timeout of timeouts) clearTimeout(timeout);
      await Promise.all(slots.map((slot) => slot.running));
      closed = true;
      await Promise.all(acknowledgments);
      try {
        await listen.unlisten();
      } catch (error) {
        if (!isConnectionDestroyedError(error)) {
          logger.error(
            "Error while unlistening from channel {channelName}: {error}",
            { channelName: this.#channelName, error },
          );
        }
      }
    }
  }

  #selectReadyJob(
    sql: QueueSql,
    ordered: boolean,
    filter: postgres.Fragment,
    lockRows: boolean,
  ) {
    const { orderingKind, delayKind, readyAt } = queueClaimIndexKeys(sql);
    const table = sql(this.#tableName);
    const eligible = sql`
      (${orderingKind}) = ${ordered ? 1 : 0}
      AND created + delay < statement_timestamp()
      AND COALESCE(failed_attempts, 0) < ${MAX_HANDLER_FAILURES}
      AND (lease_until IS NULL OR lease_until <= statement_timestamp())
      ${filter}
    `;
    const lock = lockRows ? sql`FOR UPDATE SKIP LOCKED` : sql``;
    // Limit each branch first so only the calendar subset needs a sort.
    // Claim queries may briefly lock one candidate from each subset.
    return sql`
      SELECT id, ordering_key FROM (
        SELECT * FROM (
          SELECT id, ordering_key, created, ${readyAt} AS ready_at
         FROM ${table}
         WHERE ${eligible} AND (${delayKind}) = 0
           AND (${readyAt}) <= statement_timestamp() AT TIME ZONE 'UTC'
         ORDER BY ready_at, created, id
         LIMIT 1 ${lock}
        ) AS elapsed
        UNION ALL
        SELECT * FROM (
          SELECT id, ordering_key, created,
                GREATEST(created + delay, lease_until) AT TIME ZONE 'UTC' AS ready_at
         FROM ${table}
         WHERE ${eligible} AND (${delayKind}) = 1
         ORDER BY ready_at, created, id
         LIMIT 1 ${lock}
        ) AS calendar
      ) AS ready
      ORDER BY ready_at, created, id
      LIMIT 1
    `;
  }

  async #poll(
    relation: string,
    handler: (message: unknown) => void | Promise<void>,
    acknowledgeDeferred: (id: string, deferredUntil: string) => void,
    abortHandlerWait: boolean,
    signal?: AbortSignal,
  ): Promise<void> {
    while (!signal?.aborted) {
      const token = crypto.randomUUID();
      const [unordered] = (await this.#sql`
        WITH candidate AS (
          ${this.#selectReadyJob(this.#sql, false, this.#sql``, true)}
        )
        UPDATE ${this.#sql(this.#tableName)} AS queue
        SET lease_token = ${token},
            lease_until = clock_timestamp() + ${LEASE_DURATION_MS} * interval '1 ms'
        FROM candidate
        WHERE queue.id = candidate.id
        RETURNING queue.id, queue.message, NULL::integer
      `.values()) as unknown as Claim[];
      const claim =
        unordered ?? (await this.#claimOrdered(relation, token, signal));
      if (claim == null) return;
      await this.#handleClaim(
        relation,
        claim,
        token,
        handler,
        acknowledgeDeferred,
        abortHandlerWait,
        signal,
      );
    }
  }

  async #claimOrdered(
    relation: string,
    token: string,
    signal?: AbortSignal,
  ): Promise<Claim | undefined> {
    const tried: string[] = [];
    while (!signal?.aborted) {
      const [candidate] = (await this.#sql<
        { ordering_key: string; ordering_hash: number }[]
      >`
        SELECT ordering_key, pg_catalog.hashtext(ordering_key) AS ordering_hash
        FROM (${this.#selectReadyJob(
          this.#sql,
          true,
          tried.length > 0
            ? this.#sql`AND ordering_key NOT IN ${this.#sql(tried)}`
            : this.#sql``,
          false,
        )}) AS candidate
      `.values()) as unknown as [string, number][];
      if (candidate == null) return;
      const key = candidate[0];
      const orderingHash = candidate[1];
      const claim = await this.#sql.begin(
        "isolation level read committed",
        async (connection) => {
          const tx = connection as unknown as QueueSql;
          const [lock] = await tx<{ acquired: boolean }[]>`
          SELECT pg_try_advisory_xact_lock(hashtext(${relation}), ${orderingHash}::integer)
            AS acquired
        `.values();
          if (!lock?.[0]) return;
          // The statement after acquiring the key lock sees claims and renewals
          // committed by the preceding holder of that lock.
          const filter = tx`
            AND ordering_key = ${key}
            AND NOT EXISTS (
              SELECT 1 FROM ${tx(this.#tableName)}
              WHERE pg_catalog.hashtext(ordering_key) = ${orderingHash}::integer
                AND ordering_key = ${key} AND lease_token IS NOT NULL
                AND lease_until > statement_timestamp()
            )
          `;
          const [row] = (await tx`
          WITH candidate AS (${this.#selectReadyJob(tx, true, filter, true)})
          UPDATE ${tx(this.#tableName)} AS queue
          SET lease_token = ${token},
              lease_until = clock_timestamp() + ${LEASE_DURATION_MS} * interval '1 ms'
          FROM candidate
          WHERE queue.id = candidate.id
          RETURNING queue.id, queue.message, ${orderingHash}::integer
        `.values()) as unknown as Claim[];
          return row;
        },
      );
      if (claim != null) return claim;
      tried.push(key);
    }
  }

  async #handleClaim(
    relation: string,
    claim: Claim,
    token: string,
    handler: (message: unknown) => void | Promise<void>,
    acknowledgeDeferred: (id: string, deferredUntil: string) => void,
    abortHandlerWait: boolean,
    signal?: AbortSignal,
  ): Promise<void> {
    const id = claim[0];
    const message = claim[1];
    const orderingHash = claim[2];
    let renewal: ReturnType<typeof setTimeout> | undefined;
    let renewing: Promise<void> | undefined;
    let finished = false;
    let lost = false;
    const renewalController = new AbortController();
    const renew = async () => {
      try {
        const count = await this.#withLeaseWrite(async (tx) => {
          if (finished) return 0;
          if (orderingHash != null) {
            await tx`SET LOCAL lock_timeout = '1s'`;
            await tx`
              SELECT pg_advisory_xact_lock(
                hashtext(${relation}), ${orderingHash}::integer
              )
            `;
          }
          if (finished) return 0;
          const { count } = await this.#changeLease(tx, id, token, "renew");
          return count;
        }, renewalController.signal);
        if (!finished && count != null) lost = count === 0;
      } catch (error) {
        logger.warn(
          "Could not renew a PostgreSQL queue lease for {tableName}: {error}",
          { tableName: this.#tableName, error },
        );
      }
      if (!finished && !lost) scheduleRenewal();
    };
    const scheduleRenewal = () => {
      renewal = setTimeout(() => {
        renewing = renew();
      }, LEASE_RENEWAL_MS);
    };

    let completion:
      | "acknowledge"
      | "release"
      | "defer"
      | "defer-timeout"
      | "leave-leased" = "release";
    let pendingHandler: Promise<void> | undefined;
    try {
      if (!signal?.aborted) {
        const started = performance.now();
        const [remaining] = await this.#sql<{ remaining_ms: number }[]>`
          SELECT EXTRACT(EPOCH FROM (lease_until - clock_timestamp()))::float8
                 * 1000 AS remaining_ms
          FROM ${this.#sql(this.#tableName)}
          WHERE id = ${id} AND lease_token = ${token}
        `.values();
        const remainingMs = remaining?.[0] ?? 0;
        if (
          !signal?.aborted &&
          remainingMs - (performance.now() - started) > LEASE_RENEWAL_MS
        ) {
          scheduleRenewal();
          completion = "defer";
          pendingHandler = Promise.resolve(handler(message));
          const outcome = await waitForHandler(
            pendingHandler,
            this.#handlerTimeoutMs,
            abortHandlerWait ? signal : undefined,
          );
          // The old invocation can still run.  Leave its key leased until
          // expiry and do not acknowledge a result from the detached handler.
          completion =
            outcome === handlerAborted ? "leave-leased" : "acknowledge";
        }
      }
    } catch (error) {
      if (error instanceof QueueTimeoutError) completion = "defer-timeout";
      logger.error(
        "PostgreSQL queue handler or lease check failed for {tableName}: {error}",
        {
          tableName: this.#tableName,
          error,
        },
      );
    } finally {
      finished = true;
      clearTimeout(renewal);
      renewalController.abort();
      await renewing;
      if (!lost && completion !== "leave-leased") {
        const operation = completion;
        const result = await this.#withLeaseWrite(
          (tx) => this.#changeLease(tx, id, token, operation),
          operation === "defer-timeout" ? signal : undefined,
        );
        if (result?.failedAttempts === MAX_HANDLER_FAILURES) {
          logger.warn(
            "PostgreSQL queue job {jobId} in {tableName} reached {failedAttempts} handler failures. The job remains stored and automatic retries have stopped. Investigate the earlier handler errors, then follow the Fedify changelog to reset this job's retry count after correcting the cause.",
            {
              jobId: id,
              tableName: this.#tableName,
              failedAttempts: result.failedAttempts,
            },
          );
        }
        const deferredUntil = result?.deferredUntil;
        if (deferredUntil != null) {
          void pendingHandler?.then(
            () => acknowledgeDeferred(id, deferredUntil),
            () => {},
          );
        }
      }
    }
  }

  async #withLeaseWrite<T>(
    write: (tx: QueueSql) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T | undefined> {
    if (signal?.aborted) return;
    const acquisition = Promise.withResolvers<undefined>();
    let abandoned = false;
    const onAbort = () => {
      abandoned = true;
      acquisition.resolve(undefined);
    };
    const timer = setTimeout(() => {
      abandoned = true;
      acquisition.reject(
        new QueueTimeoutError(
          "Timed out obtaining a connection for a queue lease write",
        ),
      );
    }, LEASE_WRITE_TIMEOUT_MS);
    const clearAcquisitionWait = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      const transaction = this.#sql.begin(async (connection) => {
        // postgres.js may enter a queued transaction after we stop waiting.
        if (abandoned) return;
        clearAcquisitionWait();
        const tx = connection as unknown as QueueSql;
        // Drain the transaction once it starts.  PostgreSQL aborts a slow
        // statement and the driver waits for the rollback to finish.
        await tx`SELECT set_config('statement_timeout', ${String(
          LEASE_WRITE_TIMEOUT_MS,
        )}, true)`;
        return { result: await write(tx) };
      });
      return (await Promise.race([transaction, acquisition.promise]))?.result;
    } finally {
      clearAcquisitionWait();
    }
  }

  async #acknowledgeDeferred(
    id: string,
    deferredUntil: string,
    signal?: AbortSignal,
  ): Promise<void> {
    // A deferral no longer holds an ordering key.  Only the exact, still
    // pending deferral may be acknowledged, before another worker can claim it.
    // Bind the deadline as text so the driver preserves its microseconds.
    await this.#withLeaseWrite(async (tx) => {
      const table = tx(this.#tableName);
      await tx`
        WITH locked AS MATERIALIZED (
          SELECT id, lease_until FROM ${table}
          WHERE id = ${id} AND lease_token IS NULL
            AND lease_until = ${deferredUntil}::text::timestamp with time zone
          FOR UPDATE
        )
        DELETE FROM ${table}
        WHERE id IN (SELECT id FROM locked WHERE lease_until > clock_timestamp())
          AND lease_token IS NULL
      `;
    }, signal);
  }

  async #changeLease(
    sql: QueueSql,
    id: string,
    token: string,
    operation: "renew" | "acknowledge" | "release" | "defer" | "defer-timeout",
  ): Promise<{
    count: number;
    deferredUntil?: string;
    failedAttempts?: number;
  }> {
    // Lock the row before checking the wall clock.  A statement that waited
    // behind another worker must not act on a lease that expired while waiting.
    const table = sql(this.#tableName);
    const owner = sql`
      WITH locked AS MATERIALIZED (
        SELECT id, lease_until FROM ${table}
        WHERE id = ${id} AND lease_token = ${token}
        FOR UPDATE
      )
    `;
    // Both mutations depend on the materialized row lock above.  A
    // clock_timestamp() qualification on the outer heap scan could be
    // evaluated before the lock, so evaluate it on the locked row.
    const liveOwner = sql`
      ${owner}, live AS MATERIALIZED (
        SELECT id FROM locked WHERE lease_until > clock_timestamp()
      )
    `;
    if (operation === "acknowledge") {
      const result = await sql`
        ${liveOwner}
        DELETE FROM ${table}
        WHERE id IN (SELECT id FROM live) AND lease_token = ${token}
      `;
      return { count: result.count };
    }
    const deferring = operation === "defer" || operation === "defer-timeout";
    const baseDelay = Math.max(1000, this.#pollIntervalMs);
    let until = sql`clock_timestamp() + ${LEASE_DURATION_MS} * interval '1 ms'`;
    if (operation === "release") until = sql`NULL`;
    else if (operation === "defer") {
      until = sql`clock_timestamp() + LEAST(
        ${Math.max(MAX_RETRY_DELAY_MS, baseDelay)}::float8,
        ${baseDelay}::float8 * power(2.0::float8, COALESCE(failed_attempts, 0))
      ) * interval '1 ms'`;
    }
    const result = await sql<
      { lease_until: string | null; failed_attempts: number }[]
    >`
      ${liveOwner}
      UPDATE ${table}
      SET lease_token = ${operation === "renew" ? token : null},
          lease_until = ${until}
          ${
            deferring
              ? sql`, failed_attempts = COALESCE(failed_attempts, 0) + 1`
              : sql``
          }
      WHERE id IN (SELECT id FROM live) AND lease_token = ${token}
      ${deferring ? sql`RETURNING lease_until::text, failed_attempts` : sql``}
    `.values();
    const deferredUntil = result[0]?.[0];
    const failedAttempts = result[0]?.[1];
    return {
      count: result.count,
      deferredUntil:
        operation === "defer-timeout" && typeof deferredUntil === "string"
          ? deferredUntil
          : undefined,
      failedAttempts:
        typeof failedAttempts === "number" ? failedAttempts : undefined,
    };
  }

  /**
   * Initializes the message queue table if it does not already exist.
   * Concurrent calls share one initialization attempt.  If it fails, a later
   * call retries initialization.
   */
  initialize(): Promise<void> {
    if (this.#initialized) return Promise.resolve();
    return (this.#initPromise ??= this.#doInitialize().catch((error) => {
      this.#initPromise = undefined;
      throw error;
    }));
  }

  async #doInitialize(): Promise<void> {
    logger.debug("Initializing the message queue table {tableName}...", {
      tableName: this.#tableName,
    });
    if (!this.#skipDdl) await this.#initializeTable();
    this.#driverSerializesJson = await driverSerializesJson(this.#sql);
    this.#initialized = true;
    logger.debug("Initialized the message queue table {tableName}.", {
      tableName: this.#tableName,
    });
  }

  async #initializeTable(): Promise<void> {
    for (let attempt = 1; attempt <= INITIALIZE_MAX_ATTEMPTS; attempt++) {
      try {
        await this.#sql`
      CREATE TABLE IF NOT EXISTS ${this.#sql(this.#tableName)} (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        message jsonb NOT NULL,
        delay interval DEFAULT '0 seconds',
        created timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
        ordering_key text,
        lease_token uuid,
        lease_until timestamp with time zone,
        failed_attempts integer
      );
    `;
        // Add ordering_key column if it doesn't exist (for existing tables)
        await this.#sql`
      ALTER TABLE ${this.#sql(this.#tableName)}
      ADD COLUMN IF NOT EXISTS ordering_key text;
    `;
        await this.#sql`
      CREATE INDEX IF NOT EXISTS ${this.#sql(
        getQueueIndexName(this.#tableName, "created"),
      )}
      ON ${this.#sql(this.#tableName)} (created);
    `;
        await this.#ensureLeaseSchema();
        // Keep the live-lease probe proportional to the number of claims,
        // rather than scanning the entire backlog for each ordered job.
        await this.#sql`
          CREATE INDEX IF NOT EXISTS ${this.#sql(
            getQueueIndexName(this.#tableName, "lease"),
          )}
          ON ${this.#sql(
            this.#tableName,
          )} (pg_catalog.hashtext(ordering_key), lease_until)
          WHERE lease_token IS NOT NULL
        `;
        const { orderingKind, delayKind, readyAt } = queueClaimIndexKeys(
          this.#sql,
        );
        await this.#sql`
          CREATE INDEX IF NOT EXISTS ${this.#sql(
            getQueueIndexName(this.#tableName, "ready"),
          )}
          ON ${this.#sql(this.#tableName)}
            ((${orderingKind}), (${delayKind}), (${readyAt}), created, id)
        `;
        break;
      } catch (error) {
        if (
          !isInitializationRaceError(error) ||
          attempt >= INITIALIZE_MAX_ATTEMPTS
        ) {
          if (
            error instanceof postgres.PostgresError &&
            error.code === "42501"
          ) {
            this.#warnDdlPermission();
          }
          logger.error(
            "Failed to initialize the message queue table: {error}",
            { error },
          );
          throw error;
        }
        const backoffMs = INITIALIZE_BACKOFF_MS * 2 ** (attempt - 1);
        logger.debug(
          "Initialization raced for table {tableName}; retrying in {backoffMs}ms (attempt {attempt}/{maxAttempts}).",
          {
            tableName: this.#tableName,
            backoffMs,
            attempt,
            maxAttempts: INITIALIZE_MAX_ATTEMPTS,
            error,
          },
        );
        await sleep(backoffMs);
      }
    }
  }

  #ensureLeaseSchema(): Promise<string> {
    return (this.#leaseSchema ??= this.#prepareLeaseSchema().finally(() => {
      this.#leaseSchema = undefined;
    }));
  }

  async #prepareLeaseSchema(): Promise<string> {
    // Describe a table column without executing the query.  This applies
    // driver identifier transforms and resolves the relation afresh.
    const table = this.#sql(this.#tableName);
    const {
      columns: [id],
    } = await this.#sql`SELECT id FROM ${table}`.describe();
    if (!id?.table) {
      throw new Error(
        `Could not resolve PostgreSQL queue table ${this.#tableName}.`,
      );
    }
    const relation = String(id.table);
    const inspect = () =>
      this.#sql<{ name: string; issue: string | null }[]>`
      SELECT expected.name,
        CASE
          WHEN attribute.attname IS NULL THEN 'missing'
          WHEN attribute.atttypid <> expected.type THEN 'unexpected data type'
          WHEN attribute.attnotnull THEN 'must allow NULL'
          WHEN attribute.attgenerated <> '' THEN 'must be writable, without a generation expression'
          WHEN attribute.atthasdef THEN 'must have no default'
        END AS issue
      FROM (VALUES
        ('lease_token', 'uuid'::regtype),
        ('lease_until', 'timestamp with time zone'::regtype),
        ('failed_attempts', 'integer'::regtype)
      ) AS expected(name, type)
      LEFT JOIN pg_catalog.pg_attribute AS attribute
        ON attribute.attrelid = ${relation}::oid
        AND attribute.attname = expected.name
        AND attribute.attnum > 0 AND NOT attribute.attisdropped
      ORDER BY expected.name
    `.values();
    let columns = await inspect();
    if (
      !this.#skipDdl &&
      columns.some((column) => column[1] === "missing") &&
      columns.every((column) => column[1] == null || column[1] === "missing")
    ) {
      await this.#sql.begin(async (connection) => {
        const tx = connection as unknown as QueueSql;
        await tx`SET LOCAL lock_timeout = '5s'`;
        await tx`
          ALTER TABLE ${tx(this.#tableName)}
            ADD COLUMN IF NOT EXISTS lease_token uuid,
            ADD COLUMN IF NOT EXISTS lease_until timestamp with time zone,
            ADD COLUMN IF NOT EXISTS failed_attempts integer
        `;
      });
      columns = await inspect();
    }

    const problems = columns
      .filter((column) => column[1] != null)
      .map((column) => `${column[0]}: ${column[1]}`);
    if (problems.length > 0) {
      logger.warn(
        "PostgreSQL queue workers could not start for {tableName}. Schema issues: {columnProblems}. {schemaManagement} Stop consumers for this table and ask the table owner to add or correct the affected queue columns using the Fedify changelog, then restart the workers. Use nullable lease_token (uuid), lease_until (timestamp with time zone), and failed_attempts (integer), all without defaults or generation expressions.",
        {
          tableName: this.#tableName,
          columnProblems: problems.join(", "),
          initialized: this.#skipDdl,
          schemaManagement: this.#skipDdl
            ? "With initialized: true, Fedify relies on your database administrator to update the queue table."
            : "Fedify adds missing columns automatically when the existing definitions are compatible.",
        },
      );
      throw new Error(
        `PostgreSQL queue table ${this.#tableName} requires a schema upgrade (${problems.join(
          ", ",
        )}).`,
      );
    }
    return relation;
  }

  #warnDdlPermission(): void {
    logger.warn(
      "PostgreSQL queue schema setup for {tableName} lacks DDL permission. Ask the table owner to apply the schema upgrade in the Fedify changelog. Set initialized: true for workers that use a restricted role and restart them after the upgrade.",
      { tableName: this.#tableName },
    );
  }

  /**
   * Drops the message queue table if it exists.
   */
  async drop(): Promise<void> {
    await this.#sql`DROP TABLE IF EXISTS ${this.#sql(this.#tableName)};`;
  }

  #json(value: unknown): Parameter {
    if (this.#driverSerializesJson)
      return this.#sql.json(value as postgres.JSONValue);
    return this.#sql.json(JSON.stringify(value));
  }
}

// cSpell: ignore typname unlisten
