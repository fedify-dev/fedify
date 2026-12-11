---
links:
  '#1454': https://github.com/fedify-dev/fedify/issues/1454
  '#1481': https://github.com/fedify-dev/fedify/pull/1481
---

 -  Fixed `createNodePinner()` invoking the undici agent's `lookup` callback
    synchronously, which could crash the process with an unhandled socket
    error when a pinned address failed to connect.  The callback is now
    deferred, matching `dns.lookup()`.  [[#1454], [#1481] by MSedgeMC]
