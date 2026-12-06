import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MediaLibraryHost } from "../src/components/media/MediaLibrary";

describe("media library", () => {
  it("puts a media button on the table", () => {
    const html = renderToStaticMarkup(
      <MediaLibraryHost campaignId="c" isDm userId="u" characters={[{ id: "h", name: "Lira" }]} />,
    );
    expect(html).toContain('data-testid="open-media-library"');
    expect(html).toContain("Media");
  });
});
