// Shapes check: NHL club stats and game log, nflverse asset names, and Wikidata's ESPN NBA id property.
import { writeFileSync } from "node:fs";
const UA = { "user-agent": "parlaybot-collector/1.0", "accept-encoding": "gzip" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = {};
const j = async (k, url, h = UA) => { try { const r = await fetch(url, { headers: h, signal: AbortSignal.timeout(30000) }); const t = await r.text(); out[k] = { url, status: r.status }; await sleep(1500); try { return JSON.parse(t); } catch { out[k].head = t.slice(0, 300); return null; } } catch (e) { out[k] = { url, error: String(e) }; return null; } };
const cs = await j("nhl_club", "https://api-web.nhle.com/v1/club-stats/BOS/now");
if (cs) out.nhl_club.keys = Object.keys(cs), out.nhl_club.skater = cs.skaters?.[0];
const pid = cs?.skaters?.[0]?.playerId;
if (pid) { const gl = await j("nhl_log", `https://api-web.nhle.com/v1/player/${pid}/game-log/now`); if (gl) out.nhl_log.keys = Object.keys(gl), out.nhl_log.row = gl.gameLog?.[0]; }
const gh = { ...UA, accept: "application/vnd.github+json", ...(process.env.GITHUB_TOKEN ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}) };
for (const tag of ["stats_player", "stats_team", "schedules", "players"]) { const r = await j(`nfl_${tag}`, `https://api.github.com/repos/nflverse/nflverse-data/releases/tags/${tag}`, gh); if (r) out[`nfl_${tag}`].names = (r.assets ?? []).map((a) => a.name).filter((n) => /2026|^games|^players/.test(n) && /csv(\.gz)?$/.test(n)); }
// First lines of the weekly player stats and games files.
const head = async (k, url) => { try { const r = await fetch(url, { headers: UA, redirect: "follow", signal: AbortSignal.timeout(60000) }); const t = await r.text(); out[k] = { url, status: r.status, lines: t.split("\n").slice(0, 3) }; } catch (e) { out[k] = { url, error: String(e) }; } await sleep(1500); };
const wk = (out.nfl_stats_player?.names ?? []).find((n) => /week.*2026\.csv$/.test(n));
if (wk) await head("nfl_week_csv", `https://github.com/nflverse/nflverse-data/releases/download/stats_player/${wk}`);
await head("nfl_games_csv", "https://github.com/nflverse/nflverse-data/releases/download/schedules/games.csv");
// Wikidata: claims of an NBA player's item, then the labels of its ESPN-looking properties.
const ent = await j("wd_item", "https://www.wikidata.org/wiki/Special:EntityData/Q106818507.json");
const claims = ent?.entities?.Q106818507?.claims ?? {};
const props = Object.keys(claims).filter((p) => claims[p]?.[0]?.mainsnak?.datatype === "external-id");
if (props.length) {
  const lab = await j("wd_props", `https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&props=labels&languages=en&ids=${props.slice(0, 50).join("|")}`);
  out.wd_props.espn = props.map((p) => [p, lab?.entities?.[p]?.labels?.en?.value, claims[p][0].mainsnak.datavalue?.value]).filter(([, l]) => /espn|nba/i.test(l ?? ""));
}
writeFileSync("collector/probe/out/ids.json", JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1));
