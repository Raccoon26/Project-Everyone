import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const secretPatterns = [
  /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/,
  /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{35,})\b/,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/,
  /\bAIza[A-Za-z0-9_-]{35}\b/,
  /\b(?:sk_live_|rk_live_|sk-proj-|xox[baprs]-)[A-Za-z0-9_-]{16,}\b/,
  /(?:^|[\s"'])(?:CLOUDFLARE_API_TOKEN|DATABASE_PASSWORD|OAUTH_CLIENT_SECRET|SESSION_SECRET|NPM_TOKEN)\s*=\s*["']?[A-Za-z0-9+/_-]{16,}/m,
  /https?:\/\/[^/\s:@]+:[^/\s@]{6,}@/,
];

const fileArgs = [
  "ls-files",
  "-z",
  "--cached",
  "--others",
  "--exclude-standard",
];
const names = new Set(
  execFileSync("git", fileArgs, { encoding: "utf8" })
    .split("\0")
    .filter(Boolean),
);
const findings = [];
let inspected = 0;

for (const name of names) {
  if (
    name.startsWith("design/baseline-01c/") ||
    name === "tools/check-secrets.mjs"
  )
    continue;
  if (
    /(?:^|\/)(?:\.env(?:\..+)?|\.dev\.vars(?:\..+)?|id_(?:rsa|ed25519)|[^/]+\.(?:pem|key|p12|pfx))$/i.test(
      name,
    ) &&
    !name.endsWith("/.env.example") &&
    name !== ".env.example"
  ) {
    findings.push(`secret-bearing filename: ${name}`);
    continue;
  }
  let data;
  try {
    data = readFileSync(name);
  } catch (error) {
    if (error.code === "ENOENT") continue;
    throw error;
  }
  if (data.includes(0)) continue;
  inspected++;
  if (secretPatterns.some((pattern) => pattern.test(data.toString("utf8")))) {
    findings.push(`possible secret in ${name}`);
  }
}

if (findings.length) {
  for (const finding of findings) console.error(finding);
  process.exitCode = 1;
} else {
  console.log(`Secret patterns checked in ${inspected} project text files`);
}
