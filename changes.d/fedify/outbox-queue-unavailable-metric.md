---
links:
  '#1475': https://github.com/fedify-dev/fedify/issues/1475
  '#1496': https://github.com/fedify-dev/fedify/pull/1496
---
 -  Fixed the `activitypub.outbox.activity` metric not recording `abandoned`
    when an outbox worker without an outbox queue gave up on a failed
    delivery to a single inbox.  Such a delivery was already reported as
    abandoned with the `"queue-unavailable"` reason, and deliveries to
    the gateways of a portable actor already recorded the metric; the
    failure is now also logged.  [[#1475], [#1496] by Hong Minhee]
