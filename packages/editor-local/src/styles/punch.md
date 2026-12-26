---
name: Punch
accent: "#FFE14A"
look: Loud and fast. Heavy capitals, one bright colour, words that hit on the beat, small sudden zooms.
for: Shorts, Reels and TikTok, hooks, strong opinions, anything that has two seconds to stop a thumb
---

### title
Lines of heavy capitals slam in one after the other, slightly tilted. Split the hook into 2 to 4 short lines.
```json
{ "lines": ["Stop buying", "more *ads*", "fix this first"] }
```
```tsx
return function Scene() {
  const frame = R.useCurrentFrame();
  const longest = text.lines.reduce((a, b) => (b.length > a.length ? b : a));
  const size = fit(longest, kit.width * (kit.portrait ? 0.84 : 0.7), kit.portrait ? 170 : 190, 1, 0.68);
  return (
    <R.AbsoluteFill style={{ alignItems: "center", justifyContent: "flex-end", gap: 14, paddingBottom: kit.portrait ? 520 : 90, background: "linear-gradient(transparent 20%, rgba(0,0,0,.7))", opacity: leave(frame, 6) }}>
      {text.lines.map((line, i) => {
        const hit = fade(frame, i * 6, i * 6 + 5);
        return (
          <div key={i} style={{ padding: "0 30px 8px", background: i === text.lines.length - 1 ? accent : "transparent", color: i === text.lines.length - 1 ? "#111" : "#fff", fontFamily: kit.font["Archivo Black"], fontSize: size, lineHeight: 1.12, textTransform: "uppercase", letterSpacing: "-0.03em", whiteSpace: "nowrap", textShadow: i === text.lines.length - 1 ? "none" : "0 8px 0 rgba(0,0,0,.55)", opacity: hit, transform: `rotate(-2deg) scale(${1 + 0.7 * (1 - hit)})` }}>
            {rich(line, { color: accent })}
          </div>
        );
      })}
    </R.AbsoluteFill>
  );
};
```

### captions
Up to three heavy words in the middle; the one being said sits on a coloured block and jumps.
```json
{}
```
```tsx
const all = lines(17);

return function Scene() {
  const frame = R.useCurrentFrame();
  const line = lineNow(all, frame);
  if (!line) return null;
  const size = fit(line.map((word) => word.text).join(" "), kit.width * 0.86, kit.portrait ? 112 : 100, 1, 0.74);
  return (
    <R.AbsoluteFill style={{ alignItems: "center", justifyContent: "flex-end", paddingBottom: kit.portrait ? 560 : 110 }}>
      <div style={{ display: "flex", gap: size * 0.1, fontFamily: kit.font["Archivo Black"], fontSize: size, lineHeight: 1.15, textTransform: "uppercase", letterSpacing: "-0.02em" }}>
        {line.map((word, i) => {
          const said = frame >= word.from && frame < (line[i + 1]?.from ?? word.to + 15);
          return (
            <span key={i} style={{ padding: "0 0.14em", borderRadius: 14, background: said ? accent : "transparent", color: said ? "#111" : "#fff", WebkitTextStroke: said ? "0" : "14px #111", paintOrder: "stroke fill", transform: `scale(${said ? 1.12 - 0.12 * fade(frame, word.from, word.from + 5) : 1})` }}>
              {word.text}
            </span>
          );
        })}
      </div>
    </R.AbsoluteFill>
  );
};
```

### zoom
No text: the video jumps closer at each moment given, and back at the next, so one long shot feels edited.
```json
{ "at": [0, 1.2, 2.4], "closer?": 1.18 }
```
```tsx
const closer = text.closer || 1.18;

return {
  footage: (frame) => {
    const cut = text.at.filter((second) => second * 30 <= frame).length;
    const since = frame - (text.at[cut - 1] ?? 0) * 30;
    return { transform: `scale(${(cut % 2 ? closer : 1.02) + since * 0.0005})`, transformOrigin: "50% 38%" };
  },
};
```

### points
Numbered bars stack up over the lower half of the video, one per point.
```json
{ "points": ["Kill the slider", "One button only", "Call back in 5 min"], "at?": [0.3, 1.3, 2.3] }
```
```tsx
return function Scene() {
  const frame = R.useCurrentFrame();
  return (
    <R.AbsoluteFill style={{ justifyContent: "flex-end", alignItems: "flex-start", gap: 20, padding: kit.portrait ? "0 60px 560px" : "0 90px 100px", opacity: leave(frame, 6), background: "linear-gradient(transparent 35%, rgba(0,0,0,.6))" }}>
      {text.points.map((point, i) => {
        const p = land(frame, pointAt(i), 15);
        return (
          <div key={i} style={{ display: "flex", alignItems: "stretch", fontFamily: kit.font["Archivo Black"], fontSize: fit(point, kit.width * 0.7, 82, 1, 0.7), textTransform: "uppercase", letterSpacing: "-0.02em", opacity: Math.min(1, p * 2), transform: `translateX(${(p - 1) * 500}px)` }}>
            <div style={{ width: 120, padding: "16px 0", background: accent, color: "#111", textAlign: "center" }}>{i + 1}</div>
            <div style={{ padding: "16px 34px", background: "#111", color: "#fff" }}>{point}</div>
          </div>
        );
      })}
    </R.AbsoluteFill>
  );
};
```

### name
A name in heavy capitals on two tilted blocks.
```json
{ "name": "Dana Wells", "role?": "Runs a web studio" }
```
```tsx
return function Scene() {
  const frame = R.useCurrentFrame();
  const p = land(frame, 0, 15) * leave(frame, 5);
  return (
    <div style={{ position: "absolute", left: 80, bottom: kit.portrait ? 720 : 230, fontFamily: kit.font["Archivo Black"], textTransform: "uppercase", transform: `rotate(-2deg) translateX(${(p - 1) * 900}px)` }}>
      <div style={{ display: "inline-block", padding: "10px 30px", background: accent, color: "#111", fontSize: 78, letterSpacing: "-0.03em" }}>{text.name}</div>
      <br />
      {text.role ? <div style={{ display: "inline-block", marginLeft: 30, padding: "10px 26px", background: "#111", color: "#fff", fontSize: 38 }}>{text.role}</div> : null}
    </div>
  );
};
```

### end
The bright colour fills the screen and one line tells people what to do.
```json
{ "title": "Follow for part two", "note?": "@northside" }
```
```tsx
return function Scene() {
  const frame = R.useCurrentFrame();
  const beat = 1 + 0.03 * Math.abs(Math.sin((frame / 30) * Math.PI * 1.6));
  return (
    <R.AbsoluteFill style={{ alignItems: "center", justifyContent: "center", gap: 40, padding: 80, background: accent, clipPath: `inset(0 0 ${(1 - fade(frame, 0, 7)) * 100}% 0)`, color: "#111", fontFamily: kit.font["Archivo Black"], textTransform: "uppercase", textAlign: "center" }}>
      <div style={{ fontSize: fit(text.title, kit.width * 0.84, 230, kit.portrait ? 3 : 2, 0.7), lineHeight: 0.98, letterSpacing: "-0.04em", transform: `scale(${(0.6 + 0.4 * land(frame, 4, 13)) * beat})` }}>{text.title}</div>
      {text.note ? <div style={{ padding: "12px 34px", background: "#111", color: accent, fontSize: 56, transform: "rotate(-2deg)", opacity: fade(frame, 14, 18) }}>{text.note}</div> : null}
    </R.AbsoluteFill>
  );
};
```
