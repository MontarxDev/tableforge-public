import { describe, expect, it } from "vitest";
import { encodePortableInvite, parsePortableInvite } from "@tableforge/shared";

describe("client uses shared portable invite", () => {
  it("encodes for remote copy path", () => {
    const t = encodePortableInvite("AB23CD", "https://abc.trycloudflare.com");
    expect(parsePortableInvite(t).origin).toBe("https://abc.trycloudflare.com");
  });

  it("keeps https on a LAN origin", () => {
    const t = encodePortableInvite("AB23CD", "https://192.168.1.20:8443");
    expect(parsePortableInvite(t).origin).toBe("https://192.168.1.20:8443");
  });
});
