import { getLogger } from "@logtape/logtape";
import { Buffer } from "node:buffer";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { getCacheDir } from "../cache.ts";
import { isFepPath } from "./paths.ts";

export type FepFiles = ReadonlyMap<string, Buffer>;
export type CachePolicy = "default" | "offline" | "refresh";

export const maxFileSize = 4 * 1024 * 1024;
export const maxPayloadSize = 32 * 1024 * 1024;
export const maxEntries = 2048;
const maxSnapshotSize = 48 * 1024 * 1024;
const logger = getLogger(["fedify", "cli", "fep"]);

function hash(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === "object" && !Array.isArray(value);
}

export function validateFiles(files: FepFiles): void {
  if (files.size > maxEntries) throw new Error("Too many FEP files.");
  let size = 0;
  let hasDocument = false;
  for (const [path, bytes] of files) {
    if (!isFepPath(path) || bytes.length > maxFileSize) {
      throw new Error(`Invalid FEP file: ${path}`);
    }
    if (path.endsWith(".md")) {
      hasDocument = true;
      if (bytes.length === 0) throw new Error(`Empty FEP document: ${path}`);
    }
    size += bytes.length;
    if (size > maxPayloadSize) throw new Error("The FEP data is too large.");
  }
  if (!hasDocument) throw new Error("The source contains no FEP documents.");
}

function decodeSnapshot(json: unknown): FepFiles {
  if (!isRecord(json) || json.version !== 1 || !isRecord(json.files)) {
    throw new Error("Unsupported FEP cache format.");
  }
  const files = new Map<string, Buffer>();
  for (const [path, entry] of Object.entries(json.files)) {
    if (
      !isFepPath(path) ||
      !isRecord(entry) ||
      typeof entry.data !== "string" ||
      entry.data.length > Math.ceil(maxFileSize / 3) * 4
    )
      throw new Error("Invalid FEP cache entry.");
    const bytes = Buffer.from(entry.data, "base64");
    if (
      bytes.toString("base64") !== entry.data ||
      bytes.length !== entry.length ||
      hash(bytes) !== entry.sha256
    ) {
      throw new Error(`Corrupt FEP cache entry: ${path}`);
    }
    files.set(path, bytes);
  }
  validateFiles(files);
  return files;
}

async function readSnapshot(path: string): Promise<FepFiles | undefined> {
  let file;
  try {
    file = await open(path, "r");
  } catch (error) {
    if (isRecord(error) && error.code === "ENOENT") return undefined;
    throw error;
  }
  try {
    if ((await file.stat()).size > maxSnapshotSize) {
      throw new Error("FEP cache is too large.");
    }
    return decodeSnapshot(JSON.parse(await file.readFile("utf8")));
  } catch (error) {
    throw new Error(
      "Cannot read the FEP cache. Run `fedify fep refresh` to replace it.",
      { cause: error },
    );
  } finally {
    await file.close();
  }
}

export async function loadFepFiles(
  policy: CachePolicy,
  download: () => Promise<FepFiles>,
  cacheDir?: string,
): Promise<FepFiles> {
  const dir = cacheDir ?? join(await getCacheDir(), "fep");
  const path = join(dir, "snapshot.json");
  if (policy !== "refresh") {
    const cached = await readSnapshot(path);
    if (cached != null) return cached;
    if (policy === "offline") {
      throw new Error(
        "No local FEP cache. Run `fedify fep refresh` when online.",
      );
    }
  }
  const files = await download();
  validateFiles(files);
  const snapshot = JSON.stringify({
    version: 1,
    files: Object.fromEntries(
      Array.from(files, ([path, bytes]) => [
        path,
        {
          data: bytes.toString("base64"),
          length: bytes.length,
          sha256: hash(bytes),
        },
      ]),
    ),
  });
  await mkdir(dir, { recursive: true });
  const staging = join(dir, `.refresh-${randomUUID()}`);
  const staged = await open(staging, "wx", 0o600);
  try {
    try {
      await staged.writeFile(snapshot);
    } finally {
      await staged.close();
    }
    // A successful rename consumes the staging file.
    await rename(staging, path);
  } catch (error) {
    await rm(staging, { force: true }).catch((cleanupError) => {
      logger.warn("Could not remove FEP staging file {path}: {error}", {
        path: staging,
        error: cleanupError,
      });
    });
    throw error;
  }
  return files;
}
