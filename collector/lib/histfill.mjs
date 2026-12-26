// Recent-games fill for player cards (Jasen, Dec 26: Sexton's card was missing his Dec 21 and Dec 23 games).
// A player's season file only got new games when a later day had a graded Hard Rock line for him, and then only
// the games ESPN's log held that morning. So games on days he had no line, and the latest games before a quiet
// stretch, never reached his card. Each day this reads ESPN's box score for every finished NBA and NHL game in the
// last three weeks (one fetch per game) and adds the game to every player file that lacks it. Cards only; picks,
// grading and the record don't read it.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { scoreboard, summary } from "./espn.mjs";
import { seasonOf, slugOf } from "./season.mjs";
import { mergeHist } from "./seasonfiles.mjs";

const read = (f, d) => { try { return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : d; } catch { return d; } };
const addDays = (d, n) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86400e3).toISOString().slice(0, 10);
const r2 = (x) => (typeof x === "number" ? Math.round(x * 100) / 100 : null);

function boxOf(sport, s) {
  if (sport === "nba") return { min: r2(s.minutes), pts: s.points, reb: s.rebounds, ast: s.assists, tpm: s.threes, stl: s.steals, blk: s.blocks, to: s.turnovers };
  return { g: s.goals ?? 0, a: s.assists ?? 0, sog: s.sog ?? 0, toi: typeof s.toi === "number" ? r2(s.toi > 200 ? s.toi / 60 : s.toi) : null };
}

/** Returns how many games were added to player files. */
export async function fillRecentGames({ parlayDir, stateDir, today, sports = ["nba", "nhl"], days = 21, maxBoxes = 60, log = () => {} }) {
  const sf = `${stateDir}/histfill.json`;
  const st = read(sf, { v: 1, done: {} });
  let boxes = 0, added = 0;
  for (const sport of sports) {
    const done = (st.done[sport] ??= {});
    for (const d of Object.keys(done)) if (d < addDays(today, -days - 7)) delete done[d];
    for (let d = addDays(today, -days); d < today && boxes < maxBoxes; d = addDays(d, 1)) {
      if (done[d]) continue;
      const season = seasonOf(sport, d);
      const dir = `${parlayDir}/players/${sport}/${season}`;
      if (!existsSync(dir)) { done[d] = "none"; continue; }
      let games;
      try { games = await scoreboard(sport, d); } catch (e) { log(`  recent games ${sport} ${d}: ${e.message}`); break; }
      let allDone = true;
      for (const g of games) {
        if (g.state !== "post") { allDone = false; continue; }
        if (boxes >= maxBoxes) { allDone = false; break; }
        let box;
        try { box = await summary(sport, g.id); boxes++; } catch (e) { allDone = false; log(`  recent games box ${g.id}: ${e.message}`); continue; }
        if (!box?.final) { allDone = false; continue; }
        for (const p of box.players) {
          if (p.didNotPlay || !p.name) continue;
          const s = p.stats ?? {};
          if (sport === "nba" && !(s.minutes > 0)) continue;
          const f = `${dir}/${slugOf(p.name)}.json`;
          const file = read(f, null);
          if (!file || file.hist?.d?.includes(d)) continue;
          const home = p.team === box.home;
          const opp = home ? box.away : box.home;
          const sc = box.homeScore == null || box.awayScore == null ? null : home ? [box.homeScore, box.awayScore] : [box.awayScore, box.homeScore];
          const bx = boxOf(sport, s);
          const t = sport === "nba" ? r2(s.minutes) : bx.toi;
          file.hist = mergeHist(file.hist, { d: [d], o: [opp], t: [t], bx: [bx], sc: [sc], v: {} }, sport, season);
          file.histFilled = new Date().toISOString();
          writeFileSync(f, JSON.stringify(file));
          added++;
        }
      }
      if (allDone) done[d] = "done";
    }
  }
  writeFileSync(sf, JSON.stringify(st));
  log(`  recent games: ${added} added to player cards (${boxes} box scores)`);
  return added;
}
