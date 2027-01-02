import { test } from "@fedify/fixture";
import {
  deepStrictEqual,
  equal,
  match,
  notEqual,
  ok,
  rejects,
} from "node:assert/strict";
import { spawn } from "node:child_process";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { type JqEngine, JqFilterError, loadJqFilter } from "./jq.ts";

const deno = "Deno" in globalThis;
const bun = "Bun" in globalThis;

async function apply(
  mode: "json" | "raw",
  expression: string,
  document: unknown = null,
) {
  return (await loadJqFilter({ mode, expression })).apply(document);
}

function isFilterError(reason: "load" | "compile", detail: RegExp) {
  return (error: unknown) => {
    ok(error instanceof JqFilterError);
    equal(error.reason, reason);
    match(error.detail, detail);
    return true;
  };
}

test("loadJqFilter() formats results", async () => {
  const text = '  leading\n\ttab\n"quoted"   \0 trailing \n\n';
  const document = { text, empty: "", list: ["a", 1], none: null };
  const cases: [expression: string, json: string, raw: string][] = [
    [".text", `${JSON.stringify(text)}\n`, `${text}\n`],
    [".empty", '""\n', "\n"],
    [".empty, .empty", '""\n""\n', "\n\n"],
    [".empty, 1, .empty", '""\n1\n""\n', "\n1\n\n"],
    ["empty", "", ""],
    [".none", "null\n", "null\n"],
    [".list", '["a",1]\n', '["a",1]\n'],
    ["{list}", '{"list":["a",1]}\n', '{"list":["a",1]}\n'],
    ["9007199254740993", "9007199254740993\n", "9007199254740993\n"],
    ["1.000", "1.000\n", "1.000\n"],
  ];
  for (const [expression, json, raw] of cases) {
    // jq escapes some characters differently from JSON.stringify().
    const result = await apply("json", expression, document);
    deepStrictEqual(
      result.output.split("\n").map((l) => (l === "" ? l : JSON.parse(l))),
      json.split("\n").map((l) => (l === "" ? l : JSON.parse(l))),
      expression,
    );
    if (expression !== ".text") equal(result.output, json);
    equal(result.messages, "");
    equal(result.failure, undefined);
    equal((await apply("raw", expression, document)).output, raw, expression);
  }
});

test("loadJqFilter() does not take a filter as an option", async () => {
  for (const expression of ["--help", "-n", "--"]) {
    await rejects(
      loadJqFilter({ mode: "json", expression }),
      isFilterError("compile", /compile error/),
    );
  }
  equal((await apply("json", "-1")).output, "-1\n");
});

test("loadJqFilter() rejects invalid filters without running them", async () => {
  for (const expression of [".foo[", "", "  ", "undefined_function"]) {
    await rejects(
      loadJqFilter({ mode: "json", expression }),
      isFilterError("compile", /./),
      JSON.stringify(expression),
    );
  }
  // These would fail or never end if they were run.
  await loadJqFilter({ mode: "json", expression: 'error("x")' });
  await loadJqFilter({ mode: "json", expression: "last(repeat(1))" });
});

test("JqFilter.apply() returns failures with preceding results", async () => {
  const failed = await apply("raw", '.a, (.a | .b), "unreachable"', { a: "x" });
  equal(failed.output, "x\n");
  match(failed.failure ?? "", /Cannot index string/);
  equal(failed.messages, "");

  const silent = await apply("json", '"" | halt_error');
  deepStrictEqual(silent, {
    output: "",
    messages: "",
    failure: "jq exited with status 5.",
  });

  // These exhaust the stack of the engine and of JavaScript, respectively.
  const endless = await apply("json", "def f: f + 1; f");
  equal(endless.output, "");
  notEqual(endless.failure, undefined);
  let nested: unknown[] = [];
  for (let i = 0; i < 100_000; i++) nested = [nested];
  const deep = await apply("json", ".", nested);
  equal(deep.output, "");
  notEqual(deep.failure, undefined);

  const surrogate = await apply("json", ".", "\ud800");
  equal(surrogate.output, "");
  notEqual(surrogate.failure, undefined);
});

test("JqFilter.apply() returns messages of successful filters", async () => {
  const debug = await apply("json", "debug", "a");
  deepStrictEqual(debug, { output: '"a"\n', messages: '["DEBUG:","a"]' });
  const stderr = await apply("json", "stderr | empty", "a");
  equal(stderr.output, "");
  match(stderr.messages, /a/);
  equal(stderr.failure, undefined);
  const halt = await apply("json", '"bye" | halt_error(0)');
  deepStrictEqual(halt, { output: "", messages: "bye" });
});

test("loadJqFilter() classifies engine failures", async () => {
  const cause = new Error("no WebAssembly");
  await rejects(
    loadJqFilter({ mode: "json", expression: "." }, () =>
      Promise.reject(cause),
    ),
    (error) =>
      isFilterError("load", /^no WebAssembly$/)(error) &&
      (error as Error).cause === cause,
  );
  const aborting: JqEngine = {
    raw() {
      throw new Error("Aborted()");
    },
  };
  await rejects(
    loadJqFilter({ mode: "json", expression: "." }, () =>
      Promise.resolve(aborting),
    ),
    isFilterError("compile", /^Aborted\(\)$/),
  );
});

test("JqFilter.apply() restores SIGINT listeners", async () => {
  const first = () => {};
  const once = () => {};
  const last = () => {};
  let during = -1;
  let fail = false;
  const engine: JqEngine = {
    raw() {
      during = process.listenerCount("SIGINT");
      if (fail) throw new Error("Aborted()");
      return { stdout: "", stderr: "", exitCode: 0 };
    },
  };
  process.on("SIGINT", first).once("SIGINT", once).on("SIGINT", last);
  try {
    const before = process.listeners("SIGINT");
    const filter = await loadJqFilter({ mode: "json", expression: "." }, () =>
      Promise.resolve(engine),
    );
    for (let i = 0; i < 20; i++) filter.apply(null);
    fail = true;
    equal(filter.apply(null).failure, "Aborted()");
    equal(during, 0);
    // Do not emit the signal, which the test runner listens to as well.
    deepStrictEqual(process.listeners("SIGINT"), before);
    // Bun 1.2 does not wrap listeners added through once(), so there is no
    // way to recognize them.
    if (!bun) {
      const wrapped = process
        .rawListeners("SIGINT")
        .filter(
          (listener) => "listener" in listener && listener.listener === once,
        );
      equal(wrapped.length, 1);
    }
  } finally {
    for (const listener of [first, once, last]) process.off("SIGINT", listener);
  }
});

test(
  "SIGINT stops a filter that never ends",
  // Windows cannot send SIGINT to a child process.
  { ignore: process.platform === "win32" },
  async () => {
    // A filter blocks the event loop, so it has to run in another process.
    const source = `
      import process from "node:process";
      import { writeSync } from "node:fs";
      import { loadJqFilter } from ${JSON.stringify(
        new URL("./jq.ts", import.meta.url).href,
      )};
      process.on("SIGINT", () => {});
      const filter = await loadJqFilter({
        mode: "json",
        expression: "last(repeat(1))",
      });
      writeSync(1, "ready\\n");
      filter.apply(null);
    `;
    const args = deno
      ? ["eval", source]
      : bun
        ? ["--eval", source]
        : [
            "--experimental-transform-types",
            "--input-type=module",
            "--eval",
            source,
          ];
    const child = spawn(process.execPath, args, {
      cwd: fileURLToPath(new URL("../", import.meta.url)),
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stderr = "";
    child.stderr.setEncoding("utf8").on("data", (s: string) => (stderr += s));
    let interval: ReturnType<typeof setInterval> | undefined;
    // The listener above swallows a signal that arrives before the filter
    // starts, so keep sending it.
    child.stdout.once("data", () => {
      interval = setInterval(() => child.kill("SIGINT"), 50);
    });
    const deadline = setTimeout(() => child.kill("SIGKILL"), 30_000);
    try {
      const signal = await new Promise<string | null>((resolve, reject) => {
        child.once("error", reject);
        child.once("close", (_code, signal) => resolve(signal));
      });
      equal(signal, "SIGINT", stderr);
    } finally {
      clearInterval(interval);
      clearTimeout(deadline);
    }
  },
);
