import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ChatPanel } from "../src/components/ChatPanel";
import { withoutSpokenLead } from "../src/audio/useTableAudio";

describe("streamed narration", () => {
  it("renders a typing bubble with a caret and hides the thinking dots", () => {
    const html = renderToStaticMarkup(<ChatPanel items={[{ role: "assistant", text: "Rain drums on the", id: "stream:1", streaming: true }]} onSend={async () => {}} busy />);
    expect(html).toContain("Rain drums on the");
    expect(html).toContain("stream-caret");
    expect(html).not.toContain("typing-dots");
  });

  it("drops the already-spoken lead sentence from the final segments", () => {
    const segs = [{ kind: "narration", text: "Thunder rolls over Brindle Ford. The room falls quiet." }, { kind: "npc", npcId: "m", name: "Marta", text: "Candles again?" }];
    expect(withoutSpokenLead(segs, "Thunder rolls over Brindle Ford.")).toEqual([{ kind: "narration", text: "The room falls quiet." }, segs[1]]);
    expect(withoutSpokenLead([{ kind: "narration", text: "Thunder rolls over Brindle Ford." }, segs[1]], "Thunder rolls over Brindle Ford.")).toEqual([segs[1]]);
    // rewritten reply: speak it all again
    expect(withoutSpokenLead(segs, "Lightning splits the sky.")).toBeNull();
  });
});
