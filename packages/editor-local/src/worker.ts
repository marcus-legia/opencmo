/** The render process: `worker <task.json> <folder>`. */

import { existsSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";

import { probe } from "../../clip-export/src/probe.ts";
import type { ExportJob, Task } from "./exporter.ts";
import { renderVideo } from "./render.ts";
import { writeJson } from "./store.ts";

const [file, work] = process.argv.slice(2);

async function exportTask(taskPath: string, folder: string): Promise<void> {
  const read = () => JSON.parse(readFileSync(taskPath, "utf8")) as Task;
  const update = (patch: Partial<Task>) => {
    const task = read();
    if (task.status === "running") writeJson(taskPath, { ...task, ...patch });
  };
  update({ pid: process.pid });
  const job = JSON.parse(readFileSync(join(folder, "job.json"), "utf8")) as ExportJob;
  let written = 0;
  try {
    const result = await renderVideo(job.project, job.out, folder, job.short, (done) => {
      if (Date.now() - written < 500) return;
      written = Date.now();
      update({ progress: Math.min(0.99, done) });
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

if (file && work) await exportTask(file, work);
else process.exitCode = 2;
