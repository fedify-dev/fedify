---
links:
  '#1384': https://github.com/fedify-dev/fedify/issues/1384
  '#1479': https://github.com/fedify-dev/fedify/pull/1479
---
 -  Extended `outbox-listener-delivery-not-awaited` to cover inbox listeners
    registered with `setInboxListeners()`, including `on()` and `onError()`
    callbacks, and task handlers registered with `defineTask()`, in addition
    to outbox listeners.  The rule name is unchanged for configuration
    compatibility.  [[#1384], [#1479]]
