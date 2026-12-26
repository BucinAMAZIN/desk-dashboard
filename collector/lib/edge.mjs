// Hard Rock's price against the fair price that the rest of the market implies. Copied from Sharpside (lib/edge.mjs);
// Pinnacle is not in Linemate's feed, so exchanges and sharp books, weighted double, stand in for it.
import { dec, MARKETS, canon, familyOf } from "./shared.js";

/** Pick'em and fantasy apps post fixed prices that are not real two-way markets, so they never count toward the fair price. */
export const SKIP_BOOKS = new Set(["hardrock", "prizepicks", "underdog", "sleeper", "dabble", "betrpicks", "rebet", "parlayplay", "chalkboard"]);
/** Exchanges and low-margin books move first and price closest to the truth, so they count double. */
export const SHARP_BOOKS = new Set(["prophetx", "novig", "kalshi", "polymarket", "betfairexchange", "pinnacle", "circa", "bookmaker", "onyxodds"]);

export const RULES = {
  minEv: 0.03, // Hard Rock must pay at least 3% more than the fair price is worth
  maxEv: 0.15, // a gap this big is usually news Hard Rock already has (injury, lineup), so it is skipped
  minFair: 0.4, // no long shots: the fair chance must be 40% or better
  minOdds: -300,
  maxOdds: 200,
  minBooks: 4, // books quoting both sides of the exact same line
  minBooksNoSharp: 6, // with no exchange or sharp book among them, at least this many
  maxSpread: 0.05, // the books must roughly agree with each other
  maxPerGame: 3,
  maxPerSport: 4, // so one sport's slate can't fill the whole card
  maxPerDay: 12,
  minLeadMinutes: 20,
};

const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);
const NONE = { fair: null, n: 0, nSharp: 0, spread: null, books: [] };

/** { over: Map(line -> {odds, sid}), under: ..., cover: ... } for one book entry. */
export function ladder(entry) {
  const out = {};
  if (!isObj(entry)) return out;
  for (const side of ["over", "under", "cover"]) {
    const s = entry[side];
    if (!isObj(s)) continue;
    const m = new Map();
    if (isObj(s.current) && typeof s.current.value === "number") out[`${side}Main`] = s.current.value;
    for (const r of [s.current, ...(isObj(s.alternates) ? Object.values(s.alternates) : [])]) {
      if (!isObj(r) || typeof r.value !== "number") continue;
      const odds = isObj(r.odds) ? Number(r.odds.american) : NaN;
      if (!Number.isFinite(odds) || odds === 0) continue;
      const op = isObj(r.operatorData) ? r.operatorData : {};
      const sid = op.selectionId ?? op.outcomeId;
      m.set(r.value, { odds, sid: sid == null ? undefined : String(sid) });
    }
    out[side] = m;
  }
  return out;
}

/** Remove the margin from one book's two prices. Returns the fair chance of side A, or null for a junk market. */
export function devig(oddsA, oddsB) {
  const a = dec(oddsA), b = dec(oddsB);
  if (!a || !b) return null;
  const over = 1 / a + 1 / b;
  if (over < 0.98 || over > 1.15) return null;
  return 1 / a / over;
}

/**
 * Fair chance of side A at one line, from every book that quotes both sides.
 * pairs: [{ book, a, b }] with American odds.
 */
export function consensus(pairs) {
  let w = 0, sum = 0, n = 0, nSharp = 0;
  const probs = [];
  const books = [];
  for (const { book, a, b } of pairs) {
    if (SKIP_BOOKS.has(book)) continue;
    const p = devig(a, b);
    if (p == null) continue;
    const weight = SHARP_BOOKS.has(book) ? 2 : 1;
    w += weight; sum += weight * p; n++;
    if (weight > 1) nSharp++;
    probs.push([p, weight]);
    books.push(book);
  }
  if (!n) return null;
  const fair = sum / w;
  const spread = Math.sqrt(probs.reduce((acc, [p, wt]) => acc + wt * (p - fair) ** 2, 0) / w);
  return { fair, n, nSharp, spread, books };
}

function signals(row) {
  const out = {};
  for (const s of Array.isArray(row.signals) ? row.signals : []) {
    const h = isObj(s.hitRecord) ? s.hitRecord : null;
    if (!h) continue;
    const rec = { games: h.games, hits: h.hits, avg: h.average ?? null, line: row.line ?? null };
    if (s.type === "RECENT_FORM") out.recent = rec;
    else if (s.type === "HEAD_TO_HEAD") out.h2h = rec;
    else if (s.type === "HOME_SPLIT" || s.type === "AWAY_SPLIT") out.split = rec;
  }
  return out;
}

function gameTeams(gameId, sport) {
  const [, away, home] = String(gameId).split("-");
  return { away: canon(away, sport), home: canon(home, sport) };
}

/** Team names by code, from a row's team and opposing team, so the ESPN game can be found by name. */
function names(row, sport) {
  const out = {};
  for (const t of [row.team, row.opposingTeam]) if (isObj(t) && t.code) out[canon(t.code, sport)] = { code: canon(t.code, sport), name: t.name ?? "", city: t.city ?? "" };
  return out;
}

/** Soccer quarter lines (like -0.25 or 2.75) settle half won, half lost, which this app doesn't grade, so they're left out. */
const quarterLine = (sport, line) => familyOf(sport) === "soccer" && Math.abs((line * 4) % 2) === 1;

/** Every priced Hard Rock line in a set of Linemate player rows, with its fair price. */
export function playerCandidates(rows, sport) {
  const seen = new Set();
  const out = [];
  for (const row of rows) {
    if (!isObj(row) || row.type !== "player" || !isObj(row.market) || !isObj(row.player)) continue;
    const market = row.market.name;
    if (!MARKETS[sport]?.[market]) continue;
    const key = `${row.gameId}|${row.player.playerId ?? row.player.fullName}|${market}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const books = isObj(row.market.books) ? row.market.books : {};
    const hr = ladder(books.hardrock);
    if (!hr.over && !hr.under) continue;
    const per = Object.entries(books).map(([book, e]) => [book, ladder(e)]);
    const lines = new Set([...(hr.over?.keys() ?? []), ...(hr.under?.keys() ?? [])]);
    const team = canon(row.team?.code, sport);
    const { away, home } = gameTeams(row.gameId, sport);
    for (const line of lines) {
      const pairs = per
        .filter(([, l]) => l.over?.has(line) && l.under?.has(line))
        .map(([book, l]) => ({ book, a: l.over.get(line).odds, b: l.under.get(line).odds }));
      // Lines that no other book prices on both sides still count for the hit-rate tickets, just with no fair price.
      const c = consensus(pairs) ?? NONE;
      for (const side of ["over", "under"]) {
        const price = hr[side]?.get(line);
        if (!price) continue;
        const fair = c.fair == null ? null : side === "over" ? c.fair : 1 - c.fair;
        out.push({
          sport, kind: "player", gameId: row.gameId, start: row.timestamp, market, side, line,
          player: row.player.fullName, playerTeam: team, team, opp: canon(row.opposingTeam?.code, sport), home: team === home, away, homeTeam: home,
          hrOdds: price.odds, hrSid: price.sid, fair, ev: fair == null ? null : fair * dec(price.odds) - 1, books: c.n, sharp: c.nSharp, spread: c.spread, bookList: c.books,
          alt: hr[`${side}Main`] != null && hr[`${side}Main`] !== line, playerId: row.player.playerId ?? null, position: row.player.position ?? null,
          lm: signals(row), names: names(row, sport),
        });
      }
    }
  }
  return out;
}

/** Game totals, spreads and moneylines. Spread and moneyline rows come one per team and are paired here. */
export function teamCandidates(rows, sport) {
  const byGame = new Map();
  for (const row of rows) {
    if (!isObj(row) || row.type !== "team" || !isObj(row.market)) continue;
    const market = row.market.name;
    if (!["GAME_TOTAL", "SPREAD", "MONEY_LINE", "TEAM_TOTAL"].includes(market)) continue;
    // A soccer moneyline has three outcomes (the draw), so two prices can't be turned into a fair chance.
    if (market === "MONEY_LINE" && familyOf(sport) === "soccer") continue;
    const g = byGame.get(`${row.gameId}|${market}`) ?? { gameId: row.gameId, start: row.timestamp, market, teams: new Map() };
    // Linemate lists a market more than once when alternate rows come along; the first row carries every book's ladder.
    if (!g.teams.has(canon(row.team?.code, sport))) g.teams.set(canon(row.team?.code, sport), row);
    g.names = { ...(g.names ?? {}), ...names(row, sport) };
    byGame.set(`${row.gameId}|${market}`, g);
  }
  const out = [];
  for (const g of byGame.values()) {
    const { away, home } = gameTeams(g.gameId, sport);
    const base = { sport, kind: "team", gameId: g.gameId, start: g.start, market: g.market, away, homeTeam: home, names: g.names };
    if (g.market === "TEAM_TOTAL") {
      for (const [team, row] of g.teams) {
        const books = row.market.books ?? {};
        const hr = ladder(books.hardrock);
        const per = Object.entries(books).map(([book, e]) => [book, ladder(e)]);
        for (const line of new Set([...(hr.over?.keys() ?? []), ...(hr.under?.keys() ?? [])])) {
          const c = consensus(per.filter(([, l]) => l.over?.has(line) && l.under?.has(line)).map(([book, l]) => ({ book, a: l.over.get(line).odds, b: l.under.get(line).odds }))) ?? NONE;
          for (const side of ["over", "under"]) {
            const price = hr[side]?.get(line);
            if (!price) continue;
            const fair = c.fair == null ? null : side === "over" ? c.fair : 1 - c.fair;
            out.push({ ...base, side, line, team, opp: team === home ? away : home, hrOdds: price.odds, hrSid: price.sid, fair, ev: fair == null ? null : fair * dec(price.odds) - 1, books: c.n, sharp: c.nSharp, spread: c.spread, bookList: c.books, alt: hr[`${side}Main`] != null && hr[`${side}Main`] !== line });
          }
        }
      }
      continue;
    }
    if (g.market === "GAME_TOTAL") {
      const row = [...g.teams.values()][0];
      const books = row.market.books ?? {};
      const hr = ladder(books.hardrock);
      const per = Object.entries(books).map(([book, e]) => [book, ladder(e)]);
      for (const line of new Set([...(hr.over?.keys() ?? []), ...(hr.under?.keys() ?? [])])) {
        if (quarterLine(sport, line)) continue;
        const c = consensus(per.filter(([, l]) => l.over?.has(line) && l.under?.has(line)).map(([book, l]) => ({ book, a: l.over.get(line).odds, b: l.under.get(line).odds })));
        if (!c) continue;
        for (const side of ["over", "under"]) {
          const price = hr[side]?.get(line);
          if (!price) continue;
          const fair = side === "over" ? c.fair : 1 - c.fair;
          out.push({ ...base, side, line, team: home, opp: away, hrOdds: price.odds, hrSid: price.sid, fair, ev: fair * dec(price.odds) - 1, books: c.n, sharp: c.nSharp, spread: c.spread, bookList: c.books, alt: hr[`${side}Main`] != null && hr[`${side}Main`] !== line });
        }
      }
      continue;
    }
    const rA = g.teams.get(away), rB = g.teams.get(home);
    if (!rA || !rB) continue;
    const lA = Object.fromEntries(Object.entries(rA.market.books ?? {}).map(([b, e]) => [b, ladder(e).cover ?? new Map()]));
    const lB = Object.fromEntries(Object.entries(rB.market.books ?? {}).map(([b, e]) => [b, ladder(e).cover ?? new Map()]));
    const mainCover = { [away]: ladder(rA.market.books?.hardrock).coverMain, [home]: ladder(rB.market.books?.hardrock).coverMain };
    for (const [team, mine, theirs, opp] of [[away, lA, lB, home], [home, lB, lA, away]]) {
      for (const [line, price] of mine.hardrock ?? new Map()) {
        if (quarterLine(sport, line)) continue;
        const other = g.market === "MONEY_LINE" ? line : -line;
        const pairs = Object.keys(mine).filter((b) => mine[b].has(line) && theirs[b]?.has(other)).map((book) => ({ book, a: mine[book].get(line).odds, b: theirs[book].get(other).odds }));
        const c = consensus(pairs);
        if (!c) continue;
        out.push({ ...base, side: team, line: g.market === "MONEY_LINE" ? 0 : line, team, opp, hrOdds: price.odds, hrSid: price.sid, fair: c.fair, ev: c.fair * dec(price.odds) - 1, books: c.n, sharp: c.nSharp, spread: c.spread, bookList: c.books, alt: g.market === "SPREAD" && mainCover[team] != null && mainCover[team] !== line });
      }
    }
  }
  return out;
}

export function pickId(c) {
  return [c.gameId, c.kind === "player" ? c.player : c.market, c.market, c.side, c.line].join("|");
}

/** Which candidates pass every rule, best first. `posted` is today's picks already on the card. */
export function select(cands, posted = [], now = new Date(), rules = RULES) {
  const reasons = {};
  const why = (k) => (reasons[k] = (reasons[k] ?? 0) + 1);
  const ok = cands.filter((c) => {
    if (Date.parse(c.start) - now.getTime() < rules.minLeadMinutes * 60e3) return why("starting soon"), false;
    if (!c.hrSid) return why("no Hard Rock link"), false;
    if (c.books < rules.minBooks || (c.sharp < 1 && c.books < rules.minBooksNoSharp)) return why("too few books"), false;
    if (c.spread > rules.maxSpread) return why("books disagree"), false;
    if (c.hrOdds < rules.minOdds || c.hrOdds > rules.maxOdds) return why("price out of range"), false;
    if (c.fair < rules.minFair) return why("long shot"), false;
    if (c.ev > rules.maxEv) return why("gap too big to trust"), false;
    if (c.ev < rules.minEv) return why("no edge"), false;
    return true;
  }).sort((a, b) => b.ev - a.ev);
  const taken = new Set(posted.map((p) => p.id));
  const players = new Set(posted.filter((p) => p.kind === "player").map((p) => `${p.gameId}|${p.player}`));
  const teamMarkets = new Set(posted.filter((p) => p.kind === "team").map((p) => `${p.gameId}|${p.market}`));
  const perGame = new Map();
  const perSport = new Map();
  for (const p of posted) {
    perGame.set(p.gameId, (perGame.get(p.gameId) ?? 0) + 1);
    perSport.set(p.sport, (perSport.get(p.sport) ?? 0) + 1);
  }
  const out = [];
  for (const c of ok) {
    if (posted.length + out.length >= rules.maxPerDay) break;
    const id = pickId(c);
    if (taken.has(id)) continue;
    const who = c.kind === "player" ? `${c.gameId}|${c.player}` : `${c.gameId}|${c.market}`;
    if ((c.kind === "player" ? players : teamMarkets).has(who)) continue;
    if ((perGame.get(c.gameId) ?? 0) >= rules.maxPerGame) continue;
    if ((perSport.get(c.sport) ?? 0) >= (rules.maxPerSport ?? Infinity)) continue;
    perSport.set(c.sport, (perSport.get(c.sport) ?? 0) + 1);
    (c.kind === "player" ? players : teamMarkets).add(who);
    perGame.set(c.gameId, (perGame.get(c.gameId) ?? 0) + 1);
    out.push({ ...c, id });
  }
  return { picks: out, passed: ok.length, reasons };
}
