/** The built server over stdio, on a real video: open, cut, write effects, look, use the page's API, undo, export. */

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
const guide = readFileSync(new URL("../src/guide.md", import.meta.url), "utf8");
const dir = mkdtempSync(join(tmpdir(), "ferreto-editor-"));
const video = join(dir, "talk.mp4");
const client = new Client({ name: "test", version: "1" });
let project;
let link;
let cookie;

const call = async (name, input) => {
  const result = await client.callTool({ name, arguments: input }, undefined, { timeout: 120_000 });
  const text = result.content.find((item) => item.type === "text").text;
  return { ...result, text, images: result.content.filter((item) => item.type === "image").map((item) => Buffer.from(item.data, "base64")) };
};
const ok = async (name, input = {}) => {
  const result = await call(name, { ...(project ? { project_id: project } : {}), ...input });
  assert.ok(!result.isError, `${name}: ${result.text}`);
  return { ...JSON.parse(result.text), images: result.images };
};
const refused = async (name, input, pattern) => {
  const result = await call(name, { project_id: project, ...input });
  assert.ok(result.isError, `${name} should have been refused: ${result.text}`);
  assert.match(result.text, pattern);
};
/** `fetch` will not send a Host of our choosing. */
const raw = (path, headers) =>
  new Promise((resolve, reject) => request(new URL(path, link), { headers }, (response) => (response.resume(), resolve(response))).on("error", reject).end());
const api = (path, body) => fetch(new URL(`/api/projects/${project}${path}`, link), { headers: { cookie, "content-type": "application/json" }, ...(body ? { method: "POST", body: JSON.stringify(body) } : {}) });
const ffmpeg = (...args) => execFileSync("ffmpeg", ["-v", "error", "-y", ...args], { maxBuffer: 1 << 28 });
const seconds = (file) => Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]).toString());
/** The colour at a point (0 to 1) of a picture or of a second of a video. */
const colour = (source, x, y, at = 0) => {
  const file = Buffer.isBuffer(source) ? join(dir, "look.jpg") : source;
  if (Buffer.isBuffer(source)) writeFileSync(file, source);
  return [...ffmpeg(...(at ? ["-ss", String(at)] : []), "-i", file, "-frames:v", "1", "-vf", `crop=8:8:(iw-8)*${x}:(ih-8)*${y},scale=1:1`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-")];
};
const near = (got, wanted) => assert.ok(got.length === 3 && got.every((value, index) => Math.abs(value - wanted[index]) < 40), `${got} is not ${wanted}`);
const GREEN = [0, 128, 0];
const RED = [255, 0, 0];
const BLUE = [0, 0, 255];
const box = (color) => `return function Scene() { return <R.AbsoluteFill style={{ background: "${color}" }} />; };`;
const exported = async (input) => {
  const { export_id, file } = await ok("export_video", input);
  for (;;) {
    const task = (await ok("export_status")).exports.find((item) => item.export_id === export_id);
    if (task.status !== "running") return { ...task, file };
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
};

before(async () => {
  // Ten green seconds. Sound at 0-3, 5-7 and 9-10: two pauses of two seconds.
  ffmpeg(
    "-f", "lavfi", "-i", "color=green:s=640x360:r=30:d=10", "-f", "lavfi", "-i", "sine=f=300:r=48000:d=10",
    "-af", "volume='if(between(t,3,5)+between(t,7,9),0,1)':eval=frame", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", video,
  );
  ffmpeg("-f", "lavfi", "-i", "color=red:s=400x400", "-frames:v", "1", join(dir, "logo.png"));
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
  const first = await ok("open_video", { path: video });
  project = first.project_id;
  assert.equal(first.seconds, 10);
  const again = await ok("open_video", { path: video });
  assert.deepEqual([again.project_id, again.existing], [project, true]);
  assert.equal(statSync(video).mtimeMs, mtime);
  assert.ok((await call("open_video", { path: join(dir, "nothing.mp4") })).isError);
  assert.ok((await call("open_video", { path: join(dir, "talk.srt") })).isError);
});

test("cuts the pauses with no transcript, and undoes it", async () => {
  const quiet = await ok("find_quiet_parts");
  assert.equal(quiet.pauses, 2);
  assert.ok(Math.abs(quiet.seconds_saved - 3.5) < 0.3, String(quiet.seconds_saved));
  const cut = await ok("cut", { ranges: quiet.ranges });
  assert.ok(Math.abs(cut.seconds - 6.5) < 0.3, String(cut.seconds));
  assert.equal((await ok("undo")).seconds, 10);
  await ok("cut", { ranges: quiet.ranges });
  assert.equal((await ok("cut", { ranges: [], replace: true })).seconds, 10);
  await refused("cut", { ranges: [{ start: 0, end: 10 }] }, /./);
});

test("words come from a file or from whisper, on the edit's time", async () => {
  assert.equal((await ok("add_transcript", { path: join(dir, "talk.srt") })).words, 9);
  await ok("transcribe");
  await ok("cut", { ranges: [{ start: 3, end: 5 }] });
  const { words } = await ok("get_transcript");
  assert.deepEqual(words.map(([text]) => text), ["Hello", "there.", "Um", "bye"]);
  assert.ok(Math.abs(words[2][1] - 3.2) < 0.05, String(words[2]));
});

test("draws an effect before saving it, and refuses code that fails", async () => {
  const made = await ok("write_effect", { name: "Red wall", start: 1, end: 2, code: box("red") });
  assert.equal(made.images.length, 3);
  near(colour(made.images[1], 0.5, 0.5), RED);
  const id = made.saved.effect_id;
  await refused("write_effect", { name: "Broken", code: "return function Scene() { return <div>; };" }, /./);
  await refused("write_effect", { name: "Crash", code: "return function Scene() { return <p>{nothing.here}</p>; };" }, /nothing/);
  await refused("write_effect", { name: "Phones home", code: 'fetch("https://example.com"); return function Scene() { return null; };' }, /fetch/);
  await refused("write_effect", { effect_id: id, code: "return 5;" }, /./);
  const now = await ok("get_project");
  assert.deepEqual(now.effects.map((effect) => effect.name), ["Red wall"]);
  assert.equal((await ok("get_project", { effect_id: id })).code, box("red"));
  near(colour((await ok("write_effect", { effect_id: id, code: box("blue") })).images[1], 0.5, 0.5), BLUE);
  near(colour((await ok("look", { times: [0.5] })).images[0], 0.5, 0.5), GREEN);
});

test("an effect stays on its moment after a cut, and goes when its moment does", async () => {
  await ok("cut", { ranges: [{ start: 0, end: 0.5 }] });
  assert.deepEqual((await ok("get_project")).effects.map(({ start, end }) => [start, end]), [[0.5, 1.5]]);
  assert.deepEqual((await ok("cut", { ranges: [{ start: 0.5, end: 2.5 }] })).removed_effects, ["Red wall"]);
  await ok("undo");
  await ok("undo");
  assert.deepEqual((await ok("get_project")).effects.map(({ start }) => start), [1]);
});

test("the guide's own examples work", async () => {
  const [captions, card] = [...guide.slice(guide.indexOf("## Examples")).matchAll(/```tsx\n([\s\S]*?)```/g)].map((match) => match[1]);
  const push = /`(return \{ footage[\s\S]*?\};)`/.exec(guide)[1];
  await ok("write_effect", { name: "Captions", code: captions });
  const { images, saved } = await ok("write_effect", { name: "Card", start: 4, end: 7, code: card });
  // The video has moved to the left third and what is behind it shows.
  near(colour(images[1], 0.28, 0.5), GREEN);
  near(colour(images[1], 0.95, 0.1), [16, 25, 80]);
  await ok("remove_effect", { effect_id: saved.effect_id });
  await ok("write_effect", { name: "Push in", start: 4, end: 5, code: push });
});

test("a style's piece takes the user's words, and nothing of the example", async () => {
  const { styles } = await ok("list_styles");
  assert.equal(styles.length, 11);
  for (const { style } of styles) {
    const { pieces } = await ok("list_styles", { style });
    assert.ok(pieces.length >= 5 && pieces.every((piece) => piece.what && piece.text), style);
  }
  const made = await ok("use_style", { style: "numbers", piece: "number", text: { to: 12, label: 'He said "yes"' }, start: 4, end: 7, accent: "#ff0000" });
  assert.equal(made.saved.name, "Numbers number");
  const { code } = await ok("get_project", { effect_id: made.saved.effect_id });
  assert.match(code, /const accent = "#ff0000";/);
  assert.match(code, /label: "He said \\"yes\\""/);
  assert.doesNotMatch(code, /bookings/);
  const again = await ok("use_style", { style: "numbers", piece: "number", text: { to: 13, label: "calls" }, effect_id: made.saved.effect_id });
  assert.deepEqual(again.saved, made.saved);
  await refused("use_style", { style: "clean", piece: "points", text: { title: "Only a title" } }, /still needs "points"/);
  await refused("use_style", { style: "clean", piece: "title", text: { title: "Hi", colour: "red" } }, /has no "colour"/);
  await refused("use_style", { style: "clean", piece: "title", text: { title: 5 } }, /must be a text/);
  await refused("use_style", { style: "scenes", piece: "type-snap", text: {} }, /vertical/);
  await refused("use_style", { style: "nothing", piece: "title" }, /There are: clean/);
  await ok("remove_effect", { effect_id: made.saved.effect_id });
});

test("uses the user's own picture", async () => {
  const { name } = await ok("add_media", { path: join(dir, "logo.png") });
  const made = await ok("write_effect", { name: "Logo", start: 6, end: 7, code: `return function Scene() { return <kit.Image name="${name}" x={0} y={0} w={300} h={300} />; };` });
  near(colour(made.images[1], 0.05, 0.05), RED);
  ffmpeg("-i", join(dir, "logo.png"), join(dir, "photo.jpg"));
  assert.equal((await ok("add_media", { path: join(dir, "photo.jpg") })).name, "photo");
  await refused("add_media", { path: join(dir, "talk.srt") }, /./);
});

test("the page needs the key, this address and its own origin", async () => {
  link = (await ok("open_editor")).link;
  assert.match(link, /^http:\/\/127\.0\.0\.1:\d+\/editor\/[0-9a-f-]+\?key=/);
  const entered = await fetch(link, { redirect: "manual" });
  assert.equal(entered.status, 302);
  cookie = entered.headers.get("set-cookie").split(";")[0];
  assert.match(entered.headers.get("set-cookie"), /HttpOnly/);
  const { host } = new URL(link);
  assert.equal((await fetch(new URL("/", link))).status, 403);
  assert.equal((await raw("/", { cookie, host })).statusCode, 200);
  assert.equal((await raw("/", { cookie, host: "evil.example" })).statusCode, 403);
  assert.equal((await raw("/api/projects", { cookie, host, origin: "https://evil.example" })).statusCode, 403);
  assert.equal((await raw("/public/../../main.mjs", { cookie, host })).statusCode, 404);
  assert.equal((await raw("/%2e%2e/main.mjs", { cookie, host })).statusCode, 404);
  // Only the frame that plays the video may evaluate code.
  assert.doesNotMatch((await raw("/", { cookie, host })).headers["content-security-policy"], /unsafe-eval/);
  assert.match((await raw("/player", { cookie, host })).headers["content-security-policy"], /unsafe-eval.*frame-ancestors 'self'/);
});

test("the page reads the edit, plays its picture, undoes and removes", async () => {
  assert.equal((await api("/ready")).status, 200);
  const view = await (await api("")).json();
  assert.deepEqual(view.scene.effects.map((effect) => effect.name), ["Red wall", "Captions", "Push in", "Logo"]);
  const picture = await fetch(new URL(`/public/${view.scene.footage}`, link), { headers: { cookie, range: "bytes=0-99" } });
  assert.deepEqual([picture.status, picture.headers.get("content-length")], [206, "100"]);

  const events = await fetch(new URL(`/api/projects/${project}/events`, link), { headers: { cookie } });
  const reader = events.body.getReader();
  await reader.read();
  const after = await (await api("/remove-effect", { effect_id: view.scene.effects[3].id })).json();
  assert.equal(after.scene.effects.length, 3);
  assert.match(new TextDecoder().decode((await reader.read()).value), /changed/);
  await reader.cancel();
  assert.equal((await (await api("/undo", {})).json()).scene.effects.length, 4);
  assert.equal((await (await api("/redo", {})).json()).scene.effects.length, 3);
  await api("/undo", {});
});

test("exports what the page shows, and never over a file", async () => {
  // Once this ends the video is back in its place.
  const moves = "return { footage: () => ({ left: 400, top: 200, width: 600, height: 400 }) };";
  const { saved } = await ok("write_effect", { name: "Aside", code: moves, start: 3, end: 3.5 });
  const task = await exported({ resolution: "720p" });
  await ok("remove_effect", { effect_id: saved.effect_id });
  assert.equal(task.status, "done", task.error);
  assert.equal(task.size, "1280x720");
  assert.ok(Math.abs(seconds(task.file) - 8) < 0.1, String(seconds(task.file)));
  near(colour(task.file, 0.5, 0.5, 0.5), GREEN);
  near(colour(task.file, 0.5, 0.5, 1.5), BLUE);
  near(colour(task.file, 0.05, 0.05, 6.5), RED);
  near(colour(task.file, 0.05, 0.05, 3.2), [0, 0, 0]);
  near(colour(task.file, 0.05, 0.05, 4.5), colour(task.file, 0.95, 0.95, 4.5));
  assert.notEqual((await exported({ resolution: "720p" })).file, task.file);
  await refused("export_video", { path: video }, /./);
  await refused("export_video", { path: join(dir, "out.txt") }, /mp4/);
});

test("stops an export and leaves nothing behind", async () => {
  const { export_id, file } = await ok("export_video", { path: join(dir, "stopped.mp4") });
  assert.equal((await ok("export_status", { cancel: export_id })).status, "cancelled");
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.ok(!existsSync(file));
});

test("changes the frame, and effects follow it", async () => {
  await ok("set_frame", { aspect: "9:16", fit: "fit" });
  const { images } = await ok("look", { times: [0.1, 1.5] });
  near(colour(images[0], 0.5, 0.5), GREEN);
  near(colour(images[0], 0.5, 0.02), [0, 0, 0]);
  near(colour(images[1], 0.5, 0.02), BLUE);
});

test("takes hundreds of cuts, and an iPhone's file", async () => {
  const phone = join(dir, "phone.mov");
  ffmpeg("-display_rotation", "90", "-i", video, "-map", "0", "-c", "copy", "-tag:v", "avc1", phone);
  project = undefined;
  const opened = await ok("open_video", { path: phone });
  project = opened.project_id;
  assert.ok(opened.frame.height > opened.frame.width, JSON.stringify(opened.frame));
  const ranges = Array.from({ length: 140 }, (_, index) => ({ start: index * 0.07, end: index * 0.07 + 0.034 }));
  const { seconds: left } = await ok("cut", { ranges });
  // Once this ends the video is back in its place.
  const moves = "return { footage: () => ({ left: 400, top: 200, width: 600, height: 400 }) };";
  const { saved } = await ok("write_effect", { name: "Aside", code: moves, start: 3, end: 3.5 });
  const task = await exported({ resolution: "720p" });
  await ok("remove_effect", { effect_id: saved.effect_id });
  assert.equal(task.status, "done", task.error);
  assert.ok(Math.abs(seconds(task.file) - left) < 0.1, `${seconds(task.file)} instead of ${left}`);
});
