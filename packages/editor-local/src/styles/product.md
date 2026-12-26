---
name: Product
accent: "#7A5CFF"
look: A launch film. The screen recording floats in a window on a soft moving colour field, with neat callouts.
for: Screen recordings, SaaS demos, feature launches, how-to videos
---

### title
The recording tips back into a floating window while the feature's name rises above it.
```json
{ "label?": "New", "title": "Reports that write themselves" }
```
```tsx
const tall = kit.portrait;

return {
  footage: (frame) => {
    const p = land(frame) - land(frame, kit.frames - 18);
    const scale = 1 - (tall ? 0.14 : 0.42) * p;
    return { transform: `perspective(2600px) translateY(${(tall ? 8 : 19) * p}%) rotateX(${9 * p}deg) scale(${scale})`, borderRadius: 34 * p, boxShadow: `0 60px 140px rgba(30,16,90,${0.45 * p})` };
  },
  Behind: () => <kit.fx.GradientField colors={["#EDE9FF", accent, "#FFB7A8", "#F6F4FF"]} speed={1.4} />,
  Scene: () => {
    const frame = R.useCurrentFrame();
    const p = land(frame, 6);
    return (
      <R.AbsoluteFill style={{ alignItems: "center", paddingTop: tall ? 190 : 74, gap: 20, opacity: away(frame), fontFamily: kit.font["Manrope"], color: "#17112E", textAlign: "center" }}>
        {text.label ? <div style={{ padding: "8px 26px", borderRadius: 99, background: "#17112E", color: "#fff", fontSize: 32, fontWeight: 700, opacity: land(frame, 2) }}>{text.label}</div> : null}
        <div style={{ maxWidth: kit.width * 0.86, fontSize: fit(text.title, kit.width * 0.84, 112, tall ? 2 : 1), fontWeight: 800, letterSpacing: "-0.045em", lineHeight: 1.08, opacity: p, filter: `blur(${(1 - p) * 14}px)`, transform: `translateY(${(1 - p) * 40}px)` }}>{text.title}</div>
      </R.AbsoluteFill>
    );
  },
};
```

### frame
For the whole video: the recording sits in an app window on the colour field. Put it first, over the full length.
```json
{ "address?": "app.northside.studio" }
```
```tsx
const tall = kit.portrait;
const w = kit.width * (tall ? 0.92 : 0.84);
const h = tall ? kit.height * 0.62 : kit.height * 0.8;
const x = (kit.width - w) / 2;
const y = (kit.height - h) / 2 + 30;

return {
  footage: (frame) => ({ ...into(frame, [x, y, w, h]), borderRadius: `0 0 ${30 * land(frame)}px ${30 * land(frame)}px`, boxShadow: "0 50px 120px rgba(30,16,90,.4)" }),
  Behind: () => <kit.fx.GradientField colors={["#EDE9FF", accent, "#FFB7A8", "#F6F4FF"]} />,
  Scene: () => {
    const frame = R.useCurrentFrame();
    return (
      <div style={{ position: "absolute", left: x, top: y - 62, width: w, height: 64, display: "flex", alignItems: "center", gap: 14, padding: "0 28px", borderRadius: "30px 30px 0 0", background: "#fff", opacity: fade(frame, 14, 22) * away(frame) }}>
        {[0, 1, 2].map((dot) => <div key={dot} style={{ width: 18, height: 18, borderRadius: 9, background: "#DCD6EE" }} />)}
        {text.address ? <div style={{ margin: "0 auto", padding: "6px 50px", borderRadius: 12, background: "#F3F0FB", fontFamily: kit.font["Manrope"], fontSize: 26, fontWeight: 600, color: "#6A6385" }}>{text.address}</div> : null}
      </div>
    );
  },
};
```

### callout
The video pushes in on one place and a label points at it. x and y are that place, 0 to 1 across and down the video.
```json
{ "label": "One click, done", "x": 0.68, "y": 0.42 }
```
```tsx
const px = text.x * kit.width;
const py = text.y * kit.height;
const right = text.x < 0.5;
const zoom = (frame) => 1 + 0.35 * (land(frame) - land(frame, kit.frames - 18));

return {
  footage: (frame) => ({ transform: `scale(${zoom(frame)})`, transformOrigin: `${text.x * 100}% ${text.y * 100}%` }),
  Scene: () => {
    const frame = R.useCurrentFrame();
    const p = land(frame, 10, 16) * leave(frame);
    const pulse = (frame % 36) / 36;
    return (
      <div style={{ position: "absolute", left: px, top: py }}>
        <div style={{ position: "absolute", left: -60, top: -60, width: 120, height: 120, borderRadius: 60, border: `6px solid ${accent}`, opacity: (1 - pulse) * p, transform: `scale(${0.4 + pulse})` }} />
        <div style={{ position: "absolute", left: -16, top: -16, width: 32, height: 32, borderRadius: 16, background: accent, border: "6px solid #fff", boxSizing: "border-box", transform: `scale(${p})` }} />
        <div style={{ position: "absolute", top: -118, ...(right ? { left: 34 } : { right: 34 }), padding: "20px 36px", borderRadius: 22, background: "#fff", boxShadow: "0 24px 70px rgba(23,17,46,.35)", fontFamily: kit.font["Manrope"], fontSize: 46, fontWeight: 800, letterSpacing: "-0.02em", whiteSpace: "nowrap", color: "#17112E", opacity: Math.min(1, p), transform: `scale(${p})`, transformOrigin: right ? "0 100%" : "100% 100%" }}>{text.label}</div>
      </div>
    );
  },
};
```

### captions
White rounded cards near the bottom, one phrase at a time.
```json
{}
```
```tsx
const all = lines(32);

return function Scene() {
  const frame = R.useCurrentFrame();
  const line = lineNow(all, frame);
  if (!line) return null;
  const p = land(frame, line[0].from - 1);
  return (
    <R.AbsoluteFill style={{ alignItems: "center", justifyContent: "flex-end", paddingBottom: kit.portrait ? 380 : 70 }}>
      <div style={{ maxWidth: kit.width * 0.84, padding: "18px 40px", borderRadius: 24, background: "#fff", boxShadow: "0 20px 60px rgba(23,17,46,.3)", fontFamily: kit.font["Manrope"], fontSize: 50, fontWeight: 700, lineHeight: 1.25, letterSpacing: "-0.02em", textAlign: "center", color: "#17112E", opacity: p, transform: `translateY(${(1 - p) * 24}px)` }}>
        {line.map((word, i) => <span key={i} style={{ color: frame >= word.from && frame < word.to + 2 ? accent : "inherit" }}>{word.text} </span>)}
      </div>
    </R.AbsoluteFill>
  );
};
```

### points
Feature cards rise beside the recording.
```json
{ "title": "Everything in one place", "points": ["Live numbers", "Weekly email", "Shared with clients"], "at?": [1, 2, 3] }
```
```tsx
const tall = kit.portrait;
const box = tall ? [60, 170, kit.width - 120, 640] : [80, 170, kit.width * 0.52, kit.height - 340];

return {
  footage: (frame) => ({ ...into(frame, box, 32), boxShadow: "0 40px 110px rgba(30,16,90,.4)" }),
  Behind: () => <kit.fx.GradientField colors={["#EDE9FF", accent, "#FFB7A8", "#F6F4FF"]} />,
  Scene: () => {
    const frame = R.useCurrentFrame();
    return (
      <div style={{ position: "absolute", left: tall ? 60 : kit.width * 0.52 + 140, right: 60, top: tall ? 880 : 0, bottom: tall ? "auto" : 0, display: "flex", flexDirection: "column", justifyContent: "center", gap: 26, opacity: away(frame), fontFamily: kit.font["Manrope"], color: "#17112E" }}>
        <div style={{ marginBottom: 14, fontSize: fit(text.title, kit.width * (tall ? 0.84 : 0.34), 80), fontWeight: 800, letterSpacing: "-0.04em", lineHeight: 1.1, opacity: land(frame, 13) }}>{text.title}</div>
        {text.points.map((point, i) => {
          const p = land(frame, pointAt(i), 18);
          return <div key={i} style={{ padding: "30px 38px", borderRadius: 26, background: "rgba(255,255,255,.88)", boxShadow: "0 18px 50px rgba(30,16,90,.18)", fontSize: 44, fontWeight: 700, letterSpacing: "-0.02em", opacity: Math.min(1, p), transform: `translateY(${(1 - p) * 70}px)` }}><span style={{ display: "inline-block", width: 18, height: 18, marginRight: 24, borderRadius: 9, background: accent, verticalAlign: "middle" }} />{point}</div>;
        })}
      </div>
    );
  },
};
```

### end
The product's name and one button on the colour field.
```json
{ "name": "Northside", "title": "Try it on your next report", "button": "Start free" }
```
```tsx
return function Scene() {
  const frame = R.useCurrentFrame();
  const show = (at) => ({ opacity: land(frame, at), transform: `translateY(${(1 - land(frame, at)) * 44}px)`, filter: `blur(${(1 - land(frame, at)) * 10}px)` });
  return (
    <R.AbsoluteFill style={{ opacity: fade(frame, 0, 8) }}>
      <kit.fx.GradientField colors={["#EDE9FF", accent, "#FFB7A8", "#F6F4FF"]} speed={1.4} />
      <R.AbsoluteFill style={{ alignItems: "center", justifyContent: "center", gap: 44, padding: 80, textAlign: "center", fontFamily: kit.font["Manrope"], color: "#17112E" }}>
        <div style={{ fontSize: 52, fontWeight: 800, letterSpacing: "-0.03em", ...show(2) }}>{text.name}</div>
        <div style={{ fontSize: fit(text.title, kit.width * 0.84, 140), fontWeight: 800, letterSpacing: "-0.05em", lineHeight: 1.05, ...show(7) }}>{text.title}</div>
        <div style={{ padding: "28px 64px", borderRadius: 99, background: "#17112E", color: "#fff", fontSize: 50, fontWeight: 700, ...show(14) }}>{text.button}</div>
      </R.AbsoluteFill>
    </R.AbsoluteFill>
  );
};
```
