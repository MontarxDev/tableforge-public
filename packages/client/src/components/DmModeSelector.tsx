import { DM_MODES, type DmMode } from "@tableforge/shared";

/** Short labels for the mode picker and the table header — keep them in one place. */
export const DM_MODE_LABELS: Record<DmMode, string> = {
  ai_alone: "AI DM: improvises",
  ai_outline: "AI DM: follows my outline",
  human_bible: "AI DM: treats my bible as canon",
  human_copilot: "I'm the DM: AI drafts, I approve",
};

export const DM_MODE_HINTS: Record<DmMode, string> = {
  ai_alone: "The AI runs the table and improvises the story.",
  ai_outline: "The AI runs the table and steers toward your outline beats.",
  human_bible: "The AI runs the table and treats your campaign bible as canon.",
  human_copilot:
    "You run the game. When a player acts, the AI drafts narration and any roll for you to approve, edit or veto. Nothing reaches the table until you approve.",
};

export function DmModeSelector(props: {
  value: DmMode;
  onChange: (m: DmMode) => void;
}) {
  return (
    <label>
      Who runs the game?{" "}
      <select
        value={props.value}
        onChange={(e) => props.onChange(e.target.value as DmMode)}
        aria-label="Who runs the game?"
      >
        {DM_MODES.map((m) => (
          <option key={m} value={m}>
            {DM_MODE_LABELS[m]}
          </option>
        ))}
      </select>
      <small className="muted field-hint">{DM_MODE_HINTS[props.value]}</small>
    </label>
  );
}
