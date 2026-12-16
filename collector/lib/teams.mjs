// The Teams tab's file (parlay/teams.json): tonight's games with Hard Rock's main team lines and what each side walks in with
// (record and rank, rest, last game, pace, who's out, hot and cold players), the last graded night, and team-line trends.
// Tracking only: nothing here is a pick. Each day's sides are also saved, so trends can later be split by rest, injuries and form.
import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { canon, nameKey } from "./shared.js";
import { updatePlays } from "./playline.mjs";
import { keeps, keptSeasons, seasonOf } from "./season.mjs";

const readJson = (f, d) => { try { return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : d; } catch { return d; } };
const writeJson = (f, v) => { mkdirSync(f.slice(0, f.lastIndexOf("/")), { recursive: true }); writeFileSync(f, JSON.stringify(v) + "\n"); };
const r1 = (x) => Math.round(x * 10) / 10;
const dayMs = 24 * 3600e3;
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / dayMs);
const OUT = new Set(["Out", "IR", "Sus", "PUP", "NA", "COV", "NFI", "Doubtful"]);

/** The stat each sport's hot and cold list goes by, in order of preference. */
const FORM_MARKETS = {
  nba: ["POINTS"],
  nhl: ["SHOTS_ON_GOAL", "POINTS"],
  nfl: ["PASSING_YARDS", "RUSHING_YARDS", "RECEIVING_YARDS"],
  mlb: ["TOTAL_BASES", "HITS"],
  wnba: ["POINTS"],
};

function gameSides(id, sport) {
  const m = /^\d{8}-([A-Z0-9]+)-([A-Z0-9]+)/.exec(String(id));
  return m ? { away: canon(m[1], sport), home: canon(m[2], sport) } : null;
}

const mainOf = (rungs) => (rungs ?? []).find((r) => typeof r[0] === "number" && r[2] === 1) ?? null;

/** Main Hard Rock team lines per game, from a packed snapshot's entries. */
function linesOf(entries, sport) {
  const games = new Map();
  for (const e of entries) {
    if (e.type !== "team") continue;
    const sides = gameSides(e.game, sport);
    if (!sides) continue;
    const g = games.get(e.game) ?? { id: e.game, ...sides, start: e.start, lines: {} };
    games.set(e.game, g);
    const hr = e.books?.hardrock;
    if (!hr) continue;
    const team = canon(e.team, sport);
    if (e.market === "SPREAD") { const m = mainOf(hr.cover); if (m) (g.lines.sp ??= {})[team] = [m[0], m[1]]; }
    if (e.market === "MONEY_LINE") { const m = mainOf(hr.cover); if (m) (g.lines.ml ??= {})[team] = m[1]; }
    if (e.market === "GAME_TOTAL") {
      const o = mainOf(hr.over), u = mainOf(hr.under);
      if (o || u) g.lines.tot = { line: (o ?? u)[0], o: o?.[1] ?? null, u: u && (!o || u[0] === o[0]) ? u[1] : null };
    }
    if (e.market === "TEAM_TOTAL") {
      const o = mainOf(hr.over), u = mainOf(hr.under);
      if (o || u) (g.lines.tt ??= {})[team] = { line: (o ?? u)[0], o: o?.[1] ?? null, u: u && (!o || u[0] === o[0]) ? u[1] : null };
    }
  }
  return games;
}

/** Players running hot or cold on their main line, from Linemate's recent-form record: [name, market, avg, line, hits, games]. */
function formOf(entries, sport) {
  const prefs = FORM_MARKETS[sport] ?? [];
  const best = new Map(); // team|player -> [rank, row]
  for (const e of entries) {
    if (e.type !== "player" || !e.player?.name) continue;
    const rank = prefs.indexOf(e.market);
    if (rank < 0) continue;
    const main = mainOf(e.books?.hardrock?.over);
    if (!main) continue;
    const line = main[0];
    const row = (e.rows ?? []).find((r) => !r.alt && r.line === line);
    if (!row) continue;
    const rf = (row.signals ?? []).filter((s) => s.type === "RECENT_FORM" && s.games && s.games <= 10 && typeof s.avg === "number");
    if (!rf.length) continue;
    const s = rf.sort((a, b) => b.games - a.games)[0];
    const overHits = row.outcome === "over" ? s.hits : s.games - s.hits - (s.pushes ?? 0);
    const team = canon(e.team, sport);
    const key = `${team}|${nameKey(e.player.name)}`;
    const cur = best.get(key);
    if (cur && cur[0] <= rank) continue;
    best.set(key, [rank, team, [e.player.name, e.market, r1(s.avg), line, overHits, s.games]]);
  }
  const by = {};
  for (const [, team, x] of best.values()) {
    const [, , avg, line, hits, games] = x;
    const t = (by[team] ??= { hot: [], cold: [] });
    if (games < 4 || line <= 0) continue;
    if (avg >= line * 1.1 && hits / games >= 0.6) t.hot.push(x);
    else if (avg <= line * 0.9 && hits / games <= 0.4) t.cold.push(x);
  }
  for (const t of Object.values(by)) {
    t.hot.sort((a, b) => b[2] / b[3] - a[2] / a[3]);
    t.cold.sort((a, b) => a[2] / a[3] - b[2] / b[3]);
    t.hot = t.hot.slice(0, 3);
    t.cold = t.cold.slice(0, 3);
  }
  return by;
}

/** Every graded game-line day on file for a sport, oldest first. */
function gradedDays(parlayDir, sport) {
  const dir = `${parlayDir}/ledger-games`;
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort()
    .map((f) => ({ date: f.slice(0, 10), sport, g: readJson(`${dir}/${f}`, null)?.sports?.[sport] }))
    .filter((x) => x.g?.games?.length);
}

/** One graded game in plain terms for each side: score, main spread and total results, pace. */
function gameResult(day, idx) {
  const [id, away, home, start, score, extra] = day.g.games[idx];
  const mains = day.g.lines.filter((l) => l[0] === idx && !l[5]);
  const sp = (team) => mains.find((l) => l[1] === "SPREAD" && l[2] === team) ?? null;
  const tot = mains.find((l) => l[1] === "GAME_TOTAL" && l[3] === "over") ?? null;
  return { id, away, home, start, score, extra: extra ?? {}, sp, tot };
}

/** Trends over every graded day: main lines only. Rows: [label, W, L, P]. */
function trendsOf(days) {
  const rows = new Map();
  const add = (label, res) => { const r = rows.get(label) ?? [label, 0, 0, 0]; if (res === "W") r[1]++; else if (res === "L") r[2]++; else if (res === "P") r[3]++; rows.set(label, r); };
  let games = 0;
  for (const day of days) {
    games += day.g.games.length;
    for (const l of day.g.lines) {
      const [gi, market, team, side, line, alt, open, close, , res] = l;
      if (alt || !["W", "L", "P"].includes(res)) continue;
      const g = day.g.games[gi];
      const home = team === g[2];
      if (market === "GAME_TOTAL" && side === "over") add("Game total over", res);
      if (market === "TEAM_TOTAL" && side === "over") add("Team total over", res);
      if (market === "SPREAD") {
        add(home ? "Home team against the spread" : "Away team against the spread", res);
        if (line < 0) add("Favorite against the spread", res); else if (line > 0) add("Underdog against the spread", res);
      }
      if (market === "MONEY_LINE") { const p = close ?? open; if (typeof p === "number") add(p < 0 ? "Moneyline favorite" : "Moneyline underdog", res); }
    }
  }
  const order = ["Game total over", "Team total over", "Home team against the spread", "Away team against the spread", "Favorite against the spread", "Underdog against the spread", "Moneyline favorite", "Moneyline underdog"];
  return { season: days[0] ? seasonOf(days[0].sport, days[0].date) : null, from: days[0]?.date ?? null, to: days.at(-1)?.date ?? null, days: days.length, games, rows: order.map((k) => rows.get(k)).filter(Boolean) };
}

/** Splits that join a day's saved sides (rest, who's out, form) with that day's graded spreads. Grows from Dec 16 on. */
function splitsOf(days, stateDir, sport) {
  const rows = new Map();
  const add = (label, res) => { const r = rows.get(label) ?? [label, 0, 0, 0]; if (res === "W") r[1]++; else if (res === "L") r[2]++; else if (res === "P") r[3]++; rows.set(label, r); };
  for (const day of days) {
    const saved = readJson(`${stateDir}/teams/days/${day.date}.json`, null)?.[sport];
    if (!saved) continue;
    for (const l of day.g.lines) {
      const [gi, market, team, side, , alt, , , , res] = l;
      if (alt || market !== "SPREAD" || !["W", "L", "P"].includes(res)) continue;
      const s = saved[day.g.games[gi][0]]?.[team];
      if (!s) continue;
      if (s.b2b) add("Second night of a back-to-back, against the spread", res);
      else if ((typeof s.rest === "number" && s.rest >= 2) || s.restMin >= 2) add("Two or more days of rest, against the spread", res);
      if ((s.outN ?? 0) >= 2) add("Two or more players out, against the spread", res);
      if ((s.hotN ?? 0) >= 2) add("Two or more hot players, against the spread", res);
      if ((s.coldN ?? 0) >= 2) add("Two or more cold players, against the spread", res);
    }
  }
  return [...rows.values()];
}

/**
 * Writes parlay/teams.json. snaps: { [sport]: packed snapshot } (today's latest Linemate board).
 * injFor(sport) gives the morning injury list; records(sport, players) gives { team: [W, L, OTL, rank, of] } before today.
 */
/** Bumped when the file's shape or rules change, so the next run rebuilds it at once. */
export const TEAMS_V = 4;

export async function buildTeams({ parlayDir, stateDir, today, now, snaps, injFor, records, log }) {
  const out = { v: TEAMS_V, updated: now.toISOString(), date: today, note: "Tracking only. No team line here is a pick.", sports: {} };
  const slates = readJson(`${stateDir}/teams/slates.json`, {});
  const saveDay = readJson(`${stateDir}/teams/days/${today}.json`, {});
  for (const [sport, snap] of Object.entries(snaps)) {
    const days = gradedDays(parlayDir, sport);
    // Which days each team played: graded days plus the slates saved each morning.
    const played = (slates[sport] ??= {});
    for (const d of days) played[d.date] = [...new Set([...(played[d.date] ?? []), ...d.g.games.map((g) => `${g[1]}-${g[2]}`)])];
    const games = [...linesOf(snap?.entries ?? [], sport).values()]
      .filter((g) => Object.keys(g.lines).length && etDay(g.start) === today)
      .sort((a, b) => String(a.start).localeCompare(String(b.start)));
    if (games.length) played[today] = games.map((g) => `${g.away}-${g.home}`);
    for (const d of Object.keys(played)) if (d < etDayOf(Date.parse(`${today}T12:00:00Z`) - 40 * dayMs)) delete played[d];
    const lastPlayed = (team) => Object.keys(played).filter((d) => d < today && played[d].some((x) => x.split("-").includes(team))).sort().at(-1) ?? null;
    const lastGame = (team) => {
      for (let i = days.length - 1; i >= 0; i--) {
        const day = days[i];
        if (day.date >= today) continue;
        const idx = day.g.games.findIndex((g) => g[1] === team || g[2] === team);
        if (idx < 0) continue;
        const r = gameResult(day, idx);
        const home = r.home === team;
        const opp = home ? r.away : r.home;
        const us = r.score ? (home ? r.score[1] : r.score[0]) : null, them = r.score ? (home ? r.score[0] : r.score[1]) : null;
        const sp = r.sp(team);
        const pace = r.extra.pace ? { unit: r.extra.pace.unit, v: home ? r.extra.pace.v[1] : r.extra.pace.v[0], opp: home ? r.extra.pace.v[0] : r.extra.pace.v[1], est: r.extra.pace.est ?? 0 } : null;
        return { d: day.date, opp, home: home ? 1 : 0, us, them, sp: sp ? sp[4] : null, cover: sp ? sp[9] : null, tot: r.tot ? r.tot[4] : null, ou: r.tot ? (r.tot[9] === "W" ? "O" : r.tot[9] === "L" ? "U" : r.tot[9] === "P" ? "P" : null) : null, pace, wx: r.extra.wx ?? null };
      }
      return null;
    };
    const inj = injFor ? await injFor(sport).catch(() => null) : null;
    const injured = {};
    for (const list of Object.values(inj?.players ?? {})) for (const p of list) {
      const t = canon(p.team, sport);
      if (!t || !p.status || p.status === "Active") continue;
      (injured[t] ??= []).push([p.name, p.status, p.part ?? null]);
    }
    const order = (s) => (s === "Out" ? 0 : OUT.has(s) ? 1 : s === "Doubtful" ? 2 : s === "Questionable" ? 3 : 4);
    for (const l of Object.values(injured)) l.sort((a, b) => order(a[1]) - order(b[1]) || a[0].localeCompare(b[0]));
    const form = formOf(snap?.entries ?? [], sport);
    const players = [];
    for (const e of snap?.entries ?? []) if (e.type === "player" && e.player?.name) players.push([e.player.name, canon(e.team, sport)]);
    let rec = null;
    if (games.length && records) rec = await records(sport, [...new Map(players.map((p) => [nameKey(p[0]), p])).values()]).catch((e) => (log?.(`  teams records ${sport}: ${e.message}`), null));
    const dayRec = (saveDay[sport] ??= {});
    const outGames = games.map((g) => {
      const sides = {};
      for (const team of [g.away, g.home]) {
        const last = lastPlayed(team);
        const rest = last ? daysBetween(last, today) - 1 : null;
        // No game in the days on file: the rest is at least the span on file.
        const first = Object.keys(played).filter((d) => d < today).sort()[0];
        const restMin = !last && first ? daysBetween(first, today) : null;
        const out = injured[team] ?? [];
        const f = form[team] ?? { hot: [], cold: [] };
        sides[team] = { rec: rec?.[team] ?? null, rest: rest != null && rest <= 10 ? rest : null, ...(restMin ? { restMin } : {}), b2b: rest === 0 ? 1 : 0, last: lastGame(team), out, hot: f.hot, cold: f.cold };
        (dayRec[g.id] ??= {})[team] = { rest: sides[team].rest, restMin, b2b: sides[team].b2b, outN: out.filter((p) => OUT.has(p[1])).length, hotN: f.hot.length, coldN: f.cold.length };
      }
      // A spread posted for one side only: the other side's line is its mirror, price unknown.
      const sp = g.lines.sp;
      if (sp) for (const [a, b] of [[g.away, g.home], [g.home, g.away]]) if (sp[a] && !sp[b]) sp[b] = [-sp[a][0], null];
      return { id: g.id, away: g.away, home: g.home, start: g.start, lines: g.lines, sides };
    });
    const lastDay = days.filter((d) => d.date < today).at(-1);
    const lastNight = lastDay ? { d: lastDay.date, games: lastDay.g.games.map((_, i) => {
      const r = gameResult(lastDay, i);
      const spOf = (t) => { const x = r.sp(t); return x ? [x[4], x[9]] : null; };
      return { away: r.away, home: r.home, start: r.start, score: r.score, sp: { [r.away]: spOf(r.away), [r.home]: spOf(r.home) }, tot: r.tot ? [r.tot[4], r.tot[9] === "W" ? "O" : r.tot[9] === "L" ? "U" : r.tot[9] === "P" ? "P" : null] : null, pace: r.extra.pace ?? null, wx: r.extra.wx ?? null };
    }) } : null;
    // Trends (and the play line built on them) use this season only; last season sits beside them for comparison.
    const [cur, prev] = keptSeasons(sport, today);
    const thisSeason = days.filter((d) => seasonOf(sport, d.date) === cur);
    const lastSeason = days.filter((d) => seasonOf(sport, d.date) === prev);
    out.sports[sport] = {
      season: cur, at: snap?.at ?? null, injAt: inj?.at ?? null, games: outGames, last: lastNight,
      trends: { ...trendsOf(thisSeason), season: cur, splits: splitsOf(thisSeason, stateDir, sport) },
      trendsLast: { ...trendsOf(lastSeason), season: prev, splits: splitsOf(lastSeason, stateDir, sport) },
    };
    log?.(`  teams ${sport}: ${outGames.length} games tonight, ${days.length} graded days`);
  }
  writeJson(`${stateDir}/teams/slates.json`, slates);
  // The day's record lookups are only needed that day.
  for (const f of existsSync(`${stateDir}/teams`) ? readdirSync(`${stateDir}/teams`) : []) {
    const m = /^rec-(\d{4}-\d{2}-\d{2})\.json$/.exec(f);
    if (m && m[1] < today) unlinkSync(`${stateDir}/teams/${f}`);
  }
  writeJson(`${stateDir}/teams/days/${today}.json`, saveDay);
  // Saved sides: this season and last season only, per sport.
  for (const f of existsSync(`${stateDir}/teams/days`) ? readdirSync(`${stateDir}/teams/days`) : []) {
    const m = /^(\d{4}-\d{2}-\d{2})\.json$/.exec(f);
    if (!m) continue;
    const t = readJson(`${stateDir}/teams/days/${f}`, {});
    const keep = Object.fromEntries(Object.entries(t).filter(([sp]) => keeps(sp, m[1], today)));
    if (!Object.keys(keep).length) unlinkSync(`${stateDir}/teams/days/${f}`);
    else if (Object.keys(keep).length < Object.keys(t).length) writeJson(`${stateDir}/teams/days/${f}`, keep);
  }
  try {
    const book = updatePlays({ parlayDir, today, now, sports: out.sports, log });
    out.plays = { rule: book.rule, record: book.record, recordLast: book.recordLast };
  } catch (e) { log?.(`  play line: ${e.message}`); }
  writeJson(`${parlayDir}/teams.json`, out);
  return out;
}

function etDayOf(ms) {
  return new Date(ms).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
}
function etDay(iso) {
  const t = Date.parse(String(iso ?? ""));
  return Number.isFinite(t) ? etDayOf(t) : null;
}
