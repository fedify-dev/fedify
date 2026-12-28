import {
  generateCryptoKeyPair,
  getAuthenticatedDocumentLoader,
  respondWithObject,
} from "@fedify/fedify";
import {
  Application,
  Collection,
  CryptographicKey,
  type Link,
  Object as APObject,
  traverseCollection,
} from "@fedify/vocab";
import { type DocumentLoader, FetchError } from "@fedify/vocab-runtime";
import {
  DEFAULT_DOCUMENT_LOADER_TIMEOUT,
  MAX_DOCUMENT_LOADER_TIMEOUT,
} from "@fedify/vocab-runtime/internal";
import type { ResourceDescriptor } from "@fedify/webfinger";
import { dispose, getLogger } from "@logtape/logtape";
import { bindConfig } from "@optique/config";
import {
  argument,
  choice,
  command,
  constant,
  flag,
  float,
  type InferValue,
  map,
  merge,
  message,
  multiple,
  object,
  option,
  optional,
  optionNames,
  or,
  string,
  text,
  withDefault,
} from "@optique/core";
import { path, print, printError } from "@optique/run";
import { writeFile } from "node:fs/promises";
import process from "node:process";
import ora from "ora";
import { configContext } from "./config.ts";
import { getContextLoader, getDocumentLoader } from "./docloader.ts";
import {
  createLookupDiagnostics,
  describeLookupFailure,
  lookupWithDiagnostics,
} from "./diagnostics.ts";
import { renderImages } from "./imagerenderer.ts";
import { configureLogging } from "./log.ts";
import {
  createTunnelServiceOption,
  type GlobalOptions,
  userAgentOption,
} from "./options.ts";
import { spawnTemporaryServer, type TemporaryServer } from "./tempserver.ts";
import { colorEnabled, colors, formatObject } from "./utils.ts";

const logger = getLogger(["fedify", "cli", "lookup"]);

export const authorizedFetchOption = withDefault(
  object("Authorized fetch options", {
    authorizedFetch: bindConfig(
      map(
        flag("-a", "--authorized-fetch", {
          description: message`Sign the request with an one-time key.`,
        }),
        () => true as const,
      ),
      {
        context: configContext,
        key: (config) => config.lookup?.authorizedFetch ? true : undefined,
      },
    ),
    firstKnock: bindConfig(
      option(
        "--first-knock",
        choice(["draft-cavage-http-signatures-12", "rfc9421"]),
        {
          description: message`The first-knock spec for ${
            optionNames(["-a", "--authorized-fetch"])
          }. It is used for the double-knocking technique.`,
        },
      ),
      {
        context: configContext,
        key: (config) =>
          config.lookup?.firstKnock ?? "draft-cavage-http-signatures-12",
        default: "draft-cavage-http-signatures-12" as const,
      },
    ),
    tunnelService: createTunnelServiceOption(),
  }),
  {
    authorizedFetch: false as const,
    firstKnock: undefined,
    tunnelService: undefined,
  } as const,
);

const traverseOption = object("Traverse options", {
  traverse: bindConfig(
    flag("-t", "--traverse", {
      description:
        message`Traverse the given collection(s) to fetch all items.`,
    }),
    {
      context: configContext,
      key: (config) => config.lookup?.traverse ?? false,
      default: false,
    },
  ),
  suppressErrors: bindConfig(
    flag("-S", "--suppress-errors", {
      description:
        message`Suppress partial errors while traversing the collection.`,
    }),
    {
      context: configContext,
      key: (config) => config.lookup?.suppressErrors ?? false,
      default: false,
    },
  ),
});

export const lookupCommand = command(
  "lookup",
  merge(
    object({ command: constant("lookup") }),
    traverseOption,
    authorizedFetchOption,
    merge(
      "Network options",
      userAgentOption,
      object({
        timeout: optional(
          bindConfig(
            option(
              "-T",
              "--timeout",
              float({ min: 0, metavar: "SECONDS" }),
              {
                description:
                  message`Set timeout for network requests in seconds.`,
              },
            ),
            {
              context: configContext,
              key: (config) => config.lookup?.timeout,
            },
          ),
        ),
      }),
    ),
    object("Arguments", {
      urls: multiple(
        argument(string({ metavar: "URL_OR_HANDLE" }), {
          description: message`One or more URLs or handles to look up.`,
        }),
        { min: 1 },
      ),
    }),
    object("Output options", {
      format: bindConfig(
        optional(
          or(
            map(
              flag("-r", "--raw", {
                description: message`Print the fetched JSON-LD document as is.`,
              }),
              () => "raw" as const,
            ),
            map(
              flag("-C", "--compact", {
                description: message`Compact the fetched JSON-LD document.`,
              }),
              () => "compact" as const,
            ),
            map(
              flag("-e", "--expand", {
                description: message`Expand the fetched JSON-LD document.`,
              }),
              () => "expand" as const,
            ),
          ),
        ),
        {
          context: configContext,
          key: (config) => config.lookup?.defaultFormat ?? "default",
          default: "default",
        },
      ),
      separator: bindConfig(
        option("-s", "--separator", string({ metavar: "SEPARATOR" }), {
          description:
            message`Specify the separator between adjacent output objects or collection items.`,
        }),
        {
          context: configContext,
          key: (config) => config.lookup?.separator ?? "----",
          default: "----",
        },
      ),
      output: optional(option(
        "-o",
        "--output",
        path({
          metavar: "OUTPUT_PATH",
          type: "file",
          allowCreate: true,
        }),
        { description: message`Specify the output file path.` },
      )),
    }),
  ),
  {
    brief: message`Look up Activity Streams objects.`,
    description:
      message`Look up Activity Streams objects by URL or actor handle.

The arguments can be either URLs or actor handles (e.g., ${"@username@domain"}), and they can be multiple.`,
  },
);

async function findAllImages(obj: APObject): Promise<URL[]> {
  const result: URL[] = [];
  const icon = await obj.getIcon();
  const image = await obj.getImage();

  if (icon && icon.url instanceof URL) {
    result.push(icon.url);
  }
  if (image && image.url instanceof URL) {
    result.push(image.url);
  }

  return result;
}

export async function writeObjectToStream(
  object: APObject | Link,
  outputPath: string | undefined,
  format: string | undefined,
  contextLoader: DocumentLoader,
  outputFileState?: { written: boolean },
): Promise<void> {
  let content;
  let json = true;
  let imageUrls: URL[] = [];

  if (format) {
    if (format === "raw") {
      content = await object.toJsonLd({ contextLoader });
    } else if (format === "compact") {
      content = await object.toJsonLd({ format: "compact", contextLoader });
    } else if (format === "expand") {
      content = await object.toJsonLd({ format: "expand", contextLoader });
    } else {
      content = object;
      json = false;
    }
  } else {
    content = object;
    json = false;
  }

  const enableColors = colorEnabled && outputPath === undefined;
  content = formatObject(content, enableColors, json);

  if (outputPath) {
    await writeFile(outputPath, content + "\n", {
      flag: outputFileState?.written ? "a" : "w",
    });
    if (outputFileState != null) outputFileState.written = true;
    return;
  }
  process.stdout.write(content + "\n");

  if (object instanceof APObject) {
    imageUrls = await findAllImages(object);
  }
  if (imageUrls.length > 0) {
    await renderImages(imageUrls);
  }
}

/** Converts the CLI's seconds to an explicit loader deadline in milliseconds. */
export function toDocumentLoaderTimeout(seconds?: number): number | undefined {
  if (seconds == null) return undefined;
  return Math.min(
    MAX_DOCUMENT_LOADER_TIMEOUT,
    Math.max(1, Math.ceil(seconds * 1000)),
  );
}

export function isDocumentLoaderTimeout(error: unknown): boolean {
  const seen = new Set<Error>();
  while (error instanceof Error && !seen.has(error)) {
    seen.add(error);
    if (
      error instanceof FetchError && error.cause instanceof Error &&
      error.cause.name === "TimeoutError"
    ) return true;

    // jsonld stores remote context loader failures in details.cause.
    const details = error.name === "jsonld.InvalidUrl" && "details" in error
      ? error.details
      : undefined;
    error = typeof details === "object" && details != null &&
        "cause" in details
      ? details.cause ?? error.cause
      : error.cause;
  }
  return false;
}

function handleTimeoutError(
  spinner: { fail: (text: string) => void },
  timeoutSeconds: number,
  url?: string,
): void {
  const urlText = url ? ` for: ${colors.red(url)}` : "";
  spinner.fail(`Request timed out after ${timeoutSeconds} seconds${urlText}.`);
  printError(
    message`Try increasing the timeout with -T/--timeout option or check network connectivity.`,
  );
}

export async function runLookup(
  command: InferValue<typeof lookupCommand> & GlobalOptions,
) {
  if (command.urls.length < 1) {
    printError(message`At least one URL or actor handle must be provided.`);
    process.exit(1);
  }

  // Enable Debug mode if requested
  if (command.debug) {
    await configureLogging();
  }

  const spinner = ora({
    text: `Looking up the ${
      command.traverse
        ? "collection"
        : command.urls.length > 1
        ? "objects"
        : "object"
    }...`,
    discardStdin: false,
  }).start();

  const timeout = toDocumentLoaderTimeout(command.timeout);
  const timeoutSeconds = (timeout ?? DEFAULT_DOCUMENT_LOADER_TIMEOUT) / 1000;
  const loaderOptions = { userAgent: command.userAgent, timeout };
  let loaderTimedOut = false;
  const trackTimeout =
    (loader: DocumentLoader): DocumentLoader => async (url, options) => {
      try {
        return await loader(url, options);
      } catch (error) {
        if (isDocumentLoaderTimeout(error)) loaderTimedOut = true;
        throw error;
      }
    };
  const documentLoader = trackTimeout(await getDocumentLoader(loaderOptions));
  const contextLoader = trackTimeout(await getContextLoader(loaderOptions));
  let server: TemporaryServer | undefined;
  let authLoader: DocumentLoader | undefined;
  let outcome: LookupOutcome;

  try {
    if (command.authorizedFetch) {
      spinner.text = "Generating a one-time key pair...";
      const key = await generateCryptoKeyPair();
      spinner.text = "Spinning up a temporary ActivityPub server...";
      server = await spawnTemporaryServer((req) => {
        const serverUrl = server?.url ?? new URL("http://localhost/");
        if (new URL(req.url).pathname == "/.well-known/webfinger") {
          const jrd: ResourceDescriptor = {
            subject: `acct:${serverUrl.hostname}@${serverUrl.hostname}`,
            aliases: [serverUrl.href],
            links: [
              {
                rel: "self",
                href: serverUrl.href,
                type: "application/activity+json",
              },
            ],
          };
          return new Response(JSON.stringify(jrd), {
            headers: { "Content-Type": "application/jrd+json" },
          });
        }
        return respondWithObject(
          new Application({
            id: serverUrl,
            preferredUsername: serverUrl?.hostname,
            publicKey: new CryptographicKey({
              id: new URL("#main-key", serverUrl),
              owner: serverUrl,
              publicKey: key.publicKey,
            }),
            manuallyApprovesFollowers: true,
            inbox: new URL("/inbox", serverUrl),
            outbox: new URL("/outbox", serverUrl),
          }),
          { contextLoader },
        );
      }, { service: command.tunnelService });
      authLoader = trackTimeout(getAuthenticatedDocumentLoader(
        {
          keyId: new URL("#main-key", server.url),
          privateKey: key.privateKey,
        },
        {
          timeout,
          specDeterminer: {
            determineSpec() {
              return command.firstKnock;
            },
            rememberSpec() {
            },
          },
        },
      ));
    }
    outcome = await runLookupWithLoaders(
      command,
      spinner,
      authLoader,
      documentLoader,
      contextLoader,
      timeoutSeconds,
    );
  } finally {
    await server?.close();
  }
  if (outcome !== "success" || loaderTimedOut) {
    // A timed-out native operation can still keep the event loop alive.
    // Drain any queued diagnostics and partial results before exiting.
    await Promise.all(
      [process.stdout, process.stderr].map((stream) =>
        new Promise<void>((resolve) => stream.write("", () => resolve()))
      ),
    );
    // LogTape's own exit hook awaits before it flushes the log file, but Deno
    // does not wait for that during process.exit(), losing the last records.
    // Failing to write them must not change the exit status, though:
    await dispose().catch(() => {});
    process.exit(outcome === "success" ? 0 : 1);
  }
}

type LookupOutcome = "success" | "failure" | "timeout";

async function runLookupWithLoaders(
  command: InferValue<typeof lookupCommand> & GlobalOptions,
  spinner: ReturnType<typeof ora>,
  authLoader: DocumentLoader | undefined,
  documentLoader: DocumentLoader,
  contextLoader: DocumentLoader,
  timeoutSeconds: number,
): Promise<LookupOutcome> {
  spinner.text = `Looking up the ${
    command.traverse
      ? "collection"
      : command.urls.length > 1
      ? "objects"
      : "object"
  }...`;

  const outputFileState = { written: false };
  if (command.traverse) {
    let totalItems = 0;
    let traversalTimedOut = false;

    for (let urlIndex = 0; urlIndex < command.urls.length; urlIndex++) {
      const url = command.urls[urlIndex];

      if (urlIndex > 0) {
        spinner.text = `Looking up collection ${
          urlIndex + 1
        }/${command.urls.length}...`;
      }

      const result = await lookupWithDiagnostics(url, {
        documentLoader: authLoader ?? documentLoader,
        contextLoader,
        userAgent: command.userAgent,
      });
      const collection = result.object;
      if (collection == null) {
        if (
          isDocumentLoaderTimeout(result.thrownError) ||
          isDocumentLoaderTimeout(result.failure?.error)
        ) {
          handleTimeoutError(spinner, timeoutSeconds, url);
          return "timeout";
        }
        spinner.fail(`Failed to fetch object: ${colors.red(url)}.`);
        const diagnostic = describeLookupFailure(
          result.failure,
          authLoader != null,
        );
        printError(message`${text(diagnostic.message)}`);
        return traversalTimedOut ? "timeout" : "failure";
      }
      if (!(collection instanceof Collection)) {
        spinner.fail(
          `Not a collection: ${colors.red(url)}.  ` +
            "The -t/--traverse option requires a collection.",
        );
        return traversalTimedOut ? "timeout" : "failure";
      }
      spinner.succeed(`Fetched collection: ${colors.green(url)}.`);

      let collectionTimedOut = false;
      const diagnostics = createLookupDiagnostics(
        authLoader ?? documentLoader,
        contextLoader,
        ({ error }) => {
          if (isDocumentLoaderTimeout(error)) collectionTimedOut = true;
        },
      );
      let iterating = true;
      try {
        let collectionItems = 0;
        diagnostics.clearFailures();
        for await (
          const item of traverseCollection(collection, {
            documentLoader: diagnostics.documentLoader,
            contextLoader: diagnostics.contextLoader,
            suppressError: command.suppressErrors,
          })
        ) {
          iterating = false;
          if (!command.output && (totalItems > 0 || collectionItems > 0)) {
            print(message`${command.separator}`);
          }
          try {
            await writeObjectToStream(
              item,
              command.output,
              command.format,
              contextLoader,
              outputFileState,
            );
          } catch (error) {
            if (!command.suppressErrors || !isDocumentLoaderTimeout(error)) {
              throw error;
            }
            collectionTimedOut = true;
          }
          collectionItems++;
          totalItems++;
          diagnostics.clearFailures();
          iterating = true;
        }
      } catch (error) {
        const failure = iterating
          ? diagnostics.getContextFailure() ?? diagnostics.getObjectFailure() ??
            { error, source: "other" as const }
          : { error, source: "other" as const };
        if (
          isDocumentLoaderTimeout(error) ||
          isDocumentLoaderTimeout(failure.error)
        ) {
          logger.error("Collection traversal timed out");
          handleTimeoutError(spinner, timeoutSeconds, url);
          return "timeout";
        }
        logger.error("Failed to complete the traversal for {url}: {error}", {
          url,
          error,
        });
        spinner.fail(
          `Failed to complete the traversal for: ${colors.red(url)}.`,
        );
        const diagnostic = describeLookupFailure(failure, authLoader != null);
        printError(message`${text(diagnostic.message)}`);
        if (
          iterating && !diagnostic.suggestsAuthorizedFetch &&
          !command.suppressErrors
        ) {
          printError(
            message`Use the -S/--suppress-errors option to suppress partial errors.`,
          );
        }
        if (collectionTimedOut) {
          handleTimeoutError(spinner, timeoutSeconds, url);
          return "timeout";
        }
        return traversalTimedOut ? "timeout" : "failure";
      }
      if (collectionTimedOut) {
        handleTimeoutError(spinner, timeoutSeconds, url);
        traversalTimedOut = true;
      }
    }
    if (traversalTimedOut) return "timeout";
    spinner.succeed("Successfully fetched all items in the collection.");

    return "success";
  }

  const objects = await Promise.all(
    command.urls.map((url) =>
      lookupWithDiagnostics(url, {
        documentLoader: authLoader ?? documentLoader,
        contextLoader,
        userAgent: command.userAgent,
      })
    ),
  );

  spinner.stop();
  let success = true;
  let timedOut = false;
  let i = 0;
  for (const result of objects) {
    const obj = result.object;
    const url = command.urls[i];
    if (i > 0) print(message`${command.separator}`);
    i++;
    if (obj == null) {
      if (
        isDocumentLoaderTimeout(result.thrownError) ||
        isDocumentLoaderTimeout(result.failure?.error)
      ) {
        handleTimeoutError(spinner, timeoutSeconds, url);
        timedOut = true;
      } else {
        spinner.fail(`Failed to fetch ${colors.red(url)}`);
        const diagnostic = describeLookupFailure(
          result.failure,
          authLoader != null,
        );
        printError(message`${text(diagnostic.message)}`);
      }
      success = false;
    } else {
      spinner.succeed(`Fetched object: ${colors.green(url)}`);
      try {
        await writeObjectToStream(
          obj,
          command.output,
          command.format,
          contextLoader,
          outputFileState,
        );
      } catch (error) {
        if (!isDocumentLoaderTimeout(error)) throw error;
        handleTimeoutError(spinner, timeoutSeconds, url);
        success = false;
        timedOut = true;
      }
      if (i < command.urls.length - 1) {
        print(message`${command.separator}`);
      }
    }
  }
  if (success) {
    spinner.succeed(
      command.urls.length > 1
        ? "Successfully fetched all objects."
        : "Successfully fetched the object.",
    );
  }
  if (success && command.output) {
    spinner.succeed(
      `Successfully wrote output to ${colors.green(command.output)}.`,
    );
  }
  return timedOut ? "timeout" : success ? "success" : "failure";
}
