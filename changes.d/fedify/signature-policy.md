---
links:
  '#1462': https://github.com/fedify-dev/fedify/issues/1462
  '#1493': https://github.com/fedify-dev/fedify/pull/1493
---
 -  Added the `signaturePolicy` option to `createFederation()`, which
    configures signing and verification separately for each of draft cavage
    HTTP Signatures, RFC 9421 HTTP Message Signatures, Linked Data Signatures,
    and Object Integrity Proofs.  Applications can now stop sending a scheme,
    e.g., Linked Data Signatures, while still accepting it, choose which keys
    sign with each scheme in order of preference, and accept only certain key
    algorithms, RSA key sizes, or cryptosuites from peers.  Omitting the
    option, or setting it to `null`, keeps the previous behavior.
    [[#1462], [#1493] by ChanHaeng Lee]

    The `prefer` list of `httpMessageSignatures` takes Ed25519 keys as well
    as RSA keys, so an application can sign RFC 9421 HTTP Message Signatures
    with its actors' Ed25519 keys, while draft cavage HTTP Signatures keep
    signing with an RSA key, which double-knocking falls back to.  Without
    such a preference, Fedify still signs both with the first RSA key.
    A key that the policy can choose for HTTP or Linked Data Signatures has to
    be published in the actor's `publicKeys` under its key ID, not only as
    a Multikey, for peers to verify the signatures.  Keys whose IDs are DID
    URLs, e.g., a portable actor's `did:key` key, never sign HTTP requests.

    The policy applies to queued deliveries, forwarded activities,
    authenticated document loaders, `Context.routeActivity()`, and portable
    inboxes as well.  Double-knocking no longer retries with, nor remembers,
    an HTTP signature scheme that the policy turns off.  If no key matches an
    explicit preference, Fedify sends the message without that signature and
    logs a warning once per activity rather than once per recipient.  An
    explicit signing preference makes a single signature or proof per
    message, e.g., with the first preferred key of a portable actor's DID
    even if the DID has several keys, so an application that intentionally
    sends several Object Integrity Proofs per activity should leave their
    signing setting out for now.  `createFederation()` throws a `TypeError` for
    an invalid policy.  A custom `authenticatedDocumentLoaderFactory` gets the
    policy in the `signaturePolicy` property of its options, and the keys that
    the policy chooses for each HTTP signature scheme in their `signingKeys`
    property, both of which `getAuthenticatedDocumentLoader()` now takes, so a
    factory that passes its options on to it signs requests with the same keys
    as the built-in loader.  The options are typed as the new
    `AuthenticatedDocumentLoaderFactoryOptions` interface.
    `getAuthenticatedDocumentLoader()` logs the same warning whenever it makes
    a loader that a preference leaves without a scheme, unless it gets
    the very policy and `signingKeys` that Fedify has given the factory.

    When receiving, proofs of a proof set whose cryptosuite the policy does
    not allow are skipped, so the other proofs can still authenticate the
    object, while a proof that names no cryptosuite, no verification method,
    or a purpose other than `assertionMethod` still makes the object fail.
    The `attempts` of an `onRequestFinished()` report retain a signature or
    proof of a scheme whose `verify` is `false` as a rejected attempt whose
    reason is `"policy-rejected"` with the `"scheme-disabled"` violation,
    without verifying it.  Keys of portable actors are cached separately for
    each verification setting of Object Integrity Proofs, so changing the
    setting takes effect without waiting for cached keys to expire.

 -  Added the `"policy-rejected"` member to `VerifyRequestFailureReason`, which
    `onUnverifiedActivity()` receives when the `signaturePolicy` option
    rejects the HTTP signature of an incoming activity.  The same value is
    recorded as the `http_signatures.failure_reason` attribute of HTTP
    signature verification and as the `activitypub.verification.failure_reason`
    attribute of the `activitypub.signature.verification_failure` counter, and
    the new `http_signatures.policy_violation` attribute tells why.  The inbox
    span keeps reporting `verificationFailed` in its
    `activitypub.verification.failure_reason` attribute for such a request.
    Code that handles every reason type exhaustively has to handle the new
    one.  [[#1462], [#1493] by ChanHaeng Lee]

 -  Added the `signaturePolicy` option to `verifyRequest()`,
    `verifyRequestDetailed()`, `verifySignature()`, `verifyJsonLd()`,
    `verifyProof()`, `verifyObject()`, `verifyPortableObjectProof()`, and
    related verification functions.  Each function applies only the policy of
    its own signature scheme.  [[#1462], [#1493] by ChanHaeng Lee]
