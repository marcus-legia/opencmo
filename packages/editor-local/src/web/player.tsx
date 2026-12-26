/** The frame that plays the video (`/player`). It is told what to do by the page around it, and reports where it is. */

import { Player, type PlayerRef } from "@remotion/player";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";

import { loadIcons } from "../../../clip-motion/src/remotion/assets.ts";
import { fontsFor } from "../../../clip-motion/src/remotion/fonts.ts";
import { Edit } from "../scene/Edit.tsx";
import { loadFonts } from "../scene/fonts.ts";
import type { SceneProps } from "../scene/types.ts";
import type { FromPlayer, ToPlayer } from "./messages.ts";

// Where the Remotion bundle keeps them too, so the scene names its files the same way in both.
(window as unknown as { remotion_staticBase: string }).remotion_staticBase = "/public";

const tell = (message: FromPlayer) => window.parent.postMessage(message, location.origin);

function Frame() {
  const player = useRef<PlayerRef>(null);
  const [scene, setScene] = useState<SceneProps | null>(null);

  useEffect(() => {
    const hear = ({ data, origin, source }: MessageEvent<ToPlayer>) => {
      if (origin !== location.origin || source !== window.parent) return;
      const video = player.current;
      if (data.type === "scene") {
        loadFonts(fontsFor(data.scene.effects.map((effect) => effect.code).join("\n")));
        setScene(data.scene);
      } else if (data.type === "seek") video?.seekTo(data.frame);
      else if (data.type === "pause") video?.pause();
      else if (data.type === "mute") (data.muted ? video?.mute() : video?.unmute(), tell({ type: "muted", muted: data.muted }));
      else if (data.type === "play") {
        // A page nobody has clicked yet may only play without sound.
        if (!navigator.userActivation?.hasBeenActive && !window.parent.navigator.userActivation?.hasBeenActive) (video?.mute(), tell({ type: "muted", muted: true }));
        video?.play();
      }
    };
    window.addEventListener("message", hear);
    void loadIcons().then(() => tell({ type: "ready" }));
    return () => window.removeEventListener("message", hear);
  }, []);

  const shown = scene !== null;
  useEffect(() => {
    const video = player.current;
    if (!video) return;
    const frame = ({ detail }: { detail: { frame: number } }) => tell({ type: "frame", frame: detail.frame });
    const on = () => tell({ type: "playing", playing: true });
    const off = () => tell({ type: "playing", playing: false });
    video.addEventListener("frameupdate", frame);
    video.addEventListener("play", on);
    video.addEventListener("pause", off);
    video.addEventListener("ended", off);
    return () => {
      video.removeEventListener("frameupdate", frame);
      video.removeEventListener("play", on);
      video.removeEventListener("pause", off);
      video.removeEventListener("ended", off);
    };
  }, [shown]);

  if (!scene) return null;
  return (
    <Player
      ref={player} component={Edit} inputProps={scene} durationInFrames={scene.frames} compositionWidth={scene.width} compositionHeight={scene.height} fps={30}
      style={{ width: "100%", height: "100%" }} spaceKeyToPlayOrPause={false} acknowledgeRemotionLicense moveToBeginningWhenEnded={false}
    />
  );
}

createRoot(document.getElementById("root")!).render(<Frame />);
