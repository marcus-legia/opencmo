/** The user's video with every effect on it. The same component plays on the page and is rendered to the MP4. */

import React, { Component, useEffect, useMemo } from "react";
import * as Remotion from "remotion";
import { AbsoluteFill, Html5Audio, Img, OffthreadVideo, Sequence, useCurrentFrame, useRemotionEnvironment } from "remotion";

import { SCENE_FUNCTION, SHADOWED } from "../../../clip-motion/src/code/guard.ts";
import { sceneError } from "../../../clip-motion/src/code/run.ts";
import { DEFAULT_PERSONALITY, DEFAULT_THEME, type MotionJob } from "../../../clip-motion/src/job.ts";
import { kitError, MotionContext, PaletteContext, ThemeContext } from "../../../clip-motion/src/kit/context.tsx";
import { makeKit } from "../../../clip-motion/src/kit/index.ts";
import { MOTION } from "../../../clip-motion/src/kit/personality.ts";
import { makePalette } from "../../../clip-motion/src/kit/theme.ts";
import { wordKey } from "../../../clip-motion/src/kit/timing.ts";
import type { SceneEffect, SceneProps } from "./types.ts";

/** The part of Remotion the code may use: time, layout and interpolation. Media comes by name, through `kit`. */
const R = Object.freeze({
  AbsoluteFill: Remotion.AbsoluteFill, Sequence: Remotion.Sequence, Series: Remotion.Series, Freeze: Remotion.Freeze, Loop: Remotion.Loop,
  useCurrentFrame: Remotion.useCurrentFrame, useVideoConfig: Remotion.useVideoConfig, interpolate: Remotion.interpolate,
  interpolateColors: Remotion.interpolateColors, spring: Remotion.spring, measureSpring: Remotion.measureSpring, Easing: Remotion.Easing, random: Remotion.random,
});
const SafeMath: Math = Object.freeze(
  Object.assign(Object.create(Math) as Math, {
    random: () => {
      throw new Error("Math.random is not allowed: use kit.random(seed).");
    },
  }),
);

type Parts = {
  /** Over the video. */
  Scene?: React.ComponentType;
  /** Under it: what shows around the video once `footage` makes it smaller. */
  Behind?: React.ComponentType;
  /** Moves the video itself: the style of its box on one frame of this effect. */
  footage?: (frame: number, info: { frames: number; width: number; height: number }) => React.CSSProperties;
};
type Piece = { effect: SceneEffect; parts: Parts; job: MotionJob };

function buildParts(effect: SceneEffect, scene: SceneProps): Piece {
  const { width, height } = scene;
  const frames = effect.to - effect.from;
  const words = scene.words.filter((word) => word.to > effect.from && word.from < effect.to).map((word) => ({ text: word.text, from: word.from - effect.from, to: word.to - effect.from }));
  const job: MotionJob = {
    kind: "clip", title: effect.name.slice(0, 60) || "Effect", code: effect.code, format: "16:9", duration: Math.max(3, Math.ceil(frames / 30)), seed: 0,
    beats: [{ say: words.map((word) => word.text).join(" ") || effect.name }], accent: effect.accent, theme: effect.theme,
    assets: scene.media.filter((item) => item.type === "image").map((item) => ({ name: item.name, src: `bundle:${item.src}`, width: item.width, height: item.height })),
  };
  // One beat as long as the effect, holding the words really spoken in it: kit.cue(0, "word") lands on the voice.
  const beat = { from: 0, to: frames, frames, words: words.map((word) => ({ text: word.text, key: wordKey(word.text), frame: Math.max(0, word.from) })) };
  const media = (name: string, type: "video" | "audio") => {
    const found = scene.media.find((item) => item.name === name && item.type === type);
    if (!found) throw kitError(`there is no ${type} named "${name}": add it with add_media.`);
    return Remotion.staticFile(found.src);
  };
  const kit = Object.freeze({
    ...makeKit(job, { width, height }, { estimated: false, frames, beats: [beat] }),
    words: Object.freeze(words),
    /** A video of the user's, by name, in a box. `from`: seconds into that file. Silent unless `volume` is set. */
    Clip: ({ name, from = 0, x = 0, y = 0, w = width, h = height, radius = 0, volume = 0, fit = "cover", style }: { name: string; from?: number; x?: number; y?: number; w?: number; h?: number; radius?: number; volume?: number; fit?: "cover" | "contain"; style?: React.CSSProperties }) => (
      <div style={{ position: "absolute", left: x, top: y, width: w, height: h, overflow: "hidden", borderRadius: radius, ...style }}>
        <OffthreadVideo src={media(name, "video")} trimBefore={Math.round(from * 30)} volume={volume} muted={volume === 0} style={{ width: "100%", height: "100%", objectFit: fit, display: "block" }} />
      </div>
    ),
    /** Music or a sound of the user's, by name. */
    Sound: ({ name, from = 0, volume = 1, loop = false }: { name: string; from?: number; volume?: number | ((frame: number) => number); loop?: boolean }) => <Html5Audio src={media(name, "audio")} trimBefore={Math.round(from * 30)} volume={volume} loop={loop} />,
  });
  let built: unknown;
  try {
    // The code IS the edit; this is the one place it is evaluated.
    const factory = new Function("React", "R", "kit", "Math", ...SHADOWED, `"use strict";\n${effect.compiled}\nreturn ${SCENE_FUNCTION}(React, R, kit);`);
    built = factory(React, R, kit, SafeMath, ...SHADOWED.map(() => undefined));
  } catch (error) {
    throw sceneError(`"${effect.name}" stopped while starting: ${(error as Error)?.message ?? String(error)}`);
  }
  if (typeof built === "function") return { effect, job, parts: { Scene: built as React.ComponentType } };
  const parts = built as Parts | null;
  const known = parts && typeof parts === "object" && [parts.Scene, parts.Behind, parts.footage].some((part) => typeof part === "function");
  if (!known) throw sceneError(`"${effect.name}" must end with \`return function Scene() { … }\`, or return { Scene, Behind, footage }.`);
  return { effect, job, parts };
}

/** In the MP4 a broken effect must stop the render; on the page the others go on playing. */
class Boundary extends Component<{ name: string; strict: boolean; children: React.ReactNode }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override render() {
    if (!this.state.error) return this.props.children;
    if (this.props.strict) throw sceneError(`"${this.props.name}" stopped: ${String(this.state.error.message).replace(/^\[scene-code\]\s*/, "")}`);
    return null;
  }
}

function Layer({ piece, part, strict }: { piece: Piece; part: "Scene" | "Behind"; strict: boolean }) {
  const { effect, parts, job } = piece;
  const palette = useMemo(() => makePalette(job.accent, job.theme), [job]);
  const Part = parts[part];
  if (!Part) return null;
  return (
    <Sequence from={effect.from} durationInFrames={effect.to - effect.from} name={effect.name}>
      <Boundary name={effect.name} strict={strict}>
        <PaletteContext.Provider value={palette}>
          <ThemeContext.Provider value={job.theme ?? DEFAULT_THEME}>
            <MotionContext.Provider value={{ personality: DEFAULT_PERSONALITY, style: MOTION[DEFAULT_PERSONALITY], explicit: false }}>
              <AbsoluteFill>
                <Part />
              </AbsoluteFill>
            </MotionContext.Provider>
          </ThemeContext.Provider>
        </PaletteContext.Provider>
      </Boundary>
    </Sequence>
  );
}

/** `inset: "10px 5%"` as its four sides. */
function insetBox(inset: string | number): React.CSSProperties {
  const [top, right = top, bottom = top, left = right] = typeof inset === "number" ? [inset] : inset.trim().split(/\s+(?![^(]*\))/);
  return { top, right, bottom, left };
}

export function Edit(scene: SceneProps) {
  const frame = useCurrentFrame();
  const { isRendering } = useRemotionEnvironment();
  const { width, height } = scene;
  const pieces = useMemo(
    () =>
      scene.effects.flatMap((effect) => {
        try {
          return [buildParts(effect, scene)];
        } catch (error) {
          if (isRendering) throw error;
          console.error(error);
          return [];
        }
      }),
    [scene, isRendering],
  );
  // Two effects that move the video at the same moment add up.
  const moved: React.CSSProperties = {};
  for (const { effect, parts } of pieces) {
    if (!parts.footage || frame < effect.from || frame >= effect.to) continue;
    let style: React.CSSProperties = {};
    try {
      style = parts.footage(frame - effect.from, { frames: effect.to - effect.from, width, height }) ?? {};
    } catch (error) {
      if (isRendering) throw sceneError(`"${effect.name}" stopped in footage: ${(error as Error).message}`);
    }
    Object.assign(moved, style, { transform: [moved.transform, style.transform].filter(Boolean).join(" ") || undefined });
  }
  // One side at a time: React empties `inset` along with a `left` that the next frame no longer sets, and the video stays off its place.
  const { inset, ...box } = moved;
  const still = scene.stills?.[frame];
  // A crop from above and below keeps the upper part, where the face is.
  const picture = { width: "100%", height: "100%", objectFit: scene.fit === "fit" ? "contain" : "cover", objectPosition: "50% 30%", display: "block" } as const;
  return (
    <AbsoluteFill style={{ background: "#000" }}>
      {pieces.map((piece) => <Layer key={`behind-${piece.effect.id}`} piece={piece} part="Behind" strict={isRendering} />)}
      <div style={{ position: "absolute", overflow: "hidden", ...insetBox(inset ?? 0), ...box }}>
        {scene.stills ? still ? <Img src={still} style={picture} /> : null : <OffthreadVideo src={Remotion.staticFile(scene.footage)} style={picture} pauseWhenBuffering />}
      </div>
      {pieces.map((piece) => <Layer key={piece.effect.id} piece={piece} part="Scene" strict={isRendering} />)}
    </AbsoluteFill>
  );
}
