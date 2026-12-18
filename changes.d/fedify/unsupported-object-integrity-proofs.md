---
links:
  '#1476': https://github.com/fedify-dev/fedify/issues/1476
  '#1486': https://github.com/fedify-dev/fedify/pull/1486
---
 -  Object Integrity Proof verification now skips proofs that declare an
    unsupported cryptosuite while still validating supported proofs and their
    authorship.  An unsupported-only proof set cannot authenticate an object.
    If inbox workers run separately, upgrade all workers before upgrading the
    servers that enqueue work.  Older workers may fail to parse activities
    containing embedded actors with unsupported inline assertion keys.
    [[#1476], [#1486] by Hong Minhee]
