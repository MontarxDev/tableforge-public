import { describe, it, expect } from "vitest";
import { redact, redactString } from "./redact";
describe("redact", () => {
  it("scrubs keys, tokens and secret-named fields", () => {
    const o = redact({ headers: { authorization: "Bearer abc.def.ghi123456" }, token: "zzz", sessionSecret: "s", nested: [{ apiKey: "k" }], ok: "hello", n: 3, text: "use xai-ABCDEFGHIJKLMNOP and ghp_abcdefghijklmnopqrstuvwxyz1234 then ?token=abc123&x=1" });
    expect(o.headers.authorization).toBe("[REDACTED]");
    expect(o.token).toBe("[REDACTED]");
    expect(o.sessionSecret).toBe("[REDACTED]");
    expect((o.nested[0] as any).apiKey).toBe("[REDACTED]");
    expect(o.ok).toBe("hello");
    expect(o.text).not.toMatch(/ABCDEFGHIJ|abcdefghijklmnop|abc123/);
    expect(redactString("join tf1_abcdefgh1234 now; password=hunter22")).toBe("join tf1_[REDACTED] now; password=[REDACTED]");
    expect(redactString("eyJhbGciOiJIUzI1.eyJ1c2VySWQiOiJ4.sig_abcdef")).toBe("[REDACTED_JWT]");
  });
});
