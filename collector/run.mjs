// ParlayBOT collector: one timed run that saves Linemate's whole board, builds the old categories,
// grades them from the NHL feed, nflverse open data and ESPN player game logs, and writes everything into parlay/data.json in the shapes the app already reads.
// Usage: node collector/run.mjs [--dry] [--no-picks]
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { MARKETS, SPORTS, dec, american, fmtOdds, hrLink, findPlayer, settle, settleTeam, canon, nameKey } from "./lib/shared.js";
import { playerCandidates, teamCandidates } from "./lib/edge.mjs";
import { loadSport } from "./lib/linemate.mjs";
import { matchGame } from "./lib/espn.mjs";
import { makeFeeds } from "./lib/feeds.mjs";
import { save as saveArchive, pack } from "./lib/archive.mjs";
import { buildTeams, TEAMS_V } from "./lib/teams.mjs";
import { loadAllowed, oppRank } from "./lib/enrich.mjs";
import { RULE_IDS, legDay, edgePicks, potd, plus100, mainline, plus250, fails250, replacementLeg } from "./lib/pickers.mjs";
import { BLOCKING, appLabel, injuryOf, loadInjuries } from "./lib/injuries.mjs";
import { gradeDay } from "./lib/ledger.mjs";
import { trendOf } from "./lib/trend.mjs";
import { keepFromAll, keeps } from "./lib/season.mjs";
import { seasonBackfill, thinForPages } from "./lib/seasonfiles.mjs";
import { dropOldCappers } from "./lib/drop-cappers.mjs";
import { dropNcaa } from "./lib/drop-ncaa.mjs";
import { fillRecentGames } from "./lib/histfill.mjs";
import { fillCardsFromLogs } from "./lib/cardfill.mjs";
import { fillSwapTrails } from "./lib/swaptrail.mjs";
import { streakFlags } from "./lib/streakflag.mjs";

const dry = process.argv.includes("--dry");
const noPicks = process.argv.includes("--no-picks") || process.env.COLLECTOR_NO_PICKS === "1";
const DATA = process.env.COLLECTOR_DATA ?? "parlay/data.json";
// Alt-line picks live in their own small file. The app lays it over data.json when the Alt tab is on, so each set keeps its own record.
const DATA_ALT = process.env.COLLECTOR_DATA_ALT ?? DATA.replace(/\.json$/, "-alt.json");
// Main and Alt records count from this day (Jasen's choice, Dec 15). Everything graded before it lives in data-before.json, its own record.
const FRESH_FROM = "2026-12-15";
// Jasen, Dec 20, 2026: keep POTD and +100; +250 tickets stop (set true to bring them back). Edge picks are still made
// and graded for data, and the app leaves Edge and +250 out of My Record and the profit totals.
const PLUS250_ON = false;
// Jasen, Dec 20, 2026: "Drop the 3 props per sports let's focus on potd and +100". Props (Leg Day) picks stop; set true to bring them back.
const PROPS_ON = false;
const DATA_BEFORE = process.env.COLLECTOR_DATA_BEFORE ?? DATA.replace(/\.json$/, "-before.json");
// Alt-line picks stopped (Jasen, Dec 20, 2026): only the Main set is built. data-alt.json stays as it was, out of every record.
// Every Hard Rock line, main and alt, is still saved and graded for the Data tab.
const SETS = ["main"];
const setOf = (i) => (i.set === "alt" ? "alt" : "main");
const inSet = (c, set) => (set === "alt" ? c.alt === true : c.alt !== true);
// +100 on Hard Rock's alt lines (Jasen, Dec 28, voice: "let's switch to plus 100 to alt lines, and it can go up to
// three plays"), from Dec 29's picks; its follow-ups and forced swaps too. Every other pick stays on main lines.
const P100_ALT_FROM = "2026-12-29";
const inPool = (c, cat, set, date) => (cat === "plus100" && set === "main" && date >= P100_ALT_FROM ? c.alt === true : inSet(c, set));
const STATE = process.env.COLLECTOR_STATE ?? "collector/state";
const ARCHIVE = process.env.COLLECTOR_ARCHIVE ?? "archive-out";
const now = process.env.COLLECTOR_NOW ? new Date(process.env.COLLECTOR_NOW) : new Date();
const log = (...a) => console.log(...a);

const PICK_SPORTS = (process.env.COLLECTOR_SPORTS ?? "nba,nhl,nfl").split(",");
// College basketball and football are no longer saved (Jasen, Dec 21: "Can we remove NCAA basketball and football?", "Both.").
const ARCHIVE_SPORTS = Object.keys(SPORTS).filter((s) => s !== "ncaab" && s !== "ncaaf");
const BOARD_KEY = { nba: "NBA", nhl: "NHL", nfl: "NFL", ncaaf: "NCAA F", ncaab: "NCAAB", wnba: "WNBA", mlb: "MLB" };
const ROW_SPORT = { nba: "NBA", nhl: "NHL", nfl: "NFL", ncaaf: "NCAAF", ncaab: "NCAAM", wnba: "WNBA", mlb: "MLB" };
const GKEY = { nba: "NBA", nhl: "NHL", nfl: "NFL", ncaaf: "NCAAF", ncaab: "NCAAB", wnba: "WNBA", mlb: "MLB" };
// Markets the pickers may use. Others are saved in the archive but never picked (the app can't follow them live, or nobody posts them).
const PICKABLE = new Set(["POINTS", "REBOUNDS", "ASSISTS", "THREE_POINTS_MADE", "POINTS_PLUS_ASSISTS_PLUS_REBOUNDS", "POINTS_PLUS_REBOUNDS", "POINTS_PLUS_ASSISTS", "ASSISTS_PLUS_REBOUNDS", "STEALS", "SHOTS_ON_GOAL", "ANYTIME_GOAL_SCORER", "PASSING_YARDS", "RUSHING_YARDS", "RECEIVING_YARDS", "RECEPTIONS", "RUSHING_ATTEMPTS", "PASSING_TOUCHDOWNS", "INTERCEPTIONS", "ANYTIME_TOUCHDOWN", "GAME_TOTAL", "SPREAD", "MONEY_LINE", "TEAM_TOTAL"]);
const TEXT = {
  POINTS: "Points", REBOUNDS: "Rebounds", ASSISTS: "Assists", THREE_POINTS_MADE: "Threes", POINTS_PLUS_ASSISTS_PLUS_REBOUNDS: "Pts + Reb + Ast",
  POINTS_PLUS_REBOUNDS: "Pts + Reb", POINTS_PLUS_ASSISTS: "Pts + Ast", ASSISTS_PLUS_REBOUNDS: "Reb + Ast", STEALS: "Steals", BLOCKS: "Blocks",
  STEALS_PLUS_BLOCKS: "Steals + Blocks", TURNOVERS: "Turnovers", SHOTS_ON_GOAL: "Shots On Goal", ANYTIME_GOAL_SCORER: "Goals",
  PASSING_YARDS: "Passing Yards", RUSHING_YARDS: "Rushing Yards", RECEIVING_YARDS: "Receiving Yards", RECEPTIONS: "Receptions",
  RUSHING_PLUS_RECEIVING_YARDS: "Rush + Rec Yards", RUSHING_ATTEMPTS: "Rushing Attempts", PASSING_TOUCHDOWNS: "Passing TDs", INTERCEPTIONS: "Interceptions",
};
const FAM = {
  SHOTS_ON_GOAL: "SOG", ANYTIME_GOAL_SCORER: "Goals", ASSISTS: "Assists", REBOUNDS: "Rebounds", THREE_POINTS_MADE: "3PM", POINTS_PLUS_ASSISTS_PLUS_REBOUNDS: "PRA",
  POINTS_PLUS_REBOUNDS: "PR", POINTS_PLUS_ASSISTS: "PA", ASSISTS_PLUS_REBOUNDS: "RA", STEALS: "Steals", PASSING_YARDS: "Pass yds", RUSHING_YARDS: "Rush yds",
  RECEIVING_YARDS: "Rec yds", RECEPTIONS: "Receptions", RUSHING_ATTEMPTS: "Rush att", PASSING_TOUCHDOWNS: "Pass TD", INTERCEPTIONS: "INT", ANYTIME_TOUCHDOWN: "Anytime TD",
  GAME_TOTAL: "Total", SPREAD: "Spread", MONEY_LINE: "ML", TEAM_TOTAL: "Team total",
};

// ---------- time ----------
const etDate = (d) => new Date(d).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
const etHour = (d) => Number(new Date(d).toLocaleString("en-US", { timeZone: "America/New_York", hour: "numeric", hour12: false })) % 24;
const etClock = (d) => new Date(d).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" }) + " ET";
const etStart = (d) => {
  const x = new Date(d);
  const wd = x.toLocaleDateString("en-US", { timeZone: "America/New_York", weekday: "short" });
  const md = x.toLocaleDateString("en-US", { timeZone: "America/New_York", month: "2-digit", day: "2-digit" });
  const t = x.toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit" });
  return `${wd} ${md} ${t} ET`;
};
const today = etDate(now);
const hour = etHour(now);
const mmdd = (date) => `${date.slice(5, 7)}/${date.slice(8, 10)}`;

// ---------- files ----------
const readJson = (f, d) => (existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : d);
function writeJson(f, v, indent) {
  if (dry) return log(`(dry) would write ${f}`);
  mkdirSync(f.slice(0, f.lastIndexOf("/")), { recursive: true });
  writeFileSync(f, JSON.stringify(v, null, indent) + "\n");
}
const dayFile = (date) => `${STATE}/days/${date}.json`;
const readDay = (date) => readJson(dayFile(date), { date, items: [], runs: {}, status: { potd: {}, plus100: {}, mainline: {}, plus250: {} }, slate: {} });
/** Each line set keeps its own posted / none-qualified notes. Main uses the original status block. */
const statusOf = (day, set) => (set === "alt" ? (day.statusAlt ??= { potd: {}, plus100: {}, mainline: {}, plus250: {} }) : day.status);

// ---------- Linemate + ESPN, loaded once per sport per run ----------
const rowsCache = new Map();
async function rowsFor(sport) {
  if (!rowsCache.has(sport)) {
    try { rowsCache.set(sport, await loadSport(sport)); } catch (e) { log(`  Linemate ${sport}: ${e.message}`); rowsCache.set(sport, []); }
  }
  return rowsCache.get(sport);
}
const feeds = makeFeeds({ stateDir: STATE, now, log, rowsFor });
const gamesFor = (sport, date) => feeds.games(sport, date);
const injCache = new Map();
async function injFor(sport) {
  if (!["nba", "nhl", "nfl"].includes(sport)) return null;
  if (!injCache.has(sport)) injCache.set(sport, await loadInjuries(`${STATE}/injuries`, sport, today, hour, log, process.env.COLLECTOR_NO_ARCHIVE === "1" || dry ? null : ARCHIVE));
  return injCache.get(sport);
}

/** Today's priced Hard Rock lines for one sport, tied to ESPN games, with history and matchup rank. */
async function candidatesFor(sport) {
  const games = await gamesFor(sport, today);
  if (!games.some((g) => g.state === "pre")) return [];
  const rows = await rowsFor(sport);
  const cutoff = new Date(`${today}T06:00:00-05:00`).getTime() + 24 * 3600e3;
  const raw = [...playerCandidates(rows, sport), ...teamCandidates(rows, sport)]
    .filter((c) => PICKABLE.has(c.market) && Date.parse(c.start) < cutoff && Date.parse(c.start) > now.getTime())
    // Long shots and very steep lines never pass any category, so they don't need ESPN lookups.
    .filter((c) => c.hrOdds >= -600 && c.hrOdds <= 400);
  const enriched = await feeds.enrichAll(raw, games, matchGame);
  const allowed = sport === "nba" ? feeds.nbaAllowed(`${STATE}/allowed`, today) : loadAllowed(`${STATE}/allowed`, sport);
  for (const c of enriched) c.oppRank = oppRank(allowed, c);
  // Injuries: Out, IR, Doubtful and the like never get picked; Questionable and GTD stay, with a note.
  const inj = await injFor(sport);
  let held = 0;
  const ok = enriched.filter((c) => {
    if (c.kind !== "player" || !inj) return true;
    const x = injuryOf(inj, sport, c.player, c.team);
    if (!x) return true;
    c.injury = { status: x.status, part: x.part };
    if (BLOCKING.has(x.status)) { held++; return false; }
    return true;
  });
  log(`  ${sport}: ${rows.length} Linemate rows, ${raw.length} Hard Rock lines in range, ${enriched.length} tied to games, ${held} held out for injuries`);
  return ok;
}

// ---------- pick text and rows in Grok's old shapes ----------
function pickText(c) {
  if (c.kind === "team") {
    if (c.market === "GAME_TOTAL") return `${c.side === "over" ? "Over" : "Under"} ${c.line}`;
    if (c.market === "SPREAD") return `${c.team} ${c.line > 0 ? "+" : ""}${c.line}`;
    if (c.market === "MONEY_LINE") return `${c.team} ML`;
    return `${c.team} Team Total ${c.side === "over" ? "Over" : "Under"} ${c.line}`;
  }
  if (c.market === "ANYTIME_TOUCHDOWN") return `${c.player} Anytime TD`;
  return `${c.player} ${c.side === "over" ? "Over" : "Under"} ${c.line} ${TEXT[c.market] ?? c.market}`;
}
const propText = (c) => pickText(c).slice(c.kind === "player" ? c.player.length + 1 : 0);
const gameText = (c) => `${c.homeName} vs. ${c.awayName}`;
const unitOf = (c) => (c.kind === "team" ? "" : MARKETS[c.sport]?.[c.market]?.unit ?? "");
const resWord = { W: "Win", L: "Loss", V: "Void", P: "Push" };
const units = (res, odds) => (res === "W" ? Math.round((dec(odds) - 1) * 10000) / 10000 : res === "L" ? -1 : 0);

function whyText(c) {
  const parts = [];
  if (c.n10) parts.push(`Hit: ${c.hits10}/${c.n10} at line, ${c.hits5}/${c.n5}${c.l10Avg != null ? ` (L10 avg ${c.l10Avg} vs ${c.line} line)` : ""}`);
  if (c.seasonGames) parts.push(`Season ${c.seasonHits}/${c.seasonGames}`);
  if (c.min5?.length) parts.push(`Minutes L5 ${c.min5.join("/")}`);
  if (c.toi10 != null) parts.push(`TOI L10 ${c.toi10}`);
  if (c.oppRank) parts.push(`Matchup: ${c.opp} ${c.oppRank.rank}/${c.oppRank.of} vs this stat (${c.oppRank.pg} allowed ${c.oppRank.per === "player" ? "per player with 20+ min" : "per game"}, 1 = best for the side taken)`);
  if (c.injury) parts.push(`Sleeper lists ${c.injury.status}${c.injury.part ? ` (${c.injury.part})` : ""}`);
  if (c.fair != null) parts.push(`Fair ${fmtOdds(american(1 / c.fair))} from ${c.books} books (no-vig consensus, exchanges count double), edge ${(c.ev * 100).toFixed(1)}%`);
  return parts.join(" · ");
}

/** "Swapped: X out (Hard Rock pulled this prop), Y in." for a ticket that had a pulled leg replaced. */
const swapText = (i) => (i.swaps?.length ? i.swaps.map((w) => `Swapped: ${w.out} out (${w.why}), ${w.in} in.`).join(" ") : "");

function playRow(leg, extra = {}) {
  const r = leg.result;
  return {
    sport: BOARD_KEY[leg.sport] ?? leg.sport.toUpperCase(),
    pick: pickText(leg),
    ...(leg.kind === "team" && leg.market === "GAME_TOTAL" ? { kind: "total" } : {}),
    odds: fmtOdds(leg.hrOdds),
    hr: fmtOdds(leg.hrOdds),
    game: gameText(leg),
    start_et: etStart(leg.start),
    status: r ? resWord[r.res] : "Pending",
    res: r?.res ?? "",
    stat: r?.stat ?? "",
    alt: leg.alt === true,
    why: whyText(leg),
    ctx: {
      game: gameText(leg), team: leg.team, opp: leg.opp, away: leg.away, home: leg.homeTeam, start_et: etStart(leg.start),
      ...(leg.oppRank ? { opp_rank: leg.oppRank } : {}),
      ...(leg.n10 ? { l10: { hits: leg.hits10, n: leg.n10, l5_hits: leg.hits5, l5_n: leg.n5, season_hits: leg.seasonHits, season_n: leg.seasonGames, avg: leg.l10Avg } } : {}),
    },
    // The link opens Hard Rock's current selection (refreshed each run); odds above stay as posted for the record.
    hr_sid: (!r && leg.linkSid) || leg.hrSid || null,
    hr_link: hrLink((!r && leg.linkSid) || leg.hrSid),
    link_status: leg.hrSid ? "linked" : "unlinked",
    ...(!r && leg.moved ? { line_moved: { was: leg.line, now: leg.moved.line, odds: fmtOdds(leg.moved.hrOdds), at: etClock(leg.moved.at) } } : {}),
    ...(!r && !leg.moved && leg.oddsNow != null && leg.oddsNow !== leg.hrOdds ? { odds_now: fmtOdds(leg.oddsNow) } : {}),
    ...(!r && leg.linkAt ? { link_checked: etClock(leg.linkAt) } : {}),
    dk: { na: true },
    ...(leg.espnGame ? { gkey: `${GKEY[leg.sport]}:${leg.espnGame}`, espn_event: leg.espnGame } : {}),
    ...(leg.watch?.length ? { watch: leg.watch } : {}),
    ...(leg.trend ? { trend: leg.trend } : {}),
    ...(leg.watchInj?.length ? { watch_inj: leg.watchInj, ...(leg.watchInjAt ? { watch_inj_at: leg.watchInjAt } : {}) } : {}),
    ...(leg.pulled && !r ? { hr_absent: true, hr_state: "absent", hr_why: `${leg.pulledHow ?? "Hard Rock pulled this prop"} since it was posted (often an injury or late scratch).` } : {}),
    ...extra,
  };
}

// ---------- watch flags ----------
/**
 * Heads-ups from the graded-data watch list, shown on a pick: his minutes (or ice time) dropped over his last
 * 3 games, his team is on the second night of a back-to-back, or teammates are listed Out that morning.
 * The minutes check runs once per leg; the teammate list refreshes each run until the game starts. They never change which picks are made.
 */
async function addWatch(day) {
  const r1 = (x) => Math.round(x * 10) / 10;
  const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
  for (const i of day.items) {
    for (const l of i.legs) {
      if (l.kind !== "player" || l.result || !["nba", "nhl", "nfl"].includes(l.sport)) continue;
      // The minutes and back-to-back check runs once (watchV 2). The teammate injury list is read again on every run
      // until the game starts, so it shows the latest report in full.
      const started = l.start && Date.parse(l.start) <= now.getTime();
      // watchV 3 adds the "what changed" trend line for the Why.
      if (l.watchV === 3 && started) continue;
      let base = l.watchBase;
      if (l.watchV !== 3 || !Array.isArray(base)) {
        base = [];
        if (l.sport !== "nfl" && feeds.playerDay) {
          const pd = await feeds.playerDay(l, today);
          const stat = MARKETS[l.sport]?.[l.market]?.stat;
          if (pd && stat) {
            const timeKey = l.sport === "nba" ? "minutes" : "toi";
            const tr = trendOf(l.sport, TEXT[l.market] ?? MARKETS[l.sport][l.market].label, pd.prior.slice(0, 30).map((r) => ({ v: r.line ? stat(r.line) ?? null : null, t: r.line?.[timeKey] ?? null, box: r.box ?? null })));
            if (tr) l.trend = tr.text;
          }
          if (pd) {
            const key = l.sport === "nba" ? "minutes" : "toi";
            const xs = pd.prior.slice(0, 10).map((r) => r.line?.[key]).filter((v) => typeof v === "number");
            if (xs.length >= 6) {
              const last3 = mean(xs.slice(0, 3)), before = mean(xs.slice(3));
              if (before - last3 >= (l.sport === "nba" ? 4 : 2.5)) {
                base.push(l.sport === "nba" ? `Minutes down: ${r1(last3)} a game in his last 3, was ${r1(before)}` : `Ice time down: ${r1(last3)} min in his last 3, was ${r1(before)}`);
              }
            }
            if (pd.b2b) base.push("Second night of a back-to-back");
          }
        }
      }
      const flags = [...base];
      const inj = await injFor(l.sport);
      if (inj && l.team) {
        const team = canon(l.team, l.sport);
        const me = nameKey(l.player);
        const mates = Object.values(inj.players ?? {}).flat().filter((p) => p.team === team && nameKey(p.name) !== me);
        const isOut = (p) => ["Out", "IR", "Sus", "PUP", "NA", "COV", "NFI"].includes(p.status);
        const order = (p) => (p.status === "Out" ? 0 : isOut(p) ? 1 : p.status === "Doubtful" ? 2 : p.status === "Questionable" ? 3 : 4);
        mates.sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name));
        l.watchInj = mates.map((p) => ({ name: p.name, status: p.status, ...(p.part ? { part: p.part } : {}), ...(p.notes ? { notes: p.notes } : {}) }));
        if (inj.at) l.watchInjAt = inj.at;
        const out = mates.filter(isOut).map((p) => p.name);
        const other = mates.filter((p) => !isOut(p));
        if (out.length) flags.push(`Teammates out: ${out.join(", ")}${other.length ? ` (+${other.length} day-to-day)` : ""}`);
        else if (other.length) flags.push(`Teammates listed: ${other.map((p) => `${p.name} (${p.status})`).join(", ")}`);
      }
      const changed = JSON.stringify(flags) !== JSON.stringify(l.watch);
      l.watchBase = base;
      l.watch = flags;
      l.watchV = 3;
      if (!changed) continue;
      if (flags.length) log(`  watch ${l.player}: ${flags.join(" · ")}`);
    }
  }
}

// ---------- building the day's categories ----------
const cidOf = (cat, sport, n, legs, set = "main") => `${today}|${cat}|${sport}|${n}${set === "alt" ? "a" : ""}|${legs.map((l) => [l.gameId, l.player ?? l.team, l.market, l.side, l.line].join(":")).join("+")}`;
const slim = (c) => {
  const keep = ["sport", "kind", "gameId", "feedGame", "espnGame", "nhlId", "start", "market", "side", "line", "player", "playerId", "espnId", "team", "opp", "away", "homeTeam", "awayName", "homeName", "homeAway",
    "hrOdds", "hrSid", "fair", "ev", "books", "sharp", "spread", "alt", "hits10", "n10", "hits5", "n5", "seasonHits", "seasonGames", "l10Avg", "seasonAvg", "l10", "min5", "toi10", "sog10", "oppRank",
    "rank", "score", "grade", "sogL10", "sogAgree", "bigEdgeAssist", "injury"];
  const o = {};
  for (const k of keep) if (c[k] !== undefined) o[k] = typeof c[k] === "number" && !Number.isInteger(c[k]) ? Math.round(c[k] * 10000) / 10000 : c[k];
  return o;
};
function addItem(day, cat, sport, legs, extra = {}, set = "main") {
  const n = 1 + day.items.filter((i) => i.cat === cat && i.sport === sport && setOf(i) === set).length;
  const odds = legs.length === 1 ? legs[0].hrOdds : american(legs.reduce((a, c) => a * dec(c.hrOdds), 1));
  const item = { cid: cidOf(cat, sport, n, legs, set), cat, sport, n, set, odds, postedAt: now.toISOString(), legs: legs.map(slim), ...extra };
  day.items.push(item);
  log(`  + ${set} ${cat} ${sport} #${n}: ${legs.map(pickText).join(" + ")} (${fmtOdds(odds)})`);
  return item;
}

// One player, one play (Jasen, Dec 28: "We cannot play the same player in any of these plays"). A player already in a
// Play of the Day, +100 or Mainline ticket that day (follow-ups included) is never picked for another one, by a new
// pick, a follow-up or a forced swap.
const PLAYS = new Set(["potd", "plus100", "mainline"]);
function playersInPlays(day, set, skip = null) {
  return new Set(day.items.filter((i) => PLAYS.has(i.cat) && setOf(i) === set && i !== skip).flatMap((i) => i.legs.map((l) => l.player)).filter(Boolean));
}
const freshPlayers = (cands, used) => cands.filter((c) => !c.player || !used.has(c.player));

/** Morning picks, one sport at a time. A sport whose games are ahead but whose props aren't posted yet (Linemate often
 * has no NHL board at 7 AM) is tried again on every run until its lines show up, instead of being marked "no games". */
async function buildMorning(day) {
  const done = (day.runs.morningBy ??= {});
  for (const sport of PICK_SPORTS) {
    if (done[sport]) continue;
    const games = await gamesFor(sport, today);
    const ahead = games.some((g) => g.state === "pre");
    const cands = ahead ? await candidatesFor(sport) : [];
    day.slate[sport] = ahead ? "games" : "none";
    if (!ahead) { done[sport] = now.toISOString(); continue; }
    if (!cands.length) { log(`  ${sport}: games ahead but no lines posted yet, trying again next run`); continue; }
    done[sport] = now.toISOString();
    (day.linesUp ??= {})[sport] = now.toISOString(); // first run that found this sport's lines, to learn when each board posts
    log(`  ${sport}: lines up, building morning picks`);
    // Main picks come from Hard Rock's main lines only, Alt picks from its alternate lines only, by the same category rules.
    for (const set of SETS) {
      const pool = cands.filter((c) => inSet(c, set));
      const st = statusOf(day, set);
      if (PROPS_ON) for (const c of legDay(pool, now)) addItem(day, "legday", sport, [c], { rank: c.rank }, set);
      for (const c of edgePicks(pool, now)) addItem(day, "edge", sport, [c], {}, set);
      const p = potd(freshPlayers(pool, playersInPlays(day, set)), now);
      if (p) { addItem(day, "potd", sport, [p], {}, set); st.potd[sport] = "posted"; } else st.potd[sport] = "none_qualified";
    }
  }
}

async function buildTickets(day) {
  const done = (day.runs.ticketsBy ??= {});
  for (const sport of PICK_SPORTS) {
    if (done[sport]) continue;
    const games = await gamesFor(sport, today);
    if (!games.some((g) => g.state === "pre")) { done[sport] = now.toISOString(); continue; }
    const cands = await candidatesFor(sport);
    if (!cands.length) continue;
    done[sport] = now.toISOString();
    for (const set of SETS) {
      const pool = cands.filter((c) => inSet(c, set));
      const st = statusOf(day, set);
      const t = plus100(freshPlayers(cands.filter((c) => inPool(c, "plus100", set, day.date)), playersInPlays(day, set)), now, undefined, undefined, { alt: set === "main" && day.date >= P100_ALT_FROM });
      if (t) { addItem(day, "plus100", sport, t.legs, {}, set); st.plus100[sport] = "posted"; } else st.plus100[sport] = "none_qualified";
      if (!PLUS250_ON) continue;
      const { ticket, eligible } = plus250(pool, now);
      if (ticket) { addItem(day, "plus250", sport, ticket.legs, { rule: RULE_IDS.plus250 }, set); st.plus250[sport] = "posted"; }
      else st.plus250[sport] = `No +250 ticket passed every check today (${eligible} leg${eligible === 1 ? "" : "s"} passed on their own).`;
    }
  }
}

/** Mainline Parlay (Jasen, Dec 28): built at 10 AM with +100, main lines only, the day's POTD player left out. */
async function buildMainline(day) {
  const done = (day.runs.mainlineBy ??= {});
  const st = statusOf(day, "main");
  st.mainline ??= {};
  for (const sport of PICK_SPORTS) {
    if (done[sport]) continue;
    const games = await gamesFor(sport, today);
    if (!games.some((g) => g.state === "pre")) { done[sport] = now.toISOString(); continue; }
    const cands = await candidatesFor(sport);
    if (!cands.length) continue;
    done[sport] = now.toISOString();
    const avoid = day.items.filter((i) => i.cat === "potd" && i.sport === sport && setOf(i) === "main").flatMap((i) => i.legs);
    const m = mainline(freshPlayers(cands.filter((c) => inSet(c, "main")), playersInPlays(day, "main")), now, { avoid });
    if (m) { addItem(day, "mainline", sport, m.legs, {}, "main"); st.mainline[sport] = "posted"; log(`  mainline ${sport}: ${m.legs.map(pickText).join(" + ")} (${fmtOdds(m.odds)})`); }
    else st.mainline[sport] = "none_qualified";
  }
}

/** After a POTD or +100 settles, the next one in the chain comes from a game not used yet that starts 10+ minutes from now. */
async function buildChains(day) {
  for (const set of SETS) for (const cat of ["potd", "plus100", "mainline"]) {
    if (cat === "mainline" && set !== "main") continue;
    const st = statusOf(day, set);
    st[cat] ??= {};
    for (const sport of PICK_SPORTS) {
      const mine = day.items.filter((i) => i.cat === cat && i.sport === sport && setOf(i) === set);
      if (!mine.length || st[cat][sport] === "chain_done") continue;
      const last = mine[mine.length - 1];
      if (!last.result || last.result.res === "V") continue;
      const used = new Set(mine.flatMap((i) => i.legs.map((l) => l.gameId)));
      const cands = freshPlayers((await candidatesFor(sport)).filter((c) => inPool(c, cat, set, day.date)), playersInPlays(day, set));
      const avoid = day.items.filter((i) => i.cat === "potd" && i.sport === sport && setOf(i) === set).flatMap((i) => i.legs);
      const next = cat === "potd" ? potd(cands, now, used, 10) : cat === "mainline" ? mainline(cands, now, { usedGames: used, avoid, minLead: 10 }) : plus100(cands, now, used, 10, { alt: set === "main" && day.date >= P100_ALT_FROM });
      if (!next) { st[cat][sport] = "chain_done"; continue; }
      addItem(day, cat, sport, cat === "potd" ? [next] : next.legs, {}, set);
    }
  }
}

// ---------- swap timeline ----------
// Jasen, Dec 24 (voice): "Can we track all these like this going forward?" "And track whether the line moves up or down
// before it's swapped?" "And then I want to know whether it hit or lost." Each posted POTD, +100 and Edge leg keeps a trail: posted, every line or price move with its direction,
// when Hard Rock pulled it, when it came back, and the swap. The swap entry keeps the pulled leg's trail, when the
// original was listed again, and how the pulled original and the swapped-in leg graded. Data only: picks, swap rules and the record never read it.
const TRAILED = new Set(["potd", "plus100", "mainline", "edge"]);
const impliedP = (o) => (o == null ? null : o < 0 ? -o / (-o + 100) : 100 / (o + 100));
function trailOf(l, i) {
  return (l.trail ??= [{ ev: "posted", at: l.swappedInAt ?? i.postedAt ?? now.toISOString(), line: l.line, odds: l.hrOdds }]);
}
function trailMove(l, i, line, odds) {
  const t = trailOf(l, i);
  const last = [...t].reverse().find((p) => p.line != null);
  if (last && last.line === line && last.odds === odds) return false;
  const dir = !last ? "" : line > last.line ? "line up" : line < last.line ? "line down" : impliedP(odds) > impliedP(last.odds) ? "price steeper" : "price cheaper";
  // harder: the same bet got tougher to win (an under's line dropped, an over's rose, or the price got steeper).
  const harder = !last ? null : line !== last.line ? (l.side === "under" ? line < last.line : line > last.line) : impliedP(odds) > impliedP(last.odds);
  t.push({ ev: "move", at: now.toISOString(), line, odds, dir, harder });
  return true;
}
const itemsByLeg = (day) => new Map(day.items.flatMap((i) => i.legs.map((l) => [l, i])));

// ---------- props Hard Rock pulled after posting ----------
/** A posted prop that Hard Rock no longer lists at any line before the start is flagged; that usually means an injury or a scratch. */
async function checkPulled(day) {
  let changed = false;
  const open = day.items.flatMap((i) => i.legs).filter((l) => l.kind === "player" && !l.result && Date.parse(l.start) > now.getTime());
  const byLeg = itemsByLeg(day);
  for (const sport of new Set(open.map((l) => l.sport))) {
    const rows = await rowsFor(sport);
    if (!rows.length) continue;
    const hrNow = new Set(playerCandidates(rows, sport).map((x) => `${x.gameId}|${x.player}|${x.market}`));
    const inGame = new Set(rows.filter((r) => r.type === "player").map((r) => `${r.gameId}|${r.player?.fullName}`));
    const gameLive = new Set(rows.map((r) => r.gameId));
    for (const l of open.filter((x) => x.sport === sport)) {
      if (!gameLive.has(l.gameId)) continue; // the whole game is off the feed: not about this player
      const has = hrNow.has(`${l.gameId}|${l.player}|${l.market}`);
      const listed = inGame.has(`${l.gameId}|${l.player}`);
      const it = byLeg.get(l);
      if (!has && !l.pulled) { l.pulled = now.toISOString(); l.pulledHow = listed ? "Hard Rock no longer prices this prop" : "No book lists this player's props any more"; changed = true; log(`  pulled: ${pickText(l)} (${l.pulledHow})`); if (it && TRAILED.has(it.cat)) trailOf(l, it).push({ ev: "pulled", at: now.toISOString(), why: l.pulledHow }); }
      else if (has && l.pulled && !l.dupe) { delete l.pulled; delete l.pulledHow; changed = true; if (it && TRAILED.has(it.cat)) trailOf(l, it).push({ ev: "back", at: now.toISOString() }); }
    }
  }
  return changed;
}

// ---------- Hard Rock links follow the current line ----------
/**
 * Every run (every 10 minutes on Jasen's timer, Dec 21), each posted leg that hasn't started is looked up again.
 * Same line still listed: the link and odds are refreshed. Line moved: the link opens Hard Rock's current line
 * (the main line first, else the nearest) and the card says so. The record keeps the line and odds as posted.
 */
async function refreshLinks(day) {
  let changed = false;
  const open = day.items.flatMap((i) => i.legs).filter((l) => !l.result && Date.parse(l.start) > now.getTime());
  const byLeg = itemsByLeg(day);
  for (const sport of new Set(open.map((l) => l.sport))) {
    const rows = await rowsFor(sport);
    if (!rows.length) continue;
    const cands = [...playerCandidates(rows, sport), ...teamCandidates(rows, sport)].filter((x) => x.hrSid);
    for (const l of open.filter((x) => x.sport === sport)) {
      const mine = cands.filter((x) => x.gameId === l.gameId && x.market === l.market && x.side === l.side && (l.kind === "team" || x.player === l.player));
      if (!mine.length) continue;
      const same = mine.find((x) => x.line === l.line);
      const before = JSON.stringify([l.linkSid, l.oddsNow, l.moved?.line, l.moved?.hrOdds]);
      if (same) {
        l.linkSid = same.hrSid;
        l.oddsNow = same.hrOdds;
        delete l.moved;
      } else {
        const main = mine.find((x) => x.alt !== true) ?? [...mine].sort((a, b) => Math.abs(a.line - l.line) - Math.abs(b.line - l.line))[0];
        l.linkSid = main.hrSid;
        l.oddsNow = main.hrOdds;
        l.moved = { line: main.line, hrOdds: main.hrOdds, at: now.toISOString() };
      }
      l.linkAt = now.toISOString();
      const it = byLeg.get(l);
      if (it && TRAILED.has(it.cat) && trailMove(l, it, same ? l.line : l.moved.line, l.oddsNow)) changed = true;
      if (JSON.stringify([l.linkSid, l.oddsNow, l.moved?.line, l.moved?.hrOdds]) !== before) {
        changed = true;
        if (l.moved) log(`  line moved: ${pickText(l)} -> ${l.moved.line} (${fmtOdds(l.moved.hrOdds)})`);
      }
    }
  }
  return changed;
}

// ---------- swaps for legs Hard Rock pulled ----------
/**
 * When Hard Rock lists a posted POTD or +100 leg at no line at all, find the next best leg that fits the same rules.
 * The new leg replaces the pulled one, the ticket's price is recomputed, and the card says what was swapped.
 */
// "on" from Dec 21 (Jasen: "I would implement the swap. Yes."): the swap goes on the ticket and the ticket is graded with the new leg.
const SWAP_PULLED = "on";
async function swapPulled(day) {
  for (const i of day.items) {
    if (!["potd", "plus100", "mainline"].includes(i.cat) || i.result) continue;
    // One player, one play (Dec 28): a leg whose player is already in a play posted earlier that day is swapped out
    // like a pulled leg, before his game starts. The earlier play keeps him.
    const earlier = new Set(day.items.filter((x) => x !== i && PLAYS.has(x.cat) && setOf(x) === setOf(i) && Date.parse(x.postedAt ?? 0) < Date.parse(i.postedAt ?? 0)).flatMap((x) => x.legs.map((l) => l.player)).filter(Boolean));
    const dupe = i.legs.find((l) => l.player && earlier.has(l.player) && !l.result && Date.parse(l.start) > now.getTime());
    if (dupe && !dupe.pulled) { dupe.pulled = now.toISOString(); dupe.pulledHow = "Same player is already in another play today"; dupe.dupe = true; log(`  same player in two plays: ${pickText(dupe)} (${i.cat} ${i.sport} #${i.n})`); }
    const out = i.legs.find((l) => l.pulled && !l.result && Date.parse(l.start) > now.getTime());
    if (!out) { delete i.swapIdea; continue; }
    // A Mainline swap never brings in the day's Play of the Day player (Dec 28).
    const potdLegs = i.cat === "mainline" ? day.items.filter((x) => x.cat === "potd" && x.sport === i.sport && setOf(x) === setOf(i)).flatMap((x) => x.legs) : [];
    const others = playersInPlays(day, setOf(i), i);
    const cands = (await candidatesFor(i.sport)).filter((c) => inPool(c, i.cat, setOf(i), day.date) && !potdLegs.some((l) => l.player === c.player && l.gameId === c.gameId) && !(c.player && others.has(c.player)));
    const kept = i.legs.filter((l) => l !== out);
    const c = replacementLeg(i.cat, cands, now, kept, out, { alt: i.cat === "plus100" && setOf(i) === "main" && day.date >= P100_ALT_FROM });
    i.swapIdea = c
      ? { out: pickText(out), in: pickText(c), odds: fmtOdds(c.hrOdds), hits: `${c.hits10}/${c.n10}`, ticket: i.cat !== "potd" ? fmtOdds(american(kept.reduce((a, l) => a * dec(l.hrOdds), dec(c.hrOdds)))) : null, game: gameText(c), at: now.toISOString() }
      : { out: pickText(out), in: null, at: now.toISOString() };
    if (SWAP_PULLED === "on" && c) {
      const at = i.legs.indexOf(out);
      i.legs[at] = { ...slim(c), swappedInAt: now.toISOString() };
      i.odds = i.legs.length === 1 ? i.legs[0].hrOdds : american(i.legs.reduce((a, l) => a * dec(l.hrOdds), 1));
      const trail = [...trailOf(out, i), { ev: "swapped", at: now.toISOString(), in: pickText(i.legs[at]), inOdds: i.legs[at].hrOdds }];
      const { trail: _t, result: _r, ...outLeg } = out;
      (i.swaps ??= []).push({ out: pickText(out), why: out.pulledHow ?? "Hard Rock pulled this prop", in: pickText(i.legs[at]), at: now.toISOString(), outLine: out.line, outOdds: out.hrOdds, trail, outLeg, ...(out.dupe ? { dupe: true } : {}) });
      delete i.swapIdea;
      log(`  swapped ${i.cid}: ${i.swaps.at(-1).out} -> ${i.swaps.at(-1).in} (ticket ${fmtOdds(i.odds)})`);
      continue;
    }
    log(`  swap idea (${SWAP_PULLED}) ${i.cid}: ${i.swapIdea.out} -> ${i.swapIdea.in ?? "nothing fits"}${c ? ` ${i.swapIdea.odds}, ${i.swapIdea.hits}, ticket ${i.swapIdea.ticket ?? "-"}, ${i.swapIdea.game}` : ""}`);
  }
}

// ---------- swap back, when the pulled pick returns ----------
/**
 * After an auto swap, if Hard Rock lists the original pick again at the same line before the ticket's first game,
 * the swapped-in leg offers the old bot's Swap pill so he can put the original back (Jasen, Dec 21).
 * His Confirm goes to his own Google Apps Script web app; the next run reads it and makes the change.
 * The record grades whatever legs are on the ticket when its first game starts.
 */
const SWAP_BACK = readJson("collector/swapback.json", { url: "" });
const firstStart = (i) => Math.min(...i.legs.map((l) => Date.parse(l.start)));
const hitsText = (c) => [c.n10 ? `L10 ${c.hits10}/${c.n10}` : "", c.n5 ? `L5 ${c.hits5}/${c.n5}` : "", c.seasonGames ? `Season ${c.seasonHits}/${c.seasonGames}` : ""].filter(Boolean).join(" · ");
async function offerSwapBack(day) {
  for (const i of day.items) {
    // Only the newest swap counts, and only an automatic one (a pulled leg replaced). After a swap back the
    // card offers nothing until Hard Rock pulls a leg again; then the auto swap runs and the offer can return (Jasen, Dec 21).
    const w = i.swaps?.at(-1);
    if (!["potd", "plus100", "mainline"].includes(i.cat) || i.result || !w || w.manual || w.dupe || /^you swapped back/.test(w.why ?? "")) { delete i.swapBack; continue; }
    const inLeg = i.legs.find((l) => pickText(l) === w.in && !l.result);
    if (!inLeg) { delete i.swapBack; continue; }
    // Once the ticket's first game (or the original pick's game) starts, the offer closes but is kept, so a
    // Confirm made before the start still counts when the next run comes a few minutes late (Jasen, Dec 21).
    if (i.swapBack && (firstStart(i) <= now.getTime() || Date.parse(i.swapBack.leg.start) <= now.getTime())) { i.swapBack.closed = true; continue; }
    if (firstStart(i) <= now.getTime()) { delete i.swapBack; continue; }
    const c = (await candidatesFor(i.sport)).find((x) => pickText(x) === w.out && x.hrSid && Date.parse(x.start) > now.getTime());
    if (!c) { delete i.swapBack; continue; }
    const back = slim(c);
    const odds = i.legs.length === 1 ? back.hrOdds : american(i.legs.reduce((a, l) => a * dec(l === inLeg ? back.hrOdds : l.hrOdds), 1));
    const fresh = !i.swapBack;
    // Swap timeline (Dec 24): the first time the original is listed again after this swap.
    if (!w.back) w.back = { at: now.toISOString(), line: back.line, odds: back.hrOdds };
    i.swapBack = { in: w.in, out: w.out, leg: back, odds, at: now.toISOString(), since: w.at };
    if (fresh) log(`  swap back offered ${i.cid}: ${w.out} is listed again at ${fmtOdds(back.hrOdds)} (ticket would be ${fmtOdds(odds)})`);
  }
}
async function applySwapBack(day) {
  const open = day.items.filter((i) => i.swapBack);
  if (!open.length || !SWAP_BACK.url) return;
  let list = [];
  try {
    const r = await fetch(`${SWAP_BACK.url}?date=${encodeURIComponent(day.date)}`, { signal: AbortSignal.timeout(20e3), redirect: "follow" });
    const j = await r.json();
    list = Array.isArray(j?.swaps) ? j.swaps : [];
    day.runs.swapRelay = { ok: j?.ok === true, choices: list.length, at: now.toISOString() };
    log(`  swap back relay: ${list.length} choice(s) saved for ${day.date}`);
  } catch (e) { day.runs.swapRelay = { ok: false, error: e.message, at: now.toISOString() }; log(`  swap back relay: ${e.message}`); return; }
  for (const i of open) {
    // His script keeps one choice per ticket, the newest. It only counts if he confirmed after this swap was made,
    // so a ticket can be swapped, swapped back, swapped again and swapped back again.
    const ask = list.find((x) => x && x.cid === i.cid && x.choice === "original");
    if (!ask || !(Date.parse(ask.at) > Date.parse(i.swapBack.since ?? i.swaps.at(-1).at))) continue;
    // It counts if he confirmed before the ticket's first game and before the original pick's game started.
    const cutoff = Math.min(firstStart(i), Date.parse(i.swapBack.leg.start));
    if (!(Date.parse(ask.at) < cutoff)) continue;
    const at = i.legs.findIndex((l) => pickText(l) === i.swapBack.in && !l.result);
    if (at < 0) continue;
    i.legs[at] = i.swapBack.leg;
    i.odds = i.legs.length === 1 ? i.legs[0].hrOdds : american(i.legs.reduce((a, l) => a * dec(l.hrOdds), 1));
    i.swaps.push({ out: i.swapBack.in, why: "you swapped back to the original pick", in: i.swapBack.out, at: now.toISOString(), asked: String(ask.at ?? ""), manual: true });
    log(`  swapped back ${i.cid}: ${i.swapBack.in} -> ${i.swapBack.out} (ticket ${fmtOdds(i.odds)})`);
    delete i.swapBack;
  }
}
/** The swap_back block on the swapped-in leg's row, for the app's Swap pill. */
function swapBackRow(i, l, date) {
  const b = i.swapBack;
  if (!b || b.closed || l.result || pickText(l) !== b.in) return {};
  const o = b.leg;
  return { swap_back: {
    cid: i.cid, date, since: b.since ?? "", relay: SWAP_BACK.url || "",
    current: b.in, current_odds: fmtOdds(l.hrOdds), current_hits: hitsText(l), current_ticket: i.legs.length > 1 ? fmtOdds(i.odds) : "",
    original: b.out, odds: fmtOdds(o.hrOdds), hits: hitsText(o), rank: o.oppRank?.rank ?? null, game: gameText(o), start_et: etStart(o.start),
    ticket: i.legs.length > 1 ? fmtOdds(b.odds) : "", hr_sid: o.hrSid ?? "", hr_link: hrLink(o.hrSid), until_et: etClock(new Date(Math.min(firstStart(i), Date.parse(o.start))).toISOString()),
  } };
}

/** The app's player status list and injury stamp, for players with props today. */
async function injuryBlock(day, set = "main") {
  const players = [];
  const seen = new Set();
  for (const sport of PICK_SPORTS) {
    const inj = await injFor(sport);
    if (!inj) continue;
    const posted = inj.date === today ? inj.at : null;
    for (const r of await rowsFor(sport)) {
      if (r.type !== "player" || !r.player?.fullName || !r.gameId?.startsWith(today.replace(/-/g, ""))) continue;
      const k = `${sport}|${r.player.fullName}`;
      if (seen.has(k)) continue;
      seen.add(k);
      const x = injuryOf(inj, sport, r.player.fullName, r.team?.code);
      const label = x && appLabel(x.status);
      if (!label) continue;
      players.push({ sp: BOARD_KEY[sport], team: [r.team?.city, r.team?.name].filter(Boolean).join(" "), label, raw: x.status, src: "Sleeper player list",
        posted: x.updated ? `${etDate(x.updated)} ${etClock(x.updated)}` : posted ? `${etDate(posted)} ${etClock(posted)}` : "", note: x.part ?? "", name: r.player.fullName, key: r.player.fullName.toLowerCase() });
    }
  }
  const flags = day.items.filter((i) => setOf(i) === set).flatMap((i) => i.legs.map((l) => ({ i, l }))).filter(({ l }) => !l.result && (l.pulled || BLOCKING.has(l.injury?.status)))
    .map(({ i, l }) => ({ pick: pickText(l), sport: BOARD_KEY[l.sport], cat: CAT[i.cat].cat, why: l.pulled ? (l.pulledHow ?? "Hard Rock pulled the prop") : `Listed ${l.injury.status}` }));
  return {
    player_status: { built: `${today} ${etClock(now)}`, sources: { sleeper: "Sleeper player list (once a day)", hardrock: "Hard Rock props pulled after posting (every run)" }, players },
    late_injury: { date: today, checked_et: `${today} ${etClock(now)}`, stage: "Sleeper + pulled props", flags },
  };
}

// ---------- closing prices and grades ----------
async function closeAndGrade(day) {
  let changed = false;
  const legs = day.items.flatMap((i) => i.legs.map((l) => ({ i, l })));
  // Closing price: the last Hard Rock and fair price seen in the 75 minutes before the start.
  const soon = legs.filter(({ l }) => !l.close && !l.result && Date.parse(l.start) > now.getTime() && Date.parse(l.start) - now.getTime() < 75 * 60e3);
  for (const sport of new Set(soon.map(({ l }) => l.sport))) {
    const rows = await rowsFor(sport);
    const cands = [...playerCandidates(rows, sport), ...teamCandidates(rows, sport)];
    for (const { l } of soon.filter(({ l }) => l.sport === sport)) {
      const c = cands.find((x) => x.gameId === l.gameId && x.market === l.market && x.side === l.side && x.line === l.line && (l.kind === "team" || x.player === l.player));
      if (!c) continue;
      l.close = { hrOdds: c.hrOdds, fair: c.fair == null ? null : Math.round(c.fair * 10000) / 10000, books: c.books, at: now.toISOString() };
      l.clv = c.fair == null ? null : Math.round((c.fair * dec(l.hrOdds) - 1) * 10000) / 10000;
      changed = true;
    }
  }
  for (const { l } of legs.filter(({ l }) => !l.result && Date.parse(l.start) < now.getTime())) {
    try {
      const r = await feeds.gradeLeg(l, unitOf);
      if (r) { l.result = { ...r, at: now.toISOString() }; changed = true; }
    } catch (e) {
      log(`  grade ${pickText(l)}: ${e.message}`);
    }
  }
  // Swap timeline (Dec 24): grade the pulled original as if it had been played, and note how the swapped-in leg did.
  // Data only; the record still grades the legs on the ticket.
  for (const i of day.items) for (const w of i.swaps ?? []) {
    if (w.outLeg && !w.outRes && Date.parse(w.outLeg.start) < now.getTime()) {
      try {
        const r = await feeds.gradeLeg(w.outLeg, unitOf);
        if (r) { w.outRes = { res: r.res, actual: r.actual ?? null, stat: r.stat ?? null, at: now.toISOString() }; changed = true; }
      } catch (e) { log(`  grade pulled ${w.out}: ${e.message}`); }
    }
    const inLeg = i.legs.find((l) => pickText(l) === w.in);
    if (!w.inRes && inLeg?.result) { w.inRes = { res: inLeg.result.res, actual: inLeg.result.actual ?? null, stat: inLeg.result.stat ?? null }; changed = true; }
  }
  // A ticket is graded once every leg is in, or as soon as one leg loses.
  for (const i of day.items) {
    if (i.result) continue;
    const rs = i.legs.map((l) => l.result?.res);
    if (!rs.includes("L") && !rs.every(Boolean)) continue;
    let res, odds = i.odds;
    if (rs.includes("L")) res = "L";
    else {
      // Voided or pushed legs drop out and the ticket pays on the legs that won.
      const won = i.legs.filter((l) => l.result.res === "W");
      res = won.length ? "W" : rs.includes("P") ? "P" : "V";
      if (won.length && won.length < i.legs.length) odds = american(won.reduce((a, l) => a * dec(l.hrOdds), 1));
    }
    {
      i.result = { res, odds, at: now.toISOString() };
      changed = true;
      log(`  graded ${i.cat} ${i.sport} #${i.n}: ${res}`);
    }
  }
  return changed;
}

// ---------- writing data.json ----------
const CAT = {
  legday: { cat: "LEG DAY", grp: "O" }, edge: { cat: "Edge", grp: "E" }, potd: { cat: "POTD", grp: "O" },
  plus100: { cat: "Parlay +100", grp: "O" }, mainline: { cat: "Mainline", grp: "O" }, plus250: { cat: "+250", grp: "O" },
};
function rec(o) { o.pct = o.w + o.l ? Math.round((o.w / (o.w + o.l)) * 100) : 0; return o; }
function bump(o, res, uu, pendingDelta = 0) {
  if (!o) return;
  if (res === "W") o.w = (o.w ?? 0) + 1; else if (res === "L") o.l = (o.l ?? 0) + 1; else if (res === "P" || res === "V") o.p = (o.p ?? 0) + 1;
  if (uu != null && "units" in o) o.units = Math.round(((o.units ?? 0) + uu) * 100) / 100;
  if (pendingDelta && "pending" in o) o.pending = Math.max(0, (o.pending ?? 0) + pendingDelta);
  rec(o);
}
const blank = () => ({ w: 0, l: 0, p: 0, pct: 0 });
const blankU = () => ({ w: 0, l: 0, p: 0, pct: 0, units: 0, pending: 0 });

function resultRows(i) {
  const c = CAT[i.cat];
  const leg = i.legs[0];
  const sport = ROW_SPORT[i.sport];
  const base = { date: i.cid.slice(0, 10), sport, grp: c.grp, cat: c.cat, cid: i.cid, rule: RULE_IDS[i.cat], src: "collector" };
  const res = i.result?.res ?? "";
  const uu = i.result ? units(res, i.result.odds ?? i.odds) : 0;
  if (i.legs.length === 1 && i.cat !== "plus250" && i.cat !== "plus100" && i.cat !== "mainline") {
    const pick = pickText(leg);
    return [{
      ...base, prop: i.cat === "edge" ? `${sport} ${FAM[leg.market] ?? leg.market}` : i.cat === "potd" ? `${sport} ${FAM[leg.market] ?? leg.market}` : pick,
      pick: i.cat === "legday" ? `#${i.rank} ${pick}` : pick, odds: fmtOdds(leg.hrOdds), res, stat: leg.result?.stat ?? "", alt: leg.alt === true,
      ...(i.cat === "legday" ? { rank: i.rank } : {}), uu, game: gameText(leg), leg: false, img: null, sub: "", fam: FAM[leg.market] ?? leg.market,
      ...(leg.sogL10 != null ? { sog_l10: leg.sogL10, sog_agree: leg.sogAgree } : {}),
    }];
  }
  const legsTxt = i.legs.map(pickText);
  if (i.cat === "plus100") {
    return [{
      ...base, prop: `${sport} parlay`, pick: `${i.legs.length}-leg`, odds: fmtOdds(i.odds), res, stat: res ? resWord[res] : "—", sub: legsTxt.join(" + "), leg: false, img: null, alt: i.legs.some((l) => l.alt),
      fam: "Parlay", uu, legs: i.legs.map((l) => ({ pick: pickText(l), result: l.result?.res ?? null, stat: l.result?.stat ?? "" })),
      display_label: "+100", display: { hidden: false, legacy: false, product: "plus100" },
    }];
  }
  if (i.cat === "mainline") {
    return [{
      ...base, prop: `${sport} Mainline`, pick: `${i.legs.length}-leg`, odds: fmtOdds(i.odds), res, stat: res ? resWord[res] : "—", sub: legsTxt.join(" + "), leg: false, img: null, alt: false,
      fam: "Mainline", uu, legs: i.legs.map((l) => ({ pick: pickText(l), result: l.result?.res ?? null, stat: l.result?.stat ?? "" })),
      display_label: "Mainline", display: { hidden: false, legacy: false, product: "mainline" },
    }];
  }
  const tid = `${base.date}|alt250|${BOARD_KEY[i.sport]}|${i.n}`;
  const common = { tk: BOARD_KEY[i.sport], tid, ticket_key: "alt250", label: "+250", display: { hidden: false, legacy: false, product: "plus250" } };
  return [
    { ...base, ...common, prop: "+250", pick: `+250 ${i.legs.length}-leg #${i.n}`, odds: fmtOdds(i.odds), res, stat: res ? resWord[res] : "—", alt: i.legs.some((l) => l.alt), leg: false, img: null, sub: legsTxt.join(" + "), fam: "Parlay", uu },
    ...i.legs.map((l, k) => ({ ...base, ...common, cid: `${i.cid}#${k}`, leg: true, prop: `${sport} +250 leg`, pick: pickText(l), odds: fmtOdds(l.hrOdds), res: l.result?.res ?? "", stat: l.result?.stat ?? "—", alt: l.alt === true, fam: FAM[l.market] ?? l.market, img: null, sub: "", gm: gameText(l) })),
  ];
}

/** A fresh alt file: only the keys the app lays over data.json, each record starting at zero. */
const altSkeleton = () => ({
  line_set: "alt",
  results_v2: { rows: [], summary: { O: { tickets: blankU(), legs: blankU() }, E: { tickets: blankU(), legs: blankU() } } },
  record: { chart: [], overall: {} }, edge_record: { overall: blankU(), by_sport: {}, by_prop: {} }, safe250_record: { overall: blank(), by_sport: {}, by_rule: {} },
  clv: { plays: [] }, alt_lines: [], legday: null, edge: null, safe250: null,
});

function writeDesk(day, extra = null, set = "main") {
  // Days before the fresh start stay in data-before.json and never come back into Main or Alt.
  if (day.date < FRESH_FROM) return;
  const FILE = set === "alt" ? DATA_ALT : DATA;
  const data = set === "alt" ? readJson(FILE, null) ?? altSkeleton() : readJson(FILE, null);
  if (!data) throw new Error(`no ${FILE}`);
  const items = day.items.filter((i) => setOf(i) === set);
  const status = statusOf(day, set);
  const rv = (data.results_v2 ??= { rows: [] });
  rv.rows ??= [];
  const byCid = new Map(rv.rows.filter((r) => r.cid).map((r) => [r.cid, r]));
  data.record ??= {};
  data.record.chart ??= [];
  data.record.overall ??= {};
  data.edge_record ??= { overall: blankU(), by_sport: {}, by_prop: {} };
  data.safe250_record ??= { overall: blank(), by_sport: {}, by_rule: {} };
  data.clv ??= { plays: [] };
  data.clv.plays ??= [];
  const summary = rv.summary ?? {};

  for (const i of items) {
    // Results ledger: rows go in when posted and are filled in when graded.
    for (const r of resultRows(i)) {
      const old = byCid.get(r.cid);
      if (old) Object.assign(old, r); else { rv.rows.push(r); byCid.set(r.cid, r); }
    }
    const sport = ROW_SPORT[i.sport];
    if (!i.counted?.posted) {
      if (i.cat === "edge") { const by = (data.edge_record.by_sport[sport] ??= blankU()); const fam = `${sport} ${FAM[i.legs[0].market] ?? i.legs[0].market}`; const bp = (data.edge_record.by_prop[fam] ??= blankU()); for (const o of [data.edge_record.overall, by, bp]) o.pending = (o.pending ?? 0) + 1; }
      if (summary[CAT[i.cat].grp]?.tickets) summary[CAT[i.cat].grp].tickets.pending = (summary[CAT[i.cat].grp].tickets.pending ?? 0) + 1;
      i.counted = { ...(i.counted ?? {}), posted: true };
    }
    if (i.result && !i.counted.graded) {
      const res = i.result.res;
      const uu = units(res, i.result.odds ?? i.odds);
      if (res === "W" || res === "L") {
        const last = data.record.chart.length ? data.record.chart[data.record.chart.length - 1][1] : 0;
        data.record.chart.push([mmdd(i.cid.slice(0, 10)), last + (res === "W" ? 1 : -1)]);
      }
      if (i.cat === "potd") bump((data.record.overall.potd ??= blank()), res);
      if (i.cat === "mainline") bump((data.record.overall.mainline ??= blank()), res);
      if (i.cat === "plus100") { bump((data.record.overall.parlay ??= blank()), res); for (const l of i.legs) if (l.result) bump((data.record.overall.legs ??= blank()), l.result.res); }
      if (i.cat === "edge") {
        const fam = `${sport} ${FAM[i.legs[0].market] ?? i.legs[0].market}`;
        for (const o of [data.edge_record.overall, (data.edge_record.by_sport[sport] ??= blankU()), (data.edge_record.by_prop[fam] ??= blankU())]) bump(o, res, uu, -1);
      }
      if (i.cat === "plus250") {
        const s = data.safe250_record;
        const key = BOARD_KEY[i.sport];
        bump(s.overall, res); bump((s.by_sport[key] ??= blank()), res);
        const r = (s.by_rule[RULE_IDS.plus250] ??= { overall: blank(), by_sport: {} });
        bump(r.overall, res); bump((r.by_sport[key] ??= blank()), res);
      }
      const t = summary[CAT[i.cat].grp]?.tickets;
      if (t) bump(t, res, uu, -1);
      i.counted.graded = true;
    }
    for (const [k, l] of i.legs.entries()) {
      if (!l.close || l.clvLogged) continue;
      data.clv.plays.push({ pick_id: `${i.cid}#${k}`, pick: pickText(l), section: CAT[i.cat].cat, section_key: i.cat, sport: ROW_SPORT[l.sport], date: i.cid.slice(0, 10), book: "Hard Rock",
        posted_odds: fmtOdds(l.hrOdds), close_odds: fmtOdds(l.close.hrOdds), posted_line: l.line, close_line: l.line, clv_pct: l.clv == null ? null : Math.round(l.clv * 10000) / 100, close_at: l.close.at, close_state: "pregame", product: "collector" });
      l.clvLogged = true;
    }
  }

  if (day.runs.morning) {
    const mine = (cat) => items.filter((i) => i.cat === cat);
    // POTD and +100: the newest in each sport's chain is today's card.
    const sports = {};
    for (const sport of PICK_SPORTS) {
      if (day.slate[sport] !== "games") continue;
      const p = mine("potd").filter((i) => i.sport === sport).pop();
      const t = mine("plus100").filter((i) => i.sport === sport).pop();
      const tStatus = t ? (t.result ? resWord[t.result.res] : "Pending") : null;
      sports[BOARD_KEY[sport]] = {
        potd: p ? { ...playRow(p.legs[0], swapBackRow(p, p.legs[0], day.date)), why_src: `POTD #${p.n}`, name: `POTD #${p.n}`, ...(p.swaps ? { swapped: swapText(p) } : {}) } : null,
        // Every POTD in the sport's chain, oldest first, so Today shows each follow-up as its own card (Jasen, Dec 21: "count them in the record").
        potd_chain: mine("potd").filter((i) => i.sport === sport).map((i) => ({ ...playRow(i.legs[0], swapBackRow(i, i.legs[0], day.date)), why_src: `POTD #${i.n}`, name: `POTD #${i.n}`, n: i.n, ...(i.swaps ? { swapped: swapText(i) } : {}) })),
        parlay: t ? { pick: `${t.legs.length}-leg`, odds: fmtOdds(t.odds), game: "", status: tStatus, desc: `${t.legs.length}-leg ${fmtOdds(t.odds)} — ${tStatus}${t.n > 1 ? ` · #${t.n}` : ""}`, why: t.legs.every((l) => l.alt) ? "Each leg is a Hard Rock alt line, -225 to -500, that hit 7+ of its last 10 at this exact line; the ticket pays -110 or better." : "Each leg hit 7+ of its last 10 at this exact line; combined +100 to +140.", legs: t.legs.map((l) => playRow(l, swapBackRow(t, l, day.date))), ...(t.swaps ? { swapped: swapText(t) } : {}) } : null,
        // Mainline Parlay (Dec 28): 2 main-line legs, -115 to -225 each; follow-ups like +100's.
        mainline_chain: mine("mainline").filter((i) => i.sport === sport).map((i) => {
          const status = i.result ? resWord[i.result.res] : "Pending";
          return { pick: `${i.legs.length}-leg`, odds: fmtOdds(i.odds), game: "", status, n: i.n, desc: `${i.legs.length}-leg ${fmtOdds(i.odds)} — ${status}`, why: i.sport === "nba" ? "Two Hard Rock main-line unders, -115 to -225 each, from different games; each hit 9+ of its last 10 at this line. No under 0.5 legs. Play of the Day player left out." : i.sport === "nfl" ? "Two Hard Rock main-line unders, -115 to -225 each, from different games, each against one of the 10 best matchups for that bet. Play of the Day player left out." : "Two Hard Rock main lines, -115 to -225 each, from different games; each hit 7+ of its last 10 at this line. Play of the Day player left out.", legs: i.legs.map((l) => playRow(l, swapBackRow(i, l, day.date))), ...(i.swaps ? { swapped: swapText(i) } : {}) };
        }),
        // Every +100 ticket in the sport's chain, oldest first; a follow-up only exists when one qualified (Jasen, Dec 21).
        parlay_chain: mine("plus100").filter((i) => i.sport === sport).map((i) => {
          const status = i.result ? resWord[i.result.res] : "Pending";
          return { pick: `${i.legs.length}-leg`, odds: fmtOdds(i.odds), game: "", status, n: i.n, desc: `${i.legs.length}-leg ${fmtOdds(i.odds)} — ${status}`, why: i.legs.every((l) => l.alt) ? "Each leg is a Hard Rock alt line, -225 to -500, that hit 7+ of its last 10 at this exact line; the ticket pays -110 or better." : "Each leg hit 7+ of its last 10 at this exact line; combined +100 to +140.", legs: i.legs.map((l) => playRow(l, swapBackRow(i, l, day.date))), ...(i.swaps ? { swapped: swapText(i) } : {}) };
        }),
      };
    }
    const potdBy = {};
    for (const [sport, code] of Object.entries(status.potd)) if (day.slate[sport] === "games") potdBy[BOARD_KEY[sport]] = code === "chain_done" ? "posted" : code;
    const anyPosted = Object.values(potdBy).includes("posted");
    data.today = {
      title: `${new Date(`${today}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })} picks (Hard Rock)`,
      tickets: [], runners_up: [], ncaaf: [], sports, date: today,
      potd_status: anyPosted ? "posted" : "none_qualified", potd_status_text: anyPosted ? "" : "No qualifying ticket today", potd_status_by_sport: potdBy,
      collector: { built: day.runs.morning, tickets: day.runs.tickets ?? null, note: "Built by the free ParlayBOT collector from Linemate prices, the NHL feed, nflverse open data, ESPN player game logs and Sleeper's injury list." },
    };
    data.edge = { ...(data.edge ?? {}), date: today, picks: mine("edge").map((i) => playRow(i.legs[0], {
      edge: i.legs[0].ev, fair: fmtOdds(american(1 / i.legs[0].fair)), grade: i.legs[0].grade, edge_single: true,
      ...(i.legs[0].sogL10 != null ? { sog_l10: i.legs[0].sogL10, sog_agree: i.legs[0].sogAgree } : {}), ...(i.legs[0].bigEdgeAssist ? { big_edge_assist: true } : {}),
    })) };
    const posted = {};
    for (const i of mine("legday")) { const k = BOARD_KEY[i.sport]; posted[k] ??= { at: etClock(i.postedAt), n: 0, source: "collector", held: [] }; posted[k].n++; }
    data.legday = !PROPS_ON ? null : { date: today, posted, board: mine("legday").map((i) => { const r = playRow(i.legs[0], { rank: i.rank }); return { ...r, player: i.legs[0].player, prop: propText(i.legs[0]), pick: undefined, status: r.res ? r.status : "pending" }; }) };
    for (const cap of Array.isArray(data.cappers) ? data.cappers : []) if (cap && typeof cap === "object") cap.today = [];
    // The Heist was Grok's; with no new Heist the old card would stay up, so it is cleared.
    if (data.heist && data.heist.date !== today) data.heist = null;
  }
  // +250 stopped (Jasen, Dec 20, 2026): no Today card. Old +250 rows stay in results_v2; the app leaves them out of every record.
  if (!PLUS250_ON) data.safe250 = null;
  else if (day.runs.tickets) {
    const s250 = { sports: {}, availability: {}, notes: {}, extra: [], closed: [] };
    for (const sport of PICK_SPORTS) {
      if (day.slate[sport] !== "games") continue;
      const key = BOARD_KEY[sport];
      const i = items.filter((x) => x.cat === "plus250" && x.sport === sport).pop();
      if (i) {
        s250.sports[key] = { sport: key, n: i.legs.length, id: `${today}|alt250|${key}|${i.n}`, ticket_key: "alt250", label: "+250", odds: fmtOdds(i.odds), posted: etClock(i.postedAt), rule: RULE_IDS.plus250, odds_window: [3.0, 4.25], max_legs: 4, locked: true, status: i.result ? resWord[i.result.res] : "Pending", legs: i.legs.map((l) => playRow(l)) };
      } else if (status.plus250[sport]) {
        s250.availability[key] = { available: false, reason: status.plus250[sport] };
      }
    }
    data.safe250 = { ...(data.safe250 ?? {}), date: today, label: "+250", ...s250, trial: { rule: RULE_IDS.plus250, since: data.safe250?.trial?.rule === RULE_IDS.plus250 ? data.safe250.trial.since : today } };
  }
  if (extra) Object.assign(data, extra);
  data.generated = now.getTime() / 1000;
  // Book-adjusting flag, Data tab only (Jasen, Dec 23): never touches picks, swaps or the record.
  if (set === "main") { try { data.streak_flag = streakFlags({ stateDir: STATE, ledgerDir: "parlay/ledger-players", from: FRESH_FROM, label: pickText }); } catch (e) { log(`  streak flag: ${e.message}`); } }
  writeJson(FILE, data, 1);
}

// ---------- main ----------
// Seasons (Jasen's call, Dec 15, 2026): every saved record carries its season, and only this season and last season are kept.
if (!dry) {
  try { seasonBackfill({ parlayDir: "parlay", stateDir: STATE, now, log }); } catch (e) { log(`  seasons: ${e.message}`); }
  try {
    // Saved pick days and dated injury lists older than every sport's last season go too.
    const from = keepFromAll(today);
    for (const f of existsSync(`${STATE}/days`) ? readdirSync(`${STATE}/days`) : []) if (/^\d{4}-\d{2}-\d{2}\.json$/.test(f) && f.slice(0, 10) < from) unlinkSync(`${STATE}/days/${f}`);
    const inj = `${STATE}/ledger/injuries`;
    for (const f of existsSync(inj) ? readdirSync(inj) : []) {
      const m = /^(\d{4}-\d{2}-\d{2})_injuries-([a-z]+)\.json\.gz$/.exec(f);
      if (m && !keeps(m[2], m[1], today)) unlinkSync(`${inj}/${f}`);
    }
  } catch (e) { log(`  seasons prune: ${e.message}`); }
}

const day = readDay(today);
const yesterday = etDate(now.getTime() - 24 * 3600e3);
const prev = readDay(yesterday);

// One-time split (Dec 15): a day built before Main and Alt sets existed is rebuilt into both, as long as none of its games
// is under way. Its posted rows and pending counts come back out of data.json first, so nothing is counted twice.
if (!day.runs.split && !noPicks) {
  const old = day.items.filter((i) => !i.set);
  const started = old.some((i) => i.result || i.legs.some((l) => l.result || Date.parse(l.start) <= now.getTime() + 20 * 60e3));
  if (old.length && !started) {
    const data = readJson(DATA, null);
    if (data) {
      const cids = new Set(old.map((i) => i.cid));
      const rv = data.results_v2 ?? { rows: [] };
      const before = (rv.rows ?? []).length;
      rv.rows = (rv.rows ?? []).filter((r) => !r.cid || !(cids.has(r.cid) || cids.has(String(r.cid).split("#")[0])));
      for (const i of old.filter((x) => x.counted?.posted && !x.counted?.graded)) {
        const sport = ROW_SPORT[i.sport];
        if (i.cat === "edge" && data.edge_record) {
          const fam = `${sport} ${FAM[i.legs[0].market] ?? i.legs[0].market}`;
          for (const o of [data.edge_record.overall, data.edge_record.by_sport?.[sport], data.edge_record.by_prop?.[fam]]) if (o) o.pending = Math.max(0, (o.pending ?? 0) - 1);
        }
        const t = rv.summary?.[CAT[i.cat].grp]?.tickets;
        if (t) t.pending = Math.max(0, (t.pending ?? 0) - 1);
      }
      writeJson(DATA, data, 1);
      log(`Split: took ${old.length} unsplit picks back out (${before - rv.rows.length} result rows), rebuilding Main and Alt`);
    }
    day.items = day.items.filter((i) => i.set);
    day.runs.morningBy = {};
    day.runs.ticketsBy = {};
    delete day.runs.morning;
    delete day.runs.tickets;
    day.status = { potd: {}, plus100: {}, mainline: {}, plus250: {} };
    delete day.statusAlt;
  }
  day.runs.split = now.toISOString();
}

// One-time fresh start (Dec 15): Main's record so far moves to data-before.json, and Main counts again from FRESH_FROM.
// Rows, chart, Edge, +250 and CLV dated before it go to the before file; today's Main picks are counted again into the new totals.
if (!existsSync(`${STATE}/fresh-start.json`)) {
  const data = readJson(DATA, null);
  if (data) {
    const rowDate = (r) => String(r.date || String(r.cid ?? "").slice(0, 10) || "");
    const old = (r) => rowDate(r) < FRESH_FROM;
    const rv = (data.results_v2 ??= { rows: [] });
    const rows = rv.rows ?? [];
    const plays = data.clv?.plays ?? [];
    const before = {
      line_set: "before", before_through: etDate(Date.parse(`${FRESH_FROM}T17:00:00Z`) - 24 * 3600e3), moved_at: now.toISOString(),
      results_v2: { ...rv, rows: rows.filter(old) },
      record: data.record ?? { chart: [], overall: {} },
      edge_record: data.edge_record ?? { overall: blankU(), by_sport: {}, by_prop: {} },
      safe250_record: data.safe250_record ?? { overall: blank(), by_sport: {}, by_rule: {} },
      ...(data.safe100_record ? { safe100_record: data.safe100_record } : {}),
      clv: { ...(data.clv ?? {}), plays: plays.filter((p) => String(p.date ?? "") < FRESH_FROM) },
    };
    // Nothing is pending in a closed record: those picks are graded or were Dec 15's, which Main counts now.
    const unpend = (o) => { if (o && typeof o === "object") { if ("pending" in o) o.pending = 0; for (const v of Object.values(o)) if (v && typeof v === "object" && !Array.isArray(v)) unpend(v); } };
    before.record = structuredClone(before.record); before.edge_record = structuredClone(before.edge_record); before.safe250_record = structuredClone(before.safe250_record);
    before.results_v2 = { ...before.results_v2, summary: structuredClone(before.results_v2.summary ?? {}) };
    for (const o of [before.record.overall, before.edge_record, before.safe250_record, before.results_v2.summary]) unpend(o);
    writeJson(DATA_BEFORE, before);
    data.results_v2 = { rows: rows.filter((r) => !old(r)), summary: { O: { tickets: blankU(), legs: blankU() }, E: { tickets: blankU(), legs: blankU() } } };
    data.record = { ...(data.record ?? {}), chart: [], overall: {}, props: [] };
    data.edge_record = { overall: blankU(), by_sport: {}, by_prop: {} };
    data.safe250_record = { overall: blank(), by_sport: {}, by_rule: {} };
    if (data.clv) data.clv.plays = plays.filter((p) => String(p.date ?? "") >= FRESH_FROM);
    writeJson(DATA, data, 1);
    let n = 0;
    for (const i of day.items) if (setOf(i) === "main" && i.counted) { delete i.counted; n++; }
    log(`Fresh start: ${before.results_v2.rows.length} rows moved to ${DATA_BEFORE}, ${data.results_v2.rows.length} kept, ${n} of today's Main picks counted again`);
  }
  writeJson(`${STATE}/fresh-start.json`, { from: FRESH_FROM, at: now.toISOString() }, 1);
}

// Second step of the fresh start: older-app sections Main still showed (capper results, unused swaps, the old CLV table) move to the before file too.
{
  const mark = readJson(`${STATE}/fresh-start.json`, null);
  const data = mark && !mark.legacy ? readJson(DATA, null) : null;
  const before = data ? readJson(DATA_BEFORE, null) : null;
  if (data && before) {
    if (data.results_cappers) before.results_cappers = data.results_cappers;
    if (data.unused_swaps) before.unused_swaps = data.unused_swaps;
    writeJson(DATA_BEFORE, before);
    if (data.results_cappers) data.results_cappers = { rows: [], capper_tree: [], totals: {} };
    if (data.unused_swaps) data.unused_swaps = { ...data.unused_swaps, dates: {} };
    if (data.clv) { delete data.clv.by_section; delete data.clv.totals; delete data.clv.snapshots; data.clv.built = now.toISOString(); }
    writeJson(DATA, data, 1);
    writeJson(`${STATE}/fresh-start.json`, { ...mark, legacy: now.toISOString() }, 1);
    log("Fresh start: capper results, unused swaps and the old CLV table moved to the before file");
  }
}

// Third step of the fresh start: each capper's old win-loss lines and recent parlays move to the before file; names and today's posts stay.
{
  const mark = readJson(`${STATE}/fresh-start.json`, null);
  const data = mark && mark.legacy && !mark.cappers ? readJson(DATA, null) : null;
  const before = data ? readJson(DATA_BEFORE, null) : null;
  if (data && before && Array.isArray(data.cappers)) {
    before.cappers = structuredClone(data.cappers);
    writeJson(DATA_BEFORE, before);
    for (const cap of data.cappers) {
      if (!cap || typeof cap !== "object") continue;
      cap.w = 0; cap.l = 0; cap.p = 0; cap.pct = 0;
      cap.props = [];
      cap.recent_parlays = [];
      if ("record" in cap) delete cap.record;
    }
    writeJson(DATA, data, 1);
    writeJson(`${STATE}/fresh-start.json`, { ...mark, cappers: now.toISOString() }, 1);
    log("Fresh start: capper win-loss lines and recent parlays moved to the before file");
  }
}

// Once (Jasen, Dec 21, 2026, "We can delete both NCAA"): saved college basketball and football data is deleted.
if (!dry && !existsSync(`${STATE}/ncaa-deleted.json`)) {
  try {
    const done = dropNcaa({ files: [DATA, DATA_ALT, DATA_BEFORE], dayDir: `${STATE}/days`, write: (f, v) => writeJson(f, v, f === DATA ? 1 : undefined) });
    for (const line of done) log(`  NCAA deleted: ${line}`);
    writeJson(`${STATE}/ncaa-deleted.json`, { at: now.toISOString(), removed: done }, 1);
  } catch (e) { log(`  NCAA delete: ${e.message}`); }
}

// Once (Jasen, Dec 20, 2026, "Delete them"): the 12 old X cappers are deleted for good, names and records.
if (!dry && !existsSync(`${STATE}/cappers-deleted.json`)) {
  try {
    const done = dropOldCappers({ data: DATA, before: DATA_BEFORE, write: (f, v) => writeJson(f, v, f === DATA ? 1 : undefined) });
    for (const line of done) log(`  old cappers deleted: ${line}`);
    writeJson(`${STATE}/cappers-deleted.json`, { at: now.toISOString(), removed: done }, 1);
  } catch (e) { log(`  old cappers: ${e.message}`); }
}

// 1. Archive: Linemate's whole board three times a day (morning build, 1 PM, 6 PM).
let snappedNow = false;
const snapAt = hour >= 18 ? "18" : hour >= 13 ? "13" : hour >= 7 ? "07" : null;
if (snapAt && !day.runs[`snap${snapAt}`] && process.env.COLLECTOR_NO_ARCHIVE !== "1") {
  const stamp = `${String(hour).padStart(2, "0")}${String(now.getMinutes()).padStart(2, "0")}`;
  const sizes = {};
  for (const sport of ARCHIVE_SPORTS) {
    const rows = await rowsFor(sport);
    if (!rows.length) continue;
    sizes[sport] = { rows: rows.length, ...(dry ? {} : saveArchive(ARCHIVE, today, stamp, sport, rows, now.toISOString())) };
  }
  log(`Archive ${stamp}: ${JSON.stringify(sizes)}`);
  day.runs[`snap${snapAt}`] = now.toISOString();
  day.archive = { ...(day.archive ?? {}), [stamp]: sizes };
  for (const sport of ARCHIVE_SPORTS) {
    const rows = rowsCache.get(sport) ?? [];
    if (rows.length) (day.starts ??= {})[sport] = [...new Set(rows.map((r) => r.timestamp).filter(Boolean))].sort();
  }
  snappedNow = true;
  // The morning injury list, saved dated for the ledger (one pull a day, the same one the picks use).
  if (snapAt === "07") for (const sport of ["nba", "nhl", "nfl"]) await injFor(sport).catch((e) => log(`  injuries ${sport}: ${e.message}`));
}

// 1b. Closing prices: every run, the lines of each game that starts within the next 45 minutes, so the last
// pregame price on file is minutes old, not hours. Start times come from the day's full snapshots.
if (process.env.COLLECTOR_NO_ARCHIVE !== "1" && !snappedNow) {
  // Start times per sport: a sport missing from the morning snapshot (lines not posted yet) is looked up again each run.
  if (hour >= 7) {
    for (const sport of ["nba", "nhl", "nfl"]) {
      if (day.starts?.[sport]?.length) continue;
      if (!(await gamesFor(sport, today)).some((g) => g.state === "pre")) continue;
      const rows = await rowsFor(sport);
      if (rows.length) (day.starts ??= {})[sport] = [...new Set(rows.map((r) => r.timestamp).filter(Boolean))].sort();
    }
  }
  const soon = (iso) => { const t = Date.parse(iso); return t > now.getTime() && t - now.getTime() <= 45 * 60e3; };
  const stamp = `${String(hour).padStart(2, "0")}${String(now.getMinutes()).padStart(2, "0")}`;
  const sizes = {};
  for (const sport of ARCHIVE_SPORTS) {
    if (!(day.starts?.[sport] ?? []).some(soon)) continue;
    const rows = (await rowsFor(sport)).filter((r) => soon(r.timestamp));
    if (!rows.length) continue;
    sizes[sport] = { rows: rows.length, ...(dry ? {} : saveArchive(ARCHIVE, today, stamp, sport, rows, now.toISOString())) };
  }
  if (Object.keys(sizes).length) {
    log(`Closing lines ${stamp}: ${JSON.stringify(sizes)}`);
    day.closes = { ...(day.closes ?? {}), [stamp]: sizes };
  }
}

// 2. What each team allows, from NHL box scores and nflverse weekly stats (a few at a time until the season is in).
for (const sport of ["nhl", "nfl"]) await feeds.updateAllowed(`${STATE}/allowed`, sport, today, Number(process.env.COLLECTOR_MAX_BOXES ?? 150)).catch((e) => log(`  allowed ${sport}: ${e.message}`));

// 3. Picks: Leg Day, Edge and POTD at 7 AM; +100 and +250 at 10 AM; chains after each settles.
if (!noPicks) {
  // A day already built under the old one-shot run keeps the sports it built; the rest are tried until their lines post.
  if (day.runs.morning && !day.runs.morningBy) day.runs.morningBy = Object.fromEntries(Object.entries(day.slate).filter(([, v]) => v === "games").map(([k]) => [k, day.runs.morning]).filter(([k]) => day.items.some((i) => i.sport === k)));
  if (day.runs.tickets && !day.runs.ticketsBy) day.runs.ticketsBy = Object.fromEntries(PICK_SPORTS.map((k) => [k, day.runs.tickets]));
  if (hour >= 7 && PICK_SPORTS.some((k) => !day.runs.morningBy?.[k])) { await buildMorning(day); day.runs.morning ??= now.toISOString(); }
  if (hour >= 10 && PICK_SPORTS.some((k) => !day.runs.ticketsBy?.[k])) { await buildTickets(day); day.runs.tickets ??= now.toISOString(); }
  if (hour >= 10 && PICK_SPORTS.some((k) => !day.runs.mainlineBy?.[k])) await buildMainline(day);
}

// 4. Closing prices and grades, for yesterday's late games too.
await checkPulled(day);
await refreshLinks(day);
await swapPulled(day);
await offerSwapBack(day);
await applySwapBack(day);
await closeAndGrade(prev);
await closeAndGrade(day);
if (!noPicks && day.runs.morning) await buildChains(day);

// 4b. Every saved Hard Rock prop from yesterday, overs and unders, graded from 9 AM (retried every 3 hours, 4 tries at most).
{
  const lf = `${STATE}/ledger/days.json`;
  const ld = readJson(lf, {});
  const date = process.env.COLLECTOR_LEDGER_DATE ?? yesterday;
  const st = (ld[date] ??= { attempts: 0, done: false });
  const due = process.env.COLLECTOR_LEDGER_DATE || (hour >= 9 && !st.done && (!st.last || now.getTime() - Date.parse(st.last) >= 3 * 3600e3));
  if (due && process.env.COLLECTOR_NO_LEDGER !== "1") {
    try {
      st.attempts++;
      const final = st.attempts >= 4;
      const r = await gradeDay({ date, stateDir: STATE, archiveDir: ARCHIVE, feeds, matchGame, unitOf, now, final, log });
      Object.assign(st, { last: now.toISOString(), counts: r.counts, done: r.done || final });
    } catch (e) { st.last = now.toISOString(); log(`  ledger ${date}: ${e.message}`); }
    for (const k of Object.keys(ld)) if (k < etDate(now.getTime() - 30 * 24 * 3600e3)) delete ld[k];
    writeJson(lf, ld, 1);
  }
}

// 4b2. Player cards: every finished NBA and NHL game of the last three weeks, from ESPN box scores (Dec 26).
if (process.env.COLLECTOR_NO_LEDGER !== "1" && !dry) {
  try { await fillRecentGames({ feeds, parlayDir: "parlay", stateDir: STATE, today, log }); } catch (e) { log(`  recent games: ${e.message}`); }
  // Every game log the picks read this run goes on that player's card, so each card shows what the bot saw (Dec 31).
  try { fillCardsFromLogs({ parlayDir: "parlay", logs: feeds.candidateLogs(), today, now, log }); } catch (e) { log(`  cards from game logs: ${e.message}`); }
}

// 4c. The Teams tab's file: tonight's team lines and what each side walks in with. Rebuilt with each full snapshot,
// and at most hourly otherwise, so Linemate isn't asked for more than it already is.
{
  const tf = "parlay/teams.json";
  const cur = readJson(tf, null);
  const age = cur?.updated ? now.getTime() - Date.parse(cur.updated) : Infinity;
  const due = snappedNow || cur?.date !== today || cur?.v !== TEAMS_V || (hour >= 7 && age >= 55 * 60e3) || process.env.COLLECTOR_TEAMS === "1";
  if (due && process.env.COLLECTOR_NO_TEAMS !== "1" && !dry) {
    try {
      const snaps = {};
      for (const sport of ["nba", "nhl", "nfl", "mlb"]) {
        if (sport === "mlb" && !rowsCache.has(sport)) continue;
        const rows = await rowsFor(sport);
        if (rows.length) snaps[sport] = pack(sport, rows, now.toISOString());
      }
      const rf = `${STATE}/teams/rec-${today}.json`;
      const recDay = readJson(rf, {});
      const records = async (sport, players) => {
        if (recDay[sport]) return recDay[sport];
        const r = await feeds.teamRecords(sport, today, players);
        if (r && Object.keys(r).length) { recDay[sport] = r; writeJson(rf, recDay); }
        return r;
      };
      await buildTeams({ parlayDir: "parlay", stateDir: STATE, today, now, snaps, injFor, records, log });
    } catch (e) { log(`  teams: ${e.message}`); }
  }
}

// 5. Save state and the app's file.
await addWatch(day).catch((e) => log(`  watch flags: ${e.message}`));
for (const set of SETS) {
  writeDesk(prev, null, set);
  writeDesk(day, noPicks ? null : await injuryBlock(day, set).catch((e) => (log(`  injury block: ${e.message}`), null)), set);
}
// GitHub Pages serves at most 1 GB: thin the oldest dated player files if the site gets near it.
if (!dry) { try { thinForPages({ log }); } catch (e) { log(`  pages size: ${e.message}`); } }
// Swap timeline (Dec 24): the hand-built trails for earlier swaps, and pulled originals graded from the ledger. Data only.
try { fillSwapTrails({ stateDir: STATE, ledgerDir: "parlay/ledger-players", backfillFile: "collector/swaptrail-backfill.json", days: { [yesterday]: prev, [today]: day }, log }); } catch (e) { log(`  swap trail: ${e.message}`); }
writeJson(dayFile(yesterday), prev, 1);
if (day.runs.morning || day.items.length || Object.keys(day.runs).length) writeJson(dayFile(today), day, 1);
log(`Done ${now.toISOString()}: ${day.items.length} items today, ${day.items.filter((i) => i.result).length} graded.`);
