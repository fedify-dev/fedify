---
links:
  '#1483': https://github.com/fedify-dev/fedify/issues/1483
  '#1484': https://github.com/fedify-dev/fedify/pull/1484
---
 -  Fixed `verifyObject()` and `verifyProof()` throwing an error on a document
    that holds a string with a lone surrogate or a number beyond the double
    range.  JSON allows both, but the JSON Canonicalization Scheme that
    `eddsa-jcs-2022` proofs sign does not, so no proof can sign such
    a document.  Its proofs now fail verification instead, and an inbox
    request carrying such an activity is no longer answered with whatever
    the web framework does for an uncaught exception.
    [[#1483], [#1484] by ChanHaeng Lee]
