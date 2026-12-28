import { deepStrictEqual, ok, rejects } from "node:assert/strict";
import { describe, it } from "node:test";
import { createJqPrinter, JqFilterError, type JqOption } from "./jq.ts";

async function print(
  option: JqOption,
  documents: readonly unknown[],
  separator?: string,
) {
  let output = "";
  let diagnostics = "";
  const printJq = await createJqPrinter(option, separator, (text) => {
    diagnostics += text;
  });
  for (const document of documents) {
    await printJq(document, (text) => {
      output += text;
      return Promise.resolve();
    });
  }
  return { output, diagnostics };
}

describe("createJqPrinter()", () => {
  const document = { text: ' a\n  "b" ', list: ["x", 1, null, { y: "z" }] };

  it("prints each result as JSON on its own line", async () => {
    const { output } = await print({ filter: ".text, .list", raw: false }, [
      document,
    ]);
    deepStrictEqual(output, '" a\\n  \\"b\\" "\n["x",1,null,{"y":"z"}]\n');
  });

  it("prints only strings without quotes in raw mode", async () => {
    const { output } = await print({ filter: ".text, .list[]", raw: true }, [
      document,
    ]);
    deepStrictEqual(output, ' a\n  "b" \nx\n1\nnull\n{"y":"z"}\n');
  });

  it("prints an empty string as one blank line in raw mode", async () => {
    const { output } = await print({ filter: '""', raw: true }, [document]);
    deepStrictEqual(output, "\n");
  });

  it("keeps numbers as jq printed them", async () => {
    const filter = "12345678901234567890, 1.50";
    for (const raw of [false, true]) {
      const { output } = await print({ filter, raw }, [document]);
      deepStrictEqual(output, "12345678901234567890\n1.50\n");
    }
  });

  it("writes separators only between documents with results", async () => {
    const { output } = await print(
      { filter: ".n // empty", raw: false },
      [{}, { n: 1 }, {}, { n: 2 }, {}],
      "----",
    );
    deepStrictEqual(output, "1\n----\n2\n");
  });

  it("accepts a filter starting with a hyphen", async () => {
    const { output } = await print({ filter: "-.n", raw: false }, [{ n: 1 }]);
    deepStrictEqual(output, "-1\n");
  });

  it("passes what jq writes to stderr without failing", async () => {
    const { output, diagnostics } = await print(
      { filter: '"seen" | debug', raw: true },
      [document],
    );
    deepStrictEqual(output, "seen\n");
    deepStrictEqual(diagnostics, '["DEBUG:","seen"]\n');
  });

  it("throws on a syntax error", async () => {
    await rejects(print({ filter: ".[", raw: false }, [document]), (error) => {
      ok(error instanceof JqFilterError);
      ok(error.message.includes("syntax error"), error.message);
      return true;
    });
  });

  it("prints the results produced before a runtime error", async () => {
    let output = "";
    const printJq = await createJqPrinter(
      { filter: '1, error("boom")', raw: false },
      undefined,
      () => {},
    );
    await rejects(
      printJq(document, (text) => {
        output += text;
        return Promise.resolve();
      }),
      (error) => error instanceof JqFilterError && /boom/.test(error.message),
    );
    deepStrictEqual(output, "1\n");
  });
});
