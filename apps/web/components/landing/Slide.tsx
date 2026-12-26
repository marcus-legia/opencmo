import type { CSSProperties } from "react";

/** A labelled slider with its value large beside the label. `name` is how the cursor finds it (`Pilot.tsx`). */
export function Slide({ name, label, value, min = 0, max, step, set, show = (v) => v.toLocaleString("en-US"), disabled }: {
  name: string; label: string; value: number; min?: number; max: number; step: number; set: (value: number) => void; show?: (value: number) => string; disabled?: boolean;
}) {
  return (
    <label className="ln-slide">
      <span>{label} <b>{show(value)}</b></span>
      <input
        type="range" className="ln-range" data-slide={name} min={min} max={max} step={step} value={value} aria-valuetext={show(value)} disabled={disabled}
        style={{ "--at": `${((value - min) / (max - min || 1)) * 100}%` } as CSSProperties}
        onChange={(e) => set(Number(e.target.value))}
      />
    </label>
  );
}
