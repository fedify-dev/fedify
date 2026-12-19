<!-- deno-fmt-ignore-file -->

@fedify/postgres: PostgreSQL drivers for Fedify
===============================================

[![JSR][JSR badge]][JSR]
[![npm][npm badge]][npm]

This package provides [Fedify]'s [`KvStore`] and [`MessageQueue`]
implementations for PostgreSQL:

 -  [`PostgresKvStore`]
 -  [`PostgresMessageQueue`]

~~~~ typescript
import { createFederation } from "@fedify/fedify";
import { PostgresKvStore, PostgresMessageQueue } from "@fedify/postgres";
import postgres from "postgres";

const sql = postgres("postgresql://user:password@localhost/dbname");

const federation = createFederation({
  kv: new PostgresKvStore(sql),
  queue: new PostgresMessageQueue(sql),
});
~~~~

`PostgresKvStore` uses a crash-safe logged table by default.  For transient
data where losing the table contents after a PostgreSQL crash is acceptable,
pass `{ unlogged: true }` as its second constructor argument.

When a store created by an earlier version still uses an unlogged table, its
next initialization converts that table to logged storage.  PostgreSQL rewrites
the table and takes an `ACCESS EXCLUSIVE` lock during this one-time migration,
so schedule the upgrade accordingly for a large or busy table.

[JSR badge]: https://jsr.io/badges/@fedify/postgres
[JSR]: https://jsr.io/@fedify/postgres
[npm badge]: https://img.shields.io/npm/v/@fedify/postgres?logo=npm
[npm]: https://www.npmjs.com/package/@fedify/postgres
[Fedify]: https://fedify.dev/
[`KvStore`]: https://jsr.io/@fedify/fedify/doc/federation/~/KvStore
[`MessageQueue`]: https://jsr.io/@fedify/fedify/doc/federation/~/MessageQueue
[`PostgresKvStore`]: https://jsr.io/@fedify/postgres/doc/~/PostgresKvStore
[`PostgresMessageQueue`]: https://jsr.io/@fedify/postgres/doc/~/PostgresMessageQueue


Installation
------------

~~~~ sh
deno add jsr:@fedify/postgres  # Deno
npm  add     @fedify/postgres  # npm
pnpm add     @fedify/postgres  # pnpm
yarn add     @fedify/postgres  # Yarn
bun  add     @fedify/postgres  # Bun
~~~~


Upgrading PostgreSQL queues
---------------------------

Stop all consumers sharing a queue table before upgrading.  Fedify adds the
queue state columns during automatic initialization.  For `initialized: true`,
have the table owner add nullable `lease_token uuid`,
`lease_until timestamp with time zone`, and `failed_attempts integer`
columns without defaults before restarting the workers.  Workers need
`SELECT` and `UPDATE` on these columns in addition to existing queue
permissions.  Before adding the queue state columns, restrict each
producer-only role to column-level `INSERT` on `message`, `delay`, and
`ordering_key`.  Verify that these roles have no table-level `INSERT` or
`UPDATE`, including through inherited roles or `PUBLIC`.  The changelog
also provides SQL for building the readiness and live-lease indexes
concurrently on manually managed tables.

After ten recorded handler failures, Fedify retains the job and logs its ID
and table name.  Automatic retries for that job stop.  The [Fedify changelog]
includes migration SQL, verification steps, instructions for resuming a
parked job, and a rollback procedure.  Upgrade *@fedify/fedify* and
*@fedify/postgres* together when using `ParallelMessageQueue` and pass the
`PostgresMessageQueue` directly to it.  Place custom decorators outside the
resulting parallel queue.  If a decorator wraps a handler, have it return the
handler's result.

[Fedify changelog]: https://fedify.dev/changelog
