import { Buffer } from "node:buffer";
import process from "node:process";
import { stripVTControlCharacters } from "node:util";
import type { FepMatch } from "./documents.ts";
import { formatObject } from "../utils.ts";

export interface Display {
  readonly tty: boolean;
  readonly colors: boolean;
  readonly width?: number;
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

export async function renderFepMarkdown(
  body: string,
  display: Display,
): Promise<string> {
  const [{ Marked }, { markedTerminal }] = await Promise.all([
    import("marked"),
    import("marked-terminal"),
  ]);
  const parser = new Marked(
    markedTerminal({
      width: display.width != null && display.width > 0 ? display.width : 80,
      reflowText: true,
    }),
  );
  // Always show the address as text. OSC hyperlinks can hide the address and
  // make opening a link dependent on the terminal's hyperlink support.
  parser.use({
    renderer: {
      link(token) {
        const label = this.parser.parseInline(token.tokens);
        const href = safeText(token.href);
        return label === href ? label : `${label} (${href})`;
      },
    },
  });
  const rendered = await parser.parse(safeText(body.replace(/\r\n/g, "\n")));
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
