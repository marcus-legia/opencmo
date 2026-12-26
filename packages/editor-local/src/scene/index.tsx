/** Entry of the Remotion bundle the export and `look` render from. */

import React from "react";
import { Composition, registerRoot } from "remotion";

import { loadIcons } from "../../../clip-motion/src/remotion/assets.ts";
import { fontsFor } from "../../../clip-motion/src/remotion/fonts.ts";
import { Edit } from "./Edit.tsx";
import { loadFonts } from "./fonts.ts";
import type { SceneProps } from "./types.ts";

loadIcons();
// No `stills`: Remotion lays the real props over these, and any `stills` here would hide the video in an export.
const EMPTY: SceneProps = { width: 1920, height: 1080, frames: 30, fit: "fill", footage: "", effects: [], words: [], media: [] };

function Rendered(props: SceneProps) {
  loadFonts(fontsFor(props.effects.map((effect) => effect.code).join("\n")));
  return <Edit {...props} />;
}

registerRoot(() => (
  <Composition
    id="edit" component={Rendered} fps={30} width={EMPTY.width} height={EMPTY.height} durationInFrames={EMPTY.frames} defaultProps={EMPTY}
    calculateMetadata={({ props }) => ({ width: props.width, height: props.height, durationInFrames: props.frames, fps: 30 })}
  />
));
