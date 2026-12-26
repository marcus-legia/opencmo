---
name: Documentary
accent: "#F2C230"
look: A video essay. Wide black bars, film grain, typed dates, a marker pen over the line that matters.
for: Case studies, history of a company, investigations, long explainers with a narrator
---

### title
Black bars close in, and a wide spaced title fades up slowly in the middle.
```json
{ "label?": "Chapter one", "title": "The year nobody called" }
```
```tsx
return function Scene() {
  const frame = R.useCurrentFrame();
  const bars = land(frame) * leave(frame, 14);
  const p = fade(frame, 8, 34);
  return (
    <R.AbsoluteFill style={{ background: `rgba(6,6,8,${0.5 * bars})` }}>
      <kit.fx.Grain opacity={0.1 * bars} />
      {["top", "bottom"].map((side) => <div key={side} style={{ position: "absolute", left: 0, right: 0, [side]: 0, height: kit.height * 0.13 * bars, background: "#000" }} />)}
      <R.AbsoluteFill style={{ alignItems: "center", justifyContent: "center", gap: 26, padding: 80, textAlign: "center", opacity: leave(frame, 14), fontFamily: kit.font["Oswald"], color: "#F4F1EA", textTransform: "uppercase" }}>
        {text.label ? <div style={{ fontFamily: kit.font["Source Code Pro"], fontSize: 34, letterSpacing: "0.12em", color: accent, opacity: p }}>{text.label}</div> : null}
        <div style={{ fontSize: fit(text.title, kit.width * 0.8, 150, kit.portrait ? 3 : 2, 0.56), fontWeight: 600, lineHeight: 1.12, letterSpacing: `${0.1 - 0.06 * p}em`, opacity: p, filter: `blur(${(1 - p) * 8}px)` }}>{text.title}</div>
      </R.AbsoluteFill>
    </R.AbsoluteFill>
  );
};
```

### captions
Plain subtitles, white with a soft shadow, the way films do it.
```json
{}
```
```tsx
const all = lines(40);

return function Scene() {
  const frame = R.useCurrentFrame();
  const line = lineNow(all, frame);
  if (!line) return null;
  return (
    <R.AbsoluteFill style={{ alignItems: "center", justifyContent: "flex-end", paddingBottom: kit.portrait ? 460 : 76 }}>
      <div style={{ maxWidth: kit.width * 0.8, fontFamily: kit.font["Work Sans"], fontSize: 52, fontWeight: 600, lineHeight: 1.25, textAlign: "center", color: "#FBF8F0", textShadow: "0 0 6px #000, 0 3px 18px rgba(0,0,0,.9)", opacity: fade(frame, line[0].from - 2, line[0].from + 3) }}>{line.map((word) => word.text).join(" ")}</div>
    </R.AbsoluteFill>
  );
};
```

### place
A date and a place typed out letter by letter in the corner.
```json
{ "date": "March 2024", "place": "Leeds, England" }
```
```tsx
return function Scene() {
  const frame = R.useCurrentFrame();
  const typed = (words, at) => words.slice(0, Math.max(0, Math.floor((frame - at) * 0.9)));
  return (
    <R.AbsoluteFill style={{ justifyContent: "flex-end", padding: kit.portrait ? "0 80px 640px" : "0 110px 190px", fontFamily: kit.font["Source Code Pro"], fontSize: 50, lineHeight: 1.45, color: "#F4F1EA", opacity: leave(frame), background: "linear-gradient(20deg, rgba(0,0,0,.65), transparent 50%)" }}>
      <div style={{ fontWeight: 700, color: accent }}>{typed(text.date, 4)}</div>
      <div>
        {typed(text.place, 6 + text.date.length)}
        <span style={{ display: "inline-block", width: 24, height: 46, marginLeft: 6, verticalAlign: "-8px", background: "#F4F1EA", opacity: frame % 20 < 10 ? 1 : 0 }} />
      </div>
    </R.AbsoluteFill>
  );
};
```

### clipping
A sentence on a scrap of printed paper; a marker pen runs over the words between *stars*.
```json
{ "source?": "Email from a client", "text": "We lost *nine bookings a week* and did not know why." }
```
```tsx
const w = kit.width * (kit.portrait ? 0.86 : 0.62);

return function Scene() {
  const frame = R.useCurrentFrame();
  const p = land(frame);
  return (
    <R.AbsoluteFill style={{ alignItems: "center", justifyContent: "center", background: `rgba(6,6,8,${0.6 * p * leave(frame)})`, opacity: leave(frame) }}>
      <div style={{ width: w, boxSizing: "border-box", padding: "64px 72px 76px", background: "#F1EBDC", boxShadow: "0 40px 120px rgba(0,0,0,.6)", color: "#1D1A16", opacity: p, transform: `rotate(${-1.4 + frame * 0.006}deg) scale(${0.94 + 0.06 * p + frame * 0.0004})` }}>
        {text.source ? <div style={{ marginBottom: 28, paddingBottom: 18, borderBottom: "2px solid #1D1A16", fontFamily: kit.font["Source Code Pro"], fontSize: 32 }}>{text.source}</div> : null}
        <div style={{ fontFamily: kit.font["Lora"], fontSize: fit(text.text, w - 144, 84, 5, 0.52), lineHeight: 1.35 }}>
          {rich(text.text, { background: `linear-gradient(${accent}, ${accent}) no-repeat 0 60% / ${fade(frame, 16, 34) * 100}% 78%` })}
        </div>
      </div>
    </R.AbsoluteFill>
  );
};
```

### points
A list typed as case notes over the darkened video.
```json
{ "title": "What went wrong", "points": ["The phone number was hidden", "The form broke on phones", "Nobody checked"], "at?": [1, 2, 3] }
```
```tsx
return {
  footage: (frame) => ({ filter: `grayscale(${land(frame) * away(frame)}) brightness(${1 - 0.68 * land(frame) * away(frame)})` }),
  Scene: () => {
    const frame = R.useCurrentFrame();
    return (
      <R.AbsoluteFill style={{ justifyContent: "center", gap: 30, padding: kit.portrait ? 80 : "0 200px", opacity: away(frame), color: "#F4F1EA" }}>
        <div style={{ marginBottom: 20, fontFamily: kit.font["Oswald"], fontSize: fit(text.title, kit.width * 0.8, 110, 1), fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.04em", opacity: fade(frame, 4, 16) }}>{text.title}</div>
        {text.points.map((point, i) => (
          <div key={i} style={{ display: "flex", gap: 30, fontFamily: kit.font["Source Code Pro"], fontSize: 48, lineHeight: 1.3 }}>
            <span style={{ color: accent, opacity: fade(frame, pointAt(i) - 2, pointAt(i)) }}>{i + 1}.</span>
            <span>{point.slice(0, Math.max(0, Math.floor((frame - pointAt(i)) * 1.3)))}</span>
          </div>
        ))}
      </R.AbsoluteFill>
    );
  },
};
```

### name
Name in wide capitals beside a yellow bar.
```json
{ "name": "Dana Wells", "role?": "Studio owner" }
```
```tsx
return function Scene() {
  const frame = R.useCurrentFrame();
  return (
    <div style={{ position: "absolute", left: kit.portrait ? 80 : 110, bottom: kit.portrait ? 640 : 210, display: "flex", gap: 28, opacity: leave(frame), color: "#F4F1EA", textShadow: "0 0 6px rgba(0,0,0,.7), 0 2px 26px rgba(0,0,0,.9)" }}>
      <div style={{ width: 8, background: accent, transform: `scaleY(${land(frame)})` }} />
      <div style={{ clipPath: `inset(-20px ${(1 - fade(frame, 5, 20)) * 100}% -20px 0)` }}>
        <div style={{ fontFamily: kit.font["Oswald"], fontSize: 74, fontWeight: 600, lineHeight: 1.2, letterSpacing: "0.05em", textTransform: "uppercase" }}>{text.name}</div>
        {text.role ? <div style={{ fontFamily: kit.font["Source Code Pro"], fontSize: 38, fontWeight: 600 }}>{text.role}</div> : null}
      </div>
    </div>
  );
};
```

### end
The picture fades to black and one line is left.
```json
{ "title": "They call every day now", "note?": "northside.studio" }
```
```tsx
return function Scene() {
  const frame = R.useCurrentFrame();
  return (
    <R.AbsoluteFill style={{ alignItems: "center", justifyContent: "center", gap: 40, padding: 90, textAlign: "center", background: `rgba(0,0,0,${fade(frame, 0, 20)})`, color: "#F4F1EA" }}>
      <div style={{ fontFamily: kit.font["Oswald"], fontSize: fit(text.title, kit.width * 0.78, 120, 3, 0.56), fontWeight: 500, lineHeight: 1.2, letterSpacing: "0.04em", textTransform: "uppercase", opacity: fade(frame, 18, 38) }}>{text.title}</div>
      {text.note ? <div style={{ fontFamily: kit.font["Source Code Pro"], fontSize: 38, color: accent, opacity: fade(frame, 34, 48) }}>{text.note}</div> : null}
      <kit.fx.Grain opacity={0.08} />
    </R.AbsoluteFill>
  );
};
```
