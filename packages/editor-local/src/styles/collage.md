---
name: Paper cut
accent: "#FF6B3D"
look: Handmade. Cut paper, tape and marker lettering that move in small steps, like stop motion.
for: Local shops, food, crafts, education, behind the scenes, friendly brands
---

### title
Each word is its own scrap of paper, dropped on the video one by one.
```json
{ "title": "How we bake *400* loaves before six" }
```
```tsx
const words = text.title.split(" ");
const papers = ["#FFF8E9", "#FFD766", "#BFE3D0", "#FFF8E9", "#F9C6CF"];

return function Scene() {
  const frame = Math.floor(R.useCurrentFrame() / 3) * 3;
  const size = fit(text.title.replaceAll("*", ""), kit.width * 0.7, 150, kit.portrait ? 4 : 2, 0.6);
  return (
    <R.AbsoluteFill style={{ alignItems: "center", justifyContent: "flex-end", paddingBottom: kit.portrait ? 480 : 80, opacity: leave(frame, 6) }}>
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: `${size * 0.12}px ${size * 0.14}px`, maxWidth: kit.width * (kit.portrait ? 0.86 : 0.62), fontFamily: kit.font["Caveat Brush"], fontSize: size, lineHeight: 1 }}>
        {words.map((word, i) => {
          const hot = word.includes("*");
          const p = land(frame, i * 4, 16);
          const tilt = ((i * 37) % 9) - 4 + (Math.floor(frame / 9) % 2 ? 0.8 : -0.8);
          return (
            <span key={i} style={{ padding: "0.12em 0.28em 0.18em", background: hot ? accent : papers[i % papers.length], color: hot ? "#fff" : "#2B241E", clipPath: "polygon(1% 6%, 34% 0, 68% 4%, 99% 1%, 100% 92%, 71% 100%, 30% 95%, 0 99%)", opacity: p > 0.05 ? 1 : 0, transform: `translateY(${(p - 1) * 240}px) rotate(${tilt + (1 - p) * 20}deg)`, filter: "drop-shadow(0 10px 8px rgba(40,25,10,.35))" }}>
              {word.replaceAll("*", "")}
            </span>
          );
        })}
      </div>
    </R.AbsoluteFill>
  );
};
```

### captions
Marker lettering on a torn strip that wobbles slightly.
```json
{}
```
```tsx
const all = lines(26);

return function Scene() {
  const frame = R.useCurrentFrame();
  const line = lineNow(all, frame);
  if (!line) return null;
  const wobble = Math.floor(frame / 8) % 2 ? -1.4 : -0.6;
  return (
    <R.AbsoluteFill style={{ alignItems: "center", justifyContent: "flex-end", paddingBottom: kit.portrait ? 480 : 80, filter: "drop-shadow(0 10px 8px rgba(40,25,10,.35))" }}>
      <div style={{ maxWidth: kit.width * 0.84, padding: "18px 48px 26px", background: "#FFF8E9", clipPath: "polygon(0 8%, 22% 2%, 51% 7%, 78% 0, 100% 6%, 99% 94%, 74% 100%, 45% 95%, 20% 100%, 1% 93%)", fontFamily: kit.font["Caveat Brush"], fontSize: 74, lineHeight: 1.1, textAlign: "center", color: "#2B241E", transform: `rotate(${wobble}deg)` }}>
        {line.map((word, i) => <span key={i} style={{ color: frame >= word.from && frame < word.to + 2 ? accent : "inherit" }}>{word.text} </span>)}
      </div>
    </R.AbsoluteFill>
  );
};
```

### points
The video becomes a taped photo on craft paper, with notes stuck beside it.
```json
{ "title": "You need", "points": ["Good flour", "Cold water", "A lot of patience"], "at?": [1, 2, 3] }
```
```tsx
const tall = kit.portrait;
const box = tall ? [110, 190, kit.width - 220, 700] : [110, 150, kit.width * 0.45, kit.height - 300];
const notes = ["#FFF8E9", "#FFD766", "#BFE3D0", "#F9C6CF"];

return {
  footage: (frame) => {
    const p = land(frame) - land(frame, kit.frames - 18);
    return { ...into(frame, box), boxSizing: "border-box", border: `${26 * p}px solid #fff`, boxShadow: "0 24px 50px rgba(60,40,20,.4)", transform: `rotate(${-2.5 * p}deg)` };
  },
  Behind: () => <R.AbsoluteFill style={{ background: "radial-gradient(circle at 30% 20%, #D9B98C, #C39E6C)" }}><kit.fx.Grain opacity={0.14} /></R.AbsoluteFill>,
  Scene: () => {
    const frame = Math.floor(R.useCurrentFrame() / 3) * 3;
    const on = land(frame, 13) * away(frame);
    return (
      <R.AbsoluteFill style={{ opacity: away(frame), fontFamily: kit.font["Caveat Brush"], color: "#2B241E" }}>
        <div style={{ position: "absolute", left: box[0] + box[2] / 2 - 110, top: box[1] - 34, width: 220, height: 64, background: "rgba(255,235,170,.85)", transform: "rotate(-5deg)", opacity: on }} />
        <div style={{ position: "absolute", left: tall ? 110 : kit.width * 0.45 + 200, right: 90, top: tall ? 980 : 0, bottom: tall ? "auto" : 0, display: "flex", flexDirection: "column", justifyContent: "center", alignItems: "flex-start", gap: 26 }}>
          <div style={{ fontSize: fit(text.title, kit.width * (tall ? 0.8 : 0.36), 130, 2, 0.5), lineHeight: 1, color: "#fff", textShadow: "0 5px 0 rgba(80,50,20,.5)", opacity: on }}>{text.title}</div>
          {text.points.map((point, i) => {
            const p = land(frame, pointAt(i), 15);
            return <div key={i} style={{ padding: "22px 44px 28px", background: notes[i % notes.length], fontSize: 66, lineHeight: 1.05, boxShadow: "0 12px 18px rgba(60,40,20,.3)", opacity: p > 0.05 ? 1 : 0, transform: `translateX(${(1 - p) * 420}px) rotate(${[1.6, -1.2, 0.8, -1.8][i % 4]}deg)` }}>{point}</div>;
          })}
        </div>
      </R.AbsoluteFill>
    );
  },
};
```

### name
A name tag with a strip of tape.
```json
{ "name": "Dana", "role?": "bakes everything" }
```
```tsx
return function Scene() {
  const frame = Math.floor(R.useCurrentFrame() / 3) * 3;
  const p = land(frame, 0, 15) * leave(frame, 6);
  return (
    <div style={{ position: "absolute", left: 100, bottom: kit.portrait ? 680 : 220, padding: "34px 60px 38px", background: "#FFF8E9", boxShadow: "0 16px 26px rgba(40,25,10,.4)", fontFamily: kit.font["Caveat Brush"], color: "#2B241E", transform: `translateY(${(1 - p) * 700}px) rotate(${-3 + (1 - p) * 14}deg)` }}>
      <div style={{ position: "absolute", left: "36%", top: -26, width: 150, height: 50, background: "rgba(255,215,102,.9)", transform: "rotate(4deg)" }} />
      <div style={{ fontSize: 104, lineHeight: 1 }}>{text.name}</div>
      {text.role ? <div style={{ fontSize: 50, color: accent }}>{text.role}</div> : null}
    </div>
  );
};
```

### end
Craft paper covers the screen with a big stamp of the last line.
```json
{ "title": "Come and taste it", "note?": "12 Mill Lane, open from 7" }
```
```tsx
return function Scene() {
  const frame = Math.floor(R.useCurrentFrame() / 3) * 3;
  const p = land(frame, 6, 14);
  return (
    <R.AbsoluteFill style={{ alignItems: "center", justifyContent: "center", gap: 50, padding: 80, background: "radial-gradient(circle at 30% 20%, #D9B98C, #C39E6C)", transform: `translateY(${(1 - land(frame)) * 100}%)`, fontFamily: kit.font["Caveat Brush"], textAlign: "center" }}>
      <kit.fx.Grain opacity={0.14} />
      <div style={{ padding: "50px 80px 64px", background: accent, color: "#fff", fontSize: fit(text.title, kit.width * 0.72, 210, kit.portrait ? 3 : 2, 0.5), lineHeight: 0.95, clipPath: "polygon(0 5%, 26% 0, 55% 4%, 100% 1%, 98% 96%, 66% 100%, 30% 96%, 2% 100%)", transform: `rotate(-3deg) scale(${1.6 - 0.6 * p})`, opacity: p }}>{text.title}</div>
      {text.note ? <div style={{ fontSize: 64, color: "#2B241E", opacity: fade(frame, 18, 24) }}>{text.note}</div> : null}
    </R.AbsoluteFill>
  );
};
```
