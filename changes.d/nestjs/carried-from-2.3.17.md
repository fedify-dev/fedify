---
links:
  '#1485': https://github.com/fedify-dev/fedify/issues/1485
  '#1488': https://github.com/fedify-dev/fedify/pull/1488
---
 -  Fixed Fedify-handled NestJS requests reaching downstream handlers while the
    HTTP response was still open.  The middleware now finishes the response,
    preventing controllers from trying to set headers that Fedify already sent.
    [[#1485], [#1488] by Hong Minhee\]
