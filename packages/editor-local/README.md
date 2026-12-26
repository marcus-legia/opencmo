# Ferreto editor, on your computer

An MCP server that lets Claude edit a video already on your disk, and the web app's editor running on `127.0.0.1` so you
can watch, correct and take over. The video is never uploaded, and nothing here calls a paid service.

Claude and the editor work on the same project: an edit by Claude appears in the open tab, an edit by hand is what Claude
reads next, and either can be undone.

It is the same editor as the web app (`apps/web/components/editor`), the same edit operations (`packages/editor-core`)
and the same renderer (`packages/clip-export`). This package only replaces what needed the server: storage, sign-in,
uploads and the export worker.

## Install

Needs Node 22.18 or newer and `ffmpeg` (Mac: `brew install ffmpeg`; Windows: `winget install ffmpeg`).

```bash
npm ci                              # at the root of the repository
cd packages/editor-local
npm ci && npm run build
claude mcp add ferreto-editor -- node "$PWD/dist/main.mjs"
```

Then ask Claude: *"Open ~/Movies/demo.mov, cut the pauses, add a title and show me."*

Without Claude: `node dist/main.mjs open ~/Movies/demo.mov`.

### Speech to text (optional)

Cutting pauses works from the sound alone. Captions and "cut the part where I say…" need the words. Either give Claude an
`.srt`, `.vtt` or transcript file, or install [whisper.cpp](https://github.com/ggml-org/whisper.cpp) and set:

| Variable | |
|---|---|
| `FERRETO_WHISPER_MODEL` | Path to a whisper.cpp model file |
| `FERRETO_WHISPER` | The command, when it is not `whisper-cli` |
| `FERRETO_EDITOR_DIR` | Where projects are kept; default `~/.ferreto/editor` |
| `FERRETO_NO_BROWSER` | Set to anything to print the editor's link and not open it |

## Tools

| | |
|---|---|
| Open | `open_video`, `list_projects`, `get_project`, `open_editor` |
| Words and pauses | `transcribe`, `add_transcript`, `get_transcript`, `find_quiet_parts` |
| Edit | `list_operations`, `read_guide`, `edit`, `undo`, `add_media` |
| Look | `look`, `look_at_file`, `measure_color` |
| Export | `export_video`, `export_status` |

## What to know before changing it

- **The original video is only read.** An export never replaces a file; it picks a new name.
- An `edit` call is all or nothing, and saves on top of the version it read. If someone edited meanwhile it is tried
  again on the new version.
- The page server listens on `127.0.0.1` only, checks `Host` and `Origin`, and needs a key that the link carries once.
- Videos a browser cannot play (iPhone HEVC, ProRes, MKV) get a small preview copy. The export reads the original.
- `src/web/shims/` holds the stand-ins for modules of the web app that need the server. The build fails when one is no
  longer imported, which is how a change in the web editor shows up here.
- The package is not in the root `workspaces`: it has its own lockfile for the two packages it adds and takes the rest
  from the root install.

## Not here yet

Following a speaker's face, generated images, video and voice, and an installer. Tested on Linux only.

```bash
npm run check && npm test    # needs ffmpeg
```
