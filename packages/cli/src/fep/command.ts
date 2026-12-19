import {
  argument,
  choice,
  command,
  constant,
  flag,
  type InferValue,
  integer,
  map,
  merge,
  message,
  object,
  option,
  optional,
  or,
  string,
  type ValueParser,
  withDefault,
} from "@optique/core";
import { fepId } from "./paths.ts";

const id: ValueParser<"sync", string> = {
  mode: "sync",
  metavar: "FEP",
  placeholder: "",
  parse(input) {
    const value = fepId(input);
    return value == null
      ? {
          success: false,
          error: message`Expected an FEP identifier or an FEP document URL; got ${input}.`,
        }
      : { success: true, value };
  },
  format: (value) => value,
};

const readOptions = withDefault(
  or(
    map(
      flag("--offline", {
        description: message`Read the local cache without contacting Codeberg.`,
      }),
      () => "offline" as const,
    ),
    map(
      flag("--refresh", {
        description: message`Refresh the local cache before reading it.`,
      }),
      () => "refresh" as const,
    ),
  ),
  "default" as const,
);
const statusOption = optional(
  option(
    "--status",
    choice(["draft", "final", "withdrawn"], { metavar: "STATUS" }),
    {
      description: message`Show only FEPs with this status.`,
    },
  ),
);
const showFormat = withDefault(
  or(
    map(
      flag("--raw", {
        description: message`Print the original Markdown bytes.`,
      }),
      () => "raw" as const,
    ),
    map(
      flag("--no-word-wrap", {
        description: message`Disable word wrap on a terminal.`,
      }),
      () => "unwrapped" as const,
    ),
    option("--word-wrap", integer({ min: 1, metavar: "COLUMNS" }), {
      description: message`Wrap terminal prose to this many columns.`,
    }),
  ),
  "auto" as const,
);
const show = object({
  action: constant("show"),
  id: argument(id),
  cache: readOptions,
  format: showFormat,
  expandLinks: option("--expand-links", {
    description: message`Show clickable URLs next to terminal link labels.`,
  }),
});
const list = object({
  action: constant("list"),
  cache: readOptions,
  status: statusOption,
});
const search = object({
  action: constant("search"),
  query: argument(string({ metavar: "QUERY" })),
  cache: readOptions,
  status: statusOption,
});
const citedBy = object({
  action: constant("cited-by"),
  id: argument(id),
  cache: readOptions,
  status: statusOption,
});
const context = object({
  action: constant("context"),
  id: argument(id),
  cache: readOptions,
  allowMissing: option("--allow-missing", {
    description: message`Succeed with no output if the FEP has no attached context.`,
  }),
});

export const fepOptions = merge(
  or(
    command("show", show, { brief: message`Show the Markdown for an FEP.` }),
    command("list", list, { brief: message`List FEPs.` }),
    command("search", search, { brief: message`Search FEP titles and text.` }),
    command("cited-by", citedBy, {
      brief: message`Find FEPs that cite an FEP.`,
    }),
    command("context", context, {
      brief: message`Show the attached JSON-LD context.`,
    }),
    command("refresh", object({ action: constant("refresh") }), {
      brief: message`Download the latest FEP snapshot.`,
    }),
    show,
    object({ action: constant("help") }),
  ),
  object({ command: constant("fep") }),
);

export type FepOptions = InferValue<typeof fepOptions>;

export const fepMetadata = {
  brief: message`Read and search Fediverse Enhancement Proposals.`,
  description: message`Read and search Fediverse Enhancement Proposals from a local cache.

Pass an FEP identifier or a recognized document URL to show it, for example ${"fedify fep 22cd"}. Use the refresh subcommand to update the cache.`,
};
