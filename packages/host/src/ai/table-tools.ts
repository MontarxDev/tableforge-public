import { duplicateFightAward } from "../services/auto-victory.js";
import { activeCombat } from "../routes/table.js";
import type { ToolContext, ToolResult } from "./tools.js";
import { listCharactersForCampaign } from "../services/characters.js";
import { awardXp, grantLevels, LevelUpError } from "../services/progression.js";
import { publish } from "../services/realtime.js";
import { closeShopsByName, openShop, ShopError } from "../services/shops.js";
import { awardLoot, generateLoot, LootError, resolveItems } from "../services/loot.js";
import { getCampaign } from "../services/campaigns.js";
import { createHandout, HandoutError } from "../services/handouts.js";
import { formatPurse, SHOP_TYPES, RARITIES } from "@tableforge/shared";

/**
 * AI DM tools for table economy and growth: XP / milestone levels (more join here: shops, loot, handouts).
 * Kept apart from the core rules tools; tools.ts only aggregates and dispatches.
 */

const AWARD_XP = {
  type: "function",
  function: {
    name: "award_xp",
    description:
      "Award experience points after a fight, a solved problem or a major story beat. Default: every party member gets the amount; split:true divides it. Use the SRD XP values of defeated monsters (lookup_monster) when the party wins a fight. Only levels the party up when the table uses XP advancement.",
    parameters: {
      type: "object",
      properties: {
        amount: { type: "integer", description: "XP to award (each, or in total with split)" },
        split: { type: "boolean", description: "true: divide the amount evenly among the recipients" },
        character_names: { type: "array", items: { type: "string" }, description: "Only these characters (default: whole party)" },
        reason: { type: "string", description: "Short reason shown to the table, e.g. 'Defeated the ogre'" },
      },
      required: ["amount"],
    },
  },
} as const;

const GRANT_LEVEL = {
  type: "function",
  function: {
    name: "grant_level",
    description:
      "Milestone advancement: the party (or named characters) can level up after a major story milestone. Players finish the level-up themselves on their phones (hit points, features, subclass, feats, spells). Use sparingly: at the end of an adventure chapter, not after every fight.",
    parameters: {
      type: "object",
      properties: {
        character_names: { type: "array", items: { type: "string" }, description: "Only these characters (default: whole party)" },
        levels: { type: "integer", description: "Levels to grant (default 1)" },
        reason: { type: "string", description: "The milestone, e.g. 'Freed the village from the cult'" },
      },
      required: [],
    },
  },
} as const;

const OPEN_SHOP = {
  type: "function",
  function: {
    name: "open_shop",
    description:
      "CALL WHEN a player wants to buy, sell or trade, asks for a merchant, or the party walks into a shop, smithy, apothecary, magic dealer or tavern — call it in that same reply, before narrating the shopkeeper. type is REQUIRED and must be exactly one of: general, blacksmith (smithy/forge/armorer), alchemist (apothecary/herbs/potions), magic, tavern (inn/food/lodging). Example: {\"type\":\"magic\",\"name\":\"The Brass Owl\",\"keeper\":\"Ysolde, nervous half-elf enchanter\",\"settlement\":\"Harrowgate\"}. Players then browse, buy, sell and haggle on their phones with SRD prices; don't list prices in narration. close:true closes the named shop when the party leaves.",
    parameters: {
      type: "object",
      properties: {
        type: { type: "string", enum: [...SHOP_TYPES], description: "general | blacksmith (weapons & armor) | alchemist (potions, herbs) | magic (magic items, rarity-limited) | tavern (food, drink, lodging)" },
        name: { type: "string", description: "Shop name, e.g. 'Coldiron Forge'" },
        keeper: { type: "string", description: "Shopkeeper name and a few words, e.g. 'Tamsin, broad-shouldered smith'" },
        rarity_max: { type: "string", enum: [...RARITIES], description: "Magic shops only: the rarest item on sale (default uncommon)" },
        price_mod: { type: "number", description: "Price multiplier, 1 = SRD price (e.g. 1.2 in a remote outpost)" },
        settlement: { type: "string", description: "Town or faction the shop belongs to — the party's reputation there moves prices" },
        close: { type: "boolean", description: "true: close the shop with this name instead of opening" },
      },
      required: ["type"],
    },
  },
} as const;

const AWARD_LOOT = {
  type: "function",
  function: {
    name: "award_loot",
    description:
      "CALL WHEN the party searches defeated foes, a camp, a chest or a lair for valuables — don't invent coins in narration. kind individual (pocket change of the foes, their CR) or hoard (a trove; CR of the area). Example: {\"kind\":\"hoard\",\"cr\":4,\"source\":\"the barrow wight\"}. Rolls on the Tableforge treasure tables (SRD prices, SRD magic items) unless you name specific SRD items. The loot appears as a card the players divide on their phones; narrate what they find, the card shows the exact contents.",
    parameters: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["individual", "hoard"], description: "individual = pocket change of defeated foes; hoard = a treasure trove" },
        cr: { type: "number", description: "Challenge rating of the defeated creature(s) or of the hoard's guardian" },
        source: { type: "string", description: "Where it came from, e.g. 'the bandit captain' or 'the dragon's lair'" },
        items: { type: "array", items: { type: "string" }, description: "Optional: specific SRD item names to include (instead of rolling items)" },
        gp: { type: "integer", description: "Optional: exact gold pieces instead of rolling coins" },
        max_rarity: { type: "string", enum: [...RARITIES], description: "Cap on magic item rarity (default by CR)" },
      },
      required: ["kind", "cr"],
    },
  },
} as const;

const GIVE_HANDOUT = {
  type: "function",
  function: {
    name: "give_handout",
    description:
      "Hand the players something to read or hold: a letter, note, decree or journal page (kind letter, written in-world, first person, with a signature), or an SRD item card (kind item). It appears with a reveal on their phones and stays in their Journal under Handouts. Private by default when you name characters (only they see it): use that for secrets, e.g. a note slipped to the rogue. Don't paste the letter into your narration; mention that it arrives.",
    parameters: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["letter", "item"], description: "letter = written text; item = an SRD item card" },
        title: { type: "string", description: "Short title, e.g. 'A sealed letter from the Baron'" },
        body: { type: "string", description: "Letter: the full in-world text (a few short paragraphs)" },
        signature: { type: "string", description: "Letter: who signed it (or a mark), e.g. '— M.'" },
        item_name: { type: "string", description: "Item card: the SRD item's name" },
        give_item: { type: "boolean", description: "Item card: also put the item in the recipients' packs" },
        character_names: { type: "array", items: { type: "string" }, description: "Only these characters (private). Omit for the whole table." },
      },
      required: ["kind", "title"],
    },
  },
} as const;

export const TABLE_TOOLS = [AWARD_XP, GRANT_LEVEL, OPEN_SHOP, AWARD_LOOT, GIVE_HANDOUT] as const;
export const TABLE_TOOL_NAMES = new Set<string>(TABLE_TOOLS.map((t) => t.function.name));

function pick(ctx: ToolContext, names: unknown) {
  const party = listCharactersForCampaign(ctx.db!, ctx.campaignId);
  const list = Array.isArray(names) ? names.filter((n): n is string => typeof n === "string" && n.trim().length > 0) : [];
  if (!list.length) return { chars: party, missing: [] as string[] };
  const norm = (s: string) => s.trim().toLowerCase();
  const chars = party.filter((c) => list.some((n) => norm(c.name) === norm(n) || norm(c.name).split(/\s+/)[0] === norm(n)));
  const missing = list.filter((n) => !party.some((c) => norm(c.name) === norm(n) || norm(c.name).split(/\s+/)[0] === norm(n)));
  return { chars, missing };
}

export async function executeTableTool(name: string, args: unknown, ctx: ToolContext): Promise<ToolResult> {
  if (!ctx.db) return { ok: false, error: "not available at this table" };
  const a = (args ?? {}) as any;
  try {
    if (name === "award_xp") {
      const dup = duplicateFightAward(ctx.campaignId, typeof a.reason === "string" ? a.reason : undefined, Boolean(activeCombat(ctx.campaignId)));
      if (dup) return { ok: false, error: dup };
      const { chars, missing } = pick(ctx, a.character_names);
      if (!chars.length) return { ok: false, error: missing.length ? `No party member named ${missing.join(", ")}` : "No characters at the table" };
      const out = awardXp(ctx.db, ctx.campaignId, { amount: Number(a.amount), split: Boolean(a.split), reason: typeof a.reason === "string" ? a.reason.slice(0, 120) : undefined, characterIds: chars.map((c) => c.id), userId: ctx.userId, sessionId: ctx.sessionId });
      publish(ctx.campaignId, { type: "character", characterId: null, reason: "xp" });
      return { ok: true, data: { each: out.each, characters: out.characters, text: out.text, missing } };
    }
    if (name === "grant_level") {
      const { chars, missing } = pick(ctx, a.character_names);
      if (!chars.length) return { ok: false, error: missing.length ? `No party member named ${missing.join(", ")}` : "No characters at the table" };
      const done: string[] = [];
      for (const ch of chars) {
        try {
          const r = grantLevels(ctx.db, ch.id, Number(a.levels ?? 1), { userId: ctx.userId, sessionId: ctx.sessionId, reason: typeof a.reason === "string" ? a.reason.slice(0, 120) : undefined });
          done.push(r.text);
          publish(ctx.campaignId, { type: "character", characterId: ch.id, reason: "level" });
        } catch (e: any) {
          done.push(`${ch.name}: ${e instanceof LevelUpError ? e.errors[0] : e.message}`);
        }
      }
      return { ok: true, data: { granted: done, missing, note: "Players finish their level-up in the wizard on their phones; narrate the moment, don't pick their options." } };
    }
    if (name === "open_shop") {
      if (!ctx.registry) return { ok: false, error: "catalog not available" };
      if (a.close) {
        const n = closeShopsByName(ctx.db, ctx.campaignId, String(a.name ?? ""), { userId: ctx.userId, sessionId: ctx.sessionId });
        return n ? { ok: true, data: { closed: n } } : { ok: false, error: "No open shop by that name" };
      }
      const s = openShop(ctx.db, ctx.registry, ctx.campaignId, { type: String(a.type), name: a.name, keeper: a.keeper, rarityMax: a.rarity_max, priceMod: a.price_mod, settlement: typeof a.settlement === "string" ? a.settlement : null, userId: ctx.userId, sessionId: ctx.sessionId, announce: true });
      publish(ctx.campaignId, { type: "character", characterId: null, reason: "shop" });
      return { ok: true, data: { shop: s.name, type: s.type, items_on_sale: s.stock.length, sample: s.stock.slice(0, 8).map((i) => i.name), note: "Players see the full stock and prices on their phones. Roleplay the shopkeeper; haggling is a Persuasion roll they make from the shop." } };
    }
    if (name === "award_loot") {
      if (!ctx.registry) return { ok: false, error: "catalog not available" };
      const campaign = getCampaign(ctx.db, ctx.campaignId);
      if (!campaign) return { ok: false, error: "no campaign" };
      const kind = a.kind === "hoard" ? "hoard" : "individual";
      const roll = generateLoot(ctx.db, ctx.registry, ctx.campaignId, { kind, cr: Number(a.cr) || 0, maxRarity: a.max_rarity });
      let items = roll.items;
      const names = Array.isArray(a.items) ? a.items.filter((x: unknown) => typeof x === "string" && x.trim()).slice(0, 10) : [];
      let missing: string[] = [];
      if (names.length) {
        const r = resolveItems(ctx.registry, campaign.catalogId, names);
        missing = r.missing;
        items = [...roll.items.filter((i) => i.category === "treasure"), ...r.items];
      }
      const coins = Number.isFinite(Number(a.gp)) && a.gp != null ? { gp: Math.max(0, Math.floor(Number(a.gp))) } : roll.coins;
      const pile = awardLoot(ctx.db, ctx.registry, ctx.campaignId, { source: typeof a.source === "string" ? a.source : undefined, table: names.length ? "DM pick" : roll.table, coins, items, userId: ctx.userId, sessionId: ctx.sessionId });
      return { ok: true, data: { coins: formatPurse(pile.coins), items: pile.items.map((i) => `${i.qty > 1 ? `${i.qty} × ` : ""}${i.name}${i.rarity ? ` (${i.rarity})` : ""}`), missing, note: "The loot card is on the players' phones; describe the find, they divide it themselves. Magic items arrive UNIDENTIFIED: describe how they look and feel, never their name, until a short rest with them or Identify." } };
    }
    if (name === "give_handout") {
      if (!ctx.registry) return { ok: false, error: "catalog not available" };
      const campaign = getCampaign(ctx.db, ctx.campaignId);
      if (!campaign) return { ok: false, error: "no campaign" };
      const names = Array.isArray(a.character_names) ? a.character_names.filter((n: unknown) => typeof n === "string" && n.trim()) : [];
      const { chars, missing } = pick(ctx, names);
      if (names.length && !chars.length) return { ok: false, error: `No party member named ${missing.join(", ")}` };
      let itemSlug: string | null = null;
      if (a.kind === "item") {
        const r = resolveItems(ctx.registry, campaign.catalogId, [String(a.item_name ?? a.title ?? "")]);
        if (!r.items.length) return { ok: false, error: `No SRD item named ${a.item_name ?? a.title}` };
        itemSlug = r.items[0].slug;
      }
      const h = createHandout(ctx.db, ctx.registry, "", ctx.campaignId, {
        kind: a.kind === "item" ? "item" : "letter",
        title: a.title,
        body: a.body,
        signature: a.signature,
        itemSlug,
        giveItem: Boolean(a.give_item),
        characterIds: names.length ? chars.map((c) => c.id) : [],
        everyone: !names.length,
        userId: ctx.userId,
        sessionId: ctx.sessionId,
      });
      if (a.give_item) publish(ctx.campaignId, { type: "character", characterId: null, reason: "handout" });
      return { ok: true, data: { handout: h.title, for: h.toUserIds === null ? "everyone" : h.toNames, missing, note: "It is on their phones now; describe how it arrives, don't read it out." } };
    }
    return { ok: false, error: `Unknown tool: ${name}` };
  } catch (e: any) {
    return { ok: false, error: e instanceof LevelUpError ? e.errors[0] : e instanceof ShopError || e instanceof LootError || e instanceof HandoutError ? e.message : (e?.message ?? "failed") };
  }
}
