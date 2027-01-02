// Every Hard Rock player prop Linemate showed for a day, overs and unders, main and alternate lines,
// graded the next morning from the same free sources the picks use. Read from the day's saved snapshots
// on the release; the graded file goes back to the release, and running totals stay in collector/state.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { gzipSync, gunzipSync } from "node:zlib";
import { canon, dec, MARKETS, settle } from "./shared.js";
import { playerCandidates } from "./edge.mjs";
import { loadAllowedAsOf, oppRank } from "./enrich.mjs";
import { injuryOf } from "./injuries.mjs";
import { photosFor } from "./photos.mjs";
import { collectGameLines, gradeGameLines } from "./gamelines.mjs";
import { keptSeasons, seasonOf } from "./season.mjs";
import { addDayToSeason, etToday, pruneDayDir, pruneDaysMap, prunePlayerSeasons, stripOlderHist } from "./seasonfiles.mjs";

export const LEDGER_SPORTS = ["nba", "nhl", "nfl", "mlb"];
const REPO = process.env.GITHUB_REPOSITORY ?? "BucinAMAZIN/desk-dashboard";

/** A packed snapshot entry back into the shape of a Linemate row, so the usual price code reads it. */
function unpackRows(entry) {
  const books = {};
  for (const [book, sides] of Object.entries(entry.books ?? {})) {
    const b = {};
    for (const [side, rungs] of Object.entries(sides)) {
      const s = { alternates: {} };
      let k = 0;
      for (const r of rungs) {
        if (r[0] === "open" || typeof r[0] !== "number" || r[1] == null) continue;
        const one = { value: r[0], odds: { american: r[1] }, ...(r[3] ? { operatorData: { selectionId: r[3] } } : {}) };
        if (r[2] === 1 && !s.current) s.current = one; else s.alternates[k++] = one;
      }
      b[side] = s;
    }
    books[book] = b;
  }
  return {
    type: entry.type, gameId: entry.game, timestamp: entry.start, market: { name: entry.market, type: entry.mtype, books },
    player: entry.player ? { playerId: entry.player.id, fullName: entry.player.name, position: entry.player.pos } : undefined,
    team: { code: entry.team }, opposingTeam: { code: entry.opp }, home: entry.home, signals: [],
  };
}

// A month's files live on linemate-YYYY-MM, and once that release holds 1000 files, on linemate-YYYY-MM-2, -3 and so on.
async function listAssets(month, token) {
  const headers = { accept: "application/vnd.github+json", ...(token ? { authorization: `Bearer ${token}` } : {}) };
  const get = async (path) => {
    const r = await fetch(`https://api.github.com/repos/${REPO}${path}`, { headers });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
    return r.json();
  };
  const out = [];
  for (let n = 1; n <= 9; n++) {
    const tag = n === 1 ? `linemate-${month}` : `linemate-${month}-${n}`;
    const rel = await get(`/releases/tags/${tag}`);
    if (!rel) break;
    for (let p = 1; ; p++) {
      const page = (await get(`/releases/${rel.id}/assets?per_page=100&page=${p}`)) ?? [];
      for (const a of page) out.push({ tag, name: a.name });
      if (page.length < 100) break;
    }
  }
  return out;
}

async function download(tag, name) {
  const r = await fetch(`https://github.com/${REPO}/releases/download/${tag}/${encodeURIComponent(name)}`);
  if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
  return JSON.parse(gunzipSync(Buffer.from(await r.arrayBuffer())));
}

const bucket = (odds) => {
  const p = 1 / dec(odds);
  return p >= 0.8 ? "80%+" : p >= 0.7 ? "70-80%" : p >= 0.6 ? "60-70%" : p >= 0.5 ? "50-60%" : p >= 0.4 ? "40-50%" : p >= 0.3 ? "30-40%" : "under 30%";
};

/**
 * Grade one day. Prices come from the last snapshot saved before each game started; the opening price is the first one saved.
 * Returns { done, counts } and writes archiveDir/date/graded-sport.json.gz for upload.
 */
export async function gradeDay({ date, stateDir, archiveDir, feeds, matchGame, unitOf, now, final = false, log = () => {} }) {
  const token = process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN ?? null;
  const months = [...new Set([date.slice(0, 7), now.toLocaleDateString("en-CA", { timeZone: "America/New_York" }).slice(0, 7)])];
  const byName = new Map(); // one copy of each file, wherever it was saved
  for (const month of months) for (const a of await listAssets(month, token)) if (!byName.has(a.name)) byName.set(a.name, a);
  const assets = [...byName.values()];
  const counts = {};
  let pendingAll = 0;
  for (const sport of LEDGER_SPORTS) {
    const snaps = assets.filter((a) => a.name.startsWith(`${date}_`) && /^\d{4}$/.test(a.name.slice(11, 15)) && a.name.endsWith(`-${sport}.json.gz`))
      .sort((a, b) => a.name.localeCompare(b.name));
    if (!snaps.length) { counts[sport] = { lines: 0, note: "no snapshot saved that day" }; continue; }
    const lines = new Map();
    const sigs = new Map(); // game|player|market|side|line -> Linemate's hit-rate signals in the last pregame save
    const pos = new Map(); // game|player -> position
    const gameLines = {}; // game -> consensus main spread, game total and team totals in the last pregame save
    const unmatched = new Map(); // Linemate player market -> entries seen with no grader
    const glAcc = { games: {}, lines: new Map() };
    const glPlayers = {}; // game -> player name -> team, for reading final scores from game logs // Hard Rock full-game lines, first and last pregame price
    for (const s of snaps) {
      const d = await download(s.tag, s.name);
      const at = Date.parse(d.at);
      collectGameLines(glAcc, d.entries, d.at, sport, date);
      for (const e of d.entries) {
        if (!(Date.parse(e.start) > at)) continue;
        if (e.type === "player") {
          if (e.player?.pos) pos.set(`${e.game}|${e.player.name}`, e.player.pos);
          if (e.player?.name) (glPlayers[e.game] ??= new Map()).set(e.player.name, canon(e.team, sport));
          // Linemate market names this ledger can't grade yet, so a new sport's names can be added once they post.
          if (e.market && !MARKETS[sport]?.[e.market]) unmatched.set(e.market, (unmatched.get(e.market) ?? 0) + 1);
          for (const r of e.rows ?? []) {
            if (!r.signals?.length) continue;
            sigs.set(`${e.game}|${e.player?.name}|${e.market}|${String(r.outcome).toLowerCase()}|${r.line}`,
              r.signals.map((x) => [x.type, x.hits, x.games, x.avg == null ? null : Math.round(x.avg * 10) / 10]));
          }
        } else if (["SPREAD", "GAME_TOTAL", "TEAM_TOTAL"].includes(e.market)) {
          const side = e.market === "SPREAD" ? "cover" : "over";
          const mains = [];
          for (const b of Object.values(e.books ?? {})) for (const r of b[side] ?? []) if (r[2] === 1 && typeof r[0] === "number") mains.push(r[0]);
          if (!mains.length) continue;
          mains.sort((a, b) => a - b);
          const mid = mains[Math.floor(mains.length / 2)];
          const g = (gameLines[e.game] ??= {});
          if (e.market === "GAME_TOTAL") g.total = mid;
          else (g[e.market === "SPREAD" ? "spread" : "tt"] ??= {})[e.team] = mid;
        }
      }
      const rows = d.entries.filter((e) => e.type === "player").map(unpackRows);
      for (const c of playerCandidates(rows, sport)) {
        if (!(Date.parse(c.start) > at)) continue; // a price saved after the start is a live price, not a pregame one
        if (c.gameId.slice(0, 8) !== date.replace(/-/g, "")) continue;
        const k = `${c.gameId}|${c.player}|${c.market}|${c.side}|${c.line}`;
        const old = lines.get(k);
        lines.set(k, { ...c, openOdds: old?.openOdds ?? c.hrOdds, openAt: old?.openAt ?? d.at, priceAt: d.at });
      }
    }
    const games = sport === "nba" || sport === "mlb" ? [] : await feeds.games(sport, date);
    const out = [];
    const legs = [];
    let pending = 0;
    for (const c of lines.values()) {
      const l = { ...c };
      if (games.length) { const m = matchGame(games, l); if (m) l.feedGame = m.game.id; }
      let r = null;
      // By the next morning an NBA player missing from their game log, or an NFL player missing from a final stat file, did not play.
      try { r = await feeds.gradeLeg(l, unitOf, { fresh: false, nbaVoidH: 12, nflVoidH: 12 }); } catch (e) { log(`  ledger ${sport} ${l.player}: ${e.message}`); }
      if (!r) pending++;
      legs.push(l);
      out.push({
        game: l.gameId, start: l.start, player: l.player, team: l.team, opp: l.opp, market: l.market, side: l.side, line: l.line, alt: l.alt,
        odds: l.hrOdds, open: l.openOdds, priceAt: l.priceAt, fair: l.fair == null ? null : Math.round(l.fair * 10000) / 10000,
        ev: l.ev == null ? null : Math.round(l.ev * 10000) / 10000, books: l.books, res: r?.res ?? null, actual: r?.actual ?? null, ...(r?.res === "V" ? { why: r.stat } : {}),
      });
    }
    let extra = {};
    try { extra = await addContext({ sport, date, legs, out, sigs, pos, gameLines, feeds, stateDir, assets, log }); } catch (e) { log(`  ledger context ${sport}: ${e.message}`); }
    // Recent games and photos go to the Data chip's player file only, not the graded archive.
    const { hist = {}, ...keep } = extra;
    let photos = {};
    try { photos = await photosFor(sport, out.filter((x) => x.res && x.player).map((x) => [x.player, x.team ?? ""]), stateDir, now, log); } catch (e) { log(`  photos ${sport}: ${e.message}`); }
    pendingAll += pending;
    const tally = { lines: out.length, W: 0, L: 0, P: 0, V: 0, pending };
    for (const x of out) if (x.res) tally[x.res]++;
    let gl = null;
    try {
      for (const [id, g] of Object.entries(glAcc.games)) g.players = [...(glPlayers[id] ?? new Map())];
      const allPlayers = Object.entries(glPlayers).flatMap(([, m]) => [...m]);
      const recs = await feeds.teamRecords(sport, date, allPlayers);
      gl = await gradeGameLines(glAcc, (id, g) => feeds.finalScore(sport, g), log, async (id, g) => {
        // wx: weather (NFL); pace: { unit, v: [away, home] }; rec: [W, L, OTL or ties, league rank, teams] for away and home that morning.
        const wx = await feeds.gameWeather(sport, g).catch(() => null);
        const pace = await feeds.gamePace(sport, g).catch(() => null);
        const rec = recs ? [recs[g.away] ?? null, recs[g.home] ?? null] : null;
        const x = { ...(wx ? { wx } : {}), ...(pace ? { pace } : {}), ...(rec && (rec[0] || rec[1]) ? { rec } : {}) };
        return Object.keys(x).length ? x : null;
      });
      writeGameLedger(sport, date, gl, now);
      tally.games = { games: gl.games.length, lines: gl.lines.length, pending: gl.pending };
      pendingAll += gl.pending;
    } catch (e) { log(`  ledger game lines ${sport}: ${e.message}`); }
    if (unmatched.size) { tally.unmatched = Object.fromEntries(unmatched); log(`  ledger ${date} ${sport}: markets not graded yet ${JSON.stringify(tally.unmatched)}`); }
    counts[sport] = tally;
    mkdirSync(`${archiveDir}/${date}`, { recursive: true });
    writeFileSync(`${archiveDir}/${date}/graded-${sport}.json.gz`, gzipSync(JSON.stringify({ sport, date, gradedAt: now.toISOString(), snapshots: snaps.map((s) => s.name), ...keep, lines: out, ...(gl ? { gameLines: { games: gl.games, lines: gl.lines } } : {}) })));
    log(`  ledger ${date} ${sport}: ${JSON.stringify(tally)}`);
    if (!pending || final) addTotals(stateDir, sport, date, out);
    addDaily(sport, date, out, pending, now, { ...keep, hist, photos, gl });
  }
  return { done: pendingAll === 0, counts };
}

/**
 * The day's game-lines file beside the player files: parlay/ledger-games/DATE.json.
 * sports[sport] = { games: [[game id, away, home, start, [away score, home score] or null]],
 *   lines: [[game index, market, team, side, line, alt 0/1, first price, last pregame price, other books at this number, W/L/P or null, margin or total]] }
 */
function writeGameLedger(sport, date, gl, now) {
  const base = (process.env.COLLECTOR_LEDGER_PUBLIC ?? "parlay/ledger.json").replace(/ledger\.json$/, "ledger-games");
  mkdirSync(base, { recursive: true });
  const f = `${base}/${date}.json`;
  const t = existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : { date, sports: {} };
  t.sports[sport] = { season: seasonOf(sport, date), games: gl.games, lines: gl.lines };
  t.updated = now.toISOString();
  writeFileSync(f, JSON.stringify(t));
  // This season and last season only.
  pruneDayDir(base, etToday(now));
}

/** Running hit rates by sport, market, side and price band (implied chance at Hard Rock), kept small in state. */
function addTotals(stateDir, sport, date, out) {
  const f = `${stateDir}/ledger/totals.json`;
  const t = existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : { days: {}, rows: {} };
  if (t.days[`${date}|${sport}`]) return;
  // Rows are kept per season: "2026-27|nba|POINTS|over|50-60%". Rows saved before seasons were added are moved to theirs.
  for (const k of Object.keys(t.rows)) {
    const [sp] = k.split("|");
    if (/^\d{4}/.test(sp)) continue;
    const nk = `${seasonOf(sp, "2026-12-15")}|${k}`;
    t.rows[nk] = t.rows[k];
    delete t.rows[k];
  }
  const season = seasonOf(sport, date);
  for (const x of out) {
    if (!x.res) continue;
    const k = `${season}|${sport}|${x.market}|${x.side}|${bucket(x.odds)}`;
    const r = (t.rows[k] ??= { n: 0, W: 0, L: 0, P: 0, V: 0, units: 0 });
    r.n++; r[x.res]++;
    r.units = Math.round((r.units + (x.res === "W" ? dec(x.odds) - 1 : x.res === "L" ? -1 : 0)) * 100) / 100;
  }
  t.days[`${date}|${sport}`] = out.length;
  // This season and last season only.
  const today = etToday(new Date());
  const keepSet = (sp) => keptSeasons(sp, today);
  for (const k of Object.keys(t.rows)) { const [s, sp] = k.split("|"); if (!keepSet(sp).includes(s)) delete t.rows[k]; }
  for (const k of Object.keys(t.days)) { const [d, sp] = k.split("|"); if (!keepSet(sp).includes(seasonOf(sp, d))) delete t.days[k]; }
  mkdirSync(`${stateDir}/ledger`, { recursive: true });
  writeFileSync(f, JSON.stringify(t, null, 0));
}

/**
 * The app's Data chip: each day's graded lines summed by prop, side and main or alternate line, and by side and price band.
 * Rows are [market, side, alt 0/1, W, L, P, V, units, needSum] and [side, band, W, L, P, V, units, needSum];
 * needSum adds up the chance each won or lost price needed, so needSum / (W + L) is the average hit rate the prices needed.
 * Rewritten on every grading try, so a day still being graded fills in as results arrive.
 */
function addDaily(sport, date, out, pending, now, ctx) {
  const f = process.env.COLLECTOR_LEDGER_PUBLIC ?? "parlay/ledger.json";
  const t = existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : { days: {} };
  const props = new Map();
  const bands = new Map();
  const add = (m, k, head, x) => {
    const r = m.get(k) ?? [...head, 0, 0, 0, 0, 0, 0];
    const i = head.length;
    r[i + "WLPV".indexOf(x.res)]++;
    r[i + 4] = Math.round((r[i + 4] + (x.res === "W" ? dec(x.odds) - 1 : x.res === "L" ? -1 : 0)) * 100) / 100;
    if (x.res === "W" || x.res === "L") r[i + 5] = Math.round((r[i + 5] + 1 / dec(x.odds)) * 10000) / 10000;
    m.set(k, r);
  };
  for (const x of out) {
    if (!x.res || x.odds == null) continue;
    add(props, `${x.market}|${x.side}|${x.alt ? 1 : 0}`, [x.market, x.side, x.alt ? 1 : 0], x);
    add(bands, `${x.side}|${bucket(x.odds)}`, [x.side, bucket(x.odds)], x);
  }
  const day = (t.days[date] ??= {});
  const pf = addPlayers(sport, date, out, now, f, ctx ?? {});
  // gl: Hard Rock game lines graded that day, [market, side, alt, W, L, P, V, units at the last pregame price, needSum], and how many wait on a score.
  const gl = ctx?.gl ? { lines: ctx.gl.lines.length, pending: ctx.gl.pending, rows: ctx.gl.summary } : null;
  day[sport] = { season: seasonOf(sport, date), lines: out.length, pending, props: [...props.values()], bands: [...bands.values()], ...(pf ? { pf: 1 } : {}), ...(gl ? { gl } : {}) };
  // This season and last season only, per sport (Jasen's call, Dec 15, 2026).
  pruneDaysMap(t.days, etToday(now));
  t.days = Object.fromEntries(Object.keys(t.days).sort().map((d) => [d, t.days[d]]));
  t.updated = now.toISOString();
  writeFileSync(f, JSON.stringify(t));
}

/**
 * The Data chip's player rows, one file per day beside ledger.json (ledger-players/DATE.json), so the main file stays small
 * and the app loads only the days on screen. Per sport: names [[player, team]] and rows
 * [player index, market, side, alt 0/1, W, L, P, V, units, needSum], summed over that player's lines that day,
 * and lines: [row index, line, price, result, actual stat], one per graded line.
 */
function addPlayers(sport, date, out, now, ledgerPath, ctx) {
  const dir = ledgerPath.replace(/ledger\.json$/, "ledger-players");
  const f = `${dir}/${date}.json`;
  const t = existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : { date, sports: {} };
  const names = [];
  const idx = new Map();
  const rows = new Map();
  const lines = [];
  const firstX = new Map();
  for (const x of out) {
    if (!x.res || x.odds == null || !x.player) continue;
    let i = idx.get(x.player);
    if (i == null) { i = names.length; idx.set(x.player, i); names.push([x.player, x.team ?? ""]); }
    const k = `${i}|${x.market}|${x.side}|${x.alt ? 1 : 0}`;
    const r = rows.get(k) ?? [i, x.market, x.side, x.alt ? 1 : 0, 0, 0, 0, 0, 0, 0];
    r[4 + "WLPV".indexOf(x.res)]++;
    r[8] = Math.round((r[8] + (x.res === "W" ? dec(x.odds) - 1 : x.res === "L" ? -1 : 0)) * 100) / 100;
    if (x.res === "W" || x.res === "L") r[9] = Math.round((r[9] + 1 / dec(x.odds)) * 10000) / 10000;
    if (!rows.has(k)) { rows.set(k, r); firstX.set(k, x); }
    lines.push([k, x.line, x.odds, x.res, x.actual ?? null]);
  }
  if (!names.length) return false;
  const keys = [...rows.keys()];
  const at = new Map(keys.map((k, n) => [k, n]));
  // Each graded line on its own: [row index, line, Hard Rock price, W/L/P/V, the player's actual stat].
  // Time played that game, beside names: NBA minutes, NHL ice time in minutes, NFL [offense snaps, snap share 0-1]; null if unknown.
  const time = names.map(([n, team]) => {
    const c = ctx.players?.[`${team}|${n}`];
    if (!c) return null;
    if (sport === "nba") return c.role?.min ?? null;
    if (sport === "nhl") return c.g?.toi ?? c.role?.toi ?? null;
    if (sport === "nfl") return c.g?.snaps != null ? [c.g.snaps, c.g.snapPct ?? null] : null;
    return null;
  });
  // What each player walked into: opponent, home (1) or away (0), their team's spread, the game total and their team total,
  // days of rest, back-to-back, position, injury listing that morning, and role coming in
  // (NBA minutes over the last 5; NHL ice time and power-play points over the last 10; NFL targets, carries, attempts, target share over the last 3).
  const firstOf = new Map();
  for (const x of out) if (x.res && x.odds != null && x.player && !firstOf.has(x.player)) firstOf.set(x.player, x);
  const info = names.map(([n, team]) => {
    const x = firstOf.get(n);
    const c = ctx.players?.[`${team}|${n}`];
    const g = x ? ctx.games?.[x.game] : null;
    const sp = g?.spread?.[team] ?? (g?.spread?.[x?.opp] != null ? -g.spread[x.opp] : null);
    const role = c?.role ? Object.fromEntries(Object.entries(c.role).filter(([k]) => !["min", "toi"].includes(k))) : null;
    return { o: x?.opp ?? null, h: x?.home == null ? null : x.home ? 1 : 0, sp, tot: g?.total ?? null, tt: g?.tt?.[team] ?? null, r: c?.rest ?? null, b2b: c?.b2b ? 1 : 0, pos: x?.pos ?? null, inj: x?.inj ?? null, role };
  });
  // Per row: the player's average on that stat over the last 5 and 10 games and the season, games counted,
  // and how the opponent ranked against it that morning [rank, of, allowed per game].
  const rx = keys.map((k) => {
    const x = firstX.get(k);
    const fm = x?.form;
    return [fm?.a5 ?? null, fm?.a10 ?? null, fm?.aS ?? null, fm?.n ?? null, ...(x?.oppRank ?? [null, null, null])];
  });
  // The last 30 games before this one, newest first: dates, opponents, time played, and the stat for each prop they had.
  const hist = names.map(([n, team]) => ctx.hist?.[`${team}|${n}`] ?? null);
  const photo = names.map(([n, team]) => ctx.photos?.[`${team}|${n}`] ?? null);
  const head = names.map(([n, team]) => ctx.players?.[`${team}|${n}`]?.head ?? null);
  // The graded day's own box line and final score, to see why a line hit or missed.
  const box = names.map(([n, team]) => { const p = ctx.players?.[`${team}|${n}`]; return p?.box || p?.sc ? { bx: p.box ?? null, sc: p.sc ?? null } : null; });
  // Everyone Sleeper listed for these teams that morning.
  const teams = new Set(names.map(([, team]) => team));
  const inj = Object.fromEntries(Object.entries(ctx.injuries ?? {}).filter(([team]) => teams.has(team)));
  t.sports[sport] = { season: seasonOf(sport, date), names, rows: [...rows.values()], lines: lines.map(([k, ...rest]) => [at.get(k), ...rest]), time, info, rx, hist, photo, head, box, inj };
  t.updated = now.toISOString();
  mkdirSync(dir, { recursive: true });
  writeFileSync(f, JSON.stringify(t));
  // One file per player per season, for the player card and search; then only the newest dated file keeps the recent-games logs.
  const parlayDir = dir.replace(/\/ledger-players$/, "");
  const today = etToday(now);
  addDayToSeason(parlayDir, sport, date, t.sports[sport], now);
  stripOlderHist(dir, sport);
  // This season and last season only, like ledger.json.
  pruneDayDir(dir, today);
  prunePlayerSeasons(parlayDir, today);
  return true;
}

const r1 = (x) => (x == null || Number.isNaN(x) ? null : Math.round(x * 10) / 10);

/**
 * Everything a later filter might want, written onto each graded line and into the file:
 *  - per line: position, home or away, Linemate's hit-rate signals, the player's recent and season averages,
 *    hits against this exact line, the current streak on this side, the opponent's rank as it stood that
 *    morning, and the player's injury listing that morning;
 *  - per player (file "players"): that game's box line (minutes, ice time, shots tried, targets, snaps...),
 *    role before it (minutes, ice time, targets, carries), days of rest and back-to-backs;
 *  - per game (file "games"): consensus main spread, game total and team totals in the last pregame save;
 *  - per team (file "injuries"): everyone Sleeper listed that morning, from the dated copy saved at 7 AM.
 */
async function addContext({ sport, date, legs, out, sigs, pos, gameLines, feeds, stateDir, assets, log }) {
  const players = {};
  const pds = new Map();
  if (feeds.playerDay) {
    for (const l of legs) {
      const key = `${l.team}|${l.player}`;
      if (key in players) continue;
      const pd = await feeds.playerDay(l, date);
      pds.set(key, pd);
      players[key] = pd ? { g: pd.g, role: pd.role, rest: pd.rest, b2b: pd.b2b, last: pd.last, head: pd.head ?? null, box: pd.box ?? null, sc: pd.sc ?? null } : null;
    }
  }
  if (sport === "nba" && feeds.nbaAllowed) { try { feeds.nbaAllowed(`${stateDir}/allowed`, date); } catch (e) { log(`  ledger nba allowed: ${e.message}`); } }
  const allowed = loadAllowedAsOf(`${stateDir}/allowed`, sport, date);
  let inj = null;
  const injAsset = assets.find((a) => a.name === `${date}_injuries-${sport}.json.gz`);
  if (injAsset) { try { inj = await download(injAsset.tag, injAsset.name); } catch (e) { log(`  ledger injuries ${sport}: ${e.message}`); } }
  // Days before the dated copies began (Dec 13 and 14, 2026) keep theirs in state, rebuilt from that day's saved list.
  const old = `${stateDir}/ledger/injuries/${date}_injuries-${sport}.json.gz`;
  if (!inj && existsSync(old)) inj = JSON.parse(gunzipSync(readFileSync(old)));
  const injuries = {};
  if (inj) for (const list of Object.values(inj.players ?? {})) for (const p of list) (injuries[p.team] ??= []).push([p.name, p.status, p.part ?? null]);
  for (let i = 0; i < out.length; i++) {
    const x = out[i];
    const l = legs[i];
    x.pos = pos.get(`${x.game}|${x.player}`) ?? null;
    x.home = l.home ?? null;
    const sg = sigs.get(`${x.game}|${x.player}|${x.market}|${x.side}|${x.line}`);
    if (sg) x.sig = sg;
    const stat = MARKETS[sport]?.[x.market]?.stat;
    const pd = feeds.playerDay ? await feeds.playerDay(l, date) : null;
    if (stat && pd) {
      const vals = pd.prior.map((r) => stat(r.line)).filter((v) => v != null);
      const avg = (xs) => (xs.length ? r1(xs.reduce((a, b) => a + b, 0) / xs.length) : null);
      const hits = (xs) => xs.filter((v) => settle(x.side, x.line, v) === "W").length;
      let streak = 0;
      for (const v of vals) { const won = settle(x.side, x.line, v) === "W"; if (streak === 0) streak = won ? 1 : -1; else if (won === streak > 0) streak += won ? 1 : -1; else break; }
      x.form = { n: vals.length, a5: avg(vals.slice(0, 5)), a10: avg(vals.slice(0, 10)), aS: avg(vals), h5: hits(vals.slice(0, 5)), h10: hits(vals.slice(0, 10)), hS: hits(vals), streak };
    }
    const rk = oppRank(allowed, { kind: "player", sport, market: x.market, side: x.side, opp: x.opp });
    if (rk) x.oppRank = [rk.rank, rk.of, rk.pg];
    if (inj) x.inj = injuryOf(inj, sport, x.player, x.team)?.status ?? null;
  }
  const games = {};
  for (const x of out) if (gameLines[x.game]) games[x.game] = gameLines[x.game];
  const markets = new Map();
  for (const x of out) { const k = `${x.team}|${x.player}`; if (!markets.has(k)) markets.set(k, new Set()); markets.get(k).add(x.market); }
  const hist = {};
  for (const [k, pd] of pds) {
    if (!pd?.prior?.length) continue;
    const rows = pd.prior.slice(0, 30);
    const time = (r) => (sport === "nba" ? r.line?.minutes : sport === "nhl" ? r.line?.toi : null) ?? null;
    hist[k] = {
      d: rows.map((r) => r.date), o: rows.map((r) => r.opp ?? null), t: rows.map((r) => r1(time(r))),
      bx: rows.map((r) => r.box ?? null), sc: rows.map((r) => r.sc ?? null),
      v: Object.fromEntries([...(markets.get(k) ?? [])].map((m) => {
        const stat = MARKETS[sport]?.[m]?.stat;
        return [m, rows.map((r) => (stat ? r1(stat(r.line)) : null))];
      })),
    };
  }
  return { games, players, hist, ...(inj ? { injuries, injuriesAt: inj.at ?? null } : {}) };
}
