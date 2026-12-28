import { getFileSink } from "@logtape/file";
import {
  configure,
  getConsoleSink,
  type LogLevel,
  type LogRecord,
  type Sink,
} from "@logtape/logtape";
import { AsyncLocalStorage } from "node:async_hooks";
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import process from "node:process";

export interface RecordingSink extends Sink {
  startRecording(): void;
  stopRecording(): void;
  getRecords(): LogRecord[];
}

export function getRecordingSink(): RecordingSink {
  let records: LogRecord[] = [];
  let recording = false;
  const sink: RecordingSink = (record: LogRecord) => {
    if (recording) records.push(record);
  };
  sink.startRecording = () => {
    records = [];
    recording = true;
  };
  sink.stopRecording = () => {
    recording = false;
  };
  sink.getRecords = () => [...records];
  return sink;
}

export const recordingSink = getRecordingSink();

export const logFile = process.env["FEDIFY_LOG_FILE"];
if (logFile != null) {
  await mkdir(dirname(logFile), { recursive: true });
}

await configure({
  sinks: {
    console: getConsoleSink(),
    recording: recordingSink,
    file: logFile == null ? () => undefined : getFileSink(logFile),
  },
  filters: {},
  loggers: [
    {
      category: "fedify",
      lowestLevel: "debug",
      sinks: ["recording", "file"],
    },
    {
      category: ["logtape", "meta"],
      lowestLevel: "warning",
      sinks: ["console", "file"],
    },
  ],
  contextLocalStorage: new AsyncLocalStorage(),
  reset: true,
});

// The methods of the console that LogTape uses for these levels write to stdout
// unless mapped to console.error().
const stderrLevelMap: Record<LogLevel, "error"> = {
  trace: "error",
  debug: "error",
  info: "error",
  warning: "error",
  error: "error",
  fatal: "error",
};

/**
 * Turns on logging to the console.
 * @param options Set `stderr` to print every log to stderr, for commands whose
 *                stdout must contain nothing but results.
 */
export async function configureLogging(
  options: { readonly stderr?: boolean } = {},
) {
  const logFile = process.env["FEDIFY_LOG_FILE"];
  await configure({
    sinks: {
      console: getConsoleSink(
        options.stderr ? { levelMap: stderrLevelMap } : {},
      ),
      recording: recordingSink,
      file: logFile == null ? () => undefined : getFileSink(logFile),
    },
    filters: {},
    loggers: [
      {
        category: "fedify",
        lowestLevel: "debug",
        sinks: ["console", "recording", "file"],
      },
      {
        category: "localtunnel",
        lowestLevel: "debug",
        sinks: ["console", "file"],
      },
      {
        category: ["logtape", "meta"],
        lowestLevel: "warning",
        sinks: ["console", "file"],
      },
    ],
    reset: true,
    contextLocalStorage: new AsyncLocalStorage(),
  });
}
