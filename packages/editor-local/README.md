# Ferreto editor, on your computer

An MCP server that lets Claude edit a video already on your disk by writing [Remotion](https://remotion.dev) code on top
of it, and a page on `127.0.0.1` that shows the video and the code as it is written. The user edits nothing by hand:
they watch, tell Claude what to change, and export. The video is never uploaded, and nothing here calls a paid service.

## Install

Needs Node 22.18 or newer and `ffmpeg` (Mac: `brew install ffmpeg`; Windows: `winget install ffmpeg`).

```bash
npm ci                              # at the root of the repository
cd packages/editor-local
npm ci && npm run build
claude mcp add ferreto-editor -- node "$PWD/dist/main.mjs"
```

Then ask Claude: *"Open ~/Movies/demo.mov, cut the pauses, add an opening title and show me."* The first effect downloads
Remotion's own browser, once.

Without Claude: `node dist/main.mjs open ~/Movies/demo.mov`.

**Filming it:** "Play it being written", under the code, types the chosen effect again and then plays it on the video.

### Settings

Cutting pauses works from the sound alone. Captions need the words: give Claude an `.srt`, `.vtt` or transcript file, or
install [whisper.cpp](https://github.com/ggml-org/whisper.cpp) and set the first two.

| Variable | |
|---|---|
| `FERRETO_WHISPER_MODEL` | Path to a whisper.cpp model file |
| `FERRETO_WHISPER` | The command, when it is not `whisper-cli` |
| `FERRETO_CHROME` | A `chrome-headless-shell` to render with, instead of Remotion's download |
| `FERRETO_EDITOR_DIR` | Where projects are kept; default `~/.ferreto/editor` |
| `FERRETO_NO_BROWSER` | Set to anything to return the page's link and not open it |

## Tools

| | |
|---|---|
| Open | `open_video`, `list_projects`, `get_project`, `open_editor` |
| Cut and frame | `find_quiet_parts`, `cut`, `set_frame` |
| Words | `transcribe`, `add_transcript`, `get_transcript` |
| Styles | `list_styles`, `use_style` |
| Effects | `read_guide`, `write_effect`, `remove_effect`, `add_media`, `undo` |
| Look and export | `look`, `export_video`, `export_status` |

## Styles

Ten looks for a whole video (Clean, Punch, Editorial, Product, Documentary, Paper cut, Podcast, Developer, Numbers,
Question), each with a title, captions, points and more, on wide and vertical video. An eleventh set, `scenes`, holds the
six finished clips of `packages/clip-motion/templates` (MIT, from OpusClip's remakes). The user names a style or Claude picks one.

A style is one file, `src/styles/<id>.md`: its look, then each piece with the words it takes and its code. A piece becomes
an ordinary effect, so its code is shown and can be changed. Everything in the ten was written for this package. To add
one, write the file, name it in `src/styles.ts` and `scripts/build.mjs`, and draw it:

```bash
npm run build && node scripts/previews.mjs /tmp/styles clean    # sheets to look at, and the picture the page shows
```

## What to know before changing it

- **A project is the cuts plus the effects.** An effect is one piece of code with a start and an end; `src/guide.md` is
  what Claude reads before writing one. `src/scene/Edit.tsx` draws them, on the page and in the export alike.
- **`write_effect` draws the effect before it saves it** and answers with pictures. Code that fails changes nothing.
- The compiler, the guard and `kit` come from `packages/clip-motion`. This package imports them and never changes them.
- **The code panel is read-only, and must stay so.** Remotion's licence does not let a product take its users' own
  Remotion code. It is free for companies of up to three people; check remotion.dev/license before growing past that.
- The original video is only read. An export never replaces a file; it picks a new name.
- The page server listens on `127.0.0.1` only, checks `Host` and `Origin`, and needs a key that the link carries once.
  Effects run in a frame of their own (`/player`) and cannot reach another address, there or in a render.
- Do not add `@remotion/player` to this package's dependencies: it would bring a second copy of `remotion`, and the
  player and the scene would no longer share a clock.
- The package is not in the root `workspaces`: it has its own lockfile for the two packages it adds and takes the rest
  from the root install.

Limits: 30 frames a second, no face tracking, and an edit with effects renders in a browser, so a long video takes a
while. With cuts alone, ffmpeg does it many times faster.
