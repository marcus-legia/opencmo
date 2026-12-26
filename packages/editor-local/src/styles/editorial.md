---
name: Editorial
accent: "#E4482B"
look: A magazine that moves. Warm paper, large serif type rising out of thin rules, one red accent.
for: Founder stories, lessons, opinions, interviews, premium and design brands
---

### title
The video shrinks into a picture on a paper page and a serif headline rises line by line.
```json
{ "issue?": "Notes on work, 04", "title": "The client who said *no* taught me most" }
```
```tsx
const tall = kit.portrait;
const box = tall ? [70, 760, kit.width - 140, 820] : [kit.width * 0.56, 110, kit.width * 0.44 - 90, kit.height - 220];
const words = text.title.split(" ");
let red = false;
const styled = words.map((word) => {
  const on = red || word.startsWith("*");
  red = on && !word.endsWith("*");
  return { word: word.replaceAll("*", ""), on };
});

return {
  footage: (frame) => into(frame, box),
  Behind: () => <R.AbsoluteFill style={{ background: "#F3EEE4" }} />,
  Scene: () => {
    const frame = R.useCurrentFrame();
    const space = tall ? kit.width - 140 : kit.width * 0.56 - 170;
    return (
      <div style={{ position: "absolute", left: tall ? 70 : 100, top: 110, width: space, opacity: away(frame), color: "#1C1814" }}>
        <div style={{ height: 3, width: `${fade(frame, 2, 18) * 100}%`, background: accent }} />
        {text.issue ? <div style={{ margin: "22px 0 34px", fontFamily: kit.font["Inter"], fontSize: 30, fontWeight: 600, letterSpacing: "0.04em", opacity: fade(frame, 8, 16) }}>{text.issue}</div> : <div style={{ height: 50 }} />}
        <div style={{ display: "flex", flexWrap: "wrap", gap: "0 0.24em", fontFamily: kit.font["Fraunces"], fontSize: fit(text.title, space, 132, 4, 0.52), fontWeight: 500, lineHeight: 1.06, letterSpacing: "-0.035em" }}>
          {styled.map(({ word, on }, i) => (
            <span key={i} style={{ display: "inline-block", overflow: "hidden", paddingBottom: "0.14em", marginBottom: "-0.14em" }}>
              <span style={{ display: "inline-block", color: on ? accent : "inherit", fontStyle: on ? "italic" : "normal", transform: `translateY(${(1 - land(frame, 8 + i * 2)) * 115}%)` }}>{word}</span>
            </span>
          ))}
        </div>
      </div>
    );
  },
};
```

### captions
Quiet serif subtitles on a strip of paper.
```json
{}
```
```tsx
const all = lines(38);

return function Scene() {
  const frame = R.useCurrentFrame();
  const line = lineNow(all, frame);
  if (!line) return null;
  return (
    <R.AbsoluteFill style={{ alignItems: "center", justifyContent: "flex-end", paddingBottom: kit.portrait ? 470 : 80 }}>
      <div style={{ maxWidth: kit.width * 0.82, padding: "14px 32px 20px", background: "#F3EEE4", borderBottom: `5px solid ${accent}`, fontFamily: kit.font["Fraunces"], fontSize: 54, fontWeight: 500, lineHeight: 1.2, letterSpacing: "-0.015em", textAlign: "center", color: "#1C1814", clipPath: `inset(0 ${(1 - fade(frame, line[0].from - 1, line[0].from + 6)) * 100}% 0 0)` }}>
        {line.map((word) => word.text).join(" ")}
      </div>
    </R.AbsoluteFill>
  );
};
```

### quote
One sentence takes the whole page, with the speaker's name under it.
```json
{ "quote": "Clients do not buy websites. They buy fewer worries.", "by?": "Dana Wells" }
```
```tsx
const words = text.quote.split(" ");

return function Scene() {
  const frame = R.useCurrentFrame();
  return (
    <R.AbsoluteFill style={{ justifyContent: "center", padding: kit.portrait ? 90 : "0 220px", background: "#F3EEE4", color: "#1C1814", clipPath: `inset(${(1 - land(frame)) * 100}% 0 0 0)`, opacity: leave(frame, 6) }}>
      <div style={{ height: 0.42 * 200, fontFamily: kit.font["Fraunces"], fontSize: 260, lineHeight: 0.9, color: accent }}>“</div>
      <div style={{ fontFamily: kit.font["Fraunces"], fontSize: fit(text.quote, kit.width * (kit.portrait ? 0.82 : 0.76), 128, kit.portrait ? 6 : 4, 0.52), fontWeight: 500, lineHeight: 1.12, letterSpacing: "-0.03em" }}>
        {words.map((word, i) => <span key={i} style={{ opacity: 0.12 + 0.88 * fade(frame, 10 + i * 3, 16 + i * 3) }}>{word} </span>)}
      </div>
      {text.by ? <div style={{ marginTop: 44, fontFamily: kit.font["Inter"], fontSize: 36, fontWeight: 600, opacity: fade(frame, 20, 30) }}>{text.by}</div> : null}
    </R.AbsoluteFill>
  );
};
```

### points
A numbered contents page beside the video, ruled like a magazine.
```json
{ "title": "Three rules", "points": ["Say the price first", "Write it down", "Leave on time"], "at?": [1, 2, 3] }
```
```tsx
const tall = kit.portrait;
const box = tall ? [70, 110, kit.width - 140, 720] : [90, 110, kit.width * 0.4, kit.height - 220];

return {
  footage: (frame) => into(frame, box),
  Behind: () => <R.AbsoluteFill style={{ background: "#F3EEE4" }} />,
  Scene: () => {
    const frame = R.useCurrentFrame();
    return (
      <div style={{ position: "absolute", left: tall ? 70 : kit.width * 0.4 + 170, right: tall ? 70 : 100, top: tall ? 890 : 110, opacity: away(frame), fontFamily: kit.font["Fraunces"], color: "#1C1814" }}>
        <div style={{ marginBottom: 34, fontSize: fit(text.title, kit.width * (tall ? 0.8 : 0.42), 110, 2, 0.52), fontWeight: 500, letterSpacing: "-0.04em", lineHeight: 1.04, opacity: fade(frame, 14, 22) }}>{text.title}</div>
        {text.points.map((point, i) => {
          const p = land(frame, pointAt(i));
          return (
            <div key={i} style={{ position: "relative", display: "flex", alignItems: "baseline", gap: 34, padding: "28px 0", fontSize: 56, fontWeight: 400, lineHeight: 1.15, letterSpacing: "-0.02em" }}>
              <div style={{ position: "absolute", top: 0, left: 0, height: 2, width: `${p * 100}%`, background: "#1C1814" }} />
              <span style={{ width: 62, color: accent, fontStyle: "italic", opacity: p }}>{i + 1}</span>
              <span style={{ opacity: p, transform: `translateY(${(1 - p) * 26}px)` }}>{point}</span>
            </div>
          );
        })}
      </div>
    );
  },
};
```

### name
The name in serif over a thin rule that draws across.
```json
{ "name": "Dana Wells", "role?": "Designer, Leeds" }
```
```tsx
return function Scene() {
  const frame = R.useCurrentFrame();
  return (
    <R.AbsoluteFill style={{ justifyContent: "flex-end", padding: kit.portrait ? "0 80px 620px" : "0 110px 200px", opacity: leave(frame), background: "linear-gradient(90deg, rgba(20,14,8,.6), transparent 60%)", color: "#F3EEE4" }}>
      <div style={{ overflow: "hidden" }}><div style={{ fontFamily: kit.font["Fraunces"], fontSize: 92, fontWeight: 500, letterSpacing: "-0.035em", transform: `translateY(${(1 - land(frame, 6)) * 110}%)` }}>{text.name}</div></div>
      <div style={{ width: 520 * fade(frame, 0, 16), height: 4, margin: "14px 0 20px", background: accent }} />
      {text.role ? <div style={{ fontFamily: kit.font["Inter"], fontSize: 36, fontWeight: 500, opacity: fade(frame, 12, 20) }}>{text.role}</div> : null}
    </R.AbsoluteFill>
  );
};
```

### end
A closing page: one serif line, and where to go.
```json
{ "title": "Read the *whole* story", "note?": "northside.studio/notes" }
```
```tsx
return function Scene() {
  const frame = R.useCurrentFrame();
  return (
    <R.AbsoluteFill style={{ justifyContent: "space-between", padding: kit.portrait ? "160px 80px 300px" : 110, background: accent, color: "#F3EEE4", clipPath: `inset(0 ${(1 - land(frame)) * 100}% 0 0)` }}>
      <div style={{ height: 3, width: `${fade(frame, 6, 24) * 100}%`, background: "#F3EEE4" }} />
      <div style={{ fontFamily: kit.font["Fraunces"], fontSize: fit(text.title, kit.width * 0.84, 230, 3, 0.52), fontWeight: 500, lineHeight: 0.98, letterSpacing: "-0.045em", transform: `translateY(${(1 - land(frame, 5)) * 80}px)` }}>{rich(text.title, { fontStyle: "italic" })}</div>
      <div style={{ fontFamily: kit.font["Inter"], fontSize: 44, fontWeight: 600, opacity: fade(frame, 16, 26) }}>{text.note}</div>
    </R.AbsoluteFill>
  );
};
```
