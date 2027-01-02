import { deepStrictEqual, strictEqual } from "node:assert/strict";

export async function checkOtelExport(FedifySpanExporter, MemoryKvStore) {
  const traceId = "aabbccddeeff00112233445566778899";
  function span(spanId) {
    return {
      spanContext: () => ({ traceId, spanId }),
      events: [
        {
          name: "activitypub.activity.sent",
          time: [1735689600, 125_000_000],
          attributes: { "activitypub.activity.type": "Create" },
        },
      ],
    };
  }

  class RejectingKvStore extends MemoryKvStore {
    async set(key, value, options) {
      if (key.at(-1) === "1123456789abcdef") throw new Error("Write failed");
      await super.set(key, value, options);
    }
  }

  const exporter = new FedifySpanExporter(new RejectingKvStore());
  async function exportSpans(spans) {
    const codes = [];
    exporter.export(spans, ({ code }) => codes.push(code));
    await exporter.forceFlush();
    return codes;
  }

  deepStrictEqual(await exportSpans([span("0123456789abcdef")]), [0]);
  deepStrictEqual(
    await exportSpans([span("1123456789abcdef"), span("2123456789abcdef")]),
    [1],
  );
  const records = await exporter.getActivitiesByTraceId(traceId);
  deepStrictEqual(records.map((record) => record.spanId).sort(), [
    "0123456789abcdef",
    "2123456789abcdef",
  ]);
  for (const record of records) {
    strictEqual(record.timestamp, "2025-01-01T00:00:00.125Z");
    strictEqual(record.activityType, "Create");
  }
}
