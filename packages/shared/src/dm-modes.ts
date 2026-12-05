export const DM_MODES = [
  "ai_alone",
  "ai_outline",
  "human_bible",
  "human_copilot",
] as const;

export type DmMode = (typeof DM_MODES)[number];

export function isDmMode(value: unknown): value is DmMode {
  return typeof value === "string" && (DM_MODES as readonly string[]).includes(value);
}

export type DmDocs = {
  outlineMarkdown: string;
  bibleMarkdown: string;
  secretsMarkdown: string;
};
