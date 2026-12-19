// Copied from Sharpside (site/shared.js) for the ParlayBOT collector, with more markets and minutes/TOI. No imports, no side effects.

export const VERSION = "1.1.3";
export const RULE = "v2";

/** American odds to decimal odds. */
export function dec(american) {
  const a = Number(american);
  if (!Number.isFinite(a) || a === 0) return null;
  return a > 0 ? 1 + a / 100 : 1 + 100 / -a;
}

/** Decimal odds to American odds, rounded. */
export function american(decimal) {
  if (!(decimal > 1)) return null;
  return decimal >= 2 ? Math.round((decimal - 1) * 100) : Math.round(-100 / (decimal - 1));
}

export function fmtOdds(a) {
  return a == null ? "—" : a > 0 ? `+${a}` : String(a);
}

/** Win probability needed to break even at these American odds. */
export function breakEven(a) {
  const d = dec(a);
  return d ? 1 / d : null;
}

/** Team codes differ between Linemate and ESPN. Everything is compared through this one map. */
const CANON = {
  GS: "GSW", NY: "NYK", SA: "SAS", NO: "NOP", UTAH: "UTA", UTH: "UTA", WSH: "WAS", BRO: "BKN", BK: "BKN", OKL: "OKC", PHO: "PHX",
  WPJ: "WPG", FLO: "FLA", NJ: "NJD", SJ: "SJS", TB: "TBL", LA: "LAK", LV: "VGK", MON: "MTL", CLB: "CBJ", CAL: "CGY", NAS: "NSH",
  JAC: "JAX", LVR: "LV", KAN: "KC", GNB: "GB", NWE: "NE", NOR: "NO", SFO: "SF", TAM: "TB",
};
export function canon(code, sport) {
  const c = String(code || "").toUpperCase();
  if (!["nba", "nhl", "nfl", "wnba"].includes(sport)) return c;
  if (sport === "nfl") {
    // In the NFL, NO, TB, LV and the like are the real codes, so only fix the few that differ.
    const nfl = { WAS: "WSH", JAC: "JAX", LVR: "LV", KAN: "KC", GNB: "GB", NWE: "NE", NOR: "NO", SFO: "SF", TAM: "TB", LA: "LAR" };
    return nfl[c] ?? c;
  }
  return CANON[c] ?? c;
}

export function nameKey(name) {
  return String(name || "")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase().replace(/[.'’]/g, "").replace(/-/g, " ")
    .replace(/\b(jr|sr|ii|iii|iv|v)\b/g, "").replace(/\s+/g, " ").trim();
}

/** "c mcdavid": first initial plus last name, for a second try when full names differ. */
export function shortKey(name) {
  const p = nameKey(name).split(" ").filter(Boolean);
  return p.length < 2 ? p.join("") : `${p[0][0]} ${p.slice(1).join("")}`;
}

/** Markets the app prices, with how to read the stat from a box score line (a map of stat name to number). */
export const MARKETS = {
  nba: {
    POINTS: { label: "Points", unit: "pts", stat: (s) => s.points },
    REBOUNDS: { label: "Rebounds", unit: "reb", stat: (s) => s.rebounds },
    ASSISTS: { label: "Assists", unit: "ast", stat: (s) => s.assists },
    THREE_POINTS_MADE: { label: "Threes", unit: "3PM", stat: (s) => s.threes },
    POINTS_PLUS_REBOUNDS_PLUS_ASSISTS: { label: "Pts+Reb+Ast", unit: "PRA", stat: (s) => sum(s.points, s.rebounds, s.assists) },
    POINTS_PLUS_ASSISTS_PLUS_REBOUNDS: { label: "Pts+Reb+Ast", unit: "PRA", stat: (s) => sum(s.points, s.rebounds, s.assists) },
    POINTS_PLUS_REBOUNDS: { label: "Pts+Reb", unit: "PR", stat: (s) => sum(s.points, s.rebounds) },
    POINTS_PLUS_ASSISTS: { label: "Pts+Ast", unit: "PA", stat: (s) => sum(s.points, s.assists) },
    ASSISTS_PLUS_REBOUNDS: { label: "Reb+Ast", unit: "RA", stat: (s) => sum(s.rebounds, s.assists) },
    STEALS: { label: "Steals", unit: "stl", stat: (s) => s.steals },
    BLOCKS: { label: "Blocks", unit: "blk", stat: (s) => s.blocks },
    STEALS_PLUS_BLOCKS: { label: "Steals + Blocks", unit: "STL+BLK", stat: (s) => sum(s.steals, s.blocks) },
    TURNOVERS: { label: "Turnovers", unit: "TO", stat: (s) => s.turnovers },
  },
  nhl: {
    SHOTS_ON_GOAL: { label: "Shots on goal", unit: "SOG", stat: (s) => s.sog },
    POINTS: { label: "Points", unit: "pts", stat: (s) => sum(s.goals, s.assists) },
    ASSISTS: { label: "Assists", unit: "ast", stat: (s) => s.assists },
    ANYTIME_GOAL_SCORER: { label: "Goals", unit: "G", stat: (s) => s.goals },
  },
  nfl: {
    PASSING_YARDS: { label: "Passing yards", unit: "yds", stat: (s) => s.passYds },
    RUSHING_YARDS: { label: "Rushing yards", unit: "yds", stat: (s) => s.rushYds },
    RECEIVING_YARDS: { label: "Receiving yards", unit: "yds", stat: (s) => s.recYds },
    RECEPTIONS: { label: "Receptions", unit: "rec", stat: (s) => s.receptions },
    RUSHING_PLUS_RECEIVING_YARDS: { label: "Rush+Rec yards", unit: "yds", stat: (s) => sum(s.rushYds, s.recYds) },
    RUSHING_ATTEMPTS: { label: "Rushing Attempts", unit: "att", stat: (s) => s.rushAtt },
    PASSING_TOUCHDOWNS: { label: "Passing TDs", unit: "TD", stat: (s) => s.passTd },
    INTERCEPTIONS: { label: "Interceptions", unit: "INT", stat: (s) => s.ints },
    ANYTIME_TOUCHDOWN: { label: "Anytime TD", unit: "TD", stat: (s) => sum(s.rushTd, s.recTd) },
  },
};
const SOCCER = {
  SHOTS: { label: "Shots", unit: "shots", stat: (s) => s.shots },
  SHOTS_ON_TARGET: { label: "Shots on target", unit: "SOT", stat: (s) => s.sot },
  GOALS: { label: "Goals", unit: "goals", stat: (s) => s.goals },
  ASSISTS: { label: "Assists", unit: "ast", stat: (s) => s.assists },
};
MARKETS.wnba = MARKETS.nba;
MARKETS.ncaab = MARKETS.nba;
MARKETS.ncaaf = MARKETS.nfl;
// Baseball props, read from an ESPN game log line (mlbLine below). A pitcher's line has innings, a batter's does not,
// so a shared name like STRIKEOUTS means strikeouts thrown for a pitcher and strikeouts taken for a batter.
// Linemate's exact baseball market names are confirmed when the first lines post; names it uses that aren't here are listed by the ledger.
const P = (f) => (s) => (s.pitcher ? f(s) : null);
const B = (f) => (s) => (s.pitcher ? null : f(s));
MARKETS.mlb = {};
for (const [names, label, unit, stat] of [
  [["HITS", "BATTER_HITS"], "Hits", "H", B((s) => s.hits)],
  [["TOTAL_BASES", "BATTER_TOTAL_BASES"], "Total bases", "TB", B((s) => s.tb)],
  [["HOME_RUNS", "BATTER_HOME_RUNS", "ANYTIME_HOME_RUN"], "Home runs", "HR", B((s) => s.hr)],
  [["RBIS", "RBI", "RUNS_BATTED_IN", "BATTER_RBIS"], "RBIs", "RBI", B((s) => s.rbi)],
  [["RUNS", "RUNS_SCORED", "BATTER_RUNS"], "Runs", "R", B((s) => s.runs)],
  [["HITS_PLUS_RUNS_PLUS_RBIS", "HITS_RUNS_RBIS", "HITS_PLUS_RUNS_PLUS_RBI"], "Hits+Runs+RBIs", "H+R+RBI", B((s) => sum(s.hits, s.runs, s.rbi))],
  [["SINGLES", "BATTER_SINGLES"], "Singles", "1B", B((s) => s.singles)],
  [["DOUBLES", "BATTER_DOUBLES"], "Doubles", "2B", B((s) => s.doubles)],
  [["STOLEN_BASES", "BATTER_STOLEN_BASES"], "Stolen bases", "SB", B((s) => s.sb)],
  [["BATTER_WALKS"], "Walks", "BB", B((s) => s.walks)],
  [["BATTER_STRIKEOUTS"], "Strikeouts", "K", B((s) => s.k)],
  [["PITCHER_STRIKEOUTS", "STRIKEOUTS_THROWN"], "Strikeouts", "K", P((s) => s.k)],
  [["STRIKEOUTS"], "Strikeouts", "K", (s) => s.k],
  [["WALKS"], "Walks", "BB", (s) => s.walks],
  [["HITS_ALLOWED", "PITCHER_HITS_ALLOWED"], "Hits allowed", "H", P((s) => s.hits)],
  [["EARNED_RUNS", "EARNED_RUNS_ALLOWED", "PITCHER_EARNED_RUNS"], "Earned runs", "ER", P((s) => s.er)],
  [["WALKS_ALLOWED", "PITCHER_WALKS", "PITCHER_WALKS_ALLOWED"], "Walks allowed", "BB", P((s) => s.walks)],
  [["OUTS", "OUTS_RECORDED", "PITCHING_OUTS", "PITCHER_OUTS"], "Outs recorded", "outs", P((s) => s.outs)],
]) for (const n of names) MARKETS.mlb[n] = { label, unit, stat };

/** One ESPN baseball game log line as the stats the markets read. Innings like 6.1 mean 6 and one third. */
export function mlbLine(raw) {
  const n = (k) => (typeof raw[k] === "number" ? raw[k] : null);
  if (n("innings") != null) {
    const ip = n("innings");
    const outs = Math.floor(ip) * 3 + Math.round((ip - Math.floor(ip)) * 10);
    return { pitcher: true, outs, hits: n("hits"), er: n("earnedRuns"), walks: n("walks"), k: n("strikeouts"), hr: n("homeRuns"), pitches: n("pitches") };
  }
  if (n("atBats") == null) return null;
  const hits = n("hits") ?? 0, d = n("doubles") ?? 0, t = n("triples") ?? 0, hr = n("homeRuns") ?? 0;
  return {
    pitcher: false, ab: n("atBats"), hits, doubles: d, triples: t, hr, singles: hits - d - t - hr, tb: hits + d + 2 * t + 3 * hr,
    runs: n("runs"), rbi: n("RBIs"), walks: n("walks"), k: n("strikeouts"), sb: n("stolenBases"),
  };
}
for (const k of ["epl", "laliga", "seriea", "bundesliga", "ligue1", "mls", "ucl"]) MARKETS[k] = SOCCER;

export const TEAM_MARKETS = { GAME_TOTAL: "Game total", SPREAD: "Spread", MONEY_LINE: "Moneyline" };

/**
 * Every sport the app scans. key = Linemate's name for it. family decides how box scores are read.
 * periods and minutes drive the live pace bar; board is extra ESPN scoreboard settings so every game is listed.
 */
export const SPORTS = {
  nfl: { label: "NFL", espn: "football/nfl", family: "football", periods: 4, minutes: 15 },
  nba: { label: "NBA", espn: "basketball/nba", family: "basketball", periods: 4, minutes: 12, board: "&limit=200" },
  nhl: { label: "NHL", espn: "hockey/nhl", family: "hockey", periods: 3, minutes: 20, board: "&limit=200" },
  ncaaf: { label: "College football", short: "NCAAF", espn: "football/college-football", family: "football", periods: 4, minutes: 15, board: "&groups=80&limit=500" },
  ncaab: { label: "College basketball", short: "NCAAB", espn: "basketball/mens-college-basketball", family: "basketball", periods: 2, minutes: 20, board: "&groups=50&limit=500" },
  mlb: { label: "MLB", espn: "baseball/mlb", family: "baseball", periods: 9, minutes: 0, board: "&limit=200" },
  wnba: { label: "WNBA", espn: "basketball/wnba", family: "basketball", periods: 4, minutes: 10, board: "&limit=200" },
  epl: { label: "Premier League", short: "EPL", espn: "soccer/eng.1", family: "soccer", periods: 2, minutes: 45 },
  laliga: { label: "La Liga", short: "LALIGA", espn: "soccer/esp.1", family: "soccer", periods: 2, minutes: 45 },
  seriea: { label: "Serie A", short: "SERIE A", espn: "soccer/ita.1", family: "soccer", periods: 2, minutes: 45 },
  bundesliga: { label: "Bundesliga", short: "BUNDES", espn: "soccer/ger.1", family: "soccer", periods: 2, minutes: 45 },
  ligue1: { label: "Ligue 1", short: "LIGUE 1", espn: "soccer/fra.1", family: "soccer", periods: 2, minutes: 45 },
  ucl: { label: "Champions League", short: "UCL", espn: "soccer/uefa.champions", family: "soccer", periods: 2, minutes: 45 },
  mls: { label: "MLS", espn: "soccer/usa.1", family: "soccer", periods: 2, minutes: 45 },
};
export const sportShort = (k) => SPORTS[k]?.short ?? SPORTS[k]?.label ?? String(k).toUpperCase();
export const familyOf = (k) => SPORTS[k]?.family ?? k;

/** Team names, simplified so Linemate's and ESPN's spellings line up ("SV Werder Bremen" and "Werder Bremen"). */
const NAME_DROP = new Set(["fc", "cf", "sc", "sv", "afc", "ac", "as", "ssc", "vfb", "vfl", "tsg", "fsv", "rc", "rcd", "ca", "cd", "ud", "sd", "club", "de", "the", "and", "1899", "1846", "1904", "1909", "1910", "1913", "04", "05", "07", "1", "calcio", "hotspur", "albion"]);
export function teamTokens(...names) {
  const out = new Set();
  for (const n of names) {
    for (const t of nameKey(n).replace(/&/g, " ").replace(/[^a-z0-9 ]/g, " ").split(" ")) if (t && !NAME_DROP.has(t)) out.add(t);
  }
  return out;
}
/** How well a Linemate team ({ code, name, city }) fits an ESPN team: 1 is a sure match. */
export function teamFit(lm, espn) {
  if (!lm || !espn) return 0;
  if (lm.code && espn.abbr && lm.code === espn.abbr && !lm.name) return 1;
  const a = teamTokens(lm.city ? `${lm.city} ${lm.name}` : lm.name);
  const pools = [teamTokens(espn.displayName), teamTokens(espn.location, espn.name), teamTokens(espn.shortDisplayName)];
  const cityOnly = lm.city ? teamTokens(lm.city) : null;
  let best = 0;
  for (const b of pools) {
    if (!a.size || !b.size) continue;
    const both = [...a].filter((t) => b.has(t)).length;
    best = Math.max(best, both / Math.min(a.size, b.size) - (a.size === b.size ? 0 : 0.01));
  }
  // College: "Sam Houston" against ESPN's location "Sam Houston".
  if (cityOnly?.size && espn.location && [...cityOnly].join(" ") === [...teamTokens(espn.location)].join(" ")) best = Math.max(best, 0.995);
  if (lm.code && espn.abbr && lm.code === espn.abbr) best = Math.max(best, 0.98);
  return best;
}

function sum(...v) {
  return v.some((x) => x == null) ? null : v.reduce((a, b) => a + b, 0);
}

export const num = (v) => {
  // Minutes and time on ice come as "mm:ss".
  if (typeof v === "string" && /^\d+:\d\d$/.test(v)) { const [m, sec] = v.split(":").map(Number); return m + sec / 60; }
  const n = Number(typeof v === "string" ? v.split("-")[0] : v);
  return Number.isFinite(n) ? n : null;
};

/**
 * Read every player's stats out of an ESPN summary response. Works for NBA, NHL and NFL.
 * Returns { final, state, clock, period, away, home, awayScore, homeScore, players: [{ name, team, stats }] }.
 */
export function parseSummary(json, sport) {
  if (!json || typeof json !== "object") return null;
  const comp = json.header?.competitions?.[0];
  const st = comp?.status?.type ?? {};
  const teams = (comp?.competitors ?? []).map((c) => ({ side: c.homeAway, code: canon(c.team?.abbreviation, sport), score: num(c.score), id: String(c.team?.id ?? "") }));
  const home = teams.find((t) => t.side === "home");
  const away = teams.find((t) => t.side === "away");
  const players = new Map();
  for (const r of json.rosters ?? []) {
    // Soccer lists players with named stats under rosters, not boxscore.
    const team = canon(r.team?.abbreviation, sport);
    for (const a of r.roster ?? []) {
      if (!a?.athlete) continue;
      const raw = {};
      for (const st of a.stats ?? []) if (typeof st?.value === "number") raw[st.name] = st.value;
      players.set(`${team}|${a.athlete.id}`, { name: a.athlete.displayName ?? "", id: String(a.athlete.id ?? ""), team, raw, didNotPlay: !a.starter && !a.subbedIn });
    }
  }
  for (const block of json.boxscore?.players ?? []) {
    const team = canon(block.team?.abbreviation, sport);
    for (const group of block.statistics ?? []) {
      const keys = (group.keys ?? group.names ?? []).map(String);
      const labels = (group.labels ?? []).map(String);
      for (const a of group.athletes ?? []) {
        if (!a?.athlete) continue;
        const name = a.athlete.displayName ?? "";
        const id = `${team}|${a.athlete.id ?? name}`;
        const p = players.get(id) ?? { name, id: String(a.athlete.id ?? ""), team, raw: {}, didNotPlay: a.didNotPlay === true };
        (a.stats ?? []).forEach((v, i) => {
          const n = num(v);
          if (n == null) return;
          const k = keys[i] || labels[i];
          // NFL lists yards under passing, rushing and receiving: keep the group name so they stay apart.
          p.raw[`${group.name ?? ""}.${k}`] = n;
          if (labels[i]) p.raw[`${group.name ?? ""}.#${labels[i]}`] = n;
          if (p.raw[k] == null) p.raw[k] = n;
        });
        players.set(id, p);
      }
    }
  }
  return {
    final: st.completed === true,
    state: st.state ?? "",
    detail: st.shortDetail ?? st.detail ?? "",
    period: comp?.status?.period ?? 0,
    clock: comp?.status?.displayClock ?? "",
    away: away?.code ?? "", home: home?.code ?? "", awayId: away?.id ?? "", homeId: home?.id ?? "", awayScore: away?.score ?? null, homeScore: home?.score ?? null,
    players: [...players.values()].map((p) => ({ ...p, stats: statLine(p.raw, sport) })),
  };
}

const pick1 = (raw, ...keys) => {
  for (const k of keys) if (raw[k] != null) return raw[k];
  return null;
};

/** Turn ESPN's raw stat keys into the few stats the markets use. */
export function statLine(raw, sport) {
  const fam = familyOf(sport);
  if (fam === "soccer") {
    return { shots: pick1(raw, "totalShots"), sot: pick1(raw, "shotsOnTarget"), goals: pick1(raw, "totalGoals"), assists: pick1(raw, "goalAssists") };
  }
  if (fam === "baseball") return {};
  if (fam === "basketball") {
    return {
      minutes: pick1(raw, "minutes", ".minutes"),
      points: pick1(raw, "points"),
      rebounds: pick1(raw, "rebounds", "totalRebounds"),
      assists: pick1(raw, "assists"),
      threes: pick1(raw, "threePointFieldGoalsMade-threePointFieldGoalsAttempted", "threePointFieldGoalsMade"),
      steals: pick1(raw, "steals"),
      blocks: pick1(raw, "blocks", "blockedShots"),
      turnovers: pick1(raw, "turnovers"),
    };
  }
  if (fam === "hockey") {
    return {
      goals: pick1(raw, "goals", "forwards.goals", "defenses.goals"),
      assists: pick1(raw, "assists", "forwards.assists", "defenses.assists"),
      sog: pick1(raw, "shotsTotal", "shots", "shotsOnGoal", "forwards.#S", "defenses.#S", "forwards.#SOG", "defenses.#SOG"),
      toi: pick1(raw, "timeOnIce", "timeOnIcePerGame", "forwards.timeOnIce", "defenses.timeOnIce", "forwards.#TOI", "defenses.#TOI"),
    };
  }
  return {
    passYds: pick1(raw, "passing.passingYards"),
    rushYds: raw["rushing.rushingYards"] ?? (hasGroup(raw, "passing.", "receiving.") ? 0 : null),
    recYds: raw["receiving.receivingYards"] ?? (hasGroup(raw, "rushing.") ? 0 : null),
    receptions: raw["receiving.receptions"] ?? (hasGroup(raw, "rushing.") ? 0 : null),
    rushAtt: raw["rushing.rushingAttempts"] ?? (hasGroup(raw, "passing.", "receiving.") ? 0 : null),
    passTd: pick1(raw, "passing.passingTouchdowns"),
    ints: pick1(raw, "passing.interceptions"),
    rushTd: raw["rushing.rushingTouchdowns"] ?? (hasGroup(raw, "passing.", "receiving.") ? 0 : null),
    recTd: raw["receiving.receivingTouchdowns"] ?? (hasGroup(raw, "rushing.", "passing.") ? 0 : null),
  };
}

function hasGroup(raw, ...prefixes) {
  return Object.keys(raw).some((k) => prefixes.some((p) => k.startsWith(p)));
}

export function findPlayer(players, name, team) {
  const full = nameKey(name), short = shortKey(name);
  const same = players.filter((p) => !team || p.team === team);
  return same.find((p) => nameKey(p.name) === full) ?? same.find((p) => shortKey(p.name) === short) ?? null;
}

/** W, L or P for a finished pick. */
export function settle(side, line, actual) {
  if (actual == null) return null;
  if (actual === line) return "P";
  const over = actual > line;
  return (side === "over" ? over : !over) ? "W" : "L";
}

/** Grade a team market from the final score. side is "over"/"under" for totals, or the team code for spread/moneyline. */
export function settleTeam(pick, box) {
  if (box.awayScore == null || box.homeScore == null) return null;
  if (pick.market === "GAME_TOTAL") return { res: settle(pick.side, pick.line, box.awayScore + box.homeScore), actual: box.awayScore + box.homeScore };
  if (pick.market === "TEAM_TOTAL") {
    const score = pick.homeAway === "home" ? box.homeScore : pick.homeAway === "away" ? box.awayScore : pick.team === box.home ? box.homeScore : pick.team === box.away ? box.awayScore : null;
    return score == null ? null : { res: settle(pick.side, pick.line, score), actual: score };
  }
  const isHome = pick.homeAway ? pick.homeAway === "home" : pick.side === box.home ? true : pick.side === box.away ? false : null;
  const mine = isHome == null ? null : isHome ? box.homeScore : box.awayScore;
  const theirs = isHome ? box.awayScore : box.homeScore;
  if (mine == null) return null;
  const margin = mine - theirs;
  if (pick.market === "MONEY_LINE") return { res: margin > 0 ? "W" : margin < 0 ? "L" : "P", actual: margin };
  const m = margin + pick.line;
  return { res: m > 0 ? "W" : m < 0 ? "L" : "P", actual: margin };
}

/** ParlayBOT-style pace for the live prop bar: pre, on, behind, cold, hit, dead. */
export function pace(current, line, side, state, elapsed) {
  if (state === "pre") return "pre";
  const done = state === "post";
  if (side === "under") {
    if (current > line) return "dead";
    if (done) return current < line ? "hit" : "on";
    return elapsed > 0.08 && current / elapsed > line * 1.15 ? "behind" : "on";
  }
  if (current > line) return "hit";
  if (done) return "dead";
  if (elapsed < 0.08) return "on";
  const projected = current / elapsed;
  if (projected >= line) return "on";
  if (projected >= line * 0.7) return "behind";
  return "cold";
}

/** Share of the game played, from ESPN's period and clock. */
export function elapsedShare(sport, period, clock, state) {
  if (state === "post") return 1;
  if (state === "pre" || !period) return 0;
  const cfg = SPORTS[sport] ?? { periods: 4, minutes: 12, family: "" };
  if (cfg.family === "soccer") {
    // ESPN shows the match minute, like "67'" or "45'+2'".
    const m = parseInt(String(clock || "0"), 10) || (period - 1) * 45;
    return Math.max(0, Math.min(1, m / 90));
  }
  if (cfg.family === "baseball") return Math.max(0, Math.min(1, (period - 0.5) / 9));
  const parts = String(clock || "0:00").split(":").map(Number);
  const left = parts.length === 2 ? parts[0] * 60 + parts[1] : Number(parts[0]) || 0;
  const per = cfg.minutes * 60;
  const done = Math.min(cfg.periods, period - 1) * per + (period <= cfg.periods ? per - left : 0);
  return Math.max(0, Math.min(1, done / (cfg.periods * per)));
}

export function hrLink(sid) {
  return sid ? `https://share.hardrock.bet/Pt0T/bet?deep_link_value=hardrock://betslip/${encodeURIComponent(sid)}` : null;
}

/** ESPN league paths. */
export const ESPN = Object.fromEntries(Object.entries(SPORTS).map(([k, v]) => [k, v.espn]));
