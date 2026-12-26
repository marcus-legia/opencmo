---
name: Question
accent: "#2F6BFF"
look: A friendly chat. A real question in a bubble, answers that pop up like messages.
for: Answering customers, FAQs, objections, support, quick tips
---

### title
The question sits in a speech bubble at the top while the speaker answers it.
```json
{ "from?": "A client asked", "title": "How long does a new website take?" }
```
```tsx
return function Scene() {
  const frame = R.useCurrentFrame();
  const p = land(frame, 0, 15);
  const w = kit.width * (kit.portrait ? 0.86 : 0.56);
  return (
    <R.AbsoluteFill style={{ alignItems: "center", paddingTop: kit.portrait ? 230 : 70, opacity: leave(frame), fontFamily: kit.font["Nunito"] }}>
      <div style={{ position: "relative", width: w, boxSizing: "border-box", padding: "38px 50px 44px", borderRadius: 48, background: "#fff", boxShadow: "0 30px 80px rgba(10,20,50,.35)", color: "#141B2E", transform: `scale(${p})`, transformOrigin: "20% 110%" }}>
        {text.from ? <div style={{ marginBottom: 8, fontSize: 36, fontWeight: 800, color: accent }}>{text.from}</div> : null}
        <div style={{ fontSize: fit(text.title, w - 100, 78, 2), fontWeight: 900, lineHeight: 1.15, letterSpacing: "-0.02em" }}>{text.title}</div>
        <svg width={80} height={60} viewBox="0 0 80 60" style={{ position: "absolute", left: 80, bottom: -46 }}><path d="M0 0H70C50 14 34 34 10 56C18 36 14 16 0 0Z" fill="#fff" /></svg>
      </div>
    </R.AbsoluteFill>
  );
};
```

### chat
Messages pop up one after the other. "me" is the blue side.
```json
{ "messages": [{ "text": "Can you do it by Friday?" }, { "me": true, "text": "Which part matters most?" }, { "text": "The booking form" }, { "me": true, "text": "Then yes" }] }
```
```tsx
const w = kit.width * (kit.portrait ? 0.88 : 0.6);

return function Scene() {
  const frame = R.useCurrentFrame();
  const each = Math.min(30, (kit.frames - 30) / text.messages.length);
  return (
    <R.AbsoluteFill style={{ alignItems: "center", justifyContent: "center", background: `rgba(10,16,34,${0.62 * land(frame)})`, opacity: leave(frame), fontFamily: kit.font["Nunito"], fontSize: 58, fontWeight: 700, lineHeight: 1.2 }}>
      <div style={{ width: w, display: "flex", flexDirection: "column", gap: 24 }}>
        {text.messages.map((message, i) => (
          <div key={i} style={{ alignSelf: message.me ? "flex-end" : "flex-start", maxWidth: "82%", padding: "26px 42px 30px", borderRadius: message.me ? "46px 46px 10px 46px" : "46px 46px 46px 10px", background: message.me ? accent : "#fff", color: message.me ? "#fff" : "#141B2E", transform: `scale(${land(frame, 4 + i * each, 15)})`, transformOrigin: message.me ? "100% 100%" : "0 100%" }}>{message.text}</div>
        ))}
      </div>
    </R.AbsoluteFill>
  );
};
```

### captions
Rounded words in a blue bubble, popping in phrase by phrase.
```json
{}
```
```tsx
const all = lines(26);

return function Scene() {
  const frame = R.useCurrentFrame();
  const line = lineNow(all, frame);
  if (!line) return null;
  return (
    <R.AbsoluteFill style={{ alignItems: "center", justifyContent: "flex-end", paddingBottom: kit.portrait ? 480 : 80 }}>
      <div style={{ maxWidth: kit.width * 0.84, padding: "18px 44px 24px", borderRadius: "42px 42px 42px 10px", background: accent, boxShadow: "0 18px 50px rgba(10,20,50,.35)", fontFamily: kit.font["Nunito"], fontSize: 62, fontWeight: 900, lineHeight: 1.18, letterSpacing: "-0.01em", textAlign: "center", color: "#fff", transform: `scale(${0.8 + 0.2 * land(frame, line[0].from - 1, 14)})`, transformOrigin: "0 100%" }}>
        {line.map((word, i) => <span key={i} style={{ opacity: frame >= word.from - 1 ? 1 : 0.5 }}>{word.text} </span>)}
      </div>
    </R.AbsoluteFill>
  );
};
```

### points
The answer in short bubbles beside the video.
```json
{ "title": "Usually three weeks", "points": ["Week 1: words", "Week 2: design", "Week 3: launch"], "at?": [1, 2, 3] }
```
```tsx
const tall = kit.portrait;
const box = tall ? [60, 150, kit.width - 120, 740] : [80, 110, kit.width * 0.44, kit.height - 220];

return {
  footage: (frame) => into(frame, box, 60),
  Behind: () => <R.AbsoluteFill style={{ background: "#DCE7FF" }} />,
  Scene: () => {
    const frame = R.useCurrentFrame();
    return (
      <div style={{ position: "absolute", left: tall ? 70 : kit.width * 0.44 + 150, right: 70, top: tall ? 950 : 0, bottom: tall ? "auto" : 0, display: "flex", flexDirection: "column", justifyContent: "center", alignItems: "flex-start", gap: 26, opacity: away(frame), fontFamily: kit.font["Nunito"], color: "#141B2E" }}>
        <div style={{ marginBottom: 12, fontSize: fit(text.title, kit.width * (tall ? 0.84 : 0.4), 94), fontWeight: 900, letterSpacing: "-0.03em", lineHeight: 1.08, opacity: land(frame, 13) }}>{text.title}</div>
        {text.points.map((point, i) => (
          <div key={i} style={{ padding: "26px 44px 30px", borderRadius: "44px 44px 44px 10px", background: i % 2 ? accent : "#fff", color: i % 2 ? "#fff" : "#141B2E", fontSize: 54, fontWeight: 800, lineHeight: 1.15, transform: `scale(${land(frame, pointAt(i), 15)})`, transformOrigin: "0 100%" }}>{point}</div>
        ))}
      </div>
    );
  },
};
```

### name
A round badge with initials and the name beside it.
```json
{ "name": "Dana Wells", "role?": "answers every message" }
```
```tsx
return function Scene() {
  const frame = R.useCurrentFrame();
  const open = land(frame, 6) * leave(frame, 8);
  return (
    <div style={{ position: "absolute", left: kit.portrait ? 70 : 100, bottom: kit.portrait ? 660 : 210, display: "flex", alignItems: "center", fontFamily: kit.font["Nunito"], opacity: leave(frame, 5) }}>
      <div style={{ zIndex: 1, width: 150, height: 150, borderRadius: 75, display: "grid", placeItems: "center", background: accent, border: "8px solid #fff", boxSizing: "border-box", color: "#fff", fontSize: 58, fontWeight: 900, transform: `scale(${land(frame, 0, 14)})` }}>{text.name.split(" ").map((part) => part[0]).join("").slice(0, 2)}</div>
      <div style={{ marginLeft: -60, padding: "18px 50px 20px 92px", borderRadius: 60, background: "#fff", color: "#141B2E", clipPath: `inset(-40px ${(1 - open) * 100}% -40px 0)` }}>
        <div style={{ fontSize: 50, fontWeight: 900, lineHeight: 1.1 }}>{text.name}</div>
        {text.role ? <div style={{ fontSize: 34, fontWeight: 700, color: "#5B667F" }}>{text.role}</div> : null}
      </div>
    </div>
  );
};
```

### end
An open question back to the viewer, with a reply box.
```json
{ "title": "What should I answer next?", "note": "Write it in the comments" }
```
```tsx
return function Scene() {
  const frame = R.useCurrentFrame();
  const w = kit.width * (kit.portrait ? 0.86 : 0.6);
  return (
    <R.AbsoluteFill style={{ alignItems: "center", justifyContent: "center", gap: 60, padding: 70, background: accent, clipPath: `circle(${land(frame) * 130}% at 20% 90%)`, fontFamily: kit.font["Nunito"], textAlign: "center" }}>
      <div style={{ fontSize: fit(text.title, kit.width * 0.84, 160, kit.portrait ? 3 : 2), fontWeight: 900, lineHeight: 1.05, letterSpacing: "-0.035em", color: "#fff", transform: `scale(${0.8 + 0.2 * land(frame, 6, 14)})` }}>{text.title}</div>
      <div style={{ width: w, boxSizing: "border-box", padding: "34px 50px", borderRadius: 60, background: "#fff", fontSize: 50, fontWeight: 700, textAlign: "left", color: "#5B667F", opacity: land(frame, 14) }}>
        {text.note.slice(0, Math.max(0, frame - 18))}
        <span style={{ display: "inline-block", width: 5, height: 50, marginLeft: 6, verticalAlign: "-8px", background: accent, opacity: frame % 24 < 14 ? 1 : 0 }} />
      </div>
    </R.AbsoluteFill>
  );
};
```
