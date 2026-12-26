/** The render process: `worker export <task.json> <folder>` or `worker look <look.json>`. */

import { existsSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";

import { exportJob } from "../../clip-export/src/export.ts";
import { lookJob, readLookJob } from "../../clip-export/src/look.ts";
import { probe } from "../../clip-export/src/probe.ts";
import type { Task } from "./exporter.ts";
import { writeJson } from "./store.ts";

const [command, file, work] = process.argv.slice(2);

async function exportTask(taskPath: string, folder: string): Promise<void> {
  const read = () => JSON.parse(readFileSync(taskPath, "utf8")) as Task;
  const update = (patch: Partial<Task>) => {
    const task = read();
    if (task.status === "running") writeJson(taskPath, { ...task, ...patch });
  };
  update({ pid: process.pid });
  const job = JSON.parse(readFileSync(join(folder, "job.json"), "utf8")) as { out: string };
  let written = 0;
  try {
    const result = await exportJob(job, (line) => {
      const match = /^progress (\d+)\/(\d+)/.exec(line);
      if (!match || Date.now() - written < 500) return;
      written = Date.now();
      update({ progress: Math.min(0.99, Number(match[1]) / Number(match[2])) });
    });
    const { duration } = await probe(job.out);
    const task = read();
    if (task.status !== "running") return rmSync(job.out, { force: true });
    if (existsSync(task.file)) throw new Error(`${task.file} was created while this was exporting.`);
    renameSync(job.out, task.file);
    update({ status: "done", progress: 1, width: result.width, height: result.height, duration, finished_at: new Date().toISOString() });
  } catch (error) {
    rmSync(job.out, { force: true });
    update({ status: "failed", error: (error as Error).message.split("\n")[0]!.slice(0, 500), finished_at: new Date().toISOString() });
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

if (command === "export" && file && work) await exportTask(file, work);
else if (command === "look" && file) process.stdout.write(JSON.stringify(await lookJob(readLookJob(file))));
else process.exitCode = 2;
