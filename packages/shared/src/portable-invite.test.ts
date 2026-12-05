import { describe, expect, it } from "vitest";
import {
  encodeHttpsJoinUrl,
  encodePortableInvite,
  encodeTableforgeScheme,
  inviteJoinHref,
  isPrivateOrLocalHost,
  normalizeInviteHost,
  parsePortableInvite,
} from "./portable-invite";

describe("portable invite", () => {
  const code = "AB23CD";
  const tunnel = "https://random-words-1234.trycloudflare.com";

  it("keeps a pre-scheme LAN token on http", () => {
    const payload = Buffer.from("192.168.1.20:8443", "utf8").toString("base64url");
    expect(parsePortableInvite(`tf1_${code}_${payload}`).origin).toBe("http://192.168.1.20:8443");
  });

  it("round-trips an https LAN host as a tf1_ token", () => {
    const token = encodePortableInvite(code, "https://192.168.1.20:8443");
    expect(parsePortableInvite(token).origin).toBe("https://192.168.1.20:8443");
  });

  it("round-trips tunnel host as tf1_ token", () => {
    const token = encodePortableInvite(code, tunnel);
    expect(token).toMatch(/^tf1_AB23CD_[A-Za-z0-9_-]+$/);
    expect(token.length).toBeLessThan(80);
    const parsed = parsePortableInvite(token);
    expect(parsed).toEqual({ code, origin: tunnel, path: "" });
    expect(inviteJoinHref(parsed)).toBe(`${tunnel}/j/${code}`);
  });

  it("round-trips LAN host with port (http)", () => {
    const lan = "http://10.1.2.182:8787";
    const token = encodePortableInvite(code, lan);
    const parsed = parsePortableInvite(token);
    expect(parsed.origin).toBe(lan);
    expect(parsed.code).toBe(code);
  });

  it("parses HTTPS /j/CODE urls", () => {
    expect(parsePortableInvite(`${tunnel}/j/${code}`)).toEqual({ code, origin: tunnel, path: "" });
    expect(parsePortableInvite(`${tunnel}/j/${code.toLowerCase()}/`)).toEqual({ code, origin: tunnel, path: "" });
  });

  it("parses tableforge:// scheme", () => {
    const link = encodeTableforgeScheme(code, tunnel);
    expect(link).toContain("tableforge://join?");
    expect(parsePortableInvite(link)).toEqual({ code, origin: tunnel, path: "" });
    const lan = encodeTableforgeScheme(code, "http://192.168.1.10:8787");
    expect(parsePortableInvite(lan).origin).toBe("http://192.168.1.10:8787");
  });

  it("accepts bare codes", () => {
    expect(parsePortableInvite("XY9K2M")).toEqual({ code: "XY9K2M", origin: null, path: "" });
  });

  it("encodeHttpsJoinUrl matches QR target", () => {
    expect(encodeHttpsJoinUrl(code, tunnel)).toBe(`${tunnel}/j/${code}`);
  });

  it("rejects garbage", () => {
    expect(() => parsePortableInvite("")).toThrow();
    expect(() => parsePortableInvite("not-an-invite")).toThrow();
    expect(() => encodePortableInvite("!!", tunnel)).toThrow();
  });

  it("normalizes bare hostnames to https", () => {
    expect(normalizeInviteHost("foo.trycloudflare.com").origin).toBe("https://foo.trycloudflare.com");
    expect(normalizeInviteHost("10.0.0.5:8787").origin).toBe("http://10.0.0.5:8787");
  });

  it("isPrivateOrLocalHost", () => {
    expect(isPrivateOrLocalHost("10.1.2.182")).toBe(true);
    expect(isPrivateOrLocalHost("foo.trycloudflare.com")).toBe(false);
  });

  it("ignores whitespace when pasting", () => {
    const token = encodePortableInvite(code, tunnel);
    expect(parsePortableInvite(`  ${token}  \n`)).toEqual({ code, origin: tunnel, path: "" });
  });
});
