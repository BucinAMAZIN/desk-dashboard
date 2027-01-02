// Book-adjusting flag (Jasen, Dec 23, 2026: "streaks come to an end. How do we sense when that streak is going to be
// coming to an end?" then "All right, let's go ahead and apply that flag."). Data tab only: it never changes a pick,
// a ranking, a swap or the record.
//
// A Play of the Day or +100 leg is flagged when Hard Rock made the same bet harder than the last time it was
// posted for that player: the line moved against the side (higher for an over, lower for an under), or the line stayed
// and the price got at least 3 points of win chance steeper. "Last time" is the player's newest main line for the same
// stat and side on an earlier day in the graded ledger files (parlay/ledger-players/DATE.json).
import { existsSync, readdirSync, readFileSync } from "node:fs";

const implied = (o) => (o == null ? null : o < 0 ? -o / (-o + 100) : 100 / (o + 100));
const STEEPER = 0.03;

function loadDay(dir, date, cache) {
  if (cache.has(date)) return cache.get(date);
  let out = null;
  try {
    const t = JSON.parse(readFileSync(`${dir}/${date}.json`, "utf8"));
    out = {};
    for (const [sport, s] of Object.entries(t.sports ?? {})) {
      const m = new Map();
      for (const [rowIdx, line, price] of s.lines ?? []) {
        const r = s.rows?.[rowIdx];
        if (!r || r[3] === 1) continue; // main lines only
        const name = s.names?.[r[0]]?.[0];
        if (!name) continue;
        const k = `${name}|${r[1]}|${r[2]}`;
        if (!m.has(k)) m.set(k, { line, price });
      }
      out[sport] = m;
    }
  } catch { out = null; }
  cache.set(date, out);
  return out;
}

function prevLine(dir, dates, cache, sport, date, player, market, side) {
  for (const d of dates) {
    if (d >= date) continue;
    const day = loadDay(dir, d, cache);
    const hit = day?.[sport]?.get(`${player}|${market}|${side}`);
    if (hit) return { ...hit, date: d };
  }
  return null;
}

/** The flag for one posted leg, or null when there is no earlier line to compare with. */
export function flagOf(leg, prev) {
  if (!prev || leg.line == null || leg.hrOdds == null) return null;
  const harder = leg.side === "under" ? leg.line < prev.line : leg.line > prev.line;
  const easier = leg.side === "under" ? leg.line > prev.line : leg.line < prev.line;
  const pNow = implied(leg.hrOdds), pThen = implied(prev.price);
  const steeper = !harder && !easier && pNow != null && pThen != null && pNow - pThen >= STEEPER;
  const why = harder ? `Line ${leg.side === "under" ? "down" : "up"} from ${prev.line} to ${leg.line}` : steeper ? `Price ${fmt(prev.price)} to ${fmt(leg.hrOdds)} at ${leg.line}` : "";
  return { flag: harder || steeper, why };
}
const fmt = (o) => (o > 0 ? `+${o}` : `${o}`);

/**
 * Every Main POTD and +100 leg from `from` on, with its flag and result, and the flagged and unflagged records.
 * Legs are counted one by one (a +100 ticket's two legs are two rows); voids and pushes are listed but not counted.
 */
export function streakFlags({ stateDir, ledgerDir, from, label = null }) {
  const days = existsSync(`${stateDir}/days`) ? readdirSync(`${stateDir}/days`).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).map((f) => f.slice(0, 10)).filter((d) => d >= from).sort() : [];
  const ledgerDates = existsSync(ledgerDir) ? readdirSync(ledgerDir).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).map((f) => f.slice(0, 10)).sort().reverse() : [];
  const cache = new Map();
  const legs = [];
  const blank = () => ({ w: 0, l: 0, pending: 0, units: 0 });
  const totals = { flagged: blank(), unflagged: blank(), by_cat: { potd: { flagged: blank(), unflagged: blank() }, plus100: { flagged: blank(), unflagged: blank() }, mainline: { flagged: blank(), unflagged: blank() } } };
  for (const date of days) {
    let day;
    try { day = JSON.parse(readFileSync(`${stateDir}/days/${date}.json`, "utf8")); } catch { continue; }
    for (const i of day.items ?? []) {
      if (!["potd", "plus100", "mainline"].includes(i.cat) || i.set === "alt") continue;
      i.legs.forEach((l, k) => {
        if (l.kind !== "player" || !l.player) return;
        const prev = prevLine(ledgerDir, ledgerDates, cache, l.sport, date, l.player, l.market, l.side);
        const f = flagOf(l, prev);
        if (!f) return;
        const res = l.result?.res ?? "";
        const odds = l.hrOdds;
        legs.push({ date, cat: i.cat, sport: String(l.sport).toUpperCase(), pick: label ? label(l) : `${l.player} ${l.side === "under" ? "Under" : "Over"} ${l.line} ${l.market}`, cid: `${i.cid}#${k}`, odds, prev_line: prev.line, prev_odds: prev.price, prev_date: prev.date, flag: f.flag, why: f.why, res });
        for (const t of [f.flag ? totals.flagged : totals.unflagged, f.flag ? totals.by_cat[i.cat].flagged : totals.by_cat[i.cat].unflagged]) {
          if (res === "W") { t.w++; t.units += odds > 0 ? odds / 100 : 100 / -odds; }
          else if (res === "L") { t.l++; t.units -= 1; }
          else if (!res) t.pending++;
        }
      });
    }
  }
  const r2 = (t) => ({ ...t, units: Math.round(t.units * 100) / 100 });
  return {
    since: from,
    rule: "Flagged when Hard Rock made the bet harder than the player's last posted line: line moved against the side, or same line with the price 3+ points of win chance steeper. Data only.",
    flagged: r2(totals.flagged), unflagged: r2(totals.unflagged),
    by_cat: { potd: { flagged: r2(totals.by_cat.potd.flagged), unflagged: r2(totals.by_cat.potd.unflagged) }, plus100: { flagged: r2(totals.by_cat.plus100.flagged), unflagged: r2(totals.by_cat.plus100.unflagged) }, mainline: { flagged: r2(totals.by_cat.mainline.flagged), unflagged: r2(totals.by_cat.mainline.unflagged) } },
    legs: legs.sort((a, b) => b.date.localeCompare(a.date)),
  };
}
