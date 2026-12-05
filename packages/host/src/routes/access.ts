import { eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { maps } from "../db/schema.js";
import { verifyToken } from "../auth/session-token.js";
import { getCampaign } from "../services/campaigns.js";
import { getCharacter, isCampaignDm } from "../services/characters.js";
import { getCombat } from "../services/combat.js";
import { campaignForSession } from "../services/realtime.js";
import { isCampaignMember } from "./table.js";

type Rule = {
  re: RegExp;
  /** Which HTTP methods the rule covers (default: all). */
  methods?: string[];
  role: "dm" | "member";
  campaign: (db: Db, id: string) => string | null;
};

const byCampaign = (db: Db, id: string) => (getCampaign(db, id) ? id : null);
const bySession = (db: Db, id: string) => campaignForSession(db, id);
const byCombat = (db: Db, id: string) => {
  const s = getCombat(id);
  return s ? campaignForSession(db, s.sessionId) : null;
};
const byCharacter = (db: Db, id: string) => getCharacter(db, id)?.campaignId ?? null;
const byOldMap = (db: Db, id: string) => db.select({ c: maps.campaignId }).from(maps).where(eq(maps.id, id)).get()?.c ?? null;

const WRITE = ["POST", "PUT", "PATCH", "DELETE"];

/**
 * Campaign access policy, enforced in one place for routes that predate per-route checks.
 * First matching rule wins. DM-only: prep secrets, campaign memory, exports, roll overrides,
 * vetoes, legacy maps and every combat mutation. Member-only: anything else under a campaign,
 * session, combat or character id. Unknown ids / missing tokens fall through to the route
 * (404 / 401).
 */
const RULES: Rule[] = [
  { re: /^\/api\/campaigns\/(join|import)$/, role: "member", campaign: () => null },
  { re: /^\/api\/campaigns\/([^/]+)\/(secrets|scenes|memory|memory\/retrieve|export|roll-overrides|maps|maps\/import-uvtt|maps\/generate)$/, role: "dm", campaign: byCampaign },
  { re: /^\/api\/campaigns\/([^/]+)(\/.*)?$/, role: "member", campaign: byCampaign },
  { re: /^\/api\/sessions\/([^/]+)\/(veto-last|combat)$/, methods: WRITE, role: "dm", campaign: bySession },
  { re: /^\/api\/sessions\/([^/]+)(\/.*)?$/, role: "member", campaign: bySession },
  // Simultaneous planning: players submit/lock their own intents and take their reactions; routes enforce ownership.
  { re: /^\/api\/combat\/([^/]+)\/sim\/(intent|ready|reaction)$/, methods: WRITE, role: "member", campaign: byCombat },
  { re: /^\/api\/combat\/([^/]+)(\/.*)?$/, methods: WRITE, role: "dm", campaign: byCombat },
  { re: /^\/api\/combat\/([^/]+)$/, role: "member", campaign: byCombat },
  { re: /^\/api\/maps\/([^/]+)\/(reveal|export-uvtt)$/, role: "dm", campaign: byOldMap },
  { re: /^\/api\/characters\/([^/]+)(\/.*)?$/, role: "member", campaign: byCharacter },
];

export function accessGuard(db: Db, sessionSecret: string) {
  return async (c: any, next: () => Promise<void>) => {
    const path: string = c.req.path;
    const method: string = c.req.method;
    const rule = RULES.find((r) => r.re.test(path) && (!r.methods || r.methods.includes(method)));
    if (!rule) return next();
    const id = path.match(rule.re)?.[1] ?? "";
    const campaignId = rule.campaign(db, id);
    if (!campaignId) return next();
    const token = (c.req.header("authorization") ?? "").replace(/^Bearer\s+/i, "") || c.req.query("token") || "";
    let userId: string;
    try {
      userId = verifyToken(token, sessionSecret).userId;
    } catch {
      return next(); // the route's own auth answers 401
    }
    const isDm = isCampaignDm(db, campaignId, userId);
    if (rule.role === "dm" && !isDm) return c.json({ error: "DM only" }, 403);
    if (!isDm && !isCampaignMember(db, campaignId, userId)) return c.json({ error: "Not allowed" }, 403);
    c.set("viewerIsDm", isDm);
    return next();
  };
}
