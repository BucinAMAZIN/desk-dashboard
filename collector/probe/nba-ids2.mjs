// Probe: check hand-listed ESPN ids (players Wikidata lacks) and ESPN's gameDate format.
import { writeFileSync, mkdirSync } from "node:fs";
const UA = { "user-agent": "parlaybot-collector/1.0" };
const ids = { "Kevin Durant": "3202", "Jayson Tatum": "4065648", "Shai Gilgeous-Alexander": "4278073", "Marcus Smart": "2990992", "Derrick White": "3078576", "Brook Lopez": "3448", "Jakob Poeltl": "3134908", "Zach LaVine": "3064440" };
const out = {};
for (const [name, id] of Object.entries(ids)) {
  const a = await fetch(`https://site.web.api.espn.com/apis/common/v3/sports/basketball/nba/athletes/${id}`, { headers: UA });
  const aj = a.ok ? await a.json() : null;
  const g = await fetch(`https://site.web.api.espn.com/apis/common/v3/sports/basketball/nba/athletes/${id}/gamelog`, { headers: UA });
  const gj = g.ok ? await g.json() : null;
  const ev = Object.values(gj?.events ?? {}).sort((x, y) => String(y.gameDate).localeCompare(String(x.gameDate))).slice(0, 3);
  out[name] = { id, status: [a.status, g.status], espnName: aj?.athlete?.displayName ?? null, team: aj?.athlete?.team?.abbreviation ?? null, recent: ev.map((e) => [e.gameDate, e.atVs, e.opponent?.abbreviation]) };
}
mkdirSync("collector/probe/out", { recursive: true });
writeFileSync("collector/probe/out/nba-ids2.json", JSON.stringify(out, null, 1));
console.log(JSON.stringify(out));
