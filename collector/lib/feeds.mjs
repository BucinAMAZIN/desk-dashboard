// Schedules, final scores, box scores and player history without ESPN's scoreboards (ESPN refuses those
// calls from GitHub's servers). Sources, all free and open:
//  - NHL: the NHL's own public feed, api-web.nhle.com (scores, box scores, team rosters, player game logs).
//  - NFL: nflverse open data (CC-BY-4.0) on GitHub releases: games.csv and weekly player stats, updated daily.
//  - NBA: games and start times from Linemate's own rows; player history and results from ESPN's player
//    game logs (that feed answers), with ESPN player ids from Wikidata (CC0, property P3685).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { MARKETS, canon, familyOf, mlbLine, nameKey, settle, settleTeam, findPlayer, num } from "./shared.js";
import { gameLog } from "./espn.mjs";
import { logLine } from "./enrich.mjs";
import { NFL_PARKS, weatherAt } from "./weather.mjs";

const UA = { "user-agent": "parlaybot-collector/1.0", "accept-encoding": "gzip" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const round1 = (x) => (x == null ? null : Math.round(x * 10) / 10);
let lastCall = 0;
/** One request at a time with a short gap, retried on server errors. */
async function fetchText(url, { gap = 250, headers = UA } = {}) {
  for (let i = 0; ; i++) {
    const wait = lastCall + gap - Date.now();
    if (wait > 0) await sleep(wait);
    lastCall = Date.now();
    try {
      const res = await fetch(url, { headers, redirect: "follow", signal: AbortSignal.timeout(45000) });
      if (res.ok) return Buffer.from(await res.arrayBuffer());
      if (i >= 2 || (res.status < 500 && res.status !== 429)) throw new Error(`${res.status} ${url}`);
    } catch (e) {
      if (i >= 2) throw e;
    }
    await sleep(1500 * (i + 1));
  }
}
const getJson = async (url, o) => JSON.parse((await fetchText(url, o)).toString("utf8"));

function parseCsv(text) {
  const rows = [];
  let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else if (ch !== "\r") cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const head = rows.shift() ?? [];
  return rows.filter((r) => r.length > 1).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));
}

/** Eastern wall-clock date and time to an ISO instant. */
function etToIso(date, time) {
  const [hh, mm] = String(time || "13:00").split(":").map(Number);
  const noon = new Date(`${date}T12:00:00Z`);
  const etNoon = Number(noon.toLocaleString("en-US", { timeZone: "America/New_York", hour: "numeric", hour12: false })) % 24;
  const off = 12 - etNoon; // 5 in winter, 4 in summer
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, hh + off, mm || 0)).toISOString();
}
const stateOf = (startIso, final, now) => (final ? "post" : Date.parse(startIso) > now.getTime() ? "pre" : "in");

// ======================= NHL =======================
const nhlScoreCache = new Map();
async function nhlScore(date) {
  if (!nhlScoreCache.has(date)) nhlScoreCache.set(date, await getJson(`https://api-web.nhle.com/v1/score/${date}`));
  return nhlScoreCache.get(date);
}
function nhlTeam(t) {
  const name = t?.commonName?.default ?? t?.name?.default ?? "";
  const loc = t?.placeName?.default ?? "";
  return { abbr: canon(t?.abbrev, "nhl"), displayName: [loc, name].filter(Boolean).join(" ") || t?.abbrev, location: loc, name, shortDisplayName: name };
}
async function nhlGames(date, now) {
  const json = await nhlScore(date);
  return (json.games ?? []).filter((g) => (g.gameDate ?? date) === date).map((g) => {
    const final = ["OFF", "FINAL"].includes(g.gameState);
    return {
      id: String(g.id), espn: null, start: g.startTimeUTC, state: final ? "post" : ["LIVE", "CRIT"].includes(g.gameState) ? "in" : stateOf(g.startTimeUTC, false, now),
      away: canon(g.awayTeam?.abbrev, "nhl"), home: canon(g.homeTeam?.abbrev, "nhl"), awayId: canon(g.awayTeam?.abbrev, "nhl"), homeId: canon(g.homeTeam?.abbrev, "nhl"),
      awayScore: g.awayTeam?.score ?? null, homeScore: g.homeTeam?.score ?? null, awayTeam: nhlTeam(g.awayTeam), homeTeam: nhlTeam(g.homeTeam),
    };
  });
}
const toiMin = (v) => { const n = v == null ? null : num(String(v)); return n == null ? null : Math.round(n * 100) / 100; };
async function nhlBox(id) {
  const b = await getJson(`https://api-web.nhle.com/v1/gamecenter/${id}/boxscore`);
  const players = [];
  for (const side of ["awayTeam", "homeTeam"]) {
    const team = canon(b[side]?.abbrev, "nhl");
    const g = b.playerByGameStats?.[side] ?? {};
    for (const p of [...(g.forwards ?? []), ...(g.defense ?? []), ...(g.defensemen ?? [])]) {
      players.push({ name: p.name?.default ?? "", id: String(p.playerId ?? ""), team, didNotPlay: false, stats: { goals: p.goals ?? 0, assists: p.assists ?? 0, sog: p.sog ?? p.shots ?? 0, toi: toiMin(p.toi), ppg: p.powerPlayGoals ?? null, pm: p.plusMinus ?? null, hits: p.hits ?? null, blk: p.blockedShots ?? null, pim: p.pim ?? null, shifts: p.shifts ?? null, fo: p.faceoffWinningPctg ?? null } });
    }
  }
  return {
    final: ["OFF", "FINAL"].includes(b.gameState), away: canon(b.awayTeam?.abbrev, "nhl"), home: canon(b.homeTeam?.abbrev, "nhl"),
    awayScore: b.awayTeam?.score ?? null, homeScore: b.homeTeam?.score ?? null, players, partial: true,
  };
}
const nhlRoster = new Map();
async function nhlPlayerId(team, name) {
  if (!nhlRoster.has(team)) {
    const cs = await getJson(`https://api-web.nhle.com/v1/club-stats/${team === "WAS" ? "WSH" : team}/now`);
    nhlRoster.set(team, [...(cs.skaters ?? [])].map((s) => ({ id: s.playerId, name: `${s.firstName?.default ?? ""} ${s.lastName?.default ?? ""}`.trim() })));
  }
  const list = nhlRoster.get(team);
  const k = nameKey(name);
  const last = k.split(" ").slice(1).join(" ");
  return (list.find((p) => nameKey(p.name) === k) ?? list.find((p) => nameKey(p.name).split(" ").slice(1).join(" ") === last && nameKey(p.name)[0] === k[0]))?.id ?? null;
}
async function nhlLog(id) {
  const j = await getJson(`https://api-web.nhle.com/v1/player/${id}/game-log/now`);
  return (j.gameLog ?? []).map((r) => ({ date: r.gameDate, opp: canon(r.opponentAbbrev, "nhl"), gameId: String(r.gameId), line: { goals: r.goals ?? 0, assists: r.assists ?? 0, sog: r.shots ?? 0, toi: toiMin(r.toi), ppp: r.powerPlayPoints ?? null, shifts: r.shifts ?? null },
    box: { g: r.goals ?? 0, a: r.assists ?? 0, sog: r.shots ?? 0, toi: toiMin(r.toi), ppp: r.powerPlayPoints ?? null, pm: r.plusMinus ?? null, pim: r.pim ?? null, sh: r.shifts ?? null } }))
    .sort((a, b) => b.date.localeCompare(a.date));
}

// ======================= NFL (nflverse) =======================
const NFLV = "https://github.com/nflverse/nflverse-data/releases/download";
let nflGamesRows = null, nflWeekRows = null;
const SEASON = (now) => { const y = Number(now.toISOString().slice(0, 4)); return now.getUTCMonth() < 6 ? y - 1 : y; };
async function nflGamesAll(now) {
  if (!nflGamesRows) {
    const rows = parseCsv(gunzipSync(await fetchText(`${NFLV}/schedules/games.csv.gz`)).toString("utf8"));
    nflGamesRows = rows.filter((r) => Number(r.season) === SEASON(now));
  }
  return nflGamesRows;
}
async function nflWeek(now) {
  if (!nflWeekRows) nflWeekRows = parseCsv(gunzipSync(await fetchText(`${NFLV}/stats_player/stats_player_week_${SEASON(now)}.csv.gz`)).toString("utf8"));
  return nflWeekRows;
}
const n0 = (v) => (v === "" || v == null ? 0 : Number(v));
function nflLine(r) {
  return {
    passYds: r.attempts && n0(r.attempts) > 0 ? n0(r.passing_yards) : null, rushYds: n0(r.rushing_yards), recYds: n0(r.receiving_yards), receptions: n0(r.receptions),
    rushAtt: n0(r.carries), passTd: n0(r.attempts) > 0 ? n0(r.passing_tds) : null, ints: n0(r.attempts) > 0 ? n0(r.passing_interceptions ?? r.interceptions) : null,
    rushTd: n0(r.rushing_tds), recTd: n0(r.receiving_tds),
  };
}
function nflGameOut(r, now) {
  const start = etToIso(r.gameday, r.gametime);
  const final = r.away_score !== "" && r.home_score !== "";
  const team = (c) => ({ abbr: canon(c, "nfl"), displayName: canon(c, "nfl"), location: "", name: "", shortDisplayName: canon(c, "nfl") });
  return {
    id: r.game_id, espn: r.espn || null, start, state: stateOf(start, final, now), date: r.gameday,
    away: canon(r.away_team, "nfl"), home: canon(r.home_team, "nfl"), awayId: canon(r.away_team, "nfl"), homeId: canon(r.home_team, "nfl"),
    awayScore: final ? Number(r.away_score) : null, homeScore: final ? Number(r.home_score) : null, awayTeam: team(r.away_team), homeTeam: team(r.home_team),
  };
}
async function nflGames(date, now) {
  return (await nflGamesAll(now)).filter((r) => r.gameday === date).map((r) => nflGameOut(r, now));
}
async function nflBox(id, now) {
  const g = (await nflGamesAll(now)).find((r) => r.game_id === id);
  if (!g) return null;
  const game = nflGameOut(g, now);
  const stats = (await nflWeek(now)).filter((r) => r.game_id === id);
  return {
    final: game.state === "post" && stats.length > 0, away: game.away, home: game.home, awayScore: game.awayScore, homeScore: game.homeScore, partial: true,
    players: stats.map((r) => ({ name: r.player_display_name || r.player_name, id: r.player_id, team: canon(r.team, "nfl"), didNotPlay: false, stats: nflLine(r) })),
  };
}
async function nflHistory(name, team, now) {
  const games = new Map((await nflGamesAll(now)).map((g) => [g.game_id, g.gameday]));
  const k = nameKey(name);
  const mine = (await nflWeek(now)).filter((r) => nameKey(r.player_display_name || r.player_name) === k && (!team || canon(r.team, "nfl") === team));
  const rowsBy = new Map((await nflGamesAll(now)).map((g) => [g.game_id, g]));
  return mine.map((r) => ({ date: games.get(r.game_id) ?? "", opp: canon(r.opponent_team, "nfl"), gameId: r.game_id, line: nflLine(r), box: nflBoxLine(r), sc: nflScore(rowsBy.get(r.game_id), canon(r.team, "nfl")) })).sort((a, b) => b.date.localeCompare(a.date));
}

/** One NFL player's box line, kept short: passing, rushing and receiving. */
function nflBoxLine(r) {
  const v = (k) => (r[k] === "" || r[k] == null ? null : Number(r[k]));
  const out = { cmp: v("completions"), att: v("attempts"), py: v("passing_yards"), car: v("carries"), ry: v("rushing_yards"), tgt: v("targets"), rec: v("receptions"), rcy: v("receiving_yards"), td: (v("passing_tds") ?? 0) + (v("rushing_tds") ?? 0) + (v("receiving_tds") ?? 0) };
  return Object.fromEntries(Object.entries(out).filter(([k, x]) => x != null && !(x === 0 && ["cmp", "att", "py", "car", "ry", "tgt", "rec", "rcy"].includes(k))));
}
/** [team's points, opponent's points] for one finished NFL game. */
function nflScore(g, team) {
  if (!g || g.home_score === "" || g.away_score === "") return null;
  const home = canon(g.home_team, "nfl") === team;
  return home ? [Number(g.home_score), Number(g.away_score)] : [Number(g.away_score), Number(g.home_score)];
}

const NFL_KEEP = ["completions", "attempts", "carries", "targets", "receptions", "target_share", "air_yards_share", "wopr", "passing_air_yards", "receiving_air_yards", "sacks_suffered", "passing_yards", "rushing_yards", "receiving_yards"];
/** One player's weekly nflverse rows, newest first, with the date of each game and the fields the ledger keeps. */
async function nflRows(name, team, now) {
  const games = new Map((await nflGamesAll(now)).map((g) => [g.game_id, g.gameday]));
  const k = nameKey(name);
  return (await nflWeek(now))
    .filter((r) => nameKey(r.player_display_name || r.player_name) === k && (!team || canon(r.team, "nfl") === team))
    .map((r) => ({ date: games.get(r.game_id) ?? "", gameId: r.game_id, keep: Object.fromEntries(NFL_KEEP.filter((f) => r[f] !== "" && r[f] != null).map((f) => [f, Number(r[f])])) }))
    .sort((a, b) => b.date.localeCompare(a.date));
}
let nflSnaps = null;
/** nflverse snap counts (from Pro Football Reference), by game and player; empty if the file isn't there. */
async function nflSnapFor(gameId, name, team, now) {
  if (nflSnaps == null) {
    nflSnaps = [];
    for (const url of [`${NFLV}/snap_counts/snap_counts_${SEASON(now)}.csv.gz`, `${NFLV}/snap_counts/snap_counts_${SEASON(now)}.csv`]) {
      try { const buf = await fetchText(url); nflSnaps = parseCsv((url.endsWith(".gz") ? gunzipSync(buf) : buf).toString("utf8")); break; } catch { /* try the next */ }
    }
  }
  const k = nameKey(name);
  const r = nflSnaps.find((x) => x.game_id === gameId && nameKey(x.player) === k && (!team || canon(x.team, "nfl") === team));
  return r ? { snaps: Number(r.offense_snaps || 0), snapPct: r.offense_pct === "" ? null : Number(r.offense_pct) } : null;
}

// ======================= NBA (Linemate games + ESPN game logs) =======================
let nbaIds = null;
const nbaNoId = new Set();
/** ESPN NBA player ids by name, from Wikidata, cached for a week. */
const NBA_IDS_EXTRA = JSON.parse(readFileSync(new URL("./nba-ids-extra.json", import.meta.url), "utf8")).ids;
async function nbaIdMap(stateDir, now, log) {
  if (nbaIds) return nbaIds;
  const f = `${stateDir}/ids/nba-espn.json`;
  const saved = existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : null;
  // Wikidata lacks some players, even stars. A short hand list (each id checked against ESPN's own player page) fills those names only.
  const fill = (m) => { for (const [k, v] of Object.entries(NBA_IDS_EXTRA)) m[nameKey(k)] ??= v; return m; };
  if (saved && now.getTime() - Date.parse(saved.at) < 7 * 86400e3) return (nbaIds = fill({ ...saved.byName }));
  try {
    const q = 'SELECT ?espn ?name WHERE { ?p wdt:P3685 ?espn . ?p rdfs:label ?name . FILTER(lang(?name) = "en") }';
    const j = await getJson(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(q)}`, { headers: { ...UA, accept: "application/sparql-results+json" }, gap: 1000 });
    const byName = {};
    for (const b of j.results?.bindings ?? []) {
      const k = nameKey(b.name?.value);
      const id = String(b.espn?.value ?? "");
      if (!k || !/^\d+$/.test(id)) continue;
      // Same name twice: keep the newer (larger) ESPN id, the active player in almost every case.
      if (!byName[k] || Number(id) > Number(byName[k])) byName[k] = id;
    }
    mkdirSync(`${stateDir}/ids`, { recursive: true });
    writeFileSync(f, JSON.stringify({ at: now.toISOString(), src: "Wikidata P3685", byName }));
    log(`  NBA ids from Wikidata: ${Object.keys(byName).length}`);
    return (nbaIds = fill({ ...byName }));
  } catch (e) {
    log(`  NBA ids: ${e.message}`);
    return (nbaIds = fill({ ...(saved?.byName ?? {}) }));
  }
}
function nbaGames(date, rows, now) {
  const seen = new Map();
  const compact = date.replace(/-/g, "");
  for (const r of rows) {
    if (!r.gameId?.startsWith(compact) || seen.has(r.gameId)) continue;
    const [, a, h] = r.gameId.split("-");
    const teams = [r.team, r.opposingTeam].filter(Boolean);
    const t = (code) => { const x = teams.find((y) => y.code === code) ?? {}; return { abbr: canon(code, "nba"), displayName: [x.city, x.name].filter(Boolean).join(" ") || code, location: x.city ?? "", name: x.name ?? "", shortDisplayName: x.name ?? code }; };
    const start = r.timestamp ? new Date(r.timestamp).toISOString() : null;
    if (!start) continue;
    seen.set(r.gameId, { id: r.gameId, espn: null, start, state: stateOf(start, false, now), away: canon(a, "nba"), home: canon(h, "nba"), awayId: canon(a, "nba"), homeId: canon(h, "nba"), awayScore: null, homeScore: null, awayTeam: t(a), homeTeam: t(h) });
  }
  return [...seen.values()];
}
const logCache = new Map();
/** One NBA player's box line from ESPN's game log, kept short. */
function nbaBoxLine(raw) {
  const n = (...ks) => { for (const k of ks) if (raw[k] != null) return raw[k]; return null; };
  return {
    min: n("minutes"), pts: n("points"), reb: n("totalRebounds", "rebounds"), ast: n("assists"),
    fgm: n("fieldGoalsMade-fieldGoalsAttempted", "fieldGoalsMade"), fga: n("fieldGoalsAttempted"),
    tpm: n("threePointFieldGoalsMade-threePointFieldGoalsAttempted", "threePointFieldGoalsMade"), tpa: n("threePointFieldGoalsAttempted"),
    ftm: n("freeThrowsMade-freeThrowsAttempted", "freeThrowsMade"), fta: n("freeThrowsAttempted"),
    stl: n("steals"), blk: n("blocks"), to: n("turnovers"), pf: n("fouls", "personalFouls"),
  };
}
/** [team's points, opponent's points] from a game log row. */
function nbaScore(r) {
  const h = r.meta?.homeScore, a = r.meta?.awayScore;
  if (h == null || a == null) return null;
  return r.home ? [h, a] : [a, h];
}
async function espnLog(id) {
  if (!logCache.has(id)) logCache.set(id, await gameLog("nba", id));
  return logCache.get(id);
}

// ======================= MLB (ESPN game logs, ids from Wikidata P3571) =======================
let mlbIds = null;
const mlbNoId = new Set();
/** ESPN MLB player ids by name, from Wikidata (CC0, property P3571), cached for a week. */
async function mlbIdMap(stateDir, now, log) {
  if (mlbIds) return mlbIds;
  const f = `${stateDir}/ids/mlb-espn.json`;
  const saved = existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : null;
  if (saved && now.getTime() - Date.parse(saved.at) < 7 * 86400e3) return (mlbIds = { ...saved.byName });
  try {
    const q = 'SELECT ?espn ?name WHERE { ?p wdt:P3571 ?espn . ?p rdfs:label ?name . FILTER(lang(?name) = "en") }';
    const j = await getJson(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(q)}`, { headers: { ...UA, accept: "application/sparql-results+json" }, gap: 1000 });
    const byName = {};
    for (const b of j.results?.bindings ?? []) {
      const k = nameKey(b.name?.value);
      const id = String(b.espn?.value ?? "");
      if (!k || !/^\d+$/.test(id)) continue;
      if (!byName[k] || Number(id) > Number(byName[k])) byName[k] = id;
    }
    mkdirSync(`${stateDir}/ids`, { recursive: true });
    writeFileSync(f, JSON.stringify({ at: now.toISOString(), src: "Wikidata P3571", byName }));
    log(`  MLB ids from Wikidata: ${Object.keys(byName).length}`);
    return (mlbIds = { ...byName });
  } catch (e) {
    log(`  MLB ids: ${e.message}`);
    return (mlbIds = { ...(saved?.byName ?? {}) });
  }
}
const mlbLogCache = new Map();
async function mlbLog(id) {
  if (!mlbLogCache.has(id)) mlbLogCache.set(id, await gameLog("mlb", id));
  return mlbLogCache.get(id);
}
/** The player's game that day: same day and opponent; in a doubleheader, the one that started closest to the line's start time. */
function mlbRowFor(rows, date, opp, start) {
  let day = rows.filter((r) => r.date === date);
  if (opp && day.some((r) => r.opp === opp)) day = day.filter((r) => r.opp === opp);
  if (day.length < 2) return day[0] ?? null;
  const t = Date.parse(start);
  return day.slice().sort((a, b) => Math.abs(Date.parse(a.at) - t) - Math.abs(Date.parse(b.at) - t))[0];
}

// ======================= shared entry points =======================
export function makeFeeds({ stateDir, now, log = () => {}, rowsFor }) {
  const gameCache = new Map();
  async function games(sport, date) {
    const k = `${sport}|${date}`;
    if (!gameCache.has(k)) {
      let list = [];
      try {
        if (sport === "nhl") list = await nhlGames(date, now);
        else if (sport === "nfl") list = await nflGames(date, now);
        else if (sport === "nba") list = nbaGames(date, await rowsFor("nba"), now);
      } catch (e) { log(`  games ${sport} ${date}: ${e.message}`); }
      gameCache.set(k, list);
    }
    return gameCache.get(k);
  }

  /** History for one player: newest first [{ date, opp, gameId, line }], plus the id used. */
  async function history(c) {
    if (c.sport === "nhl") { const id = await nhlPlayerId(c.team, c.player); return id ? { id: String(id), rows: await nhlLog(id) } : null; }
    if (c.sport === "nfl") {
      const rows = await nflHistory(c.player, c.team, now);
      if (!rows.length) return null;
      const k = nameKey(c.player);
      const r = (await nflWeek(now)).find((x) => nameKey(x.player_display_name || x.player_name) === k && x.headshot_url);
      return { id: null, rows, head: r?.headshot_url || null };
    }
    if (c.sport === "mlb") {
      const id = (await mlbIdMap(stateDir, now, log))[nameKey(c.player)];
      if (!id) return null;
      return { id, rows: (await mlbLog(id)).map((r) => ({ date: r.date, opp: r.opp, gameId: r.id, line: mlbLine(r.raw), meta: r.meta, sc: nbaScore(r) })) };
    }
    if (c.sport === "nba") {
      const id = (await nbaIdMap(stateDir, now, log))[nameKey(c.player)];
      if (!id) return null;
      return { id, rows: (await espnLog(id)).map((r) => ({ date: r.date, opp: r.opp, gameId: r.id, line: logLine(r.raw, "nba"), meta: r.meta, box: nbaBoxLine(r.raw), sc: nbaScore(r) })) };
    }
    return null;
  }

  // Every game log read for today's candidates this run, so player cards can show what the picks saw (Dec 31).
  const seenLogs = new Map();
  const candidateLogs = () => [...seenLogs].map(([k, v]) => { const [sport, team, ...rest] = k.split("|"); return { sport, team, player: rest.join("|"), id: v.id ?? null, head: v.head ?? null, rows: v.rows }; });

  /** Each candidate tied to its game, with history against its exact line. */
  async function enrichAll(cands, gameList, matchGame) {
    const out = [];
    for (const c of cands) {
      const m = matchGame(gameList, c);
      if (!m) continue;
      const codes = Object.keys(m.sides);
      const names = c.names ?? {};
      const away = codes.find((x) => m.sides[x] === "away") ?? c.away;
      const home = codes.find((x) => m.sides[x] === "home") ?? c.homeTeam;
      const e = { ...c, feedGame: m.game.id, espnGame: m.game.espn ?? null, start: c.start ?? m.game.start, away, homeTeam: home,
        awayName: names[away]?.name || m.game.awayTeam?.name || away, homeName: names[home]?.name || m.game.homeTeam?.name || home };
      e.homeAway = c.kind === "team" && c.market === "GAME_TOTAL" ? null : m.sides[c.team] ?? null;
      delete e.names;
      out.push(e);
    }
    const hist = new Map();
    let fails = 0;
    for (const c of out) {
      if (c.kind !== "player") continue;
      const k = `${c.sport}|${c.team}|${c.player}`;
      if (hist.has(k)) continue;
      try { hist.set(k, await history(c)); } catch (e) { hist.set(k, null); if (fails++ < 5) log(`  history ${c.player}: ${e.message}`); }
    }
    for (const [k, v] of hist) if (v?.rows?.length) seenLogs.set(k, v);
    for (const c of out) {
      if (c.kind !== "player") continue;
      const got = hist.get(`${c.sport}|${c.team}|${c.player}`);
      if (!got) continue;
      if (got.id && c.sport === "nba") c.espnId = got.id;
      if (got.id && c.sport === "nhl") c.nhlId = got.id;
      const stat = MARKETS[c.sport]?.[c.market]?.stat;
      if (!stat) continue;
      const cut = c.start ? new Date(c.start).toLocaleDateString("en-CA", { timeZone: "America/New_York" }) : "9999";
      const rows = got.rows.filter((r) => r.date && r.date < cut);
      const vals = rows.map((r) => ({ d: r.date, v: stat(r.line) })).filter((r) => r.v != null);
      const hit = (xs) => xs.filter((r) => settle(c.side, c.line, r.v) === "W").length;
      const avg = (xs) => (xs.length ? round1(xs.reduce((a, b) => a + b.v, 0) / xs.length) : null);
      c.l10 = vals.slice(0, 10).map((r) => r.v);
      c.n10 = Math.min(10, vals.length); c.hits10 = hit(vals.slice(0, 10));
      c.n5 = Math.min(5, vals.length); c.hits5 = hit(vals.slice(0, 5));
      c.seasonGames = vals.length; c.seasonHits = hit(vals);
      c.l10Avg = avg(vals.slice(0, 10)); c.seasonAvg = avg(vals);
      c.lastGame = vals[0]?.d ?? null;
      if (c.sport === "nba") c.min5 = rows.slice(0, 5).map((r) => round1(r.line.minutes ?? null));
      if (c.sport === "nhl") {
        const toi = rows.slice(0, 10).map((r) => r.line.toi).filter((v) => v != null);
        c.toi10 = toi.length ? round1(toi.reduce((a, b) => a + b, 0) / toi.length) : null;
        const s = rows.slice(0, 10).map((r) => r.line.sog).filter((v) => v != null);
        c.sog10 = s.length ? round1(s.reduce((a, b) => a + b, 0) / s.length) : null;
      }
    }
    return out;
  }

  const boxCache = new Map();
  async function box(sport, id) {
    const k = `${sport}|${id}`;
    if (!boxCache.has(k)) boxCache.set(k, sport === "nhl" ? await nhlBox(id) : sport === "nfl" ? await nflBox(id, now) : null);
    return boxCache.get(k);
  }

  /** A leg's result once its game is over: { res, actual, stat } or null while pending. */
  async function gradeLeg(l, unitOf, { fresh = true, nbaVoidH = 30, nflVoidH = 30 } = {}) {
    const started = Date.parse(l.start);
    if (!(started < now.getTime())) return null;
    const late = now.getTime() - started;
    const gid = l.feedGame ?? l.espnGame;
    if (l.sport === "nhl" || l.sport === "nfl") {
      if (!gid) return null;
      const b = await box(l.sport, gid);
      if (!b?.final) return null;
      if (l.kind === "team") {
        const s = settleTeam(l, b);
        return s?.res ? { res: s.res, actual: s.actual, stat: `${b.away} ${b.awayScore}-${b.homeScore} ${b.home}` } : null;
      }
      const pl = findPlayer(b.players, l.player, l.team) ?? findPlayer(b.players, l.player);
      if (!pl) {
        // NFL stat files list only players with a stat; wait a day before calling it a void.
        if (late > (l.sport === "nfl" ? nflVoidH : 6) * 3600e3) return { res: "V", actual: null, stat: "did not play" };
        return null;
      }
      const actual = MARKETS[l.sport][l.market].stat(pl.stats);
      return actual == null ? null : { res: settle(l.side, l.line, actual), actual, stat: `${actual} ${unitOf(l)}`.trim() };
    }
    if (l.sport === "mlb" && l.kind === "player") {
      if (late < 4 * 3600e3) return null;
      const date = new Date(started).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
      const id = (await mlbIdMap(stateDir, now, log))[nameKey(l.player)];
      if (!id) {
        if (!mlbNoId.has(l.player)) { mlbNoId.add(l.player); log(`  MLB: no ESPN id for ${l.player} (${l.team ?? "?"})`); }
        return late > nbaVoidH * 3600e3 ? { res: "V", actual: null, stat: "no player record" } : null;
      }
      if (fresh) mlbLogCache.delete(id);
      const row = mlbRowFor(await mlbLog(id), date, l.opp, l.start);
      // Not in his game log by the next morning: scratched, or the game was postponed.
      if (!row) return late > nbaVoidH * 3600e3 ? { res: "V", actual: null, stat: "did not play" } : null;
      const line = mlbLine(row.raw);
      const actual = line ? MARKETS.mlb[l.market]?.stat(line) : null;
      // A pitcher's market on a batter's line (or the other way round) can't be read: void it rather than leave it waiting.
      if (actual == null) return { res: "V", actual: null, stat: "stat not in his game log" };
      if (!l.espnGame && row.id) l.espnGame = row.id;
      return { res: settle(l.side, l.line, actual), actual, stat: `${actual} ${unitOf(l)}`.trim() };
    }
    if (l.sport === "nba") {
      if (late < 3 * 3600e3) return null;
      const date = new Date(started).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
      const opp = l.kind === "player" ? l.opp : null;
      if (l.kind === "player") {
        const id = l.espnId ?? (await nbaIdMap(stateDir, now, log))[nameKey(l.player)];
        if (!id) {
          // Name each player once in the log, so a missing id can be added to nba-ids-extra.json.
          if (!nbaNoId.has(l.player)) { nbaNoId.add(l.player); log(`  NBA: no ESPN id for ${l.player} (${l.team ?? "?"})`); }
          return late > nbaVoidH * 3600e3 ? { res: "V", actual: null, stat: "no player record" } : null;
        }
        if (fresh) logCache.delete(id);
        const row = (await espnLog(id)).find((r) => r.date === date && (!opp || r.opp === opp));
        if (!row) return late > nbaVoidH * 3600e3 ? { res: "V", actual: null, stat: "did not play" } : null;
        const actual = MARKETS.nba[l.market].stat(logLine(row.raw, "nba"));
        if (actual == null) return null;
        if (!l.espnGame && row.id) l.espnGame = row.id;
        return { res: settle(l.side, l.line, actual), actual, stat: `${actual} ${unitOf(l)}`.trim() };
      }
      // Team lines: the final score from the game log of any player in that game with a known id.
      const rows = (await rowsFor("nba")).filter((r) => r.gameId === l.gameId && r.player?.fullName);
      const ids = await nbaIdMap(stateDir, now, log);
      for (const name of [...new Set(rows.map((r) => r.player.fullName))].slice(0, 4)) {
        const id = ids[nameKey(name)];
        if (!id) continue;
        const row = (await espnLog(id)).find((r) => r.date === date);
        const sc = row?.meta;
        if (!sc || sc.homeScore == null || sc.awayScore == null) continue;
        const b = { away: l.away, home: l.homeTeam, awayScore: sc.awayScore, homeScore: sc.homeScore };
        const s = settleTeam(l, b);
        if (s?.res) { if (!l.espnGame && row.id) l.espnGame = row.id; return { res: s.res, actual: s.actual, stat: `${b.away} ${b.awayScore}-${b.homeScore} ${b.home}` }; }
      }
      return null;
    }
    return null;
  }

  /** Team totals each opponent allowed, from finished NHL box scores and nflverse weekly stats. */
  async function updateAllowed(dir, sport, today, maxBoxes = 120) {
    const START = { nhl: "2026-10-06", nfl: "2026-09-09" };
    if (!START[sport]) return;
    const f = `${dir}/${sport}.json`;
    const st = existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : { sport, dates: {}, games: {} };
    if (st.src !== (sport === "nhl" ? "NHL box scores" : "nflverse weekly stats")) { st.dates = {}; st.games = {}; st.src = sport === "nhl" ? "NHL box scores" : "nflverse weekly stats"; }
    let boxes = 0;
    if (sport === "nfl") {
      const games = new Map((await nflGamesAll(now)).map((g) => [g.game_id, g]));
      const t = {};
      for (const r of await nflWeek(now)) {
        if (!games.has(r.game_id)) continue;
        const x = (t[r.game_id] ??= {});
        const team = canon(r.team, "nfl");
        const s = (x[team] ??= { passYds: 0, rushYds: 0, recYds: 0, receptions: 0, rushAtt: 0, passTd: 0, ints: 0, rushTd: 0, recTd: 0 });
        const l = nflLine(r);
        for (const k of Object.keys(s)) s[k] += l[k] ?? 0;
      }
      for (const [id, tt] of Object.entries(t)) { const g = games.get(id); st.games[id] = { d: g.gameday, away: canon(g.away_team, "nfl"), home: canon(g.home_team, "nfl"), t: tt }; boxes++; }
    } else {
      const addDays = (d, n) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
      for (let d = START.nhl; d < today && boxes < maxBoxes; d = addDays(d, 1)) {
        if (st.dates[d] === "done") continue;
        let list;
        try { list = await nhlGames(d, now); } catch (e) { log(`  allowed nhl ${d}: ${e.message}`); break; }
        let allDone = true;
        for (const g of list) {
          if (st.games[g.id]) continue;
          if (g.state !== "post" || boxes >= maxBoxes) { allDone = false; continue; }
          try {
            const b = await nhlBox(g.id);
            boxes++;
            if (!b.final) { allDone = false; continue; }
            const t = {};
            for (const p of b.players) { const s = (t[p.team] ??= { sog: 0, goals: 0, assists: 0 }); s.sog += p.stats.sog; s.goals += p.stats.goals; s.assists += p.stats.assists; }
            st.games[g.id] = { d, away: b.away, home: b.home, t };
          } catch (e) { allDone = false; log(`  allowed box ${g.id}: ${e.message}`); }
        }
        if (allDone) st.dates[d] = "done";
      }
    }
    mkdirSync(dir, { recursive: true });
    writeFileSync(f, JSON.stringify(st));
    log(`  ${sport} allowed file: ${Object.keys(st.games).length} games (${boxes} read this run)`);
  }

  /**
   * NBA: what each team allows per player who played 20+ minutes against it, from the ESPN game logs already read
   * (every prop player's season so far). Saved between runs so it grows as more players come up.
   */
  function nbaAllowed(dir, today) {
    const f = `${dir}/nba.json`;
    let st = existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : null;
    if (!st || st.src !== "ESPN game logs") st = { sport: "nba", src: "ESPN game logs", players: {} };
    for (const [id, rows] of logCache) {
      if (!Array.isArray(rows)) continue;
      const g = (st.players[id] ??= {});
      for (const r of rows) {
        if (!r.date || r.date >= today || !r.opp) continue;
        const l = logLine(r.raw, "nba");
        if (l.minutes == null || l.points == null) continue;
        g[r.id] = [r.date, r.opp, l.minutes, l.points, l.rebounds ?? 0, l.assists ?? 0, l.threes ?? 0, l.steals ?? 0, l.blocks ?? 0, l.turnovers ?? 0];
      }
    }
    mkdirSync(dir, { recursive: true });
    writeFileSync(f, JSON.stringify(st));
    const keys = ["points", "rebounds", "assists", "threes", "steals", "blocks", "turnovers"];
    const sum = {};
    for (const g of Object.values(st.players)) {
      for (const [ev, v] of Object.entries(g)) {
        if (v[2] < 20) continue;
        const s = (sum[v[1]] ??= { n: 0, games: new Set(), tot: Object.fromEntries(keys.map((k) => [k, 0])) });
        s.n++; s.games.add(ev);
        keys.forEach((k, i) => { s.tot[k] += v[3 + i]; });
      }
    }
    const avg = {};
    for (const [team, s] of Object.entries(sum)) {
      if (s.games.size < 3 || s.n < 15) continue;
      avg[team] = { games: s.games.size, players: s.n, per: Object.fromEntries(keys.map((k) => [k, s.tot[k] / s.n])) };
    }
    log(`  nba allowed: ${Object.keys(st.players).length} players' logs, ${Object.keys(avg).length} teams ranked`);
    return avg;
  }

  /**
   * Ledger context for one player on one game day, from the same feeds grading reads: the box line for that
   * game, days of rest, and the games before it (newest first) for averages, streaks and role.
   */
  const dayCache = new Map();
  async function playerDay(l, date) {
    const k = `${l.sport}|${l.team}|${l.player}|${date}`;
    if (dayCache.has(k)) return dayCache.get(k);
    let out = null;
    try {
      const h = await history(l);
      if (h) {
        const prior = h.rows.filter((r) => r.date && r.date < date);
        const played = h.rows.find((r) => r.date === date) ?? null;
        let g = null;
        let role = null;
        const mean = (xs) => { const v = xs.filter((x) => x != null); return v.length ? round1(v.reduce((a, b) => a + b, 0) / v.length) : null; };
        if (l.sport === "nba") {
          const raw = h.id ? (await espnLog(h.id)).find((r) => r.date === date)?.raw : null;
          g = raw ?? null;
          role = { min5: mean(prior.slice(0, 5).map((r) => r.line.minutes)), min: played ? round1(played.line.minutes) : null };
        } else if (l.sport === "nhl") {
          const b = l.feedGame ? await box("nhl", l.feedGame) : null;
          const pl = b ? findPlayer(b.players, l.player, l.team) ?? findPlayer(b.players, l.player) : null;
          g = pl?.stats ?? played?.line ?? null;
          role = { toi10: mean(prior.slice(0, 10).map((r) => r.line.toi)), toi: g?.toi ?? null, ppp10: mean(prior.slice(0, 10).map((r) => r.line.ppp)) };
        } else if (l.sport === "nfl") {
          const rows = await nflRows(l.player, l.team, now);
          const mine = rows.find((r) => r.date === date);
          const before = rows.filter((r) => r.date && r.date < date).slice(0, 3);
          const snap = mine ? await nflSnapFor(mine.gameId, l.player, l.team, now) : null;
          g = mine ? { ...mine.keep, ...(snap ?? {}) } : null;
          role = {
            tgt3: mean(before.map((r) => r.keep.targets)), car3: mean(before.map((r) => r.keep.carries)), att3: mean(before.map((r) => r.keep.attempts)),
            share3: mean(before.map((r) => r.keep.target_share)),
          };
        }
        const last = prior[0]?.date ?? null;
        const rest = last ? Math.round((Date.parse(`${date}T12:00:00Z`) - Date.parse(`${last}T12:00:00Z`)) / 864e5) - 1 : null;
        // Where to find a face photo: the ESPN id (NBA), the NHL's own id, or the headshot nflverse lists (NFL).
        const head = l.sport === "nba" && h.id ? `e:${h.id}` : l.sport === "nhl" && h.id ? `n:${h.id}` : /^https:\/\/(static\.www\.nfl\.com|a\.espncdn\.com)\//.test(h.head ?? "") ? h.head : null;
        out = { prior, g, role, rest, b2b: rest === 0, last, head, box: played?.box ?? null, sc: played?.sc ?? null };
      }
    } catch (e) { log(`  ledger context ${l.player}: ${e.message}`); }
    dayCache.set(k, out);
    return out;
  }

  /**
   * A game's final score [away, home] for the game-lines ledger, or null while it isn't final.
   * NHL and NFL read their own score feeds; NBA and MLB read the ESPN game log of a player in that game (g.players: [[name, team]]).
   */
  async function finalScore(sport, g) {
    const date = new Date(g.start).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
    if (sport === "nhl" || sport === "nfl") {
      const x = (await games(sport, date)).find((y) => y.away === g.away && y.home === g.home);
      return x && x.state === "post" && x.awayScore != null && x.homeScore != null ? [x.awayScore, x.homeScore] : null;
    }
    if (sport !== "nba" && sport !== "mlb") return null;
    const ids = sport === "nba" ? await nbaIdMap(stateDir, now, log) : await mlbIdMap(stateDir, now, log);
    for (const [name, team] of g.players.slice(0, 8)) {
      const id = ids[nameKey(name)];
      if (!id || (team !== g.away && team !== g.home)) continue;
      const opp = team === g.home ? g.away : g.home;
      const rows = sport === "nba" ? await espnLog(id) : await mlbLog(id);
      const row = sport === "nba" ? rows.find((r) => r.date === date && r.opp === opp) : mlbRowFor(rows, date, opp, g.start);
      const m = row?.meta;
      if (!m || m.homeScore == null || m.awayScore == null || !m.result) continue;
      // The log's home flag has to agree with the line's home team, or this row is some other game.
      if (row.home !== (team === g.home)) continue;
      return [m.awayScore, m.homeScore];
    }
    return null;
  }

  /**
   * Weather for an NFL game: { roof, t, wind, gust, rain } with t in °F, wind in mph and rain in inches over three hours.
   * Roof, and temperature and wind where reported, come from nflverse; Open-Meteo fills outdoor home games. Domes get the roof only.
   */
  async function gameWeather(sport, g) {
    if (sport !== "nfl") return null;
    const row = (await nflGamesAll(now)).find((r) => canon(r.away_team, "nfl") === g.away && canon(r.home_team, "nfl") === g.home && etToIso(r.gameday, r.gametime) && Math.abs(Date.parse(etToIso(r.gameday, r.gametime)) - Date.parse(g.start)) < 12 * 3600e3);
    const park = NFL_PARKS[g.home];
    const neutral = row?.location && row.location !== "Home";
    const roof = row?.roof || (neutral ? null : park?.[2]) || null;
    const out = { roof, ...(row?.temp ? { t: Number(row.temp) } : {}), ...(row?.wind ? { wind: Number(row.wind) } : {}) };
    if (park && !neutral && !["dome", "closed"].includes(roof)) {
      try { Object.assign(out, await weatherAt(park[0], park[1], g.start)); } catch (e) { log(`  weather ${g.away}@${g.home}: ${e.message}`); }
    }
    return out;
  }

  /**
   * Pace for one finished game, per team [away, home]:
   *   NBA: estimated possessions (FGA + 0.44 FTA + turnovers, from the ESPN logs of the players with props, scaled to 240 minutes;
   *        offensive rebounds aren't in those logs, so it runs a little high, the same for every team).
   *   NHL: shots on goal, from the NHL box score.  NFL: offensive plays, from nflverse snap counts.
   */
  async function gamePace(sport, g) {
    const date = new Date(g.start).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
    if (sport === "nhl") {
      const x = (await games("nhl", date)).find((y) => y.away === g.away && y.home === g.home);
      if (!x || x.state !== "post") return null;
      const b = await getJson(`https://api-web.nhle.com/v1/gamecenter/${x.id}/boxscore`);
      const a = b.awayTeam?.sog, h = b.homeTeam?.sog;
      return a == null || h == null ? null : { unit: "shots", v: [a, h] };
    }
    if (sport === "nfl") {
      const row = (await nflGamesAll(now)).find((r) => canon(r.away_team, "nfl") === g.away && canon(r.home_team, "nfl") === g.home && r.gameday === date);
      if (!row) return null;
      if (nflSnaps == null) await nflSnapFor(row.game_id, "", "", now);
      const most = (team) => Math.max(0, ...(nflSnaps ?? []).filter((x) => x.game_id === row.game_id && canon(x.team, "nfl") === team).map((x) => Number(x.offense_snaps || 0)));
      const a = most(g.away), h = most(g.home);
      return a && h ? { unit: "plays", v: [a, h] } : null;
    }
    if (sport === "nba") {
      const ids = await nbaIdMap(stateDir, now, log);
      const tot = { [g.away]: { p: 0, m: 0 }, [g.home]: { p: 0, m: 0 } };
      for (const [name, team] of g.players) {
        const id = ids[nameKey(name)];
        if (!id || !tot[team]) continue;
        const opp = team === g.home ? g.away : g.home;
        const r = (await espnLog(id)).find((x) => x.date === date && x.opp === opp)?.raw;
        if (!r || !r.minutes) continue;
        tot[team].p += (r.fieldGoalsAttempted ?? 0) + 0.44 * (r.freeThrowsAttempted ?? 0) + (r.turnovers ?? 0);
        tot[team].m += r.minutes;
      }
      const est = (t) => (t.m >= 150 ? Math.round((t.p * 240) / t.m * 10) / 10 : null);
      const a = est(tot[g.away]), h = est(tot[g.home]);
      return a && h ? { unit: "poss", v: [a, h], est: 1 } : null;
    }
    return null;
  }

  /**
   * Each team's record and league rank on the morning of the game (games before that day only): { [team]: [W, L, OTL or null, rank, of] }.
   * NHL: the NHL's standings for that day. NFL: nflverse scores (ties count half). NBA: the season's final scores in the ESPN logs of players with props.
   */
  const recCache = new Map();
  async function teamRecords(sport, date, players = []) {
    const k = `${sport}|${date}`;
    if (recCache.has(k)) return recCache.get(k);
    let out = null;
    const rank = (rows) => {
      // rows: [team, w, l, otl, pct]; rank 1 = best.
      const sorted = rows.slice().sort((a, b) => b[4] - a[4] || b[1] - a[1]);
      return Object.fromEntries(sorted.map((r, i) => [r[0], [r[1], r[2], r[3], i + 1, sorted.length]]));
    };
    try {
      if (sport === "nhl") {
        const prev = new Date(`${date}T12:00:00Z`); prev.setUTCDate(prev.getUTCDate() - 1);
        const j = await getJson(`https://api-web.nhle.com/v1/standings/${prev.toISOString().slice(0, 10)}`);
        out = Object.fromEntries((j.standings ?? []).map((t) => [canon(t.teamAbbrev?.default, "nhl"), [t.wins, t.losses, t.otLosses, t.leagueSequence, (j.standings ?? []).length]]));
      } else if (sport === "nfl") {
        const t = {};
        for (const r of await nflGamesAll(now)) {
          if (!(r.gameday < date) || r.away_score === "" || r.home_score === "" || r.game_type !== "REG") continue;
          const a = canon(r.away_team, "nfl"), h = canon(r.home_team, "nfl"), as = Number(r.away_score), hs = Number(r.home_score);
          for (const [team, mine, theirs] of [[a, as, hs], [h, hs, as]]) {
            const x = (t[team] ??= { w: 0, l: 0, tie: 0 });
            if (mine > theirs) x.w++; else if (mine < theirs) x.l++; else x.tie++;
          }
        }
        out = rank(Object.entries(t).map(([team, x]) => [team, x.w, x.l, x.tie || null, (x.w + x.tie / 2) / Math.max(1, x.w + x.l + x.tie)]));
      } else if (sport === "nba") {
        const ids = await nbaIdMap(stateDir, now, log);
        const y = Number(date.slice(0, 4)), season = Number(date.slice(5, 7)) >= 8 ? `${y}-09-01` : `${y - 1}-09-01`;
        const seen = new Map(); // ESPN game id -> [team, opp, won]
        const perTeam = {};
        for (const [name, team] of players) {
          if ((perTeam[team] ?? 0) >= 3) continue;
          const id = ids[nameKey(name)];
          if (!id) continue;
          perTeam[team] = (perTeam[team] ?? 0) + 1;
          for (const r of await espnLog(id)) {
            // This season only, and only games he played for this team (a traded player's old games don't count).
            if (!(r.date < date) || r.date < season || (r.team && r.team !== team) || seen.has(`${team}|${r.id}`) || !r.meta?.result) continue;
            seen.set(`${team}|${r.id}`, [team, r.opp, r.meta.result === "W"]);
          }
        }
        // Only teams whose own players' logs were read have a full record; those are saved in state with the day they're as of.
        // Teams not playing that day keep their last full record, so the league rank always covers all 30.
        const t = {};
        for (const [team, , won] of seen.values()) { const y = (t[team] ??= { w: 0, l: 0 }); if (won) y.w++; else y.l++; }
        const f = `${stateDir}/standings/nba.json`;
        const st = existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : {};
        for (const [team, x] of Object.entries(t)) if (!st[team] || st[team].d <= date) st[team] = { d: date, w: x.w, l: x.l };
        mkdirSync(`${stateDir}/standings`, { recursive: true });
        writeFileSync(f, JSON.stringify(st));
        out = rank(Object.entries(st).map(([team, x]) => [team, x.w, x.l, null, x.w / Math.max(1, x.w + x.l)]));
      }
    } catch (e) { log(`  records ${sport} ${date}: ${e.message}`); }
    recCache.set(k, out);
    return out;
  }

  // Player cards (Dec 26): one NBA player's ESPN game log, and a day's finished NHL games with their box scores.
  async function nbaRecent(name) {
    const id = (await nbaIdMap(stateDir, now, log))[nameKey(name)];
    if (!id) return null;
    return (await gameLog("nba", id)).map((r) => ({ date: r.date, opp: r.opp, team: r.team, box: nbaBoxLine(r.raw), sc: nbaScore(r) }));
  }
  async function nhlFinals(date) {
    const out = [];
    for (const g of await nhlGames(date, now)) if (g.state === "post") { const b = await nhlBox(g.id); if (b?.final) out.push(b); }
    return out;
  }
  return { games, enrichAll, candidateLogs, gradeLeg, updateAllowed, nbaAllowed, playerDay, finalScore, gameWeather, gamePace, teamRecords, nbaRecent, nhlFinals };
}
