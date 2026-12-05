import { successChance, type RulingView } from "./useRulings";

export type RulingTip = { title: string; text: string };

const ABILITY: Record<string, string> = {
  str: "Strength (muscle and athletic power)",
  dex: "Dexterity (balance, reflexes, and fine movement)",
  con: "Constitution (grit and staying power)",
  int: "Intelligence (memory and reasoning)",
  wis: "Wisdom (awareness and will)",
  cha: "Charisma (force of personality)",
};

const TIME: Record<string, string> = {
  action: "This uses your Action — the main thing you do on your turn.",
  bonus_action: "This uses your Bonus action — a quicker extra thing you can do on your turn, if you still have one.",
  reaction: "This uses your Reaction — a once-per-round response, usually on someone else's turn.",
  movement: "This is part of your move, not a separate Action.",
  free: "This doesn't cost an Action.",
  minutes: "This takes some time, rather than a single turn.",
};

const slotName = (slot: string) => (slot === "bonus" ? "bonus action" : slot === "reaction" ? "reaction" : "action");

function abilityLine(ability?: string) {
  return ABILITY[String(ability ?? "").toLowerCase()] ?? (ability ? String(ability) : "an ability");
}

/** Plain-language tips for a ruling card when New player tips is on. */
export function explainRuling(r: RulingView, opts: { mine?: boolean } = {}): RulingTip[] {
  const mine = Boolean(opts.mine);
  const your = mine ? "your" : `${r.characterName || "their"}`;
  const ru = r.ruling;
  const tips: RulingTip[] = [];
  const res = r.result;

  if (res) {
    if (res.outcome === "auto" || ru.verdict === "impossible") {
      tips.push({
        title: ru.verdict === "impossible" ? "Not possible" : "No roll needed",
        text: ru.verdict === "impossible"
          ? "The DM says this can't work, so there's no roll. Try a different approach."
          : "This just works — no roll is needed.",
      });
      return tips;
    }
    const atk = ru.attack;
    const total = res.total;
    const dc = res.dc ?? ru.check?.dc;
    if (total != null) {
      if (atk) {
        if (res.outcome === "success" && res.kept === 20) {
          tips.push({ title: "What happened", text: `A natural 20 on the die is a critical hit. The attack hits ${atk.targetName} and deals extra damage.` });
        } else if (res.outcome === "success") {
          tips.push({ title: "What happened", text: `Your total of ${total}${dc != null ? ` met or beat ${atk.targetName}'s Armor Class (${dc})` : ""}, so the attack hits.` });
        } else {
          tips.push({ title: "What happened", text: `Your total of ${total}${dc != null ? ` was short of ${atk.targetName}'s Armor Class (${dc})` : ""}, so the attack misses.` });
        }
      } else if (res.outcome === "fail_by_5") {
        tips.push({ title: "What happened", text: `You needed ${dc ?? "the DC"} and got ${total} — at least 5 short, so the worse failure happens.` });
      } else if (res.outcome === "success") {
        tips.push({ title: "What happened", text: `You needed ${dc ?? "the DC"} and got ${total}, so this works.` });
      } else {
        tips.push({ title: "What happened", text: `You needed ${dc ?? "the DC"} and got ${total}, so this doesn't work.` });
      }
    }
    return tips;
  }

  if (ru.verdict === "impossible") {
    tips.push({ title: "Not possible", text: "The DM says this can't work, so there's no roll. You can cancel and try something else." });
    return tips;
  }

  const c = ru.check;
  const atk = ru.attack ?? null;
  const mode = (r.math?.mode ?? ru.mode ?? "normal") as "normal" | "advantage" | "disadvantage";
  const bonus = typeof r.bonus === "number" ? r.bonus : null;
  const reasons = r.math?.modeReasons?.length ? r.math.modeReasons : ru.modeReason ? [ru.modeReason] : [];
  const why = reasons.length ? `, because ${reasons.join("; ").replace(/^\w/, (ch) => ch.toLowerCase())}` : "";

  if (c) {
    if (atk) {
      const ac = c.dc > 0 ? ` Their Armor Class is ${c.dc} — that's how hard they are to hit.` : " Their Armor Class may be hidden.";
      tips.push({
        title: "The roll",
        text: `This is an attack roll with ${atk.weapon} against ${atk.targetName}. Roll a d20 and add ${your} attack bonus. A hit means the total meets or beats their Armor Class.${ac}`,
      });
    } else if (c.type === "save") {
      tips.push({
        title: "The roll",
        text: `This is a ${abilityLine(c.ability)} saving throw — a last-chance roll to resist something happening to you. Roll a d20 and add ${your} bonus.${c.dc != null ? ` You need ${c.dc} or higher.` : ""}`,
      });
    } else {
      const need = c.dc != null ? ` You need ${c.dc} or higher${c.difficulty ? ` (${c.difficulty})` : ""}.` : "";
      const skill = c.skill ? String(c.skill) : "";
      const article = skill && /^[aeiou]/i.test(skill) ? "an" : "a";
      tips.push({
        title: "The roll",
        text: skill
          ? `This is ${article} ${skill} check, based on ${abilityLine(c.ability)}. Roll a d20 and add ${your} bonus.${need}`
          : `This is a ${abilityLine(c.ability)} check. Roll a d20 and add ${your} bonus.${need}`,
      });
    }
    if (bonus != null && c.dc != null && c.dc > 0 && !r.math?.autoFail) {
      const pct = Math.round(successChance(c.dc, bonus, mode) * 100);
      tips.push({ title: "The odds", text: `With ${your} ${bonus >= 0 ? `+${bonus}` : bonus} bonus, this succeeds about ${pct}% of the time.` });
    }
    if (mode === "advantage") tips.push({ title: "Advantage", text: `Roll two d20s and keep the higher number${why}.` });
    if (mode === "disadvantage") tips.push({ title: "Disadvantage", text: `Roll two d20s and keep the lower number${why}.` });
    if (r.math?.autoFail) tips.push({ title: "Automatic failure", text: String(r.math.autoFail) });
  } else if (ru.verdict === "feasible") {
    tips.push({ title: "No roll needed", text: "The DM says this just works. Confirm it to go ahead, or cancel to take it back." });
  }

  const cost = ru.time?.cost;
  if (cost === "minutes" && ru.time?.minutes) {
    tips.push({ title: "What it costs", text: `This takes about ${ru.time.minutes} minute${ru.time.minutes === 1 ? "" : "s"}, rather than a single turn.` });
  } else if (cost && TIME[cost]) {
    tips.push({ title: "What it costs", text: TIME[cost] });
  }

  if (r.economy && !r.economy.ok && r.economy.waitTurn) {
    tips.push({
      title: "Wait for your turn",
      text: `In a fight everyone acts in initiative order. ${r.economy.nowUp ?? "Someone else"} is up now; this card unlocks by itself on ${mine ? "your" : "their"} turn, so there's no need to tap it again.`,
    });
  } else if (r.economy && !r.economy.ok) {
    tips.push({
      title: "Used up",
      text: `You've already used your ${slotName(r.economy.slot)} this turn.${mine ? " The DM can still allow this." : " The DM can allow it anyway."}`,
    });
  }

  if (c) {
    tips.push({
      title: "Your choices",
      text: mine
        ? `Roll makes the check. Never mind takes the attempt back.`
        : `Roll makes the check for them. Cancel takes the attempt back.`,
    });
  }

  return tips;
}
