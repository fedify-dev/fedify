import type { OutboundObservers } from "./outbound-report.ts";
import type { InboxListenerOptions } from "./activity-listener.ts";
import type { InboxRequestFinishedHandler } from "./inbox-report.ts";
import type {
  Activity,
  Actor,
  Hashtag,
  Object,
  Recipient,
} from "@fedify/vocab";
import type {
  CryptoKeyLike,
  CryptoKeyPairLike,
  DocumentLoader,
  DocumentLoaderFactory,
  GetUserAgentOptions,
} from "@fedify/vocab-runtime";
import type { MeterProvider, TracerProvider } from "@opentelemetry/api";
import type { ActivityTransformer } from "../compat/types.ts";
import type { HttpMessageSignaturesSpec } from "../sig/http.ts";
import type { AuthenticatedDocumentLoaderFactoryOptions } from "../utils/docloader.ts";
import type {
  ActorAliasMapper,
  ActorDispatcher,
  ActorHandleMapper,
  ActorKeyPairsDispatcher,
  AuthorizePredicate,
  CollectionCounter,
  CollectionCursor,
  CollectionDispatcher,
  CustomCollectionCounter,
  CustomCollectionCursor,
  CustomCollectionDispatcher,
  HashlinkMediaDispatcher,
  InboxErrorHandler,
  InboxListener,
  MediaUploaderCallback,
  NodeInfoDispatcher,
  ObjectAuthorizePredicate,
  ObjectDispatcher,
  OutboxErrorHandler,
  OutboxListener,
  OutboxListenerErrorHandler,
  OutboxPermanentFailureHandler,
  PortableActorIdMapper,
  PortableCollectionOwnerMapper,
  SharedInboxKeyDispatcher,
  UnverifiedActivityHandler,
  WebFingerLinksDispatcher,
} from "./callback.ts";
import type { CircuitBreakerOptions } from "./circuit-breaker.ts";
import type { Context, InboxContext, RequestContext } from "./context.ts";
import type { KvStore } from "./kv.ts";
import type {
  FederationKvPrefixes,
  FederationOrigin,
  FederationQueueOptions,
} from "./middleware.ts";
import type { MessageQueue } from "./mq.ts";
import type { Message } from "./queue.ts";
import type { RetryPolicy } from "./retry.ts";
import type { FederationSignaturePolicy } from "./signing.ts";
import type { TaskRegistry } from "./tasks/mod.ts";

/**
 * Options for {@link Federation.startQueue} method.
 * @since 1.0.0
 */
export interface FederationStartQueueOptions {
  /**
   * The signal to abort the task queue.
   */
  signal?: AbortSignal;

  /**
   * Starts the task worker only for the specified queue.  If unspecified,
   * which is the default, the task worker starts for all four queues:
   * inbox, outbox, fanout, and task.
   * @since 1.3.0
   */
  queue?: "inbox" | "outbox" | "fanout" | "task";
}

/**
 * A common interface between {@link Federation} and {@link FederationBuilder}.
 * @template TContextData The context data to pass to the {@link Context}.
 * @since 1.6.0
 */
export interface Federatable<TContextData> extends TaskRegistry<TContextData> {
  /**
   * Registers observers for outgoing activity processing.
   *
   * Each call replaces all previously registered outbound observers.
   * Pass an empty object to clear them.  Fedify copies callbacks and capture policies;
   * later changes to the supplied object do not affect registration.
   * Available on builders and directly created federations.  Building copies
   * the callbacks, and an active send keeps the callback selected at entry.
   * Observes send, original-payload forwarding, and automatic portable
   * replication preparation, destination planning, and handoffs, including
   * outbox-context operations and fanout continuation handoffs. Separate
   * callbacks report concrete send attempts and actual HTTP exchanges, including
   * queued retries and gateway fallback. Worker reports retain local execution
   * results and actual enqueue, retry, deferral, and abandonment actions,
   * separately from attempts and backend acknowledgment.
   * Known IDs, original inbox source, and
   * application correlation survive queue work; workers use current context data.
   * Header values, bounded response-body streaming and sender-payload projections
   * are independently opt-in. Body consumers require explicit byte/time limits;
   * other metadata callbacks have no default timeout.
   * This is separate from incoming C2S {@link Federatable.setOutboxListeners}.
   * @param observers The optional callbacks to register.
   * @since 2.5.0
   */
  setOutboundObservers(observers: OutboundObservers<TContextData>): void;

  /**
   * Registers a NodeInfo dispatcher.
   * @param path The URI path pattern for the NodeInfo dispatcher.  The syntax
   *             is based on URI Template
   *             ([RFC 6570](https://tools.ietf.org/html/rfc6570)).  The path
   *             must have no variables.
   * @param dispatcher A NodeInfo dispatcher callback to register.
   * @throws {RouterError} Thrown if the path pattern is invalid.
   */
  setNodeInfoDispatcher(
    path: string,
    dispatcher: NodeInfoDispatcher<TContextData>,
  ): void;

  /**
   * Registers a links dispatcher to WebFinger
   * @param dispatcher A links dispatcher callback to register.
   */
  setWebFingerLinksDispatcher(
    dispatcher: WebFingerLinksDispatcher<TContextData>,
  ): void;

  /**
   * Registers an actor dispatcher.
   *
   * @example
   * ``` typescript
   * federation.setActorDispatcher(
   *   "/users/{identifier}",
   *   async (ctx, identifier) => {
   *     return new Person({
   *       id: ctx.getActorUri(identifier),
   *       // ...
   *     });
   *   }
   * );
   * ```
   *
   * @param path The URI path pattern for the actor dispatcher.  The syntax is
   *             based on URI Template
   *             ([RFC 6570](https://tools.ietf.org/html/rfc6570)).  The path
   *             must have one variable: `{identifier}`.
   * @param dispatcher An actor dispatcher callback to register.  It may return
   *                   an actor, a `Tombstone`, or `null` if the actor is not
   *                   found.
   * @returns An object with methods to set other actor dispatcher callbacks.
   * @throws {RouterError} Thrown if the path pattern is invalid.
   */
  setActorDispatcher(
    path: `${string}${Rfc6570Expression<"identifier">}${string}`,
    dispatcher: ActorDispatcher<TContextData>,
  ): ActorCallbackSetters<TContextData>;

  /**
   * Registers an object dispatcher.
   *
   * @template TContextData The context data to pass to the {@link Context}.
   * @template TObject The type of object to dispatch.
   * @template TParam The parameter names of the requested URL.
   * @param cls The Activity Vocabulary class of the object to dispatch.
   * @param path The URI path pattern for the object dispatcher.  The syntax is
   *             based on URI Template
   *             ([RFC 6570](https://tools.ietf.org/html/rfc6570)).  The path
   *             must have one or more variables.
   * @param dispatcher An object dispatcher callback to register.  It may
   *                   return an object, a `Tombstone` if the object has been
   *                   deleted, or `null` if the object is not found.
   */
  setObjectDispatcher<TObject extends Object, TParam extends string>(
    cls: ConstructorWithTypeId<TObject>,
    path: `${string}{${TParam}}${string}{${TParam}}${string}{${TParam}}${string}{${TParam}}${string}{${TParam}}${string}{${TParam}}${string}`,
    dispatcher: ObjectDispatcher<TContextData, TObject, TParam>,
  ): ObjectCallbackSetters<TContextData, TObject, TParam>;

  /**
   * Registers an object dispatcher.
   *
   * @template TContextData The context data to pass to the {@link Context}.
   * @template TObject The type of object to dispatch.
   * @template TParam The parameter names of the requested URL.
   * @param cls The Activity Vocabulary class of the object to dispatch.
   * @param path The URI path pattern for the object dispatcher.  The syntax is
   *             based on URI Template
   *             ([RFC 6570](https://tools.ietf.org/html/rfc6570)).  The path
   *             must have one or more variables.
   * @param dispatcher An object dispatcher callback to register.  It may
   *                   return an object, a `Tombstone` if the object has been
   *                   deleted, or `null` if the object is not found.
   */
  setObjectDispatcher<TObject extends Object, TParam extends string>(
    cls: ConstructorWithTypeId<TObject>,
    path: `${string}{${TParam}}${string}{${TParam}}${string}{${TParam}}${string}{${TParam}}${string}{${TParam}}${string}`,
    dispatcher: ObjectDispatcher<TContextData, TObject, TParam>,
  ): ObjectCallbackSetters<TContextData, TObject, TParam>;

  /**
   * Registers an object dispatcher.
   *
   * @template TContextData The context data to pass to the {@link Context}.
   * @template TObject The type of object to dispatch.
   * @template TParam The parameter names of the requested URL.
   * @param cls The Activity Vocabulary class of the object to dispatch.
   * @param path The URI path pattern for the object dispatcher.  The syntax is
   *             based on URI Template
   *             ([RFC 6570](https://tools.ietf.org/html/rfc6570)).  The path
   *             must have one or more variables.
   * @param dispatcher An object dispatcher callback to register.  It may
   *                   return an object, a `Tombstone` if the object has been
   *                   deleted, or `null` if the object is not found.
   */
  setObjectDispatcher<TObject extends Object, TParam extends string>(
    cls: ConstructorWithTypeId<TObject>,
    path: `${string}{${TParam}}${string}{${TParam}}${string}{${TParam}}${string}{${TParam}}${string}`,
    dispatcher: ObjectDispatcher<TContextData, TObject, TParam>,
  ): ObjectCallbackSetters<TContextData, TObject, TParam>;

  /**
   * Registers an object dispatcher.
   *
   * @template TContextData The context data to pass to the {@link Context}.
   * @template TObject The type of object to dispatch.
   * @template TParam The parameter names of the requested URL.
   * @param cls The Activity Vocabulary class of the object to dispatch.
   * @param path The URI path pattern for the object dispatcher.  The syntax is
   *             based on URI Template
   *             ([RFC 6570](https://tools.ietf.org/html/rfc6570)).  The path
   *             must have one or more variables.
   * @param dispatcher An object dispatcher callback to register.  It may
   *                   return an object, a `Tombstone` if the object has been
   *                   deleted, or `null` if the object is not found.
   */
  setObjectDispatcher<TObject extends Object, TParam extends string>(
    cls: ConstructorWithTypeId<TObject>,
    path: `${string}${Rfc6570Expression<TParam>}${string}${Rfc6570Expression<TParam>}${string}${Rfc6570Expression<TParam>}${string}`,
    dispatcher: ObjectDispatcher<TContextData, TObject, TParam>,
  ): ObjectCallbackSetters<TContextData, TObject, TParam>;

  /**
   * Registers an object dispatcher.
   *
   * @template TContextData The context data to pass to the {@link Context}.
   * @template TObject The type of object to dispatch.
   * @template TParam The parameter names of the requested URL.
   * @param cls The Activity Vocabulary class of the object to dispatch.
   * @param path The URI path pattern for the object dispatcher.  The syntax is
   *             based on URI Template
   *             ([RFC 6570](https://tools.ietf.org/html/rfc6570)).  The path
   *             must have one or more variables.
   * @param dispatcher An object dispatcher callback to register.  It may
   *                   return an object, a `Tombstone` if the object has been
   *                   deleted, or `null` if the object is not found.
   */
  setObjectDispatcher<TObject extends Object, TParam extends string>(
    cls: ConstructorWithTypeId<TObject>,
    path: `${string}${Rfc6570Expression<TParam>}${string}${Rfc6570Expression<TParam>}${string}`,
    dispatcher: ObjectDispatcher<TContextData, TObject, TParam>,
  ): ObjectCallbackSetters<TContextData, TObject, TParam>;

  /**
   * Registers an object dispatcher.
   *
   * @template TContextData The context data to pass to the {@link Context}.
   * @template TObject The type of object to dispatch.
   * @template TParam The parameter names of the requested URL.
   * @param cls The Activity Vocabulary class of the object to dispatch.
   * @param path The URI path pattern for the object dispatcher.  The syntax is
   *             based on URI Template
   *             ([RFC 6570](https://tools.ietf.org/html/rfc6570)).  The path
   *             must have one or more variables.
   * @param dispatcher An object dispatcher callback to register.  It may
   *                   return an object, a `Tombstone` if the object has been
   *                   deleted, or `null` if the object is not found.
   */
  setObjectDispatcher<TObject extends Object, TParam extends string>(
    cls: ConstructorWithTypeId<TObject>,
    path: `${string}${Rfc6570Expression<TParam>}${string}`,
    dispatcher: ObjectDispatcher<TContextData, TObject, TParam>,
  ): ObjectCallbackSetters<TContextData, TObject, TParam>;

  /**
   * Registers an inbox dispatcher.
   *
   * @param path The URI path pattern for the inbox dispatcher.  The syntax is
   *             based on URI Template
   *             ([RFC 6570](https://tools.ietf.org/html/rfc6570)).  The path
   *             must have one variable: `{identifier}`, and must match
   *             the inbox listener path.
   * @param dispatcher An inbox dispatcher callback to register.
   * @throws {@link RouterError} Thrown if the path pattern is invalid.
   */
  setInboxDispatcher(
    path: `${string}${Rfc6570Expression<"identifier">}${string}`,
    dispatcher: CollectionDispatcher<
      Activity,
      RequestContext<TContextData>,
      TContextData,
      void
    >,
  ): CollectionCallbackSetters<
    RequestContext<TContextData>,
    TContextData,
    void
  >;

  /**
   * Registers an outbox dispatcher.
   *
   * @example
   * ``` typescript
   * federation.setOutboxDispatcher(
   *   "/users/{identifier}/outbox",
   *   async (ctx, identifier, options) => {
   *     let items: Activity[];
   *     let nextCursor: string;
   *     // ...
   *     return { items, nextCursor };
   *   }
   * );
   * ```
   *
   * @param path The URI path pattern for the outbox dispatcher.  The syntax is
   *             based on URI Template
   *             ([RFC 6570](https://tools.ietf.org/html/rfc6570)).  The path
   *             must have one variable: `{identifier}`.
   * @param dispatcher An outbox dispatcher callback to register.
   * @throws {@link RouterError} Thrown if the path pattern is invalid.
   */
  setOutboxDispatcher(
    path: `${string}${Rfc6570Expression<"identifier">}${string}`,
    dispatcher: CollectionDispatcher<
      Activity,
      RequestContext<TContextData>,
      TContextData,
      void
    >,
  ): CollectionCallbackSetters<
    RequestContext<TContextData>,
    TContextData,
    void
  >;

  /**
   * Assigns the URL path for the outbox and starts setting outbox listeners.
   *
   * @example
   * ``` typescript
   * federation
   *   .setOutboxListeners("/users/{identifier}/outbox")
   *   .on(Activity, async (ctx, activity) => {
   *     await ctx.sendActivity({ identifier: ctx.identifier }, "followers", activity);
   *   })
   *   .authorize(async (ctx, identifier) => {
   *     return ctx.request.headers.get("authorization") === `Bearer ${identifier}`;
   *   });
   * ```
   *
   * @param outboxPath The URI path pattern for the outbox.  The syntax is based
   *                   on URI Template
   *                   ([RFC 6570](https://tools.ietf.org/html/rfc6570)).  The
   *                   path must have one variable: `{identifier}`.  If an
   *                   outbox dispatcher is configured, this path must match
   *                   the outbox dispatcher path.
   * @returns An object to register outbox listeners.
   * @throws {RouterError} Thrown if the path pattern is invalid.
   * @since 2.2.0
   */
  setOutboxListeners(
    outboxPath: `${string}${Rfc6570Expression<"identifier">}${string}`,
  ): OutboxListenerSetters<TContextData>;

  /**
   * Registers a media upload endpoint for the [ActivityPub Media Upload
   * extension](https://www.w3.org/wiki/SocialCG/ActivityPub/MediaUpload).
   * Clients `POST` a `multipart/form-data` request with a `file` part (the
   * binary payload) and an `object` part (an ActivityStreams object shell) to
   * this endpoint.  The actor should advertise this endpoint under
   * `endpoints.uploadMedia` using {@link Context.getMediaUploaderUri}.
   *
   * @example
   * ``` typescript
   * federation
   *   .setMediaUploader(
   *     "/users/{identifier}/media",
   *     async (ctx, identifier, file, object) => {
   *       const stored = await uploadToStorage(file);
   *       return new Image({
   *         id: ctx.getObjectUri(Image, { uuid: stored.uuid }),
   *         url: new URL(stored.publicUrl),
   *         mediaType: file.type,
   *         name: object.name,
   *       });
   *     },
   *   )
   *   .authorize(async (ctx, identifier) => {
   *     return ctx.request.headers.get("authorization") === `Bearer ${identifier}`;
   *   });
   * ```
   *
   * @param path The URI path pattern for the media upload endpoint.  The syntax
   *             is based on URI Template
   *             ([RFC 6570](https://tools.ietf.org/html/rfc6570)).  The path
   *             must have one variable: `{identifier}`.
   * @param callback A callback that finalizes the uploaded media and returns
   *                 either the created {@link Object} (`201 Created`) or the
   *                 {@link URL} at which it will become available
   *                 (`202 Accepted`).
   * @returns An object to configure the media upload endpoint.
   * @throws {RouterError} Thrown if the path pattern is invalid or a media
   *                       uploader is already registered.
   * @since 2.4.0
   */
  setMediaUploader(
    path: `${string}${Rfc6570Expression<"identifier">}${string}`,
    callback: MediaUploaderCallback<TContextData>,
  ): MediaUploaderSetters<TContextData>;

  /**
   * Registers a dispatcher that serves resources addressed by hashlinks, such
   * as media attached to portable objects, through the
   * [FEP-ef61](https://w3id.org/fep/ef61) gateway endpoint, e.g.,
   * `GET /.well-known/apgateway/hl:zQmdfTbBqBPQ7VNxZEYEj14VmRuZBkqFbiwReogJgS1zR1n`.
   *
   * Fedify responds with `400 Bad Request` without calling the dispatcher if
   * the hashlink is malformed or its digest is not a SHA-256 multihash, and
   * with `404 Not Found` if the dispatcher returns `null`.  Otherwise, the
   * response returned by the dispatcher is sent as is.  Requests with methods
   * other than `GET` and `HEAD` get `405 Method Not Allowed`.
   *
   * Fedify does not verify the served bytes against the digest, as that would
   * require buffering the whole response body.  The dispatcher must serve only
   * the resource whose complete representation hashes to the requested
   * digest, e.g., by using the digest as the storage key.
   *
   * This is not the upload API of the ActivityPub Media Upload extension,
   * which is registered through {@link Federatable.setMediaUploader}.
   *
   * @example
   * ``` typescript
   * federation.setHashlinkMediaDispatcher(async (ctx, media) => {
   *   const file = await findPublicMedia(media.digest);
   *   if (file == null) return null;
   *   return new Response(
   *     ctx.request.method === "HEAD" ? null : file.stream(),
   *     {
   *       headers: {
   *         "Content-Type": file.mediaType,
   *         "Content-Length": file.size.toString(),
   *         "Cache-Control": "public, max-age=31536000, immutable",
   *         "X-Content-Type-Options": "nosniff",
   *       },
   *     },
   *   );
   * });
   * ```
   *
   * @param dispatcher A callback that returns the response serving the
   *                   requested resource, or `null` if it is not stored on
   *                   this server.
   * @throws {RouterError} Thrown if a hashlink media dispatcher is already
   *                       registered.
   * @since 2.4.0
   */
  setHashlinkMediaDispatcher(
    dispatcher: HashlinkMediaDispatcher<TContextData>,
  ): void;

  /**
   * Registers a following collection dispatcher.
   * @param path The URI path pattern for the following collection.  The syntax
   *             is based on URI Template
   *             ([RFC 6570](https://tools.ietf.org/html/rfc6570)).  The path
   *             must have one variable: `{identifier}`.
   * @param dispatcher A following collection callback to register.
   * @returns An object with methods to set other following collection
   *          callbacks.
   * @throws {RouterError} Thrown if the path pattern is invalid.
   */
  setFollowingDispatcher(
    path: `${string}${Rfc6570Expression<"identifier">}${string}`,
    dispatcher: CollectionDispatcher<
      Actor | URL,
      RequestContext<TContextData>,
      TContextData,
      void
    >,
  ): CollectionCallbackSetters<
    RequestContext<TContextData>,
    TContextData,
    void
  >;

  /**
   * Registers a followers collection dispatcher.
   * @param path The URI path pattern for the followers collection.  The syntax
   *             is based on URI Template
   *             ([RFC 6570](https://tools.ietf.org/html/rfc6570)).  The path
   *             must have one variable: `{identifier}`.
   * @param dispatcher A followers collection callback to register.
   * @returns An object with methods to set other followers collection
   *          callbacks.
   * @throws {@link RouterError} Thrown if the path pattern is invalid.
   */
  setFollowersDispatcher(
    path: `${string}${Rfc6570Expression<"identifier">}${string}`,
    dispatcher: CollectionDispatcher<
      Recipient,
      Context<TContextData>,
      TContextData,
      URL
    >,
  ): CollectionCallbackSetters<Context<TContextData>, TContextData, URL>;

  /**
   * Registers a liked collection dispatcher.
   * @param path The URI path pattern for the liked collection.  The syntax
   *             is based on URI Template
   *             ([RFC 6570](https://tools.ietf.org/html/rfc6570)).  The path
   *             must have one variable: `{identifier}`.
   * @param dispatcher A liked collection callback to register.
   * @returns An object with methods to set other liked collection
   *          callbacks.
   * @throws {@link RouterError} Thrown if the path pattern is invalid.
   */
  setLikedDispatcher(
    path: `${string}${Rfc6570Expression<"identifier">}${string}`,
    dispatcher: CollectionDispatcher<
      Object | URL,
      RequestContext<TContextData>,
      TContextData,
      void
    >,
  ): CollectionCallbackSetters<
    RequestContext<TContextData>,
    TContextData,
    void
  >;

  /**
   * Registers a featured collection dispatcher.
   * @param path The URI path pattern for the featured collection.  The syntax
   *             is based on URI Template
   *             ([RFC 6570](https://tools.ietf.org/html/rfc6570)).  The path
   *             must have one variable: `{identifier}`.
   * @param dispatcher A featured collection callback to register.
   * @returns An object with methods to set other featured collection
   *          callbacks.
   * @throws {@link RouterError} Thrown if the path pattern is invalid.
   */
  setFeaturedDispatcher(
    path: `${string}${Rfc6570Expression<"identifier">}${string}`,
    dispatcher: CollectionDispatcher<
      Object,
      RequestContext<TContextData>,
      TContextData,
      void
    >,
  ): CollectionCallbackSetters<
    RequestContext<TContextData>,
    TContextData,
    void
  >;

  /**
   * Registers a featured tags collection dispatcher.
   * @param path The URI path pattern for the featured tags collection.
   *             The syntax is based on URI Template
   *             ([RFC 6570](https://tools.ietf.org/html/rfc6570)).  The path
   *             must have one variable: `{identifier}`.
   * @param dispatcher A featured tags collection callback to register.
   * @returns An object with methods to set other featured tags collection
   *          callbacks.
   * @throws {@link RouterError} Thrown if the path pattern is invalid.
   */
  setFeaturedTagsDispatcher(
    path: `${string}${Rfc6570Expression<"identifier">}${string}`,
    dispatcher: CollectionDispatcher<
      Hashtag,
      RequestContext<TContextData>,
      TContextData,
      void
    >,
  ): CollectionCallbackSetters<
    RequestContext<TContextData>,
    TContextData,
    void
  >;

  /**
   * Assigns the URL path for the inbox and starts setting inbox listeners.
   *
   * @example
   * ``` typescript
   * federation
   *   .setInboxListeners("/users/{identifier}/inbox", "/inbox")
   *   .on(Follow, async (ctx, follow) => {
   *     const from = await follow.getActor(ctx);
   *     if (!isActor(from)) return;
   *     // ...
   *   })
   *   .on(Undo, async (ctx, undo) => {
   *     // ...
   *   });
   * ```
   *
   * @param inboxPath The URI path pattern for the inbox.  The syntax is based
   *                  on URI Template
   *                  ([RFC 6570](https://tools.ietf.org/html/rfc6570)).
   *                  The path must have one variable: `{identifier}`, and must
   *                  match the inbox dispatcher path.
   * @param sharedInboxPath An optional URI path pattern for the shared inbox.
   *                        The syntax is based on URI Template
   *                        ([RFC 6570](https://tools.ietf.org/html/rfc6570)).
   *                        The path must have no variables.
   * @returns An object to register inbox listeners.
   * @throws {RouterError} Thrown if the path pattern is invalid.
   */
  setInboxListeners(
    inboxPath: `${string}${Rfc6570Expression<"identifier">}${string}`,
    sharedInboxPath?: string,
  ): InboxListenerSetters<TContextData>;

  /**
   * Registers a collection of objects dispatcher.
   *
   * @template TContextData The context data to pass to the {@link Context}.
   * @template TObject The type of objects to dispatch.
   * @template TParam The parameter names of the requested URL.
   * @param name A unique name for the collection dispatcher.
   * @param itemType The Activity Vocabulary class of the object to dispatch.
   * @param path The URI path pattern for the collection dispatcher.
   *             The syntax is based on URI Template
   *             ([RFC 6570](https://tools.ietf.org/html/rfc6570)).
   *             The path must have one or more variables.
   * @param dispatcher A collection dispatcher callback to register.
   */
  setCollectionDispatcher<TObject extends Object, TParam extends string>(
    name: string | symbol,
    itemType: ConstructorWithTypeId<TObject>,
    path: `${string}${Rfc6570Expression<TParam>}${string}${Rfc6570Expression<TParam>}${string}${Rfc6570Expression<TParam>}${string}`,
    dispatcher: CustomCollectionDispatcher<
      TObject,
      TParam,
      RequestContext<TContextData>,
      TContextData
    >,
  ): CustomCollectionCallbackSetters<
    TParam,
    RequestContext<TContextData>,
    TContextData
  >;

  /**
   * Registers a collection of objects dispatcher.
   *
   * @template TContextData The context data to pass to the {@link Context}.
   * @template TObject The type of objects to dispatch.
   * @template TParam The parameter names of the requested URL.
   * @param name A unique name for the collection dispatcher.
   * @param itemType The Activity Vocabulary class of the object to dispatch.
   * @param path The URI path pattern for the collection dispatcher.
   *             The syntax is based on URI Template
   *             ([RFC 6570](https://tools.ietf.org/html/rfc6570)).
   *             The path must have one or more variables.
   * @param dispatcher A collection dispatcher callback to register.
   */
  setCollectionDispatcher<TObject extends Object, TParam extends string>(
    name: string | symbol,
    itemType: ConstructorWithTypeId<TObject>,
    path: `${string}${Rfc6570Expression<TParam>}${string}${Rfc6570Expression<TParam>}${string}`,
    dispatcher: CustomCollectionDispatcher<
      TObject,
      TParam,
      RequestContext<TContextData>,
      TContextData
    >,
  ): CustomCollectionCallbackSetters<
    TParam,
    RequestContext<TContextData>,
    TContextData
  >;

  /**
   * Registers a collection of objects dispatcher.
   *
   * @template TContextData The context data to pass to the {@link Context}.
   * @template TObject The type of objects to dispatch.
   * @template TParam The parameter names of the requested URL.
   * @param name A unique name for the collection dispatcher.
   * @param itemType The Activity Vocabulary class of the object to dispatch.
   * @param path The URI path pattern for the collection dispatcher.
   *             The syntax is based on URI Template
   *             ([RFC 6570](https://tools.ietf.org/html/rfc6570)).
   *             The path must have one or more variables.
   * @param dispatcher A collection dispatcher callback to register.
   */
  setCollectionDispatcher<TObject extends Object, TParam extends string>(
    name: string | symbol,
    itemType: ConstructorWithTypeId<TObject>,
    path: `${string}${Rfc6570Expression<TParam>}${string}`,
    dispatcher: CustomCollectionDispatcher<
      TObject,
      TParam,
      RequestContext<TContextData>,
      TContextData
    >,
  ): CustomCollectionCallbackSetters<
    TParam,
    RequestContext<TContextData>,
    TContextData
  >;

  /**
   * Registers an ordered collection of objects dispatcher.
   *
   * @template TContextData The context data to pass to the {@link Context}.
   * @template TObject The type of objects to dispatch.
   * @template TParam The parameter names of the requested URL.
   * @param name A unique name for the collection dispatcher.
   * @param itemType The Activity Vocabulary class of the object to dispatch.
   * @param path The URI path pattern for the collection dispatcher.
   *             The syntax is based on URI Template
   *             ([RFC 6570](https://tools.ietf.org/html/rfc6570)).
   *             The path must have one or more variables.
   * @param dispatcher A collection dispatcher callback to register.
   */
  setOrderedCollectionDispatcher<TObject extends Object, TParam extends string>(
    name: string | symbol,
    itemType: ConstructorWithTypeId<TObject>,
    path: `${string}${Rfc6570Expression<TParam>}${string}${Rfc6570Expression<TParam>}${string}${Rfc6570Expression<TParam>}${string}`,
    dispatcher: CustomCollectionDispatcher<
      TObject,
      TParam,
      RequestContext<TContextData>,
      TContextData
    >,
  ): CustomCollectionCallbackSetters<
    TParam,
    RequestContext<TContextData>,
    TContextData
  >;

  /**
   * Registers an ordered collection of objects dispatcher.
   *
   * @template TContextData The context data to pass to the {@link Context}.
   * @template TObject The type of objects to dispatch.
   * @template TParam The parameter names of the requested URL.
   * @param name A unique name for the collection dispatcher.
   * @param itemType The Activity Vocabulary class of the object to dispatch.
   * @param path The URI path pattern for the collection dispatcher.
   *             The syntax is based on URI Template
   *             ([RFC 6570](https://tools.ietf.org/html/rfc6570)).
   *             The path must have one or more variables.
   * @param dispatcher A collection dispatcher callback to register.
   */
  setOrderedCollectionDispatcher<TObject extends Object, TParam extends string>(
    name: string | symbol,
    itemType: ConstructorWithTypeId<TObject>,
    path: `${string}${Rfc6570Expression<TParam>}${string}${Rfc6570Expression<TParam>}${string}`,
    dispatcher: CustomCollectionDispatcher<
      TObject,
      TParam,
      RequestContext<TContextData>,
      TContextData
    >,
  ): CustomCollectionCallbackSetters<
    TParam,
    RequestContext<TContextData>,
    TContextData
  >;

  /**
   * Registers an ordered collection of objects dispatcher.
   *
   * @template TContextData The context data to pass to the {@link Context}.
   * @template TObject The type of objects to dispatch.
   * @template TParam The parameter names of the requested URL.
   * @param name A unique name for the collection dispatcher.
   * @param itemType The Activity Vocabulary class of the object to dispatch.
   * @param path The URI path pattern for the collection dispatcher.
   *             The syntax is based on URI Template
   *             ([RFC 6570](https://tools.ietf.org/html/rfc6570)).
   *             The path must have one or more variables.
   * @param dispatcher A collection dispatcher callback to register.
   */
  setOrderedCollectionDispatcher<TObject extends Object, TParam extends string>(
    name: string | symbol,
    itemType: ConstructorWithTypeId<TObject>,
    path: `${string}${Rfc6570Expression<TParam>}${string}`,
    dispatcher: CustomCollectionDispatcher<
      TObject,
      TParam,
      RequestContext<TContextData>,
      TContextData
    >,
  ): CustomCollectionCallbackSetters<
    TParam,
    RequestContext<TContextData>,
    TContextData
  >;

  /**
   * Registers a handler for permanent delivery failures.
   *
   * This handler is called when an inbox returns an HTTP status code
   * that indicates permanent failure (`410 Gone`, `404 Not Found`, etc.),
   * allowing the application to clean up followers that are no longer
   * reachable.
   *
   * Unlike `onOutboxError`, which is called for every delivery failure
   * (including retries), this handler is called only once for permanent
   * failures, after which delivery is not retried.
   *
   * @param handler A callback to handle permanent failures.
   * @since 2.0.0
   */
  setOutboxPermanentFailureHandler(
    handler: OutboxPermanentFailureHandler<TContextData>,
  ): void;
}

/**
 * An object that registers federation-related business logic and dispatches
 * requests to the appropriate handlers.
 *
 * It also provides a middleware interface for handling requests before your
 * web framework's router; see {@link Federation.fetch}.
 * @template TContextData The context data to pass to the {@link Context}.
 * @since 0.13.0
 */
export interface Federation<TContextData> extends Federatable<TContextData> {
  /**
   * Manually start the task queue.
   *
   * This method is useful when you set the `manuallyStartQueue` option to
   * `true` in the {@link createFederation} function.
   * @param contextData The context data to pass to the context.
   * @param options Additional options for starting the queue.
   */
  startQueue(
    contextData: TContextData,
    options?: FederationStartQueueOptions,
  ): Promise<void>;

  /**
   * Processes a queued message task.  This method handles different types of
   * tasks such as fanout, outbox, and inbox messages.
   *
   * Note that you usually do not need to call this method directly unless you
   * are deploying your federated application on a platform that does not
   * support long-running processing, such as Cloudflare Workers.
   * @param contextData The context data to pass to the context.
   * @param message The message that represents the task to be processed.
   * @returns A promise that resolves when the message has been processed.
   * @since 1.6.0
   */
  processQueuedTask(contextData: TContextData, message: Message): Promise<void>;

  /**
   * Create a new context.
   * @param baseUrl The base URL of the server.  The `pathname` remains root,
   *                and the `search` and `hash` are stripped.
   * @param contextData The context data to pass to the context.
   * @returns The new context.
   */
  createContext(baseUrl: URL, contextData: TContextData): Context<TContextData>;

  /**
   * Create a new context for a request.
   * @param request The request object.
   * @param contextData The context data to pass to the context.
   * @returns The new request context.
   */
  createContext(
    request: Request,
    contextData: TContextData,
  ): RequestContext<TContextData>;

  /**
   * Handles a request related to federation.  If a request is not related to
   * federation, the `onNotFound` or `onNotAcceptable` callback is called.
   *
   * Usually, this method is called from a server's request handler or
   * a web framework's middleware.
   *
   * @param request The request object.
   * @param parameters The parameters for handling the request.
   * @returns The response to the request.
   */
  fetch(
    request: Request,
    options: FederationFetchOptions<TContextData>,
  ): Promise<Response>;
}

/**
 * A builder for creating a {@link Federation} object. It defers the actual
 * instantiation of the {@link Federation} object until the {@link build}
 * method is called so that dispatchers and listeners can be registered
 * before the {@link Federation} object is instantiated.
 * @template TContextData The context data to pass to the {@link Context}.
 * @since 1.6.0
 */
export interface FederationBuilder<
  TContextData,
> extends Federatable<TContextData> {
  /**
   * Builds the federation object.
   * @param options Parameters for initializing the federation object.
   * @returns The federation object.
   * @throws {TypeError} If benchmark mode and `meterProvider` are both
   * specified.
   */
  build(
    options: FederationOptions<TContextData>,
  ): Promise<Federation<TContextData>>;
}

/**
 * Options for forwarding activities received in [FEP-ef61] portable inboxes to
 * the other gateways of their actors.  See
 * {@link FederationOptions.portableInboxForwarding}.
 *
 * [FEP-ef61]: https://w3id.org/fep/ef61
 * @since 2.4.0
 */
export interface PortableInboxForwardingOptions {
  /**
   * The maximum number of other gateways that a single delivery is forwarded
   * to.  Gateways beyond it are skipped with a warning.  `0` turns off
   * forwarding.
   * @default `10`
   */
  maxTargets?: number;

  /**
   * How long Fedify remembers that it has forwarded an activity from
   * a portable inbox to a gateway, under
   * {@link FederationKvPrefixes.portableInboxForwarding}.  Within it, the same
   * activity is never forwarded to the same gateway again; once it expires,
   * a redelivery of the activity may be forwarded again.  It cannot have
   * calendar units, i.e., weeks, months, or years.
   * @default `{ days: 30 }`
   */
  ttl?: Temporal.DurationLike;

  /**
   * How long a delivery waits for forwarding requests made immediately, i.e.,
   * when no outbox queue is configured, before Fedify responds to it.
   * Requests still running afterwards continue in the background.  It also
   * bounds verifying the HTTP Signature that identifies the gateway which
   * forwarded the delivery, with or without an outbox queue; if the
   * verification does not finish in time, the activity is forwarded to that
   * gateway as well.  It cannot have calendar units,
   * i.e., weeks, months, or years, and cannot be longer than
   * 2,147,483,647 milliseconds (about 24.8 days), the longest delay timers
   * support.
   * @default `{ seconds: 10 }`
   */
  deadline?: Temporal.DurationLike;
}

/**
 * Policy for emitting `Accept-Signature` challenges on inbox `401`
 * responses, as defined in
 * [RFC 9421 §5](https://www.rfc-editor.org/rfc/rfc9421#section-5).
 * @since 2.1.0
 */
export interface InboxChallengePolicy {
  /**
   * Whether to emit `Accept-Signature` headers on `401` responses
   * caused by HTTP Signature verification failures.
   */
  enabled: boolean;

  /**
   * The covered component identifiers to request.  Only request-applicable
   * identifiers should be used (`@status` is automatically excluded).
   * @default `["@method", "@target-uri", "@authority", "content-digest"]`
   */
  components?: string[];

  /**
   * Whether to generate and require a one-time nonce for replay protection.
   * When enabled, a cryptographically random nonce is included in each
   * challenge and verified on subsequent requests.  Requires a
   * {@link KvStore}.
   * @default `false`
   */
  requestNonce?: boolean;

  /**
   * The time-to-live (in seconds) for stored nonces.  After this period,
   * nonces expire and are no longer accepted.
   * @default `300` (5 minutes)
   */
  nonceTtlSeconds?: number;
}

/**
 * Options for cooperative benchmark mode.
 * @since 2.3.0
 */
export interface FederationBenchmarkOptions {
  /**
   * Server-controlled inbox URLs that the benchmark trigger endpoint may
   * deliver to.
   */
  triggerSinks?: readonly (string | URL)[];

  /**
   * Whether the benchmark trigger endpoint may deliver to recipients outside
   * {@link FederationBenchmarkOptions.triggerSinks}.
   *
   * Do not enable this option unless the benchmark endpoint is only reachable
   * by a trusted benchmark controller.
   */
  allowUnsafeTriggerRecipients?: boolean;
}

/**
 * Options for creating a {@link Federation} object.
 * @template TContextData The context data to pass to the {@link Context}.
 * @since 1.6.0
 */
export interface FederationOptions<TContextData> {
  /**
   * The key–value store used for caching, outbox queues, and inbox idempotence.
   */
  kv: KvStore;

  /**
   * Prefixes for namespacing keys in the key–value store.  By default, all
   * keys are prefixed with `["_fedify"]`.
   */
  kvPrefixes?: Partial<FederationKvPrefixes>;

  /**
   * The time-to-live for a remote actor's public key cached under
   * {@link FederationKvPrefixes.publicKey}.  Once it expires, the next
   * signature verification that needs the key refetches it from the remote
   * server and caches it again.
   *
   * Shortening it bounds how long a revoked or rotated key stays in the cache,
   * at the cost of more requests to remote servers; refetching an expired key
   * fails while the peer is unavailable, so a very short value makes
   * verification depend on the peer being reachable.
   * @default `{ days: 30 }`
   * @since 2.4.0
   */
  publicKeyTtl?: Temporal.DurationLike;

  /**
   * The time-to-live for a remote origin's remembered HTTP Message Signatures
   * spec cached under {@link FederationKvPrefixes.httpMessageSignaturesSpec}.
   * Once it expires, the next delivery to that origin relearns the spec by
   * double-knocking and remembers it again.
   *
   * Shortening it makes Fedify notice a peer's spec upgrade sooner, at the
   * cost of an extra signed request per delivery whenever the first spec tried
   * is rejected.
   * @default `{ days: 90 }`
   * @since 2.4.0
   */
  httpMessageSignaturesSpecTtl?: Temporal.DurationLike;

  /**
   * Options for forwarding activities received in [FEP-ef61] portable inboxes
   * to the other gateways of their actors.
   *
   * [FEP-ef61]: https://w3id.org/fep/ef61
   * @since 2.4.0
   */
  portableInboxForwarding?: PortableInboxForwardingOptions;

  /**
   * The message queue for sending and receiving activities.  If not provided,
   * activities will not be queued and will be processed immediately.
   *
   * If a `MessageQueue` is provided, both the `inbox` and `outbox` queues
   * will be set to the same queue.
   *
   * If a `FederationQueueOptions` object is provided, you can set the queues
   * separately (since Fedify 1.3.0).
   */
  queue?: FederationQueueOptions | MessageQueue;

  /**
   * Whether to start the task queue manually or automatically.
   *
   * If `true`, the task queue will not start automatically and you need to
   * manually start it by calling the {@link Federation.startQueue} method.
   *
   * If `false`, the task queue will start automatically as soon as
   * the first task is enqueued.
   *
   * By default, the queue starts automatically.
   *
   * Automatic startup is best-effort: if a queue cannot start listening,
   * a warning is logged once per federation instance and the failed worker is
   * not retried, while an explicit {@link Federation.startQueue} call rejects.
   * Runtimes that consume the queue elsewhere, such as Cloudflare Workers with
   * {@link Federation.processQueuedTask}, should set this to `true`.
   *
   * @since 0.12.0
   */
  manuallyStartQueue?: boolean;

  /**
   * The canonical base URL of the server.  This is used for constructing
   * absolute URLs and fediverse handles.
   * @since 1.5.0
   */
  origin?: string | FederationOrigin;

  /**
   * A custom JSON-LD document loader factory.  By default, this uses
   * the built-in cache-backed loader that fetches remote documents over
   * HTTP(S).
   * @since 1.4.0
   */
  documentLoaderFactory?: DocumentLoaderFactory;

  /**
   * A custom JSON-LD context loader factory.  By default, this uses the same
   * loader as the document loader.
   * @since 1.4.0
   */
  contextLoaderFactory?: DocumentLoaderFactory;

  /**
   * A factory function that creates an authenticated document loader for a
   * given identity.  This is used for fetching documents that require
   * authentication.
   *
   * If {@link FederationOptions.signaturePolicy} is set, the options that
   * the factory gets carry it in their `signaturePolicy` property, and
   * the keys that it chooses for each HTTP signature scheme in their
   * `signingKeys` property, so that a factory that passes them on to
   * `getAuthenticatedDocumentLoader()` signs requests with the same keys as
   * the built-in loader.  The identity that the factory gets is the key for
   * HTTP Message Signatures (RFC 9421), or for HTTP Signatures
   * (draft-cavage) if the policy chooses no key for the former.  It is
   * an Ed25519 key if the policy prefers Ed25519 keys for HTTP Message
   * Signatures, which cannot sign HTTP Signatures (draft-cavage); a factory
   * that does not pass its options on therefore signs requests only with
   * HTTP Message Signatures.
   *
   * If the policy has a signing callback for an HTTP signature scheme, how
   * to sign is decided for each document, after the factory has been called.
   * The identity is then the key that would sign if every callback chose
   * the default behavior, and `signingKeys` is a function that takes the URL
   * of a document, calls the callbacks, and returns the keys that they
   * choose, which `getAuthenticatedDocumentLoader()` calls each time its
   * loader is called.
   *
   * Any `AuthenticatedDocumentLoaderFactory` of `@fedify/vocab-runtime`
   * can be set; the options are typed as
   * {@link AuthenticatedDocumentLoaderFactoryOptions} since Fedify 2.5.0.
   */
  authenticatedDocumentLoaderFactory?: (
    identity: { keyId: URL; privateKey: CryptoKey },
    options?: AuthenticatedDocumentLoaderFactoryOptions,
  ) => DocumentLoader;

  /**
   * Whether to allow private network addresses in the document loader and
   * outbound activity delivery, including redirects.
   *
   * If turned on, {@link FederationOptions.documentLoader},
   * {@link FederationOptions.contextLoader}, and
   * {@link FederationOptions.authenticatedDocumentLoaderFactory}
   * cannot be configured.
   *
   * Mostly useful for testing purposes.  *Do not use in production.*
   *
   * Turned off by default.
   * @since 0.15.0
   */
  allowPrivateAddress?: boolean;

  /**
   * Whether to enable cooperative benchmark mode.  This mode exposes
   * benchmark-only endpoints and relaxes selected defaults for benchmark
   * targets.  Pass an object to configure benchmark trigger delivery.
   * Do not enable this option in production.
   *
   * When enabled, {@link FederationOptions.allowPrivateAddress} defaults to
   * `true` unless {@link FederationOptions.documentLoaderFactory} or
   * {@link FederationOptions.contextLoaderFactory} is configured, and
   * {@link FederationOptions.signatureTimeWindow} defaults to `false`.
   *
   * Turned off by default.
   * @since 2.3.0
   */
  benchmarkMode?: boolean | FederationBenchmarkOptions;

  /**
   * Options for making `User-Agent` strings for HTTP requests.
   * If a string is provided, it is used as the `User-Agent` header.
   * If an object is provided, it is passed to the {@link getUserAgent}
   * function.
   * @since 1.3.0
   */
  userAgent?: GetUserAgentOptions | string;

  /**
   * The timeout for each call of the built-in document loader, context
   * loader, and authenticated document loader, e.g., when Fedify fetches
   * a key to verify a signature.  The timeout is shared by all the steps of
   * a call, including every redirect it follows, retries, and reading the
   * response body.  It does not cover the time spent reading from or
   * writing to the cache.
   *
   * A timed-out call throws a `FetchError` without a response, whose
   * `cause` is a `DOMException` named `"TimeoutError"`, so that, e.g.,
   * a key fetch that times out is reported as a `keyFetchError` and cached
   * like other failures to fetch a key.
   *
   * It does not affect loaders made by
   * {@link FederationOptions.documentLoaderFactory},
   * {@link FederationOptions.contextLoaderFactory}, or
   * {@link FederationOptions.authenticatedDocumentLoaderFactory}.
   * Note that if only {@link FederationOptions.documentLoaderFactory} is
   * set, it also makes context loaders.
   *
   * Set it to `null` to turn off the timeout.
   *
   * 10 seconds by default.
   * @throws {RangeError} If the duration is not positive, is longer than
   *                      about 24.8 days, or is given in calendar units
   *                      such as months.
   * @since 2.4.0
   */
  documentLoaderTimeout?: Temporal.Duration | Temporal.DurationLike | null;

  /**
   * A callback that handles errors during outbox processing.  Note that this
   * callback can be called multiple times for the same activity, because
   * the delivery is retried according to the backoff schedule until it
   * succeeds or reaches the maximum retry count.
   *
   * If any errors are thrown in this callback, they are ignored.
   */
  onOutboxError?: OutboxErrorHandler;

  /**
   * HTTP status codes that should be treated as permanent delivery failures.
   * When an inbox returns one of these codes, the delivery will not be retried
   * and the permanent failure handler (if registered via
   * {@link Federatable.setOutboxPermanentFailureHandler}) will be called.
   *
   * By default, `[404, 410]`.
   *
   * @since 2.0.0
   */
  permanentFailureStatusCodes?: readonly number[];

  /**
   * The time window for verifying HTTP Signatures of incoming requests.  If the
   * request is older or newer than this window, it is rejected.  Or if it is
   * `false`, the request's timestamp is not checked at all.
   *
   * By default, the window is an hour.
   */
  signatureTimeWindow?: Temporal.Duration | Temporal.DurationLike | false;

  /**
   * The maximum number of [RFC 9421] signatures of an incoming request to
   * verify, e.g., in the inbox and in
   * {@link RequestContext.getSignedKey}.  A request can carry several
   * signatures, each of which may make Fedify fetch the key that it names,
   * so only the first ones in the order of the `Signature-Input` header are
   * verified, and the rest are ignored as if they were absent.  Every
   * signature among the first ones counts, even if it fails before its key
   * is fetched.  See also the `maxSignatures` option of `verifyRequest()`.
   *
   * It has to be a positive integer, or `Infinity` to verify every
   * signature, which lets a single request make Fedify fetch any number of
   * keys.  Draft-cavage HTTP Signatures carry a single signature, so this
   * option does not affect them.
   *
   * Three by default.
   *
   * [RFC 9421]: https://www.rfc-editor.org/rfc/rfc9421
   * @throws {RangeError} Thrown when the federation is created if the value
   *         is not a positive integer or `Infinity`.
   * @since 2.4.0
   */
  maxHttpSignatures?: number;

  /**
   * Whether to skip HTTP Signatures verification for incoming activities.
   * This is useful for testing purposes, but should not be used in production.
   *
   * Unlike setting every `verify` direction of
   * {@link FederationOptions.signaturePolicy} to `false`, which rejects every
   * incoming activity, this accepts incoming activities without
   * authenticating them.
   *
   * By default, this is `false` (i.e., signatures are verified).
   * @since 0.13.0
   */
  skipSignatureVerification?: boolean;

  /**
   * The policy for creating and accepting signatures of each of the four
   * signature schemes: [HTTP Signatures (draft-cavage-http-signatures-12)]
   * (`httpSignatures`), [HTTP Message Signatures (RFC 9421)]
   * (`httpMessageSignatures`), Linked Data Signatures
   * (`linkedDataSignatures`), and [Object Integrity Proofs]
   * (`objectIntegrityProofs`).
   *
   * Each scheme has a `sign` direction for outgoing activities and requests,
   * and a `verify` direction for incoming ones.  Setting a direction to
   * `false` disables it: a disabled `sign` direction creates no signature
   * of the scheme, and a disabled `verify` direction makes the scheme unable
   * to authenticate anything, so that a signature of the scheme is treated as
   * if it were invalid.  A `sign` direction with a `prefer` list signs with
   * the first of the actor's keys that matches the first entry it can; if
   * no key matches any entry, the signature is not created and a warning is
   * logged.  A `verify` direction with an `allow` list accepts only
   * signatures whose keys (or cryptosuites, for Object Integrity Proofs)
   * match one of the entries.
   *
   * An omitted scheme or direction keeps Fedify's default behavior, and so
   * does a `sign` direction set to `"default"`.  Setting this option to
   * `null` is equivalent to omitting it.
   *
   * ```typescript
   * import { createFederation, MemoryKvStore } from "@fedify/fedify";
   *
   * const rsa = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" } as const;
   * createFederation({
   *   kv: new MemoryKvStore(),
   *   signaturePolicy: {
   *     // Stop creating Linked Data Signatures, but keep accepting them:
   *     linkedDataSignatures: { sign: false },
   *     // Accept only RSA keys of 3072 bits or more:
   *     httpSignatures: {
   *       verify: { allow: [{ ...rsa, minModulusLength: 3072 }] },
   *     },
   *   },
   * });
   * ```
   *
   * A policy made only of such values is plain data, so it can be read from
   * a configuration file.
   *
   * A `sign` direction can also be a callback, which decides the setting
   * for each activity that `Context.sendActivity()` sends: it gets
   * the context and the activity with its sender, and returns what
   * the `sign` direction would otherwise be set to, or `undefined` for
   * the default behavior.  It runs once per scheme and activity, after
   * the activity transformers and before any signature or proof is created,
   * and what it returns is stored in the queued messages, so the workers
   * sign as it decided.  The callbacks of the two HTTP signature schemes are
   * also called for the documents that an authenticated document loader
   * fetches, with the URL that the loader was called with and the signer;
   * their input tells the two cases apart by its `kind`.
   * `SendActivityOptions.signing` overrides the `sign` directions for
   * a single send, without calling the callbacks of the schemes it sets.
   * The `verify` directions cannot be callbacks.
   *
   * ```typescript
   * import { createFederation, MemoryKvStore } from "@fedify/fedify";
   * import { Create } from "@fedify/vocab";
   *
   * createFederation<{ legacyActors: Set<string> }>({
   *   kv: new MemoryKvStore(),
   *   signaturePolicy: {
   *     objectIntegrityProofs: {
   *       // No new proof on the Create activities of some actors:
   *       sign(ctx, { activity, sender }) {
   *         if (
   *           activity instanceof Create &&
   *           sender.type === "actor" &&
   *           ctx.data.legacyActors.has(sender.identifier)
   *         ) {
   *           return false;
   *         }
   *         return { prefer: ["eddsa-jcs-2022"] };
   *       },
   *     },
   *   },
   * });
   * ```
   *
   * Where a callback is not called, its scheme signs by default: when
   * an activity is forwarded with `InboxContext.forwardActivity()` or by
   * portable inbox forwarding, when a queue worker gets a message that
   * records no decision for the scheme, e.g., one that an application
   * without the callback enqueued, and when a queue worker loads documents
   * to parse a queued activity.
   *
   * [HTTP Signatures (draft-cavage-http-signatures-12)]: https://datatracker.ietf.org/doc/html/draft-cavage-http-signatures-12
   * [HTTP Message Signatures (RFC 9421)]: https://www.rfc-editor.org/rfc/rfc9421
   * [Object Integrity Proofs]: https://w3id.org/fep/8b32
   * @throws {TypeError} Thrown when the federation is created if the policy
   *         is invalid, e.g., a `prefer` or `allow` list is empty, or an
   *         entry names an unsupported algorithm.  What a callback returns
   *         is checked when it returns, and an invalid value makes the send
   *         or the fetch fail with a `TypeError`.
   * @since 2.5.0
   */
  signaturePolicy?: FederationSignaturePolicy<TContextData> | null;

  /**
   * The HTTP Signatures specification to use for the first signature
   * attempt when communicating with unknown servers. This option affects
   * the "double-knocking" mechanism as described in the ActivityPub HTTP
   * Signature documentation.
   *
   * When making HTTP requests to servers that haven't been encountered before,
   * Fedify will first attempt to sign the request using the specified
   * signature specification. If the request fails, it will retry with the
   * alternative specification.
   *
   * Defaults to `"rfc9421"` (HTTP Message Signatures).
   *
   * If {@link FederationOptions.signaturePolicy} disables signing with
   * the scheme this option names, the other scheme is used instead.
   *
   * @see {@link https://swicg.github.io/activitypub-http-signature/#how-to-upgrade-supported-versions}
   * @default `"rfc9421"`
   * @since 1.7.0
   */
  firstKnock?: HttpMessageSignaturesSpec;

  /**
   * The policy for emitting `Accept-Signature` challenges on inbox `401`
   * responses (RFC 9421 §5).  When enabled, failed HTTP Signature
   * verification responses will include an `Accept-Signature` header
   * telling the sender which components and parameters to include.
   *
   * Disabled by default (no `Accept-Signature` header is emitted).
   * @since 2.1.0
   */
  inboxChallengePolicy?: InboxChallengePolicy;

  /**
   * The retry policy for sending activities to recipients' inboxes.
   * By default, this uses an exponential backoff strategy with a maximum of
   * 10 attempts and a maximum delay of 12 hours.
   * @since 0.12.0
   */
  outboxRetryPolicy?: RetryPolicy;

  /**
   * The circuit breaker for queued outbound activity delivery.  When enabled,
   * Fedify tracks repeated failures per remote host and temporarily holds
   * queued activities instead of repeatedly hammering an unreachable server.
   *
   * Passing `false` disables the circuit breaker.
   *
   * @since 2.3.0
   */
  circuitBreaker?: false | CircuitBreakerOptions;

  /**
   * The retry policy for processing incoming activities.  By default, this
   * uses an exponential backoff strategy with a maximum of 10 attempts and a
   * maximum delay of 12 hours.
   * @since 0.12.0
   */
  inboxRetryPolicy?: RetryPolicy;

  /**
   * The retry policy for processing custom background tasks.  By default,
   * this uses an exponential backoff strategy with a maximum of 10 attempts
   * and a maximum delay of 12 hours.  A per-task retry policy
   * ({@link TaskDefinitionOptions.retryPolicy}) overrides this.
   * @since 2.4.0
   */
  taskRetryPolicy?: RetryPolicy;

  /**
   * How a queue is resolved for a custom background task when neither
   * a per-task queue ({@link TaskDefinitionOptions.queue}) nor a dedicated
   * task queue ({@link FederationQueueOptions.task}) is configured.
   *
   * - `"fallback"` (the default): the task is routed to the outbox queue.
   * - `"strict"`: no fallback; enqueuing the task throws instead of
   *   silently sharing the outbox queue.
   * @default `"fallback"`
   * @since 2.4.0
   */
  taskQueueResolution?: "fallback" | "strict";

  /**
   * The time-to-live for a {@link TaskEnqueueOptions.deduplicationKey} marker
   * stored in the key–value deduplication fallback.  A second enqueue with the
   * same key within this window is skipped; once it expires, the key may
   * enqueue again.  Ignored when the task's queue declares
   * {@link MessageQueue.nativeDeduplication} (the backend owns the window).
   * @default `{ hours: 1 }`
   * @since 2.4.0
   */
  taskDeduplicationTtl?: Temporal.DurationLike;

  /**
   * The behavior when a {@link TaskEnqueueOptions.deduplicationKey} is supplied
   * but the task's queue does not declare
   * {@link MessageQueue.nativeDeduplication} *and* the configured
   * {@link KvStore} exposes no `cas` (compare-and-swap) primitive:
   *
   * - `"open"` (the default): proceeds without deduplication after logging at
   *   debug level.
   * - `"closed"`: rejects with a `TypeError` before enqueuing.
   *
   * @default `"open"`
   * @since 2.4.0
   */
  taskDeduplicationFallback?: "open" | "closed";

  /**
   * Activity transformers that are applied to outgoing activities.  It is
   * useful for adjusting outgoing activities to satisfy some ActivityPub
   * implementations.
   *
   * By default, {@link defaultActivityTransformers} are applied.
   * @since 1.4.0
   */
  activityTransformers?: readonly ActivityTransformer<TContextData>[];

  /**
   * Whether the router should be insensitive to trailing slashes in the URL
   * paths.  For example, if this option is `true`, `/foo` and `/foo/` are
   * treated as the same path.  Turned off by default.
   * @since 0.12.0
   */
  trailingSlashInsensitive?: boolean;

  /**
   * The OpenTelemetry tracer provider for tracing operations.  If not provided,
   * the default global tracer provider is used.
   * @since 1.3.0
   */
  tracerProvider?: TracerProvider;

  /**
   * The OpenTelemetry meter provider for recording metrics.  If not provided,
   * the default global meter provider is used.
   * @since 2.3.0
   */
  meterProvider?: MeterProvider;
}

/**
 * Additional settings for the actor dispatcher.
 *
 * ``` typescript
 * const federation = createFederation<void>({ ... });
 * federation
 *   .setActorDispatcher("/users/{identifier}", async (ctx, identifier) => {
 *     // ...
 *   })
 *   .setKeyPairsDispatcher(async (ctxData, identifier) => {
 *     // ...
 *   });
 * ```
 */
export interface ActorCallbackSetters<TContextData> {
  /**
   * Sets the key pairs dispatcher for actors.
   * @param dispatcher A callback that returns the key pairs for an actor.
   * @returns The setters object so that settings can be chained.
   * @since 0.10.0
   */
  setKeyPairsDispatcher(
    dispatcher: ActorKeyPairsDispatcher<TContextData, CryptoKeyPairLike>,
  ): ActorCallbackSetters<TContextData>;

  /**
   * Sets the callback function that maps a WebFinger username to
   * the corresponding actor's identifier.  If it's omitted, the identifier
   * is assumed to be the same as the WebFinger username, which makes your
   * actors have the immutable handles.  If you want to let your actors change
   * their fediverse handles, you should set this dispatcher.
   * @param mapper A callback that maps a WebFinger username to
   *               the corresponding actor's identifier.
   * @returns The setters object so that settings can be chained.
   * @since 0.15.0
   */
  mapHandle(
    mapper: ActorHandleMapper<TContextData>,
  ): ActorCallbackSetters<TContextData>;

  /**
   * Sets the callback function that maps a WebFinger query to the corresponding
   * actor's identifier or username.  If it's omitted, the WebFinger handler
   * only supports the actor URIs and `acct:` URIs.  If you want to support
   * other queries, you should set this dispatcher.
   * @param mapper A callback that maps a WebFinger query to the corresponding
   *               actor's identifier or username.
   * @returns The setters object so that settings can be chained.
   * @since 1.4.0
   */
  mapAlias(
    mapper: ActorAliasMapper<TContextData>,
  ): ActorCallbackSetters<TContextData>;

  /**
   * Sets the callback function that maps an actor's identifier to the ID of
   * the [FEP-ef61] portable actor it dispatches.  If the callback returns
   * a portable ID for an identifier, the key pairs of that actor are treated
   * as this server's *gateway keys* for the portable actor:
   * {@link Context.getActorKeyPairs} derives their key IDs from the actor's
   * compatible identifier on this server, e.g.,
   * `https://example.com/.well-known/apgateway/did:key:z6Mk.../actors/alice#main-key`,
   * and makes the portable actor their owner, so that requests this server
   * makes on behalf of the actor, such as activity deliveries and signed
   * fetches, are signed with them.  Gateway keys are only used for HTTP
   * Signatures; they never make Object Integrity Proofs or Linked Data
   * Signatures.
   *
   * If it's omitted, or it returns `null`, the actor's keys are derived from
   * {@link Context.getActorUri} as usual.
   *
   * [FEP-ef61]: https://w3id.org/fep/ef61
   * @param mapper A callback that maps an actor's identifier to its portable
   *               ID, or `null` if the actor is not portable.
   * @returns The setters object so that settings can be chained.
   * @since 2.4.0
   */
  mapPortableActorId(
    mapper: PortableActorIdMapper<TContextData>,
  ): ActorCallbackSetters<TContextData>;

  /**
   * Maps a fixed path to a sentinel identifier.  It is useful for exposing
   * a single, instance-level actor at a fixed path, such as `/actor` for
   * a relay or `/bot` for a bot.
   * @param path The fixed path to map to the identifier.
   * @param identifier The sentinel identifier to map the path to.
   * @returns The setters object so that settings can be chained.
   * @throws {RouterError} If the provided path or identifier is invalid or fails
   *                       runtime validation.
   * @since 2.3.0
   */
  mapActorAlias(
    path: `/${string}`,
    identifier: string,
  ): ActorCallbackSetters<TContextData>;

  /**
   * Specifies the conditions under which requests are authorized.
   * @param predicate A callback that returns whether a request is authorized.
   * @returns The setters object so that settings can be chained.
   * @since 0.7.0
   */
  authorize(
    predicate: AuthorizePredicate<TContextData>,
  ): ActorCallbackSetters<TContextData>;
}

/**
 * Additional settings for an object dispatcher.
 */
export interface ObjectCallbackSetters<
  TContextData,
  TObject extends Object,
  TParam extends string,
> {
  /**
   * Specifies the conditions under which requests are authorized.
   * @param predicate A callback that returns whether a request is authorized.
   * @returns The setters object so that settings can be chained.
   * @since 0.7.0
   */
  authorize(
    predicate: ObjectAuthorizePredicate<TContextData, TParam>,
  ): ObjectCallbackSetters<TContextData, TObject, TParam>;
}

/**
 * Additional settings for a collection dispatcher.
 *
 * @template TContext The type of the context.  {@link Context} or
 *                     {@link RequestContext}.
 * @template TContextData The context data to pass to the {@link Context}.
 * @template TFilter The type of filter for the collection.
 */
export interface CollectionCallbackSetters<
  TContext extends Context<TContextData>,
  TContextData,
  TFilter,
> {
  /**
   * Sets the counter for the collection.
   * @param counter A callback that returns the number of items in the collection.
   * @returns The setters object so that settings can be chained.
   */
  setCounter(
    counter: CollectionCounter<TContextData, TFilter>,
  ): CollectionCallbackSetters<TContext, TContextData, TFilter>;

  /**
   * Sets the first cursor for the collection.
   * @param cursor The cursor for the first item in the collection.
   * @returns The setters object so that settings can be chained.
   */
  setFirstCursor(
    cursor: CollectionCursor<TContext, TContextData, TFilter>,
  ): CollectionCallbackSetters<TContext, TContextData, TFilter>;

  /**
   * Sets the last cursor for the collection.
   * @param cursor The cursor for the last item in the collection.
   * @returns The setters object so that settings can be chained.
   */
  setLastCursor(
    cursor: CollectionCursor<TContext, TContextData, TFilter>,
  ): CollectionCallbackSetters<TContext, TContextData, TFilter>;

  /**
   * Specifies the conditions under which requests are authorized.
   * @param predicate A callback that returns whether a request is authorized.
   * @returns The setters object so that settings can be chained.
   * @since 0.7.0
   */
  authorize(
    predicate: AuthorizePredicate<TContextData>,
  ): CollectionCallbackSetters<TContext, TContextData, TFilter>;
}

/**
 * The strategy for handling activity idempotency in inbox processing.
 *
 *  -  `"global"`: Activities are deduplicated globally across all inboxes and
 *     origins.  The same activity ID will be processed only once, regardless
 *     of which inbox receives it or which server sent it.
 *
 *  -  `"per-origin"`: Activities are deduplicated per receiving server's origin.
 *     The same activity ID will be processed only once on each receiving server,
 *     but can be processed separately on different receiving servers. This had
 *     been the default behavior in Fedify 1.x versions.
 *
 *  -  `"per-inbox"`: Activities are deduplicated per inbox. The same activity
 *     ID can be processed once per inbox, allowing the same activity to be
 *     delivered to multiple inboxes independently.  This follows standard
 *     ActivityPub behavior and is the default strategy since Fedify 2.0.0.
 *
 * @since 1.9.0
 */
export type IdempotencyStrategy = "global" | "per-origin" | "per-inbox";

/**
 * A callback to generate a custom idempotency key for an activity.
 * Returns the cache key to use, or null to skip idempotency checking.
 * @template TContextData The context data to pass to the {@link InboxContext}.
 * @param ctx The inbox context.
 * @param activity The activity being processed.
 * @returns The idempotency key to use for caching, or null to skip caching.
 * @since 1.9.0
 */
export type IdempotencyKeyCallback<TContextData> = (
  ctx: InboxContext<TContextData>,
  activity: Activity,
) => string | null | Promise<string | null>;

/**
 * Registry for outbox listeners for different activity types.
 * @since 2.2.0
 */
export interface OutboxListenerSetters<TContextData> {
  /**
   * Registers a listener for a specific incoming activity type.
   *
   * @param type A subclass of {@link Activity} to listen to.
   * @param listener A callback to handle an incoming activity.
   * @returns The setters object so that settings can be chained.
   * @since 2.2.0
   */
  on<TActivity extends Activity>(
    // oxlint-disable-next-line typescript/no-explicit-any
    type: new (...args: any[]) => TActivity,
    listener: OutboxListener<TContextData, TActivity>,
  ): OutboxListenerSetters<TContextData>;

  /**
   * Registers an error handler for outbox listeners.  Any exceptions thrown
   * from the listeners are caught and passed to this handler.
   *
   * @param handler A callback to handle an error.
   * @returns The setters object so that settings can be chained.
   * @since 2.2.0
   */
  onError(
    handler: OutboxListenerErrorHandler<TContextData>,
  ): OutboxListenerSetters<TContextData>;

  /**
   * Registers a callback to authorize POST requests to the outbox.
   *
   * @param predicate A callback to authorize the request.
   * @returns The setters object so that settings can be chained.
   * @since 2.2.0
   */
  authorize(
    predicate: AuthorizePredicate<TContextData>,
  ): OutboxListenerSetters<TContextData>;
}

/**
 * An object to configure the media upload endpoint registered through
 * {@link Federatable.setMediaUploader}.
 * @since 2.4.0
 */
export interface MediaUploaderSetters<TContextData> {
  /**
   * Registers a callback to authorize requests to the media upload endpoint.
   *
   * @param predicate A callback to authorize the request.
   * @returns The setters object so that settings can be chained.
   * @since 2.4.0
   */
  authorize(
    predicate: AuthorizePredicate<TContextData>,
  ): MediaUploaderSetters<TContextData>;
}

/**
 * Registry for inbox listeners for different activity types.
 */
export interface InboxListenerSetters<TContextData> {
  /**
   * Registers a listener for a specific incoming activity type.
   *
   * @example
   * ``` typescript
   * federation
   *   .setInboxListeners("/users/{identifier}/inbox", "/inbox")
   *   // Mastodon sends FeatureRequest activities without an actor:
   *   .on(FeatureRequest, async (ctx, request) => {
   *     const verification = await featureInteraction.verifyRequest(ctx, {
   *       request,
   *       authentication: ctx.authentication,
   *     });
   *     // ...
   *   }, { allowActorless: true });
   * ```
   *
   * @param type A subclass of {@link Activity} to listen to.
   * @param listener A callback to handle an incoming activity.
   * @param options Options for the listener.  See
   *                {@link InboxListenerOptions}.  (Since 2.5.0.)
   * @returns The setters object so that settings can be chained.
   */
  on<TActivity extends Activity>(
    // oxlint-disable-next-line typescript/no-explicit-any
    type: new (...args: any[]) => TActivity,
    listener: InboxListener<TContextData, TActivity>,
    options?: InboxListenerOptions,
  ): InboxListenerSetters<TContextData>;

  /**
   * Registers an error handler for inbox listeners.  Any exceptions thrown
   * from the listeners are caught and passed to this handler.
   *
   * @param handler A callback to handle an error.
   * @returns The setters object so that settings can be chained.
   */
  onError(
    handler: InboxErrorHandler<TContextData>,
  ): InboxListenerSetters<TContextData>;

  /**
   * Observes each configured inbox delivery once, before fetch finishes.
   * The callback is awaited and its errors do not alter delivery processing.
   * Calling this again replaces the previous callback.  Built federations
   * retain the callback registered at build time.
   * @param handler The request completion observer.
   * @returns This setter for chaining.
   * @since 2.4.0
   */
  onRequestFinished(
    handler: InboxRequestFinishedHandler<TContextData>,
  ): InboxListenerSetters<TContextData>;

  /**
   * Registers a callback for incoming activities whose HTTP signatures could
   * not be verified.
   *
   * The regular inbox listeners registered through {@link on} continue to
   * receive only verified activities.  This hook is an opt-in escape hatch for
   * applications that need to inspect unverified deliveries and optionally
   * override the default `401 Unauthorized` response.
   *
   * @example
   * ``` typescript
   * federation
   *   .setInboxListeners("/users/{identifier}/inbox", "/inbox")
   *   .onUnverifiedActivity((ctx, activity, reason) => {
   *     if (
   *       reason.type === "keyFetchError" &&
   *       "status" in reason.result &&
   *       reason.result.status === 410
   *     ) {
   *       return new Response(null, { status: 202 });
   *     }
   *   });
   * ```
   *
   * @param handler A callback to handle an unverified activity.
   * @returns The setters object so that settings can be chained.
   * @since 2.1.0
   */
  onUnverifiedActivity(
    handler: UnverifiedActivityHandler<TContextData>,
  ): InboxListenerSetters<TContextData>;

  /**
   * Configures a callback to dispatch the key pair for the authenticated
   * document loader of the {@link Context} passed to the shared inbox listener.
   *
   * @param dispatcher A callback to dispatch the key pair for the authenticated
   *                   document loader.
   * @returns The setters object so that settings can be chained.
   * @since 0.11.0
   */
  setSharedKeyDispatcher(
    dispatcher: SharedInboxKeyDispatcher<TContextData, CryptoKeyLike>,
  ): InboxListenerSetters<TContextData>;

  /**
   * Configures the strategy for handling activity idempotency in inbox processing.
   *
   * @example
   * Use per-inbox strategy (standard ActivityPub behavior):
   * ```
   * federation
   *   .setInboxListeners("/users/{identifier}/inbox", "/inbox")
   *   .withIdempotency("per-inbox");
   * ```
   *
   * Use custom strategy:
   * ```
   * federation
   *   .setInboxListeners("/users/{identifier}/inbox", "/inbox")
   *   .withIdempotency((ctx, activity) => {
   *     // Return null to skip idempotency
   *     return `${ctx.origin}:${activity.id?.href}:${ctx.recipient}`;
   *   });
   * ```
   *
   * @param strategy The idempotency strategy to use. Can be:
   *   - `"global"`: Activities are deduplicated across all inboxes and origins
   *   - `"per-origin"`: Activities are deduplicated per inbox origin
   *   - `"per-inbox"`: Activities are deduplicated per inbox
   *   - A custom callback function that returns the cache key to use
   * @returns The setters object so that settings can be chained.
   * @since 1.9.0
   */
  withIdempotency(
    strategy: IdempotencyStrategy | IdempotencyKeyCallback<TContextData>,
  ): InboxListenerSetters<TContextData>;
}

/**
 * Parameters of {@link Federation.fetch} method.
 *
 * @template TContextData The context data to pass to the {@link Context}.
 * @since 0.6.0
 */
export interface FederationFetchOptions<TContextData> {
  /**
   * The context data to pass to the {@link Context}.
   */
  contextData: TContextData;

  /**
   * A callback to handle a request when the route is not found.
   * If not provided, a 404 response is returned.
   * @param request The request object.
   * @returns The response to the request.
   */
  onNotFound?: (request: Request) => Response | Promise<Response>;

  /**
   * A callback to handle a request when the request's `Accept` header is not
   * acceptable.  If not provided, a 406 response is returned.
   * @param request The request object.
   * @returns The response to the request.
   */
  onNotAcceptable?: (request: Request) => Response | Promise<Response>;

  /**
   * A callback to handle a request when the request is unauthorized.
   * If not provided, a 401 response is returned.
   * @param request The request object.
   * @returns The response to the request.
   * @since 0.7.0
   */
  onUnauthorized?: (request: Request) => Response | Promise<Response>;
}

/**
 * Additional settings for a custom collection dispatcher.
 *
 * @template TParam The type of the parameters in the URL path.
 * @template TContext The type of the context.  {@link Context} or
 *                     {@link RequestContext}.
 * @template TContextData The context data to pass to the {@link Context}.
 * @template TFilter The type of filter for the collection.
 */
export interface CustomCollectionCallbackSetters<
  TParam extends string,
  TContext extends Context<TContextData>,
  TContextData,
> {
  /**
   * Sets the counter for the custom collection.
   * @param counter A callback that returns the number of items in the custom collection.
   * @returns The setters object so that settings can be chained.
   */
  setCounter(
    counter: CustomCollectionCounter<TParam, TContextData>,
  ): CustomCollectionCallbackSetters<TParam, TContext, TContextData>;

  /**
   * Sets the first cursor for the custom collection.
   * @param cursor The cursor for the first item in the custom collection.
   * @returns The setters object so that settings can be chained.
   */
  setFirstCursor(
    cursor: CustomCollectionCursor<TParam, TContext, TContextData>,
  ): CustomCollectionCallbackSetters<TParam, TContext, TContextData>;

  /**
   * Sets the last cursor for the custom collection.
   * @param cursor The cursor for the last item in the custom collection.
   * @returns The setters object so that settings can be chained.
   */
  setLastCursor(
    cursor: CustomCollectionCursor<TParam, TContext, TContextData>,
  ): CustomCollectionCallbackSetters<TParam, TContext, TContextData>;

  /**
   * Specifies the conditions under which requests are authorized.
   * @param predicate A callback that returns whether a request is authorized.
   * @returns The setters object so that settings can be chained.
   * @since 0.7.0
   */
  authorize(
    predicate: ObjectAuthorizePredicate<TContextData, string>,
  ): CustomCollectionCallbackSetters<TParam, TContext, TContextData>;

  /**
   * Maps the custom collection to the actor that owns it, so that it is also
   * served as an [FEP-ef61] portable collection through the gateway endpoint,
   * e.g., `GET /.well-known/apgateway/did:key:z6Mk.../users/alice/bookmarks`,
   * if the owner is a portable actor under the requested DID.  Without it,
   * the custom collection is not served through the gateway endpoint.
   *
   * [FEP-ef61]: https://w3id.org/fep/ef61
   * @param mapper A callback that returns the identifier of the actor that
   *               owns the collection, or `null` if the collection is not
   *               portable.
   * @returns The setters object so that settings can be chained.
   * @since 2.4.0
   */
  mapPortableOwner(
    mapper: PortableCollectionOwnerMapper<TContextData, TParam>,
  ): CustomCollectionCallbackSetters<TParam, TContext, TContextData>;
}

/**
 * Represents an object with a type ID, which is either a constructor or an
 * instance of the object.
 *
 * @template TObject The type of the object.
 */
export type ConstructorWithTypeId<TObject extends Object> =
  // oxlint-disable-next-line typescript/no-explicit-any
  (new (...args: any[]) => TObject) & { typeId: URL };

/**
 * Defines a union of all valid RFC 6570 URI Template expressions for a given
 * parameter name.
 *
 * RFC 6570 specifies a syntax for URI templates, allowing for variable
 * expansion. This type captures all Level 1-4 operator expressions for a
 * single, named variable.
 *
 * The supported expression types are:
 * - `{Param}`: Simple string expansion
 * - `+{Param}`: Reserved string expansion
 * - `#{Param}`: Fragment expansion
 * - `{.Param}`: Label expansion with a dot-prefix
 * - `{/Param}`: Path segment expansion
 * - `{;Param}`: Path-style parameter expansion
 * - `{?Param}`: Query component expansion
 * - `{&Param}`: Query continuation expansion
 *
 * @template Param The name of the parameter to be used in the expressions.
 * @example
 * ```ts
 * type UserIdExpression = Rfc6570Expression<"userId">;
 *
 * // The variable `userPath` can be assigned any of the valid expressions.
 * const userPath: UserIdExpression = "{/userId}";
 * ```
 * @see {@link https://tools.ietf.org/html/rfc6570} for the full specification.
 */
export type Rfc6570Expression<Param extends string> =
  | `{${Param}}`
  | `{+${Param}}`
  | `{#${Param}}`
  | `{.${Param}}`
  | `{/${Param}}`
  | `{;${Param}}`
  | `{?${Param}}`
  | `{&${Param}}`;
