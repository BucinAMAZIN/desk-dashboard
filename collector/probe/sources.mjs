// Test free sources that could replace ESPN's scoreboards, one call at a time, honest name.
import { writeFileSync, mkdirSync } from "node:fs";
const UA = { "user-agent": "parlaybot-collector" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = {};
async function hit(key, url, headers = UA) {
  try {
    const res = await fetch(url, { headers });
    const text = await res.text();
    let json = null; try { json = JSON.parse(text); } catch {}
    out[key] = { url, status: res.status, server: res.headers.get("server"), bytes: text.length, keys: json && typeof json === "object" ? Object.keys(json).slice(0, 15) : null, head: json ? null : text.slice(0, 200) };
    await sleep(2000);
    return json;
  } catch (e) { out[key] = { url, error: String(e) }; await sleep(2000); return null; }
}
// NHL (api-web.nhle.com, NHL's own public feed)
const score = await hit("nhl_score", "https://api-web.nhle.com/v1/score/2026-12-12");
const gid = score?.games?.[0]?.id;
if (score) out.nhl_score.sample = (score.games ?? []).slice(0, 2).map((g) => ({ id: g.id, state: g.gameState, away: g.awayTeam?.abbrev, as: g.awayTeam?.score, home: g.homeTeam?.abbrev, hs: g.homeTeam?.score, start: g.startTimeUTC }));
if (gid) { const box = await hit("nhl_box", `https://api-web.nhle.com/v1/gamecenter/${gid}/boxscore`); if (box) out.nhl_box.players = Object.keys(box.playerByGameStats ?? {}); out.nhl_box.sampleSkater = box?.playerByGameStats?.homeTeam?.forwards?.[0]; }
await hit("nhl_standings", "https://api-web.nhle.com/v1/standings/now");
await hit("nhl_schedule", "https://api-web.nhle.com/v1/schedule/2026-12-13");
// NBA (cdn.nba.com, NBA's own public CDN)
const sched = await hit("nba_schedule", "https://cdn.nba.com/static/json/staticData/scheduleLeagueV2_1.json");
let nbaId = null;
for (const d of sched?.leagueSchedule?.gameDates ?? []) for (const g of d.games ?? []) if (!nbaId && String(g.gameDateEst ?? "").startsWith("2026-12-12")) nbaId = g.gameId;
if (sched) out.nba_schedule.season = sched?.leagueSchedule?.seasonYear, out.nba_schedule.gameId = nbaId;
if (nbaId) { const b = await hit("nba_box", `https://cdn.nba.com/static/json/liveData/boxscore/boxscore_${nbaId}.json`); const p = b?.game?.homeTeam?.players?.[0]; if (b) out.nba_box.sample = { status: b.game?.gameStatusText, home: b.game?.homeTeam?.teamTricode, hs: b.game?.homeTeam?.score, player: p?.name, stats: p?.statistics && Object.keys(p.statistics).slice(0, 30) }; }
// NFL (nflverse open data, CC-BY-4.0, GitHub release assets)
const gh = { ...UA, accept: "application/vnd.github+json", ...(process.env.GITHUB_TOKEN ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}) };
for (const tag of ["stats_player", "schedules", "stats_team"]) {
  const r = await hit(`nfl_${tag}`, `https://api.github.com/repos/nflverse/nflverse-data/releases/tags/${tag}`, gh);
  if (r) out[`nfl_${tag}`].assets2026 = (r.assets ?? []).filter((a) => /2026|games/.test(a.name)).map((a) => [a.name, a.updated_at, a.size]).slice(0, 20);
}
// College (ncaa-api.henrygd.me, an unofficial public proxy of ncaa.com, 3 req/s limit)
await hit("ncaa_mbb", "https://ncaa-api.henrygd.me/scoreboard/basketball-men/d1/2026/12/12/all-conf");
mkdirSync("collector/probe/out", { recursive: true });
writeFileSync("collector/probe/out/sources.json", JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1));
