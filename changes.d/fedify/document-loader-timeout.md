---
links:
  '#1441': https://github.com/fedify-dev/fedify/issues/1441
  '#1489': https://github.com/fedify-dev/fedify/pull/1489
---
 -  Built-in federation document, context, and authenticated document
    loaders now use a 10-second deadline per call.  Use
    `documentLoaderTimeout` to adjust the duration or set it to `null` to
    disable the deadline.  Timed-out key lookups follow the existing key
    failure and cache behavior.  [[#1441], [#1489] by Hong Minhee]
