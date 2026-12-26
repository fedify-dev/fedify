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
export {
  describeDisallowedUrl,
  type DisallowedUrlLog,
} from "./disallowed-url-log.ts";
export { lookupAllAddressesBounded } from "./url.ts";
export { detectRuntime } from "./pinners/mod.ts";
export { UnsupportedMulticodecError } from "./key.ts";

const omittedAssertionMethod = Symbol.for(
  "@fedify/vocab-runtime/omittedAssertionMethod",
);

export function markOmittedAssertionMethod(actor: object): void {
  Object.defineProperty(actor, omittedAssertionMethod, { value: true });
}

export function hasOmittedAssertionMethod(actor: object): boolean {
  return Object.hasOwn(actor, omittedAssertionMethod);
}
export {
  DEFAULT_DOCUMENT_LOADER_TIMEOUT,
  MAX_DOCUMENT_LOADER_TIMEOUT,
  raceWithDocumentLoaderAbort,
  resolveDocumentLoaderTimeout,
  withDocumentLoaderTimeout,
} from "./docloader-timeout.ts";
