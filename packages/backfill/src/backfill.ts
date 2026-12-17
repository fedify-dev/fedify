import {
  Activity,
  Collection,
  CollectionPage,
  Create,
  type Link,
  Object as APObject,
  OrderedCollection,
  OrderedCollectionPage,
} from "@fedify/vocab";
import {
  fromCompatibleEf61Id,
  haveSameIriOrigin,
  parseIri,
} from "@fedify/vocab-runtime";
import {
  copyPortableProvenance,
  isUnverifiedPortableClaim,
} from "@fedify/vocab-runtime/internal/portable-dereference";

import type {
  BackfillContext,
  BackfillItem,
  BackfillOptions,
  BackfillOrigin,
  BackfillStrategy,
} from "./types.ts";

const defaultStrategies = [
  "context-auto",
] as const satisfies readonly BackfillStrategy[];

const DEFAULT_MAX_DEPTH = 10;

/**
 * Thrown when backfill traversal exceeds the configured request budget.
 *
 * @since 2.3.0
 */
export class MaxRequestsExceeded extends Error {}

class IntervalConfigurationError extends Error {}

/** Errors that must escape unavailable-document handling. */
function isTraversalError(
  error: unknown,
): error is MaxRequestsExceeded | IntervalConfigurationError {
  return (
    error instanceof MaxRequestsExceeded ||
    error instanceof IntervalConfigurationError
  );
}

interface RequestBudget {
  readonly signal?: AbortSignal;
  requestCount: number;
  readonly documents: Map<string, Promise<APObject | null>>;
  conversationCollection?: Promise<BackfillCollection | null>;
  readonly discovery?: {
    readonly copies: WeakMap<APObject, APObject>;
    readonly sources: WeakMap<APObject, APObject>;
  };
}

type StrategyItem = {
  readonly object: APObject;
  readonly strategy: BackfillStrategy;
  readonly origin: BackfillOrigin;
  readonly depth: number;
};

type ReplyTreeTraversal = {
  readonly depth: number;
  readonly visitedObjectIds: Set<string>;
  readonly visitedObjects: WeakSet<APObject>;
  readonly visitedCollectionIds: Set<string>;
  readonly visitedCollections: WeakSet<BackfillCollection>;
};

/**
 * Backfills post-like objects related to a seed object.
 *
 * The seed object is not yielded by default, but its ID is treated as already
 * seen so it will not be yielded again if the collection contains it.
 *
 * Backfilled objects are unverified remote data.  Applications should verify
 * their authenticity before persisting or otherwise trusting them.
 *
 * @since 2.3.0
 */
export async function* backfill<TObject extends APObject = APObject>(
  context: BackfillContext,
  note: TObject,
  options: BackfillOptions<TObject> = {},
): AsyncGenerator<BackfillItem<TObject>, void, void> {
  if (options.maxItems != null && options.maxItems <= 0) return;
  const strategies = normalizeStrategies(options.strategies);
  if (strategies.length < 1) return;

  const budget: RequestBudget = {
    signal: options.signal,
    requestCount: 0,
    documents: new Map(),
    discovery:
      options.contextDiscovery === "ancestors"
        ? { copies: new WeakMap(), sources: new WeakMap() }
        : undefined,
  };
  // Own the traversal graph without dropping its loader or verifier defaults.
  // Reuse each copy so anonymous embedded cycles keep their object identity.
  const traversalNote = copyDiscoveryObject(note, budget);
  const seenIds = new Set<string>();
  if (note.id != null) seenIds.add(note.id.href);

  let yielded = 0;
  try {
    for (let i = 0; i < strategies.length; i++) {
      const strategy = strategies[i];
      let items: AsyncIterable<StrategyItem>;
      if (isContextStrategy(strategy)) {
        const contextStrategies: Exclude<BackfillStrategy, "reply-tree">[] = [
          strategy,
        ];
        while (true) {
          const nextStrategy = strategies[i + 1];
          if (nextStrategy == null || !isContextStrategy(nextStrategy)) break;
          contextStrategies.push(nextStrategy);
          i++;
        }
        items = getContextStrategyItems(
          context,
          traversalNote,
          contextStrategies,
          options,
          budget,
          seenIds,
        );
      } else {
        items = getStrategyItems(
          context,
          traversalNote,
          strategy,
          options,
          budget,
          seenIds,
        );
      }

      for await (const item of items) {
        const id = item.object.id ?? undefined;
        if (id != null) {
          if (seenIds.has(id.href)) continue;
          seenIds.add(id.href);
        }

        options.signal?.throwIfAborted();
        yield {
          object: item.object as TObject,
          id,
          strategy: item.strategy,
          origin: item.origin,
          depth: item.depth,
        };

        yielded++;
        if (options.maxItems != null && yielded >= options.maxItems) return;
      }
    }
  } catch (error) {
    if (error instanceof IntervalConfigurationError) throw error.cause;
    if (error instanceof MaxRequestsExceeded) return;
    throw error;
  }
}

/**
 * Backfills original activities from a conversation collection in traversal
 * order, without sorting or dereferencing activity targets.
 *
 * Uses the same collection selection and traversal controls as {@link backfill}.
 * Direct posts are skipped. Activities are deduplicated by activity ID,
 * independently of the seed post ID; anonymous activities are yielded per
 * occurrence. `maxItems` counts yielded activities.
 *
 * Items reuse {@link BackfillItem}: `object` is the activity, `id` is its ID,
 * `strategy` is `"context-activities"`, `origin` is `"collection"`, and
 * `depth` is 0, even when ancestors were searched to discover the collection.
 * Unlike the existing post strategy, this function preserves `Create` itself.
 * Collection discovery does not constitute verified inbox delivery; callers
 * must authorize activities before applying them.
 *
 * @since 2.5.0
 */
export async function* backfillActivities(
  context: BackfillContext,
  seed: APObject,
  options: BackfillActivityOptions = {},
): AsyncGenerator<BackfillItem<Activity>, void, void> {
  if (options.maxItems != null && options.maxItems <= 0) return;
  const budget: RequestBudget = {
    signal: options.signal,
    requestCount: 0,
    documents: new Map(),
    discovery:
      options.contextDiscovery === "ancestors"
        ? { copies: new WeakMap(), sources: new WeakMap() }
        : undefined,
  };
  const seenIds = new Set<string>();
  let yielded = 0;
  try {
    const collection = await discoverConversationCollection(
      context,
      copyDiscoveryObject(seed, budget),
      options,
      budget,
    );
    if (collection == null) return;
    for await (const object of getCollectionItems(
      context,
      collection,
      options,
      budget,
    )) {
      if (!(object instanceof Activity)) continue;
      const id = object.id ?? undefined;
      if (id != null) {
        if (seenIds.has(id.href)) continue;
        seenIds.add(id.href);
      }
      options.signal?.throwIfAborted();
      yield {
        object,
        id,
        strategy: "context-activities",
        origin: "collection",
        depth: 0,
      };
      yielded++;
      if (options.maxItems != null && yielded >= options.maxItems) return;
    }
  } catch (error) {
    if (error instanceof IntervalConfigurationError) throw error.cause;
    if (error instanceof MaxRequestsExceeded) return;
    throw error;
  }
}

function normalizeStrategies(
  strategies: readonly BackfillStrategy[] = defaultStrategies,
): readonly BackfillStrategy[] {
  const normalized: BackfillStrategy[] = [];
  for (const strategy of strategies) {
    if (strategy === "context-auto") {
      for (
        let i = normalized.length - 1;
        i >= 0 && isContextStrategy(normalized[i]);
        i--
      ) {
        normalized.splice(i, 1);
      }
      if (!normalized.includes(strategy)) normalized.push(strategy);
    } else if (isContextStrategy(strategy)) {
      if (
        !currentContextGroupHasAuto(normalized) &&
        !normalized.includes(strategy)
      ) {
        normalized.push(strategy);
      }
    } else if (!normalized.includes(strategy)) {
      normalized.push(strategy);
    }
  }
  return normalized;
}

function isContextStrategy(
  strategy: BackfillStrategy,
): strategy is Exclude<BackfillStrategy, "reply-tree"> {
  return (
    strategy === "context-objects" ||
    strategy === "context-activities" ||
    strategy === "context-auto"
  );
}

function currentContextGroupHasAuto(
  strategies: readonly BackfillStrategy[],
): boolean {
  for (let i = strategies.length - 1; i >= 0; i--) {
    const strategy = strategies[i];
    if (!isContextStrategy(strategy)) return false;
    if (strategy === "context-auto") return true;
  }
  return false;
}

async function* getContextStrategyItems(
  context: BackfillContext,
  note: APObject,
  strategies: readonly Exclude<BackfillStrategy, "reply-tree">[],
  options: BackfillOptions,
  budget: RequestBudget,
  seenIds: ReadonlySet<string>,
): AsyncIterable<{
  readonly object: APObject;
  readonly strategy: Exclude<BackfillStrategy, "reply-tree">;
  readonly origin: "collection";
  readonly depth: 0;
}> {
  const collection =
    options.contextSource === "history-first" ||
    options.contextDiscovery === "ancestors"
      ? await (budget.conversationCollection ??= discoverConversationCollection(
          context,
          note,
          options,
          budget,
        ))
      : await getConversationCollection(context, note, options, budget);
  if (collection == null) return;
  for await (const object of getCollectionItems(
    context,
    collection,
    options,
    budget,
    seenIds,
  )) {
    for (const strategy of strategies) {
      for await (const item of getContextBackfillItems(
        context,
        object,
        strategy,
        options,
        budget,
      )) {
        yield {
          object: item.object,
          strategy: item.strategy,
          origin: "collection",
          depth: 0,
        };
      }
    }
  }
}

async function discoverConversationCollection(
  context: BackfillContext,
  note: APObject,
  options: BackfillOptions,
  budget: RequestBudget,
): Promise<BackfillCollection | null> {
  const collection = await getConversationCollection(
    context,
    note,
    options,
    budget,
  );
  if (collection != null || options.contextDiscovery !== "ancestors") {
    return collection;
  }

  const visitedObjectIds = new Set<string>();
  if (note.id != null) visitedObjectIds.add(note.id.href);
  const visitedObjects = new WeakSet<APObject>([note]);
  let frontier = [note];
  // Finish each depth before exploring parents so a farther collection
  // cannot take precedence over a nearer reply target's collection.
  try {
    for (
      let depth = 1;
      depth <= (options.maxDepth ?? DEFAULT_MAX_DEPTH);
      depth++
    ) {
      const next: APObject[] = [];
      for (const object of frontier) {
        for await (const parsedTarget of getReplyTargets(
          context,
          object,
          options,
          budget,
          visitedObjectIds,
          { continueAfterBudgetExceeded: true },
        )) {
          budget.signal?.throwIfAborted();
          const target = getDiscoveryReplyTarget(parsedTarget, budget);
          if (!isContextPostObject(target)) continue;
          if (
            !visitReplyTreeObject(target, { visitedObjectIds, visitedObjects })
          ) {
            continue;
          }
          const collection = await getConversationCollection(
            context,
            target,
            options,
            budget,
          );
          if (collection != null) return collection;
          next.push(target);
        }
      }
      if (next.length === 0) return null;
      frontier = next;
    }
  } catch (error) {
    budget.signal?.throwIfAborted();
    if (!(error instanceof MaxRequestsExceeded)) throw error;
    // Later strategies may still use embedded objects without more requests.
  }
  return null;
}

async function getConversationCollection(
  context: BackfillContext,
  note: APObject,
  options: BackfillOptions,
  budget: RequestBudget,
): Promise<BackfillCollection | null> {
  if (options.contextSource === "history-first") {
    const history = await getContextHistoryCollection(
      context,
      note,
      options,
      budget,
    );
    if (history != null) return history;
  }
  const contextId = note.contextIds[0];
  if (contextId == null) return null;
  const collection = await loadObject(context, contextId, options, budget, {
    skipLoaderErrors: true,
  });
  return isCollection(collection) ? collection : null;
}

/**
 * Reads accepted embedded history without fetching, or loads the original
 * reference so backfill controls request budgets and gateway selection.
 */
async function getContextHistoryCollection(
  context: BackfillContext,
  note: APObject,
  options: BackfillOptions,
  budget: RequestBudget,
): Promise<BackfillCollection | null> {
  let history: BackfillCollection | null;
  try {
    history = await note.getContextHistory({
      dereference: false,
      crossOrigin: "ignore",
    });
  } catch {
    budget.signal?.throwIfAborted();
    return null;
  }
  if (history != null) {
    try {
      return history.deepClone();
    } catch (error) {
      budget.signal?.throwIfAborted();
      throw error;
    }
  }
  const historyId = note.contextHistoryId;
  if (historyId == null) return null;
  try {
    fromCompatibleEf61Id(historyId);
  } catch {
    // Malformed compatible identifiers are unavailable history.
    return null;
  }
  const collection = await loadObject(context, historyId, options, budget, {
    skipLoaderErrors: true,
  });
  return isCollection(collection) ? collection : null;
}

async function* getStrategyItems(
  context: BackfillContext,
  note: APObject,
  strategy: BackfillStrategy,
  options: BackfillOptions,
  budget: RequestBudget,
  seenIds: ReadonlySet<string>,
): AsyncIterable<{
  readonly object: APObject;
  readonly strategy: BackfillStrategy;
  readonly origin: BackfillOrigin;
  readonly depth: number;
}> {
  if (isContextStrategy(strategy)) {
    yield* getContextStrategyItems(
      context,
      note,
      [strategy],
      options,
      budget,
      seenIds,
    );
  } else if (strategy === "reply-tree") {
    yield* getReplyTreeItems(context, note, options, budget);
  }
}

async function* getReplyTreeItems(
  context: BackfillContext,
  note: APObject,
  options: BackfillOptions,
  budget: RequestBudget,
): AsyncIterable<{
  readonly object: APObject;
  readonly strategy: "reply-tree";
  readonly origin: "in-reply-to" | "replies";
  readonly depth: number;
}> {
  const visitedObjectIds = new Set<string>();
  const visitedObjects = new WeakSet<APObject>();
  const visitedCollectionIds = new Set<string>();
  const visitedCollections = new WeakSet<BackfillCollection>();
  if (note.id != null) visitedObjectIds.add(note.id.href);
  visitedObjects.add(note);
  const ancestors: Array<{
    readonly object: APObject;
    readonly depth: number;
  }> = [];
  for await (const item of getReplyAncestors(context, note, options, budget, {
    depth: 1,
    visitedObjectIds,
    visitedObjects,
    visitedCollectionIds,
    visitedCollections,
  })) {
    ancestors.push({ object: item.object, depth: item.depth });
    yield item;
  }
  for (const ancestor of ancestors.toReversed()) {
    yield* getReplyDescendants(context, ancestor.object, options, budget, {
      depth: ancestor.depth + 1,
      visitedObjectIds,
      visitedObjects,
      visitedCollectionIds,
      visitedCollections,
    });
  }
  yield* getReplyDescendants(context, note, options, budget, {
    depth: 1,
    visitedObjectIds,
    visitedObjects,
    visitedCollectionIds,
    visitedCollections,
  });
}

async function* getReplyAncestors(
  context: BackfillContext,
  object: APObject,
  options: BackfillOptions,
  budget: RequestBudget,
  traversal: ReplyTreeTraversal,
): AsyncIterable<{
  readonly object: APObject;
  readonly strategy: "reply-tree";
  readonly origin: "in-reply-to";
  readonly depth: number;
}> {
  if (traversal.depth > (options.maxDepth ?? DEFAULT_MAX_DEPTH)) return;
  for await (const parsedTarget of getReplyTargets(
    context,
    object,
    options,
    budget,
  )) {
    const target = getDiscoveryReplyTarget(parsedTarget, budget);
    if (!isContextPostObject(target)) continue;
    if (!visitReplyTreeObject(target, traversal)) continue;
    yield {
      object: target,
      strategy: "reply-tree",
      origin: "in-reply-to",
      depth: traversal.depth,
    };
    yield* getReplyAncestors(context, target, options, budget, {
      depth: traversal.depth + 1,
      visitedObjectIds: traversal.visitedObjectIds,
      visitedObjects: traversal.visitedObjects,
      visitedCollectionIds: traversal.visitedCollectionIds,
      visitedCollections: traversal.visitedCollections,
    });
  }
}

async function* getReplyDescendants(
  context: BackfillContext,
  object: APObject,
  options: BackfillOptions,
  budget: RequestBudget,
  traversal: ReplyTreeTraversal,
): AsyncIterable<{
  readonly object: APObject;
  readonly strategy: "reply-tree";
  readonly origin: "replies";
  readonly depth: number;
}> {
  if (traversal.depth > (options.maxDepth ?? DEFAULT_MAX_DEPTH)) return;
  const repliesId = object.repliesId;
  if (repliesId != null && traversal.visitedCollectionIds.has(repliesId.href)) {
    return;
  }
  const replies = await getRepliesCollection(context, object, options, budget);
  if (replies == null) return;
  const unvisited = visitReplyTreeCollection(replies, traversal);
  if (repliesId != null) traversal.visitedCollectionIds.add(repliesId.href);
  if (!unvisited) return;
  for await (const reply of getCollectionItems(
    context,
    replies,
    options,
    budget,
    traversal.visitedObjectIds,
  )) {
    if (!isContextPostObject(reply)) continue;
    if (!visitReplyTreeObject(reply, traversal)) continue;
    yield {
      object: reply,
      strategy: "reply-tree",
      origin: "replies",
      depth: traversal.depth,
    };
    yield* getReplyDescendants(context, reply, options, budget, {
      depth: traversal.depth + 1,
      visitedObjectIds: traversal.visitedObjectIds,
      visitedObjects: traversal.visitedObjects,
      visitedCollectionIds: traversal.visitedCollectionIds,
      visitedCollections: traversal.visitedCollections,
    });
  }
}

async function* getReplyTargets(
  context: BackfillContext,
  object: APObject,
  options: BackfillOptions,
  budget: RequestBudget,
  skipIds?: ReadonlySet<string>,
  {
    continueAfterBudgetExceeded = false,
  }: {
    continueAfterBudgetExceeded?: boolean;
  } = {},
): AsyncIterable<APObject | Link> {
  let traversalError:
    | MaxRequestsExceeded
    | IntervalConfigurationError
    | undefined;
  const loadedObjects = new Map<string, APObject>();
  const observesGeneratedCache =
    object.getReplyTargets === APObject.prototype.getReplyTargets;
  let replyTargetIdsBeforeLoad: readonly URL[] | undefined;
  try {
    for await (const target of object.getReplyTargets({
      // Skip vocabulary-level failures per target rather than closing the
      // iterator before its remaining reply targets can be explored.
      suppressError: true,
      documentLoader: async (url) => {
        loadedObjects.clear();
        replyTargetIdsBeforeLoad =
          budget.discovery == null || !observesGeneratedCache
            ? undefined
            : object.replyTargetIds;
        if (traversalError != null) throw traversalError;
        try {
          return await loadCollectionItemDocument(
            context,
            url,
            options,
            budget,
            skipIds,
            {
              onLoaded:
                budget.discovery == null
                  ? undefined
                  : (object, document) => {
                      loadedObjects.set(JSON.stringify(document), object);
                    },
              // Let suppressError skip unavailable references without caching
              // successful placeholders that would prevent later retries.
              skipUnavailable: budget.discovery == null,
            },
          );
        } catch (error) {
          if (
            continueAfterBudgetExceeded &&
            error instanceof MaxRequestsExceeded
          ) {
            // Skip this lookup without preventing embedded or cached targets.
            throw error;
          }
          // Retain traversal errors across vocabulary error suppression so
          // invalid configuration cannot continue with an embedded sibling.
          if (isTraversalError(error)) traversalError = error;
          throw error;
        }
      },
      crossOrigin: "ignore",
    })) {
      budget.signal?.throwIfAborted();
      if (traversalError != null) throw traversalError;
      // Record provenance only after the vocabulary accessor accepts a target.
      // Keep it across strategy passes, including targets cached by reply-tree.
      // Match documents rather than IDs to support anonymous targets.
      if (loadedObjects.size > 0 && target instanceof APObject) {
        // A successful fetch changes cached URL identities, unless the target
        // is an unverified portable claim. Otherwise, discard the stale source.
        // Custom accessors keep their existing behavior pending exact association:
        // https://github.com/fedify-dev/fedify/issues/1423
        const previousIds = replyTargetIdsBeforeLoad;
        const currentIds = observesGeneratedCache ? object.replyTargetIds : [];
        const fetched =
          !observesGeneratedCache ||
          isUnverifiedPortableClaim(target) ||
          (previousIds != null &&
            (currentIds.length !== previousIds.length ||
              currentIds.some((id, i) => id !== previousIds[i])));
        if (fetched) {
          const source = loadedObjects.get(
            JSON.stringify(await target.toJsonLd()),
          );
          if (source != null) budget.discovery?.sources.set(target, source);
        }
      }
      loadedObjects.clear();
      yield target;
    }
    budget.signal?.throwIfAborted();
    if (traversalError != null) throw traversalError;
  } catch (error) {
    if (isTraversalError(error)) throw error;
    budget.signal?.throwIfAborted();
  }
}

function copyDiscoveryObject(
  object: APObject,
  budget: RequestBudget,
): APObject {
  if (budget.discovery == null) return object;
  let copy = budget.discovery.copies.get(object);
  if (copy == null) {
    copy = object.deepClone();
    budget.discovery.copies.set(object, copy);
  }
  return copy;
}

function getDiscoveryReplyTarget(
  target: APObject | Link,
  budget: RequestBudget,
): APObject | Link {
  if (!(target instanceof APObject)) return target;
  const source = budget.discovery?.sources.get(target);
  if (source == null) return target;
  const copy = copyDiscoveryObject(source, budget);
  copyPortableProvenance(target, copy);
  return copy;
}

async function getRepliesCollection(
  context: BackfillContext,
  object: APObject,
  options: BackfillOptions,
  budget: RequestBudget,
): Promise<Collection | null> {
  try {
    return await object.getReplies({
      documentLoader: async (url) => {
        return await loadCollectionItemDocument(context, url, options, budget);
      },
      crossOrigin: "ignore",
    });
  } catch (error) {
    if (isTraversalError(error)) throw error;
    budget.signal?.throwIfAborted();
    return null;
  }
}

function visitReplyTreeObject(
  object: APObject,
  traversal: Pick<ReplyTreeTraversal, "visitedObjectIds" | "visitedObjects">,
): boolean {
  if (object.id != null) {
    if (traversal.visitedObjectIds.has(object.id.href)) return false;
    traversal.visitedObjectIds.add(object.id.href);
  } else {
    if (traversal.visitedObjects.has(object)) return false;
  }
  traversal.visitedObjects.add(object);
  return true;
}

function visitReplyTreeCollection(
  collection: BackfillCollection,
  traversal: ReplyTreeTraversal,
): boolean {
  if (collection.id != null) {
    return visitReplyTreeCollectionId(collection.id, traversal);
  } else {
    if (traversal.visitedCollections.has(collection)) return false;
  }
  traversal.visitedCollections.add(collection);
  return true;
}

function visitReplyTreeCollectionId(
  id: URL,
  traversal: ReplyTreeTraversal,
): boolean {
  if (traversal.visitedCollectionIds.has(id.href)) return false;
  traversal.visitedCollectionIds.add(id.href);
  return true;
}

async function* getContextBackfillItems(
  context: BackfillContext,
  object: APObject | Link,
  strategy: Exclude<BackfillStrategy, "reply-tree">,
  options: BackfillOptions,
  budget: RequestBudget,
): AsyncIterable<{
  readonly object: APObject;
  readonly strategy: Exclude<BackfillStrategy, "reply-tree">;
}> {
  if (strategy === "context-objects" && isContextPostObject(object)) {
    yield { object, strategy };
  } else if (strategy === "context-activities") {
    const activityObject = await getCreateActivityObject(
      context,
      object,
      options,
      budget,
    );
    if (activityObject != null && isContextPostObject(activityObject)) {
      yield { object: activityObject, strategy };
    }
  } else if (strategy === "context-auto") {
    if (object instanceof Activity) {
      const activityObject = await getCreateActivityObject(
        context,
        object,
        options,
        budget,
      );
      if (activityObject != null && isContextPostObject(activityObject)) {
        yield { object: activityObject, strategy };
      }
    } else if (isContextPostObject(object)) {
      yield { object, strategy };
    }
  }
}

async function* getCollectionItems(
  context: BackfillContext,
  collection: BackfillCollection,
  options: BackfillOptions,
  budget: RequestBudget,
  skipIds?: ReadonlySet<string>,
): AsyncIterable<APObject | Link> {
  const itemOptions = {
    documentLoader: async (url: string) => {
      return await loadCollectionItemDocument(
        context,
        url,
        options,
        budget,
        skipIds,
      );
    },
    crossOrigin: "ignore" as const,
  };
  const pageOptions = {
    documentLoader: async (url: string) => {
      const object = await loadObject(context, new URL(url), options, budget, {
        throwOnBudgetExceeded: true,
      });
      if (object == null) throw new Error(`Collection page not found: ${url}`);
      return {
        contextUrl: null,
        documentUrl: url,
        document: await object.toJsonLd(),
      };
    },
    crossOrigin: "ignore" as const,
  };
  const visitedIds = new Set<string>();
  const visitedPages = new WeakSet<BackfillCollection>();
  let current: BackfillCollection | null = collection;
  while (current != null) {
    budget.signal?.throwIfAborted();
    if (visitedPages.has(current)) return;
    if (current.id != null) {
      if (visitedIds.has(current.id.href)) return;
      visitedIds.add(current.id.href);
    }
    visitedPages.add(current);
    yield* current.getItems(itemOptions);

    const page: CollectionPage | OrderedCollectionPage | null =
      current instanceof CollectionPage ||
      current instanceof OrderedCollectionPage
        ? current
        : null;
    const pageId: URL | null = page == null ? current.firstId : page.nextId;
    if (pageId != null && visitedIds.has(pageId.href)) return;
    try {
      budget.signal?.throwIfAborted();
      current =
        page == null
          ? await current.getFirst(pageOptions)
          : await page.getNext(pageOptions);
    } catch (error) {
      if (isTraversalError(error)) throw error;
      budget.signal?.throwIfAborted();
      return;
    }
    // Remember the requested IRI too, in case the page has a different ID.
    if (pageId != null && pageId.href !== current?.id?.href) {
      visitedIds.add(pageId.href);
    }
  }
}

async function getCreateActivityObject(
  context: BackfillContext,
  object: APObject | Link,
  options: BackfillOptions,
  budget: RequestBudget,
): Promise<APObject | null> {
  if (!(object instanceof Create)) return null;
  try {
    return await object.getObject({
      documentLoader: async (url) => {
        return await loadCollectionItemDocument(
          context,
          url,
          options,
          budget,
          undefined,
          { skipUnavailable: false },
        );
      },
      crossOrigin: "ignore",
    });
  } catch (error) {
    if (isTraversalError(error)) throw error;
    budget.signal?.throwIfAborted();
    return null;
  }
}

async function loadCollectionItemDocument(
  context: BackfillContext,
  url: string,
  options: BackfillOptions,
  budget: RequestBudget,
  skipIds?: ReadonlySet<string>,
  {
    onLoaded,
    skipUnavailable = true,
  }: {
    onLoaded?: (object: APObject, document: unknown) => void;
    skipUnavailable?: boolean;
  } = {},
) {
  let object: APObject | null;
  try {
    const iri = parseIri(url);
    if (skipIds?.has(iri.href)) {
      if (!skipUnavailable)
        throw new Error(`Reply target already visited: ${url}`);
      return skippedCollectionItemDocument(url);
    }
    object = await loadObject(context, iri, options, budget, {
      throwOnBudgetExceeded: true,
    });
  } catch (error) {
    if (isTraversalError(error)) throw error;
    budget.signal?.throwIfAborted();
    if (!skipUnavailable) throw error;
    return skippedCollectionItemDocument(url);
  }
  if (object == null) {
    if (!skipUnavailable) throw new Error(`Reply target not found: ${url}`);
    return skippedCollectionItemDocument(url);
  }
  const document = await object.toJsonLd();
  onLoaded?.(object, document);
  return {
    contextUrl: null,
    documentUrl: url,
    document,
  };
}

function skippedCollectionItemDocument(url: string) {
  return {
    contextUrl: null,
    documentUrl: url,
    document: {
      "@context": "https://www.w3.org/ns/activitystreams",
      type: "Activity",
    },
  };
}

async function loadObject(
  context: BackfillContext,
  iri: URL,
  options: BackfillOptions,
  budget: RequestBudget,
  {
    throwOnBudgetExceeded = false,
    skipLoaderErrors = false,
  }: {
    throwOnBudgetExceeded?: boolean;
    skipLoaderErrors?: boolean;
  } = {},
): Promise<APObject | null> {
  budget.signal?.throwIfAborted();
  const cacheKey = iri.href;
  const cached = budget.documents.get(cacheKey);
  if (cached != null) return await cached;

  if (
    options.maxRequests != null &&
    budget.requestCount >= options.maxRequests
  ) {
    if (throwOnBudgetExceeded) throw new MaxRequestsExceeded();
    return null;
  }

  try {
    await waitForInterval(options, budget);
  } catch (error) {
    budget.signal?.throwIfAborted();
    throw new IntervalConfigurationError("Invalid backfill interval", {
      cause: error,
    });
  }
  budget.signal?.throwIfAborted();

  budget.requestCount++;
  let document: Promise<APObject | null> | undefined;
  try {
    document = Promise.resolve(
      context.documentLoader(iri, { signal: budget.signal }),
    ).then((object) => {
      if (object?.id == null) return object;
      try {
        // A compatible gateway identifier names the DID in its validated
        // path, not the gateway host.  The loader still verifies the proof;
        // this comparison only prevents crossing the requested origin.
        const requested = fromCompatibleEf61Id(iri) ?? iri;
        const returned = fromCompatibleEf61Id(object.id) ?? object.id;
        return haveSameIriOrigin(returned, requested) ? object : null;
      } catch (error) {
        if (error instanceof TypeError) return null;
        throw error;
      }
    });
    budget.documents.set(cacheKey, document);
    return await document;
  } catch (error) {
    if (budget.documents.get(cacheKey) === document) {
      budget.documents.delete(cacheKey);
    }
    if (skipLoaderErrors) {
      budget.signal?.throwIfAborted();
      return null;
    }
    throw error;
  }
}

async function waitForInterval(
  options: BackfillOptions,
  budget: RequestBudget,
): Promise<void> {
  if (options.interval == null) return;
  const duration =
    typeof options.interval === "function"
      ? options.interval(budget.requestCount)
      : options.interval;
  const milliseconds = durationToMilliseconds(duration);
  if (milliseconds <= 0) return;
  await new Promise<void>((resolve, reject) => {
    if (budget.signal?.aborted) {
      reject(budget.signal.reason);
      return;
    }
    const timeout = setTimeout(() => {
      budget.signal?.removeEventListener("abort", onAbort);
      resolve();
    }, milliseconds);
    const onAbort = () => {
      clearTimeout(timeout);
      reject(budget.signal?.reason);
    };
    budget.signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function durationToMilliseconds(
  duration: Temporal.DurationLike | string,
): number {
  if (typeof duration === "string") {
    if (typeof Temporal === "undefined") {
      throw new TypeError(
        "Temporal is not globally available; pass interval as a " +
          "Temporal.DurationLike object instead of a string, or provide a " +
          "Temporal polyfill.",
      );
    }
    return Temporal.Duration.from(duration).total({ unit: "milliseconds" });
  }

  return (
    (duration.milliseconds ?? 0) +
    (duration.seconds ?? 0) * 1000 +
    (duration.minutes ?? 0) * 60 * 1000 +
    (duration.hours ?? 0) * 60 * 60 * 1000 +
    (duration.days ?? 0) * 24 * 60 * 60 * 1000
  );
}

type BackfillCollection =
  | Collection
  | OrderedCollection
  | CollectionPage
  | OrderedCollectionPage;

function isCollection(object: APObject | null): object is BackfillCollection {
  return (
    object instanceof Collection ||
    object instanceof OrderedCollection ||
    object instanceof CollectionPage ||
    object instanceof OrderedCollectionPage
  );
}

function isContextPostObject(object: APObject | Link): object is APObject {
  return (
    object instanceof APObject &&
    !(object instanceof Activity) &&
    !isCollection(object)
  );
}
