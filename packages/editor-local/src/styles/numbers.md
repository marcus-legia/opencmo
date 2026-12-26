---
name: Numbers
accent: "#36E2C4"
look: Results on a deep blue field. One huge number at a time, simple bars, a before and after.
for: Case study results, monthly reports, growth stories, finance, proof
---

### number
One number counts up until it fills the screen, with what it means under it. Only numbers the user gave you.
```json
{ "from?": 0, "to": 184, "before?": "+", "after?": "%", "label": "more bookings in 60 days" }
```
```tsx
return function Scene() {
  const frame = R.useCurrentFrame();
  const from = text.from || 0;
  const decimals = (String(text.to).split(".")[1] || "").length;
  const value = from + (text.to - from) * R.Easing.out(R.Easing.cubic)(fade(frame, 4, 40));
  const shown = `${text.before || ""}${value.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}${text.after || ""}`;
  const widest = `${text.before || ""}${text.to.toLocaleString("en-US")}${text.after || ""}`;
  return (
    <R.AbsoluteFill style={{ alignItems: "center", justifyContent: "center", background: "radial-gradient(circle at 50% 120%, #12406B, #070F24 65%)", opacity: fade(frame, 0, 6) * leave(frame), fontFamily: kit.font["Space Grotesk"], color: "#EEF6FF" }}>
      <div style={{ fontSize: fit(widest, kit.width * 0.94, kit.portrait ? 420 : 460, 1, 0.6), fontWeight: 700, lineHeight: 1, letterSpacing: "-0.035em", fontVariantNumeric: "tabular-nums", color: accent, transform: `scale(${0.8 + 0.2 * land(frame) + 0.05 * (fade(frame, 38, 42) - fade(frame, 42, 50))})` }}>{shown}</div>
      <div style={{ maxWidth: kit.width * 0.84, marginTop: 30, fontSize: fit(text.label, kit.width * 0.84, 72), fontWeight: 500, lineHeight: 1.15, textAlign: "center", opacity: land(frame, 14) }}>{text.label}</div>
    </R.AbsoluteFill>
  );
};
```

### title
The claim, over the video, with a line that climbs behind it.
```json
{ "title": "From 4 calls a week to 4 a *day*" }
```
```tsx
return function Scene() {
  const frame = R.useCurrentFrame();
  return (
    <R.AbsoluteFill style={{ justifyContent: "flex-end", padding: kit.portrait ? "0 80px 360px" : "0 110px 110px", opacity: leave(frame), background: "linear-gradient(rgba(7,15,36,.15), rgba(7,15,36,.92))", fontFamily: kit.font["Space Grotesk"], color: "#EEF6FF" }}>
      <svg viewBox="0 0 100 40" preserveAspectRatio="none" style={{ position: "absolute", left: 0, bottom: 0, width: "100%", height: "60%", clipPath: `inset(0 ${(1 - fade(frame, 4, 34)) * 100}% 0 0)` }}>
        <path d="M0 38 C14 37 20 30 32 31 S52 25 62 20 S82 14 100 1" fill="none" stroke={accent} strokeWidth={5} vectorEffect="non-scaling-stroke" opacity={0.7} />
      </svg>
      <div style={{ position: "relative", maxWidth: kit.width * (kit.portrait ? 0.86 : 0.7), fontSize: fit(text.title, kit.width * (kit.portrait ? 0.86 : 0.68), 128), fontWeight: 700, lineHeight: 1.05, letterSpacing: "-0.05em", opacity: land(frame, 6), transform: `translateY(${(1 - land(frame, 6)) * 50}px)` }}>{rich(text.title, { color: accent })}</div>
    </R.AbsoluteFill>
  );
};
```

### bars
Up to six bars grow side by side; the last one is bright.
```json
{ "title": "Bookings per month", "bars": [{ "label": "Jan", "value": 18 }, { "label": "Feb", "value": 24 }, { "label": "Mar", "value": 41 }, { "label": "Apr", "value": 67 }] }
```
```tsx
const most = Math.max(...text.bars.map((bar) => bar.value));

return function Scene() {
  const frame = R.useCurrentFrame();
  return (
    <R.AbsoluteFill style={{ padding: kit.portrait ? "260px 80px 420px" : "110px 200px 90px", boxSizing: "border-box", background: "radial-gradient(circle at 50% 120%, #12406B, #070F24 65%)", opacity: fade(frame, 0, 6) * leave(frame), fontFamily: kit.font["Space Grotesk"], color: "#EEF6FF" }}>
      <div style={{ fontSize: fit(text.title, kit.width * 0.78, 84, 1), fontWeight: 700, letterSpacing: "-0.04em", opacity: land(frame, 2) }}>{text.title}</div>
      <div style={{ flex: 1, display: "flex", alignItems: "flex-end", gap: 36, marginTop: 50 }}>
        {text.bars.map((bar, i) => {
          const p = land(frame, 8 + i * 5);
          const last = i === text.bars.length - 1;
          return (
            <div key={i} style={{ flex: 1, height: "100%", display: "flex", flexDirection: "column", justifyContent: "flex-end", textAlign: "center" }}>
              <div style={{ marginBottom: 14, fontSize: 56, fontWeight: 700, color: last ? accent : "inherit", opacity: p }}>{Math.round(bar.value * p).toLocaleString("en-US")}</div>
              <div style={{ height: `${(bar.value / most) * 76 * p}%`, borderRadius: "18px 18px 0 0", background: last ? accent : "rgba(238,246,255,.24)" }} />
              <div style={{ paddingTop: 18, borderTop: "3px solid rgba(238,246,255,.4)", fontSize: 38, opacity: 0.8 }}>{bar.label}</div>
            </div>
          );
        })}
      </div>
    </R.AbsoluteFill>
  );
};
```

### compare
Before on the left, after on the right (stacked on a vertical video).
```json
{ "before": { "label": "Before", "value": "6 min" }, "after": { "label": "After", "value": "40 sec" }, "note?": "to answer a new lead" }
```
```tsx
return function Scene() {
  const frame = R.useCurrentFrame();
  const side = (item, at, bright) => (
    <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "center", alignItems: "center", gap: 10, borderRadius: 48, background: bright ? accent : "rgba(238,246,255,.1)", color: bright ? "#06202A" : "#EEF6FF", opacity: land(frame, at), transform: `scale(${0.86 + 0.14 * land(frame, at, 16)})` }}>
      <div style={{ fontSize: 46, fontWeight: 500, opacity: 0.75 }}>{item.label}</div>
      <div style={{ fontSize: fit(item.value, kit.width * (kit.portrait ? 0.8 : 0.4), 190, 1, 0.6), fontWeight: 700, lineHeight: 1.1, letterSpacing: "-0.06em" }}>{item.value}</div>
    </div>
  );
  return (
    <R.AbsoluteFill style={{ gap: 40, padding: kit.portrait ? "280px 80px 440px" : "130px 130px 90px", boxSizing: "border-box", background: "radial-gradient(circle at 50% 120%, #12406B, #070F24 65%)", opacity: fade(frame, 0, 6) * leave(frame), fontFamily: kit.font["Space Grotesk"], color: "#EEF6FF" }}>
      <div style={{ flex: 1, display: "flex", flexDirection: kit.portrait ? "column" : "row", gap: 40 }}>{side(text.before, 3, false)}{side(text.after, 18, true)}</div>
      {text.note ? <div style={{ fontSize: 58, fontWeight: 500, textAlign: "center", opacity: land(frame, 26) }}>{text.note}</div> : null}
    </R.AbsoluteFill>
  );
};
```

### captions
Clean white words; numbers in them light up.
```json
{}
```
```tsx
const all = lines(28);

return function Scene() {
  const frame = R.useCurrentFrame();
  const line = lineNow(all, frame);
  if (!line) return null;
  return (
    <R.AbsoluteFill style={{ alignItems: "center", justifyContent: "flex-end", paddingBottom: kit.portrait ? 470 : 84 }}>
      <div style={{ maxWidth: kit.width * 0.84, padding: "14px 36px 18px", borderRadius: 20, background: "rgba(7,15,36,.82)", fontFamily: kit.font["Space Grotesk"], fontSize: 62, fontWeight: 700, lineHeight: 1.2, letterSpacing: "-0.035em", textAlign: "center", color: "#EEF6FF", opacity: fade(frame, line[0].from - 1, line[0].from + 3) }}>
        {line.map((word, i) => <span key={i} style={{ color: /\d/.test(word.text) ? accent : "inherit" }}>{word.text} </span>)}
      </div>
    </R.AbsoluteFill>
  );
};
```

### points
Rows with a value on the right, like a small report beside the video.
```json
{ "title": "Month one", "points": ["Calls: 31", "Quotes sent: 19", "Won: 8"], "at?": [1, 2, 3] }
```
```tsx
const tall = kit.portrait;
const box = tall ? [60, 150, kit.width - 120, 720] : [80, 110, kit.width * 0.44, kit.height - 220];

return {
  footage: (frame) => into(frame, box, 36),
  Behind: () => <R.AbsoluteFill style={{ background: "radial-gradient(circle at 80% 110%, #12406B, #070F24 65%)" }} />,
  Scene: () => {
    const frame = R.useCurrentFrame();
    return (
      <div style={{ position: "absolute", left: tall ? 70 : kit.width * 0.44 + 150, right: 80, top: tall ? 940 : 0, bottom: tall ? "auto" : 0, display: "flex", flexDirection: "column", justifyContent: "center", opacity: away(frame), fontFamily: kit.font["Space Grotesk"], color: "#EEF6FF" }}>
        <div style={{ marginBottom: 26, fontSize: fit(text.title, kit.width * (tall ? 0.8 : 0.38), 92), fontWeight: 700, letterSpacing: "-0.05em", lineHeight: 1.08, opacity: land(frame, 13) }}>{text.title}</div>
        {text.points.map((point, i) => {
          const [label, value] = point.split(/:\s*/);
          const p = land(frame, pointAt(i));
          return (
            <div key={i} style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 30, padding: "24px 0", borderTop: "2px solid rgba(238,246,255,.22)", fontSize: 50, opacity: p, transform: `translateY(${(1 - p) * 30}px)` }}>
              <span>{label}</span>
              {value ? <span style={{ fontSize: 76, fontWeight: 700, letterSpacing: "-0.05em", color: accent }}>{value}</span> : null}
            </div>
          );
        })}
      </div>
    );
  },
};
```

### name
Name and role on a dark glass strip with a bright edge.
```json
{ "name": "Dana Wells", "role?": "Owner, Northside" }
```
```tsx
return function Scene() {
  const frame = R.useCurrentFrame();
  const p = land(frame) * leave(frame);
  return (
    <div style={{ position: "absolute", left: kit.portrait ? 70 : 100, bottom: kit.portrait ? 650 : 210, padding: "24px 50px 26px 40px", borderRadius: 22, background: "rgba(7,15,36,.88)", boxShadow: `inset 0 -7px 0 ${accent}`, fontFamily: kit.font["Space Grotesk"], color: "#EEF6FF", opacity: p, clipPath: `inset(0 ${(1 - p) * 100}% 0 0 round 22px)` }}>
      <div style={{ fontSize: 58, fontWeight: 700, letterSpacing: "-0.04em" }}>{text.name}</div>
      {text.role ? <div style={{ fontSize: 36, opacity: 0.7 }}>{text.role}</div> : null}
    </div>
  );
};
```

### end
The offer in one line, on the blue field.
```json
{ "title": "See what your site is losing", "button": "Get a free report", "note?": "northside.studio" }
```
```tsx
return function Scene() {
  const frame = R.useCurrentFrame();
  return (
    <R.AbsoluteFill style={{ alignItems: "center", justifyContent: "center", gap: 54, padding: 80, textAlign: "center", background: "radial-gradient(circle at 50% 120%, #12406B, #070F24 65%)", opacity: fade(frame, 0, 8), fontFamily: kit.font["Space Grotesk"], color: "#EEF6FF" }}>
      <div style={{ fontSize: fit(text.title, kit.width * 0.84, 150, kit.portrait ? 3 : 2), fontWeight: 700, letterSpacing: "-0.055em", lineHeight: 1.05, opacity: land(frame, 3), transform: `translateY(${(1 - land(frame, 3)) * 50}px)` }}>{text.title}</div>
      <div style={{ padding: "30px 60px", borderRadius: 24, background: accent, color: "#06202A", fontSize: 54, fontWeight: 700, transform: `scale(${land(frame, 14, 14)})` }}>{text.button}</div>
      {text.note ? <div style={{ fontSize: 42, opacity: 0.7 * land(frame, 22) }}>{text.note}</div> : null}
    </R.AbsoluteFill>
  );
};
```
