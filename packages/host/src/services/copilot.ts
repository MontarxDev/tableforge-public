import { randomUUID } from "node:crypto";

export type SceneItem = { id: string; title: string; notes: string; done: boolean };
export type RollOverride = { id: string; expr: string; forcedTotal: number; reason: string };

const scenes = new Map<string, SceneItem[]>();
const secrets = new Map<string, string>();
const overrides = new Map<string, RollOverride[]>();
const vetoLog = new Map<string, Array<{ id: string; previousText: string; replacement: string; at: string }>>();

export function listScenes(campaignId: string) {
  return scenes.get(campaignId) ?? [];
}

export function setScenes(campaignId: string, items: Omit<SceneItem, "id">[]) {
  const next = items.map((i) => ({ ...i, id: randomUUID() }));
  scenes.set(campaignId, next);
  return next;
}

export function getSecrets(campaignId: string) {
  return secrets.get(campaignId) ?? "";
}

export function setSecrets(campaignId: string, text: string) {
  secrets.set(campaignId, text);
  return text;
}

export function addRollOverride(campaignId: string, o: Omit<RollOverride, "id">) {
  const row = { ...o, id: randomUUID() };
  const list = overrides.get(campaignId) ?? [];
  list.push(row);
  overrides.set(campaignId, list);
  return row;
}

export function consumeRollOverride(campaignId: string, expr: string): RollOverride | null {
  const list = overrides.get(campaignId) ?? [];
  const idx = list.findIndex((x) => x.expr === expr);
  if (idx < 0) return null;
  const [row] = list.splice(idx, 1);
  overrides.set(campaignId, list);
  return row;
}

export function vetoLastBeat(sessionId: string, previousText: string, replacement: string) {
  const row = { id: randomUUID(), previousText, replacement, at: new Date().toISOString() };
  const list = vetoLog.get(sessionId) ?? [];
  list.push(row);
  vetoLog.set(sessionId, list);
  return row;
}
