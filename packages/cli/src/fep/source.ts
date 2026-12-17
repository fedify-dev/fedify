import crc32 from "crc-32";
import { Buffer } from "node:buffer";
import {
  type ChildProcess,
  type ChildProcessWithoutNullStreams,
  spawn,
  spawnSync,
} from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { devNull, tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
// @ts-types="npm:@types/yauzl@3.4.0"
import { type Entry, fromBuffer, type ZipFile } from "yauzl";
import { isFepPath } from "./paths.ts";
import {
  type FepFiles,
  maxEntries,
  maxFileSize,
  maxPayloadSize,
  validateFiles,
} from "./snapshot.ts";

const origin = "https://codeberg.org/fediverse/fep";
const archiveUrl = `${origin}/archive/main.zip`;
const maxArchiveSize = 32 * 1024 * 1024;

class GitUnavailable extends Error {}

function killGit(child: ChildProcess): void {
  if (child.pid == null) return;
  if (process.platform === "win32") {
    if (child.exitCode != null || child.signalCode != null) return;
    const taskkill = join(
      process.env.SystemRoot ?? "C:\\Windows",
      "System32",
      "taskkill.exe",
    );
    const result = spawnSync(
      taskkill,
      ["/f", "/t", "/pid", String(child.pid)],
      {
        killSignal: "SIGKILL",
        stdio: "ignore",
        timeout: 2000,
        windowsHide: true,
      },
    );
    if (result.status === 0) return;
  } else {
    try {
      process.kill(-child.pid, "SIGKILL");
      return;
    } catch {
      // Fall back to killing Git itself if the process group is gone.
    }
  }
  child.kill("SIGKILL");
}

function git(
  args: readonly string[],
  cwd: string,
  signal: AbortSignal,
  maxOutput: number,
  input?: string,
): Promise<Buffer> {
  signal.throwIfAborted();
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)),
  );
  return new Promise((resolve, reject) => {
    const processGroup = process.platform !== "win32";
    const output: Buffer[] = [];
    let size = 0;
    let errorOutput = "";
    let failure: Error | undefined;
    let stopping = false;
    let child: ChildProcessWithoutNullStreams;
    function stop(error: Error) {
      if (stopping) return;
      stopping = true;
      failure ??= error;
      killGit(child);
      child.stdin.destroy();
      child.stdout.destroy();
      child.stderr.destroy();
    }
    const abort = () =>
      stop(
        new Error("Git was interrupted while fetching FEP files.", {
          cause: signal.reason,
        }),
      );
    const signalHandlers = processGroup
      ? (["SIGHUP", "SIGINT", "SIGTERM"] as const).map((signal) => {
          // A caller's one-shot listener may already have run on delivery.
          const callerHandlesSignal = process.listenerCount(signal) > 0;
          return [
            signal,
            () => {
              abort();
              if (!callerHandlesSignal && process.listenerCount(signal) === 0) {
                process.kill(process.pid, signal);
              }
            },
          ] as const;
        })
      : [];

    const onExit = () => {
      if (child != null && !stopping) killGit(child);
    };
    function removeSignalHandlers() {
      process.removeListener("exit", onExit);
      for (const [signal, handler] of signalHandlers) {
        process.removeListener(signal, handler);
      }
    }
    // Register before Git can start an HTTPS helper in its own process group.
    for (const [signal, handler] of signalHandlers) {
      process.once(signal, handler);
    }
    // Another signal listener may exit before our signal callback runs.
    if (processGroup) process.once("exit", onExit);
    try {
      child = spawn(
        "git",
        [
          "-c",
          "protocol.allow=never",
          "-c",
          "protocol.https.allow=always",
          "-c",
          "http.lowSpeedLimit=1",
          "-c",
          "http.lowSpeedTime=30",
          ...args,
        ],
        {
          cwd,
          env: {
            ...env,
            GIT_CONFIG_NOSYSTEM: "1",
            GIT_CONFIG_GLOBAL: devNull,
            GIT_TERMINAL_PROMPT: "0",
          },
          detached: processGroup,
          stdio: ["pipe", "pipe", "pipe"],
          windowsHide: true,
        },
      );
    } catch (error) {
      removeSignalHandlers();
      throw error;
    }
    child.once("error", (error: NodeJS.ErrnoException) => {
      failure ??=
        error.code === "ENOENT" && args[0] === "clone"
          ? new GitUnavailable("Git is unavailable.", { cause: error })
          : error;
    });
    child.stdout.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxOutput) {
        stop(new Error("Git returned too much FEP data."));
      } else {
        output.push(chunk);
      }
    });
    child.stderr.on("data", (chunk: Buffer) => {
      if (errorOutput.length < 4096) {
        errorOutput += chunk
          .toString("utf8")
          .slice(0, 4096 - errorOutput.length);
      }
    });
    child.stdin.on("error", (error: NodeJS.ErrnoException) => {
      if (error.code !== "EPIPE") failure ??= error;
    });
    child.once("close", (code) => {
      signal.removeEventListener("abort", abort);
      removeSignalHandlers();
      if (failure != null) reject(failure);
      else if (code !== 0) {
        reject(
          new Error(`Git ${args[0]} failed: ${errorOutput.trim() || code}`),
        );
      } else resolve(Buffer.concat(output, size));
    });
    signal.addEventListener("abort", abort, { once: true });
    child.stdin.end(input);
  });
}

async function fromGit(signal: AbortSignal): Promise<FepFiles> {
  const dir = await mkdtemp(join(tmpdir(), "fedify-fep-"));
  try {
    await git(
      [
        "clone",
        "--quiet",
        "--bare",
        "--depth=1",
        "--single-branch",
        "--branch",
        "main",
        `${origin}.git`,
        "repo",
      ],
      dir,
      signal,
      4096,
    );
    const repo = join(dir, "repo");
    const tree = await git(
      ["ls-tree", "-r", "-t", "-z", "HEAD", "--", "fep/"],
      repo,
      signal,
      maxFileSize,
    );
    const paths = new Map<string, string>();
    for (const line of tree.toString("utf8").split("\0")) {
      const tab = line.indexOf("\t");
      if (tab < 0) continue;
      const path = line.slice(tab + 1);
      if (!isFepPath(path)) continue;
      const match = /^100(?:644|755) blob ([0-9a-f]+)$/.exec(
        line.slice(0, tab),
      );
      if (match == null || paths.has(path)) {
        throw new Error(`Invalid Git entry for FEP file: ${path}`);
      }
      paths.set(path, match[1]);
      if (paths.size > maxEntries) throw new Error("Too many FEP files.");
    }
    if (paths.size === 0) return new Map();
    const data = await git(
      ["cat-file", "--batch"],
      repo,
      signal,
      maxPayloadSize + paths.size * 128,
      [...paths.values()].join("\n") + "\n",
    );
    let offset = 0;
    const result = new Map<string, Buffer>();
    for (const [path, oid] of paths) {
      const headerEnd = data.indexOf(10, offset);
      const header =
        headerEnd < 0 ? "" : data.toString("ascii", offset, headerEnd);
      const match = /^([0-9a-f]+) blob ([0-9]+)$/.exec(header);
      const size = Number(match?.[2]);
      const start = headerEnd + 1;
      if (
        match?.[1] !== oid ||
        !Number.isSafeInteger(size) ||
        size > maxFileSize ||
        data[start + size] !== 10
      )
        throw new Error(`Invalid Git payload for FEP file: ${path}`);
      result.set(path, data.subarray(start, start + size));
      offset = start + size + 1;
    }
    if (offset !== data.length) throw new Error("Unexpected data from Git.");
    return result;
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

function openZip(bytes: Buffer): Promise<ZipFile> {
  return new Promise((resolve, reject) => {
    fromBuffer(
      bytes,
      { lazyEntries: true, strictFileNames: true },
      (error, zip) => {
        if (error != null) reject(error);
        else resolve(zip);
      },
    );
  });
}

async function readEntry(
  zip: ZipFile,
  entry: Entry,
  signal: AbortSignal,
): Promise<Buffer> {
  const stream = await new Promise<NodeJS.ReadableStream>((resolve, reject) => {
    zip.openReadStream(entry, (error, stream) => {
      if (error != null) reject(error);
      else resolve(stream);
    });
  });
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of stream as AsyncIterable<Buffer>) {
    signal.throwIfAborted();
    size += part.length;
    if (size > entry.uncompressedSize || size > maxFileSize) {
      throw new Error("A ZIP entry exceeded its declared size.");
    }
    parts.push(part);
  }
  const bytes = Buffer.concat(parts, size);
  if (
    size !== entry.uncompressedSize ||
    crc32.buf(bytes) >>> 0 !== entry.crc32
  ) {
    throw new Error(`Invalid ZIP data for ${entry.fileName}`);
  }
  return bytes;
}

export async function readFepArchive(
  bytes: Buffer,
  signal: AbortSignal = AbortSignal.timeout(60_000),
): Promise<FepFiles> {
  if (bytes.length > maxArchiveSize)
    throw new Error("The FEP archive is too large.");
  const zip = await openZip(bytes);
  const files = new Map<string, Buffer>();
  let size = 0;
  try {
    await new Promise<void>((resolve, reject) => {
      zip.once("end", resolve);
      zip.on("error", reject);
      zip.on("entry", (entry: Entry) => {
        void (async () => {
          signal.throwIfAborted();
          const path = entry.fileName.startsWith("fep/")
            ? entry.fileName.slice("fep/".length)
            : "";
          if (isFepPath(path.replace(/\/$/, ""))) {
            const mode = (entry.externalFileAttributes >>> 16) & 0o170000;
            if (
              path.endsWith("/") ||
              (mode !== 0 && mode !== 0o100000) ||
              files.has(path)
            ) {
              throw new Error(`Invalid ZIP entry for FEP file: ${path}`);
            }
            size += entry.uncompressedSize;
            if (
              files.size >= maxEntries ||
              size > maxPayloadSize ||
              entry.uncompressedSize > maxFileSize
            )
              throw new Error("The FEP archive contains too much file data.");
            files.set(path, await readEntry(zip, entry, signal));
          }
          zip.readEntry();
        })().catch(reject);
      });
      zip.readEntry();
    });
  } finally {
    zip.close();
  }
  validateFiles(files);
  return files;
}

async function fromArchive(
  signal: AbortSignal,
  fetchArchive: typeof fetch,
): Promise<FepFiles> {
  const response = await fetchArchive(archiveUrl, { signal });
  if (!response.ok || response.body == null) {
    await response.body?.cancel();
    throw new Error(
      `Could not download the FEP archive (HTTP ${response.status}).`,
    );
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- Stream chunks are read in order.
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxArchiveSize)
        throw new Error("The FEP archive is too large.");
      chunks.push(value);
    }
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
  return await readFepArchive(Buffer.concat(chunks, size), signal);
}

export async function downloadFepFiles(
  fetchArchive: typeof fetch = fetch,
  signal: AbortSignal = AbortSignal.timeout(60_000),
): Promise<FepFiles> {
  try {
    const result = await fromGit(signal);
    validateFiles(result);
    return result;
  } catch (error) {
    if (!(error instanceof GitUnavailable)) throw error;
    return await fromArchive(signal, fetchArchive);
  }
}
