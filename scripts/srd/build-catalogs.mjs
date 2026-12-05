#!/usr/bin/env node
/**
 * Build Tableforge D&D SRD catalogs from license-clean sources.
 *
 *   dnd.srd521.ccby.v1  <- SRD 5.2.1 (2024 rules)   CC-BY-4.0, Wizards of the Coast
 *   dnd.srd51.ccby.v1   <- SRD 5.1   (2014 rules)   CC-BY-4.0, Wizards of the Coast
 *
 * Inputs (see scripts/srd/fetch-sources.sh, which populates $SRD_CACHE):
 *   $SRD_CACHE/5e-database          5e-bits/5e-database (MIT code; SRD content CC-BY-4.0) at a pinned commit
 *   $SRD_CACHE/out521/rules.json    rules chunks extracted from the official SRD 5.2.1 PDF
 *   $SRD_CACHE/out521/pdf-index.json  PDF-derived names/texts used to verify + fill gaps
 *
 * The official PDFs are the source of truth. Structured fields come from 5e-database and are
 * cross-checked against the PDF (names, monster AC/HP, spell levels, class feature lists).
 * Where the PDF disagrees or 5e-database is missing an entry, the PDF text wins.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CACHE = process.env.SRD_CACHE ?? path.join(ROOT, ".srd-cache");
const DB = path.join(CACHE, "5e-database/src");
const OUT = path.join(ROOT, "data/catalogs");
const sources = JSON.parse(fs.readFileSync(path.join(ROOT, "scripts/srd/sources.json"), "utf8"));

const load = (ed, name) => JSON.parse(fs.readFileSync(path.join(DB, ed, "en", `5e-SRD-${name}.json`), "utf8"));
export const slugify = (s) =>
  String(s)
    .toLowerCase()
    .replace(/[’'"]/g, "")
    .replace(/\+/g, "plus-")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
const fixQuotes = (s) => (typeof s === "string" ? s.replace(/’/g, "'") : s);
const norm = (s) => String(s ?? "").toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const joinDesc = (d) => (Array.isArray(d) ? d.join("\n\n") : String(d ?? "")).replace(/\n  /g, "\n").trim();
const crString = (cr) => {
  if (cr === 0.125) return "1/8";
  if (cr === 0.25) return "1/4";
  if (cr === 0.5) return "1/2";
  return String(cr);
};
const abilityKeys = ["str", "dex", "con", "int", "wis", "cha"];
const abilityNames = { str: "strength", dex: "dexterity", con: "constitution", int: "intelligence", wis: "wisdom", cha: "charisma" };
const cost = (c) => (c ? `${c.quantity} ${c.unit.toUpperCase()}` : null);

function entity(catalogId, entityType, slug, name, data, textMarkdown, aliases) {
  const e = { catalogId, entityType, slug, name, data };
  if (textMarkdown) e.textMarkdown = textMarkdown;
  if (aliases && aliases.length) e.aliases = [...new Set(aliases.filter((a) => a && a !== slug))];
  return e;
}

// ---------------------------------------------------------------- monsters
function monsterData(m, extra = {}) {
  const profs = m.proficiencies ?? [];
  const saves = {};
  const skills = {};
  for (const p of profs) {
    const n = p.proficiency?.name ?? "";
    if (n.startsWith("Saving Throw: ")) saves[n.slice(14).toLowerCase()] = p.value;
    else if (n.startsWith("Skill: ")) skills[n.slice(7)] = p.value;
  }
  const mapAct = (a) => {
    const o = { name: a.name, desc: fixQuotes(a.desc ?? "") };
    if (a.attack_bonus != null) o.attackBonus = a.attack_bonus;
    if (a.damage?.length)
      o.damage = a.damage
        .filter((d) => d.damage_dice)
        .map((d) => ({ dice: d.damage_dice, type: d.damage_type?.name ?? null }));
    if (a.dc) o.dc = { ability: a.dc.dc_type?.index, value: a.dc.dc_value, success: a.dc.success_type };
    if (a.usage) o.usage = a.usage;
    return o;
  };
  const ac = m.armor_class?.[0] ?? {};
  return {
    size: m.size,
    type: m.type,
    subtype: m.subtype ?? undefined,
    alignment: m.alignment,
    ac: ac.value,
    acDetail: ac.type && ac.type !== "dex" ? ac.type : undefined,
    hp: m.hit_points,
    hitDice: m.hit_dice,
    hpRoll: m.hit_points_roll,
    speed: m.speed,
    abilities: Object.fromEntries(abilityKeys.map((k) => [k, m[abilityNames[k]]])),
    savingThrows: saves,
    skills,
    senses: m.senses,
    languages: m.languages,
    cr: crString(m.challenge_rating),
    crValue: m.challenge_rating,
    xp: m.xp,
    xpInLair: m.xp_in_lair,
    proficiencyBonus: m.proficiency_bonus,
    damageVulnerabilities: m.damage_vulnerabilities ?? [],
    damageResistances: m.damage_resistances ?? [],
    damageImmunities: m.damage_immunities ?? [],
    conditionImmunities: (m.condition_immunities ?? []).map((c) => (typeof c === "string" ? c : c.name)),
    traits: (m.special_abilities ?? []).map(mapAct),
    actions: (m.actions ?? []).map(mapAct),
    bonusActions: (m.bonus_actions ?? []).map(mapAct),
    reactions: (m.reactions ?? []).map(mapAct),
    legendaryActions: (m.legendary_actions ?? []).map(mapAct),
    ...extra,
  };
}

const mod = (n) => {
  const v = Math.floor((n - 10) / 2);
  return v >= 0 ? `+${v}` : `${v}`;
};
function monsterMarkdown(name, d) {
  const L = [`### ${name}`, `*${d.size} ${d.type}${d.subtype ? ` (${d.subtype})` : ""}, ${d.alignment}*`, ""];
  L.push(`**AC** ${d.ac}${d.acDetail ? ` (${d.acDetail})` : ""}${d.initiative ? ` · **Initiative** ${d.initiative}` : ""}`);
  L.push(`**HP** ${d.hp}${d.hpRoll ? ` (${d.hpRoll})` : ""}`);
  L.push(`**Speed** ${Object.entries(d.speed ?? {}).map(([k, v]) => (k === "walk" ? v : `${k} ${v}`)).join(", ")}`);
  L.push("");
  L.push(abilityKeys.map((k) => `${k.toUpperCase()} ${d.abilities[k]} (${mod(d.abilities[k])})`).join(" · "));
  if (Object.keys(d.savingThrows).length)
    L.push(`**Saving Throws** ${Object.entries(d.savingThrows).map(([k, v]) => `${k.toUpperCase()} +${v}`).join(", ")}`);
  if (Object.keys(d.skills).length) L.push(`**Skills** ${Object.entries(d.skills).map(([k, v]) => `${k} +${v}`).join(", ")}`);
  if (d.damageVulnerabilities.length) L.push(`**Vulnerabilities** ${d.damageVulnerabilities.join(", ")}`);
  if (d.damageResistances.length) L.push(`**Resistances** ${d.damageResistances.join(", ")}`);
  if (d.damageImmunities.length) L.push(`**Immunities** ${d.damageImmunities.join(", ")}`);
  if (d.conditionImmunities.length) L.push(`**Condition Immunities** ${d.conditionImmunities.join(", ")}`);
  if (d.senses)
    L.push(
      `**Senses** ${Object.entries(d.senses)
        .map(([k, v]) => `${k.replace(/_/g, " ")} ${v}`)
        .join(", ")}`,
    );
  L.push(`**Languages** ${d.languages || "None"}`);
  L.push(`**CR** ${d.cr} (XP ${d.xp ?? "?"}${d.xpInLair ? `, or ${d.xpInLair} in lair` : ""}; PB +${d.proficiencyBonus ?? "?"})`);
  const sec = (title, arr) => {
    if (!arr?.length) return;
    L.push("", `**${title}**`);
    for (const a of arr) L.push(`- ***${a.name}.*** ${a.desc}`);
  };
  sec("Traits", d.traits);
  sec("Actions", d.actions);
  sec("Bonus Actions", d.bonusActions);
  sec("Reactions", d.reactions);
  sec("Legendary Actions", d.legendaryActions);
  return L.join("\n");
}

// ---------------------------------------------------------------- spells
function spellData(s, ed) {
  const dmg = s.damage ?? null;
  const d = {
    level: s.level,
    school: s.school?.index,
    classes: (s.classes ?? []).map((c) => c.index),
    subclasses: (s.subclasses ?? []).map((c) => c.index),
    castingTime: s.casting_time,
    ritual: !!s.ritual,
    range: s.range,
    components: s.components ?? [],
    material: s.material ?? null,
    duration: s.duration,
    concentration: !!s.concentration,
    attackType: s.attack_type ?? null,
    damageType: dmg?.damage_type?.index ?? null,
    damageAtSlotLevel: dmg?.damage_at_slot_level ?? null,
    damageAtCharacterLevel: dmg?.damage_at_character_level ?? null,
    healAtSlotLevel: s.heal_at_slot_level ?? null,
    save: s.dc ? { ability: s.dc.dc_type?.index, onSuccess: s.dc.dc_success ?? null } : null,
    areaOfEffect: s.area_of_effect ?? null,
  };
  const first = d.damageAtSlotLevel ?? d.damageAtCharacterLevel;
  if (first) d.damage = Object.values(first)[0];
  if (!d.subclasses.length) delete d.subclasses;
  return d;
}
function spellMarkdown(name, s, d, ed) {
  const lvl = d.level === 0 ? `${cap(d.school)} cantrip` : `Level ${d.level} ${cap(d.school)}`;
  const desc = ed === "2024" ? s.description : joinDesc(s.desc);
  const higher = ed === "2024" ? s.higher_level : joinDesc(s.higher_level);
  return [
    `### ${name}`,
    `*${lvl} (${d.classes.map(cap).join(", ")})*`,
    `**Casting Time:** ${d.castingTime}${d.ritual && !/ritual/i.test(d.castingTime) ? " or Ritual" : ""}`,
    `**Range:** ${d.range}`,
    `**Components:** ${d.components.join(", ")}${d.material ? ` (${d.material})` : ""}`,
    `**Duration:** ${d.concentration && !/concentration/i.test(d.duration) ? "Concentration, " : ""}${d.duration}`,
    "",
    fixDesc(desc),
    higher ? `\n**${ed === "2024" ? "Using a Higher-Level Spell Slot" : "At Higher Levels"}.** ${fixDesc(higher)}` : "",
  ]
    .join("\n")
    .trim();
}
const cap = (s) => String(s ?? "").replace(/(^|[\s-])([a-z])/g, (m, a, b) => a + b.toUpperCase());
const fixDesc = (t) =>
  String(t ?? "")
    .replace(/\n  /g, "\n")
    .replace(/personlook/g, "person look")
    .trim();

// ---------------------------------------------------------------- items
function itemCategory2024(e) {
  const cats = (e.equipment_categories ?? []).map((c) => c.index);
  if (cats.includes("weapons")) return "weapon";
  if (cats.includes("shields")) return "armor";
  if (cats.includes("armor")) return "armor";
  if (cats.includes("ammunition")) return "ammunition";
  if (cats.includes("tools")) return "tool";
  if (cats.includes("equipment-packs")) return "pack";
  if (["arcane-foci", "druidic-foci", "holy-symbols"].some((c) => cats.includes(c))) return "focus";
  if (/potion/i.test(e.name)) return "potion";
  return "gear";
}
function itemCategory2014(e) {
  const c = e.equipment_category?.index;
  if (c === "weapon") return "weapon";
  if (c === "armor") return "armor";
  if (c === "tools") return "tool";
  if (c === "mounts-and-vehicles") return "mount-vehicle";
  const g = e.gear_category?.index;
  if (g === "ammunition") return "ammunition";
  if (g === "equipment-packs") return "pack";
  if (["arcane-foci", "druidic-foci", "holy-symbols"].includes(g)) return "focus";
  return "gear";
}
function mundaneItemData(e, ed) {
  const d = {
    category: ed === "2024" ? itemCategory2024(e) : itemCategory2014(e),
    magic: false,
    cost: cost(e.cost),
    weight: e.weight ?? null,
  };
  if (e.damage) {
    d.damage = e.damage.damage_dice;
    d.damageType = e.damage.damage_type?.index;
  }
  if (e.two_handed_damage) d.versatileDamage = e.two_handed_damage.damage_dice;
  if (e.properties?.length) d.properties = e.properties.map((p) => p.index);
  if (e.mastery) d.mastery = e.mastery.index;
  if (e.range) d.range = e.range;
  if (e.throw_range) d.throwRange = e.throw_range;
  if (e.weapon_category) d.weaponCategory = e.weapon_category.toLowerCase();
  if (ed === "2024" && d.category === "weapon") {
    const cats = e.equipment_categories.map((c) => c.index);
    d.weaponCategory = cats.includes("martial-weapons") ? "martial" : "simple";
    d.weaponRange = cats.includes("ranged-weapons") ? "ranged" : "melee";
  }
  if (e.weapon_range) d.weaponRange = e.weapon_range.toLowerCase();
  if (e.armor_class) {
    d.baseAc = e.armor_class.base;
    d.dexBonus = !!e.armor_class.dex_bonus;
    if (e.armor_class.max_bonus != null) d.maxDexBonus = e.armor_class.max_bonus;
    d.stealthDisadvantage = !!e.stealth_disadvantage;
    d.strMinimum = e.str_minimum ?? 0;
    const cats = (e.equipment_categories ?? []).map((c) => c.index);
    d.armorType =
      (e.armor_category ?? "").toLowerCase() ||
      (cats.includes("shields") ? "shield" : cats.find((c) => /-armor$/.test(c))?.replace("-armor", "")) ||
      undefined;
  }
  if (e.ability) d.ability = e.ability.index;
  if (e.utilize) d.utilize = e.utilize.map((u) => `${u.name}${u.dc ? ` (DC ${u.dc.dc_value})` : ""}`);
  if (e.craft) d.craft = e.craft.map((c) => c.name);
  if (e.contents) d.contents = e.contents.map((c) => ({ slug: c.item.index, qty: c.quantity }));
  if (e.quantity) d.bundleQty = e.quantity;
  if (e.speed) d.speed = e.speed;
  if (e.capacity) d.capacity = e.capacity;
  return d;
}
function mundaneItemMarkdown(e, d) {
  const L = [`### ${e.name}`];
  const meta = [d.category, d.cost && `Cost ${d.cost}`, d.weight != null && `Weight ${d.weight} lb.`].filter(Boolean);
  L.push(`*${meta.join(" · ")}*`);
  if (d.damage) L.push(`**Damage** ${d.damage} ${d.damageType ?? ""}${d.versatileDamage ? ` (versatile ${d.versatileDamage})` : ""}`);
  if (d.properties) L.push(`**Properties** ${d.properties.join(", ")}`);
  if (d.mastery) L.push(`**Mastery** ${d.mastery}`);
  if (d.baseAc != null)
    L.push(
      `**AC** ${d.armorType === "shield" ? `+${d.baseAc}` : d.baseAc}${d.dexBonus ? (d.maxDexBonus ? ` + Dex (max ${d.maxDexBonus})` : " + Dex") : ""}${d.strMinimum ? ` · Str ${d.strMinimum}` : ""}${d.stealthDisadvantage ? " · Stealth Disadvantage" : ""}`,
    );
  if (d.utilize) L.push(`**Utilize** ${d.utilize.join("; ")}`);
  const desc = e.description ?? joinDesc(e.desc);
  if (desc) L.push("", desc);
  return L.join("\n");
}
function parseMagicHeader(h) {
  const rarityRe = /(Common|Uncommon|Rare|Very Rare|Legendary|Artifact|Rarity Varies|Varies)/i;
  const m = h.match(rarityRe);
  const kind = h.split(",")[0].trim();
  return {
    itemType: kind,
    rarity: m ? m[1].toLowerCase() : null,
    attunement: /requires attunement/i.test(h),
    attunementBy: (h.match(/Requires Attunement by ([^)]+)/i) ?? [])[1] ?? null,
  };
}

// ---------------------------------------------------------------- rules (5.1) from 5e-database rule sections
function chunkMarkdownSections(sections, citePrefix) {
  const out = [];
  for (const s of sections) {
    const lines = s.desc.split("\n");
    let crumbs = [s.name];
    let stack = [];
    let buf = [];
    const flush = () => {
      const text = buf.join("\n").trim();
      if (text.length > 30) {
        const title = crumbs[crumbs.length - 1];
        out.push({ path: [...crumbs], title, section: crumbs.join(" > "), text, cite: `${citePrefix}, “${crumbs.join(" › ")}”` });
      }
      buf = [];
    };
    for (const line of lines) {
      const h = line.match(/^(#{1,6})\s+(.*)$/);
      if (h) {
        flush();
        const lvl = h[1].length;
        const title = h[2].trim();
        if (title === s.name) {
          stack = [];
          crumbs = [s.name];
          continue;
        }
        while (stack.length && stack[stack.length - 1].lvl >= lvl) stack.pop();
        stack.push({ lvl, title });
        crumbs = [s.name, ...stack.map((t) => t.title)];
        continue;
      }
      buf.push(line);
    }
    flush();
  }
  return out;
}

// ---------------------------------------------------------------- main builders
function build2024() {
  const CID = "dnd.srd521.ccby.v1";
  const pdfRules = JSON.parse(fs.readFileSync(path.join(CACHE, "out521/rules.json"), "utf8"));
  const pdfIx = JSON.parse(fs.readFileSync(path.join(CACHE, "out521/pdf-index.json"), "utf8"));
  const E = {
    class: [], subclass: [], species: [], background: [], feat: [], spell: [], monster: [], item: [], condition: [],
  };
  const verify = [];
  const ruleBy = (pred) => pdfRules.filter(pred);
  const featureText = (className, headingPrefix, level, name) => {
    const want = norm(`Level ${level}: ${name}`);
    const hits = ruleBy(
      (c) =>
        c.path[0] === "Classes" &&
        c.path[1] === className &&
        c.path[2]?.startsWith(headingPrefix) &&
        c.path[3] &&
        (norm(c.path[3]) === want || (want.startsWith(norm(c.path[3])) && norm(c.path[3]).length > 12)),
    );
    return hits.length ? { text: hits.map((h) => h.text).join("\n\n"), page: hits[0].page } : null;
  };

  // classes
  const classes = load("2024", "Classes");
  const levels = load("2024", "Levels");
  const features = load("2024", "Features");
  const subclasses = load("2024", "Subclasses");
  for (const c of classes) {
    const lv = levels.filter((l) => l.class.index === c.index && !l.subclass).sort((a, b) => a.level - b.level);
    const feats = features.filter((f) => f.class.index === c.index && !f.subclass);
    const featList = [];
    for (const f of feats) {
      const level = f.level?.index ? Number(f.level.index.split("-").pop()) : Number(f.level);
      const pdf = featureText(c.name, `${c.name} Class Features`, level, f.name);
      if (!pdf) verify.push(`class feature text not in PDF: ${c.name} L${level} ${f.name}`);
      featList.push({ level, name: f.name, slug: f.index, text: pdf?.text ?? fixQuotes(f.description), page: pdf?.page });
    }
    featList.sort((a, b) => a.level - b.level);
    const overview = ruleBy((x) => x.path[1] === c.name && x.path[0] === "Classes" && (x.path.length === 2 || /^Becoming/.test(x.path[2] ?? "")));
    const skillChoice = c.proficiency_choices?.find((p) => /skill/i.test(p.desc) || p.from?.options?.[0]?.item?.index?.startsWith("skill-"));
    const data = {
      hitDie: c.hit_die,
      primaryAbility: (c.primary_ability?.ability_scores ?? []).map((a) => a.index),
      primaryAbilityText: c.primary_ability?.desc,
      savingThrows: (c.saving_throws ?? []).map((s) => s.index),
      skillChoices: skillChoice
        ? {
            choose: skillChoice.choose,
            options: (skillChoice.from?.options ?? []).map((o) => o.item?.name?.replace(/^Skill: /, "")).filter(Boolean),
          }
        : null,
      proficiencies: (c.proficiencies ?? []).map((p) => p.name),
      startingEquipment: (c.starting_equipment_options ?? []).map((o) => o.desc),
      startingEquipmentOptions: (c.starting_equipment_options ?? []).map(optionSetToKits),
      spellcasting: c.spellcasting
        ? { ability: c.spellcasting.spellcasting_ability?.index, level: c.spellcasting.level }
        : null,
      multiclassPrereqs: (c.multi_classing?.prerequisites ?? []).map((p) => ({ ability: p.ability_score.index, min: p.minimum_score })),
      subclasses: (c.subclasses ?? []).map((s) => s.index),
      levels: lv.map((l) => ({
        level: l.level,
        profBonus: l.prof_bonus ?? Math.ceil(l.level / 4) + 1,
        features: l.features.map((f) => f.name),
        ...(l.class_specific ? { classSpecific: l.class_specific } : {}),
        ...(l.spellcasting ? { spellcasting: l.spellcasting } : {}),
      })),
      features: featList,
      source: "SRD 5.2.1",
    };
    const md = [
      `## ${c.name}`,
      overview.map((o) => o.text).join("\n\n"),
      "",
      ...featList.map((f) => `### Level ${f.level}: ${f.name}\n${f.text}`),
    ].join("\n");
    E.class.push(entity(CID, "class", c.index, c.name, data, md));
  }
  for (const s of subclasses) {
    const cls = classes.find((c) => c.index === s.class.index);
    const prefix = `${cls.name} Subclass`;
    const feats = (s.features ?? []).map((f0) => {
      const f = { ...f0, name: f0.name.length > 60 ? f0.name.split(/ (?=[A-Z][a-z]+ you )/)[0] : f0.name };
      const pdf = featureText(cls.name, prefix, f.level, f.name);
      if (!pdf) verify.push(`subclass feature text not in PDF: ${s.name} L${f.level} ${f.name}`);
      return { level: f.level, name: f.name, text: pdf?.text ?? fixQuotes(f.description), page: pdf?.page };
    });
    const data = { class: s.class.index, summary: s.summary, description: s.description, features: feats, source: "SRD 5.2.1" };
    const md = [`## ${s.name} (${cls.name} subclass)`, s.description, "", ...feats.map((f) => `### Level ${f.level}: ${f.name}\n${f.text}`)].join("\n");
    E.subclass.push(entity(CID, "subclass", s.index, s.name, data, md));
  }

  // species
  const species = load("2024", "Species");
  const traits = load("2024", "Traits");
  const subspecies = load("2024", "Subspecies");
  const traitText = (idx) => traits.find((t) => t.index === idx);
  for (const sp of species) {
    const tr = (sp.traits ?? []).map((t) => ({ name: t.name, text: fixQuotes(traitText(t.index)?.description ?? "") }));
    const lineages = (sp.subspecies ?? []).map((ss) => {
      const full = subspecies.find((x) => x.index === ss.index);
      return {
        slug: ss.index,
        name: ss.name,
        damageType: full?.damage_type?.index,
        traits: (full?.traits ?? []).map((t) => ({ name: t.name, level: t.level, text: fixQuotes(traitText(t.index)?.description ?? "") })),
      };
    });
    const data = { creatureType: sp.type, size: sp.size ?? null, sizeOptions: sp.size_options ?? null, speed: sp.speed, traits: tr, lineages, source: "SRD 5.2.1" };
    const md = [`## ${sp.name}`, `*${sp.type}, ${sp.size ?? "Medium or Small"}, Speed ${sp.speed} ft.*`, ...tr.map((t) => `**${t.name}.** ${t.text}`)].join("\n\n");
    E.species.push(entity(CID, "species", sp.index, sp.name, data, md));
  }
  // backgrounds
  for (const b of load("2024", "Backgrounds")) {
    const pdf = ruleBy((c) => c.path[0] === "Character Origins" && norm(c.path[c.path.length - 1]) === norm(b.name));
    const profs = (b.proficiencies ?? []).map((p) => p.name);
    const data = {
      abilityScores: b.ability_scores.map((a) => a.index),
      feat: b.feat?.index,
      // e.g. "Magic Initiate (Wizard)" — 5e-database omits some notes, so fall back to the PDF text.
      featNote: b.feat?.note ?? (pdf.map((p) => p.text).join("\n").match(/\*\*Feat:\*\*[^(\n]*\((?!see)([^)]+)\)/)?.[1] ?? null),
      skillProficiencies: profs.filter((p) => p.startsWith("Skill: ")).map((p) => p.slice(7)),
      toolProficiency: profs.filter((p) => p.startsWith("Tool: ")).map((p) => p.slice(6)),
      toolChoice: b.proficiency_choices?.[0]?.desc ?? null,
      equipment: (b.equipment_options ?? []).map((o) => o.desc),
      equipmentOptions: (b.equipment_options ?? []).map(optionSetToKits),
      source: "SRD 5.2.1",
    };
    E.background.push(entity(CID, "background", b.index, b.name, data, `## ${b.name}\n\n${pdf.map((p) => p.text).join("\n\n")}`));
  }
  // feats
  for (const f of load("2024", "Feats")) {
    const pdf = ruleBy((c) => c.path[0] === "Feats" && norm(c.path[c.path.length - 1]) === norm(f.name));
    const text = pdf.length ? pdf.map((p) => p.text).join("\n\n") : fixQuotes(f.description);
    const data = {
      category: f.type,
      prerequisite: f.prerequisites?.minimum_level ? `Level ${f.prerequisites.minimum_level}+` : null,
      prerequisiteOptions: f.prerequisite_options?.desc ?? null,
      repeatable: !!f.repeatable,
      source: "SRD 5.2.1",
      page: pdf[0]?.page,
    };
    E.feat.push(entity(CID, "feat", f.index, f.name, data, `## ${f.name}\n\n${text}`));
  }
  // spells
  const pdfSpells = new Map(pdfIx.spells.map((s) => [norm(s.name), s]));
  for (const s of load("2024", "Spells")) {
    const d = spellData(s, "2024");
    const p = pdfSpells.get(norm(s.name));
    if (!p) verify.push(`spell not in PDF: ${s.name}`);
    else if (p.level !== d.level) verify.push(`spell level mismatch: ${s.name} pdf=${p.level} db=${d.level}`);
    d.page = p?.page;
    d.source = "SRD 5.2.1";
    E.spell.push(entity(CID, "spell", s.index, fixQuotes(s.name), d, spellMarkdown(fixQuotes(s.name), s, d, "2024")));
  }
  // monsters
  const pdfMon = new Map(pdfIx.monsters.map((m) => [norm(m.name), m]));
  const pdfMonText = new Map(pdfIx.monsterTexts.map((m) => [norm(m.name), m]));
  const initiativeOf = (name) => (pdfMonText.get(norm(name))?.text.match(/\*\*Initiative\*\* ([+−-]\d+ \(\d+\))/) ?? [])[1]?.replace("−", "-");
  const dbMon = load("2024", "Monsters");
  const formGroups = new Map();
  for (const m of dbMon) {
    if (m.index === "mule") continue; // 5e-database merges Octopus into Mule; both rebuilt from the PDF below.
    const base = m.name.includes(",") ? m.name.split(",")[0].trim() : null;
    const pdf = pdfMon.get(norm(base ?? m.name));
    if (!pdf) verify.push(`monster not in PDF: ${m.name}`);
    else if (pdf.ac !== m.armor_class[0].value || pdf.hp !== m.hit_points) verify.push(`monster AC/HP mismatch: ${m.name}`);
    const d = monsterData(m, { initiative: initiativeOf(base ?? m.name), page: pdf?.page, source: "SRD 5.2.1" });
    const slug = slugify(m.index);
    if (base) {
      d.formOf = slugify(base);
      if (!formGroups.has(d.formOf)) formGroups.set(d.formOf, []);
      formGroups.get(d.formOf).push({ slug, name: m.name, d });
    }
    E.monster.push(entity(CID, "monster", slug, fixQuotes(m.name), d, monsterMarkdown(fixQuotes(m.name), d)));
  }
  // Canonical one-stat-block entries for shapechangers (PDF has one block: "vampire", "werewolf", ...)
  for (const [base, forms] of formGroups) {
    const primary = forms.find((f) => /Vampire Form|Hybrid Form/.test(f.name)) ?? forms[0];
    const name = cap(base.replace(/-/g, " "));
    const d = { ...primary.d, forms: forms.map((f) => f.slug), formOf: undefined };
    const md = forms.map((f) => monsterMarkdown(fixQuotes(f.name), f.d)).join("\n\n");
    E.monster.push(entity(CID, "monster", base, name, d, md));
  }
  for (const extra of pdfMonsterOverrides(pdfMonText)) {
    E.monster.push(entity(CID, "monster", extra.slug, extra.name, extra.data, monsterMarkdown(extra.name, extra.data)));
  }
  // conditions (2024 text)
  for (const c of load("2024", "Conditions")) {
    const pdf = ruleBy((x) => x.path[0] === "Rules Glossary" && norm(x.title) === norm(`${c.name} [Condition]`));
    const text = pdf.length ? pdf.map((p) => p.text).join("\n\n") : fixQuotes(c.description);
    E.condition.push(entity(CID, "condition", c.index, c.name, { summary: firstSentence(text), page: pdf[0]?.page, source: "SRD 5.2.1" }, `## ${c.name}\n\n${text}`));
  }
  // equipment
  const legacyAliases2024 = { "rations-1-day": "rations", "rope-hempen-50": "rope", padded: "padded-armor", leather: "leather-armor", "studded-leather": "studded-leather-armor", hide: "hide-armor", "half-plate": "half-plate-armor", splint: "splint-armor", plate: "plate-armor", arrow: "arrows", "crossbow-bolt": "bolts", "holy-symbol": "amulet", "arcane-focus": "orb", "druidic-focus": "sprig-of-mistletoe" };
  const aliasFor = (slug, map) => Object.entries(map).filter(([, v]) => v === slug).map(([k]) => k);
  for (const e of load("2024", "Equipment")) {
    const d = mundaneItemData(e, "2024");
    d.source = "SRD 5.2.1";
    E.item.push(entity(CID, "item", e.index, fixQuotes(e.name), d, mundaneItemMarkdown(e, d), aliasFor(e.index, legacyAliases2024)));
  }
  // magic items: PDF entries are authoritative text; 5e-database supplies category
  const dbMagic = load("2024", "Magic-Items");
  const dbMagicByName = new Map(dbMagic.map((m) => [norm(m.name), m]));
  const mundaneSlugs = new Set(E.item.map((i) => i.slug));
  for (const it of pdfIx.magicItemTexts) {
    let name = it.name;
    if (name === "Amulet of Proof against Detection") name = "Amulet of Proof against Detection and Location";
    if (name === "and Location") continue;
    const h = parseMagicHeader(it.header);
    const db = dbMagicByName.get(norm(name));
    const plusBase = /, \+1, \+2, or \+3$/.test(name) ? slugify(name.replace(/, \+1, \+2, or \+3$/, "")) : null;
    let slug = plusBase ? `${plusBase}-plus-1-2-3` : db?.index ?? slugify(name);
    if (mundaneSlugs.has(slug)) slug = `${slug}-magic`;
    const plusAliases = plusBase ? [1, 2, 3].map((n) => `${plusBase}-${n}`) : [];
    const variants = dbMagic.filter((m) => m.variant && db && (db.variants ?? []).some((v) => v.index === m.index)).map((m) => m.index);
    const d = {
      category: /potion/i.test(h.itemType) ? "potion" : "magic-item",
      magic: true,
      itemType: h.itemType,
      rarity: h.rarity,
      attunement: h.attunement,
      attunementBy: h.attunementBy,
      variants: variants.length ? variants : undefined,
      page: it.page,
      source: "SRD 5.2.1",
    };
    if (!db && !plusBase) verify.push(`magic item not in 5e-database, filled from PDF: ${name}`);
    E.item.push(entity(CID, "item", slug, fixQuotes(name), d, `### ${fixQuotes(name)}\n*${it.header}*\n\n${it.text}`, [...variants, ...plusAliases]));
  }
  // rules chunks
  const rules = pdfRules.map((c) => ({
    id: c.id,
    title: c.title,
    section: c.section,
    path: c.path,
    page: c.page,
    text: c.text,
    cite: `SRD 5.2.1 p.${c.page} — ${c.path.slice(-2).join(" › ")}`,
  }));
  return { CID, E, rules, verify };
}

function optionSetToKits(o) {
  const opts = o?.from?.options ?? [];
  return {
    desc: o?.desc ?? null,
    options: opts.map((op) => {
      const items = op.option_type === "multiple" ? op.items : [op];
      const kit = { items: [], gp: 0 };
      for (const i of items) {
        if (i.option_type === "money") kit.gp += i.unit === "gp" ? i.count : i.unit === "sp" ? i.count / 10 : i.count / 100;
        else if (i.option_type === "counted_reference") {
          // Category placeholders ("Holy Symbols") resolve to a concrete SRD item the player can swap later.
          const cat = { "holy-symbols": ["amulet", "Holy Symbol (Amulet)"], "arcane-foci": ["orb", "Arcane Focus (Orb)"], "druidic-foci": ["sprig-of-mistletoe", "Druidic Focus (Sprig of Mistletoe)"] }[i.of.index];
          kit.items.push({ slug: cat ? cat[0] : i.of.index, name: cat ? cat[1] : fixQuotes(i.of.name), qty: i.count });
        }
      }
      return kit;
    }),
  };
}
/** Fill category picks the 5e-database left empty (any martial weapon, holy symbol, …). */
function fillStartingChoice(k) {
  const d = String(k.desc ?? "");
  const fill = (opt, items) => {
    if ((opt.items?.length ?? 0) === 0 && items.length) opt.items = items;
    if (/martial weapon and a shield/i.test(d) && opt.items?.some((i) => i.slug === "shield") && opt.items.every((i) => i.slug === "shield")) {
      opt.items = [{ slug: "longsword", name: "Longsword", qty: 1 }, ...opt.items];
    }
  };
  for (const opt of k.options ?? []) {
    if (/holy symbol/i.test(d)) fill(opt, [{ slug: "amulet", name: "Holy Symbol (Amulet)", qty: 1 }]);
    else if (/druidic focus/i.test(d)) fill(opt, [{ slug: "sprig-of-mistletoe", name: "Druidic Focus (Sprig of Mistletoe)", qty: 1 }]);
    else if (/arcane focus/i.test(d)) fill(opt, [{ slug: "orb", name: "Arcane Focus (Orb)", qty: 1 }]);
    else if (/any simple weapon/i.test(d)) fill(opt, [{ slug: "dagger", name: "Dagger", qty: 1 }]);
    else fill(opt, []);
  }
  if (/two martial weapons/i.test(d) && (k.options ?? []).length === 1) {
    k.options.push({ items: [{ slug: "shortsword", name: "Shortsword", qty: 2 }], gp: 0 });
  }
  return k;
}
function firstSentence(t) {
  const s = String(t).replace(/\*\*/g, "").split(/(?<=\.)\s/)[0];
  return s.length > 240 ? s.slice(0, 237) + "…" : s;
}

/** Stat blocks that 5e-database lacks or merged incorrectly — transcribed from SRD 5.2.1 PDF p.357. */
function pdfMonsterOverrides(pdfMonText) {
  const out = [];
  const base = {
    size: "Medium", type: "beast", alignment: "unaligned", savingThrows: {}, skills: {}, damageVulnerabilities: [],
    damageResistances: [], damageImmunities: [], conditionImmunities: [], bonusActions: [], reactions: [], legendaryActions: [],
    source: "SRD 5.2.1", page: 357, transcribedFromPdf: true,
  };
  out.push({
    slug: "mule",
    name: "Mule",
    data: {
      ...base, ac: 10, initiative: "+0 (10)", hp: 11, hitDice: "2d8", hpRoll: "2d8 + 2", speed: { walk: "40 ft." },
      abilities: { str: 14, dex: 10, con: 13, int: 2, wis: 10, cha: 5 }, savingThrows: { str: 4, con: 3 },
      senses: { passive_perception: 10 }, languages: "None", cr: "1/8", crValue: 0.125, xp: 25, proficiencyBonus: 2,
      traits: [{ name: "Beast of Burden", desc: "The mule counts as one size larger for the purpose of determining its carrying capacity." }],
      actions: [{ name: "Hooves", desc: "Melee Attack Roll: +4, reach 5 ft. Hit: 4 (1d4 + 2) Bludgeoning damage.", attackBonus: 4, damage: [{ dice: "1d4+2", type: "Bludgeoning" }] }],
    },
  });
  out.push({
    slug: "octopus",
    name: "Octopus",
    data: {
      ...base, size: "Small", ac: 12, initiative: "+2 (12)", hp: 3, hitDice: "1d6", hpRoll: "1d6", speed: { walk: "5 ft.", swim: "30 ft." },
      abilities: { str: 4, dex: 15, con: 11, int: 3, wis: 10, cha: 4 }, skills: { Perception: 2, Stealth: 6 },
      senses: { darkvision: "30 ft.", passive_perception: 12 }, languages: "None", cr: "0", crValue: 0, xp: 10, proficiencyBonus: 2,
      traits: [
        { name: "Compression", desc: "The octopus can move through a space as narrow as 1 inch without expending extra movement to do so." },
        { name: "Water Breathing", desc: "The octopus can breathe only underwater." },
      ],
      actions: [{ name: "Tentacles", desc: "Melee Attack Roll: +4, reach 5 ft. Hit: 1 Bludgeoning damage.", attackBonus: 4 }],
      reactions: [
        {
          name: "Ink Cloud (1/Day)",
          desc: "Trigger: A creature ends its turn within 5 feet of the octopus while underwater. Response: The octopus releases ink that fills a 5-foot Cube centered on itself, and the octopus moves up to its Swim Speed. The Cube is Heavily Obscured for 1 minute or until a strong current or similar effect disperses the ink.",
        },
      ],
    },
  });
  // sanity: confirm the PDF still says what we transcribed
  for (const o of out) {
    const t = pdfMonText.get(norm(o.name))?.text ?? "";
    if (!t.includes(`**HP** ${o.data.hp}`)) throw new Error(`PDF transcription check failed for ${o.name}`);
  }
  return out;
}

function build2014() {
  const CID = "dnd.srd51.ccby.v1";
  const E = { class: [], subclass: [], species: [], background: [], feat: [], spell: [], monster: [], item: [], condition: [] };
  const verify = [];
  const classes = load("2014", "Classes");
  const levels = load("2014", "Levels");
  const features = load("2014", "Features");
  for (const c of classes) {
    const lv = levels.filter((l) => l.class.index === c.index && !l.subclass).sort((a, b) => a.level - b.level);
    const feats = features
      .filter((f) => f.class.index === c.index && !f.subclass)
      .map((f) => ({ level: f.level, name: f.name, slug: f.index, text: joinDesc(f.desc) }))
      .sort((a, b) => a.level - b.level);
    const skillChoice = c.proficiency_choices?.find((p) => (p.from?.options ?? []).some((o) => o.item?.index?.startsWith("skill-")));
    const data = {
      hitDie: c.hit_die,
      primaryAbility: { barbarian: ["str"], bard: ["cha"], cleric: ["wis"], druid: ["wis"], fighter: ["str", "dex"], monk: ["dex", "wis"], paladin: ["str", "cha"], ranger: ["dex", "wis"], rogue: ["dex"], sorcerer: ["cha"], warlock: ["cha"], wizard: ["int"] }[c.index],
      savingThrows: c.saving_throws.map((s) => s.index),
      skillChoices: skillChoice
        ? { choose: skillChoice.choose, options: skillChoice.from.options.map((o) => o.item?.name?.replace(/^Skill: /, "")).filter(Boolean) }
        : null,
      proficiencies: c.proficiencies.map((p) => p.name),
      startingEquipment: [
        ...(c.starting_equipment ?? []).map((s) => `${s.quantity} × ${s.equipment.name}`),
        ...(c.starting_equipment_options ?? []).map((o) => o.desc).filter(Boolean),
      ],
      startingEquipmentFixed: (c.starting_equipment ?? []).map((s) => ({ slug: s.equipment.index, name: s.equipment.name, qty: s.quantity })),
      /** One entry per "(a) … or (b) …" choice; option 0 is the default pick. */
      startingEquipmentChoices: (c.starting_equipment_options ?? []).map(optionSetToKits).map((k) => fillStartingChoice({ ...k, options: k.options.filter((o) => o.items.length || o.gp) })),
      spellcasting: c.spellcasting ? { ability: c.spellcasting.spellcasting_ability?.index, level: c.spellcasting.level } : null,
      multiclassPrereqs: (c.multi_classing?.prerequisites ?? []).map((p) => ({ ability: p.ability_score.index, min: p.minimum_score })),
      subclasses: c.subclasses.map((s) => s.index),
      levels: lv.map((l) => ({
        level: l.level,
        profBonus: l.prof_bonus,
        features: l.features.map((f) => f.name),
        ...(l.class_specific ? { classSpecific: l.class_specific } : {}),
        ...(l.spellcasting ? { spellcasting: l.spellcasting } : {}),
      })),
      features: feats,
      source: "SRD 5.1",
    };
    const md = [`## ${c.name}`, `Hit Die d${c.hit_die}.`, ...feats.map((f) => `### Level ${f.level}: ${f.name}\n${f.text}`)].join("\n\n");
    E.class.push(entity(CID, "class", c.index, c.name, data, md));
  }
  for (const s of load("2014", "Subclasses")) {
    const feats = features
      .filter((f) => f.subclass?.index === s.index)
      .map((f) => ({ level: f.level, name: f.name, text: joinDesc(f.desc) }))
      .sort((a, b) => a.level - b.level);
    const data = { class: s.class.index, flavor: s.subclass_flavor, description: joinDesc(s.desc), features: feats, spells: s.spells?.map((x) => x.spell.index), source: "SRD 5.1" };
    E.subclass.push(entity(CID, "subclass", s.index, s.name, data, [`## ${s.name}`, joinDesc(s.desc), ...feats.map((f) => `### Level ${f.level}: ${f.name}\n${f.text}`)].join("\n\n")));
  }
  const traits = load("2014", "Traits");
  const subraces = load("2014", "Subraces");
  for (const r of load("2014", "Races")) {
    const tr = r.traits.map((t) => ({ name: t.name, text: joinDesc(traits.find((x) => x.index === t.index)?.desc) }));
    const subs = r.subraces.map((s) => {
      const full = subraces.find((x) => x.index === s.index);
      return {
        slug: s.index,
        name: s.name,
        abilityBonuses: (full?.ability_bonuses ?? []).map((b) => ({ ability: b.ability_score.index, bonus: b.bonus })),
        traits: (full?.racial_traits ?? []).map((t) => ({ name: t.name, text: joinDesc(traits.find((x) => x.index === t.index)?.desc) })),
      };
    });
    const data = {
      term: "race",
      size: r.size,
      speed: r.speed,
      abilityBonuses: r.ability_bonuses.map((b) => ({ ability: b.ability_score.index, bonus: b.bonus })),
      abilityBonusOptions: r.ability_bonus_options ? { choose: r.ability_bonus_options.choose } : null,
      age: r.age,
      alignment: r.alignment,
      languages: r.languages.map((l) => l.name),
      traits: tr,
      lineages: subs,
      source: "SRD 5.1",
    };
    E.species.push(entity(CID, "species", r.index, r.name, data, [`## ${r.name}`, r.size_description, r.language_desc, ...tr.map((t) => `**${t.name}.** ${t.text}`)].join("\n\n")));
  }
  for (const b of load("2014", "Backgrounds")) {
    const data = {
      skillProficiencies: b.starting_proficiencies.filter((p) => p.index.startsWith("skill-")).map((p) => p.name.slice(7)),
      languages: b.language_options?.choose ?? 0,
      equipment: [...b.starting_equipment.map((s) => `${s.quantity} × ${s.equipment.name}`), `${b.starting_gold.quantity} GP`],
      equipmentFixed: b.starting_equipment.map((s) => ({ slug: s.equipment.index, name: s.equipment.name, qty: s.quantity })),
      gold: b.starting_gold.quantity,
      feature: { name: b.feature.name, text: joinDesc(b.feature.desc) },
      source: "SRD 5.1",
    };
    E.background.push(entity(CID, "background", b.index, b.name, data, `## ${b.name}\n\n**${b.feature.name}.** ${joinDesc(b.feature.desc)}`));
  }
  for (const f of load("2014", "Feats")) {
    E.feat.push(entity(CID, "feat", f.index, f.name, { prerequisite: (f.prerequisites ?? []).map((p) => `${p.ability_score?.name} ${p.minimum_score}`).join(", "), source: "SRD 5.1" }, `## ${f.name}\n\n${joinDesc(f.desc)}`));
  }
  for (const s of load("2014", "Spells")) {
    const d = spellData(s, "2014");
    d.source = "SRD 5.1";
    E.spell.push(entity(CID, "spell", s.index, s.name, d, spellMarkdown(s.name, s, d, "2014")));
  }
  const formGroups = new Map();
  for (const m of load("2014", "Monsters")) {
    const base = m.name.includes(",") ? m.name.split(",")[0].trim() : null;
    const d = monsterData(m, { source: "SRD 5.1", description: m.desc ? joinDesc(m.desc) : undefined });
    const slug = slugify(m.index);
    if (base) {
      d.formOf = slugify(base);
      if (!formGroups.has(d.formOf)) formGroups.set(d.formOf, []);
      formGroups.get(d.formOf).push({ slug, name: m.name, d });
    }
    E.monster.push(entity(CID, "monster", slug, m.name, d, monsterMarkdown(m.name, d)));
  }
  for (const [base, forms] of formGroups) {
    const primary = forms.find((f) => /Vampire Form|Hybrid Form/.test(f.name)) ?? forms[0];
    E.monster.push(entity(CID, "monster", base, cap(base.replace(/-/g, " ")), { ...primary.d, forms: forms.map((f) => f.slug), formOf: undefined }, forms.map((f) => monsterMarkdown(f.name, f.d)).join("\n\n")));
  }
  for (const c of load("2014", "Conditions")) {
    const text = joinDesc(c.desc);
    E.condition.push(entity(CID, "condition", c.index, c.name, { summary: firstSentence(text.replace(/^- /, "")), source: "SRD 5.1" }, `## ${c.name}\n\n${text}`));
  }
  const legacy = { padded: "padded-armor", leather: "leather-armor", "studded-leather": "studded-leather-armor", hide: "hide-armor", "chain-shirt": "chain-shirt", "half-plate": "half-plate-armor", splint: "splint-armor", plate: "plate-armor", "rope-hempen-50": "rope-hempen-50-feet", "holy-water": "holy-water-flask", "holy-symbol": "amulet", "arcane-focus": "orb", "druidic-focus": "sprig-of-mistletoe" };
  const aliasFor = (slug) => Object.entries(legacy).filter(([, v]) => v === slug).map(([k]) => k);
  for (const e of load("2014", "Equipment")) {
    const d = mundaneItemData(e, "2014");
    d.source = "SRD 5.1";
    E.item.push(entity(CID, "item", e.index, e.name, d, mundaneItemMarkdown(e, d), aliasFor(e.index)));
  }
  const mundane = new Set(E.item.map((i) => i.slug));
  for (const m of load("2014", "Magic-Items")) {
    const desc = m.desc ?? [];
    const header = desc[0] ?? "";
    const h = parseMagicHeader(header);
    const slug = mundane.has(m.index) ? `${m.index}-magic` : m.index;
    const d = {
      category: /potion/i.test(m.name) ? "potion" : "magic-item",
      magic: true,
      itemType: m.equipment_category?.name,
      rarity: (m.rarity?.name ?? h.rarity ?? "").toLowerCase() || null,
      attunement: h.attunement,
      variant: !!m.variant,
      variants: (m.variants ?? []).map((v) => v.index),
      source: "SRD 5.1",
    };
    if (!d.variants.length) delete d.variants;
    E.item.push(entity(CID, "item", slug, m.name, d, `### ${m.name}\n*${header}*\n\n${desc.slice(1).join("\n\n")}`));
  }
  // rules: 5e-database Rule-Sections (verbatim SRD 5.1 text) + conditions
  const rules = chunkMarkdownSections(load("2014", "Rule-Sections"), "SRD 5.1").map((r, i) => ({ id: `${slugify(r.section)}-${i}`, ...r }));
  for (const c of E.condition) rules.push({ id: `condition-${c.slug}`, title: `${c.name} (condition)`, section: `Appendix A: Conditions > ${c.name}`, path: ["Appendix A: Conditions", c.name], text: c.textMarkdown.replace(/^## .*\n\n/, ""), cite: `SRD 5.1, Appendix A: Conditions — ${c.name}` });
  return { CID, E, rules, verify };
}

function writeCatalog({ CID, E, rules, verify }, manifestExtra) {
  const dir = path.join(OUT, CID);
  fs.mkdirSync(path.join(dir, "entities"), { recursive: true });
  for (const f of fs.readdirSync(path.join(dir, "entities"))) fs.rmSync(path.join(dir, "entities", f));
  const all = [];
  const counts = {};
  for (const [type, list] of Object.entries(E)) {
    // de-dup slugs (keep first)
    const seen = new Set();
    const uniq = list.filter((e) => (seen.has(e.slug) ? (verify.push(`duplicate slug ${type}:${e.slug}`), false) : (seen.add(e.slug), true)));
    uniq.sort((a, b) => a.slug.localeCompare(b.slug));
    counts[type] = uniq.length;
    all.push(...uniq);
    fs.writeFileSync(path.join(dir, "entities", `${type}.json`), JSON.stringify(uniq, null, 0).replace(/\},\{"catalogId"/g, '},\n{"catalogId"') + "\n");
  }
  counts.rule_chunk = rules.length;
  fs.writeFileSync(path.join(dir, "rules.json"), JSON.stringify(rules, null, 1) + "\n");
  // entities.json kept as an empty list for legacy loaders; real data lives in entities/*.json
  if (fs.existsSync(path.join(dir, "entities.json"))) fs.rmSync(path.join(dir, "entities.json"));
  const hash = crypto.createHash("sha256");
  for (const f of fs.readdirSync(path.join(dir, "entities")).sort()) hash.update(fs.readFileSync(path.join(dir, "entities", f)));
  hash.update(fs.readFileSync(path.join(dir, "rules.json")));
  const manifest = { ...manifestExtra, catalog_id: CID, content_hash: `sha256:${hash.digest("hex").slice(0, 16)}`, counts };
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  fs.writeFileSync(path.join(dir, "VERIFY.md"), `# Build verification notes (${CID})\n\nGenerated by scripts/srd/build-catalogs.mjs. Items listed here were checked against the official PDF and either filled from the PDF or need human review.\n\n${verify.length ? verify.map((v) => `- ${v}`).join("\n") : "- (none)"}\n`);
  console.log(CID, JSON.stringify(counts), `verify notes: ${verify.length}`);
}

const s521 = sources.srd521;
writeCatalog(build2024(), {
  system_id: "dnd",
  edition_id: "5e-2024",
  display_name: "D&D SRD 5.2.1 — 2024 rules (CC-BY-4.0)",
  license_spdx: "CC-BY-4.0",
  srd_version: "5.2.1",
  rules_name: "System Reference Document 5.2.1",
  attribution: s521.attribution,
  sources: [s521.pdf, sources.fiveEDatabase],
});
const s51 = sources.srd51;
writeCatalog(build2014(), {
  system_id: "dnd",
  edition_id: "5e-2014",
  display_name: "D&D SRD 5.1 — 2014 rules (CC-BY-4.0)",
  license_spdx: "CC-BY-4.0",
  srd_version: "5.1",
  rules_name: "System Reference Document 5.1",
  attribution: s51.attribution,
  sources: [s51.pdf, sources.fiveEDatabase],
});
