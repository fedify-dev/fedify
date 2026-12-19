---
links:
  '#1459': https://github.com/fedify-dev/fedify/issues/1459
  '#1487': https://github.com/fedify-dev/fedify/pull/1487
---
 -  Fixed PostgreSQL queue jobs disappearing when a worker stopped before its
    handler finished.  Unfinished jobs become available again after their
    leases expire.  A job may run more than once if a worker stops after a
    handler produces side effects or if its acknowledgment fails.  Use
    idempotent handlers where repeated effects matter.
    [[#1459], [#1487]]

    A timed-out handler can still acknowledge its job if it succeeds during
    the 60-second grace period and the listener has not been aborted.
    Abort stops new late acknowledgments, including while `listen()` is
    still draining.  Shutdown waits for writes already in progress.  The
    server-side statement timeout limits execution on PostgreSQL, and
    the listener waits for the connection to report the transaction outcome
    or fail.
    If a handler can exhaust the queue's connection pool with long-running
    transactions, give it a separate pool.  A poll already waiting for a
    connection can still delay shutdown after the handler times out.
    Another ready job with the same ordering
    key can run during that wait.  If a timed-out handler is still running
    when the queue retries the job, both attempts may produce side effects.
    A timeout frees a worker slot even if the handler is still running, so
    `ParallelMessageQueue` may run more handlers than configured
    workers.  With `handlerTimeout: { seconds: 0 }`, a slot waits for its
    handler while the listener is active.  On abort, the parallel listener
    stops waiting for the handler regardless of its timeout and leaves its
    lease to expire.  The handler can keep running, and its late result does
    not acknowledge the job.  On abort, a direct PostgreSQL listener waits for
    its handler to settle or reach its configured timeout.  If a worker cannot
    renew its lease, another worker can
    start processing the same key after the lease expires, even when the
    handler timeout is disabled.

    Database maintenance can hold table locks that delay claims during
    shutdown.  Set `lock_timeout` on the queue's connection pool to bound
    each server-side lock wait.  For example,
    `postgres(url, { connection: { lock_timeout: 5000 } })` sets a five-second
    limit per lock acquisition.

    Workers pick the earliest-ready job within each claim path.  A
    readiness index stores the sort key for delays in hours or smaller
    units.  Calendar delays in days, months, or years are sorted separately
    using the worker connection's time zone, preserving daylight saving
    behavior.  The wait after a handler error starts at the larger of one
    second and `pollInterval`.  Each subsequent error doubles the delay up to
    60 seconds, or keeps it at the initial delay if that already exceeds 60
    seconds.  Handler timeouts retain the 60-second grace period described
    above.

    After ten recorded failures, including timeouts, the queue stops
    claiming the job and logs a warning with its ID and table name.  The job
    stays in the table with its payload.  Worker crashes and shutdowns that
    leave an active lease to expire do not increment the failure count.
    Fedify handles inbox listener errors through its inbox retry policy.
    When that policy gives up, the queue handler returns and the job is
    acknowledged.

    Investigate the earlier handler errors before resuming a parked job.
    After correcting the cause, run the following as the queue table owner
    or a worker role with the required `SELECT` and `UPDATE` privileges.
    Substitute the actual table and the job ID from the warning.  First
    read the job's `lease_until` with `SELECT` and wait until that time
    has passed.  A detached handler can still be running after the grace
    period, so account for repeated side effects before restarting the job.
    The `UPDATE` must affect one row.  If it affects zero rows, check
    whether the deadline has passed and whether the job is still parked.
    If the deadline is still in the future, wait and rerun the `UPDATE`.
    Workers discover the reset job on their next poll.

    ~~~~ sql
    UPDATE "public"."fedify_message_v2"
    SET failed_attempts = NULL, lease_until = NULL
    WHERE id = '00000000-0000-0000-0000-000000000000'
      AND failed_attempts >= 10
      AND lease_token IS NULL
      AND lease_until <= statement_timestamp();
    ~~~~

    An enqueue that has stored a job succeeds even if its wake-up notification
    fails.  Workers discover the stored job by polling.
    PostgreSQL stores an unkeyed `enqueueMany()` batch in one transaction.
    Fedify enqueues ordered fanout deliveries individually.  If only some
    destinations are queued, retrying the fanout can repeat those deliveries.
    If the database commits a replacement job but the connection drops before
    the worker learns the result, the original job and its replacement can
    both run.  Fedify stores the replacement and acknowledges the original
    in separate operations.

    Stop all consumers that share each queue table before upgrading.  If you
    use `ParallelMessageQueue`, update *@fedify/fedify* and *@fedify/postgres*
    together and pass the `PostgresMessageQueue` directly to
    `ParallelMessageQueue`.  Wrap the resulting parallel queue if you need
    a custom decorator.  If it wraps the handler, have it return the handler's
    result.  An older core or a decorator that forwards only
    public queue methods between the two queues can acknowledge a job after
    scheduling the handler, before it finishes.

    If producers and workers use separate roles, restrict the producer-only
    grants as shown below before running either upgrade procedure.
    When `initialized` is omitted or `false`, start one upgraded process to
    apply the schema upgrade, then start the remaining consumers.  Automatic
    setup requires `CREATE` permission on the schema for a new table.  For an
    existing table, run automatic setup as its owner so it can run
    `ALTER TABLE`.  Use the manual migration for processes that cannot run DDL.

    For manual migration, set `initialized: true` on every upgraded queue
    instance sharing the table, including producers.  Automatic setup uses a
    different index name and would build a second index.  Have the table owner
    run the following before starting upgraded consumers.  The example uses the
    default `fedify_message_v2` table in the `public` schema.  Substitute the
    actual schema and table for your deployment.

    Before adding the queue state columns, restrict each producer-only
    role to the columns it uses to enqueue.  Substitute your actual
    table and role names.  Check effective table privileges and remove
    broad `INSERT` and `UPDATE` grants inherited from other roles or
    `PUBLIC`.  Use a dedicated non-owner role for producers.  Perform this
    step before automatic setup as well when roles are separate.

    ~~~~ sql
    BEGIN;
    REVOKE INSERT, UPDATE ON TABLE "public"."fedify_message_v2"
      FROM "queue_producer";
    GRANT INSERT ("message", "delay", "ordering_key")
      ON TABLE "public"."fedify_message_v2" TO "queue_producer";
    COMMIT;
    ~~~~

    Before adding the columns, verify that each producer-only role has
    neither table-level `INSERT` nor table-level `UPDATE`.  For example:

    ~~~~ sql
    SELECT has_table_privilege('queue_producer', 'public.fedify_message_v2',
                               'INSERT') AS can_insert,
           has_table_privilege('queue_producer', 'public.fedify_message_v2',
                               'UPDATE') AS can_update;
    ~~~~

    Both results must be `false`.  Then add the columns:

    ~~~~ sql
    BEGIN;
    SET LOCAL lock_timeout = '5s';
    ALTER TABLE "public"."fedify_message_v2"
      ADD COLUMN IF NOT EXISTS "lease_token" uuid,
      ADD COLUMN IF NOT EXISTS "lease_until" timestamp with time zone,
      ADD COLUMN IF NOT EXISTS "failed_attempts" integer;
    COMMIT;
    ~~~~

    Adding these nullable columns takes an exclusive table lock.  If the
    lock attempt times out, roll back before retrying and check for open
    transactions.  Older producers with the restricted grants may keep
    adding jobs with their existing column lists, but writes can wait for the
    migration lock.

    As the table owner, verify the column definitions.  Substitute the same
    schema and table names used in the migration.

    ~~~~ sql
    SELECT column_name, data_type, is_nullable, column_default, is_generated
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'fedify_message_v2'
      AND column_name IN ('failed_attempts', 'lease_token', 'lease_until')
    ORDER BY column_name;
    ~~~~

    Expect three rows, with `integer`, `uuid`, and `timestamp with time zone`
    respectively, `YES` for nullability, a `NULL` default, and `NEVER` for
    generation.
    `IF NOT EXISTS` leaves existing definitions intact.  Have the table owner
    correct incompatible definitions before starting the consumers.

    Automatic setup builds a readiness index and a partial index for
    checking ordering keys with active leases.  These index builds can
    block producer writes, including writes from older processes.  Starting
    an upgraded producer first can trigger the builds during enqueue.
    Pause producers for automatic setup, or use `initialized: true` and
    build the indexes concurrently after adding the columns.  Build the
    readiness index for any queue and the live-lease index for queues that
    use ordering keys.  Run each statement outside a transaction block.

    ~~~~ sql
    CREATE INDEX CONCURRENTLY IF NOT EXISTS "fedify_message_v2_ready"
      ON "public"."fedify_message_v2" (
        (CASE WHEN ordering_key IS NULL THEN 0 ELSE 1 END),
        (CASE WHEN EXTRACT(YEAR FROM delay) <> 0 OR EXTRACT(MONTH FROM delay) <> 0
          OR EXTRACT(DAY FROM delay) <> 0 THEN 1 ELSE 0 END),
        (CASE WHEN (CASE WHEN EXTRACT(YEAR FROM delay) <> 0
          OR EXTRACT(MONTH FROM delay) <> 0 OR EXTRACT(DAY FROM delay) <> 0
          THEN 1 ELSE 0 END) = 0
          THEN GREATEST((created AT TIME ZONE 'UTC') + delay,
            lease_until AT TIME ZONE 'UTC') END),
        created, id
      );

    CREATE INDEX CONCURRENTLY IF NOT EXISTS "fedify_message_v2_live_leases"
      ON "public"."fedify_message_v2"
        (pg_catalog.hashtext(ordering_key), lease_until)
      WHERE lease_token IS NOT NULL;
    ~~~~

    Use distinct index names for each queue table in the same schema.
    If a concurrent build fails, verify the indexes before retrying.
    PostgreSQL can leave an invalid index that `IF NOT EXISTS` will skip.
    Substitute your index and table names in this query.

    ~~~~ sql
    SELECT indexrelid::regclass AS index_name, indisvalid, pg_get_indexdef(indexrelid)
    FROM pg_catalog.pg_index
    WHERE indexrelid IN (to_regclass('public.fedify_message_v2_ready'),
                         to_regclass('public.fedify_message_v2_live_leases'))
      AND indrelid = 'public.fedify_message_v2'::regclass;
    ~~~~

    Expect one row for each index you created, with `indisvalid = true`
    and the corresponding definition above.  If a row is missing, check
    the names and rerun the build if the index is absent.  If the intended
    index is invalid or has an obsolete definition, have the table owner
    remove it with `DROP INDEX CONCURRENTLY` and rerun the build.  Run both
    commands outside a transaction block.

    If the worker role uses column-level grants, add any missing permissions.
    Substitute the actual role and table.

    ~~~~ sql
    GRANT SELECT ("lease_token", "lease_until", "failed_attempts"),
          UPDATE ("lease_token", "lease_until", "failed_attempts")
    ON TABLE "public"."fedify_message_v2" TO "queue_worker";
    ~~~~

    Preserve the worker's existing `SELECT`, `INSERT`, and `DELETE`
    permissions.  Table-level `INSERT` also covers the new queue state
    columns.

    After adding the columns, verify producer privileges before starting
    upgraded workers.  Include grants through inherited roles and `PUBLIC`.

    ~~~~ sql
    SELECT column_name,
           has_column_privilege('queue_producer', 'public.fedify_message_v2',
                                column_name, 'INSERT') AS can_insert,
           has_column_privilege('queue_producer', 'public.fedify_message_v2',
                                column_name, 'UPDATE') AS can_update
    FROM (VALUES ('failed_attempts'), ('lease_token'), ('lease_until'))
      AS state_columns(column_name);
    ~~~~

    Expect `false` for both privileges on all three columns.  If either
    privilege remains, remove the grant that supplies it or use a producer
    role without that access.  Keep any worker role grants separate.

    If the columns were already added while producer-only roles still had
    broad write grants, have the table owner review queue rows written during
    that interval before starting workers.  Reconcile unexpected queue state
    with application records and account for possible duplicate delivery.

    If row-level security is enabled, check that each worker's `UPDATE`
    policy covers the same jobs as its `DELETE` policy before starting upgraded
    consumers.  Keep existing deletion restrictions and narrow the claim
    policy if needed.  Claiming a job is an
    `UPDATE`, and acknowledging it is a `DELETE`.  A worker that can claim a
    job it cannot delete can perform the work and leave the job eligible for
    retry.  Workers sharing an ordering key must be
    able to read all jobs with that key for leases to prevent concurrent
    processing.  Give worker roles that must keep payloads private separate
    queue tables.  Coordinate ordering in the application if it must span
    those tables.  A LogTape warning identifies the table,
    affected columns, and next steps when a schema mismatch blocks consumer
    startup.  Apply the schema changes and restart the workers.

    When restricting a worker after deployment, narrow or revoke the
    claim-side `UPDATE` permission or policy as well as the acknowledgment
    `DELETE` permission or policy.  Revoking `DELETE` alone can leave the
    worker able to dispatch handlers.  Enforce any separate application-level
    processing restrictions before passing payloads to handlers.

    To roll back, stop all upgraded consumers and leave the new columns in
    place.  Older consumers ignore existing leases and failure counts and can
    process those jobs immediately, so a job can repeat earlier side effects.
    The worker-crash loss behavior returns with the older adapter.
