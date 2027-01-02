---
description: >-
  The Federation object is the main entry point of the Fedify library.
  This section explains the key features of the Federation object.
---

Federation
==========

The `Federation` object is the main entry point of the Fedify library.
It provides a set of methods to configure and run the federated server.
The key features of the `Federation` object are as follows:

 -  Registering an [actor dispatcher](./actor.md)
 -  Registering [inbox listeners](./inbox.md)
 -  Registering [collections](./collections.md)
 -  Registering [object dispatchers](./object.md)
 -  Creating a `Context` object
 -  Maintaining a queue of [outgoing activities](./send.md)
 -  Registering a [NodeInfo dispatcher](./nodeinfo.md)

You can create a `Federation` object by calling `createFederation()` function
with a configuration object:

~~~~ typescript twoslash
import { createFederation, MemoryKvStore } from "@fedify/fedify";

const federation = createFederation<void>({
  kv: new MemoryKvStore(),
  // Omitted for brevity; see the following sections for details.
});
~~~~


Constructor parameters
----------------------

The `createFederation()` function takes an object with the following
properties.  Some of them are required:

### `kv`

*Required.*  The `~FederationOptions.kv` property is a `KvStore` instance
that the `Federation` object uses to store several kinds of cache data and
to maintain the queue of outgoing activities.

`KvStore` is an abstract interface that represents a key–value store.
Fedify provides the built-in `MemoryKvStore` class for testing and
development purposes.

As separate packages, [`@fedify/redis`] provides [`RedisKvStore`] class, which
is a Redis-backed implementation for production use, [`@fedify/postgres`]
provides [`PostgresKvStore`] class, which is a PostgreSQL-backed implementation
for production use, and [`@fedify/mysql`] provides [`MysqlKvStore`] class, which
is a MySQL/MariaDB-backed implementation for production use.

The [`@fedify/denokv`] package provides `DenoKvStore` for existing Deno
applications, but it is deprecated since Fedify 2.5.0 and will be removed in
Fedify 3.0.0.  Prefer `SqliteKvStore` from [`@fedify/sqlite`] for local or
single-node deployments.

Further details are explained in the [*Key–value store* section](./kv.md).

[`@fedify/redis`]: https://github.com/fedify-dev/fedify/tree/main/packages/redis
[`RedisKvStore`]: https://jsr.io/@fedify/redis/doc/kv/~/RedisKvStore
[`@fedify/postgres`]: https://github.com/fedify-dev/fedify/tree/main/packages/postgres
[`PostgresKvStore`]: https://jsr.io/@fedify/postgres/doc/kv/~/PostgresKvStore
[`@fedify/mysql`]: https://github.com/fedify-dev/fedify/tree/main/packages/mysql
[`MysqlKvStore`]: https://jsr.io/@fedify/mysql/doc/kv/~/MysqlKvStore
[`@fedify/denokv`]: https://github.com/fedify-dev/fedify/tree/main/packages/denokv
[`@fedify/sqlite`]: https://github.com/fedify-dev/fedify/tree/main/packages/sqlite

### `kvPrefixes`

The `~FederationOptions.kvPrefixes` property is an object that contains
the key prefixes for the cache data.  The following are the key prefixes
that the `Federation` object uses:

`~FederationKvPrefixes.activityIdempotence`
:   The key prefix used for storing whether activities have already been
    processed or not.  `["_fedify", "activityIdempotence"]` by default.

`~FederationKvPrefixes.remoteDocument`
:   The key prefix used for storing remote JSON-LD documents.
    `["_fedify", "remoteDocument"]` by default.

`~FederationKvPrefixes.publicKey`
:   *This API is available since Fedify 0.12.0.*

    The key prefix used for caching public keys.  `["_fedify", "publicKey"]`
    by default.

`~FederationKvPrefixes.httpMessageSignaturesSpec`
:   *This API is available since Fedify 1.6.0.*

    The key prefix used for caching HTTP Message Signatures spec.  The cached
    spec is used to reduce the number of attempts to make signed requests
    ([double-knocking] technique).
    `["_fedify", "httpMessageSignaturesSpec"]` by default.

`~FederationKvPrefixes.portableInboxForwarding`
:   *This API is available since Fedify 2.4.0.*

    The key prefix used for remembering which activities received in
    [FEP-ef61] portable inboxes have been forwarded to which gateways, so that
    each activity is forwarded at most once (see the [*Portable inboxes*
    section](./inbox.md#portable-inboxes)).
    `["_fedify", "portableInboxForwarding"]` by default.

[double-knocking]: https://swicg.github.io/activitypub-http-signature/#how-to-upgrade-supported-versions
[FEP-ef61]: https://w3id.org/fep/ef61

### `publicKeyTtl`

*This API is available since Fedify 2.4.0.*

The `~FederationOptions.publicKeyTtl` property is the time-to-live for
a remote actor's public key cached under
`~FederationKvPrefixes.publicKey`.  It is 30 days by default.  Once
an entry expires, the next signature verification that needs the key
refetches it from the remote server and caches it again:

~~~~ typescript twoslash
import { createFederation, MemoryKvStore } from "@fedify/fedify";

const federation = createFederation<void>({
  kv: new MemoryKvStore(),
  publicKeyTtl: { days: 7 },  // [!code highlight]
});
~~~~

### `httpMessageSignaturesSpecTtl`

*This API is available since Fedify 2.4.0.*

The `~FederationOptions.httpMessageSignaturesSpecTtl` property is
the time-to-live for a remote origin's remembered HTTP Message Signatures
spec cached under `~FederationKvPrefixes.httpMessageSignaturesSpec`.
It is 90 days by default.  Once an entry expires, the next delivery to that
origin relearns the spec by [double-knocking] and remembers it again:

~~~~ typescript twoslash
import { createFederation, MemoryKvStore } from "@fedify/fedify";

const federation = createFederation<void>({
  kv: new MemoryKvStore(),
  httpMessageSignaturesSpecTtl: { days: 30 },  // [!code highlight]
});
~~~~

> [!TIP]
> Both TTLs trade storage against remote requests.  See
> [*Bounding how long cache entries live*](./kv.md#bounding-how-long-cache-entries-live)
> for what shortening or lengthening them costs.

### `portableInboxForwarding`

*This API is available since Fedify 2.4.0.*

The `~FederationOptions.portableInboxForwarding` property configures how
activities received in [FEP-ef61] portable inboxes are forwarded to the other
gateways of their actors (see the [*Forwarding to other gateways*
section](./inbox.md#forwarding-to-other-gateways)).  It is an object with
the following properties, all optional:

`~PortableInboxForwardingOptions.maxTargets`
:   The maximum number of other gateways that a single delivery is forwarded
    to.  Gateways beyond it are skipped with a warning, and `0` turns off
    forwarding.  It is 10 by default.

`~PortableInboxForwardingOptions.ttl`
:   How long Fedify remembers that it has forwarded an activity from
    a portable inbox to a gateway, under
    `~FederationKvPrefixes.portableInboxForwarding`.  Once it expires,
    a redelivery of the activity may be forwarded again.  It is 30 days by
    default.

`~PortableInboxForwardingOptions.deadline`
:   How long a delivery waits for forwarding requests made immediately, i.e.,
    when no outbox queue is configured, before Fedify responds to it.
    Requests still running afterwards continue in the background.  It also
    bounds identifying the gateway that forwarded the delivery, with or
    without an outbox queue, and the activity is forwarded back to that
    gateway if it is not identified in time.  It is 10 seconds by default.

~~~~ typescript twoslash
import { createFederation, MemoryKvStore } from "@fedify/fedify";

const federation = createFederation<void>({
  kv: new MemoryKvStore(),
  portableInboxForwarding: {  // [!code highlight]
    maxTargets: 5,  // [!code highlight]
    ttl: { days: 7 },  // [!code highlight]
    deadline: { seconds: 5 },  // [!code highlight]
  },  // [!code highlight]
});
~~~~

The durations cannot have calendar units, i.e., weeks, months, or years, as
their length depends on the date; use days instead, e.g., `{ days: 7 }`.  A
negative or non-integer `maxTargets`, a `ttl` that is not positive, or a
`deadline` that is negative or longer than 2,147,483,647 milliseconds (about
24.8 days, the longest delay timers support) throws a `RangeError`.

### `queue`

*This API is available since Fedify 0.5.0.*

The `~FederationOptions.queue` property is a `MessageQueue` instance that
the `Federation` object uses to maintain the queue of incoming and outgoing
activities.  If you don't provide this option, activities will not be queued
and will be processed immediately.

`MessageQueue` is an abstract interface that represents a message queue.
Fedify provides the built-in `InProcessMessageQueue` class for testing and
development purposes.

As separate packages, [`@fedify/redis`] provides [`RedisMessageQueue`] class,
which is a Redis-backed implementation for production use,
[`@fedify/postgres`] provides [`PostgresMessageQueue`] class, which is a
PostgreSQL-backed implementation for production use,
[`@fedify/mysql`] provides [`MysqlMessageQueue`] class, which is a
MySQL/MariaDB-backed implementation for production use, and [`@fedify/amqp`]
provides [`AmqpMessageQueue`] class, which is an AMQP broker-backed
implementation for production use.

For existing Deno applications, [`@fedify/denokv`] provides
`DenoKvMessageQueue`, but it is deprecated since Fedify 2.5.0 and will be
removed in Fedify 3.0.0.  Prefer `SqliteMessageQueue` from
[`@fedify/sqlite`] for local or single-node deployments.

Further details are explained in the [*Message queue* section](./mq.md).

> [!IMPORTANT]
> While the `queue` option is optional, it is highly recommended to provide
> a message queue implementation in production environments.  If you don't
> provide a message queue implementation, activities will not be queued and
> will be sent immediately.  This can make delivery of activities unreliable
> and can cause performance issues.

> [!TIP]
> Since Fedify 1.3.0, you can separately configure the message queue for
> incoming and outgoing activities by providing an object with `inbox` and
> `outbox` properties:
>
> ~~~~ typescript twoslash
> import {
>   createFederation,
>   type KvStore,
>   MemoryKvStore,
>   type MessageQueue,
> } from "@fedify/fedify";
> import { PostgresMessageQueue } from "@fedify/postgres";
> import { RedisMessageQueue } from "@fedify/redis";
> import postgres from "postgres";
> import Redis from "ioredis";
>
> createFederation<void>({
> kv: null as unknown as KvStore,
> // ---cut-before---
> queue: {
>   inbox: new PostgresMessageQueue(
>     postgres("postgresql://user:pass@localhost/db")
>   ),
>   outbox: new RedisMessageQueue(() => new Redis()),
> }
> // ---cut-after---
> });
> ~~~~
>
> Or, you can provide a message queue for only the `inbox` or `outbox` by
> omitting the other:
>
> ~~~~ typescript twoslash
> import {
>   createFederation,
>   type KvStore,
>   MemoryKvStore,
>   type MessageQueue,
> } from "@fedify/fedify";
> import { PostgresMessageQueue } from "@fedify/postgres";
> import postgres from "postgres";
>
> createFederation<void>({
> kv: null as unknown as KvStore,
> // ---cut-before---
> queue: {
>   inbox: new PostgresMessageQueue(
>     postgres("postgresql://user:pass@localhost/db")
>   ),
>   // outbox is not provided; outgoing activities will not be queued.
> }
> // ---cut-after---
> });
> ~~~~

[`RedisMessageQueue`]: https://jsr.io/@fedify/redis/doc/mq/~/RedisMessageQueue
[`PostgresMessageQueue`]: https://jsr.io/@fedify/postgres/doc/mq/~/PostgresMessageQueue
[`MysqlMessageQueue`]: https://jsr.io/@fedify/mysql/doc/mq/~/MysqlMessageQueue
[`@fedify/amqp`]: https://github.com/fedify-dev/fedify/tree/main/packages/amqp
[`AmqpMessageQueue`]: https://jsr.io/@fedify/amqp/doc/mq/~/AmqpMessageQueue

### `manuallyStartQueue`

*This API is available since Fedify 0.12.0.*

Whether to start the task queue manually or automatically.

If `true`, the task queue will not start automatically and you need to
manually start it by calling the `Federation.startQueue()` method.  On runtimes
that cannot start workers in the request process, such as Cloudflare Workers,
`Federation.processQueuedTask()` consumes the messages instead, so you still set
this option to `true`.

If `false`, the task queue will start automatically as soon as the first
task is enqueued.

By default, the queue starts automatically.

> [!NOTE]
> Automatic startup is best-effort.  If a queue cannot start listening
> (for example, when `MessageQueue.listen()` throws), Fedify logs a warning
> through [LogTape](./log.md) once per `Federation` instance instead of
> producing an unhandled promise rejection.  The failed worker is not retried by
> later requests, and the application keeps running without it, so restart the
> process or recreate the federation after fixing the queue.  Explicitly calling
> `Federation.startQueue()` reports the error to the caller instead of logging
> it.

> [!TIP]
> This option is useful when you want to separately deploy the web server
> and the task queue worker.  In this case, you can start the task queue
> in the worker process, and the web server process doesn't start the task
> queue, but only enqueues tasks.  Of course, in this case, you need to
> provide a `MessageQueue` backend that can be shared between the web server
> and the worker process (e.g., a Redis-backed message queue) as
> the [`queue`](#queue) option.

### `documentLoaderFactory`

*This API is available since Fedify 1.4.0.*

A factory function that creates a JSON-LD `DocumentLoader` that the `Federation`
object uses to load remote JSON-LD documents.  The factory function takes
a `DocumentLoaderFactoryOptions` object and returns a `DocumentLoader`
function.

Usually, you don't need to set this property because the default document
loader is sufficient for most cases.  The default document loader
caches the loaded documents in the key–value store.

See the
[*Getting a `DocumentLoader`* section](./context.md#getting-a-documentloader)
for details.

### `authenticatedDocumentLoaderFactory`

*This API is available since Fedify 0.4.0.*

A factory function that creates an authenticated document loader function.
The factory function takes the key pair of an actor and returns a document
loader function that loads remote JSON-LD documents as the actor.

Usually, you don't need to set this property because the default document
loader factory is sufficient for most cases.  The default document loader
factory intentionally doesn't cache the loaded documents in the key–value
store.

See the [*Getting an authenticated `DocumentLoader`*
section](./context.md#getting-an-authenticated-documentloader) for details.

### `contextLoaderFactory`

*This API is available since Fedify 1.4.0.*

A factory function to get a JSON-LD context loader that the `Federation`
object uses to load remote JSON-LD contexts.  The type of the factory is
the same as the `documentLoaderFactory`, but their purposes are different
(see also [*Document loader vs. context loader*
section](./context.md#document-loader-vs-context-loader)).

### `documentLoaderTimeout`

*This option is available since Fedify 2.0.37.*

The time limit for each call of the built-in document loader, context loader,
and authenticated document loader, e.g., when Fedify fetches the key of
an HTTP Signature.  It takes a `Temporal.Duration` or a `Temporal.DurationLike`
object.  The limit covers the whole call, including every redirect it follows,
retries, and reading the response body, but not reading from or writing to
the cache.

10 seconds by default.  Set it to `null` to turn off the timeout:

~~~~ typescript twoslash
import { createFederation, MemoryKvStore } from "@fedify/fedify";
// ---cut-before---
const federation = createFederation<void>({
  kv: new MemoryKvStore(),
  documentLoaderTimeout: { seconds: 5 },
});
~~~~

It does not affect the loaders that the [`documentLoaderFactory`],
[`contextLoaderFactory`], and [`authenticatedDocumentLoaderFactory`] options
make.  Note that if you set only `documentLoaderFactory`, it also makes
the context loaders.

See the [*Timeouts* section](./context.md#timeouts) for how a timeout is
reported.

[`documentLoaderFactory`]: #documentloaderfactory
[`contextLoaderFactory`]: #contextloaderfactory
[`authenticatedDocumentLoaderFactory`]: #authenticateddocumentloaderfactory

### `allowPrivateAddress`

*This API is available since Fedify 0.15.0.*

> [!WARNING]
> Do not turn on this option in production environments.  Disallowing fetching
> private network addresses is a security feature to prevent [SSRF] attacks.

Whether to allow private network addresses in the document loader and outbound
activity delivery, including redirects.

Mostly useful for testing purposes.

Turned off by default.

When this option is turned off, Fedify resolves the hostname of every URL it
fetches, checks that all of the resolved addresses are public, and connects
only to the addresses it checked, so that a hostname cannot answer with
a public address for the check and a private address for the connection
(DNS rebinding).  Pinning connections to the checked addresses is possible
only on Node.js (through an [undici] dispatcher) and Bun:

 -  On Bun, deployments that set proxy environment variables should use
    Bun 1.4.3 or later; see [*Bun behind an HTTP
    proxy*](./deploy.md#bun-behind-an-http-proxy).  Bun versions before
    1.3.11 cannot fetch from HTTPS servers on non-default ports; see
    [*HTTPS servers on non-default ports with
    Bun*](./deploy.md#https-servers-on-non-default-ports-with-bun).
 -  On Deno, `fetch()` has no option to specify a resolver or a dispatcher, so
    Fedify cannot close the gap between the check and the connection.
    Deno added a custom resolver only to its Rust API ([denoland/deno#17165],
    [denoland/deno#27740]).  Deploy with `--deny-net` listing the private
    address ranges, as described in [*Restricting outbound connections on
    Deno*](./deploy.md#restricting-outbound-connections-on-deno).  For new and
    long-lived deployments, we recommend Node.js or Bun instead of Deno.

[SSRF]: https://owasp.org/www-community/attacks/Server_Side_Request_Forgery
[undici]: https://undici.nodejs.org/
[denoland/deno#17165]: https://github.com/denoland/deno/issues/17165
[denoland/deno#27740]: https://github.com/denoland/deno/pull/27740

### `benchmarkMode`

*This API is available since Fedify 2.3.0.*

Whether to enable cooperative benchmark mode.  When enabled, Fedify exposes
benchmark endpoints under `/.well-known/fedify/bench/` and configures an
in-process metrics reader for benchmark clients.

This mode changes only benchmark-target defaults:

 -  `allowPrivateAddress` defaults to `true`, unless a custom document loader
    factory is configured.
 -  `signatureTimeWindow` defaults to `false`.
 -  Explicit option values still win.

> [!WARNING]
> Do not enable `benchmarkMode` in production.

See the [*Benchmarking* section](./benchmarking.md) for endpoint details and
safety rules.

### `userAgent`

*This API is available since Fedify 1.3.0.*

The options for making `User-Agent` header in the HTTP requests that Fedify
makes.  By default, it contains the name and version of the Fedify library,
and the name and version of the JavaScript runtime, e.g.:

~~~~
Fedify/1.3.0 (Node.js/v22.10.0)
Fedify/1.3.0 (Bun/1.1.33)
Fedify/1.3.0 (Deno/2.0.4)
~~~~

You can customize the `User-Agent` header by providing options like `software`
and `url`.  For example, if you provide the following options:

~~~~ ts
{
  software: "MyApp/1.0.0",
  url: "https://myinstance.com/"
}
~~~~

The `User-Agent` header will be like:

~~~~
MyApp/1.0.0 (Fedify/1.3.0; Node.js/v22.10.0; +https://myinstance.com/)
~~~~

Or, you can rather provide a custom `User-Agent` string directly instead of
an object for options.

> [!CAUTION]
>
> This settings do not affect the `User-Agent` header of the HTTP requests
> that `lookupWebFinger()`, `lookupObject()`, and `getNodeInfo()` functions
> make, since they do not depend on the `Federation` object.
>
> However, `Context.lookupObject()` method is affected by this settings.

### `firstKnock`

*This API is available since Fedify 1.7.0.*

The HTTP Signatures specification to use for the first signature attempt
when communicating with unknown servers. This option affects the
[double-knocking] mechanism.

When making HTTP requests to servers that haven't been encountered before,
Fedify will first attempt to sign the request using the specified
signature specification. If the request fails, it will retry with the
alternative specification.

Available options are:

`"draft-cavage-http-signatures-12"`
:   [HTTP Signatures], which is obsolete but still widely adopted in
    the fediverse as of May 2025.

`"rfc9421"` (default)
:   [RFC 9421]: HTTP Message Signatures, which is the final revision of
    the specification and is recommended, but not yet widely adopted
    in the fediverse as of May 2025.

Defaults to `"rfc9421"`.

[HTTP Signatures]: https://datatracker.ietf.org/doc/html/draft-cavage-http-signatures-12
[RFC 9421]: https://www.rfc-editor.org/rfc/rfc9421

### `maxHttpSignatures`

*This API is available since Fedify 2.4.0.*

The maximum number of [RFC 9421] signatures of an incoming request to verify,
in the inbox and in `~RequestContext.getSignedKey()`.  Each signature may make
Fedify fetch the key that it names, so only the first ones in the order of
the `Signature-Input` header are verified, and the rest are ignored.  It has
to be a positive integer, or `Infinity` to verify every signature, which lets
a single request make Fedify fetch any number of keys.

Defaults to `3`.  See also the [*Requests with several RFC 9421 signatures*
section](./inbox.md#requests-with-several-rfc-9421-signatures).

### `permanentFailureStatusCodes`

*This API is available since Fedify 2.0.0.*

HTTP status codes that should be treated as permanent delivery failures.
When an inbox returns one of these codes, the delivery will not be retried
and the permanent failure handler (if registered via
`~Federatable.setOutboxPermanentFailureHandler()`) will be called.

By default, `[404, 410]`.

~~~~ typescript twoslash
// @noErrors: 2345
import { createFederation, InProcessMessageQueue } from "@fedify/fedify";

const federation = createFederation({
  // Omitted for brevity; see the related section for details.
  queue: new InProcessMessageQueue(),
  permanentFailureStatusCodes: [404, 410, 451],
});
~~~~

See also the
[*Permanent delivery failure handling*](./send.md#permanent-delivery-failure-handling)
section in the *Sending activities* page for how to register a handler for
permanent delivery failures.

### `outboxRetryPolicy`

*This API is available since Fedify 0.12.0.*

The retry policy for sending activities to recipients' inboxes.

By default, this uses an exponential backoff strategy with a maximum of 10
retries and a maximum delay of 12 hours.  A send can lower this limit with its
[`maxAttempts`](./send.md#limiting-automatic-retries-for-a-send) option.

You can fully customize the retry policy by providing a custom function that
satisfies the `RetryPolicy` type.  Or you can adjust the parameters of
the `createExponentialBackoffRetryPolicy()` function, which is a default
implementation of the retry policy.

> [!NOTE]
> On message queue backends that provide native retry mechanisms
> (`MessageQueue.nativeRetrial` is `true`), the backend retries ordinary
> delivery failures, and this policy does not apply to them.  Fedify still uses
> this policy for the retries it schedules itself on such backends, such as
> those of a send that
> [limits its retries](./send.md#limiting-automatic-retries-for-a-send).

### `inboxRetryPolicy`

*This API is available since Fedify 0.12.0.*

The retry policy for processing incoming activities.

By default, this uses an exponential backoff strategy with a maximum of 10
retries and a maximum delay of 12 hours.

In the same way as the `outboxRetryPolicy` option, you can fully customize
the retry policy by providing a custom function that satisfies the `RetryPolicy`
type.  Or you can adjust the parameters of the built-in
`createExponentialBackoffRetryPolicy()` function.

> [!NOTE]
> This policy is ignored when using message queue backends that provide native
> retry mechanisms (`MessageQueue.nativeRetrial` is `true`).  In such cases,
> the backend's native retry logic takes precedence.

### `activityTransformers`

*This API is available since Fedify 1.4.0.*

Activity transformers are a way to adjust activities before sending them to
the recipients.  It is useful for modifying the activity to fit the recipient's
ActivityPub implementation (which may have some quirks) or for adding some
additional information to the activity.

See the [*Activity transformers* section](./send.md#activity-transformers)
for details.

### `trailingSlashInsensitive`

*This API is available since Fedify 0.12.0.*

Whether the router should be insensitive to trailing slashes in the URL paths.
For example, if this option is `true`, `/foo` and `/foo/` are treated as the
same path.

Turned off by default.

### `tracerProvider`

*This API is available since Fedify 1.3.0.*

The OpenTelemetry tracer provider that the `Federation` object uses to
instrument various parts of Fedify for tracing.  If omitted, it is configured
to use the default tracer provider (i.e., [`trace.getTracerProvider()`]).

For more information, see the [*OpenTelemetry* section](./opentelemetry.md).

[`trace.getTracerProvider()`]: https://open-telemetry.github.io/opentelemetry-js/classes/_opentelemetry_api._opentelemetry_api.TraceAPI.html#gettracerprovider

### `meterProvider`

*This API is available since Fedify 2.3.0.*

The OpenTelemetry meter provider that the `Federation` object uses to record
Fedify metrics.  If omitted, it is configured to use the default meter provider
(i.e., [`metrics.getMeterProvider()`]).

For more information, see the [*OpenTelemetry* section](./opentelemetry.md).

[`metrics.getMeterProvider()`]: https://open-telemetry.github.io/opentelemetry-js/classes/_opentelemetry_api._opentelemetry_api.MetricsAPI.html#getmeterprovider


Builder pattern for structuring
-------------------------------

*This API is available since Fedify 1.6.0.*

If your federated application is large enough, you may want to defer the
instantiation of the `Federation` object until all your dispatchers and
listeners are set up.  This is useful for structuring your code and
avoiding circular dependencies.  Here's a brief instruction on how to
do that:

1.  Instead of instantiating a `Federation` object using `createFederation()`
    function, create a `FederationBuilder` object using
    `createFederationBuilder()` function.
2.  Register your dispatchers and listeners to the `FederationBuilder`
    object as you would do with a regular `Federation` object.
3.  Call the `FederationBuilder.build()` method to create a `Federation`
    object.  This method takes the same options as `createFederation()`
    function, and it returns a `Federation` object.

It looks like this:

~~~~ typescript [federation.ts]
import { createFederationBuilder } from "@fedify/fedify";

export const builder = createFederationBuilder<void>();

// Register your dispatchers and listeners here...
builder.setActorDispatcher(
  "/users/{identifier}",
  async (ctx, identifier) => {
    // Omitted for brevity
  }
);
// ...
~~~~

~~~~ typescript [main.ts]
import { builder } from "./federation.ts";

// Build the `Federation` object
export const federation = await builder.build({
  kv: new MemoryKvStore(),
  // Omitted for brevity; see the following sections for details.
});
~~~~

If you want to access the `Federation` object inside dispatchers or listeners
before the `FederationBuilder` instantiates it, you can use
the `Context.federation` property.  The `Context.federation` property refers
to the `Federation` object that is to be instantiated by the `FederationBuilder`
and is available in the `Context` object passed to the dispatchers and
listeners.  For example, you can access the `Federation` object like this:

~~~~ typescript twoslash
import { type FederationBuilder } from "@fedify/fedify";
import { Person } from "@fedify/vocab";
const builder = null as unknown as FederationBuilder<void>;
// ---cut-before---
builder.setActorDispatcher(
  "/users/{identifier}",
  async (ctx, identifier) => {
    const federation = ctx.federation; // Access the `Federation` object
    // Omitted for brevity
// ---cut-start---
    return new Person({});
// ---cut-end---
  }
);
~~~~


The `~Federation.fetch()` API
-----------------------------

*This API is available since Fedify 0.6.0.*

The `Federation` object provides the `~Federation.fetch()` method to handle
incoming HTTP requests.  The `~Federation.fetch()` method takes an incoming
[`Request`] and returns a [`Response`].

Actually, this interface is de facto standard in the server-side JavaScript
world, and it is inspired by the [`window.fetch()`] method in the browser
environment.

In [Node.js], use the [@hono/node-server] package to adapt the
`~Federation.fetch()` method to the Node.js HTTP server API:

::: code-group

~~~~ sh [Node.js]
npm add @hono/node-server
~~~~

:::

And then, you can use the [`serve()`] function from the package:

::: code-group

~~~~ typescript twoslash [Node.js]
import { type Federation } from "@fedify/fedify";
const federation = null as unknown as Federation<void>;
const request = new Request("");
// ---cut-before---
import { serve } from "@hono/node-server";

serve({
  fetch: (request) => federation.fetch(request, { contextData: undefined }),
})
~~~~

:::

In [Bun] and [Deno], you can pass it to the built-in [`Bun.serve()`] and
[`Deno.serve()`] functions:

::: code-group

~~~~ typescript twoslash [Bun]
import "bun";
import { type Federation } from "@fedify/fedify";
const federation = null as unknown as Federation<void>;
const request = new Request("");
// ---cut-before---
Bun.serve({
  fetch: (request) => federation.fetch(request, { contextData: undefined }),
})
~~~~

~~~~ typescript twoslash [Deno]
import { type Federation } from "@fedify/fedify";
const federation = null as unknown as Federation<void>;
const request = new Request("");
// ---cut-before---
Deno.serve(
  (request) => federation.fetch(request, { contextData: undefined })
);
~~~~

:::

> [!NOTE]
>
> Although a `Federation` object can be directly passed to the HTTP server
> APIs, you would usually integrate it with a web framework.  For details,
> see the [*Integration* section](./integration.md).

[`Request`]: https://developer.mozilla.org/en-US/docs/Web/API/Request
[`Response`]: https://developer.mozilla.org/en-US/docs/Web/API/Response
[`window.fetch()`]: https://developer.mozilla.org/en-US/docs/Web/API/Window/fetch
[Node.js]: https://nodejs.org/
[@hono/node-server]: https://github.com/honojs/node-server
[`serve()`]: https://github.com/honojs/node-server?tab=readme-ov-file#usage
[Bun]: https://bun.sh/
[Deno]: http://deno.com/
[`Bun.serve()`]: https://bun.sh/docs/api/http#bun-serve
[`Deno.serve()`]: https://docs.deno.com/api/deno/~/Deno.serve


How the `Federation` object recognizes the domain name
------------------------------------------------------

By default, the `Federation` object recognizes the domain name of the server by
the [`Host`] header of the incoming HTTP requests.  The `Host` header is
a standard HTTP header that contains the domain name of the server.

However, the `Host` header is not always reliable because it can be
bypassed by a reverse proxy or a load balancer.  If you use a reverse
proxy or a load balancer, you should configure it to pass the original
`Host` header to the server.

Or you can make the `Federation` object recognize the domain name by looking
at the [`X-Forwarded-Host`] header instead of the `Host` header using
the [x-forwarded-fetch] middleware.  To use the `x-forwarded-fetch` middleware,
install the package:

::: code-group

~~~~ sh [Node.js]
npm install x-forwarded-fetch
~~~~

~~~~ sh [Bun]
bun add x-forwarded-fetch
~~~~

~~~~ sh [Deno]
deno add jsr:@hongminhee/x-forwarded-fetch
~~~~

:::

Then, import the package and place the `behindProxy()` middleware in front of
the `Federation.fetch()` method:

::: code-group

~~~~ typescript{2,5} twoslash [Node.js]
import { type Federation } from "@fedify/fedify";
const federation = null as unknown as Federation<void>;
// ---cut-before---
import { serve } from "@hono/node-server";
import { behindProxy } from "x-forwarded-fetch";

serve({
  fetch: behindProxy((request) => federation.fetch(request, { contextData: undefined })),
});
~~~~

~~~~ typescript{1,4} twoslash [Bun]
import "bun";
import { type Federation } from "@fedify/fedify";
const federation = null as unknown as Federation<void>;
// ---cut-before---
import { behindProxy } from "x-forwarded-fetch";

Bun.serve({
  fetch: behindProxy((request) => federation.fetch(request, { contextData: undefined })),
});
~~~~

~~~~ typescript{1,4} twoslash [Deno]
// @noErrors: 2300 2307
import { behindProxy } from "x-forwarded-fetch";
import { type Federation } from "@fedify/fedify";
const federation = null as unknown as Federation<void>;
// ---cut-before---
import { behindProxy } from "@hongminhee/x-forwarded-fetch";

Deno.serve(
  behindProxy(request => federation.fetch(request, { contextData: undefined }))
);
~~~~

:::

> [!TIP]
> When your `Federation` object is integrated with a web framework, you should
> place the `behindProxy()` middleware in front of the framework's `fetch()`
> method, not the `Federation.fetch()` method.

[`Host`]: https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Host
[`X-Forwarded-Host`]: https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/X-Forwarded-Host
[x-forwarded-fetch]: https://github.com/dahlia/x-forwarded-fetch


Explicitly setting the canonical origin
---------------------------------------

*This API is available since Fedify 1.5.0.*

Or you can explicitly set the canonical origin of the server by passing
the `~FederationOptions.origin` option to the `createFederation()`
function.  The `~FederationOptions.origin` option is either a string or
a `FederationOrigin` object, which consists of two fields:
`~FederationOrigin.handleHost` and `~FederationOrigin.webOrigin`.

For example, if you want to set the canonical origin to `https://example.com`,
you can pass the string:

~~~~ typescript twoslash
import { createFederation, type KvStore } from "@fedify/fedify";
// ---cut-before---
const federation = createFederation({
// ---cut-start---
  kv: null as unknown as KvStore,
// ---cut-end---
  origin: "https://example.com",
});
~~~~

> [!NOTE]
> The `~FederationOptions.origin` option has to include the leading
> `https://` or `http://` scheme.

Such a configuration leads the [constructed URLs using
`Context`](./context.md#building-the-object-uris) to use the canonical origin
instead of the origin from the incoming HTTP requests, which avoids constructing
unexpected URLs when a request bypasses a reverse proxy or a load balancer.

> [!CAUTION]
> For example, suppose that your federated server (upstream) is accessible at
> the `http://1.2.3.4:8000` and your load balancer (downstream) is accessible at
> the `https://example.com` and forwards the requests to the upstream server.
> In this case, you should set the canonical origin to `https://example.com` to
> construct the correct URLs.  Otherwise, when some malicious actor directly
> sends a request to the upstream server, the constructed URLs will start with
> `http://1.2.3.4:8000` instead of `https://example.com`, which can lead to
> security issues.

> [!TIP]
> If your federated server needs to support [multiple domains on the same
> server](#virtual-hosting), you would not want to set the canonical origin
> explicitly.  Instead, you should rely on the [`Host`] header or
> [`X-Forwarded-Host`] header to determine the domain name.


Separating WebFinger host from the server origin
------------------------------------------------

*This API is available since Fedify 1.5.0.*

Sometimes you may want to use different domain names for WebFinger handles
(i.e., fediverse handles) and the server origin.  For example, you may want
to use `https://ap.example.com/actors/alice` as an actor URI but want to use
`@alice@example.com` as its fediverse handle.

In such cases, you can set the `~FederationOrigin.handleHost` different from
the `~FederationOrigin.webOrigin` in the `~FederationOptions.origin`
option.  The `~FederationOrigin.handleHost` is used to construct the WebFinger
handles, and the `~FederationOrigin.webOrigin` is used to [construct the URLs
in the `Context` object](./context.md#building-the-object-uris):

~~~~ typescript twoslash
import { createFederation, type KvStore } from "@fedify/fedify";
// ---cut-before---
const federation = createFederation({
// ---cut-start---
  kv: null as unknown as KvStore,
// ---cut-end---
  origin: {
    handleHost: "example.com",
    webOrigin: "https://ap.example.com",
  },
});
~~~~

That is not all.  You also need to make the */.well-known/webfinger* endpoint
of the `~FederationOrigin.handleHost` to redirect to the
*/.well-known/webfinger* endpoint of the `~FederationOrigin.webOrigin` unless
you want to connect the `~FederationOrigin.handleHost` to the same server as
the `~FederationOrigin.webOrigin`.  For example, if your
`~FederationOrigin.handleHost` is served by [Caddy], you can use the following
configuration to redirect the WebFinger requests:

~~~~ caddy
example.com {
  redir /.well-known/webfinger https://ap.example.com/.well-known/webfinger
}
~~~~

Or if you use [nginx], you can use the following configuration:

~~~~ nginx
server {
  server_name example.com;
  location /.well-known/webfinger {
    return 301 https://ap.example.com$request_uri;
  }
}
~~~~

> [!NOTE]
> Even if you set the `~FederationOrigin.handleHost` different from the
> `~FederationOrigin.webOrigin`, the other fediverse handle with the same
> domain name as the `~FederationOrigin.webOrigin` will still be recognized.
>
> In the above example, two fediverse handles are recognized as the same:
>
>  -  `@alice@example.com`
>  -  `@alice@ap.example.com`

[Caddy]: https://caddyserver.com/
[nginx]: https://nginx.org/


Integrating with web frameworks
-------------------------------

`Federation` is designed to be used together with web frameworks.  For details,
see the [*Integration* section](./integration.md).


`TContextData`
--------------

The `Federation` class is a generic class that takes a type parameter named
`TContextData`.  The `TContextData` type is the type of the context data,
which is shared among the actor dispatcher, inbox listener, and other
callback functions.  The `TContextData` type can be `void` if you don't
need to share any context data, but it can be any type if you need to share
context data.

For example, if you want to share a database connection among the actor
dispatcher, inbox listener, and other callback functions, you can set the
`TContextData` type to the type of the database connection:

~~~~ typescript
import { FreshContext } from "$fresh/server.ts";
import { federation } from "../federation.ts"; // Import the `Federation` object
import { DatabasePool, getPool } from "./database.ts";

export async function handler(request: Request, context: FreshContext) {
  return federation.fetch(request, {
    contextData: getPool(),  // [!code highlight]
    onNotFound: context.next.bind(context),
    onNotAcceptable: async (request: Request) => {
      // Omitted for brevity
    }
  });
};
~~~~

The `Context.data` is passed to registered callback functions as their first
parameter within the `Context` object:

~~~~ typescript twoslash
// @noErrors: 2345
import { type Federation } from "@fedify/fedify";
const federation = null as unknown as Federation<void>;
// ---cut-before---
federation.setActorDispatcher("/users/{identifier}", async (ctx, identifier) => {
  // There is a database connection in `ctx.data`.
});
~~~~

Another example is to determine the virtual host of the server based on the
incoming HTTP request.  See the [next section](#virtual-hosting) for details.


Virtual hosting
---------------

*This API is available since Fedify 0.12.0.*

> [!CAUTION]
> You should not [explicitly configure a canonical
> origin](#explicitly-setting-the-canonical-origin) when you want to support
> multiple domains on the same server.

You may want to support multiple domains on the same server, so-called
*virtual hosts*.  To determine the virtual host of the server based on the
incoming HTTP request, you can use `Context.host` that contains
the virtual host information:

~~~~ typescript{2} twoslash
// @noErrors: 2345
import { type Federation } from "@fedify/fedify";
const federation = null as unknown as Federation<void>;
// ---cut-before---
federation.setActorDispatcher("/@{identifier}", (ctx, identifier) => {
  const fullHandle = `${identifier}@${ctx.host}`;
  // Omitted for brevity
});
~~~~

You can access the virtual host information in the actor dispatcher,
inbox listener, and other callback functions.

See also the [*Getting the base URL* section](./context.md#getting-the-base-url)
in the *Context* document.
