// ESPN context for each priced line: recent games against the exact line, minutes or ice time,
// and how much the opponent allows of that stat (ranked across the league).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { MARKETS, familyOf, settle, statLine } from "./shared.js";
import { athleteId, gameLog, matchGame, scoreboard, summary } from "./espn.mjs";

const PROPS = new Set(["nba", "nhl", "nfl", "wnba"]);
const round1 = (x) => (x == null ? null : Math.round(x * 10) / 10);

/** Game logs use plain stat names with no group, so football needs its own reading. */
export function logLine(raw, sport) {
  if (familyOf(sport) !== "football") return statLine(raw, sport);
  return {
    passYds: raw.passingYards ?? null, rushYds: raw.rushingYards ?? 0, recYds: raw.receivingYards ?? 0, receptions: raw.receptions ?? 0,
    rushAtt: raw.rushingAttempts ?? 0, passTd: raw.passingTouchdowns ?? null, ints: raw.interceptions ?? null,
    rushTd: raw.rushingTouchdowns ?? 0, recTd: raw.receivingTouchdowns ?? 0,
  };
}

async function pool(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; await fn(items[k]); }
  }));
}

/** Ties each candidate to its ESPN game and, for props, adds the player's history against that exact line. */
export async function enrichAll(cands, games, log = () => {}) {
  const logs = new Map();
  const out = [];
  for (const c of cands) {
    const m = matchGame(games, c);
    if (!m) continue;
    const codes = Object.keys(m.sides);
    const names = c.names ?? {};
    const away = codes.find((x) => m.sides[x] === "away") ?? c.away;
    const home = codes.find((x) => m.sides[x] === "home") ?? c.homeTeam;
    const e = { ...c, espnGame: m.game.id, away, homeTeam: home, awayName: names[away]?.name || m.game.awayTeam?.name || away, homeName: names[home]?.name || m.game.homeTeam?.name || home };
    if (c.kind === "team") e.homeAway = c.market === "GAME_TOTAL" ? null : m.sides[c.team] ?? null;
    else e.homeAway = m.sides[c.team] ?? null;
    e.teamId = e.homeAway === "away" ? m.game.awayId : e.homeAway === "home" ? m.game.homeId : null;
    delete e.names;
    out.push(e);
  }
  const players = [...new Map(out.filter((c) => c.kind === "player" && PROPS.has(c.sport)).map((c) => [`${c.sport}|${c.teamId}|${c.player}`, c])).values()];
  let fails = 0;
  await pool(players, 8, async (c) => {
    try {
      const id = await athleteId(c.sport, c.teamId, c.player);
      if (!id) return;
      logs.set(`${c.sport}|${c.teamId}|${c.player}`, { id, rows: await gameLog(c.sport, id) });
    } catch (e) {
      if (fails++ < 5) log(`  game log ${c.player}: ${e.message}`);
    }
  });
  for (const c of out) {
    if (c.kind !== "player") continue;
    const got = logs.get(`${c.sport}|${c.teamId}|${c.player}`);
    if (!got) continue;
    c.espnId = got.id;
    const stat = MARKETS[c.sport]?.[c.market]?.stat;
    if (!stat) continue;
    const rows = got.rows.map((r) => ({ d: r.date, opp: r.opp, line: logLine(r.raw, c.sport), raw: r.raw }));
    const vals = rows.map((r) => ({ d: r.d, opp: r.opp, v: stat(r.line) })).filter((r) => r.v != null);
    const hit = (xs) => xs.filter((r) => settle(c.side, c.line, r.v) === "W").length;
    const avg = (xs) => (xs.length ? round1(xs.reduce((a, b) => a + b.v, 0) / xs.length) : null);
    c.l10 = vals.slice(0, 10).map((r) => r.v);
    c.n10 = Math.min(10, vals.length); c.hits10 = hit(vals.slice(0, 10));
    c.n5 = Math.min(5, vals.length); c.hits5 = hit(vals.slice(0, 5));
    c.seasonGames = vals.length; c.seasonHits = hit(vals);
    c.l10Avg = avg(vals.slice(0, 10)); c.seasonAvg = avg(vals);
    c.lastGame = vals[0]?.d ?? null;
    if (familyOf(c.sport) === "basketball") c.min5 = rows.slice(0, 5).map((r) => round1(r.line.minutes ?? r.raw.minutes ?? null));
    if (c.sport === "nhl") {
      const toi = rows.slice(0, 10).map((r) => r.line.toi ?? r.raw.timeOnIce ?? r.raw.timeOnIcePerGame ?? null).filter((v) => v != null);
      c.toi10 = toi.length ? round1(toi.reduce((a, b) => a + b, 0) / toi.length) : null;
      c.sog10 = round1((() => { const s = rows.slice(0, 10).map((r) => r.line.sog).filter((v) => v != null); return s.length ? s.reduce((a, b) => a + b, 0) / s.length : null; })());
    }
  }
  return out;
}

// ---- What each team allows, from ESPN box scores of finished games ----

const SEASON_START = { nba: "2026-10-20", nhl: "2026-10-06", nfl: "2026-09-09", wnba: "2026-05-15" };
const KEEP = {
  basketball: ["points", "rebounds", "assists", "threes", "steals", "blocks", "turnovers"],
  hockey: ["sog", "goals", "assists"],
  football: ["passYds", "rushYds", "recYds", "receptions", "rushAtt", "passTd", "ints", "rushTd", "recTd"],
};

function addDays(date, n) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Adds finished games' team stat totals to the saved file, a limited number per run. */
export async function updateAllowed(dir, sport, today, maxBoxes = 120, log = () => {}) {
  if (!SEASON_START[sport]) return;
  const f = `${dir}/${sport}.json`;
  const st = existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : { sport, dates: {}, games: {} };
  const from = [SEASON_START[sport], addDays(today, -80)].sort().reverse()[0];
  let boxes = 0;
  for (let d = from; d < today && boxes < maxBoxes; d = addDays(d, 1)) {
    if (st.dates[d] === "done") continue;
    let games;
    try { games = await scoreboard(sport, d); } catch (e) { log(`  allowed ${sport} ${d}: ${e.message}`); break; }
    let allDone = true;
    for (const g of games) {
      if (st.games[g.id]) continue;
      if (g.state !== "post") { allDone = false; continue; }
      if (boxes >= maxBoxes) { allDone = false; break; }
      try {
        const box = await summary(sport, g.id);
        boxes++;
        if (!box?.final) { allDone = false; continue; }
        const keep = KEEP[familyOf(sport)];
        const t = {};
        for (const p of box.players) {
          if (p.didNotPlay) continue;
          t[p.team] ??= Object.fromEntries(keep.map((k) => [k, 0]));
          for (const k of keep) if (typeof p.stats[k] === "number") t[p.team][k] += p.stats[k];
        }
        st.games[g.id] = { d, away: box.away, home: box.home, t };
      } catch (e) {
        allDone = false;
        log(`  allowed box ${g.id}: ${e.message}`);
      }
    }
    if (allDone) st.dates[d] = "done";
  }
  mkdirSync(dir, { recursive: true });
  writeFileSync(f, JSON.stringify(st));
  log(`  ${sport} allowed file: ${Object.keys(st.games).length} games (${boxes} new box scores)`);
}

/** Per team: average totals its opponents put up against it. */
export function loadAllowed(dir, sport) {
  const f = `${dir}/${sport}.json`;
  if (!existsSync(f)) return null;
  const st = JSON.parse(readFileSync(f, "utf8"));
  const sum = {};
  for (const g of Object.values(st.games)) {
    for (const [team, opp] of [[g.away, g.home], [g.home, g.away]]) {
      const theirs = g.t?.[opp];
      if (!theirs) continue;
      const s = (sum[team] ??= { games: 0, tot: {} });
      s.games++;
      for (const [k, v] of Object.entries(theirs)) s.tot[k] = (s.tot[k] ?? 0) + v;
    }
  }
  const avg = {};
  for (const [team, s] of Object.entries(sum)) {
    if (s.games < 3) continue;
    avg[team] = { games: s.games, per: Object.fromEntries(Object.entries(s.tot).map(([k, v]) => [k, v / s.games])) };
  }
  return avg;
}

/** Rank of the opponent for this prop: 1 is the best matchup for the side taken (allows the most for an over, the least for an under). */
export function oppRank(allowed, c) {
  if (!allowed || c.kind !== "player") return null;
  const stat = MARKETS[c.sport]?.[c.market]?.stat;
  if (!stat || !allowed[c.opp]) return null;
  const list = Object.entries(allowed).map(([team, a]) => [team, stat(a.per)]).filter(([, v]) => v != null);
  if (list.length < 8) return null;
  list.sort((a, b) => (c.side === "under" ? a[1] - b[1] : b[1] - a[1]));
  const i = list.findIndex(([team]) => team === c.opp);
  if (i < 0) return null;
  const src = c.sport === "nhl" ? "NHL box scores" : c.sport === "nfl" ? "nflverse weekly stats" : c.sport === "nba" ? "ESPN game logs, per player with 20+ minutes" : "box scores";
  return { rank: i + 1, of: list.length, pg: round1(list[i][1]), gp: allowed[c.opp].games, src, ...(c.sport === "nba" ? { per: "player" } : {}), scale: "1 = best matchup for the side taken" };
}

/**
 * What each team allowed using only games before `before` (YYYY-MM-DD), so a graded line carries the matchup
 * as it stood that morning. NHL and NFL from the saved box-score totals; NBA from the saved per-player game logs
 * (players with 20+ minutes), the same sources and rules as the morning picks.
 */
export function loadAllowedAsOf(dir, sport, before) {
  const f = `${dir}/${sport}.json`;
  if (!existsSync(f)) return null;
  const st = JSON.parse(readFileSync(f, "utf8"));
  const avg = {};
  if (sport === "nba") {
    const keys = ["points", "rebounds", "assists", "threes", "steals", "blocks", "turnovers"];
    const sum = {};
    for (const g of Object.values(st.players ?? {})) {
      for (const [ev, v] of Object.entries(g)) {
        if (!(v[0] < before) || v[2] < 20) continue;
        const s = (sum[v[1]] ??= { n: 0, games: new Set(), tot: Object.fromEntries(keys.map((k) => [k, 0])) });
        s.n++; s.games.add(ev);
        keys.forEach((k, i) => { s.tot[k] += v[3 + i]; });
      }
    }
    for (const [team, s] of Object.entries(sum)) {
      if (s.games.size < 3 || s.n < 15) continue;
      avg[team] = { games: s.games.size, per: Object.fromEntries(keys.map((k) => [k, s.tot[k] / s.n])) };
    }
    return avg;
  }
  const sum = {};
  for (const g of Object.values(st.games ?? {})) {
    if (!(g.d < before)) continue;
    for (const [team, opp] of [[g.away, g.home], [g.home, g.away]]) {
      const theirs = g.t?.[opp];
      if (!theirs) continue;
      const s = (sum[team] ??= { games: 0, tot: {} });
      s.games++;
      for (const [k, v] of Object.entries(theirs)) s.tot[k] = (s.tot[k] ?? 0) + v;
    }
  }
  for (const [team, s] of Object.entries(sum)) {
    if (s.games < 3) continue;
    avg[team] = { games: s.games, per: Object.fromEntries(Object.entries(s.tot).map(([k, v]) => [k, v / s.games])) };
  }
  return avg;
}
