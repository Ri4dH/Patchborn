import type { Db } from "@patchborn/db";
import type { JobQueue } from "@patchborn/jobs";

/** Collaborators of every job handler (fakes in tests). */
export interface WorkerDeps {
  db: Db;
  jobs: JobQueue;
  now: () => Date;
  log: {
    info(msg: string, data?: Record<string, unknown>): void;
    warn(msg: string, data?: Record<string, unknown>): void;
  };
}

export const consoleLog: WorkerDeps["log"] = {
  info: (msg, data) => console.log(JSON.stringify({ level: "info", msg, ...data })),
  warn: (msg, data) => console.warn(JSON.stringify({ level: "warn", msg, ...data })),
};
