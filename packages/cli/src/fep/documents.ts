import { decodeHTMLStrict } from "entities";
import { Marked, type Token } from "marked";
import { isMap, parseDocument } from "yaml";
import { contextNames, fepId, fepUrl } from "./paths.ts";
import type { FepFiles } from "./snapshot.ts";

export const statuses = ["draft", "final", "withdrawn"] as const;
export type FepStatus = (typeof statuses)[number];
export interface FepDocument {
  readonly id: string;
  readonly title: string;
  readonly status: FepStatus | "unknown";
  readonly url: string;
  readonly body: string;
}

const marked = new Marked();
const frontmatter =
  /^\uFEFF?---[^\S\r\n]*\r?\n([\s\S]*?)^---[^\S\r\n]*(?:\r?\n|$)/m;

function splitDocument(markdown: string): { metadata?: string; body: string } {
  const match = frontmatter.exec(markdown);
  return match?.index === 0
    ? { metadata: match[1], body: markdown.slice(match[0].length) }
    : { body: markdown.replace(/^\uFEFF/, "") };
}

export function readFepDocument(markdown: string): {
  metadata?: Readonly<Record<string, unknown>>;
  body: string;
} {
  const { metadata, body } = splitDocument(markdown);
  if (metadata == null) return { body };
  try {
    const header = parseDocument(metadata, { logLevel: "silent" });
    if (header.errors.length === 0 && isMap(header.contents)) {
      const values = header.toJS({ maxAliasCount: 0 }) as Record<
        string,
        unknown
      >;
      return { metadata: values, body };
    }
  } catch {
    // Malformed frontmatter does not hide the proposal body.
  }
  return { body };
}

export function readDocuments(files: FepFiles): FepDocument[] {
  const docs: FepDocument[] = [];
  for (const [path, bytes] of files) {
    if (!path.endsWith(".md")) continue;
    const id = path.split("/")[1];
    const { metadata, body } = readFepDocument(bytes.toString("utf8"));
    const value = metadata?.status;
    const status =
      typeof value === "string"
        ? (statuses.find((s) => s === value.toLowerCase()) ?? "unknown")
        : "unknown";
    const heading = marked
      .lexer(body)
      .find((token) => token.type === "heading" && token.depth === 1);
    const title =
      heading?.type === "heading"
        ? heading.text.replace(/^FEP-[0-9a-f]{4}:\s*/i, "").trim()
        : "";
    docs.push({
      id,
      title: title || `FEP-${id}`,
      status,
      url: fepUrl(id),
      body,
    });
  }
  return docs.sort((a, b) => (a.id < b.id ? -1 : Number(a.id > b.id)));
}

export function cites(doc: FepDocument, id: string): boolean {
  if (doc.id === id) return false;
  let match = false;
  marked.walkTokens(marked.lexer(doc.body), (token: Token) => {
    if (
      token.type === "link" &&
      "href" in token &&
      typeof token.href === "string"
    ) {
      match ||= fepId(decodeHTMLStrict(token.href), doc.id) === id;
    }
  });
  return match;
}

const searchable = (value: string) => value.normalize("NFKC").toLowerCase();

export interface FepMatch {
  readonly doc: FepDocument;
  readonly snippet?: string;
}

export function searchFep(
  docs: readonly FepDocument[],
  query: string,
): FepMatch[] {
  const phrase = searchable(query).trim();
  if (phrase === "") return [];
  const terms = phrase.split(/\s+/u);
  const exactId = fepId(phrase);
  const matches = [];
  for (const doc of docs) {
    const title = searchable(doc.title);
    const body = searchable(doc.body);
    const rank =
      exactId === doc.id
        ? 0
        : title.includes(phrase)
          ? 1
          : terms.every((term) => title.includes(term))
            ? 2
            : terms.every((term) => title.includes(term) || body.includes(term))
              ? 3
              : undefined;
    if (rank == null) continue;
    const snippet =
      rank === 3
        ? doc.body
            .split(/\r?\n/u)
            .find((line) =>
              terms.some((term) => searchable(line).includes(term)),
            )
            ?.trim()
            .slice(0, 160)
        : undefined;
    matches.push({ doc, rank, snippet });
  }
  return matches.sort(
    (a, b) => a.rank - b.rank || a.doc.id.localeCompare(b.doc.id),
  );
}

function isContextEntry(value: unknown): boolean {
  return (
    value === null ||
    typeof value === "string" ||
    (typeof value === "object" && !Array.isArray(value))
  );
}

export function fepContext(files: FepFiles, id: string) {
  for (const name of contextNames(id)) {
    const bytes = files.get(`fep/${id}/${name}`);
    if (bytes == null) continue;
    try {
      const value: unknown = JSON.parse(
        bytes.toString("utf8").replace(/^\uFEFF/, ""),
      );
      if (
        value == null ||
        typeof value !== "object" ||
        Array.isArray(value) ||
        !Object.hasOwn(value, "@context")
      )
        throw new Error("Missing @context property.");
      const context: unknown = (value as Record<string, unknown>)["@context"];
      if (
        !(Array.isArray(context)
          ? context.every(isContextEntry)
          : isContextEntry(context))
      ) {
        throw new Error("Invalid @context value.");
      }
      return { bytes, value };
    } catch (error) {
      throw new Error(`Invalid JSON-LD context for FEP-${id}: ${name}`, {
        cause: error,
      });
    }
  }
  return undefined;
}
