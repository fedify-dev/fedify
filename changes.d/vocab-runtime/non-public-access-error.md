---
links:
  '#1478': https://github.com/fedify-dev/fedify/issues/1478
  '#1497': https://github.com/fedify-dev/fedify/pull/1497
---
 -  Added `NonPublicAccessError`, a subclass of `UrlError` that is thrown when
    a URL is rejected because its host is, or resolves to, a non-public IP
    address.  Its `hostname`, `address`, and `source` properties identify the
    rejected host and address, and indicate whether the address came from DNS
    or from an IP literal in the URL.  These details help diagnose problems
    such as split DNS returning a private address for a public server.
    [[#1478], [#1497] by Hong Minhee]

     -  Added the `NonPublicAccessErrorOptions` interface.
     -  Existing `instanceof UrlError` checks, the `"disallowed"` `reason`, and
        the error messages keep working, but the `name` of these errors is now
        `"NonPublicAccessError"` instead of `"UrlError"`.  Code that compares
        `error.name` should use `instanceof` instead.
     -  Check `instanceof NonPublicAccessError` before reading the new
        properties.  The `"disallowed"` `reason` alone does not imply them, as
        it also covers other rejections such as `localhost` or an unsupported
        protocol.
     -  `isTransientFetchError()` treats `NonPublicAccessError` as permanent,
        including one that comes from another copy of the package.
     -  The error that the default document loader logs when it rejects such
        a URL now includes the address and its source in the message, and has
        `hostname`, `address`, `source`, and `reason` properties.
