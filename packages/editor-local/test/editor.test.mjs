/** The built server over stdio, on a real video: open, cut, add words, look, edit by hand over HTTP, undo, export. */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const main = fileURLToPath(new URL("../dist/main.mjs", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "ferreto-editor-"));
const video = join(dir, "talk.mp4");
const client = new Client({ name: "test", version: "1" });
let project;
let link;
let cookie;

const call = async (name, input) => {
  const result = await client.callTool({ name, arguments: input }, undefined, { timeout: 120_000 });
  const text = result.content.find((item) => item.type === "text").text;
  return { ...result, text, json: () => JSON.parse(text) };
};
const ok = async (name, input) => {
  const result = await call(name, input);
  assert.ok(!result.isError, `${name}: ${result.text}`);
  return result;
};
/** `fetch` will not send a Host of our choosing. */
const raw = (path, headers) =>
  new Promise((resolve, reject) => request(new URL(path, link), { headers }, (response) => (response.resume(), resolve(response))).on("error", reject).end());
const api = (path, init = {}) => fetch(new URL(`/api/v1${path}`, link), { ...init, headers: { cookie, "content-type": "application/json", ...init.headers } });
const editorProject = async () => (await api(`/editor/project?clip_id=${project}`)).json();
const seconds = (file) => Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]).toString());

before(async () => {
  // Ten seconds: sound at 0-3, 5-7 and 9-10, so two pauses of two seconds.
  execFileSync("ffmpeg", [
    "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=640x360:r=30:d=10", "-f", "lavfi", "-i", "sine=f=300:r=48000:d=10",
    "-af", "volume='if(between(t,3,5)+between(t,7,9),0,1)':eval=frame", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", video,
  ]);
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "color=red:s=400x400", "-frames:v", "1", join(dir, "logo.png")]);
  writeFileSync(join(dir, "talk.srt"), "1\n00:00:00,200 --> 00:00:02,800\nHello from my computer\n\n2\n00:00:05,200 --> 00:00:06,800\nThis is the second part\n");
  // Stands in for whisper.cpp: same arguments, same output file.
  const whisper = join(dir, "whisper");
  const words = [[" Hello", 200, 600], [" there.", 600, 1000], ["[BLANK_AUDIO]", 3000, 5000], [" Um", 5200, 5400], [" bye", 5400, 5900]];
  writeFileSync(whisper, `#!${process.execPath}\nconst a = process.argv; require("fs").writeFileSync(a[a.indexOf("-of") + 1] + ".json", ${JSON.stringify(JSON.stringify({ transcription: words.map(([text, from, to]) => ({ text, offsets: { from, to } })) }))});\n`);
  chmodSync(whisper, 0o755);
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [main], env: { ...process.env, FERRETO_EDITOR_DIR: join(dir, "projects"), FERRETO_NO_BROWSER: "1", FERRETO_WHISPER: whisper, FERRETO_WHISPER_MODEL: whisper } }));
});
after(async () => {
  await client.close();
  rmSync(dir, { recursive: true, force: true });
});

test("opens a video once and leaves the file alone", async () => {
  const mtime = statSync(video).mtimeMs;
  const first = (await ok("open_video", { path: video })).json();
  project = first.project_id;
  assert.equal(first.seconds, 10);
  const again = (await ok("open_video", { path: video })).json();
  assert.deepEqual([again.project_id, again.existing], [project, true]);
  assert.equal(statSync(video).mtimeMs, mtime);
  assert.ok((await call("open_video", { path: join(dir, "nothing.mp4") })).isError);
  assert.ok((await call("open_video", { path: join(dir, "talk.srt") })).isError);
});

test("cuts the pauses with no transcript, and undoes it", async () => {
  const quiet = (await ok("find_quiet_parts", { project_id: project })).json();
  assert.equal(quiet.pauses, 2);
  assert.ok(Math.abs(quiet.seconds_saved - 3.5) < 0.3, String(quiet.seconds_saved));
  await ok("edit", { project_id: project, label: "Cut the pauses", operations: [{ op: "remove_ranges", ranges: quiet.ranges }] });
  assert.match((await ok("get_project", { project_id: project })).text, /"duration":6\.[45]/);
  assert.equal((await ok("undo", { project_id: project })).json().undone, "Cut the pauses");
  assert.match((await ok("get_project", { project_id: project })).text, /"duration":10[,.}]/);
  await ok("edit", { project_id: project, label: "Cut the pauses", operations: [{ op: "remove_ranges", ranges: quiet.ranges }] });
});

test("puts words on a video that is already cut", async () => {
  await ok("add_transcript", { project_id: project, path: join(dir, "talk.srt") });
  assert.match((await ok("get_project", { project_id: project })).text, /"duration":6\.[45]/);
  const hit = (await ok("get_transcript", { project_id: project, find: "phrase", phrase: "second" })).text;
  assert.match(hit, /second/);
  assert.match((await ok("get_transcript", { project_id: project })).text, /Hello/);
});

test("an edit is all or nothing", async () => {
  const { version } = await (async () => JSON.parse((await ok("get_project", { project_id: project })).text.split("\n")[0]).untrusted_data)();
  const refused = await call("edit", { project_id: project, label: "Half", operations: [{ op: "add_text", text: "Title", start: 0, end: 2 }, { op: "delete_element", element_id: "nobody" }] });
  assert.ok(refused.isError);
  assert.match(refused.text, /Operation 2/);
  assert.equal(JSON.parse((await ok("get_project", { project_id: project })).text.split("\n")[0]).untrusted_data.version, version);
  assert.ok((await call("edit", { project_id: project, label: "Paid", operations: [{ op: "add_generated" }] })).isError);
});

test("places a picture and shows the frames", async () => {
  const media = (await ok("add_media", { project_id: project, path: join(dir, "logo.png") })).json();
  await ok("edit", { project_id: project, label: "Title and logo", operations: [{ op: "add_text", text: "My title", start: 0, end: 2 }, { op: "insert_asset", path: media.path, start: 3, end: 4, fit: "native" }] });
  const seen = await ok("look", { project_id: project, times: [1, 3.5] });
  assert.equal(seen.content[0].type, "image");
  assert.match(seen.text, /My title|text/);
  await ok("look_at_file", { project_id: project, path: "assets/master.mp4", count: 2 });
});

test("the editor answers only to its own link", async () => {
  link = (await ok("open_editor", { project_id: project })).json().link;
  const opened = await fetch(link, { redirect: "manual" });
  assert.equal(opened.status, 302);
  assert.doesNotMatch(opened.headers.get("location"), /key/);
  cookie = opened.headers.get("set-cookie").split(";")[0];
  const host = new URL(link).host;
  assert.equal((await raw("/api/v1/editor/clips", { host })).statusCode, 403);
  assert.equal((await raw("/api/v1/editor/clips", { host: "evil.example", cookie })).statusCode, 403);
  assert.equal((await raw("/api/v1/editor/clips", { host, cookie, origin: "https://evil.example" })).statusCode, 403);
  assert.equal((await raw("/api/v1/editor/clips", { host, cookie })).statusCode, 200);
  assert.equal((await raw("/..%2f..%2fmain.mjs", { host, cookie })).statusCode, 404);
  const part = await raw(`/media/${project}/master`, { host, cookie, range: "bytes=0-99" });
  assert.deepEqual([part.statusCode, part.headers["content-length"]], [206, "100"]);
});

test("an edit by hand and one by Claude never overwrite each other", async () => {
  const seen = await editorProject();
  await ok("edit", { project_id: project, label: "Fade", operations: [{ op: "add_text", text: "From Claude", start: 4, end: 5 }] });
  const late = await api("/editor/document", { method: "PUT", body: JSON.stringify({ clip_id: project, expected_version: seen.version, document: seen.document }) });
  assert.equal(late.status, 409);
  const current = (await late.json()).detail.current;
  const changed = structuredClone(current.document);
  changed.stage.children[0].name = "By hand";
  const saved = await api("/editor/document", { method: "PUT", body: JSON.stringify({ clip_id: project, expected_version: current.version, document: changed }) });
  assert.equal(saved.status, 200);
  const undone = await call("undo", { project_id: project });
  assert.ok(undone.isError);
  assert.match(undone.text, /user has changed/);
});

test("tells an open tab when Claude saves", async () => {
  const stop = new AbortController();
  const stream = (await api(`/local/events?clip_id=${project}`, { signal: stop.signal })).body.pipeThrough(new TextDecoderStream()).getReader();
  const first = JSON.parse((await stream.read()).value.slice(6)).version;
  await ok("edit", { project_id: project, label: "One more", operations: [{ op: "add_text", text: "Live", start: 0, end: 1 }] });
  assert.equal(JSON.parse((await stream.read()).value.slice(6)).version, first + 1);
  stop.abort();
});

test("a phone video gets a copy the browser can play, and local speech to text", async () => {
  const phone = join(dir, "phone.mov");
  execFileSync("ffmpeg", ["-v", "error", "-y", "-i", video, "-t", "6", "-c:v", "libx265", "-preset", "ultrafast", "-x265-params", "log-level=none", "-c:a", "copy", phone]);
  const opened = (await ok("open_video", { path: phone })).json();
  assert.match(opened.note, /preview copy/);
  const file = join(dir, "preview.mp4");
  const response = await fetch(new URL(`/media/${opened.project_id}/master`, link), { headers: { cookie } });
  writeFileSync(file, Buffer.from(await response.arrayBuffer()));
  assert.match(execFileSync("ffprobe", ["-v", "error", "-select_streams", "v", "-show_entries", "stream=codec_name", "-of", "csv=p=0", file]).toString(), /h264/);
  assert.equal((await ok("transcribe", { project_id: opened.project_id })).json().words, 4);
  assert.match((await ok("get_transcript", { project_id: opened.project_id, find: "fillers" })).text, /Um/);
  assert.match((await ok("get_project", { project_id: opened.project_id })).text, /"check":\{"ok":true/);
});

test("stops an export", async () => {
  const { export_id, file } = (await ok("export_video", { project_id: project, path: join(dir, "stopped.mp4") })).json();
  await new Promise((resolve) => setTimeout(resolve, 700));
  assert.equal((await ok("export_status", { project_id: project, cancel: export_id })).json().status, "cancelled");
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal(existsSync(file), false);
});

test("exports an MP4 of the edited length, and never over a file", async () => {
  await ok("export_video", { project_id: project, resolution: "720p" });
  let state;
  for (let index = 0; index < 240; index++) {
    state = (await ok("export_status", { project_id: project })).json().exports[0];
    if (state.status !== "running") break;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  assert.equal(state.status, "done", JSON.stringify(state));
  assert.equal(state.file, join(dir, "talk-edited.mp4"));
  assert.ok(Math.abs(seconds(state.file) - 6.5) < 0.3, String(seconds(state.file)));
  assert.ok((await call("export_video", { project_id: project, path: video })).isError);
  assert.ok(existsSync(video) && readFileSync(video).length > 0);
});
