import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";

/** Screenshots. TF_E2E_ARTIFACTS overrides; otherwise e2e/artifacts (gitignored). Created if missing. */
const artifactsDir = process.env.TF_E2E_ARTIFACTS || path.join(__dirname, "artifacts");
fs.mkdirSync(artifactsDir, { recursive: true });

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

function wav(): Buffer {
  const samples = 8000;
  const data = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) data.writeInt16LE((Math.sin((2 * Math.PI * 440 * i) / 8000) * 8000) | 0, i * 2);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(8000, 24);
  header.writeUInt32LE(16000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

test("uploads a picture and a sound, assigns them, plays the sound, and keeps them after reload", async ({ page, request }) => {
  const dir = test.info().outputPath("samples");
  fs.mkdirSync(dir, { recursive: true });
  const png = path.join(dir, "lira-portrait.png");
  const wavPath = path.join(dir, "tavern-band.wav");
  const txt = path.join(dir, "notes.txt");
  fs.writeFileSync(png, PNG);
  fs.writeFileSync(wavPath, wav());
  fs.writeFileSync(txt, "not a picture");

  const email = `e2e-${Date.now()}@table.test`;
  const reg = await request.post("/api/auth/register", { data: { email, password: "password123", displayName: "DM" } });
  expect(reg.ok()).toBeTruthy();
  const { token } = await reg.json();
  const auth = { authorization: `Bearer ${token}` };
  const camp = await request.post("/api/campaigns", {
    headers: auth,
    data: { name: "Library table", catalogId: "dnd.srd51.ccby.v1", dmMode: "ai_alone" },
  });
  expect(camp.ok()).toBeTruthy();
  const campaign = await camp.json();
  const ch = await request.post(`/api/campaigns/${campaign.id}/characters`, {
    headers: auth,
    data: { name: "Lira", classSlug: "fighter", level: 1, maxHp: 10, currentHp: 10, ac: 14, abilities: { str: 15 } },
  });
  expect(ch.ok()).toBeTruthy();

  await page.addInitScript((t) => localStorage.setItem("tf_token", t), token);
  await page.goto(`/?c=${encodeURIComponent(campaign.id)}`);
  await page.getByTestId("open-media-library").click();
  await expect(page.getByTestId("media-library")).toBeVisible();

  await page.getByTestId("media-file").setInputFiles([png, wavPath, txt]);
  await expect(page.getByRole("textbox", { name: "Name of lira-portrait.png" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Name of tavern-band.wav" })).toBeVisible();
  await expect(page.getByTestId("media-error")).toContainText("notes.txt");
  await expect(page.getByTestId("media-error")).toContainText("PNG, JPG");

  const img = page.getByRole("img", { name: "lira-portrait.png" });
  await expect.poll(async () => img.evaluate((el: HTMLImageElement) => (el.complete ? el.naturalWidth : 0))).toBeGreaterThan(0);

  await expect(page.getByTestId("portrait-character").locator("option", { hasText: "Lira" })).toHaveCount(1);
  await page.getByTestId("set-portrait").click();
  await expect(page.getByText("Portrait for Lira")).toBeVisible();

  await page.getByTestId("mood-tavern").click();
  await expect(page.getByText("Tavern music")).toBeVisible();

  const audio = page.getByTestId("media-audio");
  await audio.evaluate(async (el: HTMLAudioElement) => {
    await el.play();
  });
  await expect.poll(async () => audio.evaluate((el: HTMLAudioElement) => el.paused)).toBe(false);
  await expect.poll(async () => audio.evaluate((el: HTMLAudioElement) => el.currentTime)).toBeGreaterThan(0);

  await page.screenshot({ path: path.join(artifactsDir, "media-library.png"), fullPage: false });

  await page.reload();
  await page.getByTestId("open-media-library").click();
  await expect(page.getByRole("textbox", { name: "Name of lira-portrait.png" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Name of tavern-band.wav" })).toBeVisible();
  await expect(page.getByText("Portrait for Lira")).toBeVisible();
  await expect(page.getByText("Tavern music")).toBeVisible();

  const folder = path.join(dir, "pack");
  fs.mkdirSync(folder, { recursive: true });
  fs.copyFileSync(png, path.join(folder, "cellar-map.png"));
  await page.getByTestId("media-folder").setInputFiles(folder);
  await expect(page.getByRole("textbox", { name: "Name of cellar-map.png" })).toBeVisible();

  await page.getByTestId("media-search").fill("tavern");
  await expect(page.getByRole("textbox", { name: "Name of tavern-band.wav" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Name of lira-portrait.png" })).toHaveCount(0);
  await page.getByTestId("media-search").fill("");

  await page.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const file = new File([bytes], "goblin-token.png", { type: "image/png" });
    const dt = new DataTransfer();
    dt.items.add(file);
    window.dispatchEvent(new DragEvent("dragenter", { bubbles: true, cancelable: true, dataTransfer: dt }));
  }, PNG.toString("base64"));
  await expect(page.getByTestId("media-drop-overlay")).toBeVisible();
  await page.screenshot({ path: path.join(artifactsDir, "media-drop.png"), fullPage: false });
  await page.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const file = new File([bytes], "goblin-token.png", { type: "image/png" });
    const dt = new DataTransfer();
    dt.items.add(file);
    window.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
  }, PNG.toString("base64"));
  await expect(page.getByRole("textbox", { name: "Name of goblin-token.png" })).toBeVisible();

  await page.setViewportSize({ width: 2200, height: 1000 });
  await page.screenshot({ path: path.join(artifactsDir, "media-ultrawide.png"), fullPage: false });
});
