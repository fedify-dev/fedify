import { CryptographicKey, Multikey } from "@fedify/vocab";
import {
  type DocumentLoader,
  FetchError,
  UrlError,
} from "@fedify/vocab-runtime";
import { getLogger } from "@logtape/logtape";
import type { FetchKeyErrorResult, KeyCache } from "../sig/key.ts";
import { readAdvisory } from "../utils/advisory-read.ts";
import type { KvKey, KvStore } from "./kv.ts";

// Cached keys carry the owner that was verified when they were fetched, so
// entries written by a version that did not verify ownership cannot be
// trusted—an attacker who probed a vulnerable instance left a forged key
// behind under their own key id.  Entries live under this segment so that
// upgrading retires the whole previous generation, whatever prefix the
// application configured.  See GHSA-q9f8-5hc7-898f.
//
// Generation 3: generation 2 verified ownership against whatever actor
// document the owner's id led to, without checking that it was the owner's
// own, so a redirect to another actor could leave a forged owner behind.
// See GHSA-8863-8468-7hq7.
const KEY_CACHE_GENERATION = "3";
const TIMEOUT_KEY_CACHE_TTL = Temporal.Duration.from({ minutes: 5 });

export interface KvKeyCacheOptions {
  documentLoader?: DocumentLoader;
  contextLoader?: DocumentLoader;
  unavailableKeyTtl?: Temporal.Duration;
}

export class KvKeyCache implements KeyCache {
  readonly kv: KvStore;
  readonly prefix: KvKey;
  readonly options: KvKeyCacheOptions;
  readonly unavailableKeyTtl: Temporal.Duration;
  readonly nullKeys: Map<string, Temporal.Instant>;

  constructor(kv: KvStore, prefix: KvKey, options: KvKeyCacheOptions = {}) {
    this.kv = kv;
    this.prefix = prefix;
    this.options = options;
    this.unavailableKeyTtl = options.unavailableKeyTtl ??
      Temporal.Duration.from({ minutes: 10 });
    this.nullKeys = new Map();
  }

  #getFetchErrorKey(keyId: URL): KvKey {
    return [...this.prefix, "__fetchError", keyId.href];
  }

  #entryKey(keyId: URL): KvKey {
    return [...this.prefix, KEY_CACHE_GENERATION, keyId.href];
  }

  #timeoutKey(keyId: URL): KvKey {
    return [...this.#entryKey(keyId), "timeout"];
  }

  async #readLiveTimeout(keyId: URL) {
    const marker = await this.kv.get(this.#timeoutKey(keyId));
    const now = Temporal.Now.instant().epochMilliseconds;
    // The 2.0 branch stores only the deadline in this slot.
    if (typeof marker === "number") {
      return marker > now
        ? { expiresAt: marker, fetchError: undefined }
        : undefined;
    }
    if (
      marker == null || typeof marker !== "object" ||
      !("expiresAt" in marker) || typeof marker.expiresAt !== "number" ||
      marker.expiresAt <= now
    ) return undefined;
    return {
      expiresAt: marker.expiresAt,
      fetchError: "fetchError" in marker ? marker.fetchError : undefined,
    };
  }

  async get(
    keyId: URL,
  ): Promise<CryptographicKey | Multikey | null | undefined> {
    const negativeExpiration = this.nullKeys.get(keyId.href);
    if (negativeExpiration != null) {
      if (Temporal.Now.instant().until(negativeExpiration).sign >= 0) {
        return null;
      }
      this.nullKeys.delete(keyId.href);
    }
    const entryKey = this.#entryKey(keyId);
    let serialized = await this.kv.get(entryKey);
    if (serialized === undefined && this.kv.cas != null) {
      try {
        serialized = await readAdvisory(async (signal) => {
          const timeout = await this.#readLiveTimeout(keyId);
          // A detached write can reach the store after this entry expires.
          if (timeout == null) return undefined;
          signal.throwIfAborted();
          // A verified key may have arrived while reading the timeout slot.
          const shared = await this.kv.get(entryKey);
          return shared !== undefined
            ? shared
            : (Temporal.Now.instant().epochMilliseconds < timeout.expiresAt
              ? null
              : undefined);
        });
        if (serialized === null) return null;
      } catch {
        getLogger(["fedify", "sig", "key"]).warn(
          "Failed to read a cached key lookup timeout",
        );
      }
    }
    if (serialized === undefined) return undefined;
    if (serialized === null) {
      this.nullKeys.set(
        keyId.href,
        Temporal.Now.instant().add(this.unavailableKeyTtl),
      );
      return null;
    }
    try {
      return await CryptographicKey.fromJsonLd(serialized, this.options);
    } catch {
      try {
        return await Multikey.fromJsonLd(serialized, this.options);
      } catch {
        await this.kv.delete(entryKey);
        return undefined;
      }
    }
  }

  async setUnavailableIfAbsent(keyId: URL, error?: Error): Promise<void> {
    if (this.kv.cas == null) return;
    const expiresAt = Temporal.Now.instant().add(TIMEOUT_KEY_CACHE_TTL)
      .epochMilliseconds;
    if (await this.kv.get(this.#entryKey(keyId)) != null) return;
    // Older readers use the shared key slot. A concurrent write to that slot
    // takes precedence over the timeout marker on every subsequent lookup.
    const inserted = await this.kv.cas(
      this.#timeoutKey(keyId),
      undefined,
      error == null
        ? { expiresAt }
        : { expiresAt, fetchError: serializeFetchException(error) },
      { ttl: TIMEOUT_KEY_CACHE_TTL },
    );
    // An older negative entry may still be memoized after it expires in KV.
    if (inserted) this.nullKeys.delete(keyId.href);
  }

  async set(
    keyId: URL,
    key: CryptographicKey | Multikey | null,
  ): Promise<void> {
    if (key == null) {
      this.nullKeys.set(
        keyId.href,
        Temporal.Now.instant().add(this.unavailableKeyTtl),
      );
      await this.kv.set(this.#entryKey(keyId), null, {
        ttl: this.unavailableKeyTtl,
      });
      return;
    }
    this.nullKeys.delete(keyId.href);
    const serialized = await key.toJsonLd(this.options);
    await this.kv.set(this.#entryKey(keyId), serialized);
  }

  async getFetchError(keyId: URL): Promise<FetchKeyErrorResult | undefined> {
    let cached = await this.kv.get(this.#getFetchErrorKey(keyId));
    if (cached == null && this.kv.cas != null) {
      try {
        cached = await readAdvisory(async () =>
          (await this.#readLiveTimeout(keyId))?.fetchError
        );
      } catch {
        // Optional timeout details do not affect the lookup result.
      }
    }
    if (cached == null || typeof cached !== "object") return undefined;
    if (
      "status" in cached && typeof cached.status === "number" &&
      "statusText" in cached && typeof cached.statusText === "string" &&
      "headers" in cached && Array.isArray(cached.headers) &&
      "body" in cached && typeof cached.body === "string"
    ) {
      return {
        status: cached.status,
        response: new Response(cached.body, {
          status: cached.status,
          statusText: cached.statusText,
          headers: cached.headers,
        }),
      };
    } else if (
      "errorName" in cached && typeof cached.errorName === "string" &&
      "errorMessage" in cached && typeof cached.errorMessage === "string"
    ) {
      let error: Error;
      if (
        "errorType" in cached && cached.errorType === "FetchError" &&
        "errorUrl" in cached && typeof cached.errorUrl === "string" &&
        URL.canParse(cached.errorUrl)
      ) {
        error = new FetchError(cached.errorUrl);
        // FetchError prefixes its constructor message with the URL.  The
        // stored message already includes it, so restore it verbatim.
        error.message = cached.errorMessage;
      } else if (
        "errorType" in cached && cached.errorType === "UrlError" &&
        "errorReason" in cached &&
        (cached.errorReason === "dns" || cached.errorReason === "disallowed")
      ) {
        error = new UrlError(cached.errorMessage, {
          reason: cached.errorReason,
        });
      } else {
        // Older entries and unknown error classes keep their generic shape.
        error = new Error(cached.errorMessage);
      }
      error.name = cached.errorName;
      if (
        "errorCause" in cached && cached.errorCause != null &&
        typeof cached.errorCause === "object" &&
        "name" in cached.errorCause &&
        typeof cached.errorCause.name === "string" &&
        "message" in cached.errorCause &&
        typeof cached.errorCause.message === "string"
      ) {
        if (
          "isDomException" in cached.errorCause &&
          cached.errorCause.isDomException === true
        ) {
          error.cause = new DOMException(
            cached.errorCause.message,
            cached.errorCause.name,
          );
        } else {
          error.cause = Object.assign(new Error(cached.errorCause.message), {
            name: cached.errorCause.name,
          });
        }
      }
      return { error };
    }
    return undefined;
  }

  async setFetchError(
    keyId: URL,
    error: FetchKeyErrorResult | null,
  ): Promise<void> {
    if (error == null) {
      await this.kv.delete(this.#getFetchErrorKey(keyId));
      return;
    }
    if ("status" in error) {
      await this.kv.set(
        this.#getFetchErrorKey(keyId),
        {
          status: error.status,
          statusText: error.response.statusText,
          headers: Array.from(error.response.headers.entries()),
          body: await error.response.clone().text(),
        },
        { ttl: this.unavailableKeyTtl },
      );
      return;
    }
    await this.kv.set(
      this.#getFetchErrorKey(keyId),
      serializeFetchException(error.error),
      { ttl: this.unavailableKeyTtl },
    );
  }
}

function serializeFetchException(error: Error) {
  const cause = error.cause;
  return {
    errorName: error.name,
    errorMessage: error.message,
    ...(error instanceof FetchError
      ? { errorType: "FetchError", errorUrl: error.url.href }
      : error instanceof UrlError
      ? { errorType: "UrlError", errorReason: error.reason }
      : {}),
    ...(cause instanceof Error || cause instanceof DOMException
      ? {
        errorCause: {
          name: cause.name,
          message: cause.message,
          isDomException: cause instanceof DOMException,
        },
      }
      : {}),
  };
}
