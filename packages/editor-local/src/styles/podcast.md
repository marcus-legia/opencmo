---
name: Podcast
accent: "#FF7A59"
look: A studio card. The speaker sits in a rounded frame on a dark warm field, with the topic, sound bars and big words.
for: Podcast clips, interviews, webinars, long talks cut into short pieces
---

### frame
For the whole clip: the video in a card, the topic above it, bars that move with the voice and a line that shows how far in we are. Put it first, over the full length.
```json
{ "topic": "Why small studios should raise prices", "show?": "The Northside Show" }
```
```tsx
const tall = kit.portrait;
const box = tall ? [60, 420, kit.width - 120, kit.height * 0.46] : [90, 90, kit.width * 0.56, kit.height - 250];
const bars = Array.from({ length: 44 }, (_, i) => 0.35 + 0.65 * Math.abs(Math.sin(i * 12.9)));
const talking = (frame) => (kit.words.length ? Math.max(0.12, ...kit.words.filter((word) => frame > word.from - 4 && frame < word.to + 4).map(() => 1)) : 1);

return {
  footage: (frame) => ({ ...into(frame, box, 40), boxShadow: "0 40px 100px rgba(0,0,0,.5)" }),
  Behind: () => <R.AbsoluteFill style={{ background: "radial-gradient(circle at 20% 10%, #4A2A2B, #1B1217 60%)" }} />,
  Scene: () => {
    const frame = R.useCurrentFrame();
    const loud = talking(frame);
    return (
      <R.AbsoluteFill style={{ opacity: land(frame, 13) * away(frame), fontFamily: kit.font["Sora"], color: "#FFF3EC" }}>
        <div style={{ position: "absolute", left: tall ? 60 : kit.width * 0.56 + 160, right: 60, top: tall ? 130 : 110 }}>
          {text.show ? <div style={{ marginBottom: 18, fontSize: 32, fontWeight: 600, color: accent }}>{text.show}</div> : null}
          <div style={{ fontSize: fit(text.topic, kit.width * (tall ? 0.86 : 0.32), tall ? 78 : 72, tall ? 2 : 4, 0.6), fontWeight: 700, lineHeight: 1.15, letterSpacing: "-0.03em" }}>{text.topic}</div>
        </div>
        <div style={{ position: "absolute", left: tall ? 60 : 90, right: tall ? 60 : 90, bottom: tall ? 230 : 70, display: "flex", alignItems: "center", gap: 8, height: 80 }}>
          {bars.map((bar, i) => <div key={i} style={{ flex: 1, height: `${10 + 80 * bar * loud * Math.abs(Math.sin(frame * 0.19 + i * 1.7))}%`, borderRadius: 9, background: i / bars.length < frame / kit.frames ? accent : "rgba(255,243,236,.25)" }} />)}
        </div>
      </R.AbsoluteFill>
    );
  },
};
```

### title
The question of the episode, set big over the darkened speaker.
```json
{ "label?": "Episode 12", "title": "Are you *too cheap*?" }
```
```tsx
return function Scene() {
  const frame = R.useCurrentFrame();
  const p = land(frame, 3);
  return (
    <R.AbsoluteFill style={{ justifyContent: "center", alignItems: "center", gap: 30, padding: 80, textAlign: "center", background: `rgba(27,18,23,${0.66 * land(frame)})`, opacity: leave(frame), fontFamily: kit.font["Sora"], color: "#FFF3EC" }}>
      {text.label ? <div style={{ fontSize: 38, fontWeight: 600, color: accent, opacity: p }}>{text.label}</div> : null}
      <div style={{ fontSize: fit(text.title, kit.width * 0.84, 170, kit.portrait ? 3 : 2, 0.62), fontWeight: 800, lineHeight: 1.08, letterSpacing: "-0.045em", opacity: p, transform: `scale(${0.9 + 0.1 * p})` }}>{rich(text.title, { color: accent })}</div>
    </R.AbsoluteFill>
  );
};
```

### captions
Big rounded words, the ones already said in full colour.
```json
{}
```
```tsx
const all = lines(24);

return function Scene() {
  const frame = R.useCurrentFrame();
  const line = lineNow(all, frame);
  if (!line) return null;
  return (
    <R.AbsoluteFill style={{ alignItems: "center", justifyContent: "flex-end", paddingBottom: kit.portrait ? 390 : 200 }}>
      <div style={{ maxWidth: kit.width * 0.86, fontFamily: kit.font["Sora"], fontSize: 72, fontWeight: 800, lineHeight: 1.15, letterSpacing: "-0.035em", textAlign: "center", textShadow: "0 6px 30px rgba(0,0,0,.75), 0 0 4px rgba(0,0,0,.8)" }}>
        {line.map((word, i) => <span key={i} style={{ color: frame < word.from ? "rgba(255,243,236,.78)" : frame < word.to + 2 ? accent : "#FFF3EC" }}>{word.text} </span>)}
      </div>
    </R.AbsoluteFill>
  );
};
```

### quote
One line worth sharing, on its own card.
```json
{ "quote": "If nobody says no, you are too cheap.", "by": "Dana Wells" }
```
```tsx
return function Scene() {
  const frame = R.useCurrentFrame();
  const p = land(frame);
  const w = kit.width * (kit.portrait ? 0.88 : 0.66);
  return (
    <R.AbsoluteFill style={{ alignItems: "center", justifyContent: "center", background: `rgba(27,18,23,${0.55 * p})`, opacity: leave(frame) }}>
      <div style={{ width: w, boxSizing: "border-box", padding: 76, borderRadius: 48, background: "#FFF3EC", boxShadow: "0 50px 120px rgba(0,0,0,.5)", fontFamily: kit.font["Sora"], color: "#2A191B", opacity: p, transform: `translateY(${(1 - p) * 120}px)` }}>
        <div style={{ fontSize: fit(text.quote, w - 152, 96, 4, 0.6), fontWeight: 700, lineHeight: 1.18, letterSpacing: "-0.035em" }}>{text.quote}</div>
        <div style={{ display: "flex", alignItems: "center", gap: 22, marginTop: 44, fontSize: 38, fontWeight: 600 }}><span style={{ width: 60, height: 8, borderRadius: 4, background: accent }} />{text.by}</div>
      </div>
    </R.AbsoluteFill>
  );
};
```

### points
What the episode covers, as chapters over the darkened speaker.
```json
{ "title": "In this episode", "points": ["Raising prices", "Losing clients", "Saying no"], "at?": [0.6, 1.4, 2.2] }
```
```tsx
return function Scene() {
  const frame = R.useCurrentFrame();
  return (
    <R.AbsoluteFill style={{ justifyContent: "center", gap: 24, padding: kit.portrait ? 80 : "0 180px", background: `rgba(27,18,23,${0.78 * land(frame)})`, opacity: leave(frame), fontFamily: kit.font["Sora"], color: "#FFF3EC" }}>
      <div style={{ marginBottom: 18, fontSize: 46, fontWeight: 600, color: accent, opacity: land(frame, 4) }}>{text.title}</div>
      {text.points.map((point, i) => {
        const p = land(frame, pointAt(i));
        return <div key={i} style={{ fontSize: fit(point, kit.width * 0.78, 110, 1, 0.62), fontWeight: 800, letterSpacing: "-0.045em", lineHeight: 1.15, opacity: p, transform: `translateX(${(1 - p) * -80}px)` }}>{point}</div>;
      })}
    </R.AbsoluteFill>
  );
};
```

### name
A soft pill with the guest's name and what they do.
```json
{ "name": "Dana Wells", "role?": "Northside Studio" }
```
```tsx
return function Scene() {
  const frame = R.useCurrentFrame();
  const p = land(frame, 0, 17);
  return (
    <div style={{ position: "absolute", left: kit.portrait ? 90 : 130, bottom: kit.portrait ? 700 : 220, display: "flex", alignItems: "center", gap: 26, padding: "22px 44px 22px 30px", borderRadius: 99, background: "rgba(27,18,23,.86)", fontFamily: kit.font["Sora"], fontSize: 44, color: "#FFF3EC", opacity: Math.min(1, p) * leave(frame), transform: `scale(${p})`, transformOrigin: "0 100%" }}>
      <span style={{ width: 26, height: 26, borderRadius: 13, background: accent }} />
      <span style={{ fontWeight: 700 }}>{text.name}</span>
      {text.role ? <span style={{ opacity: 0.65 }}>{text.role}</span> : null}
    </div>
  );
};
```

### end
Where to hear the rest.
```json
{ "title": "Hear the full talk", "note": "The Northside Show, episode 12" }
```
```tsx
return function Scene() {
  const frame = R.useCurrentFrame();
  return (
    <R.AbsoluteFill style={{ alignItems: "center", justifyContent: "center", gap: 46, padding: 80, textAlign: "center", background: "radial-gradient(circle at 20% 10%, #4A2A2B, #1B1217 60%)", opacity: fade(frame, 0, 8), fontFamily: kit.font["Sora"], color: "#FFF3EC" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 14, height: 150 }}>
        {[0.5, 0.9, 0.65, 1, 0.75, 0.95, 0.45].map((bar, i) => <div key={i} style={{ width: 20, height: `${land(frame, i * 2) * 100 * bar * (0.6 + 0.4 * Math.sin(frame * 0.2 + i * 1.3))}%`, borderRadius: 10, background: accent }} />)}
      </div>
      <div style={{ fontSize: fit(text.title, kit.width * 0.84, 150, 2, 0.62), fontWeight: 800, letterSpacing: "-0.045em", lineHeight: 1.1, opacity: land(frame, 6) }}>{text.title}</div>
      <div style={{ fontSize: 44, fontWeight: 500, opacity: 0.75 * land(frame, 14) }}>{text.note}</div>
    </R.AbsoluteFill>
  );
};
```
