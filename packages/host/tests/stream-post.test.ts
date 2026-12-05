import { describe, it, expect, afterEach } from "vitest";
import { createTestApp, registerUser, createCampaign } from "./helpers/app";

/** Cloudflare quick tunnels buffer GET event streams; the client reads the table stream over POST. */
const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
});

async function firstChunk(res: Response): Promise<string> {
  const reader = res.body!.getReader();
  const { value } = await reader.read();
  await reader.cancel();
  return new TextDecoder().decode(value);
}

describe("table stream over POST", () => {
  it("streams hello with the token in the Authorization header", async () => {
    const t = createTestApp();
    cleanups.push(t.cleanup);
    const dm = await registerUser(t.app, { displayName: "DM" });
    const campaign = await createCampaign(t.app, dm.token, { catalogId: "dnd.srd521.ccby.v1" });
    const res = await t.app.request(`/api/campaigns/${campaign.id}/stream`, { method: "POST", headers: { authorization: `Bearer ${dm.token}`, accept: "text/event-stream" } });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/text\/event-stream/);
    const text = await firstChunk(res);
    expect(text).toContain("event: hello");
    expect(text).toContain(campaign.id);
  });

  it("refuses a missing token and a non-member, same as GET", async () => {
    const t = createTestApp();
    cleanups.push(t.cleanup);
    const dm = await registerUser(t.app, { displayName: "DM" });
    const outsider = await registerUser(t.app, { displayName: "Eve" });
    const campaign = await createCampaign(t.app, dm.token, { catalogId: "dnd.srd521.ccby.v1" });
    expect((await t.app.request(`/api/campaigns/${campaign.id}/stream`, { method: "POST" })).status).toBe(401);
    expect((await t.app.request(`/api/campaigns/${campaign.id}/stream`, { method: "POST", headers: { authorization: `Bearer ${outsider.token}` } })).status).toBe(403);
    // GET (EventSource fallback) still works with the query token.
    const get = await t.app.request(`/api/campaigns/${campaign.id}/stream?token=${encodeURIComponent(dm.token)}`);
    expect(get.status).toBe(200);
    expect(await firstChunk(get)).toContain("event: hello");
  });
});
