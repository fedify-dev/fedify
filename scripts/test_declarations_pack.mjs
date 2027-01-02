import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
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

// The overloads of Context.sendActivity() accept the maxAttempts option only
// in combinations that the type checker sorts out through overload resolution,
// a discriminated union, and excess property checks.  Declaration bundling and
// the consumer's compiler options can change that outcome, so these calls are
// checked against the packed declarations, for both overloads, for both
// Context and the mock context of @fedify/testing, in ES module and CommonJS
// consumers, with exactOptionalPropertyTypes both on and off.
//
// Each rejected row names accepted rows that differ from it only in their
// option literals, so a rejection can come only from the combination of
// options, whatever TypeScript's messages say.  The control check also
// requires the reason TypeScript gives for each rejection to match the row's
// pattern, which is tied to the TypeScript version the harness uses.
const sendActivityRows = [
  { name: "limit", options: "{ maxAttempts: 1 }" },
  { name: "deferred limit", options: "{ immediate: false, maxAttempts: 1 }" },
  {
    name: "known deferred limit",
    options: "{ immediate: no, maxAttempts: 1 }",
  },
  { name: "omitted limit", options: "{ maxAttempts: undefined }" },
  { name: "immediate", options: "{ immediate: true }" },
  { name: "maybe immediate", options: "{ immediate: flag }" },
  { name: "existing options", options: "{ ...$existing }" },
  { name: "existing options object", options: "$existing" },
  { name: "extended options object", options: "$extended" },
  { name: "reusable options", options: "$reusable" },
  {
    name: "immediate limit",
    options: "{ immediate: true, maxAttempts: 1 }",
    rejection: {
      pairs: ["limit", "deferred limit", "immediate"],
      reason: /'number'.*'undefined'/,
    },
  },
  {
    name: "maybe immediate limit",
    options: "{ immediate: flag, maxAttempts: 1 }",
    rejection: {
      pairs: ["limit", "maybe immediate"],
      reason: /'boolean'.*'false'/,
    },
  },
  {
    name: "existing options with a limit",
    options: "{ ...$existing, maxAttempts: 1 }",
    rejection: {
      pairs: ["limit", "existing options"],
      reason: /'boolean( \| undefined)?'.*'false( \| undefined)?'/,
    },
  },
];
const sendActivityRecipients = {
  recipient: {
    recipients: "recipient",
    existing: "existing",
    extended: "extended",
    reusable: "reusable",
  },
  followers: {
    recipients: '"followers"',
    existing: "existingForCollection",
    extended: "extendedForCollection",
    reusable: "reusableForCollection",
  },
};
const sendActivityContexts = ["ctx", "testCtx"];
const sendActivityImports = {
  mts: `import * as fedify from "@fedify/fedify";
import * as testing from "@fedify/testing";`,
  cts: `import fedify = require("@fedify/fedify");
import testing = require("@fedify/testing");`,
};

for (const row of sendActivityRows) {
  for (const pair of row.rejection?.pairs ?? []) {
    const accepted = sendActivityRows.find((r) => r.name === pair);
    ok(accepted != null && accepted.rejection == null, `${row.name}: ${pair}`);
  }
}

/**
 * Writes the sendActivity() call matrix for one module kind.
 * @returns The generated source, and the rejected calls by line number.
 */
function sendActivityMatrix(extension) {
  const lines = [
    ...sendActivityImports[extension].split("\n"),
    "// The parameters of the overload for explicit recipients, as Parameters<>",
    "// would give those of the last overload only:",
    "type Overloads<T> = T extends {",
    "  (...args: infer A): unknown;",
    "  (...args: infer B): unknown;",
    "}",
    "  ? A | B",
    "  : never;",
    "type SendActivityParameters = Exclude<",
    '  Overloads<fedify.Context<void>["sendActivity"]>,',
    '  [unknown, "followers", ...unknown[]]',
    ">;",
    "interface Extended extends fedify.SendActivityOptions {",
    "  readonly label?: string;",
    "}",
    "interface ExtendedForCollection",
    "  extends fedify.SendActivityOptionsForCollection {",
    "  readonly label?: string;",
    "}",
    "// Never called; only type-checked:",
    "export async function sendActivityCalls(",
    "  ctx: fedify.Context<void>,",
    "  recipient: SendActivityParameters[1],",
    "  activity: SendActivityParameters[2],",
    "  flag: boolean,",
    "  no: false,",
    "  existing: fedify.SendActivityOptions,",
    "  existingForCollection: fedify.SendActivityOptionsForCollection,",
    "  extended: Extended,",
    "  extendedForCollection: ExtendedForCollection,",
    "): Promise<void> {",
    "  const testCtx = testing",
    "    .createFederation<void>()",
    '    .createContext(new URL("https://example.com/"), undefined);',
    '  const sender = { identifier: "alice" };',
    '  const reusable = { maxAttempts: 3, orderingKey: "key" } satisfies',
    "    fedify.SendActivityOptions & fedify.SendActivityAttemptOptions;",
    "  const reusableForCollection = { maxAttempts: 3, syncCollection: true } satisfies",
    "    fedify.SendActivityOptionsForCollection & fedify.SendActivityAttemptOptions;",
  ];
  const rejections = new Map();
  for (const context of sendActivityContexts) {
    for (const [kind, names] of Object.entries(sendActivityRecipients)) {
      for (const row of sendActivityRows) {
        const options = row.options
          .replace("$existing", names.existing)
          .replace("$extended", names.extended)
          .replace("$reusable", names.reusable);
        if (row.rejection != null) {
          lines.push(`  // @ts-expect-error ${row.name}`);
        }
        // Each call stays on one line, where TypeScript reports a rejection:
        lines.push(
          `  await ${context}.sendActivity(sender, ${names.recipients}, activity, ${options});`,
        );
        if (row.rejection != null) {
          rejections.set(lines.length, { context, kind, row });
        }
      }
    }
  }
  lines.push("}", "");
  return { source: lines.join("\n"), rejections };
}

/** Runs tsc and returns its diagnostics, each with its detail lines. */
function compile(cwd, tsc, project) {
  const result = spawnSync(
    process.execPath,
    [tsc, "-p", project, "--pretty", "false"],
    { cwd, env, encoding: "utf8" },
  );
  if (result.error) throw result.error;
  const diagnostics = [];
  // tsc ends lines with the platform's newline:
  for (const line of result.stdout.split(/\r?\n/)) {
    const match = /^(.+)\((\d+),\d+\): error (TS\d+): (.*)$/.exec(line);
    if (match != null) {
      diagnostics.push({
        file: match[1],
        line: Number(match[2]),
        code: match[3],
        message: match[4],
        details: [],
      });
    } else if (/^\s/.test(line) && diagnostics.length > 0) {
      diagnostics.at(-1).details.push(line.trim());
    } else if (line.trim() !== "") {
      diagnostics.push({
        file: "",
        line: 0,
        code: "",
        message: line,
        details: [],
      });
    }
  }
  return { status: result.status, stdout: result.stdout, diagnostics };
}

/**
 * Returns the detail lines that explain why the overload for the given kind
 * of recipients rejected a call.
 */
function overloadReason(diagnostic, kind) {
  const sections = [];
  for (const detail of diagnostic.details) {
    const header =
      /^Overload \d+ of \d+, '(.*)', gave the following error\.$/.exec(detail);
    if (header != null) {
      sections.push({ signature: header[1], details: [] });
    } else if (sections.length > 0) {
      sections.at(-1).details.push(detail);
    }
  }
  const section = sections.find((s) =>
    kind === "followers"
      ? s.signature.includes('recipients: "followers"')
      : !s.signature.includes('recipients: "followers"'),
  );
  ok(section != null, diagnostic.details.join("\n"));
  return section.details;
}

/**
 * Checks the sendActivity() call matrix against the packed declarations.
 */
function checkSendActivityMatrix(cwd, tsc) {
  const matrices = {};
  for (const extension of ["mts", "cts"]) {
    const matrix = sendActivityMatrix(extension);
    matrices[extension] = matrix;
    writeFileSync(join(cwd, `send-activity.${extension}`), matrix.source);
    // A copy without the directives, which keeps the line numbers:
    writeFileSync(
      join(cwd, `send-activity-control.${extension}`),
      matrix.source.replace(/\/\/ @ts-expect-error .*$/gm, "//"),
    );
  }
  for (const exactOptionalPropertyTypes of [false, true]) {
    const suffix = exactOptionalPropertyTypes ? "exact" : "loose";
    const compilerOptions = {
      module: "nodenext",
      strict: true,
      exactOptionalPropertyTypes,
      noEmit: true,
      skipLibCheck: false,
      lib: ["esnext", "dom"],
    };
    const project = `tsconfig.send-activity.${suffix}.json`;
    writeFileSync(
      join(cwd, project),
      JSON.stringify({
        compilerOptions,
        files: ["send-activity.mts", "send-activity.cts"],
      }),
    );
    const matrix = compile(cwd, tsc, project);
    strictEqual(matrix.status, 0, `${project}:\n${matrix.stdout}`);

    const controlProject = `tsconfig.send-activity-control.${suffix}.json`;
    writeFileSync(
      join(cwd, controlProject),
      JSON.stringify({
        compilerOptions,
        files: ["send-activity-control.mts", "send-activity-control.cts"],
      }),
    );
    const control = compile(cwd, tsc, controlProject);
    strictEqual(control.status, 2, `${controlProject}:\n${control.stdout}`);
    const unmatched = new Set(
      Object.entries(matrices).flatMap(([extension, { rejections }]) =>
        [...rejections.keys()].map((line) => `${extension}:${line}`),
      ),
    );
    for (const diagnostic of control.diagnostics) {
      const extension = /send-activity-control\.(mts|cts)$/.exec(
        diagnostic.file,
      )?.[1];
      const rejection = matrices[extension]?.rejections.get(diagnostic.line);
      ok(
        rejection != null,
        `${controlProject}: unexpected diagnostic:\n${control.stdout}`,
      );
      const where = `${controlProject}: ${extension}:${diagnostic.line} ${rejection.context} ${rejection.kind} ${rejection.row.name}`;
      ok(unmatched.delete(`${extension}:${diagnostic.line}`), where);
      strictEqual(diagnostic.code, "TS2769", `${where}\n${control.stdout}`);
      const reason = overloadReason(diagnostic, rejection.kind);
      ok(
        reason.some((line) => rejection.row.rejection.reason.test(line)),
        `${where}: unexpected reason:\n${reason.join("\n")}`,
      );
      ok(
        !reason.some((line) =>
          /Argument of type .* is not assignable to parameter of type '(Recipient|"followers")/.test(
            line,
          ),
        ),
        `${where}: rejected for its recipients:\n${reason.join("\n")}`,
      );
    }
    deepStrictEqual([...unmatched], [], `${controlProject}: not rejected`);
  }
}

function installConsumer(cwd, overrides, dependencies, devDependencies) {
  mkdirSync(cwd);
  writeFileSync(
    join(cwd, "package.json"),
    JSON.stringify({
      private: true,
      dependencies,
      devDependencies,
      pnpm: { overrides },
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
}

function installJsonldConsumer(cwd, tarballs, typescript, withTypes) {
  installConsumer(
    cwd,
    tarballs,
    {
      "@fedify/fedify": tarballs["@fedify/fedify"],
      "@fedify/testing": tarballs["@fedify/testing"],
      "@fedify/vocab-runtime": tarballs["@fedify/vocab-runtime"],
    },
    {
      typescript,
      ...(withTypes ? { "@types/jsonld": "1.5.15" } : {}),
    },
  );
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

const traceBase = "@opentelemetry/sdk-trace-base";
const trace = "@opentelemetry/sdk-trace";
const api = "@opentelemetry/api";
const otelProfiles = [
  { name: "without-trace-sdk" },
  {
    name: "trace-sdk-2",
    sdk: traceBase,
    version: "2.7.1",
    apiVersion: "1.9.1",
    argument: "exporter",
  },
  {
    name: "trace-sdk-3",
    sdk: trace,
    version: "3.2.0",
    apiVersion: "1.10.0",
    argument: "{ exporter }",
  },
];

function checkOtelDeclarations(cwd, profile, tarballs, typescript) {
  const { sdk } = profile;
  installConsumer(
    cwd,
    tarballs,
    {
      "@fedify/fedify": tarballs["@fedify/fedify"],
      ...(sdk ? { [sdk]: profile.version, [api]: profile.apiVersion } : {}),
    },
    { typescript },
  );
  const manifest = (name) =>
    JSON.parse(
      readFileSync(join(cwd, "node_modules", name, "package.json"), "utf8"),
    );
  const fedify = manifest("@fedify/fedify");
  for (const sdkName of [traceBase, trace]) {
    ok(
      !fedify.dependencies?.[sdkName] &&
        !fedify.peerDependencies?.[sdkName] &&
        !fedify.optionalDependencies?.[sdkName],
      `Fedify's manifest declares ${sdkName}`,
    );
  }
  if (sdk == null) {
    const packages = readdirSync(join(cwd, "node_modules/.pnpm"));
    ok(
      !packages.some((name) =>
        /^@opentelemetry\+sdk-trace(?:-base)?@/.test(name),
      ),
      "The SDK-free Fedify installation contains a trace SDK",
    );
    copyFileSync(
      join(repo, "scripts/otel_export_smoke.mjs"),
      join(cwd, "otel_export_smoke.mjs"),
    );
  } else {
    strictEqual(manifest(sdk).version, profile.version);
    strictEqual(manifest(api).version, profile.apiVersion);
  }

  for (const extension of ["mts", "cts"]) {
    const esm = extension === "mts";
    const fedifyImports = esm
      ? `import * as fedify from "@fedify/fedify";
import * as otel from "@fedify/fedify/otel";`
      : `import fedify = require("@fedify/fedify");
import otel = require("@fedify/fedify/otel");`;
    const sdkImports = esm
      ? `import * as sdk from "${sdk}";`
      : `import sdk = require("${sdk}");`;
    writeFileSync(
      join(cwd, `otel.${extension}`),
      fedifyImports +
        `
const exporter = new otel.FedifySpanExporter(new fedify.MemoryKvStore());
const structural: otel.SpanExporter = exporter;
void structural;
exporter.export([], ({ code }) => {
  if (code === 0 || code === 1) return;
  const exhaustive: never = code;
  void exhaustive;
});
` +
        (sdk
          ? sdkImports +
            `
const processor = new sdk.SimpleSpanProcessor(${profile.argument});
const native: sdk.SpanExporter = exporter;
declare const spans: sdk.ReadableSpan[];
declare const callback: Parameters<sdk.SpanExporter["export"]>[1];
exporter.export(spans, callback);
void processor;
void native;
`
          : ""),
    );
    if (sdk == null) {
      const runtime = esm
        ? fedifyImports
        : `
const fedify = require("@fedify/fedify");
const otel = require("@fedify/fedify/otel");`;
      const smoke = esm
        ? "await checkOtelExport(otel.FedifySpanExporter, fedify.MemoryKvStore);"
        : `
import("./otel_export_smoke.mjs").then(({ checkOtelExport }) =>
  checkOtelExport(otel.FedifySpanExporter, fedify.MemoryKvStore)
).catch((error) => { console.error(error); process.exitCode = 1; });`;
      const file = esm ? "smoke.mjs" : "smoke.cjs";
      writeFileSync(
        join(cwd, file),
        (esm
          ? 'import { checkOtelExport } from "./otel_export_smoke.mjs";\n'
          : "") +
          runtime +
          "\n" +
          smoke,
      );
      run(process.execPath, [file], cwd);
    }
  }
  for (const exactOptionalPropertyTypes of [false, true]) {
    writeFileSync(
      join(cwd, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: {
          module: "nodenext",
          strict: true,
          noEmit: true,
          skipLibCheck: false,
          exactOptionalPropertyTypes,
          lib: ["esnext", "dom"],
        },
        files: ["otel.mts", "otel.cts"],
      }),
    );
    run(
      process.execPath,
      ["node_modules/typescript/bin/tsc", "--pretty", "false"],
      cwd,
    );
  }
  console.log(`Packed OpenTelemetry declarations passed: ${profile.name}`);
}

function checkPackedDebugger(cwd, tarballs) {
  installConsumer(
    cwd,
    tarballs,
    {
      "@fedify/fedify": tarballs["@fedify/fedify"],
      "@fedify/debugger": tarballs["@fedify/debugger"],
      [api]: "1.9.1",
    },
    {},
  );
  writeFileSync(
    join(cwd, "smoke.mjs"),
    `
import { ok, strictEqual } from "node:assert/strict";
import { createRequire } from "node:module";
import { setImmediate } from "node:timers/promises";
import { createFederation, MemoryKvStore } from "@fedify/fedify";
import { createFederationDebugger } from "@fedify/debugger";
import { trace } from "@opentelemetry/api";

const require = createRequire(import.meta.url);
const manifest = require.resolve("@fedify/debugger/package.json");
ok(require(manifest).dependencies["@opentelemetry/sdk-trace-base"]);
const sdk = createRequire(manifest)("@opentelemetry/sdk-trace-base/package.json");
ok(sdk.version.startsWith("2."));

const debuggerFederation = createFederationDebugger(createFederation({ kv: new MemoryKvStore() }));
const span = trace.getTracer("pack-test").startSpan("send");
span.addEvent("activitypub.activity.sent", { "activitypub.activity.type": "Create" });
const { traceId } = span.spanContext();
span.end();
await setImmediate();
const response = await debuggerFederation.fetch(
  new Request("https://example.com/__debug__/api/traces"), { contextData: undefined }
);
strictEqual(response.status, 200);
ok((await response.json()).some((record) => record.traceId === traceId));
`,
  );
  run(process.execPath, ["smoke.mjs"], cwd);
  console.log("Packed debugger exported and queried a span");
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
    "debugger",
    "fedify",
    "testing",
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
  for (const profile of otelProfiles) {
    checkOtelDeclarations(
      join(root, profile.name),
      profile,
      tarballs,
      typescript,
    );
  }
  checkPackedDebugger(join(root, "debugger"), tarballs);
  for (const withTypes of [false, true]) {
    const cwd = join(root, withTypes ? "with-types" : "without-types");
    installJsonldConsumer(cwd, tarballs, typescript, withTypes);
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
      // Before the next check, which edits the installed declarations:
      checkSendActivityMatrix(cwd, tsc);
      console.log("Packed sendActivity() overloads passed");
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
