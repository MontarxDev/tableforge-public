import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { QrCode } from "../src/components/table/JoinCard";
import { ChatPanel } from "../src/components/ChatPanel";
import { ViewSwitcher } from "../src/components/table/ViewSwitcher";

describe("table modes UI", () => {
  it("renders an offline QR code as inline SVG", () => {
    const html = renderToStaticMarkup(<QrCode value="http://192.168.1.20:5173/j/ABC234" size={120} />);
    expect(html).toMatch(/^<svg class="qr" width="120" height="120" viewBox="0 0 (\d+) \1"/);
    expect(html).toMatch(/<path d="M\d+,\d+h1v1h-1z/);
    expect(html).toContain('aria-label="QR code for http://192.168.1.20:5173/j/ABC234"');
  });

  it("chat shows other players by character name and table log lines", () => {
    const html = renderToStaticMarkup(
      <ChatPanel
        items={[
          { role: "player", text: "I search", mine: true },
          { role: "player", text: "I help", mine: false, who: "Brannoc" },
          { role: "table", text: "Brannoc rolls Athletics check: 17" },
          { role: "assistant", text: "The gallery creaks." },
        ]}
        onSend={async () => {}}
      />,
    );
    expect(html).toContain("<strong>You</strong>");
    expect(html).toContain("<strong>Brannoc</strong>");
    expect(html).toContain("<strong>Table</strong>");
    expect(html).toContain("Brannoc rolls Athletics check: 17");
  });

  it("view switcher marks the active screen", () => {
    const html = renderToStaticMarkup(<ViewSwitcher view="table" onView={() => {}} isDm />);
    expect(html).toMatch(/aria-checked="true"[\s\S]*Table screen/);
    expect(html).toContain("DM / Full table");
  });
});
