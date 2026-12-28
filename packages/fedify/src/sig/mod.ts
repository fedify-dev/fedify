/**
 * HTTP Signatures implementation.
 *
 * @module
 */
export type { CryptoKeyLike, CryptoKeyPairLike } from "@fedify/vocab-runtime";
export {
  type AcceptSignatureMember,
  type AcceptSignatureParameters,
  formatAcceptSignature,
  fulfillAcceptSignature,
  type FulfillAcceptSignatureResult,
  parseAcceptSignature,
  validateAcceptSignature,
} from "./accept.ts";
export {
  type HttpMessageSignaturesSpec,
  type HttpMessageSignaturesSpecDeterminer,
  type Rfc9421SignRequestOptions,
  signRequest,
  type SignRequestOptions,
  verifyRequest,
  verifyRequestDetailed,
  type VerifyRequestDetailedResult,
  type VerifyRequestFailureReason,
  type VerifyRequestOptions,
} from "./http.ts";
export {
  exportJwk,
  fetchKey,
  fetchKeyDetailed,
  type FetchKeyDetailedResult,
  type FetchKeyErrorResult,
  type FetchKeyOptions,
  type FetchKeyResult,
  generateCryptoKeyPair,
  importJwk,
  type KeyCache,
} from "./key.ts";
export {
  attachSignature,
  createSignature,
  type CreateSignatureOptions,
  detachSignature,
  hasSignatureLike,
  signJsonLd,
  type SignJsonLdOptions,
  verifyJsonLd,
  type VerifyJsonLdOptions,
  verifySignature,
  type VerifySignatureOptions,
} from "./ld.ts";
export {
  doesActorOwnKey,
  type DoesActorOwnKeyOptions,
  getKeyOwner,
  type GetKeyOwnerOptions,
} from "./owner.ts";
export type {
  Ed25519Algorithm,
  HttpMessageSignatureAlgorithm,
  HttpMessageSignatureSigningAlgorithm,
  HttpSignatureAlgorithm,
  LinkedDataSignatureSuite,
  MultipleSigningPolicy,
  ObjectIntegrityCryptosuite,
  RsaPkcs1Algorithm,
  SignatureKeyAlgorithm,
  SignaturePolicy,
  SignaturePolicyViolation,
  SignatureSchemePolicy,
  SigningPolicy,
  SigningSetting,
  SigningSettings,
  VerificationPolicy,
} from "./policy.ts";
export {
  verifyPortableObject,
  type VerifyPortableObjectFailureReason,
  type VerifyPortableObjectOptions,
  type VerifyPortableObjectResult,
} from "./portable-collection.ts";
export {
  createProof,
  type CreateProofOptions,
  hasProofLike,
  signObject,
  type SignObjectOptions,
  verifyObject,
  type VerifyObjectOptions,
  verifyPortableObjectProof,
  type VerifyPortableObjectProofFailureReason,
  type VerifyPortableObjectProofOptions,
  type VerifyPortableObjectProofResult,
  verifyProof,
  type VerifyProofOptions,
} from "./proof.ts";
