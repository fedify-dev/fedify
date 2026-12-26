---
links:
  '#1400': https://github.com/fedify-dev/fedify/issues/1400
  '#1495': https://github.com/fedify-dev/fedify/pull/1495
---
 -  Changed the `clone()` warning to recommend `deepClone()` when dereferencing
    nested portable objects through a copy.  Each copied object keeps its
    default verifier.  For a shallow copy, pass `verifyPortableObject`
    explicitly to keep verifying portable objects.
    [[#1400], [#1495] by Hong Minhee]
