import { describe, expect, it } from "vitest";
import {
  DM_ONLY_NPC,
  PLAYER_MEDIA,
  defaultUse,
  resolveUpload,
  usesFor,
} from "../src/library";

const PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0,
]);

function bytes(text: string, extra = 0): Uint8Array {
  const head = new TextEncoder().encode(text);
  const out = new Uint8Array(head.length + extra);
  out.set(head);
  return out;
}

describe("media library file rules", () => {
  it("sniffs pictures, sounds, video, and PDF from the bytes", () => {
    expect(resolveUpload({ bytes: PNG, filename: "backdrop.png", who: "dm" })).toMatchObject({ kind: "image", mime: "image/png", use: "scene" });
    expect(resolveUpload({ bytes: bytes("GIF89a"), filename: "x.gif", who: "dm" }).kind).toBe("image");
    expect(resolveUpload({ bytes: bytes("<svg xmlns='http://www.w3.org/2000/svg'></svg>"), filename: "mark.svg", who: "dm" })).toMatchObject({ mime: "image/svg+xml" });
    expect(resolveUpload({ bytes: bytes("RIFF....WAVEfmt "), filename: "tavern.wav", who: "dm" })).toMatchObject({ kind: "audio", mime: "audio/wav", use: "music" });
    expect(resolveUpload({ bytes: bytes("OggS"), filename: "rain.ogg", who: "dm" })).toMatchObject({ kind: "audio", use: "ambiance" });
    expect(resolveUpload({ bytes: bytes("fLaC"), filename: "theme.flac", who: "dm" })).toMatchObject({ kind: "audio" });
    expect(resolveUpload({ bytes: bytes("ID3"), filename: "song.mp3", who: "dm" })).toMatchObject({ kind: "audio", mime: "audio/mpeg" });
    expect(resolveUpload({ bytes: Uint8Array.from([0xff, 0xfb, 0x90, 0x00]), filename: "hit.mp3", who: "dm" })).toMatchObject({ use: "sfx" });
    expect(resolveUpload({ bytes: bytes("%PDF-1.4"), filename: "letter.pdf", who: "dm" })).toMatchObject({ kind: "pdf", use: "document" });
    expect(resolveUpload({ bytes: bytes("....ftypisom"), filename: "clip.mp4", who: "dm" })).toMatchObject({ kind: "video", mime: "video/mp4" });
  });

  it("picks a sensible use from the file name", () => {
    expect(defaultUse("image", "hero-portrait.png", "dm")).toBe("portrait");
    expect(defaultUse("image", "goblin-token.png", "dm")).toBe("token");
    expect(defaultUse("image", "cellar-map.jpg", "dm")).toBe("map");
    expect(defaultUse("image", "note-handout.png", "dm")).toBe("handout");
    expect(defaultUse("image", "tavern.webp", "dm")).toBe("scene");
    expect(defaultUse("audio", "boss-fight.ogg", "dm")).toBe("music");
    expect(defaultUse("audio", "sword-sfx.wav", "dm")).toBe("sfx");
    expect(defaultUse("image", "anything.png", "player")).toBe("portrait");
  });

  it("lets a player add only their own portrait", () => {
    expect(resolveUpload({ bytes: PNG, filename: "me.png", who: "player" })).toMatchObject({ use: "portrait" });
    expect(resolveUpload({ bytes: PNG, filename: "goblin-token.png", who: "player", requestedUse: "token" })).toEqual({ error: DM_ONLY_NPC });
    expect(resolveUpload({ bytes: bytes("RIFF....WAVEfmt "), filename: "song.wav", who: "player" })).toEqual({ error: PLAYER_MEDIA });
  });

  it("says what is wrong with an empty, unsafe, unknown, or huge file", () => {
    expect(resolveUpload({ bytes: new Uint8Array(), filename: "x.png", who: "dm" }).error).toMatch(/empty/i);
    expect(resolveUpload({ bytes: bytes("not a picture"), filename: "notes.txt", who: "dm" }).error).toMatch(/PNG, JPG/);
    expect(resolveUpload({ bytes: bytes("<svg><script>alert(1)</script></svg>"), filename: "bad.svg", who: "dm" }).error).toMatch(/script/i);
    const huge = new Uint8Array(12 * 1024 * 1024 + 1);
    huge.set(PNG);
    expect(resolveUpload({ bytes: huge, filename: "big.png", who: "dm" }).error).toMatch(/too big/i);
    expect(usesFor("audio").map((u) => u.id)).toEqual(["music", "ambiance", "sfx"]);
  });
});
