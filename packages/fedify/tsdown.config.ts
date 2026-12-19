import { glob, readFile, writeFile } from "node:fs/promises";
import { join, sep } from "node:path";
import { defineConfig } from "tsdown";
import {
  temporalPolyfillCjsBanner,
  temporalPolyfillCjsDeps,
  temporalPolyfillEsmBanner,
  temporalPolyfillImportPlugin,
  temporalPolyfillIntro,
} from "../../scripts/tsdown/temporal.mts";

const workersTests = process.env.FEDIFY_TEST_CFWORKERS === "true";

function isTestingHelperImporter(importer: string | undefined): boolean {
  const normalized = importer?.replaceAll(sep, "/");
  return normalized?.includes("/src/testing/") ?? false;
}

const temporalReference = `/// <reference lib="esnext.temporal" />`;
const runtimeReexport = `export * from "@fedify/vocab-runtime";`;
const runtimeDeclaration = `${temporalReference}\n${runtimeReexport}\n`;

export default [
  defineConfig({
    entry: [
      "./src/mod.ts",
      "./src/compat/mod.ts",
      "./src/delivery-suspension/mod.ts",
      "./src/federation/mod.ts",
      "./src/nodeinfo/mod.ts",
      "./src/otel/mod.ts",
      "./src/runtime/mod.ts",
      "./src/utils/mod.ts",
      "./src/sig/mod.ts",
      "./src/vocab/mod.ts",
    ],
    dts: { compilerOptions: { isolatedDeclarations: true, declaration: true } },
    format: {
      esm: {
        banner: temporalPolyfillEsmBanner(
          `import { URLPattern } from "urlpattern-polyfill";`,
        ),
      },
      cjs: {
        deps: temporalPolyfillCjsDeps({
          neverBundle: [/^node:/],
        }),
        plugins: [temporalPolyfillImportPlugin],
        banner: temporalPolyfillCjsBanner(
          `const { URLPattern } = require("urlpattern-polyfill");`,
        ),
      },
    },
    platform: "neutral",
    deps: { neverBundle: [/^node:/] },
    hooks: {
      async "build:done"({ chunks, options }) {
        if (options.format !== "cjs" || !options.dts) return;

        // When forward-merging, check this branch's declaration path, Temporal
        // reference, and Rolldown output. Only this pure forwarding entry
        // should lose the bundler helpers that leaked into its declarations.
        const fileName = "runtime/mod.d.cts";
        if (!chunks.some((chunk) => chunk.fileName === fileName)) {
          throw new Error(`Missing generated declaration: ${fileName}`);
        }
        const source = await readFile(
          join(options.cwd ?? ".", "src/runtime/mod.ts"),
          "utf8",
        );
        if (
          source.replace(/^\/\*\*[\s\S]*?\*\//, "").trim() !== runtimeReexport
        ) {
          throw new Error("Unexpected runtime forwarding source");
        }
        const path = join(options.outDir, fileName);
        const declaration = (await readFile(path, "utf8")).trimEnd();
        if (declaration === runtimeDeclaration.trimEnd()) return;

        const expected = String.raw`${runtimeDeclaration}
//#region \0rolldown/runtime.js

//#endregion
export { __reExport as n, __exportAll as t };`;
        if (declaration !== expected) {
          throw new Error(`Unexpected runtime declaration: ${path}`);
        }
        await writeFile(path, runtimeDeclaration);
      },
    },
  }),
  defineConfig({
    outDir: "dist-tests",
    entry: [
      "./src/testing/mod.ts",
      ...(await Array.fromAsync(glob(`src/**/*.test.ts`))).map((f) =>
        f.replace(sep, "/"),
      ),
    ],
    deps: {
      neverBundle: (id: string, parentId?: string) => {
        if (id.startsWith("node:")) return true;
        if (id !== "@fedify/fixture") return;
        return !workersTests && !isTestingHelperImporter(parentId);
      },
      // Workers need one bundled fixture registry shared by helpers and tests.
      // Normal builds keep it external for test files so that pnpm pack
      // --recursive does not try to resolve the private package:
      alwaysBundle: (id: string, importer: string | undefined) => {
        if (id !== "@fedify/fixture") return;
        return workersTests || isTestingHelperImporter(importer);
      },
    },
    inputOptions: {
      onwarn(warning, defaultHandler) {
        if (
          warning.code === "UNRESOLVED_IMPORT" &&
          warning.id?.endsWith(join("testing", "mod.ts")) &&
          warning.exporter === "bun:test"
        ) {
          return;
        }
        defaultHandler(warning);
      },
    },
    outputOptions: {
      intro: `${temporalPolyfillIntro}
      import { URLPattern } from "urlpattern-polyfill";
      globalThis.addEventListener = () => {};
    `,
    },
  }),
];

// cSpell: ignore onwarn
