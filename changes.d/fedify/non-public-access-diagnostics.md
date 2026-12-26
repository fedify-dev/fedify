---
links:
  '#1478': https://github.com/fedify-dev/fedify/issues/1478
  '#1497': https://github.com/fedify-dev/fedify/pull/1497
---
 -  Changed the log message for a URL that the authenticated document loader or
    an outgoing delivery rejects because its host is, or resolves to, a
    non-public IP address.  It now includes the address and its source, e.g.,
    `(address: 192.168.1.20, source: dns)`, and the log record also has
    `hostname`, `address`, `source`, and `reason` properties.  Log filters that
    compare the whole message template need to be updated.
    [[#1478], [#1497] by Hong Minhee]

 -  Changed the built-in key cache to preserve `NonPublicAccessError`, so that
    `InboxListenerSetters.onUnverifiedActivity()` receives its `hostname`,
    `address`, and `source` for repeated deliveries as well, not only when the
    key is actually fetched.  [[#1478], [#1497] by Hong Minhee]

     -  The `http_signatures.key_fetch_error` telemetry attribute is now
        `NonPublicAccessError` instead of `UrlError` for these failures.
        Queries and alerts that match the old value need to be updated.
     -  Entries written by older versions can still be read, and older versions
        sharing the same key–value store read the new entries the same way as
        they did before.
