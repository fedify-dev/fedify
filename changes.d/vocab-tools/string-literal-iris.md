---
links:
  '#1453': https://github.com/fedify-dev/fedify/issues/1453
  '#1507': https://github.com/fedify-dev/fedify/pull/1507
---
 -  Fixed generated classes changing strings that look like portable IRIs when
    a property accepts both strings and `xsd:anyURI`.  The default
    `toJsonLd()` of a parsed object rewrote an `ap:` string to its canonical
    `ap+ef61:` form.  Now only IRI references are rewritten, and strings are
    published as they were received, unless a type in the same generated module
    uses the property for IRIs but not strings, or has `fedify:url` or
    `fedify:absoluteIri` in the property's range.
    [[#1453], [#1507] by Hong Minhee]
