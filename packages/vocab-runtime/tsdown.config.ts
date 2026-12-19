import { glob, readFile, writeFile } from "node:fs/promises";
import { join, sep } from "node:path";
import { defineConfig } from "tsdown";

const optionalTypesComment =
  "// @ts-ignore TS7016: Preserve consumer-provided jsonld types when available.";

export default [
  defineConfig({
    entry: [
      "src/mod.ts",
      "src/internal.ts",
      "src/internal/jsonld-cache.ts",
      "src/internal/portable-dereference.ts",
      "src/internal/raw-property.ts",
      "src/internal/signed-representation.ts",
      "src/jsonld.ts",
      "src/temporal.ts",
    ],
    dts: { compilerOptions: { isolatedDeclarations: true, declaration: true } },
    format: ["esm", "cjs"],
    platform: "neutral",
    deps: { neverBundle: [/^node:/] },
    banner: {
      dts: `/// <reference lib="esnext.temporal" />`,
    },
    hooks: {
      async "build:done"({ chunks, options }) {
        if (!options.dts) return;

        // When forward-merging, verify how tsdown emits this import in each
        // format. Keep its type resolution so consumers retain the jsonld
        // types they already use, or the existing any when none are installed.
        const fileName =
          options.format === "cjs" ? "jsonld.d.cts" : "jsonld.d.ts";
        if (!chunks.some((chunk) => chunk.fileName === fileName)) {
          throw new Error(`Missing generated declaration: ${fileName}`);
        }
        const path = join(options.outDir, fileName);
        const lines = (await readFile(path, "utf8")).split("\n");
        const typeImport = /^import \* as [\w$]+ from "jsonld";$/;
        const index = lines.findIndex((line) => typeImport.test(line));
        if (
          index < 0 ||
          index !== lines.findLastIndex((line) => typeImport.test(line))
        ) {
          throw new Error(`Expected one jsonld type import in ${path}`);
        }
        if (lines[index - 1] === optionalTypesComment) return;
        lines.splice(index, 0, optionalTypesComment);
        await writeFile(path, lines.join("\n"));
      },
    },
  }),
  defineConfig({
    outDir: "dist/tests",
    entry: [
      ...(await Array.fromAsync(glob(`src/**/*.test.ts`))),
      // Run by the Node.js pinner tests in a child process, since Node.js
      // cannot run TypeScript sources without flags before 22.6.0:
      "src/pinners/testdata/node-child.ts",
    ].map((f) => f.replace(sep, "/")),
    format: ["esm", "cjs"],
    platform: "node",
    deps: { neverBundle: [/^node:/, "@fedify/fixture"] },
  }),
];
