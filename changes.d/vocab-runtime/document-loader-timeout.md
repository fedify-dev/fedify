---
links:
  '#1441': https://github.com/fedify-dev/fedify/issues/1441
  '#1489': https://github.com/fedify-dev/fedify/pull/1489
---
 -  Built-in document loaders now time out after 10 seconds per call.  The
    deadline covers redirects, alternate documents, and response bodies.
    Pass a `timeout` in milliseconds to change it, or `null` to disable it.
    [[#1441], [#1489] by Hong Minhee]
