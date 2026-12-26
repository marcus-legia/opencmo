/** What the page's player and the export both draw from. Built in Node (`src/render.ts`), plain data all the way. */

export type SceneEffect = { id: string; name: string; from: number; to: number; code: string; compiled: string; accent?: string; theme?: "blueprint" | "paper" };
export type SceneMedia = { name: string; type: "image" | "video" | "audio"; src: string; width?: number; height?: number; seconds?: number };
export type SceneProps = {
  width: number;
  height: number;
  frames: number;
  fit: "fill" | "fit";
  /** The original with its cuts made. */
  footage: string;
  /** Single frames taken by ffmpeg, instead of the video, when Claude looks at a few moments. */
  stills?: Record<number, string>;
  effects: SceneEffect[];
  words: { text: string; from: number; to: number }[];
  media: SceneMedia[];
};
