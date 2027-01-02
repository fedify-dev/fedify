import type {
  Activity,
  Actor,
  Collection,
  CryptographicKey,
  Link,
  LookupObjectOptions,
  Multikey,
  Object,
  Recipient,
  Tombstone,
  TraverseCollectionOptions,
} from "@fedify/vocab";
import type {
  CryptoKeyLike,
  DocumentLoader,
  PortableObjectVerifier,
} from "@fedify/vocab-runtime";
import type {
  LookupWebFingerOptions,
  ResourceDescriptor,
} from "@fedify/webfinger";
import type { MeterProvider, TracerProvider } from "@opentelemetry/api";
import type { GetNodeInfoOptions } from "../nodeinfo/client.ts";
import type { JsonValue, NodeInfo } from "../nodeinfo/types.ts";
import type { GetKeyOwnerOptions } from "../sig/owner.ts";
import type { ConstructorWithTypeId, Federation } from "./federation.ts";
import type { InboxAuthenticationEvidence } from "./inbox-authentication.ts";
import type { SenderKeyPair } from "./send.ts";
import type { TaskDefinition, TaskEnqueueOptions } from "./tasks/mod.ts";

/**
 * A context.
 */
export interface Context<TContextData> {
  /**
   * The origin of the federated server, including the scheme (`http://` or
   * `https://`) and the host (e.g., `example.com:8080`).
   * @since 0.12.0
   */
  readonly origin: string;

  /**
   * The canonical origin of the federated server, including the scheme
   * (`http://` or `https://`) and the host (e.g., `example.com:8080`).
   *
   * When the associated {@link Federation} object does not have any explicit
   * canonical origin, it is the same as the {@link Context.origin}.
   * @since 1.5.0
   */
  readonly canonicalOrigin: string;

  /**
   * The host of the federated server, including the hostname
   * (e.g., `example.com`) and the port following a colon (e.g., `:8080`)
   * if it is not the default port for the scheme.
   * @since 0.12.0
   */
  readonly host: string;

  /**
   * The hostname of the federated server (e.g., `example.com`).  This is
   * the same as the host without the port.
   * @since 0.12.0
   */
  readonly hostname: string;

  /**
   * The user-defined data associated with the context.
   */
  readonly data: TContextData;

  /**
   * The OpenTelemetry tracer provider.
   * @since 1.3.0
   */
  readonly tracerProvider: TracerProvider;

  /**
   * The OpenTelemetry meter provider.
   * @since 2.3.0
   */
  readonly meterProvider?: MeterProvider;

  /**
   * The document loader for loading remote JSON-LD documents.
   */
  readonly documentLoader: DocumentLoader;

  /**
   * The context loader for loading remote JSON-LD contexts.
   */
  readonly contextLoader: DocumentLoader;

  /**
   * The [FEP-ef61] portable object policy that this context applies to
   * portable objects it dereferences.  It is `verifyPortableObject()` with
   * this context's document loader, context loader, and tracer provider as
   * defaults, which the options passed to it override.
   *
   * Since its name is the same as the `verifyPortableObject` option of
   * property accessors, `lookupObject()`, and `traverseCollection()`, passing
   * a context as their options applies the policy, e.g.,
   * `await create.getObject(ctx)`.  Objects parsed with a context as options,
   * such as activities that inboxes receive, and objects that accessors
   * fetch with a context as options also use it by default for their
   * property accessors.  It never verifies an object by itself being
   * there: it only applies to objects that are dereferenced.
   *
   * It is optional only so that custom implementations of this interface
   * keep working; contexts that Fedify creates always have it.
   *
   * [FEP-ef61]: https://w3id.org/fep/ef61
   * @since 2.4.0
   */
  readonly verifyPortableObject?: PortableObjectVerifier;

  /**
   * The federation object that this context belongs to.
   * @since 1.6.0
   */
  readonly federation: Federation<TContextData>;

  /**
   * Creates a new context with the same properties as this one,
   * but with the given data.
   * @param data The new data to associate with the context.
   * @returns A new context with the same properties as this one,
   *          but with the given data.
   * @since 1.6.0
   */
  clone(data: TContextData): Context<TContextData>;

  /**
   * Builds the URI of the NodeInfo document.
   * @returns The NodeInfo URI.
   * @throws {RouterError} If no NodeInfo dispatcher is available.
   * @since 0.2.0
   */
  getNodeInfoUri(): URL;

  /**
   * Builds the URI of an actor with the given identifier.
   * @param identifier The actor's identifier.
   * @returns The actor's URI.
   * @throws {RouterError} If no actor dispatcher is available.
   */
  getActorUri(identifier: string): URL;

  /**
   * Builds the [FEP-ef61] portable ID of an actor with the given identifier
   * under the given DID authority.
   *
   * The path is the same as the one {@link Context.getActorUri} builds, but
   * the result is an `ap+ef61:` URI whose authority is the DID, e.g.,
   * `ap+ef61://did:key:z6Mk.../users/alice`.  Such an actor can be served
   * through the FEP-ef61 gateway endpoint,
   * `/.well-known/apgateway/did:key:z6Mk.../users/alice`, by the same actor
   * dispatcher.
   *
   * The returned `URL` keeps the DID authority percent-encoded, because
   * the `URL` class cannot represent the canonical form.  Use `formatIri()`
   * from `@fedify/vocab-runtime` to get the canonical string, e.g.,
   * `ap+ef61://did:key:z6Mk.../users/alice`.
   *
   * [FEP-ef61]: https://w3id.org/fep/ef61
   *
   * @param identifier The actor's identifier.
   * @param authority The DID that controls the actor, e.g.,
   *                  `did:key:z6Mk...`.  It must be a bare DID, without
   *                  a path, query, or fragment.  A `did:key` DID must be
   *                  encoded in base58-btc, as FEP-ef61 requires; see
   *                  `exportDidKey()` from `@fedify/vocab-runtime`.
   * @returns The actor's portable ID.
   * @throws {RouterError} If no actor dispatcher is available.
   * @throws {TypeError} If the authority is not a DID, or it is a `did:key`
   *                     DID that is not encoded in base58-btc.
   * @since 2.4.0
   */
  getPortableActorUri(identifier: string, authority: string): URL;

  /**
   * Builds the URI of an object with the given class and values.
   * @param cls The class of the object.
   * @param values The values to pass to the object dispatcher.
   * @returns The object's URI.
   * @throws {RouterError} If no object dispatcher is available for the class.
   * @throws {TypeError} If values are invalid.
   * @since 0.7.0
   */
  getObjectUri<TObject extends Object>(
    cls: ConstructorWithTypeId<TObject>,
    values: Record<string, string>,
  ): URL;

  /**
   * Builds the [FEP-ef61] portable ID of an object with the given class and
   * values under the given DID authority.
   *
   * The path is the same as the one {@link Context.getObjectUri} builds from
   * the object dispatcher's path, but the result is an `ap+ef61:` URI whose
   * authority is the DID, e.g., `ap+ef61://did:key:z6Mk.../notes/123`.
   * Such an object can be served through the FEP-ef61 gateway endpoint,
   * `/.well-known/apgateway/did:key:z6Mk.../notes/123`, by the same object
   * dispatcher.
   *
   * The returned `URL` keeps the DID authority percent-encoded, because
   * the `URL` class cannot represent the canonical form.  Use `formatIri()`
   * from `@fedify/vocab-runtime` to get the canonical string, e.g.,
   * `ap+ef61://did:key:z6Mk.../notes/123`.
   *
   * [FEP-ef61]: https://w3id.org/fep/ef61
   *
   * @param cls The class of the object.
   * @param values The values to pass to the object dispatcher.
   * @param authority The DID that controls the object, e.g.,
   *                  `did:key:z6Mk...`.  It must be a bare DID, without
   *                  a path, query, or fragment.
   * @returns The object's portable ID.
   * @throws {RouterError} If no object dispatcher is available for the class.
   * @throws {TypeError} If values are invalid, or the authority is not a DID
   *                     or is a `did:key` DID that is not encoded in
   *                     base58-btc.
   * @since 2.4.0
   */
  getPortableObjectUri<TObject extends Object>(
    cls: ConstructorWithTypeId<TObject>,
    values: Record<string, string>,
    authority: string,
  ): URL;

  /**
   * Builds the [FEP-ef61] portable ID of an actor's inbox with the given
   * identifier under the given DID authority.
   *
   * The path is the same as the one {@link Context.getInboxUri} builds from
   * the inbox path, but the result is an `ap+ef61:` URI whose authority is
   * the DID, e.g., `ap+ef61://did:key:z6Mk.../users/alice/inbox`.  If
   * a portable actor has it as its `inbox` and lists this server in its
   * `gateways`, this server accepts deliveries to the inbox through
   * the FEP-ef61 gateway endpoint, e.g.,
   * `POST /.well-known/apgateway/did:key:z6Mk.../users/alice/inbox`, and
   * dispatches them to the inbox listeners.
   *
   * The returned `URL` keeps the DID authority percent-encoded, because
   * the `URL` class cannot represent the canonical form.  Use `formatIri()`
   * from `@fedify/vocab-runtime` to get the canonical string.
   *
   * [FEP-ef61]: https://w3id.org/fep/ef61
   *
   * @param identifier The actor's identifier.
   * @param authority The DID that controls the actor, e.g.,
   *                  `did:key:z6Mk...`.  It must be a bare DID, without
   *                  a path, query, or fragment.
   * @returns The inbox's portable ID.
   * @throws {RouterError} If no inbox path is registered.
   * @throws {TypeError} If the authority is not a DID, or it is a `did:key`
   *                     DID that is not encoded in base58-btc.
   * @since 2.4.0
   */
  getPortableInboxUri(identifier: string, authority: string): URL;

  /**
   * Builds the URI of an actor's outbox with the given identifier.
   * @param identifier The actor's identifier.
   * @returns The actor's outbox URI.
   * @throws {RouterError} If no outbox dispatcher is available.
   */
  getOutboxUri(identifier: string): URL;

  /**
   * Builds the [FEP-ef61] portable ID of an actor's outbox with the given
   * identifier under the given DID authority.
   *
   * The path is the same as the one {@link Context.getOutboxUri} builds, but
   * the result is an `ap+ef61:` URI whose authority is the DID, e.g.,
   * `ap+ef61://did:key:z6Mk.../users/alice/outbox`.  If a portable actor has
   * it as its `outbox` and its ID is under the same DID, the collection is
   * served through the FEP-ef61 gateway endpoint, e.g.,
   * `/.well-known/apgateway/did:key:z6Mk.../users/alice/outbox`, by the same
   * collection dispatcher.
   *
   * The returned `URL` keeps the DID authority percent-encoded, because
   * the `URL` class cannot represent the canonical form.  Use `formatIri()`
   * from `@fedify/vocab-runtime` to get the canonical string.
   *
   * [FEP-ef61]: https://w3id.org/fep/ef61
   *
   * @param identifier The actor's identifier.
   * @param authority The DID that controls the actor, e.g.,
   *                  `did:key:z6Mk...`.  It must be a bare DID, without
   *                  a path, query, or fragment.
   * @returns The outbox's portable ID.
   * @throws {RouterError} If no outbox dispatcher is available.
   * @throws {TypeError} If the authority is not a DID, or it is a `did:key`
   *                     DID that is not encoded in base58-btc.
   * @since 2.4.0
   */
  getPortableOutboxUri(identifier: string, authority: string): URL;

  /**
   * Builds the URI of an actor's media upload endpoint with the given
   * identifier.  This is the endpoint advertised under `endpoints.uploadMedia`
   * in the actor document.
   * @param identifier The actor's identifier.
   * @returns The actor's media upload endpoint URI.
   * @throws {RouterError} If no media uploader is registered.
   * @since 2.4.0
   */
  getMediaUploaderUri(identifier: string): URL;

  /**
   * Builds the URI of the shared inbox.
   * @returns The shared inbox URI.
   * @throws {RouterError} If no inbox listener is available.
   */
  getInboxUri(): URL;

  /**
   * Builds the URI of an actor's inbox with the given identifier.
   * @param identifier The actor's identifier.
   * @returns The actor's inbox URI.
   * @throws {RouterError} If no inbox listener is available.
   */
  getInboxUri(identifier: string): URL;

  /**
   * Builds the URI of an actor's following collection with the given
   * identifier.
   * @param identifier The actor's identifier.
   * @returns The actor's following collection URI.
   * @throws {RouterError} If no following collection is available.
   */
  getFollowingUri(identifier: string): URL;

  /**
   * Builds the [FEP-ef61] portable ID of an actor's following collection with the given
   * identifier under the given DID authority.
   *
   * The path is the same as the one {@link Context.getFollowingUri} builds, but
   * the result is an `ap+ef61:` URI whose authority is the DID, e.g.,
   * `ap+ef61://did:key:z6Mk.../users/alice/following`.  If a portable actor has
   * it as its `following` and its ID is under the same DID, the collection is
   * served through the FEP-ef61 gateway endpoint, e.g.,
   * `/.well-known/apgateway/did:key:z6Mk.../users/alice/following`, by the same
   * collection dispatcher.
   *
   * The returned `URL` keeps the DID authority percent-encoded, because
   * the `URL` class cannot represent the canonical form.  Use `formatIri()`
   * from `@fedify/vocab-runtime` to get the canonical string.
   *
   * [FEP-ef61]: https://w3id.org/fep/ef61
   *
   * @param identifier The actor's identifier.
   * @param authority The DID that controls the actor, e.g.,
   *                  `did:key:z6Mk...`.  It must be a bare DID, without
   *                  a path, query, or fragment.
   * @returns The following collection's portable ID.
   * @throws {RouterError} If no following collection is available.
   * @throws {TypeError} If the authority is not a DID, or it is a `did:key`
   *                     DID that is not encoded in base58-btc.
   * @since 2.4.0
   */
  getPortableFollowingUri(identifier: string, authority: string): URL;

  /**
   * Builds the URI of an actor's followers collection with the given
   * identifier.
   * @param identifier The actor's identifier.
   * @returns The actor's followers collection URI.
   * @throws {RouterError} If no followers collection is available.
   */
  getFollowersUri(identifier: string): URL;

  /**
   * Builds the [FEP-ef61] portable ID of an actor's followers collection with the given
   * identifier under the given DID authority.
   *
   * The path is the same as the one {@link Context.getFollowersUri} builds, but
   * the result is an `ap+ef61:` URI whose authority is the DID, e.g.,
   * `ap+ef61://did:key:z6Mk.../users/alice/followers`.  If a portable actor has
   * it as its `followers` and its ID is under the same DID, the collection is
   * served through the FEP-ef61 gateway endpoint, e.g.,
   * `/.well-known/apgateway/did:key:z6Mk.../users/alice/followers`, by the same
   * collection dispatcher.
   *
   * The returned `URL` keeps the DID authority percent-encoded, because
   * the `URL` class cannot represent the canonical form.  Use `formatIri()`
   * from `@fedify/vocab-runtime` to get the canonical string.
   *
   * [FEP-ef61]: https://w3id.org/fep/ef61
   *
   * @param identifier The actor's identifier.
   * @param authority The DID that controls the actor, e.g.,
   *                  `did:key:z6Mk...`.  It must be a bare DID, without
   *                  a path, query, or fragment.
   * @returns The followers collection's portable ID.
   * @throws {RouterError} If no followers collection is available.
   * @throws {TypeError} If the authority is not a DID, or it is a `did:key`
   *                     DID that is not encoded in base58-btc.
   * @since 2.4.0
   */
  getPortableFollowersUri(identifier: string, authority: string): URL;

  /**
   * Builds the URI of an actor's liked collection with the given identifier.
   * @param identifier The actor's identifier.
   * @returns The actor's liked collection URI.
   * @throws {RouterError} If no liked collection is available.
   * @since 0.11.0
   */
  getLikedUri(identifier: string): URL;

  /**
   * Builds the [FEP-ef61] portable ID of an actor's liked collection with the given
   * identifier under the given DID authority.
   *
   * The path is the same as the one {@link Context.getLikedUri} builds, but
   * the result is an `ap+ef61:` URI whose authority is the DID, e.g.,
   * `ap+ef61://did:key:z6Mk.../users/alice/liked`.  If a portable actor has
   * it as its `liked` and its ID is under the same DID, the collection is
   * served through the FEP-ef61 gateway endpoint, e.g.,
   * `/.well-known/apgateway/did:key:z6Mk.../users/alice/liked`, by the same
   * collection dispatcher.
   *
   * The returned `URL` keeps the DID authority percent-encoded, because
   * the `URL` class cannot represent the canonical form.  Use `formatIri()`
   * from `@fedify/vocab-runtime` to get the canonical string.
   *
   * [FEP-ef61]: https://w3id.org/fep/ef61
   *
   * @param identifier The actor's identifier.
   * @param authority The DID that controls the actor, e.g.,
   *                  `did:key:z6Mk...`.  It must be a bare DID, without
   *                  a path, query, or fragment.
   * @returns The liked collection's portable ID.
   * @throws {RouterError} If no liked collection is available.
   * @throws {TypeError} If the authority is not a DID, or it is a `did:key`
   *                     DID that is not encoded in base58-btc.
   * @since 2.4.0
   */
  getPortableLikedUri(identifier: string, authority: string): URL;

  /**
   * Builds the URI of an actor's featured collection with the given identifier.
   * @param identifier The actor's identifier.
   * @returns The actor's featured collection URI.
   * @throws {RouterError} If no featured collection is available.
   * @since 0.11.0
   */
  getFeaturedUri(identifier: string): URL;

  /**
   * Builds the [FEP-ef61] portable ID of an actor's featured collection with the given
   * identifier under the given DID authority.
   *
   * The path is the same as the one {@link Context.getFeaturedUri} builds, but
   * the result is an `ap+ef61:` URI whose authority is the DID, e.g.,
   * `ap+ef61://did:key:z6Mk.../users/alice/featured`.  If a portable actor has
   * it as its `featured` and its ID is under the same DID, the collection is
   * served through the FEP-ef61 gateway endpoint, e.g.,
   * `/.well-known/apgateway/did:key:z6Mk.../users/alice/featured`, by the same
   * collection dispatcher.
   *
   * The returned `URL` keeps the DID authority percent-encoded, because
   * the `URL` class cannot represent the canonical form.  Use `formatIri()`
   * from `@fedify/vocab-runtime` to get the canonical string.
   *
   * [FEP-ef61]: https://w3id.org/fep/ef61
   *
   * @param identifier The actor's identifier.
   * @param authority The DID that controls the actor, e.g.,
   *                  `did:key:z6Mk...`.  It must be a bare DID, without
   *                  a path, query, or fragment.
   * @returns The featured collection's portable ID.
   * @throws {RouterError} If no featured collection is available.
   * @throws {TypeError} If the authority is not a DID, or it is a `did:key`
   *                     DID that is not encoded in base58-btc.
   * @since 2.4.0
   */
  getPortableFeaturedUri(identifier: string, authority: string): URL;

  /**
   * Builds the URI of an actor's featured tags collection with the given
   * identifier.
   * @param identifier The actor's identifier.
   * @returns The actor's featured tags collection URI.
   * @throws {RouterError} If no featured tags collection is available.
   * @since 0.11.0
   */
  getFeaturedTagsUri(identifier: string): URL;

  /**
   * Builds the [FEP-ef61] portable ID of an actor's featured tags collection with the given
   * identifier under the given DID authority.
   *
   * The path is the same as the one {@link Context.getFeaturedTagsUri} builds, but
   * the result is an `ap+ef61:` URI whose authority is the DID, e.g.,
   * `ap+ef61://did:key:z6Mk.../users/alice/tags`.  If a portable actor has
   * it as its `featuredTags` and its ID is under the same DID, the collection is
   * served through the FEP-ef61 gateway endpoint, e.g.,
   * `/.well-known/apgateway/did:key:z6Mk.../users/alice/tags`, by the same
   * collection dispatcher.
   *
   * The returned `URL` keeps the DID authority percent-encoded, because
   * the `URL` class cannot represent the canonical form.  Use `formatIri()`
   * from `@fedify/vocab-runtime` to get the canonical string.
   *
   * [FEP-ef61]: https://w3id.org/fep/ef61
   *
   * @param identifier The actor's identifier.
   * @param authority The DID that controls the actor, e.g.,
   *                  `did:key:z6Mk...`.  It must be a bare DID, without
   *                  a path, query, or fragment.
   * @returns The featured tags collection's portable ID.
   * @throws {RouterError} If no featured tags collection is available.
   * @throws {TypeError} If the authority is not a DID, or it is a `did:key`
   *                     DID that is not encoded in base58-btc.
   * @since 2.4.0
   */
  getPortableFeaturedTagsUri(identifier: string, authority: string): URL;

  /**
   * Determines the type of the URI and extracts the associated data.
   *
   * By default, only URIs on this server's origin are recognized.  With
   * the `portable` option, [FEP-ef61] portable IDs, e.g.,
   * `ap+ef61://did:key:z6Mk.../users/alice`, and their compatible
   * identifiers on any gateway, e.g.,
   * `https://example.com/.well-known/apgateway/did:key:z6Mk.../users/alice`,
   * are also recognized by the same paths that the gateway endpoint routes
   * to the dispatchers, and the result has the DID in its `authority`
   * property.
   *
   * The DID of a portable ID is anyone's to choose, so recognizing it does
   * not mean that this server hosts anything for the DID.  Check that
   * `authority` is the DID that the application stores for the actor or
   * object before acting on it:
   *
   * ~~~~ typescript
   * const parsed = ctx.parseUri(follow.objectId, { portable: true });
   * if (parsed?.type !== "actor") return;
   * const user = await getUser(parsed.identifier);
   * if (user == null) return;
   * if (parsed.authority != null && parsed.authority !== user.did) return;
   * ~~~~
   *
   * [FEP-ef61]: https://w3id.org/fep/ef61
   *
   * @param uri The URI to parse.
   * @param options Options for parsing the URI.  Since 2.4.0.
   * @returns The result of parsing the URI.  If `null` is given or
   *          the URI is not recognized, `null` is returned.
   * @since 0.9.0
   */
  parseUri(uri: URL | null, options?: ParseUriOptions): ParseUriResult | null;

  /**
   * Gets the key pairs for an actor.
   * @param identifier The actor's identifier.
   * @returns An async iterable of the actor's key pairs.  It can be empty.
   * @since 0.10.0
   */
  getActorKeyPairs(identifier: string): Promise<ActorKeyPair[]>;

  /**
   * Gets an authenticated {@link DocumentLoader} for the given identity.
   * Note that an authenticated document loader intentionally does not cache
   * the fetched documents.
   * @param identity The identity to get the document loader for.
   *                 The actor's identifier or username.
   * @returns The authenticated document loader.
   * @throws {Error} If the identity is not valid.
   * @throws {TypeError} If the key is invalid or unsupported.
   * @since 0.4.0
   */
  getDocumentLoader(
    identity: { identifier: string } | { username: string },
  ): Promise<DocumentLoader>;

  /**
   * Gets an authenticated {@link DocumentLoader} for the given identity.
   * Note that an authenticated document loader intentionally does not cache
   * the fetched documents.
   * @param identity The identity to get the document loader for.
   *                 The actor's key pair.
   * @returns The authenticated document loader.
   * @throws {TypeError} If the key is invalid or unsupported.
   * @since 0.4.0
   */
  getDocumentLoader(identity: {
    keyId: URL;
    privateKey: CryptoKeyLike;
  }): DocumentLoader;

  /**
   * Looks up an ActivityStreams object by its URI (including `acct:` URIs)
   * or a fediverse handle (e.g., `@user@server` or `user@server`).
   *
   * @example
   * ``` typescript
   * // Look up an actor by its fediverse handle:
   * await ctx.lookupObject("@hongminhee@fosstodon.org");
   * // returning a `Person` object.
   *
   * // A fediverse handle can omit the leading '@':
   * await ctx.lookupObject("hongminhee@fosstodon.org");
   * // returning a `Person` object.
   *
   * // A `acct:` URI can be used as well:
   * await ctx.lookupObject("acct:hongminhee@fosstodon.org");
   * // returning a `Person` object.
   *
   * // Look up an object by its URI:
   * await ctx.lookupObject("https://todon.eu/@hongminhee/112060633798771581");
   * // returning a `Note` object.
   *
   * // It can be a `URL` object as well:
   * await ctx.lookupObject(
   *   new URL("https://todon.eu/@hongminhee/112060633798771581")
   * );
   * // returning a `Note` object.
   * ```
   *
   * It's almost the same as the {@link lookupObject} function, but it uses
   * the context's document loader and context loader by default.  It also
   * uses {@link Context.verifyPortableObject} as the `verifyPortableObject`
   * option by default (since 2.4.0), so [FEP-ef61] portable objects,
   * including portable actors found through WebFinger, are looked up through
   * their gateways and returned only if they have valid proofs, or, for
   * collections without proofs, if they are served by gateways that their
   * owners list.  The returned object uses the same policy by default for
   * its property accessors.
   *
   * [FEP-ef61]: https://w3id.org/fep/ef61
   *
   * @param identifier The URI or fediverse handle to look up.
   * @param options Lookup options.
   * @returns The object, or `null` if not found.
   * @since 0.15.0
   */
  lookupObject(
    identifier: string | URL,
    options?: LookupObjectOptions,
  ): Promise<Object | null>;

  /**
   * Traverses a collection, yielding each item in the collection.
   * If the collection is paginated, it will fetch the next page
   * automatically.
   *
   * @example
   * ``` typescript
   * const collection = await ctx.lookupObject(collectionUrl);
   * if (collection instanceof Collection) {
   *   for await (const item of ctx.traverseCollection(collection)) {
   *     console.log(item.id?.href);
   *   }
   * }
   * ```
   *
   * It's almost the same as the {@link traverseCollection} function, but it
   * uses the context's document loader and context loader by default.  It
   * also uses {@link Context.verifyPortableObject} as the
   * `verifyPortableObject` option by default (since 2.4.0).
   * @param collection The collection to traverse.
   * @param options Options for traversing the collection.
   * @returns An async iterable of each item in the collection.
   * @since 1.1.0
   */
  traverseCollection(
    collection: Collection,
    options?: TraverseCollectionOptions,
  ): AsyncIterable<Object | Link>;

  /**
   * Fetches the NodeInfo document from the given URL.
   * @param url The base URL of the server.  If `options.direct` is turned off
   *            (default), the NodeInfo document will be fetched from
   *            the `.well-known` location of this URL (hence the only origin
   *            of the URL is used).  If `options.direct` is turned on,
   *            the NodeInfo document will be fetched from the given URL.
   * @param options Options for fetching the NodeInfo document.
   * @returns The NodeInfo document if it could be fetched successfully.
   *          Otherwise, `undefined` is returned.
   * @since 1.4.0
   */
  lookupNodeInfo(
    url: URL | string,
    options?: GetNodeInfoOptions & { parse?: "strict" | "best-effort" },
  ): Promise<NodeInfo | undefined>;

  /**
   * Fetches the NodeInfo document from the given URL.
   * @param url The base URL of the server.  If `options.direct` is turned off
   *            (default), the NodeInfo document will be fetched from
   *            the `.well-known` location of this URL (hence the only origin
   *            of the URL is used).  If `options.direct` is turned on,
   *            the NodeInfo document will be fetched from the given URL.
   * @param options Options for fetching the NodeInfo document.
   * @returns The NodeInfo document if it could be fetched successfully.
   *          Otherwise, `undefined` is returned.
   * @since 1.4.0
   */
  lookupNodeInfo(
    url: URL | string,
    options?: GetNodeInfoOptions & { parse: "none" },
  ): Promise<JsonValue | undefined>;

  /**
   * Looks up a WebFinger resource.
   *
   * It's almost the same as the {@link lookupWebFinger} function, but it uses
   * the context's configuration by default.  Unlike {@link lookupWebFinger},
   * it does not support the `withDiagnostics` option; it always returns the
   * resource descriptor or `null`.
   *
   * @param resource The resource URL to look up.
   * @param options Extra options for looking up the resource.
   * @returns The resource descriptor, or `null` if not found.
   * @since 1.6.0
   */
  lookupWebFinger(
    resource: URL | string,
    options?: LookupWebFingerOptions,
  ): Promise<ResourceDescriptor | null>;

  /**
   * Sends an activity to recipients' inboxes.
   * @param sender The sender's identifier or the sender's username or
   *               the sender's key pair(s).
   * @param recipients The recipients of the activity.
   * @param activity The activity to send.
   * @param options Options for sending the activity.
   */
  sendActivity(
    sender:
      | SenderKeyPair<CryptoKeyLike>
      | SenderKeyPair<CryptoKeyLike>[]
      | { identifier: string }
      | { username: string },
    recipients: Recipient | Recipient[],
    activity: Activity,
    options?: SendActivityOptions & SendActivityAttemptOptions,
  ): Promise<void>;

  /**
   * Sends an activity to the inboxes of the sender's followers.
   * @param sender The sender's identifier or the sender's username.
   * @param recipients In this case, it must be `"followers"`.
   * @param activity The activity to send.
   * @param options Options for sending the activity.
   * @throws {Error} If no followers collection is registered.
   * @since 0.14.0
   */
  sendActivity(
    sender: { identifier: string } | { username: string },
    recipients: "followers",
    activity: Activity,
    options?: SendActivityOptionsForCollection & SendActivityAttemptOptions,
  ): Promise<void>;

  /**
   * Manually routes an activity to the appropriate inbox listener.
   *
   * It is useful for routing an activity that is not received from the network,
   * or for routing an activity that is enclosed in another activity.
   *
   * Note that the activity will be verified if it has Object Integrity Proofs
   * or is equivalent to the actual remote object.  If the activity is not
   * verified, it will be rejected.
   * @param recipient The recipient of the activity.  If it is `null`,
   *                  the activity will be routed to the shared inbox.
   *                  Otherwise, the activity will be routed to the personal
   *                  inbox of the recipient with the given identifier.
   * @param activity The activity to route.  It must have a proof or
   *                 a dereferenceable `id` to verify the activity.
   * @param options Options for routing the activity.
   * @returns `true` if the activity is successfully verified and routed.
   *          Otherwise, `false`.
   * @since 1.3.0
   */
  routeActivity(
    recipient: string | null,
    activity: Activity,
    options?: RouteActivityOptions,
  ): Promise<boolean>;

  /**
   * Enqueues a custom background task.  The payload is validated against
   * the task's schema, serialized, and processed by the task's handler on
   * a background worker.
   *
   * @example
   * ``` typescript
   * await ctx.enqueueTask(sendDigest, { userId: "alice" });
   * ```
   *
   * @template TData The type of the task payload, inferred from the task's
   *                 schema.
   * @param task The handle returned by {@link TaskRegistry.defineTask}.
   * @param data The task payload.  It is validated against the task's
   *             schema before being enqueued.
   * @param options Options for enqueuing the task.
   * @throws {TypeError} If the task is not defined on this federation,
   *                     if no message queue is configured for tasks, or if
   *                     the payload fails schema validation.
   * @since 2.4.0
   */
  enqueueTask<TData>(
    task: TaskDefinition<TContextData, TData>,
    data: TData,
    options?: TaskEnqueueOptions,
  ): Promise<void>;

  /**
   * Enqueues multiple payloads for a custom background task at once.
   * Uses the queue's bulk enqueue operation when available.  Without
   * deduplication, it may fall back to parallel single enqueues when the
   * queue does not implement bulk enqueue.
   * @template TData The type of the task payload, inferred from the task's
   *                 schema.
   * @param task The handle returned by {@link TaskRegistry.defineTask}.
   * @param payloads The task payloads.  Each is validated against the
   *                 task's schema before being enqueued.
   * @param options Options for enqueuing the tasks.
   * @throws {TypeError} If the task is not defined on this federation,
   *                     if no message queue is configured for tasks, if
   *                     a payload fails schema validation, or if a
   *                     deduplicated multi-item batch cannot be enqueued
   *                     atomically because the queue does not implement
   *                     bulk enqueue.
   * @since 2.4.0
   */
  enqueueTaskMany<TData>(
    task: TaskDefinition<TContextData, TData>,
    payloads: readonly TData[],
    options?: TaskEnqueueOptions,
  ): Promise<void>;

  /**
   * Builds the URI of a collection of objects with the given name and values.
   * @param name The name of the collection, which can be a string or a symbol.
   * @param values The values of the URI parameters.
   * @return The URI of the collection.
   * @throws {RouterError} If no object dispatcher is available for the name.
   * @throws {TypeError} If values are invalid.
   * @since 1.8.0
   */
  getCollectionUri<TParam extends Record<string, string>>(
    name: string | symbol,
    values: TParam,
  ): URL;

  /**
   * Builds the [FEP-ef61] portable ID of a custom collection with the given
   * name and values under the given DID authority.
   *
   * The path is the same as the one {@link Context.getCollectionUri} builds,
   * but the result is an `ap+ef61:` URI whose authority is the DID, e.g.,
   * `ap+ef61://did:key:z6Mk.../users/alice/bookmarks`.  If the collection
   * dispatcher maps the collection to a portable actor under the same DID
   * with `CustomCollectionCallbackSetters.mapPortableOwner()`, the
   * collection is served through the FEP-ef61 gateway endpoint, e.g.,
   * `/.well-known/apgateway/did:key:z6Mk.../users/alice/bookmarks`.
   *
   * The returned `URL` keeps the DID authority percent-encoded, because
   * the `URL` class cannot represent the canonical form.  Use `formatIri()`
   * from `@fedify/vocab-runtime` to get the canonical string.
   *
   * [FEP-ef61]: https://w3id.org/fep/ef61
   *
   * @param name The name of the collection, which can be a string or a symbol.
   * @param values The values of the URI parameters.
   * @param authority The DID that controls the collection, e.g.,
   *                  `did:key:z6Mk...`.  It must be a bare DID, without
   *                  a path, query, or fragment.
   * @returns The collection's portable ID.
   * @throws {RouterError} If no collection dispatcher is available for
   *                       the name.
   * @throws {TypeError} If values are invalid, or the authority is not a DID
   *                     or is a `did:key` DID that is not encoded in
   *                     base58-btc.
   * @since 2.4.0
   */
  getPortableCollectionUri<TParam extends Record<string, string>>(
    name: string | symbol,
    values: TParam,
    authority: string,
  ): URL;
}

/**
 * Information about an [FEP-ef61] portable object requested through
 * the gateway endpoint.  See {@link RequestContext.portableRequest}.
 *
 * [FEP-ef61]: https://w3id.org/fep/ef61
 * @since 2.4.0
 */
export interface PortableRequest {
  /**
   * The DID authority of the requested portable object, e.g.,
   * `did:key:z6Mk...`.  It comes from the request path, so it is not
   * evidence that this server hosts objects for the DID.
   */
  readonly authority: string;

  /**
   * The ID of the requested portable object or collection, e.g.,
   * `ap+ef61://did:key:z6Mk.../notes/123`, without a query.  Like other
   * portable IDs, the `URL` keeps the DID authority percent-encoded; use
   * `formatIri()` from `@fedify/vocab-runtime` to get the canonical string.
   * Each access returns a new `URL` instance.
   */
  readonly id: URL;
}

/**
 * Options for {@link RequestContext.getActor}.
 * @since 2.2.0
 */
export interface GetActorOptions {
  /**
   * Controls how tombstoned actors are returned.
   *
   * By default, tombstones are suppressed and returned as `null`.  Set this to
   * `"passthrough"` to receive a {@link Tombstone} result instead.
   */
  readonly tombstone?: "suppress" | "passthrough";
}

/**
 * Options for {@link RequestContext.getObject}.
 * @since 2.4.0
 */
export interface GetObjectOptions {
  /**
   * Controls how tombstoned objects are returned.
   *
   * By default, or if set to `"suppress"`, a {@link Tombstone} is returned as
   * `null`, unless it is an instance of the requested class, e.g., when
   * the requested class is `Object` or `Tombstone` itself.  In that case,
   * the tombstone is returned as is, as it is an object of the requested
   * class.  Set this to `"passthrough"` to always receive a {@link Tombstone}
   * result instead of `null`.
   */
  readonly tombstone?: "suppress" | "passthrough";
}

/**
 * A context for a request.
 */
export interface RequestContext<TContextData> extends Context<TContextData> {
  /**
   * The request object.
   */
  readonly request: Request;

  /**
   * The URL of the request.
   */
  readonly url: URL;

  /**
   * Information about the [FEP-ef61] portable object requested through
   * the gateway endpoint, e.g.,
   * `GET /.well-known/apgateway/did:key:z6Mk.../notes/123`, which is served
   * by an object dispatcher, the actor dispatcher, or a collection
   * dispatcher.  It is `undefined` for ordinary requests.
   *
   * The authority comes from the request path, so it is not evidence that
   * this server hosts objects for the DID.  An object dispatcher or the actor
   * dispatcher has to check that by itself.  A portable collection is served
   * only if its owner, which the actor dispatcher looks up without this
   * property, is a portable actor under the DID.
   *
   * It describes the incoming request, so it stays the same in contexts
   * derived from this one, e.g., by {@link RequestContext.getObject}.
   *
   * [FEP-ef61]: https://w3id.org/fep/ef61
   * @since 2.4.0
   */
  readonly portableRequest?: PortableRequest;

  /**
   * Builds the [FEP-ef61] portable ID of an actor with the given identifier.
   * It works the same as {@link Context.getPortableActorUri}, except that
   * the authority can be omitted while handling a portable gateway request.
   * In that case, the DID in {@link RequestContext.portableRequest} is used.
   *
   * The DID in the request comes from the request path, so the default is
   * only a convenience for building IDs; it is not evidence that this server
   * hosts the actor for the DID.
   *
   * [FEP-ef61]: https://w3id.org/fep/ef61
   *
   * @param identifier The actor's identifier.
   * @param authority The DID that controls the actor, e.g.,
   *                  `did:key:z6Mk...`.  It must be a bare DID, without
   *                  a path, query, or fragment.  Defaults to the DID of
   *                  the requested portable object.
   * @returns The actor's portable ID.
   * @throws {RouterError} If no actor dispatcher is available.
   * @throws {TypeError} If the authority is not a DID, it is a `did:key` DID
   *                     that is not encoded in base58-btc, or the authority
   *                     is omitted outside a portable gateway request.
   * @since 2.4.0
   */
  getPortableActorUri(identifier: string, authority?: string): URL;

  /**
   * Builds the [FEP-ef61] portable ID of an object with the given class and
   * values.  It works the same as {@link Context.getPortableObjectUri}, except
   * that the authority can be omitted while handling a portable gateway
   * request.  In that case, the DID in {@link RequestContext.portableRequest}
   * is used.
   *
   * [FEP-ef61]: https://w3id.org/fep/ef61
   *
   * @param cls The class of the object.
   * @param values The values to pass to the object dispatcher.
   * @param authority The DID that controls the object, e.g.,
   *                  `did:key:z6Mk...`.  It must be a bare DID, without
   *                  a path, query, or fragment.  Defaults to the DID of
   *                  the requested portable object.
   * @returns The object's portable ID.
   * @throws {RouterError} If no object dispatcher is available for the class.
   * @throws {TypeError} If values are invalid, the authority is not a DID,
   *                     it is a `did:key` DID that is not encoded in
   *                     base58-btc, or the authority is omitted outside
   *                     a portable gateway request.
   * @since 2.4.0
   */
  getPortableObjectUri<TObject extends Object>(
    cls: ConstructorWithTypeId<TObject>,
    values: Record<string, string>,
    authority?: string,
  ): URL;

  /**
   * Builds the [FEP-ef61] portable ID of an actor's inbox with the given
   * identifier.  It works the same as {@link Context.getPortableInboxUri},
   * except that the authority can be omitted while handling a portable object
   * request, i.e., when {@link RequestContext.portableRequest} is set.  In
   * that case, its DID is used.  Deliveries to portable inboxes do not set
   * {@link RequestContext.portableRequest}, so pass the authority explicitly
   * while handling them.
   *
   * [FEP-ef61]: https://w3id.org/fep/ef61
   *
   * @param identifier The actor's identifier.
   * @param authority The DID that controls the actor, e.g.,
   *                  `did:key:z6Mk...`.  It must be a bare DID, without
   *                  a path, query, or fragment.  Defaults to the DID of
   *                  the requested portable object, if any.
   * @returns The inbox's portable ID.
   * @throws {RouterError} If no inbox path is registered.
   * @throws {TypeError} If the authority is not a DID, it is a `did:key` DID
   *                     that is not encoded in base58-btc, or the authority
   *                     is omitted outside a portable gateway request.
   * @since 2.4.0
   */
  getPortableInboxUri(identifier: string, authority?: string): URL;

  /**
   * Builds the [FEP-ef61] portable ID of an actor's outbox with the given
   * identifier.  It works the same as {@link Context.getPortableOutboxUri}, except that
   * the authority can be omitted while handling a portable gateway request.
   * In that case, the DID in {@link RequestContext.portableRequest} is used.
   *
   * [FEP-ef61]: https://w3id.org/fep/ef61
   *
   * @param identifier The actor's identifier.
   * @param authority The DID that controls the actor, e.g.,
   *                  `did:key:z6Mk...`.  Defaults to the DID of the requested
   *                  portable object or collection.
   * @returns The outbox's portable ID.
   * @throws {RouterError} If no outbox dispatcher is available.
   * @throws {TypeError} If the authority is not a DID, it is a `did:key` DID
   *                     that is not encoded in base58-btc, or the authority
   *                     is omitted outside a portable gateway request.
   * @since 2.4.0
   */
  getPortableOutboxUri(identifier: string, authority?: string): URL;

  /**
   * Builds the [FEP-ef61] portable ID of an actor's following collection with the given
   * identifier.  It works the same as {@link Context.getPortableFollowingUri}, except that
   * the authority can be omitted while handling a portable gateway request.
   * In that case, the DID in {@link RequestContext.portableRequest} is used.
   *
   * [FEP-ef61]: https://w3id.org/fep/ef61
   *
   * @param identifier The actor's identifier.
   * @param authority The DID that controls the actor, e.g.,
   *                  `did:key:z6Mk...`.  Defaults to the DID of the requested
   *                  portable object or collection.
   * @returns The following collection's portable ID.
   * @throws {RouterError} If no following collection is available.
   * @throws {TypeError} If the authority is not a DID, it is a `did:key` DID
   *                     that is not encoded in base58-btc, or the authority
   *                     is omitted outside a portable gateway request.
   * @since 2.4.0
   */
  getPortableFollowingUri(identifier: string, authority?: string): URL;

  /**
   * Builds the [FEP-ef61] portable ID of an actor's followers collection with the given
   * identifier.  It works the same as {@link Context.getPortableFollowersUri}, except that
   * the authority can be omitted while handling a portable gateway request.
   * In that case, the DID in {@link RequestContext.portableRequest} is used.
   *
   * [FEP-ef61]: https://w3id.org/fep/ef61
   *
   * @param identifier The actor's identifier.
   * @param authority The DID that controls the actor, e.g.,
   *                  `did:key:z6Mk...`.  Defaults to the DID of the requested
   *                  portable object or collection.
   * @returns The followers collection's portable ID.
   * @throws {RouterError} If no followers collection is available.
   * @throws {TypeError} If the authority is not a DID, it is a `did:key` DID
   *                     that is not encoded in base58-btc, or the authority
   *                     is omitted outside a portable gateway request.
   * @since 2.4.0
   */
  getPortableFollowersUri(identifier: string, authority?: string): URL;

  /**
   * Builds the [FEP-ef61] portable ID of an actor's liked collection with the given
   * identifier.  It works the same as {@link Context.getPortableLikedUri}, except that
   * the authority can be omitted while handling a portable gateway request.
   * In that case, the DID in {@link RequestContext.portableRequest} is used.
   *
   * [FEP-ef61]: https://w3id.org/fep/ef61
   *
   * @param identifier The actor's identifier.
   * @param authority The DID that controls the actor, e.g.,
   *                  `did:key:z6Mk...`.  Defaults to the DID of the requested
   *                  portable object or collection.
   * @returns The liked collection's portable ID.
   * @throws {RouterError} If no liked collection is available.
   * @throws {TypeError} If the authority is not a DID, it is a `did:key` DID
   *                     that is not encoded in base58-btc, or the authority
   *                     is omitted outside a portable gateway request.
   * @since 2.4.0
   */
  getPortableLikedUri(identifier: string, authority?: string): URL;

  /**
   * Builds the [FEP-ef61] portable ID of an actor's featured collection with the given
   * identifier.  It works the same as {@link Context.getPortableFeaturedUri}, except that
   * the authority can be omitted while handling a portable gateway request.
   * In that case, the DID in {@link RequestContext.portableRequest} is used.
   *
   * [FEP-ef61]: https://w3id.org/fep/ef61
   *
   * @param identifier The actor's identifier.
   * @param authority The DID that controls the actor, e.g.,
   *                  `did:key:z6Mk...`.  Defaults to the DID of the requested
   *                  portable object or collection.
   * @returns The featured collection's portable ID.
   * @throws {RouterError} If no featured collection is available.
   * @throws {TypeError} If the authority is not a DID, it is a `did:key` DID
   *                     that is not encoded in base58-btc, or the authority
   *                     is omitted outside a portable gateway request.
   * @since 2.4.0
   */
  getPortableFeaturedUri(identifier: string, authority?: string): URL;

  /**
   * Builds the [FEP-ef61] portable ID of an actor's featured tags collection with the given
   * identifier.  It works the same as {@link Context.getPortableFeaturedTagsUri}, except that
   * the authority can be omitted while handling a portable gateway request.
   * In that case, the DID in {@link RequestContext.portableRequest} is used.
   *
   * [FEP-ef61]: https://w3id.org/fep/ef61
   *
   * @param identifier The actor's identifier.
   * @param authority The DID that controls the actor, e.g.,
   *                  `did:key:z6Mk...`.  Defaults to the DID of the requested
   *                  portable object or collection.
   * @returns The featured tags collection's portable ID.
   * @throws {RouterError} If no featured tags collection is available.
   * @throws {TypeError} If the authority is not a DID, it is a `did:key` DID
   *                     that is not encoded in base58-btc, or the authority
   *                     is omitted outside a portable gateway request.
   * @since 2.4.0
   */
  getPortableFeaturedTagsUri(identifier: string, authority?: string): URL;

  /**
   * Builds the [FEP-ef61] portable ID of a custom collection with the given
   * name and values.  It works the same as
   * {@link Context.getPortableCollectionUri}, except that the authority can
   * be omitted while handling a portable gateway request.  In that case,
   * the DID in {@link RequestContext.portableRequest} is used.
   *
   * [FEP-ef61]: https://w3id.org/fep/ef61
   *
   * @param name The name of the collection, which can be a string or a symbol.
   * @param values The values of the URI parameters.
   * @param authority The DID that controls the collection, e.g.,
   *                  `did:key:z6Mk...`.  Defaults to the DID of the requested
   *                  portable object or collection.
   * @returns The collection's portable ID.
   * @throws {RouterError} If no collection dispatcher is available for
   *                       the name.
   * @throws {TypeError} If values are invalid, the authority is not a DID,
   *                     it is a `did:key` DID that is not encoded in
   *                     base58-btc, or the authority is omitted outside
   *                     a portable gateway request.
   * @since 2.4.0
   */
  getPortableCollectionUri<TParam extends Record<string, string>>(
    name: string | symbol,
    values: TParam,
    authority?: string,
  ): URL;

  /**
   * Creates a new context with the same properties as this one,
   * but with the given data.
   * @param data The new data to associate with the context.
   * @returns A new context with the same properties as this one,
   *          but with the given data.
   * @since 1.6.0
   */
  clone(data: TContextData): RequestContext<TContextData>;

  /**
   * Gets an {@link Actor} object for the given identifier.
   * @param identifier The actor's identifier.
   * @returns The actor object, or `null` if the actor is not found.
   * @throws {Error} If no actor dispatcher is available.
   * @since 0.7.0
   */
  getActor(identifier: string): Promise<Actor | null>;

  /**
   * Gets an {@link Actor} object or {@link Tombstone} for the given
   * identifier.
   * @param identifier The actor's identifier.
   * @param options Options for getting the actor.  Set
   *                `options.tombstone` to `"passthrough"` to receive
   *                tombstoned actors instead of `null`.
   * @returns The actor object, a tombstone, or `null` if the actor is not
   *          found.
   * @throws {Error} If no actor dispatcher is available.
   * @since 2.2.0
   */
  getActor(
    identifier: string,
    options: GetActorOptions & { readonly tombstone: "passthrough" },
  ): Promise<Actor | Tombstone | null>;

  /**
   * Gets an {@link Actor} object for the given identifier.
   * @param identifier The actor's identifier.
   * @param options Options for getting the actor.
   * @returns The actor object, or `null` if the actor is not found.
   *          Tombstoned actors are suppressed unless `options.tombstone` is
   *          `"passthrough"`.
   * @throws {Error} If no actor dispatcher is available.
   * @since 2.2.0
   */
  getActor(
    identifier: string,
    options: GetActorOptions & { readonly tombstone?: "suppress" | undefined },
  ): Promise<Actor | null>;

  /**
   * Gets an {@link Actor} object or {@link Tombstone} for the given
   * identifier.
   * @param identifier The actor's identifier.
   * @param options Options for getting the actor.
   * @returns The actor object, a tombstone, or `null` if the actor is not
   *          found.  This broad overload is used when the caller passes an
   *          options value whose `tombstone` mode is not known statically.
   * @throws {Error} If no actor dispatcher is available.
   * @since 2.2.0
   */
  getActor(
    identifier: string,
    options: GetActorOptions,
  ): Promise<Actor | Tombstone | null>;

  /**
   * Gets an object of the given class with the given values.
   * @param cls The class to instantiate.
   * @param values The values to pass to the object dispatcher.
   * @returns The object of the given class with the given values, or `null`
   *          if the object is not found.  Tombstoned objects are suppressed
   *          unless the tombstone is an instance of `cls`.
   * @throws {Error} If no object dispatcher is available for the class.
   * @throws {TypeError} If values are invalid.
   * @since 0.7.0
   */
  getObject<TObject extends Object>(
    cls: ConstructorWithTypeId<TObject>,
    values: Record<string, string>,
  ): Promise<TObject | null>;

  /**
   * Gets an object of the given class, or a {@link Tombstone}, with the given
   * values.
   * @param cls The class to instantiate.
   * @param values The values to pass to the object dispatcher.
   * @param options Options for getting the object.  Set `options.tombstone`
   *                to `"passthrough"` to receive tombstoned objects instead
   *                of `null`.
   * @returns The object of the given class with the given values,
   *          a tombstone, or `null` if the object is not found.
   * @throws {Error} If no object dispatcher is available for the class.
   * @throws {TypeError} If values are invalid.
   * @since 2.4.0
   */
  getObject<TObject extends Object>(
    cls: ConstructorWithTypeId<TObject>,
    values: Record<string, string>,
    options: GetObjectOptions & { readonly tombstone: "passthrough" },
  ): Promise<TObject | Tombstone | null>;

  /**
   * Gets an object of the given class with the given values.
   * @param cls The class to instantiate.
   * @param values The values to pass to the object dispatcher.
   * @param options Options for getting the object.
   * @returns The object of the given class with the given values, or `null`
   *          if the object is not found.  Tombstoned objects are suppressed
   *          unless `options.tombstone` is `"passthrough"` or the tombstone
   *          is an instance of `cls`.
   * @throws {Error} If no object dispatcher is available for the class.
   * @throws {TypeError} If values are invalid.
   * @since 2.4.0
   */
  getObject<TObject extends Object>(
    cls: ConstructorWithTypeId<TObject>,
    values: Record<string, string>,
    options: GetObjectOptions & { readonly tombstone?: "suppress" | undefined },
  ): Promise<TObject | null>;

  /**
   * Gets an object of the given class, or a {@link Tombstone}, with the given
   * values.
   * @param cls The class to instantiate.
   * @param values The values to pass to the object dispatcher.
   * @param options Options for getting the object.
   * @returns The object of the given class with the given values,
   *          a tombstone, or `null` if the object is not found.  This broad
   *          overload is used when the caller passes an options value whose
   *          `tombstone` mode is not known statically.
   * @throws {Error} If no object dispatcher is available for the class.
   * @throws {TypeError} If values are invalid.
   * @since 2.4.0
   */
  getObject<TObject extends Object>(
    cls: ConstructorWithTypeId<TObject>,
    values: Record<string, string>,
    options: GetObjectOptions,
  ): Promise<TObject | Tombstone | null>;

  /**
   * Gets the public key of the sender, if any exists and it is verified.
   * Otherwise, `null` is returned.
   *
   * Successful results are reused for this request regardless of the options.
   * Pending checks and `null` results are reused for the same effective
   * document and context loaders, including failed lookups.  Rejected checks
   * can be retried.  Shared work uses the first caller's tracer provider.
   *
   * This can be used for implementing [authorized fetch] (also known as
   * secure mode) in ActivityPub.
   *
   * [authorized fetch]: https://swicg.github.io/activitypub-http-signature/#authorized-fetch
   *
   * @returns The public key of the sender, or `null` if the sender is not verified.
   * @since 0.7.0
   */
  getSignedKey(): Promise<CryptographicKey | null>;

  /**
   * Gets the public key of the sender, if any exists and it is verified.
   * Otherwise, `null` is returned.
   *
   * Successful results are reused for this request regardless of the options.
   * Pending checks and `null` results are reused for the same effective
   * document and context loaders, including failed lookups.  Rejected checks
   * can be retried.  Shared work uses the first caller's tracer provider.
   *
   * This can be used for implementing [authorized fetch] (also known as
   * secure mode) in ActivityPub.
   *
   * [authorized fetch]: https://swicg.github.io/activitypub-http-signature/#authorized-fetch
   *
   * @param options Options for getting the signed key. You usually may want to
   *                specify the custom `documentLoader` so that making
   *                an HTTP request to the sender's server is signed with
   *                your [instance actor].
   * @returns The public key of the sender, or `null` if the sender is not verified.
   * @since 1.5.0
   *
   * [instance actor]: https://swicg.github.io/activitypub-http-signature/#instance-actor
   */
  getSignedKey(options: GetSignedKeyOptions): Promise<CryptographicKey | null>;

  /**
   * Gets the owner of the signed key, if any exists and it is verified.
   * Otherwise, `null` is returned.
   *
   * Verified keys and owners are reused for this request regardless of the
   * options.  Pending checks are shared for the same effective document and
   * context loaders.  A `null` result from an owner lookup after key
   * verification is retained for those loaders.  A `null` result caused by
   * an unverified key is not retained, allowing an owner lookup after another
   * loader verifies the key.  Rejected checks can be retried.  Shared work
   * uses the first caller's tracer provider.
   *
   * This can be used for implementing [authorized fetch] (also known as
   * secure mode) in ActivityPub.
   *
   * [authorized fetch]: https://swicg.github.io/activitypub-http-signature/#authorized-fetch
   *
   * @returns The owner of the signed key, or `null` if the key is not verified
   *          or the owner is not found.
   * @since 0.7.0
   */
  getSignedKeyOwner(): Promise<Actor | null>;

  /**
   * Gets the owner of the signed key, if any exists and it is verified.
   * Otherwise, `null` is returned.
   *
   * Verified keys and owners are reused for this request regardless of the
   * options.  Pending checks are shared for the same effective document and
   * context loaders.  A `null` result from an owner lookup after key
   * verification is retained for those loaders.  A `null` result caused by
   * an unverified key is not retained, allowing an owner lookup after another
   * loader verifies the key.  Rejected checks can be retried.  Shared work
   * uses the first caller's tracer provider.
   *
   * This can be used for implementing [authorized fetch] (also known as
   * secure mode) in ActivityPub.
   *
   * [authorized fetch]: https://swicg.github.io/activitypub-http-signature/#authorized-fetch
   *
   * @param options Options for getting the key owner. You usually may want to
   *                specify the custom `documentLoader` so that making
   *                an HTTP request to the key owner's server is signed with
   *                your [instance actor].
   * @returns The owner of the signed key, or `null` if the key is not verified
   *          or the owner is not found.
   * @since 1.5.0
   *
   * [instance actor]: https://swicg.github.io/activitypub-http-signature/#instance-actor
   */
  getSignedKeyOwner(options: GetKeyOwnerOptions): Promise<Actor | null>;

  /**
   * Checks whether the request is signed by an actor who belongs to
   * the intended audience of an object, i.e., the owner of the signed key
   * (see {@link RequestContext.getSignedKeyOwner}) is one of the object's
   * `to`, `cc`, `bto`, `bcc`, and `audience`, or a member of one of them
   * according to the `isMember` option.
   *
   * Everyone belongs to the audience of a publicly addressed object, so it
   * returns `true` for such an object even if the request is not signed.
   *
   * This can be used in authorization predicates for serving non-public
   * objects, which [FEP-ef61] requires of gateways serving portable objects.
   * [FEP-ef61] portable IDs are compared by their canonical forms, so
   * an `ap:` URI, an `ap+ef61:` URI, and a compatible identifier on any
   * gateway refer to the same actor.
   *
   * [FEP-ef61]: https://w3id.org/fep/ef61
   *
   * @param object The object whose audience is checked.
   * @param options Options for checking the audience.
   * @returns `true` if the object is publicly addressed, or the request is
   *          signed by an actor who belongs to its audience.
   * @since 2.4.0
   */
  isSignedByAudience(
    object: Object,
    options?: IsSignedByAudienceOptions,
  ): Promise<boolean>;
}

/**
 * Options for {@link RequestContext.isSignedByAudience} method.
 * @since 2.4.0
 */
export interface IsSignedByAudienceOptions extends GetKeyOwnerOptions {
  /**
   * Checks whether the actor who signed the request is a member of
   * an addressee of the object that is not the actor itself, e.g.,
   * a followers collection.  Fedify does not resolve collections by itself,
   * as only the application can tell their members reliably.
   *
   * It is called for each such addressee in order until it returns `true`.
   * If it is omitted, only the actors that the object addresses directly
   * belong to its audience.
   * @param addressee The ID of the addressee, e.g., the ID of a followers
   *                  collection.
   * @param actor The actor who signed the request.
   * @returns `true` if the actor is a member of the addressee.
   */
  isMember?: (addressee: URL, actor: Actor) => boolean | Promise<boolean>;
}

/**
 * A context for inbox listeners.
 * @since 1.0.0
 */
export interface InboxContext<TContextData> extends Context<TContextData> {
  /**
   * The identifier of the recipient of the inbox.  If the inbox is a shared
   * inbox, it is `null`.
   * @since 1.2.0
   */
  readonly recipient: string | null;

  /**
   * Who Fedify authenticated for the incoming activity, independently of its
   * declared `actor`, and the interpretation of the activity that was
   * authenticated.  It is preserved through the inbox queue and its retries.
   *
   * Use it with {@link isActorAuthenticated} to authorize requests that do
   * not declare an `actor`, which reach a listener only if it is registered
   * with the `allowActorless` option.
   * @since 2.5.0
   */
  readonly authentication: InboxAuthenticationEvidence;

  /**
   * Creates a new context with the same properties as this one,
   * but with the given data.
   * @param data The new data to associate with the context.
   * @returns A new context with the same properties as this one,
   *          but with the given data.
   * @since 1.6.0
   */
  clone(data: TContextData): InboxContext<TContextData>;

  /**
   * Forwards a received activity to the recipients' inboxes.  The forwarded
   * activity will be signed in HTTP Signatures by the forwarder, but its
   * payload will not be modified, i.e., Linked Data Signatures and Object
   * Integrity Proofs will not be added.  Even when Fedify internally
   * normalizes a Linked Data Signature activity for parsing, this method still
   * forwards the original received payload so the sender's signatures/proofs
   * are preserved as-is.  Therefore, if the activity is not signed (i.e., it
   * has neither Linked Data Signatures nor Object Integrity Proofs), the
   * recipient probably will not trust the activity.
   * @param forwarder The forwarder's identifier or the forwarder's username
   *                  or the forwarder's key pair(s).
   * @param recipients The recipients of the activity.
   * @param options Options for forwarding the activity.
   * @since 1.0.0
   */
  forwardActivity(
    forwarder:
      | SenderKeyPair<CryptoKeyLike>
      | SenderKeyPair<CryptoKeyLike>[]
      | { identifier: string }
      | { username: string },
    recipients: Recipient | Recipient[],
    options?: ForwardActivityOptions,
  ): Promise<void>;

  /**
   * Forwards a received activity to the recipients' inboxes.  The forwarded
   * activity will be signed in HTTP Signatures by the forwarder, but its
   * payload will not be modified, i.e., Linked Data Signatures and Object
   * Integrity Proofs will not be added.  Even when Fedify internally
   * normalizes a Linked Data Signature activity for parsing, this method still
   * forwards the original received payload so the sender's signatures/proofs
   * are preserved as-is.  Therefore, if the activity is not signed (i.e., it
   * has neither Linked Data Signatures nor Object Integrity Proofs), the
   * recipient probably will not trust the activity.
   * @param forwarder The forwarder's identifier or the forwarder's username.
   * @param recipients In this case, it must be `"followers"`.
   * @param options Options for forwarding the activity.
   * @since 1.0.0
   */
  forwardActivity(
    forwarder: { identifier: string } | { username: string },
    recipients: "followers",
    options?: ForwardActivityOptions,
  ): Promise<void>;
}

/**
 * A context for outbox listeners.
 * @since 2.2.0
 */
export interface OutboxContext<TContextData> extends Context<TContextData> {
  /**
   * The identifier of the actor whose outbox received the POST.
   * @since 2.2.0
   */
  readonly identifier: string;

  /**
   * Indicates whether the posted activity has been delivered during the
   * current outbox listener invocation.
   * @returns `true` if the posted activity has been delivered; `false`
   *          otherwise.
   * @since 2.2.0
   */
  hasDeliveredActivity(): boolean;

  /**
   * Forwards a posted activity to the recipients' inboxes without
   * re-serializing the original payload.  The forwarded activity will be
   * signed in HTTP Signatures by the forwarder, but its payload will not be
   * modified, i.e., Linked Data Signatures and Object Integrity Proofs will
   * not be added.  Therefore, if the posted activity is not signed (i.e., it
   * has neither Linked Data Signatures nor Object Integrity Proofs), the
   * recipients probably will not trust the activity.
   * @param forwarder The forwarder's identifier or the forwarder's username
   *                  or the forwarder's key pair(s).
   * @param recipients The recipients of the activity.
   * @param options Options for forwarding the activity.
   * @since 2.2.0
   */
  forwardActivity(
    forwarder:
      | SenderKeyPair<CryptoKeyLike>
      | SenderKeyPair<CryptoKeyLike>[]
      | { identifier: string }
      | { username: string },
    recipients: Recipient | Recipient[],
    options?: ForwardActivityOptions,
  ): Promise<void>;

  /**
   * Forwards a posted activity to the recipients' inboxes without
   * re-serializing the original payload.  The forwarded activity will be
   * signed in HTTP Signatures by the forwarder, but its payload will not be
   * modified, i.e., Linked Data Signatures and Object Integrity Proofs will
   * not be added.  Therefore, if the posted activity is not signed (i.e., it
   * has neither Linked Data Signatures nor Object Integrity Proofs), the
   * recipients probably will not trust the activity.
   * @param forwarder The forwarder's identifier or the forwarder's username.
   * @param recipients In this case, it must be `"followers"`.
   * @param options Options for forwarding the activity.
   * @since 2.2.0
   */
  forwardActivity(
    forwarder: { identifier: string } | { username: string },
    recipients: "followers",
    options?: ForwardActivityOptions,
  ): Promise<void>;

  /**
   * Creates a new context with the same properties as this one,
   * but with the given data.
   * @param data The new data to associate with the context.
   * @returns A new context with the same properties as this one,
   *          but with the given data.
   * @since 2.2.0
   */
  clone(data: TContextData): OutboxContext<TContextData>;
}

/**
 * Options for {@link Context.parseUri}.
 * @since 2.4.0
 */
export interface ParseUriOptions {
  /**
   * Whether to also recognize [FEP-ef61] portable IDs, i.e., `ap:` and
   * `ap+ef61:` URIs, and their compatible identifiers on any gateway.
   * The result of a portable ID has its DID, without percent-encoding, in
   * the `authority` property, which the caller has to compare with the DID
   * that it stores for the actor or object, since anyone can make a portable
   * ID with the same path under another DID.
   *
   * Like URIs on this server's origin, a portable ID is recognized by its
   * path, and its query, e.g., location hints, and fragment are ignored.
   * A shared inbox is never recognized in a portable ID, and a portable ID
   * with a malformed DID, or with a `did:key` DID that is not encoded in
   * base58-btc, is not recognized either.
   *
   * [FEP-ef61]: https://w3id.org/fep/ef61
   * @default `false`
   */
  readonly portable?: boolean;
}

/**
 * A result of parsing an URI.
 */
export type ParseUriResult =
  /**
   * The case of an actor URI.
   */
  | {
      readonly type: "actor";
      readonly identifier: string;
      /**
       * The DID of the portable ID, e.g., `did:key:z6Mk...`, or `undefined`
       * for a URI on this server's origin.  See {@link ParseUriOptions.portable}.
       * @since 2.4.0
       */
      readonly authority?: string;
    }
  /**
   * The case of an object URI.
   */
  | {
      readonly type: "object";
      readonly class: ConstructorWithTypeId<Object>;
      readonly typeId: URL;
      readonly values: Record<string, string>;
      /**
       * The DID of the portable ID, e.g., `did:key:z6Mk...`, or `undefined`
       * for a URI on this server's origin.  See {@link ParseUriOptions.portable}.
       * @since 2.4.0
       */
      readonly authority?: string;
    }
  /**
   * The case of an shared inbox URI.
   */
  | {
      readonly type: "inbox";
      readonly identifier: undefined;
      readonly authority?: undefined;
    }
  /**
   * The case of an personal inbox URI.
   */
  | {
      readonly type: "inbox";
      readonly identifier: string;
      /**
       * The DID of the portable ID, e.g., `did:key:z6Mk...`, or `undefined`
       * for a URI on this server's origin.  See {@link ParseUriOptions.portable}.
       * @since 2.4.0
       */
      readonly authority?: string;
    }
  /**
   * The case of an outbox collection URI.
   */
  | {
      readonly type: "outbox";
      readonly identifier: string;
      /**
       * The DID of the portable ID, e.g., `did:key:z6Mk...`, or `undefined`
       * for a URI on this server's origin.  See {@link ParseUriOptions.portable}.
       * @since 2.4.0
       */
      readonly authority?: string;
    }
  /**
   * The case of a following collection URI.
   */
  | {
      readonly type: "following";
      readonly identifier: string;
      /**
       * The DID of the portable ID, e.g., `did:key:z6Mk...`, or `undefined`
       * for a URI on this server's origin.  See {@link ParseUriOptions.portable}.
       * @since 2.4.0
       */
      readonly authority?: string;
    }
  /**
   * The case of a followers collection URI.
   */
  | {
      readonly type: "followers";
      readonly identifier: string;
      /**
       * The DID of the portable ID, e.g., `did:key:z6Mk...`, or `undefined`
       * for a URI on this server's origin.  See {@link ParseUriOptions.portable}.
       * @since 2.4.0
       */
      readonly authority?: string;
    }
  /**
   * The case of a liked collection URI.
   * @since 0.11.0
   */
  | {
      readonly type: "liked";
      readonly identifier: string;
      /**
       * The DID of the portable ID, e.g., `did:key:z6Mk...`, or `undefined`
       * for a URI on this server's origin.  See {@link ParseUriOptions.portable}.
       * @since 2.4.0
       */
      readonly authority?: string;
    }
  /**
   * The case of a featured collection URI.
   * @since 0.11.0
   */
  | {
      readonly type: "featured";
      readonly identifier: string;
      /**
       * The DID of the portable ID, e.g., `did:key:z6Mk...`, or `undefined`
       * for a URI on this server's origin.  See {@link ParseUriOptions.portable}.
       * @since 2.4.0
       */
      readonly authority?: string;
    }
  /**
   * The case of a featured tags collection URI.
   * @since 0.11.0
   */
  | {
      readonly type: "featuredTags";
      readonly identifier: string;
      /**
       * The DID of the portable ID, e.g., `did:key:z6Mk...`, or `undefined`
       * for a URI on this server's origin.  See {@link ParseUriOptions.portable}.
       * @since 2.4.0
       */
      readonly authority?: string;
    }
  /**
   * The case of a custom collection URI.
   * @since 1.8.0
   */
  | {
      readonly type: "collection";
      readonly name: string | symbol;
      readonly class: ConstructorWithTypeId<Object>;
      readonly typeId: URL;
      readonly values: Record<string, string>;
      /**
       * The DID of the portable ID, e.g., `did:key:z6Mk...`, or `undefined`
       * for a URI on this server's origin.  See {@link ParseUriOptions.portable}.
       * @since 2.4.0
       */
      readonly authority?: string;
    }
  /**
   * The case of a custom ordered collection URI.
   * @since 1.8.0
   */
  | {
      readonly type: "orderedCollection";
      readonly name: string | symbol;
      readonly class: ConstructorWithTypeId<Object>;
      readonly typeId: URL;
      readonly values: Record<string, string>;
      /**
       * The DID of the portable ID, e.g., `did:key:z6Mk...`, or `undefined`
       * for a URI on this server's origin.  See {@link ParseUriOptions.portable}.
       * @since 2.4.0
       */
      readonly authority?: string;
    };

/**
 * Options for {@link Context.sendActivity} method.
 */
export interface SendActivityOptions {
  /**
   * Application-owned correlation for this invocation, never a deduplication
   * key. Preserved exactly, including an empty string. At most 1,024 UTF-8
   * bytes; invalid types and oversized values are rejected before preparation.
   * Omission means no application dispatch ID for this new invocation.
   * @since 2.5.0
   */
  readonly dispatchId?: string;

  /**
   * Whether to prefer the shared inbox for the recipients.
   */
  readonly preferSharedInbox?: boolean;

  /**
   * Whether to send the activity immediately, without enqueuing it.
   * If `true`, the activity will be sent immediately and the retrial
   * policy will not be applied.
   *
   * @since 0.3.0
   */
  readonly immediate?: boolean;

  /**
   * Determines how activities are queued when sent to multiple recipients.
   *
   * - "auto" (default): Automatically chooses optimal strategy based on
   *   recipient count.
   * - "skip": Always enqueues individual messages per recipient,
   *   bypassing the fanout queue. Use when payload needs to vary per recipient.
   * - "force": Always uses fanout queue regardless of recipient count.
   *   Useful for testing or special cases.
   *
   * This option is ignored when `immediate: true` is specified, as immediate
   * delivery bypasses all queuing mechanisms.
   *
   * @default `"auto"`
   * @since 1.5.0
   */
  readonly fanout?: "auto" | "skip" | "force";

  /**
   * Whether to apply Fedify's outgoing JSON-LD wire-format compatibility fixes
   * to activities that already carry Object Integrity Proofs.
   *
   * By default, Fedify preserves existing proofs byte-for-byte because it
   * cannot know whether they were created for the normalized outgoing wire
   * form.  Set this to `true` when sending an activity that was pre-signed
   * locally with `signObject()` or `createProof()`, so the emitted
   * compact JSON-LD matches the bytes covered by the proof.
   *
   * @since 2.2.0
   */
  readonly normalizeExistingProofs?: boolean;

  /**
   * The base URIs to exclude from the recipients' inboxes.  It is useful
   * for excluding the recipients having the same shared inbox with the sender.
   *
   * Note that the only `origin` parts of the `URL`s are compared.
   *
   * @since 0.9.0
   */
  readonly excludeBaseUris?: readonly URL[];

  /**
   * An optional key to ensure ordered delivery of activities.  Activities with
   * the same `orderingKey` are guaranteed to be delivered in the order they
   * were enqueued, per recipient server.
   *
   * Typical use case: pass the object ID (e.g., `Note` ID) to ensure that
   * `Create`, `Update`, and `Delete` activities for the same object are
   * delivered in order.
   *
   * When omitted, no ordering is guaranteed (maximum parallelism).
   *
   * A delivery that Fedify retries or holds itself is enqueued again, so it
   * takes a new position in the queue: a later activity with the same key can
   * be delivered before it.  This applies to every retry on message queues
   * without native retries, and, on every message queue, to retries after
   * a `Retry-After` header on a 429 or 503 response, deliveries held for an
   * open circuit, retries of a delivery to a portable actor that leave out
   * a gateway that failed permanently, and retries of sends limited by
   * {@link SendActivityAttemptOptions.maxAttempts}.
   *
   * @since 2.0.0
   */
  readonly orderingKey?: string;
}

/**
 * Options for {@link Context.sendActivity} method when sending to a collection.
 * @since 1.5.0
 */
export interface SendActivityOptionsForCollection extends SendActivityOptions {
  /**
   * Whether to synchronize the collection using `Collection-Synchronization`
   * header ([FEP-8fcf]).
   *
   * [FEP-8fcf]: https://w3id.org/fep/8fcf
   */
  syncCollection?: boolean;
}

/**
 * Options that limit how many queued delivery rounds Fedify spends on each
 * destination of a send.  Combine them with {@link SendActivityOptions} or
 * {@link SendActivityOptionsForCollection}:
 *
 * ``` typescript
 * const options = {
 *   maxAttempts: 3,
 *   orderingKey: noteId.href,
 * } satisfies SendActivityOptions & SendActivityAttemptOptions;
 * ```
 *
 * `maxAttempts` works only with queued delivery: `immediate` must be omitted
 * or `false`.
 * @since 2.5.0
 */
export type SendActivityAttemptOptions =
  | {
      readonly immediate?: boolean;
      readonly maxAttempts?: undefined;
    }
  | {
      readonly immediate?: false;
      /**
       * The maximum number of queued delivery rounds for each destination,
       * including the first one.  With `1`, Fedify does not schedule another
       * round after a retryable failure.
       *
       * A round counts once Fedify starts sending to the destination, or fails
       * while preparing the request.  Waiting for an open circuit before
       * sending does not count, nor does a failure to import the sender's keys,
       * which is left to the queue as for a send without a limit.  One round can try several gateways of an FEP-ef61
       * portable inbox, and can make several HTTP requests while negotiating
       * the signature format.
       *
       * This can only lower the limit of the federation's
       * `outboxRetryPolicy`, never raise it.  Unlike the `maxAttempts` option
       * of `createExponentialBackoffPolicy()`, which counts retries, this also
       * counts the first round.
       *
       * On message queues with native retries, Fedify retries limited
       * deliveries itself, using the retry policy instead of the queue's own
       * retry schedule.  Fedify does not stop a queue from delivering the same
       * job again after a crash or a handler timeout.
       *
       * Once a destination accepts the activity, Fedify does not retry it
       * because of a local failure afterwards, such as a failure to cache the
       * signature format; it logs the failure instead of passing it to
       * `onOutboxError`.
       *
       * Must be a positive safe integer.  Requires an outbox queue.
       */
      readonly maxAttempts: number;
    };

/**
 * Options for {@link InboxContext.forwardActivity} method.
 * @since 1.0.0
 */
export type ForwardActivityOptions = Omit<SendActivityOptions, "fanout"> & {
  /**
   * Whether to skip forwarding the activity if it is not signed, i.e., it has
   * neither Linked Data Signatures nor Object Integrity Proofs.
   *
   * If the activity is not signed, the recipient probably will not trust the
   * activity.  Therefore, it is recommended to skip forwarding the activity
   * if it is not signed.
   */
  skipIfUnsigned: boolean;
};

/**
 * Options for {@link Context.routeActivity} method.
 * @since 1.3.0
 */
export interface RouteActivityOptions {
  /**
   * Whether to skip enqueuing the activity and invoke the listener immediately.
   * If no inbox queue is available, this option is ignored and the activity
   * will be always invoked immediately.
   * @default false
   */
  immediate?: boolean;

  /**
   * The document loader for loading remote JSON-LD documents.
   */
  documentLoader?: DocumentLoader;

  /**
   * The context loader for loading remote JSON-LD contexts.
   */
  contextLoader?: DocumentLoader;

  /**
   * The OpenTelemetry tracer provider.  If omitted, the global tracer provider
   * is used.
   */
  tracerProvider?: TracerProvider;
}

/**
 * Options for {@link Context.getSignedKey} method.
 * @since 1.5.0
 */
export interface GetSignedKeyOptions {
  /**
   * The document loader for loading remote JSON-LD documents.
   */
  documentLoader?: DocumentLoader;

  /**
   * The context loader for loading remote JSON-LD contexts.
   */
  contextLoader?: DocumentLoader;

  /**
   * The OpenTelemetry tracer provider.  If omitted, the global tracer provider
   * is used.
   */
  tracerProvider?: TracerProvider;
}

/**
 * A pair of a public key and a private key in various formats.
 * @since 0.10.0
 */
export interface ActorKeyPair extends CryptoKeyPair {
  /**
   * The URI of the public key for {@link CryptographicKey}, which is used for
   * verifying HTTP Signatures and Linked Data Signatures.  Note that this is
   * the ID of the {@link cryptographicKey}, not of the {@link multikey};
   * the {@link Multikey} instance has a distinct ID of its own.
   */
  readonly keyId: URL;

  /**
   * A {@link CryptographicKey} instance of the public key.
   */
  readonly cryptographicKey: CryptographicKey;

  /**
   * A {@link Multikey} instance of the public key.
   */
  readonly multikey: Multikey;
}
