/**
 * Internal APIs shared among Fedify packages.  They are not part of the public
 * API and have no semver guarantees; do not use them outside Fedify.
 *
 * @module
 */
export {
  openDirectFetch,
  openPublicFetch,
  type PublicFetchOptions,
  type PublicFetchSession,
  withPublicFetch,
} from "./public-fetch.ts";
export { asCryptoKey } from "./crypto-key.ts";
export { lookupAllAddressesBounded } from "./url.ts";
export { detectRuntime } from "./pinners/mod.ts";
export { UnsupportedMulticodecError } from "./key.ts";

const omittedAssertionMethod = Symbol.for(
  "@fedify/vocab-runtime/omittedAssertionMethod",
);

type ActorWithOmissions = { [omittedAssertionMethod]?: number[] };

export function markOmittedAssertionMethod(actor: object, index: number): void {
  const omissions = (actor as ActorWithOmissions)[omittedAssertionMethod];
  if (omissions == null) {
    Object.defineProperty(actor, omittedAssertionMethod, { value: [index] });
  } else {
    omissions.push(index);
  }
}

export function hasOmittedAssertionMethod(actor: object): boolean {
  return Object.hasOwn(actor, omittedAssertionMethod);
}

export function getAssertionMethodJsonLdIndex(
  actor: object,
  index: number,
): number {
  // Omission indices are recorded in decoded-list order. Reinsert them when
  // locating entries in the flattened JSON-LD list with null entries removed.
  const omissions = (actor as ActorWithOmissions)[omittedAssertionMethod];
  if (omissions == null) return index;
  let originalIndex = index;
  for (const omittedAt of omissions) {
    if (omittedAt > index) break;
    originalIndex++;
  }
  return originalIndex;
}
