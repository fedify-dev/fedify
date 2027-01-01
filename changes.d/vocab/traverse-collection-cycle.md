---
links:
  '#1502': https://github.com/fedify-dev/fedify/issues/1502
  '#1504': https://github.com/fedify-dev/fedify/pull/1504
---
 -  Fixed `traverseCollection()` never finishing when a collection's pages link
    back in a cycle.  It now stops when the next link is a URL it already
    followed or the ID of a page it already received, and keeps the items
    already yielded.  [[#1502], [#1504] by Hong Minhee]
