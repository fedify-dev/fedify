---
links:
  '#1476': https://github.com/fedify-dev/fedify/issues/1476
  '#1486': https://github.com/fedify-dev/fedify/pull/1486
---
 -  Actors can publish unsupported inline `Multikey` entries alongside
    supported assertion methods.  The unsupported entries are omitted from
    key lookup.  An unsupported key embedded directly in a proof's
    `verificationMethod` still fails to decode.  Existing negative key cache
    entries may delay recovery briefly after upgrading.
    [[#1476], [#1486] by Hong Minhee\]
