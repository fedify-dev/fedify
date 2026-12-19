---
links:
  '#1425': https://github.com/fedify-dev/fedify/issues/1425
  '#1441': https://github.com/fedify-dev/fedify/issues/1441
  '#1476': https://github.com/fedify-dev/fedify/issues/1476
  '#1486': https://github.com/fedify-dev/fedify/pull/1486
  '#1489': https://github.com/fedify-dev/fedify/pull/1489
  '#1491': https://github.com/fedify-dev/fedify/pull/1491
---
 -  Reject RFC 9421 HTTP signatures with insufficient request
    coverage.  Fedify also declines `Accept-Signature` challenges that
    request insufficient coverage.  \[[GHSA-hf54-gfqq-c65c]]
 -  Built-in federation document, context, and authenticated document
    loaders now use a 10-second deadline per call.  Use
    `documentLoaderTimeout` to adjust the duration or set it to `null` to
    disable the deadline.  The default key cache can record a timeout for an
    uncached key without overwriting a concurrent lookup's verified result.
    [[#1441], [#1489] by Hong Minhee\]
 -  Fixed the CommonJS declarations for `@fedify/fedify/runtime` so TypeScript
    can check the legacy runtime import with `skipLibCheck` disabled.
    [[#1425], [#1491] by Hong Minhee\]
 -  Object Integrity Proof verification now skips proofs that declare an
    unsupported cryptosuite while still validating supported proofs and their
    authorship.  An unsupported-only proof set cannot authenticate an object.
    If inbox workers run separately, upgrade all workers before upgrading the
    servers that enqueue work.  Older workers may fail to parse activities
    containing embedded actors with unsupported inline assertion keys.
    [[#1476], [#1486] by Hong Minhee\]

[GHSA-hf54-gfqq-c65c]: https://github.com/fedify-dev/fedify/security/advisories/GHSA-hf54-gfqq-c65c
