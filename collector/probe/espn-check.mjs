// Diagnose why ESPN refuses the collector: one call at a time, same name, log status, headers and body start.
import { writeFileSync, mkdirSync } from "node:fs";
const urls = [
  "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=20261212",
  "https://site.api.espn.com/apis/site/v2/sports/hockey/nhl/scoreboard?dates=20261212",
  "https://site.web.api.espn.com/apis/common/v3/sports/basketball/nba/athletes/3112335/gamelog",
];
const out = [];
for (const url of urls) {
  const res = await fetch(url, { headers: { "user-agent": "parlaybot-collector" } });
  const body = await res.text();
  const h = {};
  for (const k of ["server", "via", "x-cache", "x-amz-cf-id", "x-amz-cf-pop", "content-type", "retry-after", "x-akamai-request-id", "akamai-grn"]) if (res.headers.get(k)) h[k] = res.headers.get(k);
  out.push({ url, status: res.status, headers: h, body: body.slice(0, 600) });
  await new Promise((r) => setTimeout(r, 3000));
}

mkdirSync("collector/probe/out", { recursive: true });
writeFileSync("collector/probe/out/espn-check.json", JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1));
