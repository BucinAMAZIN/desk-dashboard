// Swap timeline, data only (Jasen, Dec 24, voice): "Can we track all these like this going forward?"
// "And track whether the line moves up or down before it's swapped?" "And then I want to know whether it hit or lost."
// Live runs write each swap's trail in run.mjs. This file does two things each run:
//   1. Copies the hand-built trails for the swaps before Dec 24 (collector/swaptrail-backfill.json, from the run logs)
//      onto those days' swaps, once.
//   2. Fills in how a pulled original graded from the daily ledger of every saved Hard Rock line, when the
//      collector could not grade it itself. Picks, swaps and the record never read any of this.
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const read = (f, d) => { try { return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : d; } catch { return d; } };

/** The graded result of one saved line in ledger-players/DATE.json, or null when it is not graded yet. */
export function ledgerResult(ledgerDir, date, sport, player, market, side, line) {
  const L = read(`${ledgerDir}/${date}.json`, null);
  const d = L?.sports?.[sport];
  if (!d?.names) return null;
  let actual = null;
  for (const ln of d.lines) {
    const r = d.rows[ln[0]];
    if (d.names[r[0]]?.[0] !== player || r[1] !== market || !ln[3]) continue;
    if (r[2] === side && ln[1] === line) return { res: ln[3], actual: ln[4] ?? null, from: "ledger" };
    if (ln[3] !== "V" && ln[4] != null) actual = ln[4];
  }
  // Hard Rock may have kept only a moved line: settle the posted line on the same stat.
  if (actual == null) return null;
  const res = actual === line ? "P" : (side === "under") === actual < line ? "W" : "L";
  return { res, actual, from: "ledger stat" };
}

/**
 * days: { date: dayObject } for days the run already holds (they are saved by run.mjs);
 * other dates named in the backfill are read and written here.
 */
export function fillSwapTrails({ stateDir, ledgerDir, backfillFile, days, log = () => {} }) {
  const bf = read(backfillFile, { swaps: [] });
  const dates = new Set([...Object.keys(days), ...bf.swaps.map((s) => s.date)]);
  for (const date of dates) {
    const f = `${stateDir}/days/${date}.json`;
    const day = days[date] ?? read(f, null);
    if (!day?.items) continue;
    let changed = false;
    for (const i of day.items) for (const w of i.swaps ?? []) {
      if (w.manual) continue;
      const b = bf.swaps.find((s) => s.date === date && s.cid === i.cid && s.out === w.out && s.in === w.in);
      if (b && !w.trail) {
        for (const k of ["trail", "back", "outLine", "outOdds", "outKey", "outRes", "inRes", "note"]) if (b[k] !== undefined && w[k] === undefined) w[k] = b[k];
        w.backfilled = true;
        changed = true;
      }
      const key = w.outKey ?? (w.outLeg ? { sport: w.outLeg.sport, player: w.outLeg.player, market: w.outLeg.market, side: w.outLeg.side, line: w.outLeg.line } : null);
      if (!w.outRes && key) {
        const r = ledgerResult(ledgerDir, date, key.sport, key.player, key.market, key.side, key.line);
        if (r) { w.outRes = r; changed = true; log(`  swap trail ${date}: ${w.out} graded ${r.res} from the ledger`); }
      }
      if (!w.inRes) {
        const inLeg = i.legs.find((l) => l.result && l.player && w.in.startsWith(`${l.player} `));
        if (inLeg) { w.inRes = { res: inLeg.result.res, actual: inLeg.result.actual ?? null }; changed = true; }
      }
    }
    if (changed && !days[date]) writeFileSync(f, JSON.stringify(day, null, 1) + "\n");
  }
}
