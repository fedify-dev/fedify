---
links:
  '#1441': https://github.com/fedify-dev/fedify/issues/1441
  '#1489': https://github.com/fedify-dev/fedify/pull/1489
---
 -  Built-in federation document, context, and authenticated document
    loaders now use a 10-second deadline per call.  Use
    `documentLoaderTimeout` to adjust the duration or set it to `null` to
    disable the deadline.  The default key cache can record a timeout for an
    uncached key without overwriting a concurrent lookup's verified result.
    [[#1441], [#1489] by Hong Minhee]
