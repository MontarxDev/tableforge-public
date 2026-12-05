#!/usr/bin/env python3
"""Build packages/shared/src/data/srd51-offline.json from the 5e-database 2014 SRD 5.1 export.
Only SRD 5.1 content (CC-BY-4.0, Wizards of the Coast). Usage: build-srd51-offline.py <5e-database/src/2014/en>"""
import json, sys, os
src = sys.argv[1] if len(sys.argv) > 1 else "/workspace/srd-src/5e-database/src/2014/en"
J = lambda n: json.load(open(os.path.join(src, f"5e-SRD-{n}.json")))
C, L, R, SR, B, F, SC, SP, FE, EQ, SK, TR, PR = (J(n) for n in "Classes Levels Races Subraces Backgrounds Feats Subclasses Spells Features Equipment Skills Traits Proficiencies".split())
feat_desc = {f["index"]: {"name": f["name"], "text": "\n".join(f.get("desc", []))} for f in FE}
trait_desc = {t["index"]: {"name": t["name"], "text": "\n".join(t.get("desc", []))} for t in TR}
sk = lambda i: i.replace("skill-", "")
def opts(o):
    out = []
    for x in o.get("from", {}).get("options", []):
        if x.get("option_type") == "reference": out.append(x["item"]["index"])
        elif x.get("option_type") == "choice": out += opts(x["choice"])
    return out
def eqlabel(x):
    t = x.get("option_type")
    if t == "counted_reference": return (f'{x["count"]} × ' if x["count"] > 1 else "") + x["of"]["name"]
    if t == "multiple": return ", ".join(eqlabel(i) for i in x["items"])
    if t == "choice": return "any " + x["choice"].get("desc", "") or x["choice"]["from"].get("equipment_category", {}).get("name", "item")
    if t == "reference": return x["item"]["name"]
    return "?"
def eqchoice(o):
    fr = o["from"]
    if fr.get("option_set_type") == "equipment_category": return [f'any {fr["equipment_category"]["name"]}']
    return [eqlabel(x) for x in fr.get("options", [])]
# Corrections checked against the SRD 5.1 PDF class tables (upstream data errors).
FIXES = {("warlock", 4): {"invocations_known": 2}, ("warlock", 6): {"invocations_known": 3}}
classes = {}
for c in C:
    s = c["index"]
    mc = c.get("multi_classing", {})
    pre = {"all": [], "any": []}
    for p in mc.get("prerequisites", []): pre["all"].append([p["ability_score"]["index"], p["minimum_score"]])
    if mc.get("prerequisite_options"):
        pre["any"] = [[x["ability_score"]["index"], x["minimum_score"]] for x in mc["prerequisite_options"]["from"]["options"]]
    pc = c["proficiency_choices"][0]
    sub = [x for x in SC if x["class"]["index"] == s][0]
    lv = sorted([l for l in L if l.get("class", {}).get("index") == s and "subclass" not in l], key=lambda l: l["level"])
    sl = {l["level"]: l for l in L if l.get("subclass", {}).get("index") == sub["index"]}
    levels = []
    for l in lv:
        sc = l.get("spellcasting") or {}
        levels.append({
            "level": l["level"], "pb": l["prof_bonus"], "asi": l["ability_score_bonuses"],
            "features": [f["index"] for f in l["features"]],
            "subclassFeatures": [f["index"] for f in sl.get(l["level"], {}).get("features", [])],
            "cantrips": sc.get("cantrips_known", 0), "spellsKnown": sc.get("spells_known", 0),
            "slots": [sc.get(f"spell_slots_level_{i}", 0) for i in range(1, 10)],
            "classSpecific": {**l.get("class_specific", {}), **FIXES.get((s, l["level"]), {})},
        })
    classes[s] = {
        "name": c["name"], "hitDie": c["hit_die"], "saves": [x["index"] for x in c["saving_throws"]],
        "proficiencies": [p["name"] for p in c["proficiencies"] if not p["index"].startswith("saving-throw")],
        "skillChoices": {"choose": pc["choose"], "from": [sk(i) for i in opts(pc)]},
        "spellAbility": (c.get("spellcasting") or {}).get("spellcasting_ability", {}).get("index"),
        "multiclassPrereq": pre, "multiclassProficiencies": [p["name"] for p in mc.get("proficiencies", [])],
        "startingEquipment": [(f'{x["quantity"]} × ' if x["quantity"] > 1 else "") + x["equipment"]["name"] for x in c["starting_equipment"]],
        "equipmentOptions": [{"desc": o.get("desc", ""), "choices": eqchoice(o)} for o in c["starting_equipment_options"]],
        "subclass": {"slug": sub["index"], "name": sub["name"], "flavor": sub.get("subclass_flavor", "")},
        "levels": levels,
    }
FEMAP = {f["index"]: f for f in FE}
def choice_of(f):
    fs = f.get("feature_specific") or {}
    if fs.get("subfeature_options"):
        o = fs["subfeature_options"]
        return {"choose": o["choose"], "options": [{"slug": x["item"]["index"], "name": x["item"]["name"]} for x in o["from"]["options"]]}
    if fs.get("invocations"):
        return {"choose": 0, "kind": "invocations", "options": [{"slug": x["index"], "name": x["name"]} for x in fs["invocations"]]}
    if fs.get("expertise_options"): return {"choose": 0, "kind": "expertise"}
    return None
features = {}
for c in classes.values():
    for l in c["levels"]:
        for f in l["features"] + l["subclassFeatures"]:
            d = dict(feat_desc.get(f, {"name": f, "text": ""}))
            ch = choice_of(FEMAP[f]) if f in FEMAP else None
            if ch:
                d["choice"] = ch
                for o in ch.get("options", []):
                    if o["slug"] in FEMAP: features[o["slug"]] = {"name": FEMAP[o["slug"]]["name"], "text": "\n".join(FEMAP[o["slug"]].get("desc", [])), "prereq": [p.get("index") or p.get("level") or p.get("spell") for p in FEMAP[o["slug"]].get("prerequisites", [])]}
            features[f] = d
races = {}
for r in R:
    bo = r.get("ability_bonus_options")
    profs = [sk(p["index"]) for p in r.get("starting_proficiencies", []) if p["index"].startswith("skill-")]
    spo = r.get("starting_proficiency_options")
    races[r["index"]] = {
        "name": r["name"], "speed": r["speed"], "size": r["size"],
        "bonuses": {b["ability_score"]["index"]: b["bonus"] for b in r["ability_bonuses"]},
        "bonusOptions": {"choose": bo["choose"], "from": [x["ability_score"]["index"] for x in bo["from"]["options"]], "amount": bo["from"]["options"][0]["bonus"]} if bo else None,
        "skills": profs,
        "skillOptions": {"choose": spo["choose"], "from": [sk(i) for i in opts(spo) if i.startswith("skill-")]} if spo and any(i.startswith("skill-") for i in opts(spo)) else None,
        "otherProficiencies": [p["name"] for p in r.get("starting_proficiencies", []) if not p["index"].startswith("skill-")],
        "languages": [x["name"] for x in r["languages"]],
        "traits": [t["index"] for t in r["traits"]],
        "subraces": [{"slug": s["index"], "name": s["name"], "bonuses": {b["ability_score"]["index"]: b["bonus"] for b in s["ability_bonuses"]}, "traits": [t["index"] for t in s.get("racial_traits", [])]} for s in SR if s["race"]["index"] == r["index"]],
    }
traits = {t: trait_desc[t] for r in races.values() for t in r["traits"] + [x for s in r["subraces"] for x in s["traits"]] if t in trait_desc}
bgs = {b["index"]: {"name": b["name"], "skills": [sk(p["index"]) for p in b["starting_proficiencies"]],
    "equipment": [(f'{x["quantity"]} × ' if x["quantity"] > 1 else "") + x["equipment"]["name"] for x in b["starting_equipment"]],
    "gold": b.get("starting_gold", {}).get("quantity", 0), "languages": b.get("language_options", {}).get("choose", 0),
    "feature": {"name": b["feature"]["name"], "text": "\n".join(b["feature"]["desc"])}} for b in B}
feats = {f["index"]: {"name": f["name"], "prereq": [[p["ability_score"]["index"], p["minimum_score"]] for p in f["prerequisites"]], "text": "\n".join(f["desc"])} for f in F}
def dmg(d):
    if isinstance(d, list): d = d[0] if d else None
    if not d: return None
    return {"type": (d.get("damage_type") or {}).get("name"), "slot": d.get("damage_at_slot_level"), "char": d.get("damage_at_character_level")}
spells = [{"slug": s["index"], "name": s["name"], "level": s["level"], "school": s["school"]["name"],
    "classes": sorted({c["index"] for c in s["classes"]} | {x["index"] for x in []}), "ritual": s["ritual"], "concentration": s["concentration"],
    "castingTime": s["casting_time"], "range": s["range"], "duration": s.get("duration", ""), "components": "".join(s.get("components", [])),
    "attack": s.get("attack_type"), "dc": (s.get("dc") or {}).get("dc_type", {}).get("index"),
    "damage": dmg(s.get("damage")),
    "heal": s.get("heal_at_slot_level")} for s in SP]
items = {}
for e in EQ:
    items[e["index"]] = {"name": e["name"], "category": e.get("equipment_category", {}).get("name", ""), "weight": round(e.get("weight", 0) / (e.get("quantity") or 1), 4), "cost": f'{e["cost"]["quantity"]} {e["cost"]["unit"]}' if e.get("cost") else ""}
MI = J("Magic-Items")
magic = {m["index"]: {"name": m["name"], "rarity": m.get("rarity", {}).get("name", ""), "category": m.get("equipment_category", {}).get("name", ""), "attune": "requires attunement" in (m.get("desc") or [""])[0].lower()} for m in MI}
COND = J("Conditions")
compendium = {"source": "SRD 5.1, CC-BY-4.0 (Wizards of the Coast)",
    "spells": {s["index"]: {"desc": "\n".join(s.get("desc", [])), "higher": "\n".join(s.get("higher_level", [])), "material": s.get("material", "")} for s in SP},
    "magicItems": {m["index"]: "\n".join(m.get("desc", [])) for m in MI},
    "rules": [{"slug": r["index"], "name": r["name"], "text": r["desc"]} for r in J("Rule-Sections")],
    "conditions": {c["index"]: {"name": c["name"], "text": "\n".join(c.get("desc", []))} for c in COND},
    "equipment": {e["index"]: "\n".join(e.get("desc", [])) for e in EQ if e.get("desc")}}
json.dump(compendium, open(os.path.join(os.path.dirname(__file__), "..", "packages/shared/src/data/srd51-compendium.json"), "w"), separators=(",", ":"))
armor, weapons = {}, {}
for e in EQ:
    if e.get("equipment_category", {}).get("index") == "armor":
        ac = e["armor_class"]
        armor[e["index"]] = {"name": e["name"], "category": e["armor_category"].lower(), "base": ac["base"], "dex": ac["dex_bonus"], "maxDex": ac.get("max_bonus"), "strMin": e.get("str_minimum", 0), "stealthDisadvantage": e.get("stealth_disadvantage", False)}
    if e.get("equipment_category", {}).get("index") == "weapon":
        weapons[e["index"]] = {"name": e["name"], "category": e["weapon_category"].lower(), "ranged": e["weapon_range"] == "Ranged", "damage": (e.get("damage") or {}).get("damage_dice", ""), "damageType": (e.get("damage") or {}).get("damage_type", {}).get("name", ""), "properties": [p["index"] for p in e.get("properties", [])]}
skills = {s["index"]: {"name": s["name"], "ability": s["ability_score"]["index"]} for s in SK}
out = {"source": "System Reference Document 5.1 (SRD 5.1) by Wizards of the Coast LLC, CC-BY-4.0, https://creativecommons.org/licenses/by/4.0/legalcode. Data via the 5e-database project (MIT).",
    "classes": classes, "features": features, "races": races, "traits": traits, "backgrounds": bgs, "feats": feats, "spells": spells, "armor": armor, "weapons": weapons, "skills": skills, "items": items, "magicItems": magic, "conditions": {c["index"]: c["name"] for c in COND}}
dst = os.path.join(os.path.dirname(__file__), "..", "packages/shared/src/data/srd51-offline.json")
json.dump(out, open(dst, "w"), separators=(",", ":"))
print(dst, os.path.getsize(dst))
