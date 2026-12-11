---
links:
  '#1444': https://github.com/fedify-dev/fedify/issues/1444
---
 -  Gave favicon fetching in `fedify nodeinfo` the same deadline as the
    NodeInfo lookup and passed its abort signal to every request, so a server
    that stalls on the homepage or the icon no longer hangs the command.  A
    favicon that times out is skipped and the NodeInfo document is still
    printed.  [[#1444]]
