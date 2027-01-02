// One-off check: can WNBA props be graded from ESPN's athlete game logs (the same feed NBA and MLB grading read)?
// Prints only; writes nothing.
import { gameLog, gameLogNames } from "../lib/espn.mjs";
import { logLine } from "../lib/enrich.mjs";
import { MARKETS } from "../lib/shared.js";

// ESPN ids read off each player's own espn.com page.
const players = [
  ["A'ja Wilson", "3149391"],
  ["Napheesa Collier", "3917450"],
  ["Caitlin Clark", "4433403"],
  ["Paige Bueckers", "4433730"],
];
for (const [name, id] of players) {
  try {
    const names = await gameLogNames("wnba", id);
    const rows = await gameLog("wnba", id);
    const y26 = rows.filter((r) => r.date.startsWith("2026"));
    console.log(`\n${name} (${id}): ${rows.length} games in the log, ${y26.length} in 2026; stat names: ${names.join(", ")}`);
    for (const r of y26.slice(0, 4).concat(y26.slice(-2))) {
      const line = logLine(r.raw, "wnba");
      const m = MARKETS.wnba;
      console.log(`  ${r.date} ${r.home ? "vs" : "@"} ${r.opp} score ${r.meta.awayScore}-${r.meta.homeScore} | min ${r.raw.minutes ?? "?"} pts ${m.POINTS.stat(line)} reb ${m.REBOUNDS.stat(line)} ast ${m.ASSISTS.stat(line)} 3pm ${m.THREE_POINTS_MADE.stat(line)} PRA ${m.POINTS_PLUS_REBOUNDS_PLUS_ASSISTS.stat(line)}`);
    }
  } catch (e) {
    console.log(`\n${name} (${id}): ERROR ${e.message}`);
  }
}
