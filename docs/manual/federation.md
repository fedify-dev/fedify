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

If you set this property, the [`signaturePolicy`](#signaturepolicy) option
chooses the key that the factory gets, and Fedify also puts the policy in
the `signaturePolicy` property of the options that the factory gets, and
the keys that the policy chooses for each HTTP signature scheme in their
`signingKeys` property.  The policy can choose different keys for HTTP Message
Signatures and HTTP Signatures, while the factory gets a single key: the one
for HTTP Message Signatures, or for HTTP Signatures if the policy chooses no
key for the former.  So the factory gets an Ed25519 key if the policy prefers
one for HTTP Message Signatures, and a loader made with that key alone signs
requests only with HTTP Message Signatures.  A factory that passes its options
on to
`getAuthenticatedDocumentLoader()` therefore signs requests with the same
keys as the default loader, e.g., it does not sign requests with a scheme
that the policy turns off:

~~~~ typescript twoslash
import type { KvStore } from "@fedify/fedify";
declare const kv: KvStore;
// ---cut-before---
import {
  createFederation,
  getAuthenticatedDocumentLoader,
} from "@fedify/fedify";

const federation = createFederation<void>({
  kv,
  authenticatedDocumentLoaderFactory: (identity, options) => {
    const loader = getAuthenticatedDocumentLoader(identity, options);
    return (url, loaderOptions) => {
      console.debug("Fetching %s as %s", url, identity.keyId.href);
      return loader(url, loaderOptions);
    };
  },
  signaturePolicy: {
    httpMessageSignatures: { sign: false },
  },
});
~~~~

The options are typed as `AuthenticatedDocumentLoaderFactoryOptions`, so
a factory can read their `signaturePolicy` and `signingKeys` properties
without a type assertion.  A factory that signs requests in its own way
decides how they are signed.  If it passes its options on to
`getAuthenticatedDocumentLoader()` with another key than the one it gets,
it should remove `signingKeys` from them, since the `signingKeys` take
the place of the key that `getAuthenticatedDocumentLoader()` gets.

If no key satisfies the `prefer` list of a scheme, which then does not sign
the requests, `getAuthenticatedDocumentLoader()` logs a warning whenever it
makes a loader.  Fedify has already diagnosed the `signaturePolicy` and
`signingKeys` that it gives the factory, so a loader made with those very
values, e.g., by passing the options on as they are, does not warn again,
while one made with another policy or other keys does.

If the policy has a [signing callback](#deciding-how-to-sign-in-a-callback)
for an HTTP signature scheme, how to sign is decided for each document, after
the factory has been called.  The factory then gets the key that would sign
if every callback chose the default behavior, and `signingKeys` is a function
that takes the URL of a document, calls the callbacks, and returns the keys
that they choose.  `getAuthenticatedDocumentLoader()` calls the function each
time its loader is called, and signs every request that follows from that
call, i.e., redirects, alternate document links, and signature retries, with
the keys that it returned, or with no signature if it returned none.
So a factory that passes its options on still signs as the default loader
does, while a factory that reads `signingKeys` has to tell the two forms
apart.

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

If the [`signaturePolicy`](#signaturepolicy) option turns off signing with
the specification named here, Fedify starts with the other one instead.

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

### `signaturePolicy`

*This API is available since Fedify 2.5.0.*

Configures how Fedify signs what it sends and which signatures it accepts, for
each of the four signature schemes of the fediverse, separately in each
direction:

`httpSignatures`
:   [HTTP Signatures] (draft-cavage-http-signatures-12) of HTTP requests.

`httpMessageSignatures`
:   [RFC 9421] HTTP Message Signatures of HTTP requests.

`linkedDataSignatures`
:   [Linked Data Signatures](./send.md#linked-data-signatures) of activities.

`objectIntegrityProofs`
:   [Object Integrity Proofs](./send.md#object-integrity-proofs) of objects and
    activities.

Each scheme takes a `sign` and a `verify` setting:

 -  `sign: false` makes Fedify send nothing signed with the scheme.
    `sign: { prefer: [...] }` lists, in order of preference, what to sign
    with; Fedify signs with the first of the actor's keys that matches the
    first entry that any key matches.  `sign: "default"` is the same as
    omitting the setting.  `sign` can also be
    a [callback](#deciding-how-to-sign-in-a-callback), and
    `~Context.sendActivity()` can override it for [a single
    activity](./send.md#choosing-signatures-for-a-single-activity).
 -  `verify: false` makes the scheme unable to authenticate anything.
    `verify: { allow: [...] }` lists what the scheme accepts.
 -  An omitted setting keeps the default behavior below.  So does omitting
    the whole option or setting it to `null`.

The entries of HTTP Signatures, HTTP Message Signatures, and the `algorithm` of
a Linked Data Signature suite are Web Crypto style key algorithms, such as
`{ name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }` and `{ name: "Ed25519" }`.
Fedify signs and verifies draft cavage HTTP Signatures and Linked Data
Signatures only with RSA keys, so `{ name: "Ed25519" }` is accepted only by
HTTP Message Signatures, in both of their settings.  An RSA entry
can have a `minModulusLength` in bits, which rules out smaller keys.  Fedify
matches entries against the properties of the actual keys, not against the
algorithm that a signature declares.  The entries of Linked Data Signatures are
suites such as `{ signatureType: "RsaSignature2017" }`, and those of Object
Integrity Proofs are cryptosuites such as `"eddsa-jcs-2022"`.

The defaults are what Fedify did before this option existed:

| Scheme                  | Signs with                                       | Accepts                             |
| ----------------------- | ------------------------------------------------ | ----------------------------------- |
| HTTP Signatures         | The first RSASSA-PKCS1-v1\_5 key                 | RSASSA-PKCS1-v1\_5 keys             |
| HTTP Message Signatures | The first RSASSA-PKCS1-v1\_5 key                 | RSASSA-PKCS1-v1\_5 and Ed25519 keys |
| Linked Data Signatures  | The first RSASSA-PKCS1-v1\_5 key                 | `RsaSignature2017` with RSA keys    |
| Object Integrity Proofs | Every Ed25519 key, which makes one proof per key | `eddsa-jcs-2022`                    |

Future versions of Fedify may change these defaults.  To keep the current
behavior through upgrades, write it explicitly:

~~~~ typescript twoslash
import type { KvStore } from "@fedify/fedify";
declare const kv: KvStore;
// ---cut-before---
import { createFederation } from "@fedify/fedify";

const rsa = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" } as const;

const federation = createFederation<void>({
  kv,
  signaturePolicy: {
    httpSignatures: {
      sign: { prefer: [rsa] },
      verify: { allow: [rsa] },
    },
    httpMessageSignatures: {
      sign: { prefer: [rsa] },
      verify: { allow: [rsa, { name: "Ed25519" }] },
    },
    linkedDataSignatures: {
      sign: { prefer: [{ signatureType: "RsaSignature2017" }] },
      verify: { allow: [{ signatureType: "RsaSignature2017" }] },
    },
    objectIntegrityProofs: {
      sign: { prefer: ["eddsa-jcs-2022"] },
      verify: { allow: ["eddsa-jcs-2022"] },
    },
  },
});
~~~~

This is not exactly the default for Object Integrity Proofs, though: with an
explicit `prefer`, Fedify signs an activity with a single key, i.e., the first
Ed25519 key, instead of every Ed25519 key.  The `mode` of a `sign` setting
is `"first-match"`, which makes one proof, and no mode makes one proof per
key yet.  So if your application intentionally sends several proofs per
activity, it cannot pin that behavior yet; omit the `sign` setting of
`objectIntegrityProofs` to keep it for now.  Likewise, an explicit `sign`
setting of `httpMessageSignatures` makes a single signature per request.

`createFederation()` throws a `TypeError` if the policy is invalid, e.g., if it
has an empty `prefer` or `allow` list, or an unknown algorithm or cryptosuite.
To turn a direction off, use `false` instead of an empty list.

#### Stopping sending Linked Data Signatures

An application that does not want to send Linked Data Signatures anymore, but
still has to accept them from servers that send nothing else:

~~~~ typescript twoslash
import type { KvStore } from "@fedify/fedify";
declare const kv: KvStore;
// ---cut-before---
import { createFederation } from "@fedify/fedify";

const federation = createFederation<void>({
  kv,
  signaturePolicy: {
    linkedDataSignatures: { sign: false },
  },
});
~~~~

#### Raising the floor of RSA key sizes

An application that signs with a 4096-bit RSA key, and accepts only RSA keys
of at least 2048 bits:

~~~~ typescript twoslash
import type { KvStore } from "@fedify/fedify";
declare const kv: KvStore;
// ---cut-before---
import { createFederation } from "@fedify/fedify";

const rsa = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" } as const;
const rsa4096 = { ...rsa, minModulusLength: 4096 } as const;
const rsa2048 = { ...rsa, minModulusLength: 2048 } as const;

const federation = createFederation<void>({
  kv,
  signaturePolicy: {
    httpSignatures: {
      sign: { prefer: [rsa4096] },
      verify: { allow: [rsa2048] },
    },
    httpMessageSignatures: {
      sign: { prefer: [rsa4096] },
      verify: { allow: [rsa2048, { name: "Ed25519" }] },
    },
    linkedDataSignatures: {
      sign: {
        prefer: [{ signatureType: "RsaSignature2017", algorithm: rsa4096 }],
      },
      verify: {
        allow: [{ signatureType: "RsaSignature2017", algorithm: rsa2048 }],
      },
    },
  },
});
~~~~

If the 4096-bit key is not the actor's first key, the actor document has to
publish it as well; see [*Publishing the keys that the policy
chooses*](#publishing-the-keys-that-the-policy-chooses).

#### Ed25519 keys for HTTP Message Signatures

By default, Fedify signs HTTP Message Signatures with the first RSA key of
an actor.  An application whose actors have Ed25519 keys can prefer them
instead, while keeping RSA keys for actors that have no Ed25519 key:

~~~~ typescript twoslash
import type { KvStore } from "@fedify/fedify";
declare const kv: KvStore;
// ---cut-before---
import { createFederation } from "@fedify/fedify";

const federation = createFederation<void>({
  kv,
  signaturePolicy: {
    httpMessageSignatures: {
      sign: {
        prefer: [
          { name: "Ed25519" },
          { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
        ],
      },
    },
  },
});
~~~~

HTTP Signatures still sign with the first RSA key, so servers that do not
accept HTTP Message Signatures yet get them through [double-knocking].
The actor document has to publish the Ed25519 key as a `CryptographicKey`
too, as described below.

#### Publishing the keys that the policy chooses

Every key that the policy can choose for HTTP Signatures, HTTP Message
Signatures, or Linked Data Signatures has to be published in the actor
document under its actual signing key ID.  Fedify names the keys of
the [actor key pairs dispatcher](./actor.md#public-keys-of-an-actor)
`#main-key`, `#key-2`, `#key-3`, and so on in their order (see
[*Actor key pairs*](./context-advanced.md#actor-key-pairs), and
[*Gateway keys of portable actors*](./actor.md#gateway-keys-of-portable-actors)
for portable actors), and these signatures name the key by that ID.  Verifiers,
including Fedify, look the ID up among the actor's `publicKey`s, i.e., its
`CryptographicKey`s, not among its `assertionMethod`s, whose Multikey IDs are
`#multikey-1`, `#multikey-2`, and so on.

So if the policy can choose a key other than the first one, e.g., an Ed25519
key that is not the first key, or a larger RSA key that comes after a smaller
one, an actor dispatcher that publishes only the first key, as in the basic
example of [*Public keys of an `Actor`*](./actor.md#public-keys-of-an-actor),
makes the signatures with that key unverifiable.  Publish all the keys
instead, keeping the first key first:

~~~~ typescript twoslash
import { type Federation } from "@fedify/fedify";
import { Person } from "@fedify/vocab";
const federation = null as unknown as Federation<void>;
// ---cut-before---
federation.setActorDispatcher("/users/{identifier}", async (ctx, identifier) => {
  const keys = await ctx.getActorKeyPairs(identifier);
  return new Person({
    id: ctx.getActorUri(identifier),
    preferredUsername: identifier,
    // Every key under its signing key ID, i.e., #main-key, #key-2, ...:
    publicKeys: keys.map((key) => key.cryptographicKey),
    assertionMethods: keys.map((key) => key.multikey),
  });
});
~~~~

Keys whose IDs are DID URLs, such as the `did:key` key of a portable actor
that you pass to `~Context.sendActivity()`, never sign HTTP requests,
whatever the policy prefers, since their IDs do not lead verifiers to
a `CryptographicKey`; they only make Object Integrity Proofs.

#### Deciding how to sign in a callback

The `sign` setting of a scheme can be a function, which decides the setting
for each activity instead of once for the whole application.  E.g.,
an application that moves its actors to Object Integrity Proofs in stages can
keep some of them from attaching new proofs to their `Create` activities:

~~~~ typescript twoslash
import type { KvStore } from "@fedify/fedify";
declare const kv: KvStore;
// ---cut-before---
import { createFederation } from "@fedify/fedify";
import { Create } from "@fedify/vocab";

interface AppData {
  useLegacySignatures(identifier: string): Promise<boolean>;
}

const federation = createFederation<AppData>({
  kv,
  signaturePolicy: {
    objectIntegrityProofs: {
      async sign(ctx, { activity, sender }) {
        if (
          activity instanceof Create &&
          sender.type === "actor" &&
          await ctx.data.useLegacySignatures(sender.identifier)
        ) {
          return false;
        }
        return { prefer: ["eddsa-jcs-2022"] };
      },
    },
  },
});
~~~~

A callback gets the `Context` and what is about to be signed, and returns what
the `sign` setting would otherwise be: `false`, `{ prefer: [...] }`, or
`"default"`.  Returning `undefined` is the same as returning `"default"`.
It can be asynchronous.  The `verify` settings cannot be callbacks.

The callbacks of `linkedDataSignatures` and `objectIntegrityProofs` get
the `activity` and its `sender`, which is either
`{ type: "actor", identifier }` or, if key pairs were passed to
`~Context.sendActivity()`, `{ type: "keys", keyIds }`.  Fedify calls
the callback of each scheme once per `~Context.sendActivity()` call, after
the [activity transformers](./send.md#activity-transformers) and before it
creates any signature or proof.  A scheme that the call sets in
its [`signing` option](./send.md#choosing-signatures-for-a-single-activity)
does not have its callback called.

The callbacks of `httpSignatures` and `httpMessageSignatures` are called for
two kinds of requests, which the `kind` of their input tells apart:

`"delivery"`
:   The requests that deliver an activity.  The input has the `activity` and
    its `sender` as above.

`"document-fetch"`
:   The requests of an [authenticated document
    loader](./context.md#getting-an-authenticated-documentloader).  The input
    has the `url` that the loader was called with and the `signer`, which has
    the same shape as a `sender`.  Fedify calls the callbacks each time
    the loader is called, and signs the redirects, alternate document links,
    and signature retries that follow from that call as decided for that URL.

E.g., an application can sign the documents that one of its actors fetches
from a server that is known to accept Ed25519 keys with such a key, while
deliveries and other fetches are signed as usual:

~~~~ typescript twoslash
import type { KvStore } from "@fedify/fedify";
declare const kv: KvStore;
// ---cut-before---
import { createFederation } from "@fedify/fedify";

const federation = createFederation<void>({
  kv,
  signaturePolicy: {
    httpMessageSignatures: {
      sign(_ctx, input) {
        if (
          input.kind === "document-fetch" &&
          input.signer.type === "actor" &&
          input.signer.identifier === "alice" &&
          input.url.origin === "https://social.example"
        ) {
          return { prefer: [{ name: "Ed25519" }] };
        }
        return undefined;
      },
    },
  },
});
~~~~

What the callbacks decide for an activity is stored in its queued messages,
with `undefined` stored as `"default"`, so
[fan-out](./send.md#how-fan-out-works) and retries sign as decided without
calling the callbacks again, even if the workers have another policy.  The
workers therefore have to run Fedify 2.5.0 or later before such an activity is
enqueued.

If a callback returns an invalid setting, or throws, the call of
`~Context.sendActivity()` or of the document loader fails with that error.

A callback that is called for a document fetch is held to
the [timeout](./context.md#timeouts) and the abort signal of that call of
the loader, as the fetch itself is, so a callback that does not settle in time
fails the call.  The callbacks are called even if the signer has no key that
can sign HTTP requests; the document is then fetched without a signature.

Fedify does not call the callbacks, so that their schemes sign by default,
in these cases:

 -  When `~InboxContext.forwardActivity()` or [portable inbox
    forwarding](./portable.md) forwards an activity.
 -  When a queue worker loads documents to parse a queued activity.
 -  When a queue worker gets a message that stores no decision for a scheme,
    e.g., one that was enqueued before the callback was added.

> [!TIP]
> TypeScript widens the type of the only literal that an `async` function
> returns, so an `async` callback that returns nothing but `false`, or nothing
> but `"default"`, does not type-check.  Write `return false as const;`,
> declare the return type, or make the callback synchronous.

#### How the policy applies

When sending:

 -  The policy chooses the keys among the ones that
    the [actor key pairs dispatcher](./actor.md#public-keys-of-an-actor)
    returns, or that you pass to `~Context.sendActivity()`.  Each HTTP
    signature scheme may sign with a different key.
 -  If no key matches an explicit `prefer`, e.g., if the actor has no key of
    that kind at all, Fedify sends the message without that signature, and
    logs a warning with the scheme, the policy, and the algorithms and sizes
    of the actor's keys under the `["fedify", "federation", "signature-policy"]`
    category.  The warning is logged once per activity rather than once per
    recipient inbox, unless the activity is sent again with other keys.
 -  If one of the two HTTP signature schemes is turned off, [double-knocking]
    never retries with, nor remembers, the scheme that is turned off, even if
    the [`firstKnock`](#firstknock) option or a remembered choice names it.
    Fedify also does not answer an [`Accept-Signature`
    challenge](./send.md#accept-signature-negotiation) if `sign` of
    `httpMessageSignatures` is `false`, nor a challenge that asks for more
    than one signature if it is an explicit setting, which allows only one.
 -  If `prefer` of `httpMessageSignatures` chooses an Ed25519 key, HTTP
    Signatures still sign with an RSA key, which draft cavage requires.
    [Double-knocking] falls back to HTTP Signatures with that RSA key, and
    uses it first for a server that is remembered to accept only them.
    If HTTP Signatures are turned off, or the actor has no RSA key, a request
    is signed only with the Ed25519 key, and is not retried with HTTP
    Signatures.  An `Accept-Signature` challenge that asks for the `ed25519`
    algorithm is answered with the Ed25519 key.
 -  The policy also applies to queued deliveries, forwarded activities, and
    the authenticated document loaders of `~Context.getDocumentLoader()`.
    If you provide
    the
    [`authenticatedDocumentLoaderFactory`](#authenticateddocumentloaderfactory)
    option, though, the factory gets the key that the policy chooses for
    HTTP Message Signatures, or for HTTP Signatures if those are turned off,
    and the policy and the keys that it chooses for each scheme in its
    options.  The loader follows the policy only if the factory passes its
    options on to `getAuthenticatedDocumentLoader()`.
 -  `~InboxContext.forwardActivity()` and [portable inbox
    forwarding](./portable.md) keep the Linked Data Signatures and Object
    Integrity Proofs of the forwarded activity as they are, since Fedify does
    not create them.  The policy only chooses how to sign the HTTP requests.
 -  The settings that the [`signing`
    option](./send.md#choosing-signatures-for-a-single-activity) of
    `~Context.sendActivity()` or a [signing
    callback](#deciding-how-to-sign-in-a-callback) gives for an activity are
    stored in its queued messages.  Unlike the policy itself, they do not
    change for the messages already in the queue when you change the policy.
 -  Fedify creates Linked Data Signatures and Object Integrity Proofs before it
    enqueues an activity for delivery, but signs HTTP requests when the queue
    delivers them.  So if you change the policy and restart the server, the
    messages already in the outbox queue keep the Linked Data Signatures and
    Object Integrity Proofs that the old policy chose, while the new policy
    chooses how to sign their HTTP requests.
 -  An activity that is [fanned out](./send.md#how-fan-out-works) is
    enqueued before Fedify creates its Linked Data Signature, though, so for
    the fan-out messages already in the queue, the new policy chooses
    the Linked Data Signature too.  Their Object Integrity Proofs, which are
    created before they are enqueued, are kept as they are, but if the old
    policy created none, e.g., because `sign` of `objectIntegrityProofs` was
    `false`, the new policy may create them when the fan-out messages are
    processed.

> [!WARNING]
> If `sign` of `objectIntegrityProofs` is `false`, Fedify does not create
> proofs for the activities of [portable actors](./portable.md) either.
> Receivers authenticate such activities only by their proofs, so they reject
> them unless you sign them with `signObject()` before sending them; Fedify
> keeps such proofs.  Fedify logs a warning when it sends a portable activity
> without a proof.

When receiving:

 -  A scheme whose `verify` is `false`, or which does not allow the key or the
    cryptosuite of a signature, cannot authenticate the request or activity.
    If another scheme authenticates it, it is accepted.
 -  If an object carries several Object Integrity Proofs, e.g., a proof set,
    the proofs whose cryptosuite `verify` does not allow are skipped, and the
    other proofs have to authenticate the object.  A proof that is allowed but
    fails to verify still makes the object fail, and so does a proof that
    names no cryptosuite, no verification method, or a purpose other than
    `assertionMethod`.  Fedify does not require `created` or `proofValue` of
    a proof that it skips, since what a proof has to contain depends on its
    cryptosuite.
 -  If `verify` of `httpMessageSignatures` is `false`, a request that carries
    both a draft-cavage `Signature` header and a `Signature-Input` header is
    verified as HTTP Signatures (draft-cavage).  Otherwise, the inbox
    responds with `401 Unauthorized`, and
    the [`onUnverifiedActivity()`](./inbox.md#handling-unverified-activities)
    hook gets a reason whose `type` is `"policy-rejected"`.
 -  Activities of portable actors are authenticated only by their Object
    Integrity Proofs.  If `verify` of `objectIntegrityProofs` is `false`,
    they are rejected.  Activities without an actor, which only listeners
    that allow them get, need an authenticated principal, which any scheme
    that the policy does not turn off, e.g., HTTP Signatures, can provide.
 -  The inbox does not challenge senders with `Accept-Signature` if `verify` of
    `httpMessageSignatures` is `false`.
 -  `~RequestContext.getSignedKey()`, `~Context.verifyPortableObject`, and
    `~Context.routeActivity()` apply the policy too.
 -  Keys of [portable actors](./portable.md), which the Object Integrity Proofs
    of their documents vouch for, are cached separately for each `verify`
    setting of `objectIntegrityProofs`, so a key cached under one setting is
    neither accepted nor rejected from the cache after you change it.

`createFederation()` logs warnings about settings that are likely mistakes,
e.g., when [`firstKnock`](#firstknock), or its default, names a scheme whose
`sign` is `false`, when `sign` is `false` for both HTTP signature schemes,
which makes Fedify send activities without HTTP signatures,
or when every scheme's `verify` is `false`, which rejects every incoming
activity unless `~FederationOptions.skipSignatureVerification` is turned on.

> [!NOTE]
> The low-level functions that verify signatures, such as `verifyRequest()`,
> `verifyJsonLd()`, `verifyObject()`, and `verifyProof()`, take
> the `signaturePolicy` option as well, but each of them applies only the
> policy of its own scheme.  If you use them on their own, you have to
> combine their results yourself: e.g., an activity whose Linked Data
> Signature `verifyJsonLd()` rejects by the policy is not authenticated by
> that signature, and it is up to you to require another scheme instead.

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
attempts and a maximum delay of 12 hours.

You can fully customize the retry policy by providing a custom function that
satisfies the `RetryPolicy` type.  Or you can adjust the parameters of
the `createExponentialBackoffRetryPolicy()` function, which is a default
implementation of the retry policy.

> [!NOTE]
> This policy is ignored when using message queue backends that provide native
> retry mechanisms (`MessageQueue.nativeRetrial` is `true`).  In such cases,
> the backend's native retry logic takes precedence.

### `inboxRetryPolicy`

*This API is available since Fedify 0.12.0.*

The retry policy for processing incoming activities.

By default, this uses an exponential backoff strategy with a maximum of 10
attempts and a maximum delay of 12 hours.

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
