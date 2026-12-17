import { parse } from "@optique/core";
import { deepStrictEqual, equal, match } from "node:assert/strict";
import { test } from "node:test";
import { command } from "../runner.ts";
import {
  renderFepContext,
  renderFepMarkdown,
  renderFepMatches,
} from "./render.ts";

test("FEP parser routes explicit and positional show through the same options", () => {
  const show = parse(command, ["fep", "show", "22cd", "--offline", "--raw"]);
  const shorthand = parse(command, ["fep", "FEP-22CD", "--offline", "--raw"]);
  deepStrictEqual(show, shorthand);
  equal(show.success, true);
  if (show.success) {
    equal(show.value.action, "show");
    equal(show.value.cache, "offline");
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
  ])
    equal(parse(command, args).success, false, args.join(" "));
});

test("FEP display keeps formatting and link destinations without terminal escapes", async () => {
  const plainTerminal = { tty: true, colors: false, width: 0 };
  const markdown = await renderFepMarkdown(
    "# Heading\n\n[Reference][r]\n\n[r]: https://w3id.org/fep/22cd\n",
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
