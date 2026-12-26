Small functions the pieces of every style share. Only the ones a piece uses are copied into its code.

```tsx
const fade = (frame, from, to) => R.interpolate(frame, [from, to], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
```

```tsx
// 0 to 1 from frame `at`, slowing down as it lands
const land = (frame, at = 0, damping = 200) => R.spring({ frame: frame - at, fps: 30, config: { damping, stiffness: 130 } });
```

```tsx
// 1, then down to 0 over the last frames
const leave = (frame, length = 9) => 1 - fade(frame, kit.frames - 1 - length, kit.frames - 1);
```

```tsx
// The same, but gone before the video grows back
const away = (frame) => 1 - fade(frame, kit.frames - 28, kit.frames - 19);
```

```tsx
// The largest type that keeps these words on a few lines
const fit = (words, space, most, lines = 2, wide = 0.56) =>
  Math.floor(Math.min(most, (space * lines * 0.86) / (words.length * wide), space / (Math.max(...words.split(" ").map((word) => word.length)) * wide * 1.12)));
```

```tsx
// Words between *stars* get their own look
const rich = (words, look) => words.split("*").map((part, i) => (i % 2 ? <span key={i} style={look}>{part}</span> : part));
```

```tsx
// Moves the video into a box, and back at the end
const into = (frame, [x, y, w, h], radius = 0) => {
  const p = land(frame) - land(frame, kit.frames - 18);
  return { left: x * p, top: y * p, width: kit.width + (w - kit.width) * p, height: kit.height + (h - kit.height) * p, borderRadius: radius * p };
};
```

```tsx
// When each point comes in: at the seconds given, or spread evenly
const pointAt = (i) => (text.at?.[i] === undefined ? 12 + (i * (kit.frames - 45)) / (text.points.length + 0.5) : text.at[i] * 30);
```

```tsx
// What is said, a few words at a time
const lines = (most) =>
  kit.words.reduce((all, word) => {
    const last = all[all.length - 1];
    const size = last?.map((item) => item.text).join(" ").length + word.text.length;
    if (last && size < most && word.from - last[last.length - 1].to < 14 && !/[.?!]$/.test(last[last.length - 1].text)) last.push(word);
    else all.push([word]);
    return all;
  }, []);
```

```tsx
// The line on screen now: it stays until the next one starts, or half a second
const lineNow = (all, frame) => all.find((line, i) => frame >= line[0].from && frame < Math.min(all[i + 1]?.[0].from ?? Infinity, line[line.length - 1].to + 15));
```
