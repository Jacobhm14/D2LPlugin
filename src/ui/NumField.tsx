export function NumField({ label, value, onInput }: { label: string; value: number; onInput: (v: number) => void }) {
  return (
    <label class="field">
      <span>{label}</span>
      <input
        type="number"
        min={0}
        max={50}
        value={value}
        onInput={(e) => onInput(Math.max(0, Math.min(50, Number(e.currentTarget.value) || 0)))}
      />
    </label>
  );
}
