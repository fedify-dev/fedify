---
links:
  '#1417': https://github.com/fedify-dev/fedify/issues/1417
  '#1498': https://github.com/fedify-dev/fedify/pull/1498
---
 -  Added support for Postgres.js 4.  The supported range is now
    `^3.4.7 || ^4.1.0`.  `PostgresKvStore` accepts reserved connections from
    Postgres.js 4 as well.  If your application does not declare `postgres`
    itself, updating dependencies can install version 4; add `postgres@^3.4.7`
    to stay on version 3.  Version 4 needs Node.js 22.12 or later in CommonJS
    applications.  See [*Postgres.js versions*] for the details, including
    TypeScript settings and Deno.  [[#1417], [#1498] by Hong Minhee]

[*Postgres.js versions*]: https://fedify.dev/manual/kv#postgres-js-versions
