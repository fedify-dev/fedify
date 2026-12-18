import { CryptographicKey, Multikey } from "@fedify/vocab";
import type { DocumentLoader } from "@fedify/vocab-runtime";
import { getLogger } from "@logtape/logtape";
import type { KeyCache } from "../sig/key.ts";
import { readAdvisory } from "../utils/advisory-read.ts";
import type { KvKey, KvStore } from "./kv.ts";

const NULL_KEY_CACHE_VALUE = { _fedify: "key-unavailable" };
const NULL_KEY_CACHE_TTL = Temporal.Duration.from({ minutes: 5 });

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

export interface KvKeyCacheOptions {
  documentLoader?: DocumentLoader;
  contextLoader?: DocumentLoader;
}

function isNullKeyCacheValue(
  value: unknown,
): value is typeof NULL_KEY_CACHE_VALUE {
  return typeof value === "object" && value != null &&
    "_fedify" in value &&
    value._fedify === NULL_KEY_CACHE_VALUE._fedify;
}

export class KvKeyCache implements KeyCache {
  readonly kv: KvStore;
  readonly prefix: KvKey;
  readonly options: KvKeyCacheOptions;
  readonly nullKeys: Set<string>;

  constructor(kv: KvStore, prefix: KvKey, options: KvKeyCacheOptions = {}) {
    this.kv = kv;
    this.prefix = prefix;
    this.nullKeys = new Set();
    this.options = options;
  }

  #entryKey(keyId: URL): KvKey {
    return [...this.prefix, KEY_CACHE_GENERATION, keyId.href];
  }

  #timeoutKey(keyId: URL): KvKey {
    return [...this.#entryKey(keyId), "timeout"];
  }

  async get(
    keyId: URL,
  ): Promise<CryptographicKey | Multikey | null | undefined> {
    if (this.nullKeys.has(keyId.href)) return null;
    const entryKey = this.#entryKey(keyId);
    let serialized = await this.kv.get(entryKey);
    if (serialized == null && this.kv.cas != null) {
      try {
        serialized = await readAdvisory(async (signal) => {
          const expiresAt = await this.kv.get(this.#timeoutKey(keyId));
          // A detached write can reach the store after this entry expires.
          if (
            typeof expiresAt !== "number" ||
            Temporal.Now.instant().epochMilliseconds >= expiresAt
          ) return undefined;
          signal.throwIfAborted();
          // A verified key may have arrived while reading the timeout slot.
          const shared = await this.kv.get(entryKey);
          return shared ??
            (Temporal.Now.instant().epochMilliseconds < expiresAt
              ? null
              : undefined);
        });
        if (serialized === null) return null;
      } catch (error) {
        getLogger(["fedify", "sig", "key"]).warn(
          "Failed to read the key lookup timeout for {keyId}: {error}",
          { keyId: keyId.href, error },
        );
      }
    }
    if (serialized == null) return undefined;
    if (isNullKeyCacheValue(serialized)) {
      this.nullKeys.add(keyId.href);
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

  async setUnavailableIfAbsent(keyId: URL): Promise<void> {
    if (this.kv.cas == null) return;
    const expiresAt = Temporal.Now.instant().add(NULL_KEY_CACHE_TTL)
      .epochMilliseconds;
    if (await this.kv.get(this.#entryKey(keyId)) != null) return;
    // Older readers use the shared key slot. A concurrent write to that slot
    // takes precedence over the timeout marker on every subsequent lookup.
    const inserted = await this.kv.cas(
      this.#timeoutKey(keyId),
      undefined,
      expiresAt,
      { ttl: NULL_KEY_CACHE_TTL },
    );
    // An older negative entry may still be memoized after it expires in KV.
    if (inserted) this.nullKeys.delete(keyId.href);
  }

  async set(
    keyId: URL,
    key: CryptographicKey | Multikey | null,
  ): Promise<void> {
    if (key == null) {
      this.nullKeys.add(keyId.href);
      await this.kv.set(
        this.#entryKey(keyId),
        NULL_KEY_CACHE_VALUE,
        { ttl: NULL_KEY_CACHE_TTL },
      );
      return;
    }
    this.nullKeys.delete(keyId.href);
    const serialized = await key.toJsonLd(this.options);
    await this.kv.set(this.#entryKey(keyId), serialized);
  }
}
