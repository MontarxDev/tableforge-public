import { jsonrepair } from "jsonrepair";

/** JSON.parse, falling back to jsonrepair for model-written JSON (single quotes, trailing commas, fences, cut-off ends). Throws if unrepairable. */
export function parseLooseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return JSON.parse(jsonrepair(raw));
  }
}
