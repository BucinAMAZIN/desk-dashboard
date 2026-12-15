// One-off check: grade a few real MLB props from the 2026 season with the new grader. Prints only.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { makeFeeds } from "../lib/feeds.mjs";
import { MARKETS, mlbLine } from "../lib/shared.js";

const stateDir = mkdtempSync(`${tmpdir()}/chk-`);
const feeds = makeFeeds({ stateDir, now: new Date(), log: console.log, rowsFor: async () => [] });
const unitOf = (l) => MARKETS[l.sport]?.[l.market]?.unit ?? "";
const legs = [
  { player: "Tarik Skubal", market: "STRIKEOUTS", side: "over", line: 6.5, start: "2026-10-11T20:00:00Z", opp: null },
  { player: "Tarik Skubal", market: "OUTS", side: "over", line: 17.5, start: "2026-10-11T20:00:00Z", opp: null },
  { player: "Paul Skenes", market: "HITS_ALLOWED", side: "under", line: 4.5, start: "2026-09-24T23:00:00Z", opp: null },
  { player: "Aaron Judge", market: "TOTAL_BASES", side: "over", line: 1.5, start: "2026-09-16T23:00:00Z", opp: null },
  { player: "Aaron Judge", market: "STRIKEOUTS", side: "over", line: 0.5, start: "2026-09-16T23:00:00Z", opp: null },
  { player: "Shohei Ohtani", market: "HITS_PLUS_RUNS_PLUS_RBIS", side: "over", line: 2.5, start: "2026-10-15T00:00:00Z", opp: null },
  { player: "Shohei Ohtani", market: "PITCHER_STRIKEOUTS", side: "over", line: 5.5, start: "2026-10-15T00:00:00Z", opp: null },
];
for (const l of legs) {
  const r = await feeds.gradeLeg({ ...l, sport: "mlb", kind: "player", team: null }, unitOf, { fresh: false, nbaVoidH: 12 });
  console.log("graded", l.player, l.market, l.side, l.line, "->", JSON.stringify(r));
}
console.log("mlbLine pitcher", JSON.stringify(mlbLine({ innings: 6.1, hits: 3, earnedRuns: 1, walks: 2, strikeouts: 8 })));
