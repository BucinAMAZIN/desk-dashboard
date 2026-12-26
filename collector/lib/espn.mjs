// ESPN's public scoreboard, box score, roster and game log feeds. Copied from Sharpside (lib/espn.mjs).
import { ESPN, SPORTS, canon, parseSummary, nameKey, shortKey, teamFit, num } from "./shared.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(url) {
  for (let i = 0; ; i++) {
    try {
      const res = await fetch(url, { headers: { "user-agent": "parlaybot-collector" } });
      if (res.ok) return await res.json();
      if (i >= 2 || (res.status < 500 && res.status !== 429)) throw new Error(`ESPN ${res.status} ${url}`);
    } catch (e) {
      if (i >= 2) throw e;
    }
    await sleep(1000 * (i + 1));
  }
}

/** Games on an Eastern calendar date: [{ id, start, away, home, state, awayId, homeId }]. */
export async function scoreboard(sport, date) {
  const extra = SPORTS[sport]?.board ?? "";
  const json = await get(`https://site.api.espn.com/apis/site/v2/sports/${ESPN[sport]}/scoreboard?dates=${date.replace(/-/g, "")}${extra}`);
  return (json.events ?? []).map((ev) => {
    const comp = ev.competitions?.[0] ?? {};
    const c = (side) => (comp.competitors ?? []).find((x) => x.homeAway === side) ?? {};
    const t = (side) => { const x = c(side).team ?? {}; return { abbr: canon(x.abbreviation, sport), displayName: x.displayName, location: x.location, name: x.name, shortDisplayName: x.shortDisplayName }; };
    return { id: String(ev.id), start: ev.date, state: ev.status?.type?.state ?? "", away: canon(c("away").team?.abbreviation, sport), home: canon(c("home").team?.abbreviation, sport), awayId: c("away").team?.id, homeId: c("home").team?.id, awayTeam: t("away"), homeTeam: t("home") };
  });
}

/** Raw stat names of one athlete's game log, for checking a sport's key names. */
export async function gameLogNames(sport, id) {
  const json = await get(`https://site.web.api.espn.com/apis/common/v3/sports/${ESPN[sport]}/athletes/${id}/gamelog`);
  return (json.names ?? []).map(String);
}

export async function summary(sport, id) {
  return parseSummary(await get(`https://site.api.espn.com/apis/site/v2/sports/${ESPN[sport]}/summary?event=${id}`), sport);
}

/**
 * The ESPN game a pick belongs to, and which ESPN side each Linemate team is.
 * NBA, NHL and NFL codes line up after canon(); college and soccer codes don't, so names decide there.
 * Returns { game, sides: { [linemateCode]: "home" | "away" } } or null when nothing fits for sure.
 */
export function matchGame(games, pick) {
  const codes = [pick.away, pick.homeTeam].filter(Boolean);
  const byCode = games.find((g) => g.away === pick.away && g.home === pick.homeTeam) ?? games.find((g) => g.home === pick.away && g.away === pick.homeTeam);
  if (byCode) return { game: byCode, sides: { [byCode.away]: "away", [byCode.home]: "home" } };
  const names = pick.names ?? {};
  if (codes.length === 2 && names[codes[0]] && names[codes[1]]) {
    let best = null;
    for (const g of games) {
      const straight = Math.min(teamFit(names[codes[0]], g.awayTeam), teamFit(names[codes[1]], g.homeTeam));
      const flipped = Math.min(teamFit(names[codes[0]], g.homeTeam), teamFit(names[codes[1]], g.awayTeam));
      const fit = Math.max(straight, flipped);
      if (fit >= 0.98 && (!best || fit > best.fit)) best = { fit, game: g, sides: straight >= flipped ? { [codes[0]]: "away", [codes[1]]: "home" } : { [codes[0]]: "home", [codes[1]]: "away" } };
    }
    if (best) return { game: best.game, sides: best.sides };
  }
  // Last resort for the pro leagues: one team code matches (doubleheaders and odd codes aside).
  if (["nba", "nhl", "nfl", "wnba", "mlb"].includes(pick.sport)) {
    const g = games.find((x) => codes.includes(x.away) || codes.includes(x.home));
    if (g) return { game: g, sides: { [g.away]: "away", [g.home]: "home" } };
  }
  return null;
}

const rosterCache = new Map();
/** ESPN athlete id for a player, from his team's roster. */
export async function athleteId(sport, teamId, name) {
  if (!teamId) return null;
  const key = `${sport}|${teamId}`;
  if (!rosterCache.has(key)) {
    const json = await get(`https://site.api.espn.com/apis/site/v2/sports/${ESPN[sport]}/teams/${teamId}/roster`);
    const list = [];
    for (const a of json.athletes ?? []) {
      if (Array.isArray(a.items)) list.push(...a.items);
      else list.push(a);
    }
    rosterCache.set(key, list.map((a) => ({ id: String(a.id), name: a.displayName ?? a.fullName ?? "" })));
  }
  const list = rosterCache.get(key);
  return (list.find((a) => nameKey(a.name) === nameKey(name)) ?? list.find((a) => shortKey(a.name) === shortKey(name)))?.id ?? null;
}

/** This season's games for one athlete, newest first: [{ date, opp, home, raw: {statName: value} }]. */
export async function gameLog(sport, id) {
  const json = await get(`https://site.web.api.espn.com/apis/common/v3/sports/${ESPN[sport]}/athletes/${id}/gamelog`);
  const names = (json.names ?? []).map(String);
  const events = json.events ?? {};
  const rows = [];
  for (const st of json.seasonTypes ?? []) {
    // Regular season and postseason only, never preseason.
    if (/pre/i.test(st.displayName ?? "")) continue;
    for (const cat of st.categories ?? []) {
      for (const ev of cat.events ?? []) {
        const meta = events[ev.eventId] ?? {};
        const raw = {};
        (ev.stats ?? []).forEach((v, i) => {
          const n = num(String(v));
          if (n != null) raw[names[i]] = n;
          // "made-attempted" pairs keep their attempts too (the made count stays under the pair's own name).
          const pair = /^(\d+)-(\d+)$/.exec(String(v));
          if (pair && /-/.test(names[i] ?? "")) raw[`${names[i].split("-")[1]}`] = Number(pair[2]);
        });
        const home = meta.atVs === "vs";
        const hs = num(String(meta.homeTeamScore ?? "")), as = num(String(meta.awayTeamScore ?? ""));
        rows.push({ date: etDay(meta.gameDate), at: meta.gameDate ?? null, opp: canon(meta.opponent?.abbreviation, sport), team: meta.team?.abbreviation ? canon(meta.team.abbreviation, sport) : null, home, raw, id: String(ev.eventId),
          meta: { homeScore: hs, awayScore: as, score: meta.score ?? null, result: meta.gameResult ?? null, keys: Object.keys(meta) } });
      }
    }
  }
  const seen = new Set();
  return rows.filter((r) => !seen.has(r.id) && seen.add(r.id)).sort((a, b) => b.date.localeCompare(a.date));
}

// ESPN gives game times in UTC (a 7 PM ET tip is listed as the next day), so dates are read in Eastern time.
function etDay(v) {
  const s = String(v ?? "");
  const t = s.length > 10 ? Date.parse(s) : NaN;
  return Number.isNaN(t) ? s.slice(0, 10) : new Date(t).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
}
