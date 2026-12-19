---
links:
  '#1441': https://github.com/fedify-dev/fedify/issues/1441
  '#1489': https://github.com/fedify-dev/fedify/pull/1489
---
 -  `fedify lookup` now reports the built-in 10-second document loader
    timeout.  An explicit `-T`/`--timeout` in seconds overrides that
    default for ordinary and authenticated document fetches.  A timeout during
    collection traversal exits with status 1 even with `--suppress-errors`.
    [[#1441], [#1489] by Hong Minhee\]
