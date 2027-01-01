// Player cards from the full game log (Jasen, Dec 31: "Yes, please", after Cody Williams's card showed no games
// though the picks had read his 16). A season file used to start only once a Hard Rock line on him was graded, so a
// player picked off his game log alone had an empty card. Each run, every game log read for today's candidates goes
// into that player's season file: a new file when he has none, and any missing games added when he has one.
// Graded lines stay exactly as they were; games with no line just show their box score. Cards only: picks, grading
// and the record don't read it.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { seasonOf, slugOf } from "./season.mjs";
import { mergeHist, rebuildIndex } from "./seasonfiles.mjs";

const read = (f, d) => { try { return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : d; } catch { return d; } };
const CARD_SPORTS = new Set(["nba", "nhl", "nfl"]);
const playedIn = (sport, r) => (sport === "nba" ? r.box?.min > 0 : sport === "nhl" ? r.box?.toi > 0 : true);
const headOf = (g) => (g.sport === "nba" && g.id ? `e:${g.id}` : g.sport === "nhl" && g.id ? `n:${g.id}` : g.sport === "nfl" ? g.head ?? null : null);

/** Returns { made, added }: new cards, and games added to cards. */
export function fillCardsFromLogs({ parlayDir, logs, today, now, log = () => {} }) {
  let made = 0, added = 0;
  const touched = new Set();
  for (const g of logs) {
    if (!CARD_SPORTS.has(g.sport) || !g.player || !g.rows?.length) continue;
    const season = seasonOf(g.sport, today);
    if (!season) continue;
    const played = g.rows.filter((r) => r.date && r.date < today && seasonOf(g.sport, r.date) === season && playedIn(g.sport, r));
    if (!played.length) continue;
    const dir = `${parlayDir}/players/${g.sport}/${season}`;
    const f = `${dir}/${slugOf(g.player)}.json`;
    const had = read(f, null);
    if (had && had.name && had.name !== g.player) continue; // another player with the same file name: leave his card alone
    const file = had ?? { v: 1, sport: g.sport, season, name: g.player, team: g.team ?? "", days: [], hist: null };
    let changed = !had;
    const have = new Set(file.hist?.d ?? []);
    const fresh = played.filter((r) => !have.has(r.date));
    if (fresh.length) {
      file.hist = mergeHist(file.hist, {
        d: fresh.map((r) => r.date), o: fresh.map((r) => r.opp ?? null),
        t: fresh.map((r) => (g.sport === "nba" ? r.box?.min : g.sport === "nhl" ? r.box?.toi : null) ?? null),
        bx: fresh.map((r) => r.box ?? null), sc: fresh.map((r) => r.sc ?? null), v: {},
      }, g.sport, season);
      added += fresh.length;
      changed = true;
    }
    // Graded days set the team on cards that have them; a log-only card follows today's team.
    if (!file.days?.length && g.team && file.team !== g.team) { file.team = g.team; changed = true; }
    const head = headOf(g);
    if (head && !file.head) { file.head = head; changed = true; }
    if (!changed) continue;
    file.logFilled = now.toISOString();
    mkdirSync(dir, { recursive: true });
    writeFileSync(f, JSON.stringify(file));
    if (!had) made++;
    touched.add(`${g.sport}|${season}`);
  }
  for (const k of touched) { const [sport, season] = k.split("|"); rebuildIndex(parlayDir, sport, season, now); }
  log(`  cards from game logs: ${made} new cards, ${added} games added (${logs.length} logs read)`);
  return { made, added };
}
