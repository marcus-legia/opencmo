/** Everything that runs ffmpeg on the user's files: measuring, previews, pauses and speech to text. */

import { execFile, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, extname, join, resolve } from "node:path";
import { homedir } from "node:os";
import { promisify } from "node:util";

import type { AssetRecord, AssetType } from "@opencmo/clip-assets";
import { readTranscriptText, subtitleMime } from "@opencmo/clip-render";
import { normalize, type Range, type Transcript } from "@opencmo/editor-core";

import { USER_INPUT } from "../../clip-export/src/inputs.ts";
import { probe } from "../../clip-export/src/probe.ts";
import { dirOf, UserError, type Source } from "./store.ts";

const run = promisify(execFile);

const MIME: Record<string, string> = {
  ".mp4": "video/mp4", ".m4v": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm", ".mkv": "video/x-matroska", ".avi": "video/x-msvideo",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif",
  ".mp3": "audio/mpeg", ".wav": "audio/wav", ".m4a": "audio/mp4", ".aac": "audio/aac", ".ogg": "audio/ogg", ".flac": "audio/flac",
  ".srt": "application/x-subrip", ".vtt": "text/vtt", ".json": "application/json", ".cube": "application/x-cube",
};
export const mimeOf = (file: string) => MIME[extname(file).toLowerCase()] ?? "application/octet-stream";
export const typeOf = (file: string): AssetType | null => {
  const mime = mimeOf(file);
  if (mime.startsWith("video/")) return "VIDEO";
  if (mime.startsWith("image/")) return "IMAGE";
  if (mime.startsWith("audio/")) return "AUDIO";
  return subtitleMime(file) ? "TRANSCRIPT" : extname(file).toLowerCase() === ".cube" ? "LUT" : null;
};

/** The absolute path of a file the user named, checked before anything reads it. */
export function userFile(path: string): string {
  const file = resolve(path.trim().replace(/^~(?=$|[\\/])/, homedir()));
  if (!existsSync(file) || !statSync(file).isFile()) throw new UserError(`There is no file at ${file}.`);
  return file;
}

export async function requireFfmpeg(): Promise<void> {
  try {
    await Promise.all([run("ffmpeg", ["-version"]), run("ffprobe", ["-version"])]);
  } catch {
    throw new UserError("The editor needs ffmpeg. On a Mac: brew install ffmpeg. On Windows: winget install ffmpeg. On Linux: install the ffmpeg package. Then restart Claude.");
  }
}

/** What every desktop browser plays. iPhone video (HEVC), ProRes and MKV get a preview copy; the export still reads the original. */
async function playable(file: string): Promise<boolean> {
  if (![".mp4", ".m4v", ".mov", ".webm"].includes(extname(file).toLowerCase())) return false;
  const { stdout } = await run("ffprobe", ["-v", "error", ...USER_INPUT, "-select_streams", "v:0", "-show_entries", "stream=codec_name,pix_fmt", "-of", "csv=p=0", file]);
  const [codec, pixels] = stdout.trim().split(",");
  return ["h264", "vp8", "vp9", "av1"].includes(codec ?? "") && (codec !== "h264" || ["yuv420p", "yuvj420p"].includes(pixels ?? ""));
}

/** Seconds of picture. A phone's sound often runs a few frames longer, and a project that long would end on black. */
async function pictureLength(file: string, whole: number): Promise<number> {
  const { stdout } = await run("ffprobe", ["-v", "error", ...USER_INPUT, "-select_streams", "v:0", "-show_entries", "stream=duration", "-of", "csv=p=0", file]);
  const seconds = Number.parseFloat(stdout);
  return seconds > 0 ? Math.min(seconds, whole) : whole;
}

export async function readSource(file: string): Promise<Source> {
  await requireFfmpeg();
  const info = await probe(file).catch(() => null);
  if (!info?.video || info.duration <= 0) throw new UserError(`${basename(file)} is not a video ffmpeg can read.`);
  return { file, width: info.video.width, height: info.video.height, duration: await pictureLength(file, info.duration), hasAudio: info.channels > 0, needsPreview: !(await playable(file)) };
}

export async function describeFile(file: string, id: string): Promise<{ record: AssetRecord; needsPreview: boolean }> {
  const type = typeOf(file);
  if (!type) throw new UserError(`${basename(file)} is not a video, image, sound, caption or .cube file.`);
  const record: AssetRecord = {
    id, path: basename(file), source: `assets/${basename(file)}`, type, mimeType: mimeOf(file), createdAt: new Date().toISOString(),
    cloud: { state: "synced", mediaId: id },
  };
  if (type === "TRANSCRIPT" || type === "LUT") return { record, needsPreview: false };
  await requireFfmpeg();
  const info = await probe(file).catch(() => null);
  if (!info || (type !== "AUDIO" && !info.video)) throw new UserError(`${basename(file)} could not be read.`);
  if (info.video && type !== "AUDIO") Object.assign(record, { width: info.video.width, height: info.video.height });
  if (type !== "IMAGE") record.duration = Math.round((type === "VIDEO" ? await pictureLength(file, info.duration) : info.duration) * 1000) / 1000;
  return { record, needsPreview: type === "VIDEO" && !(await playable(file)) };
}

const previews = new Map<string, Promise<string>>();

/** A light copy the browser can play, made once per file. Same length and shape, so every time in the project still fits. */
export function previewOf(projectId: string, key: string, file: string): Promise<string> {
  const out = join(dirOf(projectId), "media", `preview-${key}.mp4`);
  if (existsSync(out)) return Promise.resolve(out);
  const running = previews.get(out);
  if (running) return running;
  const partial = `${out}.partial.mp4`;
  const made = run("ffmpeg", [
    "-v", "error", "-y", "-nostdin", ...USER_INPUT, "-i", file, "-map", "0:v:0", "-map", "0:a:0?",
    "-vf", "scale='if(gt(iw,ih),-2,min(720,iw))':'if(gt(iw,ih),min(720,ih),-2)',format=yuv420p",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-g", "30", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", partial,
  ], { maxBuffer: 1 << 20 }).then(() => (renameSync(partial, out), out));
  previews.set(out, made);
  made.catch(() => undefined).then(() => previews.delete(out));
  return made;
}

/** Quiet stretches measured from the sound itself, so pauses can be cut with no transcript. */
export async function findPauses(source: Source, options: { minSeconds: number; keep: number; threshold: number }): Promise<(Range & { cut: Range | null })[]> {
  if (!source.hasAudio) throw new UserError("This video has no sound.");
  const { stderr } = await run("ffmpeg", [
    "-hide_banner", "-nostats", "-nostdin", ...USER_INPUT, "-i", source.file, "-map", "0:a:0", "-vn",
    "-af", `silencedetect=noise=${options.threshold}dB:d=${options.minSeconds}`, "-f", "null", "-",
  ], { maxBuffer: 16 << 20 });
  const round = (value: number) => Math.round(value * 1000) / 1000;
  const out: (Range & { cut: Range | null })[] = [];
  let start: number | null = null;
  const push = (from: number, to: number) => {
    // Nobody needs dead air at the very start or end; elsewhere a breath stays on each side.
    const cut = { start: round(from <= 0.05 ? 0 : from + options.keep), end: round(to >= source.duration - 0.05 ? source.duration : to - options.keep) };
    out.push({ start: round(from), end: round(to), cut: cut.end - cut.start >= 0.1 ? cut : null });
  };
  for (const match of stderr.matchAll(/silence_(start|end): (-?[\d.]+)/g)) {
    if (match[1] === "start") start = Math.max(0, Number(match[2]));
    else if (start !== null) (push(start, Math.min(source.duration, Number(match[2]))), (start = null));
  }
  if (start !== null) push(start, source.duration);
  return out;
}

export function readCaptionFile(file: string): Transcript {
  const mime = subtitleMime(file);
  if (!mime) throw new UserError("Give an .srt, .vtt or .json transcript.");
  let transcript: Transcript;
  try {
    transcript = normalize(readTranscriptText(readFileSync(file, "utf8"), mime) as Transcript);
  } catch {
    throw new UserError(`${basename(file)} is not a transcript this editor can read.`);
  }
  if (!transcript.length) throw new UserError(`${basename(file)} has no words with times.`);
  return transcript;
}

/** Words of a whisper.cpp JSON file (one entry per word), grouped into lines at a pause or the end of a sentence. */
export function whisperWords(json: { transcription?: { text: string; offsets: { from: number; to: number } }[] }): Transcript {
  const out: Transcript = [];
  let line: Transcript[number]["words"] = [];
  const flush = () => {
    if (line.length) out.push({ text: "", words: line });
    line = [];
  };
  for (const entry of json.transcription ?? []) {
    const text = entry.text.trim();
    // Sounds, not speech: [BLANK_AUDIO], (music).
    if (!text || /^[[(].*[\])]$/.test(text)) continue;
    const word = { text, start: entry.offsets.from / 1000, end: entry.offsets.to / 1000 };
    const last = line.at(-1);
    if (last && (word.start - last.end > 0.8 || line.length >= 12)) flush();
    line.push(word);
    if (/[.!?]$/.test(text)) flush();
  }
  flush();
  return normalize(out);
}

const WHISPER_HELP = "Speech to text on this computer needs whisper.cpp. On a Mac: brew install whisper-cpp. Then download a model such as ggml-base.en.bin from the whisper.cpp project and set FERRETO_WHISPER_MODEL to its path. Or give add_transcript an .srt, .vtt or .json file you already have.";

/** Speech to text with whisper.cpp on this computer: no account, no cost, nothing uploaded. */
export async function transcribe(source: Source, language: string): Promise<Transcript> {
  const model = process.env.FERRETO_WHISPER_MODEL?.trim();
  const command = process.env.FERRETO_WHISPER?.trim() || "whisper-cli";
  if (!model || !existsSync(model)) throw new UserError(WHISPER_HELP);
  if (!source.hasAudio) throw new UserError("This video has no sound.");
  const work = mkdtempSync(join(tmpdir(), "ferreto-speech-"));
  try {
    const wav = join(work, "speech.wav");
    await run("ffmpeg", ["-v", "error", "-nostdin", ...USER_INPUT, "-i", source.file, "-map", "0:a:0", "-vn", "-ac", "1", "-ar", "16000", wav]);
    await new Promise<void>((done, fail) => {
      const child = spawn(command, ["-m", model, "-f", wav, "-l", language, "-ml", "1", "-sow", "-oj", "-of", join(work, "speech")], { stdio: ["ignore", "ignore", "pipe"] });
      let errors = "";
      child.stderr.on("data", (chunk: Buffer) => (errors = (errors + chunk.toString()).slice(-2000)));
      child.on("error", (error: NodeJS.ErrnoException) => fail(error.code === "ENOENT" ? new UserError(WHISPER_HELP) : error));
      child.on("close", (code) => (code === 0 ? done() : fail(new UserError(`Speech to text failed. ${errors.trim().split("\n").at(-1) ?? ""}`))));
    });
    const transcript = whisperWords(JSON.parse(readFileSync(join(work, "speech.json"), "utf8")));
    if (!transcript.length) throw new UserError("No speech was found in this video.");
    return transcript;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
