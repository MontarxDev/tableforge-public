import { randomUUID } from "node:crypto";
import { cosine, embedText } from "./embeddings.js";

export type MemoryKind = "scene_card" | "canon" | "summary" | "event_snippet";

export type MemoryItem = {
  id: string;
  campaignId: string;
  kind: MemoryKind;
  title: string;
  text: string;
  embedding: number[];
  createdAt: string;
};

const items: MemoryItem[] = [];

export function addMemory(input: {
  campaignId: string;
  kind: MemoryKind;
  title: string;
  text: string;
}): MemoryItem {
  const item: MemoryItem = {
    id: randomUUID(),
    campaignId: input.campaignId,
    kind: input.kind,
    title: input.title,
    text: input.text,
    embedding: embedText(`${input.title}\n${input.text}`),
    createdAt: new Date().toISOString(),
  };
  items.push(item);
  return item;
}

export function retrieveMemories(campaignId: string, query: string, topK = 3): MemoryItem[] {
  const q = embedText(query);
  return items
    .filter((i) => i.campaignId === campaignId)
    .map((i) => ({ i, score: cosine(q, i.embedding) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, topK)
    .map((x) => x.i);
}

export function listMemories(campaignId: string, kind?: MemoryKind) {
  return items.filter((i) => i.campaignId === campaignId && (!kind || i.kind === kind));
}

export function _resetMemoryForTests() {
  items.length = 0;
}
