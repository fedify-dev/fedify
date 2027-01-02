---
links:
  '#1475': https://github.com/fedify-dev/fedify/issues/1475
  '#1496': https://github.com/fedify-dev/fedify/pull/1496
---
 -  Added `maxAttempts` support to the mock `Context.sendActivity()`.  The mock
    rejects invalid values and combinations with `immediate` with the same
    errors as Fedify, and records the option in `getSentActivities()` and
    `MockFederation.sentActivities`.  The mock `forwardActivity()` rejects
    `maxAttempts` as Fedify does.  [[#1475], [#1496] by Hong Minhee]
