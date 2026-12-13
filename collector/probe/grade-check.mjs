// Grades a few finished games with the collector's own grader, to check each source end to end.
import { writeFileSync, mkdirSync } from "node:fs";
import { makeFeeds } from "../lib/feeds.mjs";
import { gameLog } from "../lib/espn.mjs";
const now = new Date();
const out = [];
const feeds = makeFeeds({ stateDir: "collector/dev-out/state", now, log: (...a) => out.push(a.join(" ")), rowsFor: async () => [] });
const unitOf = () => "";
const yday = new Date(now.getTime() - 86400e3).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
// NHL: first finished game yesterday, its total and one skater's points.
const nhl = (await feeds.games("nhl", yday)).find((g) => g.state === "post");
if (nhl) {
  out.push(["nhl game", nhl.id, nhl.away, nhl.awayScore, nhl.home, nhl.homeScore]);
  const base = { sport: "nhl", feedGame: nhl.id, start: nhl.start, away: nhl.away, homeTeam: nhl.home };
  out.push(["nhl total o5.5", await feeds.gradeLeg({ ...base, kind: "team", market: "GAME_TOTAL", side: "over", line: 5.5 }, unitOf)]);
  const box = await (await fetch(`https://api-web.nhle.com/v1/gamecenter/${nhl.id}/boxscore`, { headers: { "user-agent": "parlaybot-collector/1.0" } })).json();
  const p = box.playerByGameStats.homeTeam.forwards[0];
  out.push(["nhl player", p.name.default, p.points, "full name for the grader needs first name; using box name"]);
  out.push(["nhl points o0.5", await feeds.gradeLeg({ ...base, kind: "player", market: "POINTS", side: "over", line: 0.5, player: p.name.default, team: nhl.home, opp: nhl.away }, unitOf)]);
}
// NFL: most recent finished game in nflverse, its spread and its leading receiver.
const days = [...Array(6)].map((_, i) => new Date(now.getTime() - (i + 1) * 86400e3).toLocaleDateString("en-CA", { timeZone: "America/New_York" }));
for (const d of days) {
  const g = (await feeds.games("nfl", d)).find((x) => x.state === "post");
  if (!g) continue;
  out.push(["nfl game", g.id, g.espn, g.away, g.awayScore, g.home, g.homeScore]);
  const base = { sport: "nfl", feedGame: g.id, start: g.start, away: g.away, homeTeam: g.home };
  out.push(["nfl ML home", await feeds.gradeLeg({ ...base, kind: "team", market: "MONEY_LINE", side: g.home, team: g.home, homeAway: "home", line: 0 }, unitOf)]);
  out.push(["nfl total o40.5", await feeds.gradeLeg({ ...base, kind: "team", market: "GAME_TOTAL", side: "over", line: 40.5 }, unitOf)]);
  break;
}
// NBA: one player's last game from ESPN's game log, by the Wikidata id.
const rows = await gameLog("nba", "3064440");
const last = rows[0];
out.push(["nba LaVine last", last?.date, last?.opp, last?.id, JSON.stringify(last?.meta), JSON.stringify(last?.raw).slice(0, 300)]);
if (last) out.push(["nba assists o2.5", await feeds.gradeLeg({ sport: "nba", kind: "player", market: "ASSISTS", side: "over", line: 2.5, player: "Zach LaVine", espnId: "3064440", opp: last.opp, start: `${last.date}T23:00:00Z` }, unitOf)]);
mkdirSync("collector/probe/out", { recursive: true });
writeFileSync("collector/probe/out/grade-check.json", JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1));
