import process from "node:process";
import { describeError } from "../utils.ts";
import type { FepOptions } from "./command.ts";
import {
  cites,
  fepContext,
  readDocuments,
  readFepDocument,
  searchFep,
} from "./documents.ts";
import {
  renderFepContext,
  renderFepMarkdown,
  renderFepMatches,
  terminalDisplay,
  writeFepOutput,
} from "./render.ts";
import { loadFepFiles } from "./snapshot.ts";

export async function runFep(
  options: Exclude<FepOptions, { action: "help" }>,
): Promise<void> {
  try {
    const files = await loadFepFiles(
      options.action === "refresh" ? "refresh" : options.cache,
      async () => {
        const { downloadFepFiles } = await import("./source.ts");
        return await downloadFepFiles();
      },
    );
    if (options.action === "refresh") return;
    const display = terminalDisplay();
    const id = "id" in options ? options.id : undefined;
    const original =
      id == null ? undefined : files.get(`fep/${id}/fep-${id}.md`);
    if (id != null && original == null)
      throw new Error(`FEP-${id} was not found in the local snapshot.`);

    switch (options.action) {
      case "show": {
        if (original == null)
          throw new Error(
            `FEP-${options.id} was not found in the local snapshot.`,
          );
        if (options.format === "raw" || !display.tty) {
          await writeFepOutput(original);
          return;
        }
        const { metadata, body } = readFepDocument(original.toString("utf8"));
        await writeFepOutput(
          await renderFepMarkdown(body, options.id, display, {
            format: options.format,
            expandLinks: options.expandLinks,
            metadata,
          }),
        );
        return;
      }
      case "context": {
        const context = fepContext(files, options.id);
        if (context == null) {
          if (options.allowMissing) return;
          throw new Error(`FEP-${options.id} has no attached JSON-LD context.`);
        }
        await writeFepOutput(
          display.tty
            ? renderFepContext(context.value, display)
            : context.bytes,
        );
        return;
      }
      case "list":
      case "search":
      case "cited-by": {
        const docs = readDocuments(files).filter(
          (doc) => options.status == null || doc.status === options.status,
        );
        const matches =
          options.action === "search"
            ? searchFep(docs, options.query)
            : docs
                .filter(
                  (doc) => options.action === "list" || cites(doc, options.id),
                )
                .map((doc) => ({ doc }));
        await writeFepOutput(renderFepMatches(matches, display));
        break;
      }
    }
  } catch (error) {
    process.stderr.write(
      `fedify fep: ${describeError(error).replace(/[\r\n]+/g, " ")}\n`,
    );
    process.exitCode = 1;
  }
}
