import chalk from "chalk";
import { Buffer } from "node:buffer";
import process from "node:process";
import { stripVTControlCharacters } from "node:util";
import type { FepMatch } from "./documents.ts";
import { formatObject } from "../utils.ts";
import { fepId, fepUrl } from "./paths.ts";

export interface Display {
  readonly tty: boolean;
  readonly colors: boolean;
  readonly width?: number;
  readonly hyperlinks?: boolean;
}

export function terminalDisplay(): Display {
  const tty = process.stdout.isTTY === true;
  return {
    tty,
    colors: tty && !process.env.NO_COLOR,
    width: process.stdout.columns,
  };
}

function safeText(text: string): string {
  return Array.from(stripVTControlCharacters(text), (char) => {
    const code = char.charCodeAt(0);
    return (code < 32 && char !== "\n" && char !== "\t") ||
      (code >= 127 && code <= 159)
      ? ""
      : char;
  }).join("");
}

const oscLink = "\x1b]8;;";
const oscEnd = "\x07";
const oscLinkPattern = oscLink.replace("]", "\\]");
const oscTarget = new RegExp(
  `${oscLinkPattern}(?:(\\d+)${oscEnd}|url-(\\d+)${oscEnd}(x*)|plain-(\\d+)${oscEnd}x*${oscLinkPattern}${oscEnd})`,
  "g",
);

const metadataLabels = new Map([
  ["discussionsTo", "Discussion"],
  ["dateReceived", "Received"],
  ["dateFinalized", "Finalized"],
  ["dateWithdrawn", "Withdrawn"],
  ["relatedFeps", "Related FEPs"],
]);

function metadataText(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value) ?? "null";
  } catch {
    return "…";
  }
}

function hyperlinkTarget(href: string, id: string): string | undefined {
  if (safeText(href) !== href || /[\t\n]/.test(href)) return undefined;
  if (!/^(?:https?:)?\/\//i.test(href)) {
    const target = href.startsWith("#") ? id : fepId(href, id);
    if (target == null) return undefined;
    href = fepUrl(target) + (/[?#].*$/.exec(href)?.[0] ?? "");
  }
  try {
    const url = new URL(href, fepUrl(id));
    if (
      (url.protocol === "https:" || url.protocol === "http:") &&
      url.username === "" &&
      url.password === ""
    )
      return url.href;
  } catch {
    // Invalid destinations still have a readable fallback.
  }
}

export async function renderFepMarkdown(
  body: string,
  id: string,
  display: Display,
  {
    format = "auto",
    expandLinks = false,
    metadata,
  }: {
    format?: "auto" | "unwrapped" | number;
    expandLinks?: boolean;
    metadata?: Readonly<Record<string, unknown>>;
  } = {},
): Promise<string> {
  const [
    { Marked },
    { markedTerminal },
    { decodeHTMLStrict },
    { createSupportsHyperlinks },
    { default: stringWidth },
    { default: wrapAnsi },
  ] = await Promise.all([
    import("marked"),
    import("marked-terminal"),
    import("entities"),
    import("supports-hyperlinks"),
    import("string-width"),
    import("wrap-ansi"),
  ]);
  const hyperlinks =
    display.tty &&
    display.colors &&
    (display.hyperlinks ?? createSupportsHyperlinks(process.stdout));
  const width =
    typeof format === "number"
      ? format
      : display.width != null && display.width > 0
        ? display.width
        : 80;
  const targets: string[] = [];
  const tab = 4; // marked-terminal's indentation for quotes.
  const nestedListPadding = "  ";
  let indent = 0;
  function indented(columns: number, render: () => string): string {
    indent += columns;
    try {
      return render();
    } finally {
      indent -= columns;
    }
  }
  function wrapProse(text: string, prefix = ""): string {
    return text
      .split("\r")
      .map((line, index) => {
        const paragraph =
          (index === 0 ? prefix : "") + line.replaceAll("\n", " ");
        return format === "unwrapped"
          ? paragraph
          : wrapAnsi(paragraph, Math.max(1, width - indent));
      })
      .join("\n");
  }
  function renderLink(label: string, target: string, expanded = false): string {
    // Keep destinations out of the renderer's text transforms while
    // wrap-ansi lays out the visible labels.
    const index = targets.push(target) - 1;
    const start = oscLink + index + oscEnd;
    const end = oscLink + oscEnd;
    const link = label
      .split("\r")
      .map((line) => start + chalk.blue.underline(line) + end)
      .join("\r");
    if (!expanded) return link;
    // Keep the address the correct width during wrapping.
    return (
      link +
      ` (${oscLink}url-${index}${oscEnd}${"x".repeat(stringWidth(target))}${end})`
    );
  }
  function renderMetadata(): string {
    const entries = Object.entries(metadata ?? {}).flatMap(([key, value]) => {
      const label =
        metadataLabels.get(key) ??
        safeText(key)
          .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
          .replace(/[\s_-]+/gu, " ")
          .trim()
          .replace(/^\p{L}/u, (first) => first.toUpperCase());
      return label === "" ? [] : [{ key, label: label + ":", value }];
    });
    if (entries.length === 0) return "";
    const labelWidth = entries.reduce(
      (longest, { label }) => Math.max(longest, stringWidth(label)),
      0,
    );
    const stacked = width - labelWidth < 16;
    const offset = stacked ? 2 : labelWidth + 2;
    const continuation = " ".repeat(offset);
    return (
      entries
        .map(({ key, label, value }) => {
          const values =
            Array.isArray(value) && value.length > 0 ? value : [value];
          const lines = values.flatMap((item) => {
            const raw = metadataText(item);
            const text = safeText(raw.replace(/\r\n/g, "\n")).replaceAll(
              "\t",
              " ",
            );
            let rendered = text;
            if (hyperlinks && raw === text && !text.includes("\n")) {
              const related = key === "relatedFeps" ? fepId(text) : undefined;
              const target = /^https?:\/\//i.test(text)
                ? hyperlinkTarget(text, id)
                : related == null
                  ? undefined
                  : fepUrl(related);
              if (target != null) rendered = renderLink(text, target);
            }
            return rendered
              .split("\n")
              .flatMap((line) =>
                (format === "unwrapped"
                  ? line
                  : wrapAnsi(line, Math.max(1, width - offset))
                ).split("\n"),
              );
          });
          const heading = display.colors ? chalk.bold(label) : label;
          if (stacked) {
            return [
              heading,
              ...lines.map((line) => line && continuation + line),
            ].join("\n");
          }
          const [first, ...rest] = lines;
          return [
            first === ""
              ? heading
              : heading + " ".repeat(offset - stringWidth(label)) + first,
            ...rest.map((line) => line && continuation + line),
          ].join("\n");
        })
        .join("\n") + "\n\n"
    );
  }
  const terminal = markedTerminal({
    paragraph: wrapProse,
    showSectionPrefix: false,
  });
  const parser = new Marked(terminal);
  const sectionHeadings = new WeakSet();
  let titleHeading: object | undefined;
  parser.use({
    hooks: {
      processAllTokens(tokens) {
        let firstBlock = true;
        for (const token of tokens) {
          if (token.type === "space") continue;
          if (token.type === "heading") {
            if (!firstBlock) sectionHeadings.add(token);
            else if (token.depth === 1) titleHeading = token;
          }
          firstBlock = false;
        }
        return tokens;
      },
    },
    renderer: {
      br: () => "\r",
      blockquote(token) {
        return indented(tab, () =>
          terminal.renderer.blockquote.call(this, token),
        );
      },
      heading(token) {
        const { depth } = token;
        const text = terminal.renderer.heading.call(this, token).trimEnd();
        const title = wrapProse(text, depth > 2 ? "#".repeat(depth) + " " : "");
        const separator = sectionHeadings.has(token) ? "\n" : "";
        if (depth > 2) return separator + title + "\n\n";
        const columns = title
          .split("\n")
          .reduce((longest, line) => Math.max(longest, stringWidth(line)), 1);
        return (
          separator +
          title +
          "\n" +
          (depth === 1 ? "=" : "-").repeat(columns) +
          "\n\n" +
          (token === titleHeading ? renderMetadata() : "")
        );
      },
      list(token) {
        const start = typeof token.start === "number" ? token.start : 1;
        const markerWidth = token.ordered
          ? String(start + token.items.length - 1).length + 2
          : 2;
        const items = token.items.map((item, index) => {
          const marker = token.ordered
            ? `${start + index}.`.padEnd(markerWidth)
            : "• ";
          const checkbox = item.task ? (item.checked ? "[X] " : "[ ] ") : "";
          const prefix = marker + checkbox;
          // Tight items use text blocks for prose. Render them as paragraphs
          // so links and wrapping work just as they do outside lists.
          const blocks = item.tokens.filter((block) => block.type !== "space");
          const content = indented(prefix.length, () =>
            blocks
              .map((block) => {
                const paragraph =
                  block.type === "text" && block.tokens != null
                    ? { ...block, type: "paragraph" }
                    : block;
                const render = () =>
                  this.parser.parse([paragraph]).replace(/\n+$/, "");
                return block.type === "list"
                  ? indented(nestedListPadding.length, render).replace(
                      /^.+/gm,
                      (line) => nestedListPadding + line,
                    )
                  : render();
              })
              .filter((text) => text.length > 0)
              .join(token.loose ? "\n\n" : "\n"),
          );
          const continuation = " ".repeat(prefix.length);
          const [first, ...rest] = (
            blocks[0]?.type === "list" ? "\n" + content : content
          ).split("\n");
          return [
            first === "" ? prefix.trimEnd() : prefix + first,
            ...rest.map((line) => (line === "" ? line : continuation + line)),
          ].join("\n");
        });
        return items.join(token.loose ? "\n\n" : "\n") + "\n\n";
      },
      link(token) {
        const label = this.parser.parseInline(token.tokens);
        const href = decodeHTMLStrict(token.href);
        const target = hyperlinks ? hyperlinkTarget(href, id) : undefined;
        if (target == null) {
          const address = safeText(href).replace(/[\t\n]/g, "");
          if (address === "") return label;
          // Keep the URL out of the text transforms and reserve its width.
          const index = targets.push(address) - 1;
          const mask = "x".repeat(stringWidth(address));
          const plain = `${oscLink}plain-${index}${oscEnd}${mask}${oscLink}${oscEnd}`;
          return label === "" || label === address || label === token.href
            ? plain
            : `${label} (${plain})`;
        }
        return renderLink(label || href, target, expandLinks);
      },
    },
  });
  const markdown = await parser.parse(safeText(body.replace(/\r\n/g, "\n")));
  const rendered = (
    (titleHeading == null ? renderMetadata() : "") + markdown
  ).replace(
    oscTarget,
    (
      _,
      index: string | undefined,
      expanded: string | undefined,
      mask: string | undefined,
      plain: string | undefined,
    ) => {
      if (plain != null) return targets[Number(plain)];
      const target = targets[Number(index ?? expanded)];
      return (
        oscLink + target + oscEnd + (mask ? chalk.blue.underline(target) : "")
      );
    },
  );
  return display.colors ? rendered : stripVTControlCharacters(rendered);
}

export function renderFepMatches(
  matches: readonly FepMatch[],
  display: Display,
): string {
  let result = "";
  for (const { doc, snippet } of matches) {
    const title =
      safeText(doc.title).replace(/\s+/gu, " ").trim() || `FEP-${doc.id}`;
    const cells = [`FEP-${doc.id}`, doc.status, title, doc.url];
    result += cells.join(display.tty ? "  " : "\t") + "\n";
    if (display.tty && snippet != null)
      result += `  ${safeText(snippet).replace(/\s+/gu, " ")}\n`;
  }
  return result;
}

export function renderFepContext(value: unknown, display: Display): string {
  const rendered = formatObject(value, display.colors, true);
  return (
    (display.colors ? rendered : stripVTControlCharacters(rendered)) + "\n"
  );
}

export async function writeFepOutput(output: string | Buffer): Promise<void> {
  if (output.length === 0) return;
  try {
    await new Promise<void>((resolve, reject) => {
      const stream = process.stdout;
      function onError(error: Error) {
        reject(error);
      }
      stream.once("error", onError);
      stream.write(output, (error) => {
        if (error == null) {
          stream.removeListener("error", onError);
          resolve();
        } else {
          // The stream emits the same error after invoking the callback.
          reject(error);
        }
      });
    });
  } catch (error) {
    if (
      error == null ||
      typeof error !== "object" ||
      !("code" in error) ||
      error.code !== "EPIPE"
    ) {
      throw error;
    }
  }
}
