import { useEffect, useState } from "preact/hooks";
import type { Difficulty } from "../lib/library";
import { DIFFICULTIES, loadBaseDifficulty, saveBaseDifficulty } from "../lib/regenerate";

const LABELS: Record<Difficulty, string> = {
  mixed: "Mixed, from easy to hard",
  easy: "Easy: recall and basic understanding",
  medium: "Medium: apply one idea",
  hard: "Hard: combine ideas in new situations",
};

/** For the middle of a sentence. */
export const DIFFICULTY_NAMES: Record<Difficulty, string> = {
  mixed: "mixed difficulty",
  easy: "easy",
  medium: "medium",
  hard: "hard",
};

export function DifficultySelect({ value, onChange }: { value: Difficulty; onChange: (d: Difficulty) => void }) {
  return (
    <label class="field">
      <span>Question difficulty</span>
      <select value={value} onChange={(e) => onChange(e.currentTarget.value as Difficulty)}>
        {DIFFICULTIES.map((d) => (
          <option key={d} value={d}>
            {LABELS[d]}
          </option>
        ))}
      </select>
    </label>
  );
}

/** The difficulty for new study sets, remembered between visits. */
export function useBaseDifficulty(): [Difficulty, (d: Difficulty) => void] {
  const [value, setValue] = useState<Difficulty | null>(null);
  // A choice made before the stored one has loaded wins.
  useEffect(() => void loadBaseDifficulty().then((d) => setValue((v) => v ?? d)), []);
  const choose = (d: Difficulty) => {
    setValue(d);
    void saveBaseDifficulty(d);
  };
  return [value ?? "mixed", choose];
}
