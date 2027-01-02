Message queue
=============

*This API is available since Fedify 0.5.0.*

The `MessageQueue` interface in Fedify provides an abstraction for handling
asynchronous message processing. This document will help you understand
how to choose a `MessageQueue` implementation and how to create your own custom
implementation if needed.


Choosing a `MessageQueue` implementation
----------------------------------------

When choosing an implementation, consider the following factors:

1.  *Runtime environment*: Are you using [Node.js], [Bun], [Deno],
    or another JavaScript runtime?
2.  *Scalability need*: Do you need to support multiple workers or servers?
3.  *Persistence requirements*: Do messages need to survive server restarts?
4.  *Development vs. production*: Are you in a development/testing phase or
    deploying to production?

Fedify provides several built-in `MessageQueue` implementations,
each suited for different use cases:

[Node.js]: https://nodejs.org/
[Bun]: https://bun.sh/
[Deno]: https://deno.com/

### `InProcessMessageQueue`

`InProcessMessageQueue` is a simple in-memory message queue that doesn't persist
messages between restarts. It's best suited for development and testing
environments.

Best for
:   Development and testing.

Pros
:   Simple, no external dependencies.

Cons
:   Not suitable for production, doesn't persist messages between restarts,
    no native retry mechanism.

> [!WARNING]
> `InProcessMessageQueue` cannot run on [Cloudflare Workers].  A delayed
> `enqueue()` schedules a `setTimeout()` and resolves immediately, but a
> Worker isolate can terminate after the response, so the timer may never
> run and the message may never enter the queue.  `listen()` only polls
> in-memory state, which is not guaranteed to survive or be shared across
> requests.  Use
> [`WorkersMessageQueue`](#workersmessagequeue-cloudflare-workers-only) with
> a `queue()` handler, or another durable queue.  Do not treat a delayed
> enqueue as reliable on Workers.

~~~~ typescript twoslash
import type { KvStore } from "@fedify/fedify";
// ---cut-before---
import { createFederation, InProcessMessageQueue } from "@fedify/fedify";

const federation = createFederation<void>({
// ---cut-start---
  kv: null as unknown as KvStore,
// ---cut-end---
  queue: new InProcessMessageQueue(),  // [!code highlight]
  // ... other options
});
~~~~

### [`RedisMessageQueue`]

To use [`RedisMessageQueue`], you need to install the *@fedify/redis* package:

::: code-group

~~~~ bash [npm]
npm add @fedify/redis
~~~~

~~~~ bash [pnpm]
pnpm add @fedify/redis
~~~~

~~~~ bash [Yarn]
yarn add @fedify/redis
~~~~

~~~~ bash [Bun]
bun add @fedify/redis
~~~~

~~~~ bash [Deno]
deno add jsr:@fedify/redis
~~~~

:::

[`RedisMessageQueue`] is a message queue implementation that uses Redis as
the backend. It provides scalability and high performance, making it
suitable for production use across various runtimes.  It requires a Redis
server setup and management.

Best for
:   Production use across various runtimes.

Pros
:   Persistent, scalable, supports multiple workers.

Cons
:   Requires Redis setup and management.

~~~~ typescript twoslash
import type { KvStore } from "@fedify/fedify";
// ---cut-before---
import { createFederation } from "@fedify/fedify";
import { RedisMessageQueue } from "@fedify/redis";
import Redis from "ioredis";

const federation = createFederation<void>({
// ---cut-start---
  kv: null as unknown as KvStore,
// ---cut-end---
  queue: new RedisMessageQueue(() => new Redis()),  // [!code highlight]
  // ... other options
});
~~~~

[`RedisMessageQueue`]: https://jsr.io/@fedify/redis/doc/mq/~/RedisMessageQueue

### [`PostgresMessageQueue`]

To use [`PostgresMessageQueue`], you need to install the `@fedify/postgres`
package and the `postgres` ([Postgres.js]) driver first:

::: code-group

~~~~ bash [npm]
npm add @fedify/postgres postgres
~~~~

~~~~ bash [pnpm]
pnpm add @fedify/postgres postgres
~~~~

~~~~ bash [Yarn]
yarn add @fedify/postgres postgres
~~~~

~~~~ bash [Bun]
bun add @fedify/postgres postgres
~~~~

~~~~ bash [Deno]
deno add jsr:@fedify/postgres npm:postgres@^3.4.7
~~~~

:::

See [*Postgres.js versions*](./kv.md#postgres-js-versions) for the supported
versions and their requirements.

[`PostgresMessageQueue`] is a message queue implementation that uses
a PostgreSQL database as the message queue backend.  Under the hood,
it uses a table for maintaining the queue, and [`LISTEN`]/[`NOTIFY`] for
real-time message delivery.  It's suitable for production use if you
already rely on PostgreSQL in your application.

The `handlerTimeout` option defaults to 60 seconds; set it to `{ seconds: 0 }`
to disable it.  See
[Handler timeouts and application cleanup](#handler-timeouts-and-application-cleanup)
for what this limit covers.

Best for
:   Production use, a system that already uses PostgreSQL.

Pros
:   Persistent, scalable, supports multiple workers.

Cons
:   Requires PostgreSQL setup.

~~~~ typescript{6-8} twoslash
import type { KvStore } from "@fedify/fedify";
// ---cut-before---
import { createFederation } from "@fedify/fedify";
import { PostgresMessageQueue } from "@fedify/postgres";
import postgres from "postgres";

const federation = createFederation<void>({
// ---cut-start---
  kv: null as unknown as KvStore,
// ---cut-end---
  queue: new PostgresMessageQueue(
    postgres("postgresql://user:pass@localhost/db"),
  ),
  // ... other options
});
~~~~

PostgreSQL keeps a queued job until its handler succeeds.  If a worker
stops while processing a job, another worker can pick it up after its lease
expires.  A job can run more than once, for example if its handler produces
side effects before the worker can acknowledge it.  Design handlers to
tolerate repeated delivery.  After a timeout the queue waits 60 seconds before
offering the job again if it has retries remaining.  A handler that succeeds
during that delay can still acknowledge it before the listener is aborted.
Shutdown drains lease writes already in progress.  PostgreSQL's statement
timeout limits execution on the server.  The listener still needs the
connection to deliver the outcome or report a failure.  If shutdown skips a
timed-out handler's deferral while it is waiting for a connection, the existing
lease expires normally.  A handler that finishes after `listen()` returns
leaves its job stored and subject to the retry limit.  Once the queue defers a
failed or timed-out job, other ready jobs with the same ordering key can run.

Use a separate PostgreSQL connection pool for application handlers that can
hold long-running transactions.  If a handler exhausts the queue's pool,
a worker waiting for a connection to poll can delay listener shutdown,
even after that handler times out.

A table lock can also delay an in-flight claim during shutdown.  To limit
lock waits on the server, set `lock_timeout` for the queue's connection pool,
for example `postgres(url, { connection: { lock_timeout: 5000 } })` for a
five-second limit per lock acquisition.  After a claim hits the limit, an
active listener can retry on the next poll.  This setting applies once
PostgreSQL receives the query.  Allow separately for connection pool
acquisition and network delays.

Workers choose the earliest-ready job within each claim path.  A readiness
index orders jobs with elapsed delays, while delays containing calendar days
or months use the worker connection's time zone.  A handler error starts an
exponential retry delay at the larger of one second and `pollInterval`.  The
delay doubles up to 60 seconds, or stays at the initial delay if it already
exceeds 60 seconds.  After ten recorded handler errors or timeouts, PostgreSQL
keeps the job and payload in the table, stops retrying it, and logs the job ID
and table name.  See the [changelog](../changelog.md) for the SQL to resume a
parked job after correcting the cause.  A crash or shutdown that leaves a lease
to expire does not count as a handler failure. Fedify catches inbox listener
errors and handles them through its inbox retry policy.  When that policy gives
up, the queue handler returns and PostgreSQL acknowledges the job.

If a notification fails after an enqueue has stored the job, workers can
still find it by polling.  PostgreSQL stores an unkeyed `enqueueMany()` batch
in one transaction.  Fedify fans out deliveries with ordering keys by
enqueueing each destination separately.  If only some of those enqueues
succeed, retrying the fanout can enqueue deliveries to those inboxes again.

Fedify stores a retry job and acknowledges the original in separate
operations.  If a connection drops after the retry job is stored but
before the worker receives the result, both jobs can run.

Same-key exclusion applies while workers can see a live lease.  If renewal
fails and the lease expires, another worker can start a job with that key
while the previous handler is still running.  Set
`handlerTimeout: { seconds: 0 }` to keep a local worker slot occupied until
its handler settles.  Lease renewal is still required for ordering across
workers.

Update *@fedify/fedify* and *@fedify/postgres* together when using
[`ParallelMessageQueue`](#parallel-message-processing).  Pass the
`PostgresMessageQueue` directly to `ParallelMessageQueue`.  Apply any
custom decorator outside the resulting parallel queue.  If the decorator wraps
a handler, have it return the handler's result.  A decorator between
them that forwards only public queue methods uses the generic parallel
scheduler, which can acknowledge a job before the handler finishes.

Workers use connections for short database operations and release them during
handler execution.  The queue also uses a connection for PostgreSQL
notifications.

#### Upgrading existing PostgreSQL queues

Stop all consumers that share a queue table before upgrading.  By default,
Fedify adds the queue state columns during initialization.  Start one upgraded
process to complete the change, then start the remaining consumers.
The first upgraded producer can also trigger initialization on enqueue.
Automatic index creation can block writes, so pause producers during
automatic setup or use the manual migration and concurrent index builds
described in the [changelog](../changelog.md).

For the manual migration, set `initialized: true` on every upgraded queue
instance sharing the table, including producers.  This keeps a producer's
first enqueue from building a second index under the automatic name.
Before adding columns, restrict dedicated producer roles to column-level
`INSERT` on `message`, `delay`, and `ordering_key`.  Verify that the roles
have no table-level `INSERT` or `UPDATE`, including through inherited roles
or `PUBLIC`.  This applies to automatic setup as well when roles are
separate.  The [changelog](../changelog.md) provides the grant and
verification SQL.  Have the table owner apply the migration before starting
upgraded workers.  Replace `public.fedify_message_v2` with your actual schema
and queue table.

~~~~ sql
ALTER TABLE "public"."fedify_message_v2"
  ADD COLUMN IF NOT EXISTS "lease_token" uuid,
  ADD COLUMN IF NOT EXISTS "lease_until" timestamp with time zone,
  ADD COLUMN IF NOT EXISTS "failed_attempts" integer;
~~~~

All three columns must allow `NULL` and have no defaults or generation
expressions.  Before starting upgraded workers, verify that each producer-only
role has no effective `INSERT` or `UPDATE` on these columns.  If broad grants
were in effect when the columns were added, have the table owner review rows
written during that interval before starting workers.

The worker role needs `SELECT` and `UPDATE` privileges on the queue state
columns, in addition to its existing queue permissions.  With row-level
security, check that each worker's `UPDATE` policy for claiming jobs covers the
same jobs as its `DELETE` policy for acknowledging them.  Keep existing
deletion restrictions and narrow the claim policy if needed.  A worker that can
claim a job it cannot delete can run its handler and leave the job eligible for
retry.  Workers sharing an ordering key also need visibility into all jobs with
that key.  When worker roles must keep their jobs private from one another,
give each visibility group its own queue table.  If you need to order work
across those groups, coordinate that ordering in the application.

When restricting a worker's permissions after deployment, restrict its
ability to claim jobs through `UPDATE` as well as its ability to acknowledge
them through `DELETE`.  Revoking `DELETE` alone can leave the worker able to
dispatch handlers.  Applications with independent processing restrictions
should enforce them before passing the payload to the handler.

When a manually managed table is missing the columns or has incompatible
definitions, the listener logs a warning with the table name and how to fix
it.  Apply the migration and restart the workers.  See the
[changelog](../changelog.md) for verification SQL and rollback instructions.
Build the readiness index after adding the columns.  For queues that use
ordering keys, also build the live-lease index.  If either concurrent build
fails, use the changelog's index verification query before rerunning it.

[`PostgresMessageQueue`]: https://jsr.io/@fedify/postgres/doc/mq/~/PostgresMessageQueue
[Postgres.js]: https://github.com/porsager/postgres
[`LISTEN`]: https://www.postgresql.org/docs/current/sql-listen.html
[`NOTIFY`]: https://www.postgresql.org/docs/current/sql-notify.html

### `AmqpMessageQueue`

To use [`AmqpMessageQueue`], you need to install the *@fedify/amqp* package
first:

::: code-group

~~~~ bash [npm]
npm add @fedify/amqp
~~~~

~~~~ bash [pnpm]
pnpm add @fedify/amqp
~~~~

~~~~ bash [Yarn]
yarn add @fedify/amqp
~~~~

~~~~ bash [Bun]
bun add @fedify/amqp
~~~~

~~~~ bash [Deno]
deno add jsr:@fedify/amqp
~~~~

:::

> [!NOTE]
>
> Although it's theoretically possible to be used with any AMQP 0-9-1 broker,
> [`AmqpMessageQueue`] is primarily designed for and tested with [RabbitMQ].

[`AmqpMessageQueue`] is a message queue implementation that uses AMQP 0-9-1
for message delivery.  The best-known AMQP broker is [RabbitMQ].  It provides
scalability and high performance, making it suitable for production use across
various runtimes.  It requires an AMQP broker setup and management.

Best for
:   Production use across various runtimes.

Pros
:   Persistent, reliable, scalable, supports multiple workers.

Cons
:   Requires AMQP broker setup and management.

~~~~ typescript twoslash
import type { KvStore } from "@fedify/fedify";
// ---cut-before---
import { createFederation } from "@fedify/fedify";
import { AmqpMessageQueue } from "@fedify/amqp";
import { connect } from "amqplib";

const federation = createFederation({
// ---cut-start---
  kv: null as unknown as KvStore,
// ---cut-end---
  queue: new AmqpMessageQueue(await connect("amqp://localhost")),  // [!code highlight]
  // ... other options
});
~~~~

*[AMQP]: Advanced Message Queuing Protocol
[`AmqpMessageQueue`]: https://jsr.io/@fedify/amqp/doc/mq/~/AmqpMessageQueue
[RabbitMQ]: https://www.rabbitmq.com/

### [`MysqlMessageQueue`]

*This API is available since Fedify 2.1.0.*

To use [`MysqlMessageQueue`], you need to install the *@fedify/mysql* package
first:

::: code-group

~~~~ bash [npm]
npm add @fedify/mysql mysql2
~~~~

~~~~ bash [pnpm]
pnpm add @fedify/mysql mysql2
~~~~

~~~~ bash [Yarn]
yarn add @fedify/mysql mysql2
~~~~

~~~~ bash [Bun]
bun add @fedify/mysql mysql2
~~~~

~~~~ bash [Deno]
deno add jsr:@fedify/mysql
~~~~

:::

[`MysqlMessageQueue`] is a message queue implementation that uses a MySQL or
MariaDB database as the backend.  Since MySQL and MariaDB do not provide a
`LISTEN`/`NOTIFY` mechanism, it uses **polling** to discover new messages.
The polling interval is configurable and defaults to 1 second to minimize
latency; this is shorter than the default for PostgreSQL-backed queues.

Concurrent workers are safely supported via `SELECT … FOR UPDATE SKIP LOCKED`
and MySQL advisory locks (`GET_LOCK`/`RELEASE_LOCK`).

> [!NOTE]
> `MysqlMessageQueue` requires MySQL 8.0+ or MariaDB 10.6+ for
> `SELECT … FOR UPDATE SKIP LOCKED` support.

> [!NOTE]
> Because `MysqlMessageQueue` uses polling rather than a push-based
> notification system, there is an inherent latency between when a message
> is enqueued and when it is delivered.  With the default 1-second poll
> interval, messages may take up to 1 second to be picked up.  You can
> lower the `pollInterval` option to reduce this latency at the cost of
> additional database load.

The `handlerTimeout` option defaults to 60 seconds; set it to `{ seconds: 0 }`
to disable it.  See
[Handler timeouts and application cleanup](#handler-timeouts-and-application-cleanup)
for what this limit covers.

Best for
:   Production use in systems that already use MySQL or MariaDB.

Pros
:   Persistent, supports multiple workers, minimal additional infrastructure
    for MySQL/MariaDB users.

Cons
:   Polling-based delivery (up to `pollInterval` latency); requires
    MySQL 8.0+ or MariaDB 10.6+.

~~~~ typescript twoslash
import type { KvStore } from "@fedify/fedify";
// ---cut-before---
import { createFederation } from "@fedify/fedify";
import { MysqlMessageQueue } from "@fedify/mysql";
import mysql from "mysql2/promise";

const pool = mysql.createPool("mysql://user:pass@localhost/db");
const federation = createFederation<void>({
// ---cut-start---
  kv: null as unknown as KvStore,
// ---cut-end---
  queue: new MysqlMessageQueue(pool),  // [!code highlight]
  // ... other options
});
~~~~

[`MysqlMessageQueue`]: https://jsr.io/@fedify/mysql/doc/mq/~/MysqlMessageQueue

### `SqliteMessageQueue`

*This API is available since Fedify 2.0.0.*

To use [`SqliteMessageQueue`], you need to install the *@fedify/sqlite* package
first:

::: code-group

~~~~ bash [npm]
npm add @fedify/sqlite
~~~~

~~~~ bash [pnpm]
pnpm add @fedify/sqlite
~~~~

~~~~ bash [Yarn]
yarn add @fedify/sqlite
~~~~

~~~~ bash [Bun]
bun add @fedify/sqlite
~~~~

~~~~ bash [Deno]
deno add jsr:@fedify/sqlite
~~~~

:::

[`SqliteMessageQueue`] is a message queue implementation that uses SQLite as
the backend.  It uses polling to check for new messages and is designed for
single-node deployments.  It's suitable for development, testing, and
small-scale production use where simplicity is preferred over high throughput.
It uses native sqlite modules, [`node:sqlite`] for Node.js and Deno,
[`bun:sqlite`] for Bun.

Best for
:   Development and testing.

Pros
:   Simple, persistent with minimal configuration.

Cons
:   Limited scalability, not suitable for high-traffic production.

> [!NOTE]
> `SqliteMessageQueue` uses `DELETE ... RETURNING` to atomically fetch and
> delete the oldest message that is ready to be processed.  This requires
> SQLite 3.35.0 or later.

::: code-group

~~~~ typescript twoslash [Node.js]
import type { KvStore } from "@fedify/fedify";
// ---cut-before---
import { DatabaseSync } from "node:sqlite";
import { createFederation } from "@fedify/fedify";
import { SqliteMessageQueue } from "@fedify/sqlite";

const db = new DatabaseSync(":memory:");
const federation = createFederation<void>({
  // ...
  // ---cut-start---
    kv: null as unknown as KvStore,
  // ---cut-end---
  queue: new SqliteMessageQueue(db),  // [!code highlight]
});
~~~~

~~~~ typescript [Bun]
import type { KvStore } from "@fedify/fedify";
// ---cut-before---
import { Database } from "bun:sqlite";
import { createFederation } from "@fedify/fedify";
import { SqliteMessageQueue } from "@fedify/sqlite";

const db = new Database(":memory:");
const federation = createFederation<void>({
  // ...
  // ---cut-start---
    kv: null as unknown as KvStore,
  // ---cut-end---
  queue: new SqliteMessageQueue(db),  // [!code highlight]
});
~~~~

~~~~ typescript twoslash [Deno]
import type { KvStore } from "@fedify/fedify";
// ---cut-before---
import { DatabaseSync } from "node:sqlite";
import { createFederation } from "@fedify/fedify";
import { SqliteMessageQueue } from "@fedify/sqlite";

const db = new DatabaseSync(":memory:");
const federation = createFederation<void>({
  // ...
  // ---cut-start---
    kv: null as unknown as KvStore,
  // ---cut-end---
  queue: new SqliteMessageQueue(db),  // [!code highlight]
});
~~~~

:::

[`SqliteMessageQueue`]: https://jsr.io/@fedify/sqlite/doc/mq/~/SqliteMessageQueue
[`node:sqlite`]: https://nodejs.org/api/sqlite.html
[`bun:sqlite`]: https://bun.com/docs/runtime/sqlite

### `DenoKvMessageQueue` (Deno only)

> [!WARNING]
> `DenoKvMessageQueue` is deprecated since Fedify 2.5.0.
> [Deno's team is joining Cloudflare][deno-announcement], and Deno KV is built
> primarily for Deno Deploy, which is shutting down.  Fedify keeps supporting
> `@fedify/denokv` throughout the 2.x series, but the package will be removed
> in Fedify 3.0.0.  Use [`SqliteMessageQueue`] for local or single-node
> deployments, or [`PostgresMessageQueue`], [`RedisMessageQueue`],
> [`MysqlMessageQueue`], [`AmqpMessageQueue`], or [`WorkersMessageQueue`] for
> production.  See [#1336] for the removal plan.

To use the [`DenoKvMessageQueue`], you need to install the *@fedify/denokv*
package first:

::: code-group

~~~~ bash [Deno]
deno add jsr:@fedify/denokv
~~~~

:::

[`DenoKvMessageQueue`] is a message queue implementation for [Deno] runtime that
uses Deno's built-in [`Deno.openKv()`] API. It provides persistent storage and
good performance for Deno environments.  It can be used in existing Deno
applications.

Best for
:   Existing Deno applications.  Not recommended for new projects.

Pros
:   Persistent, scalable, easy to set up, native retry with exponential backoff.

Cons
:   Only available in Deno runtime, and deprecated since Fedify 2.5.0.  Deno KV
    limits a message to 64 KiB, so an incoming activity too large for it is
    processed immediately instead of being enqueued (since Fedify 2.5.0).

~~~~ typescript
import { createFederation } from "@fedify/fedify";
import { DenoKvMessageQueue } from "@fedify/denokv";

const kv = await Deno.openKv();
const federation = createFederation<void>({
  queue: new DenoKvMessageQueue(kv),  // [!code highlight]
  // ... other options
});
~~~~

[deno-announcement]: https://deno.com/blog/cloudflare
[`WorkersMessageQueue`]: https://jsr.io/@fedify/cfworkers/doc/~/WorkersMessageQueue
[#1336]: https://github.com/fedify-dev/fedify/issues/1336
[`DenoKvMessageQueue`]: https://jsr.io/@fedify/denokv/doc/~/DenoKvMessageQueue
[`Deno.openKv()`]: https://docs.deno.com/api/deno/~/Deno.openKv

### `WorkersMessageQueue` (Cloudflare Workers only)

*This API is available since Fedify 1.6.0.*

To use the [`WorkersMessageQueue`], you need to install the *@fedify/cfworkers*
package first:

::: code-group

~~~~ bash [npm]
npm add @fedify/cfworkers
~~~~

~~~~ bash [pnpm]
pnpm add @fedify/cfworkers
~~~~

~~~~ bash [Yarn]
yarn add @fedify/cfworkers
~~~~

~~~~ bash [Bun]
bun add @fedify/cfworkers
~~~~

~~~~ bash [Deno]
deno add jsr:@fedify/cfworkers
~~~~

:::

`WorkersMessageQueue` is a message queue implementation for [Cloudflare Workers]
that uses Cloudflare's built-in [Cloudflare Queues] API.  It provides
scalability and high performance, making it suitable for production use in
Cloudflare Workers environments.  It requires a Cloudflare Queues setup and
management.

Best for
:   Production use in Cloudflare Workers environments.

Pros
:   Persistent, reliable, scalable, easy to set up, native retry with
    exponential backoff and dead-letter queues.

Cons
:   Only available in Cloudflare Workers runtime.

~~~~ typescript twoslash
// @noErrors: 2322 2345
import type { FederationBuilder, KvStore } from "@fedify/fedify";
const builder = undefined as unknown as FederationBuilder<void>;
// ---cut-before---
import type { Federation, Message } from "@fedify/fedify";
import { WorkersMessageQueue } from "@fedify/cfworkers";

export default {
  async fetch(request, env, ctx) {
    const federation: Federation<void> = await builder.build({
// ---cut-start---
      kv: undefined as unknown as KvStore,
// ---cut-end---
      queue: new WorkersMessageQueue(env.QUEUE_BINDING),
      // Cloudflare Queues cannot be polled, so the queue() handler below
      // consumes the messages instead of Federation.startQueue():
      manuallyStartQueue: true,
    });
    // Omit the rest of the code for brevity
  },

  // Since defining a `queue()` method is the only way to consume messages
  // from the queue in Cloudflare Workers, we need to define it so that
  // the messages can be manually processed by `Federation.processQueuedTask()`
  // method:
  async queue(batch, env, ctx) {
    const federation: Federation<void> = await builder.build({
// ---cut-start---
      kv: undefined as unknown as KvStore,
// ---cut-end---
      queue: new WorkersMessageQueue(env.QUEUE_BINDING),
      // Inbox listeners run inside processQueuedTask() and may call
      // ctx.sendActivity(), which would otherwise start the queue workers
      // automatically:
      manuallyStartQueue: true,
    });
    for (const msg of batch.messages) {
      await federation.processQueuedTask(
        undefined,  // You need to pass your context data here
        msg.body as Message,  // You need to cast the message body to `Message`
      );
    }
  }
} satisfies ExportedHandler<{ QUEUE_BINDING: Queue }>;
~~~~

> [!NOTE]
> Since your `Queue` is not bound to a global variable, but rather passed as
> an argument to the `fetch()` and `queue()` methods, you need to instantiate
> your `Federation` object inside these methods, rather than at the top level.
>
> For better organization, you probably want to use a builder pattern to
> register your dispatchers and listeners before instantiating the `Federation`
> object.  See the [*Builder pattern for structuring*
> section](./federation.md#builder-pattern-for-structuring) for details.

> [!NOTE]
> The [Cloudflare Queues] API does not provide a way to poll messages from
> the queue, so `WorkersMessageQueue.listen()` method always throws
> a `TypeError` when invoked.  Instead, you should define a `queue()` method
> in your Cloudflare worker, which will be called by the Cloudflare Queues
> API when new messages are available in the queue.  Inside the `queue()`
> method, you need to call `Federation.processQueuedTask()` method to manually
> process the messages.  The `queue()` method is the only way to consume
> messages from the queue in Cloudflare Workers.
>
> Set `~FederationOptions.manuallyStartQueue` to `true` for the same reason.
> Otherwise Fedify tries to start the queue workers automatically the first time
> an activity is received or sent, and since `listen()` throws, it logs a
> warning through [LogTape](./log.md) that the workers could not be started.
> The workers are not started on this runtime either way; the option prevents
> that unsuccessful attempt and the warning.

> [!NOTE]
> If you use `~MessageQueueEnqueueOptions.orderingKey` with
> `WorkersMessageQueue`, you also need to provide a KV namespace for ordering
> locks and pass each raw queue message through
> `~WorkersMessageQueue.processMessage()` before calling
> `Federation.processQueuedTask()`.  Otherwise, the ordering key is embedded in
> the message, but not enforced when the worker consumes it.
>
> ~~~~ typescript
> import { createFederationBuilder, type Message } from "@fedify/fedify";
> import { WorkersD1KvStore, WorkersMessageQueue } from "@fedify/cfworkers";
>
> type Env = {
>   DB: D1Database;
>   QUEUE_BINDING: Queue;
>   ORDERING_KV: KVNamespace<string>;
> };
>
> const builder = createFederationBuilder<Env>();
>
> export default {
>   async queue(batch: MessageBatch<unknown>, env: Env): Promise<void> {
>     const queue = new WorkersMessageQueue(env.QUEUE_BINDING, {
>       orderingKv: env.ORDERING_KV,
>     });
>     const federation = await builder.build({
>       kv: new WorkersD1KvStore(env.DB, { initialized: true }),
>       queue,
>     });
>
>     for (const message of batch.messages) {
>       const result = await queue.processMessage(message.body);
>       if (!result.shouldProcess) {
>         message.retry();
>         continue;
>       }
>       try {
>         await federation.processQueuedTask(
>           env,
>           result.message as Message,
>         );
>         message.ack();
>       } finally {
>         await result.release?.();
>       }
>     }
>   },
> };
> ~~~~

[Cloudflare Workers]: https://workers.cloudflare.com/
[Cloudflare Queues]: https://developers.cloudflare.com/queues/

### `NetlifyMessageQueue` (Netlify Functions only)

*This API is available since Fedify 2.4.0.*

To use [`NetlifyMessageQueue`], install *@fedify/netlify* and Netlify's Async
Workloads SDK:

::: code-group

~~~~ bash [npm]
npm add @fedify/netlify @netlify/async-workloads
~~~~

~~~~ bash [pnpm]
pnpm add @fedify/netlify @netlify/async-workloads
~~~~

~~~~ bash [Yarn]
yarn add @fedify/netlify @netlify/async-workloads
~~~~

~~~~ bash [Bun]
bun add @fedify/netlify @netlify/async-workloads
~~~~

~~~~ bash [Deno]
deno add jsr:@fedify/netlify npm:@netlify/async-workloads
~~~~

:::

The PostgreSQL-backed `orderingKv` example below also needs
*@fedify/postgres* and *postgres*:

::: code-group

~~~~ bash [npm]
npm add @fedify/postgres postgres
~~~~

~~~~ bash [pnpm]
pnpm add @fedify/postgres postgres
~~~~

~~~~ bash [Yarn]
yarn add @fedify/postgres postgres
~~~~

~~~~ bash [Bun]
bun add @fedify/postgres postgres
~~~~

~~~~ bash [Deno]
deno add jsr:@fedify/postgres npm:postgres@^3.4.7
~~~~

:::

`NetlifyMessageQueue` publishes queue jobs as [Netlify Async Workloads]
events.  Netlify delivers each event to a request-scoped Function and owns
retries and dead-letter handling.

Best for
:   Fedify applications deployed as Netlify Functions.

Pros
:   Durable delayed delivery, configurable retries and backoff, dead-letter
    storage, and no long-running queue process to operate.

Cons
:   Only supported in Netlify Functions; event payloads are limited to 500 KB.

Create the queue where you build the web application's federation instance:

~~~~ typescript
import { AsyncWorkloadsClient } from "@netlify/async-workloads";
import { NetlifyMessageQueue } from "@fedify/netlify";
import { PostgresKvStore } from "@fedify/postgres";
import postgres from "postgres";

const sql = postgres(process.env.NETLIFY_DB_URL!);
const kv = new PostgresKvStore(sql);
const queue = new NetlifyMessageQueue({
  client: new AsyncWorkloadsClient(),
  orderingKv: kv,
});

const federation = await builder.build({
  kv,
  queue,
  manuallyStartQueue: true,
});
~~~~

`manuallyStartQueue: true` is required.  Async Workloads invokes a consumer
Function instead of exposing a polling API, so `NetlifyMessageQueue.listen()`
throws an actionable `TypeError`.

Netlify's public client has no atomic batch operation, so this adapter's
`enqueueMany()` sends one event per message and declares
`atomicEnqueueMany: false`.  Ordinary batches still send concurrently.  Fedify
rejects a multi-message `enqueueTaskMany()` call with one `deduplicationKey`
before sending, because retrying a partially accepted batch could duplicate
the accepted tasks.

Export the consumer from *netlify/functions/fedify-queue.ts*:

~~~~ typescript
import type { AsyncWorkloadConfig } from "@netlify/async-workloads";
import { createNetlifyQueueHandler } from "@fedify/netlify";
import { builder, kv, queue } from "../../src/federation.ts";

export default createNetlifyQueueHandler({
  queue,
  maxRetries: 4,
  federation: () => builder.build({
    kv,
    queue,
    manuallyStartQueue: true,
  }),
});

export const asyncWorkloadConfig: AsyncWorkloadConfig = {
  events: [queue.eventName],
  maxRetries: 4,
};
~~~~

The federation factory runs once for every event.  Errors from
`Federation.processQueuedTask()` escape the Function so Async Workloads can
retry them.  Invalid event envelopes instead produce Netlify's
`ErrorDoNotRetry`.

Async Workloads routes events in FIFO order but may process many concurrently.
When a message has an `orderingKey`, `NetlifyMessageQueue` therefore reserves a
monotonic sequence with CAS.  A later consumer waits for its sequence with
Async Workloads' durable `step.sleep()`, so waiting does not use the workload's
failure-retry budget and long-running tasks remain exclusive.  Supply a
`KvStore` with `cas()` through `orderingKv`; `PostgresKvStore` with Netlify
Database is the recommended choice.  The durable sleep interval can be changed
with `orderingRetryDelay`.

The handler's `maxRetries` must match `asyncWorkloadConfig.maxRetries`.  A
processing error on the last attempt releases its sequence before Netlify
dead-letters the event.  A timeout or abrupt Function termination cannot run
that cleanup; after confirming the event is permanently dead-lettered, use its
stored ordering metadata to unblock later messages:

~~~~ typescript
await queue.skipOrderingSequence(orderingKey, orderingSequence);
~~~~

Never skip an event that Netlify might still deliver or retry.  Likewise, an
unacknowledged send keeps its sequence reserved instead of risking message
loss.  `NetlifyMessageQueueSendError` exposes the affected `orderingKey` and
`orderingSequence` for deliberate recovery.  The `orderingKv` must also be
crash-safe; `PostgresKvStore` uses a logged table by default, so do not opt into
`unlogged: true` for ordering state.

See [*Netlify Functions*](./deploy.md#netlify-functions) for provisioning,
preview-deploy safety, and retry configuration.

[`NetlifyMessageQueue`]: https://jsr.io/@fedify/netlify/doc/~/NetlifyMessageQueue
[Netlify Async Workloads]: https://docs.netlify.com/build/async-workloads/get-started/


Implementing a custom `MessageQueue`
------------------------------------

If the built-in implementations don't meet your needs, you can create a custom
`MessageQueue`.  Here's a guide to implementing your own:

### Implement the `MessageQueue` interface

Create a class that implements the `MessageQueue` interface, which includes
the `~MessageQueue.enqueue()` and `~MessageQueue.listen()` methods:

~~~~ typescript twoslash
import type {
  MessageQueue,
  MessageQueueDepth,
  MessageQueueEnqueueOptions,
  MessageQueueListenOptions,
} from "@fedify/fedify";

class CustomMessageQueue implements MessageQueue {
  // Set to true if your backend provides native retry mechanisms
  readonly nativeRetrial = false;

  async enqueue(
    message: any,
    options?: MessageQueueEnqueueOptions,
  ): Promise<void> {
    // Implementation here
  }

  async listen(
    handler: (message: any) => Promise<void> | void,
    options: MessageQueueListenOptions = {},
  ): Promise<void> {
    // Implementation here
  }

  // Optional: implement only if your backend can report real counts.
  // async getDepth(): Promise<MessageQueueDepth> {
  //   return { queued, ready, delayed };
  // }
}
~~~~

### Implement `~MessageQueue.enqueue()` method

This method should add the message to your queue system.
Handle the `~MessageQueueEnqueueOptions.delay` option if provided in
`MessageQueueEnqueueOptions`.  If provided, handle the
`~MessageQueueEnqueueOptions.orderingKey` option to ensure messages with the
same ordering key are processed sequentially.  Ensure the method is non-blocking
(use async operations where necessary).

### Implement `~MessageQueue.enqueueMany` method (optional)

*This API is available since Fedify 1.5.0.*

This method should add multiple messages to your queue system at once.
Handle the `~MessageQueueEnqueueOptions.delay` option if provided in
`MessageQueueEnqueueOptions`.  Ensure the method is non-blocking
(use async operations where necessary).

Although this method is optional, it's recommended to implement it
for better performance when enqueuing multiple messages at once.
Otherwise, Fedify will call `~MessageQueue.enqueue()` for each message
individually, which may be less efficient.

### Implement `~MessageQueue.listen()` method

This method should start a process that listens for new messages.
When a message is received, it should call the provided `handler` function.
Ensure proper error handling to prevent the listener from crashing.

> [!NOTE]
> A `Promise` object it returns should never resolve unless the given
> `~MessageQueueListenOptions.signal` is triggered.

### Consider additional features

Here's a list of additional features you might want to implement in your
custom `MessageQueue`:

 -  *Message persistence*: Store messages in a database or file system
    if your backend doesn't provide persistence.
 -  *Multiple workers*: Guarantee a queue can be consumed by multiple workers.
 -  *Message acknowledgment*: Implement message acknowledgment to ensure
    messages are processed only once.

However, you don't need to implement retry logic yourself, as Fedify handles
retrying failed messages automatically.  If your message queue backend provides
native retry mechanisms (like exponential backoff, dead-letter queues, etc.),
you can set the `nativeRetrial` property to `true` to indicate this.
When this property is `true`, Fedify will skip its own retry logic and rely
on your backend to handle retries, avoiding duplicate retry mechanisms.

### Declare `~MessageQueue.maxMessageSize` (optional)

*This API is available since Fedify 2.5.0.*

If your backend cannot hold messages larger than a certain size, set the
`maxMessageSize` property to that size in bytes.  Fedify compares it with
a conservative estimate of a message's serialized size: the length of its JSON
serialization encoded in UTF-8, plus 8 bytes for each JSON value in it, plus
what encoding strings beyond Latin-1 as UTF-16 adds, so that it also bounds
binary serialization formats.  When an incoming activity would
make a larger inbox message, Fedify processes it right away instead of
enqueueing it, as if there were no inbox queue, so that the activity is not
lost.  Leave it unset if your backend has no practical limit.

### Implement `~MessageQueue.getDepth()` method (optional)

*This API is available since Fedify 2.3.0.*

This optional method should return the number of messages still waiting in the
backend queue.  It should not include messages that have already been handed to
a worker for processing.  Return `queued` for the total waiting messages.  If
your backend can cheaply distinguish scheduled messages, also return `ready`
for messages eligible for immediate processing and `delayed` for messages
scheduled for later delivery.

Implement this method if your queue backend exposes an efficient count
operation.  If the platform does not expose reliable counts, omit the method
rather than returning an approximate value that could mislead monitoring.


Parallel message processing
---------------------------

*This API is available since Fedify 1.0.0.*

Fedify supports parallel message processing by running multiple workers
concurrently.  To enable parallel processing, wrap your `MessageQueue` with
`ParallelMessageQueue`, a special implementation of the `MessageQueue` interface
designed to process messages in parallel.  It acts as a decorator for another
`MessageQueue` implementation, allowing for concurrent processing of messages
up to a specified number of workers.  The `ParallelMessageQueue` inherits
the `nativeRetrial` property from the wrapped queue:

~~~~ typescript twoslash
import type { KvStore } from "@fedify/fedify";
// ---cut-before---
import { createFederation, ParallelMessageQueue } from "@fedify/fedify";
import { RedisMessageQueue } from "@fedify/redis";
import Redis from "ioredis";

const baseQueue = new RedisMessageQueue(() => new Redis());

// Use parallelQueue in your Federation configuration
const federation = createFederation<void>({
  queue: new ParallelMessageQueue(baseQueue, 5),  // [!code highlight]
  // ... other options
  // ---cut-start---
  kv: null as unknown as KvStore,
  // ---cut-end---
});
~~~~

With `PostgresMessageQueue`, a timeout frees the worker slot even if its
handler is still running.  A subsequent handler can start in that slot, so
the total number of running handlers can exceed the configured worker count.
Set `handlerTimeout: { seconds: 0 }` if each slot must wait for its handler to
settle while the parallel listener is active.  On abort, the parallel
listener stops waiting for a pending handler regardless of its timeout.  Its
lease stays in place until it expires, at which point the job can run again.
The detached handler can still run, and its late result does not acknowledge
the job.  On abort, a direct PostgreSQL listener waits for its handler to
settle or reach its configured timeout.

> [!NOTE]
> The workers do not run in truly parallel, in the sense that they are not
> running in separate threads or processes.  They are running in the same
> process, but are scheduled to run in parallel.  Hence, this is useful for
> I/O-bound tasks, but not for CPU-bound tasks, which is okay for Fedify's
> workloads.
>
> If your [inbox listeners](./inbox.md) are CPU-bound, you should consider
> running multiple nodes of your application so that each node can process
> messages in parallel with the shared message queue.

When using `ParallelMessageQueue` with [`PostgresMessageQueue`], update both
packages together so jobs are acknowledged after their handlers complete.

`ParallelMessageQueue` starts a detached worker and returns from the wrapped
queue's handler before that worker completes.  The wrapped queue's
`handlerTimeout` therefore does not reliably bound the worker's execution.
For backends that serialize ordering keys internally, returning from that
callback lets another message with the same key run while the worker may
still be active.
A worker failure cannot reject a backend callback that has already returned,
so native backend retries cannot be relied on for detached worker failures.
Wrapping a queue does not cancel stuck handlers or prevent resource exhaustion.
See
[Handler timeouts and application cleanup](#handler-timeouts-and-application-cleanup).


Handler timeouts and application cleanup
----------------------------------------

`PostgresMessageQueue` and `MysqlMessageQueue` have a `handlerTimeout` option
that defaults to 60 seconds.  Set it to `{ seconds: 0 }` to disable the timeout,
which is not recommended in production.  No other bundled backend provides
this handler timeout.

This is a limit on how long the queue waits, not on how long the handler runs.
When it expires, the queue logs an error and stops waiting.  The handler can
still finish a remote request, keep an application transaction open, or write
to the database later.  When the message has an ordering key, the queue's
cleanup releases its own advisory lock and connection.  It does not release a
separate connection or transaction held by your application.  Releasing the
lock also lets a later message with the same key run while the old handler is
still active, so their side effects can overlap.

Timeout expiry alone does not invoke a Fedify inbox error handler or a custom
task's `onError`, and does not guarantee a retry of the dequeued message.
Those paths run only if the handler itself throws or otherwise reaches their
error handling, which may still happen after the timeout.  The queue timeout
does not inject an exception into the handler.

The [built-in document loader timeout](./context.md#timeouts) is a separate
limit.  Since Fedify 2.4.0, it defaults to 10 seconds per call, shared across
redirects, alternate links, retries, and response body reads.  Separate loader
calls and recursive persistence do not automatically share an overall budget.
A fetch timeout is not a database statement timeout.

### Sharing an application budget

Create one application-owned budget for a bounded unit of work, and reuse it
throughout recursive calls.  This example walks at most 20 objects and four
levels of reply targets, with an illustrative 30-second overall budget.
Adjust these bounds to your workload.  The wrapped loader combines the
budget with each caller's signal.  Pass it to every vocabulary accessor that
fetches remote data:

~~~~ typescript twoslash
import type { DocumentLoader } from "@fedify/vocab-runtime";
import { Object as ActivityObject } from "@fedify/vocab";

async function visitReplies(
  root: ActivityObject,
  documentLoader: DocumentLoader,
  contextLoader: DocumentLoader,
): Promise<void> {
  const budget = new AbortController();
  const timer = setTimeout(() => budget.abort(new Error("Work budget expired")), 30_000);
  const withBudget = (loader: DocumentLoader): DocumentLoader => async (url, options) => {
    const call = new AbortController();
    const caller = options?.signal;
    const abortBudget = () => call.abort(budget.signal.reason);
    const abortCaller = () => call.abort(caller?.reason);
    budget.signal.addEventListener("abort", abortBudget, { once: true });
    caller?.addEventListener("abort", abortCaller, { once: true });
    try {
      if (budget.signal.aborted) abortBudget();
      else if (caller?.aborted) abortCaller();
      call.signal.throwIfAborted();
      return await loader(url, { ...options, signal: call.signal });
    } finally {
      budget.signal.removeEventListener("abort", abortBudget);
      caller?.removeEventListener("abort", abortCaller);
    }
  };

  const boundedLoader = withBudget(documentLoader);
  const boundedContextLoader = withBudget(contextLoader);
  let remaining = 19; // The root counts as the first object.
  async function visit(object: ActivityObject, depth: number): Promise<void> {
    budget.signal.throwIfAborted();
    if (remaining <= 0 || depth >= 4) return;
    for await (const reply of object.getReplyTargets({
      documentLoader: boundedLoader,
      contextLoader: boundedContextLoader,
      suppressError: false,
    })) {
      budget.signal.throwIfAborted();
      remaining--;
      if (reply instanceof ActivityObject) await visit(reply, depth + 1);
      if (remaining <= 0) break;
    }
  }

  try {
    await visit(root, 0);
  } finally {
    clearTimeout(timer);
  }
}
~~~~

The timer and signal listeners are cleaned up explicitly.  Both document
fetches and implicit remote JSON-LD context fetches share the same budget.
For persistence, pass the budget to operations that support cancellation and
check it before starting further work.  Release application connections in
`finally`, and use your transaction API to commit or roll back transactions.
Configure database statement timeouts separately where needed.

Cancellation is cooperative: the operation or database driver must support it.
An abort signal cannot forcibly stop unsupported operations, roll back
completed writes, or replace transaction cleanup.  Fedify currently supplies
no task execution signal; custom tasks must create and propagate their own
budget too.


Separating message processing from the main process
---------------------------------------------------

*This API is available since Fedify 1.0.0.*

On high-traffic servers, it's common to separate message processing from
the main server process to avoid blocking the main event loop.  To achieve this,
you can use the `~FederationOptions.manuallyStartQueue` option and
`Federation.startQueue()` method:

::: code-group

~~~~ typescript{12-18} twoslash [Node.js/Bun]
import type { KvStore } from "@fedify/fedify";
// ---cut-before---
import { createFederation } from "@fedify/fedify";
import { RedisMessageQueue } from "@fedify/redis";
import Redis from "ioredis";
import process from "node:process";

const federation = createFederation<void>({
  queue: new RedisMessageQueue(() => new Redis()),
  manuallyStartQueue: true,  // [!code highlight]
  // ... other options
  // ---cut-start---
  kv: null as unknown as KvStore,
  // ---cut-end---
});

// Start the message queue manually only in worker nodes.
// On non-worker nodes, the queue won't be started.
if (process.env.NODE_TYPE === "worker") {
  const controller = new AbortController();
  process.on("SIGINT", () => controller.abort());
  await federation.startQueue(undefined, { signal: controller.signal });
}
~~~~

~~~~ typescript{11-17} twoslash [Deno]
import type { KvStore } from "@fedify/fedify";
// ---cut-before---
import { createFederation } from "@fedify/fedify";
import { RedisMessageQueue } from "@fedify/redis";
import Redis from "ioredis";

const federation = createFederation<void>({
  queue: new RedisMessageQueue(() => new Redis()),
  manuallyStartQueue: true,  // [!code highlight]
  // ... other options
  // ---cut-start---
  kv: null as unknown as KvStore,
  // ---cut-end---
});

// Start the message queue manually only in worker nodes.
// On non-worker nodes, the queue won't be started.
if (Deno.env.get("NODE_TYPE") === "worker") {
  const controller = new AbortController();
  Deno.addSignalListener("SIGINT", () => controller.abort());
  await federation.startQueue(undefined, { signal: controller.signal });
}
~~~~

:::

The key point is to ensure that messages are enqueued only from
the `NODE_TYPE=web` nodes, and messages are processed only from
the `NODE_TYPE=worker` nodes:

| `NODE_TYPE` | Process messages? | Enqueue messages? |
| ----------- | ----------------- | ----------------- |
| `web`       | Do not process    | Enqueue           |
| `worker`    | Process           | Do not enqueue    |

This separation allows you to scale your application by running multiple worker
nodes that process messages concurrently.  It also helps to keep the main
server process responsive by offloading message processing to worker nodes.

> [!NOTE]
> To ensure that messages are enqueued only from the `NODE_TYPE=web` nodes,
> you should not place the `NODE_TYPE=worker` nodes behind a load balancer.

When upgrading to a Fedify release that accepts unsupported inline assertion
keys, upgrade all inbox workers before upgrading the web nodes that enqueue
inbox activities.  An older worker can fail to parse activities containing
these keys before invoking the inbox listener.  An activity whose retries have
ended may need to be resent.


Native retry mechanisms
-----------------------

*This API is available since Fedify 1.7.0.*

Some message queue backends provide their own retry mechanisms with features
like exponential backoff, dead-letter queues, and automatic failure handling.
To avoid duplicate retry logic and improve efficiency, Fedify supports
the `~MessageQueue.nativeRetrial` property on `MessageQueue` implementations.

When `MessageQueue.nativeRetrial` is `true`, Fedify will skip its own retry
logic for ordinary failures and rely on the backend's native retry mechanisms.
When `false` or omitted, Fedify handles retries using its own retry policies.
Fedify still schedules some outgoing retries itself on backends with native
retries, such as those after a [`Retry-After`] header on a
`429 Too Many Requests` or `503 Service Unavailable` response, those of
a delivery to a [portable actor](./send.md#delivering-to-portable-actors) that
leave out a gateway that failed permanently, and those of a send that
[limits its retries](./send.md#limiting-automatic-retries-for-a-send), since
the backend's redelivery would not respect the limit.

[`Retry-After`]: https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Retry-After

### Current implementations

The following implementations currently support native retry:

`DenoKvMessageQueue`
:   Deno KV provides automatic retry with exponential backoff
    (`~MessageQueue.nativeRetrial` is `true`).

`WorkersMessageQueue`
:   Cloudflare Queues provide automatic retry with exponential backoff and
    dead-letter queues (`~MessageQueue.nativeRetrial` is `true`).

[`NetlifyMessageQueue`]
:   Netlify Async Workloads retry failed events
    (`~MessageQueue.nativeRetrial` is `true`).

[`AmqpMessageQueue`]
:   Uses the broker's redelivery when its `nativeRetrial` option is `true`;
    the option is `false` by default.

The following implementations do not yet support native retry:

`InProcessMessageQueue`
:   No native retry support (`~MessageQueue.nativeRetrial` is `false`).

[`RedisMessageQueue`]
:   Native retry support planned for future release.

[`PostgresMessageQueue`]
:   Native retry support planned for future release.

[`MysqlMessageQueue`]
:   No native retry support (`~MessageQueue.nativeRetrial` is `false`).

[`SqliteMessageQueue`]
:   No native retry support (`~MessageQueue.nativeRetrial` is `false`).

`ParallelMessageQueue` inherits the `~MessageQueue.nativeRetrial` value from
the wrapped queue.

### Benefits of native retry

Using native retry mechanisms provides several advantages:

Reduced overhead
:   Eliminates duplicate retry logic between Fedify and the message queue
    backend.

Better reliability
:   Leverages proven retry mechanisms from established queue backends.

Improved observability
:   Backend-native retry mechanisms often provide better monitoring and
    debugging capabilities.

Optimized performance
:   Backend-specific optimizations for retry logic.


Observing outgoing workers
--------------------------

*This API is available since Fedify 2.5.0.*

Register `onWorker` through `Federatable.setOutboundObservers()` to observe
local fanout and outbox execution, including calls to
`Federation.processQueuedTask()`. Reports include the current task, concrete
send count, local result, and actual child enqueue, retry, deferral, or
abandonment actions. They receive the current worker context and data, with
known delivery identities and source metadata restored from the queued message.
Inbox and custom-task processing use separate mechanisms.

A completed worker report means the local path returned normally; it can include
a handled send failure or abandonment. Reports retain caught preparation errors
under `preparationFailures`, even when another gateway succeeds. Actions also
retain their contributing preparation failures, with affected routes and
operation phases. An accepted enqueue can survive a later worker failure, and a
rejected enqueue or batch does not prove the backend accepted nothing. Reports
do not establish backend acknowledgment or future native retry execution. Use
attempt observers for concrete send results and queue depth for messages still
waiting. See
[worker execution and actions](./send.md#worker-execution-and-actions) for
report variants and a typed example.

Metadata callbacks are awaited without a default timeout. Optional
[response-body capture](./send.md#streaming-response-bodies) instead has
explicit byte/time limits; several selected exchanges can accumulate waiting
time within one worker execution. Applications own archival and must handle
recording work that outlives the capture signal or a backend deadline.


Queue depth reporting
---------------------

*This API is available since Fedify 2.3.0.*

Some message queue implementations expose `~MessageQueue.getDepth()` for
observability.  Queue depth means messages still waiting in the backend queue:

`queued`
:   Total waiting messages.  This excludes messages currently being handled by
    a worker.

`ready`
:   Waiting messages eligible for immediate processing.  This value is omitted
    when the backend cannot distinguish ready and delayed messages cheaply.

`delayed`
:   Waiting messages scheduled for later delivery.  This value is omitted when
    the backend cannot distinguish ready and delayed messages cheaply.

For example:

~~~~ typescript twoslash
import type { MessageQueue } from "@fedify/fedify";
declare const queue: MessageQueue;
// ---cut-before---
const depth = await queue.getDepth?.();
if (depth != null) {
  console.log("Queued messages:", depth.queued);
}
~~~~

### Implementation support

| Implementation           | Queue Depth Support                       |
| ------------------------ | ----------------------------------------- |
| `InProcessMessageQueue`  | `queued`, `ready`, `delayed`              |
| [`DenoKvMessageQueue`]   | No reliable platform count                |
| [`RedisMessageQueue`]    | `queued`, `ready`, `delayed`              |
| [`PostgresMessageQueue`] | `queued`, `ready`, `delayed`              |
| [`MysqlMessageQueue`]    | `queued`, `ready`, `delayed`              |
| [`AmqpMessageQueue`]     | `queued`, `ready`, `delayed`[^amqp-depth] |
| [`SqliteMessageQueue`]   | `queued`, `ready`, `delayed`              |
| `WorkersMessageQueue`    | No reliable platform count                |
| `ParallelMessageQueue`   | Same as wrapped queue                     |

If you pass the same `MessageQueue` instance as the shared queue for inbox,
outbox, and fanout work, observability code should report that queue once as a
shared queue.  Reporting the same `getDepth()` result separately for each
logical role would double- or triple-count the backlog.

Queue depth covers only the *backend* side of the queue.  To see what
Fedify's workers are doing with the dequeued messages (enqueue rate, task
processing duration, completion versus failure, and how many tasks are in
flight per process), read the matching [`fedify.queue.task.*` OpenTelemetry
metrics](./opentelemetry.md#instrumented-metrics).  Backlog depth and task
throughput together let you tell a slowly draining queue apart from one
that simply sees less traffic.

[^amqp-depth]: `AmqpMessageQueue` can count the configured ready queues and
               delayed queues created by the same `AmqpMessageQueue` instance.
               AMQP 0-9-1 does not provide a portable queue-listing API, so
               delayed queues created by another process before this instance
               starts are not included until this instance creates or tracks
               them.


Ordering guarantees
-------------------

*This API is available since Fedify 2.0.0.*

By default, message queues do not guarantee the order in which messages are
processed.  This can cause issues when related messages need to be processed
in a specific order.  For example, when a post is created and quickly deleted,
the `Delete` activity might arrive before the `Create` activity, resulting in
“zombie posts” that should have been deleted.

Use `~MessageQueueEnqueueOptions.orderingKey` to group related messages.
The guarantees depend on the backend and on how it handles retries.  In
PostgreSQL, workers that can see a live lease exclude concurrent claims for
its key.  After a lease expires, another worker can start same-key work
while the previous handler is still running.  If a job fails and is
deferred, later ready jobs with the same key can run before its next
attempt.  Use application-level sequencing when the order of effects must
hold through failures or across visibility groups.  Messages without an
ordering key or with different ordering keys can be processed in parallel.

~~~~ typescript twoslash
import type { KvStore, MessageQueue } from "@fedify/fedify";
declare const queue: MessageQueue;
// ---cut-before---
// Group these operations under the same ordering key
await queue.enqueue({ action: "create", noteId: "123" }, { orderingKey: "note:123" });
await queue.enqueue({ action: "update", noteId: "123" }, { orderingKey: "note:123" });
await queue.enqueue({ action: "delete", noteId: "123" }, { orderingKey: "note:123" });

// These messages can be processed in parallel with the above
await queue.enqueue({ action: "create", noteId: "456" }, { orderingKey: "note:456" });
await queue.enqueue({ action: "delete", noteId: "456" }, { orderingKey: "note:456" });
~~~~

### Implementation support

The following implementations support ordering keys:

| Implementation           | Ordering Key Support |
| ------------------------ | -------------------- |
| `InProcessMessageQueue`  | Yes                  |
| [`DenoKvMessageQueue`]   | Yes                  |
| [`RedisMessageQueue`]    | Yes                  |
| [`PostgresMessageQueue`] | Yes                  |
| [`MysqlMessageQueue`]    | Yes                  |
| [`AmqpMessageQueue`]     | Yes[^1]              |
| [`SqliteMessageQueue`]   | Yes                  |
| `WorkersMessageQueue`    | Yes[^2]              |
| [`NetlifyMessageQueue`]  | Yes[^3]              |

> [!NOTE]
> `ParallelMessageQueue` uses embedded keys to sequence messages from
> `DenoKvMessageQueue` and `WorkersMessageQueue`.  PostgreSQL manages ordering
> through its leases.  With multiple workers, Redis and SQLite release
> their ordering locks when the wrapper's callback returns, so another
> handler with the same key can start before the previous one finishes.
> A timed-out PostgreSQL or MySQL handler can continue producing effects after
> another worker becomes eligible to process the same ordering key.

[^1]: `AmqpMessageQueue` requires the [`rabbitmq_consistent_hash_exchange`]
      plugin to be enabled on the RabbitMQ server.  This is a Tier 1 plugin that
      ships with RabbitMQ but is not enabled by default.  Enable it with:

      ~~~~ bash
      rabbitmq-plugins enable rabbitmq_consistent_hash_exchange
      ~~~~
[^2]: `WorkersMessageQueue` requires a Workers KV namespace to be provided for
      ordering key locks. Due to Workers KV's eventual consistency, the ordering
      guarantee is best-effort. For strict ordering requirements, consider using
      Durable Objects.
[^3]: `NetlifyMessageQueue` requires a `KvStore` with `cas()` to be provided
      through its `orderingKv` option.

[`rabbitmq_consistent_hash_exchange`]: https://www.rabbitmq.com/docs/consistent-hash-exchange


Using different message queues for different tasks
--------------------------------------------------

*This API is available since Fedify 1.3.0.*

In some cases, you may want to use different message queues for different tasks,
such as using a faster-but-less-persistent queue for outgoing activities and
a slower-but-more-persistent queue for incoming activities.  To achieve this,
you can pass `FederationQueueOptions` to the `FederationOptions.queue`
option.

For example, the following code shows how to use a [`PostgresMessageQueue`] for
the inbox and a [`RedisMessageQueue`] for the outbox:

~~~~ typescript twoslash
import {
  createFederation,
  type KvStore,
  MemoryKvStore,
  type MessageQueue,
} from "@fedify/fedify";
import { PostgresMessageQueue } from "@fedify/postgres";
import { RedisMessageQueue } from "@fedify/redis";
import postgres from "postgres";
import Redis from "ioredis";

// ---cut-before---
const federation = createFederation<void>({
// ---cut-start---
  kv: null as unknown as KvStore,
// ---cut-end---
  queue: {
    inbox: new PostgresMessageQueue(
      postgres("postgresql://user:pass@localhost/db")
    ),
    outbox: new RedisMessageQueue(() => new Redis()),
  },
  // ... other options
});
~~~~

Or, you can provide a message queue for only the `inbox` or `outbox` by omitting
the other:

~~~~ typescript twoslash
import {
  createFederation,
  type KvStore,
  MemoryKvStore,
  type MessageQueue,
} from "@fedify/fedify";
import { PostgresMessageQueue } from "@fedify/postgres";
import postgres from "postgres";

// ---cut-before---
const federation = createFederation<void>({
// ---cut-start---
  kv: null as unknown as KvStore,
// ---cut-end---
  queue: {
    inbox: new PostgresMessageQueue(
      postgres("postgresql://user:pass@localhost/db")
    ),
    // outbox is not provided; outgoing activities will not be queued
  },
  // ... other options
});
~~~~

When you [manually start a task
worker](#separating-message-processing-from-the-main-process), you can specify
which queue to start (if `queue` is not provided in the options, it will start
all queues).  The following example shows how to start only the `inbox` queue:

::: code-group

~~~~ typescript twoslash [Node.js/Bun]
import type { KvStore } from "@fedify/fedify";
import { createFederation } from "@fedify/fedify";
import { RedisMessageQueue } from "@fedify/redis";
import Redis from "ioredis";
import process from "node:process";

const federation = createFederation<void>({
  queue: new RedisMessageQueue(() => new Redis()),
  manuallyStartQueue: true,  // [!code highlight]
  // ... other options
  // ---cut-start---
  kv: null as unknown as KvStore,
  // ---cut-end---
});

// ---cut-before---
if (process.env.NODE_TYPE === "worker") {
  const controller = new AbortController();
  process.on("SIGINT", () => controller.abort());
  await federation.startQueue(undefined, {
    signal: controller.signal,
    queue: "inbox",  // [!code highlight]
  });
}
~~~~

~~~~ typescript twoslash [Deno]
import type { KvStore } from "@fedify/fedify";
import { createFederation } from "@fedify/fedify";
import { RedisMessageQueue } from "@fedify/redis";
import Redis from "ioredis";

const federation = createFederation<void>({
  queue: new RedisMessageQueue(() => new Redis()),
  manuallyStartQueue: true,  // [!code highlight]
  // ... other options
  // ---cut-start---
  kv: null as unknown as KvStore,
  // ---cut-end---
});

// ---cut-before---
if (Deno.env.get("NODE_TYPE") === "worker") {
  const controller = new AbortController();
  Deno.addSignalListener("SIGINT", () => controller.abort());
  await federation.startQueue(undefined, {
    signal: controller.signal,
    queue: "inbox",  // [!code highlight]
  });
}
~~~~

:::
