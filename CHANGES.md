Fedify changelog
================

Version 2.5.0
-------------

To be released.

### @fedify/fedify

 -  Added `AtomicKvStore`, `isAtomicKvStore()`, and optional multi-key methods
    on `KvStore` for snapshot reads and all-or-nothing writes, deletions, and
    compare-and-swap (CAS) batches.  `MemoryKvStore` implements the atomic
    contract for development and tests.  [[#1361], [#1363], [#1395], [#1440]]

    The PostgreSQL, Redis, PGlite, SQLite, MySQL/MariaDB, and Cloudflare D1
    adapters also implement `AtomicKvStore`.  `isAtomicKvStore()` checks method
    presence only; it does not verify backend requirements or durability.
    Check each adapter's supported scope and limits in the
    [atomic operations guide].

    `MemoryKvStore` now rejects attempts to store `undefined`; use `delete()`
    or a CAS with `newValue: undefined` to delete a value.  It also rejects a
    TTL on a CAS deletion, removes deleted entries from listings, and reports
    invalid TTLs through rejected promises.  It rejects invalid batches without
    partial writes.

 -  Added `InboxContext.authentication`, which tells inbox listeners who Fedify
    authenticated for an incoming activity independently of its declared
    `actor`: the signers of the HTTP request, the signers of the activity's
    Linked Data Signature or Object Integrity Proofs, and the activity as Fedify
    interpreted it while authenticating it.  A valid signature does not
    authorize an activity by itself; use the new `isActorAuthenticated()`
    function to check whether a specific actor was authenticated, e.g., the
    owner of an object the activity acts on.  The new `InboxPrincipal` and
    `InboxAuthenticationEvidence` types describe the evidence.
    [[#1290], [#1299]]

 -  Added the `allowActorless` option to `InboxListenerSetters.on()`, so that
    activities declaring no `actor` at all, such as the [FEP-7aa9]
    `FeatureRequest` activities Mastodon sends, can reach a listener.  Such an
    activity is dispatched only if Fedify authenticated a principal for it and
    its `id` has the same origin as that principal; the listener must authorize
    it with `InboxContext.authentication`.  Without the option, these
    activities are still rejected with `400 Bad Request`.  An activity whose
    `actor` cannot be read, such as an anonymous actor, is never treated as
    having no actor.  Rejected deliveries are reported with the new
    `no-authenticated-principal` reason in `onRequestFinished` reports.
    [[#1289], [#1290], [#1299], [#1318], [#1328]]

 -  Changed the inbox to interpret each incoming activity with one set of
    JSON-LD context documents throughout signature verification and dispatch,
    and to keep that interpretation, along with the authentication evidence,
    in queued inbox messages.  Queue workers and their retries no longer load
    remote JSON-LD contexts again for such messages, so a remote context that
    changes in the meantime cannot make a listener see an activity other than
    the one that was authenticated.  An activity using a context that cannot
    be kept this way, such as one a custom context loader marks as `static`,
    is processed right away instead of being queued.  Messages queued by
    older versions are processed as before.  [[#1290], [#1299]]

 -  Added the `MessageQueue.maxMessageSize` property.  When an incoming
    activity would make an inbox message larger than the queue can hold, it is
    now processed right away instead of being enqueued.  [[#1290], [#1299]]

 -  Changed inbox queue workers to deduplicate activities with the configured
    `idempotency` strategy, as direct processing already did, instead of always
    deduplicating them per origin.  Activities recorded by workers of older
    versions are still recognized.  [[#1290], [#1299]]

 -  Added application-facing outbound observers for sends, forwarding,
    replication, and queued retries, independently of OpenTelemetry. Optional
    callbacks report preparation, delivery handoffs, send/HTTP results, and
    worker actions with correlation IDs and preparation failure details.
    Applications can opt in to redacted headers, bounded streaming response
    capture, and privacy-filtered sender payloads. Inbox reports now preserve
    original request context and snapshot request cancellation without changing
    processing outcomes. Malformed optional queue metadata no longer prevents
    delivery; consumers warn and continue without its correlation facts. Error
    diagnostic reads have a one-second deadline.
    The public `Federatable` interface now requires `setOutboundObservers()`,
    breaking source compatibility for custom implementations. Update custom
    mocks, decorators, and wrappers to implement this method.
    [[#1316], [#1359] by Jiwon Kwon\]

 -  Added raw [FEP-f799] shape tools in
    `@fedify/fedify/delivery-suspension`.  The asynchronous notice, activity,
    actor metadata, and inbox metadata parsers preserve expanded IRI spelling,
    literal values, and multiplicity, and return detached evidence and
    diagnostics.  Diagnostic `path` values refer to original expanded evidence
    after expansion succeeds; earlier failures may use input or context
    pointers. Dropped occurrences retain their original JSON pointer in
    `rawPath`. Unrelated embedded objects are classified before requiring
    control-activity fields. Reference-only actor `endpoints` values stay
    unresolved even with an `@index` annotation, which is retained in the
    evidence. The default loader resolves preloaded
    contexts locally; applications can explicitly supply a context loader. A
    conservative context preflight reserves work for both expansions before
    processing, and marker selection has a fixed collision limit. The parsers
    reject expanded `@included` outside `@value` literals, and repeated
    descriptions of an inspected `@id` even when they occur in different named
    graphs. Reverse assertions about inspected IDs are rejected as well. Strict
    HTTPS origin helpers validate origin spelling before URL normalization,
    including IDNA2008 validation against a pinned Unicode 12.0 repertoire.
    These tools expose unverified claims; they do not authenticate notices,
    establish controller authority, or suspend delivery. [[#1369], [#1435]]

 -  Added sender payload projection support for the published FEP-171b context,
    preserving blind-recipient redaction.
    [[#1250], [#1396] by Jiwon Kwon\]

 -  Added support for Ed25519 keys when signing requests with HTTP Message
    Signatures (RFC 9421).  `signRequest()` now accepts an Ed25519 private
    key with `spec: "rfc9421"` and marks the signature with the `ed25519`
    algorithm, and an `Accept-Signature` challenge that asks for `ed25519` can
    now be fulfilled when the request is signed with an Ed25519 key.
    Previously, Fedify could verify Ed25519 signatures but could produce only
    `rsa-v1_5-sha256` ones.  Outgoing activities are still signed with an
    RSA-PKCS\#1-v1.5 key pair, because the draft cavage HTTP Signatures that
    Fedify falls back to support only that key type.  A request signed with
    an Ed25519 key always uses HTTP Message Signatures, even when Fedify
    remembers that the server accepted draft cavage before, and is not retried
    with draft cavage.  [[#906], [#1438] by Jae-Hyuk-Jang\]

 -  Added the `activity-origin-mismatch` reason to rejected
    `InboxAuthentication` decisions in `onRequestFinished` reports.  Inbox
    deliveries rejected because the activity's ID does not have the same origin
    as its actors now report this reason, along with the activity ID and actor
    IDs, instead of `verificationFailed`.  The
    `activitypub.verification.failure_reason` span attribute uses the same
    value.  \[[GHSA-4qhx-hhwf-8685], [#1318], [#1328]]

 -  Added the `maxAttempts` option to `Context.sendActivity()`, so that a queued
    send can stop retrying sooner than the federation's `outboxRetryPolicy`
    would, for example to try a delivery only once from a federation debugging
    tool.  The limit counts queued delivery rounds for each destination,
    including the first one, and is kept in the queued messages, so it holds
    across worker restarts.  Every built-in message queue enforces it: on
    queues with native retries, Fedify retries limited deliveries itself
    instead of leaving them to the queue.  Once a destination accepts a limited
    delivery, a local failure afterwards is logged instead of retried.
    The option cannot be combined with `immediate: true`, requires an outbox
    queue, and is rejected by `forwardActivity()`.  Deploy the new version to
    every fanout and outbox worker before using it, as older workers ignore
    the limit.  [[#1475], [#1496] by Hong Minhee\]

 -  Added the `SendActivityAttemptOptions` type, which declares
    the `maxAttempts` option, and the `"attempt-limit-reached"`,
    `"invalid-attempt-limit"`, and `"continuation-failed"` reasons to
    the `abandoned` actions of `OutboundWorkerReport`.  A
    `"continuation-failed"` action carries the `error` that kept Fedify from
    scheduling the next round.  [[#1475], [#1496] by Hong Minhee\]

 -  Changed `FedifySpanExporter` to accept spans through Fedify's own types.
    The exporter's public types are compatible with span processors from both
    OpenTelemetry trace SDK 2.x and 3.x.
    `@fedify/fedify` no longer installs `@opentelemetry/sdk-trace-base` as a
    runtime dependency.  Declare the SDK directly if your application imports
    it, and use the SDK's `ReadableSpan` type if you need fields outside the
    exporter's input contract.  [[#1343], [#1512] by Hong Minhee\]

 -  Changed compound portable-object verification to check each map's proof
    policy before resolving its key or verifying its signature, avoiding work
    for maps that will be rejected.  Policy-rejected maps now appear in
    `onRequestFinished` verification reports with their policy failure and no
    signature checks.  [[#1177], [#1264]]

 -  Changed compound proof verification to accept `"@container": "@set"` term
    definitions in actor contexts when deciding whether embedded portable keys
    are covered by the actor's proof.  A `@set` container only forces expanded
    values into arrays, so it does not make key expansion ambiguous; `@list`
    and other containers remain rejected.  This keeps portable actors that
    publish container terms such as Mastodon's `attributionDomains`
    verifiable.  [[#1234], [#1353]]

 -  Changed the log message for a URL that the authenticated document loader or
    an outgoing delivery rejects because its host is, or resolves to, a
    non-public IP address.  It now includes the address and its source, e.g.,
    `(address: 192.168.1.20, source: dns)`, and the log record also has
    `hostname`, `address`, `source`, and `reason` properties.  Log filters that
    compare the whole message template need to be updated.
    [[#1478], [#1497] by Hong Minhee\]

 -  Changed the built-in key cache to preserve `NonPublicAccessError`, so that
    `InboxListenerSetters.onUnverifiedActivity()` receives its `hostname`,
    `address`, and `source` for repeated deliveries as well, not only when the
    key is actually fetched.  [[#1478], [#1497] by Hong Minhee\]

     -  The `http_signatures.key_fetch_error` telemetry attribute is now
        `NonPublicAccessError` instead of `UrlError` for these failures.
        Queries and alerts that match the old value need to be updated.
     -  Entries written by older versions can still be read, and older versions
        sharing the same key–value store read the new entries the same way as
        they did before.

 -  Fixed `FedifySpanExporter.forceFlush()` and `shutdown()` returning before
    pending trace writes finish.  Added a `waitUntil` exporter option to keep
    serverless invocations alive for each export attempt; use it with
    `SimpleSpanProcessor` on Cloudflare Workers.  [[#1382], [#1415]]

 -  Fixed log entries emitted during an individual outbound activity delivery
    or inbound activity processing carrying the enclosing HTTP request's or
    queue worker's `traceId`/`spanId` instead of the delivery or processing
    operation's own.  Warning and error logs now match the `traceId`/`spanId`
    of the `TraceActivityRecord` that operation produces (as exposed by
    `@fedify/fedify/otel`), including when the operation runs inside a
    background queue worker, which makes it possible to correlate a failure
    log with the specific activity it belongs to.
    [[#1030], [#1205] by Yujin Jung\]

 -  Fixed the `activitypub.outbox.activity` metric not recording `abandoned`
    when an outbox worker without an outbox queue gave up on a failed
    delivery to a single inbox.  Such a delivery was already reported as
    abandoned with the `"queue-unavailable"` reason, and deliveries to
    the gateways of a portable actor already recorded the metric; the
    failure is now also logged.  [[#1475], [#1496] by Hong Minhee\]

[atomic operations guide]: https://fedify.dev/manual/kv#atomic-operations-across-keys
[FEP-7aa9]: https://w3id.org/fep/7aa9
[FEP-f799]: https://w3id.org/fep/f799
[GHSA-4qhx-hhwf-8685]: https://github.com/fedify-dev/fedify/security/advisories/GHSA-4qhx-hhwf-8685
[#906]: https://github.com/fedify-dev/fedify/issues/906
[#1030]: https://github.com/fedify-dev/fedify/issues/1030
[#1177]: https://github.com/fedify-dev/fedify/issues/1177
[#1205]: https://github.com/fedify-dev/fedify/pull/1205
[#1234]: https://github.com/fedify-dev/fedify/issues/1234
[#1250]: https://github.com/fedify-dev/fedify/issues/1250
[#1264]: https://github.com/fedify-dev/fedify/pull/1264
[#1289]: https://github.com/fedify-dev/fedify/issues/1289
[#1290]: https://github.com/fedify-dev/fedify/issues/1290
[#1299]: https://github.com/fedify-dev/fedify/pull/1299
[#1316]: https://github.com/fedify-dev/fedify/issues/1316
[#1318]: https://github.com/fedify-dev/fedify/issues/1318
[#1328]: https://github.com/fedify-dev/fedify/pull/1328
[#1343]: https://github.com/fedify-dev/fedify/issues/1343
[#1353]: https://github.com/fedify-dev/fedify/pull/1353
[#1359]: https://github.com/fedify-dev/fedify/pull/1359
[#1361]: https://github.com/fedify-dev/fedify/issues/1361
[#1363]: https://github.com/fedify-dev/fedify/issues/1363
[#1369]: https://github.com/fedify-dev/fedify/issues/1369
[#1382]: https://github.com/fedify-dev/fedify/issues/1382
[#1395]: https://github.com/fedify-dev/fedify/pull/1395
[#1396]: https://github.com/fedify-dev/fedify/pull/1396
[#1415]: https://github.com/fedify-dev/fedify/pull/1415
[#1435]: https://github.com/fedify-dev/fedify/pull/1435
[#1438]: https://github.com/fedify-dev/fedify/pull/1438
[#1440]: https://github.com/fedify-dev/fedify/pull/1440
[#1475]: https://github.com/fedify-dev/fedify/issues/1475
[#1478]: https://github.com/fedify-dev/fedify/issues/1478
[#1496]: https://github.com/fedify-dev/fedify/pull/1496
[#1497]: https://github.com/fedify-dev/fedify/pull/1497
[#1512]: https://github.com/fedify-dev/fedify/pull/1512

### @fedify/backfill

 -  Added `contextDiscovery: "ancestors"` to backfill options to find the
    nearest usable conversation collection through `inReplyTo` ancestors when
    the seed has none. Discovery respects `maxDepth`, shares traversal budgets
    and caching, and preserves the loaded ancestor's portable history
    verification policy. Reply-tree traversal also continues after individual
    reply-target parsing failures, even when ancestor discovery is disabled.
    Reply-target lookups now propagate `interval` configuration errors.
    [[#1252], [#1416] by Jiwon Kwon\]
 -  Added `contextSource: "history-first"` to backfill options to read the
    seed's first `contextHistory` collection, falling back to `context` when
    history is absent or unavailable. A resolved empty history does not trigger
    fallback, and later history references are not tried. Existing source
    selection remains the default. Referenced histories use the configured
    loader, including portable `ap://`, `ap+ef61://`, and FEP-ef61-compatible
    HTTPS identifiers. Errors cloning embedded history propagate instead of
    triggering fallback. [[#1250], [#1396] by Jiwon Kwon\]

[#1252]: https://github.com/fedify-dev/fedify/issues/1252
[#1416]: https://github.com/fedify-dev/fedify/pull/1416

### @fedify/cfworkers

 -  Added `WorkersD1KvStore`, a `KvStore` implementation backed by
    Cloudflare D1.  It is now the recommended store for Cloudflare Workers;
    consider migrating from `WorkersKvStore`.  Its consistent reads and
    single-key `cas()` enable features that Workers KV cannot support, such
    as forwarding to FEP-ef61 portable inboxes.
    [[#1135], [#1360] by Beiyan Yunyi\] [[#1440]]

    The store also implements `AtomicKvStore` for snapshot reads and
    all-or-nothing multi-key writes, deletions, and compare-and-swap (CAS)
    batches.  Single-key and multi-key CAS use the same JSON comparison and
    millisecond TTL rules.  Calls that exceed the size limits are rejected
    rather than split into smaller batches.  `WorkersKvStore` still has
    neither CAS nor atomic multi-key support.
    [[#1361], [#1379], [#1432], [#1440]]

    Switching from `WorkersKvStore` does not copy existing Workers KV entries
    into D1.  If the old idempotency records are not migrated separately, an
    activity processed before the switch may be processed again if it is
    redelivered afterward.

    Pass the `D1Database` binding itself for fresh primary reads;
    D1 sessions created by the caller may read from stale replicas.  In
    production, create the entry table, its `<tableName>_atomic` guard table,
    and the expiry index with D1 migrations before using `initialized: true`
    to skip per-instance schema queries.  See the [D1 store guide] for the
    schema and operation limits.

[D1 store guide]: https://fedify.dev/manual/kv#workersd1kvstore-cloudflare-workers-only
[#1135]: https://github.com/fedify-dev/fedify/issues/1135
[#1360]: https://github.com/fedify-dev/fedify/pull/1360
[#1379]: https://github.com/fedify-dev/fedify/issues/1379
[#1432]: https://github.com/fedify-dev/fedify/pull/1432

### @fedify/cli

 -  Added SVG favicon support to `fedify nodeinfo`.  SVG icons are now
    rasterized and shown as terminal art instead of being skipped, so servers
    that only declare an SVG favicon get an icon too.  Bitmap icons are still
    preferred when a page declares both. If the chosen favicon cannot be
    fetched or rendered, the command now retries `/favicon.ico` once.
    [[#1238], [#1346] by Lee Jeongmin\]
 -  Added a `fedify-cli` Agent Skill for command-line ActivityPub diagnostics
    and testing, including servers built without Fedify. Install it through
    the Claude Code plugin, the `@fedify/cli` npm package, or a manual
    download.  [[#1329], [#1330]]
 -  Added `fedify fep` to read and search [Fediverse Enhancement Proposals]
    (FEPs), find citations, and print attached JSON-LD contexts.  After the
    first download, these commands can use the local snapshot offline.
    [[#1490] by Hong Minhee\]
 -  Added the `--jq` and `-Q`/`--jq-raw` options to `fedify lookup`, which
    print the results of a [jq] filter instead of whole objects, without
    needing a separate jq installation.  `--jq` prints results as JSON, and
    `--jq-raw` prints strings without quoting.  Both require a JSON-LD output
    format: `--raw`, `--compact`, or `--expand`.
    [[#1456], [#1500] by Hong Minhee\]
 -  Changed debug logs for suppressed recursive lookup errors to preserve the
    original error as a cause alongside the failed target.  [[#901], [#1265]]
 -  Changed `fedify init` to exclude the `actor-profile-url-required` lint
    rule from generated Deno projects, because Deno Lint reports plugin rules
    as errors and the default scaffold has no profile page.
    [[#894], [#1352]]
 -  Changed `fedify init` to label the `denokv` key-value store and message
    queue as `denokv (deprecated)` in the interactive prompts.  The option
    stays selectable, `-k denokv` and `-m denokv` still work, and the generated
    project excludes the matching deprecation lint rule so that `deno lint`
    succeeds.  [[#1335], [#1340]]
 -  Changed the `fedify nodeinfo` favicon selector to pick a usable bitmap
    icon more often.  It now recognizes SVG icons declared with
    `type="image/svg+xml"`, not just those with a `.svg` URL, so a bitmap
    icon is preferred over them, and it considers every declared size instead
    of only the first, so an icon offering a large size is no longer
    discarded because its smallest size is too small.
    [[#893], [#1187] by Lee Jeongmin\]
 -  Changed the `fedify webfinger` command's error message when a lookup
    fails.  It now explains why—resource not found, a network error, a
    malformed response, or an unexpected server error—instead of always
    reporting the resource as not found.  [[#897], [#1296] by Jae-Hyuk-Jang\]

[Fediverse Enhancement Proposals]: https://w3id.org/fep/
[jq]: https://jqlang.org/
[#893]: https://github.com/fedify-dev/fedify/issues/893
[#894]: https://github.com/fedify-dev/fedify/issues/894
[#897]: https://github.com/fedify-dev/fedify/issues/897
[#901]: https://github.com/fedify-dev/fedify/issues/901
[#1187]: https://github.com/fedify-dev/fedify/pull/1187
[#1238]: https://github.com/fedify-dev/fedify/issues/1238
[#1265]: https://github.com/fedify-dev/fedify/pull/1265
[#1296]: https://github.com/fedify-dev/fedify/pull/1296
[#1329]: https://github.com/fedify-dev/fedify/issues/1329
[#1330]: https://github.com/fedify-dev/fedify/pull/1330
[#1335]: https://github.com/fedify-dev/fedify/issues/1335
[#1340]: https://github.com/fedify-dev/fedify/pull/1340
[#1346]: https://github.com/fedify-dev/fedify/pull/1346
[#1352]: https://github.com/fedify-dev/fedify/pull/1352
[#1456]: https://github.com/fedify-dev/fedify/issues/1456
[#1490]: https://github.com/fedify-dev/fedify/pull/1490
[#1500]: https://github.com/fedify-dev/fedify/pull/1500

### @fedify/debugger

 -  Added filtering controls to the debug dashboard.  The traces list can
    now be narrowed down by activity type, and a trace's log table can be
    narrowed down by category, level, or a free-text search of the message.
    This makes it easier to find one failed activity or one noisy log
    category once a federated app has produced more than a few traces.
    [[#896], [#1204] by Jae-Hyuk-Jang\]

[#896]: https://github.com/fedify-dev/fedify/issues/896
[#1204]: https://github.com/fedify-dev/fedify/pull/1204

### @fedify/denokv

 -  `DenoKvMessageQueue` now declares the `maxMessageSize` of Deno KV, so that
    an incoming activity too large for Deno KV is processed immediately
    instead of failing to be enqueued.  [[#1290], [#1299]]
 -  Deprecated `@fedify/denokv`, `DenoKvStore`, `DenoKvMessageQueue`, and
    `DenoKvMessageQueueOptions`.  Deno KV was built primarily for Deno Deploy,
    which is shutting down, and its local implementation is an unstable SQLite
    wrapper with a 64 KiB value limit.  The package keeps working throughout
    the 2.x series but will be removed in Fedify 3.0.0.  `@fedify/sqlite`
    covers local and single-node deployments, while `@fedify/postgres`,
    `@fedify/redis`, `@fedify/mysql`, and `@fedify/cfworkers` cover production
    deployments.  Instantiating `DenoKvStore` or `DenoKvMessageQueue` now logs
    a deprecation warning.  [[#1335], [#1340]]

### @fedify/fresh

 -  Changed the Fresh integration documentation to discourage Fresh for new
    projects and to give advance notice that the integration and its example
    are tentatively planned for removal in Fedify 3.0.0, while remaining
    supported throughout the 2.x series.  The `@fedify/fresh` module and its
    exported functions are marked as deprecated in their JSDoc, and the first
    call to either exported function emits a one-time LogTape warning.  The
    removal plan may be reconsidered if Fresh gains stable support for runtimes
    other than Deno.  [[#1327], [#1341]]

[#1327]: https://github.com/fedify-dev/fedify/issues/1327
[#1341]: https://github.com/fedify-dev/fedify/pull/1341

### @fedify/init

 -  Changed generated Deno projects to exclude the
    `actor-profile-url-required` lint rule, because Deno Lint reports plugin
    rules as errors and the default scaffold has no profile page.
    [[#894], [#1352]]
 -  Changed the interactive `fedify init` prompts to label the `denokv`
    key-value store and message queue as `denokv (deprecated)`.  The option
    stays selectable, `-k denokv` and `-m denokv` still work, and generated
    Deno projects keep the unstable flag and exclude the corresponding
    `@fedify/lint` deprecation rule so that `deno lint` succeeds.
    [[#1335], [#1340]]

### @fedify/interaction-controls

 -  Changed the interaction control helpers to tell transient verification
    failures from rejections, so that inbox listeners can retry instead of
    rejecting a valid request.  [[#1206], [#1245]]

     -  `verifyRequest()` now reports a failed fetch of the request's `object`
        or `instrument` as `notDereferenceable` with the failed URL and the
        loader's error as `cause`, instead of `missingObject` or
        `missingInstrument`.  Those two failures now mean that the request
        really lacks the property.
     -  A remote JSON-LD context that cannot be loaded is now reported as
        `notDereferenceable` with the context's URL instead of
        `invalidJsonLd`.
     -  Added a `transient` property to `unverifiable` failures of
        `verifyRequest()` and `verifyAuthorization()`.  It is `true` for
        network errors, timeouts, DNS failures, and HTTP 5xx, 408, and 429
        responses.
     -  The `unverifiableCollection` denial reason of `evaluatePolicy()` now
        has the error thrown by `matchesApprovalCollection` as its `cause`.
        Added a `collectionErrors` option; pass `"throw"` to let the error
        propagate instead of denying the interaction.

 -  Added options to the interaction control helpers so that applications
    with their own compatibility rules can use them without adapters.
    [[#1206], [#1245]]

     -  Added `fallbackRule` and `precedence` options to `evaluatePolicy()`.
        `fallbackRule` is evaluated when the subject has no rule for the
        interaction, and `precedence: "automatic"` matches every
        `automaticApproval` entry before any `manualApproval` entry.
     -  Added `resolvedInteractionTarget` and `resolvedInteractingObject`
        options to `verifyRequest()`, which take already resolved objects
        instead of dereferencing the request's `object` and `instrument`, and
        leave the request untouched.
     -  Added `quoteReference`, `attribution`, and `missingAttribution`
        options to `quoteInteraction.verifyRequest()` for quote posts whose
        `quote` and `quoteUrl` disagree, that have several attributions, or
        that have no attribution.  The new `QuoteRequestValidationOptions`
        type describes them.
     -  Added `authorizationId` and `allowOffOrigin` options to
        `verifyAuthorization()`.  `authorizationId` checks the ID of an
        authorization given as an object, and `allowOffOrigin` lets
        `verifyAuthenticity` approve an authorization whose ID is on another
        origin than its attributed actor.
     -  Added a `contextLoader` option to `verifyRequest()` and
        `verifyAuthorization()` for loading remote JSON-LD contexts
        separately from objects.
     -  The `id` and `to` options of `createAccept()`, `createReject()`, and
        `createRevocation()` are now optional.
     -  Added an `embedAuthorization` option to `createRevocation()`, which
        embeds the authorization in the `Delete` activity with only the IDs of
        its interacting object and interaction target.

 -  `featureInteraction.verifyRequest()` can now verify the [FEP-7aa9]
    `FeatureRequest` activities Mastodon sends without an `actor`.  Pass the
    inbox listener's `InboxContext.authentication` as the new `authentication`
    option; the requester is then the owner of the featured collection, who
    must have been authenticated.  [[#1289], [#1290], [#1299]]

 -  Changed `featureInteraction.verifyRequest()` to always fetch the featured
    collection from its ID and to take its owner from that document only: an
    ordinary collection must be served from the origin of its ID, a portable
    one must satisfy the FEP-ef61 policy, and it must have exactly one
    `attributedTo` value.  A collection embedded in the request, or given as
    `resolvedInteractingObject`, is no longer trusted, because anyone could
    attribute someone else's collection to themselves that way.  A request
    without an actor is no longer accepted on the strength of the collection's
    `attributedTo` alone; without `authentication`, it fails with
    `missingActor`.  New failure types `credentials-in-url`,
    `invalid-interacting-object`, `ambiguous-request`, and
    `unauthenticated-requester` describe the new checks.
    [[#1290], [#1299], [#1318], [#1328]]

[#1206]: https://github.com/fedify-dev/fedify/issues/1206
[#1245]: https://github.com/fedify-dev/fedify/pull/1245

### @fedify/lint

 -  Added the `actor-profile-url-required` lint rule, which warns when an
    actor dispatcher's return value does not include a `url` (or `urls`)
    profile URL.  The diagnostic explains the interoperability benefit without
    treating the actor document as invalid.  [[#894], [#1352]]
 -  Added the `deno-kv-store-deprecated` and
    `deno-kv-message-queue-deprecated` rules, which warn when code imports or
    uses `DenoKvStore` or `DenoKvMessageQueue` from the deprecated
    `@fedify/denokv` package.  Named imports, aliases, type-only imports,
    re-exports, and namespace imports are covered.  Deno Lint reports
    plugin rules as errors, so projects generated by `fedify init` exclude the
    selected rule while keeping the deprecated option usable.
    [[#1335], [#1340]]
 -  Added the `raw-property-iri-invalid` rule, which reports property IRIs
    passed to `getRawPropertyValues()` and `getRawPropertyValue()` that throw
    at runtime, such as terms and JSON-LD keywords, and compact IRIs such as
    `as:content`, which are looked up literally.  With ESLint and Oxlint, the
    `modules` option adds other vocabulary modules generated by
    `@fedify/vocab-tools` to the default `@fedify/vocab`.  [[#1272], [#1356]]
 -  Added the `vocab-clone-verifier` rule, which warns when a `clone()` of
    a vocabulary object is dereferenced through a `get*()` accessor without
    a `verifyPortableObject` verifier.  `clone()` does not inherit the default
    verifier of the object it copies, so such a call may accept portable
    objects without verifying them.  Pass a verifier, such as a `Context`, to
    `clone()`, or use `deepClone()` when the copy is used for dereferencing.
    The rule is available in ESLint, where the recommended configuration
    enables it as a warning, so projects that fail on warnings may see new
    failures, and in Oxlint, where it has to be enabled by name.  It is not
    registered in Deno Lint, which reports every plugin rule as an error.
    [[#1401], [#1443]]
 -  Changed `outbox-listener-delivery-not-awaited` to follow arrays of delivery
    promises returned by synchronous local helpers.  Awaiting or discarding
    such an array now produces a warning; use `Promise.all()` to wait for its
    deliveries.  Mixed or unknown helper returns remain unreported.
    [[#1070], [#1446]]
 -  Extended `raw-property-iri-invalid` to check `withRawProperty()` and
    static record and tuple keys passed to `withRawProperties()`.  The rule
    reports invalid property IRIs and compact prefixes such as `as:content`
    across Deno Lint, ESLint, and Oxlint.  [[#1355], [#1420]]

[#1070]: https://github.com/fedify-dev/fedify/issues/1070
[#1272]: https://github.com/fedify-dev/fedify/issues/1272
[#1355]: https://github.com/fedify-dev/fedify/issues/1355
[#1356]: https://github.com/fedify-dev/fedify/pull/1356
[#1401]: https://github.com/fedify-dev/fedify/issues/1401
[#1420]: https://github.com/fedify-dev/fedify/pull/1420
[#1443]: https://github.com/fedify-dev/fedify/pull/1443
[#1446]: https://github.com/fedify-dev/fedify/pull/1446

### @fedify/mysql

 -  Added `AtomicKvStore` support to `MysqlKvStore`: `getMany()`, `setMany()`,
    `deleteMany()`, and `casMany()` read or change related keys together on
    MySQL and MariaDB InnoDB tables.  [[#1361], [#1368], [#1433], [#1440]]

    Single-key operations use the same transactions and JSON codec, so reads
    include transaction setup and commit round trips.  `set(key, undefined)`
    now rejects; use deletion instead.  Initialization validates the schema
    even with `initialized: true`, and custom pool connections need
    `destroy()`.  Use `autocommit`, default mysql2 decoding and one fixed-offset
    or UTC session time zone; `NO_BACKSLASH_ESCAPES` is unsupported.  Batches
    accept up to 1,000 entries and serialized keys up to 768 Unicode code
    points.  TTLs are truncated to safe integer microseconds, approximately
    ±285 years.  See the package README for schema and server restrictions.

[#1368]: https://github.com/fedify-dev/fedify/issues/1368
[#1433]: https://github.com/fedify-dev/fedify/pull/1433

### @fedify/nestjs

 -  Fixed the `ContextDataFactory` type to declare the Express `Request` and
    `Response` objects that `integrateFederation()` actually passes to the
    factory, instead of the Fetch API's `Request` and `Response`.  Factories
    can now use Express APIs such as `req.get()` without type errors.
    Factories whose parameters are annotated with the Fetch API types need
    those annotations updated.  [[#1287], [#1357]]

    Since the type now refers to Express's types, `@types/express` is
    declared as an optional peer dependency.  TypeScript users should
    install it alongside `express`.

[#1287]: https://github.com/fedify-dev/fedify/issues/1287
[#1357]: https://github.com/fedify-dev/fedify/pull/1357

### @fedify/pglite

 -  Added atomic snapshots and multi-key writes, deletions, and conditional
    updates to `PgliteKvStore` through `AtomicKvStore`.  Wrappers sharing one
    PGlite owner can commit related keys together with JSONB comparison and
    per-entry TTLs.  [[#1361], [#1366], [#1431], [#1440]]

    Malformed keys, negative or overflowing TTLs, and TTLs on CAS deletions
    now reject before mutation.  Mutation cleanup shares the transaction,
    so cleanup failures roll back writes; legacy invalid TTL rows require
    removal together or direct SQL remediation.

    Existing single-key mutations and the new batch mutations await the
    PGlite owner's filesystem synchronization policy after a successful
    transaction, including read-only CAS mismatches.  If synchronization fails,
    the operation rejects instead of returning `false`; any committed mutations
    remain applied, so retrying blindly can repeat a change.

[#1366]: https://github.com/fedify-dev/fedify/issues/1366
[#1431]: https://github.com/fedify-dev/fedify/pull/1431

### @fedify/postgres

 -  Added an expression index for `PostgresKvStore` expiry cleanup, avoiding a
    full-table scan when few or no entries have expired.  Empty tables receive
    the index automatically with pooled clients.  For existing populated tables
    or `initialized: true`, follow the [index migration guide].  Old and new
    versions can share the indexed table.  Logical TTL behavior is unchanged;
    calendar intervals can delay physical deletion in non-UTC sessions.  Once
    the index exists, writes whose expiration overflows PostgreSQL's timestamp
    range fail atomically, including writes from older versions.
    [[#1309], [#1334]]
 -  Added atomic multi-key snapshots, writes, deletions, and conditional updates
    to `PostgresKvStore` through the `AtomicKvStore` interface.  Conditional
    batches and multi-key deletions require pooled or sequentially used
    `READ COMMITTED` transaction clients; reserved clients reject these
    scopes.  Nonempty batches reject active row-level security to prevent
    policies from filtering individual mutations.  Mutating single-key `cas()`
    calls also serialize table writes and roll back trigger-skipped matching
    mutations instead of returning `false`.  `PostgresKvStore.cas()` now
    rejects a `ttl` option when deleting (`newValue` is `undefined`), where it
    previously ignored the TTL.  Omit `ttl` when deleting.
    [[#1361], [#1364], [#1429], [#1440]]
 -  Added support for Postgres.js 4.  The supported range is now
    `^3.4.7 || ^4.1.0`.  `PostgresKvStore` accepts reserved connections from
    Postgres.js 4 as well.  If your application does not declare `postgres`
    itself, updating dependencies can install version 4; add `postgres@^3.4.7`
    to stay on version 3.  Version 4 needs Node.js 22.12 or later in CommonJS
    applications.  See [*Postgres.js versions*] for the details, including
    TypeScript settings and Deno.  [[#1417], [#1498] by Hong Minhee\]
 -  Fixed `PostgresKvStore.initialize()` creating a duplicate expiry index on
    PostgreSQL 18.7 when a valid, manually created `AT TIME ZONE` expiry index
    already exists.
    [[#1309], [#1435]]

[index migration guide]: https://fedify.dev/manual/kv#postgresql-expiry-index
[*Postgres.js versions*]: https://fedify.dev/manual/kv#postgres-js-versions
[#1309]: https://github.com/fedify-dev/fedify/issues/1309
[#1334]: https://github.com/fedify-dev/fedify/pull/1334
[#1364]: https://github.com/fedify-dev/fedify/issues/1364
[#1417]: https://github.com/fedify-dev/fedify/issues/1417
[#1429]: https://github.com/fedify-dev/fedify/pull/1429
[#1498]: https://github.com/fedify-dev/fedify/pull/1498

### @fedify/redis

 -  Added atomic snapshots and multi-key writes, deletes, and compare-and-swap
    through `RedisKvStore.getMany()`, `setMany()`, `deleteMany()`, and
    `casMany()`.  Batches support standalone Redis and one Redis Cluster hash
    slot on official Redis 7.2.17, 7.4.12, and 8.10.3; other releases reject
    nonempty batches until audited and added in a Fedify update.
    These restrictions preserve the audited atomicity guarantees; select a
    supported Redis release for nonempty batches.  Existing keys are not
    relocated.  [[#1361], [#1365], [#1434], [#1440]]

    Storing `undefined` or a top-level value that JSON cannot encode now
    rejects instead of writing undecodable bytes.  CAS deletions with a
    non-null TTL reject even when the comparison would mismatch.  CAS
    success results now also handle ioredis `stringNumbers` clients.  Remove
    TTLs from CAS deletions when upgrading affected calls.  Ordinary
    single-key methods retain their existing Redis version and TTL range
    support.

[#1365]: https://github.com/fedify-dev/fedify/issues/1365
[#1434]: https://github.com/fedify-dev/fedify/pull/1434

### @fedify/sqlite

 -  Added `AtomicKvStore` support to `SqliteKvStore` for consistent snapshots
    and all-or-nothing changes across keys.  `set(key, undefined)` now rejects
    instead of doing nothing; skip the call to preserve the former no-op, or
    use `delete()` or `deleteMany()` for unconditional removal.  A non-null TTL
    on CAS deletion also rejects; keep the CAS condition by using
    `newValue: undefined` without a TTL.  Nonempty batch and mutation calls
    require a writable connection outside caller-owned
    transactions, including CAS mismatches.
    [[#1361], [#1367], [#1430], [#1440]]

[#1367]: https://github.com/fedify-dev/fedify/issues/1367
[#1430]: https://github.com/fedify-dev/fedify/pull/1430

### @fedify/testing

 -  Added `maxAttempts` support to the mock `Context.sendActivity()`.  The mock
    rejects invalid values and combinations with `immediate` with the same
    errors as Fedify, and records the option in `getSentActivities()` and
    `MockFederation.sentActivities`.  The mock `forwardActivity()` rejects
    `maxAttempts` as Fedify does.  [[#1475], [#1496] by Hong Minhee\]
 -  Added outbound observer registration support to mock federations and
    dispatch IDs to recorded sends. Tests can inspect `dispatchId` through
    `context.getSentActivities()` and `federation.sentActivities` to assert
    application correlation. Mock sends reject invalid dispatch IDs before
    recording, using production's 1,024-byte UTF-8 limit. Mock sends do not
    invoke outbound observer callbacks. [[#1316], [#1359] by Jiwon Kwon\]
 -  Added `testAtomicKvStore()` to check custom atomic key–value stores with
    isolated pairs of clients.  The suite checks snapshots, conditional
    batches, expiry, and rejection without partial writes, with options for
    backend key scope, TTL durations, object member order comparison, and
    batch-limit probes.  Read-limit probes can repeat keys.  Expiry waits
    support fractional milliseconds.  Single and batch CAS results
    for reordered object members are checked for consistency even when
    `objectKeyOrder` is omitted.
    [[#1361], [#1363], [#1395], [#1440]]
 -  Mock inbox contexts made by `createInboxContext()` now have the
    `authentication` property, which can be given as an option and defaults
    to evidence that nothing was authenticated.  [[#1290], [#1299]]

### @fedify/vocab

 -  Added a `dereference: false` option to vocabulary object accessors to read
    embedded or cached objects without fetching references. Existing trust
    checks still apply; singular accessors return `null` and plural accessors
    skip values that require fetching. [[#1250], [#1396] by Jiwon Kwon\]

 -  Added `contextHistory` and `contextHistories` to `Object` subclasses for
    referencing conversation activity histories as collections, including
    ordered collections and pages, with ID accessors and singular and plural
    dereferencing methods. The default `@context` of every `Object` subclass
    includes the `contextHistory` mapping even when the property is absent.
    This changes compact serialization and can change newly generated proofs
    and signatures.
    [[#1250], [#1396] by Jiwon Kwon\]

 -  Added `deepClone()` to vocabulary objects to copy nested objects before
    resolving their properties, keeping the source graph unchanged.  Replacement
    values are copied too.  Use `clone()` when a shallow copy is sufficient.
    Large sparse property arrays retain their length and holes without creating
    per-slot trust bookkeeping.  Keep arrays stable while copying; newly added
    entries may not be visited.  Accessor and serialization traversal costs are
    unchanged.  [[#1243], [#1337]]

 -  Added `getRawPropertyValues()` and `getRawPropertyValue()` functions,
    which read a property of a vocabulary object by its full IRI and return
    its values in expanded JSON-LD.  They let applications read properties
    that Fedify has no accessor for, such as an extension used by only a few
    peers, without depending on the JSON-LD serialization cache: unknown
    properties are now retained when an object is decoded, including embedded
    objects, and survive `clone()` and `deepClone()`.  For properties Fedify
    does support, the functions return the current typed values encoded back
    into JSON-LD.  The values are not verified, so validate them before use.
    [[#1272], [#1356]]

 -  Added the `attributionDomains` property to `Application`, `Group`,
    `Organization`, `Person`, and `Service`, so applications can publish the
    domains an actor claims for Mastodon's `fediverse:creator` link credits
    without subclassing the actor types.  Each value is a bare host name
    without a scheme, port, path, or leading `*.`; Fedify treats the values as
    opaque strings and does not normalize them.  Actor serialization and
    `Update` documents that embed an actor now compact the property as
    `attributionDomains` instead of `toot:attributionDomains`, which is the key
    Mastodon reads when it refreshes an account, and parsing accepts both
    a single string value and an array of strings.  [[#1234], [#1353]]

 -  Added the draft [FEP-f799] `DeliverySuspension` vocabulary type,
    `Collection.deliveryController`, and `controlledOrigins` on all five
    actor classes.  The TypeScript `suspensionStatus` accessor preserves the
    FEP's `status` wire term without merging unrelated status properties.
    Origin strings retain their spelling, and inbox/controller links are
    URL-valued without fetching resources.  These additions do not enable
    handling of suspension notices or suspend delivery.  [[#1369], [#1435]]

    `getRawPropertyValues()` now encodes these modeled properties from their
    typed values.  `withRawProperty()` and `withRawProperties()` decode writes
    into the typed fields and reject unsupported values.

 -  Added vocabulary support for the [FEP-6757] draft, which marks
    ActivityPub content with explicit copyright license URIs.
    [[#1212], [#1241]]

     -  Added `Object.licenses` and `Link.licenses` properties for the
        alternative licenses of an object or a link.  They write the Dublin
        Core `license` property and also read the Schema.org and Creative
        Commons `license` properties when it is absent.  Values that are not
        absolute URIs, such as license names or SPDX short identifiers, are
        skipped.
     -  Added `preferredLicense` property to `Application`, `Group`,
        `Organization`, `Person`, and `Service` for the license an actor
        prefers for its new objects.  It is not a fallback for objects without
        their own license.
     -  Fedify does not fill in a default license for objects without license
        metadata and never fetches a license URI.

 -  Added vocabulary types for [FediMod FIRES], a protocol for sharing
    moderation advisories and recommendations.  Previously,
    `Object.fromJsonLd()` threw a `TypeError` for a FIRES dataset, and
    `Collection.getItems()` left out its records.
    [[#1453], [#1507] by Hong Minhee\]

     -  Added `Dataset` class.
     -  Added `Advisory` class.
     -  Added `Recommendation` class.
     -  Added `Retraction` class.
     -  Added `Endpoints.snapshot` and `Endpoints.changes` properties.
     -  Added `Collection.datasetId` property, `Collection.getDataset()`
        method, and `Collection.changes` property.

    The type of `Recommendation.recommendedFilters`, `(string | URL)[]`, is
    provisional: FIRES has not settled how filters are identified, so it may
    change depending on the outcome of [the upstream discussion].

    Applications that already read FIRES collections will get these objects
    from `getItems()`.  Those that access `fires:dataset`, `fires:changes`, or
    `fires:snapshot` on `Collection` or `Endpoints` as raw properties will get
    values encoded from the typed properties, and `withRawProperty()` will throw
    a `TypeError` for values that they do not accept.

 -  Added `withRawProperty()` and `withRawProperties()` to write properties
    by their full IRI using expanded JSON-LD values.  They return a copy of
    the same class, decode supported properties into their typed fields,
    and support removing values.  Explicitly written extensions survive
    cloning and serialization inside parent objects; unrelated received
    extensions are not newly forwarded.  Copies discard cached and retained
    signed representations, so sign changed objects again when needed.
    Compact JSON-LD output also preserves graph members and proof
    references in ordinary vocabulary objects.
    [[#1355], [#1420]]

 -  Changed the `clone()` warning to recommend `deepClone()` when dereferencing
    nested portable objects through a copy.  Each copied object keeps its
    default verifier.  For a shallow copy, pass `verifyPortableObject`
    explicitly to keep verifying portable objects.
    [[#1400], [#1495] by Hong Minhee\]

 -  Fixed accessors of objects decoded by `fromJsonLd()` returning wrong
    values for embedded objects that have their own `@context`.  Such an
    object was decoded again from its cached JSON-LD without the enclosing
    document's context, so a type or property term that only the enclosing
    context defined could yield an object of another class or drop
    property values.  It could also pick embedded objects under a term that
    the enclosing context mapped to another property.  The accessors now
    return the object decoded with the whole document, which keeps the JSON-LD
    it was received as for `toJsonLd()`.  As a result, they return the same
    object on each call, and an embedded object no longer takes the document
    loaders passed to the accessor.  The received JSON-LD can rely on the
    enclosing document's contexts and base IRI, so a parent that is encoded
    anew, such as a clone, encodes such an object from its values rather
    than embedding its received JSON-LD.  [[#1272], [#1356]]

[FEP-6757]: https://w3id.org/fep/6757
[FediMod FIRES]: https://fires.fedimod.org/
[the upstream discussion]: https://github.com/fedimod/fires/issues/291
[#1212]: https://github.com/fedify-dev/fedify/issues/1212
[#1241]: https://github.com/fedify-dev/fedify/pull/1241
[#1243]: https://github.com/fedify-dev/fedify/issues/1243
[#1337]: https://github.com/fedify-dev/fedify/pull/1337
[#1400]: https://github.com/fedify-dev/fedify/issues/1400
[#1453]: https://github.com/fedify-dev/fedify/issues/1453
[#1495]: https://github.com/fedify-dev/fedify/pull/1495
[#1507]: https://github.com/fedify-dev/fedify/pull/1507

### @fedify/vocab-runtime

 -  Added `NonPublicAccessError`, a subclass of `UrlError` that is thrown when
    a URL is rejected because its host is, or resolves to, a non-public IP
    address.  Its `hostname`, `address`, and `source` properties identify the
    rejected host and address, and indicate whether the address came from DNS
    or from an IP literal in the URL.  These details help diagnose problems
    such as split DNS returning a private address for a public server.
    [[#1478], [#1497] by Hong Minhee\]

     -  Added the `NonPublicAccessErrorOptions` interface.
     -  Existing `instanceof UrlError` checks, the `"disallowed"` `reason`, and
        the error messages keep working, but the `name` of these errors is now
        `"NonPublicAccessError"` instead of `"UrlError"`.  Code that compares
        `error.name` should use `instanceof` instead.
     -  Check `instanceof NonPublicAccessError` before reading the new
        properties.  The `"disallowed"` `reason` alone does not imply them, as
        it also covers other rejections such as `localhost` or an unsupported
        protocol.
     -  `isTransientFetchError()` treats `NonPublicAccessError` as permanent,
        including one that comes from another copy of the package.
     -  The error that the default document loader logs when it rejects such
        a URL now includes the address and its source in the message, and has
        `hostname`, `address`, `source`, and `reason` properties.

 -  Added a preloaded FEP-171b context so documents using its published context
    URL can be parsed without fetching the context over the network.
    [[#1250], [#1396] by Jiwon Kwon\]

 -  Added `isTransientFetchError()` function, which tells whether an error
    thrown by a document loader is likely transient, such as a network error,
    a timeout, a DNS failure, or an HTTP 5xx, 408, or 429 response, so that
    applications can decide whether to retry.  [[#1206], [#1245]]

 -  Added `normalizeLanguageTag()` function, which replaces a language tag
    that has an extended language subtag (extlang) with its canonical form,
    e.g., `zh-YUE` with `yue`.  `Intl.Locale` rejects extlang tags, so
    applications can normalize such tags before passing them to it.
    [[#1229], [#1231]]

 -  Added support for immutable raw-property writes in modules generated by
    `@fedify/vocab-tools`.  The writers accept the same `RawPropertyValue`
    shapes as the read functions, copy supplied JSON values, and reject
    malformed or cyclic input before decoding properties.  [[#1355], [#1420]]

 -  Added the [FEP-f799] context to the preloaded JSON-LD contexts.  The default
    document loader now resolves <https://w3id.org/fep/f799> locally, so
    otherwise valid inbound documents can be parsed or verified without
    depending on the remote context server.  [[#1369], [#1435]]

 -  Added the [FediMod FIRES] context to the preloaded JSON-LD contexts.  The
    default document loader now resolves
    <https://fires.fedimod.org/context/fires.jsonld> locally, so FIRES documents
    can be parsed without depending on the remote context server.
    [[#1453], [#1507] by Hong Minhee\]

 -  Added the `VocabularyObject` interface, which every class generated by
    `@fedify/vocab-tools` implements, and the `RawPropertyValue` type with its
    `RawValueObject`, `RawNodeObject`, and `RawListObject` shapes for the
    expanded JSON-LD values that `getRawPropertyValues()` returns.
    [[#1272], [#1356]]

[#1229]: https://github.com/fedify-dev/fedify/issues/1229
[#1231]: https://github.com/fedify-dev/fedify/pull/1231

### @fedify/vocab-tools

 -  Added `@container` support to embedded `defaultContext` term definitions
    in the vocabulary schema.  Terms such as Mastodon's `attributionDomains`
    can now use `"@container": "@set"` or `"@container": "@list"` to match
    their published JSON-LD contexts, while existing term definitions keep
    validating as before.  [[#1234], [#1353]]
 -  Added non-functional `redundantProperties` support with ordered fallback
    to the first non-empty value set, preserving lists and graphs without
    merging synonyms.  Added `redundantPropertiesWrite: canonical` to write
    only the canonical property while accepting synonyms.  Fixed serialization
    of synonyms without a compact name and validation of synonym definitions.
    [[#1210], [#1215]]
 -  Added the `fedify:absoluteIri` range for URLs written as IRI references
    that also accept string literals when read.  Unlike
    `http://www.w3.org/2001/XMLSchema#anyURI`, it never resolves a value
    against the object's ID, and skips values that are not absolute instead of
    failing the whole object.  [[#1212], [#1241]]
 -  Changed `extraContext` to add its context when the property is populated
    even if the default context defines a matching prefix, such as `dc` in
    `https://w3id.org/identity/v1`.  Previously, such a property compacted to
    a prefixed name like `dc:license` without the extra context.
    [[#1212], [#1241]]
 -  Added the `fedify:typedString` and `fedify:positiveSafeInteger` schema
    ranges for vocabulary fields that need explicit `xsd:string` or
    `xsd:integer` datatypes during JSON-LD compaction.  The integer range
    accepts only positive safe numbers; incompatible incoming values are
    skipped by these codecs, while raw-property writes reject them.
    Existing scalar ranges retain their behavior.  [[#1369], [#1435]]
 -  Added `withRawProperty()` and `withRawProperties()` to generated
    vocabulary modules.  Applications can write expanded JSON-LD properties
    without defining typed accessors, including properties on objects from
    another generated module.  Written extensions are included when nested
    objects are serialized.  Known properties use the most-derived typed
    decoder, and writes reject duplicate destinations, invalid scalar ranges,
    multiple values for functional properties, or unrepresentable values
    without modifying the source.  Validation also covers child objects decoded
    by preprocessors.  Compact JSON-LD output also preserves graph
    members and proof references in ordinary vocabulary objects.
    [[#1355], [#1420]]
 -  Fixed generated accessors decoding embedded objects that have their own
    `@context` again without the enclosing document's context, which could
    return objects of another class, drop property values, or pick objects
    under a term the enclosing context mapped to another property.  They now
    return the objects decoded with the whole document.  [[#1272], [#1356]]
 -  Fixed generated classes changing strings that look like portable IRIs when
    a property accepts both strings and `xsd:anyURI`.  The default
    `toJsonLd()` of a parsed object rewrote an `ap:` string to its canonical
    `ap+ef61:` form.  Now only IRI references are rewritten, and strings are
    published as they were received, unless a type in the same generated module
    uses the property for IRIs but not strings, or has `fedify:url` or
    `fedify:absoluteIri` in the property's range.
    [[#1453], [#1507] by Hong Minhee\]
 -  Generated vocabulary modules now export `getRawPropertyValues()` and
    `getRawPropertyValue()`, which read any property of a generated object
    by its full IRI, and their root classes implement `VocabularyObject` from
    `@fedify/vocab-runtime`.  Decoding retains the properties a class does not
    know, so third-party vocabulary modules get the same access to
    unsupported properties as `@fedify/vocab`.  The functions accept objects
    from any generated module.  [[#1272], [#1356]]
 -  Made the generated `xsd:string` decoder skip JSON-LD values whose `@value`
    is not a string instead of placing them in string accessors.  Malformed
    remote values no longer leak numbers or booleans into properties such as
    `attributionDomains`.  [[#1234], [#1353]]

[#1210]: https://github.com/fedify-dev/fedify/issues/1210
[#1215]: https://github.com/fedify-dev/fedify/pull/1215

### @fedify/webfinger

 -  Added a `withDiagnostics` option to `lookupWebFinger()`.  When turned on,
    the function returns an object describing why the lookup failed—a
    network error, a malformed response, an unexpected server error, or the
    resource genuinely not existing—instead of returning `null` for every
    failure.  `Context.lookupWebFinger()` does not support this option.
    [[#897], [#1296] by Jae-Hyuk-Jang\]


Version 2.4.7
-------------

Released on December 20, 2026.

### @fedify/fedify

 -  Fedify now uses the document authenticated by an Object
    Integrity Proof when processing incoming activities and portable objects.
    Upgrade inbox producers and queue workers together.

    \[[GHSA-62r7-6m37-38m4]]

 -  Reject RFC 9421 HTTP signatures with insufficient request
    coverage.  Fedify also declines `Accept-Signature` challenges that
    request insufficient coverage.  \[[GHSA-hf54-gfqq-c65c]]

 -  Built-in federation document, context, and authenticated document
    loaders now use a 10-second deadline per call.  Use
    `documentLoaderTimeout` to adjust the duration or set it to `null` to
    disable the deadline.  The default key cache can record a timeout for an
    uncached key without overwriting a concurrent lookup's verified result.
    [[#1441], [#1489] by Hong Minhee\]

 -  Fixed the CommonJS declarations for `@fedify/fedify/runtime` so TypeScript
    can check the legacy runtime import with `skipLibCheck` disabled.
    [[#1425], [#1491] by Hong Minhee\]

 -  Object Integrity Proof verification now skips proofs that declare an
    unsupported cryptosuite while still validating supported proofs and their
    authorship.  An unsupported-only proof set cannot authenticate an object.
    If inbox workers run separately, upgrade all workers before upgrading the
    servers that enqueue work.  Older workers may fail to parse activities
    containing embedded actors with unsupported inline assertion keys.
    [[#1476], [#1486] by Hong Minhee\]

[GHSA-62r7-6m37-38m4]: https://github.com/fedify-dev/fedify/security/advisories/GHSA-62r7-6m37-38m4
[GHSA-hf54-gfqq-c65c]: https://github.com/fedify-dev/fedify/security/advisories/GHSA-hf54-gfqq-c65c
[#1425]: https://github.com/fedify-dev/fedify/issues/1425
[#1441]: https://github.com/fedify-dev/fedify/issues/1441
[#1476]: https://github.com/fedify-dev/fedify/issues/1476
[#1486]: https://github.com/fedify-dev/fedify/pull/1486
[#1489]: https://github.com/fedify-dev/fedify/pull/1489
[#1491]: https://github.com/fedify-dev/fedify/pull/1491

### @fedify/cli

 -  `fedify lookup` now reports the built-in 10-second document loader
    timeout.  An explicit `-T`/`--timeout` in seconds overrides that
    default for ordinary and authenticated document fetches.  A timeout during
    collection traversal exits with status 1 even with `--suppress-errors`.
    [[#1441], [#1489] by Hong Minhee\]

### @fedify/nestjs

 -  Fixed Fedify-handled NestJS requests reaching downstream handlers while the
    HTTP response was still open.  The middleware now finishes the response,
    preventing controllers from trying to set headers that Fedify already sent.
    [[#1485], [#1488] by Hong Minhee\]

[#1485]: https://github.com/fedify-dev/fedify/issues/1485
[#1488]: https://github.com/fedify-dev/fedify/pull/1488

### @fedify/postgres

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

[#1459]: https://github.com/fedify-dev/fedify/issues/1459
[#1487]: https://github.com/fedify-dev/fedify/pull/1487

### @fedify/vocab

 -  Actors can publish unsupported inline `Multikey` entries alongside
    supported assertion methods.  The unsupported entries are omitted from
    key lookup.  An unsupported key embedded directly in a proof's
    `verificationMethod` still fails to decode.  Existing negative key cache
    entries may delay recovery briefly after upgrading.
    [[#1476], [#1486] by Hong Minhee\]

### @fedify/vocab-runtime

 -  Built-in document loaders now time out after 10 seconds per call.  The
    deadline covers redirects, alternate documents, and response bodies.
    Pass a `timeout` in milliseconds to change it, or `null` to disable it.
    [[#1441], [#1489] by Hong Minhee\]
 -  Fixed TypeScript declaration checking for `@fedify/vocab-runtime/jsonld`.
    The package continues to use the JSON-LD types already available to the
    consumer.
    [[#1425], [#1491] by Hong Minhee\]


Version 2.4.6
-------------

Released on November 17, 2026.

### @fedify/fedify

 -  Fixed `Context.sendActivity()` and `InboxContext.forwardActivity()` giving
    up on the remaining deliveries when one recipient failed.  The immediate
    delivery paths now wait for every delivery they have already started before
    propagating the error, so the remaining recipients are still reached on
    runtimes such as Cloudflare Workers, which may terminate an isolate once
    the error response is returned.  This applies both to `immediate: true` and
    to federations without an outbox queue.
    [[#1380], [#1388]]
 -  Fixed `CryptoKey` and `CryptoKeyPair` values obtained from `node:crypto`
    being rejected by `ActorKeyPairsDispatcher`, `SharedInboxKeyDispatcher`,
    `SenderKeyPair`, `signRequest()`, `createProof()`, `signObject()`,
    `createSignature()`, `signJsonLd()`, `exportJwk()`, and the authenticated
    document loader APIs when `@types/node` 24.7.0 or later is installed.
    Those APIs now accept a structural key type that both Node.js and
    DOM/Web Worker keys satisfy, while the keys returned by Fedify keep the
    ambient `CryptoKey` types.  `SenderKeyPair` and
    `SharedInboxKeyDispatcher` take a type parameter that defaults to
    `CryptoKey`, so code that reads a key pair or calls a dispatcher keeps the
    narrower type.
    [[#554], [#1391]]
 -  Fixed Linked Data Signature verification rejecting documents with unmapped
    extension properties, such as an undefined `quoteUri`, that the sender's
    JSON-LD processor discards.  Discarded properties are not authenticated by
    the signature.  Outbound signing still rejects lossy input, and verification
    continues to reject relative IRIs and unsafe graph structures.
    [[#1405], [#1411]]
 -  Fixed Linked Data Signatures being emitted with a JSON-LD context that no
    longer resolves.  The attached `signature` object now uses
    `https://w3id.org/security/v1` instead of
    `https://w3id.org/identity/v1`, which redirects to an unreachable host.
    Documents signed through `signJsonLd()` or `attachSignature()` whose
    context does not define `signature` now also get a minimal inline
    definition of that term, so the signed document remains valid JSON-LD.
    Documents that already carry a `proof` are left unchanged, since a new
    context definition would invalidate the proof.  Activities queued for
    fanout before the upgrade also keep their original proof-covered JSON when
    replayed.  Incoming signatures that still use `identity/v1` continue to
    verify.  [[#664]]
 -  Fixed automatic queue worker startup failures becoming unhandled promise
    rejections.  When `manuallyStartQueue` was left `false` and a `MessageQueue`
    implementation could not start listening, such as `WorkersMessageQueue` on
    Cloudflare Workers whose `listen()` throws a `TypeError`, the rejection from
    the implicit startup in inbox handling and in `Context.sendActivity()` was
    discarded.  It is now logged as a warning once per `Federation` instance,
    and a synchronous throw from one queue no longer prevents the remaining
    queues from starting.  The failed worker is not retried, so restart the
    process after fixing the queue.  `Federation.startQueue()` still rejects so
    callers that start workers deliberately see the error, and Cloudflare
    Workers deployments should set `manuallyStartQueue: true` to avoid the
    warning entirely.
    [[#1381], [#1390]]
 -  Fixed inbox handling that treated valid date-times without seconds, such
    as `2024-01-01T10:00Z` or `2024-01-01T10:00.5Z`, as permanently malformed.
    Activity Streams 2.0 allows seconds to be omitted, so activities with such
    date-times are no longer rejected or dropped.  Activities whose
    `Question.closed` is a date-like but impossible value, such as
    `2024-02-31T10:00.5Z`, are now treated as malformed instead of being
    accepted with `closed` discarded.
    [[#1339], [#1347] by ChanHaeng Lee\]
 -  Fixed incoming Linked Data Signatures without a `created` field being
    treated as unsigned.  Valid `RsaSignature2017` signatures without that field
    now verify through the JSON-LD APIs and inbox, including queued inbox
    processing, and are forwarded when `skipIfUnsigned` is enabled.
    Malformed signature objects now produce a debug log with
    their property names.  Invalid creator URLs now fail verification without
    throwing an exception.  Outgoing signatures still include `created`.
    [[#1406], [#1413]]
 -  Fixed singleton `attachment` values being serialized as objects in actor,
    object, and collection responses, which caused Mastodon to ignore a single
    profile field.  Served responses and newly generated activity deliveries
    now preserve attachment arrays when the JSON-LD context permits it.
    Documents containing existing proofs or Linked Data signatures are left
    unchanged by the compatibility rewrite.  New normalized deliveries are
    signed over the same JSON used for queueing and transport.
    [[#1421], [#1422], [mastodon/mastodon\#41640]]
 -  Fixed the fanout worker never starting when the `fanout` queue was the only
    configured queue.  `Federation.startQueue()` returned without calling
    `fanoutQueue.listen()`, so fanout messages were enqueued but never
    consumed; the implicit startup triggered by a fanout enqueue silently did
    nothing.  Both paths now start the fanout worker, and deployments that
    configure only `queue: { fanout: ... }` no longer need to add an unused
    `inbox` or `outbox` queue to make fanout delivery work.
    [[#1389], [#1392]]
 -  Limited WebFinger lookups made through federation contexts to 10 seconds
    per lookup.  \[[GHSA-9pmv-w936-hj3f]]
 -  Limited each outgoing activity delivery attempt to 30 seconds, including
    redirects and HTTP signature retries, so a slow remote inbox cannot hold a
    delivery worker indefinitely.  Timed-out attempts follow the configured
    retry schedule.  \[[GHSA-fq5h-gjhp-g75x]]
 -  NodeInfo lookups now stop following a redirect when its target repeats an
    earlier URL in the same chain.  A self-redirect previously opened five
    fetch sessions before hitting the redirect limit; it now stops after the
    first response.  The existing redirect limit still applies to chains
    without cycles.
    [[GHSA-64hq-2hgr-q4pm]]
 -  NodeInfo lookups now time out after 10 seconds by default.  A remote server
    could previously keep `getNodeInfo()` or `Context.lookupNodeInfo()` waiting
    indefinitely by delaying a response.  The limit covers discovery,
    redirects, and the document body as one operation.  Pass a `timeout` value
    in milliseconds to allow more time, or `null` to disable the limit; a
    timed-out lookup returns `undefined`.
    An optional `signal` can cancel the lookup, even with `timeout: null`.
    [[GHSA-64hq-2hgr-q4pm]]
 -  On Node.js, NodeInfo hostname resolution now starts at most two operating
    system DNS lookups at a time.  Other hosts can still resolve when one
    resolver call stalls.  A queued lookup can time out or be cancelled before
    starting, so repeated abandoned NodeInfo requests cannot fill the shared
    libuv thread pool.  An already-running operating system lookup cannot be
    cancelled.
    [[GHSA-64hq-2hgr-q4pm]]
 -  Fixed `signObject()` and the default activity transformers,
    `autoIdAssigner()` and `actorDehydrator()`, dropping the default [FEP-ef61]
    portable object verifier of the object they returned a copy of.  Their
    results now keep the verifier, so their accessors verify portable objects
    as the original object's accessors do, and they no longer log
    the warning that `clone()` logs when it drops the verifier.
    [[#1399], [#1442]]

[mastodon/mastodon\#41640]: https://github.com/mastodon/mastodon/issues/41640
[GHSA-9pmv-w936-hj3f]: https://github.com/fedify-dev/fedify/security/advisories/GHSA-9pmv-w936-hj3f
[GHSA-fq5h-gjhp-g75x]: https://github.com/fedify-dev/fedify/security/advisories/GHSA-fq5h-gjhp-g75x
[GHSA-64hq-2hgr-q4pm]: https://github.com/fedify-dev/fedify/security/advisories/GHSA-64hq-2hgr-q4pm
[FEP-ef61]: https://w3id.org/fep/ef61
[#554]: https://github.com/fedify-dev/fedify/issues/554
[#664]: https://github.com/fedify-dev/fedify/issues/664
[#1339]: https://github.com/fedify-dev/fedify/issues/1339
[#1347]: https://github.com/fedify-dev/fedify/pull/1347
[#1380]: https://github.com/fedify-dev/fedify/issues/1380
[#1381]: https://github.com/fedify-dev/fedify/issues/1381
[#1388]: https://github.com/fedify-dev/fedify/pull/1388
[#1389]: https://github.com/fedify-dev/fedify/issues/1389
[#1390]: https://github.com/fedify-dev/fedify/pull/1390
[#1391]: https://github.com/fedify-dev/fedify/pull/1391
[#1392]: https://github.com/fedify-dev/fedify/pull/1392
[#1399]: https://github.com/fedify-dev/fedify/issues/1399
[#1405]: https://github.com/fedify-dev/fedify/issues/1405
[#1406]: https://github.com/fedify-dev/fedify/issues/1406
[#1411]: https://github.com/fedify-dev/fedify/pull/1411
[#1413]: https://github.com/fedify-dev/fedify/pull/1413
[#1421]: https://github.com/fedify-dev/fedify/issues/1421
[#1422]: https://github.com/fedify-dev/fedify/pull/1422
[#1442]: https://github.com/fedify-dev/fedify/pull/1442

### @fedify/backfill

 -  Fixed backfill accepting `documentLoader` results with spoofed origins.
    Results whose declared ID origin differs from the requested IRI's origin
    are now ignored, including otherwise valid cross-origin redirects.
    Custom loaders must still validate IDs against the final response URL:
    pass custom JSON-LD loaders through `lookupObject()` and set `documentUrl`
    to the final response URL after redirects.
    [[GHSA-h3jv-px69-2gpj]]
 -  Fixed backfill trusting cross-origin embedded objects, which allowed a
    remote document to spoof content from another origin.  Backfill now
    dereferences these objects by their IDs before yielding them.  It also
    ignores a `documentLoader` result whose ID has a different origin from the
    requested IRI.  Consequently, objects reached through a cross-origin
    redirect are ignored.  Custom loaders should pass their JSON-LD loader to
    `lookupObject()` so it can validate the object's ID against the final
    response URL.  Backfilled objects remain unverified remote data and should
    be authenticated before they are persisted or otherwise trusted.
    [[GHSA-x58x-xx7h-7rh4]]

[GHSA-h3jv-px69-2gpj]: https://github.com/fedify-dev/fedify/security/advisories/GHSA-h3jv-px69-2gpj
[GHSA-x58x-xx7h-7rh4]: https://github.com/fedify-dev/fedify/security/advisories/GHSA-x58x-xx7h-7rh4

### @fedify/cli

 -  The `fedify nodeinfo` command now accepts `-T`/`--timeout` in seconds.
    It defaults to 10 seconds and reports a timeout separately from a missing
    or invalid NodeInfo document.
    [[GHSA-64hq-2hgr-q4pm]]

### @fedify/nestjs

 -  Fixed `require("@fedify/nestjs")` failing with `MODULE_NOT_FOUND`, which
    broke the integration in NestJS projects compiled to CommonJS, the NestJS
    default.  The package manifest pointed its CommonJS entry point and type
    declarations at files that the build no longer produced; they now point
    to the files that are actually shipped, so the integration loads with
    `require()` again and TypeScript finds its declarations.  ESM imports were
    not affected.
    [[#1424], [#1428]]

[#1424]: https://github.com/fedify-dev/fedify/issues/1424
[#1428]: https://github.com/fedify-dev/fedify/pull/1428

### @fedify/next

 -  Fixed `fedifyWith()` not forwarding NodeInfo document requests such as
    `GET /nodeinfo/2.1` without federation media types in their headers.
    `isNodeInfoRequest()` and `isFederationRequest()` now recognize paths under
    `/nodeinfo/` regardless of their headers, so clients using
    `Accept: application/json`, `*/*`, or no `Accept` header can reach the
    dispatcher.  Existing applications must also add
    `{ source: "/nodeinfo/:path*" }` to the `matcher` in their *middleware.ts*
    or *proxy.ts*.  Dispatchers outside `/nodeinfo/` still require explicit
    delegation to `integrateFederation()` and a matching `matcher` entry.
    [[#1402], [#1412]]

[#1402]: https://github.com/fedify-dev/fedify/issues/1402
[#1412]: https://github.com/fedify-dev/fedify/pull/1412

### @fedify/testing

 -  Fixed `MockFederation.receiveActivity()` dropping the default [FEP-ef61]
    portable object verifier of the received activity when it attaches its
    document loaders to the activity passed to inbox listeners.
    [[#1399], [#1442]]

### @fedify/vocab

 -  Added a warning when `clone()` drops the default [FEP-ef61] portable object
    verifier of a vocabulary object, and documented that `clone()` does not
    inherit it.  Objects that Fedify parses for you, such as activities that
    inboxes receive and the results of `Context.lookupObject()`, have
    `Context.verifyPortableObject` as their default, so an existing
    application that clones them now logs a warning in the
    `["fedify", "vocab", "portable"]` category.  A clone without a verifier
    does not verify the portable objects embedded in it, and refuses to
    dereference portable references.  Pass
    `verifyPortableObject: ctx.verifyPortableObject` to `clone()` to keep
    verifying them, or `verifyPortableObject: undefined` to drop the verifier
    deliberately without the warning.  The `verifyPortableObject` option of
    `clone()` now explicitly accepts `undefined`, so that the opt-out also
    type-checks with `exactOptionalPropertyTypes`.  [[#1399], [#1442]]
 -  Fixed `CryptographicKey` and `Multikey` rejecting a `publicKey` obtained
    from `node:crypto` in their constructors and `clone()` when `@types/node`
    24.7.0 or later is installed.  The property accepts a structural key type
    now, while the getters still return the ambient `CryptoKey` type.
    [[#554], [#1391]]
 -  Fixed an origin-check bypass that allowed crafted JSON-LD without a parent
    `id` to return forged embedded objects claiming another origin.
    [[GHSA-r388-57j3-5fgp]]
 -  Fixed invalid JSON-LD when a collection page embeds a parsed item whose
    context redefines a protected parent term, such as `proof`.  Default
    serialization now isolates independent child contexts while preserving
    their cached documents and extension meanings.  The parent's `@context`
    array gains property-scoped definitions, including for generated children
    with matching contexts; context-aware consumers need JSON-LD 1.1 support.
    Resolving the parent context uses `contextLoader`; URL references alongside
    isolated children are represented as objects with `id` and their own
    context.
    [[#1394], [#1397]]
 -  Fixed parsing of date-times without seconds, such as `2024-01-01T10:00Z`,
    `2024-01-01T10:00+09:00`, or `2024-01-01T10:00.5Z`, which Activity Streams
    2.0 allows.  They raised a `RangeError`, or were ignored in
    `Question.closed` when they had a fraction.  Date-like but impossible
    values in `Question.closed`, such as `2024-02-31T10:00.5Z`, now raise a
    `RangeError` instead of being silently dropped.
    [[#1339], [#1347] by ChanHaeng Lee\]
 -  Limited WebFinger lookups used by object resolution to 10 seconds each,
    and actor handle resolution to one 10-second deadline across alias checks.
    Actor handle resolution now checks at most 100 subject/alias candidates and
    skips duplicates.
    [[GHSA-9pmv-w936-hj3f]]
 -  Replaced <https://w3id.org/identity/v1> with
    <https://w3id.org/security/v1> in the default JSON-LD contexts of activity
    types.  The former no longer resolves, and <https://w3id.org/security/v1>
    defines the same terms the signatures use.
    [[#664], [#1351]]

[GHSA-r388-57j3-5fgp]: https://github.com/fedify-dev/fedify/security/advisories/GHSA-r388-57j3-5fgp
[#1351]: https://github.com/fedify-dev/fedify/pull/1351
[#1394]: https://github.com/fedify-dev/fedify/issues/1394
[#1397]: https://github.com/fedify-dev/fedify/pull/1397

### @fedify/vocab-runtime

 -  Added `normalizeDateTimeLiteral()` to `@fedify/vocab-runtime/temporal` so
    that generated vocabulary code and `@fedify/fedify` interpret `xsd:dateTime`
    literals the same way.  It treats a literal without a UTC offset as UTC and
    handles literals without seconds, including those with a fraction.
    [[#1339], [#1347] by ChanHaeng Lee\]
 -  Added the `CryptoKeyLike` and `CryptoKeyPairLike` types for the structural
    key shape that Fedify APIs accept.  They cover keys from Node.js,
    DOM/Web Workers, and Cloudflare Workers, so `exportSpki()`,
    `exportMultibaseKey()`, and `getAuthenticatedDocumentLoader()` no longer
    reject keys obtained from `node:crypto` with `@types/node` 24.7.0 or later.
    `AuthenticatedDocumentLoaderFactory` keeps the ambient `CryptoKey` type on
    the identity it receives, so existing implementations do not have to
    change.
    [[#554], [#1391]]

### @fedify/vocab-tools

 -  Changed the code generated by `@fedify/vocab-tools` to import the
    `CryptoKeyLike` type from `@fedify/vocab-runtime`.  Regenerated code now
    requires `@fedify/vocab-runtime` 2.4.6 or later.
    [[#554], [#1391]]
 -  Fixed generated accessors bypassing origin checks for embedded objects when
    the parent has no `id`.  Regenerate your vocabulary code to apply the fix.
    [[GHSA-r388-57j3-5fgp]]
 -  Fixed generated default encoders combining independent child documents
    with conflicting inherited JSON-LD contexts.  Child documents retain their
    original contexts and extension meanings, including in collections and
    inherited properties.  Generated parents gain property-scoped definitions
    in their `@context` arrays even when child and parent contexts match.
    Regenerate your vocabulary code to apply the fix.
    [[#1394], [#1397]]
 -  Fixed generated `xsd:dateTime` decoders failing on date-times without
    seconds, such as `2024-01-01T10:00Z` or `2024-01-01T10:00.5Z`.  Regenerate
    your vocabulary code to get the fix.  Generated code now imports
    `normalizeDateTimeLiteral()` from `@fedify/vocab-runtime/temporal`.
    [[#1339], [#1347] by ChanHaeng Lee\]
 -  Generated `clone()` methods now log a warning in the
    `["fedify", "vocab", "portable"]` category when they drop the default
    [FEP-ef61] portable object verifier of the source object, i.e., when the
    source has one and the call does not pass the `verifyPortableObject`
    option.  An explicit `verifyPortableObject: undefined` drops it without
    the warning.  Their API documentation now states that `clone()` does not
    inherit the default verifier.  Regenerate custom vocabularies to get
    the warning.  [[#1399], [#1442]]

### @fedify/webfinger

 -  Limited WebFinger lookups to 10 seconds across DNS resolution, redirects,
    and response reading.  A caller's abort signal can end a lookup sooner.
    This prevents slow endpoints from occupying lookup workers indefinitely.
    [[GHSA-9pmv-w936-hj3f]]


Version 2.4.5
-------------

Released on October 24, 2026.

### @fedify/fedify

 -  Fixed DNS rebinding bypassing the SSRF protection on Node.js and Bun.
    Deno requires a separate deployment mitigation, described below, and
    remains vulnerable without it.  `getAuthenticatedDocumentLoader()`,
    outbound activity delivery (`sendActivity()`), and the NodeInfo client
    (`getNodeInfo()`) resolved a hostname once to check that it was public,
    and then let `fetch()` resolve it again to connect, so a hostname
    answering with a public address for the check and a private one for
    the connection could reach internal services.  On Node.js and Bun,
    connections are now made only to the addresses that passed the check.
    Bun deployments that set the `HTTP_PROXY`, `HTTPS_PROXY`, or `ALL_PROXY`
    environment variables should use Bun 1.4.3 or later, since earlier
    versions ignore the option to connect directly and send the requests
    through the proxy; see [*Bun behind an HTTP proxy*] for mitigations.
    On Bun versions before 1.3.11, requests to HTTPS servers on non-default
    ports now fail, since those versions cannot verify the certificate of
    a pinned connection against the original hostname; see
    [*HTTPS servers on non-default ports with Bun*].  \[[GHSA-r48c-xx2h-fv4g]]
 -  On Deno, `fetch()` offers no way to choose the addresses it connects to,
    so Fedify cannot close the gap above.  Run Deno 2.8.1 or later with
    `--deny-net` listing private IPv4 ranges, `[::1]`, and `[::]`, and
    listen on a Unix domain socket.  IPv6 private ranges cannot be listed in
    `--deny-net` and need to be blocked at the network layer.  See
    [*Restricting outbound connections on Deno*] for details.  For new and
    long-lived deployments, we recommend Node.js or Bun instead of Deno,
    since the Deno team has announced that it will end its development of
    the Deno runtime after a year of bug-fix and security releases.
    [[GHSA-r48c-xx2h-fv4g]]
 -  Fixed `FedifySpanExporter.getRecentTraces()`'s `activityCount` drifting
    from the number of records `getActivitiesByTraceId()` actually returns
    for a trace when a span was re-exported, and a trace becoming
    permanently undiscoverable through `getRecentTraces()` if the separate
    summary entry it depended on was never successfully written.  Both
    problems shared the same cause: counting and discovery depended on a
    separately maintained counter instead of the records that are actually
    stored.  `getRecentTraces()` now computes every summary it returns
    directly from the activity records currently retained for each trace.
    This costs a scan of every retained record on each call, so its cost
    grows with the total number of retained records rather than with how
    much changed since the previous call, and `limit` does not reduce that
    cost; a deployment that retains many traces and polls
    `getRecentTraces()` should size its polling interval, TTL, and
    `KvStore` choice accordingly.
    [[#1257], [#1322] by Yujin Jung\]
 -  Fixed installation failures with strict peer dependency checks by keeping
    the OpenTelemetry API dependency within the range supported by the
    OpenTelemetry SDK.
    [[#1324] by Jiwon Kwon\]
 -  Fixed repeated HTTP signature verification and signing-key owner lookups
    when a request context was checked concurrently with the same document
    and context loaders.  `null` key-verification and owner-lookup results
    are now reused for those loaders within the request; checks that reject
    can still be retried.  An owner result of `null` caused by an unverified
    key is not retained, allowing an owner lookup after another loader verifies
    the key.
    [[#1313], [#1315]]
 -  Fixed incoming requests failing to reach dispatchers when Mastodon decoded
    percent-encoded colons in path identifiers.  Generated URIs and HTTP
    signature verification retain their existing behavior.
    [[#1325]]

[*Bun behind an HTTP proxy*]: https://fedify.dev/manual/deploy#bun-behind-an-http-proxy
[*HTTPS servers on non-default ports with Bun*]: https://fedify.dev/manual/deploy#https-servers-on-non-default-ports-with-bun
[GHSA-r48c-xx2h-fv4g]: https://github.com/fedify-dev/fedify/security/advisories/GHSA-r48c-xx2h-fv4g
[*Restricting outbound connections on Deno*]: https://fedify.dev/manual/deploy#restricting-outbound-connections-on-deno
[#1257]: https://github.com/fedify-dev/fedify/issues/1257
[#1313]: https://github.com/fedify-dev/fedify/issues/1313
[#1315]: https://github.com/fedify-dev/fedify/pull/1315
[#1322]: https://github.com/fedify-dev/fedify/pull/1322
[#1324]: https://github.com/fedify-dev/fedify/pull/1324
[#1325]: https://github.com/fedify-dev/fedify/pull/1325

### @fedify/cli

 -  Fixed `fedify nodeinfo` fetching remote page and favicon URLs that lead to
    private network addresses.  The command now skips the favicon when the
    page, icon, or a redirect points to a private address, while still showing
    the NodeInfo document.  Upgrade `@fedify/cli` to protect the machine
    running the command.  Reported by Zachariah Mithani.
    [[GHSA-cj5r-cw77-6gwp]]

[GHSA-cj5r-cw77-6gwp]: https://github.com/fedify-dev/fedify/security/advisories/GHSA-cj5r-cw77-6gwp

### @fedify/postgres

 -  `PostgresKvStore` no longer scans the entire table for expired entries
    after every write.  Cleanup now deletes up to 1,000 rows per batch,
    including across partitioned or inherited tables, with a delay between
    attempts that shortens after a full batch.  Store
    instances sharing a table do not sweep it concurrently. With a pooled
    client, writes no longer wait for cleanup, and a cleanup failure no longer
    fails the write. Caller-owned transactions and reserved connections still
    await cleanup and propagate its errors to avoid hiding a rollback.  Reads
    continue to exclude expired entries before physical deletion.
    [[#1308], [#1314]]
 -  Fixed `PostgresKvStore.set()` retaining an old creation time when
    replacing an existing key.  TTLs are now measured from the SQL statement
    clock on both insert and update, and expiration checks use that same clock
    inside caller-owned transactions. Replacing an expired value works before
    its row is physically deleted, and a replacement written with a zero TTL
    still reads as absent.
    [[#1308], [#1314]]

[#1308]: https://github.com/fedify-dev/fedify/issues/1308
[#1314]: https://github.com/fedify-dev/fedify/pull/1314

### @fedify/testing

 -  Fixed `createFederation()` ignoring `allowPrivateAddress: true`.  Received
    activities and federation-created contexts now use document loaders that
    allow local servers, so calls such as `follow.getActor()` can resolve
    localhost actors in inbox listeners.
    [[#1302], [#1306]]
 -  Fixed missing runtime dependencies in the npm package.  `@fedify/vocab`
    and `@js-temporal/polyfill` are now installed automatically so importing
    `@fedify/testing` works even when dependency hoisting is disabled on
    Node.js and Bun.
    [[#1305], [#1307]]

[#1302]: https://github.com/fedify-dev/fedify/issues/1302
[#1305]: https://github.com/fedify-dev/fedify/issues/1305
[#1306]: https://github.com/fedify-dev/fedify/pull/1306
[#1307]: https://github.com/fedify-dev/fedify/pull/1307

### @fedify/uri-template

 -  Added the `allowUnencodedColon` option to `Router.route()` for matching
    HTTP request paths containing decoded colons in variable values.  Exact
    matches take precedence, and matching remains strict by default.
    [[#1325]]
 -  Reduced excessive routing work on paths containing many colons, including
    paths with invalid percent encoding.  Candidate traversal avoids repeated
    states, and matching rejects output that the template cannot produce while
    preserving route priority and colon compatibility.
    [[#1325]]

### @fedify/vocab-runtime

 -  Fixed DNS rebinding bypassing the SSRF protection of
    `getDocumentLoader()` on Node.js and Bun.  Deno requires a separate
    deployment mitigation, described in the `@fedify/fedify` section above,
    and remains vulnerable without it.  The document loader resolved
    a hostname once to check that it was public, and then let `fetch()`
    resolve it again to connect.  On Node.js and Bun, connections are now
    made only to the addresses that passed the check.  The behavior of
    `allowPrivateAddress` is unchanged.  \[[GHSA-r48c-xx2h-fv4g]]
 -  Added [undici] `^7.30.1` as a dependency, which is used on Node.js to
    connect only to validated addresses.  \[[GHSA-r48c-xx2h-fv4g]]
 -  Documented that `validatePublicUrl()` only checks the addresses
    a hostname currently resolves to and does not pin the connection, so it
    alone does not prevent DNS rebinding.  \[[GHSA-r48c-xx2h-fv4g]]

[undici]: https://undici.nodejs.org/

### @fedify/webfinger

 -  Fixed DNS rebinding bypassing the SSRF protection of `lookupWebFinger()`
    on Node.js and Bun.  Deno requires a separate deployment mitigation,
    described in the `@fedify/fedify` section above, and remains vulnerable
    without it.  \[[GHSA-r48c-xx2h-fv4g]]


Version 2.4.4
-------------

Released on October 12, 2026.

<!-- Preserve frozen release references beyond Comrak's expansion limit. -->

<!-- hongdown-disable -->

### @fedify/fedify

 -  Fixed `getAuthenticatedDocumentLoader()` accepting URLs with a username
    or password.  Such URLs now throw `UrlError` before fetching on all
    runtimes, including redirect and alternate document targets, regardless
    of `allowPrivateAddress`.
    [[#1294], [#1295]]
 -  Fixed key ownership checks accepting another actor's document when
    resolving an actor ID.  When an actor ID redirected to, or directly
    served, the document of a different actor, keys listed by that other
    actor were attributed to the requested one, so an attacker whose actor
    document was reached through a victim's actor ID could sign activities
    that passed authentication as the victim's.  This affected HTTP
    Signatures, Linked Data Signatures, and Object Integrity Proofs.  Fetched
    actor documents are now accepted only when their `id` is exactly the
    requested actor ID.  \[[GHSA-8863-8468-7hq7]]
 -  As a consequence of the above fix, an actor whose ID redirects to
    a document with a different `id`, even on the same origin and for the
    same account, can no longer have its keys confirmed through that
    redirect.  Servers that normalize actor URLs should use the canonical
    actor ID, which responds without redirecting, as the `owner` or
    `controller` of their keys and as the `actor` of their activities.
    [[GHSA-8863-8468-7hq7]]
 -  The built-in `KvStore`-backed key cache now uses a new generation, so
    keys cached under the weaker check are fetched and verified again after
    upgrading.  Applications with a custom `KeyCache` implementation should
    clear it once when upgrading.  \[[GHSA-8863-8468-7hq7]]

[GHSA-8863-8468-7hq7]: https://github.com/fedify-dev/fedify/security/advisories/GHSA-8863-8468-7hq7
[#1294]: https://github.com/fedify-dev/fedify/issues/1294
[#1295]: https://github.com/fedify-dev/fedify/pull/1295

### @fedify/vocab-runtime

 -  Fixed `getDocumentLoader()` accepting URLs with a username or password.
    Such URLs now throw `UrlError` before fetching on all runtimes, including
    redirect and alternate document targets, regardless of
    `allowPrivateAddress`.
    [[#1294], [#1295]]


Version 2.4.3
-------------

Released on October 12, 2026.

### @fedify/fedify

 -  Fixed `getAuthenticatedDocumentLoader()` skipping URL scheme validation
    when `allowPrivateAddress` was enabled.  Unsupported schemes such as
    `ftp:`, `file:`, and `data:` are now rejected with `UrlError` before
    fetching, including redirect and alternate document targets.
    HTTP(S) URLs with private addresses remain allowed.
    [[#1292], [#1293]]
 -  Fixed inboxes accepting signed activities whose IDs had a different origin
    from their actors.  Such deliveries now receive `401 Unauthorized` before
    they can supply trusted embedded objects or reserve the genuine activity's
    idempotency entry.  Queued and manually routed activities apply the same
    origin check.  \[[GHSA-4qhx-hhwf-8685]]

[GHSA-4qhx-hhwf-8685]: https://github.com/fedify-dev/fedify/security/advisories/GHSA-4qhx-hhwf-8685
[#1292]: https://github.com/fedify-dev/fedify/issues/1292
[#1293]: https://github.com/fedify-dev/fedify/pull/1293

### @fedify/elysia

 -  Fixed federation endpoints returning `404 Not Found` instead of
    `406 Not Acceptable` when the application cannot handle a request with an
    unsupported `Accept` header.  Application responses, including explicit
    404s, are preserved.  The fallback includes `Vary: Accept`.
    [[#1277], [#1280]]

[#1277]: https://github.com/fedify-dev/fedify/issues/1277
[#1280]: https://github.com/fedify-dev/fedify/pull/1280

### @fedify/express

 -  Fixed federation endpoints returning `404 Not Found` instead of
    `406 Not Acceptable` when the application cannot handle a request with an
    unsupported `Accept` header.  Application responses, including explicit
    404s, are preserved.  The fallback includes `Vary: Accept`.
    [[#1277], [#1280]]

### @fedify/hono

 -  Fixed federation endpoints returning `404 Not Found` instead of
    `406 Not Acceptable` when the application cannot handle a request with an
    unsupported `Accept` header.  Application responses, including explicit
    404s, are preserved.  Matched application routes and downstream wildcard
    middleware retain their 404 responses, even when they delegate to Hono's
    default not-found handler.  The fallback includes `Vary: Accept`.
    [[#1277], [#1280]]

### @fedify/koa

 -  Fixed federation endpoints returning `404 Not Found` instead of
    `406 Not Acceptable` when the application cannot handle a request with an
    unsupported `Accept` header.  Application responses, including explicit
    404s, are preserved.  The fallback includes `Vary: Accept`.
    [[#1277], [#1280]]

### @fedify/nestjs

 -  Fixed federation endpoints returning `404 Not Found` instead of
    `406 Not Acceptable` when the application cannot handle a request with an
    unsupported `Accept` header.  Application responses, including explicit
    404s, are preserved.  The fallback includes `Vary: Accept`.
    [[#1277], [#1280]]

### @fedify/nuxt

 -  Fixed deferred `406 Not Acceptable` responses becoming 404 when no
    application route or Nuxt page could serve a representation.  Renderer
    404s are now converted back to 406 before Nitro's error handler runs,
    so these responses do not reach Nitro's error handler or error hooks.
    Deliberate 404s from matched server routes are preserved.
    [[#1278], [#1279]]

[#1278]: https://github.com/fedify-dev/fedify/issues/1278
[#1279]: https://github.com/fedify-dev/fedify/pull/1279

### @fedify/solidstart

 -  Fixed deferred `406 Not Acceptable` responses becoming 404 when an
    application returned a `Response` with status 404, returned no response,
    or threw a 404 error.  Responses with other statuses are preserved.  The
    406 is restored for buffered 404 responses before headers are sent;
    responses whose headers have already been sent cannot be changed.  Thrown
    errors still reach Nitro's error hooks.
    [[#1278], [#1279]]

### @fedify/vocab-runtime

 -  Fixed `getDocumentLoader()` skipping URL scheme validation when
    `allowPrivateAddress` was enabled.  Unsupported schemes such as `ftp:`,
    `file:`, and `data:` are now rejected with `UrlError` before fetching,
    including redirect and alternate document targets.  HTTP(S) URLs with
    private addresses remain allowed.
    [[#1292], [#1293]]


Version 2.4.2
-------------

Released on October 9, 2026.

### @fedify/fedify

 -  Fixed signature verification throwing an exception when a remote actor
    supplied a malformed JSON-LD context or its context could not be fetched.
    These requesters are now treated as unverifiable.
    [[#1267], [#1270]]

[#1267]: https://github.com/fedify-dev/fedify/issues/1267
[#1270]: https://github.com/fedify-dev/fedify/pull/1270

### @fedify/backfill

 -  Fixed conversation backfill skipping posts in paginated context and replies
    collections.  Backfill now follows the first and subsequent pages while
    respecting traversal limits, and retains posts already found if a page
    cannot be loaded.
    [[#1248], [#1256] by Jiwon Kwon\]
 -  Fixed conversation backfill stopping when the context collection loader
    failed.  Failed context loads are now skipped so later configured strategies
    can still find accessible posts.  Cancellation and interval configuration
    errors continue to propagate.
    [[#1249], [#1258] by Jiwon Kwon\]

[#1248]: https://github.com/fedify-dev/fedify/issues/1248
[#1249]: https://github.com/fedify-dev/fedify/issues/1249
[#1256]: https://github.com/fedify-dev/fedify/pull/1256
[#1258]: https://github.com/fedify-dev/fedify/pull/1258

### @fedify/cfworkers

 -  Fixed npm refusing to install `@fedify/cfworkers` alongside
    `@cloudflare/workers-types` 5.x, which recent versions of Wrangler
    require, unless `--legacy-peer-deps` or an override was used.  The peer
    dependency on `@cloudflare/workers-types` now accepts both 4.x and 5.x,
    so you can drop such workarounds.
    [[#1255], [#1260]]

[#1255]: https://github.com/fedify-dev/fedify/issues/1255
[#1260]: https://github.com/fedify-dev/fedify/pull/1260

### @fedify/express

 -  Fixed asynchronous `contextDataFactory` and `federation.fetch()` failures
    being left as unhandled rejections in the Express integration.  Errors
    that occur before Fedify passes the request to the next middleware now
    reach Express error-handling middleware, so applications can send their
    usual error response.
    [[#1244], [#1261]]

[#1244]: https://github.com/fedify-dev/fedify/issues/1244
[#1261]: https://github.com/fedify-dev/fedify/pull/1261

### @fedify/init

 -  Migrated the initialization template script to SvelteKit version 3, by
    replacing the `$lib` syntax to `#lib`. [[#1222], [#1224] by Jungmin Yoon\]

[#1222]: https://github.com/fedify-dev/fedify/issues/1222
[#1224]: https://github.com/fedify-dev/fedify/issues/1224

### @fedify/postgres

 -  Fixed `PostgresMessageQueue` remaining unusable after a transient
    initialization failure.  Later calls now retry initialization, so the same
    queue instance can recover when the database becomes available again.
    [[#1268], [#1271]]

[#1268]: https://github.com/fedify-dev/fedify/issues/1268
[#1271]: https://github.com/fedify-dev/fedify/pull/1271

### @fedify/sveltekit

 -  Fixed the hook types returned by `fedifyHook()` to support both SvelteKit 2
    and 3, so SvelteKit 3 applications can type-check the integration.
    [[#1222], [#1224]]


Version 2.4.1
-------------

Released on October 5, 2026.

### @fedify/fedify

 -  Fixed cached signing-key fetch failures losing their error types, URLs,
    failure reasons, and cause details, so applications can classify failures
    consistently before and after caching.
    [[#1168], [#1237] by Junghoon Ban\]

[#1168]: https://github.com/fedify-dev/fedify/issues/1168
[#1237]: https://github.com/fedify-dev/fedify/pull/1237

### @fedify/vocab

 -  Fixed language-tagged strings and `Link.hreflang` values with extended
    language subtags being dropped or rejected.  Tags such as `zh-YUE`, which
    Mastodon uses for Cantonese posts, are now accepted and parsed into their
    canonical form (`yue`).  Unmodified objects still re-emit the original
    tag through the cached JSON-LD document, but objects serialized afresh
    use the canonical tag.
    [[#1229], [#1231]]
 -  Fixed shared property arrays in vocabulary objects so dereferencing a
    clone no longer changes its source's properties or serialization.
    Constructors and `clone()` also copy supplied plural-value arrays,
    allowing frozen arrays and preventing changes to the caller's arrays.
    Nested objects and URLs retain their identity.
    [[#1207], [#1208]]

[#1207]: https://github.com/fedify-dev/fedify/issues/1207
[#1208]: https://github.com/fedify-dev/fedify/pull/1208
[#1229]: https://github.com/fedify-dev/fedify/issues/1229
[#1231]: https://github.com/fedify-dev/fedify/pull/1231

### @fedify/vocab-runtime

 -  Added the [FEP-6757] context to the preloaded JSON-LD contexts.  The default
    document loader now resolves <https://w3id.org/fep/6757> locally, so
    transient Codeberg Pages outages no longer prevent otherwise valid inbound
    documents from being parsed or verified.
    [[#1211], [#1216]]
 -  Fixed the `LanguageString` constructor throwing a `RangeError` for
    language tags with extended language subtags, such as `zh-YUE`.  It now
    stores their canonical form (`yue`) as its `locale`.
    [[#1229], [#1231]]
 -  Fixed the preloaded Mastodon context treating `attributionDomains` values
    as IRIs instead of plain domain name strings.  Values now expand as string
    literals and remain arrays when compacted, matching Mastodon's context.
    [[#1233], [#1235]]

[FEP-6757]: https://w3id.org/fep/6757
[#1211]: https://github.com/fedify-dev/fedify/issues/1211
[#1216]: https://github.com/fedify-dev/fedify/pull/1216
[#1233]: https://github.com/fedify-dev/fedify/issues/1233
[#1235]: https://github.com/fedify-dev/fedify/pull/1235

### @fedify/vocab-tools

 -  Fixed generated constructors and `clone()` methods to copy property
    arrays, preventing a clone's remote lookups from changing its source and
    preserving arrays supplied by callers.
    [[#1207], [#1208]]
 -  Fixed generated vocabulary code rejecting language tags with extended
    language subtags, such as `zh-YUE`, in language-tagged strings and
    `fedify:langTag` values.  Code generated by this version requires
    a release of *@fedify/vocab-runtime* that includes this fix.
    [[#1229], [#1231]]


Version 2.4.0
-------------

Released on October 1, 2026.

### @fedify/fedify

 -  Added `onRequestFinished()` to observe every inbox delivery, including
    rejected requests and preparation errors, with signature/proof checks,
    actual verification keys, the final authentication decision, and the
    processing outcome.  The callback is awaited independently of trace
    sampling, and its errors do not change delivery results.  [[#1191], [#1201]]

 -  Added support for [FEP-ef61] portable objects, whose IDs are `ap:` or
    `ap+ef61:` URIs with a DID instead of a host, e.g.,
    `ap://did:key:z6Mk.../actor`.  A Fedify server can now act as a gateway for
    portable actors: it serves their actor documents, objects, collections, and
    hashlink media, accepts deliveries to their inboxes, and sends their
    activities.  It can also consume the portable objects of others.  The new
    [*Portable objects*] chapter of the manual walks through
    running portable actors, and describes the FEP-ef61 profile that Fedify
    supports, including where it deliberately differs from the FEP and what it
    does not implement.  Applications without portable actors are unaffected,
    except that their dispatchers may be called for requests to the gateway
    endpoint, */.well-known/apgateway/*, and that `Context.sendActivity()` may
    reject activities that embed others' portable objects (see below).
    [[#288], [#1151], [#1198]]

     -  Added `verifyPortableObjectProof()`, which enforces the FEP-ef61 proof
        policy: a portable actor, activity, or object needs an [FEP-8b32]
        Object Integrity Proof whose `verificationMethod` is a DID URL of
        the DID in its ID, and a portable actor needs a non-empty `gateways`
        list of HTTP(S) origins.  A document whose ID is a compatible
        identifier, e.g.,
        `https://gw.example/.well-known/apgateway/did:key:z6Mk.../actor`, is
        verified against the DID in it.  Its detailed result distinguishes
        documents outside the policy, unsecured collections, missing or invalid
        proofs, invalid gateways, unsupported verification methods, and DID
        mismatches.  [[#832], [#968], [#1093], [#1105], [#1148], [#1178]]

     -  Added `verifyPortableObject()`, which verifies proofs like
        `verifyPortableObjectProof()`, and also accepts an actor's `inbox`,
        `outbox`, `followers`, `following`, or `liked` collection without
        a proof if a gateway that the actor lists served it, as FEP-ef61
        allows.  The `VerifyPortableObjectOptions`,
        `VerifyPortableObjectResult`, and `VerifyPortableObjectFailureReason`
        types describe it.  [[#836], [#1084], [#1093], [#1105]]

     -  Added the `Context.verifyPortableObject` property, which is
        `verifyPortableObject()` with the context's loaders.  Since it has
        the same name as the option of property accessors, passing a context
        as their options, e.g., `await create.getObject(ctx)`, verifies
        portable objects.  Inboxes use it as the default verifier of received
        activities, as do `Context.lookupObject()`,
        `Context.traverseCollection()`, and the `onOutboxError` callback.
        Added the `verifyPortableObject` option to `VerifyObjectOptions`.
        [[#1107], [#1120]]

     -  `verifyProof()` now resolves Ed25519 `did:key` verification methods,
        e.g., `did:key:z6Mk...#z6Mk...`, locally without fetching them, and
        `verifyObject()` accepts a proof made by a DID as authenticating
        an actor or attribution whose portable ID or compatible identifier
        has that DID.  [[#827], [#829], [#915], [#926], [#1093], [#1105]]

     -  Added the `Context.getPortableActorUri()`,
        `Context.getPortableObjectUri()`, `Context.getPortableInboxUri()`,
        `Context.getPortableOutboxUri()`, `Context.getPortableFollowingUri()`,
        `Context.getPortableFollowersUri()`, `Context.getPortableLikedUri()`,
        `Context.getPortableFeaturedUri()`,
        `Context.getPortableFeaturedTagsUri()`, and
        `Context.getPortableCollectionUri()` methods, which build portable IDs
        from the paths of the corresponding dispatchers and a DID.  Custom
        implementations of the `Context` interface need to implement them.
        [[#835], [#839], [#841], [#1076], [#1092], [#1111], [#1114], [#1142]]
        They throw a `TypeError` for a `did:key` DID that is not encoded in
        base58-btc, as FEP-ef61 requires, or for an identifier that has
        a `.` or `..` path segment.  [[#841], [#1114], [#1154], [#1186]]

     -  Added the `portable` option to `Context.parseUri()` and
        the `ParseUriOptions` interface.  With `{ portable: true }`,
        the method also recognizes portable IDs and their compatible
        identifiers, and the result has the DID in its new `authority`
        property.  [[#1143], [#1145]]

     -  Object dispatchers and the actor dispatcher now serve portable objects
        and actors through the gateway endpoint, e.g.,
        `GET /.well-known/apgateway/did:key:z6Mk.../notes/123`, with the path
        after the DID.  An object is served only if its ID canonically equals
        the requested portable ID and it has a proof made with a key of
        the DID.  A non-public object is served only if the dispatcher has
        an authorization predicate, as FEP-ef61 forbids gateways to serve it
        to anyone but its audience.  Signed tombstones are served with
        `410 Gone`.  Added the `RequestContext.portableRequest` property,
        which tells the dispatcher the requested DID and ID.
        [[#835], [#841], [#1076], [#1113], [#1114], [#1124], [#1153], [#1183]]

     -  Added the `RequestContext.isSignedByAudience()` method and
        the `IsSignedByAudienceOptions` interface, which check whether
        a request is signed by an actor in the audience of an object, e.g.,
        in the authorization predicate of an object dispatcher.  Custom
        implementations of the `RequestContext` interface need to implement
        the method.  [[#1153], [#1183]]

     -  Collection dispatchers now serve the collections of portable actors
        through the gateway endpoint, e.g.,
        `GET /.well-known/apgateway/did:key:z6Mk.../users/alice/outbox`, if
        the actor is a portable actor under the requested DID whose
        corresponding property refers to the collection.  A collection that
        is not paginated always has `totalItems`, so that consumers can tell
        an empty one from other objects.  Added
        the `CustomCollectionCallbackSetters.mapPortableOwner()` method and
        the `PortableCollectionOwnerMapper` type, which tie a custom
        collection to its portable owner.  [[#1111], [#1142]]

     -  Added `Federatable.setHashlinkMediaDispatcher()` and
        the `HashlinkMediaRequest` interface, which serve resources that
        portable objects refer to with SHA-256 hashlinks, e.g.,
        `GET /.well-known/apgateway/hl:zQm...`.  Fedify does not verify the
        dispatcher's response against the digest.  Added `hashlink_media` to
        the values of the `fedify.endpoint` metric attribute.
        [[#838], [#1080]]

     -  Inbox listeners now accept deliveries to portable inboxes through
        the gateway endpoint, e.g.,
        `POST /.well-known/apgateway/did:key:z6Mk.../users/alice/inbox`, if
        the actor dispatcher returns a portable actor whose `inbox` is
        the requested inbox and whose `gateways` include this server.
        [[#839], [#1092]]

     -  Fedify now forwards an activity delivered to a portable inbox to
        the actor's other gateways at most once, as FEP-ef61 recommends, if
        the activity is authenticated by its own proof or Linked Data
        Signature and the `KvStore` supports `cas()`.  Forwarded requests are
        signed with this server's RSA gateway key for the actor if the key
        pairs dispatcher returns one, and are sent unsigned otherwise.  An
        activity is not forwarded back to the gateway that forwarded it if
        Fedify can identify that gateway by its gateway key signature on the
        delivery.  Added the `FederationOptions.portableInboxForwarding` and
        `FederationKvPrefixes.portableInboxForwarding` options.
        [[#839], [#1092], [#1100], [#1101], [#1104], [#1110]]

     -  `Context.sendActivity()` and `InboxContext.forwardActivity()` now
        deliver to portable inboxes through the recipient's gateways, or else
        the `@gateway` location hints of the inbox, trying at most five of
        them until one accepts the activity.  Previously, such a delivery
        failed with `UrlError: Unsupported protocol: ap+ef61:`.  Queue
        workers of older Fedify versions deliver such queued activities only
        through the first gateway, so upgrade them before the servers that
        enqueue deliveries.  [[#1147], [#1180]]

     -  Added the `ActorCallbackSetters.mapPortableActorId()` method and
        the `PortableActorIdMapper` type.  For an actor that the callback
        maps to a portable ID, `Context.getActorKeyPairs()` identifies its key
        pairs by the actor's compatible identifier on this server, e.g.,
        `https://example.com/.well-known/apgateway/did:key:z6Mk.../users/alice#main-key`,
        so that they serve as this server's *gateway keys* for the actor, which
        sign HTTP requests made on behalf of the actor, but never make Object
        Integrity Proofs or Linked Data Signatures.  [[#840], [#1099]]

     -  HTTP Signature verification now accepts a gateway key of a portable
        actor if the actor document at the key ID has a valid proof by
        the actor's DID, embeds the key in its `assertionMethod`, or else in
        its `publicKey`, and lists the gateway in its `gateways`.  Such a key
        is owned by the portable actor, so
        `RequestContext.getSignedKeyOwner()`, `getKeyOwner()`, and
        `doesActorOwnKey()` return or match the actor.  Keys at compatible
        identifiers are cached apart for each purpose, for an hour at most.
        [[#840], [#1095], [#1099], [#1105], [#1119], [#1123], [#1164]]
        A key at an `ap:` key ID is accepted likewise if an actor document
        fetched through the key ID's location hints vouches for it.
        [[#1096], [#1132], [#1134], [#1165]]

     -  Inboxes accept an activity of a portable actor, or an activity with
        a portable ID, only if it has a valid proof made by the DID of that
        ID; an HTTP Signature or a Linked Data Signature does not
        authenticate it, and such an activity is rejected with
        `401 Unauthorized`.  [[#840], [#1099]]

     -  Inboxes independently verify each portable actor, activity, and
        object embedded in a compound document, e.g., the `Note` in
        a `Create`, against its own proof before dispatch, following Fedify's
        interim *map-local* profile, since neither FEP-8b32 nor Verifiable
        Credential Data Integrity defines the boundaries of embedded proofs
        yet.  A valid outer proof does not authenticate an unsigned or invalid
        embedded portable object.  Documents with proof sets, or that exceed
        the traversal limits, are rejected.  A key embedded in a verified
        portable actor needs no proof of its own if the key's ID is the actor's
        ID plus a fragment.  This profile may change in Fedify 3.0.
        [[#938], [#1041], [#1094], [#1102], [#1133], [#1138]]

     -  `Context.sendActivity()` gives an activity that contains portable
        objects at most one proof: an activity that already has one is sent
        as is, and a portable activity is signed only by the key whose ID is
        a DID URL for its DID.  An activity of a portable actor has to have
        a portable ID or a compatible identifier of the actor's DID, and never
        gets a Linked Data Signature.  Otherwise, `sendActivity()` rejects with
        a `TypeError` before anything is delivered or queued.  So does a
        non-portable activity that embeds portable objects, including ones with
        compatible identifiers, when several Ed25519 keys are available, and an
        activity with portable objects in which any map carries a proof set, or
        an embedded map carries a proof but not its own `@context`, e.g.,
        a received signed `Follow` embedded in an `Accept`, which Fedify
        inboxes would reject; refer to such an object by its ID instead.
        Sign portable activities with `signObject()` beforehand, or pass the
        DID's key as an explicit sender key.
        [[#840], [#1041], [#1045], [#1073], [#1099]]

     -  Your portable actors and objects may have compatible identifiers as
        their IDs, e.g.,
        `https://example.com/.well-known/apgateway/did:key:z6Mk.../actor`,
        for interoperability with software that cannot handle portable IDs.
        Fedify treats them as portable wherever it serves or sends them, and
        warns if such an ID is malformed or is not on the owner's first
        gateway, as FEP-ef61 requires.  Build them with `toCompatibleEf61Id()`
        before signing the documents.  [[#1106], [#1109], [#1155], [#1188]]

     -  The WebFinger endpoint now serves portable actors: the domain of
        the actor's address comes from the first gateway in its `gateways`,
        and its `self` link is its compatible identifier on that gateway.
        WebFinger resources can be portable IDs, which are passed to
        `mapAlias()`.  `Context.lookupObject()` resolves the handles of
        portable actors on other servers.  [[#837], [#1082], [#1106], [#1109]]

     -  Fedify logs a warning if an actor dispatcher returns a portable actor
        whose `gateways` are invalid, or whose collections are not the
        portable IDs or compatible identifiers that the corresponding
        `Context.getPortable*Uri()` methods build, instead of warning that
        a portable actor's ID or collections do not match the URIs that
        `Context.getActorUri()` and the like build.
        [[#837], [#1082], [#1111], [#1142], [#1148], [#1178]]

     -  `Context.routeActivity()` routes a portable activity that has no
        valid proof only if all of its actors have the same DID as
        the activity, comparing [FEP-fe34] origins, where the origin of
        a portable ID or a compatible identifier is its DID.  [[#1146], [#1171]]

     -  Outbox listeners compare the `actor` of a posted activity with
        a portable outbox owner by their canonical portable IDs, so that
        the actor can be referred to with `@gateway` location hints, another
        URI scheme, or as a compatible identifier on another gateway.
        [[#1159], [#1189]]

 -  Changed Fedify to treat documents whose IDs are [FEP-ef61] compatible
    identifiers, such as
    `https://gw.example/.well-known/apgateway/did:key:z6Mk.../actor`, as
    the portable objects they stand for, as FEP-ef61 requires, instead of
    trusting them by the web origin that served them.  Previously, any server
    could act as
    `https://evil.example/.well-known/apgateway/did:key:z6MkAlice/actor`
    without a proof by Alice's DID.  Some implementations, e.g., tootik,
    identify their portable actors this way.  [[#288], [#1093], [#1105]]

     -  Inboxes now reject an activity of an actor whose ID is a compatible
        identifier with `401 Unauthorized` unless it has a valid Object
        Integrity Proof made by the actor's DID.  Activities of actors that
        publish compatible identifiers without signing them, or whose DIDs
        use key types Fedify does not support, are no longer accepted.

     -  `verifyObject()` never authenticates an attribution or actor whose ID
        is a compatible identifier by a key at an ordinary URL.

     -  HTTP Signature verification rejects a key at a compatible identifier
        unless the actor document has a valid proof by the actor's DID and
        vouches for the key.  A key at an ordinary URL that claims a portable
        actor as its owner or controller is no longer that actor's key, and
        `getKeyOwner()` and `doesActorOwnKey()` no longer resolve portable
        actors by web origin.

 -  Changed property accessors to verify the [FEP-ef61] portable objects that
    they dereference when a `Context` is passed as their options, e.g.,
    `await create.getObject(ctx)`, since the new `Context.verifyPortableObject`
    property has the same name as their `verifyPortableObject` option.  This
    also applies to objects with ordinary HTTP(S) IDs: their references to
    compatible identifiers are now verified as portable objects instead of
    being trusted because of their origin.  In inbox listeners, accessors do
    so even without options.  [[#288], [#1107], [#1120]]

 -  Fixed `signObject()` so that a signed object keeps verifying after it is
    assigned to a typed parent and the parent is serialized.  `signObject()`
    now captures the secured JSON document its proof covers, and nested
    serialization embeds that document verbatim instead of rebuilding the
    child under the parent's JSON-LD context.  Producing a compound document,
    such as a signed `Note` in a signed [FEP-ef61] portable `Create`, with
    `signObject()` no longer requires assembling the JSON by hand.
    [[#288], [#1041], [#1044], [#1051]]

     -  The captured document is a snapshot: `clone()` does not carry it, and
        mutating a signed object in place does not change it.  Sign a clone
        again when it has to be embedded as a secured child.
     -  Serialization falls back to the previous behavior for objects parsed
        with `fromJsonLd()`, objects that already carried a proof, and
        `toJsonLd()` calls whose `context` option could hide the internal
        placeholder.
     -  Outgoing JSON-LD compatibility normalization now leaves a nested
        self-contained secured document untouched while signing and sending,
        so it cannot rewrite bytes that the child's own proof covers.
        Inbound verification is unaffected.
     -  Fanout delivery now reuses the document the activity was already
        serialized into instead of reparsing and reserializing it, which
        previously invalidated an embedded signed child and the outer proof
        that covered it.

 -  Allowed object dispatchers to return `Tombstone` for deleted objects, as
    actor dispatchers already can.  Fedify now serves such object URIs with
    `410 Gone` and the serialized tombstone body, as ActivityPub recommends,
    after applying the authorization predicate as for other objects, so that
    applications no longer need a separate route in front of Fedify for
    deleted posts.  Fedify logs a warning if the tombstone's `id` does not
    match `Context.getObjectUri()`.  [[#1112], [#1117]]

     -  Changed the return type of `ObjectDispatcher` from
        `TObject | null` to `TObject | Tombstone | null`.
     -  Added a `RequestContext.getObject()` overload that takes
        a `GetObjectOptions` object.  By default, `getObject()` still returns
        `null` for a tombstone unless the tombstone is an instance of
        the requested class, e.g., `Object` or `Tombstone`.  Pass
        `{ tombstone: "passthrough" }` to receive tombstones.
     -  Added the `GetObjectOptions` interface.
     -  Changed object dispatchers registered for `Tombstone` or `Object`
        that return tombstones to be served with `410 Gone` instead of
        `200 OK`.

 -  Changed HTTP Signature verification to verify at most the first three
    RFC 9421 signatures of a request, in the order of its `Signature-Input`
    header, and to ignore the rest.  Each signature may make Fedify fetch the
    key that it names from a URL of the sender's choosing, so a single
    unauthenticated request with many signatures could make Fedify fetch any
    number of URLs.  A signature counts even if it fails before its key is
    fetched, and a key is now looked up only once for all the signatures of
    a request that name it.  A request whose only valid signature comes after
    the first three is no longer accepted; senders usually put a single
    signature on a request.  [[#1130], [#1166]]

     -  Added the `FederationOptions.maxHttpSignatures` option to change the
        limit for the inbox and `RequestContext.getSignedKey()`, and the
        `maxSignatures` option of `verifyRequest()` and
        `verifyRequestDetailed()` for verifying requests directly.  Both
        have to be positive integers or `Infinity`, which turns the limit
        off; other values throw a `RangeError`.

     -  When a cached key does not verify a signature, Fedify now fetches it
        again for that signature only, instead of verifying every signature
        of the request once more without the key cache.

 -  Changed cached actor public keys and remembered per-origin HTTP Message
    Signatures specs to expire, so a `KvStore` that never sees an explicit
    clear no longer accumulates entries for actors and origins that have
    stopped federating.  Keys expire after 30 days and specs after 90 days
    by default, and both windows are configurable through the new
    `FederationOptions.publicKeyTtl` and
    `FederationOptions.httpMessageSignaturesSpecTtl` options.
    [[#1017], [#1027] by Heewon Chae\]

     -  Shortening a window trades storage for remote requests: an expired
        key has to be refetched before the next signature verification, and
        an expired spec has to be relearned by double-knocking on the next
        delivery.  Refetching fails while the peer is unavailable, so a very
        short window makes verification depend on the peer being reachable.
     -  Entries written by earlier versions of Fedify have no expiry and are
        left as they are; they gain one the next time they are written.  See
        the new *Clearing legacy cache entries* section of the
        [key–value store guide] to clear them proactively instead of waiting.

 -  Changed the built-in document loader, context loader, and authenticated
    document loader to time out each call after 10 seconds by default.
    Previously, a remote server that responded slowly or never could hold
    a request for as long as the runtime and the network allowed, e.g.,
    an incoming activity whose signature key Fedify fetched, and the sender
    picks such key URLs.  The time limit covers the whole call, including
    every redirect and alternate document it follows, double-knocking
    retries, and reading the response body.  A call that times out throws
    a `FetchError` without a response, whose `cause` is a `DOMException`
    named `"TimeoutError"`, so a key fetch that times out is reported as
    a `keyFetchError` by `verifyRequestDetailed()` and is cached like other
    failures to fetch a key.  Custom document loaders are not affected.
    [[#1131], [#1169]]

     -  Added `FederationOptions.documentLoaderTimeout` option to change
        the time limit, or to turn it off with `null`.

     -  Added the `timeout` option to `getAuthenticatedDocumentLoader()`.

 -  Changed the built-in document loaders to read the body of an error
    response before they throw a `FetchError`, at most 1 MiB, so that
    the time limit also bounds reading it.  `FetchError.response` keeps
    the body byte for byte, or only the status and headers if the body is
    larger than that.  [[#1131], [#1169]]

 -  Fixed outbound delivery circuit breaker transitions when a key–value
    store compares encoded values.  Existing half-open states can now recover
    after switching to a CAS-capable store.  [[#1163], [#1167]]

 -  Fixed `verifyProof()` so Ed25519 JCS proofs authenticate every received
    proof option except `proofValue`, including `expires`, `domain`,
    `challenge`, `nonce`, and extension options.  It now rejects expired or
    malformed proof options, and callers can provide expected `domain` and
    `challenge` values through `VerifyProofOptions` to prevent cross-domain or
    replay use.  [[#968]]

 -  Added support for the [ActivityPub Media Upload extension] so that servers
    can accept client-to-server media uploads:
    [[#754], [#927]]

     -  `Federation` and `FederationBuilder` gained a `setMediaUploader()`
        method (through the new `MediaUploaderSetters` interface) that registers
        a `multipart/form-data` upload endpoint.  Its callback finalizes the
        uploaded `file` alongside the posted `object` shell and returns either
        the created object (`201 Created`) or the `URL` at which it will become
        available once processing finishes (`202 Accepted`).
     -  `Context` gained a `getMediaUploaderUri()` method for building the
        endpoint URI, which actor dispatchers advertise under the new
        `Endpoints.uploadMedia` property.
     -  A new metric endpoint category, `media_upload`, classifies these
        requests in the `fedify.endpoint` attribute.
     -  Fedify logs a runtime warning when a callback's returned URI does not
        point at a registered object dispatcher route, when a registered
        media uploader is not advertised under `endpoints.uploadMedia`, or
        when a media uploader is registered without an `authorize()` hook (so
        the endpoint would accept uploads from anyone).

 -  Added a custom background task API that generalizes Fedify's
    enqueue-and-process-later pattern to arbitrary application-defined jobs:

     -  `Federation` and `FederationBuilder` gained a `defineTask()` method
        through the new `TaskRegistry` interface, which `Federatable` now
        extends.
     -  `Context` gained `enqueueTask()` and `enqueueTaskMany()` methods,
        with `delay` and `orderingKey` options
        (new `TaskEnqueueOptions` interface).
     -  Every task requires a [Standard Schema]
        (`schema` option) from which the payload type is inferred; payloads
        are validated at enqueue time (fail fast) and again at dequeue time
        (protection against schema drift across deployments).
     -  Payloads are serialized by Fedify with devalue, so `Date`, `Map`,
        `Set`, `URL`, `bigint`, circular references, and Activity Vocabulary
        objects round-trip faithfully across every message queue backend.
     -  Failed handlers are retried with exponential backoff by default;
        tasks support per-task `retryPolicy` and `onError` options, the new
        `FederationOptions.taskRetryPolicy` sets the federation-wide default,
        and queues with `nativeRetrial` delegate retries to the backend.
     -  Tasks can be isolated from activity delivery through the new
        `FederationQueueOptions.task` slot or a per-task `queue` option;
        without them, tasks fall back to the outbox queue unless the new
        `FederationOptions.taskQueueResolution` option is set to `"strict"`.
        `Federation.startQueue()` now accepts `queue: "task"` to run
        a task-only worker.
     -  Tasks can request at-most-once enqueue with a `deduplicationKey`
        (new `TaskEnqueueOptions.deduplicationKey`).  A queue declaring the new
        `MessageQueue.nativeDeduplication` capability owns the check and
        receives the key through the new
        `MessageQueueEnqueueOptions.deduplicationKey`; otherwise Fedify
        performs a best-effort key–value guard through the optional
        `KvStore.cas` primitive, under a new `taskDeduplication` key prefix.
        The marker TTL and the no-`cas` fallback are tunable with the new
        `FederationOptions.taskDeduplicationTtl` and
        `FederationOptions.taskDeduplicationFallback` options.
        [[#206], [#797], [#798], [#799], [#803], [#806], [#812], [#923] by ChanHaeng Lee\]

 -  Added `MessageQueue.atomicEnqueueMany` for queues that implement
    `enqueueMany()` with separate sends.  Fedify still uses their batch path
    normally, but rejects a multi-message batch governed by one
    `deduplicationKey` before a partial send can undermine deduplication.
    [[#930], [#934]]

 -  Fixed CommonJS distribution files that use Temporal so they no longer
    require `@js-temporal/polyfill` at runtime.  The CommonJS build now
    bundles `temporal-polyfill`, while type declarations rely on the standard
    `esnext.temporal` lib reference.
    [[#823], [#925]]

[FEP-ef61]: https://w3id.org/fep/ef61
[*Portable objects*]: https://fedify.dev/manual/portable
[FEP-8b32]: https://w3id.org/fep/8b32
[FEP-fe34]: https://w3id.org/fep/fe34
[key–value store guide]: https://fedify.dev/manual/kv
[ActivityPub Media Upload extension]: https://www.w3.org/wiki/SocialCG/ActivityPub/MediaUpload
[Standard Schema]: https://standardschema.dev/
[#206]: https://github.com/fedify-dev/fedify/issues/206
[#288]: https://github.com/fedify-dev/fedify/issues/288
[#754]: https://github.com/fedify-dev/fedify/issues/754
[#797]: https://github.com/fedify-dev/fedify/issues/797
[#798]: https://github.com/fedify-dev/fedify/issues/798
[#799]: https://github.com/fedify-dev/fedify/issues/799
[#803]: https://github.com/fedify-dev/fedify/pull/803
[#806]: https://github.com/fedify-dev/fedify/pull/806
[#812]: https://github.com/fedify-dev/fedify/pull/812
[#823]: https://github.com/fedify-dev/fedify/issues/823
[#827]: https://github.com/fedify-dev/fedify/issues/827
[#829]: https://github.com/fedify-dev/fedify/issues/829
[#832]: https://github.com/fedify-dev/fedify/issues/832
[#835]: https://github.com/fedify-dev/fedify/issues/835
[#836]: https://github.com/fedify-dev/fedify/issues/836
[#837]: https://github.com/fedify-dev/fedify/issues/837
[#838]: https://github.com/fedify-dev/fedify/issues/838
[#839]: https://github.com/fedify-dev/fedify/issues/839
[#840]: https://github.com/fedify-dev/fedify/issues/840
[#841]: https://github.com/fedify-dev/fedify/issues/841
[#915]: https://github.com/fedify-dev/fedify/pull/915
[#923]: https://github.com/fedify-dev/fedify/pull/923
[#925]: https://github.com/fedify-dev/fedify/pull/925
[#926]: https://github.com/fedify-dev/fedify/pull/926
[#927]: https://github.com/fedify-dev/fedify/pull/927
[#930]: https://github.com/fedify-dev/fedify/issues/930
[#934]: https://github.com/fedify-dev/fedify/pull/934
[#938]: https://github.com/fedify-dev/fedify/issues/938
[#968]: https://github.com/fedify-dev/fedify/pull/968
[#1017]: https://github.com/fedify-dev/fedify/issues/1017
[#1027]: https://github.com/fedify-dev/fedify/pull/1027
[#1041]: https://github.com/fedify-dev/fedify/pull/1041
[#1044]: https://github.com/fedify-dev/fedify/issues/1044
[#1045]: https://github.com/fedify-dev/fedify/issues/1045
[#1051]: https://github.com/fedify-dev/fedify/pull/1051
[#1073]: https://github.com/fedify-dev/fedify/pull/1073
[#1076]: https://github.com/fedify-dev/fedify/pull/1076
[#1080]: https://github.com/fedify-dev/fedify/pull/1080
[#1082]: https://github.com/fedify-dev/fedify/pull/1082
[#1084]: https://github.com/fedify-dev/fedify/pull/1084
[#1092]: https://github.com/fedify-dev/fedify/pull/1092
[#1093]: https://github.com/fedify-dev/fedify/issues/1093
[#1094]: https://github.com/fedify-dev/fedify/issues/1094
[#1095]: https://github.com/fedify-dev/fedify/issues/1095
[#1096]: https://github.com/fedify-dev/fedify/issues/1096
[#1099]: https://github.com/fedify-dev/fedify/pull/1099
[#1100]: https://github.com/fedify-dev/fedify/issues/1100
[#1101]: https://github.com/fedify-dev/fedify/issues/1101
[#1102]: https://github.com/fedify-dev/fedify/pull/1102
[#1104]: https://github.com/fedify-dev/fedify/pull/1104
[#1105]: https://github.com/fedify-dev/fedify/pull/1105
[#1106]: https://github.com/fedify-dev/fedify/issues/1106
[#1107]: https://github.com/fedify-dev/fedify/issues/1107
[#1109]: https://github.com/fedify-dev/fedify/pull/1109
[#1110]: https://github.com/fedify-dev/fedify/pull/1110
[#1111]: https://github.com/fedify-dev/fedify/issues/1111
[#1112]: https://github.com/fedify-dev/fedify/issues/1112
[#1113]: https://github.com/fedify-dev/fedify/issues/1113
[#1114]: https://github.com/fedify-dev/fedify/pull/1114
[#1117]: https://github.com/fedify-dev/fedify/pull/1117
[#1119]: https://github.com/fedify-dev/fedify/pull/1119
[#1120]: https://github.com/fedify-dev/fedify/pull/1120
[#1123]: https://github.com/fedify-dev/fedify/issues/1123
[#1124]: https://github.com/fedify-dev/fedify/pull/1124
[#1130]: https://github.com/fedify-dev/fedify/issues/1130
[#1131]: https://github.com/fedify-dev/fedify/issues/1131
[#1132]: https://github.com/fedify-dev/fedify/issues/1132
[#1133]: https://github.com/fedify-dev/fedify/issues/1133
[#1134]: https://github.com/fedify-dev/fedify/pull/1134
[#1138]: https://github.com/fedify-dev/fedify/pull/1138
[#1142]: https://github.com/fedify-dev/fedify/pull/1142
[#1143]: https://github.com/fedify-dev/fedify/issues/1143
[#1145]: https://github.com/fedify-dev/fedify/pull/1145
[#1146]: https://github.com/fedify-dev/fedify/issues/1146
[#1147]: https://github.com/fedify-dev/fedify/issues/1147
[#1148]: https://github.com/fedify-dev/fedify/issues/1148
[#1151]: https://github.com/fedify-dev/fedify/issues/1151
[#1153]: https://github.com/fedify-dev/fedify/issues/1153
[#1154]: https://github.com/fedify-dev/fedify/issues/1154
[#1155]: https://github.com/fedify-dev/fedify/issues/1155
[#1159]: https://github.com/fedify-dev/fedify/issues/1159
[#1163]: https://github.com/fedify-dev/fedify/issues/1163
[#1164]: https://github.com/fedify-dev/fedify/pull/1164
[#1165]: https://github.com/fedify-dev/fedify/pull/1165
[#1166]: https://github.com/fedify-dev/fedify/pull/1166
[#1167]: https://github.com/fedify-dev/fedify/pull/1167
[#1169]: https://github.com/fedify-dev/fedify/pull/1169
[#1171]: https://github.com/fedify-dev/fedify/pull/1171
[#1178]: https://github.com/fedify-dev/fedify/pull/1178
[#1180]: https://github.com/fedify-dev/fedify/pull/1180
[#1183]: https://github.com/fedify-dev/fedify/pull/1183
[#1186]: https://github.com/fedify-dev/fedify/pull/1186
[#1188]: https://github.com/fedify-dev/fedify/pull/1188
[#1189]: https://github.com/fedify-dev/fedify/pull/1189
[#1191]: https://github.com/fedify-dev/fedify/issues/1191
[#1198]: https://github.com/fedify-dev/fedify/pull/1198
[#1201]: https://github.com/fedify-dev/fedify/pull/1201

### @fedify/adonisjs

 -  Added the new *@fedify/adonisjs* package, an integration for the AdonisJS
    framework.  It provides a server middleware that mounts a `Federation`
    inside an AdonisJS application, a service provider that owns the
    federation's lifecycle, a `node ace configure` hook that scaffolds
    *config/fedify.ts* and the federation preload files, and a `ctx.federation`
    request context.  The package targets Node.js and is published to npm only.
    [[#139], [#1006] by Samuel Brinkmann\]

[#139]: https://github.com/fedify-dev/fedify/issues/139
[#1006]: https://github.com/fedify-dev/fedify/pull/1006

### @fedify/astro

 -  Added and continuously tested support for Astro 6 and 7 while retaining
    Astro 5 compatibility.  The Astro example and `fedify init` templates now
    use Astro 7 with current Node.js and Deno adapters; Bun uses the tested
    `@astrojs/node` standalone output instead of the Astro-5-only
    `@nurodev/astro-bun` adapter.
    [[#931], [#936]]

[#931]: https://github.com/fedify-dev/fedify/issues/931
[#936]: https://github.com/fedify-dev/fedify/pull/936

### @fedify/cli

 -  Added \[SvelteKit\] option to `fedify init` command. This option allows
    users to initialize a new Fedify project with SvelteKit integration.
    [[#892], [#971] by Jang Hanarae\]

 -  Added `fedify.com.es` as a tunneling service.  The CLI pins the service's
    SSH host key and rejects a mismatched server before exposing a local port.
    [[#940]]

 -  Removed `localhost.run` as a tunneling service.  The service is no longer
    available, and the CLI now rejects attempts to use it.
    [[#940]]

 -  Switched the CLI's Temporal runtime dependency from
    `@js-temporal/polyfill` to `temporal-polyfill`.
    [[#823], [#925]]

 -  Added support for [FEP-ef61] portable objects to the `fedify` command.
    [[#288], [#1156], [#1199]]

     -  `fedify lookup` now looks up portable objects by their `ap:` and
        `ap+ef61:` IDs, compatible identifiers, and the WebFinger handles of
        portable actors, and verifies their Object Integrity Proofs.
        Previously, it failed to look up portable IDs, and refused portable
        objects found through compatible identifiers as cross-origin objects.
        The same applies to the collections that `-t`/`--traverse` traverses
        and the objects that `--recurse` follows.  When no gateway returns
        an acceptable object, the command tells why, e.g., that the object's
        proof is invalid.

     -  Added the `--gateway` option to `fedify lookup`, `fedify inbox`, and
        `fedify webfinger`, which specifies the gateways to look up portable
        objects from, e.g., for portable IDs without `@gateway` location
        hints.

     -  `fedify inbox -f`/`--follow` now follows portable actors, and
        the `-a`/`--accept-follow` option of `fedify inbox` and
        the `-a`/`--accept-follow` and `-r`/`--reject-follow` options of
        `fedify relay` accept portable IDs and compatible identifiers, which
        match the actor regardless of `@gateway` location hints and
        the gateway of a compatible identifier.

     -  `fedify webfinger` now accepts portable actor IDs.  As such an ID
        does not tell which server to ask, the command looks up the actor
        and then its WebFinger address, which consists of its
        `preferredUsername` and the host of its first gateway, and reports
        whether the response links back to the actor.

 -  Fixed `fedify lookup --recurse` reporting a timeout or another network
    failure of the first object or of a linked object as a possibly private
    object, suggesting the `-a`/`--authorized-fetch` option.  It now reports
    the actual cause, e.g., “Request timed out after 10 seconds,” like the
    other modes of `fedify lookup` do.  [[#1156], [#1199]]

 -  Fixed the `-p`/`--allow-private-address` option of `fedify webfinger`
    being ignored.  [[#1156], [#1199]]

 -  Changed `fedify lookup` to time out each request after 10 seconds when
    the `-T`/`--timeout` option is not given, since the document loaders it
    uses now have a default timeout.  Previously, there was no timeout by
    default.  The `-T`/`--timeout` option now also limits how long
    a request waits for a DNS lookup, though it cannot stop the lookup
    itself.  [[#1131], [#1169]]

 -  Updated Optique to 1.3.2.  This fixes several command-line parsing
    issues, so options with attached values such as `--timeout=30` are
    handled consistently, typo suggestions for mistyped options are more
    accurate, and errors for known options are no longer hidden by
    positional arguments before `--`.  [[#1197]]

[#892]: https://github.com/fedify-dev/fedify/issues/892
[#940]: https://github.com/fedify-dev/fedify/pull/940
[#971]: https://github.com/fedify-dev/fedify/pull/971
[#1156]: https://github.com/fedify-dev/fedify/issues/1156
[#1197]: https://github.com/fedify-dev/fedify/pull/1197
[#1199]: https://github.com/fedify-dev/fedify/pull/1199

### @fedify/debugger

 -  Fixed the CommonJS debugger build so it no longer requires
    `@js-temporal/polyfill` at runtime.  The build now bundles
    `temporal-polyfill`, while type declarations rely on the standard
    `esnext.temporal` lib reference.
    [[#823], [#925]]

### @fedify/init

 -  Added a `test` task to projects scaffolded by `fedify init`.  It starts
    the app, waits for it to become ready, and checks that it resolves a local
    actor, giving projects a standard smoke test to run right after scaffolding
    and whenever the app changes afterwards.  [[#898], [#990] by Jang Hanarae\]
 -  Added runtime version verification to `fedify init`. It checks that the
    selected Deno, Bun, or Node.js meets Fedify's minimum version, or a higher
    version required by a framework (such as Astro's Node.js 22.12), before
    generating a project. A missing, malformed, or unsupported runtime now
    produces a clear error in non-interactive mode and disables the affected
    package managers in interactive mode.  [[#964], [#981] by Lee Jeongmin\]
 -  Fixed `fedify init`'s hydration test validation to run `format` before
    `format:check`, which previously caused the entire test suite to fail when
    the package manager is `npm` or `pnpm`:
    [[#950]]
    [[#952] by Jang Hanarae\]
 -  Supported \[SvelteKit\] as a web framework option in
    `fedify init`.  [[#892], [#971] by Jang Hanarae\]

[#898]: https://github.com/fedify-dev/fedify/issues/898
[#950]: https://github.com/fedify-dev/fedify/issues/950
[#952]: https://github.com/fedify-dev/fedify/pull/952
[#964]: https://github.com/fedify-dev/fedify/issues/964
[#981]: https://github.com/fedify-dev/fedify/pull/981
[#990]: https://github.com/fedify-dev/fedify/pull/990

### @fedify/interaction-controls

 -  Added the new `@fedify/interaction-controls` package for implementing
    [GoToSocial interaction controls], [FEP-044f], and [FEP-7aa9].  It provides
    immutable TypeScript APIs for creating and verifying interaction requests
    and authorizations, evaluating `InteractionPolicy`, recognizing bare
    interactions, and formatting stable storage keys for like, reply, announce,
    quote, and feature interactions.
    [[#811], [#929]]

[GoToSocial interaction controls]: https://docs.gotosocial.org/en/v0.21.1/federation/interaction_controls/
[FEP-044f]: https://w3id.org/fep/044f
[FEP-7aa9]: https://w3id.org/fep/7aa9
[#811]: https://github.com/fedify-dev/fedify/issues/811
[#929]: https://github.com/fedify-dev/fedify/pull/929

### @fedify/lint

 -  Added four lint rules for the media upload endpoint introduced in
    `@fedify/fedify`:
    [[#754], [#927]]

     -  `media-uploader-object-uri-required` warns when a `setMediaUploader()`
        callback does not derive its return value from `ctx.getObjectUri()`.
     -  `media-uploader-authorization-required` warns when `setMediaUploader()`
        is registered without an `.authorize()` hook.
     -  `actor-upload-media-property-required` warns when a media uploader is
        registered but the actor dispatcher does not advertise
        `endpoints.uploadMedia`.
     -  `actor-upload-media-property-mismatch` warns when
        `endpoints.uploadMedia` is not built with
        `ctx.getMediaUploaderUri(identifier)`.

 -  Added the `actor-preferred-username-required` lint rule, which warns
    when an actor dispatcher's return value does not include a
    `preferredUsername` property. [[#895], [#1022] by Jae-Hyuk-Jang\]

 -  Added the `outbox-listener-delivery-not-awaited` rule to `@fedify/lint`.
    It reports an outbox listener that calls `ctx.sendActivity()` or
    `ctx.forwardActivity()` and drops the returned promise, so that the
    activity may never leave on a runtime such as Cloudflare Workers, which
    discards pending work once the response is returned. A call counts as
    handled when its promise is awaited, returned, passed to `Promise.all()`
    or `Promise.allSettled()`, or handed to `waitUntil()`, and `void`,
    `Promise.race()` and `Promise.any()` are accepted as deliberate choices to
    stop waiting.
    The ESLint `recommended` configuration enables the rule as a warning and
    `strict` as an error, and Oxlint users enable it by name. It is not
    available in Deno Lint, which turns on every rule of a plugin at once.
    [[#1057], [#1067] by Jae-Hyuk-Jang\]

 -  Changed `outbox-listener-delivery-required` (`@fedify/lint`) to decide
    whether a `ctx.sendActivity()`/`ctx.forwardActivity()` call actually
    runs, instead of scanning the listener's source as a flat block of text.
    It now reports a listener whose only delivery calls sit behind a dead
    branch, after an unconditional `return`/`throw`, or inside a function
    that is never used. When it cannot tell whether a delivery call runs, it
    stays quiet: a function held under a name counts as used as soon as that
    name is mentioned, however it is passed around, and an inline callback
    counts wherever it is passed.
    [[#900], [#1050] by Jae-Hyuk-Jang\]

 -  Changed the actor URI mismatch rules to accept the [FEP-ef61] portable
    IDs of actors and collections, and the compatible identifiers built from
    them, so that applications can use the `getPortable*Uri()` methods of
    `Context` in actor dispatchers without disabling these rules.
    [[#288], [#1157], [#1179]]

 -  Fixed `outbox-listener-delivery-required` and
    `outbox-listener-delivery-not-awaited` (`@fedify/lint`) losing track of
    the functions an object already holds when a nested helper in the
    listener assigns another property of that object, as in
    `target.fallback = () => {}`.  A listener that delivers through
    `target.deliver()` after such an assignment is no longer reported as
    undelivered, and a dropped delivery promise inside `target.deliver()` is
    now reported.  A helper that declares its own object of the same name is
    still checked separately from the outer one.  [[#1125], [#1140]]

 -  Fixed `outbox-listener-delivery-required` and
    `outbox-listener-delivery-not-awaited` (`@fedify/lint`) to properly
    evaluate reachability in statically false loops (like `while (false)`) and
    to correctly traverse `for...of` and `for...in` loop binding patterns.
    Unreachable loop branches no longer count as deliveries, and
    `outbox-listener-delivery-not-awaited` now correctly catches dropped
    promises inside loop binding patterns.
    Loop default functions are checked only when the bound value or target
    object is referenced.  Delivery helpers used after an assignment-form
    loop default remain recognized, including when unrelated blocks reuse
    their names.
    [[#1071], [#1088] by @ArchieTansaria\]

[#895]: https://github.com/fedify-dev/fedify/issues/895
[#900]: https://github.com/fedify-dev/fedify/issues/900
[#1022]: https://github.com/fedify-dev/fedify/pull/1022
[#1050]: https://github.com/fedify-dev/fedify/pull/1050
[#1057]: https://github.com/fedify-dev/fedify/issues/1057
[#1067]: https://github.com/fedify-dev/fedify/pull/1067
[#1071]: https://github.com/fedify-dev/fedify/issues/1071
[#1088]: https://github.com/fedify-dev/fedify/pull/1088
[#1125]: https://github.com/fedify-dev/fedify/issues/1125
[#1140]: https://github.com/fedify-dev/fedify/pull/1140
[#1157]: https://github.com/fedify-dev/fedify/issues/1157
[#1179]: https://github.com/fedify-dev/fedify/pull/1179

### @fedify/mysql

 -  Fixed the CommonJS MySQL adapter build so it no longer requires
    `@js-temporal/polyfill` at runtime.  The build now bundles
    `temporal-polyfill`, while type declarations rely on the standard
    `esnext.temporal` lib reference.
    [[#823], [#925]]

### @fedify/netlify

 -  Added `NetlifyBlobsKvStore`, a Netlify Blobs-backed key–value store with
    expiration, prefix listing, and atomic compare-and-set operations.  Netlify
    deployments can now persist Fedify state and preserve ordered queue
    delivery without a separate database.  [[#1010], [#1029] by Jiwon Kwon\]
 -  Added the new *@fedify/netlify* package for processing Fedify message queue
    jobs with Netlify Async Workloads.  It provides `NetlifyMessageQueue` for
    durable event submission and `createNetlifyQueueHandler()` for Netlify
    Function consumers, including delayed delivery, native retry delegation,
    non-retryable malformed-event handling, durable per-key FIFO ordering, and
    explicit recovery for unobservable dead-letter failures.
    [[#930], [#934]]

[#1010]: https://github.com/fedify-dev/fedify/issues/1010
[#1029]: https://github.com/fedify-dev/fedify/pull/1029

### @fedify/next

 -  Added support for [FEP-ef61] hashlink media requests, e.g.,
    `GET /.well-known/apgateway/hl:zQm...`, to `fedifyWith()`.  Clients fetch
    such media with, e.g., `Accept: image/*`, so these requests were not
    passed to Fedify unless they had federation media types in their headers,
    and Next.js answered them instead of the hashlink media dispatcher.
    `isFederationRequest()` now recognizes them by their paths regardless of
    their headers.  To make Next.js run the middleware for them, add
    `{ source: "/.well-known/apgateway/:path*" }` to the `matcher` of your
    *middleware.ts* or *proxy.ts* file.  [[#288], [#1149], [#1170]]
 -  Added `isHashlinkMediaRequest()` function.  [[#288], [#1149], [#1170]]

[#1149]: https://github.com/fedify-dev/fedify/issues/1149
[#1170]: https://github.com/fedify-dev/fedify/pull/1170

### @fedify/pglite

 -  Added the `@fedify/pglite` package with `PgliteKvStore`, a `KvStore` backed
    by an embedded PGlite database.  It accepts a caller-created PGlite instance
    and is intended for a single PGlite instance in a single runtime isolate; a
    message queue is not provided because PGlite does not share data between
    processes.  [[#1018], [#1020] by ChanHaeng Lee\]

[#1018]: https://github.com/fedify-dev/fedify/issues/1018
[#1020]: https://github.com/fedify-dev/fedify/issues/1020

### @fedify/postgres

 -  Added `PostgresKvStore.cas()`, including atomic creation, replacement, and
    deletion with TTL-aware comparison.  This allows PostgreSQL-backed stores,
    including Netlify Database, to enforce queue ordering and other Fedify CAS
    operations.
    [[#930], [#934]]
 -  `PostgresKvStore` now creates crash-safe logged tables by default and
    migrates existing unlogged tables during initialization.  Transient
    unlogged storage remains available with the `unlogged` option.  The
    one-time migration rewrites and exclusively locks an existing table, so
    upgrades with large or busy key–value tables should schedule it
    accordingly.
    [[#930], [#934]]
 -  Fixed the CommonJS PostgreSQL adapter build so it no longer requires
    `@js-temporal/polyfill` at runtime.  The build now bundles
    `temporal-polyfill`, while type declarations rely on the standard
    `esnext.temporal` lib reference.
    [[#823], [#925]]

### @fedify/redis

 -  Added atomic `RedisKvStore.cas()` for standalone Redis and Redis Cluster.
    Redis-backed deployments can now use portable inbox forwarding and other
    features that need compare-and-swap.  Custom codecs must encode equal
    values identically, and Redis must permit `EVAL`; deployments that deny
    scripting can no longer rely on the previous non-CAS fallback.
    [[#1163], [#1167]]
 -  Fixed the CommonJS Redis adapter build so it no longer requires
    `@js-temporal/polyfill` at runtime.  The build now bundles
    `temporal-polyfill`, while type declarations rely on the standard
    `esnext.temporal` lib reference.
    [[#823], [#925]]

### @fedify/relay

 -  Fixed the CommonJS relay build so it no longer requires
    `@js-temporal/polyfill` at runtime.  The build now bundles
    `temporal-polyfill`, while type declarations rely on the standard
    `esnext.temporal` lib reference.
    [[#823], [#925]]
 -  Fixed the relay documentation to use the canonical actor and shared inbox
    URIs, distinguish Mastodon-style and LitePub-style subscription behavior,
    and explain which deployment responsibilities remain with applications.
    [[#899], [#996] by Jiwon Kwon\]

[#899]: https://github.com/fedify-dev/fedify/issues/899
[#996]: https://github.com/fedify-dev/fedify/issues/996

### @fedify/sqlite

 -  Fixed the CommonJS SQLite adapter build so it no longer requires
    `@js-temporal/polyfill` at runtime.  The build now bundles
    `temporal-polyfill`, while type declarations rely on the standard
    `esnext.temporal` lib reference.
    [[#823], [#925]]

### @fedify/testing

 -  Added support for [FEP-ef61] portable objects to the mock federation and
    contexts, following the new APIs of `@fedify/fedify`, so that tests can
    exercise portable objects without a live gateway.  [[#288]]

     -  Added the `getPortableActorUri()`, `getPortableObjectUri()`,
        `getPortableInboxUri()`, `getPortableOutboxUri()`,
        `getPortableFollowingUri()`, `getPortableFollowersUri()`,
        `getPortableLikedUri()`, `getPortableFeaturedUri()`,
        `getPortableFeaturedTagsUri()`, and `getPortableCollectionUri()`
        methods to the mock contexts.  They reject `did:key` DIDs that are
        not encoded in base58-btc.
        [[#835], [#839], [#841], [#1092], [#1111], [#1114], [#1142]]

     -  Added the `portable` option to `parseUri()` of the mock contexts.
        Without it, `parseUri()` no longer recognizes a portable ID or
        compatible identifier whose path starts with `/users/`; with it,
        the result has the DID in its `authority` property.  It also returns
        `null` for `null`.  [[#1143], [#1145]]

     -  The mock contexts that `createContext()` creates keep
        the `verifyPortableObject` property given to them, and their
        `lookupObject()` and `traverseCollection()` pass it on.
        `createFederation()` accepts a fixture `documentLoader`,
        a `contextLoader`, and `verifyPortableObject`, which mock context
        lookups use for portable IDs.  [[#1107], [#1120], [#1161], [#1196]]

     -  Added the `isSignedByAudience()` method to the mock request contexts,
        which checks the audience against the actor that
        `getSignedKeyOwner()` returns.  [[#1153], [#1183]]

     -  `federation.createContext()` accepts an explicit `portableRequest`
        for a request context, which dispatchers can inspect.
        [[#1161], [#1196]]

     -  Added the `mapPortableActorId()` method to the setters that
        `MockFederation.setActorDispatcher()` returns, the
        `mapPortableOwner()` method to the mock custom collection setters,
        and the `setHashlinkMediaDispatcher()` method to the mock federation,
        which serves hashlink media responses.
        [[#838], [#840], [#1080], [#1099], [#1111], [#1142], [#1161], [#1196]]

 -  Added support for registering `onRequestFinished()` on mock federations so
    applications can reuse their inbox configuration in tests.
    [[#1191], [#1201]]

 -  Added `testKvStore()`, a conformance test suite for `KvStore`
    implementations, complementing `testMessageQueue()`.
    [[#1018], [#1020] by ChanHaeng Lee\]

 -  Changed `getObject()` of the mock context that `createFederation()`
    creates to follow `RequestContext.getObject()` of `@fedify/fedify`: it
    now returns `null` for a `Tombstone` that the object dispatcher returns,
    unless the tombstone is an instance of the requested class or
    `{ tombstone: "passthrough" }` is given.  [[#1112], [#1117]]

 -  Fixed the CommonJS testing utilities build so it no longer requires
    `@js-temporal/polyfill` at runtime.  The build now bundles
    `temporal-polyfill`, while type declarations rely on the standard
    `esnext.temporal` lib reference.
    [[#823], [#925]]

[#1161]: https://github.com/fedify-dev/fedify/issues/1161
[#1196]: https://github.com/fedify-dev/fedify/pull/1196

### @fedify/vocab

 -  Added support for [FEP-ef61] portable objects, whose IDs are `ap:` or
    `ap+ef61:` URIs with a DID instead of a host, e.g.,
    `ap://did:key:z6Mk.../actor`, and which are retrieved through the
    servers listed in their actors' `gateways`.  See the
    [*Portable objects*] chapter of the manual for the
    FEP-ef61 profile that Fedify supports.  [[#288]]

     -  Generated vocabulary classes now accept portable IDs with decoded or
        percent-encoded DID authorities wherever an IRI is expected, and
        serialize them as canonical `ap+ef61:` IRIs with decoded DID
        authorities.  Inspecting vocabulary objects, e.g., with
        `console.log()`, also shows them in this form.
        [[#826], [#850], [#1156], [#1199]]

     -  Added the `gateways` property to actor classes, and the
        `digestMultibase` property to `Link` and document and media classes.
        Gateways are serialized as origins without a trailing slash.
        A portable actor that uses the `gateways` term without mapping it in
        its JSON-LD context, as tootik does, is also read.
        [[#830], [#928], [#1097], [#1202]]

     -  Added the optional `Recipient.gateways` property, through which Fedify
        delivers activities to portable inboxes.  Applications that build
        `Recipient` objects by hand, e.g., in followers collection
        dispatchers, need to set it for portable actors.  [[#1147], [#1180]]

     -  Property accessors such as `Create.getObject()` now fetch portable
        references through gateways: those in the new `gateways` option, or
        else those in the `@gateway` location hints of the reference.  A
        reference without hints that has the same DID as a portable actor it
        was reached from, e.g., the actor's `outbox`, is fetched through that
        actor's `gateways`. A fetched object is returned only if its `@id`
        identifies the referenced portable object and the verifier given as the
        new `verifyPortableObject` option accepts it, typically
        `verifyPortableObject()` from `@fedify/fedify`, or a `Context` passed
        as the options.  Portable references cannot be dereferenced without the
        option, and `crossOrigin: "trust"` does not skip these checks.
        [[#834], [#1077], [#1093], [#1105]]

     -  Property accessors tell the `verifyPortableObject` function where
        a portable object was retrieved from and which objects led to it, so
        that it can accept a portable collection without a proof if a gateway
        that its owner lists served it.  Objects embedded in such a collection
        are fetched and verified one by one.  Added the `crossOrigin`,
        `gateways`, and `verifyPortableObject` options to
        `TraverseCollectionOptions` as well.  [[#836], [#1084]]

     -  Added the `verifyPortableObject` option to the constructors,
        the `fromJsonLd()` methods, and the `clone()` methods of vocabulary
        classes, which sets the verifier that the object's property accessors
        use by default.  Objects embedded in the parsed document, and objects
        that accessors and `traverseCollection()` fetch, get the verifier of
        the call or of their parent by default, so that, e.g.,
        `(await create.getObject(ctx))?.getAttribution()` verifies portable
        objects without passing `ctx` again.  Having a default verifier does
        not mean that an object was verified.  Added
        the `inheritPortableObjectVerifier` option to property accessors and
        `TraverseCollectionOptions` to limit a verifier to a single call.
        [[#1107], [#1120], [#1129], [#1137]]

     -  Added the `verifyPortableObject` and `gateways` options to
        `LookupObjectOptions`.  With the former, `lookupObject()` looks up
        portable IDs through their `@gateway` location hints or the gateways
        given by the latter, compatible identifiers through the gateways they
        name, and the handles of portable actors through their WebFinger
        responses, trying at most five gateways per lookup.  The gateways
        that it infers from compatible identifiers, WebFinger responses, and
        location hints are passed to the `verifyPortableObject` function as
        `gatewayHints`, while `gateways` has the ones given explicitly.
        [[#837], [#1082], [#1090], [#1091], [#1158], [#1194]]

     -  `getActorHandle()` now supports portable actors.  It takes the domain
        of a portable actor's handle from the first gateway in its `gateways`,
        and returns the handle only if its WebFinger response links back to
        the actor.  [[#837], [#1082]]

     -  Exported the portable object verifier types and other types used in
        vocabulary API signatures from `@fedify/vocab`, so that custom
        verifiers can be typed without importing `@fedify/vocab-runtime`.
        [[#1160], [#1184]]

 -  Changed property accessors and `lookupObject()` so that they no longer
    trust [FEP-ef61] compatible identifiers, i.e., HTTP(S) URLs under
    a gateway's */.well-known/apgateway/* path such as
    `https://gw.example/.well-known/apgateway/did:key:z6Mk.../actor`, because
    of the origin that serves them.  Anyone can serve a compatible identifier
    for any DID, so previously anyone could serve an unsigned object that
    claimed to be someone else's portable object.
    [[#288], [#837], [#1082], [#1090], [#1091], [#1107], [#1120]]

     -  With the `verifyPortableObject` option, a compatible identifier is
        dereferenced as the portable object it stands for: through the
        gateway that it names and then the gateways in the `gateways` option,
        only if the option accepts the object.  A document fetched from
        an ordinary HTTP(S) URL is verified the same way if its final URL is
        a compatible identifier or its `@id` is a portable ID.  Malformed
        compatible identifiers are rejected without a request.

     -  Without the option, accessors keep fetching compatible identifiers as
        ordinary HTTP(S) URLs, but no longer cache the results in the parent
        objects, so that a later call with the option verifies them.
        However, accessors of an object whose ID is a portable ID or
        a compatible identifier now throw a `TypeError` (or return `null` with
        `suppressError: true`) for such references without the option, as
        for portable IDs.

     -  Accessors no longer trust an embedded object whose `@id` is
        a compatible identifier, or a portable ID with a DID other than its
        parent's, even with `crossOrigin: "trust"`; they dereference and
        verify it on its own.  Likewise, `crossOrigin: "trust"` no longer
        makes `lookupObject()` return an object with a portable `@id` from
        a document URL of another origin.

 -  Updated [FEP-fe34] cross-origin checks to understand the cryptographic
    origins of [FEP-ef61] portable IDs and DID URLs.  Property accessors and
    `lookupObject()` now treat `ap:` and `ap+ef61:` IDs and `did:key`
    verification method IDs as the same origin when their DIDs match.
    [[#288], [#829], [#926]]

 -  Changed nested serialization so that an object carrying the signed
    JSON-LD representation that `signObject()` retains is embedded with that
    exact representation, including its own `@context`, rather than being
    rebuilt under the parent's context, so that its proof keeps verifying.
    `clone()` never carries the retained representation, because a clone may
    differ from the document the proof covers.  [[#288], [#1044], [#1051]]

 -  Added vocabulary support for [FEP-7aa9], including
    `FeaturedCollection`, `FeaturedItem`, `FeatureRequest`, and
    `FeatureAuthorization`, plus actor `featuredCollections` and
    `InteractionPolicy.canFeature` properties.
    [[#810], [#914]]

 -  Added the `Endpoints.uploadMedia` property, the standard ActivityStreams
    endpoint for the [ActivityPub Media Upload extension].
    [[#754], [#927]]

 -  Fixed the CommonJS vocabulary build so it no longer requires
    `@js-temporal/polyfill` at runtime.  The build now bundles
    `temporal-polyfill`, while type declarations rely on the standard
    `esnext.temporal` lib reference.
    [[#823], [#925]]

 -  Added vocabulary support for the [FEP-22cd] draft, associating each
    translated version with its translators, source object, and optional source
    review timestamp.  [[#1037], [#1038]]

     -  Added `Translation` class with `id`, `language`, `original`,
        `sourceUpdated`, `basis`, `url`, and `urls` properties.
     -  Added `Translation.getTranslator()`/`Translation.translatorId` and
        `Translation.getTranslators()`/`Translation.translatorIds` for
        accessing credited actors.  The constructor accepts `translator`
        and `translators` values.
     -  Added `Object.translations` property, inherited by `Article`,
        `Note`, and other object types, for per-language translation
        metadata without creating separate posts.

[FEP-22cd]: https://w3id.org/fep/22cd
[#810]: https://github.com/fedify-dev/fedify/issues/810
[#826]: https://github.com/fedify-dev/fedify/issues/826
[#830]: https://github.com/fedify-dev/fedify/issues/830
[#834]: https://github.com/fedify-dev/fedify/issues/834
[#850]: https://github.com/fedify-dev/fedify/pull/850
[#914]: https://github.com/fedify-dev/fedify/pull/914
[#928]: https://github.com/fedify-dev/fedify/pull/928
[#1037]: https://github.com/fedify-dev/fedify/issues/1037
[#1038]: https://github.com/fedify-dev/fedify/pull/1038
[#1077]: https://github.com/fedify-dev/fedify/pull/1077
[#1090]: https://github.com/fedify-dev/fedify/issues/1090
[#1091]: https://github.com/fedify-dev/fedify/pull/1091
[#1097]: https://github.com/fedify-dev/fedify/issues/1097
[#1129]: https://github.com/fedify-dev/fedify/issues/1129
[#1137]: https://github.com/fedify-dev/fedify/pull/1137
[#1158]: https://github.com/fedify-dev/fedify/issues/1158
[#1160]: https://github.com/fedify-dev/fedify/issues/1160
[#1184]: https://github.com/fedify-dev/fedify/pull/1184
[#1194]: https://github.com/fedify-dev/fedify/pull/1194
[#1202]: https://github.com/fedify-dev/fedify/pull/1202

### @fedify/vocab-runtime

 -  Added <https://w3id.org/fep/22cd> to preloaded JSON-LD contexts.
    [[#1037], [#1038]]

 -  Added support for [FEP-ef61] portable objects, whose IDs are `ap:` or
    `ap+ef61:` URIs with a DID instead of a host, e.g.,
    `ap://did:key:z6Mk.../actor`.  See the
    [*Portable objects*] chapter of the manual for the
    FEP-ef61 profile that Fedify supports.  [[#288]]

     -  Added `parseIri()`, `formatIri()`, `parseJsonLdId()`, and
        `haveSameIriOrigin()`, which parse, format, and compare IRIs,
        including portable IDs with decoded or percent-encoded DID
        authorities.  The `URL` objects that represent portable IDs keep
        their DIDs percent-encoded, and `formatIri()` formats them in their
        canonical form, e.g., `ap+ef61://did:key:z6Mk.../actor`.  Portable
        IDs and compatible identifiers whose paths have `.` or `..`
        segments, which the `URL` class would remove, are rejected with
        a `TypeError`.  [[#826], [#850], [#1154], [#1186]]

     -  Added `canonicalizePortableUri()` and `arePortableUrisEqual()` for
        comparing portable IDs.  They accept both schemes with decoded or
        percent-encoded DID authorities, normalize them to `ap+ef61:`, and
        ignore the query, including `@gateway` location hints.
        Fedify deliberately canonicalizes to `ap+ef61:` rather than `ap:`,
        which FEP-ef61 currently recommends, and this may change in
        Fedify 3.0, so compare portable IDs with
        `arePortableUrisEqual()` rather than as strings.
        [[#828], [#924], [#1151], [#1198]]

     -  Added `getFe34Origin()` and `haveSameFe34Origin()`, which compare
        [FEP-fe34] origins: HTTP(S) URLs have their web origins, while
        portable IDs and DID URLs have their DIDs as their cryptographic
        origins.  [[#829], [#926]]

     -  Added `exportDidKey()`, `importDidKey()`, and
        `parseDidKeyVerificationMethod()` for Ed25519 `did:key` DIDs and
        their verification method DID URLs.  `exportDidKey()` always
        encodes DIDs in base58-btc, as FEP-ef61 requires.  [[#827], [#915]]

     -  Added `toCompatibleEf61Id()` and `fromCompatibleEf61Id()` for
        converting between portable IDs and compatible identifiers, i.e.,
        HTTP(S) URLs under a gateway's */.well-known/apgateway/* path such as
        `https://example.com/.well-known/apgateway/did:key:z6Mk.../actor`,
        which software without portable ID support can use.
        `fromCompatibleEf61Id()` returns `null` for URLs that are not
        compatible identifiers, and throws a `TypeError` for malformed ones,
        including those with location hints.  Converting a compatible
        identifier does not authenticate it.  [[#833], [#1074]]

     -  Added `isGatewayUrl()` and `parseGatewayUrl()`, which check that
        a gateway is an HTTP(S) origin without credentials, a path, a query,
        or a fragment, as FEP-ef61 requires.
        [[#830], [#928], [#1176], [#1190]]

     -  Added `withGatewayHints()`, `withoutGatewayHints()`, and
        `getGatewayHints()` to add, remove, and read the `@gateway` location
        hints of portable IDs, which tell consumers where to retrieve
        a referenced portable actor.  [[#1159], [#1189]]

     -  Added SHA-256 `digestMultibase` and `hl:` hashlink helpers:
        `computeDigestMultibase()`, `parseDigestMultibase()`,
        `verifyDigestMultibase()`, `createHashlink()`, `parseHashlink()`,
        and `verifyHashlink()`.  [[#831], [#935]]

     -  Added `fetchPortableMedia()`, which retrieves the media of a portable
        object through its owner's gateways, or an HTTP(S) resource directly,
        and returns it only after verifying its `digestMultibase`.
        It limits the response size and rejects private network addresses by
        default.  [[#1152], [#1182]]

     -  Added the FEP-ef61 JSON-LD context to the preloaded contexts, so that
        `gateways` and `digestMultibase` can be compacted and expanded
        without fetching the context.  [[#830], [#928]]

     -  Added the `PortableObjectVerifier`, `PortableObjectVerifierOptions`,
        `PortableObjectVerification`, and `PortableObjectReferrer` types,
        which describe the `verifyPortableObject` option of property
        accessors.  A verifier receives a fetched document along with its
        final URL, the gateways used, and the chain of objects that referred
        to it, and can accept a collection without a proof as `unsecured`.
        [[#834], [#836], [#1077], [#1084]]

     -  Added the `verifyPortableObject` property to
        `PropertyPreprocessorContext`, the default verifier that objects
        returned by a property preprocessor should use.  [[#1107], [#1120]]

 -  Changed the `Accept` header that document loaders send when fetching
    ActivityPub objects to
    `application/activity+json, application/ld+json; profile="https://www.w3.org/ns/activitystreams"`,
    as ActivityPub and [FEP-ef61] gateways require.  Previously, the JSON-LD
    media type lacked the ActivityStreams profile.  [[#288], [#834], [#1077]]

 -  Added the [FEP-7aa9] JSON-LD context to the preloaded context registry so
    FEP-7aa9 documents can be compacted and expanded without fetching the
    context remotely.
    [[#810], [#914]]

 -  Changed `getDocumentLoader()` to reject HTML and XHTML responses that do
    not advertise an ActivityPub alternate document with a `FetchError`
    instead of attempting to parse the HTML as JSON.  This makes remote HTML
    error pages surface as document loading failures with the response URL and
    content type, rather than generic JSON parser crashes.
    [[#912], [#913]]

 -  Changed `getDocumentLoader()` to time out each call after 10 seconds by
    default.  The time limit covers the whole call, including every redirect
    and alternate document it follows and reading the response body.
    A call that times out throws a `FetchError` without a response, whose
    `cause` is a `DOMException` named `"TimeoutError"`.  An `AbortSignal`
    passed as the `signal` option still cancels a call as before.
    [[#1131], [#1169]]

     -  Added `DocumentLoaderFactoryOptions.timeout` option, in milliseconds,
        to change the time limit, or to turn it off with `null`.

 -  Changed `getDocumentLoader()` to read the body of an error response
    before it throws a `FetchError`, at most 1 MiB, so that the time limit
    also bounds reading it.  `FetchError.response` keeps the body byte for
    byte, or only the status and headers if the body is larger than that.
    [[#1131], [#1169]]

[#828]: https://github.com/fedify-dev/fedify/issues/828
[#831]: https://github.com/fedify-dev/fedify/issues/831
[#833]: https://github.com/fedify-dev/fedify/issues/833
[#912]: https://github.com/fedify-dev/fedify/issues/912
[#913]: https://github.com/fedify-dev/fedify/pull/913
[#924]: https://github.com/fedify-dev/fedify/pull/924
[#935]: https://github.com/fedify-dev/fedify/pull/935
[#1074]: https://github.com/fedify-dev/fedify/pull/1074
[#1152]: https://github.com/fedify-dev/fedify/issues/1152
[#1176]: https://github.com/fedify-dev/fedify/issues/1176
[#1182]: https://github.com/fedify-dev/fedify/pull/1182
[#1190]: https://github.com/fedify-dev/fedify/pull/1190

### @fedify/vocab-tools

 -  Added the `extraContext` property schema option to include a JSON-LD
    context only when its terms are used, preserving existing output for
    objects without the extension.  [[#1037], [#1038]]
 -  Added the `trustEmbeddedObjects` type schema option so embedded metadata
    identifiers need not establish trust in linked actors.  [[#1037], [#1038]]
 -  Changed suppressed vocabulary fetch and parsing failures to log at the
    warning level so that intentionally handled failures are not reported as
    application errors.  [[#933], [#1035] by Jae Hui Hong\]

[#933]: https://github.com/fedify-dev/fedify/issues/933
[#1035]: https://github.com/fedify-dev/fedify/pull/1035


Version 2.3.17
--------------

Released on December 20, 2026.

### @fedify/fedify

 -  Reject RFC 9421 HTTP signatures with insufficient request
    coverage.  Fedify also declines `Accept-Signature` challenges that
    request insufficient coverage.  \[[GHSA-hf54-gfqq-c65c]]
 -  Built-in federation document, context, and authenticated document
    loaders now use a 10-second deadline per call.  Use
    `documentLoaderTimeout` to adjust the duration or set it to `null` to
    disable the deadline.  The default key cache can record a timeout for an
    uncached key without overwriting a concurrent lookup's verified result.
    [[#1441], [#1489] by Hong Minhee\]
 -  Fixed the CommonJS declarations for `@fedify/fedify/runtime` so TypeScript
    can check the legacy runtime import with `skipLibCheck` disabled.
    [[#1425], [#1491] by Hong Minhee\]
 -  Object Integrity Proof verification now skips proofs that declare an
    unsupported cryptosuite while still validating supported proofs and their
    authorship.  An unsupported-only proof set cannot authenticate an object.
    If inbox workers run separately, upgrade all workers before upgrading the
    servers that enqueue work.  Older workers may fail to parse activities
    containing embedded actors with unsupported inline assertion keys.
    [[#1476], [#1486] by Hong Minhee\]

[GHSA-hf54-gfqq-c65c]: https://github.com/fedify-dev/fedify/security/advisories/GHSA-hf54-gfqq-c65c
[#1425]: https://github.com/fedify-dev/fedify/issues/1425
[#1441]: https://github.com/fedify-dev/fedify/issues/1441
[#1476]: https://github.com/fedify-dev/fedify/issues/1476
[#1486]: https://github.com/fedify-dev/fedify/pull/1486
[#1489]: https://github.com/fedify-dev/fedify/pull/1489
[#1491]: https://github.com/fedify-dev/fedify/pull/1491

### @fedify/cli

 -  `fedify lookup` now reports the built-in 10-second document loader
    timeout.  An explicit `-T`/`--timeout` in seconds overrides that
    default for ordinary and authenticated document fetches.  A timeout during
    collection traversal exits with status 1 even with `--suppress-errors`.
    [[#1441], [#1489] by Hong Minhee\]

### @fedify/nestjs

 -  Fixed Fedify-handled NestJS requests reaching downstream handlers while the
    HTTP response was still open.  The middleware now finishes the response,
    preventing controllers from trying to set headers that Fedify already sent.
    [[#1485], [#1488] by Hong Minhee\]

[#1485]: https://github.com/fedify-dev/fedify/issues/1485
[#1488]: https://github.com/fedify-dev/fedify/pull/1488

### @fedify/postgres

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

[#1459]: https://github.com/fedify-dev/fedify/issues/1459
[#1487]: https://github.com/fedify-dev/fedify/pull/1487

### @fedify/vocab

 -  Actors can publish unsupported inline `Multikey` entries alongside
    supported assertion methods.  The unsupported entries are omitted from
    key lookup.  An unsupported key embedded directly in a proof's
    `verificationMethod` still fails to decode.  Existing negative key cache
    entries may delay recovery briefly after upgrading.
    [[#1476], [#1486] by Hong Minhee\]

### @fedify/vocab-runtime

 -  Built-in document loaders now time out after 10 seconds per call.  The
    deadline covers redirects, alternate documents, and response bodies.
    Pass a `timeout` in milliseconds to change it, or `null` to disable it.
    [[#1441], [#1489] by Hong Minhee\]
 -  Fixed TypeScript declaration checking for `@fedify/vocab-runtime/jsonld`.
    The package continues to use the JSON-LD types already available to the
    consumer.
    [[#1425], [#1491] by Hong Minhee\]


Version 2.3.16
--------------

Released on November 17, 2026.

### @fedify/fedify

 -  Fixed `Context.sendActivity()` and `InboxContext.forwardActivity()` giving
    up on the remaining deliveries when one recipient failed.  The immediate
    delivery paths now wait for every delivery they have already started before
    propagating the error, so the remaining recipients are still reached on
    runtimes such as Cloudflare Workers, which may terminate an isolate once
    the error response is returned.  This applies both to `immediate: true` and
    to federations without an outbox queue.
    [[#1380], [#1388]]
 -  Fixed `CryptoKey` and `CryptoKeyPair` values obtained from `node:crypto`
    being rejected by `ActorKeyPairsDispatcher`, `SharedInboxKeyDispatcher`,
    `SenderKeyPair`, `signRequest()`, `createProof()`, `signObject()`,
    `createSignature()`, `signJsonLd()`, `exportJwk()`, and the authenticated
    document loader APIs when `@types/node` 24.7.0 or later is installed.
    Those APIs now accept a structural key type that both Node.js and
    DOM/Web Worker keys satisfy, while the keys returned by Fedify keep the
    ambient `CryptoKey` types.  `SenderKeyPair` and
    `SharedInboxKeyDispatcher` take a type parameter that defaults to
    `CryptoKey`, so code that reads a key pair or calls a dispatcher keeps the
    narrower type.
    [[#554], [#1391]]
 -  Fixed Linked Data Signature verification rejecting documents with unmapped
    extension properties, such as an undefined `quoteUri`, that the sender's
    JSON-LD processor discards.  Discarded properties are not authenticated by
    the signature.  Outbound signing still rejects lossy input, and verification
    continues to reject relative IRIs and unsafe graph structures.
    [[#1405], [#1411]]
 -  Fixed Linked Data Signatures being emitted with a JSON-LD context that no
    longer resolves.  The attached `signature` object now uses
    `https://w3id.org/security/v1` instead of
    `https://w3id.org/identity/v1`, which redirects to an unreachable host.
    Documents signed through `signJsonLd()` or `attachSignature()` whose
    context does not define `signature` now also get a minimal inline
    definition of that term, so the signed document remains valid JSON-LD.
    Documents that already carry a `proof` are left unchanged, since a new
    context definition would invalidate the proof.  Activities queued for
    fanout before the upgrade also keep their original proof-covered JSON when
    replayed.  Incoming signatures that still use `identity/v1` continue to
    verify.  [[#664]]
 -  Fixed automatic queue worker startup failures becoming unhandled promise
    rejections.  When `manuallyStartQueue` was left `false` and a `MessageQueue`
    implementation could not start listening, such as `WorkersMessageQueue` on
    Cloudflare Workers whose `listen()` throws a `TypeError`, the rejection from
    the implicit startup in inbox handling and in `Context.sendActivity()` was
    discarded.  It is now logged as a warning once per `Federation` instance,
    and a synchronous throw from one queue no longer prevents the remaining
    queues from starting.  The failed worker is not retried, so restart the
    process after fixing the queue.  `Federation.startQueue()` still rejects so
    callers that start workers deliberately see the error, and Cloudflare
    Workers deployments should set `manuallyStartQueue: true` to avoid the
    warning entirely.
    [[#1381], [#1390]]
 -  Fixed inbox handling that treated valid date-times without seconds, such
    as `2024-01-01T10:00Z` or `2024-01-01T10:00.5Z`, as permanently malformed.
    Activity Streams 2.0 allows seconds to be omitted, so activities with such
    date-times are no longer rejected or dropped.  Activities whose
    `Question.closed` is a date-like but impossible value, such as
    `2024-02-31T10:00.5Z`, are now treated as malformed instead of being
    accepted with `closed` discarded.
    [[#1339], [#1347] by ChanHaeng Lee\]
 -  Fixed incoming Linked Data Signatures without a `created` field being
    treated as unsigned.  Valid `RsaSignature2017` signatures without that field
    now verify through the JSON-LD APIs and inbox, including queued inbox
    processing, and are forwarded when `skipIfUnsigned` is enabled.
    Malformed signature objects now produce a debug log with
    their property names.  Invalid creator URLs now fail verification without
    throwing an exception.  Outgoing signatures still include `created`.
    [[#1406], [#1413]]
 -  Fixed singleton `attachment` values being serialized as objects in actor,
    object, and collection responses, which caused Mastodon to ignore a single
    profile field.  Served responses and newly generated activity deliveries
    now preserve attachment arrays when the JSON-LD context permits it.
    Documents containing existing proofs or Linked Data signatures are left
    unchanged by the compatibility rewrite.  New normalized deliveries are
    signed over the same JSON used for queueing and transport.
    [[#1421], [#1422], [mastodon/mastodon\#41640]]
 -  Fixed the fanout worker never starting when the `fanout` queue was the only
    configured queue.  `Federation.startQueue()` returned without calling
    `fanoutQueue.listen()`, so fanout messages were enqueued but never
    consumed; the implicit startup triggered by a fanout enqueue silently did
    nothing.  Both paths now start the fanout worker, and deployments that
    configure only `queue: { fanout: ... }` no longer need to add an unused
    `inbox` or `outbox` queue to make fanout delivery work.
    [[#1389], [#1392]]
 -  Limited WebFinger lookups made through federation contexts to 10 seconds
    per lookup.  \[[GHSA-9pmv-w936-hj3f]]
 -  Limited each outgoing activity delivery attempt to 30 seconds, including
    redirects and HTTP signature retries, so a slow remote inbox cannot hold a
    delivery worker indefinitely.  Timed-out attempts follow the configured
    retry schedule.  \[[GHSA-fq5h-gjhp-g75x]]
 -  NodeInfo lookups now stop following a redirect when its target repeats an
    earlier URL in the same chain.  A self-redirect previously opened five
    fetch sessions before hitting the redirect limit; it now stops after the
    first response.  The existing redirect limit still applies to chains
    without cycles.
    [[GHSA-64hq-2hgr-q4pm]]
 -  NodeInfo lookups now time out after 10 seconds by default.  A remote server
    could previously keep `getNodeInfo()` or `Context.lookupNodeInfo()` waiting
    indefinitely by delaying a response.  The limit covers discovery,
    redirects, and the document body as one operation.  Pass a `timeout` value
    in milliseconds to allow more time, or `null` to disable the limit; a
    timed-out lookup returns `undefined`.
    An optional `signal` can cancel the lookup, even with `timeout: null`.
    [[GHSA-64hq-2hgr-q4pm]]
 -  On Node.js, NodeInfo hostname resolution now starts at most two operating
    system DNS lookups at a time.  Other hosts can still resolve when one
    resolver call stalls.  A queued lookup can time out or be cancelled before
    starting, so repeated abandoned NodeInfo requests cannot fill the shared
    libuv thread pool.  An already-running operating system lookup cannot be
    cancelled.
    [[GHSA-64hq-2hgr-q4pm]]

[mastodon/mastodon\#41640]: https://github.com/mastodon/mastodon/issues/41640
[GHSA-9pmv-w936-hj3f]: https://github.com/fedify-dev/fedify/security/advisories/GHSA-9pmv-w936-hj3f
[GHSA-fq5h-gjhp-g75x]: https://github.com/fedify-dev/fedify/security/advisories/GHSA-fq5h-gjhp-g75x
[GHSA-64hq-2hgr-q4pm]: https://github.com/fedify-dev/fedify/security/advisories/GHSA-64hq-2hgr-q4pm
[#554]: https://github.com/fedify-dev/fedify/issues/554
[#664]: https://github.com/fedify-dev/fedify/issues/664
[#1339]: https://github.com/fedify-dev/fedify/issues/1339
[#1347]: https://github.com/fedify-dev/fedify/pull/1347
[#1380]: https://github.com/fedify-dev/fedify/issues/1380
[#1381]: https://github.com/fedify-dev/fedify/issues/1381
[#1388]: https://github.com/fedify-dev/fedify/pull/1388
[#1389]: https://github.com/fedify-dev/fedify/issues/1389
[#1390]: https://github.com/fedify-dev/fedify/pull/1390
[#1391]: https://github.com/fedify-dev/fedify/pull/1391
[#1392]: https://github.com/fedify-dev/fedify/pull/1392
[#1405]: https://github.com/fedify-dev/fedify/issues/1405
[#1406]: https://github.com/fedify-dev/fedify/issues/1406
[#1411]: https://github.com/fedify-dev/fedify/pull/1411
[#1413]: https://github.com/fedify-dev/fedify/pull/1413
[#1421]: https://github.com/fedify-dev/fedify/issues/1421
[#1422]: https://github.com/fedify-dev/fedify/pull/1422

### @fedify/backfill

 -  Fixed backfill accepting `documentLoader` results with spoofed origins.
    Results whose declared ID origin differs from the requested IRI's origin
    are now ignored, including otherwise valid cross-origin redirects.
    Custom loaders must still validate IDs against the final response URL:
    pass custom JSON-LD loaders through `lookupObject()` and set `documentUrl`
    to the final response URL after redirects.
    [[GHSA-h3jv-px69-2gpj]]
 -  Fixed backfill trusting cross-origin embedded objects, which allowed a
    remote document to spoof content from another origin.  Backfill now
    dereferences these objects by their IDs before yielding them.  It also
    ignores a `documentLoader` result whose ID has a different origin from the
    requested IRI.  Consequently, objects reached through a cross-origin
    redirect are ignored.  Custom loaders should pass their JSON-LD loader to
    `lookupObject()` so it can validate the object's ID against the final
    response URL.  Backfilled objects remain unverified remote data and should
    be authenticated before they are persisted or otherwise trusted.
    [[GHSA-x58x-xx7h-7rh4]]

[GHSA-h3jv-px69-2gpj]: https://github.com/fedify-dev/fedify/security/advisories/GHSA-h3jv-px69-2gpj
[GHSA-x58x-xx7h-7rh4]: https://github.com/fedify-dev/fedify/security/advisories/GHSA-x58x-xx7h-7rh4

### @fedify/cli

 -  The `fedify nodeinfo` command now accepts `-T`/`--timeout` in seconds.
    It defaults to 10 seconds and reports a timeout separately from a missing
    or invalid NodeInfo document.
    [[GHSA-64hq-2hgr-q4pm]]

### @fedify/nestjs

 -  Fixed `require("@fedify/nestjs")` failing with `MODULE_NOT_FOUND`, which
    broke the integration in NestJS projects compiled to CommonJS, the NestJS
    default.  The package manifest pointed its CommonJS entry point and type
    declarations at files that the build no longer produced; they now point
    to the files that are actually shipped, so the integration loads with
    `require()` again and TypeScript finds its declarations.  ESM imports were
    not affected.
    [[#1424], [#1428]]

[#1424]: https://github.com/fedify-dev/fedify/issues/1424
[#1428]: https://github.com/fedify-dev/fedify/pull/1428

### @fedify/next

 -  Fixed `fedifyWith()` not forwarding NodeInfo document requests such as
    `GET /nodeinfo/2.1` without federation media types in their headers.
    `isNodeInfoRequest()` and `isFederationRequest()` now recognize paths under
    `/nodeinfo/` regardless of their headers, so clients using
    `Accept: application/json`, `*/*`, or no `Accept` header can reach the
    dispatcher.  Existing applications must also add
    `{ source: "/nodeinfo/:path*" }` to the `matcher` in their *middleware.ts*
    or *proxy.ts*.  Dispatchers outside `/nodeinfo/` still require explicit
    delegation to `integrateFederation()` and a matching `matcher` entry.
    [[#1402], [#1412]]

[#1402]: https://github.com/fedify-dev/fedify/issues/1402
[#1412]: https://github.com/fedify-dev/fedify/pull/1412

### @fedify/vocab

 -  Fixed `CryptographicKey` and `Multikey` rejecting a `publicKey` obtained
    from `node:crypto` in their constructors and `clone()` when `@types/node`
    24.7.0 or later is installed.  The property accepts a structural key type
    now, while the getters still return the ambient `CryptoKey` type.
    [[#554], [#1391]]
 -  Fixed an origin-check bypass that allowed crafted JSON-LD without a parent
    `id` to return forged embedded objects claiming another origin.
    [[GHSA-r388-57j3-5fgp]]
 -  Fixed invalid JSON-LD when a collection page embeds a parsed item whose
    context redefines a protected parent term, such as `proof`.  Default
    serialization now isolates independent child contexts while preserving
    their cached documents and extension meanings.  The parent's `@context`
    array gains property-scoped definitions, including for generated children
    with matching contexts; context-aware consumers need JSON-LD 1.1 support.
    Resolving the parent context uses `contextLoader`; URL references alongside
    isolated children are represented as objects with `id` and their own
    context.
    [[#1394], [#1397]]
 -  Fixed parsing of date-times without seconds, such as `2024-01-01T10:00Z`,
    `2024-01-01T10:00+09:00`, or `2024-01-01T10:00.5Z`, which Activity Streams
    2.0 allows.  They raised a `RangeError`, or were ignored in
    `Question.closed` when they had a fraction.  Date-like but impossible
    values in `Question.closed`, such as `2024-02-31T10:00.5Z`, now raise a
    `RangeError` instead of being silently dropped.
    [[#1339], [#1347] by ChanHaeng Lee\]
 -  Limited WebFinger lookups used by object resolution to 10 seconds each,
    and actor handle resolution to one 10-second deadline across alias checks.
    Actor handle resolution now checks at most 100 subject/alias candidates and
    skips duplicates.
    [[GHSA-9pmv-w936-hj3f]]
 -  Replaced <https://w3id.org/identity/v1> with
    <https://w3id.org/security/v1> in the default JSON-LD contexts of activity
    types.  The former no longer resolves, and <https://w3id.org/security/v1>
    defines the same terms the signatures use.
    [[#664], [#1351]]

[GHSA-r388-57j3-5fgp]: https://github.com/fedify-dev/fedify/security/advisories/GHSA-r388-57j3-5fgp
[#1351]: https://github.com/fedify-dev/fedify/pull/1351
[#1394]: https://github.com/fedify-dev/fedify/issues/1394
[#1397]: https://github.com/fedify-dev/fedify/pull/1397

### @fedify/vocab-runtime

 -  Added `normalizeDateTimeLiteral()` to `@fedify/vocab-runtime/temporal` so
    that generated vocabulary code and `@fedify/fedify` interpret `xsd:dateTime`
    literals the same way.  It treats a literal without a UTC offset as UTC and
    handles literals without seconds, including those with a fraction.
    [[#1339], [#1347] by ChanHaeng Lee\]
 -  Added the `CryptoKeyLike` and `CryptoKeyPairLike` types for the structural
    key shape that Fedify APIs accept.  They cover keys from Node.js,
    DOM/Web Workers, and Cloudflare Workers, so `exportSpki()`,
    `exportMultibaseKey()`, and `getAuthenticatedDocumentLoader()` no longer
    reject keys obtained from `node:crypto` with `@types/node` 24.7.0 or later.
    `AuthenticatedDocumentLoaderFactory` keeps the ambient `CryptoKey` type on
    the identity it receives, so existing implementations do not have to
    change.
    [[#554], [#1391]]

### @fedify/vocab-tools

 -  Changed the code generated by `@fedify/vocab-tools` to import the
    `CryptoKeyLike` type from `@fedify/vocab-runtime`.  Regenerated code now
    requires `@fedify/vocab-runtime` 2.3.16 or later.
    [[#554], [#1391]]
 -  Fixed generated accessors bypassing origin checks for embedded objects when
    the parent has no `id`.  Regenerate your vocabulary code to apply the fix.
    [[GHSA-r388-57j3-5fgp]]
 -  Fixed generated default encoders combining independent child documents
    with conflicting inherited JSON-LD contexts.  Child documents retain their
    original contexts and extension meanings, including in collections and
    inherited properties.  Generated parents gain property-scoped definitions
    in their `@context` arrays even when child and parent contexts match.
    Regenerate your vocabulary code to apply the fix.
    [[#1394], [#1397]]
 -  Fixed generated `xsd:dateTime` decoders failing on date-times without
    seconds, such as `2024-01-01T10:00Z` or `2024-01-01T10:00.5Z`.  Regenerate
    your vocabulary code to get the fix.  Generated code now imports
    `normalizeDateTimeLiteral()` from `@fedify/vocab-runtime/temporal`.
    [[#1339], [#1347] by ChanHaeng Lee\]

### @fedify/webfinger

 -  Limited WebFinger lookups to 10 seconds across DNS resolution, redirects,
    and response reading.  A caller's abort signal can end a lookup sooner.
    This prevents slow endpoints from occupying lookup workers indefinitely.
    [[GHSA-9pmv-w936-hj3f]]


Version 2.3.15
--------------

Released on October 24, 2026.

### @fedify/fedify

 -  Fixed DNS rebinding bypassing the SSRF protection on Node.js and Bun.
    Deno requires a separate deployment mitigation, described below, and
    remains vulnerable without it.  `getAuthenticatedDocumentLoader()`,
    outbound activity delivery (`sendActivity()`), and the NodeInfo client
    (`getNodeInfo()`) resolved a hostname once to check that it was public,
    and then let `fetch()` resolve it again to connect, so a hostname
    answering with a public address for the check and a private one for
    the connection could reach internal services.  On Node.js and Bun,
    connections are now made only to the addresses that passed the check.
    Bun deployments that set the `HTTP_PROXY`, `HTTPS_PROXY`, or `ALL_PROXY`
    environment variables should use Bun 1.4.3 or later, since earlier
    versions ignore the option to connect directly and send the requests
    through the proxy; see [*Bun behind an HTTP proxy*] for mitigations.
    On Bun versions before 1.3.11, requests to HTTPS servers on non-default
    ports now fail, since those versions cannot verify the certificate of
    a pinned connection against the original hostname; see
    [*HTTPS servers on non-default ports with Bun*].  \[[GHSA-r48c-xx2h-fv4g]]
 -  On Deno, `fetch()` offers no way to choose the addresses it connects to,
    so Fedify cannot close the gap above.  Run Deno 2.8.1 or later with
    `--deny-net` listing private IPv4 ranges, `[::1]`, and `[::]`, and
    listen on a Unix domain socket.  IPv6 private ranges cannot be listed in
    `--deny-net` and need to be blocked at the network layer.  See
    [*Restricting outbound connections on Deno*] for details.  For new and
    long-lived deployments, we recommend Node.js or Bun instead of Deno,
    since the Deno team has announced that it will end its development of
    the Deno runtime after a year of bug-fix and security releases.
    [[GHSA-r48c-xx2h-fv4g]]
 -  Fixed `FedifySpanExporter.getRecentTraces()`'s `activityCount` drifting
    from the number of records `getActivitiesByTraceId()` actually returns
    for a trace when a span was re-exported, and a trace becoming
    permanently undiscoverable through `getRecentTraces()` if the separate
    summary entry it depended on was never successfully written.  Both
    problems shared the same cause: counting and discovery depended on a
    separately maintained counter instead of the records that are actually
    stored.  `getRecentTraces()` now computes every summary it returns
    directly from the activity records currently retained for each trace.
    This costs a scan of every retained record on each call, so its cost
    grows with the total number of retained records rather than with how
    much changed since the previous call, and `limit` does not reduce that
    cost; a deployment that retains many traces and polls
    `getRecentTraces()` should size its polling interval, TTL, and
    `KvStore` choice accordingly.
    [[#1257], [#1322] by Yujin Jung\]
 -  Fixed installation failures with strict peer dependency checks by keeping
    the OpenTelemetry API dependency within the range supported by the
    OpenTelemetry SDK.
    [[#1324] by Jiwon Kwon\]
 -  Fixed repeated HTTP signature verification and signing-key owner lookups
    when a request context was checked concurrently with the same document
    and context loaders.  `null` key-verification and owner-lookup results
    are now reused for those loaders within the request; checks that reject
    can still be retried.  An owner result of `null` caused by an unverified
    key is not retained, allowing an owner lookup after another loader verifies
    the key.
    [[#1313], [#1315]]
 -  Fixed incoming requests failing to reach dispatchers when Mastodon decoded
    percent-encoded colons in path identifiers.  Generated URIs and HTTP
    signature verification retain their existing behavior.  [[#1325]]

[*Bun behind an HTTP proxy*]: https://fedify.dev/manual/deploy#bun-behind-an-http-proxy
[*HTTPS servers on non-default ports with Bun*]: https://fedify.dev/manual/deploy#https-servers-on-non-default-ports-with-bun
[GHSA-r48c-xx2h-fv4g]: https://github.com/fedify-dev/fedify/security/advisories/GHSA-r48c-xx2h-fv4g
[*Restricting outbound connections on Deno*]: https://fedify.dev/manual/deploy#restricting-outbound-connections-on-deno
[#1257]: https://github.com/fedify-dev/fedify/issues/1257
[#1313]: https://github.com/fedify-dev/fedify/issues/1313
[#1315]: https://github.com/fedify-dev/fedify/pull/1315
[#1322]: https://github.com/fedify-dev/fedify/pull/1322
[#1324]: https://github.com/fedify-dev/fedify/pull/1324
[#1325]: https://github.com/fedify-dev/fedify/pull/1325

### @fedify/cli

 -  Fixed `fedify nodeinfo` fetching remote page and favicon URLs that lead to
    private network addresses.  The command now skips the favicon when the
    page, icon, or a redirect points to a private address, while still showing
    the NodeInfo document.  Upgrade `@fedify/cli` to protect the machine
    running the command.  Reported by Zachariah Mithani.
    [[GHSA-cj5r-cw77-6gwp]]

[GHSA-cj5r-cw77-6gwp]: https://github.com/fedify-dev/fedify/security/advisories/GHSA-cj5r-cw77-6gwp

### @fedify/postgres

 -  `PostgresKvStore` no longer scans the entire table for expired entries
    after every write.  Cleanup now deletes up to 1,000 rows per batch,
    including across partitioned or inherited tables, with a delay between
    attempts that shortens after a full batch.  Store
    instances sharing a table do not sweep it concurrently. With a pooled
    client, writes no longer wait for cleanup, and a cleanup failure no longer
    fails the write. Caller-owned transactions and reserved connections still
    await cleanup and propagate its errors to avoid hiding a rollback.  Reads
    continue to exclude expired entries before physical deletion.
    [[#1308], [#1314]]
 -  Fixed `PostgresKvStore.set()` retaining an old creation time when
    replacing an existing key.  TTLs are now measured from the SQL statement
    clock on both insert and update, and expiration checks use that same clock
    inside caller-owned transactions. Replacing an expired value works before
    its row is physically deleted, and a replacement written with a zero TTL
    still reads as absent.
    [[#1308], [#1314]]

[#1308]: https://github.com/fedify-dev/fedify/issues/1308
[#1314]: https://github.com/fedify-dev/fedify/pull/1314

### @fedify/testing

 -  Fixed `createFederation()` ignoring `allowPrivateAddress: true`.  Received
    activities and federation-created contexts now use document loaders that
    allow local servers, so calls such as `follow.getActor()` can resolve
    localhost actors in inbox listeners.
    [[#1302], [#1306]]
 -  Fixed missing runtime dependencies in the npm package.  `@fedify/vocab`
    and `@js-temporal/polyfill` are now installed automatically so importing
    `@fedify/testing` works even when dependency hoisting is disabled on
    Node.js and Bun.
    [[#1305], [#1307]]

[#1302]: https://github.com/fedify-dev/fedify/issues/1302
[#1305]: https://github.com/fedify-dev/fedify/issues/1305
[#1306]: https://github.com/fedify-dev/fedify/pull/1306
[#1307]: https://github.com/fedify-dev/fedify/pull/1307

### @fedify/uri-template

 -  Added the `allowUnencodedColon` option to `Router.route()` for matching
    HTTP request paths containing decoded colons in variable values.  Exact
    matches take precedence, and matching remains strict by default.  [[#1325]]
 -  Reduced excessive routing work on paths containing many colons, including
    paths with invalid percent encoding.  Candidate traversal avoids repeated
    states, and matching rejects output that the template cannot produce while
    preserving route priority and colon compatibility.  [[#1325]]

### @fedify/vocab-runtime

 -  Fixed DNS rebinding bypassing the SSRF protection of
    `getDocumentLoader()` on Node.js and Bun.  Deno requires a separate
    deployment mitigation, described in the `@fedify/fedify` section above,
    and remains vulnerable without it.  The document loader resolved
    a hostname once to check that it was public, and then let `fetch()`
    resolve it again to connect.  On Node.js and Bun, connections are now
    made only to the addresses that passed the check.  The behavior of
    `allowPrivateAddress` is unchanged.  \[[GHSA-r48c-xx2h-fv4g]]
 -  Added [undici] `^7.30.1` as a dependency, which is used on Node.js to
    connect only to validated addresses.  \[[GHSA-r48c-xx2h-fv4g]]
 -  Documented that `validatePublicUrl()` only checks the addresses
    a hostname currently resolves to and does not pin the connection, so it
    alone does not prevent DNS rebinding.  \[[GHSA-r48c-xx2h-fv4g]]

[undici]: https://undici.nodejs.org/

### @fedify/webfinger

 -  Fixed DNS rebinding bypassing the SSRF protection of `lookupWebFinger()`
    on Node.js and Bun.  Deno requires a separate deployment mitigation,
    described in the `@fedify/fedify` section above, and remains vulnerable
    without it.  \[[GHSA-r48c-xx2h-fv4g]]


Version 2.3.14
--------------

Released on October 12, 2026.

### @fedify/fedify

 -  Fixed `getAuthenticatedDocumentLoader()` accepting URLs with a username
    or password.  Such URLs now throw `UrlError` before fetching on all
    runtimes, including redirect and alternate document targets, regardless
    of `allowPrivateAddress`.
    [[#1294], [#1295]]
 -  Fixed key ownership checks accepting another actor's document when
    resolving an actor ID.  When an actor ID redirected to, or directly
    served, the document of a different actor, keys listed by that other
    actor were attributed to the requested one, so an attacker whose actor
    document was reached through a victim's actor ID could sign activities
    that passed authentication as the victim's.  This affected HTTP
    Signatures, Linked Data Signatures, and Object Integrity Proofs.  Fetched
    actor documents are now accepted only when their `id` is exactly the
    requested actor ID.  \[[GHSA-8863-8468-7hq7]]
 -  As a consequence of the above fix, an actor whose ID redirects to
    a document with a different `id`, even on the same origin and for the
    same account, can no longer have its keys confirmed through that
    redirect.  Servers that normalize actor URLs should use the canonical
    actor ID, which responds without redirecting, as the `owner` or
    `controller` of their keys and as the `actor` of their activities.
    [[GHSA-8863-8468-7hq7]]
 -  The built-in `KvStore`-backed key cache now uses a new generation, so
    keys cached under the weaker check are fetched and verified again after
    upgrading.  Applications with a custom `KeyCache` implementation should
    clear it once when upgrading.  \[[GHSA-8863-8468-7hq7]]

### @fedify/vocab-runtime

 -  Fixed `getDocumentLoader()` accepting URLs with a username or password.
    Such URLs now throw `UrlError` before fetching on all runtimes, including
    redirect and alternate document targets, regardless of
    `allowPrivateAddress`.
    [[#1294], [#1295]]


Version 2.3.13
--------------

Released on October 11, 2026.

### @fedify/fedify

 -  Fixed `getAuthenticatedDocumentLoader()` skipping URL scheme validation
    when `allowPrivateAddress` was enabled.  Unsupported schemes such as
    `ftp:`, `file:`, and `data:` are now rejected with `UrlError` before
    fetching, including redirect and alternate document targets.
    HTTP(S) URLs with private addresses remain allowed.
    [[#1292], [#1293]]
 -  Fixed inboxes accepting signed activities whose IDs had a different origin
    from their actors.  Such deliveries now receive `401 Unauthorized` before
    they can supply trusted embedded objects or reserve the genuine activity's
    idempotency entry.  Queued and manually routed activities apply the same
    origin check.  \[[GHSA-4qhx-hhwf-8685]]

### @fedify/cli

 -  Fixed `fedify webfinger` ignoring `-p`/`--allow-private-address` and the
    `webfinger.allowPrivateAddress` configuration setting, preventing lookups
    against local development servers even with an explicit opt-in.  Private
    addresses remain blocked by default.
    [[#1274], [#1276]]

[#1274]: https://github.com/fedify-dev/fedify/issues/1274
[#1276]: https://github.com/fedify-dev/fedify/pull/1276

### @fedify/elysia

 -  Fixed federation endpoints returning `404 Not Found` instead of
    `406 Not Acceptable` when the application cannot handle a request with an
    unsupported `Accept` header.  Application responses, including explicit
    404s, are preserved.  The fallback includes `Vary: Accept`.
    [[#1277], [#1280]]

### @fedify/express

 -  Fixed federation endpoints returning `404 Not Found` instead of
    `406 Not Acceptable` when the application cannot handle a request with an
    unsupported `Accept` header.  Application responses, including explicit
    404s, are preserved.  The fallback includes `Vary: Accept`.
    [[#1277], [#1280]]

### @fedify/hono

 -  Fixed federation endpoints returning `404 Not Found` instead of
    `406 Not Acceptable` when the application cannot handle a request with an
    unsupported `Accept` header.  Application responses, including explicit
    404s, are preserved.  Matched application routes and downstream wildcard
    middleware retain their 404 responses, even when they delegate to Hono's
    default not-found handler.  The fallback includes `Vary: Accept`.
    [[#1277], [#1280]]

### @fedify/koa

 -  Fixed federation endpoints returning `404 Not Found` instead of
    `406 Not Acceptable` when the application cannot handle a request with an
    unsupported `Accept` header.  Application responses, including explicit
    404s, are preserved.  The fallback includes `Vary: Accept`.
    [[#1277], [#1280]]

### @fedify/nestjs

 -  Fixed federation endpoints returning `404 Not Found` instead of
    `406 Not Acceptable` when the application cannot handle a request with an
    unsupported `Accept` header.  Application responses, including explicit
    404s, are preserved.  The fallback includes `Vary: Accept`.
    [[#1277], [#1280]]

### @fedify/nuxt

 -  Fixed deferred `406 Not Acceptable` responses becoming 404 when no
    application route or Nuxt page could serve a representation.  Renderer
    404s are now converted back to 406 before Nitro's error handler runs,
    so these responses do not reach Nitro's error handler or error hooks.
    Deliberate 404s from matched server routes are preserved.
    [[#1278], [#1279]]

### @fedify/solidstart

 -  Fixed deferred `406 Not Acceptable` responses becoming 404 when an
    application returned a `Response` with status 404, returned no response,
    or threw a 404 error.  Responses with other statuses are preserved.  The
    406 is restored for buffered 404 responses before headers are sent;
    responses whose headers have already been sent cannot be changed.  Thrown
    errors still reach Nitro's error hooks.
    [[#1278], [#1279]]

### @fedify/vocab-runtime

 -  Fixed `getDocumentLoader()` skipping URL scheme validation when
    `allowPrivateAddress` was enabled.  Unsupported schemes such as `ftp:`,
    `file:`, and `data:` are now rejected with `UrlError` before fetching,
    including redirect and alternate document targets.  HTTP(S) URLs with
    private addresses remain allowed.
    [[#1292], [#1293]]


Version 2.3.12
--------------

Released on October 9, 2026.

### @fedify/fedify

 -  Fixed signature verification throwing an exception when a remote actor
    supplied a malformed JSON-LD context or its context could not be fetched.
    These requesters are now treated as unverifiable.
    [[#1267], [#1270]]

### @fedify/backfill

 -  Fixed conversation backfill skipping posts in paginated context and replies
    collections.  Backfill now follows the first and subsequent pages while
    respecting traversal limits, and retains posts already found if a page
    cannot be loaded.  [[#1248], [#1256] by Jiwon Kwon\]
 -  Fixed conversation backfill stopping when the context collection loader
    failed.  Failed context loads are now skipped so later configured strategies
    can still find accessible posts.  Cancellation and interval configuration
    errors continue to propagate.  [[#1249], [#1258] by Jiwon Kwon\]

### @fedify/cfworkers

 -  Fixed npm refusing to install `@fedify/cfworkers` alongside
    `@cloudflare/workers-types` 5.x, which recent versions of Wrangler
    require, unless `--legacy-peer-deps` or an override was used.  The peer
    dependency on `@cloudflare/workers-types` now accepts both 4.x and 5.x,
    so you can drop such workarounds.
    [[#1255], [#1260]]

### @fedify/express

 -  Fixed asynchronous `contextDataFactory` and `federation.fetch()` failures
    being left as unhandled rejections in the Express integration.  Errors
    that occur before Fedify passes the request to the next middleware now
    reach Express error-handling middleware, so applications can send their
    usual error response.
    [[#1244], [#1261]]

### @fedify/postgres

 -  Fixed `PostgresMessageQueue` remaining unusable after a transient
    initialization failure.  Later calls now retry initialization, so the same
    queue instance can recover when the database becomes available again.
    [[#1268], [#1271]]


Version 2.3.11
--------------

Released on October 5, 2026.

### @fedify/fedify

 -  Fixed cached signing-key fetch failures losing their error types, URLs,
    failure reasons, and cause details, so applications can classify failures
    consistently before and after caching.
    [[#1168], [#1237] by Junghoon Ban\]

### @fedify/vocab

 -  Fixed language-tagged strings and `Link.hreflang` values with extended
    language subtags being dropped or rejected.  Tags such as `zh-YUE`, which
    Mastodon uses for Cantonese posts, are now accepted and parsed into their
    canonical form (`yue`).  Unmodified objects still re-emit the original
    tag through the cached JSON-LD document, but objects serialized afresh
    use the canonical tag.
    [[#1229], [#1231]]
 -  Fixed shared property arrays in vocabulary objects so dereferencing a
    clone no longer changes its source's properties or serialization.
    Constructors and `clone()` also copy supplied plural-value arrays,
    allowing frozen arrays and preventing changes to the caller's arrays.
    Nested objects and URLs retain their identity.
    [[#1207], [#1208]]

### @fedify/vocab-runtime

 -  Added the [FEP-22cd] context to the preloaded JSON-LD contexts.  The default
    document loader now resolves <https://w3id.org/fep/22cd> locally, so
    transient Codeberg Pages outages no longer prevent otherwise valid inbound
    documents with translation metadata from being parsed or verified.
    [[#1214], [#1227]]
 -  Added the [FEP-6757] context to the preloaded JSON-LD contexts.  The default
    document loader now resolves <https://w3id.org/fep/6757> locally, so
    transient Codeberg Pages outages no longer prevent otherwise valid inbound
    documents from being parsed or verified.
    [[#1211], [#1216]]
 -  Fixed the `LanguageString` constructor throwing a `RangeError` for
    language tags with extended language subtags, such as `zh-YUE`.  It now
    stores their canonical form (`yue`) as its `locale`.
    [[#1229], [#1231]]
 -  Fixed the preloaded Mastodon context treating `attributionDomains` values
    as IRIs instead of plain domain name strings.  Values now expand as string
    literals and remain arrays when compacted, matching Mastodon's context.
    [[#1233], [#1235]]

[#1214]: https://github.com/fedify-dev/fedify/issues/1214
[#1227]: https://github.com/fedify-dev/fedify/pull/1227

### @fedify/vocab-tools

 -  Fixed generated constructors and `clone()` methods to copy property
    arrays, preventing a clone's remote lookups from changing its source and
    preserving arrays supplied by callers.
    [[#1207], [#1208]]
 -  Fixed generated vocabulary code rejecting language tags with extended
    language subtags, such as `zh-YUE`, in language-tagged strings and
    `fedify:langTag` values.  Code generated by this version requires
    a release of *@fedify/vocab-runtime* that includes this fix.
    [[#1229], [#1231]]


Version 2.3.10
--------------

Released on September 30, 2026.

### @fedify/fedify

 -  Fixed `Context.routeActivity()` passing the caller's unverified document to
    inbox queues and forwarding after verifying a fetched activity.  Queued
    listeners and forwarding now use the verified activity's document.
    [[GHSA-39gj-rchc-q5m3]]
 -  Fixed custom collections named with symbols so they can be served and
    parsed, including ordered collections and pages.  Applications using
    symbol names no longer need to replace them with strings.
    [[#1144], [#1173]]

[GHSA-39gj-rchc-q5m3]: https://github.com/fedify-dev/fedify/security/advisories/GHSA-39gj-rchc-q5m3
[#1144]: https://github.com/fedify-dev/fedify/issues/1144
[#1173]: https://github.com/fedify-dev/fedify/pull/1173

### @fedify/cfworkers

 -  Fixed `WorkersKvStore` treating stored `null` values as missing keys when
    reading or listing.  Applications can now store and retrieve `null`
    without losing it.
    [[#1175], [#1181]]

[#1175]: https://github.com/fedify-dev/fedify/issues/1175
[#1181]: https://github.com/fedify-dev/fedify/pull/1181

### @fedify/denokv

 -  Fixed `DenoKvStore` treating stored `null` values as missing keys when
    reading, listing, or comparing values.  Applications can now store and
    retrieve `null` without losing it.
    [[#1175], [#1181]]

### @fedify/lint

 -  Fixed `outbox-listener-delivery-required` treating a delivery function
    installed by an uncalled or late local setup helper as delivered.  The rule
    now considers a direct setup call before the installed function is used.
    [[#1126], [#1174]]

[#1126]: https://github.com/fedify-dev/fedify/issues/1126
[#1174]: https://github.com/fedify-dev/fedify/pull/1174


Version 2.3.9
-------------

Released on September 29, 2026.

### @fedify/fedify

 -  DNS failures during initial inbox validation now record failed delivery
    metrics, matching DNS failures during redirect validation.  Both paths
    count toward the outbox circuit breaker, including DNS lookups that
    return no usable IP addresses.  Private-address rejections retain their
    existing behavior. [[#1055]]
 -  Fixed an unhandled error when a POST request has multiple RFC 9421
    signatures covering `Content-Digest` and an earlier signature fails.
    Verification now reads the body once, allowing later valid signatures
    to be accepted and invalid requests to receive `401 Unauthorized`.
    [[#1108], [#1128]]
 -  Fixed `getAuthenticatedDocumentLoader()` and `getNodeInfo()` logging
    hostnames that fail to resolve as if they had been blocked for pointing
    at a private address, which could send operators looking for an SSRF
    attempt when a remote instance was simply gone.  These failures are now
    logged as “DNS lookup failed for {url}”: at the debug level by
    `getAuthenticatedDocumentLoader()`, and at the error level by
    `getNodeInfo()`, as with its other network failures.
    [[#1062], [#1065]]
 -  Fixed `getAuthenticatedDocumentLoader()` following unbounded chains of
    alternate document links, which could exhaust resources during remote key
    and document resolution.  Alternate links now share the 20-hop limit and
    loop detection with HTTP redirects, and preserve the caller's cancellation
    signal.  \[[GHSA-97w4-f4rq-mgqm] by Adel Zaitri\]
 -  Fixed malformed activity URLs causing an unhandled error on Cloudflare
    Workers instead of a `400 Bad Request` response.
    [[#1115], [#1121]]
 -  Fixed outbound delivery raising `UrlError` instead of `FetchError` when
    resolving an inbox or redirect hostname fails or returns no usable IP
    addresses.  Applications can now distinguish these network failures from
    disallowed destinations; the original error is preserved in `cause`.
    [[#1055], [#1060] by Jiwon Kwon\]

[GHSA-97w4-f4rq-mgqm]: https://github.com/fedify-dev/fedify/security/advisories/GHSA-97w4-f4rq-mgqm
[#1055]: https://github.com/fedify-dev/fedify/issues/1055
[#1060]: https://github.com/fedify-dev/fedify/pull/1060
[#1062]: https://github.com/fedify-dev/fedify/issues/1062
[#1065]: https://github.com/fedify-dev/fedify/pull/1065
[#1108]: https://github.com/fedify-dev/fedify/issues/1108
[#1115]: https://github.com/fedify-dev/fedify/issues/1115
[#1121]: https://github.com/fedify-dev/fedify/pull/1121
[#1128]: https://github.com/fedify-dev/fedify/pull/1128

### @fedify/cli

 -  Fixed `fedify lookup` suggesting authorized fetch when a DNS URL validation
    error reaches its error handler.  The hint now suggests checking the
    hostname and network connectivity, and distinguishes DNS failures from
    private-address rejections. [[#1064]]
 -  The `fedify lookup` command now reports HTTP, DNS, and parsing failures
    instead of suggesting authorized fetch for every failure.  It only suggests
    `-a`/`--authorized-fetch` for unsigned object requests that return HTTP 401,
    403, or 404.  Failed lookups retain successful results from other URLs, and
    request timeouts report the `-T`/`--timeout` guidance.
    [[#1063], [#1116]]

[#1063]: https://github.com/fedify-dev/fedify/issues/1063
[#1064]: https://github.com/fedify-dev/fedify/issues/1064
[#1116]: https://github.com/fedify-dev/fedify/pull/1116

### @fedify/express

 -  Fixed `integrateFederation()` breaking the request bodies of routes that
    Fedify does not handle.  The middleware started reading the body of every
    non-`GET` request before Fedify decided whether the route was its own, so
    a body parser mounted after it could receive a truncated body or wait
    forever.  Small bodies usually got through, which is why the problem
    tended to show up only with large ones, such as long posts submitted to
    an application's own API.  The middleware now reads the body only when
    Fedify handles the request.  If you limited the middleware to federation
    paths to work around this, you can remove that workaround.
    [[#1059], [#1061], [#1068]]

[#1059]: https://github.com/fedify-dev/fedify/issues/1059
[#1061]: https://github.com/fedify-dev/fedify/pull/1061
[#1068]: https://github.com/fedify-dev/fedify/pull/1068

### @fedify/fastify

 -  Fixed the plugin failing every request with a body on Node.js.  Building
    the `Request` for Fedify threw
    `RequestInit: duplex option is required when sending a body.`, so every
    `POST` or `PUT` got a 500 response, including activities delivered to the
    inbox.
    [[#1059], [#1061]]
 -  Fixed the plugin breaking the request bodies of routes that Fedify does
    not handle.  The plugin started reading the body of every non-`GET`
    request in its `onRequest` hook, before Fedify decided whether the route
    was its own.  On Deno, which does not require the `duplex` option,
    Fastify's own parsing of a large body could then hang.  The plugin now
    reads the body only when Fedify handles the request.
    [[#1059], [#1061], [#1068]]

### @fedify/koa

 -  Fixed `createMiddleware()` breaking the request bodies of routes that
    Fedify does not handle.  The middleware started reading the body of every
    non-`GET` request before Fedify decided whether the route was its own, so
    a body parser mounted after it could receive a truncated body or wait
    forever.  Small bodies usually got through, which is why the problem
    tended to show up only with large ones, such as long posts submitted to
    an application's own API.  The middleware now reads the body only when
    Fedify handles the request.  If you limited the middleware to federation
    paths to work around this, you can remove that workaround.
    [[#1059], [#1061], [#1068]]

### @fedify/lint

 -  Fixed `outbox-listener-delivery-required` reporting a warning when an outbox
    listener delegates delivery to a helper declared in the same file.  Called
    helpers are now followed through function declarations, function bindings,
    and object-literal methods, including recursive helper calls.  Helpers
    imported from other files are not analyzed.
    [[#1054], [#1103]]

[#1054]: https://github.com/fedify-dev/fedify/issues/1054
[#1103]: https://github.com/fedify-dev/fedify/pull/1103

### @fedify/postgres

 -  Fixed `PostgresKvStore` rejecting `null` values with a PostgreSQL constraint
    error.  Callers can now store JSON `null`.
    [[#1042], [#1056]]
 -  Fixed `PostgresMessageQueue.listen()` returning before `UNLISTEN` finished
    after aborting.  Awaiting the listener now waits for subscription cleanup
    before the SQL client can be closed.  Cleanup errors are logged instead of
    becoming unhandled rejections.
    [[#1081], [#1089]]

[#1042]: https://github.com/fedify-dev/fedify/issues/1042
[#1056]: https://github.com/fedify-dev/fedify/pull/1056
[#1081]: https://github.com/fedify-dev/fedify/issues/1081
[#1089]: https://github.com/fedify-dev/fedify/pull/1089

### @fedify/testing

 -  Fixed mock actor, object, and collection dispatcher setters returning the
    federation instead of the setters object, which caused chained settings
    to fail with a `TypeError`.  Settings can now be chained as with a real
    federation.
    [[#1098], [#1127]]

[#1098]: https://github.com/fedify-dev/fedify/issues/1098
[#1127]: https://github.com/fedify-dev/fedify/pull/1127

### @fedify/vocab

 -  Fixed parsing a `Note`, `Article`, `ChatMessage`, or `Question` throwing
    `TypeError: Invalid URL` when the sender's JSON-LD context declared
    `_misskey_quote`, `quoteUri`, or `quoteUrl` with `"@type": "@id"`, as
    Misskey-compatible servers do.  Such terms expand to a node carrying `@id`
    rather than `@value`, and only `@value` was read.  A quote URL that cannot
    be parsed at all, such as an inlined quote object without an `id`, is now
    ignored instead of failing the whole object, and ATProto `at://` quote
    URLs are accepted.
    [[#1015], [#1043] by Jang Hanarae\]
 -  Fixed `suppressError: true` being ignored when vocabulary accessors parsed
    embedded JSON-LD values.  Malformed values are now skipped by iterators or
    returned as `null` by singular accessors; calls without suppression continue
    to throw.
    [[#937], [#1136]]

[#937]: https://github.com/fedify-dev/fedify/issues/937
[#1015]: https://github.com/fedify-dev/fedify/issues/1015
[#1043]: https://github.com/fedify-dev/fedify/pull/1043
[#1136]: https://github.com/fedify-dev/fedify/pull/1136

### @fedify/vocab-runtime

 -  Added `UrlError.reason` to distinguish DNS resolution failures (`"dns"`)
    from disallowed URLs (`"disallowed"`) without inspecting error messages
    or `cause`.  Existing constructor calls default to `"disallowed"`.
    [[#1055], [#1060] by Jiwon Kwon\]
 -  Added the [FEP-7aa9] context to the preloaded JSON-LD contexts.  The default
    document loader now resolves <https://w3id.org/fep/7aa9> locally, so
    transient Codeberg Pages outages no longer prevent otherwise valid inbound
    documents from being parsed or verified.
    [[#1078], [#1079]]
 -  Fixed `getDocumentLoader()` following unbounded chains of alternate document
    links, which could exhaust resources during remote key and document
    resolution.  Alternate links now share the 20-hop limit and loop detection
    with HTTP redirects, and preserve the caller's cancellation signal.
    [[GHSA-97w4-f4rq-mgqm] by Adel Zaitri\]
 -  Fixed `getDocumentLoader()` logging hostnames that fail to resolve as
    “Disallowed private URL” errors, as if they had been blocked for pointing
    at a private address.  These failures are now logged as “DNS lookup
    failed for {url}” at the debug level, and the thrown `UrlError` is
    unchanged.  [[#1062]]

[#1078]: https://github.com/fedify-dev/fedify/issues/1078
[#1079]: https://github.com/fedify-dev/fedify/pull/1079

### @fedify/vocab-tools

 -  Fixed generated decoders for properties whose range is `fedify:url`
    reading only literal (`@value`) values, so an IRI-valued (`@id`) value
    made them throw `TypeError: Invalid URL`.  They now read both forms,
    accept ATProto `at://` URIs, and skip a value that cannot be parsed
    instead of throwing.
    [[#1015], [#1043] by Jang Hanarae\]
 -  Fixed generated vocabulary accessors ignoring `suppressError: true` when
    parsing embedded JSON-LD values.  Generated iterators now skip malformed
    values, and singular accessors return `null`; calls without suppression
    continue to throw.
    [[#937], [#1136]]

### @fedify/webfinger

 -  Fixed `lookupWebFinger()` logging hostnames that fail to resolve as
    “Invalid URL for WebFinger resource descriptor” errors.  These failures
    are now logged as “DNS lookup failed for {url}” at the debug level.
    `lookupWebFinger()` still returns `null` in this case.
    [[#1062]]


Version 2.3.8
-------------

Released on September 22, 2026.

### @fedify/fedify

 -  Fixed the inbox accepting activities from any actor at all.  Fedify
    verified the signature on an incoming delivery, but took the signing key's
    own word for whom it belonged to: the `owner` of a `CryptographicKey` and
    the `controller` of a `Multikey` were believed as served, even though the
    key document and the claim inside it come from the same host.  Anyone with
    an ordinary HTTP server could therefore have an activity accepted as
    coming from any actor in the world, whether or not that actor existed.
    All three inbound authentication paths were affected—HTTP Signatures,
    Linked Data Signatures, and Object Integrity Proofs—and the latter two
    require no HTTP signature on the request at all.  A key's claimed owner is
    now resolved and has to link back to the key before the key is usable, and
    a key that names no owner of its own is attributed to the actor whose
    document carried it.  \[[GHSA-q9f8-5hc7-898f]]
 -  Fixed `getKeyOwner()`, and therefore `Context.getSignedKeyOwner()`,
    accepting a key document dressed up as another origin's actor document.
    A host that served a key could describe itself as any actor and list the
    key as that actor's own, which let an attacker pass an authorized fetch
    under a borrowed identity and read whatever access control had reserved
    for it.  Only the origin that serves an actor id can now speak for it.
    [[GHSA-q9f8-5hc7-898f]]
 -  Public keys cached before this release are no longer read back, since the
    owner recorded in them was never verified.  Applications using the
    built-in key cache need no action; those passing a custom `KeyCache`
    implementation to `verifyRequest()`, `verifyJsonLd()`, or `verifyObject()`
    should discard its contents once on upgrade.  \[[GHSA-q9f8-5hc7-898f]]
 -  Fixed an SSRF vulnerability in outbound activity delivery that allowed inbox
    URLs and redirects to target private network addresses.  Delivery now checks
    each destination unless `allowPrivateAddress` is explicitly enabled for
    local testing.  \[[GHSA-f59r-8gcj-68f2]]
 -  Fixed unbounded reads of authenticated documents, NodeInfo responses, and
    inbox bodies that could exhaust memory.  JSON bodies are now limited to 16
    MiB.  Oversized inbox requests receive `413 Content Too Large`.
    [[GHSA-mc44-6cfg-2v6w]]

[GHSA-q9f8-5hc7-898f]: https://github.com/fedify-dev/fedify/security/advisories/GHSA-q9f8-5hc7-898f
[GHSA-f59r-8gcj-68f2]: https://github.com/fedify-dev/fedify/security/advisories/GHSA-f59r-8gcj-68f2
[GHSA-mc44-6cfg-2v6w]: https://github.com/fedify-dev/fedify/security/advisories/GHSA-mc44-6cfg-2v6w

### @fedify/redis

 -  Fixed `RedisKvStore.set()` failing when the `ttl` option was not a whole
    number of seconds.  The duration was handed to Redis `SETEX` unchanged, and
    `SETEX` takes only whole seconds, so the write was rejected with
    `ERR value is not an integer or out of range` instead of being stored with
    a rounded expiry.  The TTL is now rounded up to the next whole second.  A
    zero or negative duration, which `SETEX` also rejects, now stores the value
    for one second, the shortest expiry that command can express.  The
    one-second granularity is `SETEX`'s rather than Redis's; `SET` with `PX`
    supports millisecond expiries.
    [[#1028], [#1034] by Heewon Chae\]

[#1028]: https://github.com/fedify-dev/fedify/issues/1028
[#1034]: https://github.com/fedify-dev/fedify/issues/1034

### @fedify/vocab-runtime

 -  Fixed unbounded reads of remote JSON-LD and HTML documents that could
    exhaust memory.  JSON responses are now limited to 16 MiB after
    decompression; HTML discovery is limited to 1 MiB.  \[[GHSA-mc44-6cfg-2v6w]]

### @fedify/webfinger

 -  Fixed unbounded reads of WebFinger descriptors that could exhaust memory.
    Responses are now limited to 16 MiB after decompression; oversized
    responses return `null`.  \[[GHSA-mc44-6cfg-2v6w]]


Version 2.3.7
-------------

Released on September 15, 2026.

### @fedify/postgres

 -  Fixed `PostgresKvStore` storing values as JSONB strings rather than JSONB
    objects when it was constructed with the `initialized: true` option.  The
    option skipped the driver's JSON serialization probe along with the table's
    schema DDL, so every value was serialized twice and every later read of the
    row returned a string, including reads from a store that never passed the
    option.  The option now skips only the DDL.
    [[#1031], [#1033] by Heewon Chae\]
 -  Fixed `PostgresMessageQueue` storing messages as JSONB strings rather than
    JSONB objects when it was constructed with the `initialized: true` option.
    The option skipped the driver's JSON serialization probe along with the
    table's schema DDL, so every message was serialized twice and a listener
    received a string with no recognizable task type, silently dropping the
    queued work.  The option now skips only the DDL.
    [[#1014], [#1032] by Heewon Chae\]

[#1014]: https://github.com/fedify-dev/fedify/issues/1014
[#1031]: https://github.com/fedify-dev/fedify/issues/1031
[#1032]: https://github.com/fedify-dev/fedify/issues/1032
[#1033]: https://github.com/fedify-dev/fedify/issues/1033


Version 2.3.6
-------------

Released on August 23, 2026.

### @fedify/fedify

 -  Fixed some public relay subscription requests being rejected by
    implementations that compare `Follow.object` as a plain URL without JSON-LD
    expansion.  The Public collection in relay `Follow` activities is now
    serialized as its full ActivityStreams URI instead of a compact IRI.
    [[#998], [#1008] by Jiwon Kwon\]

[#998]: https://github.com/fedify-dev/fedify/issues/998
[#1008]: https://github.com/fedify-dev/fedify/pull/1008

### @fedify/cli

 -  Added a permanent removal warning to the `fedify init` command for Linux
    and other Unix-like system users before deleting existing content in the
    project directory.
    [[#989], [#997] by Jungmin Yoon\]

[#989]: https://github.com/fedify-dev/fedify/issues/989
[#997]: https://github.com/fedify-dev/fedify/pull/997

### @fedify/init

 -  Added permanent removal warning for Linux or other UNIX-like system users
    before delete the existing content in the project directory.
    [[#989], [#997] by Jungmin Yoon\]

### @fedify/lint

 -  Fixed `@fedify/lint` actor property requirement rules reporting false
    positives when an actor dispatcher returns `null` for an actor that was not
    found.  Non-null actor returns are still checked for the configured
    properties.  [[#974]]

[#974]: https://github.com/fedify-dev/fedify/issues/974

### @fedify/vocab-runtime

 -  Added the [Controlled Identifiers v1.0] context to the preloaded JSON-LD
    contexts.  The default document loader now resolves
    <https://www.w3.org/ns/cid/v1> locally, so transient W3C outages no longer
    prevent otherwise valid inbound documents from being parsed or verified.
    [[#932]]

[Controlled Identifiers v1.0]: https://www.w3.org/TR/cid-1.0/
[#932]: https://github.com/fedify-dev/fedify/issues/932


Version 2.3.5
-------------

Released on August 22, 2026.

### @fedify/fedify

 -  Fixed a remotely triggerable denial-of-service vulnerability where the
    outbound delivery circuit breaker, when configured with a custom `failure`
    policy without an explicit `stateTtl`, stored per-host state in the
    configured key–value store without any expiry.  A remote attacker could
    accumulate unbounded permanent records—one per distinct inbox
    `host:port`—by advertising inbox URLs that fail delivery, gradually
    exhausting storage.  Custom failure policies now derive a default
    `stateTtl` of `recoveryDelay` plus `heldActivityTtl` (7 days 30 minutes
    with the default values), and the automatic upgrade sweep on CAS-backed
    stores now stamps a TTL on circuit state that earlier 2.3 releases wrote
    without one, including state written by custom policies on 2.3.2–2.3.4.
    Set `stateTtl` explicitly if your custom policy needs its failure history
    retained for a different length of time.  \[[CVE-2026-69132]]
 -  Fixed a server-side request forgery (SSRF) vulnerability in authenticated
    document loaders, where an otherwise public document URL could redirect a
    signed request to a loopback, link-local, or private address.  Redirect
    targets are now validated before they are fetched, while the explicit
    `allowPrivateAddress` option continues to permit private addresses.
    [[CVE-2026-77632] by Jace\]
 -  Standalone key documents whose `id` differs from the requested key URL are
    now rejected instead of being cached under the wrong URL.
    [[#963], [#980] by Junseok Oh\]

[CVE-2026-69132]: https://github.com/fedify-dev/fedify/security/advisories/GHSA-fx98-wc5v-jrg5
[CVE-2026-77632]: https://github.com/fedify-dev/fedify/security/advisories/GHSA-cxc3-7q96-6cpx
[#963]: https://github.com/fedify-dev/fedify/issues/963
[#980]: https://github.com/fedify-dev/fedify/pull/980

### @fedify/elysia

 -  Fixed duplicate response headers on Elysia 1.4.18 and earlier, which
    append both `set.headers` and the returned `Response`'s own headers
    without deduplication.  The `fedify()` plugin no longer sets the headers
    in both places.
    [[#970], [#972] by Kyujin Lim\]

[#970]: https://github.com/fedify-dev/fedify/issues/970
[#972]: https://github.com/fedify-dev/fedify/pull/972

### @fedify/vocab-runtime

 -  Added the [FEP-ef61] context to preloaded JSON-LD contexts.  The
    <https://w3id.org/fep/ef61> URL redirects to a Codeberg Pages host which
    suffers recurring outages; during one, JSON-LD expansion of any document
    referencing this URL fails before application handlers can run.
    [[#982], [#928]]
 -  Changed `miscellany` context to match public version 1.0.1,
    which fixes a bug with re-compacting Mastodon and similar content using
    `boolean` flags (`manuallyApprovesFollowers`, `sensitive`).
    [[#1002], [#1003] by Evan Prodromou\]

[#982]: https://github.com/fedify-dev/fedify/issues/982
[#1002]: https://github.com/fedify-dev/fedify/issues/1002
[#1003]: https://github.com/fedify-dev/fedify/pull/1003


Version 2.3.4
-------------

Released on July 29, 2026.

### @fedify/vocab-runtime

 -  Added <https://purl.archive.org/miscellany> (the
    [SWICG ActivityPub Miscellaneous Terms] context, referenced by every Bridgy
    Fed activity) to preloaded JSON-LD contexts.  The context is served through
    purl.archive.org, which suffers recurring outages; during one, JSON-LD
    expansion of any activity referencing this URL fails before application
    handlers can run. [[#965] by Michael Barrett]

[SWICG ActivityPub Miscellaneous Terms]: https://swicg.github.io/miscellany/
[#965]: https://github.com/fedify-dev/fedify/issues/965


Version 2.3.3
-------------

Released on July 19, 2026.

### @fedify/vocab-runtime

 -  Fixed document loaders rejecting public URLs backed by CNAMEs on
    Cloudflare Workers.  `validatePublicUrl()` now ignores non-IP aliases
    returned alongside DNS lookup results while continuing to validate every
    resolved IP address, and rejects lookups that return no IP addresses.
    [[#956], [#957] by SJang1]

[#956]: https://github.com/fedify-dev/fedify/issues/956
[#957]: https://github.com/fedify-dev/fedify/pull/957

### @fedify/cfworkers

 -  Fixed `WorkersMessageQueue.enqueueMany()` failing when the given messages
    exceeded Cloudflare Queues' batch limits of 100 messages or 256 KB per
    batch, which could happen when delivering activities to a large audience.
    The method now estimates the serialized size of each message and splits
    the messages into multiple `sendBatch()` calls that stay within the
    limits.  [[#958], [#960] by SJang1]

[#958]: https://github.com/fedify-dev/fedify/issues/958
[#960]: https://github.com/fedify-dev/fedify/pull/960


Version 2.3.2
-------------

Released on July 15, 2026.

### @fedify/fedify

 -  Fixed a server-side request forgery (SSRF) vulnerability in the
    `getNodeInfo()` function and the `Context.lookupNodeInfo()` method, where
    the NodeInfo document URL advertised in a remote server's
    `/.well-known/nodeinfo` response was fetched without checking that it
    points to a public address.  A malicious server could direct the link to
    a loopback, link-local, or private address—or to a `data:` URL—causing
    Fedify to fetch internal resources and return their contents to the
    caller.  Both requests, including any redirect hops, are now validated
    against private and non-public addresses, consistent with the protections
    already applied to WebFinger lookups and the built-in document loader.
    [[CVE-2026-62857]]

 -  Fixed custom collection dispatchers registered through
    `FederationBuilder.setCollectionDispatcher()` and
    `setOrderedCollectionDispatcher()` returning `404 Not Found` after
    `build()`.  `build()` now copies the collection callbacks and item types
    onto the built federation, so the registered routes dispatch their
    collections instead of being treated as unknown routes.
    [[#849], [#851] by ChanHaeng Lee]

 -  Fixed the outbound delivery circuit breaker retaining per-host state in the
    configured key–value store forever when a remote host never recovered.
    Circuit breaker state now receives a TTL on writes made with the default
    failure policy, custom failure policies can opt in with the new `stateTtl`
    option, and stale state written by earlier 2.3 releases is cleared
    automatically on CAS-backed stores after upgrade, with another sweep after a
    grace window to cover rolling deployments.  [[#916], [#917]]

 -  Fixed split-origin WebFinger responses for `acct:` aliases on the web
    origin host.  When a local actor is queried through the server-origin
    `acct:` alias, Fedify now returns the canonical handle-host `acct:` URI as
    the JRD `subject` and keeps the queried `acct:` URI in `aliases`.
    [[#920], [#921]]

 -  Fixed the npm package published by CI/CD so it includes the Fedify agent
    skill at *skills/fedify/SKILL.md*.  The package metadata already advertised
    the skill, and local `pnpm pack` builds included it, but the automated
    npm publish artifact skipped the `prepack` step that materializes the
    symlinked skill directory before packing.

[CVE-2026-62857]: https://github.com/fedify-dev/fedify/security/advisories/GHSA-hqph-j65v-8cq5
[#849]: https://github.com/fedify-dev/fedify/issues/849
[#851]: https://github.com/fedify-dev/fedify/pull/851
[#916]: https://github.com/fedify-dev/fedify/issues/916
[#917]: https://github.com/fedify-dev/fedify/pull/917
[#920]: https://github.com/fedify-dev/fedify/issues/920
[#921]: https://github.com/fedify-dev/fedify/pull/921

### @fedify/vocab

 -  Fixed Activity Vocabulary parsing so malformed language tags in remote
    JSON-LD language maps no longer abort parsing with a `RangeError`.  Fedify
    now ignores only the malformed language-tagged value and continues parsing
    the rest of the object.  [[#847], [#848]]

[#847]: https://github.com/fedify-dev/fedify/issues/847
[#848]: https://github.com/fedify-dev/fedify/pull/848

### @fedify/cli

 -  Fixed `fedify nodeinfo` choosing SVG favicons whose filenames use
    uppercase `.SVG` extensions or include query strings or fragments.  The
    command now ignores those SVG favicon links and falls back to
    `/favicon.ico` before rendering terminal art.
    [[#891], [#918] by Junghoon Ban]

[#891]: https://github.com/fedify-dev/fedify/issues/891
[#918]: https://github.com/fedify-dev/fedify/pull/918


Version 2.3.1
-------------

Released on June 27, 2026.

### @fedify/fedify

 -  Fixed outbound activity delivery aborting when Linked Data Signatures
    creation fails during JSON-LD canonicalization.  Fedify now logs the
    signing failure and continues delivery without the Linked Data Signature
    for JSON-LD processing failures, while still surfacing key, configuration,
    and programming errors from signing.  [[#824], [#842] by Lee ByeongJun]

 -  Fixed inbox verification crashing when a remote actor document contains a
    malformed `publicKey` entry.  Fedify now treats the malformed key as a
    failed key lookup so HTTP Signatures verification fails normally instead of
    returning a server error.  [[#825], [#844] by Lee ByeongJun]

[#824]: https://github.com/fedify-dev/fedify/issues/824
[#825]: https://github.com/fedify-dev/fedify/issues/825
[#842]: https://github.com/fedify-dev/fedify/pull/842
[#844]: https://github.com/fedify-dev/fedify/pull/844


Version 2.3.0
-------------

Released on June 25, 2026.

### @fedify/fedify

 -  Added `mapActorAlias()` method to `ActorCallbackSetters` interface to
    support fixed-path actor dispatchers.  This is useful for exposing a
    single, instance-level actor at a fixed path, such as `/actor` for a relay
    or `/bot` for a bot, without leaking a sentinel identifier into the actor's
    URI. [[#752], [#753]]

 -  Added optional `MessageQueue.getDepth()` support, using the new
    `MessageQueueDepth` return type, for reporting queue backlog depth.
    `InProcessMessageQueue` can now report queued messages, including ready
    and delayed counts, and `ParallelMessageQueue` delegates depth reporting
    to its wrapped queue when supported.  [[#735], [#748]]

 -  Added OpenTelemetry metrics for ActivityPub delivery attempts, permanent
    delivery failures, inbox listener processing duration, and HTTP Signature
    verification failures.  Applications can pass the new `meterProvider`
    option to `createFederation()`, and `Context.meterProvider` exposes the
    provider available to request, inbox, and outbox code.
    [[#316], [#619], [#755]]

 -  Added the `activitypub.delivery.failed` span event to queued outbox
    delivery spans so retry and permanent-failure decisions include the
    remote host, attempt number, and HTTP status code when available.
    [[#316], [#619], [#755]]

 -  *Breaking change*: Changed the `activitypub.activity.sent` span event to
    record delivery metadata (`activitypub.inbox.url` and
    `activitypub.activity.id`) instead of the full `activitypub.activity.json`
    payload.  `FedifySpanExporter` now stores outbound records from those
    attributes, and `TraceActivityRecord.activityJson` is present only when the
    span event includes full activity JSON.  [[#316], [#619], [#755]]

 -  Added two OpenTelemetry histograms for signature verification:
    `activitypub.signature.verification.duration` measures end-to-end
    verification time for HTTP Signatures, Linked Data Signatures, and
    Object Integrity Proofs (including local key lookup and remote key
    fetches), and `activitypub.signature.key_fetch.duration` measures
    public key lookup duration separately so operators can isolate
    non-fetch verification work.  Both instruments carry
    `activitypub.signature.kind` (`http`, `linked_data`, or
    `object_integrity`) and bounded result attributes; the verification
    histogram additionally carries spec-bounded
    `http_signatures.algorithm`, `ld_signatures.type`, or
    `object_integrity_proofs.cryptosuite` when known, plus
    `http_signatures.failure_reason` on rejected HTTP rows.
    [[#316], [#737], [#769]]

 -  Added OpenTelemetry HTTP server metrics for inbound requests handled by
    `Federation.fetch()`: `fedify.http.server.request.count` (Counter) and
    `fedify.http.server.request.duration` (Histogram).  Both instruments carry
    `http.request.method`, `fedify.endpoint`, optional
    `http.response.status_code`, and optional `fedify.route.template`
    attributes so that operators can monitor aggregate request rate, latency,
    and status-code error rate even when traces are sampled.  Attributes
    deliberately exclude raw URLs, query strings, and identifier values to
    keep cardinality bounded.  [[#316], [#736], [#757]]

 -  Added OpenTelemetry metrics for ActivityPub collection requests handled
    by `Federation.fetch()` and custom collection handlers:

     -  `activitypub.collection.request` (counter)
     -  `activitypub.collection.dispatch.duration` (histogram)
     -  `activitypub.collection.page.items` (histogram)
     -  `activitypub.collection.total_items` (histogram)

    The metrics expose bounded collection dimensions:
    `activitypub.collection.kind`, `activitypub.collection.page`,
    `activitypub.collection.result`, `fedify.collection.dispatcher`, and
    optional `http.response.status_code`.  Built-in collections are classified
    as `inbox`, `outbox`, `following`, `followers`, `liked`, `featured`, or
    `featured_tags`; application-defined collection routes are collapsed into
    `custom`.  Collection IDs, cursors, custom route names, actor identifiers,
    and full URLs are deliberately excluded so dashboards can aggregate
    collection rate, latency, item counts, and `totalItems` values without
    attacker-controlled cardinality.  [[#316], [#741], [#777]]

 -  Added OpenTelemetry queue task metrics covering Fedify's enqueue and
    worker boundaries for inbox, outbox, and fanout work:

     -  `fedify.queue.task.enqueued` (counter)
     -  `fedify.queue.task.started` (counter)
     -  `fedify.queue.task.completed` (counter)
     -  `fedify.queue.task.failed` (counter)
     -  `fedify.queue.task.duration` (histogram)
     -  `fedify.queue.task.in_flight` (up/down counter, process local)

    Instruments carry `fedify.queue.role`, best-effort
    `fedify.queue.backend` (the queue implementation's constructor name),
    and `fedify.queue.native_retrial`.  The enqueue/started/completed/
    failed/duration instruments additionally carry
    `activitypub.activity.type` whenever Fedify knows the activity type
    for the queued message; the in-flight up/down counter deliberately
    omits per-message attributes so that increment and decrement
    operations always pair up cleanly per attribute series.  Enqueue
    measurements additionally carry `fedify.queue.task.attempt` for
    retries, and the completion-side instruments carry
    `fedify.queue.task.result` (`completed`, `failed`, or `aborted`).
    Together with `MessageQueue.getDepth()` reporting, these metrics let
    operators distinguish a slow-draining queue from a queue that sees
    less traffic.  [[#316], [#740], [#759]]

 -  Added OpenTelemetry metrics for ActivityPub fanout and activity
    lifecycle events, complementing the per-recipient
    `activitypub.delivery.*` counters and the per-task
    `fedify.queue.task.*` metrics with an activity-level view of inbox
    and outbox pressure:

     -  `activitypub.fanout.recipients` (histogram) records the number of
        recipient inboxes produced by a single fanout enqueue.
     -  `activitypub.inbox.activity` (counter) classifies an inbound
        activity via the new `activitypub.processing.result` attribute
        as `queued`, `processed`, `retried`, `rejected`, or `abandoned`.
     -  `activitypub.outbox.activity` (counter) classifies an outbound
        activity as `queued`, `retried`, or `abandoned`.  Per-recipient
        `sent`/`failed` rows remain on `activitypub.delivery.sent` and
        `activitypub.delivery.permanent_failure` and are not duplicated.

    The lifecycle counters cover only Fedify-managed events: queue
    backends with `nativeRetrial` defer retry handling and therefore do
    not record `retried` or `abandoned`.  Recipient URLs, actor IDs,
    and other high-cardinality identifiers are deliberately excluded
    from the fanout histogram.  [[#316], [#742], [#770]]

 -  Added OpenTelemetry metrics for public key lookups, remote JSON-LD
    document fetches, and `lookupObject()` calls so operators can
    observe how often Fedify hits the cache, how long remote fetches
    take, and how `lookupObject()` resolutions split between actors,
    non-actor objects, and unresolved lookups:

     -  `activitypub.key.lookup` (counter) and
        `activitypub.key.lookup.duration` (histogram) cover every
        public key lookup performed by `fetchKey()` /
        `fetchKeyDetailed()`, including signature verification paths.
     -  `activitypub.document.fetch` (counter) and
        `activitypub.document.fetch.duration` (histogram) cover every
        Fedify-wrapped document or context loader invocation, including
        the authenticated loader.
     -  `activitypub.document.cache` (counter) records `hit` or `miss`
        for each `kvCache()`-backed cache lookup.
     -  `activitypub.object.lookup` (counter) records the
        parsed-result classification of every `lookupObject()` call as
        `actor`, `object`, or `other`.

    Instruments share an `activitypub.lookup.kind` and (where
    applicable) `activitypub.lookup.result` attribute drawn from small,
    spec-bounded enumerations.  `activitypub.remote.host` records the
    URL host, including any non-default port; `http.response.status_code`
    is recorded when an HTTP response was observed;
    `activitypub.cache.enabled` is recorded on the key and document
    fetch metrics whenever Fedify can confidently report the cache
    layer's presence.  Key IDs, actor
    IDs, object IDs, JSON-LD context URLs, full URLs, and fediverse
    handles are deliberately excluded so attacker-controlled remotes
    cannot inflate metric cardinality.  The existing
    `activitypub.signature.key_fetch.duration` histogram (introduced in
    Fedify 2.3 for signature-scoped key-fetch latency, sliced by
    `activitypub.signature.kind`) remains in place; the new
    `activitypub.key.lookup.duration` is the general-purpose
    histogram that covers non-signature key fetches as well and adds
    `http.response.status_code` and a richer
    `activitypub.lookup.result` taxonomy.  [[#316], [#738], [#771]]

 -  Added OpenTelemetry metrics for the WebFinger and actor handle
    discovery paths so operators can graph aggregate discovery rate,
    latency, and outcome mix without sampling spans:

     -  `webfinger.lookup` (counter) and `webfinger.lookup.duration`
        (histogram) cover outgoing `lookupWebFinger()` calls.
     -  `webfinger.handle` (counter) and `webfinger.handle.duration`
        (histogram) cover incoming WebFinger requests handled by
        `Federation.fetch()`.
     -  `activitypub.actor.discovery` (counter) and
        `activitypub.actor.discovery.duration` (histogram) cover
        `getActorHandle()` actor handle discovery.

    Each family carries a bounded result attribute
    (`webfinger.lookup.result`, `webfinger.handle.result`, or
    `activitypub.actor.discovery.result`) so operators can slice
    discovery failures by terminal outcome (found / not\_found /
    invalid / network\_error / error for outgoing lookups;
    resolved / invalid / not\_found / tombstoned / error for incoming
    requests; resolved / not\_found / error for actor discovery).
    `webfinger.resource.scheme` is bucketed to a small allow list
    (`acct`, `http`, `https`, `mailto`, or `other`) so an
    attacker-controlled query string cannot inflate metric
    cardinality; `activitypub.remote.host` records the URL host,
    including any non-default port.  Full resource URIs, lookup URLs,
    and handle strings are
    deliberately excluded; they remain on the corresponding spans
    (`webfinger.lookup`, `webfinger.handle`,
    `activitypub.get_actor_handle`) for trace-level investigation.

    `lookupWebFinger()` and `getActorHandle()` follow the opt-in
    `lookupObject()` pattern: omitting the new `meterProvider` option
    emits no measurement.  Applications that pass a `meterProvider`
    to `createFederation()` get the inbound `webfinger.handle` family
    and the federation-bound `Context.lookupWebFinger()` family wired
    up automatically.  Direct `getActorHandle()` calls remain opt-in:
    pass `meterProvider` through `GetActorHandleOptions` to enable
    the discovery metrics, and the option is forwarded into the
    nested WebFinger lookups so one discovery emits both the
    discovery measurement and the underlying `webfinger.lookup`
    measurements (one for the actor ID host, plus a second for the
    alias host when cross-origin verification runs).
    [[#316], [#739], [#772]]

 -  Added an outbound delivery circuit breaker for queued outbox delivery.
    Fedify now tracks consecutive network and HTTP 5xx delivery failures
    per remote host (including any non-default port), stores the state in
    the configured `KvStore`, and requeues messages held by an open circuit
    instead of repeatedly sending to an unreachable server.  The circuit
    breaker is enabled by default for queued outbox delivery and can be
    disabled with
    `circuitBreaker: false`; applications can customize the failure policy,
    recovery delay, held activity TTL, release interval, and state/drop
    callbacks.  HTTP 429 responses do not count as circuit failures and
    `Retry-After` is respected when present.  State changes are exposed
    through `activitypub.circuit_breaker.state_change` metrics and
    `activitypub.circuit_breaker.state_change` span events, and expired
    held activities call the outbox permanent failure handler with
    `reason: "circuit-breaker-ttl"`.  [[#620], [#778]]

 -  Added `benchmarkMode` to `createFederation()` and
    `FederationBuilder.build()` for cooperative federation benchmarking.
    When enabled, Fedify exposes `GET /.well-known/fedify/bench/stats`
    for in-process OpenTelemetry metric snapshots and
    `POST /.well-known/fedify/bench/trigger` for driving `sendActivity()`
    to server-configured benchmark sink recipients.  Benchmark mode also
    defaults `allowPrivateAddress` to `true` when built-in loaders are used,
    defaults `signatureTimeWindow` to `false`, reports queue depth through
    the new `fedify.queue.depth` gauge, and adds explicit low-latency
    buckets to the signature verification duration histogram.
    [[#744], [#782], [#787]]

 -  Replaced Fedify's internal federation routing with
    *@fedify/uri-template* for stricter RFC 6570 URI Template expansion and
    matching.  The deprecated `Router` export from *@fedify/fedify* remains
    available for compatibility.  [[#418], [#758] by ChanHaeng Lee]

 -  Significantly sped up TypeScript type-checking by simplifying the internal
    `path` parameter types of the `setObjectDispatcher()`,
    `setCollectionDispatcher()`, and `setOrderedCollectionDispatcher()` methods.
    These methods previously expanded `path` into thousands of RFC 6570
    template-literal variants, which dominated type-checking time; a full
    codebase type check now completes in roughly 13 seconds instead of around
    99 seconds.  The public dispatcher method signatures and runtime path
    validation are unchanged.  This is a partial fix for [#613] that targets
    the dispatcher overload hot path; other contributors to `check-all` cost
    may remain.  [[#613], [#800] by ChanHaeng Lee]

[#316]: https://github.com/fedify-dev/fedify/issues/316
[#418]: https://github.com/fedify-dev/fedify/issues/418
[#613]: https://github.com/fedify-dev/fedify/issues/613
[#619]: https://github.com/fedify-dev/fedify/issues/619
[#620]: https://github.com/fedify-dev/fedify/issues/620
[#735]: https://github.com/fedify-dev/fedify/issues/735
[#736]: https://github.com/fedify-dev/fedify/issues/736
[#737]: https://github.com/fedify-dev/fedify/issues/737
[#738]: https://github.com/fedify-dev/fedify/issues/738
[#739]: https://github.com/fedify-dev/fedify/issues/739
[#740]: https://github.com/fedify-dev/fedify/issues/740
[#741]: https://github.com/fedify-dev/fedify/issues/741
[#742]: https://github.com/fedify-dev/fedify/issues/742
[#744]: https://github.com/fedify-dev/fedify/issues/744
[#748]: https://github.com/fedify-dev/fedify/pull/748
[#752]: https://github.com/fedify-dev/fedify/issues/752
[#753]: https://github.com/fedify-dev/fedify/pull/753
[#755]: https://github.com/fedify-dev/fedify/pull/755
[#757]: https://github.com/fedify-dev/fedify/pull/757
[#758]: https://github.com/fedify-dev/fedify/pull/758
[#759]: https://github.com/fedify-dev/fedify/pull/759
[#769]: https://github.com/fedify-dev/fedify/pull/769
[#770]: https://github.com/fedify-dev/fedify/pull/770
[#771]: https://github.com/fedify-dev/fedify/pull/771
[#772]: https://github.com/fedify-dev/fedify/pull/772
[#777]: https://github.com/fedify-dev/fedify/pull/777
[#778]: https://github.com/fedify-dev/fedify/pull/778
[#782]: https://github.com/fedify-dev/fedify/issues/782
[#787]: https://github.com/fedify-dev/fedify/pull/787
[#800]: https://github.com/fedify-dev/fedify/pull/800

### @fedify/cli

 -  Added the `--skip-install` option to `fedify init`, following the
    corresponding `@fedify/init` update, which skips automatic dependency
    installation after scaffolding.  [[#720], [#776] by fru1tworld]

 -  Switched Node.js and Bun projects generated by `fedify init` from Biome
    plus ESLint to Oxfmt plus Oxlint.  New projects now get *.oxfmtrc.json*,
    *.oxlintrc.json*, Oxc editor recommendations, and package scripts for
    `format`, `format:check`, and `lint`; the Oxlint config loads Fedify's
    rules through `@fedify/lint/oxlint`.  [[#703], [#818]]

 -  Added the `fedify bench` command for benchmarking Fedify federation
    workloads.  It acts as a synthetic remote actor that drives
    ActivityPub-specific load (signed inbox deliveries and WebFinger lookups)
    against a cooperative `benchmarkMode` target and reports latency,
    throughput, success rate, and errors, reading server-side metrics from the
    target's stats endpoint.  Benchmarks are described by a YAML or JSON
    scenario suite validated against a published JSON Schema, with an `expect`
    block per scenario that gates a run for CI.  The command refuses public
    non-`benchmarkMode` targets without an explicit unsafe override, supports
    discovery-aware `--dry-run` planning, and ships with a local benchmark
    fixture used by the scenario tests.  [[#744], [#783], [#784], [#791]]

 -  Added `actor`, `object`, `fanout`, `failure`, and `mixed` scenario runners
    to `fedify bench`.  Read scenarios can now benchmark actor and object
    document fetches, including authenticated GET requests; fanout scenarios
    drive the benchmark trigger endpoint and wait for queue task drain; failure
    scenarios report expected fault outcomes as successes; and mixed scenarios
    run weighted child scenario blends.  The `collection` scenario type remains
    reserved but not executable.  Fanout and remote failure scenarios can set
    `sinkBase` to generate deterministic benchmark sink inbox URLs for targets
    that keep `triggerSinks` allowlisting enabled.  This change is published
    as benchmark scenario schema version 2.  [[#744], [#785], [#801], [#802]]

 -  Hardened `fedify bench` safety planning and preflight checks.  The command
    now resolves inbox destinations before load generation, treats unreadable
    or malformed resolver output conservatively, applies suite defaults
    consistently, and keeps the local benchmark fixture inside the CLI package
    for regression coverage.  [[#744], [#795]]

 -  Added `fedify bench compare` for CI-friendly performance regression gates.
    The command checks out base and head refs into temporary worktrees, starts
    the benchmark target for each ref, runs the same suite, and fails when the
    head regresses beyond `--max-regression` plus the measured per-run noise
    band.  Benchmark scenarios now run three times by default and aggregate
    repeated runs with median latency/throughput and pessimistic correctness
    results.  This change is published as benchmark report schema version 3
    and comparison report schema version 1.  [[#744], [#786], [#804]]

[#703]: https://github.com/fedify-dev/fedify/issues/703
[#720]: https://github.com/fedify-dev/fedify/issues/720
[#776]: https://github.com/fedify-dev/fedify/pull/776
[#783]: https://github.com/fedify-dev/fedify/issues/783
[#784]: https://github.com/fedify-dev/fedify/issues/784
[#785]: https://github.com/fedify-dev/fedify/issues/785
[#786]: https://github.com/fedify-dev/fedify/issues/786
[#791]: https://github.com/fedify-dev/fedify/pull/791
[#795]: https://github.com/fedify-dev/fedify/pull/795
[#801]: https://github.com/fedify-dev/fedify/pull/801
[#802]: https://github.com/fedify-dev/fedify/pull/802
[#804]: https://github.com/fedify-dev/fedify/pull/804
[#818]: https://github.com/fedify-dev/fedify/pull/818

### @fedify/backfill

 -  Added *@fedify/backfill* for reconstructing ActivityPub conversations.
    It supports [FEP-f228] context collections containing post-like objects or
    `Create` activities, optional reply-tree traversal, ordered hybrid
    strategies, shared safety budgets, deduplication, and traversal-local
    document caching.
    [[#275], [#779], [#801], [#807], [#816], [#820] by Jiwon Kwon]

[FEP-f228]: https://w3id.org/fep/f228
[#275]: https://github.com/fedify-dev/fedify/issues/275
[#779]: https://github.com/fedify-dev/fedify/pull/779
[#807]: https://github.com/fedify-dev/fedify/pull/807
[#816]: https://github.com/fedify-dev/fedify/pull/816
[#820]: https://github.com/fedify-dev/fedify/pull/820

### @fedify/fixture

 -  Added `createTestMeterProvider()` and `TestMetricRecorder` helpers for
    asserting OpenTelemetry metric measurements in runtime-agnostic tests.
    [[#316], [#619], [#755]]

### @fedify/testing

 -  Added a `meterProvider` option to `createFederation()` so mock contexts can
    expose a test OpenTelemetry meter provider.  [[#316], [#619], [#755]]

### @fedify/uri-template

 -  Added *@fedify/uri-template*, a dependency-free RFC 6570 URI Template
    implementation for expansion, variable extraction, and round-trip route
    matching.  This package replaces Fedify's previous direct use of
    *url-template* and *uri-template-router*.  [[#418], [#758] by ChanHaeng Lee]

### @fedify/amqp

 -  Added `AmqpMessageQueue.getDepth()` for reporting queued, ready, and
    delayed message counts.  Delayed counts include queues created or tracked
    by the same `AmqpMessageQueue` instance.  [[#735], [#748]]

### @fedify/mysql

 -  Added `MysqlMessageQueue.getDepth()` for reporting queued, ready, and
    delayed message counts.  [[#735], [#748]]

### @fedify/postgres

 -  Added `PostgresMessageQueue.getDepth()` for reporting queued, ready, and
    delayed message counts.  [[#735], [#748]]

### @fedify/redis

 -  Added `RedisMessageQueue.getDepth()` for reporting queued, ready, and
    delayed message counts.  [[#735], [#748]]

### @fedify/sqlite

 -  Added `SqliteMessageQueue.getDepth()` for reporting queued, ready, and
    delayed message counts.  [[#735], [#748]]

### @fedify/init

 -  Added a `--skip-install` option to `fedify init` that skips automatic
    dependency installation after scaffolding.  This is useful for CI
    environments, monorepo workspaces that install dependencies from the
    root, or when you want to inspect the generated files before
    installing.  [[#720], [#776] by fru1tworld]

 -  Switched generated Node.js and Bun projects from Biome plus ESLint to
    Oxfmt plus Oxlint.  New projects now get *.oxfmtrc.json*,
    *.oxlintrc.json*, Oxc editor recommendations, and package scripts for
    `format`, `format:check`, and `lint`; the Oxlint config loads Fedify's
    rules through `@fedify/lint/oxlint`.  [[#703], [#818]]

### @fedify/lint

 -  Added official Oxlint support through a new `@fedify/lint/oxlint` subpath
    export, which exposes Fedify's lint rules in the shape Oxlint's JS plugin
    API expects.  Previously, using `@fedify/lint` from Oxlint required a local
    wrapper module to re-export the plugin object as the default export; the new
    entrypoint removes that friction.  The rules are reused verbatim from the
    ESLint plugin, and the existing Deno and ESLint root exports are unchanged.
    Note that Oxlint's JS plugin support is still alpha upstream.
    [[#702], [#760] by NyanRus]

[#702]: https://github.com/fedify-dev/fedify/issues/702
[#760]: https://github.com/fedify-dev/fedify/pull/760

### @fedify/vocab-runtime

 -  Added `PropertyPreprocessor`, `PropertyPreprocessorContext`, and `Json`
    types for normalizing wire-level JSON-LD property values before the
    generated range decoder runs.  [[#792]]

[#792]: https://github.com/fedify-dev/fedify/issues/792

### @fedify/vocab

 -  Explicit ActivityStreams `Link` objects in `icon` and `image` properties
    are now normalized to `Image` during decoding via the new exported
    `normalizeLinkToImage()` preprocessor.  The public `Image`-oriented
    TypeScript API is unchanged.  [[#790], [#792]]

 -  The generated `fromJsonLd()` methods no longer resolve blank node
    identifiers (`_:b0`) against `options.baseUrl`; blank nodes are left
    as `null` in the resulting instance's `id` field.  [[#792]]

 -  Added the second-stage vocabulary types for [FEP-0837], economic
    resource coordination in federated networks.
    [[#775], [#817] by Samuel Brinkmann]

     -  Added `Agreement` class, representing the agreement reached between
        parties responding to a `Proposal`, wrapped in an `Offer` and
        finalized as the `result` of an `Accept`.
     -  Added `Commitment` class, representing a promised economic
        transaction that references an `Intent` via `satisfies` and carries
        the committed quantity via `resourceQuantity`.

[FEP-0837]: https://w3id.org/fep/0837
[#775]: https://github.com/fedify-dev/fedify/issues/775
[#790]: https://github.com/fedify-dev/fedify/issues/790
[#817]: https://github.com/fedify-dev/fedify/pull/817

### @fedify/vocab-tools

 -  Property schemas now support a `preprocessors` field that lists
    module/function pairs.  Generated decoders statically import and run
    these preprocessors for each expanded JSON-LD property value before
    falling back to the normal range decoder.  [[#792]]

 -  The generated base class now stores the `baseUrl` from `fromJsonLd()`
    as a protected `_baseUrl` field.  This URL is used to resolve
    relative URIs when cached embedded property documents are re-parsed
    lazily by accessors like `getIcon()`, so that callers do not need to
    pass an explicit `baseUrl`.  The stored URL is defensively copied so
    that mutation of the caller's original `URL` object does not affect
    later resolution.  [[#792]]

### Documentation and examples

 -  Rebuilt the documentation home page on VitePress 2 with a custom Fedify
    landing page, package-manager-specific installation commands, richer
    feature sections, linked fediverse software logos, Sovereign Tech Agency
    credit, and a generated Open Graph image.  [[#809]]

 -  Added a production monitoring guide that turns Fedify's OpenTelemetry
    metrics into practical Prometheus queries, dashboard panels, and alerting
    rules for federation health, queue backlog, delivery failures, signature
    verification failures, and circuit breaker state.  [[#813]]

 -  Added a runnable monitoring example at *examples/monitoring/* with an
    OpenTelemetry Collector, Prometheus, Grafana dashboard provisioning,
    Prometheus alert rules, synthetic Fedify-shaped metrics, validation
    checks, and an optional Docker Compose smoke test.  [[#814]]

[#809]: https://github.com/fedify-dev/fedify/pull/809
[#813]: https://github.com/fedify-dev/fedify/pull/813
[#814]: https://github.com/fedify-dev/fedify/pull/814

### Claude Code plugin

 -  Added a Claude Code plugin at *claude-plugin/*, installable with:

    ~~~~ text
    /plugin marketplace add fedify-dev/fedify
    /plugin install fedify@fedify
    ~~~~

    The plugin provides six slash commands (`/fedify:fedify`, `/fedify:docs`,
    `/fedify:actor`, `/fedify:inbox`, `/fedify:migration`, `/fedify:fep`) and
    two specialized
    agents (`fedify-reviewer` and `fedify-debugger`).  The Agent Skills bundle
    lives canonically in *claude-plugin/skills/fedify/* and is referenced from
    *packages/fedify/skills/fedify/* via a symlink; the `prepack` script
    resolves the symlink to real files before packing so the published npm
    tarball is self-contained.  [[#489], [#756]]

[#489]: https://github.com/fedify-dev/fedify/issues/489
[#756]: https://github.com/fedify-dev/fedify/pull/756


Version 2.2.22
--------------

Released on December 20, 2026.

### @fedify/fedify

 -  Reject RFC 9421 HTTP signatures with insufficient request
    coverage.  Fedify also declines `Accept-Signature` challenges that
    request insufficient coverage.  \[[GHSA-hf54-gfqq-c65c]]
 -  Built-in federation document, context, and authenticated document
    loaders now use a 10-second deadline per call.  Use
    `documentLoaderTimeout` to adjust the duration or set it to `null` to
    disable the deadline.  The default key cache can record a timeout for an
    uncached key without overwriting a concurrent lookup's verified result.
    [[#1441], [#1489] by Hong Minhee\]
 -  Fixed the CommonJS declarations for `@fedify/fedify/runtime` so TypeScript
    can check the legacy runtime import with `skipLibCheck` disabled.
    [[#1425], [#1491] by Hong Minhee\]
 -  Object Integrity Proof verification now skips proofs that declare an
    unsupported cryptosuite while still validating supported proofs and their
    authorship.  An unsupported-only proof set cannot authenticate an object.
    If inbox workers run separately, upgrade all workers before upgrading the
    servers that enqueue work.  Older workers may fail to parse activities
    containing embedded actors with unsupported inline assertion keys.
    [[#1476], [#1486] by Hong Minhee\]

### @fedify/cli

 -  `fedify lookup` now reports the built-in 10-second document loader
    timeout.  An explicit `-T`/`--timeout` in seconds overrides that
    default for ordinary and authenticated document fetches.  A timeout during
    collection traversal exits with status 1 even with `--suppress-errors`.
    [[#1441], [#1489] by Hong Minhee\]

### @fedify/nestjs

 -  Fixed Fedify-handled NestJS requests reaching downstream handlers while the
    HTTP response was still open.  The middleware now finishes the response,
    preventing controllers from trying to set headers that Fedify already sent.
    [[#1485], [#1488] by Hong Minhee\]

### @fedify/postgres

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

### @fedify/vocab

 -  Actors can publish unsupported inline `Multikey` entries alongside
    supported assertion methods.  The unsupported entries are omitted from
    key lookup.  An unsupported key embedded directly in a proof's
    `verificationMethod` still fails to decode.  Existing negative key cache
    entries may delay recovery briefly after upgrading.
    [[#1476], [#1486] by Hong Minhee\]

### @fedify/vocab-runtime

 -  Built-in document loaders now time out after 10 seconds per call.  The
    deadline covers redirects, alternate documents, and response bodies.
    Pass a `timeout` in milliseconds to change it, or `null` to disable it.
    [[#1441], [#1489] by Hong Minhee\]
 -  Fixed TypeScript declaration checking for `@fedify/vocab-runtime/jsonld`.
    The package continues to use the JSON-LD types already available to the
    consumer.
    [[#1425], [#1491] by Hong Minhee\]


Version 2.2.21
--------------

Released on November 17, 2026.

### @fedify/fedify

 -  Fixed `Context.sendActivity()` and `InboxContext.forwardActivity()` giving
    up on the remaining deliveries when one recipient failed.  The immediate
    delivery paths now wait for every delivery they have already started before
    propagating the error, so the remaining recipients are still reached on
    runtimes such as Cloudflare Workers, which may terminate an isolate once
    the error response is returned.  This applies both to `immediate: true` and
    to federations without an outbox queue.
    [[#1380], [#1388]]
 -  Fixed `CryptoKey` and `CryptoKeyPair` values obtained from `node:crypto`
    being rejected by `ActorKeyPairsDispatcher`, `SharedInboxKeyDispatcher`,
    `SenderKeyPair`, `signRequest()`, `createProof()`, `signObject()`,
    `createSignature()`, `signJsonLd()`, `exportJwk()`, and the authenticated
    document loader APIs when `@types/node` 24.7.0 or later is installed.
    Those APIs now accept a structural key type that both Node.js and
    DOM/Web Worker keys satisfy, while the keys returned by Fedify keep the
    ambient `CryptoKey` types.  `SenderKeyPair` and
    `SharedInboxKeyDispatcher` take a type parameter that defaults to
    `CryptoKey`, so code that reads a key pair or calls a dispatcher keeps the
    narrower type.
    [[#554], [#1391]]
 -  Fixed Linked Data Signature verification rejecting documents with unmapped
    extension properties, such as an undefined `quoteUri`, that the sender's
    JSON-LD processor discards.  Discarded properties are not authenticated by
    the signature.  Outbound signing still rejects lossy input, and verification
    continues to reject relative IRIs and unsafe graph structures.
    [[#1405], [#1411]]
 -  Fixed Linked Data Signatures being emitted with a JSON-LD context that no
    longer resolves.  The attached `signature` object now uses
    `https://w3id.org/security/v1` instead of
    `https://w3id.org/identity/v1`, which redirects to an unreachable host.
    Documents signed through `signJsonLd()` or `attachSignature()` whose
    context does not define `signature` now also get a minimal inline
    definition of that term, so the signed document remains valid JSON-LD.
    Documents that already carry a `proof` are left unchanged, since a new
    context definition would invalidate the proof.  Activities queued for
    fanout before the upgrade also keep their original proof-covered JSON when
    replayed.  Incoming signatures that still use `identity/v1` continue to
    verify.  [[#664]]
 -  Fixed automatic queue worker startup failures becoming unhandled promise
    rejections.  When `manuallyStartQueue` was left `false` and a `MessageQueue`
    implementation could not start listening, such as `WorkersMessageQueue` on
    Cloudflare Workers whose `listen()` throws a `TypeError`, the rejection from
    the implicit startup in inbox handling and in `Context.sendActivity()` was
    discarded.  It is now logged as a warning once per `Federation` instance,
    and a synchronous throw from one queue no longer prevents the remaining
    queues from starting.  The failed worker is not retried, so restart the
    process after fixing the queue.  `Federation.startQueue()` still rejects so
    callers that start workers deliberately see the error, and Cloudflare
    Workers deployments should set `manuallyStartQueue: true` to avoid the
    warning entirely.
    [[#1381], [#1390]]
 -  Fixed inbox handling that treated valid date-times without seconds, such
    as `2024-01-01T10:00Z` or `2024-01-01T10:00.5Z`, as permanently malformed.
    Activity Streams 2.0 allows seconds to be omitted, so activities with such
    date-times are no longer rejected or dropped.  Activities whose
    `Question.closed` is a date-like but impossible value, such as
    `2024-02-31T10:00.5Z`, are now treated as malformed instead of being
    accepted with `closed` discarded.
    [[#1339], [#1347] by ChanHaeng Lee\]
 -  Fixed incoming Linked Data Signatures without a `created` field being
    treated as unsigned.  Valid `RsaSignature2017` signatures without that field
    now verify through the JSON-LD APIs and inbox, including queued inbox
    processing, and are forwarded when `skipIfUnsigned` is enabled.
    Malformed signature objects now produce a debug log with
    their property names.  Invalid creator URLs now fail verification without
    throwing an exception.  Outgoing signatures still include `created`.
    [[#1406], [#1413]]
 -  Fixed singleton `attachment` values being serialized as objects in actor,
    object, and collection responses, which caused Mastodon to ignore a single
    profile field.  Served responses and newly generated activity deliveries
    now preserve attachment arrays when the JSON-LD context permits it.
    Documents containing existing proofs or Linked Data signatures are left
    unchanged by the compatibility rewrite.  New normalized deliveries are
    signed over the same JSON used for queueing and transport.
    [[#1421], [#1422], [mastodon/mastodon\#41640]]
 -  Fixed the fanout worker never starting when the `fanout` queue was the only
    configured queue.  `Federation.startQueue()` returned without calling
    `fanoutQueue.listen()`, so fanout messages were enqueued but never
    consumed; the implicit startup triggered by a fanout enqueue silently did
    nothing.  Both paths now start the fanout worker, and deployments that
    configure only `queue: { fanout: ... }` no longer need to add an unused
    `inbox` or `outbox` queue to make fanout delivery work.
    [[#1389], [#1392]]
 -  Limited WebFinger lookups made through federation contexts to 10 seconds
    per lookup.  \[[GHSA-9pmv-w936-hj3f]]
 -  Limited each outgoing activity delivery attempt to 30 seconds, including
    redirects and HTTP signature retries, so a slow remote inbox cannot hold a
    delivery worker indefinitely.  Timed-out attempts follow the configured
    retry schedule.  \[[GHSA-fq5h-gjhp-g75x]]
 -  NodeInfo lookups now stop following a redirect when its target repeats an
    earlier URL in the same chain.  A self-redirect previously opened five
    fetch sessions before hitting the redirect limit; it now stops after the
    first response.  The existing redirect limit still applies to chains
    without cycles.
    [[GHSA-64hq-2hgr-q4pm]]
 -  NodeInfo lookups now time out after 10 seconds by default.  A remote server
    could previously keep `getNodeInfo()` or `Context.lookupNodeInfo()` waiting
    indefinitely by delaying a response.  The limit covers discovery,
    redirects, and the document body as one operation.  Pass a `timeout` value
    in milliseconds to allow more time, or `null` to disable the limit; a
    timed-out lookup returns `undefined`.
    An optional `signal` can cancel the lookup, even with `timeout: null`.
    [[GHSA-64hq-2hgr-q4pm]]
 -  On Node.js, NodeInfo hostname resolution now starts at most two operating
    system DNS lookups at a time.  Other hosts can still resolve when one
    resolver call stalls.  A queued lookup can time out or be cancelled before
    starting, so repeated abandoned NodeInfo requests cannot fill the shared
    libuv thread pool.  An already-running operating system lookup cannot be
    cancelled.
    [[GHSA-64hq-2hgr-q4pm]]

### @fedify/cli

 -  The `fedify nodeinfo` command now accepts `-T`/`--timeout` in seconds.
    It defaults to 10 seconds and reports a timeout separately from a missing
    or invalid NodeInfo document.
    [[GHSA-64hq-2hgr-q4pm]]

### @fedify/nestjs

 -  Fixed `require("@fedify/nestjs")` failing with `MODULE_NOT_FOUND`, which
    broke the integration in NestJS projects compiled to CommonJS, the NestJS
    default.  The package manifest pointed its CommonJS entry point and type
    declarations at files that the build no longer produced; they now point
    to the files that are actually shipped, so the integration loads with
    `require()` again and TypeScript finds its declarations.  ESM imports were
    not affected.
    [[#1424], [#1428]]

### @fedify/next

 -  Fixed `fedifyWith()` not forwarding NodeInfo document requests such as
    `GET /nodeinfo/2.1` without federation media types in their headers.
    `isNodeInfoRequest()` and `isFederationRequest()` now recognize paths under
    `/nodeinfo/` regardless of their headers, so clients using
    `Accept: application/json`, `*/*`, or no `Accept` header can reach the
    dispatcher.  Existing applications must also add
    `{ source: "/nodeinfo/:path*" }` to the `matcher` in their *middleware.ts*
    or *proxy.ts*.  Dispatchers outside `/nodeinfo/` still require explicit
    delegation to `integrateFederation()` and a matching `matcher` entry.
    [[#1402], [#1412]]

### @fedify/vocab

 -  Fixed `CryptographicKey` and `Multikey` rejecting a `publicKey` obtained
    from `node:crypto` in their constructors and `clone()` when `@types/node`
    24.7.0 or later is installed.  The property accepts a structural key type
    now, while the getters still return the ambient `CryptoKey` type.
    [[#554], [#1391]]
 -  Fixed an origin-check bypass that allowed crafted JSON-LD without a parent
    `id` to return forged embedded objects claiming another origin.
    [[GHSA-r388-57j3-5fgp]]
 -  Fixed invalid JSON-LD when a collection page embeds a parsed item whose
    context redefines a protected parent term, such as `proof`.  Default
    serialization now isolates independent child contexts while preserving
    their cached documents and extension meanings.  The parent's `@context`
    array gains property-scoped definitions, including for generated children
    with matching contexts; context-aware consumers need JSON-LD 1.1 support.
    Resolving the parent context uses `contextLoader`; URL references alongside
    isolated children are represented as objects with `id` and their own
    context.
    [[#1394], [#1397]]
 -  Fixed parsing of date-times without seconds, such as `2024-01-01T10:00Z`,
    `2024-01-01T10:00+09:00`, or `2024-01-01T10:00.5Z`, which Activity Streams
    2.0 allows.  They raised a `RangeError`, or were ignored in
    `Question.closed` when they had a fraction.  Date-like but impossible
    values in `Question.closed`, such as `2024-02-31T10:00.5Z`, now raise a
    `RangeError` instead of being silently dropped.
    [[#1339], [#1347] by ChanHaeng Lee\]
 -  Limited WebFinger lookups used by object resolution to 10 seconds each,
    and actor handle resolution to one 10-second deadline across alias checks.
    Actor handle resolution now checks at most 100 subject/alias candidates and
    skips duplicates.
    [[GHSA-9pmv-w936-hj3f]]
 -  Replaced <https://w3id.org/identity/v1> with
    <https://w3id.org/security/v1> in the default JSON-LD contexts of activity
    types.  The former no longer resolves, and <https://w3id.org/security/v1>
    defines the same terms the signatures use.
    [[#664], [#1351]]

### @fedify/vocab-runtime

 -  Added `normalizeDateTimeLiteral()` to `@fedify/vocab-runtime/temporal` so
    that generated vocabulary code and `@fedify/fedify` interpret `xsd:dateTime`
    literals the same way.  It treats a literal without a UTC offset as UTC and
    handles literals without seconds, including those with a fraction.
    [[#1339], [#1347] by ChanHaeng Lee\]
 -  Added the `CryptoKeyLike` and `CryptoKeyPairLike` types for the structural
    key shape that Fedify APIs accept.  They cover keys from Node.js,
    DOM/Web Workers, and Cloudflare Workers, so `exportSpki()`,
    `exportMultibaseKey()`, and `getAuthenticatedDocumentLoader()` no longer
    reject keys obtained from `node:crypto` with `@types/node` 24.7.0 or later.
    `AuthenticatedDocumentLoaderFactory` keeps the ambient `CryptoKey` type on
    the identity it receives, so existing implementations do not have to
    change.
    [[#554], [#1391]]

### @fedify/vocab-tools

 -  Changed the code generated by `@fedify/vocab-tools` to import the
    `CryptoKeyLike` type from `@fedify/vocab-runtime`.  Regenerated code now
    requires `@fedify/vocab-runtime` 2.2.21 or later.
    [[#554], [#1391]]
 -  Fixed generated accessors bypassing origin checks for embedded objects when
    the parent has no `id`.  Regenerate your vocabulary code to apply the fix.
    [[GHSA-r388-57j3-5fgp]]
 -  Fixed generated default encoders combining independent child documents
    with conflicting inherited JSON-LD contexts.  Child documents retain their
    original contexts and extension meanings, including in collections and
    inherited properties.  Generated parents gain property-scoped definitions
    in their `@context` arrays even when child and parent contexts match.
    Regenerate your vocabulary code to apply the fix.
    [[#1394], [#1397]]
 -  Fixed generated `xsd:dateTime` decoders failing on date-times without
    seconds, such as `2024-01-01T10:00Z` or `2024-01-01T10:00.5Z`.  Regenerate
    your vocabulary code to get the fix.  Generated code now imports
    `normalizeDateTimeLiteral()` from `@fedify/vocab-runtime/temporal`.
    [[#1339], [#1347] by ChanHaeng Lee\]

### @fedify/webfinger

 -  Limited WebFinger lookups to 10 seconds across DNS resolution, redirects,
    and response reading.  A caller's abort signal can end a lookup sooner.
    This prevents slow endpoints from occupying lookup workers indefinitely.
    [[GHSA-9pmv-w936-hj3f]]


Version 2.2.20
--------------

Released on October 24, 2026.

### @fedify/fedify

 -  Fixed DNS rebinding bypassing the SSRF protection on Node.js and Bun.
    Deno requires a separate deployment mitigation, described below, and
    remains vulnerable without it.  `getAuthenticatedDocumentLoader()`,
    outbound activity delivery (`sendActivity()`), and the NodeInfo client
    (`getNodeInfo()`) resolved a hostname once to check that it was public,
    and then let `fetch()` resolve it again to connect, so a hostname
    answering with a public address for the check and a private one for
    the connection could reach internal services.  On Node.js and Bun,
    connections are now made only to the addresses that passed the check.
    Bun deployments that set the `HTTP_PROXY`, `HTTPS_PROXY`, or `ALL_PROXY`
    environment variables should use Bun 1.4.3 or later, since earlier
    versions ignore the option to connect directly and send the requests
    through the proxy; see [*Bun behind an HTTP proxy*] for mitigations.
    On Bun versions before 1.3.11, requests to HTTPS servers on non-default
    ports now fail, since those versions cannot verify the certificate of
    a pinned connection against the original hostname; see
    [*HTTPS servers on non-default ports with Bun*].  \[[GHSA-r48c-xx2h-fv4g]]
 -  On Deno, `fetch()` offers no way to choose the addresses it connects to,
    so Fedify cannot close the gap above.  Run Deno 2.8.1 or later with
    `--deny-net` listing private IPv4 ranges, `[::1]`, and `[::]`, and
    listen on a Unix domain socket.  IPv6 private ranges cannot be listed in
    `--deny-net` and need to be blocked at the network layer.  See
    [*Restricting outbound connections on Deno*] for details.  For new and
    long-lived deployments, we recommend Node.js or Bun instead of Deno,
    since the Deno team has announced that it will end its development of
    the Deno runtime after a year of bug-fix and security releases.
    [[GHSA-r48c-xx2h-fv4g]]
 -  Fixed `FedifySpanExporter.getRecentTraces()`'s `activityCount` drifting
    from the number of records `getActivitiesByTraceId()` actually returns
    for a trace when a span was re-exported, and a trace becoming
    permanently undiscoverable through `getRecentTraces()` if the separate
    summary entry it depended on was never successfully written.  Both
    problems shared the same cause: counting and discovery depended on a
    separately maintained counter instead of the records that are actually
    stored.  `getRecentTraces()` now computes every summary it returns
    directly from the activity records currently retained for each trace.
    This costs a scan of every retained record on each call, so its cost
    grows with the total number of retained records rather than with how
    much changed since the previous call, and `limit` does not reduce that
    cost; a deployment that retains many traces and polls
    `getRecentTraces()` should size its polling interval, TTL, and
    `KvStore` choice accordingly.
    [[#1257], [#1322] by Yujin Jung\]
 -  Fixed installation failures with strict peer dependency checks by keeping
    the OpenTelemetry API dependency within the range supported by the
    OpenTelemetry SDK.
    [[#1324] by Jiwon Kwon\]
 -  Fixed repeated HTTP signature verification and signing-key owner lookups
    when a request context was checked concurrently with the same document
    and context loaders.  `null` key-verification and owner-lookup results
    are now reused for those loaders within the request; checks that reject
    can still be retried.  An owner result of `null` caused by an unverified
    key is not retained, allowing an owner lookup after another loader verifies
    the key.
    [[#1313], [#1315]]

### @fedify/cli

 -  Fixed `fedify nodeinfo` fetching remote page and favicon URLs that lead to
    private network addresses.  The command now skips the favicon when the
    page, icon, or a redirect points to a private address, while still showing
    the NodeInfo document.  Upgrade `@fedify/cli` to protect the machine
    running the command.  Reported by Zachariah Mithani.
    [[GHSA-cj5r-cw77-6gwp]]

### @fedify/postgres

 -  `PostgresKvStore` no longer scans the entire table for expired entries
    after every write.  Cleanup now deletes up to 1,000 rows per batch,
    including across partitioned or inherited tables, with a delay between
    attempts that shortens after a full batch.  Store
    instances sharing a table do not sweep it concurrently. With a pooled
    client, writes no longer wait for cleanup, and a cleanup failure no longer
    fails the write. Caller-owned transactions and reserved connections still
    await cleanup and propagate its errors to avoid hiding a rollback.  Reads
    continue to exclude expired entries before physical deletion.
    [[#1308], [#1314]]
 -  Fixed `PostgresKvStore.set()` retaining an old creation time when
    replacing an existing key.  TTLs are now measured from the SQL statement
    clock on both insert and update, and expiration checks use that same clock
    inside caller-owned transactions. Replacing an expired value works before
    its row is physically deleted, and a replacement written with a zero TTL
    still reads as absent.
    [[#1308], [#1314]]

### @fedify/testing

 -  Fixed `createFederation()` ignoring `allowPrivateAddress: true`.  Received
    activities and federation-created contexts now use document loaders that
    allow local servers, so calls such as `follow.getActor()` can resolve
    localhost actors in inbox listeners.
    [[#1302], [#1306]]
 -  Fixed missing runtime dependencies in the npm package.  `@fedify/vocab`
    and `@js-temporal/polyfill` are now installed automatically so importing
    `@fedify/testing` works even when dependency hoisting is disabled on
    Node.js and Bun.
    [[#1305], [#1307]]

### @fedify/vocab-runtime

 -  Fixed DNS rebinding bypassing the SSRF protection of
    `getDocumentLoader()` on Node.js and Bun.  Deno requires a separate
    deployment mitigation, described in the `@fedify/fedify` section above,
    and remains vulnerable without it.  The document loader resolved
    a hostname once to check that it was public, and then let `fetch()`
    resolve it again to connect.  On Node.js and Bun, connections are now
    made only to the addresses that passed the check.  The behavior of
    `allowPrivateAddress` is unchanged.  \[[GHSA-r48c-xx2h-fv4g]]
 -  Added [undici] `^7.30.1` as a dependency, which is used on Node.js to
    connect only to validated addresses.  \[[GHSA-r48c-xx2h-fv4g]]
 -  Documented that `validatePublicUrl()` only checks the addresses
    a hostname currently resolves to and does not pin the connection, so it
    alone does not prevent DNS rebinding.  \[[GHSA-r48c-xx2h-fv4g]]

### @fedify/webfinger

 -  Fixed DNS rebinding bypassing the SSRF protection of `lookupWebFinger()`
    on Node.js and Bun.  Deno requires a separate deployment mitigation,
    described in the `@fedify/fedify` section above, and remains vulnerable
    without it.  \[[GHSA-r48c-xx2h-fv4g]]


Version 2.2.19
--------------

Released on October 12, 2026.

### @fedify/fedify

 -  Fixed `getAuthenticatedDocumentLoader()` accepting URLs with a username
    or password.  Such URLs now throw `UrlError` before fetching on all
    runtimes, including redirect and alternate document targets, regardless
    of `allowPrivateAddress`.
    [[#1294], [#1295]]
 -  Fixed key ownership checks accepting another actor's document when
    resolving an actor ID.  When an actor ID redirected to, or directly
    served, the document of a different actor, keys listed by that other
    actor were attributed to the requested one, so an attacker whose actor
    document was reached through a victim's actor ID could sign activities
    that passed authentication as the victim's.  This affected HTTP
    Signatures, Linked Data Signatures, and Object Integrity Proofs.  Fetched
    actor documents are now accepted only when their `id` is exactly the
    requested actor ID.  \[[GHSA-8863-8468-7hq7]]
 -  As a consequence of the above fix, an actor whose ID redirects to
    a document with a different `id`, even on the same origin and for the
    same account, can no longer have its keys confirmed through that
    redirect.  Servers that normalize actor URLs should use the canonical
    actor ID, which responds without redirecting, as the `owner` or
    `controller` of their keys and as the `actor` of their activities.
    [[GHSA-8863-8468-7hq7]]
 -  The built-in `KvStore`-backed key cache now uses a new generation, so
    keys cached under the weaker check are fetched and verified again after
    upgrading.  Applications with a custom `KeyCache` implementation should
    clear it once when upgrading.  \[[GHSA-8863-8468-7hq7]]

### @fedify/vocab-runtime

 -  Fixed `getDocumentLoader()` accepting URLs with a username or password.
    Such URLs now throw `UrlError` before fetching on all runtimes, including
    redirect and alternate document targets, regardless of
    `allowPrivateAddress`.
    [[#1294], [#1295]]


Version 2.2.18
--------------

Released on October 11, 2026.

### @fedify/fedify

 -  Fixed `getAuthenticatedDocumentLoader()` skipping URL scheme validation
    when `allowPrivateAddress` was enabled.  Unsupported schemes such as
    `ftp:`, `file:`, and `data:` are now rejected with `UrlError` before
    fetching, including redirect and alternate document targets.
    HTTP(S) URLs with private addresses remain allowed.
    [[#1292], [#1293]]
 -  Fixed inboxes accepting signed activities whose IDs had a different origin
    from their actors.  Such deliveries now receive `401 Unauthorized` before
    they can supply trusted embedded objects or reserve the genuine activity's
    idempotency entry.  Queued and manually routed activities apply the same
    origin check.  \[[GHSA-4qhx-hhwf-8685]]

### @fedify/cli

 -  Fixed `fedify webfinger` ignoring `-p`/`--allow-private-address` and the
    `webfinger.allowPrivateAddress` configuration setting, preventing lookups
    against local development servers even with an explicit opt-in.  Private
    addresses remain blocked by default.
    [[#1274], [#1276]]

### @fedify/elysia

 -  Fixed federation endpoints returning `404 Not Found` instead of
    `406 Not Acceptable` when the application cannot handle a request with an
    unsupported `Accept` header.  Application responses, including explicit
    404s, are preserved.  The fallback includes `Vary: Accept`.
    [[#1277], [#1280]]

### @fedify/express

 -  Fixed federation endpoints returning `404 Not Found` instead of
    `406 Not Acceptable` when the application cannot handle a request with an
    unsupported `Accept` header.  Application responses, including explicit
    404s, are preserved.  The fallback includes `Vary: Accept`.
    [[#1277], [#1280]]

### @fedify/hono

 -  Fixed federation endpoints returning `404 Not Found` instead of
    `406 Not Acceptable` when the application cannot handle a request with an
    unsupported `Accept` header.  Application responses, including explicit
    404s, are preserved.  Matched application routes and downstream wildcard
    middleware retain their 404 responses, even when they delegate to Hono's
    default not-found handler.  The fallback includes `Vary: Accept`.
    [[#1277], [#1280]]

### @fedify/koa

 -  Fixed federation endpoints returning `404 Not Found` instead of
    `406 Not Acceptable` when the application cannot handle a request with an
    unsupported `Accept` header.  Application responses, including explicit
    404s, are preserved.  The fallback includes `Vary: Accept`.
    [[#1277], [#1280]]

### @fedify/nestjs

 -  Fixed federation endpoints returning `404 Not Found` instead of
    `406 Not Acceptable` when the application cannot handle a request with an
    unsupported `Accept` header.  Application responses, including explicit
    404s, are preserved.  The fallback includes `Vary: Accept`.
    [[#1277], [#1280]]

### @fedify/nuxt

 -  Fixed deferred `406 Not Acceptable` responses becoming 404 when no
    application route or Nuxt page could serve a representation.  Renderer
    404s are now converted back to 406 before Nitro's error handler runs,
    so these responses do not reach Nitro's error handler or error hooks.
    Deliberate 404s from matched server routes are preserved.
    [[#1278], [#1279]]

### @fedify/solidstart

 -  Fixed deferred `406 Not Acceptable` responses becoming 404 when an
    application returned a `Response` with status 404, returned no response,
    or threw a 404 error.  Responses with other statuses are preserved.  The
    406 is restored for buffered 404 responses before headers are sent;
    responses whose headers have already been sent cannot be changed.  Thrown
    errors still reach Nitro's error hooks.  [[#1278], [#1279]]

### @fedify/vocab-runtime

 -  Fixed `getDocumentLoader()` skipping URL scheme validation when
    `allowPrivateAddress` was enabled.  Unsupported schemes such as `ftp:`,
    `file:`, and `data:` are now rejected with `UrlError` before fetching,
    including redirect and alternate document targets.  HTTP(S) URLs with
    private addresses remain allowed.
    [[#1292], [#1293]]


Version 2.2.17
--------------

Released on October 9, 2026.

### @fedify/fedify

 -  Fixed signature verification throwing an exception when a remote actor
    supplied a malformed JSON-LD context or its context could not be fetched.
    These requesters are now treated as unverifiable.
    [[#1267], [#1270]]

### @fedify/cfworkers

 -  Fixed npm refusing to install `@fedify/cfworkers` alongside
    `@cloudflare/workers-types` 5.x, which recent versions of Wrangler
    require, unless `--legacy-peer-deps` or an override was used.  The peer
    dependency on `@cloudflare/workers-types` now accepts both 4.x and 5.x,
    so you can drop such workarounds.
    [[#1255], [#1260]]

### @fedify/express

 -  Fixed asynchronous `contextDataFactory` and `federation.fetch()` failures
    being left as unhandled rejections in the Express integration.  Errors
    that occur before Fedify passes the request to the next middleware now
    reach Express error-handling middleware, so applications can send their
    usual error response.
    [[#1244], [#1261]]

### @fedify/postgres

 -  Fixed `PostgresMessageQueue` remaining unusable after a transient
    initialization failure.  Later calls now retry initialization, so the same
    queue instance can recover when the database becomes available again.
    [[#1268], [#1271]]


Version 2.2.16
--------------

Released on October 5, 2026.

### @fedify/fedify

 -  Fixed cached signing-key fetch failures losing their error types, URLs,
    failure reasons, and cause details, so applications can classify failures
    consistently before and after caching.
    [[#1168], [#1237] by Junghoon Ban\]

### @fedify/vocab

 -  Fixed language-tagged strings and `Link.hreflang` values with extended
    language subtags being dropped or rejected.  Tags such as `zh-YUE`, which
    Mastodon uses for Cantonese posts, are now accepted and parsed into their
    canonical form (`yue`).  Unmodified objects still re-emit the original
    tag through the cached JSON-LD document, but objects serialized afresh
    use the canonical tag.
    [[#1229], [#1231]]
 -  Fixed shared property arrays in vocabulary objects so dereferencing a
    clone no longer changes its source's properties or serialization.
    Constructors and `clone()` also copy supplied plural-value arrays,
    allowing frozen arrays and preventing changes to the caller's arrays.
    Nested objects and URLs retain their identity.
    [[#1207], [#1208]]

### @fedify/vocab-runtime

 -  Added the [FEP-22cd] context to the preloaded JSON-LD contexts.  The default
    document loader now resolves <https://w3id.org/fep/22cd> locally, so
    transient Codeberg Pages outages no longer prevent otherwise valid inbound
    documents with translation metadata from being parsed or verified.
    [[#1214], [#1227]]
 -  Added the [FEP-6757] context to the preloaded JSON-LD contexts.  The default
    document loader now resolves <https://w3id.org/fep/6757> locally, so
    transient Codeberg Pages outages no longer prevent otherwise valid inbound
    documents from being parsed or verified.
    [[#1211], [#1216]]
 -  Fixed the `LanguageString` constructor throwing a `RangeError` for
    language tags with extended language subtags, such as `zh-YUE`.  It now
    stores their canonical form (`yue`) as its `locale`.
    [[#1229], [#1231]]
 -  Fixed the preloaded Mastodon context treating `attributionDomains` values
    as IRIs instead of plain domain name strings.  Values now expand as string
    literals and remain arrays when compacted, matching Mastodon's context.
    [[#1233], [#1235]]

### @fedify/vocab-tools

 -  Fixed generated constructors and `clone()` methods to copy property
    arrays, preventing a clone's remote lookups from changing its source and
    preserving arrays supplied by callers.
    [[#1207], [#1208]]
 -  Fixed generated vocabulary code rejecting language tags with extended
    language subtags, such as `zh-YUE`, in language-tagged strings and
    `fedify:langTag` values.  Code generated by this version requires
    a release of *@fedify/vocab-runtime* that includes this fix.
    [[#1229], [#1231]]


Version 2.2.15
--------------

Released on September 30, 2026.

### @fedify/fedify

 -  Fixed `Context.routeActivity()` passing the caller's unverified document to
    inbox queues and forwarding after verifying a fetched activity.  Queued
    listeners and forwarding now use the verified activity's document.
    [[GHSA-39gj-rchc-q5m3]]
 -  Fixed custom collections named with symbols so they can be served and
    parsed, including ordered collections and pages.  Applications using
    symbol names no longer need to replace them with strings.
    [[#1144], [#1173]]

### @fedify/cfworkers

 -  Fixed `WorkersKvStore` treating stored `null` values as missing keys when
    reading or listing.  Applications can now store and retrieve `null`
    without losing it.
    [[#1175], [#1181]]

### @fedify/denokv

 -  Fixed `DenoKvStore` treating stored `null` values as missing keys when
    reading, listing, or comparing values.  Applications can now store and
    retrieve `null` without losing it.
    [[#1175], [#1181]]

### @fedify/lint

 -  Fixed `outbox-listener-delivery-required` treating a delivery function
    installed by an uncalled or late local setup helper as delivered.  The rule
    now considers a direct setup call before the installed function is used.
    [[#1126], [#1174]]


Version 2.2.14
--------------

Released on September 29, 2026.

### @fedify/fedify

 -  Fixed an unhandled error when a POST request has multiple RFC 9421
    signatures covering `Content-Digest` and an earlier signature fails.
    Verification now reads the body once, allowing later valid signatures
    to be accepted and invalid requests to receive `401 Unauthorized`.
    [[#1108], [#1128]]
 -  Fixed `getAuthenticatedDocumentLoader()` and `getNodeInfo()` logging
    hostnames that fail to resolve as if they had been blocked for pointing
    at a private address, which could send operators looking for an SSRF
    attempt when a remote instance was simply gone.  These failures are now
    logged as “DNS lookup failed for {url}”: at the debug level by
    `getAuthenticatedDocumentLoader()`, and at the error level by
    `getNodeInfo()`, as with its other network failures.
    [[#1062], [#1065]]
 -  Fixed `getAuthenticatedDocumentLoader()` following unbounded chains of
    alternate document links, which could exhaust resources during remote key
    and document resolution.  Alternate links now share the 20-hop limit and
    loop detection with HTTP redirects, and preserve the caller's cancellation
    signal.  \[[GHSA-97w4-f4rq-mgqm] by Adel Zaitri\]
 -  Fixed malformed activity URLs causing an unhandled error on Cloudflare
    Workers instead of a `400 Bad Request` response.
    [[#1115], [#1121]]
 -  Fixed outbound delivery raising `UrlError` instead of `FetchError` when
    resolving an inbox or redirect hostname fails or returns no usable IP
    addresses.  Applications can now distinguish these network failures from
    disallowed destinations; the original error is preserved in `cause`.
    [[#1055], [#1060] by Jiwon Kwon\]

### @fedify/cli

 -  Fixed `fedify lookup` suggesting authorized fetch when a DNS URL validation
    error reaches its error handler.  The hint now suggests checking the
    hostname and network connectivity, and distinguishes DNS failures from
    private-address rejections. [[#1064]]
 -  The `fedify lookup` command now reports HTTP, DNS, and parsing failures
    instead of suggesting authorized fetch for every failure.  It only suggests
    `-a`/`--authorized-fetch` for unsigned object requests that return HTTP 401,
    403, or 404.  Failed lookups retain successful results from other URLs, and
    request timeouts report the `-T`/`--timeout` guidance.
    [[#1063], [#1116]]

### @fedify/express

 -  Fixed `integrateFederation()` breaking the request bodies of routes that
    Fedify does not handle.  The middleware started reading the body of every
    non-`GET` request before Fedify decided whether the route was its own, so
    a body parser mounted after it could receive a truncated body or wait
    forever.  Small bodies usually got through, which is why the problem
    tended to show up only with large ones, such as long posts submitted to
    an application's own API.  The middleware now reads the body only when
    Fedify handles the request.  If you limited the middleware to federation
    paths to work around this, you can remove that workaround.
    [[#1059], [#1061], [#1068]]

### @fedify/fastify

 -  Fixed the plugin failing every request with a body on Node.js.  Building
    the `Request` for Fedify threw
    `RequestInit: duplex option is required when sending a body.`, so every
    `POST` or `PUT` got a 500 response, including activities delivered to the
    inbox.
    [[#1059], [#1061]]
 -  Fixed the plugin breaking the request bodies of routes that Fedify does
    not handle.  The plugin started reading the body of every non-`GET`
    request in its `onRequest` hook, before Fedify decided whether the route
    was its own.  On Deno, which does not require the `duplex` option,
    Fastify's own parsing of a large body could then hang.  The plugin now
    reads the body only when Fedify handles the request.
    [[#1059], [#1061], [#1068]]

### @fedify/koa

 -  Fixed `createMiddleware()` breaking the request bodies of routes that
    Fedify does not handle.  The middleware started reading the body of every
    non-`GET` request before Fedify decided whether the route was its own, so
    a body parser mounted after it could receive a truncated body or wait
    forever.  Small bodies usually got through, which is why the problem
    tended to show up only with large ones, such as long posts submitted to
    an application's own API.  The middleware now reads the body only when
    Fedify handles the request.  If you limited the middleware to federation
    paths to work around this, you can remove that workaround.
    [[#1059], [#1061], [#1068]]

### @fedify/lint

 -  Fixed `outbox-listener-delivery-required` reporting a warning when an outbox
    listener delegates delivery to a helper declared in the same file.  Called
    helpers are now followed through function declarations, function bindings,
    and object-literal methods, including recursive helper calls.  Helpers
    imported from other files are not analyzed.  [[#1054], [#1103]]

### @fedify/postgres

 -  Fixed `PostgresKvStore` rejecting `null` values with a PostgreSQL constraint
    error.  Callers can now store JSON `null`.
    [[#1042], [#1056]]
 -  Fixed `PostgresMessageQueue.listen()` returning before `UNLISTEN` finished
    after aborting.  Awaiting the listener now waits for subscription cleanup
    before the SQL client can be closed.  Cleanup errors are logged instead of
    becoming unhandled rejections.
    [[#1081], [#1089]]

### @fedify/testing

 -  Fixed mock actor, object, and collection dispatcher setters returning the
    federation instead of the setters object, which caused chained settings
    to fail with a `TypeError`.  Settings can now be chained as with a real
    federation.
    [[#1098], [#1127]]

### @fedify/vocab

 -  Fixed parsing a `Note`, `Article`, `ChatMessage`, or `Question` throwing
    `TypeError: Invalid URL` when the sender's JSON-LD context declared
    `_misskey_quote`, `quoteUri`, or `quoteUrl` with `"@type": "@id"`, as
    Misskey-compatible servers do.  Such terms expand to a node carrying `@id`
    rather than `@value`, and only `@value` was read.  A quote URL that cannot
    be parsed at all, such as an inlined quote object without an `id`, is now
    ignored instead of failing the whole object, and ATProto `at://` quote
    URLs are accepted.
    [[#1015], [#1043] by Jang Hanarae\]
 -  Fixed `suppressError: true` being ignored when vocabulary accessors parsed
    embedded JSON-LD values.  Malformed values are now skipped by iterators or
    returned as `null` by singular accessors; calls without suppression continue
    to throw.
    [[#937], [#1136]]

### @fedify/vocab-runtime

 -  Added `UrlError.reason` to distinguish DNS resolution failures (`"dns"`)
    from disallowed URLs (`"disallowed"`) without inspecting error messages
    or `cause`.  Existing constructor calls default to `"disallowed"`.
    [[#1055], [#1060] by Jiwon Kwon\]
 -  Added the [FEP-7aa9] context to the preloaded JSON-LD contexts.  The default
    document loader now resolves <https://w3id.org/fep/7aa9> locally, so
    transient Codeberg Pages outages no longer prevent otherwise valid inbound
    documents from being parsed or verified.
    [[#1078], [#1079]]
 -  Fixed `getDocumentLoader()` following unbounded chains of alternate document
    links, which could exhaust resources during remote key and document
    resolution.  Alternate links now share the 20-hop limit and loop detection
    with HTTP redirects, and preserve the caller's cancellation signal.
    [[GHSA-97w4-f4rq-mgqm] by Adel Zaitri\]
 -  Fixed `getDocumentLoader()` logging hostnames that fail to resolve as
    “Disallowed private URL” errors, as if they had been blocked for pointing
    at a private address.  These failures are now logged as “DNS lookup
    failed for {url}” at the debug level, and the thrown `UrlError` is
    unchanged.  [[#1062]]

### @fedify/vocab-tools

 -  Fixed generated decoders for properties whose range is `fedify:url`
    reading only literal (`@value`) values, so an IRI-valued (`@id`) value
    made them throw `TypeError: Invalid URL`.  They now read both forms,
    accept ATProto `at://` URIs, and skip a value that cannot be parsed
    instead of throwing.
    [[#1015], [#1043] by Jang Hanarae\]
 -  Fixed generated vocabulary accessors ignoring `suppressError: true` when
    parsing embedded JSON-LD values.  Generated iterators now skip malformed
    values, and singular accessors return `null`; calls without suppression
    continue to throw.
    [[#937], [#1136]]

### @fedify/webfinger

 -  Fixed `lookupWebFinger()` logging hostnames that fail to resolve as
    “Invalid URL for WebFinger resource descriptor” errors.  These failures
    are now logged as “DNS lookup failed for {url}” at the debug level.
    `lookupWebFinger()` still returns `null` in this case.
    [[#1062]]


Version 2.2.13
--------------

Released on September 21, 2026.

### @fedify/fedify

 -  Fixed the inbox accepting activities from any actor at all.  Fedify
    verified the signature on an incoming delivery, but took the signing key's
    own word for whom it belonged to: the `owner` of a `CryptographicKey` and
    the `controller` of a `Multikey` were believed as served, even though the
    key document and the claim inside it come from the same host.  Anyone with
    an ordinary HTTP server could therefore have an activity accepted as
    coming from any actor in the world, whether or not that actor existed.
    All three inbound authentication paths were affected—HTTP Signatures,
    Linked Data Signatures, and Object Integrity Proofs—and the latter two
    require no HTTP signature on the request at all.  A key's claimed owner is
    now resolved and has to link back to the key before the key is usable, and
    a key that names no owner of its own is attributed to the actor whose
    document carried it.  \[[GHSA-q9f8-5hc7-898f]]
 -  Fixed `getKeyOwner()`, and therefore `Context.getSignedKeyOwner()`,
    accepting a key document dressed up as another origin's actor document.
    A host that served a key could describe itself as any actor and list the
    key as that actor's own, which let an attacker pass an authorized fetch
    under a borrowed identity and read whatever access control had reserved
    for it.  Only the origin that serves an actor id can now speak for it.
    [[GHSA-q9f8-5hc7-898f]]
 -  Public keys cached before this release are no longer read back, since the
    owner recorded in them was never verified.  Applications using the
    built-in key cache need no action; those passing a custom `KeyCache`
    implementation to `verifyRequest()`, `verifyJsonLd()`, or `verifyObject()`
    should discard its contents once on upgrade.  \[[GHSA-q9f8-5hc7-898f]]
 -  Fixed an SSRF vulnerability in outbound activity delivery that allowed inbox
    URLs and redirects to target private network addresses.  Delivery now checks
    each destination unless `allowPrivateAddress` is explicitly enabled for
    local testing.  \[[GHSA-f59r-8gcj-68f2]]
 -  Fixed unbounded reads of authenticated documents, NodeInfo responses, and
    inbox bodies that could exhaust memory.  JSON bodies are now limited to 16
    MiB.  Oversized inbox requests receive `413 Content Too Large`.
    [[GHSA-mc44-6cfg-2v6w]]

### @fedify/redis

 -  Fixed `RedisKvStore.set()` failing when the `ttl` option was not a whole
    number of seconds.  The duration was handed to Redis `SETEX` unchanged, and
    `SETEX` takes only whole seconds, so the write was rejected with
    `ERR value is not an integer or out of range` instead of being stored with
    a rounded expiry.  The TTL is now rounded up to the next whole second.  A
    zero or negative duration, which `SETEX` also rejects, now stores the value
    for one second, the shortest expiry that command can express.  The
    one-second granularity is `SETEX`'s rather than Redis's; `SET` with `PX`
    supports millisecond expiries.
    [[#1028], [#1034] by Heewon Chae\]

### @fedify/vocab-runtime

 -  Fixed unbounded reads of remote JSON-LD and HTML documents that could
    exhaust memory.  JSON responses are now limited to 16 MiB after
    decompression; HTML discovery is limited to 1 MiB.  \[[GHSA-mc44-6cfg-2v6w]]

### @fedify/webfinger

 -  Fixed unbounded reads of WebFinger descriptors that could exhaust memory.
    Responses are now limited to 16 MiB after decompression; oversized
    responses return `null`.  \[[GHSA-mc44-6cfg-2v6w]]


Version 2.2.12
--------------

Released on September 15, 2026.

### @fedify/postgres

 -  Fixed `PostgresKvStore` storing values as JSONB strings rather than JSONB
    objects when it was constructed with the `initialized: true` option.  The
    option skipped the driver's JSON serialization probe along with the table's
    schema DDL, so every value was serialized twice and every later read of the
    row returned a string, including reads from a store that never passed the
    option.  The option now skips only the DDL.
    [[#1031], [#1033] by Heewon Chae\]
 -  Fixed `PostgresMessageQueue` storing messages as JSONB strings rather than
    JSONB objects when it was constructed with the `initialized: true` option.
    The option skipped the driver's JSON serialization probe along with the
    table's schema DDL, so every message was serialized twice and a listener
    received a string with no recognizable task type, silently dropping the
    queued work.  The option now skips only the DDL.
    [[#1014], [#1032] by Heewon Chae\]


Version 2.2.11
--------------

Released on August 23, 2026.

### @fedify/fedify

 -  Fixed some public relay subscription requests being rejected by
    implementations that compare `Follow.object` as a plain URL without JSON-LD
    expansion.  The Public collection in relay `Follow` activities is now
    serialized as its full ActivityStreams URI instead of a compact IRI.
    [[#998], [#1008] by Jiwon Kwon\]

### @fedify/cli

 -  Added a permanent removal warning to the `fedify init` command for Linux
    and other Unix-like system users before deleting existing content in the
    project directory.
    [[#989], [#997] by Jungmin Yoon\]

### @fedify/init

 -  Added permanent removal warning for Linux or other UNIX-like system users
    before delete the existing content in the project directory.
    [[#989], [#997] by Jungmin Yoon\]

### @fedify/lint

 -  Fixed `@fedify/lint` actor property requirement rules reporting false
    positives when an actor dispatcher returns `null` for an actor that was not
    found.  Non-null actor returns are still checked for the configured
    properties.  [[#974]]

### @fedify/vocab-runtime

 -  Added the [Controlled Identifiers v1.0] context to the preloaded JSON-LD
    contexts.  The default document loader now resolves
    <https://www.w3.org/ns/cid/v1> locally, so transient W3C outages no longer
    prevent otherwise valid inbound documents from being parsed or verified.
    [[#932]]


Version 2.2.10
--------------

Released on August 22, 2026.

### @fedify/fedify

 -  Fixed a server-side request forgery (SSRF) vulnerability in authenticated
    document loaders, where an otherwise public document URL could redirect a
    signed request to a loopback, link-local, or private address.  Redirect
    targets are now validated before they are fetched, while the explicit
    `allowPrivateAddress` option continues to permit private addresses.
    [[CVE-2026-77632] by Jace\]
 -  Standalone key documents whose `id` differs from the requested key URL are
    now rejected instead of being cached under the wrong URL.
    [[#963], [#980] by Junseok Oh\]

### @fedify/elysia

 -  Fixed duplicate response headers on Elysia 1.4.18 and earlier, which
    append both `set.headers` and the returned `Response`'s own headers
    without deduplication.  The `fedify()` plugin no longer sets the headers
    in both places.
    [[#970], [#972] by Kyujin Lim\]

### @fedify/vocab-runtime

 -  Added the [FEP-ef61] context to preloaded JSON-LD contexts.  The
    <https://w3id.org/fep/ef61> URL redirects to a Codeberg Pages host which
    suffers recurring outages; during one, JSON-LD expansion of any document
    referencing this URL fails before application handlers can run.
    [[#982], [#928]]
 -  Changed `miscellany` context to match public version 1.0.1,
    which fixes a bug with re-compacting Mastodon and similar content using
    `boolean` flags (`manuallyApprovesFollowers`, `sensitive`).
    [[#1002], [#1003] by Evan Prodromou\]


Version 2.2.9
-------------

Released on July 29, 2026.

### @fedify/vocab-runtime

 -  Added <https://purl.archive.org/miscellany> (the
    [SWICG ActivityPub Miscellaneous Terms] context, referenced by every Bridgy
    Fed activity) to preloaded JSON-LD contexts.  The context is served through
    purl.archive.org, which suffers recurring outages; during one, JSON-LD
    expansion of any activity referencing this URL fails before application
    handlers can run. [[#965] by Michael Barrett]


Version 2.2.8
-------------

Released on July 19, 2026.

### @fedify/vocab-runtime

 -  Fixed document loaders rejecting public URLs backed by CNAMEs on
    Cloudflare Workers.  `validatePublicUrl()` now ignores non-IP aliases
    returned alongside DNS lookup results while continuing to validate every
    resolved IP address, and rejects lookups that return no IP addresses.
    [[#956], [#957] by SJang1]

### @fedify/cfworkers

 -  Fixed `WorkersMessageQueue.enqueueMany()` failing when the given messages
    exceeded Cloudflare Queues' batch limits of 100 messages or 256 KB per
    batch, which could happen when delivering activities to a large audience.
    The method now estimates the serialized size of each message and splits
    the messages into multiple `sendBatch()` calls that stay within the
    limits.  [[#958], [#960] by SJang1]


Version 2.2.7
-------------

Released on July 15, 2026.

### @fedify/fedify

 -  Fixed a server-side request forgery (SSRF) vulnerability in the
    `getNodeInfo()` function and the `Context.lookupNodeInfo()` method, where
    the NodeInfo document URL advertised in a remote server's
    `/.well-known/nodeinfo` response was fetched without checking that it
    points to a public address.  A malicious server could direct the link to
    a loopback, link-local, or private address—or to a `data:` URL—causing
    Fedify to fetch internal resources and return their contents to the
    caller.  Both requests, including any redirect hops, are now validated
    against private and non-public addresses, consistent with the protections
    already applied to WebFinger lookups and the built-in document loader.
    [[CVE-2026-62857]]

 -  Fixed custom collection dispatchers registered through
    `FederationBuilder.setCollectionDispatcher()` and
    `setOrderedCollectionDispatcher()` returning `404 Not Found` after
    `build()`.  `build()` now copies the collection callbacks and item types
    onto the built federation, so the registered routes dispatch their
    collections instead of being treated as unknown routes.
    [[#849], [#851] by ChanHaeng Lee]

 -  Fixed split-origin WebFinger responses for `acct:` aliases on the web
    origin host.  When a local actor is queried through the server-origin
    `acct:` alias, Fedify now returns the canonical handle-host `acct:` URI as
    the JRD `subject` and keeps the queried `acct:` URI in `aliases`.
    [[#920], [#921]]

### @fedify/vocab

 -  Fixed Activity Vocabulary parsing so malformed language tags in remote
    JSON-LD language maps no longer abort parsing with a `RangeError`.  Fedify
    now ignores only the malformed language-tagged value and continues parsing
    the rest of the object.  [[#847], [#848]]

### @fedify/cli

 -  Fixed `fedify nodeinfo` choosing SVG favicons whose filenames use
    uppercase `.SVG` extensions or include query strings or fragments.  The
    command now ignores those SVG favicon links and falls back to
    `/favicon.ico` before rendering terminal art.
    [[#891], [#918] by Junghoon Ban]


Version 2.2.6
-------------

Released on June 27, 2026.

### @fedify/fedify

 -  Fixed outbound activity delivery aborting when Linked Data Signatures
    creation fails during JSON-LD canonicalization.  Fedify now logs the
    signing failure and continues delivery without the Linked Data Signature
    for JSON-LD processing failures, while still surfacing key, configuration,
    and programming errors from signing.  [[#824], [#842] by Lee ByeongJun]

 -  Fixed inbox verification crashing when a remote actor document contains a
    malformed `publicKey` entry.  Fedify now treats the malformed key as a
    failed key lookup so HTTP Signatures verification fails normally instead of
    returning a server error.  [[#825], [#844] by Lee ByeongJun]


Version 2.2.5
-------------

Released on June 5, 2026.

### @fedify/cli

 -  Fixed `fedify` command failing under Deno 2.8+/TypeScript 6.0 where
    `setTimeout()` returns `Timeout` instead of `number`.  Used
    `ReturnType<typeof setTimeout>` for the `signalTimers` WeakMap so it
    is compatible across all TypeScript/Deno versions.  [[#789] by Rui Chen]

[#789]: https://github.com/fedify-dev/fedify/pull/789


Version 2.2.4
-------------

Released on June 4, 2026.

### @fedify/vocab-runtime

 -  Fixed `validatePublicUrl()` allowing special-use IPv4 ranges, such as
    shared address space, benchmarking, multicast, reserved, and documentation
    ranges, which could bypass private network protections in remote document
    loading.  [[CVE-2026-50131]]

 -  Fixed `validatePublicUrl()` allowing IPv6 translation and tunneling
    prefixes, including NAT64, Teredo, and 6to4 addresses, which could bypass
    private network protections in remote document loading.  [[CVE-2026-50131]]

[CVE-2026-50131]: https://github.com/fedify-dev/fedify/security/advisories/GHSA-xw9q-2mv6-9fr8


Version 2.2.3
-------------

Released on May 21, 2026.

### @fedify/fedify

 -  Fixed a security vulnerability in Linked Data Signature verification that
    could allow certain signed activities to be interpreted differently than
    intended.  [[CVE-2026-42462]]

[CVE-2026-42462]: https://github.com/fedify-dev/fedify/security/advisories/GHSA-9rfg-v8g9-9367


Version 2.2.2
-------------

Released on May 15, 2026.

### @fedify/fedify

 -  Fixed `doubleKnock()` so transient transport failures such as DNS hiccups
    no longer leak raw `TypeError`s.  Idempotent authenticated document
    fetches are retried once, and remaining transport failures are reported as
    `FetchError` with the original error as the cause.  [[#762], [#763]]

 -  Fixed a `TypeError` thrown when Activity Vocabulary constructors received
    a `Temporal.Instant` or `Temporal.Duration` produced by an implementation
    other than the bundled `@js-temporal/polyfill` (for example, the native
    `Temporal` shipped with Node.js 26+).  Internal `instanceof` checks have
    been replaced with `Symbol.toStringTag`-based guards so any spec-conformant
    Temporal value is accepted.  Generated _\*.d.ts_ declarations no longer
    import from `@js-temporal/polyfill`; they reference the ambient `Temporal`
    namespace through the `esnext.temporal` lib instead, which removes the
    nominal mismatch with native Temporal types.  TypeScript 6.0 or later is
    required to consume the type declarations.  [[#767], [#768]]

[#762]: https://github.com/fedify-dev/fedify/issues/762
[#763]: https://github.com/fedify-dev/fedify/pull/763
[#767]: https://github.com/fedify-dev/fedify/issues/767
[#768]: https://github.com/fedify-dev/fedify/pull/768

### @fedify/vocab-runtime

 -  Added `isTemporalInstant()` and `isTemporalDuration()` type guards that
    accept both polyfill and native `Temporal` values via `Symbol.toStringTag`.
    [[#767], [#768]]

 -  Added the `@fedify/vocab-runtime/temporal` subpath export so consumers
    can import the new `Temporal` type guards without pulling in the rest of
    the runtime.  [[#767], [#768]]

### @fedify/postgres

 -  Generated _\*.d.ts_ declarations no longer import from
    `@js-temporal/polyfill`; they reference the ambient `Temporal` namespace
    through the `esnext.temporal` lib instead, so `pollInterval` and
    `handlerTimeout` accept native `Temporal.Duration` values from Node.js
    26+ without a nominal type mismatch.  TypeScript 6.0 or later is
    required to consume the type declarations.  [[#767], [#768]]

### @fedify/redis

 -  Generated _\*.d.ts_ declarations no longer import from
    `@js-temporal/polyfill`; they reference the ambient `Temporal` namespace
    through the `esnext.temporal` lib instead, so `pollInterval` accepts
    native `Temporal.Duration` values from Node.js 26+ without a nominal type
    mismatch.  TypeScript 6.0 or later is required to consume the type
    declarations.  [[#767], [#768]]

### @fedify/sqlite

 -  Generated _\*.d.ts_ declarations no longer import from
    `@js-temporal/polyfill`; they reference the ambient `Temporal` namespace
    through the `esnext.temporal` lib instead, so `pollInterval` accepts
    native `Temporal.Duration` values from Node.js 26+ without a nominal type
    mismatch.  TypeScript 6.0 or later is required to consume the type
    declarations.  [[#767], [#768]]

### @fedify/mysql

 -  Generated _\*.d.ts_ declarations no longer import from
    `@js-temporal/polyfill`; they reference the ambient `Temporal` namespace
    through the `esnext.temporal` lib instead, so `pollInterval` and
    `handlerTimeout` accept native `Temporal.Duration` values from Node.js
    26+ without a nominal type mismatch.  TypeScript 6.0 or later is
    required to consume the type declarations.  [[#767]]


Version 2.2.1
-------------

Released on May 10, 2026.

### @fedify/vocab-runtime

 -  Fixed `validatePublicUrl()` allowing private IPv4 addresses encoded as
    IPv4-mapped IPv6 URL literals, such as `http://[::ffff:7f00:1]/`, which
    could bypass private network protections in remote document loading.


Version 2.2.0
-------------

Released on April 28, 2026.

### @fedify/fedify

 -  Shipped an [Agent Skills] bundle at *skills/fedify/* and declared it in
    *package.json* through the `agents.skills` field.  The skill teaches AI
    coding agents how to *use* Fedify inside a consumer's project (builder
    pattern, dispatchers, framework integrations, vocabulary, keys, queues
    and storage, observability, CLI, and common pitfalls).  Projects that
    run a tool implementing the Agent Skills spec, such as [skills-npm],
    will pick up the skill automatically from *node\_modules*, keeping the
    guidance in sync with the installed Fedify version.  [[#711], [#712]]

 -  Added `setOutboxListeners()` and `OutboxContext` for handling
    client-to-server `POST` requests to actor outboxes.  Outbox listeners use
    application-defined authorization through `.authorize()`, catch activity
    types with `.on()`, and require explicit delivery through
    `ctx.sendActivity()` or `ctx.forwardActivity()`.  Fedify now also logs a
    runtime warning when an outbox listener returns without delivering the
    posted activity.
    [[#430], [#688]]

 -  Allowed actor dispatchers to return `Tombstone` for deleted accounts.
    Fedify now serves those actor URIs as `410 Gone` with the serialized
    tombstone body, and the corresponding WebFinger lookups also return
    `410 Gone` instead of pretending the account was never handled.
    Added a `RequestContext.getActor()` overload that can return those
    tombstones to application code when called with
    `{ tombstone: "passthrough" }`.
    [[#644], [#680]]

 -  Added `DoubleKnockOptions.maxRedirection` to configure the maximum number
    of redirects followed by `doubleKnock()`.
    `getAuthenticatedDocumentLoader()` now also respects
    `GetAuthenticatedDocumentLoaderOptions.maxRedirection`.

 -  Improved interoperability with threadiverse software by serializing the
    public audience as the full `https://www.w3.org/ns/activitystreams#Public`
    URI in outgoing activities' `to`, `cc`, `bto`, `bcc`, and `audience`
    fields, instead of the compacted `as:Public` or `Public` CURIEs that
    JSON-LD compaction would otherwise produce.  Some ActivityPub
    implementations, [Lemmy] included, match those fields as plain URLs
    without JSON-LD expansion and would silently drop activities carrying
    the CURIE form; see [LemmyNet/lemmy#6465].  The rewrite is gated on a
    URDNA2015 canonical-form equivalence check, so an application-defined
    `@context` that redefines the `as:` prefix or the bare `Public` term
    is preserved as is.  The rewrite is also applied before
    `eddsa-jcs-2022` Object Integrity Proof signing so the signed bytes
    match what is sent on the wire.  [[#710], [#721]]

 -  Improved interoperability with [Pixelfed] by serializing outgoing
    activities' `attachment` fields as arrays even when there is only one
    attachment.  JSON-LD compaction would otherwise emit a scalar value for
    single attachments, but Pixelfed currently expects an array and may reject
    incoming posts; see [pixelfed/pixelfed#6588].  [[#721]]

[Agent Skills]: https://agentskills.io/
[skills-npm]: https://github.com/antfu/skills-npm
[Lemmy]: https://join-lemmy.org/
[LemmyNet/lemmy#6465]: https://github.com/LemmyNet/lemmy/issues/6465
[Pixelfed]: https://pixelfed.org/
[pixelfed/pixelfed#6588]: https://github.com/pixelfed/pixelfed/issues/6588
[#430]: https://github.com/fedify-dev/fedify/issues/430
[#644]: https://github.com/fedify-dev/fedify/issues/644
[#680]: https://github.com/fedify-dev/fedify/pull/680
[#688]: https://github.com/fedify-dev/fedify/pull/688
[#710]: https://github.com/fedify-dev/fedify/pull/710
[#711]: https://github.com/fedify-dev/fedify/issues/711
[#712]: https://github.com/fedify-dev/fedify/pull/712
[#721]: https://github.com/fedify-dev/fedify/pull/721

### @fedify/lint

 -  Added the `outbox-listener-delivery-required` rule.  It warns when an
    outbox listener registered through `setOutboxListeners()` returns without an
    explicit delivery call, which would otherwise leave a posted client
    activity unfederated.  [[#430], [#688]]

### @fedify/testing

 -  Added `createOutboxContext()` plus `postOutboxActivity()` and mock
    `setOutboxListeners()` support so outbox listeners using either
    `sendActivity()` or `forwardActivity()` can be tested without spinning up
    a live federation server.  [[#430], [#688]]

### @fedify/vocab-runtime

 -  Added `DocumentLoaderFactoryOptions.maxRedirection` to configure the
    maximum number of redirects followed by `getDocumentLoader()`.

### @fedify/vocab

 -  Added `Tombstone.formerType` plus generated entity type helpers for deleted
    vocabulary objects.  Applications can now construct tombstones with Fedify
    entity classes such as `Person`, and `@fedify/vocab` now exports
    `$EntityType`, `isEntityType()`, and `getEntityTypeById()` for working with
    those references.  Unknown remote `formerType` values are ignored with a
    warning instead of making the whole tombstone fail to parse.
    [[#645], [#681]]

 -  Added [FEP-044f] vocabulary support for Mastodon-style quote posts.
    [[#452], [#679]]

     -  Added `QuoteRequest` and `QuoteAuthorization` classes.
     -  Added `canQuote` to `InteractionPolicy`.
     -  Added `quote` and `quoteAuthorization` properties to `Article`,
        `ChatMessage`, `Note`, and `Question`.

 -  Added vocabulary types for [FEP-0837], economic resource coordination
    in federated networks.  [[#578] by Samuel Brinkmann]

     -  Added `Proposal` class for publishing offers or requests.
     -  Added `Intent` class for describing economic transactions within
        a proposal, with `action`, `resourceConformsTo`, `resourceQuantity`,
        `availableQuantity`, and `minimumQuantity` properties.
     -  Added `Measure` class for representing quantities with units of
        measure, with `unit` and `numericalValue` properties.

[#452]: https://github.com/fedify-dev/fedify/issues/452
[#578]: https://github.com/fedify-dev/fedify/issues/578
[#645]: https://github.com/fedify-dev/fedify/issues/645
[#679]: https://github.com/fedify-dev/fedify/pull/679
[#681]: https://github.com/fedify-dev/fedify/pull/681

### @fedify/vocab-tools

 -  Added the `fedify:vocabEntityType` pseudo-scalar to the vocabulary
    generator.  Vocabulary properties can now accept generated Fedify entity
    constructors instead of arbitrary IRIs when the schema wants a reference to
    a known vocabulary type.  Generated code now also emits the supporting
    `$EntityType`, `isEntityType()`, and `getEntityTypeById()` helpers for
    working with those references.  [[#645], [#681]]

### @fedify/cli

 -  Made `fedify lookup --recurse` honor `-p`/`--allow-private-address`
    for recursively discovered object URLs, matching the policy already used
    by `-t`/`--traverse`.  Recursive lookups still reject private or
    localhost targets by default unless users explicitly opt in.
    [[#700], [#718]]

 -  Added [FEP-044f] `quote` support to `fedify lookup --recurse`, so the CLI
    can follow both the new quote-post relation and the older `quoteUrl`
    compatibility surface.  [[#452], [#679]]

[#700]: https://github.com/fedify-dev/fedify/issues/700
[#718]: https://github.com/fedify-dev/fedify/pull/718

### @fedify/solidstart

 -  Added `@fedify/solidstart` package for integrating Fedify with
    [SolidStart].  It provides `fedifyMiddleware()` for request handling
    with SolidStart's middleware system.
    [[#476], [#601] by Hyeonseo Kim and [#652] by ChanHaeng Lee]

[SolidStart]: https://start.solidjs.com/
[#476]: https://github.com/fedify-dev/fedify/issues/476
[#601]: https://github.com/fedify-dev/fedify/pull/601
[#652]: https://github.com/fedify-dev/fedify/pull/652

### @fedify/nuxt

 -  Added `@fedify/nuxt` package for integrating Fedify with [Nuxt].
    It provides a Nuxt module that delegates non-federation requests to Nuxt,
    supports shared-route content negotiation, and returns deferred
    `406 Not Acceptable` when Fedify routes are requested without
    ActivityPub-compatible `Accept` headers and Nuxt has no matching page.
    [[#149], [#674] by ChanHaeng Lee]

[Nuxt]: https://nuxt.com/
[#149]: https://github.com/fedify-dev/fedify/issues/149
[#674]: https://github.com/fedify-dev/fedify/pull/674

### @fedify/init

 -  Added a `--allow-non-empty` option to `fedify init` for automated
    scaffolding in directories that already contain unrelated files.  The
    command still fails before making changes if any file that Fedify would
    generate already exists, avoiding accidental merges or appends.
    [[#716], [#717]]

 -  Fixed `fedify init` so that a directory containing only a freshly
    initialized Git repository is treated as empty.  Directories whose Git
    `HEAD` already resolves to a commit, whose Git metadata contains loose or
    packed refs, stored objects, an index, or reflogs, or that contain any
    files besides *.git*, still require the existing non-empty-directory
    confirmation.  [[#716], [#717]]

 -  Fixed generated *biome.json* files to use Biome 2 configuration syntax,
    matching the `@biomejs/biome` version that `fedify init` installs.
    Generated projects now enable import organization through Biome's
    `assist.actions.source.organizeImports` setting instead of the removed
    top-level `organizeImports` option.  [[#716], [#717]]

 -  Fixed errors when using `fedify init` with certain web framework
    integration packages (Astro, ElysiaJS, Nitro) alongside `@fedify/mysql`.
    Environment variables are now properly loaded at runtime, resolving the
    `TypeError: Cannot read properties of undefined` from `mysql2`.
    [[#649], [#656] by ChanHaeng Lee]

 -  Supported [Nuxt] as a web framework option in `fedify init`, with
    templates for federation setup, logging, and Nitro middleware.
    [[#149], [#675] by ChanHaeng Lee]

[#649]: https://github.com/fedify-dev/fedify/issues/649
[#656]: https://github.com/fedify-dev/fedify/pull/656
[#675]: https://github.com/fedify-dev/fedify/pull/675
[#716]: https://github.com/fedify-dev/fedify/issues/716
[#717]: https://github.com/fedify-dev/fedify/pull/717

### Docs

 -  Added a per-page Markdown action to the docs site so readers can open or
    copy the LLM-friendly Markdown for the current page without guessing the
    generated `*.md` path or starting from *llms.txt*.  The action is now
    available directly from each documentation page while *llms.txt* and
    *llms-full.txt* continue to exclude high-noise pages such as the changelog,
    contribution guide, *README.md*, and sponsors page.  [[#706], [#715]]

 -  Added [*Building a federated blog* tutorial] showing how to layer
    ActivityPub federation onto an [Astro] + [Bun] blog: actor setup,
    follower management, SQLite persistence, sending `Create`/`Update`/
    `Delete(Article)` activities on server startup, and receiving
    `Create`/`Update`/`Delete(Note)` inbox activities as comments.
    [[#691], [#695]]

 -  Added a new tutorial, [*Building a threadiverse community platform*], that
    walks through building a Lemmy-style community server with Fedify and
    Next.js.  Where the existing [*Creating your own federated microblog*]
    tutorial is actor- and timeline-centric, this one is community-centric: it
    models communities as `Group` actors, threads as `Page` objects wrapped in
    `Create`, replies as `Note` objects, and the community-side `Announce`
    redistribution that threadiverse software (Lemmy, Mbin, NodeBB) uses to fan
    activity out to every subscriber.  [[#704], [#710]]

 -  Added [*Creating an image sharing service* tutorial], a Pixelfed-style
    image-sharing companion to the microblog walk-through.  Built on Nuxt 4
    and the new `@fedify/nuxt` integration, the tutorial covers actor
    dispatchers, key pairs, follow/unfollow flows, image-bearing
    `Create(Note)` fan-out and reception, an outbound `Like`/`Undo(Like)`
    heart toggle, and threaded comments through `inReplyTo`.  The
    [companion example repository] keeps one commit per chapter at the
    bottom of its log, with a few rehearsal-driven follow-ups landed on top,
    and the federation flows are demonstrated against both Mastodon and
    Pixelfed.  [[#693]]

 -  Added a custom collections cookbook example for bookmark-like data,
    demonstrating cursor pagination, URI-template filtering, collection
    counters, actor stream links, and requester-aware collections using
    `ctx.getSignedKeyOwner()`.  [[#694], [#722]]

[*Building a federated blog* tutorial]: https://fedify.dev/tutorial/astro-blog
[Astro]: https://astro.build/
[Bun]: https://bun.sh/
[*Building a threadiverse community platform*]: https://fedify.dev/tutorial/threadiverse
[*Creating your own federated microblog*]: https://fedify.dev/tutorial/microblog
[*Creating an image sharing service* tutorial]: https://fedify.dev/tutorial/content-sharing
[companion example repository]: https://github.com/fedify-dev/content-sharing
[#691]: https://github.com/fedify-dev/fedify/issues/691
[#693]: https://github.com/fedify-dev/fedify/issues/693
[#694]: https://github.com/fedify-dev/fedify/issues/694
[#695]: https://github.com/fedify-dev/fedify/pull/695
[#704]: https://github.com/fedify-dev/fedify/issues/704
[#706]: https://github.com/fedify-dev/fedify/issues/706
[#715]: https://github.com/fedify-dev/fedify/pull/715
[#722]: https://github.com/fedify-dev/fedify/pull/722


Version 2.1.33
--------------

Released on December 20, 2026.

### @fedify/fedify

 -  Reject RFC 9421 HTTP signatures with insufficient request
    coverage.  Fedify also declines `Accept-Signature` challenges that
    request insufficient coverage.  \[[GHSA-hf54-gfqq-c65c]]
 -  Built-in federation document, context, and authenticated document
    loaders now use a 10-second deadline per call.  Use
    `documentLoaderTimeout` to adjust the duration or set it to `null` to
    disable the deadline.  The default key cache can record a timeout for an
    uncached key without overwriting a concurrent lookup's verified result.
    [[#1441], [#1489] by Hong Minhee\]
 -  Fixed the CommonJS declarations for `@fedify/fedify/runtime` so TypeScript
    can check the legacy runtime import with `skipLibCheck` disabled.
    [[#1425], [#1491] by Hong Minhee\]
 -  Object Integrity Proof verification now skips proofs that declare an
    unsupported cryptosuite while still validating supported proofs and their
    authorship.  An unsupported-only proof set cannot authenticate an object.
    If inbox workers run separately, upgrade all workers before upgrading the
    servers that enqueue work.  Older workers may fail to parse activities
    containing embedded actors with unsupported inline assertion keys.
    [[#1476], [#1486] by Hong Minhee\]

### @fedify/cli

 -  `fedify lookup` now reports the built-in 10-second document loader
    timeout.  An explicit `-T`/`--timeout` in seconds overrides that
    default for ordinary and authenticated document fetches.  A timeout during
    collection traversal exits with status 1 even with `--suppress-errors`.
    [[#1441], [#1489] by Hong Minhee\]

### @fedify/nestjs

 -  Fixed Fedify-handled NestJS requests reaching downstream handlers while the
    HTTP response was still open.  The middleware now finishes the response,
    preventing controllers from trying to set headers that Fedify already sent.
    [[#1485], [#1488] by Hong Minhee\]

### @fedify/postgres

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

### @fedify/vocab

 -  Actors can publish unsupported inline `Multikey` entries alongside
    supported assertion methods.  The unsupported entries are omitted from
    key lookup.  An unsupported key embedded directly in a proof's
    `verificationMethod` still fails to decode.  Existing negative key cache
    entries may delay recovery briefly after upgrading.
    [[#1476], [#1486] by Hong Minhee\]

### @fedify/vocab-runtime

 -  Built-in document loaders now time out after 10 seconds per call.  The
    deadline covers redirects, alternate documents, and response bodies.
    Pass a `timeout` in milliseconds to change it, or `null` to disable it.
    [[#1441], [#1489] by Hong Minhee\]
 -  Fixed TypeScript declaration checking for `@fedify/vocab-runtime/jsonld`.
    The package continues to use the JSON-LD types already available to the
    consumer.
    [[#1425], [#1491] by Hong Minhee\]


Version 2.1.32
--------------

Released on November 17, 2026.

### @fedify/fedify

 -  Fixed `Context.sendActivity()` and `InboxContext.forwardActivity()` giving
    up on the remaining deliveries when one recipient failed.  The immediate
    delivery paths now wait for every delivery they have already started before
    propagating the error, so the remaining recipients are still reached on
    runtimes such as Cloudflare Workers, which may terminate an isolate once
    the error response is returned.  This applies both to `immediate: true` and
    to federations without an outbox queue.
    [[#1380], [#1388]]
 -  Fixed `CryptoKey` and `CryptoKeyPair` values obtained from `node:crypto`
    being rejected by `ActorKeyPairsDispatcher`, `SharedInboxKeyDispatcher`,
    `SenderKeyPair`, `signRequest()`, `createProof()`, `signObject()`,
    `createSignature()`, `signJsonLd()`, `exportJwk()`, and the authenticated
    document loader APIs when `@types/node` 24.7.0 or later is installed.
    Those APIs now accept a structural key type that both Node.js and
    DOM/Web Worker keys satisfy, while the keys returned by Fedify keep the
    ambient `CryptoKey` types.  `SenderKeyPair` and
    `SharedInboxKeyDispatcher` take a type parameter that defaults to
    `CryptoKey`, so code that reads a key pair or calls a dispatcher keeps the
    narrower type.
    [[#554], [#1391]]
 -  Fixed Linked Data Signature verification rejecting documents with unmapped
    extension properties, such as an undefined `quoteUri`, that the sender's
    JSON-LD processor discards.  Discarded properties are not authenticated by
    the signature.  Outbound signing still rejects lossy input, and verification
    continues to reject relative IRIs and unsafe graph structures.
    [[#1405], [#1411]]
 -  Fixed Linked Data Signatures being emitted with a JSON-LD context that no
    longer resolves.  The attached `signature` object now uses
    `https://w3id.org/security/v1` instead of
    `https://w3id.org/identity/v1`, which redirects to an unreachable host.
    Documents signed through `signJsonLd()` or `attachSignature()` whose
    context does not define `signature` now also get a minimal inline
    definition of that term, so the signed document remains valid JSON-LD.
    Documents that already carry a `proof` are left unchanged, since a new
    context definition would invalidate the proof.  Activities queued for
    fanout before the upgrade also keep their original proof-covered JSON when
    replayed.  Incoming signatures that still use `identity/v1` continue to
    verify.  [[#664]]
 -  Fixed automatic queue worker startup failures becoming unhandled promise
    rejections.  When `manuallyStartQueue` was left `false` and a `MessageQueue`
    implementation could not start listening, such as `WorkersMessageQueue` on
    Cloudflare Workers whose `listen()` throws a `TypeError`, the rejection from
    the implicit startup in inbox handling and in `Context.sendActivity()` was
    discarded.  It is now logged as a warning once per `Federation` instance,
    and a synchronous throw from one queue no longer prevents the remaining
    queues from starting.  The failed worker is not retried, so restart the
    process after fixing the queue.  `Federation.startQueue()` still rejects so
    callers that start workers deliberately see the error, and Cloudflare
    Workers deployments should set `manuallyStartQueue: true` to avoid the
    warning entirely.
    [[#1381], [#1390]]
 -  Fixed inbox handling that treated valid date-times without seconds, such
    as `2024-01-01T10:00Z` or `2024-01-01T10:00.5Z`, as permanently malformed.
    Activity Streams 2.0 allows seconds to be omitted, so activities with such
    date-times are no longer rejected or dropped.  Activities whose
    `Question.closed` is a date-like but impossible value, such as
    `2024-02-31T10:00.5Z`, are now treated as malformed instead of being
    accepted with `closed` discarded.
    [[#1339], [#1347] by ChanHaeng Lee\]
 -  Fixed incoming Linked Data Signatures without a `created` field being
    treated as unsigned.  Valid `RsaSignature2017` signatures without that field
    now verify through the JSON-LD APIs and inbox, including queued inbox
    processing, and are forwarded when `skipIfUnsigned` is enabled.
    Malformed signature objects now produce a debug log with
    their property names.  Invalid creator URLs now fail verification without
    throwing an exception.  Outgoing signatures still include `created`.
    [[#1406], [#1413]]
 -  Fixed singleton `attachment` values being serialized as objects in actor,
    object, and collection responses, which caused Mastodon to ignore a single
    profile field.  Served responses and newly generated activity deliveries
    now preserve attachment arrays when the JSON-LD context permits it.
    Documents containing existing proofs or Linked Data signatures are left
    unchanged by the compatibility rewrite.  New normalized deliveries are
    signed over the same JSON used for queueing and transport.
    [[#1421], [#1422], [mastodon/mastodon\#41640]]
 -  Fixed the fanout worker never starting when the `fanout` queue was the only
    configured queue.  `Federation.startQueue()` returned without calling
    `fanoutQueue.listen()`, so fanout messages were enqueued but never
    consumed; the implicit startup triggered by a fanout enqueue silently did
    nothing.  Both paths now start the fanout worker, and deployments that
    configure only `queue: { fanout: ... }` no longer need to add an unused
    `inbox` or `outbox` queue to make fanout delivery work.
    [[#1389], [#1392]]
 -  Limited WebFinger lookups made through federation contexts to 10 seconds
    per lookup.  \[[GHSA-9pmv-w936-hj3f]]
 -  Limited each outgoing activity delivery attempt to 30 seconds, including
    redirects and HTTP signature retries, so a slow remote inbox cannot hold a
    delivery worker indefinitely.  Timed-out attempts follow the configured
    retry schedule.  \[[GHSA-fq5h-gjhp-g75x]]
 -  NodeInfo lookups now stop following a redirect when its target repeats an
    earlier URL in the same chain.  A self-redirect previously opened five
    fetch sessions before hitting the redirect limit; it now stops after the
    first response.  The existing redirect limit still applies to chains
    without cycles.
    [[GHSA-64hq-2hgr-q4pm]]
 -  NodeInfo lookups now time out after 10 seconds by default.  A remote server
    could previously keep `getNodeInfo()` or `Context.lookupNodeInfo()` waiting
    indefinitely by delaying a response.  The limit covers discovery,
    redirects, and the document body as one operation.  Pass a `timeout` value
    in milliseconds to allow more time, or `null` to disable the limit; a
    timed-out lookup returns `undefined`.
    An optional `signal` can cancel the lookup, even with `timeout: null`.
    [[GHSA-64hq-2hgr-q4pm]]
 -  On Node.js, NodeInfo hostname resolution now starts at most two operating
    system DNS lookups at a time.  Other hosts can still resolve when one
    resolver call stalls.  A queued lookup can time out or be cancelled before
    starting, so repeated abandoned NodeInfo requests cannot fill the shared
    libuv thread pool.  An already-running operating system lookup cannot be
    cancelled.
    [[GHSA-64hq-2hgr-q4pm]]

### @fedify/cli

 -  The `fedify nodeinfo` command now accepts `-T`/`--timeout` in seconds.
    It defaults to 10 seconds and reports a timeout separately from a missing
    or invalid NodeInfo document.
    [[GHSA-64hq-2hgr-q4pm]]

### @fedify/nestjs

 -  Fixed `require("@fedify/nestjs")` failing with `MODULE_NOT_FOUND`, which
    broke the integration in NestJS projects compiled to CommonJS, the NestJS
    default.  The package manifest pointed its CommonJS entry point and type
    declarations at files that the build no longer produced; they now point
    to the files that are actually shipped, so the integration loads with
    `require()` again and TypeScript finds its declarations.  ESM imports were
    not affected.
    [[#1424], [#1428]]

### @fedify/next

 -  Fixed `fedifyWith()` not forwarding NodeInfo document requests such as
    `GET /nodeinfo/2.1` without federation media types in their headers.
    `isNodeInfoRequest()` and `isFederationRequest()` now recognize paths under
    `/nodeinfo/` regardless of their headers, so clients using
    `Accept: application/json`, `*/*`, or no `Accept` header can reach the
    dispatcher.  Existing applications must also add
    `{ source: "/nodeinfo/:path*" }` to the `matcher` in their *middleware.ts*
    or *proxy.ts*.  Dispatchers outside `/nodeinfo/` still require explicit
    delegation to `integrateFederation()` and a matching `matcher` entry.
    [[#1402], [#1412]]

### @fedify/vocab

 -  Fixed `CryptographicKey` and `Multikey` rejecting a `publicKey` obtained
    from `node:crypto` in their constructors and `clone()` when `@types/node`
    24.7.0 or later is installed.  The property accepts a structural key type
    now, while the getters still return the ambient `CryptoKey` type.
    [[#554], [#1391]]
 -  Fixed an origin-check bypass that allowed crafted JSON-LD without a parent
    `id` to return forged embedded objects claiming another origin.
    [[GHSA-r388-57j3-5fgp]]
 -  Fixed invalid JSON-LD when a collection page embeds a parsed item whose
    context redefines a protected parent term, such as `proof`.  Default
    serialization now isolates independent child contexts while preserving
    their cached documents and extension meanings.  The parent's `@context`
    array gains property-scoped definitions, including for generated children
    with matching contexts; context-aware consumers need JSON-LD 1.1 support.
    Resolving the parent context uses `contextLoader`; URL references alongside
    isolated children are represented as objects with `id` and their own
    context.
    [[#1394], [#1397]]
 -  Fixed parsing of date-times without seconds, such as `2024-01-01T10:00Z`,
    `2024-01-01T10:00+09:00`, or `2024-01-01T10:00.5Z`, which Activity Streams
    2.0 allows.  They raised a `RangeError`, or were ignored in
    `Question.closed` when they had a fraction.  Date-like but impossible
    values in `Question.closed`, such as `2024-02-31T10:00.5Z`, now raise a
    `RangeError` instead of being silently dropped.
    [[#1339], [#1347] by ChanHaeng Lee\]
 -  Limited WebFinger lookups used by object resolution to 10 seconds each,
    and actor handle resolution to one 10-second deadline across alias checks.
    Actor handle resolution now checks at most 100 subject/alias candidates and
    skips duplicates.
    [[GHSA-9pmv-w936-hj3f]]
 -  Replaced <https://w3id.org/identity/v1> with
    <https://w3id.org/security/v1> in the default JSON-LD contexts of activity
    types.  The former no longer resolves, and <https://w3id.org/security/v1>
    defines the same terms the signatures use.
    [[#664], [#1351]]

### @fedify/vocab-runtime

 -  Added `normalizeDateTimeLiteral()` to `@fedify/vocab-runtime/temporal` so
    that generated vocabulary code and `@fedify/fedify` interpret `xsd:dateTime`
    literals the same way.  It treats a literal without a UTC offset as UTC and
    handles literals without seconds, including those with a fraction.
    [[#1339], [#1347] by ChanHaeng Lee\]
 -  Added the `CryptoKeyLike` and `CryptoKeyPairLike` types for the structural
    key shape that Fedify APIs accept.  They cover keys from Node.js,
    DOM/Web Workers, and Cloudflare Workers, so `exportSpki()`,
    `exportMultibaseKey()`, and `getAuthenticatedDocumentLoader()` no longer
    reject keys obtained from `node:crypto` with `@types/node` 24.7.0 or later.
    `AuthenticatedDocumentLoaderFactory` keeps the ambient `CryptoKey` type on
    the identity it receives, so existing implementations do not have to
    change.
    [[#554], [#1391]]

### @fedify/vocab-tools

 -  Changed the code generated by `@fedify/vocab-tools` to import the
    `CryptoKeyLike` type from `@fedify/vocab-runtime`.  Regenerated code now
    requires `@fedify/vocab-runtime` 2.1.32 or later.
    [[#554], [#1391]]
 -  Fixed generated accessors bypassing origin checks for embedded objects when
    the parent has no `id`.  Regenerate your vocabulary code to apply the fix.
    [[GHSA-r388-57j3-5fgp]]
 -  Fixed generated default encoders combining independent child documents
    with conflicting inherited JSON-LD contexts.  Child documents retain their
    original contexts and extension meanings, including in collections and
    inherited properties.  Generated parents gain property-scoped definitions
    in their `@context` arrays even when child and parent contexts match.
    Regenerate your vocabulary code to apply the fix.
    [[#1394], [#1397]]
 -  Fixed generated `xsd:dateTime` decoders failing on date-times without
    seconds, such as `2024-01-01T10:00Z` or `2024-01-01T10:00.5Z`.  Regenerate
    your vocabulary code to get the fix.  Generated code now imports
    `normalizeDateTimeLiteral()` from `@fedify/vocab-runtime/temporal`.
    [[#1339], [#1347] by ChanHaeng Lee\]

### @fedify/webfinger

 -  Limited WebFinger lookups to 10 seconds across DNS resolution, redirects,
    and response reading.  A caller's abort signal can end a lookup sooner.
    This prevents slow endpoints from occupying lookup workers indefinitely.
    [[GHSA-9pmv-w936-hj3f]]


Version 2.1.31
--------------

Released on October 24, 2026.

### @fedify/fedify

 -  Fixed DNS rebinding bypassing the SSRF protection on Node.js and Bun.
    Deno requires a separate deployment mitigation, described below, and
    remains vulnerable without it.  `getAuthenticatedDocumentLoader()`,
    outbound activity delivery (`sendActivity()`), and the NodeInfo client
    (`getNodeInfo()`) resolved a hostname once to check that it was public,
    and then let `fetch()` resolve it again to connect, so a hostname
    answering with a public address for the check and a private one for
    the connection could reach internal services.  On Node.js and Bun,
    connections are now made only to the addresses that passed the check.
    Bun deployments that set the `HTTP_PROXY`, `HTTPS_PROXY`, or `ALL_PROXY`
    environment variables should use Bun 1.4.3 or later, since earlier
    versions ignore the option to connect directly and send the requests
    through the proxy; see [*Bun behind an HTTP proxy*] for mitigations.
    On Bun versions before 1.3.11, requests to HTTPS servers on non-default
    ports now fail, since those versions cannot verify the certificate of
    a pinned connection against the original hostname; see
    [*HTTPS servers on non-default ports with Bun*].  \[[GHSA-r48c-xx2h-fv4g]]
 -  On Deno, `fetch()` offers no way to choose the addresses it connects to,
    so Fedify cannot close the gap above.  Run Deno 2.8.1 or later with
    `--deny-net` listing private IPv4 ranges, `[::1]`, and `[::]`, and
    listen on a Unix domain socket.  IPv6 private ranges cannot be listed in
    `--deny-net` and need to be blocked at the network layer.  See
    [*Restricting outbound connections on Deno*] for details.  For new and
    long-lived deployments, we recommend Node.js or Bun instead of Deno,
    since the Deno team has announced that it will end its development of
    the Deno runtime after a year of bug-fix and security releases.
    [[GHSA-r48c-xx2h-fv4g]]
 -  Fixed `FedifySpanExporter.getRecentTraces()`'s `activityCount` drifting
    from the number of records `getActivitiesByTraceId()` actually returns
    for a trace when a span was re-exported, and a trace becoming
    permanently undiscoverable through `getRecentTraces()` if the separate
    summary entry it depended on was never successfully written.  Both
    problems shared the same cause: counting and discovery depended on a
    separately maintained counter instead of the records that are actually
    stored.  `getRecentTraces()` now computes every summary it returns
    directly from the activity records currently retained for each trace.
    This costs a scan of every retained record on each call, so its cost
    grows with the total number of retained records rather than with how
    much changed since the previous call, and `limit` does not reduce that
    cost; a deployment that retains many traces and polls
    `getRecentTraces()` should size its polling interval, TTL, and
    `KvStore` choice accordingly.
    [[#1257], [#1322] by Yujin Jung\]
 -  Fixed installation failures with strict peer dependency checks by keeping
    the OpenTelemetry API dependency within the range supported by the
    OpenTelemetry SDK.
    [[#1324] by Jiwon Kwon\]
 -  Fixed repeated HTTP signature verification and signing-key owner lookups
    when a request context was checked concurrently with the same document
    and context loaders.  `null` key-verification and owner-lookup results
    are now reused for those loaders within the request; checks that reject
    can still be retried.  An owner result of `null` caused by an unverified
    key is not retained, allowing an owner lookup after another loader verifies
    the key.
    [[#1313], [#1315]]

### @fedify/cli

 -  Fixed `fedify nodeinfo` fetching remote page and favicon URLs that lead to
    private network addresses.  The command now skips the favicon when the
    page, icon, or a redirect points to a private address, while still showing
    the NodeInfo document.  Upgrade `@fedify/cli` to protect the machine
    running the command.  Reported by Zachariah Mithani.
    [[GHSA-cj5r-cw77-6gwp]]

### @fedify/postgres

 -  `PostgresKvStore` no longer scans the entire table for expired entries
    after every write.  Cleanup now deletes up to 1,000 rows per batch,
    including across partitioned or inherited tables, with a delay between
    attempts that shortens after a full batch.  Store
    instances sharing a table do not sweep it concurrently. With a pooled
    client, writes no longer wait for cleanup, and a cleanup failure no longer
    fails the write. Caller-owned transactions and reserved connections still
    await cleanup and propagate its errors to avoid hiding a rollback.  Reads
    continue to exclude expired entries before physical deletion.
    [[#1308], [#1314]]
 -  Fixed `PostgresKvStore.set()` retaining an old creation time when
    replacing an existing key.  TTLs are now measured from the SQL statement
    clock on both insert and update, and expiration checks use that same clock
    inside caller-owned transactions. Replacing an expired value works before
    its row is physically deleted, and a replacement written with a zero TTL
    still reads as absent.
    [[#1308], [#1314]]

### @fedify/testing

 -  Fixed `createFederation()` ignoring `allowPrivateAddress: true`.  Received
    activities and federation-created contexts now use document loaders that
    allow local servers, so calls such as `follow.getActor()` can resolve
    localhost actors in inbox listeners.
    [[#1302], [#1306]]
 -  Fixed missing runtime dependencies in the npm package.  `@fedify/vocab`
    and `@js-temporal/polyfill` are now installed automatically so importing
    `@fedify/testing` works even when dependency hoisting is disabled on
    Node.js and Bun.
    [[#1305], [#1307]]

### @fedify/vocab-runtime

 -  Fixed DNS rebinding bypassing the SSRF protection of
    `getDocumentLoader()` on Node.js and Bun.  Deno requires a separate
    deployment mitigation, described in the `@fedify/fedify` section above,
    and remains vulnerable without it.  The document loader resolved
    a hostname once to check that it was public, and then let `fetch()`
    resolve it again to connect.  On Node.js and Bun, connections are now
    made only to the addresses that passed the check.  The behavior of
    `allowPrivateAddress` is unchanged.  \[[GHSA-r48c-xx2h-fv4g]]
 -  Added [undici] `^7.30.1` as a dependency, which is used on Node.js to
    connect only to validated addresses.  \[[GHSA-r48c-xx2h-fv4g]]
 -  Documented that `validatePublicUrl()` only checks the addresses
    a hostname currently resolves to and does not pin the connection, so it
    alone does not prevent DNS rebinding.  \[[GHSA-r48c-xx2h-fv4g]]

### @fedify/webfinger

 -  Fixed DNS rebinding bypassing the SSRF protection of `lookupWebFinger()`
    on Node.js and Bun.  Deno requires a separate deployment mitigation,
    described in the `@fedify/fedify` section above, and remains vulnerable
    without it.  \[[GHSA-r48c-xx2h-fv4g]]


Version 2.1.30
--------------

Released on October 12, 2026.

### @fedify/fedify

 -  Fixed `getAuthenticatedDocumentLoader()` accepting URLs with a username
    or password.  Such URLs now throw `UrlError` before fetching on all
    runtimes, including redirect and alternate document targets, regardless
    of `allowPrivateAddress`.
    [[#1294], [#1295]]
 -  Fixed key ownership checks accepting another actor's document when
    resolving an actor ID.  When an actor ID redirected to, or directly
    served, the document of a different actor, keys listed by that other
    actor were attributed to the requested one, so an attacker whose actor
    document was reached through a victim's actor ID could sign activities
    that passed authentication as the victim's.  This affected HTTP
    Signatures, Linked Data Signatures, and Object Integrity Proofs.  Fetched
    actor documents are now accepted only when their `id` is exactly the
    requested actor ID.  \[[GHSA-8863-8468-7hq7]]
 -  As a consequence of the above fix, an actor whose ID redirects to
    a document with a different `id`, even on the same origin and for the
    same account, can no longer have its keys confirmed through that
    redirect.  Servers that normalize actor URLs should use the canonical
    actor ID, which responds without redirecting, as the `owner` or
    `controller` of their keys and as the `actor` of their activities.
    [[GHSA-8863-8468-7hq7]]
 -  The built-in `KvStore`-backed key cache now uses a new generation, so
    keys cached under the weaker check are fetched and verified again after
    upgrading.  Applications with a custom `KeyCache` implementation should
    clear it once when upgrading.  \[[GHSA-8863-8468-7hq7]]

### @fedify/vocab-runtime

 -  Fixed `getDocumentLoader()` accepting URLs with a username or password.
    Such URLs now throw `UrlError` before fetching on all runtimes, including
    redirect and alternate document targets, regardless of
    `allowPrivateAddress`.
    [[#1294], [#1295]]


Version 2.1.29
--------------

Released on October 11, 2026.

### @fedify/fedify

 -  Fixed `getAuthenticatedDocumentLoader()` skipping URL scheme validation
    when `allowPrivateAddress` was enabled.  Unsupported schemes such as
    `ftp:`, `file:`, and `data:` are now rejected with `UrlError` before
    fetching, including redirect and alternate document targets.
    HTTP(S) URLs with private addresses remain allowed.
    [[#1292], [#1293]]
 -  Fixed inboxes accepting signed activities whose IDs had a different origin
    from their actors.  Such deliveries now receive `401 Unauthorized` before
    they can supply trusted embedded objects or reserve the genuine activity's
    idempotency entry.  Queued and manually routed activities apply the same
    origin check.  \[[GHSA-4qhx-hhwf-8685]]

### @fedify/cli

 -  Fixed `fedify webfinger` ignoring `-p`/`--allow-private-address` and the
    `webfinger.allowPrivateAddress` configuration setting, preventing lookups
    against local development servers even with an explicit opt-in.  Private
    addresses remain blocked by default.
    [[#1274], [#1276]]

### @fedify/elysia

 -  Fixed federation endpoints returning `404 Not Found` instead of
    `406 Not Acceptable` when the application cannot handle a request with an
    unsupported `Accept` header.  Application responses, including explicit
    404s, are preserved.  The fallback includes `Vary: Accept`.
    [[#1277], [#1280]]

### @fedify/express

 -  Fixed federation endpoints returning `404 Not Found` instead of
    `406 Not Acceptable` when the application cannot handle a request with an
    unsupported `Accept` header.  Application responses, including explicit
    404s, are preserved.  The fallback includes `Vary: Accept`.
    [[#1277], [#1280]]

### @fedify/hono

 -  Fixed federation endpoints returning `404 Not Found` instead of
    `406 Not Acceptable` when the application cannot handle a request with an
    unsupported `Accept` header.  Application responses, including explicit
    404s, are preserved.  Matched application routes and downstream wildcard
    middleware retain their 404 responses, even when they delegate to Hono's
    default not-found handler.  The fallback includes `Vary: Accept`.
    [[#1277], [#1280]]

### @fedify/koa

 -  Fixed federation endpoints returning `404 Not Found` instead of
    `406 Not Acceptable` when the application cannot handle a request with an
    unsupported `Accept` header.  Application responses, including explicit
    404s, are preserved.  The fallback includes `Vary: Accept`.
    [[#1277], [#1280]]

### @fedify/nestjs

 -  Fixed federation endpoints returning `404 Not Found` instead of
    `406 Not Acceptable` when the application cannot handle a request with an
    unsupported `Accept` header.  Application responses, including explicit
    404s, are preserved.  The fallback includes `Vary: Accept`.
    [[#1277], [#1280]]

### @fedify/vocab-runtime

 -  Fixed `getDocumentLoader()` skipping URL scheme validation when
    `allowPrivateAddress` was enabled.  Unsupported schemes such as `ftp:`,
    `file:`, and `data:` are now rejected with `UrlError` before fetching,
    including redirect and alternate document targets.  HTTP(S) URLs with
    private addresses remain allowed.
    [[#1292], [#1293]]


Version 2.1.28
--------------

Released on October 9, 2026.

### @fedify/fedify

 -  Fixed signature verification throwing an exception when a remote actor
    supplied a malformed JSON-LD context or its context could not be fetched.
    These requesters are now treated as unverifiable.
    [[#1267], [#1270]]

### @fedify/cfworkers

 -  Fixed npm refusing to install `@fedify/cfworkers` alongside
    `@cloudflare/workers-types` 5.x, which recent versions of Wrangler
    require, unless `--legacy-peer-deps` or an override was used.  The peer
    dependency on `@cloudflare/workers-types` now accepts both 4.x and 5.x,
    so you can drop such workarounds.
    [[#1255], [#1260]]

### @fedify/express

 -  Fixed asynchronous `contextDataFactory` and `federation.fetch()` failures
    being left as unhandled rejections in the Express integration.  Errors
    that occur before Fedify passes the request to the next middleware now
    reach Express error-handling middleware, so applications can send their
    usual error response.
    [[#1244], [#1261]]

### @fedify/postgres

 -  Fixed `PostgresMessageQueue` remaining unusable after a transient
    initialization failure.  Later calls now retry initialization, so the same
    queue instance can recover when the database becomes available again.
    [[#1268], [#1271]]


Version 2.1.27
--------------

Released on October 5, 2026.

### @fedify/fedify

 -  Fixed cached signing-key fetch failures losing their error types, URLs,
    failure reasons, and cause details, so applications can classify failures
    consistently before and after caching.  [[#1168], [#1237] by Junghoon Ban\]

### @fedify/vocab

 -  Fixed language-tagged strings and `Link.hreflang` values with extended
    language subtags being dropped or rejected.  Tags such as `zh-YUE`, which
    Mastodon uses for Cantonese posts, are now accepted and parsed into their
    canonical form (`yue`).  Unmodified objects still re-emit the original
    tag through the cached JSON-LD document, but objects serialized afresh
    use the canonical tag.
    [[#1229], [#1231]]
 -  Fixed shared property arrays in vocabulary objects so dereferencing a
    clone no longer changes its source's properties or serialization.
    Constructors and `clone()` also copy supplied plural-value arrays,
    allowing frozen arrays and preventing changes to the caller's arrays.
    Nested objects and URLs retain their identity.
    [[#1207], [#1208]]

### @fedify/vocab-runtime

 -  Added the [FEP-22cd] context to the preloaded JSON-LD contexts.  The default
    document loader now resolves <https://w3id.org/fep/22cd> locally, so
    transient Codeberg Pages outages no longer prevent otherwise valid inbound
    documents with translation metadata from being parsed or verified.
    [[#1214], [#1227]]
 -  Added the [FEP-6757] context to the preloaded JSON-LD contexts.  The default
    document loader now resolves <https://w3id.org/fep/6757> locally, so
    transient Codeberg Pages outages no longer prevent otherwise valid inbound
    documents from being parsed or verified.
    [[#1211], [#1216]]
 -  Fixed the `LanguageString` constructor throwing a `RangeError` for
    language tags with extended language subtags, such as `zh-YUE`.  It now
    stores their canonical form (`yue`) as its `locale`.
    [[#1229], [#1231]]
 -  Fixed the preloaded Mastodon context treating `attributionDomains` values
    as IRIs instead of plain domain name strings.  Values now expand as string
    literals and remain arrays when compacted, matching Mastodon's context.
    [[#1233], [#1235]]

### @fedify/vocab-tools

 -  Fixed generated constructors and `clone()` methods to copy property
    arrays, preventing a clone's remote lookups from changing its source and
    preserving arrays supplied by callers.
    [[#1207], [#1208]]
 -  Fixed generated vocabulary code rejecting language tags with extended
    language subtags, such as `zh-YUE`, in language-tagged strings and
    `fedify:langTag` values.  Code generated by this version requires
    a release of *@fedify/vocab-runtime* that includes this fix.
    [[#1229], [#1231]]


Version 2.1.26
--------------

Released on September 30, 2026.

### @fedify/fedify

 -  Fixed `Context.routeActivity()` passing the caller's unverified document to
    inbox queues and forwarding after verifying a fetched activity.  Queued
    listeners and forwarding now use the verified activity's document.
    [[GHSA-39gj-rchc-q5m3]]
 -  Fixed custom collections named with symbols so they can be served and
    parsed, including ordered collections and pages.  Applications using
    symbol names no longer need to replace them with strings.
    [[#1144], [#1173]]

### @fedify/cfworkers

 -  Fixed `WorkersKvStore` treating stored `null` values as missing keys when
    reading or listing.  Applications can now store and retrieve `null`
    without losing it.
    [[#1175], [#1181]]

### @fedify/denokv

 -  Fixed `DenoKvStore` treating stored `null` values as missing keys when
    reading, listing, or comparing values.  Applications can now store and
    retrieve `null` without losing it.
    [[#1175], [#1181]]


Version 2.1.25
--------------

Released on September 29, 2026.

### @fedify/fedify

 -  Fixed an unhandled error when a POST request has multiple RFC 9421
    signatures covering `Content-Digest` and an earlier signature fails.
    Verification now reads the body once, allowing later valid signatures
    to be accepted and invalid requests to receive `401 Unauthorized`.
    [[#1108], [#1128]]
 -  Fixed `getAuthenticatedDocumentLoader()` and `getNodeInfo()` logging
    hostnames that fail to resolve as if they had been blocked for pointing
    at a private address, which could send operators looking for an SSRF
    attempt when a remote instance was simply gone.  These failures are now
    logged as “DNS lookup failed for {url}”: at the debug level by
    `getAuthenticatedDocumentLoader()`, and at the error level by
    `getNodeInfo()`, as with its other network failures.
    [[#1062], [#1065]]
 -  Fixed `getAuthenticatedDocumentLoader()` following unbounded chains of
    alternate document links, which could exhaust resources during remote key
    and document resolution.  Alternate links now share the 20-hop limit and
    loop detection with HTTP redirects, and preserve the caller's cancellation
    signal.  \[[GHSA-97w4-f4rq-mgqm] by Adel Zaitri\]
 -  Fixed malformed activity URLs causing an unhandled error on Cloudflare
    Workers instead of a `400 Bad Request` response.
    [[#1115], [#1121]]
 -  Fixed outbound delivery raising `UrlError` instead of `FetchError` when
    resolving an inbox or redirect hostname fails or returns no usable IP
    addresses.  Applications can now distinguish these network failures from
    disallowed destinations; the original error is preserved in `cause`.
    [[#1055], [#1060] by Jiwon Kwon\]

### @fedify/cli

 -  Fixed `fedify lookup` suggesting authorized fetch when a DNS URL validation
    error reaches its error handler.  The hint now suggests checking the
    hostname and network connectivity, and distinguishes DNS failures from
    private-address rejections. [[#1064]]
 -  The `fedify lookup` command now reports HTTP, DNS, and parsing failures
    instead of suggesting authorized fetch for every failure.  It only suggests
    `-a`/`--authorized-fetch` for unsigned object requests that return HTTP 401,
    403, or 404.  Failed lookups retain successful results from other URLs, and
    request timeouts report the `-T`/`--timeout` guidance.
    [[#1063], [#1116]]

### @fedify/express

 -  Fixed `integrateFederation()` breaking the request bodies of routes that
    Fedify does not handle.  The middleware started reading the body of every
    non-`GET` request before Fedify decided whether the route was its own, so
    a body parser mounted after it could receive a truncated body or wait
    forever.  Small bodies usually got through, which is why the problem
    tended to show up only with large ones, such as long posts submitted to
    an application's own API.  The middleware now reads the body only when
    Fedify handles the request.  If you limited the middleware to federation
    paths to work around this, you can remove that workaround.
    [[#1059], [#1061], [#1068]]

### @fedify/fastify

 -  Fixed the plugin failing every request with a body on Node.js.  Building
    the `Request` for Fedify threw
    `RequestInit: duplex option is required when sending a body.`, so every
    `POST` or `PUT` got a 500 response, including activities delivered to the
    inbox.
    [[#1059], [#1061]]
 -  Fixed the plugin breaking the request bodies of routes that Fedify does
    not handle.  The plugin started reading the body of every non-`GET`
    request in its `onRequest` hook, before Fedify decided whether the route
    was its own.  On Deno, which does not require the `duplex` option,
    Fastify's own parsing of a large body could then hang.  The plugin now
    reads the body only when Fedify handles the request.
    [[#1059], [#1061], [#1068]]

### @fedify/koa

 -  Fixed `createMiddleware()` breaking the request bodies of routes that
    Fedify does not handle.  The middleware started reading the body of every
    non-`GET` request before Fedify decided whether the route was its own, so
    a body parser mounted after it could receive a truncated body or wait
    forever.  Small bodies usually got through, which is why the problem
    tended to show up only with large ones, such as long posts submitted to
    an application's own API.  The middleware now reads the body only when
    Fedify handles the request.  If you limited the middleware to federation
    paths to work around this, you can remove that workaround.
    [[#1059], [#1061], [#1068]]

### @fedify/postgres

 -  Fixed `PostgresKvStore` rejecting `null` values with a PostgreSQL constraint
    error.  Callers can now store JSON `null`.
    [[#1042], [#1056]]
 -  Fixed `PostgresMessageQueue.listen()` returning before `UNLISTEN` finished
    after aborting.  Awaiting the listener now waits for subscription cleanup
    before the SQL client can be closed.  Cleanup errors are logged instead of
    becoming unhandled rejections.
    [[#1081], [#1089]]

### @fedify/testing

 -  Fixed mock actor, object, and collection dispatcher setters returning the
    federation instead of the setters object, which caused chained settings
    to fail with a `TypeError`.  Settings can now be chained as with a real
    federation.
    [[#1098], [#1127]]

### @fedify/vocab

 -  Fixed parsing a `Note`, `Article`, `ChatMessage`, or `Question` throwing
    `TypeError: Invalid URL` when the sender's JSON-LD context declared
    `_misskey_quote`, `quoteUri`, or `quoteUrl` with `"@type": "@id"`, as
    Misskey-compatible servers do.  Such terms expand to a node carrying `@id`
    rather than `@value`, and only `@value` was read.  A quote URL that cannot
    be parsed at all, such as an inlined quote object without an `id`, is now
    ignored instead of failing the whole object, and ATProto `at://` quote
    URLs are accepted.
    [[#1015], [#1043] by Jang Hanarae\]
 -  Fixed `suppressError: true` being ignored when vocabulary accessors parsed
    embedded JSON-LD values.  Malformed values are now skipped by iterators or
    returned as `null` by singular accessors; calls without suppression continue
    to throw.
    [[#937], [#1136]]

### @fedify/vocab-runtime

 -  Added `UrlError.reason` to distinguish DNS resolution failures (`"dns"`)
    from disallowed URLs (`"disallowed"`) without inspecting error messages
    or `cause`.  Existing constructor calls default to `"disallowed"`.
    [[#1055], [#1060] by Jiwon Kwon\]
 -  Added the [FEP-7aa9] context to the preloaded JSON-LD contexts.  The default
    document loader now resolves <https://w3id.org/fep/7aa9> locally, so
    transient Codeberg Pages outages no longer prevent otherwise valid inbound
    documents from being parsed or verified.
    [[#1078], [#1079]]
 -  Fixed `getDocumentLoader()` following unbounded chains of alternate document
    links, which could exhaust resources during remote key and document
    resolution.  Alternate links now share the 20-hop limit and loop detection
    with HTTP redirects, and preserve the caller's cancellation signal.
    [[GHSA-97w4-f4rq-mgqm] by Adel Zaitri\]
 -  Fixed `getDocumentLoader()` logging hostnames that fail to resolve as
    “Disallowed private URL” errors, as if they had been blocked for pointing
    at a private address.  These failures are now logged as “DNS lookup
    failed for {url}” at the debug level, and the thrown `UrlError` is
    unchanged.  [[#1062]]

### @fedify/vocab-tools

 -  Fixed generated decoders for properties whose range is `fedify:url`
    reading only literal (`@value`) values, so an IRI-valued (`@id`) value
    made them throw `TypeError: Invalid URL`.  They now read both forms,
    accept ATProto `at://` URIs, and skip a value that cannot be parsed
    instead of throwing.
    [[#1015], [#1043] by Jang Hanarae\]
 -  Fixed generated vocabulary accessors ignoring `suppressError: true` when
    parsing embedded JSON-LD values.  Generated iterators now skip malformed
    values, and singular accessors return `null`; calls without suppression
    continue to throw.
    [[#937], [#1136]]

### @fedify/webfinger

 -  Fixed `lookupWebFinger()` logging hostnames that fail to resolve as
    “Invalid URL for WebFinger resource descriptor” errors.  These failures
    are now logged as “DNS lookup failed for {url}” at the debug level.
    `lookupWebFinger()` still returns `null` in this case.
    [[#1062]]


Version 2.1.24
--------------

Released on September 21, 2026.

### @fedify/fedify

 -  Fixed the inbox accepting activities from any actor at all.  Fedify
    verified the signature on an incoming delivery, but took the signing key's
    own word for whom it belonged to: the `owner` of a `CryptographicKey` and
    the `controller` of a `Multikey` were believed as served, even though the
    key document and the claim inside it come from the same host.  Anyone with
    an ordinary HTTP server could therefore have an activity accepted as
    coming from any actor in the world, whether or not that actor existed.
    All three inbound authentication paths were affected—HTTP Signatures,
    Linked Data Signatures, and Object Integrity Proofs—and the latter two
    require no HTTP signature on the request at all.  A key's claimed owner is
    now resolved and has to link back to the key before the key is usable, and
    a key that names no owner of its own is attributed to the actor whose
    document carried it.  \[[GHSA-q9f8-5hc7-898f]]
 -  Fixed `getKeyOwner()`, and therefore `Context.getSignedKeyOwner()`,
    accepting a key document dressed up as another origin's actor document.
    A host that served a key could describe itself as any actor and list the
    key as that actor's own, which let an attacker pass an authorized fetch
    under a borrowed identity and read whatever access control had reserved
    for it.  Only the origin that serves an actor id can now speak for it.
    [[GHSA-q9f8-5hc7-898f]]
 -  Public keys cached before this release are no longer read back, since the
    owner recorded in them was never verified.  Applications using the
    built-in key cache need no action; those passing a custom `KeyCache`
    implementation to `verifyRequest()`, `verifyJsonLd()`, or `verifyObject()`
    should discard its contents once on upgrade.  \[[GHSA-q9f8-5hc7-898f]]
 -  Fixed an SSRF vulnerability in outbound activity delivery that allowed inbox
    URLs and redirects to target private network addresses.  Delivery now checks
    each destination unless `allowPrivateAddress` is explicitly enabled for
    local testing.  \[[GHSA-f59r-8gcj-68f2]]
 -  Fixed unbounded reads of authenticated documents, NodeInfo responses, and
    inbox bodies that could exhaust memory.  JSON bodies are now limited to 16
    MiB.  Oversized inbox requests receive `413 Content Too Large`.
    [[GHSA-mc44-6cfg-2v6w]]

### @fedify/redis

 -  Fixed `RedisKvStore.set()` failing when the `ttl` option was not a whole
    number of seconds.  The duration was handed to Redis `SETEX` unchanged, and
    `SETEX` takes only whole seconds, so the write was rejected with
    `ERR value is not an integer or out of range` instead of being stored with
    a rounded expiry.  The TTL is now rounded up to the next whole second.  A
    zero or negative duration, which `SETEX` also rejects, now stores the value
    for one second, the shortest expiry that command can express.  The
    one-second granularity is `SETEX`'s rather than Redis's; `SET` with `PX`
    supports millisecond expiries.
    [[#1028], [#1034] by Heewon Chae\]

### @fedify/vocab-runtime

 -  Fixed unbounded reads of remote JSON-LD and HTML documents that could
    exhaust memory.  JSON responses are now limited to 16 MiB after
    decompression; HTML discovery is limited to 1 MiB.  \[[GHSA-mc44-6cfg-2v6w]]

### @fedify/webfinger

 -  Fixed unbounded reads of WebFinger descriptors that could exhaust memory.
    Responses are now limited to 16 MiB after decompression; oversized
    responses return `null`.  \[[GHSA-mc44-6cfg-2v6w]]


Version 2.1.23
--------------

Released on September 15, 2026.

### @fedify/postgres

 -  Fixed `PostgresKvStore` storing values as JSONB strings rather than JSONB
    objects when it was constructed with the `initialized: true` option.  The
    option skipped the driver's JSON serialization probe along with the table's
    schema DDL, so every value was serialized twice and every later read of the
    row returned a string, including reads from a store that never passed the
    option.  The option now skips only the DDL.
    [[#1031], [#1033] by Heewon Chae\]
 -  Fixed `PostgresMessageQueue` storing messages as JSONB strings rather than
    JSONB objects when it was constructed with the `initialized: true` option.
    The option skipped the driver's JSON serialization probe along with the
    table's schema DDL, so every message was serialized twice and a listener
    received a string with no recognizable task type, silently dropping the
    queued work.  The option now skips only the DDL.
    [[#1014], [#1032] by Heewon Chae\]


Version 2.1.22
--------------

Released on August 23, 2026.

### @fedify/cli

 -  Added a permanent removal warning to the `fedify init` command for Linux
    and other Unix-like system users before deleting existing content in the
    project directory.
    [[#989], [#997] by Jungmin Yoon\]

### @fedify/init

 -  Added permanent removal warning for Linux or other UNIX-like system users
    before delete the existing content in the project directory.
    [[#989], [#997] by Jungmin Yoon\]

### @fedify/lint

 -  Fixed `@fedify/lint` actor property requirement rules reporting false
    positives when an actor dispatcher returns `null` for an actor that was not
    found.  Non-null actor returns are still checked for the configured
    properties.  [[#974]]

### @fedify/vocab-runtime

 -  Added the [Controlled Identifiers v1.0] context to the preloaded JSON-LD
    contexts.  The default document loader now resolves
    <https://www.w3.org/ns/cid/v1> locally, so transient W3C outages no longer
    prevent otherwise valid inbound documents from being parsed or verified.
    [[#932]]


Version 2.1.21
--------------

Released on August 22, 2026.

### @fedify/fedify

 -  Fixed a server-side request forgery (SSRF) vulnerability in authenticated
    document loaders, where an otherwise public document URL could redirect a
    signed request to a loopback, link-local, or private address.  Redirect
    targets are now validated before they are fetched, while the explicit
    `allowPrivateAddress` option continues to permit private addresses.
    [[CVE-2026-77632] by Jace\]
 -  Standalone key documents whose `id` differs from the requested key URL are
    now rejected instead of being cached under the wrong URL.
    [[#963], [#980] by Junseok Oh\]

### @fedify/elysia

 -  Fixed duplicate response headers on Elysia 1.4.18 and earlier, which
    append both `set.headers` and the returned `Response`'s own headers
    without deduplication.  The `fedify()` plugin no longer sets the headers
    in both places.
    [[#970], [#972] by Kyujin Lim\]

### @fedify/vocab-runtime

 -  Added the [FEP-ef61] context to preloaded JSON-LD contexts.  The
    <https://w3id.org/fep/ef61> URL redirects to a Codeberg Pages host which
    suffers recurring outages; during one, JSON-LD expansion of any document
    referencing this URL fails before application handlers can run.
    [[#982], [#928]]
 -  Changed `miscellany` context to match public version 1.0.1,
    which fixes a bug with re-compacting Mastodon and similar content using
    `boolean` flags (`manuallyApprovesFollowers`, `sensitive`).
    [[#1002], [#1003] by Evan Prodromou\]


Version 2.1.20
--------------

Released on July 29, 2026.

### @fedify/vocab-runtime

 -  Added <https://purl.archive.org/miscellany> (the
    [SWICG ActivityPub Miscellaneous Terms] context, referenced by every Bridgy
    Fed activity) to preloaded JSON-LD contexts.  The context is served through
    purl.archive.org, which suffers recurring outages; during one, JSON-LD
    expansion of any activity referencing this URL fails before application
    handlers can run. [[#965] by Michael Barrett]


Version 2.1.19
--------------

Released on July 19, 2026.

### @fedify/vocab-runtime

 -  Fixed document loaders rejecting public URLs backed by CNAMEs on
    Cloudflare Workers.  `validatePublicUrl()` now ignores non-IP aliases
    returned alongside DNS lookup results while continuing to validate every
    resolved IP address, and rejects lookups that return no IP addresses.
    [[#956], [#957] by SJang1]

### @fedify/cfworkers

 -  Fixed `WorkersMessageQueue.enqueueMany()` failing when the given messages
    exceeded Cloudflare Queues' batch limits of 100 messages or 256 KB per
    batch, which could happen when delivering activities to a large audience.
    The method now estimates the serialized size of each message and splits
    the messages into multiple `sendBatch()` calls that stay within the
    limits.  [[#958], [#960] by SJang1]


Version 2.1.18
--------------

Released on July 15, 2026.

### @fedify/fedify

 -  Fixed a server-side request forgery (SSRF) vulnerability in the
    `getNodeInfo()` function and the `Context.lookupNodeInfo()` method, where
    the NodeInfo document URL advertised in a remote server's
    `/.well-known/nodeinfo` response was fetched without checking that it
    points to a public address.  A malicious server could direct the link to
    a loopback, link-local, or private address—or to a `data:` URL—causing
    Fedify to fetch internal resources and return their contents to the
    caller.  Both requests, including any redirect hops, are now validated
    against private and non-public addresses, consistent with the protections
    already applied to WebFinger lookups and the built-in document loader.
    [[CVE-2026-62857]]

 -  Fixed custom collection dispatchers registered through
    `FederationBuilder.setCollectionDispatcher()` and
    `setOrderedCollectionDispatcher()` returning `404 Not Found` after
    `build()`.  `build()` now copies the collection callbacks and item types
    onto the built federation, so the registered routes dispatch their
    collections instead of being treated as unknown routes.
    [[#849], [#851] by ChanHaeng Lee]

 -  Fixed split-origin WebFinger responses for `acct:` aliases on the web
    origin host.  When a local actor is queried through the server-origin
    `acct:` alias, Fedify now returns the canonical handle-host `acct:` URI as
    the JRD `subject` and keeps the queried `acct:` URI in `aliases`.
    [[#920], [#921]]

### @fedify/vocab

 -  Fixed Activity Vocabulary parsing so malformed language tags in remote
    JSON-LD language maps no longer abort parsing with a `RangeError`.  Fedify
    now ignores only the malformed language-tagged value and continues parsing
    the rest of the object.  [[#847], [#848]]

### @fedify/cli

 -  Fixed `fedify nodeinfo` choosing SVG favicons whose filenames use
    uppercase `.SVG` extensions or include query strings or fragments.  The
    command now ignores those SVG favicon links and falls back to
    `/favicon.ico` before rendering terminal art.
    [[#891], [#918] by Junghoon Ban]


Version 2.1.17
--------------

Released on June 27, 2026.

### @fedify/fedify

 -  Fixed outbound activity delivery aborting when Linked Data Signatures
    creation fails during JSON-LD canonicalization.  Fedify now logs the
    signing failure and continues delivery without the Linked Data Signature
    for JSON-LD processing failures, while still surfacing key, configuration,
    and programming errors from signing.  [[#824], [#842] by Lee ByeongJun]

 -  Fixed inbox verification crashing when a remote actor document contains a
    malformed `publicKey` entry.  Fedify now treats the malformed key as a
    failed key lookup so HTTP Signatures verification fails normally instead of
    returning a server error.  [[#825], [#844] by Lee ByeongJun]


Version 2.1.16
--------------

Released on June 5, 2026.

### @fedify/cli

 -  Fixed `fedify` command failing under Deno 2.8+/TypeScript 6.0 where
    `setTimeout()` returns `Timeout` instead of `number`.  Used
    `ReturnType<typeof setTimeout>` for the `signalTimers` WeakMap so it
    is compatible across all TypeScript/Deno versions.  [[#789] by Rui Chen]


Version 2.1.15
--------------

Released on June 4, 2026.

### @fedify/vocab-runtime

 -  Fixed `validatePublicUrl()` allowing special-use IPv4 ranges, such as
    shared address space, benchmarking, multicast, reserved, and documentation
    ranges, which could bypass private network protections in remote document
    loading.  [[CVE-2026-50131]]

 -  Fixed `validatePublicUrl()` allowing IPv6 translation and tunneling
    prefixes, including NAT64, Teredo, and 6to4 addresses, which could bypass
    private network protections in remote document loading.  [[CVE-2026-50131]]


Version 2.1.14
--------------

Released on May 21, 2026.

### @fedify/fedify

 -  Fixed a security vulnerability in Linked Data Signature verification that
    could allow certain signed activities to be interpreted differently than
    intended.  [[CVE-2026-42462]]


Version 2.1.13
--------------

Released May 15, 2026.

### @fedify/fedify

 -  Fixed `doubleKnock()` so transient transport failures such as DNS hiccups
    no longer leak raw `TypeError`s.  Idempotent authenticated document
    fetches are retried once, and remaining transport failures are reported as
    `FetchError` with the original error as the cause.  [[#762], [#763]]

 -  Fixed a `TypeError` thrown when Activity Vocabulary constructors received
    a `Temporal.Instant` or `Temporal.Duration` produced by an implementation
    other than the bundled `@js-temporal/polyfill` (for example, the native
    `Temporal` shipped with Node.js 26+).  Internal `instanceof` checks have
    been replaced with `Symbol.toStringTag`-based guards so any spec-conformant
    Temporal value is accepted.  Generated _\*.d.ts_ declarations no longer
    import from `@js-temporal/polyfill`; they reference the ambient `Temporal`
    namespace through the `esnext.temporal` lib instead, which removes the
    nominal mismatch with native Temporal types.  TypeScript 6.0 or later is
    required to consume the type declarations.  [[#767], [#768]]

### @fedify/vocab-runtime

 -  Added `isTemporalInstant()` and `isTemporalDuration()` type guards that
    accept both polyfill and native `Temporal` values via `Symbol.toStringTag`.
    [[#767], [#768]]

 -  Added the `@fedify/vocab-runtime/temporal` subpath export so consumers
    can import the new `Temporal` type guards without pulling in the rest of
    the runtime.  [[#767], [#768]]

### @fedify/postgres

 -  Generated _\*.d.ts_ declarations no longer import from
    `@js-temporal/polyfill`; they reference the ambient `Temporal` namespace
    through the `esnext.temporal` lib instead, so `pollInterval` and
    `handlerTimeout` accept native `Temporal.Duration` values from Node.js
    26+ without a nominal type mismatch.  TypeScript 6.0 or later is
    required to consume the type declarations.  [[#767], [#768]]

### @fedify/redis

 -  Generated _\*.d.ts_ declarations no longer import from
    `@js-temporal/polyfill`; they reference the ambient `Temporal` namespace
    through the `esnext.temporal` lib instead, so `pollInterval` accepts
    native `Temporal.Duration` values from Node.js 26+ without a nominal type
    mismatch.  TypeScript 6.0 or later is required to consume the type
    declarations.  [[#767], [#768]]

### @fedify/sqlite

 -  Generated _\*.d.ts_ declarations no longer import from
    `@js-temporal/polyfill`; they reference the ambient `Temporal` namespace
    through the `esnext.temporal` lib instead, so `pollInterval` accepts
    native `Temporal.Duration` values from Node.js 26+ without a nominal type
    mismatch.  TypeScript 6.0 or later is required to consume the type
    declarations.  [[#767], [#768]]

### @fedify/mysql

 -  Generated _\*.d.ts_ declarations no longer import from
    `@js-temporal/polyfill`; they reference the ambient `Temporal` namespace
    through the `esnext.temporal` lib instead, so `pollInterval` and
    `handlerTimeout` accept native `Temporal.Duration` values from Node.js
    26+ without a nominal type mismatch.  TypeScript 6.0 or later is
    required to consume the type declarations.  [[#767]]


Version 2.1.12
--------------

Released on May 10, 2026.

### @fedify/vocab-runtime

 -  Fixed `validatePublicUrl()` allowing private IPv4 addresses encoded as
    IPv4-mapped IPv6 URL literals, such as `http://[::ffff:7f00:1]/`, which
    could bypass private network protections in remote document loading.


Version 2.1.11
--------------

Released on April 27, 2026.

### @fedify/init

 -  Fixed the Astro, Nitro, and Next.js project templates so their generated
    *logging.ts* files are loaded during server startup before Fedify handles
    requests.  Nitro projects now get a server plugin that imports the LogTape
    configuration, Next.js projects get an *instrumentation.ts* `register()`
    hook that imports it in the Node.js runtime, and Astro projects import it
    in *src/middleware.ts*.  [[#725], [#727]]

[#725]: https://github.com/fedify-dev/fedify/issues/725
[#727]: https://github.com/fedify-dev/fedify/pull/727


Version 2.1.10
--------------

Released on April 23, 2026.

### @fedify/vocab-runtime

 -  Added <https://join-lemmy.org/context.json> to preloaded JSON-LD contexts.
    Lemmy serves this context as `application/json` without a JSON-LD context
    `Link` header, which caused the default document loader to reject
    Lemmy-originated activities before application handlers could run.  [[#714]]

[#714]: https://github.com/fedify-dev/fedify/issues/714


Version 2.1.9
-------------

Released on April 22, 2026.

### @fedify/mysql

 -  Fixed a TypeScript type mismatch in `MysqlKvStore` and
    `MysqlMessageQueue` that could reject valid `mysql2` pools when an
    application resolved `mysql2` through multiple type sources or different
    package versions.  The constructors now accept the structural pool shape
    they actually use, so mixed Deno/npm setups and monorepos no longer need
    casts or `@ts-expect-error` workarounds.


Version 2.1.8
-------------

Released on April 22, 2026.

### @fedify/init

 -  Fixed `fedify init -w astro -p bun` generating *package.json* `scripts`
    that invoked Astro through Node.js.  Bun + Astro projects now use
    `bunx --bun astro dev` and `bunx --bun astro build`, so the generated
    development workflow runs on systems that only have Bun installed.

### @fedify/next

 -  Widened `@fedify/next`'s supported Next.js peer dependency range to
    `>=15.4.6 <17`, so installing it into a fresh `create-next-app` 16.x
    project no longer fails with an `ERESOLVE` peer dependency conflict.
    This restores the default `fedify init -w next` flow against the current
    Next.js stable release and updates the integration example to track
    Next.js 16.  [[#713]]

[#713]: https://github.com/fedify-dev/fedify/issues/713


Version 2.1.7
-------------

Released on April 21, 2026.

### @fedify/init

 -  Fixed `fedify init` generating Astro projects for Bun with the Node.js
    adapter and `astro preview`, which could fail to run correctly on Bun.
    Astro + Bun projects now use *@nurodev/astro-bun* and run the built
    Bun server entry point instead.  [[#707]]

[#707]: https://github.com/fedify-dev/fedify/pull/707


Version 2.1.6
-------------

Released on April 20, 2026.

### @fedify/astro

 -  Restored the npm entrypoint contract for `@fedify/astro` by making the
    build emit _dist/\*.js_ and _dist/\*.d.ts_ files that match the published
    package metadata again.  This fixes package resolution failures caused by
    _package.json_ exporting files that did not exist in the npm tarball.
    [[#699], [#701]]

[#699]: https://github.com/fedify-dev/fedify/issues/699
[#701]: https://github.com/fedify-dev/fedify/pull/701

### @fedify/cli

 -  Fixed `fedify lookup` failing to look up URLs on private or localhost
    addresses unless `-p`/`--allow-private-address` was passed, which was a
    regression introduced in Fedify 2.1.0 when the CLI began forwarding
    the `allowPrivateAddress` option to the underlying document loader.
    URLs explicitly provided on the command line now always allow private
    addresses, while URLs discovered during [`-t`/`--traverse`] honor the
    option to mitigate SSRF attacks against private addresses.  Recursive
    fetches via [`--recurse`] continue to always disallow private
    addresses regardless of the option.  [[#696], [#698] by Chanhaeng Lee]

[`-t`/`--traverse`]: https://fedify.dev/cli#t-traverse-traverse-the-collection
[`--recurse`]: https://fedify.dev/cli#recurse-recurse-through-object-relationships
[#696]: https://github.com/fedify-dev/fedify/issues/696
[#698]: https://github.com/fedify-dev/fedify/pull/698


Version 2.1.5
-------------

Released on April 8, 2026.

### @fedify/fedify

 -  Fixed `Context.getActorKeyPairs()` assigning the same key ID to both
    the `CryptographicKey` (used for HTTP Signatures and Linked Data
    Signatures) and the `Multikey` (used for Object Integrity Proofs) within
    an `ActorKeyPair`.  The `Multikey` now receives a distinct ID
    (`#multikey-1`, `#multikey-2`, …) so that the actor document no longer
    contains two objects sharing the same `id`, which was invalid JSON-LD.
    Object Integrity Proof signatures now reference the correct `Multikey` ID
    instead of the `CryptographicKey` ID.  [[#663]]

 -  Object Integrity Proofs signing now takes place before activity fanout,
    so all recipients receive the same pre-signed activity.  Previously, OIP
    signing was deferred until after fanout, meaning each fanout worker would
    re-sign independently with potentially different timestamps and the fanout
    message itself contained an unsigned activity.

[#663]: https://github.com/fedify-dev/fedify/issues/663

### @fedify/cfworkers

 -  Fixed a remaining TypeScript type mismatch for Cloudflare Workers users who
    pass `wrangler types` or `@cloudflare/vite-plugin` generated KV bindings to
    `WorkersKvStore`.  The package now accepts a minimal structural KV binding
    interface for `WorkersKvStore` and `WorkersMessageQueue`'s `orderingKv`
    option instead of requiring the nominal `KVNamespace` type imported from
    `@cloudflare/workers-types`, so generated local declarations compile
    without casts or `@ts-expect-error`.  [[#665]]

[#665]: https://github.com/fedify-dev/fedify/issues/665


Version 2.1.4
-------------

Released on April 7, 2026.

### @fedify/fedify

 -  Fixed `sendActivity()` not awaiting `fanoutQueue.enqueue()` in the fanout
    path, which could cause fanout messages to be silently dropped on runtimes
    like Cloudflare Workers that may terminate an isolate as soon as the
    response is sent.  [[#661]]

[#661]: https://github.com/fedify-dev/fedify/issues/661

### @fedify/cfworkers

 -  Fixed a TypeScript type mismatch that occurred when passing
    `wrangler types`-generated binding types (e.g. `KVNamespace`, `Queue`)
    to `WorkersKvStore` and `WorkersMessageQueue` constructors.  The package
    previously imported these types from
    `@cloudflare/workers-types/experimental`, which includes extra members
    (such as `KVNamespace.deleteBulk()`) absent from types generated by
    `wrangler types`, causing TypeScript assignment errors at the call site.
    The import now uses the stable `@cloudflare/workers-types` entrypoint,
    whose definitions match what `wrangler types` generates.  [[#662]]

[#662]: https://github.com/fedify-dev/fedify/issues/662


Version 2.1.3
-------------

Released on March 31, 2026.

### @fedify/init

 -  Restored the npm entrypoint contract for `@fedify/init` after the `tsdown`
    upgrade started publishing `dist/*.mjs` files while the package metadata
    still exported `dist/*.js` and `dist/*.d.ts`.  Node.js consumers such as
    `@fedify/cli` can start again, including `npx -y @fedify/cli --help`.
    [[#655]]

[#655]: https://github.com/fedify-dev/fedify/issues/655

### @fedify/create

 -  Restored the npm CLI entrypoint for `@fedify/create` so the published
    `bin` and `exports` paths once again point to generated `dist/mod.js`
    output instead of missing `dist/mod.js` files.  This prevents the same
    packaging regression from breaking `npm init @fedify`.  [[#655]]


Version 2.1.2
-------------

Released on March 29, 2026.

### @fedify/fedify

 -  Fixed CommonJS builds of `@fedify/fedify/vocab` missing the `Object`
    export from the entry point.  Older `tsdown` output generated an invalid
    CommonJS re-export, causing `require("@fedify/fedify/vocab").Object` to be
    `undefined`.  Updated the bundler toolchain and added a regression test for
    the built CommonJs entry point.  [[#651]]

[#651]: https://github.com/fedify-dev/fedify/issues/651


Version 2.1.1
-------------

Released on March 27, 2026.

### @fedify/fedify

 -  Limited the number of HTTP redirects followed by the remote document
    loaders and signed HTTP fetches to mitigate resource exhaustion during
    remote key and document resolution.  [[CVE-2026-34148] by Abhinav Jaswal]

 -  Stopped the remote document loaders and signed HTTP fetches from
    revisiting the same URL within a redirect chain, preventing
    self-referential redirect loops.  [[CVE-2026-34148] by Abhinav Jaswal]

 -  Persisted negative public key cache entries for failed remote key
    fetches, reducing repeated retries against the same unavailable key
    across requests.  [[CVE-2026-34148] by Abhinav Jaswal]

[CVE-2026-34148]: https://github.com/fedify-dev/fedify/security/advisories/GHSA-gm9m-gwc4-hwgp


Version 2.1.0
-------------

Released on March 24, 2026.

### @fedify/fedify

 -  Added `InboxListenerSetters.onUnverifiedActivity()` so applications can
    inspect inbound activities whose signatures could not be verified and
    optionally return a custom response instead of the default
    `401 Unauthorized`.  This is useful for cases like `Delete` deliveries
    from actors whose signing keys now return `404 Not Found` or `410 Gone`.
    Added the supporting public types `UnverifiedActivityHandler` and
    `UnverifiedActivityReason`.  [[#472], [#611]]

 -  Added `verifyRequestDetailed()` plus the public types
    `VerifyRequestDetailedResult`, `VerifyRequestFailureReason`, and
    `FetchKeyErrorResult` so applications can distinguish unsigned requests,
    invalid signatures, and key-fetch failures during HTTP signature
    verification.  [[#611]]

 -  OpenTelemetry spans/events and `FedifySpanExporter` signature details now
    expose HTTP signature failure reasons and key-fetch failure details for
    inbound activities.  [[#611]]

 -  Fixed `RequestContext.getSignedKeyOwner()` to return `null` instead of
    throwing an error when the remote server requires authorized fetch and
    returns `401 Unauthorized` for the key owner lookup.  Previously, this
    caused a `500 Internal Server Error` when interoperating with servers like
    GoToSocial that have authorized fetch enabled.  [[#473], [#589]]

 -  Added RFC 9421 §5 `Accept-Signature` negotiation for both outbound and
    inbound paths.  On the outbound side, `doubleKnock()` now parses
    `Accept-Signature` challenges from `401` responses and retries with a
    compatible RFC 9421 signature before falling back to legacy spec-swap.
    On the inbound side, a new `InboxChallengePolicy` option in
    `FederationOptions` enables emitting `Accept-Signature` headers on
    inbox `401` responses, with optional one-time nonce support for replay
    protection.  [[#583], [#584], [#626] by ChanHaeng Lee]

[#472]: https://github.com/fedify-dev/fedify/issues/472
[#473]: https://github.com/fedify-dev/fedify/issues/473
[#583]: https://github.com/fedify-dev/fedify/issues/583
[#584]: https://github.com/fedify-dev/fedify/issues/584
[#589]: https://github.com/fedify-dev/fedify/pull/589
[#611]: https://github.com/fedify-dev/fedify/pull/611
[#626]: https://github.com/fedify-dev/fedify/pull/626

### @fedify/vocab-runtime

 -  Added `Decimal`, a branded string type for exact `xsd:decimal` values,
    along with `isDecimal()`, `canParseDecimal()`, and `parseDecimal()` for
    checking and validating XML Schema decimal lexical forms without
    introducing a decimal arithmetic dependency.  `isDecimal()` performs a
    strict lexical-form check, while `canParseDecimal()` and `parseDecimal()`
    apply XML Schema whitespace normalization first.  This lays the runtime
    groundwork for precision-safe marketplace and measurement values such as
    those needed by [FEP-0837].  [[#617], [#640]]

 -  Updated the preloaded <https://gotosocial.org/ns> JSON-LD context to
    match the current [GoToSocial] v0.21+ namespace, adding new type terms
    (`LikeRequest`, `LikeAuthorization`, etc.) and property terms
    (`automaticApproval`, `manualApproval`, `interactingObject`, etc.) while
    retaining deprecated terms (`always`, `approvalRequired`) for backward
    compatibility.  [[#453], [#622]]

 -  Added optional `FetchError.response` so callers can inspect the original
    failed HTTP response when remote document or key fetches return an HTTP
    error (such as `404 Not Found` or `410 Gone`).  This enables higher-level
    APIs to distinguish transport failures from specific HTTP fetch failures.
    [[#611]]

[GoToSocial]: https://gotosocial.org/
[#453]: https://github.com/fedify-dev/fedify/issues/453
[#617]: https://github.com/fedify-dev/fedify/issues/617
[#622]: https://github.com/fedify-dev/fedify/pull/622
[#640]: https://github.com/fedify-dev/fedify/pull/640

### @fedify/cli

 -  Added `--reverse` option to `fedify lookup` to reverse presentation order
    of emitted results.  It now works across default multi-input lookup,
    `--traverse` collection traversal output, and `--recurse` object chains,
    while preserving existing fetch/error semantics.  [[#607], [#609]]

 -  Fixed `fedify lookup` printing separators with extra quotes between
    adjacent objects/items in some output paths (e.g., recurse/traverse
    flows).  Separators are now printed as plain text consistently.
    [[#608]]

 -  Added `--recurse` and `--recurse-depth` options to `fedify lookup` for
    recursively following object relationships (e.g., reply chains via
    `replyTarget` / `inReplyTo`, and quote chains via `quoteUrl` and quote
    IRIs).  `--traverse` and `--recurse` are now mutually exclusive,
    `--recurse-depth` depends on `--recurse`, and `--suppress-errors` now
    works in recurse mode as best-effort lookup.
    [[#606], [#608]]

 -  Hardened `fedify lookup` by disallowing private/localhost document loads
    by default.  For local-development workflows, `-p`/`--allow-private-address`
    (or `lookup.allowPrivateAddress = true` in config) can re-enable private
    address access for explicit lookup/traverse requests.  This option does
    not apply to recursive fetches, which always disallow private addresses.
    [[#608]]

[#606]: https://github.com/fedify-dev/fedify/issues/606
[#607]: https://github.com/fedify-dev/fedify/issues/607
[#608]: https://github.com/fedify-dev/fedify/pull/608
[#609]: https://github.com/fedify-dev/fedify/pull/609

### @fedify/vocab

 -  Added [GoToSocial] interaction controls vocabulary for expressing who
    can like, reply to, or announce posts and for approving interactions.
    [[#453], [#622]]

     -  Added `InteractionPolicy` and `InteractionRule` typeless value
        classes.
     -  Added `LikeRequest`, `ReplyRequest`, and `AnnounceRequest` activity
        types for requesting interaction approval.
     -  Added `LikeAuthorization`, `ReplyAuthorization`, and
        `AnnounceAuthorization` types for proving approved interactions.
     -  Added `Object.interactionPolicy`, `Object.approvedBy`,
        `Object.getLikeAuthorization()`/`Object.likeAuthorizationId`,
        `Object.getReplyAuthorization()`/`Object.replyAuthorizationId`, and
        `Object.getAnnounceAuthorization()`/`Object.announceAuthorizationId`.

 -  Fixed `Endpoints.toJsonLd()` to no longer emit invalid
    `"type": "as:Endpoints"` in the serialized JSON-LD.  The `as:Endpoints`
    type does not exist in the ActivityStreams vocabulary, and its presence
    caused validation failures on implementations like [browser.pub].
    [[#576]]

 -  Fixed `Source.toJsonLd()` to no longer emit invalid
    `"type": "as:Source"` in the serialized JSON-LD.  The `as:Source` type
    does not exist in the ActivityStreams vocabulary either.

[browser.pub]: https://browser.pub/
[#576]: https://github.com/fedify-dev/fedify/issues/576

### @fedify/vocab-tools

 -  Added `xsd:decimal` support to the vocabulary code generator.  Properties
    with that range are now generated as `Decimal` in TypeScript, serialized
    as `xsd:decimal` JSON-LD literals, validated through
    `canParseDecimal()` when checking input data, and normalized through
    `parseDecimal()` when decoded.  Code generation now also rejects property
    ranges that mix `xsd:string` and `xsd:decimal`, since both map to runtime
    strings and would make serialization ambiguous.  [[#617], [#640]]

 -  Added `typeless` field to the type YAML schema.  When set to `true`,
    the generated `toJsonLd()` method does not emit `@type` (or `type` in
    compact form) in the serialized JSON-LD.  This is useful for types
    that are not real vocabulary types but rather anonymous object structures.

### @fedify/init

 -  Changed `fedify init` to add `"temporal"` to `deno.json`'s `"unstable"`
    field only when the installed Deno version is earlier than 2.7.0.
    On Deno 2.7.0 or later, it is no longer added.

 -  `fedify init` now omits the `"unstable"` field entirely when no unstable
    feature is required for the generated Deno project.

 -  Supported [Astro] as a web framework option in `fedify init`, with
    runtime-specific templates for Deno, Bun, and Node.js environments.
    [[#50] by ChanHaeng Lee]

[#50]: https://github.com/fedify-dev/fedify/issues/50

### @fedify/astro

 -  Added `@fedify/astro` package for integrating Fedify with [Astro].
    It provides `fedifyIntegration()` for Vite SSR configuration and
    `fedifyMiddleware()` for request handling.  [[#50] by Chanhaeng Lee]

### @fedify/mysql

 -  Added `MysqlMessageQueue` class to the `@fedify/mysql` package, a
    MySQL/MariaDB-backed `MessageQueue` implementation.  It uses periodic
    polling (`SELECT … FOR UPDATE SKIP LOCKED`) to deliver messages and
    MySQL advisory locks (`GET_LOCK`/`RELEASE_LOCK`) for ordering-key
    serialization.  Supports delayed delivery, ordering keys,
    `enqueueMany()`, and concurrent workers.  Requires MySQL 8.0+ or
    MariaDB 10.6+.  [[#586], [#599]]

 -  Added `@fedify/mysql` package, a MySQL/MariaDB-backed `KvStore`
    implementation.  It provides `MysqlKvStore`, which stores key–value
    pairs in a MySQL table using the [`mysql2`] driver.  Supports TTL,
    prefix listing, and compare-and-swap (`cas()`) operations.
    [[#585], [#597]]

[`mysql2`]: https://www.npmjs.com/package/mysql2
[#585]: https://github.com/fedify-dev/fedify/issues/585
[#586]: https://github.com/fedify-dev/fedify/issues/586
[#597]: https://github.com/fedify-dev/fedify/pull/597
[#599]: https://github.com/fedify-dev/fedify/pull/599


Version 2.0.37
--------------

Released on December 20, 2026.

### @fedify/fedify

 -  Reject RFC 9421 HTTP signatures with insufficient request
    coverage.  [[GHSA-hf54-gfqq-c65c]]

 -  Built-in federation document, context, and authenticated document
    loaders now use a 10-second deadline per call.  Use
    `documentLoaderTimeout` to adjust the duration or set it to `null` to
    disable the deadline.  The default key cache can record a timeout for an
    uncached key without overwriting a concurrent lookup's verified result.
    [[#1441], [#1489] by Hong Minhee\]

 -  Fixed the CommonJS declarations for `@fedify/fedify/runtime` so TypeScript
    can check the legacy runtime import with `skipLibCheck` disabled.
    [[#1425], [#1491] by Hong Minhee\]

 -  Object Integrity Proof verification now skips proofs that declare an
    unsupported cryptosuite while still validating supported proofs and their
    authorship.  An unsupported-only proof set cannot authenticate an object.
    If inbox workers run separately, upgrade all workers before upgrading the
    servers that enqueue work.  Older workers may fail to parse activities
    containing embedded actors with unsupported inline assertion keys.
    [[#1476], [#1486] by Hong Minhee\]

### @fedify/cli

 -  `fedify lookup` now reports the built-in 10-second document loader
    timeout.  An explicit `-T`/`--timeout` in seconds overrides that
    default for ordinary and authenticated document fetches.  A timeout during
    collection traversal exits with status 1 even with `--suppress-errors`.
    [[#1441], [#1489] by Hong Minhee\]

### @fedify/nestjs

 -  Fixed Fedify-handled NestJS requests reaching downstream handlers while the
    HTTP response was still open.  The middleware now finishes the response,
    preventing controllers from trying to set headers that Fedify already sent.
    [[#1485], [#1488] by Hong Minhee\]

### @fedify/postgres

 -  Fixed PostgreSQL queue jobs disappearing when a worker stopped before its
    handler finished.  Unfinished jobs become available again after their
    leases expire.  A job may run more than once if a worker stops after a
    handler produces side effects or if its acknowledgment fails.  Use
    idempotent handlers where repeated effects matter.  [[#1459], [#1487]]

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

### @fedify/vocab

 -  Actors can publish unsupported inline `Multikey` entries alongside
    supported assertion methods.  The unsupported entries are omitted from
    key lookup.  An unsupported key embedded directly in a proof's
    `verificationMethod` still fails to decode.  Existing negative key cache
    entries may delay recovery briefly after upgrading.
    [[#1476], [#1486] by Hong Minhee\]

### @fedify/vocab-runtime

 -  Built-in document loaders now time out after 10 seconds per call.  The
    deadline covers redirects, alternate documents, and response bodies.
    Pass a `timeout` in milliseconds to change it, or `null` to disable it.
    [[#1441], [#1489] by Hong Minhee\]
 -  Fixed TypeScript declaration checking for `@fedify/vocab-runtime/jsonld`.
    The package continues to use the JSON-LD types already available to the
    consumer.  [[#1425], [#1491] by Hong Minhee\]


Version 2.0.36
--------------

Released on November 17, 2026.

### @fedify/fedify

 -  Fixed `Context.sendActivity()` and `InboxContext.forwardActivity()` giving
    up on the remaining deliveries when one recipient failed.  The immediate
    delivery paths now wait for every delivery they have already started before
    propagating the error, so the remaining recipients are still reached on
    runtimes such as Cloudflare Workers, which may terminate an isolate once
    the error response is returned.  This applies both to `immediate: true` and
    to federations without an outbox queue.  [[#1380], [#1388]]
 -  Fixed `CryptoKey` and `CryptoKeyPair` values obtained from `node:crypto`
    being rejected by `ActorKeyPairsDispatcher`, `SharedInboxKeyDispatcher`,
    `SenderKeyPair`, `signRequest()`, `createProof()`, `signObject()`,
    `createSignature()`, `signJsonLd()`, `exportJwk()`, and the authenticated
    document loader APIs when `@types/node` 24.7.0 or later is installed.
    Those APIs now accept a structural key type that both Node.js and
    DOM/Web Worker keys satisfy, while the keys returned by Fedify keep the
    ambient `CryptoKey` types.  `SenderKeyPair` and
    `SharedInboxKeyDispatcher` take a type parameter that defaults to
    `CryptoKey`, so code that reads a key pair or calls a dispatcher keeps the
    narrower type.  [[#554], [#1391]]
 -  Fixed Linked Data Signature verification rejecting documents with unmapped
    extension properties, such as an undefined `quoteUri`, that the sender's
    JSON-LD processor discards.  Discarded properties are not authenticated by
    the signature.  Outbound signing still rejects lossy input, and verification
    continues to reject relative IRIs and unsafe graph structures.
    [[#1405], [#1411]]
 -  Fixed Linked Data Signatures being emitted with a JSON-LD context that no
    longer resolves.  The attached `signature` object now uses
    `https://w3id.org/security/v1` instead of
    `https://w3id.org/identity/v1`, which redirects to an unreachable host.
    Documents signed through `signJsonLd()` or `attachSignature()` whose
    context does not define `signature` now also get a minimal inline
    definition of that term, so the signed document remains valid JSON-LD.
    Documents that already carry a `proof` are left unchanged, since a new
    context definition would invalidate the proof.  Activities queued for
    fanout before the upgrade also keep their original proof-covered JSON when
    replayed.  Incoming signatures that still use `identity/v1` continue to
    verify.  [[#664]]
 -  Fixed automatic queue worker startup failures becoming unhandled promise
    rejections.  When `manuallyStartQueue` was left `false` and a `MessageQueue`
    implementation could not start listening, such as `WorkersMessageQueue` on
    Cloudflare Workers whose `listen()` throws a `TypeError`, the rejection from
    the implicit startup in inbox handling and in `Context.sendActivity()` was
    discarded.  It is now logged as a warning once per `Federation` instance,
    and a synchronous throw from one queue no longer prevents the remaining
    queues from starting.  The failed worker is not retried, so restart the
    process after fixing the queue.  `Federation.startQueue()` still rejects so
    callers that start workers deliberately see the error, and Cloudflare
    Workers deployments should set `manuallyStartQueue: true` to avoid the
    warning entirely.  [[#1381], [#1390]]
 -  Fixed inbox handling that treated valid date-times without seconds, such
    as `2024-01-01T10:00Z` or `2024-01-01T10:00.5Z`, as permanently malformed.
    Activity Streams 2.0 allows seconds to be omitted, so activities with such
    date-times are no longer rejected or dropped.  Activities whose
    `Question.closed` is a date-like but impossible value, such as
    `2024-02-31T10:00.5Z`, are now treated as malformed instead of being
    accepted with `closed` discarded.
    [[#1339], [#1347] by ChanHaeng Lee\]
 -  Fixed incoming Linked Data Signatures without a `created` field being
    treated as unsigned.  Valid `RsaSignature2017` signatures without that field
    now verify through the JSON-LD APIs and inbox, including queued inbox
    processing, and are forwarded when `skipIfUnsigned` is enabled.
    Malformed signature objects now produce a debug log with
    their property names.  Invalid creator URLs now fail verification without
    throwing an exception.  Outgoing signatures still include `created`.
    [[#1406], [#1413]]
 -  Fixed singleton `attachment` values being serialized as objects in actor,
    object, and collection responses, which caused Mastodon to ignore a single
    profile field.  Served responses and newly generated activity deliveries
    now preserve attachment arrays when the JSON-LD context permits it.
    Documents containing existing proofs or Linked Data signatures are left
    unchanged by the compatibility rewrite.  New normalized deliveries are
    signed over the same JSON used for queueing and transport.
    [[#1421], [#1422], [mastodon/mastodon\#41640]]
 -  Fixed the fanout worker never starting when the `fanout` queue was the only
    configured queue.  `Federation.startQueue()` returned without calling
    `fanoutQueue.listen()`, so fanout messages were enqueued but never
    consumed; the implicit startup triggered by a fanout enqueue silently did
    nothing.  Both paths now start the fanout worker, and deployments that
    configure only `queue: { fanout: ... }` no longer need to add an unused
    `inbox` or `outbox` queue to make fanout delivery work.  [[#1389], [#1392]]
 -  Limited WebFinger lookups made through federation contexts to 10 seconds
    per lookup.  \[[GHSA-9pmv-w936-hj3f]]
 -  Limited each outgoing activity delivery attempt to 30 seconds, including
    redirects and HTTP signature retries, so a slow remote inbox cannot hold a
    delivery worker indefinitely.  Timed-out attempts follow the configured
    retry schedule.  \[[GHSA-fq5h-gjhp-g75x]]
 -  NodeInfo lookups now stop following a redirect when its target repeats an
    earlier URL in the same chain.  A self-redirect previously opened five
    fetch sessions before hitting the redirect limit; it now stops after the
    first response.  The existing redirect limit still applies to chains
    without cycles.
    [[GHSA-64hq-2hgr-q4pm]]
 -  NodeInfo lookups now time out after 10 seconds by default.  A remote server
    could previously keep `getNodeInfo()` or `Context.lookupNodeInfo()` waiting
    indefinitely by delaying a response.  The limit covers discovery,
    redirects, and the document body as one operation.  Pass a `timeout` value
    in milliseconds to allow more time, or `null` to disable the limit; a
    timed-out lookup returns `undefined`.
    An optional `signal` can cancel the lookup, even with `timeout: null`.
    [[GHSA-64hq-2hgr-q4pm]]
 -  On Node.js, NodeInfo hostname resolution now starts at most two operating
    system DNS lookups at a time.  Other hosts can still resolve when one
    resolver call stalls.  A queued lookup can time out or be cancelled before
    starting, so repeated abandoned NodeInfo requests cannot fill the shared
    libuv thread pool.  An already-running operating system lookup cannot be
    cancelled.
    [[GHSA-64hq-2hgr-q4pm]]

### @fedify/cli

 -  The `fedify nodeinfo` command now accepts `-T`/`--timeout` in seconds.
    It defaults to 10 seconds and reports a timeout separately from a missing
    or invalid NodeInfo document.
    [[GHSA-64hq-2hgr-q4pm]]

### @fedify/nestjs

 -  Fixed `require("@fedify/nestjs")` failing with `MODULE_NOT_FOUND`, which
    broke the integration in NestJS projects compiled to CommonJS, the NestJS
    default.  The package manifest pointed its CommonJS entry point and type
    declarations at files that the build no longer produced; they now point
    to the files that are actually shipped, so the integration loads with
    `require()` again and TypeScript finds its declarations.  ESM imports were
    not affected.  [[#1424], [#1428]]

### @fedify/next

 -  Fixed `fedifyWith()` not forwarding NodeInfo document requests such as
    `GET /nodeinfo/2.1` without federation media types in their headers.
    `isNodeInfoRequest()` and `isFederationRequest()` now recognize paths under
    `/nodeinfo/` regardless of their headers, so clients using
    `Accept: application/json`, `*/*`, or no `Accept` header can reach the
    dispatcher.  Existing applications must also add
    `{ source: "/nodeinfo/:path*" }` to the `matcher` in their *middleware.ts*
    or *proxy.ts*.  Dispatchers outside `/nodeinfo/` still require explicit
    delegation to `integrateFederation()` and a matching `matcher` entry.
    [[#1402], [#1412]]

### @fedify/vocab

 -  Fixed `CryptographicKey` and `Multikey` rejecting a `publicKey` obtained
    from `node:crypto` in their constructors and `clone()` when `@types/node`
    24.7.0 or later is installed.  The property accepts a structural key type
    now, while the getters still return the ambient `CryptoKey` type.
    [[#554], [#1391]]
 -  Fixed an origin-check bypass that allowed crafted JSON-LD without a parent
    `id` to return forged embedded objects claiming another origin.
    [[GHSA-r388-57j3-5fgp]]
 -  Fixed invalid JSON-LD when a collection page embeds a parsed item whose
    context redefines a protected parent term, such as `proof`.  Default
    serialization now isolates independent child contexts while preserving
    their cached documents and extension meanings.  The parent's `@context`
    array gains property-scoped definitions, including for generated children
    with matching contexts; context-aware consumers need JSON-LD 1.1 support.
    Resolving the parent context uses `contextLoader`; URL references alongside
    isolated children are represented as objects with `id` and their own
    context.
    [[#1394], [#1397]]
 -  Fixed parsing of date-times without seconds, such as `2024-01-01T10:00Z`,
    `2024-01-01T10:00+09:00`, or `2024-01-01T10:00.5Z`, which Activity Streams
    2.0 allows.  They raised a `RangeError`, or were ignored in
    `Question.closed` when they had a fraction.  Date-like but impossible
    values in `Question.closed`, such as `2024-02-31T10:00.5Z`, now raise a
    `RangeError` instead of being silently dropped.
    [[#1339], [#1347] by ChanHaeng Lee\]
 -  Limited WebFinger lookups used by object resolution to 10 seconds each,
    and actor handle resolution to one 10-second deadline across alias checks.
    Actor handle resolution now checks at most 100 subject/alias candidates and
    skips duplicates.
    [[GHSA-9pmv-w936-hj3f]]
 -  Replaced <https://w3id.org/identity/v1> with
    <https://w3id.org/security/v1> in the default JSON-LD contexts of activity
    types.  The former no longer resolves, and <https://w3id.org/security/v1>
    defines the same terms the signatures use.  [[#664], [#1351]]

### @fedify/vocab-runtime

 -  Added `normalizeDateTimeLiteral()` to `@fedify/vocab-runtime/temporal` so
    that generated vocabulary code and `@fedify/fedify` interpret `xsd:dateTime`
    literals the same way.  It treats a literal without a UTC offset as UTC and
    handles literals without seconds, including those with a fraction.
    [[#1339], [#1347] by ChanHaeng Lee\]
 -  Added the `CryptoKeyLike` and `CryptoKeyPairLike` types for the structural
    key shape that Fedify APIs accept.  They cover keys from Node.js,
    DOM/Web Workers, and Cloudflare Workers, so `exportSpki()`,
    `exportMultibaseKey()`, and `getAuthenticatedDocumentLoader()` no longer
    reject keys obtained from `node:crypto` with `@types/node` 24.7.0 or later.
    `AuthenticatedDocumentLoaderFactory` keeps the ambient `CryptoKey` type on
    the identity it receives, so existing implementations do not have to
    change.  [[#554], [#1391]]

### @fedify/vocab-tools

 -  Changed the code generated by `@fedify/vocab-tools` to import the
    `CryptoKeyLike` type from `@fedify/vocab-runtime`.  Regenerated code now
    requires `@fedify/vocab-runtime` 2.0.36 or later.  [[#554], [#1391]]
 -  Fixed generated accessors bypassing origin checks for embedded objects when
    the parent has no `id`.  Regenerate your vocabulary code to apply the fix.
    [[GHSA-r388-57j3-5fgp]]
 -  Fixed generated default encoders combining independent child documents
    with conflicting inherited JSON-LD contexts.  Child documents retain their
    original contexts and extension meanings, including in collections and
    inherited properties.  Generated parents gain property-scoped definitions
    in their `@context` arrays even when child and parent contexts match.
    Regenerate your vocabulary code to apply the fix.
    [[#1394], [#1397]]
 -  Fixed generated `xsd:dateTime` decoders failing on date-times without
    seconds, such as `2024-01-01T10:00Z` or `2024-01-01T10:00.5Z`.  Regenerate
    your vocabulary code to get the fix.  Generated code now imports
    `normalizeDateTimeLiteral()` from `@fedify/vocab-runtime/temporal`.
    [[#1339], [#1347] by ChanHaeng Lee\]

### @fedify/webfinger

 -  Limited WebFinger lookups to 10 seconds across DNS resolution, redirects,
    and response reading.  A caller's abort signal can end a lookup sooner.
    This prevents slow endpoints from occupying lookup workers indefinitely.
    [[GHSA-9pmv-w936-hj3f]]


Version 2.0.35
--------------

Released on October 24, 2026.

### @fedify/fedify

 -  Fixed DNS rebinding bypassing the SSRF protection on Node.js and Bun.
    Deno requires a separate deployment mitigation, described below, and
    remains vulnerable without it.  `getAuthenticatedDocumentLoader()`,
    outbound activity delivery (`sendActivity()`), and the NodeInfo client
    (`getNodeInfo()`) resolved a hostname once to check that it was public,
    and then let `fetch()` resolve it again to connect, so a hostname
    answering with a public address for the check and a private one for
    the connection could reach internal services.  On Node.js and Bun,
    connections are now made only to the addresses that passed the check.
    Bun deployments that set the `HTTP_PROXY`, `HTTPS_PROXY`, or `ALL_PROXY`
    environment variables should use Bun 1.4.3 or later, since earlier
    versions ignore the option to connect directly and send the requests
    through the proxy; see [*Bun behind an HTTP proxy*] for mitigations.
    On Bun versions before 1.3.11, requests to HTTPS servers on non-default
    ports now fail, since those versions cannot verify the certificate of
    a pinned connection against the original hostname; see
    [*HTTPS servers on non-default ports with Bun*].  \[[GHSA-r48c-xx2h-fv4g]]
 -  On Deno, `fetch()` offers no way to choose the addresses it connects to,
    so Fedify cannot close the gap above.  Run Deno 2.8.1 or later with
    `--deny-net` listing private IPv4 ranges, `[::1]`, and `[::]`, and
    listen on a Unix domain socket.  IPv6 private ranges cannot be listed in
    `--deny-net` and need to be blocked at the network layer.  See
    [*Restricting outbound connections on Deno*] for details.  For new and
    long-lived deployments, we recommend Node.js or Bun instead of Deno,
    since the Deno team has announced that it will end its development of
    the Deno runtime after a year of bug-fix and security releases.
    [[GHSA-r48c-xx2h-fv4g]]
 -  Fixed `FedifySpanExporter.getRecentTraces()`'s `activityCount` drifting
    from the number of records `getActivitiesByTraceId()` actually returns
    for a trace when a span was re-exported, and a trace becoming
    permanently undiscoverable through `getRecentTraces()` if the separate
    summary entry it depended on was never successfully written.  Both
    problems shared the same cause: counting and discovery depended on a
    separately maintained counter instead of the records that are actually
    stored.  `getRecentTraces()` now computes every summary it returns
    directly from the activity records currently retained for each trace.
    This costs a scan of every retained record on each call, so its cost
    grows with the total number of retained records rather than with how
    much changed since the previous call, and `limit` does not reduce that
    cost; a deployment that retains many traces and polls
    `getRecentTraces()` should size its polling interval, TTL, and
    `KvStore` choice accordingly.  [[#1257], [#1322] by Yujin Jung\]
 -  Fixed installation failures with strict peer dependency checks by keeping
    the OpenTelemetry API dependency within the range supported by the
    OpenTelemetry SDK.  [[#1324] by Jiwon Kwon\]
 -  Fixed repeated HTTP signature verification and signing-key owner lookups
    when a request context was checked concurrently with the same document
    and context loaders.  `null` key-verification and owner-lookup results
    are now reused for those loaders within the request; checks that reject
    can still be retried.  An owner result of `null` caused by an unverified
    key is not retained, allowing an owner lookup after another loader verifies
    the key.  [[#1313], [#1315]]

### @fedify/cli

 -  Fixed `fedify nodeinfo` fetching remote page and favicon URLs that lead to
    private network addresses.  The command now skips the favicon when the
    page, icon, or a redirect points to a private address, while still showing
    the NodeInfo document.  Upgrade `@fedify/cli` to protect the machine
    running the command.  Reported by Zachariah Mithani.
    [[GHSA-cj5r-cw77-6gwp]]

### @fedify/postgres

 -  `PostgresKvStore` no longer scans the entire table for expired entries
    after every write.  Cleanup now deletes up to 1,000 rows per batch,
    including across partitioned or inherited tables, with a delay between
    attempts that shortens after a full batch.  Store
    instances sharing a table do not sweep it concurrently. With a pooled
    client, writes no longer wait for cleanup, and a cleanup failure no longer
    fails the write. Caller-owned transactions and reserved connections still
    await cleanup and propagate its errors to avoid hiding a rollback.  Reads
    continue to exclude expired entries before physical deletion.
    [[#1308], [#1314]]
 -  Fixed `PostgresKvStore.set()` retaining an old creation time when
    replacing an existing key.  TTLs are now measured from the SQL statement
    clock on both insert and update, and expiration checks use that same clock
    inside caller-owned transactions. Replacing an expired value works before
    its row is physically deleted, and a replacement written with a zero TTL
    still reads as absent.  [[#1308], [#1314]]

### @fedify/testing

 -  Fixed `createFederation()` ignoring `allowPrivateAddress: true`.  Received
    activities and federation-created contexts now use document loaders that
    allow local servers, so calls such as `follow.getActor()` can resolve
    localhost actors in inbox listeners.  [[#1302], [#1306]]
 -  Fixed missing runtime dependencies in the npm package.  `@fedify/vocab`
    and `@js-temporal/polyfill` are now installed automatically so importing
    `@fedify/testing` works even when dependency hoisting is disabled on
    Node.js and Bun.  [[#1305], [#1307]]

### @fedify/vocab-runtime

 -  Fixed DNS rebinding bypassing the SSRF protection of
    `getDocumentLoader()` on Node.js and Bun.  Deno requires a separate
    deployment mitigation, described in the `@fedify/fedify` section above,
    and remains vulnerable without it.  The document loader resolved
    a hostname once to check that it was public, and then let `fetch()`
    resolve it again to connect.  On Node.js and Bun, connections are now
    made only to the addresses that passed the check.  The behavior of
    `allowPrivateAddress` is unchanged.  \[[GHSA-r48c-xx2h-fv4g]]
 -  Added [undici] `^7.30.1` as a dependency, which is used on Node.js to
    connect only to validated addresses.  \[[GHSA-r48c-xx2h-fv4g]]
 -  Documented that `validatePublicUrl()` only checks the addresses
    a hostname currently resolves to and does not pin the connection, so it
    alone does not prevent DNS rebinding.  \[[GHSA-r48c-xx2h-fv4g]]

### @fedify/webfinger

 -  Fixed DNS rebinding bypassing the SSRF protection of `lookupWebFinger()`
    on Node.js and Bun.  Deno requires a separate deployment mitigation,
    described in the `@fedify/fedify` section above, and remains vulnerable
    without it.  \[[GHSA-r48c-xx2h-fv4g]]


Version 2.0.34
--------------

Released on October 12, 2026.

### @fedify/fedify

 -  Fixed `getAuthenticatedDocumentLoader()` accepting URLs with a username
    or password.  Such URLs now throw `UrlError` before fetching on all
    runtimes, including redirect and alternate document targets, regardless
    of `allowPrivateAddress`.  [[#1294], [#1295]]
 -  Fixed key ownership checks accepting another actor's document when
    resolving an actor ID.  When an actor ID redirected to, or directly
    served, the document of a different actor, keys listed by that other
    actor were attributed to the requested one, so an attacker whose actor
    document was reached through a victim's actor ID could sign activities
    that passed authentication as the victim's.  This affected HTTP
    Signatures, Linked Data Signatures, and Object Integrity Proofs.  Fetched
    actor documents are now accepted only when their `id` is exactly the
    requested actor ID.  \[[GHSA-8863-8468-7hq7]]
 -  As a consequence of the above fix, an actor whose ID redirects to
    a document with a different `id`, even on the same origin and for the
    same account, can no longer have its keys confirmed through that
    redirect.  Servers that normalize actor URLs should use the canonical
    actor ID, which responds without redirecting, as the `owner` or
    `controller` of their keys and as the `actor` of their activities.
    [[GHSA-8863-8468-7hq7]]
 -  The built-in `KvStore`-backed key cache now uses a new generation, so
    keys cached under the weaker check are fetched and verified again after
    upgrading.  Applications with a custom `KeyCache` implementation should
    clear it once when upgrading.  \[[GHSA-8863-8468-7hq7]]

### @fedify/vocab-runtime

 -  Fixed `getDocumentLoader()` accepting URLs with a username or password.
    Such URLs now throw `UrlError` before fetching on all runtimes, including
    redirect and alternate document targets, regardless of
    `allowPrivateAddress`.  [[#1294], [#1295]]


Version 2.0.33
--------------

Released on October 11, 2026.

### @fedify/fedify

 -  Fixed `getAuthenticatedDocumentLoader()` skipping URL scheme validation
    when `allowPrivateAddress` was enabled.  Unsupported schemes such as
    `ftp:`, `file:`, and `data:` are now rejected with `UrlError` before
    fetching, including redirect and alternate document targets.
    HTTP(S) URLs with private addresses remain allowed.  [[#1292], [#1293]]
 -  Fixed inboxes accepting signed activities whose IDs had a different origin
    from their actors.  Such deliveries now receive `401 Unauthorized` before
    they can supply trusted embedded objects or reserve the genuine activity's
    idempotency entry.  Queued and manually routed activities apply the same
    origin check.  \[[GHSA-4qhx-hhwf-8685]]

### @fedify/cli

 -  Fixed `fedify webfinger` ignoring `-p`/`--allow-private-address` and the
    `webfinger.allowPrivateAddress` configuration setting, preventing lookups
    against local development servers even with an explicit opt-in.  Private
    addresses remain blocked by default.  [[#1274], [#1276]]

### @fedify/elysia

 -  Fixed federation endpoints returning `404 Not Found` instead of
    `406 Not Acceptable` when the application cannot handle a request with an
    unsupported `Accept` header.  Application responses, including explicit
    404s, are preserved.  The fallback includes `Vary: Accept`.
    [[#1277], [#1280]]

### @fedify/express

 -  Fixed federation endpoints returning `404 Not Found` instead of
    `406 Not Acceptable` when the application cannot handle a request with an
    unsupported `Accept` header.  Application responses, including explicit
    404s, are preserved.  The fallback includes `Vary: Accept`.
    [[#1277], [#1280]]

### @fedify/hono

 -  Fixed federation endpoints returning `404 Not Found` instead of
    `406 Not Acceptable` when the application cannot handle a request with an
    unsupported `Accept` header.  Application responses, including explicit
    404s, are preserved.  Matched application routes and downstream wildcard
    middleware retain their 404 responses, even when they delegate to Hono's
    default not-found handler.  The fallback includes `Vary: Accept`.
    [[#1277], [#1280]]

### @fedify/koa

 -  Fixed federation endpoints returning `404 Not Found` instead of
    `406 Not Acceptable` when the application cannot handle a request with an
    unsupported `Accept` header.  Application responses, including explicit
    404s, are preserved.  The fallback includes `Vary: Accept`.
    [[#1277], [#1280]]

### @fedify/nestjs

 -  Fixed federation endpoints returning `404 Not Found` instead of
    `406 Not Acceptable` when the application cannot handle a request with an
    unsupported `Accept` header.  Application responses, including explicit
    404s, are preserved.  The fallback includes `Vary: Accept`.
    [[#1277], [#1280]]

### @fedify/vocab-runtime

 -  Fixed `getDocumentLoader()` skipping URL scheme validation when
    `allowPrivateAddress` was enabled.  Unsupported schemes such as `ftp:`,
    `file:`, and `data:` are now rejected with `UrlError` before fetching,
    including redirect and alternate document targets.  HTTP(S) URLs with
    private addresses remain allowed.  [[#1292], [#1293]]


Version 2.0.32
--------------

Released on October 9, 2026.

### @fedify/fedify

 -  Fixed signature verification throwing an exception when a remote actor
    supplied a malformed JSON-LD context or its context could not be fetched.
    These requesters are now treated as unverifiable.  [[#1267], [#1270]]

### @fedify/cfworkers

 -  Fixed npm refusing to install `@fedify/cfworkers` alongside
    `@cloudflare/workers-types` 5.x, which recent versions of Wrangler
    require, unless `--legacy-peer-deps` or an override was used.  The peer
    dependency on `@cloudflare/workers-types` now accepts both 4.x and 5.x,
    so you can drop such workarounds.  [[#1255], [#1260]]

### @fedify/express

 -  Fixed asynchronous `contextDataFactory` and `federation.fetch()` failures
    being left as unhandled rejections in the Express integration.  Errors
    that occur before Fedify passes the request to the next middleware now
    reach Express error-handling middleware, so applications can send their
    usual error response.  [[#1244], [#1261]]

### @fedify/postgres

 -  Fixed `PostgresMessageQueue` remaining unusable after a transient
    initialization failure.  Later calls now retry initialization, so the same
    queue instance can recover when the database becomes available again.
    [[#1268], [#1271]]


Version 2.0.31
--------------

Released on October 5, 2026.

### @fedify/vocab

 -  Fixed language-tagged strings and `Link.hreflang` values with extended
    language subtags being dropped or rejected.  Tags such as `zh-YUE`, which
    Mastodon uses for Cantonese posts, are now accepted and parsed into their
    canonical form (`yue`).  Unmodified objects still re-emit the original
    tag through the cached JSON-LD document, but objects serialized afresh
    use the canonical tag.  [[#1229], [#1231]]
 -  Fixed shared property arrays in vocabulary objects so dereferencing a
    clone no longer changes its source's properties or serialization.
    Constructors and `clone()` also copy supplied plural-value arrays,
    allowing frozen arrays and preventing changes to the caller's arrays.
    Nested objects and URLs retain their identity.  [[#1207], [#1208]]

### @fedify/vocab-runtime

 -  Added the [FEP-22cd] context to the preloaded JSON-LD contexts.  The default
    document loader now resolves <https://w3id.org/fep/22cd> locally, so
    transient Codeberg Pages outages no longer prevent otherwise valid inbound
    documents with translation metadata from being parsed or verified.
    [[#1214], [#1227]]
 -  Added the [FEP-6757] context to the preloaded JSON-LD contexts.  The default
    document loader now resolves <https://w3id.org/fep/6757> locally, so
    transient Codeberg Pages outages no longer prevent otherwise valid inbound
    documents from being parsed or verified.  [[#1211], [#1216]]
 -  Fixed the `LanguageString` constructor throwing a `RangeError` for
    language tags with extended language subtags, such as `zh-YUE`.  It now
    stores their canonical form (`yue`) as its `locale`.  [[#1229], [#1231]]
 -  Fixed the preloaded Mastodon context treating `attributionDomains` values
    as IRIs instead of plain domain name strings.  Values now expand as string
    literals and remain arrays when compacted, matching Mastodon's context.
    [[#1233], [#1235]]

### @fedify/vocab-tools

 -  Fixed generated constructors and `clone()` methods to copy property
    arrays, preventing a clone's remote lookups from changing its source and
    preserving arrays supplied by callers.  [[#1207], [#1208]]
 -  Fixed generated vocabulary code rejecting language tags with extended
    language subtags, such as `zh-YUE`, in language-tagged strings and
    `fedify:langTag` values.  Code generated by this version requires
    a release of *@fedify/vocab-runtime* that includes this fix.
    [[#1229], [#1231]]


Version 2.0.30
--------------

Released on September 30, 2026.

### @fedify/fedify

 -  Fixed `Context.routeActivity()` passing the caller's unverified document to
    inbox queues and forwarding after verifying a fetched activity.  Queued
    listeners and forwarding now use the verified activity's document.
    [[GHSA-39gj-rchc-q5m3]]
 -  Fixed custom collections named with symbols so they can be served and
    parsed, including ordered collections and pages.  Applications using
    symbol names no longer need to replace them with strings.
    [[#1144], [#1173]]

### @fedify/cfworkers

 -  Fixed `WorkersKvStore` treating stored `null` values as missing keys when
    reading or listing.  Applications can now store and retrieve `null`
    without losing it.  [[#1175], [#1181]]

### @fedify/denokv

 -  Fixed `DenoKvStore` treating stored `null` values as missing keys when
    reading, listing, or comparing values.  Applications can now store and
    retrieve `null` without losing it.  [[#1175], [#1181]]


Version 2.0.29
--------------

Released on September 29, 2026.

### @fedify/fedify

 -  Fixed an unhandled error when a POST request has multiple RFC 9421
    signatures covering `Content-Digest` and an earlier signature fails.
    Verification now reads the body once, allowing later valid signatures
    to be accepted and invalid requests to receive `401 Unauthorized`.
    [[#1108], [#1128]]
 -  Fixed `getAuthenticatedDocumentLoader()` and `getNodeInfo()` logging
    hostnames that fail to resolve as if they had been blocked for pointing
    at a private address, which could send operators looking for an SSRF
    attempt when a remote instance was simply gone.  These failures are now
    logged as “DNS lookup failed for {url}”: at the debug level by
    `getAuthenticatedDocumentLoader()`, and at the error level by
    `getNodeInfo()`, as with its other network failures.  [[#1062], [#1065]]
 -  Fixed `getAuthenticatedDocumentLoader()` following unbounded chains of
    alternate document links, which could exhaust resources during remote key
    and document resolution.  Alternate links now share the 20-hop limit and
    loop detection with HTTP redirects, and preserve the caller's cancellation
    signal.  \[[GHSA-97w4-f4rq-mgqm] by Adel Zaitri\]
 -  Fixed malformed activity URLs causing an unhandled error on Cloudflare
    Workers instead of a `400 Bad Request` response.  [[#1115], [#1121]]
 -  Fixed outbound delivery raising `UrlError` instead of `FetchError` when
    resolving an inbox or redirect hostname fails or returns no usable IP
    addresses.  Applications can now distinguish these network failures from
    disallowed destinations; the original error is preserved in `cause`.
    [[#1055], [#1060] by Jiwon Kwon\]

### @fedify/cli

 -  The `fedify lookup` command now reports HTTP, DNS, and parsing failures
    instead of suggesting authorized fetch for every failure.  It only suggests
    `-a`/`--authorized-fetch` for unsigned object requests that return HTTP 401,
    403, or 404.  Failed lookups retain successful results from other URLs, and
    request timeouts report the `-T`/`--timeout` guidance.  [[#1063], [#1116]]

### @fedify/express

 -  Fixed `integrateFederation()` breaking the request bodies of routes that
    Fedify does not handle.  The middleware started reading the body of every
    non-`GET` request before Fedify decided whether the route was its own, so
    a body parser mounted after it could receive a truncated body or wait
    forever.  Small bodies usually got through, which is why the problem
    tended to show up only with large ones, such as long posts submitted to
    an application's own API.  The middleware now reads the body only when
    Fedify handles the request.  If you limited the middleware to federation
    paths to work around this, you can remove that workaround.
    [[#1059], [#1061], [#1068]]

### @fedify/fastify

 -  Fixed the plugin failing every request with a body on Node.js.  Building
    the `Request` for Fedify threw
    `RequestInit: duplex option is required when sending a body.`, so every
    `POST` or `PUT` got a 500 response, including activities delivered to the
    inbox.  [[#1059], [#1061]]
 -  Fixed the plugin breaking the request bodies of routes that Fedify does
    not handle.  The plugin started reading the body of every non-`GET`
    request in its `onRequest` hook, before Fedify decided whether the route
    was its own.  On Deno, which does not require the `duplex` option,
    Fastify's own parsing of a large body could then hang.  The plugin now
    reads the body only when Fedify handles the request.
    [[#1059], [#1061], [#1068]]

### @fedify/koa

 -  Fixed `createMiddleware()` breaking the request bodies of routes that
    Fedify does not handle.  The middleware started reading the body of every
    non-`GET` request before Fedify decided whether the route was its own, so
    a body parser mounted after it could receive a truncated body or wait
    forever.  Small bodies usually got through, which is why the problem
    tended to show up only with large ones, such as long posts submitted to
    an application's own API.  The middleware now reads the body only when
    Fedify handles the request.  If you limited the middleware to federation
    paths to work around this, you can remove that workaround.
    [[#1059], [#1061], [#1068]]

### @fedify/postgres

 -  Fixed `PostgresKvStore` rejecting `null` values with a PostgreSQL constraint
    error.  Callers can now store JSON `null`.  [[#1042], [#1056]]
 -  Fixed `PostgresMessageQueue.listen()` returning before `UNLISTEN` finished
    after aborting.  Awaiting the listener now waits for subscription cleanup
    before the SQL client can be closed.  Cleanup errors are logged instead of
    becoming unhandled rejections.  [[#1081], [#1089]]

### @fedify/testing

 -  Fixed mock actor, object, and collection dispatcher setters returning the
    federation instead of the setters object, which caused chained settings
    to fail with a `TypeError`.  Settings can now be chained as with a real
    federation.  [[#1098], [#1127]]

### @fedify/vocab

 -  Fixed parsing a `Note`, `Article`, `ChatMessage`, or `Question` throwing
    `TypeError: Invalid URL` when the sender's JSON-LD context declared
    `_misskey_quote`, `quoteUri`, or `quoteUrl` with `"@type": "@id"`, as
    Misskey-compatible servers do.  Such terms expand to a node carrying `@id`
    rather than `@value`, and only `@value` was read.  A quote URL that cannot
    be parsed at all, such as an inlined quote object without an `id`, is now
    ignored instead of failing the whole object, and ATProto `at://` quote
    URLs are accepted.  [[#1015], [#1043] by Jang Hanarae\]
 -  Fixed `suppressError: true` being ignored when vocabulary accessors parsed
    embedded JSON-LD values.  Malformed values are now skipped by iterators or
    returned as `null` by singular accessors; calls without suppression continue
    to throw.  [[#937], [#1136]]

### @fedify/vocab-runtime

 -  Added `UrlError.reason` to distinguish DNS resolution failures (`"dns"`)
    from disallowed URLs (`"disallowed"`) without inspecting error messages
    or `cause`.  Existing constructor calls default to `"disallowed"`.
    [[#1055], [#1060] by Jiwon Kwon\]
 -  Added the [FEP-7aa9] context to the preloaded JSON-LD contexts.  The default
    document loader now resolves <https://w3id.org/fep/7aa9> locally, so
    transient Codeberg Pages outages no longer prevent otherwise valid inbound
    documents from being parsed or verified.  [[#1078], [#1079]]
 -  Fixed `getDocumentLoader()` following unbounded chains of alternate document
    links, which could exhaust resources during remote key and document
    resolution.  Alternate links now share the 20-hop limit and loop detection
    with HTTP redirects, and preserve the caller's cancellation signal.
    [[GHSA-97w4-f4rq-mgqm] by Adel Zaitri\]
 -  Fixed `getDocumentLoader()` logging hostnames that fail to resolve as
    “Disallowed private URL” errors, as if they had been blocked for pointing
    at a private address.  These failures are now logged as “DNS lookup
    failed for {url}” at the debug level, and the thrown `UrlError` is
    unchanged.  [[#1062]]

### @fedify/vocab-tools

 -  Fixed generated decoders for properties whose range is `fedify:url`
    reading only literal (`@value`) values, so an IRI-valued (`@id`) value
    made them throw `TypeError: Invalid URL`.  They now read both forms,
    accept ATProto `at://` URIs, and skip a value that cannot be parsed
    instead of throwing.  [[#1015], [#1043] by Jang Hanarae\]
 -  Fixed generated vocabulary accessors ignoring `suppressError: true` when
    parsing embedded JSON-LD values.  Generated iterators now skip malformed
    values, and singular accessors return `null`; calls without suppression
    continue to throw.  [[#937], [#1136]]

### @fedify/webfinger

 -  Fixed `lookupWebFinger()` logging hostnames that fail to resolve as
    “Invalid URL for WebFinger resource descriptor” errors.  These failures
    are now logged as “DNS lookup failed for {url}” at the debug level.
    `lookupWebFinger()` still returns `null` in this case.  [[#1062]]


Version 2.0.28
--------------

Released on September 21, 2026.

### @fedify/fedify

 -  Fixed the inbox accepting activities from any actor at all.  Fedify
    verified the signature on an incoming delivery, but took the signing key's
    own word for whom it belonged to: the `owner` of a `CryptographicKey` and
    the `controller` of a `Multikey` were believed as served, even though the
    key document and the claim inside it come from the same host.  Anyone with
    an ordinary HTTP server could therefore have an activity accepted as
    coming from any actor in the world, whether or not that actor existed.
    All three inbound authentication paths were affected—HTTP Signatures,
    Linked Data Signatures, and Object Integrity Proofs—and the latter two
    require no HTTP signature on the request at all.  A key's claimed owner is
    now resolved and has to link back to the key before the key is usable, and
    a key that names no owner of its own is attributed to the actor whose
    document carried it.  \[[GHSA-q9f8-5hc7-898f]]
 -  Fixed `getKeyOwner()`, and therefore `Context.getSignedKeyOwner()`,
    accepting a key document dressed up as another origin's actor document.
    A host that served a key could describe itself as any actor and list the
    key as that actor's own, which let an attacker pass an authorized fetch
    under a borrowed identity and read whatever access control had reserved
    for it.  Only the origin that serves an actor id can now speak for it.
    [[GHSA-q9f8-5hc7-898f]]
 -  Public keys cached before this release are no longer read back, since the
    owner recorded in them was never verified.  Applications using the
    built-in key cache need no action; those passing a custom `KeyCache`
    implementation to `verifyRequest()`, `verifyJsonLd()`, or `verifyObject()`
    should discard its contents once on upgrade.  \[[GHSA-q9f8-5hc7-898f]]
 -  Fixed an SSRF vulnerability in outbound activity delivery that allowed inbox
    URLs and redirects to target private network addresses.  Delivery now checks
    each destination unless `allowPrivateAddress` is explicitly enabled for
    local testing.  \[[GHSA-f59r-8gcj-68f2]]
 -  Fixed unbounded reads of authenticated documents, NodeInfo responses, and
    inbox bodies that could exhaust memory.  JSON bodies are now limited to 16
    MiB.  Oversized inbox requests receive `413 Content Too Large`.
    [[GHSA-mc44-6cfg-2v6w]]

### @fedify/redis

 -  Fixed `RedisKvStore.set()` failing when the `ttl` option was not a whole
    number of seconds.  The duration was handed to Redis `SETEX` unchanged, and
    `SETEX` takes only whole seconds, so the write was rejected with
    `ERR value is not an integer or out of range` instead of being stored with
    a rounded expiry.  The TTL is now rounded up to the next whole second.  A
    zero or negative duration, which `SETEX` also rejects, now stores the value
    for one second, the shortest expiry that command can express.  The
    one-second granularity is `SETEX`'s rather than Redis's; `SET` with `PX`
    supports millisecond expiries.  [[#1028], [#1034] by Heewon Chae\]

### @fedify/vocab-runtime

 -  Fixed unbounded reads of remote JSON-LD and HTML documents that could
    exhaust memory.  JSON responses are now limited to 16 MiB after
    decompression; HTML discovery is limited to 1 MiB.  \[[GHSA-mc44-6cfg-2v6w]]

### @fedify/webfinger

 -  Fixed unbounded reads of WebFinger descriptors that could exhaust memory.
    Responses are now limited to 16 MiB after decompression; oversized
    responses return `null`.  \[[GHSA-mc44-6cfg-2v6w]]


Version 2.0.27
--------------

Released on September 15, 2026.

### @fedify/postgres

 -  Fixed `PostgresKvStore` storing values as JSONB strings rather than JSONB
    objects when it was constructed with the `initialized: true` option.  The
    option skipped the driver's JSON serialization probe along with the table's
    schema DDL, so every value was serialized twice and every later read of the
    row returned a string, including reads from a store that never passed the
    option.  The option now skips only the DDL.
    [[#1031], [#1033] by Heewon Chae\]
 -  Fixed `PostgresMessageQueue` storing messages as JSONB strings rather than
    JSONB objects when it was constructed with the `initialized: true` option.
    The option skipped the driver's JSON serialization probe along with the
    table's schema DDL, so every message was serialized twice and a listener
    received a string with no recognizable task type, silently dropping the
    queued work.  The option now skips only the DDL.
    [[#1014], [#1032] by Heewon Chae\]


Version 2.0.26
--------------

Released on August 23, 2026.

### @fedify/cli

 -  Added a permanent removal warning to the `fedify init` command for Linux
    and other Unix-like system users before deleting existing content in the
    project directory. [[#989], [#997] by Jungmin Yoon\]

### @fedify/init

 -  Added permanent removal warning for Linux or other UNIX-like system users
    before delete the existing content in the project directory.
    [[#989], [#997] by Jungmin Yoon\]

### @fedify/lint

 -  Fixed `@fedify/lint` actor property requirement rules reporting false
    positives when an actor dispatcher returns `null` for an actor that was not
    found.  Non-null actor returns are still checked for the configured
    properties.  [[#974]]

### @fedify/vocab-runtime

 -  Added the [Controlled Identifiers v1.0] context to the preloaded JSON-LD
    contexts.  The default document loader now resolves
    <https://www.w3.org/ns/cid/v1> locally, so transient W3C outages no longer
    prevent otherwise valid inbound documents from being parsed or verified.
    [[#932]]


Version 2.0.25
--------------

Released on August 22, 2026.

### @fedify/fedify

 -  Fixed a server-side request forgery (SSRF) vulnerability in authenticated
    document loaders, where an otherwise public document URL could redirect a
    signed request to a loopback, link-local, or private address.  Redirect
    targets are now validated before they are fetched, while the explicit
    `allowPrivateAddress` option continues to permit private addresses.
    [[CVE-2026-77632] by Jace\]
 -  Standalone key documents whose `id` differs from the requested key URL are
    now rejected instead of being cached under the wrong URL.
    [[#963], [#980] by Junseok Oh\]

### @fedify/elysia

 -  Fixed duplicate response headers on Elysia 1.4.18 and earlier, which
    append both `set.headers` and the returned `Response`'s own headers
    without deduplication.  The `fedify()` plugin no longer sets the headers
    in both places.  [[#970], [#972] by Kyujin Lim\]

### @fedify/vocab-runtime

 -  Added the [FEP-ef61] context to preloaded JSON-LD contexts.  The
    <https://w3id.org/fep/ef61> URL redirects to a Codeberg Pages host which
    suffers recurring outages; during one, JSON-LD expansion of any document
    referencing this URL fails before application handlers can run.
    [[#982], [#928]]
 -  Changed `miscellany` context to match public version 1.0.1,
    which fixes a bug with re-compacting Mastodon and similar content using
    `boolean` flags (`manuallyApprovesFollowers`, `sensitive`).
    [[#1002], [#1003] by Evan Prodromou\]


Version 2.0.24
--------------

Released on July 29, 2026.

### @fedify/vocab-runtime

 -  Added <https://purl.archive.org/miscellany> (the
    [SWICG ActivityPub Miscellaneous Terms] context, referenced by every Bridgy
    Fed activity) to preloaded JSON-LD contexts.  The context is served through
    purl.archive.org, which suffers recurring outages; during one, JSON-LD
    expansion of any activity referencing this URL fails before application
    handlers can run. [[#965] by Michael Barrett]


Version 2.0.23
--------------

Released on July 19, 2026.

### @fedify/vocab-runtime

 -  Fixed document loaders rejecting public URLs backed by CNAMEs on
    Cloudflare Workers.  `validatePublicUrl()` now ignores non-IP aliases
    returned alongside DNS lookup results while continuing to validate every
    resolved IP address, and rejects lookups that return no IP addresses.
    [[#956], [#957] by SJang1]

### @fedify/cfworkers

 -  Fixed `WorkersMessageQueue.enqueueMany()` failing when the given messages
    exceeded Cloudflare Queues' batch limits of 100 messages or 256 KB per
    batch, which could happen when delivering activities to a large audience.
    The method now estimates the serialized size of each message and splits
    the messages into multiple `sendBatch()` calls that stay within the
    limits.  [[#958], [#960] by SJang1]


Version 2.0.22
--------------

Released on July 15, 2026.

### @fedify/fedify

 -  Fixed a server-side request forgery (SSRF) vulnerability in the
    `getNodeInfo()` function and the `Context.lookupNodeInfo()` method, where
    the NodeInfo document URL advertised in a remote server's
    `/.well-known/nodeinfo` response was fetched without checking that it
    points to a public address.  A malicious server could direct the link to
    a loopback, link-local, or private address—or to a `data:` URL—causing
    Fedify to fetch internal resources and return their contents to the
    caller.  Both requests, including any redirect hops, are now validated
    against private and non-public addresses, consistent with the protections
    already applied to WebFinger lookups and the built-in document loader.
    [[CVE-2026-62857]]

 -  Fixed custom collection dispatchers registered through
    `FederationBuilder.setCollectionDispatcher()` and
    `setOrderedCollectionDispatcher()` returning `404 Not Found` after
    `build()`.  `build()` now copies the collection callbacks and item types
    onto the built federation, so the registered routes dispatch their
    collections instead of being treated as unknown routes.
    [[#849], [#851] by ChanHaeng Lee]

 -  Fixed split-origin WebFinger responses for `acct:` aliases on the web
    origin host.  When a local actor is queried through the server-origin
    `acct:` alias, Fedify now returns the canonical handle-host `acct:` URI as
    the JRD `subject` and keeps the queried `acct:` URI in `aliases`.
    [[#920], [#921]]

### @fedify/vocab

 -  Fixed Activity Vocabulary parsing so malformed language tags in remote
    JSON-LD language maps no longer abort parsing with a `RangeError`.  Fedify
    now ignores only the malformed language-tagged value and continues parsing
    the rest of the object.  [[#847], [#848]]

### @fedify/cli

 -  Fixed `fedify nodeinfo` choosing SVG favicons whose filenames use
    uppercase `.SVG` extensions or include query strings or fragments.  The
    command now ignores those SVG favicon links and falls back to
    `/favicon.ico` before rendering terminal art.
    [[#891], [#918] by Junghoon Ban]


Version 2.0.21
--------------

Released on June 27, 2026.

### @fedify/fedify

 -  Fixed outbound activity delivery aborting when Linked Data Signatures
    creation fails during JSON-LD canonicalization.  Fedify now logs the
    signing failure and continues delivery without the Linked Data Signature
    for JSON-LD processing failures, while still surfacing key, configuration,
    and programming errors from signing.  [[#824], [#842] by Lee ByeongJun]

 -  Fixed inbox verification crashing when a remote actor document contains a
    malformed `publicKey` entry.  Fedify now treats the malformed key as a
    failed key lookup so HTTP Signatures verification fails normally instead of
    returning a server error.  [[#825], [#844] by Lee ByeongJun]


Version 2.0.20
--------------

Released on June 5, 2026.

### @fedify/cli

 -  Fixed `fedify` command failing under Deno 2.8+/TypeScript 6.0 where
    `setTimeout()` returns `Timeout` instead of `number`.  Used
    `ReturnType<typeof setTimeout>` for the `signalTimers` WeakMap so it
    is compatible across all TypeScript/Deno versions.  [[#789] by Rui Chen]


Version 2.0.19
--------------

Released on June 4, 2026.

### @fedify/vocab-runtime

 -  Fixed `validatePublicUrl()` allowing special-use IPv4 ranges, such as
    shared address space, benchmarking, multicast, reserved, and documentation
    ranges, which could bypass private network protections in remote document
    loading.  [[CVE-2026-50131]]

 -  Fixed `validatePublicUrl()` allowing IPv6 translation and tunneling
    prefixes, including NAT64, Teredo, and 6to4 addresses, which could bypass
    private network protections in remote document loading.  [[CVE-2026-50131]]


Version 2.0.18
--------------

Released on May 21, 2026.

### @fedify/fedify

 -  Fixed a security vulnerability in Linked Data Signature verification that
    could allow certain signed activities to be interpreted differently than
    intended.  [[CVE-2026-42462]]


Version 2.0.17
--------------

Released on May 15, 2026.

### @fedify/fedify

 -  Fixed `doubleKnock()` so transient transport failures such as DNS hiccups
    no longer leak raw `TypeError`s.  Idempotent authenticated document
    fetches are retried once, and remaining transport failures are reported as
    `FetchError` with the original error as the cause.  [[#762], [#763]]

 -  Fixed a `TypeError` thrown when Activity Vocabulary constructors received
    a `Temporal.Instant` or `Temporal.Duration` produced by an implementation
    other than the bundled `@js-temporal/polyfill` (for example, the native
    `Temporal` shipped with Node.js 26+).  Internal `instanceof` checks have
    been replaced with `Symbol.toStringTag`-based guards so any spec-conformant
    Temporal value is accepted.  Generated _\*.d.ts_ declarations no longer
    import from `@js-temporal/polyfill`; they reference the ambient `Temporal`
    namespace through the `esnext.temporal` lib instead, which removes the
    nominal mismatch with native Temporal types.  TypeScript 6.0 or later is
    required to consume the type declarations.  [[#767], [#768]]

### @fedify/vocab-runtime

 -  Added `isTemporalInstant()` and `isTemporalDuration()` type guards that
    accept both polyfill and native `Temporal` values via `Symbol.toStringTag`.
    [[#767], [#768]]

 -  Added the `@fedify/vocab-runtime/temporal` subpath export so consumers
    can import the new `Temporal` type guards without pulling in the rest of
    the runtime.  [[#767], [#768]]

### @fedify/postgres

 -  Generated _\*.d.ts_ declarations no longer import from
    `@js-temporal/polyfill`; they reference the ambient `Temporal` namespace
    through the `esnext.temporal` lib instead, so `pollInterval` and
    `handlerTimeout` accept native `Temporal.Duration` values from Node.js
    26+ without a nominal type mismatch.  TypeScript 6.0 or later is
    required to consume the type declarations.  [[#767], [#768]]

### @fedify/redis

 -  Generated _\*.d.ts_ declarations no longer import from
    `@js-temporal/polyfill`; they reference the ambient `Temporal` namespace
    through the `esnext.temporal` lib instead, so `pollInterval` accepts
    native `Temporal.Duration` values from Node.js 26+ without a nominal type
    mismatch.  TypeScript 6.0 or later is required to consume the type
    declarations.  [[#767], [#768]]

### @fedify/sqlite

 -  Generated _\*.d.ts_ declarations no longer import from
    `@js-temporal/polyfill`; they reference the ambient `Temporal` namespace
    through the `esnext.temporal` lib instead, so `pollInterval` accepts
    native `Temporal.Duration` values from Node.js 26+ without a nominal type
    mismatch.  TypeScript 6.0 or later is required to consume the type
    declarations.  [[#767], [#768]]


Version 2.0.16
--------------

Released on May 10, 2026.

### @fedify/vocab-runtime

 -  Fixed `validatePublicUrl()` allowing private IPv4 addresses encoded as
    IPv4-mapped IPv6 URL literals, such as `http://[::ffff:7f00:1]/`, which
    could bypass private network protections in remote document loading.


Version 2.0.15
--------------

Released on April 27, 2026.

### @fedify/init

 -  Fixed the Nitro and Next.js project templates so their generated
    *logging.ts* files are loaded during server startup.  Nitro projects now
    get a server plugin that imports the LogTape configuration, and Next.js
    projects get an *instrumentation.ts* `register()` hook that imports it in
    the Node.js runtime before Fedify handles requests.  [[#725], [#727]]


Version 2.0.14
--------------

Released on April 23, 2026.

### @fedify/vocab-runtime

 -  Added <https://join-lemmy.org/context.json> to preloaded JSON-LD contexts.
    Lemmy serves this context as `application/json` without a JSON-LD context
    `Link` header, which caused the default document loader to reject
    Lemmy-originated activities before application handlers could run.  [[#714]]


Version 2.0.13
--------------

Released on April 22, 2026.

### @fedify/next

 -  Widened `@fedify/next`'s supported Next.js peer dependency range to
    `>=15.4.6 <17`, so installing it into a fresh `create-next-app` 16.x
    project no longer fails with an `ERESOLVE` peer dependency conflict.
    This restores the default `fedify init -w next` flow against the current
    Next.js stable release and updates the integration example to track
    Next.js 16.  [[#713]]


Version 2.0.12
--------------

Released on April 8, 2026.

### @fedify/fedify

 -  Fixed `Context.getActorKeyPairs()` assigning the same key ID to both
    the `CryptographicKey` (used for HTTP Signatures and Linked Data
    Signatures) and the `Multikey` (used for Object Integrity Proofs) within
    an `ActorKeyPair`.  The `Multikey` now receives a distinct ID
    (`#multikey-1`, `#multikey-2`, …) so that the actor document no longer
    contains two objects sharing the same `id`, which was invalid JSON-LD.
    Object Integrity Proof signatures now reference the correct `Multikey` ID
    instead of the `CryptographicKey` ID.  [[#663]]

 -  Object Integrity Proofs signing now takes place before activity fanout,
    so all recipients receive the same pre-signed activity.  Previously, OIP
    signing was deferred until after fanout, meaning each fanout worker would
    re-sign independently with potentially different timestamps and the fanout
    message itself contained an unsigned activity.

### @fedify/cfworkers

 -  Fixed a remaining TypeScript type mismatch for Cloudflare Workers users who
    pass `wrangler types` or `@cloudflare/vite-plugin` generated KV bindings to
    `WorkersKvStore`.  The package now accepts a minimal structural KV binding
    interface for `WorkersKvStore` and `WorkersMessageQueue`'s `orderingKv`
    option instead of requiring the nominal `KVNamespace` type imported from
    `@cloudflare/workers-types`, so generated local declarations compile
    without casts or `@ts-expect-error`.  [[#665]]


Version 2.0.11
--------------

Released on April 7, 2026.

### @fedify/fedify

 -  Fixed `sendActivity()` not awaiting `fanoutQueue.enqueue()` in the fanout
    path, which could cause fanout messages to be silently dropped on runtimes
    like Cloudflare Workers that may terminate an isolate as soon as the
    response is sent.  [[#661]]

### @fedify/cfworkers

 -  Fixed a TypeScript type mismatch that occurred when passing
    `wrangler types`-generated binding types (e.g. `KVNamespace`, `Queue`)
    to `WorkersKvStore` and `WorkersMessageQueue` constructors.  The package
    previously imported these types from
    `@cloudflare/workers-types/experimental`, which includes extra members
    (such as `KVNamespace.deleteBulk()`) absent from types generated by
    `wrangler types`, causing TypeScript assignment errors at the call site.
    The import now uses the stable `@cloudflare/workers-types` entrypoint,
    whose definitions match what `wrangler types` generates.  [[#662]]


Version 2.0.10
--------------

Released on March 31, 2026.

### @fedify/lint

 -  Fixed the published ESM output paths for `@fedify/lint` so the package
    exports and type declarations point to the actual files generated by
    `tsdown`.  This restores imports such as
    `import fedifyLint from "@fedify/lint"` in documentation examples and other
    TypeScript consumers.

### @fedify/init

 -  Restored the npm entrypoint contract for `@fedify/init` after the `tsdown`
    upgrade started publishing `dist/*.mjs` files while the package metadata
    still exported `dist/*.js` and `dist/*.d.ts`.  Node.js consumers such as
    `@fedify/cli` can start again, including `npx -y @fedify/cli --help`.
    [[#655]]

### @fedify/create

 -  Restored the npm CLI entrypoint for `@fedify/create` so the published
    `bin` and `exports` paths once again point to generated `dist/mod.js`
    output instead of missing `dist/mod.js` files.  This prevents the same
    packaging regression from breaking `npm init @fedify`.  [[#655]]


Version 2.0.9
-------------

Released on March 29, 2026.

### @fedify/fedify

 -  Fixed CommonJS builds of `@fedify/fedify/vocab` missing the `Object`
    export from the entry point.  Older `tsdown` output generated an invalid
    CommonJS re-export, causing `require("@fedify/fedify/vocab").Object` to be
    `undefined`.  Updated the bundler toolchain and added a regression test for
    the built CommonJs entry point.  [[#651]]


Version 2.0.8
-------------

Released on March 27, 2026.

### @fedify/fedify

 -  Limited the number of HTTP redirects followed by the remote document
    loaders and signed HTTP fetches to mitigate resource exhaustion during
    remote key and document resolution.  [[CVE-2026-34148] by Abhinav Jaswal]

 -  Stopped the remote document loaders and signed HTTP fetches from
    revisiting the same URL within a redirect chain, preventing
    self-referential redirect loops.  [[CVE-2026-34148] by Abhinav Jaswal]

 -  Persisted negative public key cache entries for failed remote key
    fetches, reducing repeated retries against the same unavailable key
    across requests.  [[CVE-2026-34148] by Abhinav Jaswal]


Version 2.0.7
-------------

Released on March 22, 2026.

### @fedify/fedify

 -  Switched Fedify's source-based JSON-LD loading to the new
    `@fedify/vocab-runtime/jsonld` subpath so generated vocabulary code and
    Linked Data signature support no longer have to evaluate `jsonld` through
    a CommonJS-sensitive package root in Fresh 2, Deno, and other ESM-first
    runtimes.  Fresh 2 development mode has been verified on Deno 2.7.7
    after an upstream Deno 2.7.6 dev server regression was fixed.
    [[#621], [#639]]

[#621]: https://github.com/fedify-dev/fedify/issues/621
[#639]: https://github.com/fedify-dev/fedify/pull/639

### @fedify/vocab-runtime

 -  Fixed multibase public key handling to stop relying on the deprecated
    CommonJS-only `multicodec` package.  This removes the Vite SSR crash that
    prevented Fresh 2 applications from importing `@fedify/fedify` with
    `TypeError: varint.encode is not a function`.  Fresh 2 no longer needs a
    Vite externalization workaround for Fedify.  [[#621], [#639]]

 -  Added the new `@fedify/vocab-runtime/jsonld` subpath export so generated
    vocabulary code and other Fedify runtime code can share a JSR-safe wrapper
    around `jsonld`'s ESM entrypoint instead of depending on fragile relative
    shims or the package-root import path.  [[#621], [#639]]

### @fedify/init

 -  Revived removed `fedify init` options.  [[#632], [#638] by ChanHaeng Lee]
     -  `bare-bones` option for web framework.
     -  `in-memory` option for key-value store.
     -  `in-process` option for message queue.

[#632]: https://github.com/fedify-dev/fedify/issues/632
[#638]: https://github.com/fedify-dev/fedify/pull/638


Version 2.0.6
-------------

Released on March 19, 2026.

### @fedify/init

 -  Fixed `fedify init` crashing when `@fedify/cli` or `@fedify/init` is
    executed through the JSR/Deno distribution.  `import.meta.dirname` is
    `undefined` for remote JSR modules, so the template loading and
    repository-relative path logic has been made safe for published JSR
    execution.  [[#624], [#633]]

[#624]: https://github.com/fedify-dev/fedify/issues/624
[#633]: https://github.com/fedify-dev/fedify/pull/633

### @fedify/vocab-runtime

 -  Added <http://joinmastodon.org/ns> to preloaded JSON-LD contexts.
    This URL has never served a real JSON-LD context document (Mastodon
    has always inlined the term definitions), but some ActivityPub
    implementations put it as a bare URL in their `@context`, causing
    JSON-LD processors to fail with a 404.  [[#630], [#631]]

[#630]: https://github.com/fedify-dev/fedify/issues/630
[#631]: https://github.com/fedify-dev/fedify/pull/631


Version 2.0.5
-------------

Released on March 11, 2026.

### @fedify/fedify

 -  Added <https://w3id.org/security/data-integrity/v2> to preloaded JSON-LD
    contexts.


Version 2.0.4
-------------

Released on March 11, 2026.

### @fedify/fastify

 -  Fixed the default `onNotAcceptable` handler in `@fedify/fastify` to
    create a fresh `Response` for each request instead of reusing a shared
    singleton instance.  [[#612] by Lee Dogeon]

[#612]: https://github.com/fedify-dev/fedify/pull/612


Version 2.0.3
-------------

Released on March 3, 2026.

### @fedify/postgres

 -  Fixed `PostgresMessageQueue.listen()` crashing the process when a
    malformed `NOTIFY` payload is received.  `Temporal.Duration.from()`
    was called without error handling, so an invalid duration string
    caused an unhandled `RangeError` that propagated through the postgres
    driver.  The `NOTIFY` callback is now wrapped in a `try`–`catch` that
    logs the error and falls back to an immediate poll.  [[#594]]

 -  Fixed `PostgresMessageQueue.listen()` permanently stalling all message
    processing when a message handler hangs indefinitely (e.g., due to an
    unresponsive remote server).  The `serializedPoll` mechanism chains
    every `poll()` invocation onto a single promise, so a single hung
    handler blocked the entire queue permanently.  Handler invocations
    are now wrapped with a configurable timeout (default: 60 seconds)
    via the new `handlerTimeout` option in `PostgresMessageQueueOptions`.
    When a handler exceeds the timeout, it is treated as an error and the
    poll loop moves on, preventing permanent stalls.  [[#595]]

[#594]: https://github.com/fedify-dev/fedify/issues/594
[#595]: https://github.com/fedify-dev/fedify/issues/595


Version 2.0.2
-------------

Released on February 27, 2026.

### @fedify/fedify

 -  Removed the deprecated third and fourth parameters (`signedKey` and
    `signedKeyOwner`) from `AuthorizePredicate` and
    `ObjectAuthorizePredicate`.  These parameters were deprecated since
    Fedify 1.5.0 in favor of `RequestContext.getSignedKey()` and
    `RequestContext.getSignedKeyOwner()` methods, but were mistakenly
    left in the Fedify 2.0.0 release.  The internal handler code that
    eagerly called `getSignedKey()` and `getSignedKeyOwner()` before
    invoking the predicate has also been removed; predicates should now
    call those methods themselves when needed.  [[#473], [#590]]

[#590]: https://github.com/fedify-dev/fedify/pull/590


Version 2.0.1
-------------

Released on February 24, 2026.

### @fedify/cli

 -  Fixed `fedify` command hanging indefinitely when invoked as an executable
    (e.g., via `npx @fedify/cli` or `npm exec -- fedify`) on Linux.  The
    shebang line `#!/usr/bin/env node --disable-warning=ExperimentalWarning`
    was passing `node --disable-warning=ExperimentalWarning` as a single
    argument to `env`, which caused an infinite exec loop on Linux because the
    kernel passes all shebang arguments as one string.  Fixed by using
    `env -S` to properly split arguments:
    `#!/usr/bin/env -S node --disable-warning=ExperimentalWarning`.

### @fedify/postgres

 -  Fixed `PostgresMessageQueue.listen()` permanently stopping message
    processing when `poll()` throws (e.g., transient PostgreSQL errors or
    handler failures).  `listen()` now catches polling errors for subscribe,
    notify, and interval-triggered polls, logs them, and retries on subsequent
    triggers instead of terminating the listener.  [[#581]]

 -  `PostgresMessageQueue.initialize()` now creates an index on the `created`
    column (`idx_{table}_created`) to improve dequeue query performance under
    backlog growth.  [[#581]]

[#581]: https://github.com/fedify-dev/fedify/issues/581


Version 2.0.0
-------------

Released on February 22, 2026.

### @fedify/fedify

 -  Remove `contextLoader` option (which was deprecated) from
    `FederationOptions` interface in favor of `contextLoaderFactory` option
    for better flexibility.  [[#376], [#445] by Hasang Cho]

 -  Migrated from *@phensley/language-tag* package and its `LanguageTag` class
    to the standardized `Intl.Locale` class for representing language tags.
    [[#280], [#392] by Jang Hanarae]

     -  The `LanguageString.language` property is now `LanguageString.locale`
        and is of type `Intl.Locale` instead of `LanguageTag`.
     -  The `LanguageString` constructor now accepts either an `Intl.Locale`
        object or a string for the language parameter.
     -  The `Link.language` property is now of type `Intl.Locale` instead
        of `LanguageTag`.
     -  Removed the `@phensley/language-tag` dependency.

 -  Remove `documentLoader` option (which was deprecated) from
    `FederationOptions` interface in favor of `documentLoaderFactory` option
    for better flexibility.  [[#376], [#393] by Hasang Cho]

 -  Remove `CreateFederationOptions<TContextData>` interface (which was
    deprecated since 1.6.0).  Use `FederationOptions<TContextData>` instead.
    [[#376]]

 -  Remove `fetchDocumentLoader()` function (which was deprecated since 0.14.0).
    Use `getDocumentLoader()` from `@fedify/vocab-runtime` instead.  [[#376]]

 -  Remove `{ handle: string }` parameter form from `sendActivity()`,
    `forwardActivity()`, `getDocumentLoader()`, and `ParseUriResult`.
    Use `{ identifier: string }` or `{ username: string }` instead.  [[#376]]

 -  Changed NodeInfo `software.version` field type from `SemVer` to `string`
    to properly handle non-SemVer version strings in accordance with the
    NodeInfo specification.  [[#366], [#433] by Hyeonseo Kim]

     -  The `parseNodeInfo()` function now returns version as `string` instead
        of `SemVer` object.
     -  The `Software.version` field is now of `string` (was of `SemVer`).
     -  Removed `parseSemVer()` and `formatSemVer()` functions.
     -  Updated related CLI tools and documentation.

 -  Federation dispatchers are now only triggered when the request accepts
    ActivityPub-compatible content types.  This improves compatibility with
    applications that serve both HTML and ActivityPub content from the same
    URLs.  [[#434] by Emelia Smith]

     -  Actor, object, and collection dispatchers will no longer be called for
        requests with `Accept: text/html` or other non-ActivityPub content
        types.
     -  The `notAcceptable` callback is now triggered at the middleware level
        before dispatchers are invoked.
     -  If your application relies on dispatchers being called regardless of
        `Accept` header, you may need to adjust your routing logic.

 -  Changed the default activity idempotency strategy from `"per-origin"` to
    `"per-inbox"` to align with standard ActivityPub behavior.  [[#441]]

     -  Activities are now deduplicated per inbox by default, allowing the same
        activity ID to be processed once per inbox independently.
     -  The previous `"per-origin"` strategy (deduplicate per receiving server)
        can still be explicitly configured using
        `.withIdempotency("per-origin")`.
     -  This change ensures proper delivery of activities to multiple inboxes
        on the same server, fixing issues where activities were incorrectly
        deduplicated globally.

 -  Separated modules from `@fedify/fedify/runtime` to improve modularity and
    reduce coupling between vocabulary generation and core federation
    functionality.  [[#444], [#451] by ChanHaeng Lee]

     -  Modules related to ActivityPub vocabulary generation have been extracted
        into the new `@fedify/vocab-runtime` package.
     -  Other utility modules from `@fedify/fedify/runtime` have been
        reorganized into the `@fedify/fedify/utils` directory within the main
        package.
     -  Updated import paths throughout the codebase to reflect the new module
        organization.

 -  Deprecated the `@fedify/fedify/runtime` module in favor of the new
    `@fedify/vocab-runtime` package.  The `@fedify/fedify/runtime` module now
    re-exports all exports from `@fedify/vocab-runtime` for backward
    compatibility, but will be removed in a future version.  Please migrate
    to `@fedify/vocab-runtime` directly.  [[#560]]

 -  The `KvCacheParameters.rules` option's type became
    `[string | URL | URLPattern, Temporal.Duration | Temporal.DurationLike][]`
    (was `[string | URL | URLPattern, Temporal.Duration][]`).

 -  The `@fedify/fedify/x/*` modules are removed.  Also, there are no Fresh
    integration for now. [[#391] by Chanhaeng Lee]

     -  Removed `@fedify/fedify/x/cfworkers` in favor of `@fedify/cfworkers`.
     -  Removed `@fedify/fedify/x/denokv` in favor of `@fedify/denokv`.
     -  Removed `@fedify/fedify/x/hono` in favor of `@fedify/hono`.
     -  Removed `@fedify/fedify/x/sveltekit` in favor of `@fedify/sveltekit`.
     -  Removed `@fedify/fedify/x/fresh` (Fresh integration). [[#466]]

 -  Deprecated the `@fedify/fedify/vocab` module in favor of the new
    `@fedify/vocab` package.  The `@fedify/fedify/vocab` module now re-exports
    all exports from `@fedify/vocab` for backward compatibility, but will be
    removed in a future version.  Please migrate to `@fedify/vocab` directly.
    [[#437], [#517] by ChanHaeng Lee]

 -  The `KvStore.list()` method is now required instead of optional.
    This method was added as optional in version 1.10.0 to give existing
    implementations time to add support.  All official `KvStore` implementations
    already support this method.  [[#499], [#506]]

 -  Added `orderingKey` option to `MessageQueueEnqueueOptions` interface for
    ordered message delivery.  Messages with the same ordering key are
    guaranteed to be processed in the order they were enqueued, while messages
    with different ordering keys can be processed in parallel.  This helps
    prevent race conditions when processing related activities (e.g., ensuring
    a `Delete` activity is processed after a `Create` activity for the same
    object).  [[#536], [#538], [#540], [#544]]

     -  Added `MessageQueueEnqueueOptions.orderingKey` property.
     -  All properties in `MessageQueueEnqueueOptions` are now `readonly`.
     -  `InProcessMessageQueue` now supports the `orderingKey` option.
     -  Added `SendActivityOptions.orderingKey` option to ensure ordered
        delivery of activities for the same object.  When specified, activities
        with the same `orderingKey` are guaranteed to be delivered in order
        to each recipient server.

 -  Added `Federatable.setOutboxPermanentFailureHandler()` method to handle
    permanent delivery failures (such as `410 Gone` or `404 Not Found`) when
    sending activities to remote inboxes.  This allows applications to clean
    up unreachable followers and avoid future delivery attempts to permanently
    failed inboxes.  [[#548], [#559]]

 -  Added `permanentFailureStatusCodes` option to `FederationOptions` to
    configure which HTTP status codes are treated as permanent delivery
    failures.  By default, `404` and `410` are treated as permanent failures.
    [[#548], [#559]]

 -  Added `SendActivityError` class, a structured error that is thrown when
    an activity fails to send to a remote inbox.  It includes the HTTP status
    code, the inbox URL, and the response body, making it easier to
    programmatically handle delivery errors.  [[#548], [#559]]

 -  Added `traceId` and `spanId` to LogTape context in federation middleware
    so that log records emitted during request handling and queue processing
    include the OpenTelemetry trace and span IDs in their properties.  This
    enables the `@fedify/debugger` dashboard to display per-trace logs.
    [[#561], [#564]]

 -  Fixed unbounded memory consumption when activity delivery fails with large
    error responses.  The `SendActivityError.responseBody` property is now
    limited to 1 KiB to prevent memory pressure when remote servers return
    large HTML error pages (e.g., Cloudflare error pages of 50–100 KB each).
    This prevents potential OOM crashes in production environments with many
    unreachable inboxes.  [[#569]]

[#280]: https://github.com/fedify-dev/fedify/issues/280
[#366]: https://github.com/fedify-dev/fedify/issues/366
[#376]: https://github.com/fedify-dev/fedify/issues/376
[#391]: https://github.com/fedify-dev/fedify/pull/391
[#392]: https://github.com/fedify-dev/fedify/pull/392
[#393]: https://github.com/fedify-dev/fedify/pulls/393
[#433]: https://github.com/fedify-dev/fedify/pull/433
[#434]: https://github.com/fedify-dev/fedify/pull/434
[#437]: https://github.com/fedify-dev/fedify/issues/437
[#441]: https://github.com/fedify-dev/fedify/issues/441
[#444]: https://github.com/fedify-dev/fedify/issues/444
[#445]: https://github.com/fedify-dev/fedify/pull/445
[#451]: https://github.com/fedify-dev/fedify/pull/451
[#466]: https://github.com/fedify-dev/fedify/issues/466
[#499]: https://github.com/fedify-dev/fedify/issues/499
[#506]: https://github.com/fedify-dev/fedify/pull/506
[#517]: https://github.com/fedify-dev/fedify/pull/517
[#536]: https://github.com/fedify-dev/fedify/issues/536
[#538]: https://github.com/fedify-dev/fedify/issues/538
[#540]: https://github.com/fedify-dev/fedify/pull/540
[#544]: https://github.com/fedify-dev/fedify/pull/544
[#548]: https://github.com/fedify-dev/fedify/issues/548
[#559]: https://github.com/fedify-dev/fedify/pull/559
[#560]: https://github.com/fedify-dev/fedify/issues/560
[#561]: https://github.com/fedify-dev/fedify/issues/561
[#564]: https://github.com/fedify-dev/fedify/pull/564
[#569]: https://github.com/fedify-dev/fedify/issues/569

### @fedify/cli

 -  The Fedify CLI now runs natively on Node.js and Bun without requiring
    compiled binaries, providing a more natural JavaScript package experience
    for Node.js and Bun users.  [[#374], [#456], [#457]]

 -  Added `fedify generate-vocab` command to generate Activity Vocabulary
    classes from schema files.  This command uses the new *@fedify/vocab-tools*
    package internally and allows users to extend Activity Vocabulary with
    custom types.  [[#444], [#458] by ChanHaeng Lee]

 -  Updated `fedify init` command for better DX.
    [[#397], [#435] by Chanhaeng Lee]

     -  If the directory is not empty, prompts the user for confirmation
        before proceeding. If the user agrees, it moves the remaining directory
        to trash and continue the initialization from new created directory.
     -  Ask again if some options is not specified or invalid.

 -  The `fedify lookup` command now supports multiple URLs with the
    `-t`/`--traverse` option, allowing users to traverse multiple collections
    in a single command.  [[#408], [#449] by Jiwon Kwon]

 -  The `fedify init` command now supports [Elysia] as a web framework option,
    with runtime-specific templates for Deno, Bun, and Node.js environments.
    [[#460], [#496] by Hyeonseo Kim]

 -  Fixed a bug in the `fedify init` command where Deno import map generation
    incorrectly handled dependencies with registry prefixes (e.g., `npm:`),
    creating invalid specifiers in *deno.json*.
    [[#460], [#496] by Hyeonseo Kim]

 -  Added `fedify relay` command to run an ephemeral ActivityPub relay server.
    [[#510], [#518] by Jiwon Kwon]

     -  Supports both Mastodon and LitePub relay protocols via `--protocol`
        option.
     -  Provides optional persistent storage via `--persistent` option with
        SQLite database.
     -  Allows configuring subscription approval/rejection via `--accept-follow`
        and `--reject-follow` options.
     -  Tunnels the relay server to the public internet by default for external
        access, with `--no-tunnel` option to run locally only.

 -  Added `--tunnel-service` option to `fedify lookup`, `fedify inbox`, and
    `fedify relay` commands to select the tunneling service (localhost.run,
    serveo.net, or pinggy.io).  Also added `--tunnel-service` as an alias
    to the existing `-s`/`--service` option in `fedify tunnel` for consistency.
    [[#525], [#529], [#531] by Jiwon Kwon]

 -  Added configuration file support for CLI commands.  The CLI now loads
    settings from configuration files at multiple levels, with a well-defined
    precedence chain.  [[#555], [#566] by Jiwon Kwon]

     -  By default, configuration is loaded (in order of increasing precedence)
        from a system-wide configuration file (*/etc/xdg/fedify/config.toml*),
        a user-level configuration file (*~/.config/fedify/config.toml*),
        and *.fedify.toml* in the current directory; later files override
        earlier ones.
     -  Added `--config` option to specify a custom configuration file path;
        this file has the highest precedence over all other configuration
        sources.
     -  Added `--ignore-config` option to skip configuration file loading.
     -  All command options (`inbox`, `lookup`, `webfinger`, `nodeinfo`,
        `tunnel`, `relay`) can now be configured via any of the configuration
        files.

[Elysia]: https://elysiajs.com/
[#374]: https://github.com/fedify-dev/fedify/issues/374
[#397]: https://github.com/fedify-dev/fedify/issues/397
[#408]: https://github.com/fedify-dev/fedify/issues/408
[#435]: https://github.com/fedify-dev/fedify/issues/435
[#449]: https://github.com/fedify-dev/fedify/pull/449
[#456]: https://github.com/fedify-dev/fedify/issues/456
[#457]: https://github.com/fedify-dev/fedify/pull/457
[#458]: https://github.com/fedify-dev/fedify/pull/458
[#460]: https://github.com/fedify-dev/fedify/issues/460
[#496]: https://github.com/fedify-dev/fedify/pull/496
[#510]: https://github.com/fedify-dev/fedify/issues/510
[#518]: https://github.com/fedify-dev/fedify/pull/518
[#525]: https://github.com/fedify-dev/fedify/issues/525
[#529]: https://github.com/fedify-dev/fedify/pull/529
[#531]: https://github.com/fedify-dev/fedify/pull/531
[#555]: https://github.com/fedify-dev/fedify/issues/555
[#566]: https://github.com/fedify-dev/fedify/pull/566

### @fedify/debugger

 -  Created the *@fedify/debugger* package, an embedded real-time ActivityPub
    debug dashboard for Fedify.  It wraps an existing `Federation` object as
    a proxy, intercepting requests to a configurable path prefix (default
    `/__debug__`) and serving an SSR-based web UI.  [[#561], [#564]]

     -  Added `createFederationDebugger()` function that returns a
        `Federation` proxy with a built-in debug dashboard.  When called
        without an `exporter` option, it automatically sets up OpenTelemetry
        tracing (creating `MemoryKvStore`, `FedifySpanExporter`,
        `BasicTracerProvider`) and registers it as the global tracer
        provider—no manual OTel configuration needed.
     -  Traces list page showing trace IDs, activity types, activity counts,
        and timestamps, with auto-polling for real-time updates.
     -  Trace detail page showing activity direction, type, actor, signature
        verification details, inbox URL, and expandable activity JSON.
     -  JSON API endpoint at `/__debug__/api/traces` for programmatic access.
     -  Added per-trace log collection using LogTape.  The returned federation
        object now includes a `sink` property (a LogTape `Sink` function)
        that captures log records grouped by trace ID.  In the simplified
        overload (without `exporter`), LogTape is auto-configured.
     -  Trace detail page now shows a “Logs” section with log level, timestamp,
        logger category, and message for each log record in the trace.
     -  JSON API endpoint at `/__debug__/api/logs/:traceId` for retrieving
        log records for a specific trace.
     -  Added optional `auth` configuration for protecting the debug dashboard
        with authentication.  Supports three modes: password-only,
        username + password, and request-based (e.g., IP filtering).
        Each mode supports both static credentials and callback functions.
        Uses cookie-based sessions with HMAC-signed tokens.

### @fedify/relay

 -  Created ActivityPub relay integration as the *@fedify/relay* package.
    [[#359], [#459], [#471], [#490], [#510], [#518] by Jiwon Kwon]

     -  Added `Relay` interface defining the common contract for relay
        implementations.
     -  Added `MastodonRelay` class implementing Mastodon-compatible relay
        protocol.
     -  Added `LitePubRelay` class implementing LitePub-compatible relay
        protocol.
     -  Added `SubscriptionRequestHandler` type for custom subscription approval
        logic.
     -  Added `RelayOptions` interface for relay configuration.
     -  Added `RelayType` type alias to document the type-safe parameter
     -  Added `createRelay()` factory function as a key public API

[#359]: https://github.com/fedify-dev/fedify/issues/359
[#459]: https://github.com/fedify-dev/fedify/pull/459
[#471]: https://github.com/fedify-dev/fedify/pull/471
[#490]: https://github.com/fedify-dev/fedify/pull/490

### @fedify/vocab-tools

 -  Created Activity Vocabulary code generator as the *@fedify/vocab-tools*
    package.  Separated vocabulary code generation tools from the main
    *@fedify/fedify* package to improve modularity and enable custom vocabulary
    extensions across different JavaScript runtimes.
    [[#444], [#458] by ChanHaeng Lee]

     -  Made the code generator runtime-agnostic, supporting Deno, Node.js,
        and Bun environments.
     -  Provides programmatic API for generating vocabulary classes from
        schema files.
     -  Integrated with `fedify generate-vocab` CLI command.
     -  Published to both npm and JSR for broad ecosystem compatibility.

### @fedify/vocab-runtime

 -  Created ActivityPub vocabulary runtime as the *@fedify/vocab-runtime*
    package.  Separated core vocabulary generation and processing modules
    from the main *@fedify/fedify* package to improve modularity and reduce
    coupling between vocabulary processing and federation functionality.
    [[#444], [#451] by ChanHaeng Lee]

     -  Extracted `DocumentLoader`, `RemoteDocument`, and related types from
        the main package.
     -  Moved cryptographic key processing utilities, e.g., `importSpki`,
        `exportSpki`, `importMultibaseKey`, `exportMultibaseKey`.
     -  Relocated multibase encoding/decoding functionality.
     -  Separated language string processing (`LanguageString` class).
     -  This package is primarily used by generated vocabulary classes and
        provides the runtime infrastructure for ActivityPub object processing.

### @fedify/elysia

 -  Added *deno.json* configuration file to enable proper Deno tooling support
    in the package.  [[#460], [#496]]

### @fedify/lint

 -  Created Fedify linting tools as the *@fedify/lint* package.
    This package provides shared Deno Lint and ESLint configurations for
    consistent code style across Fedify packages and user projects.
    [[#297], [#494] by ChanHaeng Lee]

[#297]: https://github.com/fedify-dev/fedify/issues/297
[#494]: https://github.com/fedify-dev/fedify/pull/494

### @fedify/fresh

 -  Created a new @fedify/fresh package that provides seamless integration
    between Fedify and Fresh 2.0, replacing the deprecated
    `@fedify/fedify/x/fresh` module that was designed for Fresh 1.x.
    [[#466], [#478] by Hyeonseo Kim]

[#478]: https://github.com/fedify-dev/fedify/pull/478

### @fedify/webfinger

 -  Created WebFinger utilities as the *@fedify/webfinger* package.
    This package provides tools for working with WebFinger resources,
    including parsing and generating WebFinger documents.
    [[#517] by ChanHaeng Lee]

### @fedify/vocab

 -  Created ActivityPub Vocabulary API package as the *@fedify/vocab* package.
    This package contains the generated Activity Vocabulary classes and
    related types, separated from the main *@fedify/fedify* package to
    improve modularity and enable custom vocabulary extensions.
    The previous `@fedify/fedify/vocab` module is now deprecated and
    re-exports all exports from this package for backward compatibility.
    [[#437], [#517] by ChanHaeng Lee]

 -  `@fedify/vocab` now re-exports `LanguageString`, `DocumentLoader`,
    `GetUserAgentOptions`, and `RemoteDocument` from `@fedify/vocab-runtime`
    so that downstream consumers do not need to depend on
    `@fedify/vocab-runtime` directly.  [[#560]]

 -  Fixed `@fedify/vocab-runtime` being bundled inline into `@fedify/vocab`'s
    ESM/CJS output instead of being kept as an external dependency.  This
    caused `instanceof LanguageString` checks to fail because two distinct
    `LanguageString` classes existed at runtime.  [[#560]]

### @fedify/sqlite

 -  Added `SqliteMessageQueue` class implementing `MessageQueue` interface
    using SQLite as the backing store.  This implementation uses polling to
    check for new messages and is suitable for single-node deployments and
    development environments.  [[#477], [#526] by ChanHaeng Lee]

     -  Added `SqliteMessageQueue` class.
     -  Added `SqliteMessageQueueOptions` interface.

 -  `SqliteMessageQueue` now supports the `orderingKey` option to ensure
    messages with the same ordering key are processed sequentially.
    [[#538], [#540]]

     -  Added `ordering_key` column to the message queue table schema.
     -  The new table schema is created when `SqliteMessageQueue.initialize()`
        is called on a fresh database.

[#477]: https://github.com/fedify-dev/fedify/issues/477
[#526]: https://github.com/fedify-dev/fedify/pull/526

### @fedify/testing

 -  Added `testMessageQueue()` utility function for standardized testing of
    `MessageQueue` implementations.  This function provides a reusable test
    harness that covers common message queue operations including `enqueue()`,
    `enqueue()` with delay, `enqueueMany()`, and multiple listener scenarios.
    [[#477], [#526] by ChanHaeng Lee]

     -  Added `testMessageQueue()` function.
     -  Added `waitFor()` helper function.
     -  Added `getRandomKey()` helper function.

 -  Added `TestMessageQueueOptions` interface and optional `options` parameter
    to `testMessageQueue()` function.  [[#538], [#540]]

     -  Added `TestMessageQueueOptions` interface.
     -  Added `testOrderingKey` option to enable ordering key tests.

### @fedify/redis

 -  Fixed a race condition in `RedisMessageQueue.listen()` where pub/sub
    notifications could be missed if `enqueue()` was called immediately after
    `listen()` started.  The issue occurred because the message handler was
    attached inside an async callback, allowing a timing window where messages
    could be published before the handler was ready.
    [[#515], [#532] by Jiwon Kwon]

 -  `RedisMessageQueue` now supports the `orderingKey` option to ensure
    messages with the same ordering key are processed sequentially.
    [[#538], [#540]]

[#515]: https://github.com/fedify-dev/fedify/issues/515
[#532]: https://github.com/fedify-dev/fedify/pull/532

### @fedify/postgres

 -  `PostgresMessageQueue` now supports the `orderingKey` option to ensure
    messages with the same ordering key are processed sequentially.
    [[#538], [#540]]

     -  Added `ordering_key` column to the message queue table schema.
     -  The new table schema is created when `PostgresMessageQueue.initialize()`
        is called on a fresh database.

 -  Fixed a race condition in `PostgresMessageQueue.initialize()` where
    concurrent calls from `listen()` and `enqueue()` would run DDL
    statements in parallel, causing redundant table creation and
    `ALTER TABLE` operations.  The initialization promise is now cached
    so that concurrent callers share the same work.

 -  Fixed `PostgresMessageQueue.listen()` spawning many concurrent
    `poll()` calls when a burst of `NOTIFY` signals arrived (e.g., from
    bulk enqueue of 100 messages), causing excessive database contention.
    Poll executions are now serialized so that at most one runs at a time,
    with subsequent requests queued after the current one finishes.

### @fedify/amqp

 -  `AmqpMessageQueue` now supports the `orderingKey` option to ensure
    messages with the same ordering key are processed sequentially.
    [[#538], [#540]]

     -  Uses RabbitMQ's `rabbitmq_consistent_hash_exchange` plugin to route
        messages with the same ordering key to the same queue.
     -  The plugin must be enabled on the RabbitMQ server for ordering key
        support to work.

### @fedify/cfworkers

 -  `WorkersMessageQueue` now supports the `orderingKey` option to ensure
    messages with the same ordering key are processed sequentially.
    [[#538], [#540]]

     -  Added `WorkersMessageQueueOptions` interface with `orderingKv`,
        `orderingKeyPrefix`, and `orderingLockTtl` options.
     -  Added `processMessage()` method to handle lock acquisition and release.
     -  Requires a Workers KV namespace for lock management.
     -  Due to Workers KV eventual consistency, ordering is best-effort.

### @fedify/init

 -  Created project initializer as the *@fedify/init* package.  Separated
    the `fedify init` functionality from *@fedify/cli* into a standalone
    package to improve modularity and enable reuse by other tools such as
    `@fedify/create`.  [[#482] by Chanhaeng Lee]

     -  Added `runInit()` function as the main initialization action handler.
     -  Added `initCommand` and `initOptions` for CLI integration.
     -  Added `testInitCommand` for comprehensive testing of all init
        combinations.

[#482]: https://github.com/fedify-dev/fedify/issues/482

### @fedify/create

 -  Created standalone project scaffolding CLI as the *@fedify/create*
    package.  This enables creating new Fedify projects without installing
    the full `@fedify/cli` toolchain.  [[#351] by Chanhaeng Lee]

     -  Supports `npm init @fedify`, `pnpm create @fedify`,
        `yarn create @fedify`, and `bunx @fedify/create`.
     -  Uses `@fedify/init` internally for all initialization logic.
     -  Supports the same interactive prompts and CLI options as
        `fedify init`.

[#351]: https://github.com/fedify-dev/fedify/issues/351


Version 1.10.12
---------------

Released on July 15, 2026.

### @fedify/fedify

 -  Fixed a server-side request forgery (SSRF) vulnerability in the
    `getNodeInfo()` function and the `Context.lookupNodeInfo()` method, where
    the NodeInfo document URL advertised in a remote server's
    `/.well-known/nodeinfo` response was fetched without checking that it
    points to a public address.  A malicious server could direct the link to
    a loopback, link-local, or private address—or to a `data:` URL—causing
    Fedify to fetch internal resources and return their contents to the
    caller.  Both requests, including any redirect hops, are now validated
    against private and non-public addresses, consistent with the protections
    already applied to WebFinger lookups and the built-in document loader.
    [[CVE-2026-62857]]


Version 1.10.11
---------------

Released on June 4, 2026.

### @fedify/fedify

 -  Fixed `validatePublicUrl()` allowing special-use IPv4 ranges, such as
    shared address space, benchmarking, multicast, reserved, and documentation
    ranges, which could bypass private network protections in remote document
    loading.  [[CVE-2026-50131]]

 -  Fixed `validatePublicUrl()` allowing IPv6 translation and tunneling
    prefixes, including NAT64, Teredo, and 6to4 addresses, which could bypass
    private network protections in remote document loading.  [[CVE-2026-50131]]


Version 1.10.10
---------------

Released on May 21, 2026.

### @fedify/fedify

 -  Fixed a security vulnerability in Linked Data Signature verification that
    could allow certain signed activities to be interpreted differently than
    intended.  [[CVE-2026-42462]]


Version 1.10.9
--------------

Released on May 10, 2026.

### @fedify/fedify

 -  Fixed `validatePublicUrl()` allowing private IPv4 addresses encoded as
    IPv4-mapped IPv6 URL literals, such as `http://[::ffff:7f00:1]/`, which
    could bypass private network protections in remote document loading.


Version 1.10.8
--------------

Released on April 8, 2026.

### @fedify/fedify

 -  Fixed `Context.getActorKeyPairs()` assigning the same key ID to both
    the `CryptographicKey` (used for HTTP Signatures and Linked Data
    Signatures) and the `Multikey` (used for Object Integrity Proofs) within
    an `ActorKeyPair`.  The `Multikey` now receives a distinct ID
    (`#multikey-1`, `#multikey-2`, …) so that the actor document no longer
    contains two objects sharing the same `id`, which was invalid JSON-LD.
    Object Integrity Proof signatures now reference the correct `Multikey` ID
    instead of the `CryptographicKey` ID.  [[#663]]

 -  Object Integrity Proofs signing now takes place before activity fanout,
    so all recipients receive the same pre-signed activity.  Previously, OIP
    signing was deferred until after fanout, meaning each fanout worker would
    re-sign independently with potentially different timestamps and the fanout
    message itself contained an unsigned activity.


Version 1.10.7
--------------

Released on April 7, 2026.

### @fedify/fedify

 -  Fixed `sendActivity()` not awaiting `fanoutQueue.enqueue()` in the fanout
    path, which could cause fanout messages to be silently dropped on runtimes
    like Cloudflare Workers that may terminate an isolate as soon as the
    response is sent.  [[#661]]


Version 1.10.6
--------------

Released on March 29, 2026.

### @fedify/fedify

 -  Fixed CommonJS builds of `@fedify/fedify/vocab` missing the `Object`
    export from the entry point.  Older `tsdown` output generated an invalid
    CommonJS re-export, causing `require("@fedify/fedify/vocab").Object` to be
    `undefined`.  Updated the bundler toolchain and added a regression test for
    the built CommonJs entry point.  [[#651]]


Version 1.10.5
--------------

Released on March 27, 2026.

### @fedify/fedify

 -  Limited the number of HTTP redirects followed by the remote document
    loaders and signed HTTP fetches to mitigate resource exhaustion during
    remote key and document resolution.  [[CVE-2026-34148] by Abhinav Jaswal]

 -  Stopped the remote document loaders and signed HTTP fetches from
    revisiting the same URL within a redirect chain, preventing
    self-referential redirect loops.  [[CVE-2026-34148] by Abhinav Jaswal]

 -  Persisted negative public key cache entries for failed remote key
    fetches, reducing repeated retries against the same unavailable key
    across requests.  [[CVE-2026-34148] by Abhinav Jaswal]


Version 1.10.4
--------------

Released on March 11, 2026.

### @fedify/fedify

 -  Added <https://w3id.org/security/data-integrity/v2> to preloaded JSON-LD
    contexts.


Version 1.10.3
--------------

Released on February 1, 2026.

### @fedify/fedify

 -  Fixed `traverseCollection()` yielding no items when a `Collection` has
    an inline `CollectionPage` in its `first` property without an explicit
    `id`.  This is common in Mastodon's `replies` collections.  The function
    previously used `collection.firstId` to determine pagination, which
    returned `null` for inline pages without an `id`, causing it to
    incorrectly fall into the non-paginated branch.  [[#550] by Lee Dogeon]

[#550]: https://github.com/fedify-dev/fedify/pull/550


Version 1.10.2
--------------

Released on January 23, 2026.

### @fedify/testing

 -  Fixed `TestContext.getActorKeyPairs()` returning empty array instead of
    calling registered key pairs dispatcher.  The method now properly invokes
    the key pairs dispatcher when it is registered via
    `setKeyPairsDispatcher()`. [[#530]]

[#530]: https://github.com/fedify-dev/fedify/issues/530


Version 1.10.1
--------------

Released on January 22, 2026.

### @fedify/testing

 -  Fixed `TestContext.getActor()` and `TestContext.getObject()` returning
    `null` instead of calling registered dispatchers.  The methods now properly
    invoke actor and object dispatchers when they are registered via
    `setActorDispatcher()` and `setObjectDispatcher()`.  [[#530]]


Version 1.10.0
--------------

Released on December 24, 2025.

### @fedify/fedify

 -  Enhanced OpenTelemetry instrumentation with span events for capturing
    detailed activity data.  Span events now record complete activity JSON
    payloads and verification status, enabling richer observability and
    debugging capabilities without relying solely on span attributes
    (which only support primitive values).  [[#323]]

     -  Added `activitypub.activity.received` span event to the
        `activitypub.inbox` span, recording the full activity JSON,
        verification status (activity verified, HTTP signatures verified,
        Linked Data signatures verified), and actor information.
     -  Added `activitypub.activity.sent` span event to the
        `activitypub.send_activity` span, recording the full activity JSON
        and target inbox URL.
     -  Added `activitypub.object.fetched` span event to the
        `activitypub.lookup_object` span, recording the fetched object's
        type and complete JSON-LD representation.

 -  Added OpenTelemetry spans for previously uninstrumented operations:
    [[#323]]

     -  Added `activitypub.fetch_document` span for document loader operations,
        tracking URL fetching, HTTP redirects, and final document URLs.
     -  Added `activitypub.verify_key_ownership` span for cryptographic
        key ownership verification, recording actor ID, key ID, verification
        result, and the verification method used.

 -  Added optional `list()` method to the `KvStore` interface for enumerating
    entries by key prefix.  This method takes an optional `prefix` parameter;
    when omitted or empty, it returns all entries.  This enables efficient
    prefix scanning which is useful for implementing features like distributed
    trace storage, cache invalidation by prefix, and listing related entries.
    [[#498], [#500]]

     -  Added `KvStoreListEntry` interface.
     -  Implemented in `MemoryKvStore`.

 -  Added `FedifySpanExporter` class that persists ActivityPub activity traces
    to a `KvStore` for distributed tracing support.  This enables aggregating
    trace data across multiple nodes in a distributed deployment, making it
    possible to build debug dashboards that show complete request flows across
    web servers and background workers.  [[#497], [#502]]

     -  Added `@fedify/fedify/otel` module.
     -  Added `FedifySpanExporter` class implementing OpenTelemetry's
        `SpanExporter` interface.
     -  Added `TraceActivityRecord` interface for stored activity data,
        including `actorId` and `signatureDetails` fields for debug dashboard
        support.
     -  Added `SignatureVerificationDetails` interface for detailed signature
        verification information.
     -  Added `TraceSummary` interface for trace listing.
     -  Added `FedifySpanExporterOptions` interface.
     -  Added `GetRecentTracesOptions` interface.
     -  Added `ActivityDirection` type.

[#323]: https://github.com/fedify-dev/fedify/issues/323
[#497]: https://github.com/fedify-dev/fedify/issues/497
[#498]: https://github.com/fedify-dev/fedify/issues/498
[#500]: https://github.com/fedify-dev/fedify/pull/500
[#502]: https://github.com/fedify-dev/fedify/pull/502

### @fedify/nestjs

 -  Allowed Express 5 in the `express` peer dependency range to support NestJS
    11. [[#492], [#493] by Cho Hasang]

[#492]: https://github.com/fedify-dev/fedify/issues/492
[#493]: https://github.com/fedify-dev/fedify/pull/493

### @fedify/sqlite

 -  Implemented `list()` method in `SqliteKvStore`.  [[#498], [#500]]

### @fedify/postgres

 -  Implemented `list()` method in `PostgresKvStore`.  [[#498], [#500]]

### @fedify/redis

 -  Implemented `list()` method in `RedisKvStore`.  [[#498], [#500]]

### @fedify/denokv

 -  Implemented `list()` method in `DenoKvStore`.  [[#498], [#500]]

### @fedify/cfworkers

 -  Implemented `list()` method in `WorkersKvStore`.  [[#498], [#500]]


Version 1.9.13
--------------

Released on July 15, 2026.

### @fedify/fedify

 -  Fixed a server-side request forgery (SSRF) vulnerability in the
    `getNodeInfo()` function and the `Context.lookupNodeInfo()` method, where
    the NodeInfo document URL advertised in a remote server's
    `/.well-known/nodeinfo` response was fetched without checking that it
    points to a public address.  A malicious server could direct the link to
    a loopback, link-local, or private address—or to a `data:` URL—causing
    Fedify to fetch internal resources and return their contents to the
    caller.  Both requests, including any redirect hops, are now validated
    against private and non-public addresses, consistent with the protections
    already applied to WebFinger lookups and the built-in document loader.
    [[CVE-2026-62857]]


Version 1.9.12
--------------

Released on June 4, 2026.

### @fedify/fedify

 -  Fixed `validatePublicUrl()` allowing special-use IPv4 ranges, such as
    shared address space, benchmarking, multicast, reserved, and documentation
    ranges, which could bypass private network protections in remote document
    loading.  [[CVE-2026-50131]]

 -  Fixed `validatePublicUrl()` allowing IPv6 translation and tunneling
    prefixes, including NAT64, Teredo, and 6to4 addresses, which could bypass
    private network protections in remote document loading.  [[CVE-2026-50131]]


Version 1.9.11
--------------

Released on May 21, 2026.

### @fedify/fedify

 -  Fixed a security vulnerability in Linked Data Signature verification that
    could allow certain signed activities to be interpreted differently than
    intended.  [[CVE-2026-42462]]


Version 1.9.10
--------------

Released on May 10, 2026.

### @fedify/fedify

 -  Fixed `validatePublicUrl()` allowing private IPv4 addresses encoded as
    IPv4-mapped IPv6 URL literals, such as `http://[::ffff:7f00:1]/`, which
    could bypass private network protections in remote document loading.


Version 1.9.9
-------------

Released on April 8, 2026.

### @fedify/fedify

 -  Fixed `Context.getActorKeyPairs()` assigning the same key ID to both
    the `CryptographicKey` (used for HTTP Signatures and Linked Data
    Signatures) and the `Multikey` (used for Object Integrity Proofs) within
    an `ActorKeyPair`.  The `Multikey` now receives a distinct ID
    (`#multikey-1`, `#multikey-2`, …) so that the actor document no longer
    contains two objects sharing the same `id`, which was invalid JSON-LD.
    Object Integrity Proof signatures now reference the correct `Multikey` ID
    instead of the `CryptographicKey` ID.  [[#663]]

 -  Object Integrity Proofs signing now takes place before activity fanout,
    so all recipients receive the same pre-signed activity.  Previously, OIP
    signing was deferred until after fanout, meaning each fanout worker would
    re-sign independently with potentially different timestamps and the fanout
    message itself contained an unsigned activity.


Version 1.9.8
-------------

Released on April 7, 2026.

### @fedify/fedify

 -  Fixed `sendActivity()` not awaiting `fanoutQueue.enqueue()` in the fanout
    path, which could cause fanout messages to be silently dropped on runtimes
    like Cloudflare Workers that may terminate an isolate as soon as the
    response is sent.  [[#661]]


Version 1.9.7
-------------

Released on March 29, 2026.

### @fedify/fedify

 -  Fixed CommonJS builds of `@fedify/fedify/vocab` missing the `Object`
    export from the entry point.  Older `tsdown` output generated an invalid
    CommonJS re-export, causing `require("@fedify/fedify/vocab").Object` to be
    `undefined`.  Updated the bundler toolchain and added a regression test for
    the built CommonJs entry point.  [[#651]]


Version 1.9.6
-------------

Released on March 27, 2026.

### @fedify/fedify

 -  Limited the number of HTTP redirects followed by the remote document
    loaders and signed HTTP fetches to mitigate resource exhaustion during
    remote key and document resolution.  [[CVE-2026-34148] by Abhinav Jaswal]

 -  Stopped the remote document loaders and signed HTTP fetches from
    revisiting the same URL within a redirect chain, preventing
    self-referential redirect loops.  [[CVE-2026-34148] by Abhinav Jaswal]

 -  Persisted negative public key cache entries for failed remote key
    fetches, reducing repeated retries against the same unavailable key
    across requests.  [[CVE-2026-34148] by Abhinav Jaswal]


Version 1.9.5
-------------

Released on February 1, 2026.

### @fedify/fedify

 -  Fixed `traverseCollection()` yielding no items when a `Collection` has
    an inline `CollectionPage` in its `first` property without an explicit
    `id`.  This is common in Mastodon's `replies` collections.  The function
    previously used `collection.firstId` to determine pagination, which
    returned `null` for inline pages without an `id`, causing it to
    incorrectly fall into the non-paginated branch.  [[#550] by Lee Dogeon]


Version 1.9.4
-------------

Released on January 23, 2026.

### @fedify/testing

 -  Fixed `TestContext.getActorKeyPairs()` returning empty array instead of
    calling registered key pairs dispatcher.  The method now properly invokes
    the key pairs dispatcher when it is registered via
    `setKeyPairsDispatcher()`. [[#530]]


Version 1.9.3
-------------

Released on January 22, 2026.

### @fedify/testing

 -  Fixed `TestContext.getActor()` and `TestContext.getObject()` returning
    `null` instead of calling registered dispatchers.  The methods now properly
    invoke actor and object dispatchers when they are registered via
    `setActorDispatcher()` and `setObjectDispatcher()`.  [[#530]]


Version 1.9.2
-------------

Released on December 20, 2025.

### @fedify/fedify

 -  Fixed a ReDoS (Regular Expression Denial of Service) vulnerability in
    the document loader's HTML parsing.  An attacker-controlled server could
    respond with a malicious HTML payload that blocked the event loop.
    [[CVE-2025-68475]]

[CVE-2025-68475]: https://github.com/fedify-dev/fedify/security/advisories/GHSA-rchf-xwx2-hm93

### @fedify/sqlite

 -  Fixed `SyntaxError: Identifier 'Temporal' has already been declared` error
    that occurred when using `SqliteKvStore` on Node.js or Bun.  The error
    was caused by duplicate `Temporal` imports during the build process.
    [[#487]]

[#487]: https://github.com/fedify-dev/fedify/issues/487


Version 1.9.1
-------------

Released on October 31, 2025.

### @fedify/testing

 -  Fixed JSR publishing hanging indefinitely at the *processing* stage by
    hiding complex type exports from the public API.  The JSR type analyzer
    struggled with complex type dependencies when analyzing the
    `MockFederation`, `TestFederation`, `TestContext`, and `SentActivity`
    types, causing indefinite hangs during the processing stage.  [[#468]]

     -  *Breaking change*: `MockFederation` class is no longer exported from
        the public API.  Use `createFederation()` factory function instead.
     -  `TestFederation<TContextData>`, `TestContext<TContextData>`, and
        `SentActivity` interfaces are no longer exported from the public API,
        but their types are still inferred from `createFederation()` return type
        and can be used via TypeScript's type inference.

[#468]: https://github.com/fedify-dev/fedify/issues/468

### @fedify/cli

 -  Fixed `fedify` command failing on Windows with `PermissionDenied` error
    when trying to locate or execute package managers during initialization.
    The CLI now properly handles _\*.cmd_ and _\*.bat_ files on Windows by
    invoking them through `cmd /c`.  [[#463]]

[#463]: https://github.com/fedify-dev/fedify/issues/463


Version 1.9.0
-------------

Released on October 14, 2025.

### @fedify/fedify

 -  Implemented [FEP-fe34] origin-based security model to protect against
    content spoofing attacks and ensure secure federation practices.  The
    security model enforces same-origin policy for ActivityPub objects and
    their properties, preventing malicious actors from impersonating content
    from other servers.  [[#440]]

     -  Added `crossOrigin` option to Activity Vocabulary property accessors
        (`get*()` methods) with three security levels: `"ignore"` (default,
        logs warning and returns `null`), `"throw"` (throws error), and
        `"trust"` (bypasses checks).
     -  Added `LookupObjectOptions.crossOrigin` option to `lookupObject()`
        function and `Context.lookupObject()` method for controlling
        cross-origin validation.
     -  Embedded objects are now validated against their parent object's origin
        and only trusted when they share the same origin or are explicitly
        marked as trusted.
     -  Property hydration now respects origin-based security, automatically
        performing remote fetches when embedded objects have different origins.
     -  Internal trust tracking system maintains security context throughout
        object lifecycles (construction, cloning, and property access).

 -  Added `withIdempotency()` method to configure activity idempotency
    strategies for inbox processing.  This addresses issue [#441] where
    activities with the same ID sent to different inboxes were incorrectly
    deduplicated globally instead of per-inbox.  [[#441]]

     -  Added `IdempotencyStrategy` type.
     -  Added `IdempotencyKeyCallback` type.
     -  Added `InboxListenerSetters.withIdempotency()` method.
     -  By default, `"per-origin"` strategy is used for backward compatibility.
        This will change to `"per-inbox"` in Fedify 2.0.  We recommend
        explicitly setting the strategy to avoid unexpected behavior changes.

 -  Fixed handling of ActivityPub objects containing relative URLs.  The
    Activity Vocabulary classes now automatically resolve relative URLs by
    inferring the base URL from the object's `@id` or document URL, eliminating
    the need for manual `baseUrl` specification in most cases.  This improves
    interoperability with ActivityPub servers that emit relative URLs in
    properties like `icon.url` and `image.url`.  [[#411], [#443] by Jiwon Kwon]

 -  Added TypeScript support for all [RFC 6570] URI Template expression types
    in dispatcher path parameters.  Previously, only simple string expansion
    (`{identifier}`) was supported in TypeScript types, while the runtime
    already supported all RFC 6570 expressions.  Now TypeScript accepts all
    expression types including `{+identifier}` (reserved string expansion,
    recommended for URI identifiers), `{#identifier}` (fragment expansion),
    `{.identifier}` (label expansion), `{/identifier}` (path segments),
    `{;identifier}` (path-style parameters), `{?identifier}` (query component),
    and `{&identifier}` (query continuation).  [[#426], [#446] by Jiwon Kwon]

     -  Added `Rfc6570Expression<TParam>` type helper.
     -  Updated all dispatcher path type parameters to accept RFC 6570
        expressions: `setActorDispatcher()`, `setObjectDispatcher()`,
        `setInboxDispatcher()`, `setOutboxDispatcher()`,
        `setFollowingDispatcher()`, `setFollowersDispatcher()`,
        `setLikedDispatcher()`, `setFeaturedDispatcher()`,
        `setFeaturedTagsDispatcher()`, `setInboxListeners()`,
        `setCollectionDispatcher()`, and `setOrderedCollectionDispatcher()`.

 -  Added inverse properties for collections to Vocabulary API.
    [[FEP-5711], [#373], [#381] by Jiwon Kwon]

     -  `new Collection()` constructor now accepts `likesOf` option.
     -  Added `Collection.likesOfId` property.
     -  Added `Collection.getLikesOf()` method.
     -  `new Collection()` constructor now accepts `sharesOf` option.
     -  Added `Collection.sharedOfId` property.
     -  Added `Collection.getSharedOf()` method.
     -  `new Collection()` constructor now accepts `repliesOf` option.
     -  Added `Collection.repliesOfId` property.
     -  Added `Collection.getRepliesOf()` method.
     -  `new Collection()` constructor now accepts `inboxOf` option.
     -  Added `Collection.inboxOfId` property.
     -  Added `Collection.getInboxOf()` method.
     -  `new Collection()` constructor now accepts `outboxOf` option.
     -  Added `Collection.outboxOfId` property.
     -  Added `Collection.getOutboxOf()` method.
     -  `new Collection()` constructor now accepts `followersOf` option.
     -  Added `Collection.followersOfId` property.
     -  Added `Collection.getFollowersOf()` method.
     -  `new Collection()` constructor now accepts `followingOf` option.
     -  Added `Collection.followingOfId` property.
     -  Added `Collection.getFollowingOf()` method.
     -  `new Collection()` constructor now accepts `likedOf` option.
     -  Added `Collection.likedOfId` property.
     -  Added `Collection.getLikedOf()` method.

 -  Changed how `parseSoftware()` function handles non-Semantic Versioning
    number strings on `tryBestEffort` mode.  [[#353], [#365] by Hyeonseo Kim]

 -  Separated modules from `@fedify/fedify/x` into dedicated packages to
    improve modularity and reduce bundle size.  The existing integration
    functions in `@fedify/fedify/x` are now deprecated and will be removed in
    version 2.0.0.  [[#375] by Chanhaeng Lee]

     -  Deprecated `@fedify/fedify/x/cfworkers` in favor of `@fedify/cfworkers`.
     -  Deprecated `@fedify/fedify/x/denokv` in favor of `@fedify/denokv`.
     -  Deprecated `@fedify/fedify/x/hono` in favor of `@fedify/hono`.
     -  Deprecated `@fedify/fedify/x/sveltekit` in favor of `@fedify/sveltekit`.

 -  Extended `Link` from `@fedify/fedify/webfinger` to support
    [OStatus 1.0 Draft 2].  [[#402], [#404] by Hyeonseo Kim]

     -  Added an optional `template` field to the `Link` interface.
     -  Changed the `href` field optional from the `Link` interface according to
        [RFC 7033 Section 4.4.4.3].

 -  Added `Federatable.setWebFingerLinksDispatcher()` method to set additional
    links to WebFinger.  [[#119], [#407] by Hyeonseo Kim]

 -  Added CommonJS support alongside ESM for better NestJS integration and
    broader Node.js ecosystem compatibility.  This eliminates the need for
    Node.js's `--experimental-require-module` flag and resolves dual package
    hazard issues.  [[#429], [#431]]

[RFC 6570]: https://tools.ietf.org/html/rfc6570
[FEP-5711]: https://w3id.org/fep/5711
[OStatus 1.0 Draft 2]: https://www.w3.org/community/ostatus/wiki/images/9/93/OStatus_1.0_Draft_2.pdf
[RFC 7033 Section 4.4.4.3]: https://datatracker.ietf.org/doc/html/rfc7033#section-4.4.4.3
[#119]: https://github.com/fedify-dev/fedify/issues/119
[#353]: https://github.com/fedify-dev/fedify/issues/353
[#365]: https://github.com/fedify-dev/fedify/pull/365
[#373]: https://github.com/fedify-dev/fedify/issues/373
[#375]: https://github.com/fedify-dev/fedify/issues/375
[#381]: https://github.com/fedify-dev/fedify/pull/381
[#402]: https://github.com/fedify-dev/fedify/issues/402
[#404]: https://github.com/fedify-dev/fedify/pull/404
[#407]: https://github.com/fedify-dev/fedify/pull/407
[#411]: https://github.com/fedify-dev/fedify/issues/411
[#426]: https://github.com/fedify-dev/fedify/issues/426
[#429]: https://github.com/fedify-dev/fedify/issues/429
[#431]: https://github.com/fedify-dev/fedify/pull/431
[#440]: https://github.com/fedify-dev/fedify/issues/440
[#443]: https://github.com/fedify-dev/fedify/pull/443
[#446]: https://github.com/fedify-dev/fedify/pull/446

### @fedify/cli

 -  Added `Next.js` option to `fedify init` command. This option allows users
    to initialize a new Fedify project with Next.js integration.
    [[#313] by Chanhaeng Lee]

 -  Changed how `fedify nodeinfo` command handles non-Semantic Versioning
    number strings on `-b`/`--best-effort` mode.  Now it uses the same logic as
    the `parseSoftware()` function in the *@fedify/fedify* package, which
    allows it to parse non-Semantic Versioning number strings more flexibly.
    [[#353], [#365] by Hyeonseo Kim]]

 -  Added `-T`/`--timeout` option to `fedify lookup` command. This option allows
    users to specify timeout in seconds for network requests to prevent
    hanging on slow or unresponsive servers.
    [[#258], [#372] by Hyunchae Kim]

[#258]: https://github.com/fedify-dev/fedify/issues/258
[#313]: https://github.com/fedify-dev/fedify/issues/313
[#372]: https://github.com/fedify-dev/fedify/pull/372

### @fedify/amqp

 -  Added CommonJS support alongside ESM for better compatibility with
    CommonJS-based Node.js applications.  [[#429], [#431]]

### @fedify/cfworkers

 -  Created Cloudflare Workers integration as the *@fedify/cfworkers* package.
    Separated from `@fedify/fedify/x/cfworkers` to improve modularity and
    reduce bundle size.  [[#375] by Chanhaeng Lee]

### @fedify/denokv

 -  Created Deno KV integration as the *@fedify/denokv* package.
    Separated from `@fedify/fedify/x/denokv` to improve modularity and
    reduce bundle size.  [[#375] by Chanhaeng Lee]

### @fedify/elysia

 -  Added CommonJS support alongside ESM for better compatibility with
    CommonJS-based Node.js applications.  [[#429], [#431]]

### @fedify/express

 -  Added CommonJS support alongside ESM for better compatibility with
    CommonJS-based Node.js applications.  [[#429], [#431]]

### @fedify/fastify

 -  Created [Fastify] integration as the *@fedify/fastify* package.
    [[#151], [#450] by An Subin]

     -  Added `fedifyPlugin()` function for integrating Fedify into Fastify
        applications.
     -  Converts between Fastify's request/reply API and Web Standards
        `Request`/`Response`.
     -  Supports both ESM and CommonJS for broad Node.js compatibility.

[Fastify]: https://fastify.dev/
[#151]: https://github.com/fedify-dev/fedify/issues/151
[#450]: https://github.com/fedify-dev/fedify/pull/450

### @fedify/h3

 -  Added CommonJS support alongside ESM for better compatibility with
    CommonJS-based Node.js applications.  [[#429], [#431]]

### @fedify/hono

 -  Created Hono integration as the *@fedify/hono* package.
    Separated from `@fedify/fedify/x/hono` to improve modularity and
    reduce bundle size.  [[#375] by Chanhaeng Lee]

 -  Added CommonJS support alongside ESM for better compatibility with
    CommonJS-based Node.js applications.  [[#429], [#431]]

### @fedify/koa

 -  Created [Koa] integration as the *@fedify/koa* package.  [[#454], [#455]]

     -  Added `createMiddleware()` function for integrating Fedify into Koa
        applications.
     -  Supports both Koa v2.x and v3.x via peer dependencies.
     -  Converts between Koa's context-based API and Web Standards
        Request/Response.
     -  Builds for both npm (ESM/CJS) and JSR distribution.

[Koa]: https://koajs.com/
[#454]: https://github.com/fedify-dev/fedify/issues/454
[#455]: https://github.com/fedify-dev/fedify/pull/455

### @fedify/next

 -  Created [Next.js] integration as the *@fedify/next* package.
    [[#313] by Chanhaeng Lee]

 -  Added CommonJS support alongside ESM for better compatibility with
    CommonJS-based Node.js applications.  [[#429], [#431]]

[Next.js]: https://nextjs.org/

### @fedify/postgres

 -  Added CommonJS support alongside ESM for better compatibility with
    CommonJS-based Node.js applications.  [[#429], [#431]]

### @fedify/redis

 -  Added support for Redis Cluster to the *@fedify/redis* package.
    [[#368] by Michael Barrett]

 -  Added CommonJS support alongside ESM for better compatibility with
    CommonJS-based Node.js applications.  [[#429], [#431]]

[#368]: https://github.com/fedify-dev/fedify/pull/368

### @fedify/sqlite

 -  Added CommonJS support alongside ESM for better compatibility with
    CommonJS-based Node.js applications.  [[#429], [#431]]

### @fedify/sveltekit

 -  Created SvelteKit integration as the *@fedify/sveltekit* package.
    Separated from `@fedify/fedify/x/sveltekit` to improve modularity and
    reduce bundle size.  [[#375] by Chanhaeng Lee]

 -  Fixed SvelteKit integration hook types to correctly infer the request
    and response types in hooks.  [[#271], [#394] by Chanhaeng Lee]

 -  Added CommonJS support alongside ESM for better compatibility with
    CommonJS-based Node.js applications.  [[#429], [#431]]

[#271]: https://github.com/fedify-dev/fedify/pull/271
[#394]: https://github.com/fedify-dev/fedify/pull/394

### @fedify/testing

 -  Added CommonJS support alongside ESM for better compatibility with
    CommonJS-based Node.js applications.  [[#429], [#431]]


Version 1.8.15
--------------

Released on December 20, 2025.

### @fedify/fedify

 -  Fixed a ReDoS (Regular Expression Denial of Service) vulnerability in
    the document loader's HTML parsing.  An attacker-controlled server could
    respond with a malicious HTML payload that blocked the event loop.
    [[CVE-2025-68475]]

### @fedify/sqlite

 -  Fixed `SyntaxError: Identifier 'Temporal' has already been declared` error
    that occurred when using `SqliteKvStore` on Node.js or Bun.  The error
    was caused by duplicate `Temporal` imports during the build process.
    [[#487]]


Version 1.8.14
--------------

Released on October 19, 2025.

### @fedify/testing

 -  Fixed JSR publishing hanging indefinitely at the *processing* stage.
    The issue was caused by TypeScript function overload signatures in
    `MockContext` and `MockFederation` classes that triggered a bug in JSR's
    type analyzer.  All method overloads have been removed and simplified to
    use `any` types where necessary.  [[#468], [#470]]

[#470]: https://github.com/fedify-dev/fedify/pull/470

### @fedify/cli

 -  Fixed `fedify` command failing on Windows with `PermissionDenied` error
    when trying to locate or execute package managers during initialization.
    The CLI now properly handles _\*.cmd_ and _\*.bat_ files on Windows by
    invoking them through `cmd /c`.  [[#463]]


Version 1.8.13
--------------

Released on October 10, 2025.

### @fedify/fedify

 -  Fixed inconsistent encoding/decoding of URI template identifiers with
    special characters.  Updated *uri-template-router* to version 1.0.0,
    which properly decodes percent-encoded characters in URI template variables
    according to RFC 6570.  This resolves issues where identifiers containing
    URIs (e.g., `https%3A%2F%2Fexample.com`) were being inconsistently decoded
    in dispatcher callbacks and double-encoded in collection URLs.  [[#416]]

[#416]: https://github.com/fedify-dev/fedify/issues/416


Version 1.8.12
--------------

Released on September 20, 2025.

### @fedify/sqlite

 -  Fixed bundling issues where incorrect import paths to *node\_modules* were
    included in the bundled output.  The *@js-temporal/polyfill* dependency
    was moved from `devDependencies` to `dependencies` to ensure proper
    bundling.


Version 1.8.11
--------------

Released on September 17, 2025.

 -  Improved the AT Protocol URI workaround to handle all DID methods and
    edge cases. The fix now properly percent-encodes any authority component
    in `at://` URIs, supporting `did:web`, `did:key`, and other DID methods
    beyond just `did:plc`. Also handles URIs without path components
    correctly.  [[#436]]

[#436]: https://github.com/fedify-dev/fedify/issues/436


Version 1.8.10
--------------

Released on September 17, 2025.

### @fedify/fedify

 -  Added a temporary workaround for invalid AT Protocol URIs from BridgyFed.
    URIs like `at://did:plc:...` that violate RFC 3986 URI syntax are now
    automatically URL-encoded to `at://did%3Aplc%3A...` to prevent parsing
    failures when processing bridged Bluesky content.  [[#436]]


Version 1.8.9
-------------

Released on September 10, 2025.

 -  Integration and database adapter packages (*@fedify/amqp*, *@fedify/elysia*,
    *@fedify/express*, *@fedify/h3*, *@fedify/nestjs*, *@fedify/postgres*,
    *@fedify/redis*, *@fedify/sqlite*, *@fedify/testing*) now specify explicit
    version ranges for the *@fedify/fedify* peer dependency instead of
    accepting any version, improving compatibility guarantees.


Version 1.8.8
-------------

Released on August 25, 2025.

### @fedify/fedify

 -  Fixed a bug where `verifyRequest()` function threw a `TypeError` when
    verifying HTTP Signatures with `created` or `expires` fields in
    the `Signature` header as defined in draft-cavage-http-signatures-12,
    causing `500 Internal Server Error` responses in inbox handlers.
    Now it correctly handles these fields as unquoted integers according
    to the specification.


Version 1.8.7
-------------

Released on August 25, 2025.

### @fedify/fedify

 -  Fixed a bug where ActivityPub Discovery failed to recognize XHTML
    self-closing `<link>` tags. The HTML/XHTML parser now correctly handles
    whitespace before the self-closing slash (`/>`), improving compatibility
    with XHTML documents that follow the self-closing tag format.


Version 1.8.6
-------------

Released on August 24, 2025.

### @fedify/nestjs

 -  Fixed a critical error that prevented the middleware from processing
    ActivityPub requests in NestJS applications. The middleware now correctly
    handles request bodies that have been pre-processed by other NestJS
    middleware or interceptors.  [[#279], [#386] by Jaeyeol Lee]

[#279]: https://github.com/fedify-dev/fedify/issues/279
[#386]: https://github.com/fedify-dev/fedify/pull/386

### @fedify/testing

 -  Updated exports to include context creation functions.
    [[#382] by Colin Mitchell]

     -  Added `createContext()` function.
     -  Added `createInboxContext()` function.
     -  Added `createRequestContext()` function.

[#382]: https://github.com/fedify-dev/fedify/pull/382


Version 1.8.5
-------------

Released on August 8, 2025.

### @fedify/fedify

 -  Fixed a critical authentication bypass vulnerability in the inbox handler
    that allowed unauthenticated attackers to impersonate any ActivityPub actor.
    The vulnerability occurred because activities were processed before
    verifying that the HTTP Signatures key belonged to the claimed actor.
    Now authentication verification is performed before activity processing to
    prevent actor impersonation attacks.  [[CVE-2025-54888]]

[CVE-2025-54888]: https://github.com/fedify-dev/fedify/security/advisories/GHSA-6jcc-xgcr-q3h4

### @fedify/cli

 -  Fixed `fedify nodeinfo` color support in Windows Terminal.
    [[#358], [#360] by KeunHyeong Park]

[#358]: https://github.com/fedify-dev/fedify/issues/358
[#360]: https://github.com/fedify-dev/fedify/pull/360


Version 1.8.4
-------------

Released on August 7, 2025.

### @fedify/cli

 -  Fixed `fedify lookup` command's `-r`/`--raw`, `-C`/`--compact`, and
    `-e`/`--expand` options to properly output valid JSON format instead of
    Deno's object inspection format.  [[#357]]

[#357]: https://github.com/fedify-dev/fedify/issues/357


Version 1.8.3
-------------

Released on August 6, 2025.

### @fedify/cli

 -  Restored image resizing functionality in `fedify lookup` command by using
    the existing [Jimp] library for image manipulation. This properly displays
    `icon` and `image` fields with appropriate sizing in terminals.

 -  Added support for Ghostty terminal emulator for image rendering in
    `fedify lookup` command.

[Jimp]: https://jimp-dev.github.io/jimp/


Version 1.8.2
-------------

Released on August 6, 2025.

### @fedify/cli

 -  Fixed `npx @fedify/cli` command not working on various platforms by
    correcting the binary path resolution in the Node.js wrapper script.

 -  Temporarily removed Sharp dependency to resolve installation issues
    across different platforms. As a result, `fedify lookup` command will no
    longer resize images when displaying them in the terminal. This is a
    temporary workaround and image resizing functionality will be restored
    in a future patch version using an alternative approach.

 -  Fixed build artifact paths in GitHub Actions workflow to correctly
    reference CLI package location in the monorepo structure.


Version 1.8.1
-------------

Released on August 6, 2025.  Note that 1.8.0 was skipped due to a mistake in
the versioning.

 -  The repository has been restructured as a monorepo, consolidating all
    Fedify packages into a single repository with unified versioning.  This
    change affects the following packages:

     -  *@fedify/fedify* (main library)
     -  *@fedify/cli* (CLI toolchain)
     -  *@fedify/amqp* (AMQP/RabbitMQ driver)
     -  *@fedify/express* (Express integration)
     -  *@fedify/h3* (h3 framework integration)
     -  *@fedify/postgres* (PostgreSQL drivers)
     -  *@fedify/redis* (Redis drivers)

    All packages now follow the same version number and are released together.
    Previously, each package had independent versioning.

 -  Several new packages have been added to the monorepo:

     -  *@fedify/elysia* ([Elysia] integration)
     -  *@fedify/nestjs* ([NestJS] integration)
     -  *@fedify/sqlite* (SQLite drivers)
     -  *@fedify/testing* (testing utilities)

[NestJS]: https://nestjs.com/

### @fedify/fedify

 -  Added custom collection dispatchers.  [[#310], [#332] by ChanHaeng Lee]

     -  Added `CustomCollectionDispatcher`, `CustomCollectionCounter`, and
        `CustomCollectionCursor` types for custom collection dispatching.
     -  Added `CustomCollectionCallbackSetters` type for setting custom
        collection callbacks.
     -  Added `CustomCollectionHandler` class and `handleCustomCollection()` and
        `handleOrderedCollection()` functions to process custom collections.
     -  Added `setCollectionDispatcher()` and `setOrderedCollectionDispatcher()`
        methods to the `Federatable` interface. Implemented in
        `FederationBuilderImpl` class.
     -  Added `getCollectionUri()` method to the `Context` interface.
     -  Added utility types `ConstructorWithTypeId` and `ParamsKeyPath` for
        custom collection dispatchers.

 -  Key–value stores now optionally support CAS (compare-and-swap) operation
    for atomic updates.  This is useful for implementing optimistic locking
    and preventing lost updates in concurrent environments.

     -  Added optional `KvStore.cas()` method.
     -  Added `MemoryKvStore.cas()` method.
     -  Added `DenoKvStore.cas()` method.

 -  Added useful functions for fediverse handles at `@fedify/fedify/vocab`.
    This functions simplify working with fediverse handles and URLs.
    [[#278] by ChanHaeng Lee]

     -  `FediverseHandle`: An interface representing a fediverse handle.
     -  `parseFediverseHandle()`: A function to parse a fediverse handle into
        its components.
     -  `isFediverseHandle()`: A function to check if a string is a valid
        fediverse handle.
     -  `toAcctUrl()`: A function to convert a fediverse handle to a `URL`.

 -  Added `LookupWebFingerOptions.maxRedirection` option.
    [[#248], [#281] by Lee ByeongJun]

 -  APIs making HTTP requests became able to optionally take `AbortSignal`.
    [[#51], [#315] by Hyunchae Kim]

     -  Added `DocumentLoaderOptions` interface.
     -  The `DocumentLoader` type became able to optionally take
        the second parameter.
     -  Added `LookupObjectOptions.signal` option.
     -  Added `LookupWebFingerOptions.signal` option.
     -  Added `DoubleKnockOptions.signal` option.

[#51]: https://github.com/fedify-dev/fedify/issues/51
[#248]: https://github.com/fedify-dev/fedify/issues/248
[#278]: https://github.com/fedify-dev/fedify/pull/278
[#281]: https://github.com/fedify-dev/fedify/pull/281
[#310]: https://github.com/fedify-dev/fedify/issues/310
[#315]: https://github.com/fedify-dev/fedify/pull/315
[#332]: https://github.com/fedify-dev/fedify/pull/332

### @fedify/cli

 -  The `fedify` CLI now correctly disables color output when standard output
    isn't a TTY (for example, when redirecting to a file) or when the `NO_COLOR`
    environment variable is set.  [[#257], [#341] by Cho Hasang]

 -  Added `fedify nodeinfo` command, and deprecated `fedify node` command in
    favor of `fedify nodeinfo`.  [[#267], [#331] by Hyeonseo Kim]

 -  Added `fedify webfinger` command. This command allows users to look up
    WebFinger information for a given resource.
    [[#260], [#278] by ChanHaeng Lee]

     -  The input can be a handle (e.g., `@user@server`, `user@server`) or
        a URL (e.g., `https://server/users/path`).
     -  The `--user-agent` or `-a` option used as `User-Agent` header value
        in the WebFinger request.
     -  The `--allow-private-address` or `-p` option allows looking up
        WebFinger information for private addresses (e.g., `localhost`).
     -  The `--max-redirection` option allows uses to specify the maximum
        number of redirects to follow when performing WebFinger lookups.
        [[#311], [#328] by KeunHyeong Park]

 -  The `fedify lookup` command now displays images depending on user's
    terminal emulator. [[#169], [#348] by Jiwon Kwon]

     -  Supported terminal emulators are [Kitty], [WezTerm], [Konsole], [Warp],
        [Wayst], [st], and [iTerm].

 -  Added `-o`/`--output` option to `fedify lookup` command. This option allows
    users to save retrieved lookup results to specified path.
    [[#261], [#321] by Jiwon Kwon]

 -  Added options to customize the temporary actor information when running
    `fedify inbox` command.  [[#262], [#285] by Hasang Cho]

     -  Added `--actor-name` option to customize the actor display name.
     -  Added `--actor-summary` option to customize the actor description.
     -  Both options provide sensible defaults when not specified.

 -  The `fedify inbox` command now displays the type of the object contained
    in each activity, in addition to the activity's own type.
    [[#191], [#342] by Jang Hanarae]

 -  Added `--dry-run` option to `fedify init` command.  This option allows users
    to preview what files and configurations would be created without actually
    creating them.  [[#263], [#298] by Lee ByeongJun]

 -  Fixed a bug where the `fedify nodeinfo` command (was `fedify node`) had
    failed to correctly render the favicon in terminal emulators that do not
    support 24-bit colors.  [[#168], [#282], [#304] by Hyeonseo Kim]

[Kitty]: https://sw.kovidgoyal.net/kitty/
[WezTerm]: https://wezterm.org/
[Konsole]: https://konsole.kde.org/
[Warp]: https://www.warp.dev/
[Wayst]: https://github.com/91861/wayst
[st]: https://st.suckless.org/
[iTerm]: https://iterm2.com/
[#168]: https://github.com/fedify-dev/fedify/issues/168
[#169]: https://github.com/fedify-dev/fedify/issues/169
[#191]: https://github.com/fedify-dev/fedify/issues/191
[#257]: https://github.com/fedify-dev/fedify/issues/257
[#260]: https://github.com/fedify-dev/fedify/issues/260
[#261]: https://github.com/fedify-dev/fedify/issues/261
[#262]: https://github.com/fedify-dev/fedify/issues/262
[#263]: https://github.com/fedify-dev/fedify/issues/263
[#267]: https://github.com/fedify-dev/fedify/issues/267
[#282]: https://github.com/fedify-dev/fedify/pull/282
[#285]: https://github.com/fedify-dev/fedify/pull/285
[#298]: https://github.com/fedify-dev/fedify/pull/298
[#304]: https://github.com/fedify-dev/fedify/issues/304
[#311]: https://github.com/fedify-dev/fedify/issues/311
[#321]: https://github.com/fedify-dev/fedify/pull/321
[#328]: https://github.com/fedify-dev/fedify/pull/328
[#331]: https://github.com/fedify-dev/fedify/pull/331
[#341]: https://github.com/fedify-dev/fedify/pull/341
[#342]: https://github.com/fedify-dev/fedify/pull/342
[#348]: https://github.com/fedify-dev/fedify/pull/348

### @fedify/elysia

 -  Supported [Elysia] integration with the *@fedify/elysia* package.
    [[#286], [#339] by Hyeonseo Kim]

     -  Added *@fedify/elysia* package.
     -  Added `fedify` Elysia plugin for integrating Fedify into Elysia
        applications.

[#286]: https://github.com/fedify-dev/fedify/issues/286
[#339]: https://github.com/fedify-dev/fedify/pull/339

### @fedify/nestjs

 -  Supported [NestJS] integration with the *@fedify/nestjs* package.
    [[#269], [#309] by Jaeyeol Lee]

     -  Added *@fedify/nestjs* package.
     -  Added `FedifyModule` for integrating Fedify into NestJS applications.

[#269]: https://github.com/fedify-dev/fedify/issues/269
[#309]: https://github.com/fedify-dev/fedify/pull/309

### @fedify/sqlite

 -  Added `SqliteKvStore`, implementing `KvStore` using SQLite with the
    *@fedify/sqlite* package. Compatible with Bun, Deno, and Node.js.
    [[#274], [#318] by An Subin]

     -  Added *@fedify/sqlite* package.
     -  Added `SqliteKvStore`, a SQLite implementation of `KvStore`.

[#274]: https://github.com/fedify-dev/fedify/issues/274
[#318]: https://github.com/fedify-dev/fedify/pull/318

### @fedify/testing

 -  Added mock classes for `Federation` and `Context` interfaces to improve
    testability without requiring a real federation server setup. The mock
    classes track all sent activities with metadata and support all standard
    Fedify patterns including custom path registration and multiple activity
    type listeners.  [[#197], [#283] by Lee ByeongJun]

     -  Added *@fedify/testing* package.
     -  Added `MockFederation` class.
     -  Added `MockContext` class.

[#197]: https://github.com/fedify-dev/fedify/issues/197
[#283]: https://github.com/fedify-dev/fedify/pull/283


Version 1.7.16
--------------

Released on December 20, 2025.

 -  Fixed a bug where the npm package failed to load at runtime with an error
    like
    `SyntaxError: The requested module '../types.js' does not provide an export named 'i'`.
    This was a regression introduced in version 1.7.15.


Version 1.7.15
--------------

Released on December 20, 2025.

 -  Fixed a bug where TypeScript declaration files (*.d.ts*) were not included
    in the npm package, causing type errors when importing the package.


Version 1.7.14
--------------

Released on December 20, 2025.

 -  Fixed a ReDoS (Regular Expression Denial of Service) vulnerability in
    the document loader's HTML parsing.  An attacker-controlled server could
    respond with a malicious HTML payload that blocked the event loop.
    [[CVE-2025-68475]]


Version 1.7.13
--------------

Released on September 17, 2025.

 -  Improved the AT Protocol URI workaround to handle all DID methods and
    edge cases. The fix now properly percent-encodes any authority component
    in `at://` URIs, supporting `did:web`, `did:key`, and other DID methods
    beyond just `did:plc`. Also handles URIs without path components
    correctly.  [[#436]]


Version 1.7.12
--------------

Released on September 17, 2025.

 -  Added a temporary workaround for invalid AT Protocol URIs from BridgyFed.
    URIs like `at://did:plc:...` that violate RFC 3986 URI syntax are now
    automatically URL-encoded to `at://did%3Aplc%3A...` to prevent parsing
    failures when processing bridged Bluesky content.  [[#436]]


Version 1.7.11
--------------

Released on August 25, 2025.

 -  Fixed a bug where `verifyRequest()` function threw a `TypeError` when
    verifying HTTP Signatures with `created` or `expires` fields in
    the `Signature` header as defined in draft-cavage-http-signatures-12,
    causing `500 Internal Server Error` responses in inbox handlers.
    Now it correctly handles these fields as unquoted integers according
    to the specification.


Version 1.7.10
--------------

Released on August 25, 2025.

 -  Fixed a bug where ActivityPub Discovery failed to recognize XHTML
    self-closing `<link>` tags. The HTML/XHTML parser now correctly handles
    whitespace before the self-closing slash (`/>`), improving compatibility
    with XHTML documents that follow the self-closing tag format.


Version 1.7.9
-------------

Released on August 8, 2025.

 -  Fixed a critical authentication bypass vulnerability in the inbox handler
    that allowed unauthenticated attackers to impersonate any ActivityPub actor.
    The vulnerability occurred because activities were processed before
    verifying that the HTTP Signatures key belonged to the claimed actor.
    Now authentication verification is performed before activity processing to
    prevent actor impersonation attacks.  [[CVE-2025-54888]]


Version 1.7.8
-------------

Released on August 5, 2025.

 -  Updated `kvCache()` wrapper to read from preloaded contexts rather than
    from the `KvStore`. This saves network and disk overheads when parsing
    activities and objects using the JSON-LD processor.
    [[#352] by Fabien O'Carroll]

[#352]: https://github.com/fedify-dev/fedify/pull/352


Version 1.7.7
-------------

Released on July 28, 2025.

 -  Optimized `doubleKnock()` function to avoid multiple request body clones
    during redirects.  The request body is now read once and reused throughout
    the entire operation, preventing potential `TypeError: unusable` errors
    and improving performance.  [[#300], [#335] by Fabien O'Carroll]

     -  Added `SignRequestOptions.body` option.
     -  Added `DoubleKnockOptions.body` option.
     -  Updated internal signing functions to accept pre-read body buffers.

[#300]: https://github.com/fedify-dev/fedify/pull/300
[#335]: https://github.com/fedify-dev/fedify/pull/335


Version 1.7.6
-------------

Released on July 24, 2025.

 -  Fixed `doubleKnock()` to properly handle redirects with path-only `Location`
    headers by resolving them relative to the original request URL.
    [[#324] by Fabien O'Carroll]

[#324]: https://github.com/fedify-dev/fedify/pull/324


Version 1.7.5
-------------

Released on July 15, 2025.

 -  Fixed `TypeError: unusable` error that occurred when `doubleKnock()`
    encountered redirects during HTTP signature retry attempts.
    [[#294], [#295]]

[#294]: https://github.com/fedify-dev/fedify/issues/294
[#295]: https://github.com/fedify-dev/fedify/pull/295


Version 1.7.4
-------------

Released on July 13, 2025.

 -  Fixed a bug the `-T`/`--no-tunnel` option in the `fedify inbox` command
    was being ignored, causing the server to always create a public tunnel
    regardless of the flag. [[#243], [#284] by Lee ByeongJun]

[#243]: https://github.com/fedify-dev/fedify/issues/243
[#284]: https://github.com/fedify-dev/fedify/pull/284


Version 1.7.3
-------------

Released on July 9, 2025.

 -  Added `"default"` export conditions to all package exports in
    *package.json* for improved Node.js compatibility.


Version 1.7.2
-------------

Released on July 2, 2025.

 -  Fixed HTTP signature verification to handle malformed RFC 9421 signatures
    gracefully instead of returning `500 Internal Server Error` responses.
    Malformed signatures now properly fail verification and return appropriate
    error responses.


Version 1.7.1
-------------

Released on June 30, 2025.

 -  Fixed JSON-LD serialization of the `Question.voters` property to correctly
    serialize as a plain number (e.g., `"votersCount": 123`) instead of as a
    typed literal object (e.g.,
    `"votersCount":{"type":"xsd:nonNegativeInteger", "@value":123}`).


Version 1.7.0
-------------

Released on June 25, 2025.

 -  Added optional `MessageQueue.nativeRetrial` property to indicate whether
    the message queue backend provides native retry mechanisms.  When `true`,
    Fedify will skip its own retry logic and rely on the backend to handle
    retries.  When `false` or omitted, Fedify will handle retries using its
    own retry policies.  [[#250], [#251]]

     -  `DenoKvMessageQueue.nativeRetrial` is `true`.
     -  `WorkersMessageQueue.nativeRetrial` is `true`.
     -  `InProcessMessageQueue.nativeRetrial` is `false`.
     -  `ParallelMessageQueue.nativeRetrial` inherits from the wrapped queue.

 -  Added `FederationOptions.firstKnock` option to configure the HTTP
    Signatures specification used for the first signature attempt when
    communicating with unknown servers.  This implements the [double-knocking]
    mechanism for better compatibility across different ActivityPub servers.
    Defaults to `"rfc9421"` (RFC 9421: HTTP Message Signatures), with fallback
    to `"draft-cavage-http-signatures-12"` if the first attempt fails.
    [[#252] by Fabien O'Carroll]

[double-knocking]: https://swicg.github.io/activitypub-http-signature/#how-to-upgrade-supported-versions
[#250]: https://github.com/fedify-dev/fedify/issues/250
[#251]: https://github.com/fedify-dev/fedify/pull/251
[#252]: https://github.com/fedify-dev/fedify/pull/252


Version 1.6.15
--------------

Released on December 20, 2025.

 -  Fixed a bug where the npm package failed to load at runtime with an error
    like
    `SyntaxError: The requested module '../types.js' does not provide an export named 'i'`.
    This was a regression introduced in version 1.6.14.


Version 1.6.14
--------------

Released on December 20, 2025.

 -  Fixed a bug where TypeScript declaration files (*.d.ts*) were not included
    in the npm package, causing type errors when importing the package.


Version 1.6.13
--------------

Released on December 20, 2025.

 -  Fixed a ReDoS (Regular Expression Denial of Service) vulnerability in
    the document loader's HTML parsing.  An attacker-controlled server could
    respond with a malicious HTML payload that blocked the event loop.
    [[CVE-2025-68475]]


Version 1.6.12
--------------

Released on September 17, 2025.

 -  Improved the AT Protocol URI workaround to handle all DID methods and
    edge cases. The fix now properly percent-encodes any authority component
    in `at://` URIs, supporting `did:web`, `did:key`, and other DID methods
    beyond just `did:plc`. Also handles URIs without path components
    correctly.  [[#436]]


Version 1.6.11
--------------

Released on September 17, 2025.

 -  Added a temporary workaround for invalid AT Protocol URIs from BridgyFed.
    URIs like `at://did:plc:...` that violate RFC 3986 URI syntax are now
    automatically URL-encoded to `at://did%3Aplc%3A...` to prevent parsing
    failures when processing bridged Bluesky content.  [[#436]]


Version 1.6.10
--------------

Released on August 25, 2025.

 -  Fixed a bug where `verifyRequest()` function threw a `TypeError` when
    verifying HTTP Signatures with `created` or `expires` fields in
    the `Signature` header as defined in draft-cavage-http-signatures-12,
    causing `500 Internal Server Error` responses in inbox handlers.
    Now it correctly handles these fields as unquoted integers according
    to the specification.


Version 1.6.9
-------------

Released on August 25, 2025.

 -  Fixed a bug where ActivityPub Discovery failed to recognize XHTML
    self-closing `<link>` tags. The HTML/XHTML parser now correctly handles
    whitespace before the self-closing slash (`/>`), improving compatibility
    with XHTML documents that follow the self-closing tag format.


Version 1.6.8
-------------

Released on August 8, 2025.

 -  Fixed a critical authentication bypass vulnerability in the inbox handler
    that allowed unauthenticated attackers to impersonate any ActivityPub actor.
    The vulnerability occurred because activities were processed before
    verifying that the HTTP Signatures key belonged to the claimed actor.
    Now authentication verification is performed before activity processing to
    prevent actor impersonation attacks.  [[CVE-2025-54888]]


Version 1.6.7
-------------

Released on July 24, 2025.

 -  Fixed `doubleKnock()` to properly handle redirects with path-only `Location`
    headers by resolving them relative to the original request URL.
    [[#324] by Fabien O'Carroll]


Version 1.6.6
-------------

Released on July 15, 2025.

 -  Fixed `TypeError: unusable` error that occurred when `doubleKnock()`
    encountered redirects during HTTP signature retry attempts.
    [[#294], [#295]]


Version 1.6.5
-------------

Released on July 9, 2025.

 -  Added `"default"` export conditions to all package exports in
    *package.json* for improved Node.js compatibility.


Version 1.6.4
-------------

Released on July 2, 2025.

 -  Fixed HTTP signature verification to handle malformed RFC 9421 signatures
    gracefully instead of returning `500 Internal Server Error` responses.
    Malformed signatures now properly fail verification and return appropriate
    error responses.


Version 1.6.3
-------------

Released on June 30, 2025.

 -  Fixed JSON-LD serialization of the `Question.voters` property to correctly
    serialize as a plain number (e.g., `"votersCount": 123`) instead of as a
    typed literal object (e.g.,
    `"votersCount":{"type":"xsd:nonNegativeInteger", "@value":123}`).


Version 1.6.2
-------------

Released on June 19, 2025.

 -  Fixed compatibility issue with Mastodon servers running bleeding-edge
    versions with RFC 9421 implementation bugs. Extended double-knocking
    to retry with draft-cavage-http-signatures-12 on `5xx` errors as a temporary
    workaround for Mastodon's RFC 9421 implementation that returns
    `500 Internal Server Error`.


Version 1.6.1
-------------

Released on June 7, 2025.  Note that 1.6.0 was skipped due to a mistake in
the versioning.

 -  Added `Context.lookupWebFinger()` method to make WebFinger lookups
    accessible from the context.  [[#227]]

 -  Added `Context.federation` property to access the `Federation`
    object from the context.  [[#235]]

 -  Added `Context.clone()` method.  [[#237]]

 -  Introduced `FederationBuilder` for creating a federation instance with
    a builder pattern.

     -  Added `createFederationBuilder()` function.
     -  Added `Federatable` interface.
     -  Added `FederationBuilder` interface.
     -  Deprecated `CreateFederationOptions` interface.  Use `FederationOptions`
        interface.

 -  Added `Router.trailingSlashInsensitive` property.

 -  Added `Router.clone()` method.

 -  Implemented HTTP Message Signatures ([RFC 9421]) with [double-knocking].
    Currently, it only works with RSA-PKCS#1-v1.5.  [[#208]]

     -  Added `HttpMessageSignaturesSpec` type.
     -  Added `SignRequestOptions.spec` option.
     -  Added `SignRequestOptions.currentTime` option.
     -  Added `VerifyRequestOptions.spec` option.
     -  Added `GetAuthenticatedDocumentLoaderOptions.specDeterminer` option.
     -  Added `GetAuthenticatedDocumentLoaderOptions.traceProvider` option.
     -  Added `HttpMessageSignaturesSpecDeterminer` interface.
     -  Added `--first-knock` option to `fedify lookup` command.

 -  Fedify now supports [Cloudflare Workers].  [[#233]]

     -  Added `Federation.processQueuedTask()` method.  [[#242]]
     -  Added `Message` type.  [[#242]]
     -  Added `WorkersKvStore` class.  [[#241], [#242]]
     -  Added `WorkersMessageQueue` class.  [[#241], [#242]]

 -  The minimum supported version of Node.js is now 22.0.0.

[RFC 9421]: https://www.rfc-editor.org/rfc/rfc9421
[Cloudflare Workers]: https://workers.cloudflare.com/
[#208]: https://github.com/fedify-dev/fedify/issues/208
[#227]: https://github.com/fedify-dev/fedify/issues/227
[#233]: https://github.com/fedify-dev/fedify/issues/233
[#235]: https://github.com/fedify-dev/fedify/pull/235
[#237]: https://github.com/fedify-dev/fedify/pull/237
[#241]: https://github.com/fedify-dev/fedify/issues/241
[#242]: https://github.com/fedify-dev/fedify/pull/242


Version 1.5.9
-------------

Released on September 17, 2025.

 -  Improved the AT Protocol URI workaround to handle all DID methods and
    edge cases. The fix now properly percent-encodes any authority component
    in `at://` URIs, supporting `did:web`, `did:key`, and other DID methods
    beyond just `did:plc`. Also handles URIs without path components
    correctly.  [[#436]]


Version 1.5.8
-------------

Released on September 17, 2025.

 -  Added a temporary workaround for invalid AT Protocol URIs from BridgyFed.
    URIs like `at://did:plc:...` that violate RFC 3986 URI syntax are now
    automatically URL-encoded to `at://did%3Aplc%3A...` to prevent parsing
    failures when processing bridged Bluesky content.  [[#436]]


Version 1.5.7
-------------

Released on August 25, 2025.

 -  Fixed a bug where `verifyRequest()` function threw a `TypeError` when
    verifying HTTP Signatures with `created` or `expires` fields in
    the `Signature` header as defined in draft-cavage-http-signatures-12,
    causing `500 Internal Server Error` responses in inbox handlers.
    Now it correctly handles these fields as unquoted integers according
    to the specification.


Version 1.5.6
-------------

Released on August 25, 2025.

 -  Fixed a bug where ActivityPub Discovery failed to recognize XHTML
    self-closing `<link>` tags. The HTML/XHTML parser now correctly handles
    whitespace before the self-closing slash (`/>`), improving compatibility
    with XHTML documents that follow the self-closing tag format.


Version 1.5.5
-------------

Released on August 8, 2025.

 -  Fixed a critical authentication bypass vulnerability in the inbox handler
    that allowed unauthenticated attackers to impersonate any ActivityPub actor.
    The vulnerability occurred because activities were processed before
    verifying that the HTTP Signatures key belonged to the claimed actor.
    Now authentication verification is performed before activity processing to
    prevent actor impersonation attacks.  [[CVE-2025-54888]]


Version 1.5.4
-------------

Released on June 30, 2025.

 -  Fixed JSON-LD serialization of the `Question.voters` property to correctly
    serialize as a plain number (e.g., `"votersCount": 123`) instead of as a
    typed literal object (e.g.,
    `"votersCount":{"type":"xsd:nonNegativeInteger", "@value":123}`).


Version 1.5.3
-------------

Released on May 16, 2025.

 -  Fixed a bug where inbox handler had thrown a `jsonld.SyntaxError` which
    caused a `500 Internal Server Error` when the received activity had
    an invalid JSON-LD syntax.  Now it logs the error and responds with
    a `400 Bad Request` error instead.  [[#232]]

 -  The `exportJwk()` function now populates the `alg` property of a returned
    `JsonWebKey` object with `"Ed25519"` if the input key is an Ed25519 key.

[#232]: https://github.com/fedify-dev/fedify/issues/232


Version 1.5.2
-------------

Released on May 11, 2025.

 -  Fixed the `fedify init` command to install the correct version of
    *@fedify/express* package.  [[#230], [#231] by Emelia Smith]

 -  The `exportJwk()` function now populates the `alg` property of a returned
    `JsonWebKey` object with `"Ed25519"` if the input key is an Ed25519 key.

[#230]: https://github.com/fedify-dev/fedify/issues/230
[#231]: https://github.com/fedify-dev/fedify/pull/231


Version 1.5.1
-------------

Released on April 8, 2025.

 -  Activity Vocabulary API became to accept [RFC 3339] date-time strings
    without a timezone offset.  This is not a bug fix, but improves
    interoperability with some implementations that do not include a timezone
    offset in their date-time strings including WordPress.  [[#226]]

 -  Added the following default context to `Undo` class:

    ~~~~ json
    {
      "litepub": "http://litepub.social/ns#",
      "toot": "http://joinmastodon.org/ns#",
      "EmojiReact": "litepub:EmojiReact",
      "Emoji": "toot:Emoji"
    }
    ~~~~

[RFC 3339]: https://datatracker.ietf.org/doc/html/rfc3339
[#226]: https://github.com/fedify-dev/fedify/issues/226


Version 1.5.0
-------------

Released on March 28, 2025.

 -  Improved activity delivery performance with large audiences through
    a two-stage queuing system.  Sending activities to many recipients
    (e.g., accounts with many followers) is now significantly faster and uses
    less memory. [[#220]]

     -  Added `FederationQueueOptions.fanout` option.
     -  Changed the type of `FederationStartQueueOptions.queue` option to
        `"inbox" | "outbox" | "fanout" | undefined` (was
        `"inbox" | "outbox" | undefined`).
     -  Added `SendActivityOptions.fanout` option.
     -  Added OpenTelemetry instrumented span `activitypub.fanout`.
     -  The `ForwardActivityOptions` interface became a type alias of
        `Omit<SendActivityOptions, "fanout"> & { skipIfUnsigned: boolean }`,
        which is still compatible with the previous version.

 -  A `Federation` object now can have a canonical origin for web URLs and
    a canonical host for fediverse handles.  This affects the URLs constructed
    by `Context` objects, and the WebFinger responses.

     -  Added `CreateFederationOptions.origin` option.
     -  Added `FederationOrigin` interface.
     -  Added `Context.canonicalOrigin` property.

 -  Followers collection synchronization ([FEP-8fcf]) is now turned off by
    default.

     -  Added `SendActivityOptionsForCollection` interface.
     -  The type of
        `Context.sendActivity({ identifier: string } | { username: string } | { handle: string }, "followers", Activity)`
        overload's fourth parameter became
        `SendActivityOptionsForCollection | undefined` (was
        `SendActivityOptions | undefined`).

 -  Fedify now accepts PEM-PKCS#1 besides PEM-SPKI for RSA public keys.
    [[#209]]

     -  `CryptographicKey` now can contain a `publicKey` with a PEM-PKCS#1
        format (in addition to PEM-SPKI).
     -  Added `importPkcs1()` function.
     -  Added `importPem()` function.

 -  The `fetchKey()` function became to choose the public key of the actor
    if `keyId` has no fragment and the actor has only one public key.  [[#211]]

 -  Added an optional parameter with `GetSignedKeyOptions` type to
    the `RequestContext.getSignedKey()` method.

 -  Added `GetSignedKeyOptions` interface.

 -  Added an optional parameter with `GetKeyOwnerOptions` type to
    the `RequestContext.getSignedKeyOwner()` method.

 -  Deprecated the parameters of the `AuthorizePredicate` and
    `ObjectAuthorizePredicate` types to get the signed key and its owner
    in favor of the `RequestContext.getSignedKey()` and
    `RequestContext.getSignedKeyOwner()` methods.

     -  Deprecated the third parameter of the `AuthorizePredicate` type in favor
        of the `RequestContext.getSignedKey()` method.
     -  Deprecated the fourth parameter of the `AuthorizePredicate` type in
        favor of the `RequestContext.getSignedKeyOwner()` method.
     -  Deprecated the third parameter of the `ObjectAuthorizePredicate` type in
        favor of the `RequestContext.getSignedKey()` method.
     -  Deprecated the fourth parameter of the `ObjectAuthorizePredicate` type
        in favor of the `RequestContext.getSignedKeyOwner()` method.

 -  Added an optional method `enqueueMany()` to `MessageQueue` interface
    for sending multiple activities at once.

 -  Updated *@js-temporal/polyfill* to 0.5.0 for Node.js and Bun.  On Deno,
    there is no change because the polyfill is not used.

 -  Updated *uri-template-router* to 0.0.17 which fixes bundler errors on
    Rollup.  [[#221]]

 -  Improved error handling and logging for document loader when KV store
    operations fail.  [[#223] by Revath S Kumar]

 -  Fixed a bug of the `fedify inbox` command where it had failed to render
    the web interface when the `fedify` command was installed using
    `deno install` command from JSR.

 -  The web interface of the `fedify inbox` command was slightly redesigned:

     -  The Fedify logo with the cute dinosaur is now displayed at the top of
        the page.
     -  You can easily copy the fediverse handle of the ephemeral actor.

 -  Internalized the [multibase] package, which is obsolete and no longer
    maintained.  [[#127], [#215] by Fróði Karlsson]

 -  Added more log messages using the [LogTape] library.  Currently the below
    logger categories are used:

     -  `["fedify", "federation", "fanout"]`
     -  `["fedify", "federation", "object"]`

[FEP-8fcf]: https://w3id.org/fep/8fcf
[multibase]: https://github.com/multiformats/js-multibase
[LogTape]: https://github.com/dahlia/logtape
[#127]: https://github.com/fedify-dev/fedify/issues/127
[#209]: https://github.com/fedify-dev/fedify/issues/209
[#211]: https://github.com/fedify-dev/fedify/issues/211
[#215]: https://github.com/fedify-dev/fedify/pull/215
[#220]: https://github.com/fedify-dev/fedify/issues/220
[#221]: https://github.com/fedify-dev/fedify/issues/221
[#223]: https://github.com/fedify-dev/fedify/pull/223


Version 1.4.17
--------------

Released on September 17, 2025.

 -  Improved the AT Protocol URI workaround to handle all DID methods and
    edge cases. The fix now properly percent-encodes any authority component
    in `at://` URIs, supporting `did:web`, `did:key`, and other DID methods
    beyond just `did:plc`. Also handles URIs without path components
    correctly.  [[#436]]


Version 1.4.16
--------------

Released on September 17, 2025.

 -  Added a temporary workaround for invalid AT Protocol URIs from BridgyFed.
    URIs like `at://did:plc:...` that violate RFC 3986 URI syntax are now
    automatically URL-encoded to `at://did%3Aplc%3A...` to prevent parsing
    failures when processing bridged Bluesky content.  [[#436]]


Version 1.4.15
--------------

Released on August 25, 2025.

 -  Fixed a bug where `verifyRequest()` function threw a `TypeError` when
    verifying HTTP Signatures with `created` or `expires` fields in
    the `Signature` header as defined in draft-cavage-http-signatures-12,
    causing `500 Internal Server Error` responses in inbox handlers.
    Now it correctly handles these fields as unquoted integers according
    to the specification.


Version 1.4.14
--------------

Released on August 25, 2025.

 -  Fixed a bug where ActivityPub Discovery failed to recognize XHTML
    self-closing `<link>` tags. The HTML/XHTML parser now correctly handles
    whitespace before the self-closing slash (`/>`), improving compatibility
    with XHTML documents that follow the self-closing tag format.


Version 1.4.13
--------------

Released on August 8, 2025.

 -  Fixed a critical authentication bypass vulnerability in the inbox handler
    that allowed unauthenticated attackers to impersonate any ActivityPub actor.
    The vulnerability occurred because activities were processed before
    verifying that the HTTP Signatures key belonged to the claimed actor.
    Now authentication verification is performed before activity processing to
    prevent actor impersonation attacks.  [[CVE-2025-54888]]


Version 1.4.12
--------------

Released on June 30, 2025.

 -  Fixed JSON-LD serialization of the `Question.voters` property to correctly
    serialize as a plain number (e.g., `"votersCount": 123`) instead of as a
    typed literal object (e.g.,
    `"votersCount":{"type":"xsd:nonNegativeInteger", "@value":123}`).


Version 1.4.11
--------------

Released on May 16, 2025.

 -  Fixed a bug where inbox handler had thrown a `jsonld.SyntaxError` which
    caused a `500 Internal Server Error` when the received activity had
    an invalid JSON-LD syntax.  Now it logs the error and responds with
    a `400 Bad Request` error instead.  [[#232]]

 -  The `exportJwk()` function now populates the `alg` property of a returned
    `JsonWebKey` object with `"Ed25519"` if the input key is an Ed25519 key.


Version 1.4.10
--------------

Released on April 8, 2025.

 -  Activity Vocabulary API became to accept [RFC 3339] date-time strings
    without a timezone offset.  This is not a bug fix, but improves
    interoperability with some implementations that do not include a timezone
    offset in their date-time strings including WordPress.  [[#226]]

 -  Added the following default context to `Undo` class:

    ~~~~ json
    {
      "litepub": "http://litepub.social/ns#",
      "toot": "http://joinmastodon.org/ns#",
      "EmojiReact": "litepub:EmojiReact",
      "Emoji": "toot:Emoji"
    }
    ~~~~


Version 1.4.9
-------------

Released on March 26, 2025.

 -  Fixed a `TypeError` thrown by the followers collection dispatcher when
    the `base-url` parameter was provided.

 -  Fixed a `TypeError` thrown by the `signRequest()` function on Node.js.
    [[#222]]

[#222]: https://github.com/fedify-dev/fedify/issues/222


Version 1.4.8
-------------

Released on March 26, 2025.

 -  Fixed a bug where the `totalItems` property of `OrderedCollection`
    objects returned by followers collection dispatcher had been an incorrect
    value if a `base-url` parameter was provided.

 -  Fixed a bug where the `id` property of `OrderedCollection` and
    `OrderedCollectionPage` objects returned by followers collection dispatcher
    had been an incorrect value if a `base-url` parameter was provided.


Version 1.4.7
-------------

Released on March 20, 2025.

 -  Fixed a bug of WebFinger handler where it had failed to match
    `acct:` URIs with a host having a port number.
    [[#218], [#219] by Revath S Kumar]

 -  Fixed a server error thrown when an invalid URL was passed to the `base-url`
    parameter of the followers collection.  [[#217]]

[#217]: https://github.com/fedify-dev/fedify/issues/217
[#218]: https://github.com/fedify-dev/fedify/issues/218
[#219]: https://github.com/fedify-dev/fedify/pull/219


Version 1.4.6
-------------

Released on March 9, 2025.

 -  Fedify no more depends on `node:punycode` module, which is deprecated in
    Node.js.  Now it uses the built-in `node:url` module instead.
    [[#212], [#214] by Fróði Karlsson]

[#212]: https://github.com/fedify-dev/fedify/issues/212
[#214]: https://github.com/fedify-dev/fedify/pull/214


Version 1.4.5
-------------

Released on February 28, 2025.

 -  Made `fedify init` to install *@fedify/h3* 0.1.2 which is compatible with
    Fedify 1.0.0 or later versions when `--web-framework nitro` option is
    provided.  [[#213]]

 -  Fixed a bug where `fedify init` had failed to initialize a project with
    the `--runtime node --package-manager pnpm --web-framework nitro` option.
    [[#213]]

[#213]: https://github.com/fedify-dev/fedify/issues/213


Version 1.4.4
-------------

Released on February 25, 2025.

 -  Added the following default context to `Application`, `Group`,
    `Organization`, `Person`, and `Service` classes:

    ~~~~ json
    {
      "Emoji": "http://joinmastodon.org/ns#Emoji"
    }
    ~~~~


Version 1.4.3
-------------

Released on February 22, 2025.

 -  Added the following default contexts to `Follow`, `Undo`, and `Update`
    classes:

     -  <https://w3id.org/security/v1>
     -  <https://www.w3.org/ns/did/v1>
     -  <https://w3id.org/security/multikey/v1>


Version 1.4.2
-------------

Released on February 19, 2025.

 -  Fixed a bug where the `fedify init` command had failed to locate package
    managers on Windows.  [[#210]]

 -  The `fedify` command became aware of `FEDIFY_LOG_FILE` environment variable
    to log messages to a file.  If the variable is set, the command logs
    messages to the file specified by the variable.

[#210]: https://github.com/fedify-dev/fedify/issues/210


Version 1.4.1
-------------

Released on February 10, 2025.

 -  Fixed a bug with nested object hydration in Activity Vocabulary API where
    deeply nested properties (like `Object.getAttribution()` on
    `Activity.getObject()`) were't being properly hydrated during `toJsonLd()`
    calls. Previously, subsequent calls to `toJsonLd()` on nested objects could
    result in inconsistent JSON-LD output where nested objects remained as URLs
    instead of being fully expanded.


Version 1.4.0
-------------

Released on February 5, 2025.

 -  Document loader and context loader are now configurable with a factory
    function for more flexibility.

     -  Deprecated `CreateFederationOptions.documentLoader` option.
        Use `CreateFederationOptions.documentLoaderFactory` option instead.
     -  Deprecated `CreateFederationOptions.contextLoader` option.
        Use `CreateFederationOptions.contextLoaderFactory` option instead.
     -  Added `DocumentLoaderFactory` type.
     -  Added `DocumentLoaderFactoryOptions` interface.
     -  Added the second parameter with `DocumentLoaderFactoryOptions` type
        to `AuthenticatedDocumentLoaderFactory` type.
     -  `GetAuthenticatedDocumentLoaderOptions` interface became to extend
        `DocumentLoaderFactoryOptions` interface.
     -  Added a type parameter `TContextData` to `CreateFederationOptions`
        interface.
     -  Fedify now assigns a random-generated *http:*/*https:* URI to
        activities if these do not have explicit `id` properties.  This behavior
        can be disabled by excluding `autoIdAssigner()` from
        the `CreateFederationOptions.activityTransformers` option.

 -  Introduced `ActivityTransformer`s for adjusting outgoing activities
    before sending them so that some ActivityPub implementations with quirks
    are satisfied.

     -  Added `@fedify/fedify/compat` module.
     -  Added `ActivityTransformer` type.
     -  Added `autoIdAssigner()` function.
     -  Added `actorDehydrator()` function.
     -  Added `defaultActivityTransformers` constant.
     -  Added `CreateFederationOptions.activityTransformers` option.

 -  The `suppressError` option of Activity Vocabulary APIs,
    `traverseCollection()` function, and `Context.traverseCollection()` method
    now suppresses errors occurred JSON-LD processing.

 -  WebFinger responses are now customizable.  [[#3]]

     -  Added `ActorCallbackSetters.mapAlias()` method.
     -  Added `ActorAliasMapper` type.

 -  Added `Context.getNodeInfo()` method.  [[#203]]

 -  Added `shares` property to `Object` class in Activity Vocabulary API.

     -  Added `Object.sharesId` property.
     -  Added `Object.getShares()` method.
     -  `new Object()` constructor now accepts `shares` option.
     -  `Object.clone()` method now accepts `shares` option.

 -  Added `likes` property to `Object` class in Activity Vocabulary API.

     -  Added `Object.likesId` property.
     -  Added `Object.getLikes()` method.
     -  `new Object()` constructor now accepts `likes` option.
     -  `Object.clone()` method now accepts `likes` option.

 -  Added `emojiReactions` property to `Object` class in Activity Vocabulary
    API.

     -  Added `Object.emojiReactionsId` property
     -  Added `Object.getEmojiReactions()` method.
     -  `new Object()` constructor now accepts `emojiReactions` option.
     -  `Object.clone()` method now accepts `emojiReactions` option.

 -  Added `allowPrivateAddress` option to `LookupWebFingerOptions` interface.

 -  Added more log messages using the [LogTape] library.  Currently the below
    logger categories are used:

     -  `["fedify", "compat", "transformers"]`

 -  Added `-t`/`--traverse` option to the `fedify lookup` subcommand.  [[#195]]

 -  Added `-S`/`--suppress-errors` option to the `fedify lookup` subcommand.
    [[#195]]

[#3]: https://github.com/fedify-dev/fedify/issues/3
[#195]: https://github.com/fedify-dev/fedify/issues/195
[#203]: https://github.com/fedify-dev/fedify/issues/203


Version 1.3.24
--------------

Released on September 17, 2025.

 -  Improved the AT Protocol URI workaround to handle all DID methods and
    edge cases. The fix now properly percent-encodes any authority component
    in `at://` URIs, supporting `did:web`, `did:key`, and other DID methods
    beyond just `did:plc`. Also handles URIs without path components
    correctly.  [[#436]]


Version 1.3.23
--------------

Released on September 17, 2025.

 -  Added a temporary workaround for invalid AT Protocol URIs from BridgyFed.
    URIs like `at://did:plc:...` that violate RFC 3986 URI syntax are now
    automatically URL-encoded to `at://did%3Aplc%3A...` to prevent parsing
    failures when processing bridged Bluesky content.  [[#436]]


Version 1.3.22
--------------

Released on August 25, 2025.

 -  Fixed a bug where `verifyRequest()` function threw a `TypeError` when
    verifying HTTP Signatures with `created` or `expires` fields in
    the `Signature` header as defined in draft-cavage-http-signatures-12,
    causing `500 Internal Server Error` responses in inbox handlers.
    Now it correctly handles these fields as unquoted integers according
    to the specification.


Version 1.3.21
--------------

Released on August 25, 2025.

 -  Fixed a bug where ActivityPub Discovery failed to recognize XHTML
    self-closing `<link>` tags. The HTML/XHTML parser now correctly handles
    whitespace before the self-closing slash (`/>`), improving compatibility
    with XHTML documents that follow the self-closing tag format.


Version 1.3.20
--------------

Released on August 8, 2025.

 -  Fixed a critical authentication bypass vulnerability in the inbox handler
    that allowed unauthenticated attackers to impersonate any ActivityPub actor.
    The vulnerability occurred because activities were processed before
    verifying that the HTTP Signatures key belonged to the claimed actor.
    Now authentication verification is performed before activity processing to
    prevent actor impersonation attacks.  [[CVE-2025-54888]]


Version 1.3.19
--------------

Released on June 30, 2025.

 -  Fixed JSON-LD serialization of the `Question.voters` property to correctly
    serialize as a plain number (e.g., `"votersCount": 123`) instead of as a
    typed literal object (e.g.,
    `"votersCount":{"type":"xsd:nonNegativeInteger", "@value":123}`).


Version 1.3.18
--------------

Released on May 16, 2025.

 -  Fixed a bug where inbox handler had thrown a `jsonld.SyntaxError` which
    caused a `500 Internal Server Error` when the received activity had
    an invalid JSON-LD syntax.  Now it logs the error and responds with
    a `400 Bad Request` error instead.  [[#232]]

 -  The `exportJwk()` function now populates the `alg` property of a returned
    `JsonWebKey` object with `"Ed25519"` if the input key is an Ed25519 key.


Version 1.3.17
--------------

Released on April 8, 2025.

 -  Activity Vocabulary API became to accept [RFC 3339] date-time strings
    without a timezone offset.  This is not a bug fix, but improves
    interoperability with some implementations that do not include a timezone
    offset in their date-time strings including WordPress.  [[#226]]

 -  Added the following default context to `Undo` class:

    ~~~~ json
    {
      "litepub": "http://litepub.social/ns#",
      "toot": "http://joinmastodon.org/ns#",
      "EmojiReact": "litepub:EmojiReact",
      "Emoji": "toot:Emoji"
    }
    ~~~~


Version 1.3.16
--------------

Released on March 26, 2025.

 -  Fixed a `TypeError` thrown by the followers collection dispatcher when
    the `base-url` parameter was provided.

 -  Fixed a `TypeError` thrown by the `signRequest()` function on Node.js.
    [[#222]]


Version 1.3.15
--------------

Released on March 26, 2025.

 -  Fixed a bug where the `totalItems` property of `OrderedCollection`
    objects returned by followers collection dispatcher had been an incorrect
    value if a `base-url` parameter was provided.

 -  Fixed a bug where the `id` property of `OrderedCollection` and
    `OrderedCollectionPage` objects returned by followers collection dispatcher
    had been an incorrect value if a `base-url` parameter was provided.


Version 1.3.14
--------------

Released on March 20, 2025.

 -  Fixed a bug of WebFinger handler where it had failed to match
    `acct:` URIs with a host having a port number.
    [[#218], [#219] by Revath S Kumar]

 -  Fixed a server error thrown when an invalid URL was passed to the `base-url`
    parameter of the followers collection.  [[#217]]


Version 1.3.13
--------------

Released on March 9, 2025.

 -  Fedify no more depends on `node:punycode` module, which is deprecated in
    Node.js.  Now it uses the built-in `node:url` module instead.
    [[#212], [#214] by Fróði Karlsson]


Version 1.3.12
--------------

Released on February 28, 2025.

 -  Made `fedify init` to install *@fedify/h3* 0.1.2 which is compatible with
    Fedify 1.0.0 or later versions when `--web-framework nitro` option is
    provided.  [[#213]]

 -  Fixed a bug where `fedify init` had failed to initialize a project with
    the `--runtime node --package-manager pnpm --web-framework nitro` option.
    [[#213]]


Version 1.3.11
--------------

Released on February 25, 2025.

 -  Added the following default context to `Application`, `Group`,
    `Organization`, `Person`, and `Service` classes:

    ~~~~ json
    {
      "Emoji": "http://joinmastodon.org/ns#Emoji"
    }
    ~~~~


Version 1.3.10
--------------

Released on February 22, 2025.

 -  Added the following default contexts to `Follow`, `Undo`, and `Update`
    classes:

     -  <https://w3id.org/security/v1>
     -  <https://www.w3.org/ns/did/v1>
     -  <https://w3id.org/security/multikey/v1>


Version 1.3.9
-------------

Released on February 19, 2025.

 -  Fixed a bug where the `fedify init` command had failed to locate package
    managers on Windows.  [[#210]]

 -  The `fedify` command became aware of `FEDIFY_LOG_FILE` environment variable
    to log messages to a file.  If the variable is set, the command logs
    messages to the file specified by the variable.


Version 1.3.8
-------------

Released on February 10, 2025.

 -  Fixed a bug with nested object hydration in Activity Vocabulary API where
    deeply nested properties (like `Object.getAttribution()` on
    `Activity.getObject()`) were't being properly hydrated during `toJsonLd()`
    calls. Previously, subsequent calls to `toJsonLd()` on nested objects could
    result in inconsistent JSON-LD output where nested objects remained as URLs
    instead of being fully expanded.


Version 1.3.7
-------------

Released on February 1, 2025.

 -  Updated [LogTape] to version 0.8.1, which fixes a bug where `lowestLevel`
    option had incorrectly behaved.


Version 1.3.6
-------------

Released on January 31, 2025.

 -  Fixed a bug where `getUserAgent()` function had returned a `User-Agent`
    string with a wrong JavaScript runtime name on Node.js.  [[#203]]


Version 1.3.5
-------------

Released on January 21, 2025.

 -  Fixed a bug where `CreateFederationOptions.allowPrivateAddress` option had
    been ignored by the `Context.lookupObject()` method when it had taken
    a fediverse handle.

 -  The `lookupWebFinger()` function became to silently return `null` when
    it fails to fetch the WebFinger document due to accessing a private network
    address, instead of throwing a `UrlError`.


Version 1.3.4
-------------

Released on January 21, 2025.

 -  Fixed several security vulnerabilities of the `lookupWebFinger()` function.
    [[CVE-2025-23221]]

     -  Fixed a security vulnerability where the `lookupWebFinger()` function
        had followed the infinite number of redirects, which could lead to
        a denial of service attack.  Now it follows up to 5 redirects.

     -  Fixed a security vulnerability where the `lookupWebFinger()` function
        had followed the redirects to other than the HTTP/HTTPS schemes, which
        could lead to a security breach.  Now it follows only the same scheme
        as the original request.

     -  Fixed a security vulnerability where the `lookupWebFinger()` function
        had followed the redirects to the private network addresses, which
        could lead to a SSRF attack.  Now it follows only the public network
        addresses.

[CVE-2025-23221]: https://github.com/fedify-dev/fedify/security/advisories/GHSA-c59p-wq67-24wx


Version 1.3.3
-------------

Released on December 30, 2024.

 -  The `fetchDocumentLoader()` function now preloads the following JSON-LD
    context: <https://gotosocial.org/ns>.


Version 1.3.2
-------------

Released on December 18, 2024.

 -  Fixed the default document loader to handle the `Link` header with
    incorrect syntax.  [[#196]]

[#196]: https://github.com/fedify-dev/fedify/issues/196


Version 1.3.1
-------------

Released on December 11, 2024.

 -  Fixed idempotence check in inbox listeners to ensure activities for
    different origins are processed correctly.


Version 1.3.0
-------------

Released on November 30, 2024.

 -  `MessageQueue`s now can be differently configured for incoming and outgoing
    activities.

     -  Changed the type of `CreateFederationOptions.queue` option to
        `FederationQueueOptions | MessageQueue | undefined` (was
        `MessageQueue | undefined`).
     -  Added `FederationQueueOptions` interface.
     -  Added `FederationStartQueueOptions.queue` option.

 -  Fedify now makes HTTP requests with the proper `User-Agent` header. [[#162]]

     -  Added `getUserAgent()` function.
     -  Added `GetUserAgentOptions` interface.
     -  Added `getDocumentLoader()` function.
     -  Added `GetDocumentLoaderOptions` interface.
     -  The type of `getAuthenticatedDocumentLoader()` function's second
        parameter became `GetAuthenticatedDocumentLoaderOptions | undefined`
        (was `boolean | undefined`).
     -  Added `GetAuthenticatedDocumentLoaderOptions` interface.
     -  Deprecated `fetchDocumentLoader()` function.
     -  Added `LookupObjectOptions.userAgent` option.
     -  Added the type of `getActorHandle()` function's second parameter became
        `GetActorHandleOptions | undefined` (was
        `NormalizeActorHandleOptions | undefined`).
     -  Added `GetActorHandleOptions` interface.
     -  Added the optional second parameter to `lookupWebFinger()` function.
     -  Added `LookupWebFingerOptions` interface.
     -  Added `GetNodeInfoOptions.userAgent` option.
     -  Added `-u`/`--user-agent` option to `fedify lookup` subcommand.
     -  Added `-u`/`--user-agent` option to `fedify node` subcommand.

 -  Fedify now caches unavailable keys of remote actors as well to avoid
    trying fetching the same unavailable key multiple times.

     -  The return type of the `KeyCache.get()` method became
        `Promise<CryptographicKey | MultiKey | null | undefined>` (was
        `Promise<CryptographicKey | MultiKey | null>`).
     -  The type of the `KeyCache.set()` method's second parameter became
        `CryptographicKey | MultiKey | null` (was
        `CryptographicKey | MultiKey`).
     -  Added `fetchKey()` function.
     -  Added `FetchKeyOptions` interface.
     -  Added `FetchKeyResult` interface.

 -  The `Router` now provide the matched route's URI template besides the name.

     -  The return type of `Router.route()` method became
        `RouterRouteResult | null` (was
        `{ name: string; values: Record<string, string> } | null`).
     -  Added `RouterRouteResult` interface.

 -  Added `getTypeId()` function.

 -  `Context.sendActivity()` and `InboxContext.forwardActivity()` methods now
    reject when they fail to enqueue the task.  [[#192]]

 -  Fedify now allows you to manually route an `Activity` to the corresponding
    inbox listener.  [[#193]]

     -  Added `Context.routeActivity()` method.
     -  Added `RouteActivityOptions` interface.

 -  `Object.toJsonLd()` without any `format` option now returns its original
    JSON-LD object even if it not created from `Object.fromJsonLd()` but it is
    returned from another `Object`'s `get*()` method.

 -  Fedify now supports OpenTelemetry for tracing.  [[#170]]

     -  Added `Context.tracerProvider` property.

     -  Added `CreateFederationOptions.tracerProvider` option.

     -  Added `LookupWebFingerOptions.tracerProvider` option.

     -  Added `LookupObjectOptions.tracerProvider` option.

     -  Added `GetActorHandleOptions.tracerProvider` option.

     -  Added `VerifyRequestOptions.tracerProvider` option.

     -  Added `SignRequestOptions` interface.

     -  Added the optional fourth parameter to `signRequest()` function.

     -  Added `VerifyProofOptions.tracerProvider` option.

     -  Added `VerifyObjectOptions.tracerProvider` option.

     -  Added `SignObjectOptions.tracerProvider` option.

     -  Added `VerifySignatureOptions.tracerProvider` option.

     -  Added `VerifyJsonLdOptions.tracerProvider` option.

     -  Added `SignJsonLdOptions.tracerProvider` option.

     -  Added `DoesActorOwnKeyOptions.tracerProvider` option.

     -  Added `GetKeyOwnerOptions.tracerProvider` option.

     -  Added `tracerProvider` option to the following Activity Vocabulary APIs:

         -  The second parameters of constructors.
         -  The second parameters of `fromJsonLd()` static methods.
         -  The second parameters of `get*()` methods.

 -  Added `@fedify/fedify/x/sveltekit` module for integrating with [SvelteKit]
    hook.  [[#171], [#183] by Jiyu Park]

     -  Added `fedifyHook()` function.

 -  The scaffold project generated by `fedify init` command now enables
    tracing data into log messages.

 -  Let the `fedify lookup` command take multiple arguments.
    [[#173], [#186] by PGD]

[SvelteKit]: https://kit.svelte.dev/
[#162]: https://github.com/fedify-dev/fedify/issues/162
[#170]: https://github.com/fedify-dev/fedify/issues/170
[#171]: https://github.com/fedify-dev/fedify/issues/171
[#173]: https://github.com/fedify-dev/fedify/issues/173
[#183]: https://github.com/fedify-dev/fedify/pull/183
[#186]: https://github.com/fedify-dev/fedify/pull/186
[#192]: https://github.com/fedify-dev/fedify/issues/192
[#193]: https://github.com/fedify-dev/fedify/issues/193


Version 1.2.27
--------------

Released on September 17, 2025.

 -  Improved the AT Protocol URI workaround to handle all DID methods and
    edge cases. The fix now properly percent-encodes any authority component
    in `at://` URIs, supporting `did:web`, `did:key`, and other DID methods
    beyond just `did:plc`. Also handles URIs without path components
    correctly.  [[#436]]


Version 1.2.26
--------------

Released on September 17, 2025.

 -  Added a temporary workaround for invalid AT Protocol URIs from BridgyFed.
    URIs like `at://did:plc:...` that violate RFC 3986 URI syntax are now
    automatically URL-encoded to `at://did%3Aplc%3A...` to prevent parsing
    failures when processing bridged Bluesky content.  [[#436]]


Version 1.2.25
--------------

Released on August 25, 2025.

 -  Fixed a bug where `verifyRequest()` function threw a `TypeError` when
    verifying HTTP Signatures with `created` or `expires` fields in
    the `Signature` header as defined in draft-cavage-http-signatures-12,
    causing `500 Internal Server Error` responses in inbox handlers.
    Now it correctly handles these fields as unquoted integers according
    to the specification.


Version 1.2.24
--------------

Released on August 25, 2025.

 -  Fixed a bug where ActivityPub Discovery failed to recognize XHTML
    self-closing `<link>` tags. The HTML/XHTML parser now correctly handles
    whitespace before the self-closing slash (`/>`), improving compatibility
    with XHTML documents that follow the self-closing tag format.


Version 1.2.23
--------------

Released on June 30, 2025.

 -  Fixed JSON-LD serialization of the `Question.voters` property to correctly
    serialize as a plain number (e.g., `"votersCount": 123`) instead of as a
    typed literal object (e.g.,
    `"votersCount":{"type":"xsd:nonNegativeInteger", "@value":123}`).


Version 1.2.22
--------------

Released on May 16, 2025.

 -  Fixed a bug where inbox handler had thrown a `jsonld.SyntaxError` which
    caused a `500 Internal Server Error` when the received activity had
    an invalid JSON-LD syntax.  Now it logs the error and responds with
    a `400 Bad Request` error instead.  [[#232]]

 -  The `exportJwk()` function now populates the `alg` property of a returned
    `JsonWebKey` object with `"Ed25519"` if the input key is an Ed25519 key.


Version 1.2.21
--------------

Released on April 8, 2025.

 -  Activity Vocabulary API became to accept [RFC 3339] date-time strings
    without a timezone offset.  This is not a bug fix, but improves
    interoperability with some implementations that do not include a timezone
    offset in their date-time strings including WordPress.  [[#226]]

 -  Added the following default context to `Undo` class:

    ~~~~ json
    {
      "litepub": "http://litepub.social/ns#",
      "toot": "http://joinmastodon.org/ns#",
      "EmojiReact": "litepub:EmojiReact",
      "Emoji": "toot:Emoji"
    }
    ~~~~


Version 1.2.20
--------------

Released on March 26, 2025.

 -  Fixed a `TypeError` thrown by the followers collection dispatcher when
    the `base-url` parameter was provided.
 -  Fixed a `TypeError` thrown by the `signRequest()` function on Node.js.
    [[#222]]


Version 1.2.19
--------------

Released on March 26, 2025.

 -  Fixed a bug where the `totalItems` property of `OrderedCollection`
    objects returned by followers collection dispatcher had been an incorrect
    value if a `base-url` parameter was provided.

 -  Fixed a bug where the `id` property of `OrderedCollection` and
    `OrderedCollectionPage` objects returned by followers collection dispatcher
    had been an incorrect value if a `base-url` parameter was provided.


Version 1.2.18
--------------

Released on March 20, 2025.

 -  Fixed a bug of WebFinger handler where it had failed to match
    `acct:` URIs with a host having a port number.
    [[#218], [#219] by Revath S Kumar]

 -  Fixed a server error thrown when an invalid URL was passed to the `base-url`
    parameter of the followers collection.  [[#217]]


Version 1.2.17
--------------

Released on March 9, 2025.

 -  Fedify no more depends on `node:punycode` module, which is deprecated in
    Node.js.  Now it uses the built-in `node:url` module instead.
    [[#212], [#214] by Fróði Karlsson]


Version 1.2.16
--------------

Released on February 28, 2025.

 -  Made `fedify init` to install *@fedify/h3* 0.1.2 which is compatible with
    Fedify 1.0.0 or later versions when `--web-framework nitro` option is
    provided.  [[#213]]

 -  Fixed a bug where `fedify init` had failed to initialize a project with
    the `--runtime node --package-manager pnpm --web-framework nitro` option.
    [[#213]]

 -  Made `fedify init` to install *@logtape/logtape* 0.7.2 which is the version
    used in Fedify 1.2.x.


Version 1.2.15
--------------

Released on February 25, 2025.

 -  Added the following default context to `Application`, `Group`,
    `Organization`, `Person`, and `Service` classes:

    ~~~~ json
    {
      "Emoji": "http://joinmastodon.org/ns#Emoji"
    }
    ~~~~


Version 1.2.14
--------------

Released on February 22, 2025.

 -  Added the following default contexts to `Follow`, `Undo`, and `Update`
    classes:

     -  <https://w3id.org/security/v1>
     -  <https://www.w3.org/ns/did/v1>
     -  <https://w3id.org/security/multikey/v1>


Version 1.2.13
--------------

Released on February 19, 2025.

 -  Fixed a bug where the `fedify init` command had failed to locate package
    managers on Windows.  [[#210]]

 -  The `fedify` command became aware of `FEDIFY_LOG_FILE` environment variable
    to log messages to a file.  If the variable is set, the command logs
    messages to the file specified by the variable.


Version 1.2.12
--------------

Released on February 10, 2025.

 -  Fixed a bug with nested object hydration in Activity Vocabulary API where
    deeply nested properties (like `Object.getAttribution()` on
    `Activity.getObject()`) were't being properly hydrated during `toJsonLd()`
    calls. Previously, subsequent calls to `toJsonLd()` on nested objects could
    result in inconsistent JSON-LD output where nested objects remained as URLs
    instead of being fully expanded.


Version 1.2.11
--------------

Released on January 21, 2025.

 -  Fixed several security vulnerabilities of the `lookupWebFinger()` function.
    [[CVE-2025-23221]]

     -  Fixed a security vulnerability where the `lookupWebFinger()` function
        had followed the infinite number of redirects, which could lead to
        a denial of service attack.  Now it follows up to 5 redirects.

     -  Fixed a security vulnerability where the `lookupWebFinger()` function
        had followed the redirects to other than the HTTP/HTTPS schemes, which
        could lead to a security breach.  Now it follows only the same scheme
        as the original request.

     -  Fixed a security vulnerability where the `lookupWebFinger()` function
        had followed the redirects to the private network addresses, which
        could lead to a SSRF attack.  Now it follows only the public network
        addresses.


Version 1.2.10
--------------

Released on December 18, 2024.

 -  Fixed the default document loader to handle the `Link` header with
    incorrect syntax.  [[#196]]


Version 1.2.9
-------------

Released on December 11, 2024.

 -  Fixed idempotence check in inbox listeners to ensure activities for
    different origins are processed correctly.


Version 1.2.8
-------------

Released on November 23, 2024.

 -  Fixed warnings from the `fedify inbox` command.
    [[#177], [#181] by WinterHana]
 -  Fixed `ShikiError` on the `fedify inbox` command rendering web interface.
    [[#178], [#185] by Heesun Jung]
 -  Fixed text overflow of the `fedify inbox` command's web log view.
    [[#180], [#188] by Lim Kyunghee]

[#177]: https://github.com/fedify-dev/fedify/issues/177
[#178]: https://github.com/fedify-dev/fedify/issues/178
[#180]: https://github.com/fedify-dev/fedify/issues/180
[#181]: https://github.com/fedify-dev/fedify/pull/181
[#185]: https://github.com/fedify-dev/fedify/pull/185
[#188]: https://github.com/fedify-dev/fedify/pull/188


Version 1.2.7
-------------

Released on November 22, 2024.

 -  Fixed a bug where `lookupWebFinger()` function had thrown a `TypeError`
    when the *.well-known/webfinger* redirects to a relative URI.  [[#166]]

[#166]: https://github.com/fedify-dev/fedify/issues/166


Version 1.2.6
-------------

Released on November 19, 2024.

 -  Fix a bug where `Actor`'s `inbox` and `outbox` properties had not been
    able to be set to an `OrderedCollectionPage` object, even though it is
    a subtype of `OrderedCollection` according to Activity Vocabulary
    specification.  [[#165]]

     -  The type of `Application()` constructor's `inbox` and `outbox` options
        is now `OrderedCollection | OrderedCollectionPage | null | undefined`
        (was `OrderedCollection | null | undefined`).
     -  The type of `Application.clone()` method's `inbox` and `outbox` options
        is now `OrderedCollection | OrderedCollectionPage | null | undefined`
        (was `OrderedCollection | null | undefined`).
     -  The return type of `Application.getInbox()` and
        `Application.getOutbox()` methods is now
        `OrderedCollection | OrderedCollectionPage | null` (was
        `OrderedCollection | null`).
     -  The type of `Group()` constructor's `inbox` and `outbox` options is
        now `OrderedCollection | OrderedCollectionPage | null | undefined` (was
        `OrderedCollection | null | undefined`).
     -  The type of `Group.clone()` method's `inbox` and `outbox` options is
        now `OrderedCollection | OrderedCollectionPage | null | undefined` (was
        `OrderedCollection | null | undefined`).
     -  The return type of `Group.getInbox()` and `Group.getOutbox()` methods
        is now `OrderedCollection | OrderedCollectionPage | null` (was
        `OrderedCollection | null`).
     -  The type of `Organization()` constructor's `inbox` and `outbox` options
        is now `OrderedCollection | OrderedCollectionPage | null | undefined`
        (was `OrderedCollection | null | undefined`).
     -  The type of `Organization.clone()` method's `inbox` and `outbox` options
        is now `OrderedCollection | OrderedCollectionPage | null | undefined`
        (was `OrderedCollection | null | undefined`).
     -  The return type of `Organization.getInbox()` and
        `Organization.getOutbox()` methods is now
        `OrderedCollection | OrderedCollectionPage | null` (was
        `OrderedCollection | null`).
     -  The type of `Person()` constructor's `inbox` and `outbox` options is
        now `OrderedCollection | OrderedCollectionPage | null | undefined` (was
        `OrderedCollection | null | undefined`).
     -  The type of `Person.clone()` method's `inbox` and `outbox` options is
        now `OrderedCollection | OrderedCollectionPage | null | undefined` (was
        `OrderedCollection | null | undefined`).
     -  The return type of `Person.getInbox()` and `Person.getOutbox()` methods
        is now `OrderedCollection | OrderedCollectionPage | null` (was
        `OrderedCollection | null`).
     -  The type of `Service()` constructor's `inbox` and `outbox` options is
        now `OrderedCollection | OrderedCollectionPage | null | undefined` (was
        `OrderedCollection | null | undefined`).
     -  The type of `Service.clone()` method's `inbox` and `outbox` options is
        now `OrderedCollection | OrderedCollectionPage | null | undefined` (was
        `OrderedCollection | null | undefined`).
     -  The return type of `Service.getInbox()` and `Service.getOutbox()`
        methods is now `OrderedCollection | OrderedCollectionPage | null` (was
        `OrderedCollection | null`).

[#165]: https://github.com/fedify-dev/fedify/issues/165


Version 1.2.5
-------------

Released on November 14, 2024.

 -  Suppressed a `TypeError` with a message <q>unusable</q> due to Node.js's
    mysterious behavior.  [[#159]]

     -  The `verifyRequest()` function no longer throws a `TypeError`
        when a given `Request` object's body is already consumed or locked.
        Instead, it logs an error message to the `["fedify", "sig", "http"]`
        logger category and returns `null`.
     -  The `Federation.fetch()` method no longer throws a `TypeError`
        when a given `Request` object's body is already consumed or locked.
        Instead, it logs an error message to the
        `["fedify", "federation", "inbox"]` logger category and responds with a
        `500 Internal Server Error`.

[#159]: https://github.com/fedify-dev/fedify/issues/159


Version 1.2.4
-------------

Released on November 12, 2024.

 -  Fixed a bug where default document loaders had thrown a `TypeError`
    with a message <q>Body is unusable: Body has already been read</q> or
    <q>Body already consumed</q> when the content type of the response was
    an HTML document and there's no link to a JSON-LD document.

 -  Fixed a bug where `verifySignature()` and `verifyJsonLd()` functions
    sometimes had thrown a `jsonld.ValidationError` error.  Now such errors
    are caught and logged as warnings, and the signature to verify is considered
    as invalid.


Version 1.2.3
-------------

Released on November 6, 2024.

 -  The `fedify node` subcommand now can recognize multiple values of
    the `rel` attribute in the `<link>` HTML elements.


Version 1.2.2
-------------

Released on November 1, 2024.

 -  Handle connection errors (rather than HTTP errors) in
    the `Context.sendActivity()` method.

 -  Support the `fedify` command on Windows on ARM64 via x64 emulation.
    [[#160]]

[#160]: https://github.com/fedify-dev/fedify/issues/160


Version 1.2.1
-------------

Released on October 31, 2024.

 -  Now `fedify node` command can render the node's favicon with
    `image/vnd.microsoft.icon` or `image/x-icon` format.


Version 1.2.0
-------------

Released on October 31, 2024.

 -  Added `InboxContext.recipient` property.

 -  Added NodeInfo client functions.

     -  Added `getNodeInfo()` function.
     -  Added `GetNodeInfoOptions` interface.
     -  Added `parseNodeInfo()` function.
     -  Added `ParseNodeInfoOptions` interface.

 -  Re-exported Semantic Versioning-related types and functions:

     -  Added `SemVer` type.
     -  Added `formatSemVer()` function.
     -  Added `parseSemVer()` function.

 -  Added `followedMessage` property to `Actor` type in Activity Vocabulary API.

     -  Added `Application.followedMessage` property.
     -  `new Application()` constructor now accepts `followedMessage` option.
     -  `Application.clone()` method now accepts `followedMessage` option.
     -  Added `Group.followedMessage` property.
     -  `new Group()` constructor now accepts `followedMessage` option.
     -  `Group.clone()` method now accepts `followedMessage` option.
     -  Added `Organization.followedMessage` property.
     -  `new Organization()` constructor now accepts `followedMessage` option.
     -  `Organization.clone()` method now accepts `followedMessage` option.
     -  Added `Person.followedMessage` property.
     -  `new Person()` constructor now accepts `followedMessage` option.
     -  `Person.clone()` method now accepts `followedMessage` option.
     -  Added `Service.followedMessage` property.
     -  `new Service()` constructor now accepts `followedMessage` option.
     -  `Service.clone()` method now accepts `followedMessage` option.

 -  Log messages now can be traced using [LogTape]'s [implicit contexts].
    [[#118]]

 -  Added options for an AMQP driver to `fedify init` command.

     -  Added `amqp` value to the `-q`/`--message-queue` option of
        the `fedify init` command.

 -  Added `fedify node` subcommand.

 -  Added more log messages using the [LogTape] library.  Currently the below
    logger categories are used:

     -  `["fedify", "nodeinfo", "client"]`

[implicit contexts]: https://logtape.org/manual/contexts#implicit-contexts
[#118]: https://github.com/fedify-dev/fedify/issues/118


Version 1.1.27
--------------

Released on September 17, 2025.

 -  Improved the AT Protocol URI workaround to handle all DID methods and
    edge cases. The fix now properly percent-encodes any authority component
    in `at://` URIs, supporting `did:web`, `did:key`, and other DID methods
    beyond just `did:plc`. Also handles URIs without path components
    correctly.  [[#436]]


Version 1.1.26
--------------

Released on September 17, 2025.

 -  Added a temporary workaround for invalid AT Protocol URIs from BridgyFed.
    URIs like `at://did:plc:...` that violate RFC 3986 URI syntax are now
    automatically URL-encoded to `at://did%3Aplc%3A...` to prevent parsing
    failures when processing bridged Bluesky content.  [[#436]]


Version 1.1.25
--------------

Released on August 25, 2025.

 -  Fixed a bug where `verifyRequest()` function threw a `TypeError` when
    verifying HTTP Signatures with `created` or `expires` fields in
    the `Signature` header as defined in draft-cavage-http-signatures-12,
    causing `500 Internal Server Error` responses in inbox handlers.
    Now it correctly handles these fields as unquoted integers according
    to the specification.


Version 1.1.24
--------------

Released on August 25, 2025.

 -  Fixed a bug where ActivityPub Discovery failed to recognize XHTML
    self-closing `<link>` tags. The HTML/XHTML parser now correctly handles
    whitespace before the self-closing slash (`/>`), improving compatibility
    with XHTML documents that follow the self-closing tag format.


Version 1.1.23
--------------

Released on June 30, 2025.

 -  Fixed JSON-LD serialization of the `Question.voters` property to correctly
    serialize as a plain number (e.g., `"votersCount": 123`) instead of as a
    typed literal object (e.g.,
    `"votersCount":{"type":"xsd:nonNegativeInteger", "@value":123}`).


Version 1.1.22
--------------

Released on May 16, 2025.

 -  Fixed a bug where inbox handler had thrown a `jsonld.SyntaxError` which
    caused a `500 Internal Server Error` when the received activity had
    an invalid JSON-LD syntax.  Now it logs the error and responds with
    a `400 Bad Request` error instead.  [[#232]]

 -  The `exportJwk()` function now populates the `alg` property of a returned
    `JsonWebKey` object with `"Ed25519"` if the input key is an Ed25519 key.


Version 1.1.21
--------------

Released on April 8, 2025.

 -  Activity Vocabulary API became to accept [RFC 3339] date-time strings
    without a timezone offset.  This is not a bug fix, but improves
    interoperability with some implementations that do not include a timezone
    offset in their date-time strings including WordPress.  [[#226]]

 -  Added the following default context to `Undo` class:

    ~~~~ json
    {
      "litepub": "http://litepub.social/ns#",
      "toot": "http://joinmastodon.org/ns#",
      "EmojiReact": "litepub:EmojiReact",
      "Emoji": "toot:Emoji"
    }
    ~~~~


Version 1.1.20
--------------

Released on March 26, 2025.

 -  Fixed a `TypeError` thrown by the followers collection dispatcher when
    the `base-url` parameter was provided.
 -  Fixed a `TypeError` thrown by the `signRequest()` function on Node.js.
    [[#222]]


Version 1.1.19
--------------

Released on March 26, 2025.

 -  Fixed a bug where the `totalItems` property of `OrderedCollection`
    objects returned by followers collection dispatcher had been an incorrect
    value if a `base-url` parameter was provided.

 -  Fixed a bug where the `id` property of `OrderedCollection` and
    `OrderedCollectionPage` objects returned by followers collection dispatcher
    had been an incorrect value if a `base-url` parameter was provided.


Version 1.1.18
--------------

Released on March 20, 2025.

 -  Fixed a bug of WebFinger handler where it had failed to match
    `acct:` URIs with a host having a port number.
    [[#218], [#219] by Revath S Kumar]

 -  Fixed a server error thrown when an invalid URL was passed to the `base-url`
    parameter of the followers collection.  [[#217]]


Version 1.1.17
--------------

Released on March 9, 2025.

 -  Fedify no more depends on `node:punycode` module, which is deprecated in
    Node.js.  Now it uses the built-in `node:url` module instead.
    [[#212], [#214] by Fróði Karlsson]


Version 1.1.16
--------------

Released on February 28, 2025.

 -  Made `fedify init` to install *@fedify/h3* 0.1.2 which is compatible with
    Fedify 1.0.0 or later versions when `--web-framework nitro` option is
    provided.  [[#213]]

 -  Fixed a bug where `fedify init` had failed to initialize a project with
    the `--runtime node --package-manager pnpm --web-framework nitro` option.
    [[#213]]

 -  Made `fedify init` to install *@logtape/logtape* 0.6.5 which is the version
    used in Fedify 1.1.x.


Version 1.1.15
--------------

Released on February 25, 2025.

 -  Added the following default context to `Application`, `Group`,
    `Organization`, `Person`, and `Service` classes:

    ~~~~ json
    {
      "Emoji": "http://joinmastodon.org/ns#Emoji"
    }
    ~~~~


Version 1.1.14
--------------

Released on February 22, 2025.

 -  Added the following default contexts to `Follow`, `Undo`, and `Update`
    classes:

     -  <https://w3id.org/security/v1>
     -  <https://www.w3.org/ns/did/v1>
     -  <https://w3id.org/security/multikey/v1>


Version 1.1.13
--------------

Released on February 19, 2025.

 -  Fixed a bug where the `fedify init` command had failed to locate package
    managers on Windows.  [[#210]]

 -  The `fedify` command became aware of `FEDIFY_LOG_FILE` environment variable
    to log messages to a file.  If the variable is set, the command logs
    messages to the file specified by the variable.


Version 1.1.12
--------------

Released on February 10, 2025.

 -  Fixed a bug with nested object hydration in Activity Vocabulary API where
    deeply nested properties (like `Object.getAttribution()` on
    `Activity.getObject()`) were't being properly hydrated during `toJsonLd()`
    calls. Previously, subsequent calls to `toJsonLd()` on nested objects could
    result in inconsistent JSON-LD output where nested objects remained as URLs
    instead of being fully expanded.


Version 1.1.11
--------------

Released on January 21, 2025.

 -  Fixed several security vulnerabilities of the `lookupWebFinger()` function.
    [[CVE-2025-23221]]

     -  Fixed a security vulnerability where the `lookupWebFinger()` function
        had followed the infinite number of redirects, which could lead to
        a denial of service attack.  Now it follows up to 5 redirects.

     -  Fixed a security vulnerability where the `lookupWebFinger()` function
        had followed the redirects to other than the HTTP/HTTPS schemes, which
        could lead to a security breach.  Now it follows only the same scheme
        as the original request.

     -  Fixed a security vulnerability where the `lookupWebFinger()` function
        had followed the redirects to the private network addresses, which
        could lead to a SSRF attack.  Now it follows only the public network
        addresses.


Version 1.1.10
--------------

Released on December 18, 2024.

 -  Fixed the default document loader to handle the `Link` header with
    incorrect syntax.  [[#196]]


Version 1.1.9
-------------

Released on December 11, 2024.

 -  Fixed idempotence check in inbox listeners to ensure activities for
    different origins are processed correctly.


Version 1.1.8
-------------

Released on November 23, 2024.

 -  Fixed `ShikiError` on the `fedify inbox` command rendering web interface.
    [[#178], [#185] by Heesun Jung]
 -  Fixed text overflow of the `fedify inbox` command's web log view.
    [[#180], [#188] by Lim Kyunghee]


Version 1.1.7
-------------

Released on November 22, 2024.

 -  Fixed a bug where `lookupWebFinger()` function had thrown a `TypeError`
    when the *.well-known/webfinger* redirects to a relative URI.  [[#166]]


Version 1.1.6
-------------

Released on November 19, 2024.

 -  Fix a bug where `Actor`'s `inbox` and `outbox` properties had not been
    able to be set to an `OrderedCollectionPage` object, even though it is
    a subtype of `OrderedCollection` according to Activity Vocabulary
    specification.  [[#165]]

     -  The type of `Application()` constructor's `inbox` and `outbox` options
        is now `OrderedCollection | OrderedCollectionPage | null | undefined`
        (was `OrderedCollection | null | undefined`).
     -  The type of `Application.clone()` method's `inbox` and `outbox` options
        is now `OrderedCollection | OrderedCollectionPage | null | undefined`
        (was `OrderedCollection | null | undefined`).
     -  The return type of `Application.getInbox()` and
        `Application.getOutbox()` methods is now
        `OrderedCollection | OrderedCollectionPage | null` (was
        `OrderedCollection | null`).
     -  The type of `Group()` constructor's `inbox` and `outbox` options is
        now `OrderedCollection | OrderedCollectionPage | null | undefined` (was
        `OrderedCollection | null | undefined`).
     -  The type of `Group.clone()` method's `inbox` and `outbox` options is
        now `OrderedCollection | OrderedCollectionPage | null | undefined` (was
        `OrderedCollection | null | undefined`).
     -  The return type of `Group.getInbox()` and `Group.getOutbox()` methods
        is now `OrderedCollection | OrderedCollectionPage | null` (was
        `OrderedCollection | null`).
     -  The type of `Organization()` constructor's `inbox` and `outbox` options
        is now `OrderedCollection | OrderedCollectionPage | null | undefined`
        (was `OrderedCollection | null | undefined`).
     -  The type of `Organization.clone()` method's `inbox` and `outbox` options
        is now `OrderedCollection | OrderedCollectionPage | null | undefined`
        (was `OrderedCollection | null | undefined`).
     -  The return type of `Organization.getInbox()` and
        `Organization.getOutbox()` methods is now
        `OrderedCollection | OrderedCollectionPage | null` (was
        `OrderedCollection | null`).
     -  The type of `Person()` constructor's `inbox` and `outbox` options is
        now `OrderedCollection | OrderedCollectionPage | null | undefined` (was
        `OrderedCollection | null | undefined`).
     -  The type of `Person.clone()` method's `inbox` and `outbox` options is
        now `OrderedCollection | OrderedCollectionPage | null | undefined` (was
        `OrderedCollection | null | undefined`).
     -  The return type of `Person.getInbox()` and `Person.getOutbox()` methods
        is now `OrderedCollection | OrderedCollectionPage | null` (was
        `OrderedCollection | null`).
     -  The type of `Service()` constructor's `inbox` and `outbox` options is
        now `OrderedCollection | OrderedCollectionPage | null | undefined` (was
        `OrderedCollection | null | undefined`).
     -  The type of `Service.clone()` method's `inbox` and `outbox` options is
        now `OrderedCollection | OrderedCollectionPage | null | undefined` (was
        `OrderedCollection | null | undefined`).
     -  The return type of `Service.getInbox()` and `Service.getOutbox()`
        methods is now `OrderedCollection | OrderedCollectionPage | null` (was
        `OrderedCollection | null`).


Version 1.1.5
-------------

Released on November 14, 2024.

 -  Suppressed a `TypeError` with a message <q>unusable</q> due to Node.js's
    mysterious behavior.  [[#159]]

     -  The `verifyRequest()` function no longer throws a `TypeError`
        when a given `Request` object's body is already consumed or locked.
        Instead, it logs an error message to the `["fedify", "sig", "http"]`
        logger category and returns `null`.
     -  The `Federation.fetch()` method no longer throws a `TypeError`
        when a given `Request` object's body is already consumed or locked.
        Instead, it logs an error message to the
        `["fedify", "federation", "inbox"]` logger category and responds with a
        `500 Internal Server Error`.


Version 1.1.4
-------------

Released on November 12, 2024.

 -  Fixed a bug where default document loaders had thrown a `TypeError`
    with a message <q>Body is unusable: Body has already been read</q> or
    <q>Body already consumed</q> when the content type of the response was
    an HTML document and there's no link to a JSON-LD document.

 -  Fixed a bug where `verifySignature()` and `verifyJsonLd()` functions
    sometimes had thrown a `jsonld.ValidationError` error.  Now such errors
    are caught and logged as warnings, and the signature to verify is considered
    as invalid.


Version 1.1.3
-------------

Released on October 31, 2024.

 -  Fixed a bug where `fetchDocumentLoader()` function had disallowed
    redirecting to a private network address when the second parameter,
    a `boolean` value to allow private network addresses, was `true`.


Version 1.1.2
-------------

Released on October 27, 2024.

 -  Fixed default document loaders' incorrect handling of relative URIs in
    `Link` headers with `rel=alternate`.  [[#155] by Emelia Smith]
 -  The `fetchDocumentLoader()` function now preloads the following JSON-LD
    context: <http://schema.org/>.

[#155]: https://github.com/fedify-dev/fedify/pull/155


Version 1.1.1
-------------

Released on October 23, 2024.

 -  The `fetchDocumentLoader()` function now preloads the following JSON-LD
    context: <https://purl.archive.org/socialweb/webfinger>.


Version 1.1.0
-------------

Released on October 20, 2024.

 -  Added utility functions for traversing remote collections. [[#150]]

     -  Added `Context.traverseCollection()` method.
     -  Added `traverseCollection()` function.
     -  Added `TraverseCollectionOptions` interface.

 -  Added `EmojiReact` class to Activity Vocabulary API.  [[FEP-c0e0]]

 -  Added `successor` property to the `Actor` types in the Activity
    Vocabulary API.

     -  Added `Application.getSuccessor()` method.
     -  `new Application()` constructor now accepts `successor` option.
     -  `Application.clone()` method now accepts `successor` option.
     -  Added `Group.getSuccessor()` method.
     -  `new Group()` constructor now accepts `successor` option.
     -  `Group.clone()` method now accepts `successor` option.
     -  Added `Organization.getSuccessor()` method.
     -  `new Organization()` constructor now accepts `successor` option.
     -  `Organization.clone()` method now accepts `successor` option.
     -  Added `Person.getSuccessor()` method.
     -  `new Person()` constructor now accepts `successor` option.
     -  `Person.clone()` method now accepts `successor` option.
     -  Added `Service.getSuccessor()` method.
     -  `new Service()` constructor now accepts `successor` option.
     -  `Service.clone()` method now accepts `successor` option.

 -  Added `DidService` class to Activity Vocabulary API.
    [[FEP-9091], [#146]]

 -  Added `Export` class to Activity Vocabulary API.
    [[FEP-9091], [#146]]

 -  Added `service` property to the `Actor` types in the Activity
    Vocabulary API.  [[FEP-9091], [#146]]

     -  Added `Application.getService()` method.
     -  Added `Application.getServices()` method.
     -  `new Application()` constructor now accepts `service` option.
     -  `new Application()` constructor now accepts `services` option.
     -  `Application.clone()` method now accepts `service` option.
     -  `Application.clone()` method now accepts `services` option.
     -  Added `Group.getService()` method.
     -  Added `Group.getServices()` method.
     -  `new Group()` constructor now accepts `service` option.
     -  `new Group()` constructor now accepts `services` option.
     -  `Group.clone()` method now accepts `service` option.
     -  `Group.clone()` method now accepts `services` option.
     -  Added `Organization.getService()` method.
     -  Added `Organization.getServices()` method.
     -  `new Organization()` constructor now accepts `service` option.
     -  `new Organization()` constructor now accepts `services` option.
     -  `Organization.clone()` method now accepts `service` option.
     -  `Organization.clone()` method now accepts `services` option.
     -  Added `Person.getService()` method.
     -  Added `Person.getServices()` method.
     -  `new Person()` constructor now accepts `service` option.
     -  `new Person()` constructor now accepts `services` option.
     -  `Person.clone()` method now accepts `service` option.
     -  `Person.clone()` method now accepts `services` option.
     -  Added `Service.getService()` method.
     -  Added `Service.getServices()` method.
     -  `new Service()` constructor now accepts `service` option.
     -  `new Service()` constructor now accepts `services` option.
     -  `Service.clone()` method now accepts `service` option.
     -  `Service.clone()` method now accepts `services` option.

 -  The default time window for verifying HTTP Signatures of incoming requests
    is now an hour (was a minute).  This new default window is according to
    the [ActivityPub and HTTP Signatures] document.

     -  The default value of `VerifyRequestOptions.timeWindow` option became
        `{ hours: 1 }` (was `{ minutes: 1 }`).

     -  The default value of `CreateFederationOptions.signatureTimeWindow`
        option became `{ hours: 1 }` (was `{ minutes: 1 }`).

     -  The type of `VerifyRequestOptions.timeWindow` property became
        `Temporal.Duration | Temporal.DurationLike | false`
        (was `Temporal.DurationLike | false`).

     -  The type of `CreateFederationOptions.signatureTimeWindow` property
        became `Temporal.Duration | Temporal.DurationLike | false`
        (was `Temporal.DurationLike | false`).

 -  In the `fedify inbox` command's web interface, the *Raw Activity* tab is
    added to show the raw JSON object of the received activity.

[FEP-c0e0]: https://w3id.org/fep/c0e0
[FEP-9091]: https://w3id.org/fep/9091
[ActivityPub and HTTP Signatures]: https://swicg.github.io/activitypub-http-signature/
[#146]: https://github.com/fedify-dev/fedify/issues/146
[#150]: https://github.com/fedify-dev/fedify/issues/150


Version 1.0.30
--------------

Released on September 17, 2025.

 -  Improved the AT Protocol URI workaround to handle all DID methods and
    edge cases. The fix now properly percent-encodes any authority component
    in `at://` URIs, supporting `did:web`, `did:key`, and other DID methods
    beyond just `did:plc`. Also handles URIs without path components
    correctly.  [[#436]]


Version 1.0.29
--------------

Released on September 17, 2025.

 -  Added a temporary workaround for invalid AT Protocol URIs from BridgyFed.
    URIs like `at://did:plc:...` that violate RFC 3986 URI syntax are now
    automatically URL-encoded to `at://did%3Aplc%3A...` to prevent parsing
    failures when processing bridged Bluesky content.  [[#436]]


Version 1.0.28
--------------

Released on August 25, 2025.

 -  Fixed a bug where `verifyRequest()` function threw a `TypeError` when
    verifying HTTP Signatures with `created` or `expires` fields in
    the `Signature` header as defined in draft-cavage-http-signatures-12,
    causing `500 Internal Server Error` responses in inbox handlers.
    Now it correctly handles these fields as unquoted integers according
    to the specification.


Version 1.0.27
--------------

Released on August 25, 2025.

 -  Fixed a bug where ActivityPub Discovery failed to recognize XHTML
    self-closing `<link>` tags. The HTML/XHTML parser now correctly handles
    whitespace before the self-closing slash (`/>`), improving compatibility
    with XHTML documents that follow the self-closing tag format.


Version 1.0.26
--------------

Released on June 30, 2025.

 -  Fixed JSON-LD serialization of the `Question.voters` property to correctly
    serialize as a plain number (e.g., `"votersCount": 123`) instead of as a
    typed literal object (e.g.,
    `"votersCount":{"type":"xsd:nonNegativeInteger", "@value":123}`).


Version 1.0.25
--------------

Released on May 16, 2025.

 -  Fixed a bug where inbox handler had thrown a `jsonld.SyntaxError` which
    caused a `500 Internal Server Error` when the received activity had
    an invalid JSON-LD syntax.  Now it logs the error and responds with
    a `400 Bad Request` error instead.  [[#232]]

 -  The `exportJwk()` function now populates the `alg` property of a returned
    `JsonWebKey` object with `"Ed25519"` if the input key is an Ed25519 key.


Version 1.0.24
--------------

Released on April 8, 2025.

 -  Activity Vocabulary API became to accept [RFC 3339] date-time strings
    without a timezone offset.  This is not a bug fix, but improves
    interoperability with some implementations that do not include a timezone
    offset in their date-time strings including WordPress.  [[#226]]


Version 1.0.23
--------------

Released on March 26, 2025.

 -  Fixed a `TypeError` thrown by the followers collection dispatcher when
    the `base-url` parameter was provided.
 -  Fixed a `TypeError` thrown by the `signRequest()` function on Node.js.
    [[#222]]


Version 1.0.22
--------------

Released on March 26, 2025.

 -  Fixed a bug where the `totalItems` property of `OrderedCollection`
    objects returned by followers collection dispatcher had been an incorrect
    value if a `base-url` parameter was provided.

 -  Fixed a bug where the `id` property of `OrderedCollection` and
    `OrderedCollectionPage` objects returned by followers collection dispatcher
    had been an incorrect value if a `base-url` parameter was provided.


Version 1.0.21
--------------

Released on March 20, 2025.

 -  Fixed a bug of WebFinger handler where it had failed to match
    `acct:` URIs with a host having a port number.
    [[#218], [#219] by Revath S Kumar]

 -  Fixed a server error thrown when an invalid URL was passed to the `base-url`
    parameter of the followers collection.  [[#217]]


Version 1.0.20
--------------

Released on March 9, 2025.

 -  Fedify no more depends on `node:punycode` module, which is deprecated in
    Node.js.  Now it uses the built-in `node:url` module instead.
    [[#212], [#214] by Fróði Karlsson]


Version 1.0.19
--------------

Released on February 28, 2025.

 -  Made `fedify init` to install *@fedify/h3* 0.1.2 which is compatible with
    Fedify 1.0.0 or later versions when `--web-framework nitro` option is
    provided.  [[#213]]

 -  Fixed a bug where `fedify init` had failed to initialize a project with
    the `--runtime node --package-manager pnpm --web-framework nitro` option.
    [[#213]]

 -  Made `fedify init` to install *@logtape/logtape* 0.6.5 which is the version
    used in Fedify 1.0.x.


Version 1.0.18
--------------

Released on February 25, 2025.

 -  Added the following default context to `Application`, `Group`,
    `Organization`, `Person`, and `Service` classes:

    ~~~~ json
    {
      "Emoji": "http://joinmastodon.org/ns#Emoji"
    }
    ~~~~


Version 1.0.17
--------------

Released on February 22, 2025.

 -  Added the following default contexts to `Follow`, `Undo`, and `Update`
    classes:

     -  <https://w3id.org/security/v1>
     -  <https://www.w3.org/ns/did/v1>
     -  <https://w3id.org/security/multikey/v1>


Version 1.0.16
--------------

Released on February 19, 2025.

 -  Fixed a bug where the `fedify init` command had failed to locate package
    managers on Windows.  [[#210]]

 -  The `fedify` command became aware of `FEDIFY_LOG_FILE` environment variable
    to log messages to a file.  If the variable is set, the command logs
    messages to the file specified by the variable.


Version 1.0.15
--------------

Released on February 10, 2025.

 -  Fixed a bug with nested object hydration in Activity Vocabulary API where
    deeply nested properties (like `Object.getAttribution()` on
    `Activity.getObject()`) were't being properly hydrated during `toJsonLd()`
    calls. Previously, subsequent calls to `toJsonLd()` on nested objects could
    result in inconsistent JSON-LD output where nested objects remained as URLs
    instead of being fully expanded.


Version 1.0.14
--------------

Released on January 21, 2025.

 -  Fixed several security vulnerabilities of the `lookupWebFinger()` function.
    [[CVE-2025-23221]]

     -  Fixed a security vulnerability where the `lookupWebFinger()` function
        had followed the infinite number of redirects, which could lead to
        a denial of service attack.  Now it follows up to 5 redirects.

     -  Fixed a security vulnerability where the `lookupWebFinger()` function
        had followed the redirects to other than the HTTP/HTTPS schemes, which
        could lead to a security breach.  Now it follows only the same scheme
        as the original request.

     -  Fixed a security vulnerability where the `lookupWebFinger()` function
        had followed the redirects to the private network addresses, which
        could lead to a SSRF attack.  Now it follows only the public network
        addresses.


Version 1.0.13
--------------

Released on December 18, 2024.

 -  Fixed the default document loader to handle the `Link` header with
    incorrect syntax.  [[#196]]


Version 1.0.12
--------------

Released on December 11, 2024.

 -  Fixed idempotence check in inbox listeners to ensure activities for
    different origins are processed correctly.


Version 1.0.11
--------------

Released on November 22, 2024.

 -  Fixed a bug where `lookupWebFinger()` function had thrown a `TypeError`
    when the *.well-known/webfinger* redirects to a relative URI.  [[#166]]


Version 1.0.10
--------------

Released on November 19, 2024.

 -  Fix a bug where `Actor`'s `inbox` and `outbox` properties had not been
    able to be set to an `OrderedCollectionPage` object, even though it is
    a subtype of `OrderedCollection` according to Activity Vocabulary
    specification.  [[#165]]

     -  The type of `Application()` constructor's `inbox` and `outbox` options
        is now `OrderedCollection | OrderedCollectionPage | null | undefined`
        (was `OrderedCollection | null | undefined`).
     -  The type of `Application.clone()` method's `inbox` and `outbox` options
        is now `OrderedCollection | OrderedCollectionPage | null | undefined`
        (was `OrderedCollection | null | undefined`).
     -  The return type of `Application.getInbox()` and
        `Application.getOutbox()` methods is now
        `OrderedCollection | OrderedCollectionPage | null` (was
        `OrderedCollection | null`).
     -  The type of `Group()` constructor's `inbox` and `outbox` options is
        now `OrderedCollection | OrderedCollectionPage | null | undefined` (was
        `OrderedCollection | null | undefined`).
     -  The type of `Group.clone()` method's `inbox` and `outbox` options is
        now `OrderedCollection | OrderedCollectionPage | null | undefined` (was
        `OrderedCollection | null | undefined`).
     -  The return type of `Group.getInbox()` and `Group.getOutbox()` methods
        is now `OrderedCollection | OrderedCollectionPage | null` (was
        `OrderedCollection | null`).
     -  The type of `Organization()` constructor's `inbox` and `outbox` options
        is now `OrderedCollection | OrderedCollectionPage | null | undefined`
        (was `OrderedCollection | null | undefined`).
     -  The type of `Organization.clone()` method's `inbox` and `outbox` options
        is now `OrderedCollection | OrderedCollectionPage | null | undefined`
        (was `OrderedCollection | null | undefined`).
     -  The return type of `Organization.getInbox()` and
        `Organization.getOutbox()` methods is now
        `OrderedCollection | OrderedCollectionPage | null` (was
        `OrderedCollection | null`).
     -  The type of `Person()` constructor's `inbox` and `outbox` options is
        now `OrderedCollection | OrderedCollectionPage | null | undefined` (was
        `OrderedCollection | null | undefined`).
     -  The type of `Person.clone()` method's `inbox` and `outbox` options is
        now `OrderedCollection | OrderedCollectionPage | null | undefined` (was
        `OrderedCollection | null | undefined`).
     -  The return type of `Person.getInbox()` and `Person.getOutbox()` methods
        is now `OrderedCollection | OrderedCollectionPage | null` (was
        `OrderedCollection | null`).
     -  The type of `Service()` constructor's `inbox` and `outbox` options is
        now `OrderedCollection | OrderedCollectionPage | null | undefined` (was
        `OrderedCollection | null | undefined`).
     -  The type of `Service.clone()` method's `inbox` and `outbox` options is
        now `OrderedCollection | OrderedCollectionPage | null | undefined` (was
        `OrderedCollection | null | undefined`).
     -  The return type of `Service.getInbox()` and `Service.getOutbox()`
        methods is now `OrderedCollection | OrderedCollectionPage | null` (was
        `OrderedCollection | null`).


Version 1.0.9
-------------

Released on November 14, 2024.

 -  Suppressed a `TypeError` with a message <q>unusable</q> due to Node.js's
    mysterious behavior.  [[#159]]

     -  The `verifyRequest()` function no longer throws a `TypeError`
        when a given `Request` object's body is already consumed or locked.
        Instead, it logs an error message to the `["fedify", "sig", "http"]`
        logger category and returns `null`.
     -  The `Federation.fetch()` method no longer throws a `TypeError`
        when a given `Request` object's body is already consumed or locked.
        Instead, it logs an error message to the
        `["fedify", "federation", "inbox"]` logger category and responds with a
        `500 Internal Server Error`.


Version 1.0.8
-------------

Released on November 12, 2024.

 -  Fixed a bug where default document loaders had thrown a `TypeError`
    with a message <q>Body is unusable: Body has already been read</q> or
    <q>Body already consumed</q> when the content type of the response was
    an HTML document and there's no link to a JSON-LD document.

 -  Fixed a bug where `verifySignature()` and `verifyJsonLd()` functions
    sometimes had thrown a `jsonld.ValidationError` error.  Now such errors
    are caught and logged as warnings, and the signature to verify is considered
    as invalid.


Version 1.0.7
-------------

Released on October 31, 2024.

 -  Fixed a bug where `fetchDocumentLoader()` function had disallowed
    redirecting to a private network address when the second parameter,
    a `boolean` value to allow private network addresses, was `true`.


Version 1.0.6
-------------

Released on October 27, 2024.

 -  Fixed default document loaders' incorrect handling of relative URIs in
    `Link` headers with `rel=alternate`.  [[#155] by Emelia Smith]
 -  The `fetchDocumentLoader()` function now preloads the following JSON-LD
    context: <http://schema.org/>.


Version 1.0.5
-------------

Released on October 23, 2024.

 -  The `fetchDocumentLoader()` function now preloads the following JSON-LD
    context: <https://purl.archive.org/socialweb/webfinger>.


Version 1.0.4
-------------

Released on October 17, 2024.

 -  Fixed a bug where `Actor.aliasId` and `Actor.aliasIds` properties had been
    represented as `as:alsoKnownAs` property instead of `alsoKnownAs` property
    in compacted JSON-LD objects.

 -  Improved compatibility with Bridgy Fed for Bluesky where it puts
    an invalid URI with the format `at://...` in the `alsoKnownAs` property.


Version 1.0.3
-------------

Released on October 17, 2024.

 -  Improved compatibility with some implementations (e.g., Nexkey) where
    some `CryptographicKey` objects are incorrectly typed in JSON-LD objects.


Version 1.0.2
-------------

Released on September 27, 2024.

 -  Fixed a bug of `Object.toJsonLd()` method where it had incorrectly compacted
    the `name` property when it was not a language map.

 -  The `Delete(Application)` activities sent by the `fedify inbox` command now
    embed the entire actor object instead of just the actor's URI so that
    the peers can verify the actor's signature without fetching the actor
    object.


Version 1.0.1
-------------

Released on September 26, 2024.

 -  Fixed deprecation messages related to the `{handle}` variable in URL
    templates; they had had wrong placeholders in the message templates.

 -  Fixed a bug of `Object.toJsonLd()` method where it had not fall back to
    the proper compact form when the heuristic compact form was not available.


Version 1.0.0
-------------

Released on September 26, 2024.

 -  The term `handle` for dispatching actors is deprecated in favor of
    `identifier`.

     -  The URI template for the following methods now accepts variable
        `{identifier}` instead of `{handle}`:

         -  `Federation.setActorDispatcher()`
         -  `Federation.setInboxDispatcher()`
         -  `Federation.setOutboxDispatcher()`
         -  `Federation.setFollowingDispatcher()`
         -  `Federation.setFollowersDispatcher()`
         -  `Federation.setLikedDispatcher()`
         -  `Federation.setFeaturedDispatcher()`
         -  `Federation.setFeaturedTagsDispatcher()`
         -  `Federation.setInboxListeners()`

        The `{handle}` variable is deprecated, and it will be removed in
        the future.

     -  The type of `Federation.setActorDispatcher()` method's first parameter
        became
        ``${string}{identifier}${string}` | `${string}{handle}${string}`` (was
        ```${string}{handle}${string}```).

     -  The type of `Federation.setInboxDispatcher()` method's first parameter
        became
        ``${string}{identifier}${string}` | `${string}{handle}${string}`` (was
        ```${string}{handle}${string}```).

     -  The type of `Federation.setOutboxDispatcher()` method's first parameter
        became
        ``${string}{identifier}${string}` | `${string}{handle}${string}`` (was
        ```${string}{handle}${string}```).

     -  The type of `Federation.setFollowingDispatcher()` method's first
        parameter became
        ``${string}{identifier}${string}` | `${string}{handle}${string}`` (was
        ```${string}{handle}${string}```).

     -  The type of `Federation.setFollowersDispatcher()` method's first
        parameter became
        ``${string}{identifier}${string}` | `${string}{handle}${string}`` (was
        ```${string}{handle}${string}```).

     -  The type of `Federation.setLikedDispatcher()` method's first parameter
        became
        ``${string}{identifier}${string}` | `${string}{handle}${string}`` (was
        ```${string}{handle}${string}```).

     -  The type of `Federation.setFeaturedDispatcher()` method's first
        parameter became
        ``${string}{identifier}${string}` | `${string}{handle}${string}`` (was
        ```${string}{handle}${string}```).

     -  The type of `Federation.setFeaturedTagsDispatcher()` method's first
        parameter became
        ``${string}{identifier}${string}` | `${string}{handle}${string}`` (was
        ```${string}{handle}${string}```).

     -  The type of `Federation.setInboxListeners()` method's first parameter
        became
        ``${string}{identifier}${string}` | `${string}{handle}${string}`` (was
        ```${string}{handle}${string}```).

     -  The type of `Context.getDocumentLoader()` method's first parameter
        became
        `{ identifier: string } | { username: string } | { handle: string } | { keyId: URL; privateKey: CryptoKey }`
        (was `{ handle: string } | { keyId: URL; privateKey: CryptoKey }`).

     -  Passing `{ handle: string }` to `Context.getDocumentLoader()` method is
        deprecated in favor of `{ username: string }`.

     -  The type of `Context.sendActivity()` method's first parameter became
        `SenderKeyPair | SenderKeyPair[] | { identifier: string } | { username: string } | { handle: string }`
        (was `SenderKeyPair | SenderKeyPair[] | { handle: string }`).

     -  All properties of `ParseUriResult` type became readonly.

     -  Added `identifier` properties next to `handle` properties in
        `ParseUriResult` type.

     -  The `handle` properties of `ParseUriResult` type are deprecated in favor
        of `identifier` properties.

     -  The return type of `SharedInboxKeyDispatcher` callback type became
        `SenderKeyPair | { identifier: string } | { username: string } | { handle: string } | null | Promise<SenderKeyPair | { identifier: string } | { username: string } | { handle: string } | null>`
        (was
        `SenderKeyPair | { handle: string } | null | Promise<SenderKeyPair | { handle: string } | null>`).

 -  Fedify now supports [Linked Data Signatures], which is outdated but still
    widely used in the fediverse.

     -  A `Federation` object became to verify an activity's Linked Data
        Signatures if it has one.  If Linked Data Signatures are verified,
        Object Integrity Proofs and HTTP Signatures are not verified.
     -  `Context.sendActivity()` method became to sign an activity with Linked
        Data Signatures if there is at least one RSA-PKCS#1-v1.5 key pair.
     -  Added `Signature` interface.
     -  Added `signJsonLd()` function.
     -  Added `SignJsonLdOptions` interface.
     -  Added `createSignature()` function.
     -  Added `CreateSignatureOptions` interface.
     -  Added `verifyJsonLd()` function.
     -  Added `VerifyJsonLdOptions` interface.
     -  Added `verifySignature()` function.
     -  Added `VerifySignatureOptions` interface.
     -  Added `attachSignature()` function.
     -  Added `detachSignature()` function.

 -  In inbox listeners, a received activity now can be forwarded to another
    server.  [[#137]]

     -  Added `InboxContext` interface.
     -  Added `ForwardActivityOptions` interface.
     -  The first parameter of the `InboxListener` callback type became
        `InboxContext` (was `Context`).

 -  Added `cat` property to `Actor` type in Activity Vocabulary API.

     -  Added `Application.cat` property.
     -  `new Application()` constructor now accepts `cat` option.
     -  `Application.clone()` method now accepts `cat` option.
     -  Added `Group.cat` property.
     -  `new Group()` constructor now accepts `cat` option.
     -  `Group.clone()` method now accepts `cat` option.
     -  Added `Organization.cat` property.
     -  `new Organization()` constructor now accepts `cat` option.
     -  `Organization.clone()` method now accepts `cat` option.
     -  Added `Person.cat` property.
     -  `new Person()` constructor now accepts `cat` option.
     -  `Person.clone()` method now accepts `cat` option.
     -  Added `Service.cat` property.
     -  `new Service()` constructor now accepts `cat` option.
     -  `Service.clone()` method now accepts `cat` option.

 -  The `Context.parseUri()` method's parameter type became `URL | null`
    (was `URL`).

 -  `Context.sendActivity()` method now adds Object Integrity Proofs to
    the activity to be sent only once.  It had added Object Integrity Proofs
    to the activity for every recipient before.

 -  The message queue is now able to be stopped manually by providing
    an `AbortSignal` object to the `Federation.startQueue()` method.

     -  Added the optional second parameter to `Federation.startQueue()` method,
        which is a `FederationStartQueueOptions` object.
     -  Added `FederationStartQueueOptions` interface.
     -  Added the optional second parameter to `MessageQueue.listen()` method,
        which is a `MessageQueueListenOptions` object.
     -  Added `MessageQueueListenOptions` interface.
     -  The return type of `MessageQueue.listen()` method became `Promise<void>`
        (was `void`).

 -  Added `ParallelMessageQueue` class.  [[#106]]

 -  WebFinger responses now include <http://webfinger.net/rel/avatar> links
    if the `Actor` object returned by the actor dispatcher has `icon`/`icons`
    property.

 -  `DenoKvMessageQueue` now implements `Disposable` interface.

 -  The `fedify inbox` command now sends `Delete(Application)` activities when
    it's terminated so that the peers can clean up data related to the temporary
    actor.  [[#135]]

 -  Added options for PostgreSQL drivers to `fedify init` command.

     -  Added `postgres` value to the `-k`/`--kv-store` option of the
        `fedify init` command.
     -  Added `postgres` value to the `-q`/`--message-queue` option of
        the `fedify init` command.

 -  The generated project by the `fedify init` command now enables dotenv
    by default.

 -  The `fedify init` command now generates *.env* file with default values.

 -  Added more log messages using the [LogTape] library.  Currently the below
    logger categories are used:

     -  `["fedify", "sig", "ld"]`

[Linked Data Signatures]: https://web.archive.org/web/20170923124140/https://w3c-dvcg.github.io/ld-signatures/
[#106]: https://github.com/fedify-dev/fedify/issues/106
[#135]: https://github.com/fedify-dev/fedify/issues/135
[#137]: https://github.com/fedify-dev/fedify/issues/137


Version 0.15.9
--------------

Released on November 22, 2024.

 -  Fixed a bug where `lookupWebFinger()` function had thrown a `TypeError`
    when the *.well-known/webfinger* redirects to a relative URI.  [[#166]]


Version 0.15.8
--------------

Released on November 19, 2024.

 -  Fix a bug where `Actor`'s `inbox` and `outbox` properties had not been
    able to be set to an `OrderedCollectionPage` object, even though it is
    a subtype of `OrderedCollection` according to Activity Vocabulary
    specification.  [[#165]]

     -  The type of `Application()` constructor's `inbox` and `outbox` options
        is now `OrderedCollection | OrderedCollectionPage | null | undefined`
        (was `OrderedCollection | null | undefined`).
     -  The type of `Application.clone()` method's `inbox` and `outbox` options
        is now `OrderedCollection | OrderedCollectionPage | null | undefined`
        (was `OrderedCollection | null | undefined`).
     -  The return type of `Application.getInbox()` and
        `Application.getOutbox()` methods is now
        `OrderedCollection | OrderedCollectionPage | null` (was
        `OrderedCollection | null`).
     -  The type of `Group()` constructor's `inbox` and `outbox` options is
        now `OrderedCollection | OrderedCollectionPage | null | undefined` (was
        `OrderedCollection | null | undefined`).
     -  The type of `Group.clone()` method's `inbox` and `outbox` options is
        now `OrderedCollection | OrderedCollectionPage | null | undefined` (was
        `OrderedCollection | null | undefined`).
     -  The return type of `Group.getInbox()` and `Group.getOutbox()` methods
        is now `OrderedCollection | OrderedCollectionPage | null` (was
        `OrderedCollection | null`).
     -  The type of `Organization()` constructor's `inbox` and `outbox` options
        is now `OrderedCollection | OrderedCollectionPage | null | undefined`
        (was `OrderedCollection | null | undefined`).
     -  The type of `Organization.clone()` method's `inbox` and `outbox` options
        is now `OrderedCollection | OrderedCollectionPage | null | undefined`
        (was `OrderedCollection | null | undefined`).
     -  The return type of `Organization.getInbox()` and
        `Organization.getOutbox()` methods is now
        `OrderedCollection | OrderedCollectionPage | null` (was
        `OrderedCollection | null`).
     -  The type of `Person()` constructor's `inbox` and `outbox` options is
        now `OrderedCollection | OrderedCollectionPage | null | undefined` (was
        `OrderedCollection | null | undefined`).
     -  The type of `Person.clone()` method's `inbox` and `outbox` options is
        now `OrderedCollection | OrderedCollectionPage | null | undefined` (was
        `OrderedCollection | null | undefined`).
     -  The return type of `Person.getInbox()` and `Person.getOutbox()` methods
        is now `OrderedCollection | OrderedCollectionPage | null` (was
        `OrderedCollection | null`).
     -  The type of `Service()` constructor's `inbox` and `outbox` options is
        now `OrderedCollection | OrderedCollectionPage | null | undefined` (was
        `OrderedCollection | null | undefined`).
     -  The type of `Service.clone()` method's `inbox` and `outbox` options is
        now `OrderedCollection | OrderedCollectionPage | null | undefined` (was
        `OrderedCollection | null | undefined`).
     -  The return type of `Service.getInbox()` and `Service.getOutbox()`
        methods is now `OrderedCollection | OrderedCollectionPage | null` (was
        `OrderedCollection | null`).


Version 0.15.7
--------------

Released on November 14, 2024.

 -  Suppressed a `TypeError` with a message <q>unusable</q> due to Node.js's
    mysterious behavior.  [[#159]]

     -  The `verifyRequest()` function no longer throws a `TypeError`
        when a given `Request` object's body is already consumed or locked.
        Instead, it logs an error message to the `["fedify", "sig", "http"]`
        logger category and returns `null`.
     -  The `Federation.fetch()` method no longer throws a `TypeError`
        when a given `Request` object's body is already consumed or locked.
        Instead, it logs an error message to the
        `["fedify", "federation", "inbox"]` logger category and responds with a
        `500 Internal Server Error`.


Version 0.15.6
--------------

Released on November 12, 2024.

 -  Fixed a bug where default document loaders had thrown a `TypeError`
    with a message <q>Body is unusable: Body has already been read</q> or
    <q>Body already consumed</q> when the content type of the response was
    an HTML document and there's no link to a JSON-LD document.


Version 0.15.5
--------------

Released on October 30, 2024.

 -  Fixed a bug where `fetchDocumentLoader()` function had disallowed
    redirecting to a private network address when the second parameter,
    a `boolean` value to allow private network addresses, was `true`.


Version 0.15.4
--------------

Released on October 27, 2024.

 -  Fixed default document loaders' incorrect handling of relative URIs in
    `Link` headers with `rel=alternate`.  [[#155] by Emelia Smith]
 -  The `fetchDocumentLoader()` function now preloads the following JSON-LD
    context: <http://schema.org/>.


Version 0.15.3
--------------

Released on October 23, 2024.

 -  The `fetchDocumentLoader()` function now preloads the following JSON-LD
    context: <https://purl.archive.org/socialweb/webfinger>.


Version 0.15.2
--------------

Released on September 26, 2024.

 -  Fixed a bug of `Object.toJsonLd()` method where it had not fall back to
    the proper compact form when the heuristic compact form was not available.


Version 0.15.1
--------------

Released on September 15, 2024.

 -  Fixed a bug where even if the `ActorCallbackSetters.mapHandle()` method was
    called, a WebFinger username was used as an actor's handle.  [[#136]]

[#136]: https://github.com/fedify-dev/fedify/pull/136


Version 0.15.0
--------------

Released on September 11, 2024.

 -  Actors, collections, and objects now can have their URIs that do not consist
    of a WebFinger username, which means actors can change their fediverse
    handles.

     -  Added `ActorCallbackSetters.mapHandle()` method.
     -  Added `ActorHandleMapper` type.

 -  Added `quoteUrl` property to `Article`, `ChatMessage`, `Note`, and
    `Question` classes in Activity Vocabulary API.

     -  Added `Article.quoteUrl` property.
     -  `new Article()` constructor now accepts `quoteUrl` option.
     -  `Article.clone()` method now accepts `quoteUrl` option.
     -  Added `ChatMessage.quoteUrl` property.
     -  `new ChatMessage()` constructor now accepts `quoteUrl` option.
     -  `ChatMessage.clone()` method now accepts `quoteUrl` option.
     -  Added `Note.quoteUrl` property.
     -  `new Note()` constructor now accepts `quoteUrl` option.
     -  `Note.clone()` method now accepts `quoteUrl` option.
     -  Added `Question.quoteUrl` property.
     -  `new Question()` constructor now accepts `quoteUrl` option.
     -  `Question.clone()` method now accepts `quoteUrl` option.

 -  The element type of the liked collection is now `Object` or `URL` instead of
    `Like`.

     -  Changed the type of `Federation.setLikedDispatcher()` method's second
        parameter to
        `CollectionDispatcher<Object | URL, RequestContext<TContextData>, TContextData, void>`
        (was
        `CollectionDispatcher<Like, RequestContext<TContextData>, TContextData, void>`).

 -  Removed `expand` option of `Object.toJsonLd()` method, which was deprecated
    in version 0.14.0.  Use `format: "expand"` option instead.

 -  Added `Context.lookupObject()` method.

 -  Default document loaders now recognize ActivityStream objects in more ways:

     -  Loaders now recognize `alternate` ActivityStreams objects in the `Link`
        header.
     -  Loaders now recognize `alternate` ActivityStreams objects in
        the `<link>`/`<a>` HTML elements.

 -  Added `allowPrivateAddress` option to `CreateFederationOptions` interface.

 -  Fixed a bug where the WebFinger response had had a `subject` property
    with an unmatched URI to the requested resource when a non-`acct:` URI
    was given.

 -  Renamed the short option `-c` for `--compact` of `fedify lookup` command to
    `-C` to avoid conflict with the short option `-c` for `--cache-dir`.

 -  Added `-r`/`--raw` option to `fedify lookup` command to output the raw JSON
    object.


Version 0.14.5
--------------

Released on September 26, 2024.

 -  Fixed a bug of `Object.toJsonLd()` method where it had not fall back to
    the proper compact form when the heuristic compact form was not available.


Version 0.14.4
--------------

Released on September 6, 2024.

 -  Fixed a bug of `Object.fromJsonLd()` method where it had thrown
    a `TypeError` when the given JSON-LD object had an `@id` property
    with an empty string.


Version 0.14.3
--------------

Released on September 1, 2024.

 -  Fixed `fedify inbox` command where it had ignored `-a`/`--accept-follow`
    options when no `-f`/`--follow` option was provided.  [[#132]]

[#132]: https://github.com/fedify-dev/fedify/issues/132


Version 0.14.2
--------------

Released on August 30, 2024.

 -  Fixed an incompatibility with Meta's [Threads] where sent activities had not
    been verified by their inbox.  [[#125]]

[Threads]: https://www.threads.net/
[#125]: https://github.com/fedify-dev/fedify/issues/125


Version 0.14.1
--------------

Released on August 29, 2024.

 -  Fixed `fedify inbox` command that had not been able to parse activities
    even if they are valid JSON-LD.  [[#126]]

 -  Fixed a bug where the *Compact Activity* tab of `fedify inbox` command's
    web interface had shown an expanded JSON-LD object instead of a compacted
    one.

[#126]: https://github.com/fedify-dev/fedify/issues/126


Version 0.14.0
--------------

Released on August 27, 2024.

 -  Removed the limitation that the
    `sendActivity({ handle: string }, "followers", Activity)` overload is only
    available for `RequestContext` but not for `Context`.  Now it is available
    for both.  [[#115]]

     -  Added `Context.sendActivity({ handle: string }, "followers", Activity)`
        overload.
     -  Added type parameter `TContext` to `CollectionsDispatcher` type's first
        parameter to distinguish between `RequestContext` and `Context`.
     -  The first parameter of `CollectionDispatcher` type became `TContext`
        (was `RequestContext`).
     -  Added type parameter `TContext` to `CollectionsCursor` type's first
        parameter to distinguish between `RequestContext` and `Context`.
     -  The first parameter of `CollectionCursor` type became `TContext`
        (was `RequestContext`).
     -  Added type parameter `TContext` to `CollectionsCallbackSetters` type's
        first parameter to distinguish between `RequestContext` and `Context`.

 -  Added `source` property to `Object` class in Activity Vocabulary API.
    [[#114]]

     -  Added `Object.source` property.
     -  `new Object()` constructor now accepts `source` option.
     -  `Object.clone()` method now accepts `source` option.

 -  Added `Source` class to Activity Vocabulary API.  [[#114]]

 -  Added `aliases` property to `Actor` type in Activity Vocabulary API.

     -  Added `Application.getAliases()` method.
     -  Added `Application.getAlias()` method.
     -  `new Application()` constructor now accepts `alias` option.
     -  `new Application()` constructor now accepts `aliases` option.
     -  `Application.clone()` method now accepts `alias` option.
     -  `Application.clone()` method now accepts `aliases` option.
     -  Added `Group.getAliases()` method.
     -  Added `Group.getAlias()` method.
     -  `new Group()` constructor now accepts `alias` option.
     -  `new Group()` constructor now accepts `aliases` option.
     -  `Group.clone()` method now accepts `alias` option.
     -  `Group.clone()` method now accepts `aliases` option.
     -  Added `Organization.getAliases()` method.
     -  Added `Organization.getAlias()` method.
     -  `new Organization()` constructor now accepts `alias` option.
     -  `new Organization()` constructor now accepts `aliases` option.
     -  `Organization.clone()` method now accepts `alias` option.
     -  `Organization.clone()` method now accepts `aliases` option.
     -  Added `Person.getAliases()` method.
     -  Added `Person.getAlias()` method.
     -  `new Person()` constructor now accepts `alias` option.
     -  `new Person()` constructor now accepts `aliases` option.
     -  `Person.clone()` method now accepts `alias` option.
     -  `Person.clone()` method now accepts `aliases` option.
     -  Added `Service.getAliases()` method.
     -  Added `Service.getAlias()` method.
     -  `new Service()` constructor now accepts `alias` option.
     -  `new Service()` constructor now accepts `aliases` option.
     -  `Service.clone()` method now accepts `alias` option.
     -  `Service.clone()` method now accepts `aliases` option.

 -  Improved the performance of `Object.toJsonLd()` method.

     -  `Object.toJsonLd()` method no longer guarantees that the returned
        JSON-LD object is compacted unless the `format: "compact"` option is
        provided.
     -  Added `format` option to `Object.toJsonLd()` method.
     -  Deprecated `expand` option of `Object.toJsonLd()` method.
        Use `format: "expand"` option instead.
     -  The `context` option of `Object.toJsonLd()` method is now only
        applicable to `format: "compact"`.  Otherwise, it throws
        a `TypeError`.

 -  The `getActorHandle()` function now supports cross-origin WebFinger
    resources.

 -  The `lookupWebFinger()` and `getActorHandle()` functions no more throw
    an error when they fail to reach the WebFinger resource.

 -  Collection dispatchers now set the `id` property of
    the `OrderedCollection`/`OrderedCollectionPage` objects that they return
    to the their canonical URI.

 -  Now `fedify init` generates a default *tsconfig.json* file on Node.js and
    Bun, and fills the *deno.json* file with the default `compilerOptions` on
    Deno.

[#114]: https://github.com/fedify-dev/fedify/issues/114
[#115]: https://github.com/fedify-dev/fedify/issues/115


Version 0.13.5
--------------

Released on September 6, 2024.

 -  Fixed a bug of `Object.fromJsonLd()` method where it had thrown
    a `TypeError` when the given JSON-LD object had an `@id` property
    with an empty string.


Version 0.13.4
--------------

Released on September 1, 2024.

 -  Fixed `fedify inbox` command where it had ignored `-a`/`--accept-follow`
    options when no `-f`/`--follow` option was provided.  [[#132]]


Version 0.13.3
--------------

Released on August 30, 2024.

 -  Fixed an incompatibility with Meta's [Threads] where sent activities had not
    been verified by their inbox.  [[#125]]


Version 0.13.2
--------------

Released on August 29, 2024.

 -  Fixed `fedify inbox` command that had not been able to parse activities
    even if they are valid JSON-LD.  [[#126]]


Version 0.13.1
--------------

Released on August 18, 2024.

 -  Fixed a vulnerability where the `getActorHandle()` function had trusted
    the hostname of WebFinger aliases that had not matched the hostname of the
    actor ID (URI).


Version 0.13.0
--------------

Released on August 7, 2024.

 -  Added `closed` property to `Question` class in Activity Vocabulary API.

     -  Added `Question.closed` property.
     -  `new Question()` constructor now accepts `closed` option.
     -  `Question.clone()` method now accepts `closed` option.

 -  Added `voters` property to `Question` class in Activity Vocabulary API.

     -  Added `Question.voters` property.
     -  `new Question()` constructor now accepts `voters` option.
     -  `Question.clone()` method now accepts `voters` option.

 -  HTTP Signatures verification now can be optionally skipped for the sake of
    testing.  [[#110]]

     -  The type of `CreateFederationOptions.signatureTimeWindow` property
        became `Temporal.DurationLike | false` (was `Temporal.DurationLike`).
     -  The type of `VerifyRequestOptions.timeWindow` property became
        `Temporal.DurationLike | false` (was `Temporal.DurationLike`).
     -  Added `CreateFederationOptions.skipSignatureVerification` property.

 -  Removed the singular actor key pair dispatcher APIs which were deprecated
    in version 0.10.0.

     -  Removed the last parameter of the `ActorDispatcher` callback type.
        Use `Context.getActorKeyPairs()` method instead.
     -  Removed `ActorKeyPairDispatcher` type.  Use `ActorKeyPairsDispatcher`
        type instead.
     -  Removed `ActorCallbackSetters.setKeyPairDispatcher()` method.
        Use `ActorCallbackSetters.setKeyPairsDispatcher()` method instead.
     -  Removed `Context.getActorKey()` method.
        Use `Context.getActorKeyPairs()` method instead.

 -  The `Federation` is no more a class, but an interface, which has been
    planned since version 0.10.0.  [[#69]]

     -  `new Federation()` constructor is removed.  Use `createFederation()`
        function instead.
     -  Removed `Federation.sendActivity()` method.
        Use `Context.sendActivity()` method instead.
     -  Removed `Federation` class.
     -  Added `Federation` interface.
     -  Removed `FederationParameters` interface.

 -  Added `fedify tunnel` command to expose a local HTTP server to the public
    internet.

 -  A scaffold project generated by the `fedify init` command has several
    changes:

     -  Added support for [Express] framework.
     -  Added support for [Nitro] framework.
     -  Now a scaffold project uses a [x-forwarded-fetch] middleware to
        support `X-Forwarded-Proto` and `X-Forwarded-Host` headers.
     -  Now a scaffold project has hot reloading by default.
     -  Now a scaffold project has logging configuration using the [LogTape]
        library.

 -  Added more log messages using the [LogTape] library.  Currently the below
    logger categories are used:

     -  `["fedify", "webfinger", "server"]`

[Express]: https://expressjs.com/
[Nitro]: https://nitro.unjs.io/
[x-forwarded-fetch]: https://github.com/dahlia/x-forwarded-fetch
[#69]: https://github.com/fedify-dev/fedify/issues/69
[#110]: https://github.com/fedify-dev/fedify/issues/110


Version 0.12.3
--------------

Released on August 18, 2024.

 -  Fixed a vulnerability where the `getActorHandle()` function had trusted
    the hostname of WebFinger aliases that had not matched the hostname of the
    actor ID (URI).


Version 0.12.2
--------------

Released on July 31, 2024.

 -  Fixed a bug where incoming activities had not been enqueued even
    if the `queue` option was provided to the `createFederation()` function.


Version 0.12.1
--------------

Released on July 27, 2024.

 -  Fixed a bug where `fedify init -w hono` had generated scaffold files without
    Fedify integration.
 -  Fixed a bug where `fedify init -r bun -w hono` had generated scaffold files
    with a wrong port number (was 3000).


Version 0.12.0
--------------

Released on July 24, 2024.

 -  The `fedify` command is now [available on npm][@fedify/cli].  [[#104]]

 -  Incoming activities are now queued before being dispatched to the inbox
    listener if the `queue` option is provided to the `createFederation()`
    function.  [[#70]]

     -  The type of `InboxListener` callback type's first parameter became
        `Context` (was `RequestContext`).
     -  The type of `InboxErrorHandler` callback type's first parameter became
        `Context` (was `RequestContext`).
     -  The type of `SharedInboxKeyDispatcher` callback type's first parameter
        became `Context` (was `RequestContext`).

 -  Implemented fully customizable retry policy for failed tasks in the task
    queue.  By default, the task queue retries the failed tasks with
    an exponential backoff policy with decorrelated jitter.

     -  Added `outboxRetryPolicy` option to `CreateFederationOptions` interface.
     -  Added `inboxRetryPolicy` option to `CreateFederationOptions` interface.
        [[#70]]
     -  Added `RetryPolicy` callback type.
     -  Added `RetryContext` interface.
     -  Added `createExponentialBackoffPolicy()` function.
     -  Added `CreateExponentialBackoffPolicyOptions` interface.

 -  `Federation` object now allows its task queue to be started manually.
    [[#53]]

     -  Added `manuallyStartQueue` option to `CreateFederationOptions`
        interface.
     -  Added `Federation.startQueue()` method.

 -  Made the router able to be insensitive to trailing slashes in the URL paths.
    [[#81]]

     -  Added `trailingSlashInsensitive` option to `CreateFederationOptions`
        interface.
     -  Added `RouterOptions` interface.
     -  Added an optional parameter to `new Router()` constructor.

 -  Added `ChatMessage` class to Activity Vocabulary API.  [[#85]]

 -  Added `Move` class to Activity Vocabulary API.  [[#65], [#92] by Lee Dogeon]

 -  Added `Read` class to Activity Vocabulary API.  [[#65], [#92] by Lee Dogeon]

 -  Added `Travel` class to Activity Vocabulary API.
    [[#65], [#92] by Lee Dogeon]

 -  Added `View` class to Activity Vocabulary API.  [[#65], [#92] by Lee Dogeon]

 -  Added `TentativeAccept` class to Activity Vocabulary API.
    [[#65], [#92] by Lee Dogeon]

 -  Added `TentativeReject` class to Activity Vocabulary API.
    [[#65], [#92] by Lee Dogeon]

 -  Improved multitenancy (virtual hosting) support.  [[#66]]

     -  Added `Context.hostname` property.
     -  Added `Context.host` property.
     -  Added `Context.origin` property.
     -  The type of `ActorKeyPairsDispatcher<TContextData>`'s first parameter
        became `Context` (was `TContextData`).

 -  During verifying HTTP Signatures and Object Integrity Proofs, once fetched
    public keys are now cached.  [[#107]]

     -  The `verifyRequest()` function now caches the fetched public keys
        when the `keyCache` option is provided.
     -  The `verifyProof()` function now caches the fetched public keys
        when the `keyCache` option is provided.
     -  The `verifyObject()` function now caches the fetched public keys
        when the `keyCache` option is provided.
     -  Added `KeyCache` interface.
     -  Added `VerifyRequestOptions.keyCache` property.
     -  Added `VerifyProofOptions.keyCache` property.
     -  Added `VerifyObjectOptions.keyCache` property.
     -  Added `FederationKvPrefixes.publicKey` property.

 -  The built-in document loaders now recognize JSON-LD context provided in
    an HTTP `Link` header. [[#6]]

     -  The `fetchDocumentLoader()` function now recognizes the `Link` header
        with the `http://www.w3.org/ns/json-ld#context` link relation.
     -  The `getAuthenticatedDocumentLoader()` function now returns a document
        loader that recognizes the `Link` header with
        the `http://www.w3.org/ns/json-ld#context` link relation.

 -  Deprecated `Federation.sendActivity()` method.  Use `Context.sendActivity()`
    method instead.

 -  The last parameter of `Federation.sendActivity()` method is no longer
    optional.  Also, it now takes the required `contextData` option.

 -  Removed `Context.getHandleFromActorUri()` method which was deprecated in
    version 0.9.0.  Use `Context.parseUri()` method instead.

 -  Removed `@fedify/fedify/httpsig` module which was deprecated in version
    0.9.0.  Use `@fedify/fedify/sig` module instead.

     -  Removed `sign()` function.
     -  Removed `verify()` function.
     -  Removed `VerifyOptions` interface.

 -  Fixed a bug where the `lookupWebFinger()` function had incorrectly queried
    if the given `resource` was a URL starts with `http:` or had a non-default
    port number.

 -  Fixed a SSRF vulnerability in the built-in document loader.
    [[CVE-2024-39687]]

     -  The `fetchDocumentLoader()` function now throws an error when the given
        URL is not an HTTP or HTTPS URL or refers to a private network address.
     -  Added an optional second parameter to the `fetchDocumentLoader()`
        function, which can be used to allow fetching private network addresses.
     -  The `getAuthenticatedDocumentLoader()` function now returns a document
        loader that throws an error when the given URL is not an HTTP or HTTPS
        URL or refers to a private network address.
     -  Added an optional second parameter to
        the `getAuthenticatedDocumentLoader()` function, which can be used to
        allow fetching private network addresses.

 -  Added `fedify init` subcommand.  [[#105]]

 -  Added more log messages using the [LogTape] library.  Currently the below
    logger categories are used:

     -  `["fedify", "federation", "queue"]`

[@fedify/cli]: https://www.npmjs.com/package/@fedify/cli
[CVE-2024-39687]: https://github.com/fedify-dev/fedify/security/advisories/GHSA-p9cg-vqcc-grcx
[#6]: https://github.com/fedify-dev/fedify/issues/6
[#53]: https://github.com/fedify-dev/fedify/issues/53
[#65]: https://github.com/fedify-dev/fedify/issues/65
[#66]: https://github.com/fedify-dev/fedify/issues/66
[#70]: https://github.com/fedify-dev/fedify/issues/70
[#81]: https://github.com/fedify-dev/fedify/issues/81
[#85]: https://github.com/fedify-dev/fedify/issues/85
[#92]: https://github.com/fedify-dev/fedify/pull/92
[#104]: https://github.com/fedify-dev/fedify/issues/104
[#105]: https://github.com/fedify-dev/fedify/issues/105
[#107]: https://github.com/fedify-dev/fedify/issues/107


Version 0.11.3
--------------

Released on July 15, 2024.

 -  Fixed a bug where use of `Federation.setInboxDispatcher()` after
    `Federation.setInboxListeners()` had caused a `RouterError` to be
    thrown even if the paths match.  [[#101] by Fabien O'Carroll]

[#101]: https://github.com/fedify-dev/fedify/pull/101


Version 0.11.2
--------------

Released on July 9, 2024.

 -  Fixed a vulnerability of SSRF via DNS rebinding in the built-in document
    loader.  [[CVE-2024-39687]]

     -  The `fetchDocumentLoader()` function now throws an error when the given
        domain name has any records referring to a private network address.
     -  The `getAuthenticatedDocumentLoader()` function now returns a document
        loader that throws an error when the given domain name has any records
        referring to a private network address.


Version 0.11.1
--------------

Released on July 5, 2024.

 -  Fixed a SSRF vulnerability in the built-in document loader.
    [[CVE-2024-39687]]

     -  The `fetchDocumentLoader()` function now throws an error when the given
        URL is not an HTTP or HTTPS URL or refers to a private network address.
     -  The `getAuthenticatedDocumentLoader()` function now returns a document
        loader that throws an error when the given URL is not an HTTP or HTTPS
        URL or refers to a private network address.


Version 0.11.0
--------------

Released on June 29, 2024.

 -  Improved runtime type error messages for Activity Vocabulary API.  [[#79]]

 -  Added `suppressError` option to dereferencing accessors of Activity
    Vocabulary classes.

 -  Added more collection dispatchers.  [[#78]]

     -  Added `Federation.setInboxDispatcher()` method.  [[#71]]
     -  Added `Federation.setLikedDispatcher()` method.
     -  Added `Context.getLikedUri()` method.
     -  Added `{ type: "liked"; handle: string }` case to `ParseUriResult` type.
     -  Renamed `linked` property (which was a typo) to `liked` in
        `Application`, `Group`, `Organization`, `Person`, and `Service` classes.
     -  Added `Federation.setFeaturedDispatcher()` method.
     -  Added `Context.getFeaturedUri()` method.
     -  Added `{ type: "featured"; handle: string }` case to `ParseUriResult`
        type.
     -  Added `Federation.setFeaturedTagsDispatcher()` method.
     -  Added `Context.getFeaturedTagsUri()` method.
     -  Added `{ type: "featuredTags"; handle: string }` case to
        `ParseUriResult` type.

 -  Frequently used JSON-LD contexts are now preloaded.  [[#74]]

     -  The `fetchDocumentLoader()` function now preloads the following JSON-LD
        contexts:

         -  <https://www.w3.org/ns/activitystreams>
         -  <https://w3id.org/security/v1>
         -  <https://w3id.org/security/data-integrity/v1>
         -  <https://www.w3.org/ns/did/v1>
         -  <https://w3id.org/security/multikey/v1>

     -  The default `rules` for `kvCache()` function are now 5 minutes for all
        URLs.

 -  Added `Invite` class to Activity Vocabulary API.
    [[#65], [#80] by Randy Wressell]

 -  Added `Join` class to Activity Vocabulary API.
    [[#65], [#80] by Randy Wressell]

 -  Added `Leave` class to Activity Vocabulary API.
    [[#65], [#80] by Randy Wressell]

 -  Added `Listen` class to Activity Vocabulary API.
    [[#65], [#80] by Randy Wressell]

 -  Added `Offer` class to Activity Vocabulary API.
    [[#65], [#76] by Lee Dogeon]

 -  The below properties of `Collection` and `CollectionPage` in Activity
    Vocabulary API now do not accept `Link` objects:

     -  `Collection.current`
     -  `Collection.first`
     -  `Collection.last`
     -  `CollectionPage.partOf`
     -  `CollectionPage.next`
     -  `CollectionPage.prev`

 -  Added `featured` property to `Actor` types in Activity Vocabulary API.
    [[#78]]

     -  Added `Application.getFeatured()` method.
     -  Added `Application.featuredId` property.
     -  `new Application()` constructor now accepts `featured` option.
     -  `Application.clone()` method now accepts `featured` option.
     -  Added `Group.getFeatured()` method.
     -  Added `Group.featuredId` property.
     -  `new Group()` constructor now accepts `featured` option.
     -  `Group.clone()` method now accepts `featured` option.
     -  Added `Organization.getFeatured()` method.
     -  Added `Organization.featuredId` property.
     -  `new Organization()` constructor now accepts `featured` option.
     -  `Organization.clone()` method now accepts `featured` option.
     -  Added `Person.getFeatured()` method.
     -  Added `Person.featuredId` property.
     -  `new Person()` constructor now accepts `featured` option.
     -  `Person.clone()` method now accepts `featured` option.
     -  Added `Service.getFeatured()` method.
     -  Added `Service.featuredId` property.
     -  `new Service()` constructor now accepts `featured` option.
     -  `Service.clone()` method now accepts `featured` option.

 -  Added `featuredTags` property to `Actor` types in Activity Vocabulary API.
    [[#78]]

     -  Added `Application.getFeaturedTags()` method.
     -  Added `Application.featuredTagsId` property.
     -  `new Application()` constructor now accepts `featuredTags` option.
     -  `Application.clone()` method now accepts `featuredTags` option.
     -  Added `Group.getFeaturedTags()` method.
     -  Added `Group.featuredTagsId` property.
     -  `new Group()` constructor now accepts `featuredTags` option.
     -  `Group.clone()` method now accepts `featuredTags` option.
     -  Added `Organization.getFeaturedTags()` method.
     -  Added `Organization.featuredTagsId` property.
     -  `new Organization()` constructor now accepts `featuredTags` option.
     -  `Organization.clone()` method now accepts `featuredTags` option.
     -  Added `Person.getFeaturedTags()` method.
     -  Added `Person.featuredTagsId` property.
     -  `new Person()` constructor now accepts `featuredTags` option.
     -  `Person.clone()` method now accepts `featuredTags` option.
     -  Added `Service.getFeaturedTags()` method.
     -  Added `Service.featuredTagsId` property.
     -  `new Service()` constructor now accepts `featuredTags` option.
     -  `Service.clone()` method now accepts `featuredTags` option.

 -  Added `target` property to `Activity` class in Activity Vocabulary API.

     -  Added `Activity.getTarget()` method.
     -  Added `Activity.getTargets()` method.
     -  Added `Activity.targetId` property.
     -  Added `Activity.targetIds` property.
     -  `new Activity()` constructor now accepts `target` option.
     -  `new Activity()` constructor now accepts `targets` option.
     -  `Activity.clone()` method now accepts `target` option.
     -  `Activity.clone()` method now accepts `targets` option.

 -  Added `result` property to `Activity` class in Activity Vocabulary API.

     -  Added `Activity.getResult()` method.
     -  Added `Activity.getResults()` method.
     -  Added `Activity.resultId` property.
     -  Added `Activity.resultIds` property.
     -  `new Activity()` constructor now accepts `result` option.
     -  `new Activity()` constructor now accepts `results` option.
     -  `Activity.clone()` method now accepts `result` option.
     -  `Activity.clone()` method now accepts `results` option.

 -  Added `origin` property to `Activity` class in Activity Vocabulary API.

     -  Added `Activity.getOrigin()` method.
     -  Added `Activity.getOrigins()` method.
     -  Added `Activity.originId` property.
     -  Added `Activity.originIds` property.
     -  `new Activity()` constructor now accepts `origin` option.
     -  `new Activity()` constructor now accepts `origins` option.
     -  `Activity.clone()` method now accepts `origin` option.
     -  `Activity.clone()` method now accepts `origins` option.

 -  Added `instrument` property to `Activity` class in Activity Vocabulary API.

     -  Added `Activity.getInstrument()` method.
     -  Added `Activity.getInstruments()` method.
     -  Added `Activity.instrumentId` property.
     -  Added `Activity.instrumentIds` property.
     -  `new Activity()` constructor now accepts `instrument` option.
     -  `new Activity()` constructor now accepts `instruments` option.
     -  `Activity.clone()` method now accepts `instrument` option.
     -  `Activity.clone()` method now accepts `instruments` option.

 -  The `items` property of `OrderedCollection` and `OrderedCollectionPage`
    in Activity Vocabulary API is now represented as `orderedItems`
    (was `items`) in JSON-LD.

 -  The key pair or the key pair for signing outgoing HTTP requests made from
    the shared inbox now can be configured.  This improves the compatibility
    with other ActivityPub implementations that require authorized fetches
    (i.e., secure mode).

     -  Added `SharedInboxKeyDispatcher` type.
     -  Renamed `InboxListenerSetter` interface to `InboxListenerSetters`.
     -  Added `InboxListenerSetters.setSharedKeyDispatcher()` method.

 -  Followed up the [change in `eddsa-jcs-2022` specification][eddsa-jcs-2022]
    for Object Integrity Proofs.  [[FEP-8b32], [#54]]

[eddsa-jcs-2022]: https://codeberg.org/fediverse/fep/pulls/338
[#54]: https://github.com/fedify-dev/fedify/issues/54
[#71]: https://github.com/fedify-dev/fedify/issues/71
[#74]: https://github.com/fedify-dev/fedify/issues/74
[#76]: https://github.com/fedify-dev/fedify/pull/76
[#78]: https://github.com/fedify-dev/fedify/issues/78
[#79]: https://github.com/fedify-dev/fedify/issues/79
[#80]: https://github.com/fedify-dev/fedify/pull/80


Version 0.10.2
--------------

Released on July 9, 2024.

 -  Fixed a vulnerability of SSRF via DNS rebinding in the built-in document
    loader.  [[CVE-2024-39687]]

     -  The `fetchDocumentLoader()` function now throws an error when the given
        domain name has any records referring to a private network address.
     -  The `getAuthenticatedDocumentLoader()` function now returns a document
        loader that throws an error when the given domain name has any records
        referring to a private network address.


Version 0.10.1
--------------

Released on July 5, 2024.

 -  Fixed a SSRF vulnerability in the built-in document loader.
    [[CVE-2024-39687]]

     -  The `fetchDocumentLoader()` function now throws an error when the given
        URL is not an HTTP or HTTPS URL or refers to a private network address.
     -  The `getAuthenticatedDocumentLoader()` function now returns a document
        loader that throws an error when the given URL is not an HTTP or HTTPS
        URL or refers to a private network address.


Version 0.10.0
--------------

Released on June 18, 2024.

Starting with this release, Fedify, previously distributed under [AGPL 3.0],
is now distributed under the [MIT License] to encourage wider adoption.

 -  Besides RSA-PKCS#1-v1.5, Fedify now supports Ed25519 for signing and
    verifying the activities.  [[#55]]

     -  Added an optional parameter to `generateCryptoKeyPair()` function,
        `algorithm`, which can be either `"RSASSA-PKCS1-v1_5"` or `"Ed25519"`.
     -  The `importJwk()` function now accepts Ed25519 keys.
     -  The `exportJwk()` function now exports Ed25519 keys.
     -  The `importSpki()` function now accepts Ed25519 keys.
     -  The `exportJwk()` function now exports Ed25519 keys.

 -  Now multiple key pairs can be registered for an actor.  [[FEP-521a], [#55]]

     -  Added `Context.getActorKeyPairs()` method.
     -  Deprecated `Context.getActorKey()` method.
        Use `Context.getActorKeyPairs()` method instead.
     -  Added `ActorKeyPair` interface.
     -  Added `ActorCallbackSetters.setKeyPairsDispatcher()` method.
     -  Added `ActorKeyPairsDispatcher` type.
     -  Deprecated `ActorCallbackSetters.setKeyPairDispatcher()` method.
     -  Deprecated `ActorKeyPairDispatcher` type.
     -  Deprecated the third parameter of the `ActorDispatcher` callback type.
        Use `Context.getActorKeyPairs()` method instead.

 -  Added `Multikey` class to Activity Vocabulary API.  [[FEP-521a], [#55]]

     -  Added `importMultibaseKey()` function.
     -  Added `exportMultibaseKey()` function.

 -  Added `assertionMethod` property to the `Actor` types in the Activity
    Vocabulary API.  [[FEP-521a], [#55]]

     -  Added `Application.getAssertionMethod()` method.
     -  Added `Application.getAssertionMethods()` method.
     -  `new Application()` constructor now accepts `assertionMethod` option.
     -  `new Application()` constructor now accepts `assertionMethods` option.
     -  `Application.clone()` method now accepts `assertionMethod` option.
     -  `Application.clone()` method now accepts `assertionMethods` option.
     -  Added `Group.getAssertionMethod()` method.
     -  Added `Group.getAssertionMethods()` method.
     -  `new Group()` constructor now accepts `assertionMethod` option.
     -  `new Group()` constructor now accepts `assertionMethods` option.
     -  `Group.clone()` method now accepts `assertionMethod` option.
     -  `Group.clone()` method now accepts `assertionMethods` option.
     -  Added `Organization.getAssertionMethod()` method.
     -  Added `Organization.getAssertionMethods()` method.
     -  `new Organization()` constructor now accepts `assertionMethod` option.
     -  `new Organization()` constructor now accepts `assertionMethods` option.
     -  `Organization.clone()` method now accepts `assertionMethod` option.
     -  `Organization.clone()` method now accepts `assertionMethods` option.
     -  Added `Person.getAssertionMethod()` method.
     -  Added `Person.getAssertionMethods()` method.
     -  `new Person()` constructor now accepts `assertionMethod` option.
     -  `new Person()` constructor now accepts `assertionMethods` option.
     -  `Person.clone()` method now accepts `assertionMethod` option.
     -  `Person.clone()` method now accepts `assertionMethods` option.
     -  Added `Service.getAssertionMethod()` method.
     -  Added `Service.getAssertionMethods()` method.
     -  `new Service()` constructor now accepts `assertionMethod` option.
     -  `new Service()` constructor now accepts `assertionMethods` option.
     -  `Service.clone()` method now accepts `assertionMethod` option.
     -  `Service.clone()` method now accepts `assertionMethods` option.

 -  Added `DataIntegrityProof` class to Activity Vocabulary API.
    [[FEP-8b32], [#54]]

 -  Added `proof` property to the `Object` class in the Activity
    Vocabulary API.  [[FEP-8b32], [#54]]

     -  Added `Object.getProof()` method.
     -  Added `Object.getProofs()` method.
     -  `new Object()` constructor now accepts `proof` option.
     -  `new Object()` constructor now accepts `proofs` option.
     -  `Object.clone()` method now accepts `proof` option.
     -  `Object.clone()` method now accepts `proofs` option.

 -  Implemented Object Integrity Proofs.  [[FEP-8b32], [#54]]

     -  If there are any Ed25519 key pairs, the `Context.sendActivity()` and
        `Federation.sendActivity()` methods now make Object Integrity Proofs
        for the activity to be sent.
     -  If the incoming activity has Object Integrity Proofs, the inbox listener
        now verifies them and ignores HTTP Signatures (if any).
     -  Added `signObject()` function.
     -  Added `SignObjectOptions` interface.
     -  Added `createProof()` function.
     -  Added `CreateProofOptions` interface.
     -  Added `verifyObject()` function.
     -  Added `VerifyObjectOptions` interface.
     -  Added `verifyProof()` function.
     -  Added `VerifyProofOptions` interface.
     -  Added `SenderKeyPair` interface.
     -  The type of `Federation.sendActivity()` method's first parameter became
        `SenderKeyPair[]` (was `{ keyId: URL; privateKey: CryptoKey }`).
     -  The `Context.sendActivity()` method's first parameter now accepts
        `SenderKeyPair[]` as well.

 -  In the future, `Federation` class will become an interface.
    For the forward compatibility, the following changes are made:

     -  Added `createFederation()` function.
     -  Added `CreateFederationOptions` interface.
     -  Deprecated `new Federation()` constructor.  Use `createFederation()`
        function instead.
     -  Deprecated `FederationParameters` interface.

 -  Added `Arrive` class to Activity Vocabulary API.
    [[#65], [#68] by Randy Wressell]

 -  Added `Question` class to Activity Vocabulary API.

 -  Added `context` option to `Object.toJsonLd()` method.  This applies to
    any subclasses of the `Object` class too.

 -  Deprecated `treatHttps` option in `FederationParameters` interface.
    Instead, use the [x-forwarded-fetch] library to recognize the
    `X-Forwarded-Host` and `X-Forwarded-Proto` headers.

 -  Removed the `Federation.handle()` method which was deprecated in version
    0.6.0.

 -  Removed the `integrateHandlerOptions()` function from
    `@fedify/fedify/x/fresh` which was deprecated in version 0.6.0.

 -  Ephemeral actors and inboxes that the `fedify inbox` command spawns are
    now more interoperable with other ActivityPub implementations.

     -  Ephemeral actors now have the following properties: `summary`,
        `following`, `followers`, `outbox`, `manuallyApprovesFollowers`, and
        `url`.
     -  Improved the compatibility of the `fedify inbox` command with Misskey
        and Mitra.

 -  Added more log messages using the [LogTape] library.  Currently the below
    logger categories are used:

     -  `["fedify", "sig", "proof"]`
     -  `["fedify", "sig", "key"]`
     -  `["fedify", "vocab", "lookup"]`
     -  `["fedify", "webfinger", "lookup"]`

[AGPL 3.0]: https://www.gnu.org/licenses/agpl-3.0.en.html
[MIT License]: https://minhee.mit-license.org/
[FEP-521a]: https://w3id.org/fep/521a
[#55]: https://github.com/fedify-dev/fedify/issues/55
[#68]: https://github.com/fedify-dev/fedify/pull/68


Version 0.9.3
-------------

Released on July 9, 2024.

 -  Fixed a vulnerability of SSRF via DNS rebinding in the built-in document
    loader.  [[CVE-2024-39687]]

     -  The `fetchDocumentLoader()` function now throws an error when the given
        domain name has any records referring to a private network address.
     -  The `getAuthenticatedDocumentLoader()` function now returns a document
        loader that throws an error when the given domain name has any records
        referring to a private network address.


Version 0.9.2
-------------

Released on July 5, 2024.

 -  Fixed a SSRF vulnerability in the built-in document loader.
    [[CVE-2024-39687]]

     -  The `fetchDocumentLoader()` function now throws an error when the given
        URL is not an HTTP or HTTPS URL or refers to a private network address.
     -  The `getAuthenticatedDocumentLoader()` function now returns a document
        loader that throws an error when the given URL is not an HTTP or HTTPS
        URL or refers to a private network address.


Version 0.9.1
-------------

Released on June 13, 2024.

 -  Fixed a bug of Activity Vocabulary API that `clone()` method of Vocabulary
    classes had not cloned the `id` property from the source object.


Version 0.9.0
-------------

Released on June 2, 2024.

 -  Added `Tombstone` class to Activity Vocabulary API.

 -  Added `Hashtag` class to Activity Vocabulary API.  [[#48]]

 -  Added `Emoji` class to Activity Vocabulary API.  [[#48]]

 -  Added an actor handle normalization function.

     -  Added `normalizeActorHandle()` function.
     -  Added `NormalizeActorHandleOptions` interface.
     -  The `getActorHandle()` function now guarantees that the returned
        actor handle is normalized.
     -  Added the second optional parameter to `getActorHandle()` function.
     -  The return type of `getActorHandle()` function became
        ``Promise<`@${string}@${string}` | `${string}@${string}`>``
        (was ``Promise<`@${string}@${string}`>``).

 -  Added `excludeBaseUris` option to `Context.sendActivity()` and
    `Federation.sendActivity()` methods.

     -  Added `SendActivityOptions.excludeBaseUris` property.
     -  Added `ExtractInboxesParameters.excludeBaseUris` property.

 -  The `Context` now can parse URIs of objects, inboxes, and collections as
    well as actors.

     -  Added `Context.parseUri()` method.
     -  Added `ParseUriResult` type.
     -  Deprecated `Context.getHandleFromActorUri()` method.

 -  The time window for signature verification is now configurable.  [[#52]]

     -  The default time window for signature verification is now a minute (was
        30 seconds).
     -  Added `signatureTimeWindow` option to `FederationParameters` interface.
     -  Added `VerifyOptions` interface.
     -  The signature of the `verify()` function is revamped; it now optionally
        takes a `VerifyOptions` object as the second parameter.

 -  Renamed the `@fedify/fedify/httpsig` module to `@fedify/fedify/sig`, and
    also:

     -  Deprecated `sign()` function.  Use `signRequest()` instead.
     -  Deprecated `verify()` function.  Use `verifyRequest()` instead.
     -  Deprecated `VerifyOptions` interface.  Use `VerifyRequestOptions`
        instead.

 -  When signing an HTTP request, the `algorithm` parameter is now added to
    the `Signature` header.  This change improves the compatibility with
    Misskey and other implementations that require the `algorithm` parameter.

 -  Added more log messages using the [LogTape] library.  Currently the below
    logger categories are used:

     -  `["fedify", "federation", "actor"]`
     -  `["fedify", "federation", "http"]`
     -  `["fedify", "sig", "http"]`
     -  `["fedify", "sig", "key"]`
     -  `["fedify", "sig", "owner"]`

[#48]: https://github.com/fedify-dev/fedify/issues/48
[#52]: https://github.com/fedify-dev/fedify/issues/52


Version 0.8.0
-------------

Released on May 6, 2024.

 -  The CLI toolchain for testing and debugging is now available on JSR:
    [@fedify/cli].  You can install it with
    `deno install -A --unstable-fs --unstable-kv --unstable-temporal -n fedify jsr:@fedify/cli`,
    or download a standalone executable from the [releases] page.

     -  Added `fedify` command.
     -  Added `fedify lookup` subcommand.
     -  Added `fedify inbox` subcommand.

 -  Implemented [followers collection synchronization mechanism][FEP-8fcf].

     -  Added `RequestContext.sendActivity()` overload that takes `"followers"`
        as the second parameter.
     -  Added the second type parameter to `CollectionCallbackSetters`
        interface.
     -  Added the second type parameter to `CollectionDispatcher` type.
     -  Added the fourth parameter to `CollectionDispatcher` type.
     -  Added the second type parameter to `CollectionCounter` type.
     -  Added the third parameter to `CollectionCounter` type.
     -  Added the second type parameter to `CollectionCursor` type.
     -  Added the third parameter to `CollectionCursor` type.

 -  Relaxed the required type for activity recipients.

     -  Added `Recipient` interface.
     -  The type of the second parameter of `Context.sendActivity()` method
        became `Recipient | Recipient[]` (was `Actor | Actor[]`).  However,
        since `Recipient` is a supertype of `Actor`, the existing code should
        work without any change.

 -  Followers collection now has to consist of `Recipient` objects only.
    (It could consist of `URL`s as well as `Actor`s before.)

     -  The type of `Federation.setFollowersDispatcher()` method's second
        parameter became `CollectionDispatcher<Recipient, TContextData, URL>`
        (was `CollectionDispatcher<Actor | URL, TContextData>`).

 -  Some of the responsibility of a document loader was separated to a context
    loader and a document loader.

     -  Added `contextLoader` option to constructors, `fromJsonLd()` static
        methods, `clone()` methods, and all non-scalar accessors (`get*()`) of
        Activity Vocabulary classes.
     -  Renamed `documentLoader` option to `contextLoader` in `toJsonLd()`
        methods of Activity Vocabulary objects.
     -  Added `contextLoader` option to `LookupObjectOptions` interface.
     -  Added `contextLoader` property to `Context` interface.
     -  Added `contextLoader` option to `FederationParameters` interface.
     -  Renamed `documentLoader` option to `contextLoader` in
        `RespondWithObjectOptions` interface.
     -  Added `GetKeyOwnerOptions` interface.
     -  The type of the second parameter of `getKeyOwner()` function became
        `GetKeyOwnerOptions` (was `DocumentLoader`).
     -  Added `DoesActorOwnKeyOptions` interface.
     -  The type of the third parameter of `doesActorOwnKey()` function became
        `DoesActorOwnKeyOptions` (was `DocumentLoader`).

 -  Added `width` and `height` properties to `Document` class for better
    compatibility with Mastodon.  [[#47]]

     -  Added `Document.width` property.
     -  Added `Document.height` property.
     -  `new Document()` constructor now accepts `width` option.
     -  `new Document()` constructor now accepts `height` option.
     -  `Document.clone()` method now accepts `width` option.
     -  `Document.clone()` method now accepts `height` option.

 -  Removed the dependency on *@js-temporal/polyfill* on Deno, and Fedify now
    requires `--unstable-temporal` flag.  On other runtime, it still depends
    on *@js-temporal/polyfill*.

 -  Added more log messages using the [LogTape] library.  Currently the below
    logger categories are used:

     -  `["fedify", "federation", "collection"]`
     -  `["fedify", "httpsig", "verify"]`
     -  `["fedify", "runtime", "docloader"]`

 -  Fixed a bug where the authenticated document loader had thrown `InvalidUrl`
    error when the URL redirection was involved in Bun.

 -  Fixed a bug of `lookupObject()` that it had failed to look up the actor
    object when WebFinger response had no links with
    `"type": "application/activity+json"` but had
    `"type": "application/ld+json; profile=\"https://www.w3.org/ns/activitystreams\""`.

[releases]: https://github.com/fedify-dev/fedify/releases
[#47]: https://github.com/fedify-dev/fedify/issues/47


Version 0.7.0
-------------

Released on April 23, 2024.

 -  Added `PUBLIC_COLLECTION` constant for [public addressing].

 -  `Federation` now supports [authorized fetch] for actor dispatcher and
    collection dispatchers.

     -  Added `ActorCallbackSetters.authorize()` method.
     -  Added `CollectionCallbackSetters.authorize()` method.
     -  Added `AuthorizedPredicate` type.
     -  Added `RequestContext.getSignedKey()` method.
     -  Added `RequestContext.getSignedKeyOwner()` method.
     -  Added `FederationFetchOptions.onUnauthorized` option for handling
        unauthorized fetches.
     -  Added `getKeyOwner()` function.

 -  The default implementation of `FederationFetchOptions.onNotAcceptable`
    option now responds with `Vary: Accept, Signature` header.

 -  Added log messages using the [LogTape] library.  Currently the below
    logger categories are used:

     -  `["fedify"]`
     -  `["fedify", "federation"]`
     -  `["fedify", "federation", "inbox"]`
     -  `["fedify", "federation", "outbox"]`

 -  Added `RequestContext.getActor()` method.

 -  Activity Vocabulary classes now have `typeId` static property.

 -  Dispatcher setters and inbox listener setters in `Federation` now take
    a path as `` `${string}{handle}${string}` `` instead of `string`
    so that it is more type-safe.

 -  Added generalized object dispatchers.  [[#33]]

     -  Added `Federation.setObjectDispatcher()` method.
     -  Added `ObjectDispatcher` type.
     -  Added `ObjectAuthorizePredicate` type.
     -  Added `Context.getObjectUri()` method.
     -  Added `RequestContext.getObject()` method.

[public addressing]: https://www.w3.org/TR/activitypub/#public-addressing
[authorized fetch]: https://swicg.github.io/activitypub-http-signature/#authorized-fetch
[#33]: https://github.com/fedify-dev/fedify/issues/33


Version 0.6.1
-------------

Released on April 17, 2024.

 -  Fixed a bug of `new Federation()` constructor that if it is once called
    the process will never exit.  [[#39]]

[#39]: https://github.com/fedify-dev/fedify/issues/39


Version 0.6.0
-------------

Released on April 9, 2024.

 -  `DocumentLoader` is now propagated to the loaded remote objects from
    Activity Vocabulary objects.  [[#27]]

     -  Added `options` parameter to Activity Vocabulary constructors.
     -  Added `options` parameter to `clone()` method of Activity Vocabulary
        objects.
     -  The Activity Vocabulary object passed to `InboxListener` now implicitly
        loads remote object with an authenticated `DocumentLoader`.

 -  Added `Federation.fetch()` method.

     -  Deprecated `Federation.handle()` method.  Use `Federation.fetch()`
        method instead.
     -  Renamed `FederationHandlerParameters` type to `FederationFetchOptions`.
     -  Added `integrateFetchOptions()` function.
     -  Deprecated `integrateHandlerOptions()` function.

 -  Added `@fedify/fedify/x/hono` module for integrating with [Hono] middleware.
    [[#25]]

     -  Added `federation()` function.
     -  Added `ContextDataFactory` type.

 -  `Context.sendActivity()` method now throws `TypeError` instead of silently
    failing when the given `Activity` object lacks the actor property.

 -  `Context.sendActivity()` method now uses an authenticated document
    loader under the hood.

 -  Added outbox error handler to `Federation`.

     -  Added `onOutboxError` option to `new Federation()` constructor.
     -  Added `OutboxErrorHandler` type.

[Hono]: https://hono.dev/
[#25]: https://github.com/fedify-dev/fedify/issues/25
[#27]: https://github.com/fedify-dev/fedify/issues/27


Version 0.5.2
-------------

Released on April 17, 2024.

 -  Fixed a bug of `new Federation()` constructor that if it is once called
    the process will never exit.  [[#39]]


Version 0.5.1
-------------

Released on April 5, 2024.

 -  Fixed a bug of `Federation` that its actor/collection dispatchers had done
    content negotiation before determining if the resource exists or not.
    It also fixed a bug that `integrateHandler()` from `@fedify/fedify/x/fresh`
    had responded with `406 Not Acceptable` instead of `404 Not Found` when
    the resource does not exist in the web browser.  [[#34]]

[#34]: https://github.com/fedify-dev/fedify/issues/34


Version 0.5.0
-------------

Released on April 2, 2024.

 -  Fedify is now available on npm: [@fedify/fedify].  [[#24]]

 -  Abstract key–value store for caching.

     -  Added `KvStore` interface.
     -  Added `KvStoreSetOptions` interface.
     -  Added `KvKey` type.
     -  Added `DenoKvStore` class.
     -  `KvCacheParameters.kv` option now accepts a `KvStore` instead of
        `Deno.Kv`.
     -  `KvCacheParameters.prefix` option now accepts a `KvKey` instead of
        `Deno.KvKey`.
     -  `FederationParameters.kv` option now accepts a `KvStore` instead of
        `Deno.Kv`.
     -  `FederationKvPrefixes.activityIdempotence` option now accepts a `KvKey`
        instead of `Deno.KvKey`.
     -  `FederationKvPrefixes.remoteDocument` option now accepts a `KvKey`
        instead of `Deno.KvKey`.

 -  Abstract message queue for outgoing activities.

     -  Added `MessageQueue` interface.
     -  Added `MessageQueueEnqueueOptions` interface.
     -  Added `InProcessMessageQueue` class.
     -  Added `FederationParameters.queue` option.

 -  Added `@fedify/fedify/x/denokv` module for adapting `Deno.Kv` to `KvStore`
    and `MessageQueue`.  It is only available in Deno runtime.

     -  Added `DenoKvStore` class.
     -  Added `DenoKvMessageQueue` class.

 -  Added `PropertyValue` to Activity Vocabulary API.  [[#29]]

     -  Added `PropertyValue` class.
     -  `new Object()` constructor's `attachments` option now accepts
        `PropertyValue` objects.
     -  `new Object()` constructor's `attachment` option now accepts
        a `PropertyValue` object.
     -  `Object.getAttachments()` method now yields `PropertyValue` objects
        besides `Object` and `Link` objects.
     -  `Object.getAttachment()` method now returns a `PropertyValue` object
        besides an `Object` and a `Link` object.
     -  `Object.clone()` method's `attachments` option now accepts
        `PropertyValue` objects.
     -  `Object.clone()` method's `attachment` option now accepts
        a `PropertyValue` object.

 -  Removed dependency on *jose*.

     -  Added `exportSpki()` function.
     -  Added `importSpki()` function.

 -  Fixed a bug that `Application.manuallyApprovesFollowers`,
    `Group.manuallyApprovesFollowers`, `Organization.manuallyApprovesFollowers`,
    `Person.manuallyApprovesFollowers`, and `Service.manuallyApprovesFollowers`
    properties were not properly displayed in Mastodon.

[@fedify/fedify]: https://www.npmjs.com/package/@fedify/fedify
[#24]: https://github.com/fedify-dev/fedify/discussions/24
[#29]: https://github.com/fedify-dev/fedify/issues/29


Version 0.4.0
-------------

Released on March 26, 2024.

 -  Added `@fedify/fedify/x/fresh` module for integrating with [Fresh]
    middleware.

     -  Added `integrateHandler()` function.
     -  Added `integrateHandlerOptions()` function.

 -  Added `getActorHandle()` function.

 -  Fedify now has authenticated document loader.  [[#12]]

     -  Added `Context.getDocumentLoader()` method.
     -  Added `getAuthenticatedDocumentLoader()` function.
     -  Added `AuthenticatedDocumentLoaderFactory` type.
     -  Added `authenticatedDocumentLoaderFactory` option to `new Federation()`
        constructor.
     -  `Context.documentLoader` property now returns an authenticated document
        loader in personal inbox listeners.  (Note that it's not affected in
        shared inbox listeners.)

 -  Added singular accessors to `Object`'s `icon` and `image` properties.

     -  `new Object()` constructor now accepts `icon` option.
     -  `new Object()` constructor now accepts `image` option.
     -  Added `Object.getIcon()` method.
     -  Added `Object.getImage()` method.
     -  `Object.clone()` method now accepts `icon` option.
     -  `Object.clone()` method now accepts `image` option.

 -  `Object`'s `icon` and `image` properties no more accept `Link` objects.

     -  `new Object()` constructor's `icons` option no more accepts `Link`
        objects.
     -  `new Object()` constructor's `images` option no more accepts `Link`
        objects.
     -  `Object.getIcons()` method no more yields `Link` objects.
     -  `Object.getImages()` method no more yields `Link` objects.
     -  `Object.clone()` method's `icons` option no more accepts `Link` objects.
     -  `Object.clone()` method's `images` option no more accepts `Link`
        objects.

 -  `Object`'s `attributedTo` property was renamed to `attribution`.

     -  `new Object()` constructor's `attributedTo` option was renamed to
        `attribution`.
     -  `new Object()` constructor's `attributedTos` option was renamed to
        `attributions`.
     -  `Object.getAttributedTo()` method is renamed to
        `Object.getAttribution()`.
     -  `Object.getAttributedTos()` method is renamed to
        `Object.getAttributions()`.
     -  `Object.clone()` method's `attributedTo` option is renamed to
        `attribution`.
     -  `Object.clone()` method's `attributedTos` option is renamed to
        `attributions`.

 -  `Object`'s `attribution` property (was `attributedTo`) now accepts only
    `Actor` objects.

     -  `new Object()` constructor's `attribution` option (was `attributedTo`)
        now accepts only an `Actor` object.
     -  `new Object()` constructor's `attributions` option (was `attributedTos`)
        now accepts only `Actor` objects.
     -  `Object.getAttribution()` method (was `getAttributedTo()`) now returns
        only an `Actor` object.
     -  `Object.getAttributions()` method (was `getAttributedTos()`) now returns
        only `Actor` objects.
     -  `Object.clone()` method's `attribution` option (`attributedTo`) now
        accepts only an `Actor` object.
     -  `Object.clone()` method's `attributions` option (`attributedTos`) now
        accepts only `Actor` objects.

 -  `Activity`'s `object` property no more accepts `Link` objects.

     -  `new Activity()` constructor's `object` option no more accepts a `Link`
        object.
     -  `new Activity()` constructor's `objects` option no more accepts `Link`
        objects.
     -  `Activity.getObject()` method no more returns a `Link` object.
     -  `Activity.getObjects()` method no more returns `Link` objects.
     -  `Activity.clone()` method's `object` option no more accepts a `Link`
        object.
     -  `Activity.clone()` method's `objects` option no more accepts `Link`
        objects.

 -  `Activity`'s `actor` property now accepts only `Actor` objects.

     -  `new Activity()` constructor's `actor` option now accepts only
        an `Actor` object.
     -  `new Activity()` constructor's `actors` option now accepts only `Actor`
        objects.
     -  `Activity.getActor()` method now returns only an `Actor` object.
     -  `Activity.getActors()` method now returns only `Actor` objects.
     -  `Activity.clone()` method's `actor` option now accepts only an `Actor`
        object.
     -  `Activity.clone()` method's `actors` option now accepts only `Actor`
        objects.

 -  Added `sensitive` property to `Object` class.

     -  `new Object()` constructor now accepts `sensitive` option.
     -  Added `Object.sensitive` attribute.
     -  `Object.clone()` method now accepts `sensitive` option.

 -  Now `lookupWebFinger()` follows redirections.

 -  The `http://webfinger.net/rel/profile-page` links in WebFinger responses
    now omit `type` property.

[Fresh]: https://fresh.deno.dev/
[#12]: https://github.com/fedify-dev/fedify/issues/12


Version 0.3.0
-------------

Released on March 15, 2024.

 -  Added utility functions for responding with an ActivityPub object:

     -  Added `respondWithObject()` function.
     -  Added `respondWithObjectIfAcceptable()` function.
     -  Added `RespondWithObjectOptions` interface.

 -  Added utility functions for generating and exporting cryptographic keys
    which are compatible with popular ActivityPub software:

     -  Added `generateCryptoKeyPair()` function.
     -  Added `exportJwk()` function.
     -  Added `importJwk()` function.

 -  The following functions and methods now throw `TypeError` if the specified
    `CryptoKey` is not `extractable`:

     -  `Context.getActorKey()` method
     -  `Context.sendActivity()` method
     -  `Federation.sendActivity()` method

 -  Added `immediate` option to `Context.sendActivity()` and
    `Federation.sendActivity()` methods.

 -  Added `SendActivityOptions` interface.

 -  Now `onNotFound`/`onNotAcceptable` options are optional for
    `Federation.handle()` method.  [[#9]]

[#9]: https://github.com/fedify-dev/fedify/issues/9


Version 0.2.0
-------------

Released on March 10, 2024.

 -  Implemented [NodeInfo] 2.1 protocol.  [[#1]]

     -  Now `Federation.handle()` accepts requests for */.well-known/nodeinfo*.
     -  Added `Federation.setNodeInfoDispatcher()` method.
     -  Added `Context.getNodeInfoUri()` method.
     -  Added `NodeInfo` interface.
     -  Added `Software` interface.
     -  Added `Protocol` type.
     -  Added `Services` interface.
     -  Added `InboundService` type.
     -  Added `OutboundService` type.
     -  Added `Usage` interface.
     -  Added `NodeInfoDispatcher` type.
     -  Added `nodeInfoToJson()` function.

 -  Implemented [WebFinger] client.

     -  Added `lookupObject()` function.
     -  Added `lookupWebFinger()` function.

 -  `Federation.handle()` now responds with `Access-Control-Allow-Origin: *`
    header for WebFinger requests.

 -  `fetchDocumentLoader()`, the default document loader, now sends
    `Accept: application/activity+json, application/ld+json` header (was
    `Accept: application/ld+json` only).

[NodeInfo]: https://nodeinfo.diaspora.software/
[#1]: https://github.com/fedify-dev/fedify/issues/1
[WebFinger]: https://datatracker.ietf.org/doc/html/rfc7033


Version 0.1.0
-------------

Initial release.  Released on March 8, 2024.

<!-- cSpell: ignore Dogeon Fabien Wressell Emelia Fróði Karlsson -->
<!-- cSpell: ignore Hana Heesun Kyunghee Jiyu Revath Kumar Jaeyeol -->
<!-- cSpell: ignore Jiwon Kwon Hyeonseo Chanhaeng Hasang Hyunchae KeunHyeong -->
<!-- cSpell: ignore Jang Hanarae ByeongJun Subin -->
<!-- cSpell: ignore Wayst Konsole Ghostty Aplc -->
