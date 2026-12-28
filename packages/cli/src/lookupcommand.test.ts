import { test } from "@fedify/fixture";
import { deepStrictEqual, equal, match, ok } from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

// Deno's global, declared structurally so that this test does not depend on
// Deno's ambient types.  It is only accessed after checking that it exists.
declare const Deno: {
  execPath(): string;
  readonly Command: new (
    command: string,
    options: {
      readonly args: string[];
      readonly stdout: "piped";
      readonly stderr: "piped";
    },
  ) => { output(): Promise<{ readonly stdout: Uint8Array }> };
};

// Keep Deno's dependency cache separate from each child's isolated CLI cache.
const denoDir =
  "Deno" in globalThis
    ? (JSON.parse(
        new TextDecoder().decode(
          (
            await new Deno.Command(Deno.execPath(), {
              args: ["info", "--json"],
              stdout: "piped",
              stderr: "piped",
            }).output()
          ).stdout,
        ),
      ).denoDir as string)
    : undefined;

const packageDir = fileURLToPath(new URL("../", import.meta.url));

async function runLookup(
  args: string[],
  nodePreload?: string,
  logFile?: string,
  options: {
    /** Global options, which precede the command name. */
    readonly globalArgs?: readonly string[];
    /** The content of the configuration file.  No configuration by default. */
    readonly config?: string;
    /** Environment variables to set, or to unset if `undefined`. */
    readonly env?: Record<string, string | undefined>;
    /** How long to leave stderr unread, in milliseconds. */
    readonly stderrDelay?: number;
  } = {},
) {
  // These diagnostic fixtures serve contexts and collection pages on localhost.
  args = ["--allow-private-address", ...args];
  const cache = await mkdtemp(join(tmpdir(), "fedify-lookup-"));
  try {
    const env: Record<string, string | undefined> = {
      ...process.env,
      NO_COLOR: "1",
      XDG_CACHE_HOME: cache,
      LOCALAPPDATA: cache,
    };
    Object.assign(env, options.env);
    if (denoDir != null) env.DENO_DIR = denoDir;
    if (logFile == null) delete env.FEDIFY_LOG_FILE;
    else env.FEDIFY_LOG_FILE = logFile;
    for (const name of [
      "HTTP_PROXY",
      "HTTPS_PROXY",
      "ALL_PROXY",
      "http_proxy",
      "https_proxy",
      "all_proxy",
    ])
      delete env[name];
    const deno = "Deno" in globalThis;
    const nodeArgs = ["dist/mod.js"];
    if (nodePreload != null) {
      const preload = join(cache, "pending.cjs");
      await writeFile(preload, nodePreload);
      nodeArgs.unshift("--require", preload);
    }
    const globalArgs = [...(options.globalArgs ?? [])];
    const bun = "Bun" in globalThis;
    if (options.config == null) {
      if (!bun) globalArgs.push("--ignore-config");
    } else {
      const config = join(cache, "config.toml");
      await writeFile(config, options.config);
      if (bun) env.FEDIFY_TEST_CONFIG = config;
      else globalArgs.push("--config", config);
      // Do not read the configuration of whoever runs this test.
      env.XDG_CONFIG_HOME = env.XDG_CONFIG_DIRS = env.APPDATA = cache;
      env.ProgramData = cache;
    }
    const result = await new Promise<{
      code: number | null;
      stdout: string;
      stderr: string;
    }>((resolve, reject) => {
      // The existing top-level relay command imports node:sqlite, which Bun
      // does not support. Exercise the built lookup parser and runner directly
      // there; Deno and Node use the complete CLI entry point.
      const bunArgs = [
        "--eval",
        `import { readFileSync } from "node:fs";
         import { merge } from "@optique/core";
         import { run } from "@optique/run";
         import { parse } from "smol-toml";
         import { configContext } from "./dist/config.js";
         import { lookupOptions } from "./dist/lookup/command.js";
         import { runLookup } from "./dist/lookup.js";
         import { debugOption } from "./dist/options.js";
         const result = await run(merge(lookupOptions, debugOption), {
           contexts: [configContext],
           contextOptions: {
             load: () => {
               const path = process.env.FEDIFY_TEST_CONFIG;
               if (path == null) return undefined;
               return {
                 config: parse(readFileSync(path, "utf8")),
                 meta: undefined,
               };
             },
           },
           args: process.argv.slice(1),
           onError: () => process.exit(1),
         });
         await runLookup(result);`,
        "--",
        ...globalArgs,
        ...args,
      ];
      const child = spawn(
        deno ? Deno.execPath() : process.execPath,
        [
          ...("Bun" in globalThis
            ? bunArgs
            : [
                ...(deno ? ["run", "-A", "src/mod.ts"] : nodeArgs),
                ...globalArgs,
                "lookup",
                ...args,
              ]),
        ],
        {
          cwd: packageDir,
          env,
          stdio: ["ignore", "pipe", "pipe"],
          timeout: nodePreload != null ? 12_000 : 60_000,
          killSignal: "SIGKILL",
        },
      );
      let stdout = "";
      let stderr = "";
      child.stdout.setEncoding("utf8").on("data", (s: string) => (stdout += s));
      const readStderr = () =>
        child.stderr
          .setEncoding("utf8")
          .on("data", (s: string) => (stderr += s));
      if (options.stderrDelay == null) readStderr();
      else setTimeout(readStderr, options.stderrDelay);
      child.on("error", reject);
      child.on("close", (code) => resolve({ code, stdout, stderr }));
    });
    return result;
  } finally {
    await rm(cache, { recursive: true, force: true });
  }
}

async function withServer(
  fn: (origin: string, requests: string[]) => Promise<void>,
) {
  const requests: string[] = [];
  const timers = new Map<ReturnType<typeof setTimeout>, () => void>();
  const server = createServer(async (req, res) => {
    const address = server.address();
    ok(address && typeof address !== "string");
    const origin = `http://127.0.0.1:${address.port}`;
    const url = new URL(req.url!, origin);
    const path = url.pathname;
    requests.push(path);
    if (path === "/body-timeout") {
      res.setHeader("Content-Type", "application/activity+json");
      res.write('{"@context":');
    }
    if (path.startsWith("/slow") || path === "/body-timeout") {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(
          () => {
            timers.delete(timer);
            resolve();
          },
          path === "/slow-past-default" ? 11_000 : 1500,
        );
        timers.set(timer, resolve);
        res.once("close", () => {
          clearTimeout(timer);
          timers.delete(timer);
          resolve();
        });
      });
      if (res.destroyed) return;
    }
    if (path === "/body-timeout") {
      res.end('"https://www.w3.org/ns/activitystreams", "type":"Note"}');
      return;
    }
    res.setHeader("Content-Type", "application/activity+json");
    const status = Number(path.slice(1));
    if (status >= 400) {
      res.writeHead(status).end();
      return;
    }
    if (path === "/html") {
      res.setHeader("Content-Type", "text/html");
      res.end("<html>Not an ActivityPub object</html>");
      return;
    }
    if (path === "/dns-text") {
      res.end("dns error");
      return;
    }
    if (path === "/source" || path === "/chain") {
      res.end(
        JSON.stringify({
          "@context": "https://www.w3.org/ns/activitystreams",
          type: "Note",
          id: url.href,
          icon: `${origin}/icon`,
          ...(path === "/chain" ? { inReplyTo: `${origin}/source` } : {}),
          source: {
            content: ` ${path} *text*\n\t"quoted" `,
            mediaType: "text/markdown",
          },
        }),
      );
      return;
    }
    if (path === "/malformed" || path === "/control") {
      res.end(path === "/malformed" ? "{" : "\x1b]0;fedify-test\x07\x1b[8m");
      return;
    }
    const document = path.startsWith("/collection")
      ? {
          "@context": "https://www.w3.org/ns/activitystreams",
          type: "Collection",
          id: url.href,
          ...(path === "/collection-render"
            ? { items: [{ type: "Note", icon: `${origin}/404` }] }
            : path === "/collection-notes"
              ? {
                  orderedItems: ["First", "Second", "Third"].map((content) => ({
                    type: "Note",
                    id: `${origin}/notes/${content}`,
                    content,
                  })),
                }
              : path === "/collection-render-timeout"
                ? {
                    orderedItems: [
                      {
                        type: "Note",
                        content: "First item",
                        icon: `${origin}/icon`,
                      },
                      { type: "Note", content: "Second item" },
                    ],
                  }
                : {
                    first: `${origin}/${
                      path === "/collection403"
                        ? "403"
                        : path === "/collection-context"
                          ? "page-context"
                          : path === "/collection-timeout"
                            ? "slow?token=fixture-value"
                            : path === "/collection-log-timeout"
                              ? "slow-past-default?token=fixture-value"
                              : path === "/collection-partial-timeout"
                                ? "first-page"
                                : "500"
                    }`,
                  }),
        }
      : path === "/first-page"
        ? {
            "@context": "https://www.w3.org/ns/activitystreams",
            type: "CollectionPage",
            id: url.href,
            items: [{ type: "Note", content: "First page item" }],
            next: `${origin}/slow-next-page`,
          }
        : {
            "@context":
              path === "/context-failure" || path === "/page-context"
                ? `${origin}/404`
                : path === "/context-timeout" || path === "/icon"
                  ? `${origin}/slow-context`
                  : "https://www.w3.org/ns/activitystreams",
            type:
              path === "/page-context"
                ? "CollectionPage"
                : path === "/icon"
                  ? "Image"
                  : "Note",
            id: url.href,
            ...(path === "/output-context-timeout"
              ? { content: "Note with a remote icon", icon: `${origin}/icon` }
              : { content: "Successful lookup" }),
          };
    res.end(JSON.stringify(document));
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  ok(address && typeof address !== "string");
  try {
    await fn(`http://127.0.0.1:${address.port}`, requests);
  } finally {
    for (const [timer, resolve] of timers) {
      clearTimeout(timer);
      resolve();
    }
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
      server.closeAllConnections();
    });
  }
}

for (const status of [401, 403, 404, 410, 429, 500]) {
  test(`lookup command diagnoses HTTP ${status}`, () =>
    withServer(async (origin, requests) => {
      const result = await runLookup([`${origin}/${status}`]);
      equal(result.code, 1, result.stderr);
      match(result.stderr, new RegExp(`HTTP ${status}`));
      equal(result.stderr.includes('Error: "'), false);
      equal(
        result.stderr.includes("Try with -a/--authorized-fetch"),
        [401, 403, 404].includes(status),
      );
      deepStrictEqual(requests, [`/${status}`]);
    }));
}

for (const path of [
  "html",
  "malformed",
  "context-failure",
  "control",
  "dns-text",
]) {
  test(`lookup command diagnoses ${path}`, () =>
    withServer(async (origin) => {
      const result = await runLookup([`${origin}/${path}`]);
      equal(result.code, 1, result.stderr);
      match(result.stderr, /Failed to fetch/);
      equal(result.stderr.includes("--authorized-fetch"), false);
      if (path === "control") equal(result.stderr.includes("\x1b"), false);
      if (path === "dns-text") {
        equal(result.stderr.includes("Could not resolve the host"), false);
      }
      if (path === "context-failure") match(result.stderr, /HTTP 404/);
    }));
}

test("lookup command retains successes when another lookup throws", () =>
  withServer(async (origin) => {
    const result = await runLookup([
      `${origin}/context-failure`,
      `${origin}/success`,
      `${origin}/500`,
    ]);
    equal(result.code, 1, result.stderr);
    match(result.stdout, /Successful lookup/);
    match(result.stderr, /HTTP 404/);
    match(result.stderr, /HTTP 500/);
    match(result.stderr, /Failed to fetch/);
    equal(result.stderr.includes("--authorized-fetch"), false);
  }));

for (const path of [
  "500",
  "collection",
  "collection403",
  "collection-context",
  "collection-render",
]) {
  test(`lookup command diagnoses traversal of ${path}`, () =>
    withServer(async (origin) => {
      const result = await runLookup(["-t", `${origin}/${path}`]);
      equal(result.code, 1, result.stderr);
      match(
        result.stderr,
        new RegExp(
          `HTTP ${
            path === "collection403"
              ? 403
              : path === "collection-context" || path === "collection-render"
                ? 404
                : 500
          }`,
        ),
      );
      equal(
        result.stderr.includes("--authorized-fetch"),
        path === "collection403",
      );
      equal(
        result.stderr.includes("-S/--suppress-errors"),
        path === "collection" || path === "collection-context",
      );
    }));
}

for (const path of [
  "slow",
  "body-timeout",
  "context-timeout",
  "collection-timeout",
]) {
  test(`lookup command retains timeout diagnostics for ${path}`, () =>
    withServer(async (origin) => {
      const result = await runLookup([
        ...(path.startsWith("collection") ? ["-t"] : []),
        "-T",
        "0.5",
        `${origin}/${path}`,
      ]);
      equal(result.code, 1, result.stderr);
      match(result.stderr, /Request timed out after 0.5 seconds/);
      match(result.stderr, /`?-T`?\/`?--timeout`?/);
      equal(result.stderr.includes("--authorized-fetch"), false);
    }));
}

test(
  "lookup command omits nested URLs from traversal timeout errors in logs",
  { timeout: 20_000 },
  () =>
    withServer(async (origin, requests) => {
      const dir = await mkdtemp(join(tmpdir(), "fedify-lookup-logs-"));
      try {
        const logFile = join(dir, "lookup.log");
        const result = await runLookup(
          ["-t", "-T", "3", `${origin}/collection-log-timeout`],
          undefined,
          logFile,
        );
        equal(result.code, 1, result.stderr);
        ok(requests.includes("/slow-past-default"), result.stderr);
        const traversalLogs = (await readFile(logFile, "utf-8"))
          .split("\n")
          .filter(
            (line) =>
              line.includes("Collection traversal timed out") ||
              line.includes("Failed to complete the traversal"),
          );
        equal(traversalLogs.length, 1);
        match(traversalLogs[0], /Collection traversal timed out/);
        equal(traversalLogs[0].includes("fixture-value"), false);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    }),
);

test(
  "lookup command defaults to ten seconds and honors a longer override",
  { timeout: 60_000 },
  () =>
    withServer(async (origin) => {
      const url = `${origin}/slow-past-default`;
      const [withDefault, withOverride] = await Promise.all([
        runLookup([url]),
        runLookup(["--timeout", "20", url]),
      ]);
      equal(withDefault.code, 1, withDefault.stderr);
      match(withDefault.stderr, /Request timed out after 10 seconds/);
      equal(withOverride.code, 0, withOverride.stderr);
      match(withOverride.stdout, /Successful lookup/);
    }),
);

test("lookup command retains batch results when another lookup times out", () =>
  withServer(async (origin) => {
    const result = await runLookup([
      "-T",
      "0.5",
      `${origin}/slow`,
      `${origin}/success`,
    ]);
    equal(result.code, 1, result.stderr);
    match(result.stdout, /Successful lookup/);
    equal(result.stderr.match(/Request timed out after/g)?.length, 1);
    equal(result.stderr.includes("--authorized-fetch"), false);
  }));

test("lookup command retains later results after an output context timeout", () =>
  withServer(async (origin) => {
    const result = await runLookup([
      "-T",
      "0.5",
      `${origin}/output-context-timeout`,
      `${origin}/success`,
    ]);
    equal(result.code, 1, result.stderr);
    match(result.stdout, /Note with a remote icon/);
    match(result.stdout, /Successful lookup/);
    match(result.stderr, /Request timed out after 0.5 seconds/);
  }));

test("lookup command keeps all successful results in an output file", () =>
  withServer(async (origin, requests) => {
    const directory = await mkdtemp(join(tmpdir(), "fedify-lookup-output-"));
    try {
      const output = join(directory, "objects.txt");
      await writeFile(output, "Previous invocation\n");
      const result = await runLookup([
        "--output",
        output,
        "-T",
        "0.5",
        `${origin}/output-context-timeout`,
        `${origin}/slow`,
        `${origin}/second-object`,
      ]);
      equal(result.code, 1, result.stderr);
      match(result.stderr, /Request timed out/);
      const content = await readFile(output, "utf8");
      match(content, /Note with a remote icon[\s\S]*\/second-object/);
      equal(content.includes("Previous invocation"), false);
      equal(requests.includes("/icon"), false);
      equal(result.stderr.match(/Request timed out after/g)?.length, 1);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }));

test(
  "lookup command exits after a timeout with pending work",
  { ignore: "Bun" in globalThis || "Deno" in globalThis },
  () =>
    withServer(async (origin) => {
      const result = await runLookup(
        ["-T", "0.5", `${origin}/slow`, `${origin}/success`],
        "setInterval(() => {}, 1_000);",
      );
      equal(result.code, 1, result.stderr);
      match(result.stderr, /Request timed out after 0.5 seconds/);
      match(result.stdout, /Successful lookup/);
    }),
);

test(
  "lookup command exits after an ordinary failure with pending work",
  { ignore: "Bun" in globalThis || "Deno" in globalThis },
  () =>
    withServer(async (origin) => {
      const result = await runLookup(
        [`${origin}/500`, `${origin}/success`],
        "setInterval(() => {}, 1_000);",
      );
      equal(result.code, 1, result.stderr);
      match(result.stderr, /HTTP 500/);
      match(result.stdout, /Successful lookup/);
    }),
);

test(
  "lookup command exits successfully after recovering a collection timeout",
  { ignore: "Bun" in globalThis || "Deno" in globalThis },
  async () => {
    const origin = "https://[2001:db8::1]";
    const result = await runLookup(
      ["-t", "-T", "0.5", `${origin}/slow`],
      `
      setInterval(() => {}, 1_000);
      const origin = ${JSON.stringify(origin)};
      globalThis.fetch = async (input, options) => {
        const { pathname } = new URL(input instanceof Request ? input.url : input);
        switch (pathname) {
          case "/slow": {
            const signal = options?.signal ?? input.signal;
            signal.throwIfAborted();
            return await new Promise((_, reject) => {
              signal.addEventListener("abort", () => reject(signal.reason), { once: true });
            });
          }
          case "/.well-known/webfinger":
            return Response.json({ links: [{
              rel: "self", type: "application/activity+json", href: origin + "/collection",
            }] });
          case "/collection":
            return Response.json({
              "@context": "https://www.w3.org/ns/activitystreams",
              id: origin + "/collection",
              type: "Collection",
              items: [{ type: "Note", content: "Recovered item" }],
            }, { headers: { "Content-Type": "application/activity+json" } });
          default:
            throw new Error("Unexpected fixture request: " + pathname);
        }
      };
    `,
    );
    equal(result.code, 0, result.stderr);
    match(result.stdout, /Recovered item/);
    match(result.stderr, /Successfully fetched all items/);
  },
);

for (const suppress of [false, true]) {
  test(`lookup command handles an item output timeout (suppress: ${suppress})`, () =>
    withServer(async (origin) => {
      const result = await runLookup([
        "-t",
        ...(suppress ? ["-S"] : []),
        "-T",
        "0.5",
        `${origin}/collection-render-timeout`,
      ]);
      equal(result.code, 1, result.stderr);
      match(result.stdout, /First item/);
      equal(result.stdout.includes("Second item"), suppress);
      match(result.stderr, /Request timed out after 0.5 seconds/);
    }));
}

test("lookup command reports a suppressed page timeout with partial output", () =>
  withServer(async (origin) => {
    const result = await runLookup([
      "-t",
      "-S",
      "-T",
      "0.5",
      `${origin}/collection-partial-timeout`,
    ]);
    equal(result.code, 1, result.stderr);
    match(result.stdout, /First page item/);
    match(result.stderr, /Request timed out after 0.5 seconds/);
    equal(result.stderr.includes("Successfully fetched all items"), false);
  }));

test("lookup command reports DNS failures without suggesting authorization", async () => {
  // The reserved .invalid name still uses the system DNS resolver.
  const result = await runLookup(["https://nonexistent.invalid/users/alice"]);
  equal(result.code, 1, result.stderr);
  match(result.stderr, /Failed to fetch/);
  equal(result.stderr.includes("--authorized-fetch"), false);
});

test("lookup command reports connection refusals without suggesting authorization", async () => {
  let origin = "";
  await withServer((url) => {
    origin = url;
    return Promise.resolve();
  });
  const result = await runLookup([`${origin}/object`]);
  equal(result.code, 1, result.stderr);
  match(result.stderr, /Failed to fetch/);
  equal(result.stderr.includes("--authorized-fetch"), false);
});

test("lookup command reports invalid URLs without suggesting authorization", async () => {
  const result = await runLookup(["not-a-url"]);
  equal(result.code, 1, result.stderr);
  match(result.stderr, /Failed to fetch/);
  equal(result.stderr.includes("--authorized-fetch"), false);
});

for (const [option, expected] of [
  ["--jq", '" /source *text*\\n\\t\\"quoted\\" "\n'],
  ["-Q", ' /source *text*\n\t"quoted" \n'],
]) {
  test(`lookup command prints only filter results with ${option}`, () =>
    withServer(async (origin, requests) => {
      const result = await runLookup(
        ["-r", option, ".source.content", `${origin}/source`],
        undefined,
        undefined,
        { env: { NO_COLOR: undefined, FORCE_COLOR: "1" } },
      );
      equal(result.code, 0, result.stderr);
      equal(result.stdout, expected);
      // Images are not displayed, so not requested either.
      deepStrictEqual(requests, ["/source"]);
    }));
}

test("lookup command filters collection items until a failure", () =>
  withServer(async (origin) => {
    const url = `${origin}/collection-notes`;
    const all = await runLookup(["-Ct", "-Q", ".content", url]);
    equal(all.code, 0, all.stderr);
    equal(all.stdout, "First\nSecond\nThird\n");

    const failed = await runLookup([
      "-CtS",
      "-Q",
      '.content, (select(.content == "Second") | .content.x)',
      url,
    ]);
    equal(failed.code, 1, failed.stderr);
    equal(failed.stdout, "First\nSecond\n");
    ok(
      failed.stderr.includes(
        `Failed to apply the jq filter to ${origin}/notes/Second.\n  jq: error`,
      ),
      failed.stderr,
    );
    equal(failed.stderr.split("Failed to").length, 2, failed.stderr);
  }));

for (const [name, options] of [
  ["--debug", { globalArgs: ["--debug"] }],
  ["the configuration", { config: "debug = true\n" }],
] as const) {
  test(`lookup command keeps debug logs off filtered stdout with ${name}`, () =>
    withServer(async (origin) => {
      const url = `${origin}/source`;
      const [filtered, unfiltered] = await Promise.all([
        runLookup(["-r", "--jq", "empty", url], undefined, undefined, options),
        runLookup(["-r", url], undefined, undefined, options),
      ]);
      equal(filtered.code, 0, filtered.stderr);
      equal(filtered.stdout, "");
      match(filtered.stderr, /\bDBG\b/);
      equal(unfiltered.code, 0, unfiltered.stderr);
      match(unfiltered.stdout, /\bDBG\b/);
    }));
}

// Bun 1.2 loses what a child process wrote if the listener is added after the
// child exits.
test(
  "lookup command writes long filter messages to a slow reader",
  { ignore: "Bun" in globalThis },
  () =>
    withServer(async (origin) => {
      const result = await runLookup(
        ["-r", "--jq", '"x" * 2000000 | stderr | empty', `${origin}/source`],
        undefined,
        undefined,
        { stderrDelay: 3_000 },
      );
      equal(result.code, 0);
      equal(result.stdout, "");
      equal(result.stderr.match(/x{1000,}/)?.[0].length, 2_000_000);
    }),
);

test("lookup command does not repeat progress for each filtered object", () =>
  withServer(async (origin) => {
    const args = ["-r", "--recurse=replyTarget", `${origin}/chain`];
    const filtered = await runLookup(["-Q", ".id", ...args]);
    const unfiltered = await runLookup(args);
    equal(filtered.code, 0, filtered.stderr);
    equal(filtered.stdout, `${origin}/chain\n${origin}/source\n`);
    const countLines = (text: string) => text.match(/^- /gm)?.length ?? 0;
    equal(
      countLines(filtered.stderr),
      countLines(unfiltered.stderr),
      `${filtered.stderr}\n---\n${unfiltered.stderr}`,
    );
  }));

test(
  "lookup command loads the jq engine only for filters",
  { ignore: "Bun" in globalThis || "Deno" in globalThis },
  () =>
    withServer(async (origin) => {
      const preload = `
        require("node:module").registerHooks({
          load(url, context, nextLoad) {
            if (url.includes("jq-wasm")) console.error("Loaded jq-wasm.");
            return nextLoad(url, context);
          },
        });
      `;
      const url = `${origin}/source`;
      const unfiltered = await runLookup(["-r", url], preload);
      equal(unfiltered.code, 0, unfiltered.stderr);
      equal(unfiltered.stderr.includes("Loaded jq-wasm."), false);
      const filtered = await runLookup(["-r", "--jq", ".id", url], preload);
      equal(filtered.code, 0, filtered.stderr);
      ok(filtered.stderr.includes("Loaded jq-wasm."), filtered.stderr);
    }),
);
