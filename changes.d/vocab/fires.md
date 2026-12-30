---
links:
  '#1453': https://github.com/fedify-dev/fedify/issues/1453
  '#1507': https://github.com/fedify-dev/fedify/pull/1507
---
 -  Added vocabulary types for [FediMod FIRES], a protocol for sharing
    moderation advisories and recommendations.  Previously,
    `Object.fromJsonLd()` threw a `TypeError` for a FIRES dataset, and
    `Collection.getItems()` left out its records.
    [[#1453], [#1507] by Hong Minhee]

     -  Added `Dataset` class.
     -  Added `Advisory` class.
     -  Added `Recommendation` class.
     -  Added `Retraction` class.
     -  Added `Endpoints.snapshot` and `Endpoints.changes` properties.
     -  Added `Collection.datasetId` property, `Collection.getDataset()`
        method, and `Collection.changes` property.

    The type of `Recommendation.recommendedFilters`, `(string | URL)[]`, is
    provisional: FIRES has not settled how filters are identified, so it may
    change depending on the outcome of [the upstream discussion].

    Applications that already read FIRES collections will get these objects
    from `getItems()`.  Those that access `fires:dataset`, `fires:changes`, or
    `fires:snapshot` on `Collection` or `Endpoints` as raw properties will get
    values encoded from the typed properties, and `withRawProperty()` will throw
    a `TypeError` for values that they do not accept.

[FediMod FIRES]: https://fires.fedimod.org/
[the upstream discussion]: https://github.com/fedimod/fires/issues/291
