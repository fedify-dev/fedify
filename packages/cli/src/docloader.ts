import { kvCache } from "@fedify/fedify";
import {
  type DocumentLoader,
  getDocumentLoader as getDefaultDocumentLoader,
} from "@fedify/vocab-runtime";
import { getKvStore } from "#kv";

const documentLoaders = new Map<string, DocumentLoader>();

export interface DocumentLoaderOptions {
  userAgent?: string;
  allowPrivateAddress?: boolean;
  /**
   * The timeout for each fetch in milliseconds.  The default timeout of
   * the built-in document loader is used if omitted.
   */
  timeout?: number;
}

/**
 * Returns a cache prefix that separates document-loader entries by user agent
 * and private-address policy.
 */
export function getDocumentLoaderCachePrefix(
  userAgent: string | undefined,
  allowPrivateAddress: boolean,
): readonly [string, ...string[]] {
  return [
    "_fedify",
    "remoteDocument",
    "cli",
    userAgent ?? "",
    allowPrivateAddress ? "allow-private" : "deny-private",
  ];
}

export async function getDocumentLoader(
  { userAgent, allowPrivateAddress = false, timeout }: DocumentLoaderOptions =
    {},
): Promise<DocumentLoader> {
  const cacheKey = JSON.stringify([userAgent, allowPrivateAddress, timeout]);
  const cached = documentLoaders.get(cacheKey);
  if (cached != null) return cached;
  const kv = await getKvStore();
  const loader = kvCache({
    kv,
    prefix: getDocumentLoaderCachePrefix(userAgent, allowPrivateAddress),
    rules: [
      [
        new URLPattern({
          protocol: "http{s}?",
          hostname: "localhost",
          port: "*",
          pathname: "/*",
          search: "*",
          hash: "*",
        }),
        { seconds: 0 },
      ],
      [
        new URLPattern({
          protocol: "http{s}?",
          hostname: "127.0.0.1",
          port: "*",
          pathname: "/*",
          search: "*",
          hash: "*",
        }),
        { seconds: 0 },
      ],
      [
        new URLPattern({
          protocol: "http{s}?",
          hostname: "\\[\\:\\:1\\]",
          port: "*",
          pathname: "/*",
          search: "*",
          hash: "*",
        }),
        { seconds: 0 },
      ],
    ],
    loader: getDefaultDocumentLoader({
      allowPrivateAddress,
      userAgent,
      timeout,
    }),
  });
  documentLoaders.set(cacheKey, loader);
  return loader;
}

export function getContextLoader(
  options: DocumentLoaderOptions = {},
): Promise<DocumentLoader> {
  return getDocumentLoader(options);
}
