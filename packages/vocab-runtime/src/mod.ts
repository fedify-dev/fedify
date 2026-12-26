/**
 * This package contains the runtime facilities for working with Activity
 * Vocabulary objects, which are auto-generated from the IDL.
 *
 * @module
 */
export { default as preloadedContexts } from "./contexts.ts";
export type { CryptoKeyLike, CryptoKeyPairLike } from "./crypto-key.ts";
export {
  type AuthenticatedDocumentLoaderFactory,
  type DocumentLoader,
  type DocumentLoaderFactory,
  type DocumentLoaderFactoryOptions,
  type DocumentLoaderOptions,
  getDocumentLoader,
  type GetDocumentLoaderOptions,
  getRemoteDocument,
  type RemoteDocument,
  resolveDocumentLoaderTimeout,
  withDocumentLoaderTimeout,
} from "./docloader.ts";
export {
  type DidKeyVerificationMethod,
  exportDidKey,
  exportMultibaseKey,
  exportSpki,
  importDidKey,
  importMultibaseKey,
  importPem,
  importPkcs1,
  importSpki,
  parseDidKeyVerificationMethod,
} from "./key.ts";
export {
  canParseDecimal,
  type Decimal,
  isDecimal,
  parseDecimal,
} from "./decimal.ts";
export {
  computeDigestMultibase,
  createHashlink,
  type ParsedDigestMultibase,
  type ParsedHashlink,
  parseDigestMultibase,
  parseHashlink,
  verifyDigestMultibase,
  verifyHashlink,
} from "./digest.ts";
export { LanguageString } from "./langstr.ts";
export { normalizeLanguageTag } from "./langtag.ts";
export {
  fetchPortableMedia,
  type FetchPortableMediaOptions,
  type PortableMedia,
} from "./portable-media.ts";
export type {
  PortableObjectReferrer,
  PortableObjectVerification,
  PortableObjectVerifier,
  PortableObjectVerifierOptions,
} from "./portable.ts";
export {
  decodeMultibase,
  encodeMultibase,
  encodingFromBaseData,
} from "./multibase/mod.ts";
export {
  createActivityPubRequest,
  type CreateRequestOptions,
  FetchError,
  getUserAgent,
  type GetUserAgentOptions,
  isTransientFetchError,
  logRequest,
} from "./request.ts";
export {
  type Json,
  type PropertyPreprocessor,
  type PropertyPreprocessorContext,
} from "./preprocessor.ts";
export type {
  RawListObject,
  RawNodeObject,
  RawPropertyValue,
  RawValueObject,
  VocabularyObject,
} from "./vocabulary-object.ts";
export {
  arePortableUrisEqual,
  canonicalizePortableUri,
  expandIPv6Address,
  formatIri,
  fromCompatibleEf61Id,
  getFe34Origin,
  getGatewayHints,
  haveSameFe34Origin,
  haveSameIriOrigin,
  isGatewayUrl,
  NonPublicAccessError,
  type NonPublicAccessErrorOptions,
  isValidPublicIPv4Address,
  isValidPublicIPv6Address,
  parseGatewayUrl,
  parseIri,
  parseJsonLdId,
  toCompatibleEf61Id,
  UrlError,
  validatePublicUrl,
  withGatewayHints,
  withoutGatewayHints,
} from "./url.ts";
