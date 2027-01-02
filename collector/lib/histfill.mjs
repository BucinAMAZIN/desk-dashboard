// Recent-games fill for player cards (Jasen, Dec 26: Sexton's card was missing his Dec 21 and Dec 23 games).
// A player's season file only got new games when a later day had a graded Hard Rock line for him, and then only
// the games his log held that morning. So games on days he had no line, and his newest games, never reached his
// card. Each run this adds them, for players who already have a card:
//  - NHL: the NHL's own box score for each finished game of the last three weeks, read once per game;
//  - NBA: the player's ESPN game log (as grading already reads it), for players whose team played since the
//    newest game on their card, each player at most once a day.
// Cards only; picks, grading and the record don't read it.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { seasonOf, slugOf } from "./season.mjs";
import { mergeHist } from "./seasonfiles.mjs";

const read = (f, d) => { try { return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : d; } catch { return d; } };
const addDays = (d, n) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86400e3).toISOString().slice(0, 10);

function addGames(f, file, games, sport, season) {
  const have = new Set(file.hist?.d ?? []);
  const fresh = games.filter((g) => g.date && !have.has(g.date) && seasonOf(sport, g.date) === season);
  if (!fresh.length) return 0;
  file.hist = mergeHist(file.hist, { d: fresh.map((g) => g.date), o: fresh.map((g) => g.opp ?? null), t: fresh.map((g) => g.t ?? null), bx: fresh.map((g) => g.box ?? null), sc: fresh.map((g) => g.sc ?? null), v: {} }, sport, season);
  file.histFilled = new Date().toISOString();
  writeFileSync(f, JSON.stringify(file));
  return fresh.length;
}

/** Returns how many games were added to player cards. */
export async function fillRecentGames({ feeds, parlayDir, stateDir, today, days = 21, maxNba = 60, maxNhl = 40, log = () => {} }) {
  const sf = `${stateDir}/histfill.json`;
  const st = read(sf, {});
  st.v = 2; st.nhl ??= {}; st.nba ??= {};
  const from = addDays(today, -days);
  let added = 0, nhlBoxes = 0, nbaLogs = 0;

  // NHL: every finished game's box score, once per date.
  for (const d of Object.keys(st.nhl)) if (d < from) delete st.nhl[d];
  for (let d = from; d < today && nhlBoxes < maxNhl; d = addDays(d, 1)) {
    if (st.nhl[d]) continue;
    const season = seasonOf("nhl", d);
    const dir = `${parlayDir}/players/nhl/${season}`;
    if (!existsSync(dir)) { st.nhl[d] = "none"; continue; }
    let finals;
    try { finals = await feeds.nhlFinals(d); nhlBoxes += finals.length; } catch (e) { log(`  recent games nhl ${d}: ${e.message}`); break; }
    for (const b of finals) for (const p of b.players) {
      const f = `${dir}/${slugOf(p.name)}.json`;
      const file = read(f, null);
      if (!file) continue;
      const home = p.team === b.home;
      const s = p.stats;
      added += addGames(f, file, [{ date: d, opp: home ? b.away : b.home, t: s.toi, sc: b.homeScore == null ? null : home ? [b.homeScore, b.awayScore] : [b.awayScore, b.homeScore],
        box: { g: s.goals ?? 0, a: s.assists ?? 0, sog: s.sog ?? 0, toi: s.toi, pm: s.pm ?? null, pim: s.pim ?? null, sh: s.shifts ?? null } }], "nhl", season);
    }
    // A date is finished once its games are all over (the next day on).
    if (d < addDays(today, -1)) st.nhl[d] = "done";
  }

  // NBA: teams that played each day (from the Teams files), then each card whose newest game is older.
  const season = seasonOf("nba", today);
  const dir = `${parlayDir}/players/nba/${season}`;
  const played = new Map();
  for (let d = from; d < today; d = addDays(d, 1)) {
    const t = read(`${stateDir}/teams/days/${d}.json`, null)?.nba ?? {};
    for (const g of Object.values(t)) for (const team of Object.keys(g ?? {})) { if (!played.has(team)) played.set(team, []); played.get(team).push(d); }
  }
  for (const k of Object.keys(st.nba)) if (st.nba[k] < from) delete st.nba[k];
  if (existsSync(dir)) {
    for (const n of readdirSync(dir).sort()) {
      if (nbaLogs >= maxNba) break;
      if (!n.endsWith(".json") || n === "index.json") continue;
      if (st.nba[n] === today) continue;
      const f = `${dir}/${n}`;
      const file = read(f, null);
      if (!file?.name) continue;
      const newest = file.hist?.d?.[0] ?? "";
      const missing = (played.get(file.team) ?? []).some((d) => d > newest);
      if (!missing) continue;
      st.nba[n] = today;
      nbaLogs++;
      let rows;
      try { rows = await feeds.nbaRecent(file.name); } catch (e) { log(`  recent games nba ${file.name}: ${e.message}`); continue; }
      if (!rows) continue;
      const fresh = rows.filter((r) => r.date >= from && r.date < today && r.box?.min > 0).map((r) => ({ date: r.date, opp: r.opp, t: r.box.min, box: r.box, sc: r.sc }));
      added += addGames(f, file, fresh, "nba", season);
    }
  }
  writeFileSync(sf, JSON.stringify(st));
  log(`  recent games: ${added} added to player cards (${nhlBoxes} NHL box scores, ${nbaLogs} NBA game logs)`);
  return added;
}
