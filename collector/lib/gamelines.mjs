// Every Hard Rock full-game line (spread, game total, team totals, moneyline; main and alternate) for a day,
// with its first saved price, its last pregame price, how many other books hung the same number, and the graded result.
// Read from the same saved Linemate snapshots as the props ledger; final scores come from the feeds the props already use.
import { canon, dec, settle } from "./shared.js";

export const GAME_MARKETS = ["SPREAD", "GAME_TOTAL", "TEAM_TOTAL", "MONEY_LINE"];

/** Collect lines from one snapshot's entries into acc (call once per snapshot, oldest first). */
export function collectGameLines(acc, entries, savedAt, sport, date) {
  const at = Date.parse(savedAt);
  const day = date.replace(/-/g, "");
  for (const e of entries) {
    if (e.type !== "team" || !GAME_MARKETS.includes(e.market) || !String(e.game).startsWith(day)) continue;
    if (!(Date.parse(e.start) > at)) continue; // a price saved after the start is a live price
    const team = canon(e.team, sport), opp = canon(e.opp, sport);
    const g = (acc.games[e.game] ??= { start: e.start, away: e.home ? opp : team, home: e.home ? team : opp, players: [] });
    const hr = e.books?.hardrock;
    if (!hr) continue;
    for (const [side, rungs] of Object.entries(hr)) {
      for (const r of rungs ?? []) {
        if (typeof r[0] !== "number" || r[1] == null) continue;
        const k = `${e.game}|${e.market}|${e.market === "GAME_TOTAL" ? "" : team}|${side}|${r[0]}`;
        let books = 0;
        for (const [book, sides] of Object.entries(e.books ?? {})) if (book !== "hardrock" && (sides[side] ?? []).some((x) => x[0] === r[0])) books++;
        const old = acc.lines.get(k);
        acc.lines.set(k, {
          game: e.game, market: e.market, team: e.market === "GAME_TOTAL" ? null : team, side, line: r[0], alt: r[2] === 1 ? 0 : 1,
          open: old?.open ?? r[1], close: r[1], books, openAt: old?.openAt ?? savedAt, closeAt: savedAt,
        });
      }
    }
  }
}

/** Grade one line against [awayScore, homeScore]. actual is the margin for spreads and moneylines, the total otherwise. */
export function gradeGameLine(l, g, sc) {
  if (!sc) return null;
  const [a, h] = sc;
  if (l.market === "GAME_TOTAL") return { res: settle(l.side, l.line, a + h), actual: a + h };
  const mine = l.team === g.home ? h : l.team === g.away ? a : null;
  if (mine == null) return null;
  const theirs = l.team === g.home ? a : h;
  if (l.market === "TEAM_TOTAL") return { res: settle(l.side, l.line, mine), actual: mine };
  const margin = mine - theirs;
  if (l.market === "MONEY_LINE") return { res: margin > 0 ? "W" : margin < 0 ? "L" : "P", actual: margin };
  const m = margin + l.line;
  return { res: m > 0 ? "W" : m < 0 ? "L" : "P", actual: margin };
}

const bandOf = (odds) => {
  const p = 1 / dec(odds);
  return p >= 0.8 ? "80%+" : p >= 0.7 ? "70-80%" : p >= 0.6 ? "60-70%" : p >= 0.5 ? "50-60%" : p >= 0.4 ? "40-50%" : p >= 0.3 ? "30-40%" : "under 30%";
};

/**
 * Grade a day's collected lines. scoreOf(gameId, game) gives [awayScore, homeScore] or null.
 * Returns { games, lines, summary, pending } in the compact shapes the ledger files keep.
 */
export async function gradeGameLines(acc, scoreOf, log = () => {}, extraOf = null) {
  const ids = Object.keys(acc.games);
  const scores = {};
  const extra = {};
  for (const id of ids) {
    try { scores[id] = await scoreOf(id, acc.games[id]); } catch (e) { log(`  game score ${id}: ${e.message}`); scores[id] = null; }
    if (extraOf) { try { extra[id] = await extraOf(id, acc.games[id]); } catch (e) { log(`  game extra ${id}: ${e.message}`); } }
  }
  // [game id, away, home, start, [away score, home score] or null, extra such as { wx: weather } or null]
  const games = ids.map((id) => { const g = acc.games[id]; return [id, g.away, g.home, g.start, scores[id] ?? null, extra[id] ?? null]; });
  const gi = new Map(ids.map((id, i) => [id, i]));
  const lines = [];
  const sum = new Map();
  let pending = 0;
  for (const l of acc.lines.values()) {
    const r = gradeGameLine(l, acc.games[l.game], scores[l.game]);
    if (!r) pending++;
    // [game index, market, team, side, line, alt 0/1, first price, last pregame price, other books at this number, result, actual]
    lines.push([gi.get(l.game), l.market, l.team, l.side, l.line, l.alt, l.open, l.close, l.books, r?.res ?? null, r?.actual ?? null]);
    if (!r) continue;
    const k = `${l.market}|${l.side}|${l.alt}`;
    const row = sum.get(k) ?? [l.market, l.side, l.alt, 0, 0, 0, 0, 0, 0];
    row[3 + "WLPV".indexOf(r.res)]++;
    row[7] = Math.round((row[7] + (r.res === "W" ? dec(l.close) - 1 : r.res === "L" ? -1 : 0)) * 100) / 100;
    if (r.res === "W" || r.res === "L") row[8] = Math.round((row[8] + 1 / dec(l.close)) * 10000) / 10000;
    sum.set(k, row);
  }
  return { games, lines, summary: [...sum.values()], pending, bandOf };
}
