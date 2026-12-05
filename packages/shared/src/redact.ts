/** Scrub credentials from anything written to a debug/playtest log. */
const KEY_RE = /(^|_|-)(token|secret|password|passwd|pass|api[_-]?key|apikey|authorization|auth|cookie|set-cookie|session[_-]?secret|private[_-]?key|key[_-]?password|store[_-]?password|bearer|jwt|credential)s?$/i;
const PATTERNS: Array<[RegExp, string]> = [
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer [REDACTED]"],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/g, "[REDACTED_JWT]"],
  [/\bxai-[A-Za-z0-9]{12,}/g, "[REDACTED_KEY]"],
  [/\bsk-[A-Za-z0-9_-]{12,}/g, "[REDACTED_KEY]"],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}/g, "[REDACTED_KEY]"],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/g, "[REDACTED_KEY]"],
  [/\bAKIA[0-9A-Z]{16}\b/g, "[REDACTED_KEY]"],
  [/\btf1_[A-Za-z0-9_-]{6,}/g, "tf1_[REDACTED]"],
  [/([?&](?:token|key|api_key|access_token|code)=)[^&\s"']+/gi, "$1[REDACTED]"],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "[REDACTED_PRIVATE_KEY]"],
  [/((?:password|passwd|secret|api[_-]?key|token)\s*[=:]\s*)["']?[^\s"',;]{4,}/gi, "$1[REDACTED]"],
];

export function redactString(s: string): string {
  let out = s;
  for (const [re, rep] of PATTERNS) out = out.replace(re, rep);
  return out;
}

export function redact<T>(value: T, depth = 0): T {
  if (depth > 12) return "[DEPTH]" as any;
  if (typeof value === "string") return redactString(value) as any;
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1)) as any;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = KEY_RE.test(k) && v != null && v !== "" && typeof v !== "boolean" && typeof v !== "number" ? "[REDACTED]" : redact(v, depth + 1);
    }
    return out as T;
  }
  return value;
}
