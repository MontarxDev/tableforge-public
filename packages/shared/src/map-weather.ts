/** Weather and time-of-day overlays for the battle map. Visuals are CSS; rain also layers the existing CC0 rain bed. */
export const MAP_WEATHER = ["clear", "rain", "fog", "snow", "nightfall"] as const;
export type MapWeather = (typeof MAP_WEATHER)[number];

export function isMapWeather(v: unknown): v is MapWeather {
  return typeof v === "string" && (MAP_WEATHER as readonly string[]).includes(v);
}

export const WEATHER_LABEL: Record<MapWeather, string> = {
  clear: "Clear",
  rain: "Rain",
  fog: "Fog",
  snow: "Snow",
  nightfall: "Nightfall",
};

/** Lighting applied when weather is nightfall (undo still restores the previous lighting). */
export const WEATHER_LIGHTING: Partial<Record<MapWeather, "night">> = { nightfall: "night" };

/** Ambience loop to layer with this weather (reuses the E pack). */
export const WEATHER_AMBIENCE: Partial<Record<MapWeather, "rain" | "wind" | null>> = {
  clear: null,
  rain: "rain",
  fog: null,
  snow: "wind",
  nightfall: null,
};
