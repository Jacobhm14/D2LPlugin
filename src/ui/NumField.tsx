import { useState } from "preact/hooks";

interface Props {
  label: string;
  value: number;
  onInput: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
}

export function NumField({ label, value, onInput, min = 0, max = 50, step = 1 }: Props) {
  // What's typed so far, which can be empty or out of range on the way to a number.
  const [text, setText] = useState<string | null>(null);
  const report = (n: number) => {
    if (n !== value) onInput(n);
  };
  return (
    <label class="field">
      <span>{label}</span>
      <input
        type="number"
        min={min}
        max={max}
        step={step}
        value={text ?? String(value)}
        onInput={(e) => {
          const typed = e.currentTarget.value;
          setText(typed);
          const n = Number(typed);
          if (typed && n >= min && n <= max && (step % 1 || Number.isInteger(n))) report(n);
        }}
        onBlur={() => {
          if (text) report(Math.max(min, Math.min(max, step % 1 ? Number(text) : Math.round(Number(text)))));
          setText(null);
        }}
      />
    </label>
  );
}
