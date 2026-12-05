import { summarizeAdventure, type Adventure, type AdventureSummary } from "@tableforge/shared";
import { CANDLETHIEVES } from "./candlethieves";
import { ASHFALL_WATCH } from "./ashfall-watch";
import { MASKS_OF_VARROWS_BEND } from "./masks-of-varrows-bend";
import { TUTORIAL_ADVENTURE } from "./tutorial";

/** Original starter adventures (SRD monsters/items only), ordered by level. */
export const ADVENTURES: Adventure[] = [CANDLETHIEVES, ASHFALL_WATCH, MASKS_OF_VARROWS_BEND];

/** Scripted adventures (the first-time tutorial): loadable by id, never listed in the picker. */
const SCRIPTED: Adventure[] = [TUTORIAL_ADVENTURE];

export const adventureById = (id: string | null | undefined): Adventure | null => ADVENTURES.find((a) => a.id === id) ?? SCRIPTED.find((a) => a.id === id) ?? null;

export const adventureSummaries = (): AdventureSummary[] => ADVENTURES.map(summarizeAdventure);
