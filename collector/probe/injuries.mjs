// One-off check: do Sleeper's free player lists (no key, non-commercial use allowed by its docs) carry injury status for NBA, NFL, NHL?
// And does nflverse publish an injuries file for this season?
import { writeFileSync, mkdirSync } from "node:fs";
const UA = { "user-agent": "parlaybot-collector/1.0" };
const out = {};
for (const sport of ["nba", "nfl", "nhl"]) {
  try {
    const r = await fetch(`https://api.sleeper.app/v1/players/${sport}`, { headers: UA });
    const t = await r.text();
    const o = { status: r.status, bytes: t.length };
    if (r.ok) {
      const d = JSON.parse(t);
      const vals = Object.values(d).filter((v) => v && v.team && v.active !== false);
      o.players = Object.keys(d).length; o.onTeams = vals.length;
      const c = {}; for (const v of vals) c[v.injury_status ?? "none"] = (c[v.injury_status ?? "none"] ?? 0) + 1; o.statuses = c;
      o.samples = vals.filter((v) => v.injury_status).slice(0, 6).map((v) => ({ name: v.full_name, team: v.team, status: v.injury_status, part: v.injury_body_part, start: v.injury_start_date, newsUpdated: v.news_updated }));
      o.fields = Object.keys(vals[0] ?? {}).slice(0, 60);
    }
    out[`sleeper_${sport}`] = o;
  } catch (e) { out[`sleeper_${sport}`] = { error: String(e) }; }
  await new Promise((r) => setTimeout(r, 1500));
}
for (const url of ["https://github.com/nflverse/nflverse-data/releases/download/injuries/injuries_2026.csv"]) {
  try {
    const r = await fetch(url, { headers: UA, redirect: "follow" }); const t = await r.text();
    out.nflverse_injuries = { status: r.status, bytes: t.length, head: t.split("\n").slice(0, 3) };
  } catch (e) { out.nflverse_injuries = { error: String(e) }; }
}
mkdirSync("collector/probe/out", { recursive: true });
writeFileSync("collector/probe/out/injuries.json", JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1).slice(0, 4000));
