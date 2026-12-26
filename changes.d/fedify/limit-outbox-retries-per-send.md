---
links:
  '#1475': https://github.com/fedify-dev/fedify/issues/1475
  '#1496': https://github.com/fedify-dev/fedify/pull/1496
---
 -  Added the `maxAttempts` option to `Context.sendActivity()`, so that a queued
    send can stop retrying sooner than the federation's `outboxRetryPolicy`
    would, for example to try a delivery only once from a federation debugging
    tool.  The limit counts queued delivery rounds for each destination,
    including the first one, and is kept in the queued messages, so it holds
    across worker restarts.  Every built-in message queue enforces it: on
    queues with native retries, Fedify retries limited deliveries itself
    instead of leaving them to the queue.  Once a destination accepts a limited
    delivery, a local failure afterwards is logged instead of retried.
    The option cannot be combined with `immediate: true`, requires an outbox
    queue, and is rejected by `forwardActivity()`.  Deploy the new version to
    every fanout and outbox worker before using it, as older workers ignore
    the limit.  [[#1475], [#1496] by Hong Minhee]

 -  Added the `SendActivityAttemptOptions` type, which declares
    the `maxAttempts` option, and the `"attempt-limit-reached"`,
    `"invalid-attempt-limit"`, and `"continuation-failed"` reasons to
    the `abandoned` actions of `OutboundWorkerReport`.  A
    `"continuation-failed"` action carries the `error` that kept Fedify from
    scheduling the next round.  [[#1475], [#1496] by Hong Minhee]
