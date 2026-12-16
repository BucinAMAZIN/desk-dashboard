// The Teams tab's play line: one untested play per game, taken from the team-line trends, saved before the game starts
// and graded the next morning. Tracking only: nothing here is a pick until the rule earns a record and Jasen approves it.
//
// Rule (v1): for each line on the game (spread, moneyline, total, team total), take the trends that fit that side
// (home or away, favorite or underdog, over or under). Use the best one with 5+ graded games. It's a play only if that
// trend hits 60% or more and beats what the price needs to break even. The game's play is the one with the highest hit rate.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { keeps, seasonOf } from "./season.mjs";

export const PLAY_RULE = 1;
const MIN_GAMES = 5, MIN_RATE = 0.6;
const readJson = (f, d) => { try { return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : d; } catch { return d; } };
const writeJson = (f, v) => { mkdirSync(f.slice(0, f.lastIndexOf("/")), { recursive: true }); writeFileSync(f, JSON.stringify(v) + "\n"); };
const r3 = (x) => Math.round(x * 1000) / 1000;
export const breakEven = (o) => (o < 0 ? -o / (-o + 100) : 100 / (o + 100));
const fmtLine = (x) => (x > 0 ? `+${x}` : `${x}`);

/** Every line on one game, each with the trends that fit it. */
function optionsOf(g, rows) {
  const R = new Map(rows.map((r) => [r[0], r]));
  const tr = (label, flip = false) => {
    const r = R.get(label);
    if (!r) return null;
    return flip ? [label.replace(" over", " under"), r[2], r[1]] : [label, r[1], r[2]];
  };
  const L = g.lines ?? {}, opts = [];
  const sp = L.sp ?? {};
  for (const [team, [line, odds]] of Object.entries(sp)) {
    opts.push({ m: "sp", team, side: "cover", line, odds, label: `${team} ${fmtLine(line)}`,
      c: [tr(team === g.home ? "Home team against the spread" : "Away team against the spread"), tr(line < 0 ? "Favorite against the spread" : "Underdog against the spread")] });
  }
  const ml = L.ml ?? {};
  const spTeams = Object.keys(sp);
  const fav = spTeams.length ? spTeams.sort((a, b) => sp[a][0] - sp[b][0])[0] : Object.keys(ml).sort((a, b) => ml[a] - ml[b])[0];
  for (const [team, odds] of Object.entries(ml)) {
    opts.push({ m: "ml", team, side: "win", line: null, odds, label: `${team} moneyline`, c: [tr(team === fav ? "Moneyline favorite" : "Moneyline underdog")] });
  }
  if (L.tot) {
    opts.push({ m: "tot", team: null, side: "over", line: L.tot.line, odds: L.tot.o, label: `Over ${L.tot.line}`, c: [tr("Game total over")] });
    opts.push({ m: "tot", team: null, side: "under", line: L.tot.line, odds: L.tot.u, label: `Under ${L.tot.line}`, c: [tr("Game total over", true)] });
  }
  for (const [team, t] of Object.entries(L.tt ?? {})) {
    opts.push({ m: "tt", team, side: "over", line: t.line, odds: t.o, label: `${team} over ${t.line}`, c: [tr("Team total over")] });
    opts.push({ m: "tt", team, side: "under", line: t.line, odds: t.u, label: `${team} under ${t.line}`, c: [tr("Team total over", true)] });
  }
  return opts;
}

/** The play line for one game: { head, mk: { sp, ml, tot, tt } }. Each market is a play or { no: [[label, odds, reason]] }. */
export function playOf(g, rows) {
  const mk = {};
  for (const o of optionsOf(g, rows)) {
    const c = o.c.filter((x) => x && x[1] + x[2] >= MIN_GAMES);
    const e = { m: o.m, team: o.team, side: o.side, line: o.line, odds: o.odds ?? null, label: o.label };
    if (!c.length) e.why = "no trend with 5+ graded games";
    else {
      const b = c.sort((x, y) => y[1] / (y[1] + y[2]) - x[1] / (x[1] + x[2]))[0];
      e.tr = b; e.rate = r3(b[1] / (b[1] + b[2]));
      if (e.odds == null) e.why = "price not on file";
      else {
        e.be = r3(breakEven(e.odds));
        if (e.rate < MIN_RATE) e.why = `best trend is ${b[1]}-${b[2]}, under the 60% bar`;
        else if (e.rate <= e.be) e.why = `trend hits ${Math.round(e.rate * 100)}%, the price needs ${(e.be * 100).toFixed(1)}%`;
      }
    }
    (mk[o.m] ??= []).push(e);
  }
  const out = { rule: PLAY_RULE, head: null, mk: {} };
  for (const [m, es] of Object.entries(mk)) {
    const p = es.filter((e) => !e.why).sort((a, b) => b.rate - a.rate || (b.rate - b.be) - (a.rate - a.be));
    if (p.length) {
      const best = { ...p[0] };
      if (p.length > 1) best.split = p.slice(1).map((e) => e.label);
      out.mk[m] = best;
    } else out.mk[m] = { no: es.map((e) => [e.label, e.odds, e.why]) };
  }
  out.head = Object.values(out.mk).filter((e) => !e.no).sort((a, b) => b.rate - a.rate || (b.rate - b.be) - (a.rate - a.be))[0] ?? null;
  return out;
}

/** Grade one saved play from the final score [away, home]. */
export function gradeFromScore(p, score) {
  if (!Array.isArray(score) || score.length < 2 || score.some((x) => typeof x !== "number")) return null;
  const [a, h] = score;
  const us = p.team === p.home ? h : a, them = p.team === p.home ? a : h;
  const cmp = (x) => (x > 0 ? "W" : x < 0 ? "L" : "P");
  if (p.m === "sp") return cmp(us + p.line - them);
  if (p.m === "ml") return cmp(us - them);
  if (p.m === "tot") return cmp(p.side === "over" ? a + h - p.line : p.line - (a + h));
  if (p.m === "tt") return cmp(p.side === "over" ? us - p.line : p.line - us);
  return null;
}

/**
 * Keeps parlay/team-plays.json: each game's play saved until the game starts (last pre-game look wins),
 * then graded from the game-lines ledger once its day is graded.
 */
export function updatePlays({ parlayDir, today, now, sports, log }) {
  const file = `${parlayDir}/team-plays.json`;
  const book = readJson(file, { v: 1, rule: PLAY_RULE, days: {} });
  book.days ??= {};
  const nowMs = now.getTime();
  for (const [sport, s] of Object.entries(sports)) {
    const rows = s.trends?.rows ?? [];
    for (const g of s.games ?? []) {
      g.play = playOf(g, rows);
      const day = ((book.days[today] ??= {})[sport] ??= {});
      const started = Date.parse(g.start) <= nowMs;
      if (started) { if (day[g.id]) g.play.saved = day[g.id]; else g.play.started = 1; continue; }
      const h = g.play.head;
      const season = seasonOf(sport, today);
      day[g.id] = h
        ? { season, away: g.away, home: g.home, start: g.start, at: now.toISOString(), m: h.m, team: h.team, side: h.side, line: h.line, odds: h.odds, label: h.label, tr: h.tr, rate: h.rate, be: h.be, res: null }
        : { season, away: g.away, home: g.home, start: g.start, at: now.toISOString(), none: 1 };
      g.play.saved = day[g.id];
    }
  }
  // Grade saved plays whose day's game lines are graded.
  for (const [date, bySport] of Object.entries(book.days)) {
    if (date >= today) continue;
    const led = readJson(`${parlayDir}/ledger-games/${date}.json`, null);
    if (!led) continue;
    for (const [sport, plays] of Object.entries(bySport)) {
      const games = led.sports?.[sport]?.games ?? [];
      for (const [id, p] of Object.entries(plays)) {
        if (p.none || p.res) continue;
        const gm = games.find((x) => x[0] === id) ?? games.find((x) => x[1] === p.away && x[2] === p.home);
        if (!gm) continue;
        const res = gradeFromScore(p, gm[4]);
        if (res) { p.res = res; p.score = gm[4]; }
      }
    }
  }
  // This season and last season only, per sport; every saved play carries its season.
  for (const [date, bySport] of Object.entries(book.days)) {
    for (const [sport, plays] of Object.entries(bySport)) {
      if (!keeps(sport, date, today)) { delete bySport[sport]; continue; }
      for (const p of Object.values(plays)) p.season ??= seasonOf(sport, date);
    }
    if (!Object.keys(bySport).length) delete book.days[date];
  }
  // Record by sport and by market: this season, and last season apart.
  const rec = {}, recLast = {};
  const add = (to, k, r) => { const x = (to[k] ??= [0, 0, 0]); x[r === "W" ? 0 : r === "L" ? 1 : 2]++; };
  for (const bySport of Object.values(book.days)) for (const [sport, plays] of Object.entries(bySport)) for (const p of Object.values(plays)) {
    if (!p.res) continue;
    const to = p.season === seasonOf(sport, today) ? rec : recLast;
    add(to, "all", p.res); add(to, sport, p.res); add(to, `${sport}:${p.m}`, p.res);
  }
  book.v = 1; book.rule = PLAY_RULE; book.updated = now.toISOString(); book.record = rec; book.recordLast = recLast;
  writeJson(file, book);
  const n = Object.values(book.days[today] ?? {}).reduce((s, x) => s + Object.values(x).filter((p) => !p.none).length, 0);
  log?.(`  play line: ${n} plays saved today, record ${JSON.stringify(rec.all ?? [0, 0, 0])}`);
  return book;
}
