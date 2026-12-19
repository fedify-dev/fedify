import { parse } from "@optique/core";
import { deepStrictEqual, equal, match, ok } from "node:assert/strict";
import { test } from "node:test";
import { stripVTControlCharacters } from "node:util";
import { command } from "../runner.ts";
import { readFepDocument } from "./documents.ts";
import {
  renderFepContext,
  renderFepMarkdown,
  renderFepMatches,
} from "./render.ts";

test("FEP Markdown shows frontmatter below the title and keeps unknown fields", async () => {
  const document = readFepDocument(
    [
      "\uFEFF---",
      "status: DRAFT",
      "authors:",
      "  - First Author",
      "  - Second Author",
      "dateReceived: 2026-09-16",
      "discussionsTo: https://example.org/topic?a=b+c",
      "relatedFeps:",
      "  - FEP-171b",
      "  - https://w3id.org/fep/2931?rev=1#example",
      "extraField: true",
      "---",
      "# Example",
      "",
      "The proposal.",
    ].join("\r\n"),
  );
  const display = { tty: true, colors: false, width: 80 };
  const plain = await renderFepMarkdown(
    document.body,
    "22cd",
    display,
    document,
  );
  equal(
    plain,
    "Example\n=======\n\n" +
      "Status:        DRAFT\n" +
      "Authors:       First Author\n" +
      "               Second Author\n" +
      "Received:      2026-09-16\n" +
      "Discussion:    https://example.org/topic?a=b+c\n" +
      "Related FEPs:  FEP-171b\n" +
      "               https://w3id.org/fep/2931?rev=1#example\n" +
      "Extra Field:   true\n\n" +
      "The proposal.\n\n",
  );
  const narrow = await renderFepMarkdown(document.body, "22cd", display, {
    metadata: document.metadata,
    format: 18,
  });
  match(narrow, /^Authors:\n {2}First Author\n {2}Second Author$/m);
  const linked = await renderFepMarkdown(
    document.body,
    "22cd",
    {
      ...display,
      colors: true,
      hyperlinks: true,
    },
    document,
  );
  ok(linked.includes("\x1b]8;;https://example.org/topic?a=b+c\x07"));
  ok(linked.includes("\x1b]8;;https://w3id.org/fep/171b\x07"));
  ok(linked.includes("\x1b]8;;https://w3id.org/fep/2931?rev=1#example\x07"));
  const multiline = await renderFepMarkdown(
    document.body,
    "22cd",
    {
      ...display,
      colors: true,
      hyperlinks: true,
    },
    {
      metadata: { relatedFeps: "https://w3id.org/fep/17\n1b" },
    },
  );
  equal(multiline.includes("\x1b]8;;"), false);
});

test("FEP Markdown keeps the body with invalid or missing frontmatter", async () => {
  for (const source of [
    "---\nstatus: [\n---\n## Body\n",
    "---\n- status\n---\n## Body\n",
    "---\nkey: &x Draft\nstatus: *x\n---\n## Body\n",
    "## Body\n",
  ]) {
    const doc = readFepDocument(source);
    equal(doc.metadata, undefined);
    equal(
      await renderFepMarkdown(
        doc.body,
        "22cd",
        { tty: true, colors: false },
        doc,
      ),
      "Body\n----\n\n",
    );
  }
  const doc = readFepDocument(
    "---\nstatus: FINAL\n---\nBody without a title.\n",
  );
  equal(
    await renderFepMarkdown(
      doc.body,
      "22cd",
      { tty: true, colors: false },
      doc,
    ),
    "Status:  FINAL\n\nBody without a title.\n\n",
  );
});

test("FEP parser routes explicit and positional show through the same options", () => {
  const show = parse(command, ["fep", "show", "22cd", "--offline", "--raw"]);
  const shorthand = parse(command, ["fep", "FEP-22CD", "--offline", "--raw"]);
  deepStrictEqual(show, shorthand);
  equal(show.success, true);
  if (show.success) {
    equal(show.value.action, "show");
    equal(show.value.cache, "offline");
    ok("format" in show.value);
    equal(show.value.format, "raw");
  }

  for (const [args, format] of [
    [["22cd"], "auto"],
    [["22cd", "--word-wrap=80"], 80],
    [["show", "22cd", "--word-wrap", "40"], 40],
    [["show", "22cd", "--no-word-wrap"], "unwrapped"],
    [["22cd", "--raw", "--expand-links"], "raw"],
    [["show", "22cd", "--expand-links", "--word-wrap=80"], 80],
  ] as const) {
    const result = parse(command, ["fep", ...args]);
    ok(result.success && "format" in result.value);
    equal(result.value.format, format);
    equal(
      result.value.expandLinks,
      args.some((arg) => arg === "--expand-links"),
    );
  }
  const help = parse(command, ["fep"]);
  equal(help.success && help.value.action, "help");
  for (const args of [
    ["fep", "search"],
    ["fep", "shwo", "22cd"],
    ["fep", "show", "22cd", "--offline", "--refresh"],
    ["fep", "list", "--status", "invalid"],
    ["fep", "refresh", "--offline"],
    ["fep", "list", "--raw"],
    ["fep", "list", "--word-wrap=80"],
    ["fep", "list", "--expand-links"],
    ["fep", "22cd", "--word-wrap=0"],
    ["fep", "22cd", "--word-wrap=1.5"],
    ["fep", "show", "22cd", "--word-wrap=80", "--no-word-wrap"],
    ["fep", "22cd", "--no-word-wrap", "--raw"],
    ["fep", "22cd", "--raw", "--word-wrap=80"],
  ])
    equal(parse(command, args).success, false, args.join(" "));
});

test("FEP Markdown can show the clickable URL next to its clickable label", async () => {
  const target = "https://example.org/:smile:?x=a+b&y=2#part";
  const body = "[Reference](https://example.org/:smile:?x=a+b&amp;y=2#part)";
  const terminal = { tty: true, colors: true, hyperlinks: true, width: 42 };
  const expanded = await renderFepMarkdown(body, "22cd", terminal, {
    expandLinks: true,
  });
  const open = "\x1b]8;;" + target + "\x07";
  const close = "\x1b]8;;\x07";
  const parts = expanded.split(open);
  equal(parts.length, 3);
  match(stripVTControlCharacters(parts[1].split(close)[0]), /^Reference$/);
  match(parts[1].split(close)[1], /^\n\($/);
  equal(stripVTControlCharacters(parts[2].split(close)[0]), target);
  match(parts[2].split(close)[1], /^\)\n/);

  for (const display of [
    { ...terminal, hyperlinks: false },
    { ...terminal, colors: false },
    { ...terminal, tty: false },
  ]) {
    equal(
      await renderFepMarkdown(body, "22cd", display, { expandLinks: true }),
      await renderFepMarkdown(body, "22cd", display),
    );
  }
});

test("FEP hyperlinks allow explicit ports and exclude credentials", async () => {
  const rendered = await renderFepMarkdown(
    "[Port](https://example.org:8443/page) " +
      "[Credentials](https://:password@example.org/page)",
    "22cd",
    { tty: true, colors: true, hyperlinks: true },
  );
  equal(rendered.includes("\x1b]8;;https://example.org:8443/page\x07"), true);
  equal(rendered.includes("\x1b]8;;https://:password@example.org/page"), false);
  match(
    stripVTControlCharacters(rendered),
    /Credentials \(https:\/\/:password@example.org\/page\)/,
  );
});

test("FEP display keeps formatting and link destinations without terminal escapes", async () => {
  const plainTerminal = { tty: true, colors: false, width: 0 };
  const markdown = await renderFepMarkdown(
    "# Heading\n\n[Reference][r]\n\n[r]: https://w3id.org/fep/22cd\n",
    "22cd",
    plainTerminal,
  );
  match(markdown, /Heading/);
  match(markdown, /Reference \(https:\/\/w3id\.org\/fep\/22cd\)/);
  equal(markdown.includes("\x1b"), false);
  equal(
    renderFepContext({ "@context": { foo: true } }, plainTerminal),
    '{\n  "@context": {\n    "foo": true\n  }\n}\n',
  );
  equal(
    renderFepMatches(
      [
        {
          doc: {
            id: "22cd",
            status: "draft",
            title: "A\tB\nC",
            url: "https://w3id.org/fep/22cd",
            body: "",
          },
          snippet: "Only shown on a terminal.",
        },
      ],
      { tty: false, colors: false },
    ),
    "FEP-22cd\tdraft\tA B C\thttps://w3id.org/fep/22cd\n",
  );
});

test("FEP Markdown preserves decoded destinations without OSC 8", async () => {
  for (const colors of [false, true]) {
    const markdown = await renderFepMarkdown(
      "[Project](https://example.org/?a=1&#38;b=2) " +
        "[Literal](https://example.org/?a=1&#38;amp;b=2) " +
        "<https://example.org/?x=1&#38;y=2>x",
      "22cd",
      { tty: true, colors, hyperlinks: false },
      { format: "unwrapped" },
    );
    equal(
      stripVTControlCharacters(markdown).trim(),
      "Project (https://example.org/?a=1&b=2) " +
        "Literal (https://example.org/?a=1&amp;b=2) https://example.org/?x=1&y=2x",
    );
  }
});

test("FEP Markdown uses Setext titles and wraps prose at the selected width", async () => {
  const body = [
    "# 한글",
    "",
    "Details",
    "-------",
    "",
    "### Notes",
    "",
    "These words need to wrap.  ",
    "Hard break.",
    "",
    "- These words need to wrap.",
    "",
    "> These words need to wrap.",
    "",
    "```",
    "a code line stays intact",
    "# Not a section",
    "```",
    "",
    "## Next section",
    "",
    "Section text.",
  ].join("\n");
  const terminal = { tty: true, colors: false, width: 16 };
  const auto = await renderFepMarkdown(body, "22cd", terminal);
  match(auto, /^한글\n====\n\n\nDetails\n-------\n\n\n### Notes\n\nThese/);
  match(auto, /These words need\nto wrap\.\nHard break\./);
  match(auto, /^• These words\n {2}need to wrap\./m);
  match(auto, /^ {4}These words\n {4}need to\n {4}wrap\./m);
  match(
    auto,
    /^ {4}a code line stays intact\n {4}# Not a section\n\n\nNext section\n-{12}\n\nSection text\./m,
  );
  const narrow = await renderFepMarkdown(body, "22cd", terminal, {
    format: 12,
  });
  match(narrow, /These words\nneed to\nwrap\.\nHard break\./);
  const unwrapped = await renderFepMarkdown(body, "22cd", terminal, {
    format: "unwrapped",
  });
  match(unwrapped, /These words need to wrap\.\nHard break\./);
});

test("FEP Markdown aligns list content without indenting top-level markers", async () => {
  const body = [
    "- first item",
    "  - nested words wrap now.",
    "    - deep",
    "- [x] complete",
    "",
    "8. short",
    "9. These words wrap nicely.",
    "10. final",
    "",
    "---",
    "",
    "0. zero",
    "1. one",
  ].join("\n");
  const rendered = await renderFepMarkdown(body, "22cd", {
    tty: true,
    colors: false,
    width: 16,
  });
  match(
    rendered,
    /^• first item\n {4}• nested\n {6}words wrap\n {6}now\.\n {8}• deep\n• \[X\] complete\n\n/,
  );
  match(
    rendered,
    /^8\. {2}short\n9\. {2}These words\n {4}wrap nicely\.\n10\. final\n\n/m,
  );
  match(rendered, /^0\. zero\n1\. one\n\n$/m);
});

test("FEP Markdown wraps hyperlink labels without rewriting their targets", async () => {
  const body = [
    "See [a *linked* title](https://example.org/a+b?x=a+b&amp;y=2#part) today.",
    "",
    "[Related](../171b/fep-171b.md#history) [Section](#references)",
    "",
    "- [Cross reference](../2931/fep-2931.md)",
    "",
    "| Resource |",
    "| -------- |",
    "| [More](https://example.net/) |",
    "",
    "[Script](javascript:alert%281%29) [Control](https://example.net/&#27;test)",
  ].join("\n");
  const terminal = { tty: true, colors: true, hyperlinks: true, width: 15 };
  const linked = await renderFepMarkdown(body, "22cd", terminal);
  const targets = linked.split("\n").flatMap((line) => {
    const sequences = line
      .split("\x1b]8;;")
      .slice(1)
      .map((sequence) => sequence.slice(0, sequence.indexOf("\x07")));
    equal(sequences.length % 2, 0, JSON.stringify(line));
    return sequences.filter((sequence, index) => {
      equal(sequence === "", index % 2 === 1, JSON.stringify(line));
      return sequence !== "";
    });
  });
  equal(
    targets.filter((url) => url === "https://example.org/a+b?x=a+b&y=2#part")
      .length,
    2,
  );
  deepStrictEqual(
    new Set(targets),
    new Set([
      "https://example.org/a+b?x=a+b&y=2#part",
      "https://w3id.org/fep/171b#history",
      "https://w3id.org/fep/22cd#references",
      "https://w3id.org/fep/2931",
      "https://example.net/",
    ]),
  );
  const labels = linked
    .split("\x1b]8;;")
    .map((part, index) =>
      index === 0 ? part : part.slice(part.indexOf("\x07") + 1),
    )
    .join("");
  match(stripVTControlCharacters(labels), /See a linked\ntitle today\./);
  for (const display of [
    { ...terminal, hyperlinks: false },
    { ...terminal, colors: false },
    { ...terminal, tty: false },
  ]) {
    const plain = await renderFepMarkdown(body, "22cd", display, {
      format: "unwrapped",
    });
    equal(plain.includes("\x1b]8;;"), false);
    match(plain, /Related \(\.\.\/171b\/fep-171b\.md#history\)/);
  }
});
