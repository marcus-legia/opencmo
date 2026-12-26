---
name: Developer
accent: "#4ADE80"
look: A terminal. Monospaced type, a green prompt, text that is typed rather than animated.
for: Developer tools, APIs, technical founders, build in public, coding tutorials
---

### title
The headline is typed at a prompt over the darkened video.
```json
{ "path?": "~/launch", "title": "ship the boring version first" }
```
```tsx
return function Scene() {
  const frame = R.useCurrentFrame();
  const typed = text.title.slice(0, Math.max(0, Math.floor((frame - 6) * 1.1)));
  const size = fit(text.title, kit.width * 0.82, 120, kit.portrait ? 4 : 2, 0.62);
  return (
    <R.AbsoluteFill style={{ justifyContent: "center", padding: kit.portrait ? 80 : "0 140px", background: `rgba(9,12,11,${0.74 * land(frame)})`, opacity: leave(frame, 6), fontFamily: kit.font["Source Code Pro"], color: "#E8F1EC" }}>
      {text.path ? <div style={{ marginBottom: 20, fontSize: 38, color: "#7D8F86" }}>{text.path}</div> : null}
      <div style={{ minHeight: size * 2.4, fontSize: size, fontWeight: 700, lineHeight: 1.2, letterSpacing: "-0.04em" }}>
        <span style={{ color: accent }}>❯ </span>
        {typed}
        <span style={{ display: "inline-block", width: size * 0.52, height: size * 0.95, marginLeft: 8, verticalAlign: "-0.14em", background: accent, opacity: typed.length < text.title.length || frame % 24 < 14 ? 1 : 0 }} />
      </div>
    </R.AbsoluteFill>
  );
};
```

### captions
Words appear as they are said, like output in a terminal.
```json
{}
```
```tsx
const all = lines(34);

return function Scene() {
  const frame = R.useCurrentFrame();
  const line = lineNow(all, frame);
  if (!line) return null;
  return (
    <R.AbsoluteFill style={{ alignItems: "center", justifyContent: "flex-end", paddingBottom: kit.portrait ? 470 : 80 }}>
      <div style={{ maxWidth: kit.width * 0.86, padding: "20px 34px", borderRadius: 14, background: "rgba(9,12,11,.88)", border: "2px solid rgba(232,241,236,.16)", fontFamily: kit.font["Source Code Pro"], fontSize: 46, fontWeight: 600, lineHeight: 1.35, color: "#E8F1EC" }}>
        <span style={{ color: accent }}>❯ </span>
        {line.map((word, i) => <span key={i} style={{ opacity: frame >= word.from - 1 ? 1 : 0 }}>{word.text} </span>)}
      </div>
    </R.AbsoluteFill>
  );
};
```

### terminal
A terminal window runs a command and prints its output line by line.
```json
{ "command": "npx northside init", "output": ["Reading your site", "12 pages found", "Ready in 3.1s"] }
```
```tsx
const w = kit.width * (kit.portrait ? 0.9 : 0.66);

return function Scene() {
  const frame = R.useCurrentFrame();
  const p = land(frame);
  const done = 14 + text.command.length / 1.1;
  return (
    <R.AbsoluteFill style={{ alignItems: "center", justifyContent: "center", background: `rgba(9,12,11,${0.5 * p})`, opacity: leave(frame) }}>
      <div style={{ width: w, borderRadius: 26, overflow: "hidden", background: "#0D1210", border: "2px solid rgba(232,241,236,.16)", boxShadow: "0 50px 130px rgba(0,0,0,.6)", fontFamily: kit.font["Source Code Pro"], fontSize: 46, color: "#E8F1EC", opacity: p, transform: `translateY(${(1 - p) * 90}px)` }}>
        <div style={{ display: "flex", gap: 14, padding: "24px 30px", background: "rgba(232,241,236,.06)" }}>{[0, 1, 2].map((dot) => <div key={dot} style={{ width: 20, height: 20, borderRadius: 10, background: "rgba(232,241,236,.22)" }} />)}</div>
        <div style={{ padding: "40px 48px 54px", lineHeight: 1.6 }}>
          <div style={{ fontWeight: 700 }}><span style={{ color: accent }}>❯ </span>{text.command.slice(0, Math.max(0, Math.floor((frame - 10) * 1.1)))}</div>
          {text.output.map((row, i) => <div key={i} style={{ color: i === text.output.length - 1 ? accent : "#9DB0A6", opacity: frame >= done + 8 + i * 10 ? 1 : 0 }}>{row}</div>)}
        </div>
      </div>
    </R.AbsoluteFill>
  );
};
```

### points
A checklist that ticks itself beside the video.
```json
{ "title": "todo.md", "points": ["Auth", "Billing", "Delete half the features"], "at?": [1, 2, 3] }
```
```tsx
const tall = kit.portrait;
const box = tall ? [50, 150, kit.width - 100, 720] : [70, 110, kit.width * 0.46, kit.height - 220];

return {
  footage: (frame) => into(frame, box, 22),
  Behind: () => <R.AbsoluteFill style={{ background: "#0B0F0D", backgroundImage: "linear-gradient(rgba(232,241,236,.05) 2px, transparent 2px), linear-gradient(90deg, rgba(232,241,236,.05) 2px, transparent 2px)", backgroundSize: "60px 60px" }} />,
  Scene: () => {
    const frame = R.useCurrentFrame();
    return (
      <div style={{ position: "absolute", left: tall ? 60 : kit.width * 0.46 + 150, right: 60, top: tall ? 950 : 0, bottom: tall ? "auto" : 0, display: "flex", flexDirection: "column", justifyContent: "center", gap: 34, opacity: away(frame), fontFamily: kit.font["Source Code Pro"], color: "#E8F1EC" }}>
        <div style={{ fontSize: 40, color: "#7D8F86", opacity: fade(frame, 14, 20) }}># {text.title}</div>
        {text.points.map((point, i) => {
          const on = frame >= pointAt(i);
          return (
            <div key={i} style={{ display: "flex", gap: 28, fontSize: 52, fontWeight: 600, lineHeight: 1.25, opacity: fade(frame, 14, 20) * (on ? 1 : 0.4) }}>
              <span style={{ color: accent, whiteSpace: "pre" }}>[{on ? "x" : " "}]</span>
              {point}
            </div>
          );
        })}
      </div>
    );
  },
};
```

### name
The name as a line of code.
```json
{ "name": "Dana Wells", "role?": "builds northside" }
```
```tsx
return function Scene() {
  const frame = R.useCurrentFrame();
  const row = `const ${text.name.split(" ")[0].toLowerCase()} = `;
  const value = `"${text.name}"`.slice(0, Math.max(0, frame - 10));
  return (
    <div style={{ position: "absolute", left: kit.portrait ? 60 : 100, bottom: kit.portrait ? 660 : 210, padding: "28px 42px", borderRadius: 16, background: "rgba(9,12,11,.9)", borderLeft: `10px solid ${accent}`, fontFamily: kit.font["Source Code Pro"], fontSize: 46, lineHeight: 1.4, color: "#E8F1EC", opacity: fade(frame, 0, 6) * leave(frame, 6) }}>
      {text.role ? <div style={{ fontSize: 36, color: "#7D8F86" }}>// {text.role}</div> : null}
      <div style={{ minWidth: (row.length + text.name.length + 3) * 27 }}><span style={{ color: "#9DB0A6" }}>{row}</span><span style={{ color: accent, fontWeight: 700 }}>{value}</span></div>
    </div>
  );
};
```

### end
One command to copy.
```json
{ "title": "Try it in one minute", "command": "npx northside init", "note?": "northside.dev" }
```
```tsx
return function Scene() {
  const frame = R.useCurrentFrame();
  return (
    <R.AbsoluteFill style={{ alignItems: "center", justifyContent: "center", gap: 50, padding: 60, textAlign: "center", opacity: fade(frame, 0, 6), background: "#0B0F0D", backgroundImage: "linear-gradient(rgba(232,241,236,.05) 2px, transparent 2px), linear-gradient(90deg, rgba(232,241,236,.05) 2px, transparent 2px)", backgroundSize: "60px 60px", fontFamily: kit.font["Source Code Pro"], color: "#E8F1EC" }}>
      <div style={{ fontSize: fit(text.title, kit.width * 0.86, 110, 2, 0.62), fontWeight: 700, letterSpacing: "-0.05em", lineHeight: 1.15 }}>{text.title}</div>
      <div style={{ padding: "32px 56px", borderRadius: 20, border: `3px solid ${accent}`, background: `${accent}18`, fontSize: fit(text.command, kit.width * 0.74, 64, 1, 0.62), fontWeight: 600 }}><span style={{ color: accent }}>❯ </span>{text.command.slice(0, Math.max(0, frame - 10))}</div>
      {text.note ? <div style={{ fontSize: 42, color: "#7D8F86", opacity: fade(frame, 26, 32) }}>{text.note}</div> : null}
    </R.AbsoluteFill>
  );
};
```
