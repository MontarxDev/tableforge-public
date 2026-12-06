#!/usr/bin/env node
// Static guard (runs in CI): Tableforge ships local/offline only.
//  1. No shipped code reads a cloud LLM/voice key (stripping one with delete/unset is fine).
//  2. No shipped code points at a cloud LLM host.
//  3. No Fast DM model/preset: the table DM is Smart-only.
//  4. https hosts are allowlisted. Build/setup downloads may name their hosts only
//     under packaging/ or scripts/srd/. Everything else, including CSS, must be local.
// Run: node scripts/guard-offline.mjs
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCOPE = ["packages/host/src", "packages/client/src", "packages/shared/src", "packaging", "scripts"];
const FILE_RE = /\.(m?[jt]sx?|sh|html|json|css|py)$|AppRun$/;

/** Optional free image hosts (no key, failure-tolerant). Only the image-gen client may name them. */
export const OPTIONAL_IMAGE_HOSTS = {
  "image.pollinations.ai": ["packages/host/src/services/image-gen.ts"],
};

/** Hosts a build or a one-time content fetch may name, and the path prefixes where that is allowed. */
export const BUILD_HOSTS = {
  "nodejs.org": ["packaging/"],
  "github.com": ["packaging/", "scripts/srd/"],
  "huggingface.co": ["packaging/"],
  "ollama.com": ["packaging/"],
  "media.online-sheet.com": ["scripts/srd/"],
  "www.online-sheet.com": ["scripts/srd/"],
  "dnd.wizards.com": ["scripts/srd/", "scripts/build-srd51-offline.py", "packages/shared/src/offline-sheet.ts", "packages/shared/src/data/"],
  "creativecommons.org": ["scripts/srd/", "scripts/build-srd51-offline.py", "packages/shared/src/offline-sheet.ts", "packages/shared/src/data/"],
};

const KEYS = "TF_LLM_API_KEY|DREAMCATCHER_GROK_API_KEY|XAI_API_KEY|TF_XAI_API_KEY";
// Fragments so this file does not itself contain the banned model token.
const FAST_DM = new RegExp(["LLM_MODEL_", "FAST", "|TF_LLM_MODEL_", "FAST", "|qwen", "3:8b", "|aiPreset\\s*===?\\s*[\"']fast[\"']"].join(""));
const RULES = [
  { id: "cloud-key-read", re: new RegExp(`(\\b(process\\.env|env|e|E)\\??\\.|\\$\\{?)(${KEYS})\\b`), skip: /\b(delete|unset)\b/ },
  { id: "cloud-llm-host", re: /api\.x\.ai|api\.openai\.com|api\.anthropic\.com/ },
  { id: "fast-dm-model", re: FAST_DM },
];

export function isTestFile(file) {
  return /\.test\.(m?[jt]sx?)$/.test(file);
}

export function isComment(line) {
  return /^\s*(\/\/|\*|\/\*|#(?!!)|<!--)/.test(line);
}

/** Historical eval harness. It is not the table DM and is not scanned for the Fast-model rule. */
export function skipFastRule(file) {
  return file.startsWith("scripts/llm-eval/");
}

export function httpsHosts(line) {
  const hosts = [];
  const re = /https:\/\/([A-Za-z0-9.-]+)/g;
  let m;
  while ((m = re.exec(line))) hosts.push(m[1].replace(/\.$/, "").toLowerCase());
  return hosts;
}

/** LAN and loopback https (phones in the room) are not a cloud host. */
export function isLocalHttpsHost(host) {
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return true;
  if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return true;
  return host === "::1";
}

export function httpsAllowed(file, host) {
  if (isLocalHttpsHost(host)) return true;
  const prefixes = OPTIONAL_IMAGE_HOSTS[host] ?? BUILD_HOSTS[host];
  if (!prefixes) return false;
  return prefixes.some((p) => file === p || file.startsWith(p));
}

/** @param {{ file: string, text: string }[]} files */
export function checkOffline(files) {
  const hits = [];
  for (const { file, text } of files) {
    if (isTestFile(file)) continue;
    text.split("\n").forEach((line, i) => {
      if (isComment(line)) return;
      const where = `${file}:${i + 1}`;
      for (const r of RULES) {
        if (r.id === "fast-dm-model" && skipFastRule(file)) continue;
        if (r.re.test(line) && !(r.skip && r.skip.test(line))) hits.push(`${where} [${r.id}] ${line.trim().slice(0, 140)}`);
      }
      for (const host of httpsHosts(line)) {
        if (!httpsAllowed(file, host)) hits.push(`${where} [https-host] ${host} in ${line.trim().slice(0, 140)}`);
      }
    });
  }
  return hits;
}

export function trackedFiles() {
  return execFileSync("git", ["ls-files", "--", ...SCOPE], { encoding: "utf8" })
    .split("\n")
    .filter((f) => f && FILE_RE.test(f) && !isTestFile(f));
}

function main() {
  const files = trackedFiles().filter((file) => existsSync(file)).map((file) => ({ file, text: readFileSync(file, "utf8") }));
  const hits = checkOffline(files);
  if (hits.length) {
    console.error(`guard-offline: ${hits.length} violation(s). Tableforge is local/offline and Smart-only:\n` + hits.join("\n"));
    process.exit(1);
  }
  console.log(`guard-offline: OK (${files.length} files checked)`);
}

const invoked = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) main();
