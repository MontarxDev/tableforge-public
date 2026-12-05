import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ChatPanel } from "../src/components/ChatPanel";
import { CombatLog } from "../src/components/combat/CombatLog";
import { ActionDock } from "../src/components/battlemap/AimLayer";
import { helpAimProfile, shoveAimProfile, type BattleMap, type MapToken } from "@tableforge/shared";
import { digitHotkeyIndex, isEditableHotkeyTarget, isSpaceHotkey } from "../src/components/ui/hotkeys";

const styles = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
const clogCss = readFileSync(new URL("../src/components/combat/combat-log.css", import.meta.url), "utf8");
const mapSrc = readFileSync(new URL("../src/components/battlemap/BattleMap.tsx", import.meta.url), "utf8");
const dockSrc = readFileSync(new URL("../src/components/battlemap/AimLayer.tsx", import.meta.url), "utf8");

describe("Gilded Tome narration, log and hotbar keys", () => {
  it("sets DM lines on parchment with a drop cap and a Dungeon Master header", () => {
    const html = renderToStaticMarkup(createElement(ChatPanel, { items: [{ role: "assistant", text: "The tavern is quiet." }], onSend: async () => {} }));
    expect(html).toContain("The Dungeon Master");
    expect(html).toContain("narr-voice");
    expect(styles).toMatch(/--tf-surface-parchment/);
    expect(styles).toMatch(/narr-voice::first-letter/);
  });

  it("numbers suggestion choices and styles player lines as log entries", () => {
    const html = renderToStaticMarkup(createElement(ChatPanel, { items: [], onSend: async () => {} }));
    expect(html).toContain("data-testid=\"chat-choices\"");
    expect(html).toContain("1.");
    expect(html).toContain("Look around carefully");
    expect(styles).toMatch(/\.chat-choice/);
    expect(styles).toMatch(/\.bubble\.player/);
  });

  it("keeps the combat log filters and italicizes misses", () => {
    const html = renderToStaticMarkup(createElement(CombatLog, { events: [] }));
    expect(html).toContain("data-testid=\"combat-log\"");
    expect(html).toContain("clog-filter-all");
    expect(clogCss).toMatch(/letter-spacing: 0\.16em; text-transform: uppercase/);
    expect(clogCss).toMatch(/\.clog-tag\.miss/); expect(clogCss).toMatch(/font-style: italic/);
  });

  it("binds number keys 1–0 to hotbar slots and Space to End Turn", () => {
    const token = { id: "t1", name: "Mira", kind: "pc", x: 2, y: 2, size: 1, speedFt: 30 } as MapToken;
    const map = { id: "m", campaignId: "c", cols: 10, rows: 10, tiles: Array.from({ length: 10 }, () => ".".repeat(10)), tokens: [token], templates: [], fog: { enabled: false, revealed: [] }, version: 1 } as unknown as BattleMap;
    const resources = { speedFt: 30, leftFt: 30, dashFt: 0, movedFt: 0, action: { left: 1, max: 1 }, bonus: { left: 1, max: 1 }, reaction: { left: 1, max: 1 }, slots: [], ac: 16, jump: { runLongFt: 16, standLongFt: 8, runHighFt: 5, standHighFt: 2 } };
    const actions = { characterId: "c1", name: "Mira", tokenId: "t1", weapons: [], spells: [], utilities: [shoveAimProfile({ edition: "2024", saveDc: 14 }), helpAimProfile()], resources, mode: "classic" as const, edition: "2024" as const };
    const html = renderToStaticMarkup(createElement(ActionDock, { map, token, actions: actions as any, aim: null, setAim: () => {}, planning: false, onConfirm: () => {}, onDash: () => {}, busy: false }));
    expect(html).toContain("data-hotbar-key=\"1\"");
    expect(html).toContain("data-hotbar-key=\"5\"");
    expect(dockSrc).toMatch(/digitHotkeyIndex/);
    expect(mapSrc).toMatch(/isSpaceHotkey/);
    expect(mapSrc).toMatch(/data-testid="end-turn"/);
    const e = { key: "1", altKey: false, ctrlKey: false, metaKey: false } as KeyboardEvent;
    expect(digitHotkeyIndex(e)).toBe(0);
    expect(digitHotkeyIndex({ ...e, key: "0" } as KeyboardEvent)).toBe(9);
    expect(isSpaceHotkey({ key: " ", code: "Space", altKey: false, ctrlKey: false, metaKey: false, shiftKey: false } as KeyboardEvent)).toBe(true);
    expect(isEditableHotkeyTarget({ tagName: "INPUT", isContentEditable: false } as unknown as EventTarget)).toBe(true);
  });
});
