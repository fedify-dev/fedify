import {
  configure,
  getLogger,
  getTextFormatter,
  type LogRecord,
  reset,
} from "@logtape/logtape";
import { deepStrictEqual, ok } from "node:assert";
import { test } from "node:test";
import { describeDisallowedUrl } from "./disallowed-url-log.ts";
import { NonPublicAccessError, UrlError } from "./url.ts";

test("describeDisallowedUrl() puts the address in the message", async () => {
  const records: LogRecord[] = [];
  await configure({
    sinks: { buffer: (record) => records.push(record) },
    loggers: [
      { category: "fedify", sinks: ["buffer"], lowestLevel: "debug" },
      { category: ["logtape", "meta"], sinks: [] },
    ],
    reset: true,
  });
  try {
    const url = "https://social.example/users/alice";
    const error = new NonPublicAccessError(
      "Invalid or private address: 192.168.1.20",
      { hostname: "social.example", address: "192.168.1.20", source: "dns" },
    );
    const { message, properties } = describeDisallowedUrl(url, error);
    getLogger("fedify").error(message, properties);
    deepStrictEqual(records.length, 1);
    deepStrictEqual(records[0].properties, {
      url,
      error,
      hostname: "social.example",
      address: "192.168.1.20",
      source: "dns",
      reason: "disallowed",
    });
    const text = getTextFormatter()(records[0]);
    ok(text.includes("Disallowed private URL: "), text);
    ok(text.includes(url), text);
    ok(text.includes("192.168.1.20"), text);
    ok(/source: ["']?dns/.test(text), text);
  } finally {
    await reset();
  }
});

test("describeDisallowedUrl() keeps the message without an address", () => {
  const url = "https://localhost/";
  const error = new UrlError("Localhost is not allowed");
  deepStrictEqual(describeDisallowedUrl(url, error), {
    message: "Disallowed private URL: {url}",
    properties: { url, error },
  });
});
