---
links:
  '#1343': https://github.com/fedify-dev/fedify/issues/1343
  '#1512': https://github.com/fedify-dev/fedify/pull/1512
---
 -  Changed `FedifySpanExporter` to accept spans through Fedify's own types.
    The exporter's public types are compatible with span processors from both
    OpenTelemetry trace SDK 2.x and 3.x.
    `@fedify/fedify` no longer installs `@opentelemetry/sdk-trace-base` as a
    runtime dependency.  Declare the SDK directly if your application imports
    it, and use the SDK's `ReadableSpan` type if you need fields outside the
    exporter's input contract.  [[#1343], [#1512] by Hong Minhee]
