import { describe, it, expect, beforeEach } from "vitest";
import { addMemory, retrieveMemories, _resetMemoryForTests } from "../src/memory/store";

describe("memory", () => {
  beforeEach(() => _resetMemoryForTests());

  it("retrieves relevant canon", () => {
    addMemory({
      campaignId: "c1",
      kind: "canon",
      title: "Mayor",
      text: "The mayor is a doppelganger.",
    });
    addMemory({
      campaignId: "c1",
      kind: "scene_card",
      title: "Tavern",
      text: "Smoky room with a bard.",
    });
    const hits = retrieveMemories("c1", "Who is the mayor really?", 1);
    expect(hits[0].title).toBe("Mayor");
  });
});
