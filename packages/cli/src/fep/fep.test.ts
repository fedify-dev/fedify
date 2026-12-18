import {
  deepStrictEqual,
  equal,
  match,
  rejects,
  throws,
} from "node:assert/strict";
import { Buffer } from "node:buffer";
import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { cites, fepContext, readDocuments, searchFep } from "./documents.ts";
import { fepId } from "./paths.ts";
import { loadFepFiles } from "./snapshot.ts";
import { readFepArchive } from "./source.ts";

const proposalPath = "fep/22cd/fep-22cd.md";
const proposal = Buffer.from(
  "---\r\nstatus: DRAFT\r\n---\r\n# FEP-22cd: Attributing translations\r\n\r\n" +
    "[relative][ref] and [absolute](https://fediverse.codeberg.page/fep/fep/2931/#x). See FEP-171b.\r\n\r\n" +
    "[Percent-encoded relative](../7aa9/fep%2d7aa9.md).\r\n\r\n" +
    "[ref]: ../171b/fep&#45;171b.md\r\n[unused]: https://w3id.org/fep/cccc\r\n\r\n" +
    "\x60\x60\x60md\r\n[code](https://w3id.org/fep/dddd)\r\n\x60\x60\x60\r\n",
);
const context = Buffer.from(
  '{"@context":{"test":"https://example.org/test"}}\r\n',
);
const fixture = new Map([
  [proposalPath, proposal],
  [
    "fep/171b/fep-171b.md",
    Buffer.from(
      "---\nstatus: final\n---\n# FEP-171b: Containers\n\nAttributing translations.",
    ),
  ],
  ["fep/22cd/context.jsonld", context],
]);

test("FEP document URLs normalize without following links", () => {
  for (const value of [
    "22CD",
    "FeP-22CD",
    "https://w3id.org/fep/22cd#summary",
    "w3id.org/fep/22cd",
    "https://codeberg.org/fediverse/fep/src/branch/main/fep/22cd/fep-22cd.md",
    "https://fediverse.codeberg.page/fep/fep/22cd/",
    "https://raw.codeberg.page/fediverse/fep/fep/22cd/fep-22cd.md",
    "https://codeberg.org/fediverse/fep/raw/commit/a02fa86/fep/22cd/fep-22cd.md",
  ])
    equal(fepId(value), "22cd", value);
  for (const value of [
    "https://example.org/fep/22cd",
    "https://w3id.org/fep/22cd/context.jsonld",
    "https://codeberg.org/fediverse/fep/raw/branch/main/fep/22cd/fep-171b.md",
    "https://example.org@w3id.org/fep/22cd",
    "https://:password@w3id.org/fep/22cd",
    "https://w3id.org:8443/fep/22cd",
    "../22cd/fep-22cd.md",
  ])
    equal(fepId(value), undefined, value);
  equal(fepId("../171b/fep-171b.md#terms", "22cd"), "171b");
  equal(fepId("../171b/fep%2d171b.md#terms", "22cd"), "171b");
  for (const value of [
    "../171b/fep%252d171b.md",
    "../171b/fep%zz171b.md",
    "../171b%2ffep-171b.md",
    "../171b%5cfep-171b.md",
  ]) {
    equal(fepId(value, "22cd"), undefined, value);
  }
});

test("FEP metadata, search ranks, citations, and JSON-LD selection", () => {
  const docs = readDocuments(fixture);
  deepStrictEqual(
    docs.map(({ id, status }) => [id, status]),
    [
      ["171b", "final"],
      ["22cd", "draft"],
    ],
  );
  deepStrictEqual(
    searchFep(docs, "ATTRIBUTING translations").map(({ doc }) => doc.id),
    ["22cd", "171b"],
  );
  deepStrictEqual(
    searchFep(docs, "FEP-171B").map(({ doc }) => doc.id),
    ["171b", "22cd"],
  );
  const cited = docs.find((doc) => doc.id === "22cd")!;
  equal(cites(cited, "171b"), true);
  equal(cites(cited, "2931"), true);
  equal(cites(cited, "7aa9"), true);
  equal(cites(cited, "cccc"), false);
  equal(cites(cited, "dddd"), false);
  deepStrictEqual(fepContext(fixture, "22cd")?.bytes, context);
  equal(fepContext(fixture, "171b"), undefined);
  const broken = new Map(fixture).set(
    "fep/22cd/fep-22cd.jsonld",
    Buffer.from("{"),
  );
  throws(() => fepContext(broken, "22cd"), /Invalid JSON-LD/);
});

test("FEP context validates the top-level value and array entries", () => {
  const attachment = "fep/22cd/context.jsonld";
  for (const value of [null, "./context", {}, [], [null, "./context", {}]]) {
    const bytes = Buffer.from(JSON.stringify({ "@context": value }));
    const files = new Map([[attachment, bytes]]);
    deepStrictEqual(fepContext(files, "22cd"), {
      bytes,
      value: { "@context": value },
    });
  }
  for (const value of [true, 1, [{}, false], [0], [[]]]) {
    const files = new Map([
      [attachment, Buffer.from(JSON.stringify({ "@context": value }))],
    ]);
    throws(() => fepContext(files, "22cd"), /Invalid JSON-LD context/);
  }
});

test("FEP cache is offline and preserves raw bytes after refresh failures", async () => {
  const dir = await mkdtemp(join(tmpdir(), "fedify-fep-test-"));
  let requests = 0;
  const download = () => {
    requests++;
    return Promise.resolve(fixture);
  };
  try {
    await rejects(loadFepFiles("offline", download, dir), /No local FEP cache/);
    equal(requests, 0);
    await loadFepFiles("default", download, dir);
    deepStrictEqual(
      (await loadFepFiles("default", download, dir)).get(proposalPath),
      proposal,
    );
    equal(requests, 1);
    deepStrictEqual(await readdir(dir), ["snapshot.json"]);
    const blocked = join(dir, "blocked");
    await mkdir(join(blocked, "snapshot.json"), { recursive: true });
    await rejects(
      loadFepFiles("refresh", () => Promise.resolve(fixture), blocked),
    );
    deepStrictEqual(await readdir(blocked), ["snapshot.json"]);
    await rejects(
      loadFepFiles("refresh", () => Promise.reject(new Error("failed")), dir),
      /failed/,
    );
    deepStrictEqual(
      (await loadFepFiles("offline", download, dir)).get(proposalPath),
      proposal,
    );
    const file = join(dir, "snapshot.json");
    const contents = await readFile(file, "utf8");
    await writeFile(file, contents.replace(/"sha256":"\w+"/, '"sha256":"bad"'));
    await rejects(
      loadFepFiles("offline", download, dir),
      /Cannot read the FEP cache/,
    );
    equal(requests, 1);
    await loadFepFiles("refresh", download, dir);
    deepStrictEqual(
      (await loadFepFiles("offline", download, dir)).get(proposalPath),
      proposal,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// Single stored ZIP entry. CRC fields deliberately keep the original checksum
// when the file bytes are changed so the archive reader must reject the input.
function zipDocument(corrupt = false): Buffer {
  const name = Buffer.from("fep/fep/22cd/fep-22cd.md");
  const data = Buffer.from("123456789");
  const crc = 0xcbf43926;
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50);
  local.writeUInt16LE(20, 4);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50);
  central.writeUInt16LE(20, 6);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(name.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + name.length, 12);
  end.writeUInt32LE(local.length + name.length + data.length, 16);
  if (corrupt) data[0] = 0;
  return Buffer.concat([local, name, data, central, name, end]);
}

test("FEP ZIP reader preserves bytes and rejects invalid CRC", async () => {
  equal(
    (await readFepArchive(zipDocument())).get(proposalPath)?.toString(),
    "123456789",
  );
  await rejects(readFepArchive(zipDocument(true)), (error: unknown) => {
    match(String(error), /Invalid ZIP data/);
    return true;
  });
});

const deno = "Deno" in globalThis;

function evaluateCli(script: string, home: string) {
  const cwd = fileURLToPath(new URL("../../", import.meta.url));
  // Deno also uses XDG_CACHE_HOME for its dependency cache by default.
  const denoDir = deno
    ? (process.env.DENO_DIR ??
      (JSON.parse(
        execFileSync(process.execPath, ["info", "--json"], {
          encoding: "utf8",
        }),
      ).denoDir as string))
    : undefined;
  const result = spawnSync(
    process.execPath,
    deno
      ? ["eval", "--cached-only", script]
      : ["--input-type=module", "--eval", script],
    {
      cwd,
      env: {
        ...process.env,
        ...(denoDir == null ? {} : { DENO_DIR: denoDir }),
        PATH: home,
        TMPDIR: home,
        XDG_CACHE_HOME: home,
        LOCALAPPDATA: home,
        NO_COLOR: "1",
      },
      encoding: "utf8",
      timeout: 30_000,
      windowsHide: true,
    },
  );
  if (result.error != null) throw result.error;
  return result;
}

test("FEP source uses Git blob bytes and falls back only when Git is absent", async () => {
  const home = await mkdtemp(join(tmpdir(), "fedify-fep-source-test-"));
  try {
    const first = "a".repeat(40);
    const second = "b".repeat(40);
    const git = String.raw`#!/bin/sh
while [ "$1" = '-c' ]; do shift 2; done
case "$1" in
  clone)
    if [ -f "$0.stall" ]; then
      /bin/sleep 8 &
      printf '%s\n' "$PWD" > "$0.clone-dir"
      printf '%s\n' "$!" > "$0.helper"
      wait
    fi
    if [ -f "$0.fail" ]; then
      printf '%s\n' 'fixture Git failure' >&2
      exit 128
    fi
    /bin/mkdir repo
    ;;
  ls-tree)
    printf '100644 blob ${first}\t${proposalPath}\000'
    printf '100644 blob ${second}\tfep/22cd/context.jsonld\000'
    ;;
  cat-file)
    printf '${first} blob 9\n123456789\n'
    if [ -f "$0.missing" ]; then
      printf '${second} missing\n'
    else
      printf '${second} blob 0\n\n'
    fi
    ;;
  *) exit 2 ;;
esac
`;
    const source = deno ? "./src/fep/source.ts" : "./dist/fep/source.js";
    const script = `
      import assert from "node:assert/strict";
      import { Buffer } from "node:buffer";
      import { spawn, spawnSync } from "node:child_process";
      import { access, readFile, rm, writeFile } from "node:fs/promises";
      import process from "node:process";
      import { setTimeout } from "node:timers/promises";
      import { downloadFepFiles } from "${source}";
      const path = ${JSON.stringify(proposalPath)};
      const archive = Buffer.from(${JSON.stringify(zipDocument().toString("base64"))}, "base64");
      const zip = await downloadFepFiles((url) => {
        assert.equal(url, "https://codeberg.org/fediverse/fep/archive/main.zip");
        return Promise.resolve(new Response(archive));
      });
      assert.deepEqual(zip.get(path), Buffer.from("123456789"));
      const readFailure = new Error("archive read failed");
      const response = new Response(new ReadableStream({
        start(controller) { controller.error(readFailure); },
      }));
      await assert.rejects(downloadFepFiles(async () => response), (error) => error === readFailure);
      assert.equal(response.body.locked, false);
      let cancelled = false;
      const oversized = new Response(new ReadableStream({
        start(controller) { controller.enqueue(new Uint8Array(32 * 1024 * 1024 + 1)); },
        cancel() {
          cancelled = true;
          throw new Error("archive cancellation failed");
        },
      }));
      await assert.rejects(downloadFepFiles(async () => oversized), /FEP archive is too large/);
      assert.equal(cancelled, true);
      assert.equal(oversized.body.locked, false);
      if (process.platform !== "win32") {
        const git = ${JSON.stringify(join(home, "git"))};
        await writeFile(git, ${JSON.stringify(git)}, { mode: 0o700 });
        const noFallback = () => assert.fail("Unexpected ZIP fallback");
        const files = await downloadFepFiles(noFallback);
        assert.deepEqual([...files], [[path, Buffer.from("123456789")], ["fep/22cd/context.jsonld", Buffer.alloc(0)]]);
        await writeFile(git + ".missing", "");
        await assert.rejects(downloadFepFiles(noFallback), /Invalid Git payload/);
        await writeFile(git + ".fail", "");
        await assert.rejects(downloadFepFiles(noFallback), /Git clone failed: fixture Git failure/);
        await writeFile(git + ".stall", "");
        const marker = git + ".helper";
        async function assertHelperStopped(helper, operation) {
          let active = true;
          try {
            const deadline = performance.now() + 2000;
            while (active && performance.now() < deadline) {
              const result = spawnSync("/bin/ps", ["-o", "stat=", "-p", String(helper)], { encoding: "utf8" });
              assert.ifError(result.error);
              assert(result.status === 0 || result.status === 1, result.stderr);
              const state = result.stdout.trim();
              active = state !== "" && !state.startsWith("Z");
              if (active) await setTimeout(50);
            }
            assert(!active, "Git's helper survived " + operation);
          } finally {
            if (active) {
              try { process.kill(helper, "SIGKILL"); }
              catch (error) { if (error.code !== "ESRCH") throw error; }
            }
          }
        }
        const started = performance.now();
        await assert.rejects(downloadFepFiles(noFallback, AbortSignal.timeout(750)), /Git was interrupted/);
        await assertHelperStopped(Number(await readFile(marker, "utf8")), "the timeout");
        assert(performance.now() - started < 5000, "Git helper pipes delayed cancellation");

        const evalArgs = ${JSON.stringify(deno ? ["eval", "--cached-only"] : ["--input-type=module", "--eval"])};
        const refresh = ${JSON.stringify(
          `import { downloadFepFiles } from "${source}"; const refreshing = downloadFepFiles().catch(() => {});`,
        )};
        const cleanupHandler = ${JSON.stringify(
          'import process from "node:process"; process.once("SIGINT", () => setTimeout(() => process.exit(42), 20));',
        )};
        const immediateExit = ${JSON.stringify(
          'import process from "node:process"; process.once("SIGINT", () => process.exit(42));',
        )};
        const lateHandler = ${JSON.stringify(
          'import process from "node:process"; process.once("SIGINT", () => setTimeout(() => process.exit(42), 500));',
        )};
        const handlerDuringCleanup = ${JSON.stringify(
          `import process from "node:process";
          const installExitHandler = (name) => {
            if (name !== "SIGINT") return;
            process.removeListener("removeListener", installExitHandler);
            process.once("SIGINT", () => process.exit(42));
          };
          process.on("removeListener", installExitHandler);
          setTimeout(() => process.exit(99), 1000);`,
        )};
        for (const [signal, exitCode, setup, afterStart] of [
          ["SIGHUP", 129],
          ["SIGINT", 130],
          ["SIGTERM", 143],
          ["SIGINT", 42, cleanupHandler],
          ["SIGINT", 42, immediateExit],
          ["SIGINT", 42, undefined, lateHandler],
          ["SIGINT", 42, undefined, lateHandler.replace("process.once", "process.prependOnceListener")],
          // Bun does not emit the removeListener meta-event for signals.
          ...(process.versions.bun == null ? [["SIGINT", 42, undefined, handlerDuringCleanup]] : []),
        ]) {
          await rm(marker);
          const program = (setup ?? "") + refresh + (afterStart ?? "") + "await refreshing;";
          const cli = spawn(process.execPath, [...evalArgs, program], { stdio: "ignore" });
          const standalone = setup == null && afterStart == null;
          const exited = new Promise((resolve) => {
            cli.once("error", (error) => resolve({ error }));
            cli.once("close", (code, signal) => resolve({ code, signal }));
          });
          try {
            let helper = 0;
            const deadline = performance.now() + 5000;
            while (helper === 0 && performance.now() < deadline) {
              helper = Number(await readFile(marker, "utf8").catch((error) => {
                if (error.code !== "ENOENT") throw error;
                return "";
              }));
              if (helper === 0) await setTimeout(50);
            }
            assert(helper > 0, "The Git helper did not start");
            assert(cli.kill(signal), "The CLI exited before it could receive the signal");
            const result = await Promise.race([
              exited,
              setTimeout(5000, undefined, { ref: false }).then(() => assert.fail("The CLI did not exit")),
            ]);
            assert.ifError(result.error);
            await assertHelperStopped(helper, signal);
            assert(result.code === exitCode || (standalone && result.signal === signal), JSON.stringify(result));
            if (standalone) {
              const cloneDir = (await readFile(git + ".clone-dir", "utf8")).trim();
              await assert.rejects(access(cloneDir), { code: "ENOENT" });
            }
          } finally {
            cli.kill("SIGKILL");
          }
        }
      }
    `;
    const result = evaluateCli(script, home);
    equal(result.status, 0, result.stderr);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test("FEP action exit statuses and stdout support scripts", async () => {
  const home = await mkdtemp(join(tmpdir(), "fedify-fep-cli-test-"));
  try {
    const original =
      "\uFEFF---\r\nstatus: DRAFT\r\nauthors: Example Author\r\n---\r\n" +
      "# FEP-22cd: Example\r\n\r\n[Example](https://example.org/)\r\n";
    const files = new Map([
      ["fep/22cd/fep-22cd.md", Buffer.from(original)],
      ["fep/171b/fep-171b.md", Buffer.from("# FEP-171b: Broken context\n")],
      ["fep/171b/context.jsonld", Buffer.from('{"@context":true}')],
    ]);
    await loadFepFiles(
      "refresh",
      () => Promise.resolve(files),
      join(home, "fedify", "fep"),
    );

    const runner = deno ? "./src/runner.ts" : "./dist/runner.js";
    const cli = (...args: string[]) => {
      const script = `
        import { parseCliProgram } from "${runner}";
        globalThis.fetch = () => Promise.resolve(new Response(null, { status: 503 }));
        const program = await parseCliProgram(${JSON.stringify(["--ignore-config", "fep", ...args])});
        await program.run();
      `;
      return evaluateCli(script, home);
    };

    for (const [args, expectedError] of [
      [["context", "22cd"], /no attached JSON-LD context/],
      [["context", "abcd", "--allow-missing"], /was not found/],
      [["context", "171b", "--allow-missing"], /Invalid JSON-LD context/],
      [["show", "22cd", "--refresh"], /HTTP 503/],
    ] as const) {
      const result = cli(...args);
      equal(result.status, 1, result.stderr);
      equal(result.stdout, "");
      match(result.stderr, expectedError);
    }
    const missing = cli("context", "22cd", "--allow-missing");
    equal(missing.status, 0, missing.stderr);
    equal(missing.stdout, "");
    equal(missing.stderr, "");
    const cached = cli("show", "22cd", "--offline");
    equal(cached.status, 0, cached.stderr);
    equal(cached.stdout, original);
    for (const flags of [["--expand-links"], ["--raw", "--expand-links"]]) {
      const result = cli("show", "22cd", "--offline", ...flags);
      equal(result.status, 0, result.stderr);
      equal(result.stdout, original);
    }
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});
