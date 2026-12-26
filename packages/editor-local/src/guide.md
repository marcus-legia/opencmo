# Writing an effect

An effect is one piece of Remotion code on top of the user's video, from `start` to `end` seconds of the edit. Write one effect per idea (a title, the captions, one zoom), so each can be changed or removed alone. Give it a short name the user understands: "Opening title", not "effect1".

The code is the body of a function that receives `React`, `R` and `kit`. JSX and TypeScript types work; imports do not. End with one of:

```tsx
return function Scene() { return <…/>; };          // drawn over the video
return { Scene, Behind, footage };                  // each part optional
```

- `Scene`: drawn over the video. Leave the background transparent, or the video disappears.
- `footage(frame, { frames, width, height })`: a CSS style for the video itself on that frame: zoom, move, shrink, round the corners. A plain function: no hooks in it.
- `Behind`: what shows around the video when `footage` makes it smaller.

## Time and size

30 frames a second. `R.useCurrentFrame()` starts at 0 when the effect starts. `kit.frames` is its length. `kit.width` × `kit.height` is the frame, always 1080 on the short side: take every position and size from them, so the effect still fits after a change of frame.

`kit.words` is what is said during the effect: `[{ text, from, to }]`, in frames of the effect (empty without a transcript). `kit.cue(0, "price")` is the frame where a word is said. Put changes on the words, not on guessed times.

## What you can use

- `R`: AbsoluteFill, Sequence, Series, Freeze, Loop, useCurrentFrame, useVideoConfig, interpolate, interpolateColors, spring, measureSpring, Easing, random.
- `kit.font["Plus Jakarta Sans"]` (or Inter, Anton, Fraunces, Space Grotesk, Archivo Black and 26 more: `kit.fonts`): a CSS font family.
- `kit.Image`, `kit.Clip`, `kit.Sound`: the user's files by the name add_media returned.
  `<kit.Image name="logo" x={80} y={80} w={160} h={160} fit="contain" />`, `<kit.Clip name="demo" from={3} x y w h radius={24} />`, `<kit.Sound name="music" volume={0.15} />`.
- `kit.Icon`, `kit.Arrow`, `kit.Counter`, `kit.Path`, `kit.Phone`, `kit.Browser` and more: read_guide "kit".
- Not allowed: fetch, timers, Date, Math.random, document, window. Randomness is `kit.random(seed)`.

## Make it look designed

- One thing moves at a time. Enter in 10 to 18 frames, hold, leave in 8 to 12. Nothing should appear or vanish in one frame.
- Big type: at least 4% of the frame's height, 7% or more for a title. At most two fonts and one accent colour in a whole video.
- Text on video needs contrast: a solid or dark see-through panel, or a shadow. Keep text off the speaker's face and out of the outer 6%.
- Look at the pictures that come back. If text covers a face, runs out of the frame or cannot be read, fix it before you tell the user it is done.

## Examples

Captions, one group of words at a time with the spoken word lit:

```tsx
const groups = [];
kit.words.forEach((word) => {
  const last = groups[groups.length - 1];
  if (last && last.length < 4 && word.from - last[last.length - 1].to < 15) last.push(word);
  else groups.push([word]);
});
return function Scene() {
  const frame = R.useCurrentFrame();
  const index = groups.findIndex((group, i) => frame >= group[0].from && frame < (groups[i + 1] ? Math.min(groups[i + 1][0].from, group[group.length - 1].to + 15) : group[group.length - 1].to + 15));
  if (index < 0) return null;
  const pop = R.spring({ frame: frame - groups[index][0].from, fps: 30, config: { damping: 18, stiffness: 220 } });
  return (
    <R.AbsoluteFill style={{ justifyContent: "flex-end", alignItems: "center", paddingBottom: kit.height * 0.12 }}>
      <div style={{ display: "flex", gap: "0.28em", transform: `scale(${0.9 + 0.1 * pop})`, fontFamily: kit.font["Archivo Black"], fontSize: kit.height * 0.062, color: "#fff", textShadow: "0 4px 24px rgba(0,0,0,.6)" }}>
        {groups[index].map((word, i) => (
          <span key={i} style={{ color: frame >= word.from && frame < word.to + 3 ? "#FFD43B" : "#fff" }}>{word.text}</span>
        ))}
      </div>
    </R.AbsoluteFill>
  );
};
```

The video slides into a rounded card and makes room for a point beside it:

```tsx
const go = (frame) => R.spring({ frame, fps: 30, config: { damping: 200 } }) - R.spring({ frame: frame - (kit.frames - 16), fps: 30, config: { damping: 200 } });
return {
  footage: (frame) => {
    const p = go(frame);
    return { transform: `translateX(${-20 * p}%) scale(${1 - 0.46 * p})`, borderRadius: 48 * p, boxShadow: `0 40px 120px rgba(0,0,0,${0.5 * p})` };
  },
  Behind: () => <R.AbsoluteFill style={{ background: "linear-gradient(135deg,#1B2A8C,#0B1030)" }} />,
  Scene: () => {
    const p = go(R.useCurrentFrame());
    return (
      <div style={{ position: "absolute", left: "58%", right: "6%", top: 0, bottom: 0, display: "flex", alignItems: "center", opacity: p, transform: `translateX(${(1 - p) * 60}px)` }}>
        <div style={{ fontFamily: kit.font["Plus Jakarta Sans"], fontWeight: 800, fontSize: kit.height * 0.08, lineHeight: 1.1, color: "#fff" }}>Ship it on Friday</div>
      </div>
    );
  },
};
```

A slow push-in while something important is said: `return { footage: (frame) => ({ transform: `scale(${R.interpolate(frame, [0, kit.frames], [1, 1.12])})` }) };`
