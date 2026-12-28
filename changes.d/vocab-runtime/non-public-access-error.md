---
links:
  '#1478': https://github.com/fedify-dev/fedify/issues/1478
  '#1480': https://github.com/fedify-dev/fedify/pull/1480
---
 -  Added `NonPublicAccessError`, a subtype of `UrlError` thrown when
    a public-address check rejects an IP address.  Its `address` and `source`
    properties identify the rejected address and whether it came from DNS
    resolution or a URL literal, while `reason` remains `"disallowed"` for
    existing callers.  [[#1478], [#1480] by MSedgeMC]
