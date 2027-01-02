---
links:
  '#1453': https://github.com/fedify-dev/fedify/issues/1453
  '#1507': https://github.com/fedify-dev/fedify/pull/1507
---
 -  Added the [FediMod FIRES] context to the preloaded JSON-LD contexts.  The
    default document loader now resolves
    <https://fires.fedimod.org/context/fires.jsonld> locally, so FIRES documents
    can be parsed without depending on the remote context server.
    [[#1453], [#1507] by Hong Minhee]

[FediMod FIRES]: https://fires.fedimod.org/
