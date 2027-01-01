// Season upkeep for the graded files the app reads:
//  - each sport's block in every dated file carries its season ("2026-27");
//  - only this season and last season are kept, per sport; anything older is deleted, with no summary;
//  - one file per player per season (parlay/players/SPORT/SEASON/SLUG.json), so a player card is one small fetch,
//    with an index.json per sport and season for search and the player list;
//  - a player's recent-games log lives in their season file, so only the newest dated file per sport keeps it.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { keeps, keptSeasons, keepFrom, seasonOf, SEASON_SPORTS, slugOf } from "./season.mjs";

const readJson = (f, d) => { try { return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : d; } catch { return d; } };
const DAY = /^(\d{4}-\d{2}-\d{2})\.json$/;

export const etToday = (now) => now.toLocaleDateString("en-CA", { timeZone: "America/New_York" });

/** Dated files (DATE.json) in a folder, oldest first. */
function dayFiles(dir) {
  return existsSync(dir) ? readdirSync(dir).filter((n) => DAY.test(n)).sort() : [];
}

/** Drop sport blocks from seasons no longer kept, in a { days: { DATE: { sport: block } } } map. Returns true if anything went. */
export function pruneDaysMap(days, today) {
  let changed = false;
  for (const [date, bySport] of Object.entries(days ?? {})) {
    for (const sport of Object.keys(bySport ?? {})) if (!keeps(sport, date, today)) { delete bySport[sport]; changed = true; }
    if (!Object.keys(bySport ?? {}).length) { delete days[date]; changed = true; }
  }
  return changed;
}

/** The same for a folder of dated files shaped { date, sports: { sport: block } }; a file left with no sport is deleted. */
export function pruneDayDir(dir, today) {
  // A file dated on or after every sport's first kept day is kept whole, without reading it.
  const safe = SEASON_SPORTS.map((s) => keepFrom(s, today)).sort().at(-1);
  for (const n of dayFiles(dir)) {
    const date = n.slice(0, 10);
    if (date >= safe) continue;
    const f = `${dir}/${n}`;
    const t = readJson(f, null);
    if (!t?.sports) continue;
    let changed = false;
    for (const sport of Object.keys(t.sports)) if (!keeps(sport, date, today)) { delete t.sports[sport]; changed = true; }
    if (!Object.keys(t.sports).length) unlinkSync(f);
    else if (changed) writeFileSync(f, JSON.stringify(t));
  }
}

/** Label every sport block in a dated file with its season. Returns true if a label was added. */
export function labelDayFile(t) {
  let changed = false;
  for (const [sport, b] of Object.entries(t?.sports ?? {})) {
    const s = seasonOf(sport, t.date);
    if (b && b.season !== s) { b.season = s; changed = true; }
  }
  return changed;
}

/** Only the newest dated file per sport keeps each player's recent-games log; the season files hold the rest. */
export function stripOlderHist(dir, sport) {
  const files = dayFiles(dir);
  let newestSeen = false;
  for (let k = files.length - 1; k >= 0; k--) {
    const f = `${dir}/${files[k]}`;
    const t = readJson(f, null);
    const b = t?.sports?.[sport];
    if (!b) continue;
    if (!newestSeen) { newestSeen = true; continue; }
    if (!b.hist) break; // older files were stripped already
    delete b.hist;
    writeFileSync(f, JSON.stringify(t));
  }
}

/** Two recent-games logs (newest first) merged by date; the second one's values win. Only games inside `season` are kept. */
export function mergeHist(a, b, sport, season) {
  const by = new Map();
  const markets = new Set([...Object.keys(a?.v ?? {}), ...Object.keys(b?.v ?? {})]);
  for (const h of [a, b]) {
    if (!h?.d) continue;
    h.d.forEach((d, k) => {
      if (!d || seasonOf(sport, d) !== season) return;
      const g = by.get(d) ?? { v: {} };
      g.o = h.o?.[k] ?? g.o ?? null;
      g.t = h.t?.[k] ?? g.t ?? null;
      g.bx = h.bx?.[k] ?? g.bx ?? null;
      g.sc = h.sc?.[k] ?? g.sc ?? null;
      for (const m of Object.keys(h.v ?? {})) { const v = h.v[m]?.[k]; if (v != null) g.v[m] = v; }
      by.set(d, g);
    });
  }
  if (!by.size) return null;
  const ds = [...by.keys()].sort().reverse();
  return {
    d: ds, o: ds.map((d) => by.get(d).o ?? null), t: ds.map((d) => by.get(d).t ?? null),
    bx: ds.map((d) => by.get(d).bx ?? null), sc: ds.map((d) => by.get(d).sc ?? null),
    v: Object.fromEntries([...markets].map((m) => [m, ds.map((d) => by.get(d).v[m] ?? null)])),
  };
}

/** One player's part of a day's sport block, with row numbers renumbered from 0. */
function playerPart(b, i) {
  const keep = [];
  b.rows.forEach((r, ri) => { if (r[0] === i) keep.push(ri); });
  const at = new Map(keep.map((ri, n) => [ri, n]));
  const team = b.names[i][1];
  return {
    names: [b.names[i]],
    rows: keep.map((ri) => [0, ...b.rows[ri].slice(1)]),
    lines: (b.lines ?? []).filter((l) => at.has(l[0])).map((l) => [at.get(l[0]), ...l.slice(1)]),
    time: [b.time?.[i] ?? null],
    info: [b.info?.[i] ?? null],
    rx: keep.map((ri) => b.rx?.[ri] ?? null),
    photo: [b.photo?.[i] ?? null],
    head: [b.head?.[i] ?? null],
    box: [b.box?.[i] ?? null],
    inj: team && b.inj?.[team] ? { [team]: b.inj[team] } : {},
  };
}

/** Season totals for a player file: [W, L, P, V, units, needSum]. */
function totalsOf(days) {
  const t = [0, 0, 0, 0, 0, 0];
  for (const d of days) for (const r of d.rows) {
    for (let k = 0; k < 4; k++) t[k] += r[4 + k];
    t[4] = Math.round((t[4] + r[8]) * 100) / 100;
    t[5] = Math.round((t[5] + r[9]) * 10000) / 10000;
  }
  return t;
}

const seasonDir = (parlayDir, sport, season) => `${parlayDir}/players/${sport}/${season}`;

/** Rewrite the season index from the player files on disk. */
function writeIndex(dir, sport, season, now) {
  const players = [];
  for (const n of readdirSync(dir)) {
    if (!n.endsWith(".json") || n === "index.json") continue;
    const p = readJson(`${dir}/${n}`, null);
    if (!p) continue;
    // A card filled only from the game log (no Hard Rock line graded yet) is listed with no record, so search finds it.
    if (!p.days?.length) { if (p.name && p.hist?.d?.length) players.push([p.name, p.team ?? "", 0, 0, 0, 0, 0, 0, n.slice(0, -5), 0, p.hist.d[0]]); continue; }
    const [W, L, P, V, units, need] = totalsOf(p.days);
    players.push([p.name, p.team ?? "", W, L, P, V, units, need, n.slice(0, -5), p.days.length, p.days.at(-1).date]);
  }
  players.sort((a, b) => a[0].localeCompare(b[0]));
  writeFileSync(`${dir}/index.json`, JSON.stringify({ v: 1, sport, season, updated: now.toISOString(), cols: ["name", "team", "W", "L", "P", "V", "units", "needSum", "file", "days", "last"], players }));
}

/** Rebuild one season's index after player files changed outside grading. */
export function rebuildIndex(parlayDir, sport, season, now) {
  const dir = seasonDir(parlayDir, sport, season);
  if (existsSync(dir)) writeIndex(dir, sport, season, now);
}

/**
 * Put one graded day's sport block into each player's season file, then rebuild that season's index.
 * The day's entry replaces any earlier copy of the same date, so a day still being graded fills in.
 */
export function addDayToSeason(parlayDir, sport, date, b, now) {
  const season = seasonOf(sport, date);
  if (!season || !b?.names?.length) return 0;
  const dir = seasonDir(parlayDir, sport, season);
  mkdirSync(dir, { recursive: true });
  let n = 0;
  b.names.forEach(([name, team], i) => {
    if (!name) return;
    const f = `${dir}/${slugOf(name)}.json`;
    const p = readJson(f, null) ?? { v: 1, sport, season, name, team, days: [], hist: null };
    p.days = p.days.filter((d) => d.date !== date);
    p.days.push({ date, ...playerPart(b, i) });
    p.days.sort((x, y) => x.date.localeCompare(y.date));
    if (date >= p.days.at(-1).date) p.team = team || p.team;
    p.hist = mergeHist(p.hist, b.hist?.[i] ?? null, sport, season);
    p.updated = now.toISOString();
    writeFileSync(f, JSON.stringify(p));
    n++;
  });
  writeIndex(dir, sport, season, now);
  return n;
}

/** Delete season folders that are no longer kept. */
export function prunePlayerSeasons(parlayDir, today) {
  const root = `${parlayDir}/players`;
  if (!existsSync(root)) return;
  for (const sport of readdirSync(root)) {
    const kept = keptSeasons(sport, today);
    for (const season of readdirSync(`${root}/${sport}`)) if (!kept.includes(season)) rmSync(`${root}/${sport}/${season}`, { recursive: true, force: true });
  }
}

/**
 * One-time move to seasons (and safe to run again): label what was already saved, build the player season files
 * from the dated player files (their recent-games logs included), then keep that log only in the newest file per sport.
 */
export function seasonBackfill({ parlayDir, stateDir, now, log = () => {} }) {
  const mark = `${stateDir}/seasons.json`;
  const done = readJson(mark, null);
  if (done?.v === 1) return false;
  const today = etToday(now);
  const ledgerFile = `${parlayDir}/ledger.json`;
  const led = readJson(ledgerFile, null);
  if (led?.days) {
    for (const [date, bySport] of Object.entries(led.days)) for (const [sport, b] of Object.entries(bySport)) if (b) b.season = seasonOf(sport, date);
    pruneDaysMap(led.days, today);
    writeFileSync(ledgerFile, JSON.stringify(led));
  }
  for (const sub of ["ledger-games", "ledger-players"]) {
    const dir = `${parlayDir}/${sub}`;
    for (const n of dayFiles(dir)) {
      const t = readJson(`${dir}/${n}`, null);
      if (t && labelDayFile(t)) writeFileSync(`${dir}/${n}`, JSON.stringify(t));
    }
    pruneDayDir(dir, today);
  }
  const pdir = `${parlayDir}/ledger-players`;
  const sports = new Set();
  let players = 0;
  for (const n of dayFiles(pdir)) {
    const t = readJson(`${pdir}/${n}`, null);
    for (const [sport, b] of Object.entries(t?.sports ?? {})) { players += addDayToSeason(parlayDir, sport, t.date, b, now); sports.add(sport); }
  }
  for (const sport of sports) stripOlderHist(pdir, sport);
  writeFileSync(mark, JSON.stringify({ v: 1, at: now.toISOString() }) + "\n");
  log(`  seasons: labeled saved days, wrote ${players} player-season entries for ${[...sports].join(", ") || "no sport"}`);
  return true;
}

/** Bytes of every file under a folder. */
function treeBytes(dir) {
  let n = 0;
  for (const e of existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : []) {
    if (e.name === ".git" || e.name === "node_modules") continue;
    const p = `${dir}/${e.name}`;
    n += e.isDirectory() ? treeBytes(p) : statSync(p).size;
  }
  return n;
}

/**
 * GitHub Pages serves at most 1 GB. If the published files pass `maxBytes`, the oldest dated player files go first
 * (never the newest one per sport). Nothing is lost: each player's season file keeps every graded line,
 * and ledger.json keeps every day's totals. The day's player flag is cleared so the app doesn't ask for a missing file.
 */
export function thinForPages({ root = ".", parlayDir = "parlay", maxBytes = 850e6, target = 780e6, log = () => {} }) {
  let total = treeBytes(root);
  if (total <= maxBytes) return 0;
  const dir = `${parlayDir}/ledger-players`;
  const files = dayFiles(dir);
  const newest = new Map(); // sport -> its newest dated file
  for (let k = files.length - 1; k >= 0 && files.length - k <= 400; k--) {
    const t = readJson(`${dir}/${files[k]}`, null);
    for (const sport of Object.keys(t?.sports ?? {})) if (!newest.has(sport)) newest.set(sport, files[k]);
  }
  const keep = new Set(newest.values());
  const ledgerFile = `${parlayDir}/ledger.json`;
  const led = readJson(ledgerFile, null);
  let n = 0;
  for (const f of files) {
    if (total <= target) break;
    if (keep.has(f)) continue;
    total -= statSync(`${dir}/${f}`).size;
    unlinkSync(`${dir}/${f}`);
    for (const b of Object.values(led?.days?.[f.slice(0, 10)] ?? {})) if (b) delete b.pf;
    n++;
  }
  if (led) writeFileSync(ledgerFile, JSON.stringify(led));
  log(`  pages size: over ${Math.round(maxBytes / 1e6)} MB, removed ${n} oldest dated player files (season files keep their lines)`);
  return n;
}
