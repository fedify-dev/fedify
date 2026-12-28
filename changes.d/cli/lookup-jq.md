---
links:
  '#1456': https://github.com/fedify-dev/fedify/issues/1456
  '#1500': https://github.com/fedify-dev/fedify/pull/1500
---
 -  Added the `--jq` and `-Q`/`--jq-raw` options to `fedify lookup`, which
    print the results of a [jq] filter instead of whole objects, without
    needing a separate jq installation.  `--jq` prints results as JSON, and
    `--jq-raw` prints strings without quoting.  Both require a JSON-LD output
    format: `--raw`, `--compact`, or `--expand`.
    [[#1456], [#1500] by Hong Minhee]

[jq]: https://jqlang.org/
