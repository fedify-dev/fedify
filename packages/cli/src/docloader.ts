import { kvCache } from "@fedify/fedify";
import {
  type DocumentLoader,
  getDocumentLoader as getDefaultDocumentLoader,
} from "@fedify/vocab-runtime";
import { getKvStore } from "#kv";

const documentLoaders = new Map<string, DocumentLoader>();

export interface DocumentLoaderOptions {
  userAgent?: string;
  timeout?: number;
}

export async function getDocumentLoader(
  { userAgent, timeout }: DocumentLoaderOptions = {},
): Promise<DocumentLoader> {
  const cacheKey = JSON.stringify([userAgent, timeout]);
  const cached = documentLoaders.get(cacheKey);
  if (cached != null) return cached;
  const kv = await getKvStore();
  const loader = kvCache({
    kv,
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
      allowPrivateAddress: true,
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
