// Everything Linemate shows for a sport, packed small: each market's book ladders are kept once,
// and every row Linemate lists for it (main and alternate lines, over and under) keeps its line and hit-rate signals.
import { gzipSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";

const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);

function rungs(side) {
  if (!isObj(side)) return null;
  const out = [];
  const add = (r, main) => {
    if (!isObj(r) || typeof r.value !== "number") return;
    const a = isObj(r.odds) ? r.odds.american : null;
    const sid = isObj(r.operatorData) ? (r.operatorData.selectionId ?? r.operatorData.outcomeId ?? null) : null;
    out.push(sid == null ? [r.value, a, main ? 1 : 0] : [r.value, a, main ? 1 : 0, String(sid)]);
  };
  add(side.current, true);
  if (isObj(side.alternates)) for (const r of Object.values(side.alternates)) add(r, false);
  if (isObj(side.opening)) out.push(["open", side.opening.value ?? null, side.opening.odds?.american ?? null]);
  return out.length ? out : null;
}

function books(market) {
  const out = {};
  for (const [book, e] of Object.entries(isObj(market?.books) ? market.books : {})) {
    if (!isObj(e)) continue;
    const b = {};
    for (const side of ["over", "under", "cover", "draw", "yes", "no"]) {
      const r = rungs(e[side]);
      if (r) b[side] = r;
    }
    if (Object.keys(b).length) out[book] = b;
  }
  return out;
}

export function pack(sport, rows, at) {
  const byKey = new Map();
  for (const row of rows) {
    if (!isObj(row) || !isObj(row.market)) continue;
    const who = row.type === "player" ? row.player?.playerId ?? row.player?.fullName : row.team?.code;
    const key = `${row.gameId}|${row.type}|${who}|${row.market.name}`;
    let e = byKey.get(key);
    if (!e) {
      e = {
        game: row.gameId, start: row.timestamp, type: row.type, market: row.market.name, mtype: row.market.type,
        player: row.type === "player" && isObj(row.player) ? { id: row.player.playerId, name: row.player.fullName, pos: row.player.position ?? null, num: row.player.number ?? null } : undefined,
        team: row.team?.code ?? null, teamName: row.team ? `${row.team.city ?? ""} ${row.team.name ?? ""}`.trim() : null,
        opp: row.opposingTeam?.code ?? null, home: row.home ?? null,
        books: books(row.market),
        rows: [],
      };
      byKey.set(key, e);
    }
    e.rows.push({
      line: row.line ?? null, outcome: row.outcome ?? null, alt: row.alternate === true,
      signals: (Array.isArray(row.signals) ? row.signals : []).map((s) => ({ type: s.type, games: s.hitRecord?.games ?? null, hits: s.hitRecord?.hits ?? null, pushes: s.hitRecord?.pushes ?? null, avg: s.hitRecord?.average ?? null, text: s.description ?? null })),
    });
  }
  return { sport, at, rowCount: rows.length, entries: [...byKey.values()] };
}

export function save(dir, date, stamp, sport, rows, at) {
  const packed = pack(sport, rows, at);
  mkdirSync(`${dir}/${date}`, { recursive: true });
  const buf = gzipSync(JSON.stringify(packed));
  writeFileSync(`${dir}/${date}/${stamp}-${sport}.json.gz`, buf);
  return { entries: packed.entries.length, bytes: buf.length };
}
