import type { SceneProps } from "../scene/types.ts";

/** The video plays in a frame of its own: the app's styles would change how the effects look there, but not in the MP4. */
export type ToPlayer = { type: "scene"; scene: SceneProps } | { type: "seek"; frame: number } | { type: "play" } | { type: "pause" } | { type: "mute"; muted: boolean };
export type FromPlayer = { type: "ready" } | { type: "frame"; frame: number } | { type: "playing"; playing: boolean } | { type: "muted"; muted: boolean };
