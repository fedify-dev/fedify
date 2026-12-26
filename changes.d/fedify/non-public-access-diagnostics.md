---
links:
  '#1478': https://github.com/fedify-dev/fedify/issues/1478
  '#1497': https://github.com/fedify-dev/fedify/pull/1497
---
 -  When the authenticated document loader or an outgoing delivery rejects a URL
    because its host is, or resolves to, a non-public IP address, the log
    message now includes the address and its source, e.g.,
    `(address: 192.168.1.20, source: dns)`.  The log record also has
    `hostname`, `address`, `source`, and `reason` properties.  Log filters that
    compare the whole message template need to be updated.
    [[#1478], [#1497] by Hong Minhee]
