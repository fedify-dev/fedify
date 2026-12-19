const idPattern = /^(?:fep-)?([0-9a-f]{4})$/i;
const documentPath = /^\/fep\/([0-9a-f]{4})(?:\/fep-\1\.md|\/?)$/i;
const repositoryPath =
  /^\/fediverse\/fep\/(?:src|raw)\/(?:branch\/main|tag\/[^/]+|commit\/[0-9a-f]{7,64})(\/fep\/[^/]+\/[^/]+)$/i;
const relativeOrigin = "https://fep.invalid";

function readUrl(input: string, relativeTo?: string): URL | undefined {
  if (
    /^(?:w3id\.org|fediverse\.codeberg\.page|codeberg\.org|raw\.codeberg\.page)\//i.test(
      input,
    )
  ) {
    input = `https://${input}`;
  }
  const base =
    relativeTo == null
      ? undefined
      : `${relativeOrigin}/fep/${relativeTo}/fep-${relativeTo}.md`;
  try {
    return new URL(input, base);
  } catch {
    return undefined;
  }
}

/** Tests whether a URL uses HTTP(S) and has no embedded credentials. */
export function isHttpUrlWithoutCredentials(url: URL): boolean {
  return (
    (url.protocol === "https:" || url.protocol === "http:") &&
    url.username === "" &&
    url.password === ""
  );
}

export function fepId(input: string, relativeTo?: string): string | undefined {
  if (relativeTo == null) {
    const bare = idPattern.exec(input);
    if (bare != null) return bare[1].toLowerCase();
  }
  const url = readUrl(input, relativeTo);
  if (url == null || !isHttpUrlWithoutCredentials(url) || url.port !== "") {
    return undefined;
  }
  const path = url.pathname;
  let id: string | undefined;
  switch (url.hostname) {
    case "w3id.org":
      id = /^\/fep\/([0-9a-f]{4})\/?$/i.exec(path)?.[1];
      break;
    case "fediverse.codeberg.page":
      id = /^\/fep\/fep\/([0-9a-f]{4})\/?$/i.exec(path)?.[1];
      break;
    case "codeberg.org": {
      const repoDocument = repositoryPath.exec(path)?.[1];
      if (repoDocument != null) id = documentPath.exec(repoDocument)?.[1];
      break;
    }
    case "raw.codeberg.page":
      id = /^\/fediverse\/fep\/fep\/([0-9a-f]{4})\/fep-\1\.md$/i.exec(
        path,
      )?.[1];
      break;
    case "fep.invalid":
      if (
        relativeTo != null &&
        !/^(?:[a-z][a-z0-9+.-]*:|[/\\]{2})/i.test(input)
      ) {
        let relativePath = path;
        try {
          // Keep encoded forward slashes from becoming path separators.
          relativePath = decodeURI(path);
        } catch {
          // Match the original path if the escapes are malformed.
        }
        id = documentPath.exec(relativePath)?.[1];
      }
      break;
  }
  return id?.toLowerCase();
}

export function fepUrl(id: string): string {
  return `https://w3id.org/fep/${id}`;
}

export function contextNames(id: string): readonly string[] {
  return [
    `fep-${id}.jsonld`,
    "context.jsonld",
    "context.json",
    "namespace.json",
  ];
}

export function isFepPath(path: string): boolean {
  const match = /^fep\/([0-9a-f]{4})\/([^/]+)$/.exec(path);
  return (
    match != null &&
    (match[2] === `fep-${match[1]}.md` ||
      contextNames(match[1]).includes(match[2]))
  );
}
