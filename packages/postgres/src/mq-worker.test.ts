// Subprocess entry point for the crash-recovery tests in mq.test.ts.
import { ParallelMessageQueue } from "@fedify/fedify";
import { PostgresMessageQueue } from "@fedify/postgres/mq";
import { Temporal } from "@js-temporal/polyfill";
import process from "node:process";
import postgres from "postgres";

if (process.argv[2] === "fedify-postgres-crash-test") {
  Object.assign(globalThis, { Temporal: globalThis.Temporal ?? Temporal });
  const tableName = process.argv[3];
  const sql = postgres(process.env.POSTGRES_URL!);
  const mq = new PostgresMessageQueue(sql, {
    initialized: true,
    tableName,
    channelName: tableName,
  });
  const queue = process.argv[4] === "parallel"
    ? new ParallelMessageQueue(mq, 2)
    : mq;
  await queue.listen(() => {
    process.stdout.write("handler entered\n");
    return new Promise<void>(() => {});
  });
}
