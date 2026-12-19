import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../", import.meta.url));
const root = mkdtempSync(join(tmpdir(), "fedify-declarations-pack-"));
const env = Object.fromEntries(
  Object.entries(process.env).filter(
    ([key]) =>
      !/^npm_config_/i.test(key) && key !== "NODE_PATH" && key !== "NODE_ENV",
  ),
);

function run(command, args, cwd) {
  try {
    execFileSync(command, args, { cwd, env, encoding: "utf8" });
  } catch (error) {
    process.stderr.write(error.stdout ?? "");
    process.stderr.write(error.stderr ?? "");
    throw error;
  }
}

const imports = {
  mts: `import * as runtime from "@fedify/fedify/runtime";
import * as vocabRuntime from "@fedify/vocab-runtime";
import jsonld from "@fedify/vocab-runtime/jsonld";`,
  cts: `import runtime = require("@fedify/fedify/runtime");
import vocabRuntime = require("@fedify/vocab-runtime");
import jsonld = require("@fedify/vocab-runtime/jsonld");`,
};
const document = { "https://example.com/name": "Example" };
const typeChecks = `
const loader: runtime.DocumentLoader = vocabRuntime.getDocumentLoader();
const LanguageString: typeof vocabRuntime.LanguageString = runtime.LanguageString;
void loader;
void LanguageString;
void jsonld.expand(${JSON.stringify(document)});
type IsAny<T> = 0 extends 1 & T ? true : false;
`;
const runtimeChecks = `
assert.deepEqual(Object.keys(runtime).sort(), Object.keys(vocabRuntime).sort());
assert.equal(runtime.LanguageString, vocabRuntime.LanguageString);
assert.equal(runtime.getDocumentLoader, vocabRuntime.getDocumentLoader);
jsonld.expand(${JSON.stringify(document)}).then((expanded) => {
  assert.deepEqual(expanded, [{
    "https://example.com/name": [{ "@value": "Example" }],
  }]);
}).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
`;

function installConsumer(cwd, tarballs, typescript, withTypes) {
  mkdirSync(cwd);
  writeFileSync(
    join(cwd, "package.json"),
    JSON.stringify({
      private: true,
      dependencies: {
        "@fedify/fedify": tarballs["@fedify/fedify"],
        "@fedify/vocab-runtime": tarballs["@fedify/vocab-runtime"],
      },
      devDependencies: {
        typescript,
        ...(withTypes ? { "@types/jsonld": "1.5.15" } : {}),
      },
      pnpm: { overrides: tarballs },
    }),
  );
  writeFileSync(
    join(cwd, ".npmrc"),
    [
      "node-linker=isolated",
      "modules-dir=node_modules",
      "virtual-store-dir=node_modules/.pnpm",
      "hoist=false",
      "public-hoist-pattern[]=",
      "shamefully-hoist=false",
      "auto-install-peers=false",
      "enable-global-virtual-store=false",
      "strict-peer-dependencies=true",
      // The diagnostic control edits only this consumer's installed files.
      "package-import-method=copy",
    ].join("\n") + "\n",
  );
  run("pnpm", ["install", "--ignore-scripts", "--no-frozen-lockfile"], cwd);
  ok(!existsSync(join(cwd, "node_modules/.pnpm/node_modules")));
  writeFileSync(
    join(cwd, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        module: "nodenext",
        strict: true,
        noEmit: true,
        skipLibCheck: false,
        lib: ["esnext", "dom"],
      },
      files: ["consumer.mts", "consumer.cts"],
    }),
  );
  for (const [extension, header] of Object.entries(imports)) {
    const jsonldTypeCheck = withTypes
      ? `import * as installedJsonld from "jsonld";
const untyped: IsAny<typeof jsonld> = false;
const check: typeof installedJsonld = jsonld;
const reverse: typeof jsonld = check;
// @ts-expect-error The consumer's installed jsonld type rejects numbers.
void jsonld.expand(123);
void reverse;`
      : `const untyped: IsAny<typeof jsonld> = true;
void jsonld.expand(${JSON.stringify(document)}, { safe: true });`;
    writeFileSync(
      join(cwd, `consumer.${extension}`),
      header + typeChecks + jsonldTypeCheck + "\nvoid untyped;\n",
    );
  }
}

function checkSuppressedDiagnostics(cwd, tsc) {
  const require = createRequire(join(cwd, "package.json"));
  const declarations = join(
    dirname(require.resolve("@fedify/vocab-runtime/package.json")),
    "dist",
  );
  const expected = [];
  for (const extension of ["cts", "ts"]) {
    const name = `jsonld.d.${extension}`;
    const path = join(declarations, name);
    const lines = readFileSync(path, "utf8").split("\n");
    const index = lines.findIndex((line) =>
      line.startsWith("// @ts-ignore TS7016:"),
    );
    ok(index >= 0, `${name} must suppress the optional type import`);
    lines.splice(index, 1);
    ok(/^import \* as [\w$]+ from "jsonld";$/.test(lines[index]));
    expected.push([name, index + 1]);
    writeFileSync(path, lines.join("\n"));
  }
  const result = spawnSync(process.execPath, [tsc, "--pretty", "false"], {
    cwd,
    env,
    encoding: "utf8",
  });
  if (result.error) throw result.error;
  strictEqual(result.status, 2, result.stdout + result.stderr);
  const diagnostics = result.stdout
    .split("\n")
    .filter((line) => /error TS\d+:/.test(line));
  const actual = diagnostics.map((line) => {
    const match =
      /(?:^|[\\/])(jsonld\.d\.c?ts)\((\d+),\d+\): error TS7016: .*module 'jsonld'/.exec(
        line,
      );
    ok(match, `Unexpected diagnostic: ${line}`);
    return [match[1], Number(match[2])];
  });
  deepStrictEqual(actual.sort(), expected.sort(), result.stdout);
}

try {
  const tarballs = {};
  for (const name of [
    "fedify",
    "uri-template",
    "vocab-runtime",
    "vocab",
    "vocab-tools",
    "webfinger",
  ]) {
    const tarball = join(root, `${name}.tgz`);
    run(
      "pnpm",
      ["--config.ignore-scripts=true", "pack", "--out", tarball],
      join(repo, "packages", name),
    );
    tarballs[`@fedify/${name}`] = `file:${tarball}`;
  }
  const typescript = JSON.parse(
    readFileSync(
      join(repo, "packages/fedify/node_modules/typescript/package.json"),
      "utf8",
    ),
  ).version;
  for (const withTypes of [false, true]) {
    const cwd = join(root, withTypes ? "with-types" : "without-types");
    installConsumer(cwd, tarballs, typescript, withTypes);
    const tsc = join(cwd, "node_modules/typescript/bin/tsc");
    run(process.execPath, [tsc, "--pretty", "false"], cwd);
    if (!withTypes) {
      writeFileSync(
        join(cwd, "smoke.mjs"),
        'import assert from "node:assert/strict";\n' +
          imports.mts +
          "\n" +
          runtimeChecks,
      );
      writeFileSync(
        join(cwd, "smoke.cjs"),
        `const assert = require("node:assert/strict");
const runtime = require("@fedify/fedify/runtime");
const vocabRuntime = require("@fedify/vocab-runtime");
const jsonld = require("@fedify/vocab-runtime/jsonld");\n` + runtimeChecks,
      );
      run(process.execPath, ["smoke.mjs"], cwd);
      run(process.execPath, ["smoke.cjs"], cwd);
      checkSuppressedDiagnostics(cwd, tsc);
    }
    console.log(
      `Packed declarations passed ${
        withTypes ? "with" : "without"
      } @types/jsonld`,
    );
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}
