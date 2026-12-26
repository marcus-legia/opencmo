---
name: Clean
accent: "#4F6BFF"
look: Calm and precise. One sans typeface, soft white cards, lots of space, nothing that shouts.
for: Agencies, consultants, B2B, client videos, anything that must look trustworthy
---

### title
A large line at the lower left over a soft shadow, with a small label above it.
```json
{ "label?": "Client story", "title": "How one page doubled our *bookings*" }
```
```tsx
return function Scene() {
  const frame = R.useCurrentFrame();
  const size = fit(text.title, kit.width * (kit.portrait ? 0.84 : 0.66), 118);
  return (
    <R.AbsoluteFill style={{ justifyContent: "flex-end", padding: kit.portrait ? "0 80px 330px" : "0 110px 96px", opacity: leave(frame), background: "linear-gradient(transparent 40%, rgba(8,10,20,.78))", fontFamily: kit.font["Plus Jakarta Sans"], color: "#fff" }}>
      {text.label ? (
        <div style={{ alignSelf: "flex-start", marginBottom: 26, padding: "10px 24px", borderRadius: 99, background: accent, fontSize: 32, fontWeight: 700, opacity: land(frame, 2), transform: `translateY(${(1 - land(frame, 2)) * 30}px)` }}>{text.label}</div>
      ) : null}
      <div style={{ maxWidth: kit.portrait ? "100%" : "72%", fontSize: size, fontWeight: 800, lineHeight: 1.08, letterSpacing: "-0.03em", opacity: land(frame, 6), transform: `translateY(${(1 - land(frame, 6)) * 60}px)` }}>
        {rich(text.title, { color: "#C9D3FF" })}
      </div>
    </R.AbsoluteFill>
  );
};
```

### captions
Two short lines at most on a soft dark pill; words brighten as they are said.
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
    <R.AbsoluteFill style={{ alignItems: "center", justifyContent: "flex-end", paddingBottom: kit.portrait ? 470 : 84 }}>
      <div style={{ maxWidth: kit.width * 0.84, padding: "18px 34px", borderRadius: 26, background: "rgba(12,14,24,.74)", fontFamily: kit.font["Plus Jakarta Sans"], fontSize: kit.portrait ? 58 : 52, fontWeight: 700, lineHeight: 1.25, textAlign: "center", opacity: fade(frame, line[0].from - 1, line[0].from + 4) }}>
        {line.map((word, i) => (
          <span key={i} style={{ color: `rgba(255,255,255,${0.5 + 0.5 * fade(frame, word.from - 2, word.from + 2)})` }}>{word.text} </span>
        ))}
      </div>
    </R.AbsoluteFill>
  );
};
```

### points
The video moves into a rounded card and a checklist fills in beside it (below it on a vertical video).
```json
{ "title": "What we changed", "points": ["One clear offer", "Proof near the button", "A form with two fields"], "at?": [1, 2, 3] }
```
```tsx
const tall = kit.portrait;
const box = tall ? [60, 150, kit.width - 120, kit.height * 0.42] : [80, 120, kit.width * 0.44, kit.height - 240];

return {
  footage: (frame) => ({ ...into(frame, box, 44), boxShadow: "0 30px 80px rgba(20,30,70,.22)" }),
  Behind: () => <R.AbsoluteFill style={{ background: "linear-gradient(160deg, #F7F8FC, #E4E8F6)" }} />,
  Scene: () => {
    const frame = R.useCurrentFrame();
    return (
      <div style={{ position: "absolute", left: tall ? 80 : kit.width * 0.44 + 160, right: 80, top: tall ? kit.height * 0.42 + 210 : 0, bottom: tall ? 200 : 0, display: "flex", flexDirection: "column", justifyContent: tall ? "flex-start" : "center", gap: 34, opacity: away(frame), fontFamily: kit.font["Plus Jakarta Sans"], color: "#12162B" }}>
        <div style={{ fontSize: fit(text.title, kit.width * (tall ? 0.8 : 0.4), 84), fontWeight: 800, letterSpacing: "-0.03em", lineHeight: 1.08, opacity: land(frame, 13) }}>{text.title}</div>
        {text.points.map((point, i) => {
          const p = land(frame, pointAt(i));
          return (
            <div key={i} style={{ display: "flex", alignItems: "center", gap: 26, fontSize: 48, fontWeight: 600, lineHeight: 1.2, opacity: p, transform: `translateX(${(1 - p) * 60}px)` }}>
              <svg width={58} height={58} viewBox="0 0 24 24" style={{ flexShrink: 0 }}>
                <circle cx={12} cy={12} r={12} fill={accent} />
                <path d="m7 12.4 3.3 3.3L17 9" fill="none" stroke="#fff" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" pathLength={1} strokeDasharray={1} strokeDashoffset={1 - fade(frame, pointAt(i) + 5, pointAt(i) + 14)} />
              </svg>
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
A white name card that slides in at the lower left.
```json
{ "name": "Dana Wells", "role?": "Founder, Northside Studio" }
```
```tsx
return function Scene() {
  const frame = R.useCurrentFrame();
  const p = land(frame) - land(frame, kit.frames - 14);
  return (
    <div style={{ position: "absolute", left: kit.portrait ? 70 : 100, bottom: kit.portrait ? 640 : 210, display: "flex", overflow: "hidden", borderRadius: 24, background: "#fff", boxShadow: "0 20px 60px rgba(0,0,0,.28)", fontFamily: kit.font["Plus Jakarta Sans"], opacity: p, transform: `translateX(${(p - 1) * 90}px)` }}>
      <div style={{ width: 14, background: accent }} />
      <div style={{ padding: "24px 44px 26px 34px" }}>
        <div style={{ fontSize: 50, fontWeight: 800, letterSpacing: "-0.02em", color: "#12162B" }}>{text.name}</div>
        {text.role ? <div style={{ marginTop: 4, fontSize: 34, fontWeight: 500, color: "#5A6078" }}>{text.role}</div> : null}
      </div>
    </div>
  );
};
```

### end
A light closing screen with one line and a button.
```json
{ "title": "Want the same for your site?", "button": "Book a free call", "note?": "northside.studio" }
```
```tsx
return function Scene() {
  const frame = R.useCurrentFrame();
  const press = 1 - 0.05 * (fade(frame, 34, 38) - fade(frame, 38, 44));
  return (
    <R.AbsoluteFill style={{ alignItems: "center", justifyContent: "center", gap: 54, padding: 90, textAlign: "center", opacity: fade(frame, 0, 8), background: "linear-gradient(160deg, #F7F8FC, #E4E8F6)", fontFamily: kit.font["Plus Jakarta Sans"], color: "#12162B" }}>
      <div style={{ maxWidth: kit.width * 0.8, fontSize: fit(text.title, kit.width * 0.78, 120), fontWeight: 800, lineHeight: 1.08, letterSpacing: "-0.03em", transform: `translateY(${(1 - land(frame, 3)) * 50}px)` }}>{text.title}</div>
      <div style={{ padding: "30px 62px", borderRadius: 99, background: accent, color: "#fff", fontSize: 52, fontWeight: 700, boxShadow: `0 24px 60px ${accent}66`, opacity: land(frame, 12), transform: `scale(${(0.8 + 0.2 * land(frame, 12, 14)) * press})` }}>{text.button}</div>
      {text.note ? <div style={{ fontSize: 38, fontWeight: 500, color: "#5A6078", opacity: land(frame, 20) }}>{text.note}</div> : null}
    </R.AbsoluteFill>
  );
};
```
