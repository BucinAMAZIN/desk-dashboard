// The old ParlayBOT categories, rebuilt as filters over Linemate prices and ESPN history.
// Pinnacle is not in Linemate's feed, so "edge vs Pinnacle" uses the sharp consensus fair price instead.
import { dec, american, familyOf } from "./shared.js";

const fam = familyOf;
const STAT_BAN_BASKETBALL = new Set(["STEALS", "BLOCKS", "STEALS_PLUS_BLOCKS"]);
const goodFair = (c) => c.fair != null && c.books >= 4 && (c.sharp >= 1 || c.books >= 6) && c.spread != null && c.spread <= 0.05;
const leadOk = (c, now, min = 20) => Date.parse(c.start) - now.getTime() >= min * 60e3;
const share = (h, n) => (n ? h / n : 0);
// Jasen, Dec 21, 2026 ("Add that rule"): a player listed Questionable or game-time decision is skipped on overs
// and still allowed on unders, for POTD, +100 legs, follow-ups and swaps. Out, Doubtful and IR never get picked.
const GTD = new Set(["Questionable", "GTD", "DTD"]);
export const gtdOver = (c) => c.side === "over" && GTD.has(c.injury?.status);

// Sweet spot (Jasen, Dec 28: "All four"). Picked on Dec 15-22 and checked on Dec 23-27 before going live:
//  - NBA Play of the Day: unders only, 8+ of 10, on points, rebounds, points + rebounds + assists or threes;
//  - NFL Play of the Day: unders only, against one of the 10 best matchups for that bet (7+ of 10);
//  - NFL +100: only legs that pass the NFL rule;
//  - Mainline: NBA legs unders only at 9+ of 10, NFL legs follow the NFL rule.
// Follow-ups and forced swaps use the same rules. NHL and NBA +100 are unchanged (apart from the NBA under 0.5 rule below).
const NBA_POTD_MARKETS = new Set(["POINTS", "REBOUNDS", "POINTS_PLUS_ASSISTS_PLUS_REBOUNDS", "THREE_POINTS_MADE"]);
const nflSweet = (c) => c.side === "under" && c.oppRank?.rank != null && c.oppRank.rank <= 10;
// No NBA under 0.5 (Jasen, Dec 31: "Get him out of here", after Cody Williams U0.5 threes lost a Mainline swap):
// one make loses the leg, and NBA main-line unders at 0.5 with 8+ of 10 went 9-17, -11.03u, Dec 15-30.
// Applies to POTD, +100, Mainline, follow-ups and forced swaps. NHL under 0.5 legs are unchanged.
export const nbaUnderHalf = (c) => c.sport === "nba" && c.side === "under" && Number(c.line) === 0.5;
export function sweetSpot(cat, c) {
  if (nbaUnderHalf(c)) return false;
  if (c.sport === "nba" && cat === "potd") return c.side === "under" && c.hits10 >= 8 && NBA_POTD_MARKETS.has(c.market);
  if (c.sport === "nba" && cat === "mainline") return c.side === "under" && c.hits10 >= 9;
  if (c.sport === "nfl" && (cat === "potd" || cat === "plus100" || cat === "mainline")) return nflSweet(c);
  return true;
}
const potdFloor = (c) => (c.sport === "nfl" ? 7 : POTD_MIN_HITS10);

export const RULE_IDS = { legday: "collector-legday-v1", edge: "collector-edge-v1", potd: "collector-potd-v2", plus100: "collector-plus100-v1", mainline: "collector-mainline-v2", plus250: "collector-plus250-v1" };

/** LEG DAY: up to 10 props a sport, Hard Rock -105 to -135, 4%+ edge, scored Edge 45 / hit rate 25 / matchup 15 / role 10 / news 5. */
export function legDay(cands, now) {
  const ok = cands.filter((c) => {
    if (c.kind !== "player" || !c.hrSid || !leadOk(c, now)) return false;
    if (c.hrOdds > -105 || c.hrOdds < -135) return false;
    if (!goodFair(c) || c.ev < 0.04) return false;
    if (fam(c.sport) === "basketball" && STAT_BAN_BASKETBALL.has(c.market)) return false;
    if (c.sport === "nba" && c.market === "REBOUNDS") return false;
    if (c.sport === "nfl" && c.side === "under") return false;
    if (c.sport === "nhl" && c.market === "SHOTS_ON_GOAL" && c.line === 2.5) return false;
    return true;
  });
  for (const c of ok) {
    const edge = Math.min(c.ev / 0.1, 1);
    const hit = c.n10 ? 0.6 * share(c.hits5, c.n5) + 0.4 * share(c.hits10, c.n10) : 0.5;
    const match = c.oppRank ? 1 - (c.oppRank.rank - 1) / Math.max(1, c.oppRank.of - 1) : 0.5;
    const role = c.sport === "nhl" && c.toi10 ? Math.min(c.toi10 / 20, 1) : fam(c.sport) === "basketball" && c.min5?.length ? Math.min(c.min5.reduce((a, b) => a + (b ?? 0), 0) / c.min5.length / 36, 1) : 0.5;
    c.score = Math.round((45 * edge + 25 * hit + 15 * match + 10 * role + 5 * 0.5) * 10) / 10;
  }
  const out = {};
  for (const c of ok.sort((a, b) => b.score - a.score)) {
    const list = (out[c.sport] ??= []);
    // Jasen, Dec 20, 2026: at most 3 Props per sport per night, the best 3 by score; fewer when fewer qualify.
    if (list.length >= 3 || list.some((x) => x.player === c.player && x.gameId === c.gameId)) continue;
    list.push({ ...c, rank: list.length + 1 });
  }
  return Object.values(out).flat();
}

/** EDGE: singles where Hard Rock pays more than the fair price, around -130 or better. NHL goal overs and SOG unders go first. */
export function edgePicks(cands, now) {
  const ok = cands.filter((c) => c.hrSid && leadOk(c, now) && goodFair(c) && c.ev >= 0.03 && c.ev <= 0.2 && c.hrOdds >= -135 && c.hrOdds <= 300 && c.fair >= 0.25);
  const prio = (c) => (c.sport === "nhl" && ((c.market === "ANYTIME_GOAL_SCORER" && c.side === "over") || (c.market === "SHOTS_ON_GOAL" && c.side === "under")) ? 1 : 0);
  ok.sort((a, b) => prio(b) - prio(a) || b.ev - a.ev);
  const out = [];
  const perSport = {}, perGame = {}, nhlAssistOvers = { n: 0 };
  const who = new Set();
  for (const c of ok) {
    const w = c.kind === "player" ? `${c.gameId}|${c.player}` : `${c.gameId}|${c.market}`;
    if (who.has(w)) continue;
    if ((perSport[c.sport] ?? 0) >= 10) continue;
    if ((perGame[c.gameId] ?? 0) >= 3) continue;
    if (c.sport === "nhl" && c.market === "ASSISTS" && c.side === "over") { if (nhlAssistOvers.n >= 3) continue; nhlAssistOvers.n++; }
    who.add(w);
    perSport[c.sport] = (perSport[c.sport] ?? 0) + 1;
    perGame[c.gameId] = (perGame[c.gameId] ?? 0) + 1;
    const e = { ...c, grade: c.ev >= 0.08 ? "A" : c.ev >= 0.05 ? "B" : "C" };
    if (c.sport === "nhl" && c.market === "SHOTS_ON_GOAL" && c.sog10 != null) { e.sogL10 = c.sog10; e.sogAgree = c.side === "over" ? c.sog10 > c.line : c.sog10 < c.line; }
    if (c.sport === "nhl" && c.market === "ASSISTS" && c.ev >= 0.12) e.bigEdgeAssist = true;
    out.push(e);
  }
  return out;
}

/** POTD: one prop a sport, Hard Rock -105 to -135, 8+ of the last 10 at the exact line, matchup rank 20 or better preferred.
 * Jasen, Dec 21, 2026: floor raised from 7 to 8 of 10 (POTD legs at 7 of 10 went 1-5). Also covers POTD follow-ups and POTD swaps. +100 stays at 7. */
export const POTD_MIN_HITS10 = 8;

export function potd(cands, now, usedGames = new Set(), minLead = 20) {
  const ok = cands.filter((c) => c.kind === "player" && c.hrSid && leadOk(c, now, minLead) && !usedGames.has(c.gameId) && !gtdOver(c)
    && c.hrOdds <= -105 && c.hrOdds >= -135 && c.n10 === 10 && c.hits10 >= potdFloor(c)
    && !(fam(c.sport) === "basketball" && STAT_BAN_BASKETBALL.has(c.market)) && sweetSpot("potd", c));
  ok.sort((a, b) => b.hits10 - a.hits10 || (b.oppRank?.rank <= 20) - (a.oppRank?.rank <= 20) || (b.hits5 ?? 0) - (a.hits5 ?? 0) || (b.ev ?? -1) - (a.ev ?? -1));
  return ok[0] ?? null;
}

function combos(list, k, start = 0, acc = [], out = []) {
  if (acc.length === k) { out.push(acc.slice()); return out; }
  for (let i = start; i < list.length && out.length < 20000; i++) { acc.push(list[i]); combos(list, k, i + 1, acc, out); acc.pop(); }
  return out;
}
const price = (legs) => legs.reduce((a, c) => a * dec(c.hrOdds), 1);

/** Pick the best 2-, 3- or 4-leg mix inside a combined price window; legs from different games unless the slate has one game. */
function build(pool, sizes, lo, hi, oneGame, score) {
  for (const k of sizes) {
    let best = null;
    for (const legs of combos(pool.slice(0, 18), k)) {
      const games = new Set(legs.map((c) => c.gameId));
      if (!oneGame && games.size < legs.length) continue;
      if (new Set(legs.map((c) => c.player ?? c.team)).size < legs.length) continue;
      const d = price(legs);
      if (d < lo || d > hi) continue;
      const s = legs.reduce((a, c) => a + score(c), 0) / legs.length;
      if (!best || s > best.s) best = { legs, s, d };
    }
    if (best) return { legs: best.legs, odds: american(best.d), dec: best.d };
  }
  return null;
}

/** +100: 2-3 legs, any real Hard Rock line down to -500, 7+ of the last 10 at the exact line, combined +100 to +140. */
// Alt-line +100 (Jasen, Dec 28, voice): legs "from minus 225 to 500", 2 or 3 of them, and the ticket pays -110 "at
// minimum" with no top ("Plus 100 to whatever it is. It doesn't matter."). Used from Dec 29.
export const P100_ALT = { legLo: -500, legHi: -225, ticketMin: 1 + 100 / 110, ticketMax: Infinity };
const p100Leg = (c, alt) => c.hrOdds >= -500 && (!alt || c.hrOdds <= P100_ALT.legHi);
export function plus100(cands, now, usedGames = new Set(), minLead = 20, { alt = false } = {}) {
  const pool = cands.filter((c) => c.kind === "player" && c.hrSid && leadOk(c, now, minLead) && !usedGames.has(c.gameId) && !gtdOver(c)
    && p100Leg(c, alt) && c.n10 === 10 && c.hits10 >= 7 && sweetSpot("plus100", c))
    .sort((a, b) => b.hits10 - a.hits10 || b.hits5 - a.hits5 || (b.ev ?? -1) - (a.ev ?? -1));
  // One line per player: his best one.
  const seen = new Set();
  const uniq = pool.filter((c) => !seen.has(`${c.gameId}|${c.player}`) && seen.add(`${c.gameId}|${c.player}`));
  const oneGame = new Set(cands.map((c) => c.gameId)).size === 1;
  return build(uniq, [2, 3], alt ? P100_ALT.ticketMin : 2.0, alt ? P100_ALT.ticketMax : 2.4, oneGame, (c) => share(c.hits10, c.n10) + 0.5 * share(c.hits5, c.n5) + (c.ev ?? 0));
}

/**
 * MAINLINE PARLAY (Jasen, Dec 28, voice: "a parlay that plays off the lines. Not the alt lines." "Two is good. But it
 * can range anywhere from like minus 115 to minus 225"; "the play of the day would remain separate"): 2 legs from
 * Hard Rock's main lines only, each -115 to -225, from 2 different games, never the day's Play of the Day player.
 * Legs need the +100 floor (7+ of the last 10 at the exact line) and are ranked the POTD way: hit count, then an
 * easier matchup (rank 20 or better), then last 5, then price edge. The best leg goes first and the best leg from
 * another game joins it.
 */
export const MAINLINE_LO = -225, MAINLINE_HI = -115, MAINLINE_MIN_HITS10 = 7;
const mlRank = (a, b) => b.hits10 - a.hits10 || (b.oppRank?.rank <= 20) - (a.oppRank?.rank <= 20) || (b.hits5 ?? 0) - (a.hits5 ?? 0) || (b.ev ?? -1) - (a.ev ?? -1);
export function mainlineOk(c, now, minLead = 20) {
  return c.kind === "player" && c.hrSid && c.alt !== true && leadOk(c, now, minLead) && !gtdOver(c)
    && c.hrOdds <= MAINLINE_HI && c.hrOdds >= MAINLINE_LO && c.n10 === 10 && c.hits10 >= MAINLINE_MIN_HITS10 && sweetSpot("mainline", c);
}
export function mainline(cands, now, { usedGames = new Set(), avoid = [], minLead = 20 } = {}) {
  const skip = (c) => avoid.some((l) => l.player === c.player && l.gameId === c.gameId);
  const pool = cands.filter((c) => mainlineOk(c, now, minLead) && !usedGames.has(c.gameId) && !skip(c)).sort(mlRank);
  const first = pool[0];
  if (!first) return null;
  const second = pool.find((c) => c.gameId !== first.gameId && c.player !== first.player);
  if (!second) return null;
  const legs = [first, second];
  return { legs, odds: american(price(legs)), dec: price(legs) };
}

/**
 * A swap for a leg Hard Rock pulled with no line left (Jasen, Dec 21). Same rules as the original pick:
 * POTD: the best POTD from a game the other legs don't use. +100: the best +100 leg that keeps the ticket +100 to +140
 * with the legs that stay, from a game none of them uses. Null when nothing fits.
 */
export function replacementLeg(cat, cands, now, kept, pulled, { alt = false } = {}) {
  const usedGames = new Set(kept.map((l) => l.gameId));
  const notPulled = (c) => !(c.gameId === pulled.gameId && c.player === pulled.player);
  if (cat === "potd") return potd(cands.filter(notPulled), now, usedGames, 20);
  // Mainline swap: the best qualifying main-line leg from a game the kept leg doesn't use (same as +100's handling).
  if (cat === "mainline") return cands.filter((c) => notPulled(c) && mainlineOk(c, now, 20) && !usedGames.has(c.gameId) && !kept.some((l) => l.player === c.player)).sort(mlRank)[0] ?? null;
  if (cat !== "plus100") return null;
  const keptDec = kept.reduce((a, l) => a * dec(l.hrOdds), 1);
  const pool = cands.filter((c) => notPulled(c) && !gtdOver(c) && c.kind === "player" && c.hrSid && leadOk(c, now, 20) && !usedGames.has(c.gameId)
    && p100Leg(c, alt) && c.n10 === 10 && c.hits10 >= 7 && sweetSpot("plus100", c) && !kept.some((l) => l.player === c.player))
    .filter((c) => { const d = keptDec * dec(c.hrOdds); return alt ? d >= P100_ALT.ticketMin : d >= 2.0 && d <= 2.4; })
    .sort((a, b) => (share(b.hits10, b.n10) + 0.5 * share(b.hits5, b.n5) + (b.ev ?? 0)) - (share(a.hits10, a.n10) + 0.5 * share(a.hits5, a.n5) + (a.ev ?? 0)));
  return pool[0] ?? null;
}

const P250 = {
  nba: new Set(["POINTS", "ASSISTS", "THREE_POINTS_MADE", "POINTS_PLUS_ASSISTS_PLUS_REBOUNDS", "POINTS_PLUS_REBOUNDS", "POINTS_PLUS_ASSISTS", "ASSISTS_PLUS_REBOUNDS"]),
  wnba: new Set(["POINTS", "ASSISTS", "THREE_POINTS_MADE", "POINTS_PLUS_ASSISTS_PLUS_REBOUNDS", "POINTS_PLUS_REBOUNDS", "POINTS_PLUS_ASSISTS", "ASSISTS_PLUS_REBOUNDS"]),
  nhl: new Set(["SHOTS_ON_GOAL", "POINTS", "ASSISTS"]),
  nfl: new Set(["RUSHING_YARDS", "RECEIVING_YARDS", "RECEPTIONS", "PASSING_YARDS"]),
};

/** Why a line fails the +250 checks, or null when it passes. */
export function fails250(c) {
  if (c.kind !== "player" || !P250[c.sport]?.has(c.market)) return "market";
  if (c.hrOdds > -110 || c.hrOdds < -425) return "price";
  if (c.n10 !== 10 || c.n5 !== 5) return "history";
  if (c.seasonGames >= 10 && c.seasonHits / c.seasonGames < 0.7) return "season";
  const sogUnder = c.sport === "nhl" && c.market === "SHOTS_ON_GOAL" && c.side === "under";
  if (sogUnder) {
    if (c.line !== 3.5 || c.hits10 < 8 || c.hits5 < 4 || c.l10Avg == null || c.l10Avg > 2.5) return "sog under";
  } else {
    if (c.side !== "over") return "overs only";
    if (c.sport === "nhl" && c.market === "SHOTS_ON_GOAL" && c.line >= 1.5) return "NHL 2+ SOG";
    if (c.hits10 < 7 || c.hits5 < 4) return "hit rate";
    if (c.l10Avg == null || c.l10Avg < 1.5 * c.line) return "cushion";
    // No free NBA defense source answers from GitHub, so NBA legs skip this one check (the ticket says so).
    if (c.sport === "nba" && !c.oppRank) { /* skipped */ }
    else if (!c.oppRank || c.oppRank.rank > c.oppRank.of - 14) return "defense";
  }
  if (fam(c.sport) === "basketball") {
    const m = c.min5 ?? [];
    const floor = c.sport === "wnba" ? 26 : 28;
    if (m.length !== 5 || m.some((x) => x == null || x < 24) || m.reduce((a, b) => a + b, 0) / 5 < floor) return "minutes";
  }
  if (c.sport === "nhl" && (c.toi10 == null || c.toi10 < 17)) return "ice time";
  return null;
}

/** +250: 2-4 legs (2 first), each -110 to -425, combined +200 to +325, the highest over rung per player that passes every check. */
export function plus250(cands, now) {
  const pass = cands.filter((c) => c.hrSid && leadOk(c, now) && !fails250(c));
  const best = new Map();
  for (const c of pass) {
    const k = `${c.gameId}|${c.player}`;
    const cur = best.get(k);
    if (!cur || (c.side === "over" && c.line > cur.line)) best.set(k, c);
  }
  const pool = [...best.values()].sort((a, b) => (a.oppRank?.rank ?? 99) - (b.oppRank?.rank ?? 99) || b.hits10 - a.hits10 || b.hits5 - a.hits5);
  const oneGame = new Set(cands.map((c) => c.gameId)).size === 1;
  const t = build(pool, [2, 3, 4], 3.0, 4.25, oneGame, (c) => share(c.hits10, 10) + share(c.hits5, 5) + share(c.seasonHits, c.seasonGames) - (c.oppRank?.rank ?? 30) / 100);
  return { ticket: t, eligible: pool.length };
}
