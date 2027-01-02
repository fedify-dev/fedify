import {
  Activity,
  Collection,
  Link,
  Note,
  type Object as APObject,
} from "@fedify/vocab";
import type { Annotations } from "@optique/core/annotations";
import { formatDocPage, getDocPageSync } from "@optique/core";
import { parse, type Parser, type Result } from "@optique/core/parser";
import {
  type DocumentLoader,
  FetchError,
  NonPublicAccessError,
  UrlError,
} from "@fedify/vocab-runtime";
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { createWriteStream } from "node:fs";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { Writable } from "node:stream";
import test from "node:test";
import { serve } from "srvx";
import { configContext } from "./config.ts";
import { getContextLoader } from "./docloader.ts";
import { JqFilterError } from "./jq.ts";
import { runCli } from "./runner.ts";
import {
  authorizedFetchOption,
  classifyRecursiveLookupFailure,
  collectAsyncItems,
  collectRecursiveObjects,
  getLookupFailureHint,
  getPrivateUrlCandidate,
  getRecursiveTargetId,
  isDocumentLoaderTimeout,
  lookupCommand,
  printRecursiveLookupFailure,
  RecursiveLookupError,
  runLookup,
  shouldPrintLookupFailureHint,
  shouldSuggestSuppressErrorsForLookupFailure,
  toDocumentLoaderTimeout,
  toPresentationOrder,
  writeObjectToStream,
  writeSeparator,
} from "./lookup.ts";

const testRuntime = "Bun" in globalThis ? "bun" : "node";

function getTestOutputDir(name: string): string {
  return `./test_output_${testRuntime}_${name}`;
}

async function parseWithConfig<TValue, TState>(
  parser: Parser<"sync", TValue, TState>,
  args: readonly string[],
  config: Record<string, unknown> = {},
): Promise<Result<TValue>> {
  // Optique 1.0 removed the old active-config test helpers. For parser-only
  // assertions, we still need the phase-2 annotations that bindConfig()
  // consumes, so these tests emulate that request directly.
  const annotations = await (
    configContext.getAnnotations as (
      request?: unknown,
      options?: unknown,
    ) => PromiseLike<Annotations> | Annotations
  )(
    { phase: "phase2", parsed: {} },
    { load: () => ({ config, meta: undefined }) },
  );
  return parse(parser, args, { annotations });
}

test("writeObjectToStream - writes Note object with default options", async () => {
  const testDir = getTestOutputDir("note");
  const testFile = `${testDir}/note.txt`;

  await mkdir(testDir, { recursive: true });

  const note = new Note({
    id: new URL("https://example.com/notes/1"),
    content: "Hello, fediverse!",
  });

  const contextLoader = await getContextLoader({});
  await writeObjectToStream(note, testFile, undefined, contextLoader);
  await new Promise((resolve) => setTimeout(resolve, 100));

  const content = await readFile(testFile, { encoding: "utf8" });

  assert.ok(content);
  assert.match(content, /Hello, fediverse!/);
  assert.match(content, /id/);

  await rm(testDir, { recursive: true });
});

test("writeObjectToStream - writes Activity object in raw JSON-LD format", async () => {
  const testDir = getTestOutputDir("activity");
  const testFile = `${testDir}/raw.json`;

  await mkdir(testDir, { recursive: true });

  const activity = new Activity({
    id: new URL("https://example.com/activities/1"),
  });

  const contextLoader = await getContextLoader({});
  await writeObjectToStream(activity, testFile, "raw", contextLoader);
  await new Promise((resolve) => setTimeout(resolve, 100));

  // Verify file exists and contains JSON-LD
  const content = await readFile(testFile);

  assert.ok(content);
  assert.ok(content.includes("@context"));
  assert.ok(content.includes("id"));

  await rm(testDir, { recursive: true });
});

test("writeObjectToStream - writes object in compact JSON-LD format", async () => {
  const testDir = getTestOutputDir("compact");
  const testFile = `${testDir}/compact.json`;

  await mkdir(testDir, { recursive: true });

  const note = new Note({
    id: new URL("https://example.com/notes/1"),
    content: "Test note",
  });

  const contextLoader = await getContextLoader({});
  await writeObjectToStream(note, testFile, "compact", contextLoader);
  await new Promise((resolve) => setTimeout(resolve, 100));

  // Verify file exists and contains compacted JSON-LD
  const content = await readFile(testFile);
  assert.ok(content);
  assert.ok(content.includes("Test note"));

  await rm(testDir, { recursive: true });
});

test("writeObjectToStream - writes object in expanded JSON-LD format", async () => {
  const testDir = getTestOutputDir("expand");
  const testFile = `${testDir}/expand.json`;

  await mkdir(testDir, { recursive: true });

  const note = new Note({
    id: new URL("https://example.com/notes/1"),
    content: "Test note for expansion",
  });

  const contextLoader = await getContextLoader({});
  await writeObjectToStream(note, testFile, "expand", contextLoader);
  await new Promise((resolve) => setTimeout(resolve, 100));

  const content = await readFile(testFile);
  assert.ok(content);
  assert.ok(content.includes("Test note for expansion"));

  await rm(testDir, { recursive: true });
});

test("writeObjectToStream - supports reusing an output stream", async () => {
  const testDir = getTestOutputDir("reused_stream");
  const testFile = `${testDir}/notes.txt`;

  await mkdir(testDir, { recursive: true });

  const note1 = new Note({
    id: new URL("https://example.com/notes/1"),
    content: "First note",
  });
  const note2 = new Note({
    id: new URL("https://example.com/notes/2"),
    content: "Second note",
  });

  const contextLoader = await getContextLoader({});
  const stream = createWriteStream(testFile);

  await writeObjectToStream(note1, testFile, undefined, contextLoader, stream);
  await writeObjectToStream(note2, testFile, undefined, contextLoader, stream);
  await new Promise<void>((resolve, reject) => {
    stream.end((error?: Error | null) => {
      if (error != null) reject(error);
      else resolve();
    });
  });

  const content = await readFile(testFile, { encoding: "utf8" });
  assert.match(content, /First note/);
  assert.match(content, /Second note/);

  await rm(testDir, { recursive: true });
});

test("writeSeparator - writes to provided output stream", async () => {
  const testDir = getTestOutputDir("separator");
  const testFile = `${testDir}/separator.txt`;
  await mkdir(testDir, { recursive: true });

  const stream = createWriteStream(testFile);
  await writeSeparator("----", stream);
  await new Promise<void>((resolve, reject) => {
    stream.end((error?: Error | null) => {
      if (error != null) reject(error);
      else resolve();
    });
  });

  const content = await readFile(testFile, { encoding: "utf8" });
  assert.strictEqual(content, "----\n");
  await rm(testDir, { recursive: true });
});

test("writeSeparator - writes to stdout when no stream is provided", async () => {
  const originalWrite = process.stdout.write;
  let output = "";
  process.stdout.write = ((
    chunk: string | Uint8Array,
    callback?: () => void,
  ) => {
    output += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString();
    callback?.();
    return true;
  }) as typeof process.stdout.write;
  try {
    await writeSeparator("----");
    assert.strictEqual(output, "----\n");
  } finally {
    process.stdout.write = originalWrite;
  }
});

test("writeSeparator - rejects when stream emits write error", async () => {
  const stream = new Writable({
    write(_chunk, _encoding, callback) {
      this.emit("error", new Error("separator write failed"));
      callback();
    },
  });

  await assert.rejects(
    () => writeSeparator("----", stream),
    /separator write failed/,
  );
});

test("writeObjectToStream - writes to stdout when no output file specified", async () => {
  const note = new Note({
    id: new URL("https://example.com/notes/1"),
    content: "Test stdout note",
  });

  const contextLoader = await getContextLoader({});

  await writeObjectToStream(note, undefined, undefined, contextLoader);
});

test("writeObjectToStream - handles empty content properly", async () => {
  const testDir = getTestOutputDir("empty");
  const testFile = `${testDir}/empty.txt`;

  await mkdir(testDir, { recursive: true });

  const note = new Note({
    id: new URL("https://example.com/notes/1"),
  });

  const contextLoader = await getContextLoader({});

  await writeObjectToStream(note, testFile, undefined, contextLoader);
  await new Promise((resolve) => setTimeout(resolve, 100));

  const content = await readFile(testFile);
  assert.ok(content);
  assert.ok(content.includes("Note"));

  await rm(testDir, { recursive: true });
});

test("writeObjectToStream - rejects when stream emits write error", async () => {
  const note = new Note({
    id: new URL("https://example.com/notes/1"),
    content: "Test stream error",
  });
  const contextLoader = await getContextLoader({});
  const stream = new Writable({
    write(_chunk, _encoding, callback) {
      this.emit("error", new Error("write failed"));
      callback();
    },
  });

  await assert.rejects(
    () =>
      writeObjectToStream(note, undefined, undefined, contextLoader, stream),
    /write failed/,
  );
});

test("lookup converts an explicit timeout without capping it at the default", () => {
  assert.strictEqual(toDocumentLoaderTimeout(), undefined);
  assert.strictEqual(toDocumentLoaderTimeout(0), 1);
  assert.strictEqual(toDocumentLoaderTimeout(0.0001), 1);
  assert.strictEqual(toDocumentLoaderTimeout(15), 15_000);
  assert.strictEqual(toDocumentLoaderTimeout(3_000_000), 2_147_483_647);
});

function createDocumentLoaderTimeoutError(): FetchError {
  const error = new FetchError("https://example.com/");
  error.cause = new DOMException("Timed out", "TimeoutError");
  return error;
}

test("lookup recognizes a document loader timeout", () => {
  const error = new FetchError("https://example.com/");
  assert.strictEqual(isDocumentLoaderTimeout(error), false);
  error.cause = new DOMException("Timed out", "TimeoutError");
  assert.strictEqual(isDocumentLoaderTimeout(error), true);
  assert.strictEqual(isDocumentLoaderTimeout(error.cause), false);
});

test("lookup recognizes wrapped loader timeouts without masking other errors", () => {
  const timeout = new FetchError("https://example.com/");
  timeout.cause = new DOMException("Timed out", "TimeoutError");
  const wrapContextFailure = (cause: unknown) =>
    Object.assign(new Error("Could not load context"), {
      name: "jsonld.InvalidUrl",
      details: { cause },
    });
  assert.strictEqual(
    isDocumentLoaderTimeout(
      new Error("Could not prepare output", {
        cause: wrapContextFailure(timeout),
      }),
    ),
    true,
  );
  assert.strictEqual(
    isDocumentLoaderTimeout(
      wrapContextFailure(new SyntaxError("Invalid JSON")),
    ),
    false,
  );
  assert.strictEqual(
    isDocumentLoaderTimeout(wrapContextFailure(timeout.cause)),
    false,
  );
  const cycle = wrapContextFailure(undefined);
  cycle.details.cause = cycle;
  assert.strictEqual(isDocumentLoaderTimeout(cycle), false);
});

test("authorizedFetchOption - parses successfully without -a flag", () => {
  const result = parse(authorizedFetchOption, []);
  assert.ok(result.success);
  if (result.success) {
    assert.strictEqual(result.value.authorizedFetch, false);
    assert.strictEqual(result.value.firstKnock, undefined);
    assert.strictEqual(result.value.tunnelService, undefined);
  }
});

test("authorizedFetchOption - parses with -a without tunnelService config", async () => {
  const result = await parseWithConfig(authorizedFetchOption, ["-a"]);
  assert.ok(result.success);
  if (result.success) {
    assert.strictEqual(result.value.authorizedFetch, true);
    assert.strictEqual(
      result.value.firstKnock,
      "draft-cavage-http-signatures-12",
    );
    assert.strictEqual(result.value.tunnelService, undefined);
  }
});

test("authorizedFetchOption - uses config to enable authorized fetch", async () => {
  const result = await parseWithConfig(authorizedFetchOption, [], {
    lookup: { authorizedFetch: true },
  });
  assert.ok(result.success);
  if (result.success) {
    assert.strictEqual(result.value.authorizedFetch, true);
    assert.strictEqual(
      result.value.firstKnock,
      "draft-cavage-http-signatures-12",
    );
    assert.strictEqual(result.value.tunnelService, undefined);
  }
});

test("authorizedFetchOption - reads firstKnock from config", async () => {
  const result = await parseWithConfig(authorizedFetchOption, [], {
    lookup: {
      authorizedFetch: true,
      firstKnock: "rfc9421",
    },
    tunnelService: "serveo.net",
  });
  assert.ok(result.success);
  if (result.success) {
    assert.strictEqual(result.value.authorizedFetch, true);
    assert.strictEqual(result.value.firstKnock, "rfc9421");
    assert.strictEqual(result.value.tunnelService, "serveo.net");
  }
});

test("lookup runner loads config from --config", async () => {
  const tempDir = await mkdtemp(join(tmpdir(), "fedify-cli-lookup-"));
  const configPath = join(tempDir, "fedify.toml");

  try {
    await writeFile(configPath, "[lookup]\nallowPrivateAddress = true\n");
    const result = await runCli([
      "--config",
      configPath,
      "lookup",
      "https://example.com/notes/1",
    ]);

    assert.strictEqual(result.command, "lookup");
    assert.strictEqual(result.allowPrivateAddress, true);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test("lookup runner honors --ignore-config", async () => {
  const cwd = process.cwd();
  const tempDir = await mkdtemp(join(tmpdir(), "fedify-cli-ignore-config-"));

  try {
    await writeFile(
      join(tempDir, ".fedify.toml"),
      "[lookup]\nallowPrivateAddress = true\n",
    );
    process.chdir(tempDir);

    const withConfig = await runCli(["lookup", "https://example.com/notes/1"]);
    assert.strictEqual(withConfig.command, "lookup");
    assert.strictEqual(withConfig.allowPrivateAddress, true);

    const ignored = await runCli([
      "--ignore-config",
      "lookup",
      "https://example.com/notes/1",
    ]);
    assert.strictEqual(ignored.command, "lookup");
    assert.strictEqual(ignored.allowPrivateAddress, false);
  } finally {
    process.chdir(cwd);
    await rm(tempDir, { recursive: true, force: true });
  }
});

test("authorizedFetchOption - invalid when --first-knock is used without -a", () => {
  const result = parse(authorizedFetchOption, ["--first-knock", "rfc9421"]);
  assert.ok(!result.success);
});

test("authorizedFetchOption - invalid when --tunnel-service is used without -a", () => {
  const result = parse(authorizedFetchOption, [
    "--tunnel-service",
    "serveo.net",
  ]);
  assert.ok(!result.success);
});

test("authorizedFetchOption - parses successfully with -a flag", () => {
  const result = parse(authorizedFetchOption, ["-a"]);
  assert.ok(result.success);
  if (result.success) {
    assert.strictEqual(result.value.authorizedFetch, true);
    assert.strictEqual(
      result.value.firstKnock,
      "draft-cavage-http-signatures-12",
    );
    assert.strictEqual(result.value.tunnelService, undefined);
  }
});

test("authorizedFetchOption - parses with -a and --first-knock", () => {
  const result = parse(authorizedFetchOption, [
    "-a",
    "--first-knock",
    "rfc9421",
  ]);
  assert.ok(result.success);
  if (result.success) {
    assert.strictEqual(result.value.authorizedFetch, true);
    assert.strictEqual(result.value.firstKnock, "rfc9421");
    assert.strictEqual(result.value.tunnelService, undefined);
  }
});

test("authorizedFetchOption - parses with -a and --tunnel-service", () => {
  const result = parse(authorizedFetchOption, [
    "-a",
    "--tunnel-service",
    "serveo.net",
  ]);
  assert.ok(result.success);
  if (result.success) {
    assert.strictEqual(result.value.authorizedFetch, true);
    assert.strictEqual(
      result.value.firstKnock,
      "draft-cavage-http-signatures-12",
    );
    assert.strictEqual(result.value.tunnelService, "serveo.net");
  }
});

test("lookupCommand - parses --allow-private-address", () => {
  const result = parse(lookupCommand, [
    "lookup",
    "--allow-private-address",
    "https://example.com/notes/1",
  ]);
  assert.ok(result.success);
  if (result.success) {
    assert.strictEqual(result.value.allowPrivateAddress, true);
  }
});

test("lookupCommand - reads allowPrivateAddress from config", async () => {
  const result = await parseWithConfig(
    lookupCommand,
    ["lookup", "https://example.com/notes/1"],
    { lookup: { allowPrivateAddress: true } },
  );
  assert.ok(result.success);
  if (result.success) {
    assert.strictEqual(result.value.allowPrivateAddress, true);
  }
});

test("lookupCommand - parses --reverse", () => {
  const result = parse(lookupCommand, [
    "lookup",
    "--reverse",
    "https://example.com/notes/1",
  ]);
  assert.ok(result.success);
  if (result.success) {
    assert.strictEqual(result.value.reverse, true);
  }
});

test("lookupCommand - reads reverse from config", async () => {
  const result = await parseWithConfig(
    lookupCommand,
    ["lookup", "https://example.com/notes/1"],
    { lookup: { reverse: true } },
  );
  assert.ok(result.success);
  if (result.success) {
    assert.strictEqual(result.value.reverse, true);
  }
});

test("lookupCommand - parses recurse option", () => {
  const result = parse(lookupCommand, [
    "lookup",
    "--recurse",
    "replyTarget",
    "https://example.com/notes/1",
  ]);
  assert.ok(result.success);
  if (result.success) {
    assert.strictEqual(result.value.recurse, "replyTarget");
    assert.strictEqual(result.value.recurseDepth, 20);
    assert.strictEqual(result.value.traverse, false);
  }
});

test("lookupCommand - rejects recurse-depth without recurse", () => {
  const result = parse(lookupCommand, [
    "lookup",
    "--recurse-depth",
    "10",
    "https://example.com/notes/1",
  ]);
  assert.ok(!result.success);
});

test("lookupCommand - rejects traverse with recurse", () => {
  const result = parse(lookupCommand, [
    "lookup",
    "--traverse",
    "--recurse",
    "replyTarget",
    "https://example.com/notes/1",
  ]);
  assert.ok(!result.success);
});

test("lookupCommand - rejects short-form inReplyTo", () => {
  const result = parse(lookupCommand, [
    "lookup",
    "--recurse",
    "inReplyTo",
    "https://example.com/notes/1",
  ]);
  assert.ok(!result.success);
});

test("lookupCommand - accepts IRI inReplyTo", () => {
  const result = parse(lookupCommand, [
    "lookup",
    "--recurse",
    "https://www.w3.org/ns/activitystreams#inReplyTo",
    "https://example.com/notes/1",
  ]);
  assert.ok(result.success);
  if (result.success) {
    assert.strictEqual(
      result.value.recurse,
      "https://www.w3.org/ns/activitystreams#inReplyTo",
    );
  }
});

test("lookupCommand - accepts short-form quoteUrl", () => {
  const result = parse(lookupCommand, [
    "lookup",
    "--recurse",
    "quoteUrl",
    "https://example.com/notes/1",
  ]);
  assert.ok(result.success);
  if (result.success) {
    assert.strictEqual(result.value.recurse, "quoteUrl");
  }
});

test("lookupCommand - accepts short-form quote", () => {
  const result = parse(lookupCommand, [
    "lookup",
    "--recurse",
    "quote",
    "https://example.com/notes/1",
  ]);
  assert.ok(result.success);
  if (result.success) {
    assert.strictEqual(result.value.recurse, "quote");
  }
});

for (const recurseProperty of [
  "https://w3id.org/fep/044f#quote",
  "https://www.w3.org/ns/activitystreams#quoteUrl",
  "https://misskey-hub.net/ns#_misskey_quote",
  "http://fedibird.com/ns#quoteUri",
]) {
  test(`lookupCommand - accepts IRI ${recurseProperty}`, () => {
    const result = parse(lookupCommand, [
      "lookup",
      "--recurse",
      recurseProperty,
      "https://example.com/notes/1",
    ]);
    assert.ok(result.success);
    if (result.success) {
      assert.strictEqual(result.value.recurse, recurseProperty);
    }
  });
}

test("getRecursiveTargetId - returns reply target for short name", () => {
  const replyTarget = new URL("https://example.com/notes/0");
  const note = new Note({
    id: new URL("https://example.com/notes/1"),
    replyTarget,
  });
  assert.equal(getRecursiveTargetId(note, "replyTarget"), replyTarget);
});

test("getRecursiveTargetId - returns reply target for IRI", () => {
  const replyTarget = new URL("https://example.com/notes/0");
  const note = new Note({
    id: new URL("https://example.com/notes/1"),
    replyTarget,
  });
  assert.equal(
    getRecursiveTargetId(
      note,
      "https://www.w3.org/ns/activitystreams#inReplyTo",
    ),
    replyTarget,
  );
});

test("getRecursiveTargetId - returns quote URL for short name", () => {
  const quoteUrl = new URL("https://example.com/notes/quoted");
  const note = new Note({
    id: new URL("https://example.com/notes/1"),
    quoteUrl,
  });
  assert.equal(getRecursiveTargetId(note, "quoteUrl"), quoteUrl);
});

test("getRecursiveTargetId - returns quote for short name", () => {
  const quote = new URL("https://example.com/notes/quoted");
  const note = new Note({
    id: new URL("https://example.com/notes/1"),
    quote,
  });
  assert.equal(getRecursiveTargetId(note, "quote"), quote);
});

test("getRecursiveTargetId - returns quote for IRI", () => {
  const quote = new URL("https://example.com/notes/quoted");
  const note = new Note({
    id: new URL("https://example.com/notes/1"),
    quote,
  });
  assert.equal(
    getRecursiveTargetId(note, "https://w3id.org/fep/044f#quote"),
    quote,
  );
});

for (const recurseProperty of [
  "https://www.w3.org/ns/activitystreams#quoteUrl",
  "https://misskey-hub.net/ns#_misskey_quote",
  "http://fedibird.com/ns#quoteUri",
] as const) {
  test(`getRecursiveTargetId - returns quote URL for IRI ${recurseProperty}`, () => {
    const quoteUrl = new URL("https://example.com/notes/quoted");
    const note = new Note({
      id: new URL("https://example.com/notes/1"),
      quoteUrl,
    });
    assert.equal(getRecursiveTargetId(note, recurseProperty), quoteUrl);
  });
}

test("getRecursiveTargetId - returns null for unknown recurse property", () => {
  const quoteUrl = new URL("https://example.com/notes/quoted");
  const note = new Note({
    id: new URL("https://example.com/notes/1"),
    quoteUrl,
  });
  assert.equal(
    getRecursiveTargetId(
      note,
      "https://example.com/custom#prop" as Parameters<
        typeof getRecursiveTargetId
      >[1],
    ),
    null,
  );
});

const recursiveFailureOptions = {
  allowPrivateAddress: false,
  authorizedFetch: false,
};

function privateContextError(url: string): Error {
  return Object.assign(
    new Error(`Could not retrieve a valid JSON-LD object. URL: "${url}"`),
    { name: "jsonld.InvalidUrl", details: { url } },
  );
}

test("classifyRecursiveLookupFailure - preserves target and timeout presentation", () => {
  const target = "https://example.com/parent";
  const timeout = createDocumentLoaderTimeoutError();
  const cases = [
    // Raw fallback is also supported when no recursive target was retained.
    { error: timeout, target: undefined, presentation: "generic" },
    {
      error: new RecursiveLookupError(target, undefined, { cause: timeout }),
      target,
      presentation: "generic",
    },
    {
      error: new RecursiveLookupError(target, {
        error: timeout,
        source: "object",
      }),
      target,
      presentation: "target",
    },
    {
      error: new RecursiveLookupError(
        target,
        {
          error: timeout,
          source: "context",
        },
        { cause: privateContextError("http://localhost/context") },
      ),
      target,
      presentation: "target",
    },
  ];
  for (const { error, target, presentation } of cases) {
    const failure = classifyRecursiveLookupFailure(
      error,
      recursiveFailureOptions,
    );
    assert.equal(failure.kind, "timeout");
    assert.equal(failure.target, target);
    assert.equal(failure.presentation, presentation);
    assert.equal(failure.suppressible, true);
    assert.deepEqual(failure.hint, { type: "none" });
    assert.equal(
      failure.error,
      presentation === "generic" && error instanceof RecursiveLookupError
        ? error.cause
        : error,
    );
  }
});

test("classifyRecursiveLookupFailure - distinguishes private targets and contexts", () => {
  const target = "http://localhost/parent";
  const contextUrl = "http://127.0.0.1/context";
  const contextError = privateContextError(contextUrl);
  const recorded = { error: contextError, source: "context" as const };
  const wrapped = new RecursiveLookupError(target, recorded);
  const blocked = classifyRecursiveLookupFailure(
    wrapped,
    recursiveFailureOptions,
  );
  assert.equal(blocked.kind, "context");
  assert.deepEqual(blocked.hint, { type: "private-address" });
  const allowed = classifyRecursiveLookupFailure(wrapped, {
    ...recursiveFailureOptions,
    allowPrivateAddress: true,
  });
  assert.equal(allowed.kind, "context");
  assert.deepEqual(allowed.hint, {
    type: "private-context",
    url: new URL(contextUrl),
  });
  // The actual jsonld path retains the loader error but throws its wrapper.
  const raw = new RecursiveLookupError(
    target,
    {
      error: new UrlError("Invalid or private address", {
        reason: "disallowed",
      }),
      source: "context",
    },
    { cause: contextError },
  );
  const failure = classifyRecursiveLookupFailure(raw, recursiveFailureOptions);
  assert.equal(failure.target, target);
  assert.equal(failure.source, "context");
  assert.equal(failure.kind, "context");
  assert.equal(failure.presentation, "generic");
  assert.equal(failure.error, contextError);
  assert.equal(failure.suppressible, true);
  assert.deepEqual(failure.hint, allowed.hint);

  const http = new FetchError(target, `HTTP 500: ${target}`);
  const allowedHttp = classifyRecursiveLookupFailure(
    new RecursiveLookupError(target, { error: http, source: "object" }),
    { ...recursiveFailureOptions, allowPrivateAddress: true },
  );
  assert.equal(allowedHttp.kind, "fetch-or-parse");
  assert.deepEqual(allowedHttp.hint, {
    type: "diagnostic",
    message: `HTTP 500 from ${target}.`,
  });
  const privateAddress = classifyRecursiveLookupFailure(
    new RecursiveLookupError("https://example.com/parent", {
      error: new UrlError("Invalid or private address"),
      source: "object",
    }),
    recursiveFailureOptions,
  );
  assert.equal(privateAddress.kind, "private-address");
  assert.deepEqual(privateAddress.hint, {
    type: "diagnostic",
    message: "Invalid or private address",
  });
});

test("classifyRecursiveLookupFailure - preserves recorded and raw DNS hints", () => {
  const target = "https://example.com/parent";
  const error = new UrlError("Invalid or private address", { reason: "dns" });
  for (const authorizedFetch of [false, true]) {
    const options = { ...recursiveFailureOptions, authorizedFetch };
    const raw = classifyRecursiveLookupFailure(
      new RecursiveLookupError(
        target,
        { error, source: "object" },
        {
          cause: error,
        },
      ),
      options,
    );
    assert.equal(raw.kind, "fetch-or-parse");
    assert.equal(raw.presentation, "generic");
    assert.deepEqual(raw.hint, { type: "dns" });
    const recorded = classifyRecursiveLookupFailure(
      new RecursiveLookupError(target, { error, source: "object" }),
      options,
    );
    assert.equal(recorded.kind, "fetch-or-parse");
    assert.deepEqual(recorded.hint, {
      type: "diagnostic",
      message:
        "Could not resolve the host in the URL.  Check the URL and your network connection.",
    });
  }
});

test("classifyRecursiveLookupFailure - retains context, HTTP and portable diagnostics", () => {
  const target = "https://example.com/parent";
  for (const status of [401, 403, 404]) {
    const error = new FetchError(target, `HTTP ${status}: ${target}`);
    for (const source of ["object", "context"] as const) {
      for (const authorizedFetch of [false, true]) {
        const failure = classifyRecursiveLookupFailure(
          new RecursiveLookupError(target, { error, source }),
          { ...recursiveFailureOptions, authorizedFetch },
        );
        assert.equal(
          failure.kind,
          source === "context" ? "context" : "fetch-or-parse",
        );
        assert.equal(failure.source, source);
        assert.equal(failure.suppressible, true);
        assert.deepEqual(failure.hint, {
          type: "diagnostic",
          message:
            `HTTP ${status} from ${target}.` +
            (source === "object" && !authorizedFetch
              ? "  It may be a private object.  Try with -a/--authorized-fetch."
              : ""),
        });
      }
    }
  }
  const parse = new SyntaxError("Unexpected token");
  const context = classifyRecursiveLookupFailure(
    new RecursiveLookupError(
      target,
      { error: parse, source: "context" },
      {
        cause: new Error("JSON-LD processing failed"),
      },
    ),
    recursiveFailureOptions,
  );
  assert.equal(context.kind, "context");
  assert.equal(context.presentation, "generic");
  assert.deepEqual(context.hint, { type: "authorized-fetch" });
  const portable = classifyRecursiveLookupFailure(
    new RecursiveLookupError(target, {
      error: undefined,
      source: "portable",
      id: "ap://did:key:example/parent",
      problem: "no-gateway",
    }),
    recursiveFailureOptions,
  );
  assert.equal(portable.kind, "fetch-or-parse");
  assert.equal(portable.source, "portable");
  assert.equal(portable.suppressible, true);
  assert.deepEqual(portable.hint, {
    type: "diagnostic",
    message:
      "The portable ID ap://did:key:example/parent has no @gateway location hints.  Use the --gateway option to look it up.",
  });
});

test("classifyRecursiveLookupFailure - preserves unknown and authenticated hints", () => {
  const target = "https://example.com/parent";
  for (const authorizedFetch of [false, true]) {
    const options = { ...recursiveFailureOptions, authorizedFetch };
    // No evidence means a null result, not proof of an HTTP 404.
    const missing = classifyRecursiveLookupFailure(
      new RecursiveLookupError(target),
      options,
    );
    assert.equal(missing.kind, "not-found");
    assert.equal(missing.suppressible, true);
    assert.deepEqual(missing.hint, {
      type: authorizedFetch ? "none" : "authorized-fetch",
    });
    const raw = classifyRecursiveLookupFailure(
      new RecursiveLookupError(target, undefined, { cause: "parse failed" }),
      options,
    );
    assert.equal(raw.kind, "fetch-or-parse");
    assert.equal(raw.error, "parse failed");
    assert.equal(raw.target, target);
    assert.deepEqual(raw.hint, {
      type: authorizedFetch ? "suppress-errors" : "authorized-fetch",
    });
  }
  const undefinedCause = classifyRecursiveLookupFailure(
    new RecursiveLookupError(target, undefined, { cause: undefined }),
    recursiveFailureOptions,
  );
  assert.equal(undefinedCause.presentation, "target");
  assert.equal(undefinedCause.kind, "not-found");
});

test("getLookupFailureHint - suggests private-address for UrlError", () => {
  assert.equal(
    getLookupFailureHint(
      new UrlError("Localhost is not allowed", { reason: "disallowed" }),
    ),
    "private-address",
  );
});

test("getLookupFailureHint - suggests private-address for NonPublicAccessError", () => {
  const error = new NonPublicAccessError(
    "Invalid or private address: 192.168.1.20",
    { hostname: "social.example", address: "192.168.1.20", source: "dns" },
  );
  assert.equal(getLookupFailureHint(error), "private-address");
  assert.equal(
    getLookupFailureHint(error, { recursive: true }),
    "recursive-private-address",
  );
});

test("getLookupFailureHint - suggests recursive-private-address in recurse mode", () => {
  assert.equal(
    getLookupFailureHint(
      new UrlError("Invalid or private address", { reason: "disallowed" }),
      {
        recursive: true,
      },
    ),
    "recursive-private-address",
  );
});

test("getLookupFailureHint - suggests authorized-fetch for non-URL errors", () => {
  assert.equal(
    getLookupFailureHint(new Error("401 Unauthorized")),
    "authorized-fetch",
  );
});

test("getPrivateUrlCandidate - detects obvious private hosts without DNS", () => {
  assert.equal(
    getPrivateUrlCandidate("http://localhost:8080/object")?.href,
    "http://localhost:8080/object",
  );
  assert.equal(
    getPrivateUrlCandidate("http://127.0.0.1:8080/object")?.href,
    "http://127.0.0.1:8080/object",
  );
  assert.equal(
    getPrivateUrlCandidate("http://[::1]:8080/object")?.href,
    "http://[::1]:8080/object",
  );
  assert.equal(getPrivateUrlCandidate("https://example.com/object"), null);
});

test("getLookupFailureHint - does not treat all UrlError values as private", () => {
  assert.equal(
    getLookupFailureHint(
      new UrlError("Unsupported protocol: ftp:", { reason: "disallowed" }),
    ),
    "authorized-fetch",
  );
});

test("getLookupFailureHint - distinguishes DNS failures from private addresses", () => {
  for (const recursive of [false, true]) {
    for (const message of [
      "DNS lookup failed",
      "Invalid or private address",
      "Localhost is not allowed",
    ]) {
      assert.equal(
        getLookupFailureHint(new UrlError(message, { reason: "dns" }), {
          recursive,
        }),
        "dns",
      );
    }
  }
});

test("shouldPrintLookupFailureHint - suppresses only authorized-fetch hint", () => {
  const loader = ((_url: string) =>
    Promise.reject(new Error("not used"))) as unknown as Parameters<
    typeof shouldPrintLookupFailureHint
  >[0];
  assert.equal(shouldPrintLookupFailureHint(loader, "authorized-fetch"), false);
  assert.equal(shouldPrintLookupFailureHint(loader, "dns"), true);
  assert.equal(shouldPrintLookupFailureHint(loader, "private-address"), true);
  assert.equal(
    shouldPrintLookupFailureHint(loader, "recursive-private-address"),
    true,
  );
});

test("shouldSuggestSuppressErrorsForLookupFailure - only for authorized-fetch with auth", () => {
  const loader = ((_url: string) =>
    Promise.reject(new Error("not used"))) as unknown as Parameters<
    typeof shouldSuggestSuppressErrorsForLookupFailure
  >[0];
  assert.equal(
    shouldSuggestSuppressErrorsForLookupFailure(loader, "authorized-fetch"),
    true,
  );
  assert.equal(
    shouldSuggestSuppressErrorsForLookupFailure(loader, "dns"),
    false,
  );
  assert.equal(
    shouldSuggestSuppressErrorsForLookupFailure(loader, "private-address"),
    false,
  );
  assert.equal(
    shouldSuggestSuppressErrorsForLookupFailure(
      loader,
      "recursive-private-address",
    ),
    false,
  );
  assert.equal(
    shouldSuggestSuppressErrorsForLookupFailure(undefined, "authorized-fetch"),
    false,
  );
});

test("collectRecursiveObjects - follows chain up to depth limit", async () => {
  const note1 = new Note({
    id: new URL("https://example.com/notes/1"),
    replyTarget: new URL("https://example.com/notes/0"),
  });
  const note0 = new Note({
    id: new URL("https://example.com/notes/0"),
  });
  const objects = new Map<string, Note>([
    ["https://example.com/notes/0", note0],
  ]);
  const result = await collectRecursiveObjects(
    note1,
    "replyTarget",
    10,
    (url) => Promise.resolve(objects.get(url) ?? null),
    { suppressErrors: false },
  );
  assert.deepEqual(result, [note0]);
});

test("collectRecursiveObjects - respects recurse depth", async () => {
  const note2 = new Note({
    id: new URL("https://example.com/notes/2"),
    replyTarget: new URL("https://example.com/notes/1"),
  });
  const note1 = new Note({
    id: new URL("https://example.com/notes/1"),
    replyTarget: new URL("https://example.com/notes/0"),
  });
  const note0 = new Note({
    id: new URL("https://example.com/notes/0"),
  });
  const objects = new Map<string, Note>([
    ["https://example.com/notes/1", note1],
    ["https://example.com/notes/0", note0],
  ]);
  const result = await collectRecursiveObjects(
    note2,
    "replyTarget",
    1,
    (url) => Promise.resolve(objects.get(url) ?? null),
    { suppressErrors: false },
  );
  assert.deepEqual(result, [note1]);
});

test("collectRecursiveObjects - stops on cycle", async () => {
  const note2 = new Note({
    id: new URL("https://example.com/notes/2"),
    replyTarget: new URL("https://example.com/notes/1"),
  });
  const note1 = new Note({
    id: new URL("https://example.com/notes/1"),
    replyTarget: new URL("https://example.com/notes/2"),
  });
  const objects = new Map<string, Note>([
    ["https://example.com/notes/1", note1],
    ["https://example.com/notes/2", note2],
  ]);
  const visited = new Set<string>();
  const result = await collectRecursiveObjects(
    note2,
    "replyTarget",
    10,
    (url) => Promise.resolve(objects.get(url) ?? null),
    { suppressErrors: false, visited },
  );
  assert.deepEqual(result, [note1]);
});

test("collectRecursiveObjects - throws when lookup fails", async () => {
  const note = new Note({
    id: new URL("https://example.com/notes/1"),
    replyTarget: new URL("https://example.com/notes/0"),
  });
  await assert.rejects(
    collectRecursiveObjects(
      note,
      "replyTarget",
      10,
      () => Promise.resolve(null),
      { suppressErrors: false },
    ),
    RecursiveLookupError,
  );
});

test("collectRecursiveObjects - suppresses errors in best-effort mode", async () => {
  const note = new Note({
    id: new URL("https://example.com/notes/1"),
    replyTarget: new URL("https://example.com/notes/0"),
  });
  const result = await collectRecursiveObjects(
    note,
    "replyTarget",
    10,
    () => Promise.resolve(null),
    { suppressErrors: true },
  );
  assert.deepEqual(result, []);
});

test("collectRecursiveObjects - suppress mode does not poison visited set", async () => {
  const note2 = new Note({
    id: new URL("https://example.com/notes/2"),
    replyTarget: new URL("https://example.com/notes/1"),
  });
  const visited = new Set<string>();
  const result = await collectRecursiveObjects(
    note2,
    "replyTarget",
    10,
    () => Promise.reject(new Error("temporary failure")),
    { suppressErrors: true, visited },
  );
  assert.deepEqual(result, []);
  assert.equal(visited.has("https://example.com/notes/1"), false);
});

test("toPresentationOrder - keeps order when reverse is false (default mode)", () => {
  assert.deepEqual(
    toPresentationOrder(
      ["https://example.com/1", "https://example.com/2"],
      false,
    ),
    ["https://example.com/1", "https://example.com/2"],
  );
});

test("toPresentationOrder - reverses order when reverse is true (default mode)", () => {
  assert.deepEqual(
    toPresentationOrder(
      ["https://example.com/1", "https://example.com/2"],
      true,
    ),
    ["https://example.com/2", "https://example.com/1"],
  );
});

test("toPresentationOrder - reverses recursive chain order when reverse is true", () => {
  assert.deepEqual(toPresentationOrder(["self", "parent", "root"], true), [
    "root",
    "parent",
    "self",
  ]);
});

test("toPresentationOrder - reverses traversed item order when reverse is true", () => {
  assert.deepEqual(toPresentationOrder(["item-1", "item-2", "item-3"], true), [
    "item-3",
    "item-2",
    "item-1",
  ]);
});

test("collectAsyncItems - collects items without error", async () => {
  async function* source() {
    yield 1;
    yield 2;
  }
  const result = await collectAsyncItems(source());
  assert.deepEqual(result.items, [1, 2]);
  assert.equal(result.error, undefined);
});

test("collectAsyncItems - keeps partial items when iteration fails", async () => {
  async function* source() {
    yield "first";
    throw new Error("boom");
  }
  const result = await collectAsyncItems(source());
  assert.deepEqual(result.items, ["first"]);
  assert.ok(result.error instanceof Error);
  assert.equal((result.error as Error).message, "boom");
});

class ExitSignal extends Error {
  code: number;
  constructor(code: number) {
    super(`Exited with code ${code}`);
    this.code = code;
  }
}

function createLookupRunCommand(
  overrides: Partial<Parameters<typeof runLookup>[0]>,
): Parameters<typeof runLookup>[0] {
  const baseCommand = {
    command: "lookup",
    urls: [],
    traverse: false,
    recurse: undefined,
    recurseDepth: undefined,
    suppressErrors: false,
    authorizedFetch: false,
    firstKnock: undefined,
    tunnelService: undefined,
    userAgent: "FedifyTest/1.0",
    gateways: [],
    allowPrivateAddress: true,
    timeout: undefined,
    reverse: false,
    format: "raw",
    jq: undefined,
    separator: { value: "----", explicit: false },
    output: undefined,
    debug: false,
    ignoreConfig: false,
    configPath: undefined,
  } satisfies Parameters<typeof runLookup>[0];
  return { ...baseCommand, ...overrides } as Parameters<typeof runLookup>[0];
}

async function runLookupAndCaptureExitCode(
  command: Parameters<typeof runLookup>[0],
  deps?: Parameters<typeof runLookup>[1],
): Promise<number | null> {
  try {
    await runLookup(command, {
      ...deps,
      exit: (code: number) => {
        throw new ExitSignal(code);
      },
    });
    return null;
  } catch (error) {
    if (error instanceof ExitSignal) return error.code;
    throw error;
  }
}

async function captureStderr<T>(
  callback: () => Promise<T>,
): Promise<{ result: T; stderr: string }> {
  const originalWrite = process.stderr.write;
  let stderr = "";
  process.stderr.write = ((
    chunk: string | Uint8Array,
    encodingOrCallback?: unknown,
    callback?: () => void,
  ) => {
    stderr += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString();
    if (typeof encodingOrCallback === "function") {
      encodingOrCallback();
    } else {
      callback?.();
    }
    return true;
  }) as typeof process.stderr.write;
  try {
    const result = await callback();
    return { result, stderr };
  } finally {
    process.stderr.write = originalWrite;
  }
}

test("printRecursiveLookupFailure - preserves timeout targets and authenticated hints", async () => {
  const target = "https://lookup.test/parent";
  const timeout = createDocumentLoaderTimeoutError();
  for (const recorded of [false, true]) {
    const failure = classifyRecursiveLookupFailure(
      new RecursiveLookupError(
        target,
        recorded ? { error: timeout, source: "object" } : undefined,
        { cause: timeout },
      ),
      recursiveFailureOptions,
    );
    const headlines: string[] = [];
    const { stderr } = await captureStderr(() => {
      printRecursiveLookupFailure(
        failure,
        {
          fail: (headline) => {
            headlines.push(headline);
          },
        },
        0.2,
      );
      return Promise.resolve();
    });
    assert.equal(headlines.length, 1);
    assert.match(headlines[0], /Request timed out after 0\.2 seconds/);
    if (recorded) assert.match(headlines[0], /for: .*lookup\.test\/parent/);
    else assert.equal(headlines[0], "Request timed out after 0.2 seconds.");
    assert.match(stderr, /--timeout/);
  }
  const failure = classifyRecursiveLookupFailure(
    new RecursiveLookupError(target, undefined, {
      cause: new Error("parse failed"),
    }),
    { ...recursiveFailureOptions, authorizedFetch: true },
  );
  const headlines: string[] = [];
  const { stderr } = await captureStderr(() => {
    printRecursiveLookupFailure(failure, {
      fail: (headline) => {
        headlines.push(headline);
      },
    });
    return Promise.resolve();
  });
  assert.deepEqual(headlines, ["Failed to recursively fetch object."]);
  assert.match(stderr, /--suppress-errors/);
  assert.doesNotMatch(stderr, /--authorized-fetch/);
});

test("runLookup - reports recorded recursive timeouts with the target", async () => {
  const testDir = getTestOutputDir("runlookup_recursive_timeout");
  const testFile = `${testDir}/out.jsonl`;
  await mkdir(testDir, { recursive: true });
  try {
    const rootUrl = "https://lookup.test/root";
    const target = "https://lookup.test/parent";
    const root = new Note({
      id: new URL(rootUrl),
      replyTarget: new URL(target),
    });
    const { result: exitCode, stderr } = await captureStderr(() =>
      runLookupAndCaptureExitCode(
        createLookupRunCommand({
          urls: [rootUrl],
          recurse: "replyTarget",
          recurseDepth: 20,
          timeout: 0.2,
          output: testFile,
        }),
        {
          lookupObject: (url) => {
            if (String(url) === rootUrl) return Promise.resolve(root);
            throw createDocumentLoaderTimeoutError();
          },
        },
      ),
    );
    assert.equal(exitCode, 1);
    assert.match(
      stderr,
      /Request timed out after 0\.2 seconds for: .*lookup\.test\/parent/,
    );
    assert.match(stderr, /--timeout/);
    assert.doesNotMatch(stderr, /--authorized-fetch/);
    assert.deepEqual(
      extractIdsFromRawOutput(await readFile(testFile, "utf8")),
      [rootUrl],
    );
  } finally {
    await rm(testDir, { recursive: true });
  }
});

test("runLookup - prints DNS guidance for a thrown recursive lookup failure", async () => {
  const testDir = "./test_output_runlookup_recursive_dns";
  await mkdir(testDir, { recursive: true });
  let stderr = "";
  const originalWrite = process.stderr.write;
  process.stderr.write = ((
    chunk: string | Uint8Array,
    callback?: () => void,
  ): boolean => {
    stderr += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString();
    callback?.();
    return true;
  }) as typeof process.stderr.write;
  try {
    const rootUrl = "https://lookup.test/root";
    const root = new Note({
      id: new URL(rootUrl),
      replyTarget: new URL("https://lookup.test/parent"),
    });
    const exitCode = await runLookupAndCaptureExitCode(
      createLookupRunCommand({
        urls: [rootUrl],
        recurse: "replyTarget",
        recurseDepth: 20,
        output: `${testDir}/out.jsonl`,
      }),
      {
        lookupObject: (url) => {
          if ((typeof url === "string" ? url : url.href) === rootUrl) {
            return Promise.resolve(root);
          }
          throw new UrlError("DNS lookup failed", { reason: "dns" });
        },
      },
    );
    assert.equal(exitCode, 1);
    assert.match(stderr, /Check the hostname and network connectivity/);
    assert.doesNotMatch(
      stderr,
      /--authorized-fetch|--allow-private-address|--suppress-errors/,
    );
  } finally {
    process.stderr.write = originalWrite;
    await rm(testDir, { recursive: true });
  }
});

test("runLookup - does not treat a DNS UrlError with a private-address message as private during traversal", async () => {
  let stderr = "";
  const originalWrite = process.stderr.write;
  process.stderr.write = ((
    chunk: string | Uint8Array,
    callback?: () => void,
  ): boolean => {
    stderr += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString();
    callback?.();
    return true;
  }) as typeof process.stderr.write;
  try {
    const exitCode = await runLookupAndCaptureExitCode(
      createLookupRunCommand({
        urls: ["https://lookup.test/collection"],
        traverse: true,
      }),
      {
        lookupObject: () =>
          Promise.resolve(
            new Collection({ id: new URL("https://lookup.test/collection") }),
          ),
        traverseCollection: () => {
          throw new UrlError("Invalid or private address", { reason: "dns" });
        },
      },
    );
    assert.equal(exitCode, 1);
    assert.match(stderr, /Could not resolve the host/);
    assert.doesNotMatch(stderr, /--allow-private-address|--authorized-fetch/);
  } finally {
    process.stderr.write = originalWrite;
  }
});

function extractIdsFromRawOutput(content: string): string[] {
  return [...content.matchAll(/"id"\s*:\s*"([^"]+)"/g)].map(
    (match) => match[1],
  );
}

async function withRecursiveLookupServer<T>(
  options: {
    replyContextPath?: string;
  },
  callback: (server: {
    rootUrl: URL;
    replyUrl: URL;
    requestedPaths: string[];
  }) => Promise<T>,
): Promise<T> {
  const requestedPaths: string[] = [];
  const server = serve({
    port: 0,
    hostname: "127.0.0.1",
    silent: true,
    fetch(request) {
      const requestUrl = new URL(request.url);
      const rootUrl = new URL("/notes/1", requestUrl.origin);
      const replyUrl = new URL("/notes/0", requestUrl.origin);
      const replyContextUrl =
        options.replyContextPath == null
          ? undefined
          : new URL(options.replyContextPath, requestUrl.origin);
      requestedPaths.push(requestUrl.pathname);

      let body: unknown;
      if (requestUrl.pathname === rootUrl.pathname) {
        body = {
          "@context": "https://www.w3.org/ns/activitystreams",
          id: rootUrl.href,
          type: "Note",
          content: "root",
          inReplyTo: replyUrl.href,
        };
      } else if (requestUrl.pathname === replyUrl.pathname) {
        body = {
          "@context":
            replyContextUrl == null
              ? "https://www.w3.org/ns/activitystreams"
              : ["https://www.w3.org/ns/activitystreams", replyContextUrl.href],
          id: replyUrl.href,
          type: "Note",
          content: "reply",
          ...(replyContextUrl == null ? {} : { fedifyTest: "value" }),
        };
      } else if (
        replyContextUrl != null &&
        requestUrl.pathname === replyContextUrl.pathname
      ) {
        body = {
          "@context": {
            fedifyTest: "https://fedify.dev/ns/test#fedifyTest",
          },
        };
      } else {
        return new Response(null, { status: 404 });
      }

      return Response.json(body, {
        headers: {
          "Content-Type": "application/activity+json",
        },
      });
    },
  });

  await server.ready();
  assert.ok(server.url != null);
  const origin = new URL(server.url).origin;
  try {
    return await callback({
      rootUrl: new URL("/notes/1", origin),
      replyUrl: new URL("/notes/0", origin),
      requestedPaths,
    });
  } finally {
    await server.close(true);
  }
}

test("runLookup - rejects recursive private targets by default", async () => {
  const testDir = getTestOutputDir("runlookup_recurse_private_default");
  const testFile = `${testDir}/out.jsonl`;
  await mkdir(testDir, { recursive: true });
  try {
    await withRecursiveLookupServer({}, async ({ rootUrl, requestedPaths }) => {
      const { result: exitCode, stderr } = await captureStderr(() =>
        runLookupAndCaptureExitCode(
          createLookupRunCommand({
            urls: [rootUrl.href],
            recurse: "replyTarget",
            recurseDepth: 20,
            allowPrivateAddress: false,
            output: testFile,
          }),
        ),
      );
      assert.equal(exitCode, 1);
      assert.deepEqual(requestedPaths, ["/notes/1"]);
      assert.match(stderr, /--allow-private-address/);

      const content = await readFile(testFile, "utf8");
      assert.deepEqual(extractIdsFromRawOutput(content), [rootUrl.href]);
    });
  } finally {
    await rm(testDir, { recursive: true });
  }
});

test("runLookup - allows recursive private targets with allowPrivateAddress", async () => {
  const testDir = getTestOutputDir("runlookup_recurse_private_allowed");
  const testFile = `${testDir}/out.jsonl`;
  await mkdir(testDir, { recursive: true });
  try {
    await withRecursiveLookupServer(
      {},
      async ({ rootUrl, replyUrl, requestedPaths }) => {
        const exitCode = await runLookupAndCaptureExitCode(
          createLookupRunCommand({
            urls: [rootUrl.href],
            recurse: "replyTarget",
            recurseDepth: 20,
            allowPrivateAddress: true,
            output: testFile,
          }),
        );
        assert.equal(exitCode, 0);
        assert.deepEqual(requestedPaths, ["/notes/1", "/notes/0"]);

        const content = await readFile(testFile, "utf8");
        assert.deepEqual(extractIdsFromRawOutput(content), [
          rootUrl.href,
          replyUrl.href,
        ]);
      },
    );
  } finally {
    await rm(testDir, { recursive: true });
  }
});

test("runLookup - keeps recursive private contexts blocked", async () => {
  const testDir = getTestOutputDir("runlookup_recurse_private_context");
  const testFile = `${testDir}/out.jsonl`;
  await mkdir(testDir, { recursive: true });
  try {
    await withRecursiveLookupServer(
      { replyContextPath: "/contexts/reply" },
      async ({ rootUrl, requestedPaths }) => {
        const { result: exitCode, stderr } = await captureStderr(() =>
          runLookupAndCaptureExitCode(
            createLookupRunCommand({
              urls: [rootUrl.href],
              recurse: "replyTarget",
              recurseDepth: 20,
              allowPrivateAddress: true,
              output: testFile,
            }),
          ),
        );
        assert.equal(exitCode, 1);
        assert.deepEqual(requestedPaths, ["/notes/1", "/notes/0"]);
        assert.match(
          stderr,
          /Recursive JSON-LD context URL .* is always blocked/,
        );

        const content = await readFile(testFile, "utf8");
        assert.deepEqual(extractIdsFromRawOutput(content), [rootUrl.href]);
      },
    );
  } finally {
    await rm(testDir, { recursive: true });
  }
});

test("runLookup - suppresses private context failures in either presentation order", async () => {
  for (const reverse of [false, true]) {
    const testDir = getTestOutputDir(
      `runlookup_private_context_suppressed_${reverse}`,
    );
    const testFile = `${testDir}/out.jsonl`;
    await mkdir(testDir, { recursive: true });
    try {
      await withRecursiveLookupServer(
        { replyContextPath: "/contexts/reply" },
        async ({ rootUrl, requestedPaths }) => {
          const { result: exitCode, stderr } = await captureStderr(() =>
            runLookupAndCaptureExitCode(
              createLookupRunCommand({
                urls: [rootUrl.href],
                recurse: "replyTarget",
                recurseDepth: 20,
                allowPrivateAddress: true,
                suppressErrors: true,
                reverse,
                output: testFile,
              }),
            ),
          );
          assert.equal(exitCode, 0);
          assert.deepEqual(requestedPaths, ["/notes/1", "/notes/0"]);
          assert.doesNotMatch(stderr, /always blocked|--authorized-fetch/);
          assert.deepEqual(
            extractIdsFromRawOutput(await readFile(testFile, "utf8")),
            [rootUrl.href],
          );
        },
      );
    } finally {
      await rm(testDir, { recursive: true });
    }
  }
});

test("runLookup - reverses output order in default multi-input mode", async () => {
  const testDir = getTestOutputDir("runlookup_default_reverse");
  const testFile = `${testDir}/out.jsonl`;
  await mkdir(testDir, { recursive: true });
  try {
    const objects = new Map([
      [
        "u1",
        new Note({
          id: new URL("https://example.com/notes/1"),
          content: "one",
        }),
      ],
      [
        "u2",
        new Note({
          id: new URL("https://example.com/notes/2"),
          content: "two",
        }),
      ],
      [
        "u3",
        new Note({
          id: new URL("https://example.com/notes/3"),
          content: "three",
        }),
      ],
    ]);
    const exitCode = await runLookupAndCaptureExitCode(
      createLookupRunCommand({
        urls: ["u1", "u2", "u3"],
        reverse: true,
        output: testFile,
      }),
      {
        lookupObject: (url) =>
          Promise.resolve(
            objects.get(typeof url === "string" ? url : url.href) ?? null,
          ),
        traverseCollection: () => {
          throw new Error("not used");
        },
      },
    );
    assert.equal(exitCode, null);
    const content = await readFile(testFile, "utf8");
    assert.deepEqual(extractIdsFromRawOutput(content), [
      "https://example.com/notes/3",
      "https://example.com/notes/2",
      "https://example.com/notes/1",
    ]);
  } finally {
    await rm(testDir, { recursive: true });
  }
});

test("runLookup - reverses output order in recurse mode", async () => {
  const testDir = getTestOutputDir("runlookup_recurse_reverse");
  const testFile = `${testDir}/out.jsonl`;
  await mkdir(testDir, { recursive: true });
  try {
    const u1 = "https://lookup.test/u1";
    const u2 = "https://lookup.test/u2";
    const u3 = "https://lookup.test/u3";
    const objects = new Map([
      [
        u1,
        new Note({
          id: new URL("https://example.com/notes/1"),
          content: "one",
        }),
      ],
      [
        u2,
        new Note({
          id: new URL("https://example.com/notes/2"),
          replyTarget: new URL(u1),
          content: "two",
        }),
      ],
      [
        u3,
        new Note({
          id: new URL("https://example.com/notes/3"),
          replyTarget: new URL(u2),
          content: "three",
        }),
      ],
    ]);
    const exitCode = await runLookupAndCaptureExitCode(
      createLookupRunCommand({
        urls: [u3],
        recurse: "replyTarget",
        recurseDepth: 20,
        reverse: true,
        output: testFile,
      }),
      {
        lookupObject: (url) =>
          Promise.resolve(
            objects.get(typeof url === "string" ? url : url.href) ?? null,
          ),
        traverseCollection: () => {
          throw new Error("not used");
        },
      },
    );
    assert.equal(exitCode, 0);
    const content = await readFile(testFile, "utf8");
    assert.deepEqual(extractIdsFromRawOutput(content), [
      "https://example.com/notes/1",
      "https://example.com/notes/2",
      "https://example.com/notes/3",
    ]);
  } finally {
    await rm(testDir, { recursive: true });
  }
});

test("runLookup - reverses output order in traverse mode", async () => {
  const testDir = getTestOutputDir("runlookup_traverse_reverse");
  const testFile = `${testDir}/out.jsonl`;
  await mkdir(testDir, { recursive: true });
  try {
    const collection = new Collection({
      id: new URL("https://example.com/collection"),
    });
    const items = [
      new Note({ id: new URL("https://example.com/items/1"), content: "one" }),
      new Note({ id: new URL("https://example.com/items/2"), content: "two" }),
      new Note({
        id: new URL("https://example.com/items/3"),
        content: "three",
      }),
    ];
    const exitCode = await runLookupAndCaptureExitCode(
      createLookupRunCommand({
        urls: ["collection-url"],
        traverse: true,
        reverse: true,
        output: testFile,
      }),
      {
        lookupObject: (url) =>
          Promise.resolve(url === "collection-url" ? collection : null),
        async *traverseCollection() {
          for (const item of items) yield item;
        },
      },
    );
    assert.equal(exitCode, 0);
    const content = await readFile(testFile, "utf8");
    assert.deepEqual(extractIdsFromRawOutput(content), [
      "https://example.com/items/3",
      "https://example.com/items/2",
      "https://example.com/items/1",
    ]);
  } finally {
    await rm(testDir, { recursive: true });
  }
});

test("runLookup - emits reversed partial items on traverse reverse failure", async () => {
  const testDir = getTestOutputDir(
    "runlookup_traverse_reverse_partial_failure",
  );
  const testFile = `${testDir}/out.jsonl`;
  await mkdir(testDir, { recursive: true });
  try {
    const collection = new Collection({
      id: new URL("https://example.com/collection"),
    });
    const item1 = new Note({
      id: new URL("https://example.com/items/1"),
      content: "one",
    });
    const item2 = new Note({
      id: new URL("https://example.com/items/2"),
      content: "two",
    });
    const exitCode = await runLookupAndCaptureExitCode(
      createLookupRunCommand({
        urls: ["collection-url"],
        traverse: true,
        reverse: true,
        output: testFile,
      }),
      {
        lookupObject: (url) =>
          Promise.resolve(
            (typeof url === "string" ? url : url.href) === "collection-url"
              ? collection
              : null,
          ),
        async *traverseCollection() {
          yield item1;
          yield item2;
          throw new Error("traversal failed");
        },
      },
    );
    assert.equal(exitCode, 1);
    const content = await readFile(testFile, "utf8");
    assert.deepEqual(extractIdsFromRawOutput(content), [
      "https://example.com/items/2",
      "https://example.com/items/1",
    ]);
  } finally {
    await rm(testDir, { recursive: true });
  }
});

test("runLookup - writes separators between adjacent traversed items", async () => {
  const testDir = getTestOutputDir("runlookup_traverse_separator");
  const testFile = `${testDir}/out.jsonl`;
  const separator = "<SEP>";
  await mkdir(testDir, { recursive: true });
  try {
    const collectionA = new Collection({
      id: new URL("https://example.com/collections/a"),
    });
    const collectionB = new Collection({
      id: new URL("https://example.com/collections/b"),
    });
    const a1 = new Note({
      id: new URL("https://example.com/items/a1"),
      content: "a1",
    });
    const a2 = new Note({
      id: new URL("https://example.com/items/a2"),
      content: "a2",
    });
    const b1 = new Note({
      id: new URL("https://example.com/items/b1"),
      content: "b1",
    });
    const exitCode = await runLookupAndCaptureExitCode(
      createLookupRunCommand({
        urls: ["collection-a", "collection-b"],
        traverse: true,
        separator: { value: separator, explicit: true },
        output: testFile,
      }),
      {
        lookupObject: (url) => {
          const key = typeof url === "string" ? url : url.href;
          if (key === "collection-a") return Promise.resolve(collectionA);
          if (key === "collection-b") return Promise.resolve(collectionB);
          return Promise.resolve(null);
        },
        async *traverseCollection(collection) {
          if (collection === collectionA) {
            yield a1;
            yield a2;
          } else if (collection === collectionB) {
            yield b1;
          }
        },
      },
    );
    assert.equal(exitCode, 0);
    const content = await readFile(testFile, "utf8");
    assert.deepEqual(extractIdsFromRawOutput(content), [
      "https://example.com/items/a1",
      "https://example.com/items/a2",
      "https://example.com/items/b1",
    ]);
    assert.equal(content.split(`${separator}\n`).length - 1, 2);
  } finally {
    await rm(testDir, { recursive: true });
  }
});

test("runLookup - writes separators between adjacent traversed items in reverse mode", async () => {
  const testDir = getTestOutputDir("runlookup_traverse_separator_reverse");
  const testFile = `${testDir}/out.jsonl`;
  const separator = "<SEP>";
  await mkdir(testDir, { recursive: true });
  try {
    const collectionA = new Collection({
      id: new URL("https://example.com/collections/a"),
    });
    const collectionB = new Collection({
      id: new URL("https://example.com/collections/b"),
    });
    const a1 = new Note({
      id: new URL("https://example.com/items/a1"),
      content: "a1",
    });
    const a2 = new Note({
      id: new URL("https://example.com/items/a2"),
      content: "a2",
    });
    const b1 = new Note({
      id: new URL("https://example.com/items/b1"),
      content: "b1",
    });
    const exitCode = await runLookupAndCaptureExitCode(
      createLookupRunCommand({
        urls: ["collection-a", "collection-b"],
        traverse: true,
        reverse: true,
        separator: { value: separator, explicit: true },
        output: testFile,
      }),
      {
        lookupObject: (url) => {
          const key = typeof url === "string" ? url : url.href;
          if (key === "collection-a") return Promise.resolve(collectionA);
          if (key === "collection-b") return Promise.resolve(collectionB);
          return Promise.resolve(null);
        },
        async *traverseCollection(collection) {
          if (collection === collectionA) {
            yield a1;
            yield a2;
          } else if (collection === collectionB) {
            yield b1;
          }
        },
      },
    );
    assert.equal(exitCode, 0);
    const content = await readFile(testFile, "utf8");
    assert.deepEqual(extractIdsFromRawOutput(content), [
      "https://example.com/items/a2",
      "https://example.com/items/a1",
      "https://example.com/items/b1",
    ]);
    assert.equal(content.split(`${separator}\n`).length - 1, 2);
  } finally {
    await rm(testDir, { recursive: true });
  }
});

test("runLookup - emits root object on recurse reverse failure", async () => {
  const testDir = getTestOutputDir("runlookup_recurse_reverse_partial_failure");
  const testFile = `${testDir}/out.jsonl`;
  await mkdir(testDir, { recursive: true });
  try {
    const u3 = "https://lookup.test/u3";
    const root = new Note({
      id: new URL("https://example.com/notes/3"),
      replyTarget: new URL("https://lookup.test/u2"),
      content: "three",
    });
    const exitCode = await runLookupAndCaptureExitCode(
      createLookupRunCommand({
        urls: [u3],
        recurse: "replyTarget",
        recurseDepth: 20,
        reverse: true,
        output: testFile,
      }),
      {
        lookupObject: (url) => {
          const key = typeof url === "string" ? url : url.href;
          if (key === u3) return Promise.resolve(root);
          throw new Error("recursive lookup failed");
        },
        traverseCollection: () => {
          throw new Error("not used");
        },
      },
    );
    assert.equal(exitCode, 1);
    const content = await readFile(testFile, "utf8");
    assert.deepEqual(extractIdsFromRawOutput(content), [
      "https://example.com/notes/3",
    ]);
  } finally {
    await rm(testDir, { recursive: true });
  }
});

test("runLookup - times out a stalled request with --timeout", async () => {
  let release: () => void = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  const server = serve({
    port: 0,
    hostname: "127.0.0.1",
    silent: true,
    async fetch() {
      await released;
      return new Response(null, { status: 404 });
    },
  });
  await server.ready();
  assert.ok(server.url != null);
  const url = new URL("/stalled", server.url).href;
  try {
    const { result: exitCode, stderr } = await captureStderr(() =>
      runLookupAndCaptureExitCode(
        createLookupRunCommand({ urls: [url], timeout: 0.2 }),
      ),
    );
    assert.equal(exitCode, 1);
    assert.match(stderr, /Request timed out after 0\.2 seconds/);
  } finally {
    release();
    await server.close(true);
  }
});

test("lookupCommand - parses --jq and --jq-raw", () => {
  const parseArgs = (...args: string[]) =>
    parse(lookupCommand, ["lookup", ...args, "https://example.com/notes/1"]);
  for (const [args, mode, expression] of [
    [["--jq", ".id"], "json", ".id"],
    [["--jq=--help"], "json", "--help"],
    [["--jq-raw", ".id"], "raw", ".id"],
    [["-Q", ".id"], "raw", ".id"],
    [["-Q", "-1"], "raw", "-1"],
    [["-rQ", ""], "raw", ""],
  ] as const) {
    const result = parseArgs(...args);
    assert.ok(result.success, args.join(" "));
    assert.deepEqual(result.value.jq, { mode, expression });
  }
  const none = parseArgs("-r");
  assert.ok(none.success);
  assert.strictEqual(none.value.jq, undefined);
  assert.ok(!parseArgs("--jq", ".id", "-Q", ".id").success);
  assert.ok(!parseArgs("--jq", ".id", "--jq", ".id").success);
  assert.ok(!parseArgs("-Q", ".id", "--jq-raw", ".id").success);
});

test("lookupCommand - tells where the separator came from", async () => {
  const url = "https://example.com/notes/1";
  const config = { lookup: { separator: "====" } };
  for (const [args, settings, separator] of [
    [[], {}, { value: "----", explicit: false }],
    [[], config, { value: "====", explicit: false }],
    [["-s", "----"], {}, { value: "----", explicit: true }],
    [["-s", ""], config, { value: "", explicit: true }],
  ] as const) {
    const result = await parseWithConfig(
      lookupCommand,
      ["lookup", ...args, url],
      settings,
    );
    assert.ok(result.success);
    assert.deepEqual(result.value.separator, separator);
  }
});

function createJqNote(name: string, values: Record<string, unknown> = {}) {
  return new Note({
    id: new URL(`https://example.com/${name}`),
    content: name,
    ...values,
  });
}

/**
 * Looks up the given objects, whose URLs are their names, with a jq filter.
 * @returns The exit code, or 0 if the command returned; the content of the
 *          output file, or `null` if it does not exist; and stderr.
 */
async function lookupWithJq(
  expression: string,
  objects: Record<string, APObject | null>,
  overrides: Partial<Parameters<typeof runLookup>[0]> = {},
  deps: Parameters<typeof runLookup>[1] = {},
  existing?: string,
): Promise<{ code: number; output: string | null; stderr: string }> {
  const dir = await mkdtemp(join(tmpdir(), "fedify-lookup-jq-"));
  const output = join(dir, "output");
  try {
    if (existing != null) await writeFile(output, existing);
    const { result: code, stderr } = await captureStderr(() =>
      runLookupAndCaptureExitCode(
        createLookupRunCommand({
          urls: Object.keys(objects),
          jq: { mode: "raw", expression },
          output,
          ...overrides,
        }),
        {
          lookupObject: (url) =>
            Promise.resolve(
              objects[
                (typeof url === "string" ? url : url.href).replace(
                  "https://example.com/",
                  "",
                )
              ] ?? null,
            ),
          ...deps,
        },
      ),
    );
    let content: string | null = null;
    try {
      content = await readFile(output, "utf8");
    } catch {
      // The file does not exist.
    }
    return { code: code ?? 0, output: content, stderr };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Yields the given items, and then throws the error, if any. */
function traverseItems(
  items: readonly (APObject | Link)[],
  error?: Error,
): Parameters<typeof runLookup>[1] {
  return {
    async *traverseCollection() {
      yield* items;
      if (error != null) throw error;
    },
  };
}

test("runLookup - applies a filter to the selected representation", async () => {
  const note = createJqNote("a");
  for (const [format, expression] of [
    ["raw", ".id"],
    ["compact", ".id"],
    ["expand", '.[0]["@id"]'],
  ] as const) {
    const { code, output } = await lookupWithJq(
      expression,
      { a: note },
      { format },
    );
    assert.equal(code, 0);
    assert.equal(output, "https://example.com/a\n", format);
  }
  const { output } = await lookupWithJq(
    ".id, 1, empty",
    { a: note },
    { jq: { mode: "json", expression: ".id, 1, empty" } },
  );
  assert.equal(output, '"https://example.com/a"\n1\n');
});

test("runLookup - accepts a JSON-LD format from the configuration", async () => {
  const url = "a";
  const parsed = await parseWithConfig(
    lookupCommand,
    ["lookup", "--jq", ".id", url],
    { lookup: { defaultFormat: "compact" } },
  );
  assert.ok(parsed.success);
  const { code, output } = await lookupWithJq(
    ".id",
    { a: createJqNote("a") },
    { format: parsed.value.format },
  );
  assert.equal(code, 0);
  assert.equal(output, "https://example.com/a\n");
});

test("runLookup - rejects filters that cannot be used before any request", async () => {
  const unreachable = (): never => assert.fail("The lookup has started.");
  for (const [overrides, deps, expected] of [
    [
      { format: "default" },
      {},
      /`-Q`\/`--jq-raw` requires a JSON-LD output format: `-r`\/`--raw`/,
    ],
    [
      { format: "default", jq: { mode: "json", expression: "." } },
      {},
      /`--jq` requires a JSON-LD output format/,
    ],
    [
      { jq: { mode: "json", expression: ".foo[" } },
      {},
      /Error: Invalid jq filter\.\n {2}jq: error: syntax error[^\n]*\n {2}/,
    ],
    [
      {},
      {
        loadJqFilter: () =>
          Promise.reject(new JqFilterError("load", "no\x1b\nWebAssembly")),
      },
      /Error: Failed to load the jq engine\.\n {2}no\\x1b\n {2}WebAssembly\n$/,
    ],
  ] as const) {
    const { code, output, stderr } = await lookupWithJq(
      ".",
      { a: createJqNote("a") },
      { authorizedFetch: true, ...overrides },
      {
        lookupObject: unreachable,
        getDocumentLoader: unreachable,
        ...deps,
      },
      "existing",
    );
    assert.equal(code, 1);
    assert.equal(output, "existing");
    assert.match(stderr, expected);
    // Nor has the spinner started.
    assert.doesNotMatch(stderr, /Looking up/);
  }
});

test("runLookup - prints filter results in the order of objects", async () => {
  const a = createJqNote("a", {
    replyTarget: new URL("https://example.com/b"),
  });
  const b = createJqNote("b", {
    replyTarget: new URL("https://example.com/c"),
  });
  const c = createJqNote("c");
  const collection = new Collection({});
  // "b" has no results.
  const expression =
    'if .content == "b" then empty else .content, .content + "2" end';
  for (const [objects, overrides, deps] of [
    [{ a, b, c }, {}, {}],
    [{ a, b, c }, { urls: ["a"], recurse: "replyTarget", recurseDepth: 5 }, {}],
    [{ list: collection }, { traverse: true }, traverseItems([a, b, c])],
  ] as const) {
    for (const [separator, reverse, expected] of [
      [{ value: "====", explicit: false }, false, "a\na2\nc\nc2\n"],
      [{ value: "====", explicit: false }, true, "c\nc2\na\na2\n"],
      [{ value: "====", explicit: true }, false, "a\na2\n====\nc\nc2\n"],
      [{ value: "====", explicit: true }, true, "c\nc2\n====\na\na2\n"],
      [{ value: "", explicit: true }, false, "a\na2\n\nc\nc2\n"],
    ] as const) {
      const { code, output, stderr } = await lookupWithJq(
        expression,
        objects,
        { ...overrides, separator, reverse } as Partial<
          Parameters<typeof runLookup>[0]
        >,
        deps,
      );
      assert.equal(code, 0, stderr);
      assert.equal(output, expected);
    }
  }
});

test("runLookup - separates filter results across collections and chains", async () => {
  const separator = { value: "====", explicit: true };
  const expected = "a\n====\nb\n====\na\n====\nb\n";
  const a = createJqNote("a", {
    replyTarget: new URL("https://example.com/b"),
  });
  const b = createJqNote("b");
  const traversed = await lookupWithJq(
    ".content",
    { x: new Collection({}), y: new Collection({}) },
    { traverse: true, separator },
    traverseItems([a, b]),
  );
  assert.equal(traversed.output, expected);
  const recursed = await lookupWithJq(
    ".content",
    { a, b },
    { urls: ["a", "a"], recurse: "replyTarget", recurseDepth: 5, separator },
  );
  assert.equal(recursed.output, expected);
});

test("runLookup - stops at the first filter failure", async () => {
  const a = createJqNote("a", {
    replyTarget: new URL("https://example.com/b"),
  });
  const b = createJqNote("b", {
    replyTarget: new URL("https://example.com/c"),
  });
  const c = createJqNote("c");
  const expression =
    '.content, (if .content == "b" then .content | .x else empty end)';
  for (const suppressErrors of [false, true]) {
    for (const [objects, overrides, deps] of [
      [{ a, b, c }, {}, {}],
      [
        { a, b, c },
        { urls: ["a"], recurse: "replyTarget", recurseDepth: 5 },
        {},
      ],
      [
        { list: new Collection({}) },
        { traverse: true },
        traverseItems([a, b, c]),
      ],
    ] as const) {
      for (const reverse of [false, true]) {
        const { code, output, stderr } = await lookupWithJq(
          expression,
          objects,
          { ...overrides, reverse, suppressErrors } as Partial<
            Parameters<typeof runLookup>[0]
          >,
          deps,
        );
        assert.equal(code, 1);
        assert.equal(output, reverse ? "c\nb\n" : "a\nb\n");
        assert.match(
          stderr,
          /Failed to apply the jq filter to https:\/\/example\.com\/b\.\n {2}jq: error [^\n]*Cannot index string/,
        );
        assert.equal(stderr.split("Cannot index string").length, 2);
        assert.doesNotMatch(stderr, /Failed to write output/);
      }
    }
  }
});

test("runLookup - keeps preceding results if the jq engine aborts", async () => {
  let calls = 0;
  const { code, output, stderr } = await lookupWithJq(
    ".",
    { a: createJqNote("a"), b: createJqNote("b") },
    {},
    {
      loadJqFilter: () =>
        Promise.resolve({
          apply: () =>
            calls++ < 1
              ? { output: "first\n", messages: "" }
              : { output: "", messages: "", failure: "Aborted()" },
        }),
    },
  );
  assert.equal(code, 1);
  assert.equal(output, "first\n");
  assert.match(
    stderr,
    /filter to https:\/\/example\.com\/b\.\n {2}Aborted\(\)\n/,
  );
});

test("runLookup - reports filter failures along with lookup failures", async () => {
  // The object is printed after the rest of the chain cannot be fetched.
  const recursed = await lookupWithJq(
    "error",
    {
      a: createJqNote("a", {
        replyTarget: new URL("https://example.com/missing"),
      }),
    },
    { recurse: "replyTarget", recurseDepth: 5, reverse: true },
  );
  assert.equal(recursed.code, 1);
  assert.match(recursed.stderr, /Failed to apply the jq filter/);
  assert.doesNotMatch(recursed.stderr, /Failed to recursively fetch/);

  const traversed = await lookupWithJq(
    ".content",
    { list: new Collection({}) },
    { traverse: true, reverse: true },
    traverseItems([createJqNote("a"), createJqNote("b")], new Error("boom")),
  );
  assert.equal(traversed.code, 1);
  assert.equal(traversed.output, "b\na\n");
  assert.match(traversed.stderr, /Failed to complete the traversal/);
  assert.doesNotMatch(traversed.stderr, /jq filter/);
});

test("runLookup - identifies the object that a filter failed on", async () => {
  const did = "did:key:z6MkrJVnaZkeFzdQyMZu1cgjg7k1pZZ6pvBQ7XJPt4swbTQ2";
  for (const [item, expected] of [
    [
      new Note({ id: new URL(`ap+ef61://${encodeURIComponent(did)}/note`) }),
      `Failed to apply the jq filter to ap+ef61://${did}/note.\n`,
    ],
    [new Note({}), "Failed to apply the jq filter.\n"],
    [
      new Link({ id: new URL("https://example.com/link") }),
      "Failed to apply the jq filter to https://example.com/link.\n",
    ],
    [new Link({}), "Failed to apply the jq filter.\n"],
  ] as const) {
    const { code, stderr } = await lookupWithJq(
      '"a\\u001b[2J\\r\\n✔ Forged\\t!" | halt_error',
      { list: new Collection({}) },
      { traverse: true },
      traverseItems([item]),
    );
    assert.equal(code, 1);
    assert.ok(stderr.includes(expected), stderr);
    assert.ok(stderr.includes("\n  a\\x1b[2J\\x0d\n  ✔ Forged\t!\n"), stderr);
  }
});

test("runLookup - prints messages of a successful filter", async () => {
  for (const [expression, output, message] of [
    [
      '.content | debug("a\\u001b\\nb")',
      "a\n",
      '  ["DEBUG:","a\\u001b\\nb"]\n',
    ],
    ['"a\\u009b\\nb" | stderr | empty', "", "  a\\x9b\n  b\n"],
    ['"bye\\n" | halt_error(0)', "", "  bye\n"],
  ] as const) {
    const result = await lookupWithJq(expression, { a: createJqNote("a") });
    assert.equal(result.code, 0);
    assert.equal(result.output, output);
    assert.ok(result.stderr.includes(message), result.stderr);
    assert.doesNotMatch(result.stderr, /jq filter/);
  }
});

test("runLookup - opens the output file only for results or success", async () => {
  const a = createJqNote("a", {
    replyTarget: new URL("https://example.com/missing"),
  });
  const recurse = { recurse: "replyTarget", recurseDepth: 5 } as const;
  const list = { list: new Collection({}) };
  const timeout = traverseItems([
    Object.assign(createJqNote("slow"), {
      toJsonLd: () => Promise.reject(createDocumentLoaderTimeoutError()),
    }),
  ]);
  for (const [name, expression, objects, overrides, deps, code, output] of [
    ["success", "empty", { a }, {}, {}, 0, ""],
    ["empty string", '""', { a }, {}, {}, 0, "\n"],
    [
      "empty collection",
      ".",
      list,
      { traverse: true },
      traverseItems([]),
      0,
      "",
    ],
    ["filter failure", "error", { a }, {}, {}, 1, "existing"],
    ["lookup failure", "empty", { a, b: null }, {}, {}, 1, "existing"],
    ["partial lookup failure", ".content", { a, b: null }, {}, {}, 1, "a\n"],
    ["recursion failure", "empty", { a }, recurse, {}, 1, "existing"],
    [
      "suppressed recursion failure",
      "empty",
      { a },
      { ...recurse, suppressErrors: true },
      {},
      0,
      "",
    ],
    [
      "suppressed recursion failure with results",
      ".content",
      { a },
      { ...recurse, suppressErrors: true },
      {},
      0,
      "a\n",
    ],
    [
      "traversal failure",
      "empty",
      list,
      { traverse: true },
      traverseItems([a], new Error("boom")),
      1,
      "existing",
    ],
    [
      "suppressed serialization timeout",
      ".",
      list,
      { traverse: true, suppressErrors: true },
      timeout,
      1,
      "existing",
    ],
  ] as const) {
    const result = await lookupWithJq(
      expression,
      objects as Record<string, APObject | null>,
      overrides as Partial<Parameters<typeof runLookup>[0]>,
      deps,
      "existing",
    );
    assert.equal(result.code, code, `${name}: ${result.stderr}`);
    assert.equal(result.output, output, name);
  }
});

test("runLookup - reports an output file that cannot be opened", async () => {
  const dir = await mkdtemp(join(tmpdir(), "fedify-lookup-jq-"));
  try {
    for (const [expression, overrides, message] of [
      ["empty", {}, "Failed to finalize output."],
      ["empty", { traverse: true }, "Failed to finalize output."],
      [".content", {}, "Failed to write output."],
    ] as const) {
      const note = createJqNote("a");
      const { code, stderr } = await lookupWithJq(
        expression,
        { x: "traverse" in overrides ? new Collection({}) : note },
        { ...overrides, output: join(dir, "missing", "output") },
        traverseItems([note]),
      );
      assert.equal(code, 1);
      assert.equal(stderr.split(message).length, 2, stderr);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("runLookup - serializes filtered objects with their own context loaders", async () => {
  // A private URL, which only the loader for the first object may load.
  const server = createServer((_, res) => {
    res.setHeader("Content-Type", "application/ld+json");
    res.end('{"@context":{}}');
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  try {
    const { port } = server.address() as AddressInfo;
    const url = `http://127.0.0.1:${port}/context`;
    const failures: Record<string, unknown> = {};
    const spyOn = (name: string, note: Note) =>
      Object.assign(note, {
        async toJsonLd(options?: { contextLoader?: DocumentLoader }) {
          try {
            await options!.contextLoader!(url);
            failures[name] = null;
          } catch (error) {
            failures[name] = error;
          }
          return { content: name };
        },
      });
    const { code, output } = await lookupWithJq(
      ".content",
      {
        a: spyOn(
          "a",
          createJqNote("a", { replyTarget: new URL("https://example.com/b") }),
        ),
        b: spyOn("b", createJqNote("b")),
      },
      { urls: ["a"], recurse: "replyTarget", recurseDepth: 5 },
    );
    assert.equal(code, 0);
    assert.equal(output, "a\nb\n");
    assert.equal(failures.a, null);
    assert.ok(failures.b instanceof UrlError);
  } finally {
    await new Promise((resolve) => {
      server.close(resolve);
      server.closeAllConnections();
    });
  }
});

test("lookupCommand - describes how filters affect the separator", () => {
  const page = getDocPageSync(lookupCommand, ["lookup"]);
  assert.ok(page != null);
  const help = formatDocPage("fedify", page, { colors: false, maxWidth: 1000 });
  const line = help.split("\n").find((line) => /^ *-s, --separator/.test(line));
  assert.match(line ?? "", /default: ----/);
  assert.match(line ?? "", /With `--jq` or `--jq-raw`, no separator/);
});
